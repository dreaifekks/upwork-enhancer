const test = require("node:test");
const assert = require("node:assert/strict");

const defaultSettings = require("../src/shared/defaultSettings.js");
const i18n = require("../src/shared/i18n.js");
const clientSignals = require("../src/scoring/clientSignals.js");
const { scoreJob } = require("../src/scoring/scoreJob.js");
const clientHistoryParser = require("../src/content/clientHistoryParser.js");
const upworkParser = require("../src/content/upworkParser.js");
const contentHelpers = require("../src/content/contentHelpers.js");
const contentDetailPanel = require("../src/content/contentDetailPanel.js");
const contentScript = require("../src/content/upworkContentScript.js");
const aiClient = require("../src/background/aiClient.js");

function makeTranslator(lang = "en") {
  return (key, params) => i18n.t(lang, key, params);
}

function makeLocalizer(lang = "en") {
  return (reason) => i18n.localizeReason(lang, reason);
}

function makeClassList(initial = []) {
  const set = new Set(initial);
  return {
    add: (...names) => names.forEach((n) => set.add(n)),
    remove: (...names) => names.forEach((n) => set.delete(n)),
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

function makeStubElement(opts = {}) {
  const attrs = new Map(Object.entries(opts.attrs || {}));
  const element = {
    tagName: (opts.tagName || "DIV").toUpperCase(),
    textContent: opts.textContent || "",
    innerHTML: opts.innerHTML || "",
    open: Boolean(opts.open),
    parentElement: opts.parentElement || null,
    classList: makeClassList(opts.classes || []),
    getAttribute: (name) => (attrs.has(name) ? attrs.get(name) : null),
    setAttribute: (name, value) => attrs.set(name, String(value)),
    removeAttribute: (name) => attrs.delete(name),
    matches: (selector) => (opts.matches ? opts.matches(selector, element) : false),
    closest: (selector) => (opts.closest ? opts.closest(selector, element) : null),
    contains: (other) => (opts.contains ? opts.contains(other, element) : false),
    querySelector: (selector) =>
      opts.querySelector ? opts.querySelector(selector, element) : null,
    querySelectorAll: (selector) =>
      opts.querySelectorAll ? opts.querySelectorAll(selector, element) : [],
    cloneNode: () => ({
      textContent: element.textContent,
      querySelectorAll: () => []
    })
  };
  return element;
}

test("parses About the client signals, open jobs fallback, and relative activity times", () => {
  assert.equal(
    clientHistoryParser.parseClientAboutSignals(
      null,
      "About the client $16.58 /hr avg hourly rate paid 75% hire rate, 2 open jobs"
    ).clientAverageHourlyRate,
    16.58
  );
  assert.equal(
    clientHistoryParser.parseClientAboutSignals(
      null,
      "Avg hourly rate paid: $38.50/hr. 1 open job."
    ).clientAverageHourlyRate,
    38.5
  );
  assert.equal(
    clientHistoryParser.parseClientAboutSignals(
      null,
      "About the client $17.44/hr avg hourly rate paid 3 open jobs"
    ).clientOpenJobs,
    3
  );
  // Does not confuse "Other open jobs by this client (3)" with "3 open jobs" — adds +1 for current job.
  assert.equal(
    clientHistoryParser.parseClientAboutSignals(
      null,
      "About the client $30K spent. Other open jobs by this client (3)"
    ).clientOpenJobs,
    4
  );
  assert.equal(
    clientHistoryParser.parseClientAboutSignals(
      null,
      "About the client $30K spent.",
      [{ title: "A" }, { title: "B" }]
    ).clientOpenJobs,
    3
  );

  assert.equal(clientHistoryParser.parseRelativeTimeHours("just now"), 0.05);
  assert.equal(clientHistoryParser.parseRelativeTimeHours("moments ago"), 0.05);
  assert.equal(clientHistoryParser.parseRelativeTimeHours("yesterday"), 24);
  assert.equal(clientHistoryParser.parseRelativeTimeHours("an hour ago"), 1);
  assert.equal(clientHistoryParser.parseRelativeTimeHours("a day ago"), 24);
  assert.equal(clientHistoryParser.parseRelativeTimeHours("a week ago"), 168);
  assert.equal(clientHistoryParser.parseRelativeTimeHours("a month ago"), 720);
  assert.equal(clientHistoryParser.parseRelativeTimeHours("3 hours ago"), 3);
});

test("scopes job activity strictly before client history and parses Plus stats", () => {
  const fullText = [
    "Summary Build a React automation tool. Posted 2 hours ago.",
    "Activity on this job",
    "Proposals: 10 to 15",
    "Last viewed by client: 20 hours ago",
    "Interviewing: 1",
    "Invites sent: 2",
    "Unanswered invites: 1",
    "Hired: 0",
    "5 shortlisted",
    "Archived: 12",
    "8 opened",
    "14 unopened",
    "Client's recent history (3)",
    "Old project Interviewing: 9 Invites sent: 9 Last viewed by client: 1 minute ago Hired: 5"
  ].join("\n");

  const activity = clientHistoryParser.parseJobActivitySignals(null, fullText);
  assert.equal(activity.lastViewedByClient, "20 hours ago");
  assert.equal(activity.lastViewedHours, 20);
  assert.equal(activity.interviewCount, 1);
  assert.equal(activity.inviteCount, 2);
  assert.equal(activity.unansweredInviteCount, 1);
  assert.equal(activity.hiredCount, 0);
  assert.equal(activity.shortlistedCount, 5);
  assert.equal(activity.archivedCount, 12);
  assert.equal(activity.proposalsOpened, 8);
  assert.equal(activity.proposalsUnopened, 14);

  // Never confuses "Posted 2 hours ago" with "Last viewed by client" or "Last viewed" with "opened".
  const noLastViewed = clientHistoryParser.parseJobActivitySignals(
    null,
    "Summary Posted 2 hours ago. Proposals: Less than 5. Unanswered invites: 2. 82% hire rate."
  );
  assert.equal(noLastViewed.lastViewedByClient, "");
  assert.equal(noLastViewed.lastViewedHours, null);
  assert.equal(noLastViewed.inviteCount, null);
  assert.equal(noLastViewed.unansweredInviteCount, 2);
  assert.equal(noLastViewed.hiredCount, null);
  assert.equal(noLastViewed.proposalsOpened, null);
});

test("parses client history entries from DOM and text while stripping titles from feedbackText", () => {
  const freelancerLink = makeStubElement({
    tagName: "A",
    textContent: "Yuriy L.",
    attrs: { href: "/freelancers/~019b5fabdfb27e5ad7/?referrer=1" }
  });
  const ratingBadge = makeStubElement({
    tagName: "SPAN",
    attrs: { "aria-label": "Rating is 4.4 out of 5" }
  });
  const titleLink = makeStubElement({
    tagName: "A",
    textContent: "Fix unresponsive navbar and cancelled order webhook",
    attrs: { href: "/jobs/~023333333", "data-cy": "job-title" }
  });
  const historyItem = makeStubElement({
    tagName: "ARTICLE",
    classes: ["history-item"],
    textContent:
      "Fix unresponsive navbar and cancelled order webhook To freelancer: Clear communication and smooth delivery. Billed: Yuriy L. $621.23. 16 hrs @ $35.00/hr. Payment verified. 5.0 stars.",
    querySelector: (sel) => {
      if (sel.includes("/freelancers/")) return freelancerLink;
      if (sel.includes("job-title") || sel.includes("/jobs/")) return titleLink;
      return null;
    },
    querySelectorAll: (sel) => (sel.includes("aria-label") ? [ratingBadge] : [])
  });
  const historyHeading = makeStubElement({
    tagName: "H2",
    textContent: "Client's recent history (1)"
  });
  const historySection = makeStubElement({
    tagName: "SECTION",
    classes: ["client-history"],
    textContent: `${historyHeading.textContent} ${historyItem.textContent}`,
    matches: (sel) => /section|\.client-history/.test(sel),
    querySelectorAll: (sel) => {
      if (sel.includes("history-item")) return [historyItem];
      if (sel.includes("h2")) return [historyHeading];
      return [];
    }
  });
  historyHeading.parentElement = historySection;
  historyItem.parentElement = historySection;

  const docRoot = makeStubElement({
    tagName: "MAIN",
    querySelectorAll: (sel) => (sel.includes("h2") ? [historyHeading] : [])
  });

  const entries = clientHistoryParser.parseClientHistoryEntries(docRoot, "");
  assert.equal(entries.length, 1);
  assert.equal(
    entries[0].title,
    "Fix unresponsive navbar and cancelled order webhook"
  );
  assert.equal(entries[0].hours, 16);
  assert.equal(entries[0].hourlyRate, 35);
  assert.equal(entries[0].billedAmount, 621.23);
  assert.equal(entries[0].budgetType, "hourly");
  assert.equal(entries[0].freelancerKey, "~019b5fabdfb27e5ad7");
  assert.equal(entries[0].freelancerName, "Yuriy L.");
  assert.equal(entries[0].minRating, 4.4);
  // Title technical keywords must be stripped so JSS red flags do not false-trigger!
  assert.equal(clientSignals.detectJssRedFlags(entries[0].feedbackText).length, 0);

  // Pure-text fallback (no DOM node)
  const textEntries = clientHistoryParser.parseClientHistoryEntries(
    null,
    [
      "Client's recent history (2)",
      "Logo redesign for e-commerce store",
      "Fixed-price $250.00. 5.0 stars. Great collaborator.",
      "React API integration fix",
      "12 hrs @ $15.00/hr. 4.4 stars. Client was unresponsive and didn't reply.",
      "Other open jobs by this client (1)",
      "React API integration fix"
    ].join("\n")
  );
  assert.equal(textEntries.length, 2);
  assert.equal(textEntries[0].budgetType, "fixed");
  assert.equal(textEntries[0].billedAmount, 250);
  assert.equal(textEntries[0].hourlyRate, null);
  assert.equal(textEntries[1].hourlyRate, 15);
  assert.equal(textEntries[1].billedAmount, 180);
  assert.equal(textEntries[1].minRating, 4.4);
  assert.ok(clientSignals.detectJssRedFlags(textEntries[1].feedbackText).includes("unresponsive"));

  const otherOpen = clientHistoryParser.parseOtherOpenJobs(
    null,
    "Other open jobs by this client (2)\nReact API integration fix Hourly\nBrand Landing Page Fixed-price",
    ""
  );
  assert.equal(otherOpen.length, 2);
  assert.equal(otherOpen[0].title, "React API integration fix");
});

test("Santorini negative backtest: wide-range rate bait + 4.4 star unresponsive drops to Pass", () => {
  const santoriniJob = {
    jobId: "~02santorini",
    title: "Senior TypeScript Chrome Extension & AI Automation Engineer",
    description:
      "Build a TypeScript Chrome extension with OpenAI API automation. Payment verified.",
    skills: ["Chrome Extension", "TypeScript", "Automation", "OpenAI"],
    budgetType: "hourly",
    hourlyMin: 20,
    hourlyMax: 60,
    proposalCount: 4,
    postedAgeHours: 2,
    clientPaymentVerified: true,
    clientRating: 4.88,
    clientSpend: 41000,
    clientHireRate: 75,
    clientAverageHourlyRate: 16.58,
    clientHistory: [
      { title: "Frontend React task", hours: 10, hourlyRate: 15, billedAmount: 150, minRating: 5.0, feedbackText: "Smooth project." },
      { title: "API integration script", hours: 8, hourlyRate: 19, billedAmount: 152, minRating: 5.0, feedbackText: "Good work." },
      { title: "Bug fixes in Node.js", hours: 12, hourlyRate: 12, billedAmount: 144, minRating: 5.0, feedbackText: "Fast turnaround." },
      { title: "Quick landing tweak", fixed: true, billedAmount: 25, minRating: 5.0, feedbackText: "Done." },
      {
        title: "Automation workflow setup",
        billedAmount: 200,
        minRating: 4.4,
        feedbackText: "Client was unresponsive and didn't reply for a week."
      }
    ]
  };

  const fullResult = scoreJob(santoriniJob, defaultSettings.DEFAULT_SETTINGS);
  assert.equal(fullResult.clientIntel.budgetAnchor, "bait_budget");
  assert.equal(fullResult.clientIntel.jssSignal, "red_flag");
  assert.equal(fullResult.recommendedAction, "pass");
  assert.equal(fullResult.riskLevel, "high");
  assert.ok(fullResult.riskNotes.some((n) => n.key === "reason.baitBudget"));
  assert.ok(fullResult.riskNotes.some((n) => n.key === "reason.jssRedFlag"));

  // Even with clean 5.0 stars, Santorini rate bait (< 0.65 * minimumHourlyRate) alone blocks Apply!
  const baitOnlyJob = {
    ...santoriniJob,
    clientHistory: santoriniJob.clientHistory.map((e) => ({
      ...e,
      minRating: 5.0,
      feedbackText: "Great collaboration."
    }))
  };
  const baitOnlyResult = scoreJob(baitOnlyJob, defaultSettings.DEFAULT_SETTINGS);
  assert.equal(baitOnlyResult.clientIntel.budgetAnchor, "bait_budget");
  assert.notEqual(baitOnlyResult.recommendedAction, "apply");
  assert.ok(baitOnlyResult.riskNotes.some((n) => n.key === "reason.baitBudget"));

  // High fixed contract support exempts clients who pay $1,500+ fixed from hourly bait false positives.
  const highFixedClient = {
    ...baitOnlyJob,
    clientHistory: [
      { title: "Full SaaS MVP", billedAmount: 1800, minRating: 5.0, feedbackText: "Excellent." },
      { title: "Admin Dashboard", billedAmount: 1200, minRating: 5.0, feedbackText: "Excellent." }
    ]
  };
  const fixedRes = scoreJob(highFixedClient, defaultSettings.DEFAULT_SETTINGS);
  assert.notEqual(fixedRes.clientIntel.budgetAnchor, "bait_budget");
});

test("Eigen positive backtest: Direct Founder focused buyer lands squarely in Apply + Prime Boost", () => {
  const eigenJob = {
    jobId: "~02eigen",
    title: "Build Chrome Extension & AI Integration for Sales Workflow",
    description:
      "Direct founder looking for a TypeScript browser extension with OpenAI API automation.",
    skills: ["Chrome Extension", "TypeScript", "Automation", "OpenAI"],
    budgetType: "fixed",
    fixedBudget: 2000,
    proposalCount: 4,
    postedAgeHours: 3,
    lastViewedByClient: "3 hours ago",
    lastViewedHours: 3,
    interviewCount: 0,
    inviteCount: 0,
    clientPaymentVerified: true,
    clientRating: 5.0,
    clientSpend: 18000,
    clientHireRate: 100,
    clientOpenJobs: 1,
    clientHistory: [
      {
        title: "Brand Logo & Product UI/UX Designer",
        hours: 25,
        hourlyRate: 55,
        billedAmount: 1375,
        freelancerKey: "~design1",
        minRating: 5.0,
        feedbackText: "Loved working with this founder."
      },
      {
        title: "SEO & Growth Copywriter for SaaS Launch",
        hours: 20,
        hourlyRate: 50,
        billedAmount: 1000,
        freelancerKey: "~growth1",
        minRating: 5.0,
        feedbackText: "Clear goals and prompt feedback."
      },
      {
        title: "Full-Stack TypeScript Web App Engineer",
        hours: 60,
        hourlyRate: 65,
        billedAmount: 3900,
        freelancerKey: "~dev1",
        minRating: 5.0,
        feedbackText: "Long-term collaborative client."
      }
    ]
  };

  const result = scoreJob(eigenJob, defaultSettings.DEFAULT_SETTINGS);
  assert.equal(result.recommendedAction, "apply");
  assert.ok(result.overallScore >= 88);
  assert.equal(result.clientIntel.archetype, "direct_owner");
  assert.equal(result.clientIntel.zombieSignal, "focused_buyer");
  assert.equal(result.clientIntel.jssSignal, "safe_repeat");
  assert.ok(result.positiveReasons.some((r) => r.key === "reason.clientDirectOwner"));
  assert.ok(result.positiveReasons.some((r) => r.key === "reason.focusedBuyer"));
  assert.ok(result.positiveReasons.some((r) => r.key === "reason.activeClientReview"));

  const tacticNoBoost = clientSignals.evaluateBoostTactic(
    eigenJob,
    result,
    null,
    defaultSettings.DEFAULT_SETTINGS
  );
  assert.equal(tacticNoBoost.tactic, "prime_boost");

  const tacticAffordable = clientSignals.evaluateBoostTactic(
    eigenJob,
    result,
    { status: "done", bids: [{ amount: 22 }, { amount: 18 }, { amount: 15 }, { amount: 12 }] },
    defaultSettings.DEFAULT_SETTINGS
  );
  assert.equal(tacticAffordable.tactic, "prime_boost");
  assert.equal(tacticAffordable.fourthSlotBid, 12);

  const tacticInflated = clientSignals.evaluateBoostTactic(
    eigenJob,
    result,
    { status: "done", bids: [{ amount: 65 }, { amount: 50 }, { amount: 42 }, { amount: 35 }] },
    defaultSettings.DEFAULT_SETTINGS
  );
  assert.equal(tacticInflated.tactic, "organic_only");
  assert.equal(tacticInflated.reasonKey, "boostTactic.reason.organicHighBid");
});

test("detects Plus Screened Wave, Hidden Gem, Dev Middleman, Zombie/Duplicate, Late Locked, and JSS guards", () => {
  const baseJob = {
    title: "TypeScript Chrome Extension Automation",
    description: "Need browser extension with TypeScript and API integration.",
    skills: ["Chrome Extension", "TypeScript", "Automation"],
    budgetType: "hourly",
    hourlyMin: 45,
    hourlyMax: 65,
    proposalCount: 4,
    postedAgeHours: 4,
    clientPaymentVerified: true,
    clientRating: 4.9,
    clientSpend: 20000,
    clientHireRate: 80
  };

  // Plus Screened Wave (shortlisted >= 4 or archived >= 10 with lastViewedHours >= 18)
  const screenedJob = { ...baseJob, shortlistedCount: 5, lastViewedHours: 20 };
  const screenedRes = scoreJob(screenedJob, defaultSettings.DEFAULT_SETTINGS);
  assert.equal(screenedRes.clientIntel.reviewWindow.isScreenedWave, true);
  assert.ok(screenedRes.negativeReasons.some((r) => r.key === "reason.screenedWave"));
  assert.equal(
    clientSignals.evaluateBoostTactic(screenedJob, screenedRes, null, defaultSettings.DEFAULT_SETTINGS).tactic,
    "screened_wave"
  );

  const archivedWave = { ...baseJob, archivedCount: 12, lastViewedHours: 18 };
  assert.equal(
    clientSignals.evaluateBoostTactic(
      archivedWave,
      scoreJob(archivedWave, defaultSettings.DEFAULT_SETTINGS),
      null,
      defaultSettings.DEFAULT_SETTINGS
    ).tactic,
    "screened_wave"
  );

  // Hidden Gem unpriced client (suppresses missingBudget so it can reach Apply)
  const hiddenGemJob = {
    ...baseJob,
    budgetType: "",
    hourlyMin: null,
    hourlyMax: null,
    fixedBudget: null,
    clientAverageHourlyRate: 55
  };
  const gemRes = scoreJob(hiddenGemJob, defaultSettings.DEFAULT_SETTINGS);
  assert.equal(gemRes.clientIntel.budgetAnchor, "hidden_gem");
  assert.equal(
    gemRes.missingSignals.some((m) => m.key === "reason.missingBudget"),
    false
  );
  assert.equal(gemRes.recommendedAction, "apply");

  // Dev Middleman
  const middlemanJob = {
    ...baseJob,
    clientHistory: [
      { title: "React bug fix", hours: 5, hourlyRate: 18, billedAmount: 90, minRating: 5.0 },
      { title: "Python scraper script", hours: 6, hourlyRate: 20, billedAmount: 120, minRating: 5.0 },
      { title: "Node.js API fix", hours: 4, hourlyRate: 16, billedAmount: 64, minRating: 5.0 },
      { title: "WordPress plugin tweak", hours: 5, hourlyRate: 15, billedAmount: 75, minRating: 5.0 }
    ]
  };
  const midRes = scoreJob(middlemanJob, defaultSettings.DEFAULT_SETTINGS);
  assert.equal(midRes.clientIntel.archetype, "dev_middleman");
  assert.ok(midRes.riskNotes.some((r) => r.key === "reason.clientDevMiddleman"));

  // Zombie open jobs + Duplicate repost
  const dupZombieJob = {
    ...baseJob,
    clientOpenJobs: 9,
    clientHireRate: 30,
    otherOpenJobs: [
      { title: "TypeScript Chrome Extension Automation Engineer", url: "", jobId: "~99" }
    ]
  };
  const dupRes = scoreJob(dupZombieJob, defaultSettings.DEFAULT_SETTINGS);
  assert.equal(dupRes.clientIntel.zombieSignal, "duplicate_repost");
  assert.ok(dupRes.riskNotes.some((r) => r.key === "reason.duplicateOpenJob"));
  assert.ok(dupRes.negativeReasons.some((r) => r.key === "reason.zombieOpenJobs"));

  // Late / Locked Pool forces Pass when invites >= 5 && interviewing >= 3
  const lockedJob = { ...baseJob, inviteCount: 6, interviewCount: 3 };
  const lockedRes = scoreJob(lockedJob, defaultSettings.DEFAULT_SETTINGS);
  assert.equal(lockedRes.recommendedAction, "pass");
  assert.equal(lockedRes.actionGateReason.key, "actionGate.lateLockedPool");
  assert.equal(
    clientSignals.evaluateBoostTactic(lockedJob, lockedRes, null, defaultSettings.DEFAULT_SETTINGS).tactic,
    "late_locked"
  );

  // Repeat-hire JSS bonus & technical title non-false-positive
  const repeatSafeJob = {
    ...baseJob,
    clientHistory: [
      {
        title: "Fix unresponsive menu in React app",
        hours: 20,
        hourlyRate: 45,
        billedAmount: 900,
        freelancerKey: "~same1",
        minRating: 5.0,
        feedbackText: "Never cancelled a milestone, always responsive."
      },
      {
        title: "Cancelled order webhook handler",
        hours: 25,
        hourlyRate: 45,
        billedAmount: 1125,
        freelancerKey: "~same1",
        minRating: 5.0,
        feedbackText: "Great ongoing partnership."
      }
    ]
  };
  const repeatRes = scoreJob(repeatSafeJob, defaultSettings.DEFAULT_SETTINGS);
  assert.equal(repeatRes.clientIntel.jssSignal, "safe_repeat");
  assert.equal(repeatRes.clientIntel.repeatHireCount, 1);
  assert.equal(repeatRes.clientIntel.redFlags.length, 0);
  assert.ok(repeatRes.positiveReasons.some((r) => r.key === "reason.repeatHireLongTerm"));
});

test("Two-stage funnel renders client intel, folds AI gate on pass/late_locked, and compresses AI prompt", () => {
  const t = makeTranslator("en");
  const localize = makeLocalizer("en");
  const passJob = {
    jobId: "~02pass",
    title: "Low-rate bait gig",
    description:
      "Summary Build a React app. Client's recent history (10) Very noisy raw history block that should be stripped before LLM.",
    skills: ["React"],
    budgetType: "hourly",
    hourlyMin: 20,
    hourlyMax: 60,
    proposalCount: 50,
    proposalCountBucket: "extreme",
    clientPaymentVerified: true,
    clientAverageHourlyRate: 14,
    inviteCount: 6,
    interviewCount: 3,
    clientHistory: [
      { title: "App tweak", hours: 8, hourlyRate: 14, billedAmount: 112, minRating: 4.2, feedbackText: "Client was unresponsive." },
      { title: "API tweak", hours: 8, hourlyRate: 14, billedAmount: 112, minRating: 5.0, feedbackText: "Okay." }
    ]
  };
  const settings = defaultSettings.publicSettings({
    ...defaultSettings.DEFAULT_SETTINGS,
    api: { enabled: true, baseUrl: "https://api.example.com/v1", model: "demo", apiKey: "k" }
  });
  const passResult = scoreJob(passJob, settings);
  const boostTactic = clientSignals.evaluateBoostTactic(passJob, passResult, null, settings);

  const foldedHtml = contentHelpers.sidebarTemplate(
    passJob,
    passResult,
    "pass",
    "",
    "",
    [],
    { t, localize, settings, boostBadge: () => "", boostTactic }
  );
  assert.match(foldedHtml, /class="uwe-client-intel"/);
  assert.match(foldedHtml, /data-uwe-ai-gate(?![^>]*\bopen\b)/);
  assert.match(foldedHtml, /Local rules recommend skipping/);

  const expandedHtml = contentHelpers.sidebarTemplate(
    passJob,
    passResult,
    "pass",
    "",
    "",
    [],
    { t, localize, settings, boostBadge: () => "", boostTactic, aiGateOpen: true }
  );
  assert.match(expandedHtml, /data-uwe-ai-gate open/);

  // Draft capture/restore preserves aiGateOpen
  const draftCache = new Map();
  const aiGateStub = makeStubElement({ open: true });
  const sidebarStub = makeStubElement({
    attrs: { "data-uwe-draft-job-key": "~02pass" },
    querySelector: (sel) => {
      if (sel === ".uwe-sidebar__body") return makeStubElement();
      if (sel === "[data-uwe-ai-gate]") return aiGateStub;
      return null;
    }
  });
  const captured = contentDetailPanel.captureSidebarDraft(sidebarStub, draftCache);
  assert.equal(captured.aiGateOpen, true);
  const restoredGate = makeStubElement({ open: false });
  contentDetailPanel.restoreSidebarDraft(
    makeStubElement({
      querySelector: (sel) => (sel === "[data-uwe-ai-gate]" ? restoredGate : null)
    }),
    draftCache.get("~02pass")
  );
  assert.equal(restoredGate.open, true);

  // Stage 2 compression: strips raw trailing history boilerplate & injects compact clientIntel
  const compacted = contentHelpers.compactJobForAi(passJob, [], passResult, boostTactic);
  assert.doesNotMatch(compacted.description, /Client's recent history/);
  assert.equal(compacted.clientIntel.budgetAnchor, "bait_budget");
  assert.equal(compacted.clientIntel.boostTactic.tactic, "late_locked");

  const prompt = aiClient.buildPrompt(compacted, passResult, settings);
  assert.match(prompt, /"clientIntel"/);
  assert.match(prompt, /"bait_budget"/);
  assert.doesNotMatch(prompt, /Very noisy raw history block/);

  const qPrompt = aiClient.buildQuestionAnswerPrompt({
    job: compacted,
    question: "How would you approach this?",
    template: null,
    settings
  });
  assert.match(qPrompt, /"clientIntel"/);
  assert.doesNotMatch(qPrompt, /Very noisy raw history block/);
});

test("Experimental auto-collapse normalizes settings, guards context, and toggles cards non-destructively", () => {
  assert.equal(defaultSettings.normalizeSettings({}).experimentalAutoCollapse, false);
  assert.equal(defaultSettings.normalizeSettings({}).autoCollapseThreshold, 58);
  assert.equal(
    defaultSettings.normalizeSettings({ autoCollapseThreshold: 12 }).autoCollapseThreshold,
    30
  );
  assert.equal(
    defaultSettings.normalizeSettings({ autoCollapseThreshold: 99 }).autoCollapseThreshold,
    85
  );
  assert.equal(
    defaultSettings.normalizeSettings({ autoCollapseThreshold: "not-a-number" }).autoCollapseThreshold,
    58
  );

  contentScript.clearCaches();
  const enabledSettings = defaultSettings.normalizeSettings({
    experimentalAutoCollapse: true,
    autoCollapseThreshold: 58
  });
  const disabledSettings = defaultSettings.normalizeSettings({
    experimentalAutoCollapse: false,
    autoCollapseThreshold: 58
  });
  const t = makeTranslator("en");
  const localize = makeLocalizer("en");

  const lowJob = {
    jobId: "~02lowcard",
    context: "job",
    title: "Small budget legacy PHP fix",
    description: "Quick fix. Payment unverified. Fixed-price $50. Proposals: 50+.",
    fixedBudget: 50,
    proposalCount: 50,
    proposalCountLabel: "50+",
    proposalCountBucket: "extreme",
    clientPaymentVerified: false,
    clientHireRate: 25
  };
  const lowResult = scoreJob(lowJob, enabledSettings);
  assert.ok(lowResult.overallScore < 58 || lowResult.recommendedAction === "pass");

  const card = makeStubElement({ tagName: "ARTICLE" });
  const panel = makeStubElement({ tagName: "DIV", parentElement: card });

  // Disabled by default -> never collapses
  assert.equal(
    contentScript.shouldAutoCollapseCard(card, lowJob, lowResult, disabledSettings, null),
    false
  );
  // Never collapses history or clientJob items or detail roots
  assert.equal(
    contentScript.shouldAutoCollapseCard(
      card,
      { ...lowJob, context: "history" },
      lowResult,
      enabledSettings,
      null
    ),
    false
  );
  assert.equal(
    contentScript.shouldAutoCollapseCard(
      card,
      { ...lowJob, context: "clientJob" },
      lowResult,
      enabledSettings,
      null
    ),
    false
  );
  assert.equal(
    contentScript.shouldAutoCollapseCard(card, lowJob, lowResult, enabledSettings, card),
    false
  );
  // On a search list page (not a detail page), activeDetailRoot returns null so <main> does not block feed cards
  const searchListDoc = {
    location: { href: "https://www.upwork.com/nx/search/jobs/" },
    title: "Upwork",
    body: makeStubElement({ tagName: "BODY", textContent: "Jobs list" }),
    querySelector: (sel) => (sel === "main" ? makeStubElement({ tagName: "MAIN" }) : null),
    querySelectorAll: () => []
  };
  assert.equal(contentScript.activeDetailRoot(searchListDoc), null);

  // Eligible low-score feed card collapses into one-line summary bar with deterrent tags & toggle
  const state1 = contentScript.applyCardCollapseState(card, panel, lowJob, lowResult, {
    settings: enabledSettings,
    detailRoot: null,
    t,
    localize,
    boostBadgeHtml: ""
  });
  assert.equal(state1.eligible, true);
  assert.equal(state1.isCollapsed, true);
  assert.equal(card.classList.contains("uwe-job-card--collapsed"), true);
  assert.equal(panel.classList.contains("uwe-card-panel--collapsed"), true);
  assert.match(panel.innerHTML, /uwe-collapse-title/);
  assert.match(panel.innerHTML, /uwe-collapse-tag/);
  assert.match(panel.innerHTML, /25% hire rate/);
  assert.match(panel.innerHTML, /data-uwe-card-toggle aria-expanded="false">Expand</);

  // Clicking toggle expands in place and persists manual override across re-renders
  const toggleBtn = makeStubElement({
    tagName: "BUTTON",
    closest: (sel) => (sel === ".uwe-card-panel" ? panel : null)
  });
  const nextCollapsed = contentScript.toggleCardCollapse(toggleBtn, {
    settings: enabledSettings,
    detailRoot: null,
    t,
    localize,
    boostBadgeHtml: ""
  });
  assert.equal(nextCollapsed, false);
  assert.equal(card.classList.contains("uwe-job-card--collapsed"), false);
  assert.match(panel.innerHTML, /data-uwe-card-toggle aria-expanded="true">Collapse</);

  // Re-applying preserves manual expand override
  const stateAfterRerender = contentScript.applyCardCollapseState(
    card,
    panel,
    lowJob,
    lowResult,
    {
      settings: enabledSettings,
      detailRoot: null,
      t,
      localize,
      boostBadgeHtml: ""
    }
  );
  assert.equal(stateAfterRerender.isCollapsed, false);
  assert.equal(card.classList.contains("uwe-job-card--collapsed"), false);

  // Disabling experimentalAutoCollapse cleanly uncollapses everything
  contentScript.toggleCardCollapse(toggleBtn, {
    settings: enabledSettings,
    detailRoot: null,
    t,
    localize,
    boostBadgeHtml: ""
  });
  assert.equal(card.classList.contains("uwe-job-card--collapsed"), true);
  const stateDisabled = contentScript.applyCardCollapseState(
    card,
    panel,
    lowJob,
    lowResult,
    {
      settings: disabledSettings,
      detailRoot: null,
      t,
      localize,
      boostBadgeHtml: ""
    }
  );
  assert.equal(stateDisabled.eligible, false);
  assert.equal(stateDisabled.isCollapsed, false);
  assert.equal(card.classList.contains("uwe-job-card--collapsed"), false);
});

test("covers edge cases: low_history, single_track, jss caution, hired locked, mergeJobSignals, and zh rendering", () => {
  const baseJob = {
    title: "TypeScript Chrome Extension Automation",
    description: "Need browser extension with TypeScript and API integration.",
    skills: ["Chrome Extension", "TypeScript", "Automation"],
    proposalCount: 4,
    postedAgeHours: 4,
    clientPaymentVerified: true,
    clientRating: 4.9,
    clientSpend: 20000,
    clientHireRate: 80
  };

  // Weak/missing posted budget + low historical avg rate -> low_history (not bait_budget)
  const lowHistoryRes = scoreJob(
    { ...baseJob, hourlyMin: 20, hourlyMax: 25, clientAverageHourlyRate: 15 },
    defaultSettings.DEFAULT_SETTINGS
  );
  assert.equal(lowHistoryRes.clientIntel.budgetAnchor, "low_history");
  assert.ok(lowHistoryRes.negativeReasons.some((r) => r.key === "reason.lowHistoricalRate"));

  // High-pay single-track dev client stays single_track with zero dev_middleman penalty
  const strongDevClient = scoreJob(
    {
      ...baseJob,
      hourlyMin: 50,
      hourlyMax: 75,
      clientHistory: [
        { title: "React SaaS dashboard", hours: 80, hourlyRate: 70, billedAmount: 5600, minRating: 5.0 },
        { title: "Node.js API service", hours: 60, hourlyRate: 65, billedAmount: 3900, minRating: 5.0 },
        { title: "Python ETL pipeline", hours: 50, hourlyRate: 68, billedAmount: 3400, minRating: 5.0 },
        { title: "TypeScript Chrome extension", hours: 45, hourlyRate: 72, billedAmount: 3240, minRating: 5.0 }
      ]
    },
    defaultSettings.DEFAULT_SETTINGS
  );
  assert.equal(strongDevClient.clientIntel.archetype, "single_track");
  assert.equal(
    strongDevClient.riskNotes.some((n) => n.key === "reason.clientDevMiddleman"),
    false
  );

  // Single 4.4 star with clean feedback -> jss caution (medium risk)
  const cautionRes = scoreJob(
    {
      ...baseJob,
      hourlyMin: 50,
      hourlyMax: 70,
      clientHistory: [
        { title: "React frontend", hours: 15, hourlyRate: 50, billedAmount: 750, minRating: 4.4, feedbackText: "Decent project." }
      ]
    },
    defaultSettings.DEFAULT_SETTINGS
  );
  assert.equal(cautionRes.clientIntel.jssSignal, "caution");
  assert.equal(cautionRes.riskLevel, "medium");
  assert.ok(cautionRes.riskNotes.some((n) => n.key === "reason.jssLowHistoryRating"));

  // Hired >= 1 without active interviewing -> late_locked, blocks apply
  const hiredLockedJob = { ...baseJob, hourlyMin: 50, hourlyMax: 70, hiredCount: 1, interviewCount: 0 };
  const hiredLockedRes = scoreJob(hiredLockedJob, defaultSettings.DEFAULT_SETTINGS);
  assert.notEqual(hiredLockedRes.recommendedAction, "apply");
  assert.equal(
    clientSignals.evaluateBoostTactic(hiredLockedJob, hiredLockedRes, null, defaultSettings.DEFAULT_SETTINGS).tactic,
    "late_locked"
  );

  // Stale posted >= 72h + lastViewed >= 48h -> forces Pass + late_locked
  const staleLockedRes = scoreJob(
    { ...baseJob, hourlyMin: 50, hourlyMax: 70, postedAgeHours: 80, lastViewedHours: 52 },
    defaultSettings.DEFAULT_SETTINGS
  );
  assert.equal(staleLockedRes.recommendedAction, "pass");
  assert.equal(staleLockedRes.actionGateReason.key, "actionGate.lateLockedPool");

  // mergeJobSignals preserves all new detail-only signals
  const merged = upworkParser.mergeJobSignals(
    { jobId: "~02m", title: "Job", clientHistory: [], otherOpenJobs: [], clientOpenJobs: null },
    {
      clientAverageHourlyRate: 42.5,
      clientOpenJobs: 2,
      unansweredInviteCount: 1,
      lastViewedByClient: "2 hours ago",
      lastViewedHours: 2,
      hiredCount: 0,
      shortlistedCount: 3,
      archivedCount: 4,
      proposalsOpened: 6,
      proposalsUnopened: 8,
      clientHistory: [{ title: "Past work", hourlyRate: 45 }],
      otherOpenJobs: [{ title: "Other job", url: "", jobId: "~02o" }]
    }
  );
  assert.equal(merged.clientAverageHourlyRate, 42.5);
  assert.equal(merged.clientOpenJobs, 2);
  assert.equal(merged.lastViewedHours, 2);
  assert.equal(merged.shortlistedCount, 3);
  assert.equal(merged.clientHistory.length, 1);
  assert.equal(merged.otherOpenJobs.length, 1);

  // scoreSignature reflects clientIntel changes
  const sigA = contentScript.scoreSignature(lowHistoryRes);
  const sigB = contentScript.scoreSignature(strongDevClient);
  assert.notEqual(sigA, sigB);

  // Chinese localization for sidebar intel, folded AI gate, and collapsed card toggle
  const tZh = makeTranslator("zh");
  const locZh = makeLocalizer("zh");
  const zhSettings = defaultSettings.publicSettings({
    ...defaultSettings.DEFAULT_SETTINGS,
    language: "zh",
    experimentalAutoCollapse: true
  });
  const zhSidebar = contentHelpers.sidebarTemplate(
    { jobId: "~02zh", title: "低分外包需求", proposalQuestions: [] },
    staleLockedRes,
    "pass",
    "",
    "",
    [],
    {
      t: tZh,
      localize: locZh,
      settings: zhSettings,
      boostBadge: () => "",
      boostTactic: clientSignals.evaluateBoostTactic(
        { ...baseJob, postedAgeHours: 80, lastViewedHours: 52 },
        staleLockedRes,
        null,
        zhSettings
      )
    }
  );
  assert.match(zhSidebar, /本地规则建议跳过/);
  assert.match(zhSidebar, /免投止损/);

  const zhBar = contentScript.renderCollapsedCardPanelHtml(
    { jobId: "~02zh", title: "低分外包需求", clientHireRate: 20, proposalCountLabel: "50+", proposalCountBucket: "extreme" },
    staleLockedRes,
    true,
    { t: tZh, localize: locZh, settings: zhSettings, boostBadgeHtml: "" }
  );
  assert.match(zhBar, /雇佣率 20%/);
  assert.match(zhBar, /data-uwe-card-toggle aria-expanded="false">展开</);
});

function makeMiniDomNode(tagName, opts = {}) {
  const attrs = new Map(Object.entries(opts.attrs || {}));
  const childNodes = [];
  const node = {
    nodeType: tagName === "#text" ? 3 : 1,
    tagName: tagName === "#text" ? "" : tagName.toUpperCase(),
    nodeValue: opts.nodeValue || "",
    parentElement: null,
    childNodes,
    get children() {
      return childNodes.filter((c) => c.nodeType === 1);
    },
    classList: makeClassList(opts.classes || []),
    get textContent() {
      if (this.nodeType === 3) return this.nodeValue;
      return childNodes.map((c) => c.textContent).join("");
    },
    getAttribute: (name) => (attrs.has(name) ? attrs.get(name) : null),
    setAttribute: (name, value) => attrs.set(name, String(value)),
    hasAttribute: (name) => attrs.has(name),
    contains(other) {
      if (other === node) return true;
      return childNodes.some((c) => c === other || (c.contains && c.contains(other)));
    },
    matches(selector) {
      if (node.nodeType !== 1) return false;
      return selector.split(",").some((part) => {
        const s = part.trim();
        if (s.startsWith(".")) return node.classList.contains(s.slice(1));
        if (s === "a[href]") {
          return node.tagName === "A" && node.hasAttribute("href");
        }
        if (s === 'a[href*="/jobs/"]') {
          return node.tagName === "A" && String(node.getAttribute("href") || "").includes("/jobs/");
        }
        if (s === 'a[href*="/freelancers/"]') {
          return node.tagName === "A" && String(node.getAttribute("href") || "").includes("/freelancers/");
        }
        if (s === '[data-cy="job-title"]') {
          return node.getAttribute("data-cy") === "job-title";
        }
        if (s === '[data-test*="job-title"]') {
          return String(node.getAttribute("data-test") || "").includes("job-title");
        }
        if (s === "[role='heading']") return node.getAttribute("role") === "heading";
        if (s === "[aria-label]" || s === "[title]") {
          return node.hasAttribute(s.slice(1, -1));
        }
        if (s.includes("data-test*='history-item'")) {
          return String(node.getAttribute("data-test") || "").includes("history-item");
        }
        return s.toUpperCase() === node.tagName;
      });
    },
    closest(selector) {
      let cur = node;
      while (cur) {
        if (cur.matches && cur.matches(selector)) return cur;
        cur = cur.parentElement;
      }
      return null;
    },
    querySelectorAll(selector) {
      const out = [];
      const visit = (cur) => {
        cur.childNodes.forEach((child) => {
          if (child.nodeType === 1) {
            if (child.matches(selector)) out.push(child);
            visit(child);
          }
        });
      };
      visit(node);
      return out;
    },
    querySelector(selector) {
      return node.querySelectorAll(selector)[0] || null;
    },
    append(...items) {
      items.forEach((item) => {
        const child =
          typeof item === "string"
            ? makeMiniDomNode("#text", { nodeValue: item })
            : item;
        child.parentElement = node;
        childNodes.push(child);
      });
      return node;
    }
  };
  if (opts.children) node.append(...opts.children);
  return node;
}

function wireDocumentOrder(root) {
  const ordered = [];
  const collect = (cur) => {
    ordered.push(cur);
    cur.childNodes.forEach(collect);
  };
  collect(root);
  ordered.forEach((node, idx) => {
    node.compareDocumentPosition = (other) => {
      const otherIdx = ordered.indexOf(other);
      if (otherIdx < 0 || otherIdx === idx) return 0;
      let mask = otherIdx > idx ? 4 : 2;
      if (node.contains(other)) mask |= 16;
      if (other.contains && other.contains(node)) mask |= 8;
      return mask;
    };
  });
}

test("handles mixed linked div + unlinked article history, adjacent <li>, shared containers, and multiline feedback", () => {
  // Real-DOM-like tree: adjacent <li> without whitespace + shared parent with Activity, History, and Other Open Jobs
  const shared = makeMiniDomNode("div", {
    classes: ["shared"],
    children: [
      makeMiniDomNode("h3", { children: ["Activity on this job"] }),
      makeMiniDomNode("ul", {
        children: [
          makeMiniDomNode("li", { children: ["Last viewed by client: 20 hours ago"] }),
          makeMiniDomNode("li", { children: ["Invites sent: 1"] }),
          makeMiniDomNode("li", { children: ["5 shortlisted"] })
        ]
      }),
      makeMiniDomNode("h3", { children: ["Client's recent history (3)"] }),
      makeMiniDomNode("div", {
        children: [
          makeMiniDomNode("a", {
            attrs: { href: "/jobs/~02bad1" },
            children: ["Legacy API integration"]
          }),
          makeMiniDomNode("p", {
            children: [
              "3.0 stars. Last viewed by client: 7 days ago. Client was unresponsive and stopped responding."
            ]
          })
        ]
      }),
      makeMiniDomNode("article", {
        classes: ["history-item"],
        children: [
          makeMiniDomNode("div", {
            children: [
              makeMiniDomNode("a", {
                attrs: { "data-cy": "job-title", href: "/jobs/~02split" },
                children: ["Split-div design sprint"]
              }),
              " Billed: ",
              makeMiniDomNode("a", {
                attrs: { href: "/freelancers/~019b5fabdfb27e5ad7/?referrer_url_path=/jobs/~02split" },
                children: ["Yuriy L."]
              }),
              " $500.00. Fixed-price $500.00."
            ]
          }),
          makeMiniDomNode("div", {
            children: ["4.2 stars. Client kept changing requirements"]
          })
        ]
      }),
      makeMiniDomNode("article", {
        children: [
          makeMiniDomNode("h4", { children: ["Unlinked dashboard task"] }),
          makeMiniDomNode("p", { children: ["Fixed-price $500.00. 5.0 stars. Smooth delivery."] })
        ]
      }),
      makeMiniDomNode("h3", { children: ["Other open jobs by this client (1)"] }),
      makeMiniDomNode("ul", {
        children: [
          makeMiniDomNode("li", {
            children: [
              makeMiniDomNode("a", {
                attrs: { href: "/jobs/~02current" },
                children: ["Current Job Title"]
              })
            ]
          })
        ]
      })
    ]
  });
  const root = makeMiniDomNode("main", { children: [shared] });
  wireDocumentOrder(root);

  const detail = clientHistoryParser.parseClientDetailSignals(root, "", "~02current");
  // Adjacent <li> parsed cleanly without whitespace; history's "7 days ago" did NOT pollute activity
  assert.equal(detail.lastViewedHours, 20);
  assert.equal(detail.inviteCount, 1);
  assert.equal(detail.shortlistedCount, 5);
  // Linked <div>, split-div <article> with /freelancers/?referrer_url_path=/jobs/~..., and unlinked <article> stay intact (3 entries, never fractured into 4-5)
  assert.equal(detail.clientHistory.length, 3);
  assert.equal(detail.clientHistory[0].title, "Legacy API integration");
  assert.equal(detail.clientHistory[0].minRating, 3);
  assert.ok(clientSignals.detectJssRedFlags(detail.clientHistory[0].feedbackText).includes("unresponsive"));
  assert.equal(detail.clientHistory[1].title, "Split-div design sprint");
  assert.equal(detail.clientHistory[1].freelancerKey, "~019b5fabdfb27e5ad7");
  assert.equal(detail.clientHistory[1].billedAmount, 500);
  assert.equal(detail.clientHistory[1].minRating, 4.2);
  assert.ok(clientSignals.detectJssRedFlags(detail.clientHistory[1].feedbackText).includes("scope creep"));
  assert.equal(detail.clientHistory[2].title, "Unlinked dashboard task");
  assert.equal(detail.clientHistory[2].billedAmount, 500);
  // Current job link excluded without text-fallback re-adding it as a duplicate
  assert.equal(detail.otherOpenJobs.length, 0);

  // Scoring that 3-star unresponsive client drops to Pass (never Apply)
  const scored = scoreJob(
    {
      jobId: "~02current",
      title: "TypeScript Chrome Extension",
      description: "Build browser extension with TypeScript and automation.",
      skills: ["Chrome Extension", "TypeScript", "Automation"],
      hourlyMin: 45,
      hourlyMax: 65,
      proposalCount: 4,
      postedAgeHours: 2,
      clientPaymentVerified: true,
      clientRating: 4.9,
      clientSpend: 25000,
      clientHireRate: 85,
      ...detail
    },
    defaultSettings.DEFAULT_SETTINGS
  );
  assert.equal(scored.recommendedAction, "pass");
  assert.equal(scored.clientIntel.jssSignal, "red_flag");

  // Pure-text multiline history keeps unpunctuated feedback both after and before metadata/settlement
  const textEntries = clientHistoryParser.parseClientHistoryEntries(
    null,
    [
      "Client's recent history (2)",
      "Website Redesign",
      "5.0 stars",
      "Client was unresponsive",
      "To freelancer: Sasha K.",
      "Fixed-price $500",
      "Next Job Title",
      "Fixed-price $500.00 · 5.0 stars",
      "Great client"
    ].join("\n")
  );
  assert.equal(textEntries.length, 2);
  assert.equal(textEntries[0].title, "Website Redesign");
  assert.equal(textEntries[0].billedAmount, 500);
  assert.match(textEntries[0].feedbackText, /unresponsive/i);
  assert.ok(clientSignals.detectJssRedFlags(textEntries[0].feedbackText).includes("unresponsive"));
  assert.equal(textEntries[1].title, "Next Job Title");
  assert.match(textEntries[1].feedbackText, /Great client/);
});

test("excludes prefix avg hourly rate from job budget, removes bait_budget strong bonus, and prioritizes dev_middleman", () => {
  // Prefix "Avg hourly rate paid: $38.50/hr" must NOT be read as the job's own hourly budget
  assert.deepEqual(
    upworkParser.parseBudgetSignal(
      "Summary Build a Chrome extension. Payment verified. About the clientAvg hourly rate paid: $38.50/hr"
    ),
    { budgetType: "", hourlyMin: null, hourlyMax: null, fixedBudget: null }
  );
  assert.deepEqual(
    upworkParser.parseBudgetSignal(
      "Summary Build a Chrome extension. About the client $17.44/hr average hourly rate paid"
    ),
    { budgetType: "", hourlyMin: null, hourlyMax: null, fixedBudget: null }
  );

  // Bait budget must NOT keep +10 match bonus or reason.hourlyStrong / reason.fixedStrong
  const base = {
    title: "Chrome Extension Engineer",
    description: "Build TypeScript automation.",
    skills: ["Chrome Extension", "TypeScript"],
    hourlyMin: 20,
    hourlyMax: 60,
    proposalCount: 4,
    postedAgeHours: 2,
    clientPaymentVerified: true,
    clientRating: 4.9,
    clientSpend: 30000,
    clientHireRate: 80
  };
  const aligned = scoreJob({ ...base, clientAverageHourlyRate: 45 }, defaultSettings.DEFAULT_SETTINGS);
  const baited = scoreJob({ ...base, clientAverageHourlyRate: 16.58 }, defaultSettings.DEFAULT_SETTINGS);
  assert.equal(aligned.positiveReasons.some((r) => r.key === "reason.hourlyStrong"), true);
  assert.equal(baited.clientIntel.budgetAnchor, "bait_budget");
  assert.equal(baited.positiveReasons.some((r) => r.key === "reason.hourlyStrong"), false);
  // 50 + 16 (2 skills) + 10 (hourlyStrong) = 76 vs 50 + 16 - 24 (bait) = 42 -> exact 34-point difference
  assert.equal(aligned.matchScore - baited.matchScore, 34);

  // 4 cheap fragmented dev entries + 1 design entry (80% dev) classifies as dev_middleman, not direct_owner
  const mixedMiddleman = scoreJob(
    {
      ...base,
      clientAverageHourlyRate: 45,
      clientHistory: [
        { title: "React bug fix", hours: 5, hourlyRate: 18, billedAmount: 90, minRating: 5.0 },
        { title: "Python script fix", hours: 4, hourlyRate: 16, billedAmount: 64, minRating: 5.0 },
        { title: "Node.js API tweak", hours: 6, hourlyRate: 19, billedAmount: 114, minRating: 5.0 },
        { title: "WordPress plugin fix", hours: 5, hourlyRate: 15, billedAmount: 75, minRating: 5.0 },
        { title: "Logo resize design", hours: 2, hourlyRate: 15, billedAmount: 30, minRating: 5.0 }
      ]
    },
    defaultSettings.DEFAULT_SETTINGS
  );
  assert.equal(mixedMiddleman.clientIntel.archetype, "dev_middleman");
  assert.ok(mixedMiddleman.riskNotes.some((n) => n.key === "reason.clientDevMiddleman"));
});

test("tracks invite/review changes in scoreSignature and isolates SPA card reuse manual expand overrides", () => {
  const base = {
    jobId: "~02inv",
    title: "TypeScript Chrome Extension",
    description: "Build browser extension with automation.",
    skills: ["Chrome Extension", "TypeScript", "Automation"],
    hourlyMin: 45,
    hourlyMax: 65,
    proposalCount: 4,
    postedAgeHours: 2,
    lastViewedByClient: "12 hours ago",
    lastViewedHours: 12,
    clientPaymentVerified: true,
    clientRating: 4.9,
    clientSpend: 25000,
    clientHireRate: 85
  };
  const inv1 = scoreJob({ ...base, inviteCount: 1 }, defaultSettings.DEFAULT_SETTINGS);
  const inv3 = scoreJob({ ...base, inviteCount: 3 }, defaultSettings.DEFAULT_SETTINGS);
  assert.notEqual(contentScript.scoreSignature(inv1), contentScript.scoreSignature(inv3));

  const bids17 = { status: "done", bids: [{ amount: 25 }, { amount: 22 }, { amount: 19 }, { amount: 17 }] };
  assert.equal(
    clientSignals.evaluateBoostTactic({ ...base, inviteCount: 1 }, inv1, bids17, defaultSettings.DEFAULT_SETTINGS).tactic,
    "prime_boost"
  );
  assert.equal(
    clientSignals.evaluateBoostTactic({ ...base, inviteCount: 3 }, inv3, bids17, defaultSettings.DEFAULT_SETTINGS).tactic,
    "organic_only"
  );

  // SPA card reuse: expanding job A on a card must NOT keep job B expanded when the same DOM node is reused
  contentScript.clearCaches();
  const enabled = defaultSettings.normalizeSettings({
    experimentalAutoCollapse: true,
    autoCollapseThreshold: 58
  });
  const t = makeTranslator("en");
  const localize = makeLocalizer("en");
  const sharedCard = makeStubElement({ tagName: "ARTICLE" });
  const sharedPanel = makeStubElement({ tagName: "DIV", parentElement: sharedCard });
  const jobA = {
    jobId: "~02spaA",
    context: "job",
    title: "Low job A",
    fixedBudget: 50,
    proposalCount: 50,
    proposalCountBucket: "extreme",
    clientPaymentVerified: false
  };
  const jobB = { ...jobA, jobId: "~02spaB", title: "Low job B" };
  const resA = scoreJob(jobA, enabled);
  const resB = scoreJob(jobB, enabled);

  contentScript.applyCardCollapseState(sharedCard, sharedPanel, jobA, resA, {
    settings: enabled,
    detailRoot: null,
    t,
    localize,
    boostBadgeHtml: ""
  });
  assert.equal(sharedCard.classList.contains("uwe-job-card--collapsed"), true);
  const toggleBtn = makeStubElement({
    tagName: "BUTTON",
    closest: (sel) => (sel === ".uwe-card-panel" ? sharedPanel : null)
  });
  contentScript.toggleCardCollapse(toggleBtn, {
    settings: enabled,
    detailRoot: null,
    t,
    localize,
    boostBadgeHtml: ""
  });
  assert.equal(sharedCard.classList.contains("uwe-job-card--collapsed"), false);

  // Now the SPA reuses sharedCard for a brand-new jobB -> must start collapsed!
  const stateB = contentScript.applyCardCollapseState(sharedCard, sharedPanel, jobB, resB, {
    settings: enabled,
    detailRoot: null,
    t,
    localize,
    boostBadgeHtml: ""
  });
  assert.equal(stateB.isCollapsed, true);
  assert.equal(sharedCard.classList.contains("uwe-job-card--collapsed"), true);
});

test("recomputes fresh Boost tactic after boostBidsForAi resolves before sending AI_ANALYZE_STREAM", async () => {
  const sent = [];
  const settings = defaultSettings.publicSettings({
    ...defaultSettings.DEFAULT_SETTINGS,
    api: { enabled: true, baseUrl: "https://api.example.com/v1", model: "demo", apiKey: "k" }
  });
  const controller = contentDetailPanel.createDetailPanelController({
    t: makeTranslator("en"),
    localize: makeLocalizer("en"),
    getSettings: () => settings,
    currentTheme: () => "light",
    applyTheme: () => {},
    sendMessage: async (msg) => {
      sent.push(msg);
      return { ok: true, text: "Done" };
    },
    score: (job) => scoreJob(job, settings),
    scoreSignature: contentScript.scoreSignature,
    scoreHelp: () => "",
    boostBadge: () => "",
    getBoostState: () => null,
    requestSidebarBoost: () => {},
    boostBidsForAi: async () => ({
      status: "ok",
      unit: "Connects",
      topBoostedBids: [60, 50, 45, 41],
      boostedProposalsInTop: 4
    }),
    cacheDetailScore: () => {},
    cachedListJobForJob: () => null,
    discoverListJobForDetail: () => null
  });

  const listeners = new Map();
  const makeBtn = (name) => ({
    disabled: false,
    addEventListener: (type, fn) => listeners.set(`${name}:${type}`, fn),
    setAttribute: () => {},
    getAttribute: () => null
  });
  const aiBtn = makeBtn("ai");
  const sidebar = {
    classList: makeClassList([]),
    getAttribute: (k) => (k === "data-uwe-ai-job-key" ? "~02ai" : null),
    querySelector: (sel) => {
      if (sel === "[data-uwe-ai]") return aiBtn;
      if (sel === "[data-uwe-toggle]") return makeBtn("toggle");
      if (sel === "[data-uwe-save]") return makeBtn("save");
      if (sel === "[data-uwe-status]") return { textContent: "" };
      if (sel === "[data-uwe-note]") return { value: "" };
      if (sel === "[data-uwe-tags]") return { value: "" };
      if (sel === "[data-uwe-ai-result]") return { hidden: false, innerHTML: "" };
      return null;
    },
    querySelectorAll: () => []
  };

  const job = {
    jobId: "~02ai",
    title: "Chrome Extension & Automation",
    description: "TypeScript browser extension.",
    skills: ["Chrome Extension", "TypeScript", "Automation"],
    hourlyMin: 45,
    hourlyMax: 65,
    proposalCount: 4,
    postedAgeHours: 2,
    lastViewedHours: 3,
    inviteCount: 0,
    interviewCount: 0,
    clientPaymentVerified: true,
    clientRating: 4.95,
    clientSpend: 25000,
    clientHireRate: 85
  };
  const result = scoreJob(job, settings);
  const initialTactic = clientSignals.evaluateBoostTactic(job, result, null, settings);
  assert.equal(initialTactic.tactic, "prime_boost");

  controller.bindSidebarEvents(sidebar, job, result, initialTactic);
  await listeners.get("ai:click")({ isTrusted: true });

  const streamReq = sent.find((m) => m.type === "AI_ANALYZE_STREAM");
  assert.ok(streamReq);
  // Freshly fetched 4th bid (41 Connects) flips tactic from prime_boost -> organic_only
  assert.equal(streamReq.job.clientIntel.boostTactic.tactic, "organic_only");
  assert.equal(streamReq.job.clientIntel.boostTactic.fourthSlotBid, 41);
  assert.equal(streamReq.job.clientIntel.boostTactic.minRoiBoost, 0);
});

test("computes minRoiBoost tiers, 25c/20c cutoffs, list-vs-detail fusion, and EN/ZH capsules", () => {
  const sEn = defaultSettings.DEFAULT_SETTINGS;
  const sZh = { ...sEn, language: "zh" };
  const tEn = makeTranslator("en");
  const tZh = makeTranslator("zh");
  const listJob = { source: "list", postedAgeHours: 30, lastViewedHours: null };
  const hi = { overallScore: 85, clientQualityScore: 80, riskLevel: "low", recommendedAction: "apply" };
  const mid = { overallScore: 76, clientQualityScore: 75, riskLevel: "low", recommendedAction: "watch" };
  const pass = { overallScore: 40, clientQualityScore: 40, riskLevel: "high", recommendedAction: "pass" };
  const done = (arr) => ({ status: "done", bids: arr.map((amount) => ({ amount })) });

  const cases = [
    [listJob, hi, null, null, "loading", "", "Boost …", "Boost …"],
    [listJob, hi, { status: "error", error: "net" }, null, "error", "", "Boost —", "Boost —"],
    [listJob, hi, done([]), 1, "open_top4", "prime", "Boost +1 Connect", "Boost +1 Connect"],
    [listJob, hi, done([8, 4]), 1, "open_top4", "prime", "Boost +1 Connect", "Boost +1 Connect"],
    [listJob, hi, done([35, 30, 28, 24]), 25, "beat_fourth", "prime", "Boost ≥25 Connects", "Boost ≥25 Connects"],
    [listJob, hi, done([35, 30, 28, 25]), 0, "steep_organic", "", "No Boost", "免 Boost"],
    [listJob, mid, done([30, 25, 22, 19]), 20, "beat_fourth", "prime", "Boost ≥20 Connects", "Boost ≥20 Connects"],
    [listJob, mid, done([30, 25, 22, 20]), 0, "steep_organic", "", "No Boost", "免 Boost"],
    [listJob, { overallScore: 62, clientQualityScore: 55, riskLevel: "medium", recommendedAction: "maybe" }, done([30, 25, 22, 21]), 0, "steep_organic", "", "No Boost", "免 Boost"],
    [listJob, pass, done([30, 25, 22, 20]), 0, "organic", "", "No Boost", "免 Boost"],
    [{ source: "list", postedAgeHours: 200 }, hi, done([]), 0, "organic", "", "No Boost", "免 Boost"],
    [{ source: "detail", lastViewedHours: 4, interviewCount: 3 }, hi, done([12, 10, 8, 6]), 0, "organic", "", "No Boost", "免 Boost"],
    [{ source: "detail", lastViewedHours: 20, shortlistedCount: 5 }, hi, done([]), 0, "organic", "", "No Boost", "免 Boost"]
  ];
  for (const [job, res, st, minBoost, tier, tone, enVal, zhVal] of cases) {
    const en = clientSignals.describeBoostBadge(job, res, st, sEn, tEn);
    const zh = clientSignals.describeBoostBadge(job, res, st, sZh, tZh);
    assert.equal(en.minRoiBoost, minBoost);
    assert.equal(en.roiTier, tier);
    assert.equal(en.tone, tone);
    assert.equal(en.value, enVal);
    assert.equal(zh.value, zhVal);
  }
  const tip = clientSignals.describeBoostBadge(listJob, hi, done([24, 20, 16, 12]), sEn, tEn);
  assert.match(tip.help, /24 \/ 20 \/ 16 \/ 12 Connects/);
  const tac = clientSignals.evaluateBoostTactic(listJob, hi, done([24, 20, 16, 12]), sEn);
  assert.equal(clientSignals.summarizeClientIntelForAi({}, tac).boostTactic.minRoiBoost, 13);
  const boostIntelDetail = clientSignals.buildClientIntelItems({}, tac, tEn).find((i) => i.label === "Boost & review").detail;
  assert.ok(/Min: ≥13c/.test(boostIntelDetail) && !/4th:/.test(boostIntelDetail));
});

test("builds EN/ZH list hard-number micro-capsules without placeholders or non-job leakage", () => {
  const tEn = makeTranslator("en");
  const tZh = makeTranslator("zh");
  assert.deepEqual([850, 1500, 12000, 120000, 1200000, 0].map(clientSignals.formatCompactUsd), ["$850", "$1.5k", "$12k", "$120k", "$1.2M", ""]);

  const rich = { context: "job", clientSpend: 120000, clientHireRate: 68, description: "$120K+ spent", proposalCountLabel: "5 to 10", hourlyMin: 50, hourlyMax: 80 };
  const richRes = { clientIntel: { medianPaidHourly: 65, budgetAnchor: "hidden_gem" } };
  assert.deepEqual(clientSignals.buildListHardNumbers(rich, richRes, {}, tEn).map((c) => [c.kind, c.text, c.tone]), [["client", "Spent $120k+ · 68% hire · Paid $65/h", "good"], ["market", "$50-$80/h · 5-10 proposals", ""]]);
  assert.deepEqual(clientSignals.buildListHardNumbers(rich, richRes, {}, tZh).map((c) => c.text), ["已付 $120k+ · 雇 68% · 实付 $65/h", "$50-$80/h · 5-10 提案"]);

  const fixedJob = { clientSpend: 30000, description: "75% hire rate, 10 hires", proposalCountLabel: "Less than 5", fixedBudget: 500 };
  assert.equal(clientSignals.buildListHardNumbers(fixedJob, { clientIntel: { medianBilledAmount: 1500 } }, {}, tEn)[0].text, "Spent $30k · Paid $1.5k");
  assert.equal(clientSignals.buildListHardNumbers(fixedJob, {}, {}, tEn)[0].text, "Spent $30k · Avg $3k");
  assert.equal(clientSignals.buildListHardNumbers(fixedJob, {}, {}, tZh)[0].text, "已付 $30k · 均单 $3k");
  assert.equal(clientSignals.buildListHardNumbers({ clientSpend: 30000, description: "75% hire rate" }, {}, {}, tEn)[0].text, "Spent $30k");

  const bait = { hourlyMin: 20, hourlyMax: 60, proposalCountLabel: "50+", proposalCountBucket: "extreme", clientHireRate: 25 };
  const baitRes = { clientIntel: { budgetAnchor: "bait_budget" } };
  assert.deepEqual(clientSignals.buildListHardNumbers(bait, baitRes, {}, tEn).map((c) => [c.text, c.tone]), [["25% hire", "weak"], ["Bait $20-$60/h · 50+ proposals", "weak"]]);
  assert.equal(clientSignals.buildListHardNumbers(bait, baitRes, {}, tZh)[1].text, "虚标 $20-$60/h · 50+ 提案");

  assert.deepEqual(clientSignals.buildListHardNumbers({}, {}, {}, tEn), []);
  assert.deepEqual(clientSignals.buildListHardNumbers({ ...rich, context: "history" }, richRes, {}, tEn), []);
  assert.deepEqual(clientSignals.buildListHardNumbers({ ...rich, context: "clientJob" }, richRes, {}, tEn), []);
});
