(function attachContentScript(root) {
  const CONTENT_SCRIPT_VERSION = "0.2.3";
  const UWE = root.UpworkEnhancer || {};
  const hasDom = typeof document !== "undefined" && typeof window !== "undefined";
  const runtime =
    typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.sendMessage
      ? chrome.runtime
      : null;

  const helpers =
    UWE.sendRuntimeMessage
      ? UWE
      : typeof module !== "undefined" && module.exports && typeof require === "function"
      ? require("./contentHelpers.js")
      : UWE;

  const detailPanelModule =
    UWE.createDetailPanelController
      ? UWE
      : typeof module !== "undefined" && module.exports && typeof require === "function"
      ? require("./contentDetailPanel.js")
      : UWE;

  const clientSignals =
    UWE.describeBoostBadge
      ? UWE
      : typeof module !== "undefined" && module.exports && typeof require === "function"
      ? require("../scoring/clientSignals.js")
      : UWE;

  let settings = UWE.publicSettings
    ? UWE.publicSettings(UWE.DEFAULT_SETTINGS)
    : UWE.DEFAULT_SETTINGS || { language: "en", theme: "auto", weights: {}, thresholds: {}, api: {} };
  let renderTimer = null;
  let listRenderHandle = null;
  let listRenderUsesIdleCallback = false;
  let currentUrl = hasDom && window.location ? window.location.href : "";
  const detailScoreCache = new Map();
  const listJobCache = new Map();
  const manualCardCollapseState = new Map();
  const manualCardElementState = new WeakMap();
  const cardRenderState = new WeakMap();
  const visibleBoostJobs = new Set();
  const priorityBoostJobs = new Set();
  let sidebarBoostJobId = "";
  const DETAIL_SCORE_CACHE_MAX = 30;
  const LIST_CACHE_MAX = 120;

  const boostLoader =
    UWE.boostBids && UWE.boostBids.createBoostLoader
      ? UWE.boostBids.createBoostLoader({
          onUpdate: updateBoostBadges,
          isEnabled: boostBidsEnabled,
          isWanted: (jobId) =>
            visibleBoostJobs.has(jobId) ||
            priorityBoostJobs.has(jobId) ||
            jobId === sidebarBoostJobId
        })
      : null;
  const boostObserver =
    boostLoader && typeof IntersectionObserver === "function"
      ? new IntersectionObserver(handleBoostVisibility, { rootMargin: "200px 0px" })
      : null;

  if (hasDom && document.documentElement) {
    document.documentElement.setAttribute(
      "data-uwe-content-script-version",
      CONTENT_SCRIPT_VERSION
    );
  }

  function t(key, params) {
    return UWE.t ? UWE.t(settings.language, key, params) : key;
  }

  function localize(reason) {
    return UWE.localizeReason ? UWE.localizeReason(settings.language, reason) : String(reason || "");
  }

  function currentTheme() {
    if (settings.theme === "light" || settings.theme === "dark") {
      return settings.theme;
    }
    return hasDom && helpers.detectPageTheme
      ? helpers.detectPageTheme(document, window)
      : "light";
  }

  function applyTheme(element) {
    if (!hasDom || !helpers.applyTheme) return;
    helpers.applyTheme(element, settings.theme, document, window);
  }

  function sendMessage(message) {
    return helpers.sendRuntimeMessage(runtime, message, t);
  }

  function scoreHelp(metric, result) {
    return helpers.scoreHelp(metric, result, settings, t);
  }

  function clientNumsBadges(job, result, opts) {
    if (!clientSignals.buildListHardNumbers) return "";
    const options = opts || {};
    const chips = clientSignals.buildListHardNumbers(job, result, options.settings || settings, options.t || t);
    if (!Array.isArray(chips) || !chips.length) return "";
    const itemsHtml = chips
      .map((chip) => {
        const classes = ["uwe-num-chip", chip.tone && `uwe-tone--${chip.tone}`, chip.help && "uwe-score-help"].filter(Boolean).join(" ");
        const helpAttrs = chip.help ? ' tabindex="0" role="button"' : "";
        const tipHtml = chip.help && helpers.scoreTip ? helpers.scoreTip(chip.help) : "";
        const flagHtml = chip.tone === "weak" ? '<i class="uwe-flag" aria-hidden="true"></i>' : "";
        const textHtml = helpers.markNumbers
          ? helpers.markNumbers(chip.text)
          : helpers.escapeHtml(chip.text);
        return `<span class="${classes}" data-uwe-num-chip="${helpers.escapeHtml(chip.kind)}"${helpAttrs}>${flagHtml}<span>${textHtml}</span>${tipHtml}</span>`;
      })
      .join("");
    return `<span class="uwe-client-nums" data-uwe-client-nums>${itemsHtml}</span>`;
  }

  function renderCardBadgesHtml(job, result, opts) {
    const options = opts || {};
    const translate = options.t || t;
    const loc = options.localize || localize;
    const activeSettings = options.settings || settings;
    const helpFn = options.scoreHelp || ((metric, res) => helpers.scoreHelp(metric, res, activeSettings, translate));
    const boostHtml = typeof options.boostBadge === "function"
      ? options.boostBadge(result.jobId, job, result, options)
      : options.boostBadgeHtml !== undefined
      ? options.boostBadgeHtml
      : boostBadge(result.jobId, job, result, options);
    const metricsHtml = helpers.metricBadges(result, {
      t: translate,
      scoreHelp: helpFn,
      settings: activeSettings
    });
    return [
      helpers.contextBadge(job, translate),
      helpers.verdictBadge(result, { t: translate, localize: loc, scoreHelp: helpFn, settings: activeSettings }),
      clientNumsBadges(job, result, options),
      boostHtml,
      options.trailingPrimaryHtml || "",
      `<span class="uwe-card-panel__sub">${metricsHtml}</span>`
    ].join("");
  }

  async function loadSettings() {
    const response = await sendMessage({ type: "GET_PUBLIC_SETTINGS" });
    if (response && response.ok && response.settings) {
      settings = response.settings;
    }
  }

  function score(job) {
    return UWE.scoreJob(job, settings);
  }

  function normalizedJobKey(value) {
    const raw = String(value || "").trim();
    if (!raw) return "";
    if (/^\d{15,}$/.test(raw)) return `~02${raw}`;
    if (UWE.extractJobIdFromUrl) return UWE.extractJobIdFromUrl(raw) || raw;
    const tilde = raw.match(/~[A-Za-z0-9_]+/);
    return tilde ? tilde[0] : raw;
  }

  function detailCacheKeys(job, result) {
    return Array.from(
      new Set(
        [
          result && result.jobId,
          job && job.jobId,
          job && job.url,
          result && result.url
        ]
          .map(normalizedJobKey)
          .filter(Boolean)
      )
    );
  }

  function scoreSignature(result) {
    const intel = result && result.clientIntel;
    const rw = intel && intel.reviewWindow;
    return JSON.stringify({
      jobId: result.jobId,
      overallScore: result.overallScore,
      recommendedAction: result.recommendedAction,
      matchScore: result.matchScore,
      clientQualityScore: result.clientQualityScore,
      competitionScore: result.competitionScore,
      riskScore: result.riskScore,
      riskLevel: result.riskLevel,
      actionGateReason: result.actionGateReason,
      positiveReasons: result.positiveReasons,
      negativeReasons: result.negativeReasons,
      riskNotes: result.riskNotes,
      missingSignals: result.missingSignals,
      clientIntel: intel
        ? {
            archetype: intel.archetype,
            budgetAnchor: intel.budgetAnchor,
            medianPaidHourly: intel.medianPaidHourly,
            avgPaidHourly: intel.avgPaidHourly,
            medianBilledAmount: intel.medianBilledAmount,
            zombieSignal: intel.zombieSignal,
            openJobs: intel.openJobs,
            jssSignal: intel.jssSignal,
            lastViewedByClient: rw && rw.lastViewedByClient,
            lastViewedHours: rw && rw.lastViewedHours,
            invitesSent: rw && rw.invitesSent,
            unansweredInvites: rw && rw.unansweredInvites,
            interviewing: rw && rw.interviewing,
            hiredCount: rw && rw.hiredCount,
            shortlistedCount: rw && rw.shortlistedCount,
            archivedCount: rw && rw.archivedCount,
            isScreenedWave: rw && rw.isScreenedWave,
            isLateLocked: rw && rw.isLateLocked
          }
        : null
    });
  }

  function cacheDetailScore(job, result) {
    const keys = detailCacheKeys(job, result);
    if (!keys.length) return;
    const entry = {
      job,
      result,
      signature: scoreSignature(result)
    };
    keys.forEach((key) => {
      detailScoreCache.delete(key);
      detailScoreCache.set(key, entry);
    });
    while (detailScoreCache.size > DETAIL_SCORE_CACHE_MAX) {
      detailScoreCache.delete(detailScoreCache.keys().next().value);
    }
  }

  function cachedDetailScoreForKey(value) {
    const key = normalizedJobKey(value);
    return key ? detailScoreCache.get(key) || null : null;
  }

  function cachedDetailScoreForJob(job) {
    if (!job || job.context !== "job") return null;
    const keys = detailCacheKeys(job, { jobId: job.jobId });
    for (const key of keys) {
      const entry = detailScoreCache.get(key);
      if (entry) return entry;
    }
    return null;
  }

  function cacheListJob(job) {
    const keys = detailCacheKeys(job, { jobId: job && job.jobId });
    keys.forEach((key) => {
      listJobCache.delete(key);
      listJobCache.set(key, job);
    });
    while (listJobCache.size > LIST_CACHE_MAX) {
      listJobCache.delete(listJobCache.keys().next().value);
    }
  }

  function cachedListJobForJob(job) {
    const keys = detailCacheKeys(job, { jobId: job && job.jobId });
    for (const key of keys) {
      const cached = listJobCache.get(key);
      if (cached) return cached;
    }
    return null;
  }

  function liveCardStateForJobId(value) {
    if (!hasDom) return null;
    const key = normalizedJobKey(value);
    if (!key) return null;
    for (const panel of document.querySelectorAll(".uwe-card-panel[data-uwe-job-id]")) {
      if (normalizedJobKey(panel.getAttribute("data-uwe-job-id")) !== key) continue;
      const state = cardRenderState.get(panel);
      if (state) return state;
    }
    return null;
  }

  function clearCaches() {
    detailScoreCache.clear();
    listJobCache.clear();
    manualCardCollapseState.clear();
    visibleBoostJobs.clear();
  }

  function discoverListJobForDetail(job) {
    if (!hasDom) return null;
    const expectedKeys = new Set(detailCacheKeys(job, { jobId: job && job.jobId }));
    if (!expectedKeys.size) return null;
    const detailRoot = detailPanelModule.findDetailRoot(document);
    for (const card of UWE.findJobCards(document)) {
      if (detailRoot && (card === detailRoot || detailRoot.contains(card))) continue;
      const candidate = UWE.parseJobCard(card);
      cacheListJob(candidate);
      const candidateKeys = detailCacheKeys(candidate, { jobId: candidate.jobId });
      if (candidateKeys.some((key) => expectedKeys.has(key))) return candidate;
    }
    return null;
  }

  function boostBidsEnabled() {
    return Boolean(boostLoader) && settings.showBoostBids !== false;
  }

  function boostBadge(jobId, jobArg, resultArg, opts) {
    const options = opts || {};
    const activeSettings = options.settings || settings;
    const translate = options.t || t;
    const loader = options.boostLoader || boostLoader;
    if (jobArg && jobArg.context && jobArg.context !== "job") return "";
    if (!loader || activeSettings.showBoostBids === false || !loader.jobRef(jobId)) {
      return "";
    }
    const state = options.boostState !== undefined ? options.boostState : loader.get(jobId);
    const fallback = !jobArg || !resultArg
      ? cachedDetailScoreForKey(jobId) || liveCardStateForJobId(jobId)
      : null;
    const described = clientSignals.describeBoostBadge(
      jobArg || (fallback && fallback.job) || null,
      resultArg || (fallback && fallback.result) || null,
      state,
      activeSettings,
      translate
    );
    const modifier = described.tone === "prime"
      ? "uwe-badge--boost uwe-badge--boost-prime"
      : "uwe-badge--boost";
    const minBoostAttr = Number.isFinite(described.minRoiBoost)
      ? ` data-uwe-min-boost="${described.minRoiBoost}"`
      : "";
    return helpers
      .badge("", described.value, modifier, described.help)
      .replace('class="uwe-badge', `data-uwe-boost${minBoostAttr} class="uwe-badge`);
  }

  // The reviewed job loads its boosted bids right away, ahead of the cards.
  function requestSidebarBoost(jobId) {
    if (!boostBidsEnabled() || !boostLoader.jobRef(jobId)) return;
    sidebarBoostJobId = jobId;
    boostLoader.request(jobId, { priority: true });
  }

  // The AI should see the same boosted bids the cards show, so fetch them for
  // the reviewed job first (ahead of the card queue) and wait briefly.
  async function boostBidsForAi(jobId) {
    if (!boostBidsEnabled() || !boostLoader.jobRef(jobId)) return null;
    priorityBoostJobs.add(jobId);
    boostLoader.request(jobId, { priority: true });
    const deadline = Date.now() + 8000;
    let state = boostLoader.get(jobId);
    while ((!state || state.status === "loading") && Date.now() < deadline) {
      await new Promise((resolve) => window.setTimeout(resolve, 150));
      state = boostLoader.get(jobId);
    }
    priorityBoostJobs.delete(jobId);
    updateBoostBadges(jobId);
    if (!state || state.status === "loading") return { status: "unavailable" };
    if (state.status === "error") return { status: "error", error: state.error };
    return {
      status: "ok",
      unit: "Connects",
      topBoostedBids: state.bids.slice(0, 4).map((bid) => bid.amount),
      boostedProposalsInTop: state.bids.length
    };
  }

  function isPanelCollapsed(panel) {
    return Boolean(panel && panel.classList && panel.classList.contains("uwe-card-panel--collapsed"));
  }

  function hasOtherActiveBoostPanel(jobId, excludePanel) {
    if (!hasDom || !jobId) return false;
    for (const el of document.querySelectorAll(".uwe-card-panel[data-uwe-job-id]")) {
      if (el !== excludePanel && el.isConnected && el.getAttribute("data-uwe-job-id") === jobId && !isPanelCollapsed(el)) {
        return true;
      }
    }
    return false;
  }

  function observeBoost(panel) {
    if (!boostObserver || !boostBidsEnabled() || !panel) return;
    if (isPanelCollapsed(panel)) return;
    const entry = cardRenderState.get(panel);
    if (entry && entry.job && entry.job.context && entry.job.context !== "job") return;
    const jobId = panel.getAttribute && panel.getAttribute("data-uwe-job-id");
    if (!boostLoader.jobRef(jobId)) return;
    boostObserver.observe(panel);
  }

  function unobserveBoost(panel, jobId) {
    if (boostObserver && panel) {
      boostObserver.unobserve(panel);
    }
    const targetId =
      jobId || (panel && panel.getAttribute && panel.getAttribute("data-uwe-job-id")) || "";
    if (targetId && !hasOtherActiveBoostPanel(targetId, panel)) {
      visibleBoostJobs.delete(targetId);
    }
  }

  function handleBoostVisibility(entries) {
    entries.forEach((entry) => {
      const panel = entry.target;
      const jobId = (panel && panel.getAttribute && panel.getAttribute("data-uwe-job-id")) || "";
      if (!panel || !panel.isConnected || isPanelCollapsed(panel)) {
        unobserveBoost(panel, jobId);
        return;
      }
      if (entry.isIntersecting) {
        visibleBoostJobs.add(jobId);
        boostLoader.request(jobId);
      } else if (!hasOtherActiveBoostPanel(jobId, panel)) {
        visibleBoostJobs.delete(jobId);
      }
    });
  }

  function updateBoostBadges(jobId) {
    if (!hasDom || !jobId) return;
    const detailEntry = cachedDetailScoreForKey(jobId);
    let fallbackHtml = null;
    const getFallbackHtml = () => {
      if (fallbackHtml === null) fallbackHtml = boostBadge(jobId);
      return fallbackHtml;
    };
    document.querySelectorAll(".uwe-card-panel[data-uwe-job-id]").forEach((panel) => {
      if (panel.getAttribute("data-uwe-job-id") !== jobId) return;
      if (isPanelCollapsed(panel)) return;
      const entry = detailEntry || cardRenderState.get(panel);
      const html = entry ? boostBadge(jobId, entry.job, entry.result) : getFallbackHtml();
      const current = panel.querySelector("[data-uwe-boost]");
      if (current) {
        if (html) {
          current.outerHTML = html;
        } else {
          current.remove();
        }
      } else if (html) {
        const anchor = panel.querySelector(
          "[data-uwe-card-toggle], .uwe-card-panel__sub"
        );
        if (anchor) anchor.insertAdjacentHTML("beforebegin", html);
        else panel.insertAdjacentHTML("beforeend", html);
      }
    });
    let shouldRefreshSidebar = false;
    document.querySelectorAll(".uwe-sidebar[data-uwe-job-id]").forEach((sidebar) => {
      if (sidebar.getAttribute("data-uwe-job-id") !== jobId) return;
      shouldRefreshSidebar = true;
      const html = getFallbackHtml();
      sidebar.querySelectorAll("[data-uwe-boost]").forEach((current) => {
        if (html) {
          current.outerHTML = html;
        } else {
          current.remove();
        }
      });
    });
    const boostState = boostLoader ? boostLoader.get(jobId) : null;
    if (
      shouldRefreshSidebar &&
      detailPanel &&
      boostState &&
      (boostState.status === "done" || boostState.status === "error")
    ) {
      detailPanel.renderDetailSidebar().catch(() => null);
    }
  }

  function isJobHref(href) {
    const raw = String(href || "").trim();
    if (!raw) return false;
    try {
      const base =
        hasDom && window.location && /^https?:/i.test(window.location.href)
          ? window.location.href
          : "https://www.upwork.com/";
      const parsed = new URL(raw, base);
      return (
        /^\/jobs\/[^/?#]+/.test(parsed.pathname) ||
        /\/details\/~[A-Za-z0-9_]+/.test(parsed.pathname)
      );
    } catch (_) {
      return /^(?:https?:\/\/[^/]+)?(?:\/jobs\/[^/?#]+|\/[^?#]*\/details\/~[A-Za-z0-9_]+)/.test(
        raw
      );
    }
  }

  function isAnchorTarget(card) {
    if (!card || !card.matches) return false;
    if (card.matches("a[href]") && card.getAttribute) {
      return isJobHref(card.getAttribute("href"));
    }
    return Boolean(card.matches("a[href*='/jobs/'], a[href*='/details/~']"));
  }

  function collapseOverrideKey(job, result) {
    return normalizedJobKey(
      (result && result.jobId) || (job && (job.jobId || job.url)) || ""
    );
  }

  function getManualCollapseOverride(card, job, result) {
    const key = collapseOverrideKey(job, result);
    if (key) {
      return manualCardCollapseState.has(key)
        ? manualCardCollapseState.get(key)
        : undefined;
    }
    if (card && manualCardElementState.has(card)) {
      return manualCardElementState.get(card);
    }
    return undefined;
  }

  function setManualCollapseOverride(card, job, result, collapsed) {
    const key = collapseOverrideKey(job, result);
    if (key) {
      manualCardCollapseState.set(key, Boolean(collapsed));
      return;
    }
    if (card && typeof card === "object") {
      manualCardElementState.set(card, Boolean(collapsed));
    }
  }

  function shouldAutoCollapseCard(card, job, result, activeSettings, detailRoot) {
    const cfg = activeSettings || settings;
    if (!cfg || cfg.experimentalAutoCollapse !== true) return false;
    if (!job || job.context !== "job") return false;
    if (isAnchorTarget(card)) return false;
    if (
      detailRoot &&
      card &&
      (card === detailRoot ||
        (detailRoot.contains && detailRoot.contains(card)) ||
        (card.contains && card.contains(detailRoot)))
    ) {
      return false;
    }
    if (card && card.querySelector && card.querySelector(".uwe-sidebar")) {
      return false;
    }
    const threshold = Number.isFinite(Number(cfg.autoCollapseThreshold))
      ? Number(cfg.autoCollapseThreshold)
      : 58;
    return Boolean(
      result &&
        (Number(result.overallScore) < threshold ||
          result.recommendedAction === "pass")
    );
  }

  function formatCompactRate(value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return "";
    return String(Math.round(n));
  }

  function deterrentTagsForCard(job, result, translate, loc) {
    const tags = [];
    const seen = new Set();
    const pushTag = (text) => {
      const value = helpers.cleanText ? helpers.cleanText(text) : String(text || "").trim();
      if (!value) return;
      const key = value.toLowerCase();
      if (seen.has(key) || tags.length >= 2) return;
      seen.add(key);
      tags.push(value.length > 38 ? `${value.slice(0, 37)}…` : value);
    };

    const intel = result && result.clientIntel;
    if (intel && (intel.budgetAnchor === "bait_budget" || intel.budgetAnchor === "low_history")) {
      if (intel.medianPaidHourly !== null && intel.medianPaidHourly !== undefined) {
        pushTag(
          translate("collapse.tag.medianPaid", {
            rate: formatCompactRate(intel.medianPaidHourly)
          })
        );
      } else if (intel.avgPaidHourly !== null && intel.avgPaidHourly !== undefined) {
        pushTag(
          translate("collapse.tag.avgPaid", {
            rate: formatCompactRate(intel.avgPaidHourly)
          })
        );
      }
    }
    if (intel && intel.jssSignal === "red_flag") {
      pushTag(translate("collapse.tag.jssRisk"));
    }
    if (
      job &&
      job.clientHireRate !== null &&
      job.clientHireRate !== undefined &&
      Number(job.clientHireRate) < 40
    ) {
      pushTag(
        translate("collapse.tag.hireRate", {
          rate: Math.round(Number(job.clientHireRate))
        })
      );
    }
    if (
      job &&
      (job.proposalCountBucket === "extreme" ||
        job.proposalCountBucket === "high" ||
        Number(job.proposalCount) >= 20)
    ) {
      pushTag(
        translate("collapse.tag.proposals", {
          count: job.proposalCountLabel || `${job.proposalCount}`
        })
      );
    }
    if (job && job.clientPaymentVerified === false) {
      pushTag(translate("collapse.tag.unverified"));
    }

    const fallbackReasons = [
      ...((result && result.riskNotes) || []),
      ...((result && result.negativeReasons) || [])
    ];
    for (const item of fallbackReasons) {
      if (tags.length >= 2) break;
      const localized = loc(item);
      if (localized) pushTag(localized);
    }
    return tags;
  }

  function renderCollapsedCardPanelHtml(job, result, isCollapsed, opts) {
    const options = opts || {};
    const translate = options.t || t;
    const loc = options.localize || localize;
    const activeSettings = options.settings || settings;
    const helpFn =
      options.scoreHelp ||
      ((metric, res) => helpers.scoreHelp(metric, res, activeSettings, translate));
    const toggleHtml = `<button type="button" class="uwe-collapse-toggle" data-uwe-card-toggle aria-expanded="${
      isCollapsed ? "false" : "true"
    }">${helpers.escapeHtml(
      translate(isCollapsed ? "collapse.expand" : "collapse.collapse")
    )}</button>`;

    if (!isCollapsed) {
      return renderCardBadgesHtml(job, result, { ...options, trailingPrimaryHtml: toggleHtml });
    }

    const tags = deterrentTagsForCard(job, result, translate, loc);
    const tagsHtml = tags.length
      ? `<span class="uwe-collapse-tags">${tags
          .map((tag) => `<span class="uwe-collapse-tag">${helpers.escapeHtml(tag)}</span>`)
          .join("")}</span>`
      : "";
    const title = (job && job.title) || "Untitled job";
    return [
      helpers.verdictBadge(result, {
        t: translate,
        localize: loc,
        scoreHelp: helpFn,
        settings: activeSettings
      }),
      `<span class="uwe-collapse-title" title="${helpers.escapeHtml(
        title
      )}">${helpers.escapeHtml(title)}</span>`,
      tagsHtml,
      toggleHtml
    ].join("");
  }

  function activeDetailRoot(doc) {
    if (!doc || !UWE.isLikelyDetailPage || !UWE.isLikelyDetailPage(doc)) {
      return null;
    }
    return detailPanelModule.findDetailRoot
      ? detailPanelModule.findDetailRoot(doc)
      : null;
  }

  function applyCardCollapseState(card, panel, job, result, opts) {
    const options = opts || {};
    const activeSettings = options.settings || settings;
    const autoCollapseEnabled = Boolean(
      activeSettings && activeSettings.experimentalAutoCollapse === true
    );
    const detailRoot = !autoCollapseEnabled
      ? null
      : options.detailRoot !== undefined
        ? options.detailRoot
        : hasDom
          ? activeDetailRoot(document)
          : null;
    const eligible = shouldAutoCollapseCard(card, job, result, activeSettings, detailRoot);
    const override = eligible ? getManualCollapseOverride(card, job, result) : undefined;
    const isCollapsed = eligible ? (override !== undefined ? override : true) : false;

    if (card && card.classList) {
      card.classList.toggle("uwe-job-card--collapsed", isCollapsed);
    }
    if (panel && panel.classList) {
      panel.classList.toggle("uwe-card-panel--collapsed", isCollapsed);
      panel.classList.toggle("uwe-card-panel--collapsible", eligible);
    }
    panel.innerHTML = eligible
      ? renderCollapsedCardPanelHtml(job, result, isCollapsed, options)
      : renderCardBadgesHtml(job, result, options);
    const renderEntry = {
      card,
      panel,
      job,
      result,
      options,
      fromDom: Boolean(options.fromDom),
      rawJobId: options.rawJobId || "",
      rawText: options.rawText || ""
    };
    if (card && typeof card === "object") cardRenderState.set(card, renderEntry);
    if (panel && typeof panel === "object") cardRenderState.set(panel, renderEntry);
    return { eligible, isCollapsed };
  }

  function collectRawText(node, parts) {
    if (!node) return;
    if (node.nodeType === 3) {
      if (node.nodeValue) parts.push(node.nodeValue);
      return;
    }
    if (
      node.classList &&
      (node.classList.contains("uwe-card-panel") ||
        node.classList.contains("uwe-sidebar"))
    ) {
      return;
    }
    if (node.childNodes && node.childNodes.length) {
      for (const child of node.childNodes) collectRawText(child, parts);
    } else if (node.textContent) {
      parts.push(node.textContent);
    }
  }

  function rawCardJobId(card) {
    if (!card) return "";
    const direct =
      (card.getAttribute &&
        (card.getAttribute("data-ev-job-uid") || card.getAttribute("data-job-id"))) ||
      "";
    if (direct && String(direct).trim().startsWith("~")) return normalizedJobKey(direct);
    if (isAnchorTarget(card)) {
      return normalizedJobKey(card.getAttribute && card.getAttribute("href"));
    }
    if (card.querySelectorAll) {
      const links = card.querySelectorAll("a[href]");
      for (const link of links) {
        if (link.closest && link.closest(".uwe-card-panel, .uwe-sidebar")) continue;
        const href = link.getAttribute && link.getAttribute("href");
        if (!isJobHref(href)) continue;
        const id = normalizedJobKey(href);
        if (id && id.startsWith("~")) return id;
      }
      const uidNodes = card.querySelectorAll("[data-ev-job-uid], [data-job-id]");
      for (const node of uidNodes) {
        if (node.closest && node.closest(".uwe-card-panel, .uwe-sidebar")) continue;
        const uid = node.getAttribute("data-ev-job-uid") || node.getAttribute("data-job-id");
        if (uid) return normalizedJobKey(uid);
      }
    }
    return direct ? normalizedJobKey(direct) : "";
  }

  function cardSignature(card) {
    const parts = [];
    collectRawText(card, parts);
    const joined = parts.join(" ");
    const rawText = UWE.cleanText ? UWE.cleanText(joined) : joined.replace(/\s+/g, " ").trim();
    const rawJobId = rawCardJobId(card);
    return { rawJobId, rawText, sig: `${rawJobId}|${rawText}` };
  }

  function toggleCardCollapse(button, opts) {
    if (!button || !button.closest) return false;
    const panel = button.closest(".uwe-card-panel");
    const card = panel && panel.parentElement;
    if (!panel || !card) return false;
    let state = cardRenderState.get(card);
    if (!state) return false;
    const wasCollapsed = Boolean(
      card.classList && card.classList.contains("uwe-job-card--collapsed")
    );
    if (hasDom && state.fromDom && UWE.parseJobCard) {
      const liveSig = cardSignature(card);
      if (liveSig.rawJobId !== state.rawJobId || liveSig.rawText !== state.rawText) {
        renderJobCard(card);
        state = cardRenderState.get(card);
        if (!state || !panel.classList.contains("uwe-card-panel--collapsible")) {
          return false;
        }
        if (!wasCollapsed && card.classList.contains("uwe-job-card--collapsed")) {
          return true;
        }
      }
    }
    const currentlyCollapsed = Boolean(
      card.classList && card.classList.contains("uwe-job-card--collapsed")
    );
    const nextCollapsed = !currentlyCollapsed;
    const activeOptions = opts || state.options;
    const jobId = (state.result && state.result.jobId) || "";
    setManualCollapseOverride(card, state.job, state.result, nextCollapsed);
    applyCardCollapseState(card, panel, state.job, state.result, activeOptions);
    card.setAttribute("data-uwe-text", state.rawJobId || "1");
    const activeLoader = (activeOptions && activeOptions.boostLoader) || boostLoader;
    if (nextCollapsed) {
      unobserveBoost(panel, jobId);
    } else if (jobId) {
      observeBoost(panel);
      const activeSettings = (activeOptions && activeOptions.settings) || settings;
      if (
        activeLoader &&
        activeSettings.showBoostBids !== false &&
        (!activeLoader.jobRef || activeLoader.jobRef(jobId))
      ) {
        visibleBoostJobs.add(jobId);
        activeLoader.request(jobId);
      }
    }
    return nextCollapsed;
  }

  function findExistingCardPanel(card) {
    if (isAnchorTarget(card)) {
      const previous = card.previousElementSibling;
      return previous && previous.classList.contains("uwe-card-panel")
        ? previous
        : null;
    }
    return card.querySelector(":scope > .uwe-card-panel");
  }

  function insertCardPanel(card, panel) {
    if (isAnchorTarget(card) && card.parentElement) {
      card.parentElement.insertBefore(panel, card);
      return;
    }
    card.insertBefore(panel, card.firstChild);
  }

  function renderJobCard(card) {
    const hasMarker = Boolean(card.getAttribute("data-uwe-text"));
    const { rawJobId, rawText } = cardSignature(card);
    const existing = findExistingCardPanel(card);
    const collapseSig = `${Boolean(settings.experimentalAutoCollapse)}:${settings.autoCollapseThreshold || 58}`;
    const existingJobId = (existing && existing.getAttribute("data-uwe-job-id")) || "";
    const existingState = cardRenderState.get(card);
    const cachedExistingScore =
      existing && cachedDetailScoreForKey(existingJobId);
    const existingHasFreshDetailScore =
      cachedExistingScore &&
      existing.getAttribute("data-uwe-score-source") === "detail" &&
      existing.getAttribute("data-uwe-score-signature") === cachedExistingScore.signature;
    if (
      hasMarker &&
      existing &&
      existingState &&
      existingState.rawText === rawText &&
      existingState.rawJobId === rawJobId &&
      (!rawJobId || normalizedJobKey(existingJobId) === rawJobId) &&
      existing.getAttribute("data-uwe-collapse-sig") === collapseSig &&
      (!cachedExistingScore || existingHasFreshDetailScore)
    ) {
      applyTheme(existing);
      return;
    }

    const previousJobId = existingJobId;
    const job = UWE.parseJobCard(card);
    cacheListJob(job);
    const cachedScore = cachedDetailScoreForJob(job);
    const effectiveJob = cachedScore
      ? UWE.mergeJobSignals
        ? { ...UWE.mergeJobSignals(cachedScore.job, job), context: job.context }
        : cachedScore.job
      : job;
    const result = cachedScore ? cachedScore.result : score(effectiveJob);
    const panel = existing || document.createElement("div");
    if (existing && previousJobId && previousJobId !== (result.jobId || "")) {
      unobserveBoost(existing, previousJobId);
    }
    panel.className = `uwe-card-panel uwe-card-panel--${result.recommendedAction}`;
    applyTheme(panel);
    panel.setAttribute("data-uwe-job-id", result.jobId || "");
    panel.setAttribute("data-uwe-score-source", cachedScore ? "detail" : "list");
    panel.setAttribute(
      "data-uwe-score-signature",
      cachedScore ? cachedScore.signature : scoreSignature(result)
    );
    panel.setAttribute("data-uwe-collapse-sig", collapseSig);

    const { isCollapsed } = applyCardCollapseState(card, panel, effectiveJob, result, {
      fromDom: true,
      rawJobId,
      rawText
    });

    if (!existing) {
      insertCardPanel(card, panel);
    }
    if (isCollapsed) {
      unobserveBoost(panel, result.jobId);
    } else {
      observeBoost(panel);
      if (boostLoader && visibleBoostJobs.has(result.jobId)) {
        // A re-render does not fire the visibility observer again, so refresh
        // cards that are already on screen (for example after the cache expires).
        boostLoader.request(result.jobId);
      }
    }
    card.setAttribute("data-uwe-text", rawJobId || "1");
  }

  function renderListBadges() {
    if (!hasDom || !UWE.findJobCards) return;
    UWE.findJobCards(document).forEach(renderJobCard);
  }

  const detailPanel = detailPanelModule.createDetailPanelController
    ? detailPanelModule.createDetailPanelController({
        t,
        localize,
        getSettings: () => settings,
        currentTheme,
        applyTheme,
        sendMessage,
        score,
        scoreSignature,
        scoreHelp,
        boostBadge,
        getBoostState: (jobId) => (boostBidsEnabled() ? boostLoader.get(jobId) : null),
        requestSidebarBoost,
        boostBidsForAi,
        cacheDetailScore,
        cachedListJobForJob,
        discoverListJobForDetail
      })
    : null;

  function invalidateRenderedScores() {
    cancelListRender();
    clearCaches();
    if (hasDom) {
      if (boostObserver) {
        document.querySelectorAll(".uwe-card-panel").forEach((panel) => {
          boostObserver.unobserve(panel);
        });
      }
      document.querySelectorAll(".uwe-job-card--collapsed").forEach((element) => {
        element.classList.remove("uwe-job-card--collapsed");
      });
      document.querySelectorAll("[data-uwe-text]").forEach((element) => {
        element.removeAttribute("data-uwe-text");
      });
    }
    if (detailPanel) detailPanel.resetSignature();
  }

  function scheduleRender() {
    if (!hasDom) return;
    window.clearTimeout(renderTimer);
    renderTimer = window.setTimeout(() => {
      if (currentUrl !== window.location.href) {
        currentUrl = window.location.href;
      }
      if (detailPanel) {
        detailPanel.renderDetailSidebar().catch(() => null);
      }
      scheduleListRender();
    }, 180);
  }

  function scheduleListRender() {
    if (!hasDom || listRenderHandle !== null) return;
    const run = () => {
      listRenderHandle = null;
      listRenderUsesIdleCallback = false;
      renderListBadges();
    };
    if (typeof window.requestIdleCallback === "function") {
      listRenderUsesIdleCallback = true;
      listRenderHandle = window.requestIdleCallback(run, { timeout: 500 });
      return;
    }
    listRenderHandle = window.setTimeout(run, 0);
  }

  function cancelListRender() {
    if (!hasDom || listRenderHandle === null) return;
    if (listRenderUsesIdleCallback && typeof window.cancelIdleCallback === "function") {
      window.cancelIdleCallback(listRenderHandle);
    } else {
      window.clearTimeout(listRenderHandle);
    }
    listRenderHandle = null;
    listRenderUsesIdleCallback = false;
  }

  function isExtensionElement(node) {
    if (!node || typeof Node === "undefined") return false;
    const element = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
    if (!element || element.nodeType !== Node.ELEMENT_NODE) return false;
    return Boolean(
      element.closest &&
        element.closest(".uwe-sidebar, .uwe-card-panel, .uwe-badge")
    );
  }

  function isExtensionMutation(mutation) {
    if (isExtensionElement(mutation.target)) return true;
    const added = Array.from(mutation.addedNodes || []);
    const removed = Array.from(mutation.removedNodes || []);
    const touched = added
      .concat(removed)
      .filter((node) => typeof Node !== "undefined" && node.nodeType === Node.ELEMENT_NODE);
    return touched.length > 0 && touched.every(isExtensionElement);
  }

  function bindScoreHelpEvents() {
    ["mouseover", "focusin"].forEach((type) => {
      document.addEventListener(type, (event) => {
        const trigger = event.target.closest && event.target.closest(".uwe-score-help");
        if (trigger && detailPanelModule.positionScoreTip) {
          detailPanelModule.positionScoreTip(trigger, window);
        }
      });
    });

    // Capture phase intercepts clicks before Upwork's card-level click handler
    // can open the job slider when expanding or collapsing a card in place.
    document.addEventListener(
      "click",
      (event) => {
        const target = event.target;
        if (!target || !target.closest) return;
        const collapseTarget =
          target.closest("[data-uwe-card-toggle]") ||
          (!target.closest(".uwe-score-help") && target.closest(".uwe-card-panel--collapsed"));
        if (!collapseTarget) return;
        event.preventDefault();
        event.stopPropagation();
        toggleCardCollapse(collapseTarget);
      },
      true
    );

    document.addEventListener("click", (event) => {
      const trigger = event.target.closest && event.target.closest(".uwe-score-help");
      document.querySelectorAll(".uwe-score-help.is-open").forEach((element) => {
        if (element !== trigger) element.classList.remove("is-open");
      });
      if (!trigger) return;
      trigger.classList.toggle("is-open");
      if (detailPanelModule.positionScoreTip) {
        detailPanelModule.positionScoreTip(trigger, window);
      }
    });

    document.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      const trigger = event.target.closest && event.target.closest(".uwe-score-help");
      if (!trigger) return;
      event.preventDefault();
      trigger.click();
    });
  }

  if (runtime && runtime.onMessage) {
    runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (message && message.type === "SETTINGS_UPDATED" && message.settings) {
        settings = message.settings;
        invalidateRenderedScores();
        scheduleRender();
        return false;
      }
      if (message && message.type === "AI_ANALYZE_STREAM_EVENT") {
        if (detailPanel) detailPanel.handleAiStreamEvent(message);
        return false;
      }
      if (message && message.type === "REQUEST_PROFILE_SNAPSHOT") {
        if (!UWE.isLikelyProfilePage || !UWE.isLikelyProfilePage(document)) {
          sendResponse({
            ok: false,
            error: "Open your Upwork freelancer profile page first."
          });
          return false;
        }
        sendResponse({
          ok: true,
          profile: UWE.parseFreelancerProfile(document)
        });
        return false;
      }
      return false;
    });
  }

  async function init() {
    if (boostLoader) {
      window.addEventListener("message", boostLoader.handleMessage);
    }
    await loadSettings();
    scheduleRender();
    bindScoreHelpEvents();

    const observer = new MutationObserver((mutations) => {
      if (mutations.length && mutations.every(isExtensionMutation)) {
        return;
      }
      scheduleRender();
    });
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["href", "data-ev-job-uid", "data-job-id"]
    });

    window.addEventListener("popstate", scheduleRender);
    window.addEventListener("hashchange", scheduleRender);
    window.addEventListener("resize", scheduleRender);
    if (window.navigation && window.navigation.addEventListener) {
      window.navigation.addEventListener("navigate", scheduleRender);
    }
    window.addEventListener(
      "scroll",
      () => {
        if (detailPanelModule.positionSidebar) {
          detailPanelModule.positionSidebar(document.querySelector(".uwe-sidebar"), document, window);
        }
      },
      { passive: true }
    );
  }

  if (hasDom && document.documentElement) {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", init, { once: true });
    } else {
      init();
    }
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = {
      CONTENT_SCRIPT_VERSION,
      normalizedJobKey,
      detailCacheKeys,
      scoreSignature,
      cacheDetailScore,
      cachedDetailScoreForKey,
      cachedDetailScoreForJob,
      cacheListJob,
      cachedListJobForJob,
      clearCaches,
      boostBadge,
      cardSignature,
      renderCardBadgesHtml,
      activeDetailRoot,
      shouldAutoCollapseCard,
      deterrentTagsForCard,
      renderCollapsedCardPanelHtml,
      applyCardCollapseState,
      toggleCardCollapse,
      isExtensionElement,
      isExtensionMutation
    };
  }
})(typeof globalThis !== "undefined" ? globalThis : window);
