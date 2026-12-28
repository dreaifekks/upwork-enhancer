(function attachContentScript(root) {
  const CONTENT_SCRIPT_VERSION = "0.2.1";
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

  let settings = UWE.publicSettings
    ? UWE.publicSettings(UWE.DEFAULT_SETTINGS)
    : UWE.DEFAULT_SETTINGS || { language: "en", theme: "auto", weights: {}, thresholds: {}, api: {} };
  let renderTimer = null;
  let listRenderHandle = null;
  let listRenderUsesIdleCallback = false;
  let currentUrl = hasDom && window.location ? window.location.href : "";
  const detailScoreCache = new Map();
  const listJobCache = new Map();
  const visibleBoostJobs = new Set();
  const priorityBoostJobs = new Set();
  let sidebarBoostJobId = "";
  const DETAIL_SCORE_CACHE_MAX = 30;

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

  function renderCardBadgesHtml(job, result, opts) {
    const options = opts || {};
    const translate = options.t || t;
    const loc = options.localize || localize;
    const activeSettings = options.settings || settings;
    const helpFn = options.scoreHelp || ((metric, res) => helpers.scoreHelp(metric, res, activeSettings, translate));
    const boostHtml = typeof options.boostBadge === "function"
      ? options.boostBadge(result.jobId)
      : options.boostBadgeHtml !== undefined
      ? options.boostBadgeHtml
      : boostBadge(result.jobId);
    return [
      helpers.contextBadge(job, translate),
      helpers.verdictBadge(result, { t: translate, localize: loc, scoreHelp: helpFn, settings: activeSettings }),
      helpers.metricBadges(result, { t: translate, scoreHelp: helpFn, settings: activeSettings }),
      boostHtml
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
    return (UWE.extractJobIdFromUrl && UWE.extractJobIdFromUrl(raw)) || raw;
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
      missingSignals: result.missingSignals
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
    while (listJobCache.size > DETAIL_SCORE_CACHE_MAX * 2) {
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

  function clearCaches() {
    detailScoreCache.clear();
    listJobCache.clear();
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

  function boostBadge(jobId) {
    if (!boostBidsEnabled() || !boostLoader.jobRef(jobId)) return "";
    const state = boostLoader.get(jobId);
    let value = "…";
    let help = t("boost.loading");
    if (state && state.status === "done") {
      value = state.bids.length ? UWE.boostBids.formatBids(state.bids) : "—";
      help = state.bids.length ? t("boost.help") : t("boost.none");
    } else if (state && state.status === "error") {
      value = "—";
      help = t("boost.error", { error: state.error });
    }
    return helpers
      .badge(t("badge.boost"), value, "uwe-badge--boost", help)
      .replace('class="uwe-badge', 'data-uwe-boost class="uwe-badge');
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

  function observeBoost(panel) {
    if (!boostObserver || !boostBidsEnabled()) return;
    if (!boostLoader.jobRef(panel.getAttribute("data-uwe-job-id"))) return;
    boostObserver.observe(panel);
  }

  function handleBoostVisibility(entries) {
    entries.forEach((entry) => {
      const jobId = entry.target.getAttribute("data-uwe-job-id") || "";
      if (!entry.target.isConnected) {
        boostObserver.unobserve(entry.target);
        visibleBoostJobs.delete(jobId);
        return;
      }
      if (entry.isIntersecting) {
        visibleBoostJobs.add(jobId);
        boostLoader.request(jobId);
      } else {
        visibleBoostJobs.delete(jobId);
      }
    });
  }

  function updateBoostBadges(jobId) {
    if (!hasDom || !jobId) return;
    const html = boostBadge(jobId);
    document.querySelectorAll(".uwe-card-panel[data-uwe-job-id]").forEach((panel) => {
      if (panel.getAttribute("data-uwe-job-id") !== jobId) return;
      const current = panel.querySelector("[data-uwe-boost]");
      if (current) {
        if (html) {
          current.outerHTML = html;
        } else {
          current.remove();
        }
      } else if (html) {
        panel.insertAdjacentHTML("beforeend", html);
      }
    });
    document.querySelectorAll(".uwe-sidebar[data-uwe-job-id]").forEach((sidebar) => {
      if (sidebar.getAttribute("data-uwe-job-id") !== jobId) return;
      sidebar.querySelectorAll("[data-uwe-boost]").forEach((current) => {
        if (html) {
          current.outerHTML = html;
        } else {
          current.remove();
        }
      });
    });
  }

  function isAnchorTarget(card) {
    return Boolean(card && card.matches && card.matches("a[href*='/jobs/']"));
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
    const previousText = card.getAttribute("data-uwe-text") || "";
    const nextText = UWE.cleanText(card.textContent).slice(0, 1200);
    const existing = findExistingCardPanel(card);
    const cachedExistingScore =
      existing && cachedDetailScoreForKey(existing.getAttribute("data-uwe-job-id"));
    const existingHasFreshDetailScore =
      cachedExistingScore &&
      existing.getAttribute("data-uwe-score-source") === "detail" &&
      existing.getAttribute("data-uwe-score-signature") === cachedExistingScore.signature;
    if (
      previousText === nextText &&
      existing &&
      (!cachedExistingScore || existingHasFreshDetailScore)
    ) {
      applyTheme(existing);
      return;
    }

    const job = UWE.parseJobCard(card);
    cacheListJob(job);
    const cachedScore = cachedDetailScoreForJob(job);
    const result = cachedScore ? cachedScore.result : score(job);
    const panel = existing || document.createElement("div");
    panel.className = `uwe-card-panel uwe-card-panel--${result.recommendedAction}`;
    applyTheme(panel);
    panel.setAttribute("data-uwe-job-id", result.jobId || "");
    panel.setAttribute("data-uwe-score-source", cachedScore ? "detail" : "list");
    panel.setAttribute(
      "data-uwe-score-signature",
      cachedScore ? cachedScore.signature : scoreSignature(result)
    );
    panel.innerHTML = renderCardBadgesHtml(job, result);

    if (!existing) {
      insertCardPanel(card, panel);
    }
    observeBoost(panel);
    if (boostLoader && visibleBoostJobs.has(result.jobId)) {
      // A re-render does not fire the visibility observer again, so refresh
      // cards that are already on screen (for example after the cache expires).
      boostLoader.request(result.jobId);
    }
    card.setAttribute("data-uwe-text", nextText);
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
    if (!node || typeof Node === "undefined" || node.nodeType !== Node.ELEMENT_NODE) {
      return false;
    }
    return Boolean(
      node.closest &&
        node.closest(".uwe-sidebar, .uwe-card-panel, .uwe-badge")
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
      subtree: true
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
      renderCardBadgesHtml,
      isExtensionElement,
      isExtensionMutation
    };
  }
})(typeof globalThis !== "undefined" ? globalThis : window);
