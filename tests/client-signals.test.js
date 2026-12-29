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
