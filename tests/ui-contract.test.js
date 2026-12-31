const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");

const defaultSettings = require("../src/shared/defaultSettings.js");
const i18n = require("../src/shared/i18n.js");
const { scoreJob } = require("../src/scoring/scoreJob.js");
const profileParser = require("../src/content/profileParser.js");
const upworkParser = require("../src/content/upworkParser.js");
const contentHelpers = require("../src/content/contentHelpers.js");
const contentDetailPanel = require("../src/content/contentDetailPanel.js");
const contentScript = require("../src/content/upworkContentScript.js");

function makeTranslator(lang = "en") {
  return (key, params) => i18n.t(lang, key, params);
}

function makeLocalizer(lang = "en") {
  return (reason) => i18n.localizeReason(lang, reason);
}

function makeClassList(initial = []) {
  const set = new Set(initial);
  return {
    add: (...names) => names.forEach((name) => set.add(name)),
    remove: (...names) => names.forEach((name) => set.delete(name)),
    contains: (name) => set.has(name),
    toggle: (name, force) => {
      if (force === undefined) {
        if (set.has(name)) {
          set.delete(name);
          return false;
        }
        set.add(name);
        return true;
      }
      if (force) set.add(name);
      else set.delete(name);
      return Boolean(force);
    }
  };
}

function makeStyle() {
  const props = new Map();
  return {
    width: "",
    left: "",
    right: "",
    top: "",
    bottom: "",
    maxHeight: "",
    setProperty(name, value) {
      props.set(name, String(value));
    },
    getPropertyValue(name) {
      return props.get(name) || "";
    }
  };
}

function makeStubElement(opts = {}) {
  const attrs = new Map(Object.entries(opts.attrs || {}));
  const children = opts.children ? [...opts.children] : [];
  const element = {
    tagName: (opts.tagName || "DIV").toUpperCase(),
    textContent: opts.textContent || "",
    value: opts.value || "",
    open: Boolean(opts.open),
    parentElement: opts.parentElement || null,
    previousElementSibling: opts.previousElementSibling || null,
    nextElementSibling: opts.nextElementSibling || null,
    ownerDocument: opts.ownerDocument || null,
    classList: makeClassList(opts.classes || []),
    style: makeStyle(),
    children,
    getAttribute: (name) => (attrs.has(name) ? attrs.get(name) : null),
    setAttribute: (name, value) => attrs.set(name, String(value)),
    removeAttribute: (name) => attrs.delete(name),
    hasAttribute: (name) => attrs.has(name),
    getBoundingClientRect: () =>
      opts.rect || { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 },
    matches: (selector) => (opts.matches ? opts.matches(selector, element) : false),
    closest: (selector) => (opts.closest ? opts.closest(selector, element) : null),
    querySelector: (selector) =>
      opts.querySelector ? opts.querySelector(selector, element) : null,
    querySelectorAll: (selector) =>
      opts.querySelectorAll ? opts.querySelectorAll(selector, element) : [],
    insertBefore: (node, ref) => {
      node.parentElement = element;
      const index = children.indexOf(ref);
      if (index >= 0) children.splice(index, 0, node);
      else children.unshift(node);
      return node;
    },
    appendChild: (node) => {
      node.parentElement = element;
      children.push(node);
      return node;
    },
    cloneNode: () => ({
      textContent: element.textContent,
      querySelectorAll: () => []
    })
  };
  return element;
}

test("popup exposes quick operations without API key input", () => {
  const manifest = JSON.parse(readFileSync("manifest.json", "utf8"));
  const popup = readFileSync(manifest.action.default_popup, "utf8");
  const popupCss = readFileSync("src/popup/popup.css", "utf8");

  assert.equal(manifest.action.default_popup, "src/popup/popup.html");
  assert.match(popup, /id="language"/);
  assert.match(popup, /id="theme"/);
  assert.match(popup, /id="experimentalAutoCollapse"/);
  assert.match(popup, /id="autoCollapseThreshold"/);
  assert.match(popup, /id="openProfile"/);
  assert.match(popup, /id="importProfile"/);
  assert.match(popup, /id="testAi"/);
  assert.match(popup, /id="openOptions"/);
  assert.match(popup, /data-tag-editor="preferredSkills"/);
  assert.match(popup, /data-tag-editor="avoidedSkills"/);
  assert.doesNotMatch(popup, /<textarea id="preferredSkills"/);
  assert.match(popupCss, /--tag-editor-rows:\s*3/);
  assert.match(popupCss, /height:\s*600px/);
  assert.match(popupCss, /overflow-x:\s*hidden/);
  assert.match(popupCss, /#status\s*\{[\s\S]*white-space:\s*normal/);
  assert.match(popupCss, /#status\s*\{[\s\S]*overflow-wrap:\s*anywhere/);
  assert.doesNotMatch(popupCss, /100vh/);
  assert.doesNotMatch(popup, /apiKey|API key|type="password"/i);
  assert.match(popup, /class="popup-body"/);
  assert.match(popupCss, /\.popup-body\s*\{[\s\S]*overflow-y:\s*auto/);
  assert.match(
    popup,
    /<footer class="popup-footer">[\s\S]*id="status"[\s\S]*id="save"[\s\S]*<\/footer>/
  );
  Array.from(popup.matchAll(/data-i18n="([^"]+)"/g), (match) => match[1]).forEach(
    (key) => {
      assert.ok(i18n.MESSAGES.en[key], `missing en popup message for ${key}`);
      assert.ok(i18n.MESSAGES.zh[key], `missing zh popup message for ${key}`);
    }
  );
});

test("options page supports profile URL workflow and validates threshold ordering", () => {
  const options = readFileSync("src/options/options.html", "utf8");

  assert.match(options, /name="profileUrl"/);
  assert.match(options, /name="theme"/);
  assert.match(options, /name="experimentalAutoCollapse"/);
  assert.match(options, /name="autoCollapseThreshold"/);
  assert.match(options, /id="openProfile"/);
  assert.match(options, /id="importProfile"/);
  assert.match(options, /id="testAi"/);
  assert.match(options, /name="apiKey"/);
  assert.match(options, /name="offPlatformPhrases"/);
  assert.match(options, /data-tag-editor="preferredSkills"/);
  assert.match(options, /data-tag-editor="preferredProjectTypes"/);
  assert.doesNotMatch(options, /<textarea name="preferredSkills"/);
  assert.doesNotMatch(options, /<textarea name="preferredProjectTypes"/);
  assert.match(readFileSync("src/options/options.css", "utf8"), /--tag-editor-rows:\s*3/);

  const valid = defaultSettings.normalizeSettings({
    thresholds: { apply: 85, watch: 60, pass: 40 }
  });
  assert.deepEqual(valid.thresholds, { apply: 85, watch: 60, pass: 40 });

  const clamped = defaultSettings.normalizeSettings({
    thresholds: { apply: 120, watch: 50, pass: -10 }
  });
  assert.deepEqual(clamped.thresholds, { apply: 100, watch: 50, pass: 0 });

  const contradictory = defaultSettings.normalizeSettings({
    thresholds: { apply: 40, watch: 60, pass: 80 }
  });
  assert.deepEqual(contradictory.thresholds, defaultSettings.DEFAULT_SETTINGS.thresholds);
});

test("options page explains each settings group once", () => {
  const options = readFileSync("src/options/options.html", "utf8");
  const headings = Array.from(
    options.matchAll(/<h2 data-i18n="([^"]+)"/g),
    (match) => match[1]
  );

  assert.deepEqual(headings, [
    "options.sectionProfile",
    "options.sectionMatching",
    "options.sectionBudget",
    "options.sectionRisk",
    "options.weights",
    "options.thresholds",
    "options.ai",
    "options.sectionAppearance"
  ]);
  Array.from(options.matchAll(/data-i18n="([^"]+)"/g), (match) => match[1]).forEach(
    (key) => {
      assert.ok(i18n.MESSAGES.en[key], `missing en message for ${key}`);
      assert.ok(i18n.MESSAGES.zh[key], `missing zh message for ${key}`);
    }
  );
});

test("runtime messaging resolves invalidated extension context without throwing", async () => {
  const t = makeTranslator("en");
  const expected = t("sidebar.extensionReloaded");

  assert.equal(
    contentHelpers.runtimeErrorMessage(new Error("Extension context invalidated."), t),
    expected
  );

  const throwingRuntime = {
    sendMessage() {
      throw new Error("Extension context invalidated.");
    }
  };
  const thrownResult = await contentHelpers.sendRuntimeMessage(
    throwingRuntime,
    { type: "PING" },
    t
  );
  assert.deepEqual(thrownResult, {
    ok: false,
    invalidated: true,
    error: expected
  });

  const lastErrorRuntime = {
    lastError: { message: "Extension context invalidated." },
    sendMessage(_msg, cb) {
      cb(undefined);
    }
  };
  const lastErrorResult = await contentHelpers.sendRuntimeMessage(
    lastErrorRuntime,
    { type: "PING" },
    t
  );
  assert.deepEqual(lastErrorResult, {
    ok: false,
    invalidated: true,
    error: expected
  });

  const unavailable = await contentHelpers.sendRuntimeMessage(null, { type: "PING" }, t);
  assert.equal(unavailable.ok, false);
});

test("anchored inline detail placement and theme surface behavior", () => {
  const css = readFileSync("src/content/upworkContentScript.css", "utf8");

  assert.equal(contentDetailPanel.detailPlacement(), "inline");
  assert.match(css, /uwe-sidebar--inline/);
  assert.match(css, /uwe-sidebar--floating-left/);
  assert.match(css, /uwe-score-tip/);
  assert.match(css, /@media \(max-width: 980px\)/);

  const parent = makeStubElement({ tagName: "DIV" });
  const summarySection = makeStubElement({
    tagName: "SECTION",
    parentElement: parent,
    textContent:
      "Summary We need an experienced TypeScript engineer to build a Chrome extension with automation and clean architecture.",
    rect: { left: 100, top: 200, right: 700, bottom: 320, width: 600, height: 120 },
    matches: (sel) => /section|\.air3-card-section/.test(sel),
    closest: (sel, el) => (/section|\.air3-card-section/.test(sel) ? el : null)
  });
  parent.children.push(summarySection);
  const rootNode = makeStubElement({
    tagName: "MAIN",
    querySelectorAll: (sel) =>
      sel.includes("section") ? [summarySection] : []
  });
  const doc = { body: parent, querySelector: () => rootNode };
  const sidebar = makeStubElement({ tagName: "ASIDE", classes: ["uwe-sidebar"] });

  const anchor = contentDetailPanel.findInlineReviewAnchor(doc, rootNode);
  assert.equal(anchor, summarySection);

  assert.equal(
    contentDetailPanel.ensureInlineSidebarAnchored(sidebar, "inline", doc, rootNode),
    true
  );
  assert.equal(parent.children[0], sidebar);
  assert.equal(parent.children[1], summarySection);

  const emptyRoot = makeStubElement({ tagName: "MAIN", querySelectorAll: () => [] });
  assert.equal(
    contentDetailPanel.ensureInlineSidebarAnchored(sidebar, "inline", doc, emptyRoot),
    false
  );

  // Forced theme that disagrees with the page activates solid backdrop.
  assert.equal(contentHelpers.shouldForceSolidSurface("dark", "dark", "light"), true);
  assert.equal(contentHelpers.shouldForceSolidSurface("auto", "dark", "dark"), false);
  assert.equal(contentHelpers.shouldForceSolidSurface("light", "light", "light"), false);
  assert.equal(contentHelpers.resolveEffectiveTheme("auto", "dark"), "dark");
  assert.equal(contentHelpers.resolveEffectiveTheme("light", "dark"), "light");
});

test("job card strip leads with one verdict and flags only what needs attention", () => {
  const css = readFileSync("src/content/upworkContentScript.css", "utf8");
  const t = makeTranslator("en");
  const localize = makeLocalizer("en");

  const strongJob = {
    jobId: "~021111111",
    context: "job",
    title: "TypeScript Chrome Extension",
    description: "Need a TypeScript browser extension with automation and API integration.",
    skills: ["Chrome Extension", "TypeScript", "Automation"],
    budgetType: "hourly",
    hourlyMin: 55,
    hourlyMax: 75,
    proposalCount: 4,
    postedAgeHours: 1,
    clientPaymentVerified: true,
    clientRating: 4.95,
    clientSpend: 25000,
    clientHireRate: 85
  };
  const strongResult = scoreJob(strongJob, defaultSettings.DEFAULT_SETTINGS);
  const strongHtml = contentScript.renderCardBadgesHtml(strongJob, strongResult, {
    t,
    localize,
    settings: defaultSettings.DEFAULT_SETTINGS,
    boostBadgeHtml: '<span data-uwe-boost class="uwe-badge uwe-badge--boost uwe-badge--boost-prime"><span>Boost</span><strong><span class="uwe-seg"><b class="uwe-num">1c</b> Top-4</span></strong></span>'
  });

  assert.equal(contentHelpers.contextBadge(strongJob, t), "");
  assert.match(strongHtml, /uwe-badge--verdict/);
  assert.doesNotMatch(strongHtml, /uwe-badge--overall/);
  assert.equal((strongHtml.match(/uwe-badge--verdict/g) || []).length, 1);

  // Two-tier segmented HUD hierarchy: Verdict -> Client | Market -> Boost on Row 1, sub-scores in .uwe-card-panel__sub.
  const verdictIdx = strongHtml.indexOf("uwe-badge--verdict");
  const numsIdx = strongHtml.indexOf("data-uwe-client-nums");
  const boostIdx = strongHtml.indexOf("data-uwe-boost");
  const subIdx = strongHtml.indexOf("uwe-card-panel__sub");
  const metricIdx = strongHtml.indexOf("uwe-badge--metric");
  assert.ok(verdictIdx >= 0 && verdictIdx < numsIdx);
  assert.ok(numsIdx < boostIdx && boostIdx < subIdx && subIdx < metricIdx);

  const historyBadge = contentHelpers.contextBadge(
    { context: "history", title: "Previous project" },
    t
  );
  assert.match(historyBadge, /uwe-badge--context/);

  // Attention-only flag rules: weak sub-scores and risk >= medium get flags.
  const quietMatch = contentHelpers.metricBadge("match", "60", "help", "fair", t);
  assert.doesNotMatch(quietMatch, /uwe-flag/);
  const weakMatch = contentHelpers.metricBadge("match", "40", "help", "weak", t);
  assert.match(weakMatch, /uwe-flag/);
  assert.match(weakMatch, /uwe-tone--weak/);
  const fairRisk = contentHelpers.metricBadge("risk", "Medium", "help", "fair", t);
  assert.match(fairRisk, /uwe-flag/);
  assert.match(fairRisk, /uwe-tone--fair/);

  assert.match(css, /\.uwe-card-panel\s*\{[^}]*background:\s*var\(--uwe-capsule-fill\)/);
  assert.match(css, /\.uwe-card-panel\s*\{[^}]*width:\s*fit-content/);
  assert.match(css, /\.uwe-badge--verdict\s*\{[^}]*background:\s*var\(--uwe-tone-solid\)/);
  assert.match(css, /\.uwe-flag\s*\{[^}]*background:\s*var\(--uwe-tone-mark\)/);
  ["apply", "watch", "maybe", "pass"].forEach((action) => {
    assert.match(css, new RegExp(`\\.uwe-card-panel--${action},`));
  });
});

test("recommended actions share one accent at graded strength and inherit typeface", () => {
  const css = readFileSync("src/content/upworkContentScript.css", "utf8");
  const verdictTone = (action) => {
    const match = css.match(
      new RegExp(`\\.uwe-card-panel--${action},[^{]*\\{([^}]*)\\}`)
    );
    assert.ok(match, `missing verdict tone for ${action}`);
    return match[1];
  };

  assert.match(verdictTone("apply"), /--uwe-tone-solid:\s*var\(--uwe-accent-solid\)/);
  assert.match(verdictTone("watch"), /--uwe-tone-solid:\s*var\(--uwe-accent-strong\)/);
  assert.match(verdictTone("maybe"), /--uwe-tone-solid:\s*var\(--uwe-accent-soft\)/);
  assert.match(verdictTone("pass"), /--uwe-tone-solid:\s*transparent/);
  ["apply", "watch", "maybe"].forEach((action) => {
    assert.match(verdictTone(action), /--uwe-tone-mark:\s*var\(--uwe-accent-mark\)/);
  });
  assert.doesNotMatch(verdictTone("pass"), /--uwe-accent/);
  ["watch", "maybe"].forEach((action) => {
    assert.match(verdictTone(action), /--uwe-tone-on-solid:\s*var\(--uwe-ink\)/);
  });
  const popupCss = readFileSync("src/popup/popup.css", "utf8");
  const optionsCss = readFileSync("src/options/options.css", "utf8");
  assert.match(css, /font-variant-numeric:\s*tabular-nums/);
  assert.match(popupCss, /font-variant-numeric:\s*tabular-nums/);
  assert.match(optionsCss, /font-variant-numeric:\s*tabular-nums/);
  assert.match(css, /\.uwe-breakdown__figure\s*\{[^}]*letter-spacing:\s*-0\.02em/);
  assert.match(css, /\.uwe-client-intel__meta\s*\{[^}]*white-space:\s*normal/);
  assert.doesNotMatch(css, /\.uwe-client-intel__meta\s*\{[^}]*text-overflow:\s*ellipsis/);
  assert.doesNotMatch(css, /border-top:/);
  assert.doesNotMatch(css, /--uwe-info-/);
  assert.doesNotMatch(css, /--uwe-warn-solid/);
  assert.match(css, /font-family:\s*inherit/);
  assert.doesNotMatch(css, /font-family:[^;]*Inter/);
  assert.match(css, /\.uwe-surface-solid\s*\{[^}]*background:\s*var\(--uwe-surface\)/);
  assert.match(css, /left:\s*var\(--uwe-tip-shift, 0px\)/);
});

test("detail review header, narrow width toggle, and score-tip clamping", () => {
  const t = makeTranslator("en");
  const localize = makeLocalizer("en");
  const result = {
    jobId: "~02999",
    overallScore: 82,
    recommendedAction: "apply",
    actionGateReason: "Strong match",
    matchScore: 88,
    clientQualityScore: 80,
    competitionScore: 76,
    riskScore: 15,
    riskLevel: "low",
    positiveReasons: ["Matching skills"],
    negativeReasons: [],
    riskNotes: [],
    missingSignals: []
  };
  const job = { title: "Senior Extension Dev", proposalQuestions: [] };
  const html = contentHelpers.sidebarTemplate(job, result, "apply", "note", "tag1", [], {
    t,
    localize,
    settings: defaultSettings.DEFAULT_SETTINGS,
    boostBadge: () => ""
  });

  assert.match(html, /class="uwe-verdict__reason"/);
  assert.match(html, /class="uwe-sidebar__compact"/);
  assert.match(html, /data-uwe-toggle-label/);
  assert.match(html, /class="uwe-reasons"/);

  // When boostTactic is rendered in .uwe-client-intel, expanded body suppresses duplicate .uwe-sidebar__boost
  // while keeping compact header [data-uwe-boost] and attaching Top-4 bid tooltip to the Boost & review card.
  const clientSignals = require("../src/scoring/clientSignals.js");
  const boostState = {
    status: "done",
    bids: [{ amount: 24 }, { amount: 20 }, { amount: 16 }, { amount: 12 }]
  };
  const boostTactic = clientSignals.evaluateBoostTactic(
    { source: "detail", lastViewedHours: 2, inviteCount: 1, interviewCount: 0 },
    result,
    boostState,
    defaultSettings.DEFAULT_SETTINGS
  );
  const htmlWithTactic = contentHelpers.sidebarTemplate(job, result, "apply", "", "", [], {
    t,
    localize,
    settings: defaultSettings.DEFAULT_SETTINGS,
    boostBadge: () => '<span data-uwe-boost class="uwe-badge uwe-badge--boost"><span>Boost</span><strong><span class="uwe-seg"><b class="uwe-num">≥13c</b> Slot #4</span></strong></span>',
    boostTactic
  });
  assert.doesNotMatch(htmlWithTactic, /uwe-sidebar__boost/);
  assert.equal((htmlWithTactic.match(/data-uwe-boost/g) || []).length, 1);
  assert.match(htmlWithTactic, /data-uwe-intel="boost"/);
  assert.match(htmlWithTactic, /24 \/ 20 \/ 16 \/ 12 Connects/);

  const narrowSidebar = makeStubElement({
    classes: ["uwe-sidebar"],
    rect: { left: 0, top: 0, right: 420, bottom: 300, width: 420, height: 300 }
  });
  contentDetailPanel.syncSidebarWidth(narrowSidebar);
  assert.equal(narrowSidebar.classList.contains("uwe-sidebar--narrow"), true);

  const wideSidebar = makeStubElement({
    classes: ["uwe-sidebar"],
    rect: { left: 0, top: 0, right: 640, bottom: 300, width: 640, height: 300 }
  });
  contentDetailPanel.syncSidebarWidth(wideSidebar);
  assert.equal(wideSidebar.classList.contains("uwe-sidebar--narrow"), false);

  const tip = makeStubElement({
    classes: ["uwe-score-tip"],
    rect: { left: 450, top: 100, right: 690, bottom: 160, width: 240, height: 60 }
  });
  const panel = makeStubElement({
    classes: ["uwe-sidebar"],
    rect: { left: 200, top: 80, right: 600, bottom: 400, width: 400, height: 320 }
  });
  const trigger = makeStubElement({
    classes: ["uwe-score-help"],
    querySelector: (sel) => (sel === ":scope > .uwe-score-tip" ? tip : null),
    closest: (sel) => (sel.includes(".uwe-sidebar") ? panel : null)
  });

  contentDetailPanel.positionScoreTip(trigger, { innerWidth: 1200 });
  assert.equal(tip.style.getPropertyValue("--uwe-tip-shift"), "-90px");
});

test("proposal question templates and AI answer drafting work end-to-end", () => {
  assert.ok(defaultSettings.QUESTION_TEMPLATES_STORAGE_KEY);

  const parsedQuestions = upworkParser.parseProposalQuestions(
    null,
    "You will be asked to answer the following questions when submitting a proposal: " +
      "1. Describe your recent Chrome extension experience. " +
      "2. How do you handle API rate limits? Skills and Expertise"
  );
  assert.equal(parsedQuestions.length, 2);
  assert.match(parsedQuestions[0], /Chrome extension experience/i);

  const templates = [
    {
      id: "tpl-1",
      question: "Describe your Chrome extension development experience",
      answer: "I built multiple MV3 Chrome extensions with TypeScript."
    }
  ];
  const match = contentHelpers.bestQuestionTemplateMatch(
    parsedQuestions[0],
    templates
  );
  assert.ok(match);
  assert.equal(match.template.id, "tpl-1");

  const aiText =
    "- **Question:** Describe your recent Chrome extension experience.\n" +
    "  **Draft answer:** Built zero-build MV3 extensions for Upwork lead triage.\n" +
    "- **Question:** How do you handle API rate limits?\n" +
    "  **Draft answer:** Exponential backoff with jitter and local caching.";
  const drafts = contentHelpers.questionAnswerDraftsFromAiText(aiText);
  assert.equal(drafts.length, 2);
  assert.match(drafts[0].answer, /MV3 extensions/i);

  const answerInput = makeStubElement({ value: "" });
  const editedInput = makeStubElement({
    value: "Custom answer",
    attrs: { "data-uwe-user-edited": "true" }
  });
  const card1 = makeStubElement({
    querySelector: (sel) => {
      if (sel === "[data-uwe-question-answer]") return answerInput;
      if (sel === ".uwe-question-card__question") {
        return { textContent: `1. ${parsedQuestions[0]}` };
      }
      return null;
    }
  });
  const card2 = makeStubElement({
    querySelector: (sel) => {
      if (sel === "[data-uwe-question-answer]") return editedInput;
      if (sel === ".uwe-question-card__question") {
        return { textContent: `2. ${parsedQuestions[1]}` };
      }
      return null;
    }
  });
  const sidebar = makeStubElement({
    querySelectorAll: (sel) => (sel === ".uwe-question-card" ? [card1, card2] : [])
  });

  contentHelpers.fillQuestionAnswersFromAiText(sidebar, aiText);
  assert.match(answerInput.value, /MV3 extensions/i);
  assert.equal(answerInput.getAttribute("data-uwe-ai-filled"), "true");
  assert.equal(editedInput.value, "Custom answer");
});

test("profile parser persists public profile URL and detail parser handles saved preview h4", () => {
  const publicLink = makeStubElement({
    attrs: { href: "/freelancers/~01819ae594a03491cb?viewMode=1" }
  });
  const profileDoc = {
    location: { href: "https://www.upwork.com/freelancers/settings/profile" },
    title: "Alex D. - Full-Stack Developer - Upwork Freelancer from Tokyo, Japan",
    querySelector: (sel) => (sel.includes("/freelancers/~") ? publicLink : null),
    querySelectorAll: () => [],
    body: makeStubElement({ textContent: "Full-Stack Developer $45.00/hr" })
  };

  assert.equal(
    profileParser.profileUrlFromDocument(profileDoc),
    "https://www.upwork.com/freelancers/~01819ae594a03491cb?viewMode=1"
  );
  const profile = profileParser.parseFreelancerProfile(profileDoc);
  assert.equal(
    profile.profileUrl,
    "https://www.upwork.com/freelancers/~01819ae594a03491cb?viewMode=1"
  );
  assert.equal(upworkParser.parseFreelancerProfile, profileParser.parseFreelancerProfile);

  assert.equal(
    upworkParser.isDetailLikeUrl(
      "https://www.upwork.com/nx/search/jobs/saved/details/~022072337667605495293"
    ),
    true
  );
  const h4Title = makeStubElement({
    tagName: "H4",
    textContent: "Full-Stack SaaS Engineer",
    closest: () => null
  });
  const sectionHeading = makeStubElement({
    tagName: "H3",
    textContent: "Skills and Expertise",
    closest: () => null
  });
  const detailRoot = makeStubElement({
    tagName: "DIV",
    textContent:
      "Summary Looking for a Full-Stack SaaS Engineer. Payment verified. $50-$75/hr. Proposals: Less than 5.",
    matches: (sel) => sel.includes("job-details"),
    closest: () => null,
    querySelector: () => null,
    querySelectorAll: (sel) => {
      if (sel.includes("h4")) return [sectionHeading, h4Title];
      return [];
    }
  });
  const detailDoc = {
    location: {
      href: "https://www.upwork.com/nx/search/jobs/saved/details/~022072337667605495293"
    },
    title: "Upwork",
    querySelector: (sel) => (sel === "[data-test='job-details']" ? detailRoot : null),
    querySelectorAll: () => [],
    body: detailRoot
  };

  assert.equal(upworkParser.findDetailRootNode(detailDoc), detailRoot);
  const detail = upworkParser.parseJobDetail(detailDoc);
  assert.equal(detail.jobId, "~022072337667605495293");
  assert.equal(detail.title, "Full-Stack SaaS Engineer");
});

test("detail score cache, draft preservation, and stable sidebar signature reuse", () => {
  contentScript.clearCaches();
  const job = {
    jobId: "~02abc123",
    url: "https://www.upwork.com/jobs/~02abc123",
    context: "job"
  };
  const result = {
    jobId: "~02abc123",
    overallScore: 84,
    recommendedAction: "apply",
    matchScore: 85,
    clientQualityScore: 82,
    competitionScore: 80,
    riskScore: 10,
    riskLevel: "low",
    actionGateReason: "",
    positiveReasons: [],
    negativeReasons: [],
    riskNotes: [],
    missingSignals: []
  };

  contentScript.cacheDetailScore(job, result);
  const cached = contentScript.cachedDetailScoreForJob(job);
  assert.ok(cached);
  assert.equal(cached.result.overallScore, 84);
  assert.equal(contentScript.cachedDetailScoreForJob({ ...job, context: "history" }), null);

  const noteEl = makeStubElement({ value: "Great client" });
  const tagsEl = makeStubElement({ value: "priority, ext" });
  const answerEl = makeStubElement({
    value: "My drafted answer",
    attrs: { "data-uwe-user-edited": "true" }
  });
  const bodyEl = makeStubElement({ classes: ["uwe-sidebar__body"] });
  const qDetails = makeStubElement({ open: true });
  const tplManager = makeStubElement({ open: false });
  const sidebar = makeStubElement({
    attrs: { "data-uwe-draft-job-key": "~02abc123" },
    querySelector: (sel) => {
      if (sel === ".uwe-sidebar__body") return bodyEl;
      if (sel === "[data-uwe-decision][aria-pressed=\"true\"]") {
        return makeStubElement({ attrs: { "data-uwe-decision": "watch" } });
      }
      if (sel === ".uwe-question-details") return qDetails;
      if (sel === ".uwe-template-manager") return tplManager;
      if (sel === "[data-uwe-note]") return noteEl;
      if (sel === "[data-uwe-tags]") return tagsEl;
      return null;
    },
    querySelectorAll: (sel) =>
      sel === "[data-uwe-question-answer]" ? [answerEl] : []
  });

  const draftCache = new Map();
  const captured = contentDetailPanel.captureSidebarDraft(sidebar, draftCache);
  assert.equal(captured.selectedAction, "watch");
  assert.equal(captured.note, "Great client");
  assert.equal(captured.tags, "priority, ext");
  assert.equal(captured.questionsOpen, true);
  assert.deepEqual(captured.answers, [
    { value: "My drafted answer", userEdited: true }
  ]);

  const restoredAnswer = makeStubElement({ value: "" });
  const restoredQDetails = makeStubElement({ open: false });
  const restoredSidebar = makeStubElement({
    querySelector: (sel) => (sel === ".uwe-question-details" ? restoredQDetails : null),
    querySelectorAll: (sel) =>
      sel === "[data-uwe-question-answer]" ? [restoredAnswer] : []
  });
  contentDetailPanel.restoreSidebarDraft(restoredSidebar, draftCache.get("~02abc123"));
  assert.equal(restoredQDetails.open, true);
  assert.equal(restoredAnswer.value, "My drafted answer");
  assert.equal(restoredAnswer.getAttribute("data-uwe-user-edited"), "true");

  assert.equal(
    contentDetailPanel.isSidebarSignatureReusable("sig-1", "sig-1", sidebar),
    true
  );
  assert.equal(
    contentDetailPanel.isSidebarSignatureReusable("sig-2", "sig-1", sidebar),
    false
  );
});

test("markNumbers highlights numeric figures and parser guards list/detail injection boundaries", () => {
  const clientSignals = require("../src/scoring/clientSignals.js");
  const tEn = makeTranslator("en");

  // 1. Number-vs-label highlighting across EN and ZH without marking ordinal labels (Top-4, 4th, #4, 占前4)
  assert.equal(
    contentHelpers.markNumbers("$20k+ · 72% hire"),
    '<span class="uwe-seg"><b class="uwe-num">$20k+</b></span><span class="uwe-sep" aria-hidden="true"> · </span><span class="uwe-seg"><b class="uwe-num">72%</b> hire</span>'
  );
  assert.equal(
    contentHelpers.markNumbers("Proposals <5 · $45-$70/h"),
    '<span class="uwe-seg">Proposals <b class="uwe-num">&lt;5</b></span><span class="uwe-sep" aria-hidden="true"> · </span><span class="uwe-seg"><b class="uwe-num">$45-$70/h</b></span>'
  );
  assert.equal(
    contentHelpers.markNumbers("1c Top-4 · now 8/4"),
    '<span class="uwe-seg"><b class="uwe-num">1c</b> Top-4</span><span class="uwe-sep" aria-hidden="true"> · </span><span class="uwe-seg">now <b class="uwe-num">8/4</b></span>'
  );
  assert.equal(
    contentHelpers.markNumbers("Boost +1 Connect"),
    '<span class="uwe-seg">Boost <b class="uwe-num">+1</b> Connect</span>'
  );
  assert.equal(
    contentHelpers.markNumbers("Boost ≥13 Connects"),
    '<span class="uwe-seg">Boost <b class="uwe-num">≥13</b> Connects</span>'
  );
  assert.equal(
    contentHelpers.markNumbers("0c Organic (#4:25c)"),
    '<span class="uwe-seg"><b class="uwe-num">0c</b> Organic (#4:<b class="uwe-num">25c</b>)</span>'
  );
  assert.equal(
    contentHelpers.markNumbers("1c 占前4 · 现 8/4"),
    '<span class="uwe-seg"><b class="uwe-num">1c</b> 占前4</span><span class="uwe-sep" aria-hidden="true"> · </span><span class="uwe-seg">现 <b class="uwe-num">8/4</b></span>'
  );

  // 2. "Proposals: Fewer than 5" support in parser and hard-number capsule
  const fewerParsed = upworkParser.parseProposalSignal("Posted 2 hours ago • Proposals: Fewer than 5");
  assert.equal(fewerParsed.count, 4);
  assert.equal(fewerParsed.bucket, "low");
  assert.equal(
    clientSignals.buildListHardNumbers({ proposalCountLabel: "Fewer than 5", hourlyMin: 40, hourlyMax: 60 }, {}, {}, tEn)[0].text,
    "$40-$60/h · <5 proposals"
  );

  // 3. Route whitelist blocks Proposals, standalone Job Detail, Contracts, and Profile pages
  assert.equal(upworkParser.isListEligibleUrl("https://www.upwork.com/nx/find-work/best-matches"), true);
  assert.equal(upworkParser.isListEligibleUrl("https://www.upwork.com/nx/search/jobs/?q=typescript"), true);
  assert.equal(upworkParser.isListEligibleUrl("https://www.upwork.com/nx/search/jobs/saved"), true);
  assert.equal(upworkParser.isListEligibleUrl("https://www.upwork.com/nx/proposals"), false);
  assert.equal(upworkParser.isListEligibleUrl("https://www.upwork.com/nx/proposals/2136042824627888129"), false);
  assert.equal(upworkParser.isListEligibleUrl("https://www.upwork.com/jobs/~022138477840175664846"), false);
  assert.equal(upworkParser.isListEligibleUrl("https://www.upwork.com/nx/wm/freelancer/home"), false);
  assert.equal(upworkParser.isListEligibleUrl("https://www.upwork.com/freelancers/~01819ae594a03491cb"), false);

  // 4. Search/Saved card with data-ev-job-uid on <a> inside <h2> inside <div data-test="JobTileHeader">
  // climbs past JobTileHeader to <article data-test="JobTile"> and keeps ~02 cipher.
  const article = makeStubElement({
    tagName: "ARTICLE",
    classes: ["job-tile", "air3-card-list"],
    attrs: { "data-test": "JobTile", "data-ev-job-uid": "2137864199013338830" },
    textContent:
      "Senior TypeScript Engineer Needed for Chrome Extension Automation Platform. Hourly: $50-$75. Proposals: Fewer than 5. Payment verified. $40K+ spent."
  });
  const tileHeader = makeStubElement({
    tagName: "DIV",
    parentElement: article,
    classes: ["job-tile-header-line-height"],
    attrs: { "data-test": "JobTileHeader" },
    textContent:
      "Senior TypeScript Engineer Needed for Chrome Extension Automation Platform — long header text exceeding eighty chars"
  });
  const h2 = makeStubElement({
    tagName: "H2",
    parentElement: tileHeader,
    classes: ["job-tile-title"],
    textContent: "Senior TypeScript Engineer Needed for Chrome Extension Automation Platform"
  });
  const link = makeStubElement({
    tagName: "A",
    parentElement: h2,
    attrs: {
      href: "/jobs/Senior-TypeScript-Engineer_~022137864199013338830/",
      "data-ev-job-uid": "2137864199013338830"
    },
    textContent: "Senior TypeScript Engineer Needed for Chrome Extension Automation Platform",
    matches: (sel) => sel === "a[href]",
    closest: () => null
  });
  h2.closest = (sel) => {
    if (sel.includes("[data-test*='JobTile']") || sel.includes("[data-test*='job-tile']")) {
      return tileHeader;
    }
    return sel.includes("[data-test='JobTile']") || sel.includes(".job-tile") || sel.includes("article")
      ? article
      : null;
  };
  article.querySelector = (sel) => (sel.includes("h2") ? h2 : null);
  article.querySelectorAll = (sel) => (sel === "a[href]" ? [link] : []);
  const searchDoc = {
    location: { href: "https://www.upwork.com/nx/search/jobs/?q=typescript" },
    querySelector: () => null,
    querySelectorAll: (sel) => (sel === "a[href]" ? [link] : []),
    body: article
  };
  const cards = upworkParser.findJobCards(searchDoc);
  assert.equal(cards.length, 1);
  assert.equal(cards[0], article);
  assert.equal(upworkParser.parseJobCard(article).jobId, "~022137864199013338830");

  // 5. Standalone detail page with 50 client history items (>35k chars) ignores summary-less <aside>
  const longHistory = "5.0 stars. Reliable engineering delivery and clear communication. ".repeat(600);
  const jobLinkInput = makeStubElement({
    tagName: "INPUT",
    value: "https://www.upwork.com/jobs/~022138477840175664846",
    closest: () => null
  });
  const aside = makeStubElement({
    tagName: "ASIDE",
    textContent:
      "Apply now Send a proposal Job link About the client Payment verified $145K total spent 76% hire rate 42 reviews",
    closest: () => null,
    querySelectorAll: () => []
  });
  const mainRoot = makeStubElement({
    tagName: "MAIN",
    textContent: `Grok AI Integration Summary Need TypeScript automation and CRM integration. Activity on this job Proposals: 10 to 15 About the client Payment verified $145K total spent ${longHistory}`,
    closest: () => null,
    querySelectorAll: (sel) => (sel.includes("h4") ? [makeStubElement({ tagName: "H4", textContent: "Grok AI Integration", closest: () => null })] : [])
  });
  jobLinkInput.parentElement = aside;
  aside.parentElement = mainRoot;
  const standaloneDoc = {
    location: { href: "https://www.upwork.com/jobs/~022138477840175664846" },
    title: "Grok AI Integration - Upwork",
    body: makeStubElement({ tagName: "BODY" }),
    querySelector: (sel) => (sel === "main" ? mainRoot : null),
    querySelectorAll: (sel) => (sel.includes("input") ? [jobLinkInput] : [])
  };
  jobLinkInput.ownerDocument = standaloneDoc;
  mainRoot.ownerDocument = standaloneDoc;
  aside.ownerDocument = standaloneDoc;
  assert.equal(upworkParser.findDetailRootNode(standaloneDoc), mainRoot);
});
