(function attachContentDetailPanel(root) {
  const namespace = root.UpworkEnhancer || {};
  const SIDEBAR_NARROW_WIDTH = 520;
  const DETAIL_DRAFT_CACHE_MAX = 30;

  function helpers() {
    if (namespace.sidebarTemplate) return namespace;
    if (typeof module !== "undefined" && module.exports && typeof require === "function") {
      return require("./contentHelpers.js");
    }
    return namespace;
  }

  function clientSignals() {
    if (namespace.evaluateBoostTactic) return namespace;
    if (typeof module !== "undefined" && module.exports && typeof require === "function") {
      return require("../scoring/clientSignals.js");
    }
    return namespace;
  }

  function cleanText(value) {
    if (namespace.cleanText) return namespace.cleanText(value);
    return String(value || "")
      .replace(/\s+/g, " ")
      .trim();
  }

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  function detailPlacement() {
    return "inline";
  }

  function findDetailRoot(doc) {
    const targetDoc = doc || (typeof document !== "undefined" ? document : null);
    if (!targetDoc) return null;
    return (
      (namespace.findDetailRootNode && namespace.findDetailRootNode(targetDoc)) ||
      (targetDoc.querySelector && targetDoc.querySelector(".air3-slider-job-details .job-details-content")) ||
      (targetDoc.querySelector && targetDoc.querySelector(".air3-slider-job-details")) ||
      (targetDoc.querySelector && targetDoc.querySelector("[data-test='job-details']")) ||
      (targetDoc.querySelector && targetDoc.querySelector("[data-test*='job-detail']")) ||
      (targetDoc.querySelector && targetDoc.querySelector("main")) ||
      targetDoc.body ||
      null
    );
  }

  function isSummaryLikeElement(element, text) {
    const content = typeof text === "string" ? text : cleanText(element && element.textContent);
    if (/^(Summary|Job Description)\b/i.test(content)) return true;
    const heading = element && element.querySelectorAll
      ? Array.from(element.querySelectorAll("h1, h2, h3, h4, [role='heading']"))
          .map((item) => cleanText(item.textContent))
          .find(Boolean)
      : "";
    if (/^(Summary|Job Description)\b/i.test(heading || "")) return true;

    let sibling = element && element.previousElementSibling;
    for (let index = 0; sibling && index < 3; index += 1) {
      const value = cleanText(sibling.textContent);
      if (/^(Summary|Job Description)\b/i.test(value)) return true;
      if (value.length > 80) break;
      sibling = sibling.previousElementSibling;
    }
    return false;
  }

  function findInlineReviewAnchor(doc, providedRoot) {
    const rootNode = providedRoot || findDetailRoot(doc);
    if (!rootNode || !rootNode.querySelectorAll) return null;
    const candidates = Array.from(
      rootNode.querySelectorAll(".air3-card-section, section, article, div, p")
    )
      .filter((element) => {
        if (element.closest && element.closest(".uwe-sidebar, .uwe-card-panel")) {
          return false;
        }
        const rect = element.getBoundingClientRect ? element.getBoundingClientRect() : null;
        if (!rect || rect.width < 260 || rect.height < 40) return false;
        const text = cleanText(element.textContent);
        if (text.length < 80 || text.length > 12000) return false;
        return isSummaryLikeElement(element, text);
      })
      .sort((a, b) => {
        const aSlider = a.closest && a.closest(".air3-slider-job-details") ? 0 : 1;
        const bSlider = b.closest && b.closest(".air3-slider-job-details") ? 0 : 1;
        if (aSlider !== bSlider) return aSlider - bSlider;
        const aSection = a.matches && a.matches("section, .air3-card-section") ? 0 : 1;
        const bSection = b.matches && b.matches("section, .air3-card-section") ? 0 : 1;
        if (aSection !== bSection) return aSection - bSection;
        return cleanText(a.textContent).length - cleanText(b.textContent).length;
      });

    if (candidates[0]) {
      return (
        (candidates[0].closest &&
          candidates[0].closest(".air3-card-section, section, article")) ||
        candidates[0]
      );
    }

    if (!providedRoot && doc) {
      const fallbackRoot = (doc.querySelector && doc.querySelector("main")) || doc.body;
      const docUrl = (doc.location && doc.location.href) || (typeof window !== "undefined" && window.location && window.location.href) || "";
      if (
        fallbackRoot &&
        fallbackRoot !== rootNode &&
        namespace.isDetailLikeUrl &&
        namespace.isDetailLikeUrl(docUrl)
      ) {
        return findInlineReviewAnchor(doc, fallbackRoot);
      }
    }

    return null;
  }

  function findVisibleTitle(doc, providedRoot) {
    const rootNode = providedRoot || findDetailRoot(doc);
    if (!rootNode || !rootNode.querySelectorAll) return null;
    const selector = "h1, h2, h3, h4, [data-test*='job-title']";
    return Array.from(rootNode.querySelectorAll(selector))
      .filter((element) => !(element.closest && element.closest(".uwe-sidebar, .uwe-card-panel")))
      .find((element) => {
        const rect = element.getBoundingClientRect ? element.getBoundingClientRect() : null;
        return Boolean(rect && rect.width > 160 && rect.height > 18 && rect.bottom > 60);
      });
  }

  function mergeRects(rects) {
    const visibleRects = (rects || []).filter(
      (rect) => rect && rect.width > 0 && rect.height > 0
    );
    if (!visibleRects.length) return null;
    const left = Math.min(...visibleRects.map((rect) => rect.left));
    const top = Math.min(...visibleRects.map((rect) => rect.top));
    const right = Math.max(...visibleRects.map((rect) => rect.right));
    const bottom = Math.max(...visibleRects.map((rect) => rect.bottom));
    return {
      left,
      top,
      right,
      bottom,
      width: right - left,
      height: bottom - top
    };
  }

  function findMainContentRect(doc, providedRoot) {
    const targetDoc = doc || (typeof document !== "undefined" ? document : null);
    const title = findVisibleTitle(targetDoc, providedRoot);
    const rects = [];
    if (title) {
      const titleRect = title.getBoundingClientRect();
      rects.push(titleRect);
      let node = title.parentElement;
      while (node && targetDoc && node !== targetDoc.body) {
        const rect = node.getBoundingClientRect();
        if (
          rect.width >= Math.max(420, titleRect.width) &&
          rect.width <= 980 &&
          rect.left >= titleRect.left - 28 &&
          rect.left <= titleRect.left + 12 &&
          rect.height >= titleRect.height
        ) {
          rects.push(rect);
          break;
        }
        node = node.parentElement;
      }
    }
    const summary = findInlineReviewAnchor(targetDoc, providedRoot);
    if (summary) {
      rects.push(summary.getBoundingClientRect());
    }
    return rects.length ? mergeRects(rects) : null;
  }

  function placeSidebar(sidebar, placement, anchor, doc, providedRoot) {
    const targetDoc = doc || (typeof document !== "undefined" ? document : null);
    if (placement !== "inline") {
      if (targetDoc && targetDoc.body && sidebar.parentElement !== targetDoc.body) {
        targetDoc.body.appendChild(sidebar);
      }
      return;
    }

    const parent = (anchor && anchor.parentElement) || providedRoot || findDetailRoot(targetDoc);
    if (!anchor || !parent) {
      return;
    }
    if (anchor !== sidebar) {
      parent.insertBefore(sidebar, anchor);
      return;
    }
    if (sidebar.parentElement !== parent) {
      parent.insertBefore(sidebar, parent.firstChild);
    }
  }

  function ensureInlineSidebarAnchored(sidebar, placement, doc, providedRoot) {
    if (placement !== "inline") return true;
    const anchor = findInlineReviewAnchor(doc, providedRoot);
    if (!anchor) return false;
    placeSidebar(sidebar, placement, anchor, doc, providedRoot);
    return true;
  }

  // The panel lives in columns of very different widths (slider, full page,
  // laptop breakpoints), so its layout follows its own width, not the window.
  function syncSidebarWidth(sidebar) {
    if (!sidebar || !sidebar.getBoundingClientRect || !sidebar.classList) return;
    const width = sidebar.getBoundingClientRect().width;
    if (!width) return;
    sidebar.classList.toggle("uwe-sidebar--narrow", width < SIDEBAR_NARROW_WIDTH);
  }

  function positionSidebar(sidebar, doc, win) {
    if (!sidebar) return;
    const targetWin = win || (typeof window !== "undefined" ? window : { innerWidth: 1280, innerHeight: 800 });
    syncSidebarWidth(sidebar);
    if (sidebar.classList && sidebar.classList.contains("uwe-sidebar--inline")) {
      sidebar.style.width = "";
      sidebar.style.left = "";
      sidebar.style.right = "";
      sidebar.style.top = "";
      sidebar.style.bottom = "";
      sidebar.style.maxHeight = "";
      return;
    }
    if (targetWin.innerWidth <= 980) {
      sidebar.style.width = "";
      sidebar.style.left = "";
      sidebar.style.right = "";
      sidebar.style.top = "";
      sidebar.style.bottom = "";
      sidebar.style.maxHeight = "";
      return;
    }

    const gap = 14;
    const margin = 22;
    const fallbackTop = 84;
    const mainRect = findMainContentRect(doc);
    const maxWidth = 360;
    const minWidth = 260;
    const compactMinWidth = 180;
    const measuredWidth = (sidebar.getBoundingClientRect && sidebar.getBoundingClientRect().width) || maxWidth;
    let sidebarWidth = Math.min(measuredWidth, maxWidth, targetWin.innerWidth - margin * 2);
    let top = fallbackTop;
    let left = margin;

    if (mainRect) {
      top = clamp(mainRect.top, 70, Math.max(70, targetWin.innerHeight - 180));
      const availableLeft = Math.max(0, mainRect.left - gap - margin);
      const availableRight = targetWin.innerWidth - mainRect.right - gap - margin;
      if (availableLeft >= compactMinWidth) {
        sidebarWidth = Math.min(sidebarWidth, maxWidth, availableLeft);
        left = mainRect.left - sidebarWidth - gap;
      } else if (availableRight >= minWidth) {
        sidebarWidth = Math.min(sidebarWidth, maxWidth, availableRight);
        left = mainRect.right + gap;
      } else if (availableLeft > 0) {
        sidebarWidth = Math.min(sidebarWidth, availableLeft);
        left = mainRect.left - sidebarWidth - gap;
      } else {
        left = clamp(
          mainRect.left + gap,
          margin,
          targetWin.innerWidth - sidebarWidth - margin
        );
      }
    }

    sidebar.style.width = `${Math.round(sidebarWidth)}px`;
    sidebar.style.left = `${Math.round(left)}px`;
    sidebar.style.right = "auto";
    sidebar.style.top = `${Math.round(top)}px`;
    sidebar.style.bottom = "auto";
    sidebar.style.maxHeight = `calc(100vh - ${Math.round(top + margin)}px)`;
  }

  // Tips open under their trigger; nudge them left when they would spill
  // past the panel or the viewport.
  function positionScoreTip(trigger, win) {
    if (!trigger || !trigger.querySelector || !trigger.closest) return;
    const tip = trigger.querySelector(":scope > .uwe-score-tip");
    const panel = trigger.closest(".uwe-sidebar, .uwe-card-panel");
    if (!tip || !panel) return;
    const targetWin = win || (typeof window !== "undefined" ? window : { innerWidth: 1280 });
    // The strip only hugs its content; let its tips use the job card's width.
    const host =
      (panel.classList && panel.classList.contains("uwe-card-panel") && panel.parentElement) ||
      panel;
    tip.style.setProperty("--uwe-tip-shift", "0px");
    const tipRect = tip.getBoundingClientRect();
    if (!tipRect.width) return;
    const hostRect = host.getBoundingClientRect();
    const overflow = tipRect.right - Math.min(hostRect.right, targetWin.innerWidth - 8);
    if (overflow <= 0) return;
    const room = Math.max(0, tipRect.left - hostRect.left);
    tip.style.setProperty(
      "--uwe-tip-shift",
      `${-Math.round(Math.min(overflow, room))}px`
    );
  }

  function captureSidebarDraft(sidebar, detailDraftCache, maxSize) {
    if (!sidebar || !detailDraftCache || !sidebar.querySelector(".uwe-sidebar__body")) return null;
    const key = sidebar.getAttribute("data-uwe-draft-job-key") || "";
    if (!key) return null;
    const selected = sidebar.querySelector(
      '[data-uwe-decision][aria-pressed="true"]'
    );
    const questionDetails = sidebar.querySelector(".uwe-question-details");
    const templateManager = sidebar.querySelector(".uwe-template-manager");
    const aiGate = sidebar.querySelector("[data-uwe-ai-gate]");
    const draft = {
      selectedAction: selected && selected.getAttribute("data-uwe-decision"),
      note: sidebar.querySelector("[data-uwe-note]")?.value || "",
      tags: sidebar.querySelector("[data-uwe-tags]")?.value || "",
      answers: Array.from(
        sidebar.querySelectorAll("[data-uwe-question-answer]")
      ).map((element) => ({
        value: element.value,
        userEdited: element.getAttribute("data-uwe-user-edited") === "true"
      })),
      questionsOpen: Boolean(questionDetails && questionDetails.open),
      templatesOpen: Boolean(templateManager && templateManager.open),
      aiGateOpen: Boolean(aiGate && aiGate.open)
    };
    const limit = typeof maxSize === "number" ? maxSize : DETAIL_DRAFT_CACHE_MAX;
    detailDraftCache.delete(key);
    detailDraftCache.set(key, draft);
    while (detailDraftCache.size > limit) {
      detailDraftCache.delete(detailDraftCache.keys().next().value);
    }
    return draft;
  }

  function restoreSidebarDraft(sidebar, draft) {
    if (!sidebar || !draft) return;
    const questionDetails = sidebar.querySelector(".uwe-question-details");
    const templateManager = sidebar.querySelector(".uwe-template-manager");
    const aiGate = sidebar.querySelector("[data-uwe-ai-gate]");
    if (questionDetails) questionDetails.open = Boolean(draft.questionsOpen);
    if (templateManager) templateManager.open = Boolean(draft.templatesOpen);
    if (aiGate && draft.aiGateOpen) aiGate.open = true;
    Array.from(sidebar.querySelectorAll("[data-uwe-question-answer]")).forEach(
      (element, index) => {
        const answer = draft.answers && draft.answers[index];
        if (!answer) return;
        element.value = answer.value;
        if (answer.userEdited) {
          element.setAttribute("data-uwe-user-edited", "true");
        }
      }
    );
  }

  function isSidebarSignatureReusable(signature, lastSidebarSignature, sidebar) {
    return Boolean(
      signature &&
        signature === lastSidebarSignature &&
        sidebar &&
        sidebar.querySelector &&
        sidebar.querySelector(".uwe-sidebar__body")
    );
  }

  function syncSidebarToggle(sidebar, tFn) {
    const button = sidebar && sidebar.querySelector("[data-uwe-toggle]");
    if (!button) return;
    const collapsed = sidebar.classList.contains("uwe-sidebar--collapsed");
    const label = button.querySelector("[data-uwe-toggle-label]") || button;
    label.textContent = collapsed ? tFn("sidebar.expand") : tFn("sidebar.collapse");
    button.setAttribute("aria-expanded", collapsed ? "false" : "true");
  }

  function syncAiCollapse(sidebar, aiResultCollapsed, tFn) {
    const output = sidebar.querySelector("[data-uwe-ai-result]");
    const toggle = sidebar.querySelector("[data-uwe-ai-toggle]");
    if (!output) return;
    output.hidden = aiResultCollapsed;
    if (!toggle) return;
    toggle.hidden = false;
    toggle.setAttribute("aria-expanded", aiResultCollapsed ? "false" : "true");
    const label = toggle.querySelector("[data-uwe-ai-toggle-label]");
    if (label) {
      label.textContent = aiResultCollapsed ? tFn("sidebar.aiExpand") : tFn("sidebar.aiCollapse");
    }
  }

  async function copyText(value) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(value);
        return true;
      }
    } catch (_) {
      // Fall back to the selection-based copy path below.
    }

    const textarea = document.createElement("textarea");
    textarea.value = value;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.left = "-9999px";
    document.body.appendChild(textarea);
    textarea.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch (_) {
      ok = false;
    }
    textarea.remove();
    return ok;
  }

  function createDetailPanelController(ctx) {
    const h = helpers();
    let lastSidebarSignature = "";
    let aiAnalysisState = null;
    let questionTemplates = [];
    let questionTemplatesLoaded = false;
    let questionTemplatesPromise = null;
    let detailRenderGeneration = 0;
    let sidebarCollapsed = true;
    let aiRenderTimer = null;
    let aiResultCollapsed = false;
    let sidebarResizeObserver = null;
    const detailDraftCache = new Map();

    function observeSidebarWidth(sidebar) {
      if (typeof ResizeObserver !== "function") return;
      if (sidebarResizeObserver) sidebarResizeObserver.disconnect();
      sidebarResizeObserver = new ResizeObserver(() => syncSidebarWidth(sidebar));
      sidebarResizeObserver.observe(sidebar);
    }

    function getSidebar(placement) {
      let sidebar = document.querySelector(".uwe-sidebar");
      if (!sidebar) {
        sidebar = document.createElement("aside");
        sidebar.className = "uwe-sidebar";
        observeSidebarWidth(sidebar);
      }
      sidebar.classList.toggle("uwe-sidebar--inline", placement === "inline");
      sidebar.classList.toggle("uwe-sidebar--floating-left", placement === "floating-left");
      ctx.applyTheme(sidebar);
      return sidebar;
    }

    async function loadQuestionTemplates() {
      const response = await ctx.sendMessage({ type: "GET_QUESTION_TEMPLATES" });
      return response && response.ok && Array.isArray(response.templates)
        ? response.templates
        : null;
    }

    async function ensureQuestionTemplates() {
      if (questionTemplatesLoaded) return questionTemplates;
      if (!questionTemplatesPromise) {
        questionTemplatesPromise = loadQuestionTemplates()
          .then((templates) => {
            if (Array.isArray(templates)) {
              questionTemplates = templates;
              questionTemplatesLoaded = true;
            }
            return questionTemplates;
          })
          .finally(() => {
            questionTemplatesPromise = null;
          });
      }
      return questionTemplatesPromise;
    }

    function startAiAnalysis(job, result) {
      aiAnalysisState = {
        requestId: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
        jobKey: h.aiJobKey(job, result),
        status: "loading",
        text: "",
        error: ""
      };
      return aiAnalysisState;
    }

    function renderAiState(sidebar) {
      if (!sidebar) return;
      const output = sidebar.querySelector("[data-uwe-ai-result]");
      const status = sidebar.querySelector("[data-uwe-status]");
      const aiButton = sidebar.querySelector("[data-uwe-ai]");
      if (!output || !status) return;

      const settings = ctx.getSettings();
      const sidebarJobKey = sidebar.getAttribute("data-uwe-ai-job-key") || "";
      const configured = Boolean(settings.api && settings.api.configured);
      if (!aiAnalysisState || aiAnalysisState.jobKey !== sidebarJobKey) {
        if (aiButton) aiButton.disabled = !configured;
        return;
      }

      const isLoading = aiAnalysisState.status === "loading";
      const aiGate = sidebar.querySelector("[data-uwe-ai-gate]");
      if (aiGate) aiGate.open = true;
      syncAiCollapse(sidebar, aiResultCollapsed, ctx.t);
      if (aiButton) aiButton.disabled = !configured || isLoading;

      if (aiAnalysisState.status === "error") {
        const error = aiAnalysisState.error || "AI failed";
        status.textContent = ctx.t("sidebar.aiError");
        // Keep whatever the model already wrote; only append the failure.
        output.innerHTML = `${
          aiAnalysisState.text ? h.renderMarkdown(aiAnalysisState.text) : ""
        }<p class="uwe-ai-notice">${h.escapeHtml(error)}</p>`;
        return;
      }

      status.textContent = isLoading ? ctx.t("sidebar.aiLoading") : ctx.t("sidebar.aiResult");
      output.innerHTML = aiAnalysisState.text
        ? `${h.renderMarkdown(aiAnalysisState.text)}${
            aiAnalysisState.truncated && !isLoading
              ? `<p class="uwe-ai-notice">${h.escapeHtml(ctx.t("sidebar.aiTruncated"))}</p>`
              : ""
          }`
        : `<p>${h.escapeHtml(ctx.t("sidebar.aiLoading"))}</p>`;
      if (aiAnalysisState.status === "done") {
        h.fillQuestionAnswersFromAiText(sidebar, aiAnalysisState.text);
      }
    }

    // Throttle, not debounce: a steady stream still repaints every frame or so
    // instead of waiting for a pause in the tokens.
    function scheduleAiRender(immediate) {
      if (immediate) {
        if (aiRenderTimer) {
          window.clearTimeout(aiRenderTimer);
          aiRenderTimer = null;
        }
        renderAiState(document.querySelector(".uwe-sidebar"));
        return;
      }
      if (aiRenderTimer) return;
      aiRenderTimer = window.setTimeout(() => {
        aiRenderTimer = null;
        renderAiState(document.querySelector(".uwe-sidebar"));
      }, 50);
    }

    function handleAiStreamEvent(message) {
      if (!aiAnalysisState || message.requestId !== aiAnalysisState.requestId) {
        return;
      }

      if (typeof message.delta === "string") {
        aiAnalysisState.text += message.delta;
      }
      if (
        typeof message.text === "string" &&
        (message.text || !aiAnalysisState.text)
      ) {
        aiAnalysisState.text = message.text;
      }
      if (typeof message.truncated === "boolean") {
        aiAnalysisState.truncated = message.truncated;
      }
      if (message.error) {
        aiAnalysisState.status = "error";
        aiAnalysisState.error = String(message.error);
      } else if (message.done) {
        aiAnalysisState.status = "done";
        aiAnalysisState.error = "";
      }

      scheduleAiRender(Boolean(message.error || message.done));
    }

    async function refreshSidebarAfterTemplateChange(statusKey) {
      lastSidebarSignature = "";
      await renderDetailSidebar();
      const status = document.querySelector(".uwe-sidebar [data-uwe-status]");
      if (status) status.textContent = ctx.t(statusKey);
    }

    async function saveQuestionTemplateAndRefresh(template, successKey) {
      const response = await ctx.sendMessage({
        type: "SAVE_QUESTION_TEMPLATE",
        template
      });
      if (response && response.ok) {
        questionTemplates = Array.isArray(response.templates)
          ? response.templates
          : questionTemplates;
        await refreshSidebarAfterTemplateChange(successKey);
        return;
      }
      const status = document.querySelector(".uwe-sidebar [data-uwe-status]");
      if (status) {
        status.textContent = (response && response.error) || "Template save failed";
      }
    }

    function bindQuestionTemplateEvents(sidebar, job, result, boostTactic) {
      const panel = sidebar.querySelector("[data-uwe-question-panel]");
      if (!panel) return;
      const status = sidebar.querySelector("[data-uwe-status]");
      const questions = h.proposalQuestionsOf(job);

      panel.querySelectorAll("[data-uwe-question-answer]").forEach((textarea) => {
        textarea.addEventListener("input", () => {
          textarea.setAttribute("data-uwe-user-edited", "true");
        });
      });

      panel.querySelectorAll("[data-uwe-ai-answer]").forEach((button) => {
        button.addEventListener("click", async (event) => {
          if (!event.isTrusted) return;
          if (button.disabled) return;
          const card = button.closest(".uwe-question-card");
          const index = Number(card && card.getAttribute("data-uwe-question-index"));
          const question = questions[index] || "";
          const answer = card && card.querySelector("[data-uwe-question-answer]");
          if (!question || !answer) return;

          const originalText = button.textContent;
          button.disabled = true;
          button.textContent = ctx.t("sidebar.aiAnswerLoading");
          if (status) status.textContent = ctx.t("sidebar.aiAnswerLoading");

          const match = h.bestQuestionTemplateMatch(question, questionTemplates);
          const response = await ctx.sendMessage({
            type: "AI_GENERATE_QUESTION_ANSWER",
            job: h.compactJobForAi(job, questionTemplates, result, boostTactic),
            question,
            template: match
              ? {
                  matchedQuestion: match.template.question,
                  answerTemplate: match.template.answer,
                  similarity: match.similarity
                }
              : null
          });

          if (response && response.ok && response.text) {
            answer.value = response.text;
            answer.setAttribute("data-uwe-user-edited", "true");
            if (status) status.textContent = ctx.t("sidebar.aiAnswerDone");
          } else if (status) {
            status.textContent = (response && response.error) || ctx.t("sidebar.aiError");
          }
          const settings = ctx.getSettings();
          button.disabled = !(settings.api && settings.api.configured);
          button.textContent = originalText;
        });
      });

      panel.querySelectorAll("[data-uwe-copy-answer]").forEach((button) => {
        button.addEventListener("click", async (event) => {
          if (!event.isTrusted) return;
          const card = button.closest(".uwe-question-card");
          const answer = card && card.querySelector("[data-uwe-question-answer]");
          const value = answer ? answer.value.trim() : "";
          if (!value) {
            if (status) status.textContent = ctx.t("sidebar.answerRequired");
            return;
          }
          const ok = await copyText(value);
          if (status) {
            status.textContent = ok
              ? ctx.t("sidebar.answerCopied")
              : ctx.t("sidebar.copyFailed");
          }
        });
      });

      panel.querySelectorAll("[data-uwe-save-question-template]").forEach((button) => {
        button.addEventListener("click", async (event) => {
          if (!event.isTrusted) return;
          const card = button.closest(".uwe-question-card");
          const index = Number(card && card.getAttribute("data-uwe-question-index"));
          const answer = card && card.querySelector("[data-uwe-question-answer]");
          const question = questions[index] || "";
          const value = answer ? answer.value.trim() : "";
          if (!question || !value) {
            if (status) status.textContent = ctx.t("sidebar.answerRequired");
            return;
          }
          await saveQuestionTemplateAndRefresh(
            {
              id: card.getAttribute("data-uwe-template-id") || "",
              question,
              answer: value
            },
            "sidebar.templateSaved"
          );
        });
      });

      const createButton = panel.querySelector("[data-uwe-template-create]");
      if (createButton) {
        createButton.addEventListener("click", async (event) => {
          if (!event.isTrusted) return;
          const question = panel
            .querySelector("[data-uwe-new-template-question]")
            ?.value.trim();
          const answer = panel
            .querySelector("[data-uwe-new-template-answer]")
            ?.value.trim();
          if (!question || !answer) {
            if (status) status.textContent = ctx.t("sidebar.templateFieldsRequired");
            return;
          }
          await saveQuestionTemplateAndRefresh(
            { question, answer },
            "sidebar.templateSaved"
          );
        });
      }

      panel.querySelectorAll("[data-uwe-template-update]").forEach((button) => {
        button.addEventListener("click", async (event) => {
          if (!event.isTrusted) return;
          const item = button.closest(".uwe-template-item");
          const question = item
            ?.querySelector("[data-uwe-template-question]")
            ?.value.trim();
          const answer = item
            ?.querySelector("[data-uwe-template-answer]")
            ?.value.trim();
          if (!item || !question || !answer) {
            if (status) status.textContent = ctx.t("sidebar.templateFieldsRequired");
            return;
          }
          await saveQuestionTemplateAndRefresh(
            {
              id: item.getAttribute("data-uwe-template-id") || "",
              question,
              answer
            },
            "sidebar.templateSaved"
          );
        });
      });

      panel.querySelectorAll("[data-uwe-template-delete]").forEach((button) => {
        button.addEventListener("click", async (event) => {
          if (!event.isTrusted) return;
          const item = button.closest(".uwe-template-item");
          const id = item && item.getAttribute("data-uwe-template-id");
          if (!id) return;
          const response = await ctx.sendMessage({
            type: "DELETE_QUESTION_TEMPLATE",
            templateId: id
          });
          if (response && response.ok) {
            questionTemplates = Array.isArray(response.templates)
              ? response.templates
              : [];
            await refreshSidebarAfterTemplateChange("sidebar.templateDeleted");
          } else if (status) {
            status.textContent = (response && response.error) || "Delete failed";
          }
        });
      });
    }

    function bindSidebarEvents(sidebar, job, result, boostTactic) {
      const status = sidebar.querySelector("[data-uwe-status]");
      const note = sidebar.querySelector("[data-uwe-note]");
      const tags = sidebar.querySelector("[data-uwe-tags]");

      sidebar.querySelector("[data-uwe-toggle]").addEventListener("click", () => {
        sidebar.classList.toggle("uwe-sidebar--collapsed");
        sidebarCollapsed = sidebar.classList.contains("uwe-sidebar--collapsed");
        syncSidebarToggle(sidebar, ctx.t);
        positionSidebar(sidebar, document, window);
      });

      sidebar.querySelectorAll("[data-uwe-decision]").forEach((button) => {
        button.addEventListener("click", () => {
          sidebar.querySelectorAll("[data-uwe-decision]").forEach((item) => {
            item.setAttribute("aria-pressed", "false");
          });
          button.setAttribute("aria-pressed", "true");
        });
      });

      sidebar.querySelector("[data-uwe-save]").addEventListener("click", async (event) => {
        if (!event.isTrusted) return;
        const selected = sidebar.querySelector('[data-uwe-decision][aria-pressed="true"]');
        const userDecision = selected ? selected.getAttribute("data-uwe-decision") : "";
        const response = await ctx.sendMessage({
          type: "SAVE_DECISION",
          decision: {
            jobId: result.jobId,
            url: job.url,
            title: job.title,
            userDecision,
            note: note.value,
            tags: tags.value
              .split(/[,，\n]/)
              .map((tag) => tag.trim())
              .filter(Boolean),
            scoreSnapshot: result,
            savedAt: new Date().toISOString()
          }
        });
        status.textContent = response && response.ok ? ctx.t("sidebar.saved") : "Save failed";
      });

      const aiToggle = sidebar.querySelector("[data-uwe-ai-toggle]");
      if (aiToggle) {
        aiToggle.addEventListener("click", () => {
          aiResultCollapsed = !aiResultCollapsed;
          syncAiCollapse(sidebar, aiResultCollapsed, ctx.t);
        });
      }

      const aiButton = sidebar.querySelector("[data-uwe-ai]");
      aiButton.addEventListener("click", async (event) => {
        if (!event.isTrusted) return;
        if (aiButton.disabled) return;
        const state = startAiAnalysis(job, result);
        renderAiState(sidebar);
        const boostedBids = await ctx.boostBidsForAi(result.jobId || job.jobId);
        if (!aiAnalysisState || aiAnalysisState.requestId !== state.requestId) {
          return;
        }
        const signals = clientSignals();
        const freshTactic = signals.evaluateBoostTactic
          ? signals.evaluateBoostTactic(job, result, boostedBids, ctx.getSettings())
          : boostTactic;
        const response = await ctx.sendMessage({
          type: "AI_ANALYZE_STREAM",
          requestId: state.requestId,
          job: {
            ...h.compactJobForAi(job, questionTemplates, result, freshTactic),
            boostedBids
          },
          score: h.compactScoreForAi(result)
        });
        if (!aiAnalysisState || aiAnalysisState.requestId !== state.requestId) {
          return;
        }
        if (response && response.ok) {
          if (!aiAnalysisState.text && response.text) {
            aiAnalysisState.text = response.text;
          }
          aiAnalysisState.status = "done";
          aiAnalysisState.error = "";
        } else {
          const error = response && response.error ? response.error : "AI failed";
          aiAnalysisState.status = "error";
          aiAnalysisState.error = error;
        }
        renderAiState(sidebar);
      });

      bindQuestionTemplateEvents(sidebar, job, result, boostTactic);
    }

    function boostStateSignature(boostState) {
      if (!boostState || !boostState.status) return "";
      if (boostState.status === "done") {
        const bids = Array.isArray(boostState.bids)
          ? boostState.bids.slice(0, 4).map((b) => Math.round(Number(b.amount))).join(",")
          : "";
        return `done:${bids}`;
      }
      return boostState.status;
    }

    async function renderDetailSidebar() {
      const generation = ++detailRenderGeneration;
      captureSidebarDraft(document.querySelector(".uwe-sidebar"), detailDraftCache);
      if (!namespace.isLikelyDetailPage(document)) {
        document.querySelector(".uwe-sidebar")?.remove();
        lastSidebarSignature = "";
        return;
      }

      const placement = detailPlacement();
      const anchor = placement === "inline" ? findInlineReviewAnchor(document) : null;
      if (placement === "inline" && !anchor) {
        document.querySelector(".uwe-sidebar")?.remove();
        lastSidebarSignature = "";
        return;
      }
      const sidebar = getSidebar(placement);
      const parsedJob = namespace.parseJobDetail(document);
      const listJob =
        ctx.cachedListJobForJob(parsedJob) || ctx.discoverListJobForDetail(parsedJob);
      const job = namespace.mergeJobSignals
        ? namespace.mergeJobSignals(parsedJob, listJob)
        : parsedJob;
      const result = ctx.score(job);
      ctx.cacheDetailScore(job, result);
      questionTemplates = await ensureQuestionTemplates();
      if (generation !== detailRenderGeneration) return;
      const settings = ctx.getSettings();
      const boostState = ctx.getBoostState ? ctx.getBoostState(result.jobId) : null;
      const signals = clientSignals();
      const boostTactic = signals.evaluateBoostTactic
        ? signals.evaluateBoostTactic(job, result, boostState, settings)
        : null;
      const signature = JSON.stringify({
        jobId: result.jobId,
        title: job.title,
        score: ctx.scoreSignature(result),
        showBoostBids: settings.showBoostBids !== false,
        boost: boostStateSignature(boostState),
        boostTactic: boostTactic
          ? {
              tactic: boostTactic.tactic,
              fourthSlotBid: boostTactic.fourthSlotBid,
              minRoiBoost: boostTactic.minRoiBoost,
              reasonKey: boostTactic.reasonKey
            }
          : null,
        language: settings.language,
        theme: ctx.currentTheme(),
        placement,
        apiConfigured: Boolean(settings.api && settings.api.configured),
        proposalQuestions: h.proposalQuestionsOf(job),
        questionTemplates: h.questionTemplatesSignature(questionTemplates)
      });
      if (isSidebarSignatureReusable(signature, lastSidebarSignature, sidebar)) {
        sidebar.setAttribute("data-uwe-ai-job-key", h.aiJobKey(job, result));
        placeSidebar(sidebar, placement, anchor, document);
        ensureInlineSidebarAnchored(sidebar, placement, document);
        ctx.applyTheme(sidebar);
        positionSidebar(sidebar, document, window);
        renderAiState(sidebar);
        return;
      }
      const decisionResponse = await ctx.sendMessage({
        type: "GET_DECISION",
        jobId: result.jobId,
        url: job.url
      });
      if (generation !== detailRenderGeneration) return;
      // Re-capture any edits made while GET_DECISION was in flight before replacing DOM.
      captureSidebarDraft(sidebar, detailDraftCache);
      lastSidebarSignature = signature;
      const savedDecision =
        decisionResponse && decisionResponse.ok ? decisionResponse.decision : null;
      const draftKey = h.aiJobKey(job, result);
      const draft = detailDraftCache.get(draftKey) || null;
      const selectedAction =
        (draft && draft.selectedAction) ||
        (savedDecision && savedDecision.userDecision) ||
        result.recommendedAction;
      const savedNote = draft
        ? draft.note
        : (savedDecision && savedDecision.note) || "";
      const savedTags =
        draft
          ? draft.tags
          : savedDecision && Array.isArray(savedDecision.tags)
          ? savedDecision.tags.join(", ")
          : "";
      const collapsed = sidebarCollapsed;
      const aiGateOpen = Boolean(
        (draft && draft.aiGateOpen) ||
          (aiAnalysisState && aiAnalysisState.jobKey === draftKey)
      );

      sidebar.innerHTML = h.sidebarTemplate(
        job,
        result,
        selectedAction,
        savedNote,
        savedTags,
        questionTemplates,
        {
          t: ctx.t,
          localize: ctx.localize,
          settings,
          scoreHelp: ctx.scoreHelp,
          boostBadge: ctx.boostBadge,
          boostTactic,
          aiGateOpen
        }
      );
      sidebar.classList.toggle("uwe-sidebar--collapsed", collapsed);
      syncSidebarToggle(sidebar, ctx.t);
      sidebar.classList.toggle("uwe-sidebar--inline", placement === "inline");
      sidebar.classList.toggle("uwe-sidebar--floating-left", placement === "floating-left");
      sidebar.setAttribute("data-uwe-ai-job-key", h.aiJobKey(job, result));
      sidebar.setAttribute("data-uwe-job-id", result.jobId || "");
      sidebar.setAttribute("data-uwe-draft-job-key", draftKey);
      placeSidebar(sidebar, placement, anchor, document);
      ensureInlineSidebarAnchored(sidebar, placement, document);
      ctx.applyTheme(sidebar);
      positionSidebar(sidebar, document, window);
      bindSidebarEvents(sidebar, job, result, boostTactic);
      restoreSidebarDraft(sidebar, draft);
      renderAiState(sidebar);
      if (!boostState || boostState.stale) {
        ctx.requestSidebarBoost(result.jobId);
      }
    }

    return {
      renderDetailSidebar,
      bindSidebarEvents,
      bindQuestionTemplateEvents,
      handleAiStreamEvent,
      renderAiState,
      resetSignature() {
        lastSidebarSignature = "";
      }
    };
  }

  const api = {
    SIDEBAR_NARROW_WIDTH,
    DETAIL_DRAFT_CACHE_MAX,
    clamp,
    detailPlacement,
    findDetailRoot,
    isSummaryLikeElement,
    findInlineReviewAnchor,
    findVisibleTitle,
    mergeRects,
    findMainContentRect,
    placeSidebar,
    ensureInlineSidebarAnchored,
    syncSidebarWidth,
    positionSidebar,
    positionScoreTip,
    captureSidebarDraft,
    restoreSidebarDraft,
    isSidebarSignatureReusable,
    syncSidebarToggle,
    syncAiCollapse,
    createDetailPanelController
  };

  root.UpworkEnhancer = { ...namespace, ...api };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : window);
