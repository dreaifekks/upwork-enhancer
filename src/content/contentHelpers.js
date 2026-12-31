(function attachContentHelpers(root) {
  const namespace = root.UpworkEnhancer || {};
  const QUESTION_TEMPLATE_MATCH_THRESHOLD = 0.38;

  const ICON_PATHS = {
    check: '<path d="M3.5 8.4l2.9 2.9 6.1-6.6"/>',
    minus: '<path d="M4 8h8"/>',
    alert:
      '<path d="M8 2.5l6.1 10.6H1.9L8 2.5z"/><path d="M8 6.7v2.9"/><path d="M8 11.3v.1"/>',
    question:
      '<circle cx="8" cy="8" r="5.7"/><path d="M6.3 6.6a1.75 1.75 0 0 1 3.4.5c0 1.1-1.7 1.4-1.7 2.4"/><path d="M8 11.3v.1"/>',
    chevron: '<path d="M4 6l4 4 4-4"/>'
  };

  const REASON_ICONS = {
    for: "check",
    against: "minus",
    risk: "alert",
    missing: "question"
  };

  function cleanText(value) {
    if (namespace.cleanText) return namespace.cleanText(value);
    return String(value || "")
      .replace(/\s+/g, " ")
      .trim();
  }

  function defaultTranslator(key, params) {
    if (namespace.t) return namespace.t("en", key, params);
    return key;
  }

  function defaultLocalizer(reason) {
    if (namespace.localizeReason) return namespace.localizeReason("en", reason);
    return String(reason || "");
  }

  function rawErrorMessage(error) {
    if (!error) return "";
    return error.message || String(error);
  }

  function isInvalidatedContextError(error) {
    return /extension context invalidated/i.test(rawErrorMessage(error));
  }

  function runtimeErrorMessage(error, tFn) {
    const message = rawErrorMessage(error);
    if (isInvalidatedContextError(message)) {
      const translate = typeof tFn === "function" ? tFn : defaultTranslator;
      return translate("sidebar.extensionReloaded");
    }
    return message;
  }

  function sendRuntimeMessage(runtimeObj, message, tFn) {
    if (!runtimeObj || typeof runtimeObj.sendMessage !== "function") {
      return Promise.resolve({
        ok: false,
        error: runtimeErrorMessage("runtime unavailable", tFn)
      });
    }
    return new Promise((resolve) => {
      try {
        runtimeObj.sendMessage(message, (response) => {
          let lastErrorRaw = "";
          try {
            lastErrorRaw = runtimeObj.lastError ? rawErrorMessage(runtimeObj.lastError) : "";
          } catch (err) {
            lastErrorRaw = rawErrorMessage(err);
          }
          if (response) {
            resolve(response);
            return;
          }
          if (lastErrorRaw) {
            const invalidated = isInvalidatedContextError(lastErrorRaw);
            resolve({
              ok: false,
              ...(invalidated ? { invalidated: true } : {}),
              error: runtimeErrorMessage(lastErrorRaw, tFn)
            });
            return;
          }
          resolve({ ok: false, error: "empty response" });
        });
      } catch (error) {
        const invalidated = isInvalidatedContextError(error);
        resolve({
          ok: false,
          ...(invalidated ? { invalidated: true } : {}),
          error: runtimeErrorMessage(error, tFn)
        });
      }
    });
  }

  function parseRgb(value) {
    const channels = String(value || "").match(/[\d.]+/g);
    if (!channels || channels.length < 3) return null;
    if (channels.length >= 4 && Number(channels[3]) === 0) return null;
    return [Number(channels[0]), Number(channels[1]), Number(channels[2])];
  }

  function relativeLuminance(rgb) {
    const [r, g, b] = rgb.map((value) => {
      const channel = Math.max(0, Math.min(255, value)) / 255;
      return channel <= 0.03928
        ? channel / 12.92
        : Math.pow((channel + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }

  function detectPageTheme(doc, win) {
    const targetDoc = doc || (typeof document !== "undefined" ? document : null);
    const targetWin = win || (typeof window !== "undefined" ? window : null);
    const candidates = targetDoc
      ? [
          targetDoc.body,
          targetDoc.querySelector && targetDoc.querySelector("main"),
          targetDoc.querySelector && targetDoc.querySelector("[role='main']"),
          targetDoc.documentElement
        ].filter(Boolean)
      : [];

    if (targetWin && typeof targetWin.getComputedStyle === "function") {
      for (const element of candidates) {
        const color = targetWin.getComputedStyle(element).backgroundColor;
        const rgb = parseRgb(color);
        if (!rgb) continue;
        const luminance = relativeLuminance(rgb);
        if (luminance < 0.45) return "dark";
        if (luminance > 0.72) return "light";
      }
    }

    return targetWin &&
      targetWin.matchMedia &&
      targetWin.matchMedia("(prefers-color-scheme: dark)").matches
      ? "dark"
      : "light";
  }

  function resolveEffectiveTheme(settingsTheme, pageTheme) {
    if (settingsTheme === "light" || settingsTheme === "dark") {
      return settingsTheme;
    }
    return pageTheme || "light";
  }

  function shouldForceSolidSurface(settingsTheme, effectiveTheme, pageTheme) {
    return effectiveTheme === settingsTheme && effectiveTheme !== pageTheme;
  }

  function applyTheme(element, settingsTheme, doc, win) {
    if (!element || !element.classList) return;
    const pageTheme = detectPageTheme(doc, win);
    const theme = resolveEffectiveTheme(settingsTheme, pageTheme);
    element.classList.toggle("uwe-theme-dark", theme === "dark");
    element.classList.toggle("uwe-theme-light", theme === "light");
    // The injected UI normally sits on Upwork's own surface. A forced theme
    // that disagrees with the page needs its own backdrop to stay readable.
    element.classList.toggle(
      "uwe-surface-solid",
      shouldForceSolidSurface(settingsTheme, theme, pageTheme)
    );
    element.setAttribute("data-uwe-theme", theme);
  }

  function escapeHtml(value) {
    return String(value || "").replace(/[&<>"']/g, (char) => {
      const entities = {
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
      };
      return entities[char];
    });
  }

  function renderInlineMarkdown(value) {
    return escapeHtml(value)
      .replace(
        /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g,
        (_match, label, url) => {
          const href = String(url).replace(/&amp;/g, "&");
          return `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
        }
      )
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/\*([^*]+)\*/g, "<em>$1</em>");
  }

  function renderMarkdown(value) {
    const lines = String(value || "").replace(/\r\n?/g, "\n").split("\n");
    const blocks = [];
    let paragraph = [];
    let list = null;
    let code = null;

    const flushParagraph = () => {
      if (!paragraph.length) return;
      blocks.push(`<p>${renderInlineMarkdown(paragraph.join(" "))}</p>`);
      paragraph = [];
    };
    const flushList = () => {
      if (!list || !list.items.length) return;
      const tag = list.ordered ? "ol" : "ul";
      blocks.push(
        `<${tag}>${list.items
          .map((item) => `<li>${renderInlineMarkdown(item)}</li>`)
          .join("")}</${tag}>`
      );
      list = null;
    };
    const flushCode = () => {
      if (!code) return;
      blocks.push(`<pre><code>${escapeHtml(code.join("\n"))}</code></pre>`);
      code = null;
    };

    lines.forEach((line) => {
      if (/^```/.test(line)) {
        if (code) {
          flushCode();
        } else {
          flushParagraph();
          flushList();
          code = [];
        }
        return;
      }
      if (code) {
        code.push(line);
        return;
      }
      if (!line.trim()) {
        flushParagraph();
        flushList();
        return;
      }

      const heading = line.match(/^(#{1,3})\s+(.+)$/);
      if (heading) {
        flushParagraph();
        flushList();
        const level = Math.min(heading[1].length + 2, 5);
        blocks.push(`<h${level}>${renderInlineMarkdown(heading[2])}</h${level}>`);
        return;
      }

      const unordered = line.match(/^\s*[-*]\s+(.+)$/);
      const ordered = line.match(/^\s*\d+\.\s+(.+)$/);
      if (unordered || ordered) {
        flushParagraph();
        const orderedList = Boolean(ordered);
        if (!list || list.ordered !== orderedList) {
          flushList();
          list = { ordered: orderedList, items: [] };
        }
        list.items.push((unordered || ordered)[1]);
        return;
      }

      paragraph.push(line.trim());
    });

    flushCode();
    flushParagraph();
    flushList();
    return blocks.join("") || `<p>${escapeHtml(String(value || ""))}</p>`;
  }

  function icon(name) {
    return `<svg class="uwe-icon uwe-icon--${name}" viewBox="0 0 16 16" aria-hidden="true" focusable="false">${
      ICON_PATHS[name] || ""
    }</svg>`;
  }

  // Sub-scores start near 50 and move with evidence, so anything under 50 is
  // net-negative and worth flagging; 70+ means the positive signals dominate.
  function toneForScore(value) {
    const score = Number(value) || 0;
    if (score >= 70) return "good";
    return score >= 50 ? "fair" : "weak";
  }

  function toneForRisk(level) {
    if (level === "low") return "good";
    return level === "medium" ? "fair" : "weak";
  }

  // Highlight numeric tokens (amounts, percentages, Connect bids, counts, ranges)
  // while skipping ordinal/slot labels like Top-4, 4th, Slot #4, 第4位, or 占前4.
  const NUM_TOKEN_RE =
    /(?<![\p{L}\d#-])(?:[<>≥≤~+$]+\s*)?\d[\d.,]*(?:[kKmM]\+?|\+|%|c|\/hr?)?(?:[-–/][<>≥≤~+$]*\d[\d.,]*(?:[kKmM]\+?|\+|%|c|\/hr?)?)*(?![\p{L}\d])/gu;

  function markNumbers(value) {
    const raw = String(value == null ? "" : value);
    if (!raw) return "";
    if (!/\d/.test(raw)) return escapeHtml(raw);
    return raw
      .split(" · ")
      .map((seg) => {
        let out = "";
        let last = 0;
        for (const match of seg.matchAll(NUM_TOKEN_RE)) {
          out += `${escapeHtml(seg.slice(last, match.index))}<b class="uwe-num">${escapeHtml(
            match[0]
          )}</b>`;
          last = match.index + match[0].length;
        }
        return `<span class="uwe-seg">${out}${escapeHtml(seg.slice(last))}</span>`;
      })
      .join('<span class="uwe-sep" aria-hidden="true"> · </span>');
  }

  function scoreTip(text, lead) {
    const leadHtml = lead ? `<strong>${escapeHtml(lead)}</strong>` : "";
    return `<span class="uwe-score-tip" role="tooltip">${leadHtml}${escapeHtml(text)}</span>`;
  }

  function badge(label, value, modifier, helpText, flagTone) {
    const className = ["uwe-badge", modifier, flagTone && `uwe-tone--${flagTone}`]
      .filter(Boolean)
      .join(" ");
    const helpClass = helpText ? " uwe-score-help" : "";
    const helpAttrs = helpText ? ' tabindex="0" role="button"' : "";
    const helpTip = helpText ? scoreTip(helpText) : "";
    const flag = flagTone ? '<i class="uwe-flag" aria-hidden="true"></i>' : "";
    const labelHtml = label ? `<span>${escapeHtml(label)}</span>` : "";
    const valueHtml =
      modifier && modifier.includes("uwe-badge--boost")
        ? markNumbers(value)
        : escapeHtml(value);
    return `<span class="${className}${helpClass}"${helpAttrs}>${flag}${labelHtml}<strong>${valueHtml}</strong>${helpTip}</span>`;
  }

  // A flag marks what needs a second look: weak sub-scores and any elevated
  // risk. Middling sub-scores stay quiet so the flags keep their meaning.
  function metricBadge(metric, value, helpText, tone, tFn) {
    const translate = typeof tFn === "function" ? tFn : defaultTranslator;
    const flagged = tone === "weak" || (metric === "risk" && tone === "fair");
    return badge(
      translate(`badge.${metric}`),
      value,
      "uwe-badge--metric",
      helpText,
      flagged ? tone : ""
    );
  }

  function verdictReason(result, localizeFn) {
    const localize = typeof localizeFn === "function" ? localizeFn : defaultLocalizer;
    return result && result.actionGateReason ? localize(result.actionGateReason) : "";
  }

  function verdictBadge(result, opts) {
    const options = opts || {};
    const translate = options.t || defaultTranslator;
    const localize = options.localize || defaultLocalizer;
    const helpFn = options.scoreHelp || ((metric, res) => scoreHelp(metric, res, options.settings, translate));
    const action = result.recommendedAction;
    return `<span class="uwe-badge uwe-badge--verdict uwe-score-help" tabindex="0" role="button"><strong>${
      result.overallScore
    }</strong><span>${escapeHtml(translate(`action.${action}`))}</span>${scoreTip(
      helpFn("overall"),
      verdictReason(result, localize)
    )}</span>`;
  }

  function cleanLabelTitle(value) {
    const title = cleanText(value);
    return /^untitled job$/i.test(title) ? "" : title;
  }

  function contextBadge(job, tFn) {
    const translate = typeof tFn === "function" ? tFn : defaultTranslator;
    const knownContexts = new Set(["job", "history", "clientJob"]);
    const context = knownContexts.has(job && job.context) ? job.context : "job";
    // Ordinary job cards need no label; only mark entries that could be
    // mistaken for the job being reviewed.
    if (context === "job") return "";
    const label = translate(`context.${context}`);
    const title = cleanLabelTitle(job.title);
    const display = title ? `${label}: ${title}` : label;
    return `<span class="uwe-badge uwe-badge--context" title="${escapeHtml(
      display
    )}"><span>${escapeHtml(display)}</span></span>`;
  }

  function scoreHelp(metric, result, settings, tFn) {
    const translate = typeof tFn === "function" ? tFn : defaultTranslator;
    const activeSettings = settings || namespace.DEFAULT_SETTINGS || {};
    const weights = activeSettings.weights || {};
    const thresholds = activeSettings.thresholds || {};
    const params = {
      matchWeight: Math.round(Number(weights.match || 0) * 100),
      clientWeight: Math.round(Number(weights.clientQuality || 0) * 100),
      competitionWeight: Math.round(Number(weights.competition || 0) * 100),
      riskWeight: Math.round(Number(weights.risk || 0) * 100),
      applyThreshold: thresholds.apply,
      watchThreshold: thresholds.watch,
      passThreshold: thresholds.pass
    };
    const base = translate(`scoreHelp.${metric}`, params);
    if (!result) return base;
    if (metric === "action") {
      return `${base} ${translate("action." + result.recommendedAction)}.`;
    }
    if (metric === "overall") {
      return `${base} ${translate("badge.overall")}: ${result.overallScore}. ${translate(
        "action." + result.recommendedAction
      )}.`;
    }
    if (metric === "risk") {
      return `${base} ${translate("badge.risk")}: ${result.riskScore} (${translate(
        "risk." + result.riskLevel
      )}).`;
    }
    const key =
      metric === "client"
        ? "clientQualityScore"
        : metric === "competition"
          ? "competitionScore"
          : "matchScore";
    return `${base} ${translate(`badge.${metric}`)}: ${result[key]}.`;
  }

  function metricBadges(result, opts) {
    const options = opts || {};
    const translate = options.t || defaultTranslator;
    const helpFn = options.scoreHelp || ((metric, res) => scoreHelp(metric, res, options.settings, translate));
    return [
      metricBadge(
        "match",
        String(result.matchScore),
        helpFn("match", result),
        toneForScore(result.matchScore),
        translate
      ),
      metricBadge(
        "client",
        String(result.clientQualityScore),
        helpFn("client", result),
        toneForScore(result.clientQualityScore),
        translate
      ),
      metricBadge(
        "competition",
        String(result.competitionScore),
        helpFn("competition", result),
        toneForScore(result.competitionScore),
        translate
      ),
      metricBadge(
        "risk",
        translate(`risk.${result.riskLevel}`),
        helpFn("risk", result),
        toneForRisk(result.riskLevel),
        translate
      )
    ].join("");
  }

  function scoreRing(value) {
    const score = Math.max(0, Math.min(100, Number(value) || 0));
    return `<svg class="uwe-score-ring__chart" viewBox="0 0 44 44" aria-hidden="true" focusable="false"><circle class="uwe-score-ring__track" cx="22" cy="22" r="19.5"/>${
      score > 0
        ? `<circle class="uwe-score-ring__arc" cx="22" cy="22" r="19.5" pathLength="100" stroke-dasharray="${score} 100"/>`
        : ""
    }</svg>`;
  }

  function scoreRow(label, value, helpText, tone, note) {
    const width = Math.max(0, Math.min(100, Number(value) || 0));
    return `
      <div class="uwe-breakdown__row uwe-tone--${tone} uwe-score-help" tabindex="0" role="button">
        <span class="uwe-breakdown__label">${escapeHtml(label)}</span>
        <span class="uwe-breakdown__figure"><strong>${width}</strong>${
          note ? `<em>${escapeHtml(note)}</em>` : ""
        }</span>
        <div class="uwe-meter"><span style="width: ${width}%"></span></div>
        ${scoreTip(helpText)}
      </div>
    `;
  }

  function listSection(title, items, kind) {
    if (!items.length) return "";
    return `
      <section class="uwe-section uwe-section--${kind}">
        <h3>${escapeHtml(title)}</h3>
        <ul class="uwe-list">
          ${items
            .map(
              (item) =>
                `<li>${icon(REASON_ICONS[kind])}<span>${escapeHtml(item)}</span></li>`
            )
            .join("")}
        </ul>
      </section>
    `;
  }

  function reasonColumns(result, opts) {
    const options = opts || {};
    const translate = options.t || defaultTranslator;
    const localize = options.localize || defaultLocalizer;
    const pros = listSection(
      translate("sidebar.reasonsFor"),
      (result.positiveReasons || []).map(localize),
      "for"
    );
    const cons = [
      listSection(
        translate("sidebar.reasonsAgainst"),
        (result.negativeReasons || []).map(localize),
        "against"
      ),
      listSection(translate("sidebar.risks"), (result.riskNotes || []).map(localize), "risk"),
      listSection(
        translate("sidebar.missing"),
        (result.missingSignals || []).map(localize),
        "missing"
      )
    ].join("");
    const columns = [pros, cons]
      .filter((column) => column.trim())
      .map((column) => `<div class="uwe-reasons__col">${column}</div>`);
    return columns.length
      ? `<div class="uwe-reasons">${columns.join("")}</div>`
      : "";
  }

  function decisionButton(action, selectedAction, tFn) {
    const translate = typeof tFn === "function" ? tFn : defaultTranslator;
    return `
      <button class="uwe-choice" type="button" data-uwe-decision="${action}" aria-pressed="${
        action === selectedAction ? "true" : "false"
      }" aria-label="${escapeHtml(
        translate("sidebar.selectAction", { action: translate(`action.${action}`) })
      )}">${escapeHtml(translate(`action.${action}`))}</button>
    `;
  }

  function templateUpdatedLabel(template, tFn) {
    if (!template || !template.updatedAt) return "";
    const date = new Date(template.updatedAt);
    if (Number.isNaN(date.getTime())) return "";
    const translate = typeof tFn === "function" ? tFn : defaultTranslator;
    return translate("sidebar.templateUpdated", {
      date: date.toLocaleDateString()
    });
  }

  function templateEditor(template, tFn) {
    const translate = typeof tFn === "function" ? tFn : defaultTranslator;
    return `
      <article class="uwe-template-item" data-uwe-template-id="${escapeHtml(
        template.id
      )}">
        <input
          type="text"
          data-uwe-template-question
          aria-label="${escapeHtml(translate("sidebar.templateQuestionPlaceholder"))}"
          value="${escapeHtml(template.question)}"
        />
        <textarea data-uwe-template-answer aria-label="${escapeHtml(
          translate("sidebar.templateAnswerPlaceholder")
        )}">${escapeHtml(template.answer)}</textarea>
        <div class="uwe-template-item__actions">
          <span>${escapeHtml(templateUpdatedLabel(template, translate))}</span>
          <button class="uwe-btn uwe-btn--quiet" type="button" data-uwe-template-update>${escapeHtml(
            translate("sidebar.updateTemplate")
          )}</button>
          <button class="uwe-btn uwe-btn--quiet uwe-btn--danger" type="button" data-uwe-template-delete>${escapeHtml(
            translate("sidebar.deleteTemplate")
          )}</button>
        </div>
      </article>
    `;
  }

  function proposalQuestionCard(question, index, templates, opts) {
    const options = opts || {};
    const translate = options.t || defaultTranslator;
    const apiConfigured = Boolean(options.apiConfigured);
    const match = bestQuestionTemplateMatch(question, templates);
    const template = match && match.template ? match.template : null;
    const answer = template ? template.answer : "";
    const matchText = template
      ? translate("sidebar.templateMatched", {
          percent: Math.round(match.similarity * 100)
        })
      : translate("sidebar.templateNotMatched");
    return `
      <article
        class="uwe-question-card"
        data-uwe-question-index="${index}"
        data-uwe-template-id="${escapeHtml(template ? template.id : "")}"
      >
        <p class="uwe-question-card__question">${escapeHtml(
          `${index + 1}. ${question}`
        )}</p>
        <div class="uwe-question-card__match">${escapeHtml(matchText)}</div>
        <textarea
          data-uwe-question-answer
          aria-label="${escapeHtml(`${question}: ${translate("sidebar.questionAnswerPlaceholder")}`)}"
          placeholder="${escapeHtml(translate("sidebar.questionAnswerPlaceholder"))}"
        >${escapeHtml(answer)}</textarea>
        <div class="uwe-question-actions">
          <button
            class="uwe-btn uwe-btn--quiet"
            type="button"
            data-uwe-ai-answer
            ${apiConfigured ? "" : "disabled"}
          >${escapeHtml(translate("sidebar.aiAnswer"))}</button>
          <button class="uwe-btn uwe-btn--quiet" type="button" data-uwe-copy-answer>${escapeHtml(
            translate("sidebar.copyAnswer")
          )}</button>
          <button class="uwe-btn uwe-btn--quiet" type="button" data-uwe-save-question-template>${escapeHtml(
            template ? translate("sidebar.updateTemplate") : translate("sidebar.saveTemplate")
          )}</button>
        </div>
      </article>
    `;
  }

  function proposalQuestionsSection(job, templates, opts) {
    const options = opts || {};
    const translate = options.t || defaultTranslator;
    const questions = proposalQuestionsOf(job);
    if (!questions.length) return "";
    const safeTemplates = Array.isArray(templates) ? templates : [];
    return `
      <section class="uwe-section uwe-question-panel" data-uwe-question-panel>
        <details class="uwe-question-details">
          <summary class="uwe-section-heading">
            <h3>${escapeHtml(translate("sidebar.proposalQuestions"))}</h3>
            <span class="uwe-count">${escapeHtml(
              translate("sidebar.questionCount", { count: questions.length })
            )}</span>
            ${icon("chevron")}
            <p class="uwe-question-collapsed-hint">${escapeHtml(
              translate("sidebar.questionCollapsedHint")
            )}</p>
          </summary>
          <div class="uwe-question-list">
            ${questions
              .map((question, index) =>
                proposalQuestionCard(question, index, safeTemplates, options)
              )
              .join("")}
          </div>
          <details class="uwe-template-manager">
            <summary>${escapeHtml(translate("sidebar.manageQuestionTemplates"))}${icon(
              "chevron"
            )}</summary>
            <div class="uwe-template-create">
              <input
                type="text"
                data-uwe-new-template-question
                aria-label="${escapeHtml(translate("sidebar.templateQuestionPlaceholder"))}"
                placeholder="${escapeHtml(translate("sidebar.templateQuestionPlaceholder"))}"
              />
              <textarea
                data-uwe-new-template-answer
                aria-label="${escapeHtml(translate("sidebar.templateAnswerPlaceholder"))}"
                placeholder="${escapeHtml(translate("sidebar.templateAnswerPlaceholder"))}"
              ></textarea>
              <button class="uwe-btn uwe-btn--quiet" type="button" data-uwe-template-create>${escapeHtml(
                translate("sidebar.addTemplate")
              )}</button>
            </div>
            <div class="uwe-template-list">
              ${safeTemplates.length
                ? safeTemplates.map((tpl) => templateEditor(tpl, translate)).join("")
                : `<p class="uwe-empty">${escapeHtml(translate("sidebar.noTemplates"))}</p>`}
            </div>
          </details>
        </details>
      </section>
    `;
  }

  function clientSignalsApi() {
    if (namespace.buildClientIntelItems) return namespace;
    if (typeof module !== "undefined" && module.exports && typeof require === "function") {
      return require("../scoring/clientSignals.js");
    }
    return namespace;
  }

  function clientIntelSection(result, boostTactic, tFn) {
    const intel = result && result.clientIntel;
    if (!intel && !boostTactic) return "";
    const translate = typeof tFn === "function" ? tFn : defaultTranslator;
    const signals = clientSignalsApi();
    const items = signals.buildClientIntelItems
      ? signals.buildClientIntelItems(intel, boostTactic, translate)
      : [];
    if (!items.length) return "";
    const rows = items.map((item) => {
      const classes = [
        "uwe-client-intel__item",
        item.tone && `uwe-tone--${item.tone}`,
        item.help && "uwe-score-help"
      ]
        .filter(Boolean)
        .join(" ");
      const helpAttrs = item.help ? ' tabindex="0" role="button"' : "";
      const kindAttr = item.kind ? ` data-uwe-intel="${escapeHtml(item.kind)}"` : "";
      const detailHtml = item.detail
        ? `<span class="uwe-client-intel__meta">${markNumbers(item.detail)}</span>`
        : "";
      const tipHtml = item.help ? scoreTip(item.help) : "";
      return `<div class="${classes}"${kindAttr}${helpAttrs}><span class="uwe-client-intel__label">${escapeHtml(
        item.label
      )}</span><strong class="uwe-client-intel__value">${escapeHtml(item.value)}</strong>${detailHtml}${tipHtml}</div>`;
    });
    return `<section class="uwe-client-intel" aria-label="${escapeHtml(
      translate("intel.heading")
    )}">${rows.join("")}</section>`;
  }

  function sidebarTemplate(
    job,
    result,
    selectedAction,
    savedNote,
    savedTags,
    templates,
    opts
  ) {
    const options = opts || {};
    const translate = options.t || defaultTranslator;
    const localize = options.localize || defaultLocalizer;
    const activeSettings = options.settings || namespace.DEFAULT_SETTINGS || {};
    const apiConfigured = Boolean(activeSettings.api && activeSettings.api.configured);
    const helpFn = options.scoreHelp || ((metric, res) => scoreHelp(metric, res, activeSettings, translate));
    const boostHtml = typeof options.boostBadge === "function" ? options.boostBadge(result.jobId) : "";
    const boostTactic = options.boostTactic || null;
    const clientIntelHtml = clientIntelSection(result, boostTactic, translate);
    const boostLine =
      boostHtml && !(boostTactic && boostTactic.tactic)
        ? `<div class="uwe-sidebar__boost">${boostHtml}</div>`
        : "";
    const action = result.recommendedAction;
    const actionLabel = translate(`action.${action}`);
    const reason = verdictReason(result, localize);
    const aiGated =
      action === "pass" || Boolean(boostTactic && boostTactic.tactic === "late_locked");
    const aiButtonHtml = `<button class="uwe-btn uwe-btn--secondary" type="button" data-uwe-ai ${
      apiConfigured ? "" : "disabled"
    }>${escapeHtml(
      apiConfigured ? translate("sidebar.ai") : translate("sidebar.aiUnavailable")
    )}</button>`;
    const aiOutputHtml = `<button class="uwe-ai-toggle" type="button" data-uwe-ai-toggle aria-expanded="true" hidden>
            <span data-uwe-ai-toggle-label>${escapeHtml(translate("sidebar.aiCollapse"))}</span>
            <i class="uwe-ai-toggle__chevron" aria-hidden="true"></i>
          </button>
          <div class="uwe-ai-result" data-uwe-ai-result hidden></div>`;
    const aiBlockHtml = aiGated
      ? `<details class="uwe-ai-funnel" data-uwe-ai-gate${options.aiGateOpen ? " open" : ""}>
            <summary>${escapeHtml(translate("sidebar.aiGateSummary"))}${icon("chevron")}</summary>
            <div class="uwe-ai-funnel__body">${aiButtonHtml}${aiOutputHtml}</div>
          </details>`
      : aiOutputHtml;

    return `
      <div class="uwe-sidebar__header" role="group" aria-label="${escapeHtml(
        translate("sidebar.summary")
      )}">
        <div class="uwe-score-ring uwe-score-ring--${action} uwe-score-help" tabindex="0" role="button" aria-label="${escapeHtml(
          `${translate("badge.overall")} ${result.overallScore}`
        )}">${scoreRing(result.overallScore)}<span class="uwe-score-ring__value">${
          result.overallScore
        }</span>${scoreTip(helpFn("overall", result))}</div>
        <div class="uwe-sidebar__lead">
          <div class="uwe-verdict">
            <div class="uwe-action uwe-action--${action} uwe-score-help" tabindex="0" role="button" aria-label="${escapeHtml(
              translate("sidebar.recommendedActionLabel", { action: actionLabel })
            )}">${escapeHtml(
              actionLabel
            )}${scoreTip(helpFn("action", result))}</div>
            ${
              reason
                ? `<p class="uwe-verdict__reason"><span class="uwe-visually-hidden">${escapeHtml(
                    translate("sidebar.actionReason")
                  )}: </span>${escapeHtml(reason)}</p>`
                : ""
            }
          </div>
          <div class="uwe-sidebar__compact">${metricBadges(result, {
            t: translate,
            settings: activeSettings,
            scoreHelp: helpFn
          })}${boostHtml}</div>
          <div class="uwe-sidebar__caption">
            <h2 class="uwe-sidebar__title">${escapeHtml(translate("sidebar.title"))}</h2>
            <p class="uwe-job-title">${escapeHtml(job.title)}</p>
          </div>
        </div>
        <button class="uwe-sidebar__toggle" type="button" data-uwe-toggle aria-expanded="true" aria-controls="uwe-sidebar-body"><span data-uwe-toggle-label>${escapeHtml(
          translate("sidebar.collapse")
        )}</span>${icon("chevron")}</button>
      </div>
      <div class="uwe-sidebar__body" id="uwe-sidebar-body">
        <section class="uwe-breakdown" aria-label="${escapeHtml(translate("sidebar.breakdown"))}">
          ${scoreRow(
            translate("badge.match"),
            result.matchScore,
            helpFn("match", result),
            toneForScore(result.matchScore)
          )}
          ${scoreRow(
            translate("badge.client"),
            result.clientQualityScore,
            helpFn("client", result),
            toneForScore(result.clientQualityScore)
          )}
          ${scoreRow(
            translate("badge.competition"),
            result.competitionScore,
            helpFn("competition", result),
            toneForScore(result.competitionScore)
          )}
          ${scoreRow(
            translate("badge.risk"),
            result.riskScore,
            helpFn("risk", result),
            toneForRisk(result.riskLevel),
            translate(`risk.${result.riskLevel}`)
          )}
        </section>
        ${boostLine}
        ${clientIntelHtml}
        ${reasonColumns(result, { t: translate, localize })}
        ${proposalQuestionsSection(job, templates, { t: translate, apiConfigured })}
        <section class="uwe-section uwe-decision">
          <div class="uwe-decision__choice">
            <h3>${escapeHtml(translate("sidebar.decision"))}</h3>
            <div class="uwe-decision-grid">
              ${decisionButton("apply", selectedAction, translate)}
              ${decisionButton("watch", selectedAction, translate)}
              ${decisionButton("maybe", selectedAction, translate)}
              ${decisionButton("pass", selectedAction, translate)}
            </div>
          </div>
          <div class="uwe-decision__fields">
            <textarea class="uwe-note" rows="1" data-uwe-note aria-label="${escapeHtml(
              translate("sidebar.notes")
            )}" placeholder="${escapeHtml(
              translate("sidebar.notes")
            )}">${escapeHtml(savedNote)}</textarea>
            <input class="uwe-tags" data-uwe-tags aria-label="${escapeHtml(
              translate("sidebar.tags")
            )}" placeholder="${escapeHtml(
              translate("sidebar.tags")
            )}" value="${escapeHtml(savedTags)}" />
          </div>
          <div class="uwe-actions">
            <button class="uwe-btn uwe-btn--primary" type="button" data-uwe-save>${escapeHtml(
              translate("sidebar.save")
            )}</button>
            ${aiGated ? "" : aiButtonHtml}
            <div class="uwe-status" data-uwe-status role="status" aria-live="polite"></div>
          </div>
          ${aiBlockHtml}
        </section>
      </div>
    `;
  }

  function aiJobKey(job, result) {
    return String(
      (result && result.jobId) ||
        (job && (job.jobId || job.url || job.title)) ||
        ""
    );
  }

  function stemQuestionToken(token) {
    return String(token || "")
      .replace(/ies$/, "y")
      .replace(/(?:ing|ed|es|s)$/, "");
  }

  function normalizeQuestionForMatch(value) {
    return String(value || "")
      .toLowerCase()
      .replace(/[^a-z0-9+#.]+/g, " ")
      .replace(/\b(?:the|a|an|your|you|i|we|our|have|has|had|with|for|to|of|and|or|in|on|at|by|from|is|are|was|were|be|been|when|what|which|how|why|do|does|did|can|could|would|should|please|describe|tell|about|following|question|questions)\b/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function questionTokens(value) {
    return normalizeQuestionForMatch(value)
      .split(" ")
      .map(stemQuestionToken)
      .filter(Boolean);
  }

  function questionSimilarity(left, right) {
    const leftTokens = questionTokens(left);
    const rightTokens = questionTokens(right);
    if (!leftTokens.length || !rightTokens.length) return 0;

    const leftKey = leftTokens.join(" ");
    const rightKey = rightTokens.join(" ");
    if (leftKey === rightKey) return 1;
    if (leftKey.includes(rightKey) || rightKey.includes(leftKey)) return 0.88;

    const leftSet = new Set(leftTokens);
    const rightSet = new Set(rightTokens);
    const intersection = Array.from(leftSet).filter((token) => rightSet.has(token))
      .length;
    if (!intersection) return 0;
    const union = new Set([...leftSet, ...rightSet]).size;
    const jaccard = intersection / union;
    const coverage = intersection / Math.min(leftSet.size, rightSet.size);
    return jaccard * 0.62 + coverage * 0.38;
  }

  function bestQuestionTemplateMatch(question, templates) {
    let best = null;
    (Array.isArray(templates) ? templates : []).forEach((template) => {
      if (!template || !template.question || !template.answer) return;
      const similarity = questionSimilarity(question, template.question);
      if (similarity < QUESTION_TEMPLATE_MATCH_THRESHOLD) return;
      if (!best || similarity > best.similarity) {
        best = { template, similarity };
      }
    });
    return best;
  }

  function matchedQuestionTemplatesForAi(questions, templates) {
    return questions
      .map((question) => {
        const match = bestQuestionTemplateMatch(question, templates);
        if (!match || !match.template) return null;
        return {
          question,
          matchedQuestion: match.template.question,
          answerTemplate: match.template.answer,
          similarity: Number(match.similarity.toFixed(2))
        };
      })
      .filter(Boolean);
  }

  function proposalQuestionsOf(job) {
    const seen = new Set();
    return (Array.isArray(job && job.proposalQuestions) ? job.proposalQuestions : [])
      .map((question) => cleanText(question))
      .filter((question) => {
        const key = normalizeQuestionForMatch(question);
        if (!key || seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .slice(0, 12);
  }

  function questionTemplatesSignature(templates) {
    return (Array.isArray(templates) ? templates : [])
      .map((template) =>
        [
          template.id,
          template.updatedAt,
          template.question,
          String(template.answer || "").length
        ].join(":")
      )
      .join("|");
  }

  function cleanAiDraftAnswer(value) {
    return String(value || "")
      .replace(/\n\s*(?:[-*]\s*|\d+\.\s*)?$/, "")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  function questionAnswerDraftsFromAiText(value) {
    const text = String(value || "").replace(/\r\n?/g, "\n");
    const drafts = [];
    const pattern =
      /(?:^|\n)\s*(?:[-*]\s*|\d+\.\s*)?(?:\*\*)?Question\s*:\s*(?:\*\*)?([\s\S]*?)\s+(?:\*\*)?Draft answer\s*:\s*(?:\*\*)?([\s\S]*?)(?=\n\s*(?:[-*]\s*|\d+\.\s*)?(?:\*\*)?Question\s*:|\n#{1,6}\s+|$)/gi;
    let match = pattern.exec(text);
    while (match) {
      const question = cleanText(match[1]);
      const answer = cleanAiDraftAnswer(match[2]);
      if (question && answer) drafts.push({ question, answer });
      match = pattern.exec(text);
    }
    return drafts.slice(0, 12);
  }

  function bestDraftForQuestion(question, drafts) {
    let best = null;
    drafts.forEach((draft) => {
      const similarity = questionSimilarity(question, draft.question);
      if (similarity < 0.45) return;
      if (!best || similarity > best.similarity) {
        best = { ...draft, similarity };
      }
    });
    return best;
  }

  function cardQuestionText(card) {
    const value =
      card && card.querySelector(".uwe-question-card__question")
        ? card.querySelector(".uwe-question-card__question").textContent
        : "";
    return cleanText(String(value || "").replace(/^\d+\.\s*/, ""));
  }

  function fillQuestionAnswersFromAiText(sidebar, text) {
    const drafts = questionAnswerDraftsFromAiText(text);
    if (!drafts.length || !sidebar || !sidebar.querySelectorAll) return;

    const cards = Array.from(sidebar.querySelectorAll(".uwe-question-card"));
    cards.forEach((card, index) => {
      const answer = card.querySelector("[data-uwe-question-answer]");
      if (!answer || answer.getAttribute("data-uwe-user-edited") === "true") {
        return;
      }
      const question = cardQuestionText(card);
      const matched = bestDraftForQuestion(question, drafts) || drafts[index];
      if (!matched || !matched.answer) return;
      answer.value = matched.answer;
      answer.setAttribute("data-uwe-ai-filled", "true");
    });
  }

  function compactJobForAi(job, templates, result, boostTactic) {
    const proposalQuestions = proposalQuestionsOf(job);
    const rawDesc = String((job && job.description) || "");
    const tailIdx = rawDesc.search(
      /\b(?:client['’]?s\s+recent\s+history|other\s+open\s+jobs\s+by\s+this\s+client)\b/i
    );
    const cleanDesc = (tailIdx > 0 ? rawDesc.slice(0, tailIdx) : rawDesc)
      .trim()
      .slice(0, 3600);
    const signals = clientSignalsApi();
    const clientIntel =
      signals.summarizeClientIntelForAi && (result || boostTactic)
        ? signals.summarizeClientIntelForAi(result && result.clientIntel, boostTactic)
        : (result && result.clientIntel) || (job && job.clientIntel) || null;
    return {
      jobId: job.jobId,
      url: job.url,
      title: job.title,
      description: cleanDesc,
      skills: Array.isArray(job.skills) ? job.skills.slice(0, 24) : [],
      proposalQuestions,
      proposalQuestionAnswerTemplates: matchedQuestionTemplatesForAi(
        proposalQuestions,
        templates
      ),
      budgetType: job.budgetType,
      hourlyMin: job.hourlyMin,
      hourlyMax: job.hourlyMax,
      fixedBudget: job.fixedBudget,
      experienceLevel: job.experienceLevel,
      proposalCount: job.proposalCount,
      proposalCountLabel: job.proposalCountLabel,
      proposalCountBucket: job.proposalCountBucket,
      proposalCountIsOpenEnded: job.proposalCountIsOpenEnded,
      clientPaymentVerified: job.clientPaymentVerified,
      clientRating: job.clientRating,
      clientSpend: job.clientSpend,
      clientHireRate: job.clientHireRate,
      clientAverageHourlyRate: job.clientAverageHourlyRate,
      clientOpenJobs: job.clientOpenJobs,
      clientReviewCount: job.clientReviewCount,
      countryOrTimezone: job.countryOrTimezone,
      postedAge: job.postedAge,
      postedAgeHours: job.postedAgeHours,
      lastViewedByClient: job.lastViewedByClient,
      lastViewedHours: job.lastViewedHours,
      interviewCount: job.interviewCount,
      inviteCount: job.inviteCount,
      unansweredInviteCount: job.unansweredInviteCount,
      hiredCount: job.hiredCount,
      shortlistedCount: job.shortlistedCount,
      archivedCount: job.archivedCount,
      ...(clientIntel ? { clientIntel } : {})
    };
  }

  function compactScoreForAi(result) {
    return {
      overallScore: result.overallScore,
      recommendedAction: result.recommendedAction,
      matchScore: result.matchScore,
      clientQualityScore: result.clientQualityScore,
      competitionScore: result.competitionScore,
      riskScore: result.riskScore,
      riskLevel: result.riskLevel,
      positiveReasons: result.positiveReasons,
      negativeReasons: result.negativeReasons,
      riskNotes: result.riskNotes,
      missingSignals: result.missingSignals
    };
  }

  const api = {
    QUESTION_TEMPLATE_MATCH_THRESHOLD,
    rawErrorMessage,
    isInvalidatedContextError,
    runtimeErrorMessage,
    sendRuntimeMessage,
    parseRgb,
    relativeLuminance,
    detectPageTheme,
    resolveEffectiveTheme,
    shouldForceSolidSurface,
    applyTheme,
    escapeHtml,
    renderInlineMarkdown,
    renderMarkdown,
    icon,
    toneForScore,
    toneForRisk,
    markNumbers,
    scoreTip,
    badge,
    metricBadge,
    verdictReason,
    verdictBadge,
    cleanLabelTitle,
    contextBadge,
    scoreHelp,
    metricBadges,
    scoreRing,
    scoreRow,
    listSection,
    reasonColumns,
    decisionButton,
    templateUpdatedLabel,
    templateEditor,
    proposalQuestionCard,
    proposalQuestionsSection,
    clientIntelSection,
    sidebarTemplate,
    aiJobKey,
    stemQuestionToken,
    normalizeQuestionForMatch,
    questionTokens,
    questionSimilarity,
    bestQuestionTemplateMatch,
    matchedQuestionTemplatesForAi,
    proposalQuestionsOf,
    questionTemplatesSignature,
    cleanAiDraftAnswer,
    questionAnswerDraftsFromAiText,
    bestDraftForQuestion,
    cardQuestionText,
    fillQuestionAnswersFromAiText,
    compactJobForAi,
    compactScoreForAi
  };

  root.UpworkEnhancer = { ...namespace, ...api };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : window);
