const test = require("node:test");
const assert = require("node:assert/strict");

const boost = require("../src/content/boostBids.js");
const defaultSettings = require("../src/shared/defaultSettings.js");
const i18n = require("../src/shared/i18n.js");
const { scoreJob } = require("../src/scoring/scoreJob.js");
const contentScript = require("../src/content/upworkContentScript.js");

function harness(overrides = {}) {
  const posted = [];
  const updates = [];
  let clock = 1000;
  const loader = boost.createBoostLoader({
    post: (message) => posted.push(message),
    onUpdate: (jobId) => updates.push(jobId),
    now: () => clock,
    ...overrides
  });
  const reply = (message, data) =>
    loader.handleMessage({ data: { source: "uwe-boost-response", id: message.id, ...data } });
  return {
    loader,
    posted,
    updates,
    reply,
    advance(ms) {
      clock += ms;
    }
  };
}

test("job ids map to the numeric uid the bids query expects", () => {
  assert.deepEqual(boost.jobRef("~022114757342884991284"), {
    cipher: "~022114757342884991284",
    uid: "2114757342884991284"
  });
  assert.deepEqual(boost.jobRef("~01abcdef"), null);
  assert.equal(boost.jobRef("Some-Job-Title"), null);
});

test("bids are formatted as the top four amounts", () => {
  assert.equal(
    boost.formatBids([{ amount: 135 }, { amount: 120 }, { amount: 97 }, { amount: 90 }, { amount: 80 }]),
    "135 · 120 · 97 · 90"
  );
  assert.equal(
    boost.formatBids([{ amount: 24 }, { amount: 20 }, { amount: 16 }, { amount: 12 }], 4, " / "),
    "24 / 20 / 16 / 12"
  );
  assert.equal(boost.formatBids([]), "");
});

test("requests run two at a time and results are cached", () => {
  const h = harness();
  ["~021111111", "~022222222", "~023333333"].forEach((id) => h.loader.request(id));
  assert.equal(h.posted.length, 2);
  assert.equal(h.loader.get("~023333333").status, "loading");

  h.reply(h.posted[0], { ok: true, bids: [{ amount: 50 }] });
  assert.equal(h.posted.length, 3, "a finished request frees a slot");
  assert.deepEqual(h.loader.get("~021111111").bids, [{ amount: 50 }]);
  assert.equal(h.posted[0].uid, "1111111");

  h.loader.request("~021111111");
  assert.equal(h.posted.length, 3, "cached jobs are not requested again");

  h.reply(h.posted[1], { ok: true, bids: [] });
  h.reply(h.posted[2], { ok: true, bids: [] });
  h.advance(11 * 60 * 1000);
  h.loader.request("~021111111");
  assert.equal(h.posted.length, 4, "expired cache entries are refreshed");
});

test("no more than ten requests start per minute", () => {
  const h = harness({ maxConcurrent: 20 });
  for (let i = 0; i < 12; i += 1) {
    h.loader.request(`~0210000000${String(i).padStart(2, "0")}`);
  }
  assert.equal(h.posted.length, 10);
});

test("jobs scrolled out of view are skipped until seen again", () => {
  const wanted = new Set(["~021111111"]);
  const h = harness({ maxConcurrent: 1, isWanted: (id) => wanted.has(id) });
  h.loader.request("~021111111");
  h.loader.request("~022222222");
  h.reply(h.posted[0], { ok: false, error: "boom" });
  assert.equal(h.posted.length, 1);
  assert.equal(h.loader.get("~022222222"), null);
  assert.equal(h.loader.get("~021111111").status, "error");
});

test("disabled loader sends nothing", () => {
  const h = harness({ isEnabled: () => false });
  h.loader.request("~021111111");
  assert.equal(h.posted.length, 0);
});

test("a priority request jumps ahead of queued cards", () => {
  const h = harness({ maxConcurrent: 1 });
  h.loader.request("~021111111");
  h.loader.request("~022222222");
  h.loader.request("~023333333", { priority: true });
  h.reply(h.posted[0], { ok: true, bids: [] });
  assert.equal(h.posted[1].uid, "3333333");
});

test("expired bids stay visible while they refresh", () => {
  const h = harness();
  h.loader.request("~021111111");
  h.reply(h.posted[0], { ok: true, bids: [{ amount: 40 }] });
  h.advance(11 * 60 * 1000);
  const stale = h.loader.get("~021111111");
  assert.equal(stale.status, "done");
  assert.equal(stale.stale, true);
  assert.deepEqual(stale.bids, [{ amount: 40 }]);
  h.loader.request("~021111111");
  assert.equal(h.posted.length, 2);
  h.reply(h.posted[1], { ok: true, bids: [{ amount: 55 }] });
  assert.deepEqual(h.loader.get("~021111111").bids, [{ amount: 55 }]);
  assert.equal(h.loader.get("~021111111").stale, undefined);
});

test("collapsed card suppresses boost/client-nums and expand immediately backfills request", () => {
  contentScript.clearCaches();
  const enabled = defaultSettings.normalizeSettings({
    experimentalAutoCollapse: true,
    autoCollapseThreshold: 58
  });
  const t = (key, params) => i18n.t("en", key, params);
  const localize = (reason) => i18n.localizeReason("en", reason);
  const makeClassList = () => {
    const set = new Set();
    return {
      contains: (name) => set.has(name),
      toggle: (name, force) => {
        if (force) set.add(name);
        else set.delete(name);
        return Boolean(force);
      }
    };
  };
  const card = {
    classList: makeClassList(),
    textContent: "Low budget job",
    setAttribute() {}
  };
  const panel = {
    parentElement: card,
    classList: makeClassList(),
    innerHTML: "",
    getAttribute: (name) => (name === "data-uwe-job-id" ? "~022222222" : null)
  };
  const lowJob = {
    jobId: "~022222222",
    source: "list",
    context: "job",
    title: "Small budget job",
    description: "Unpaid test required. Fixed-price $50. Proposals: 50+.",
    fixedBudget: 50,
    proposalCount: 50,
    proposalCountLabel: "50+",
    proposalCountBucket: "extreme",
    clientPaymentVerified: false,
    clientSpend: 100
  };
  const lowResult = scoreJob(lowJob, enabled);
  const h = harness();
  const opts = {
    settings: enabled,
    detailRoot: null,
    t,
    localize,
    boostLoader: h.loader
  };

  const state = contentScript.applyCardCollapseState(card, panel, lowJob, lowResult, opts);
  assert.equal(state.isCollapsed, true);
  assert.doesNotMatch(panel.innerHTML, /data-uwe-boost/);
  assert.doesNotMatch(panel.innerHTML, /data-uwe-client-nums/);
  assert.equal(h.posted.length, 0);

  const toggleBtn = { closest: (sel) => (sel === ".uwe-card-panel" ? panel : null) };
  const nextCollapsed = contentScript.toggleCardCollapse(toggleBtn, opts);
  assert.equal(nextCollapsed, false);
  assert.match(panel.innerHTML, /data-uwe-client-nums/);
  assert.match(panel.innerHTML, /data-uwe-boost/);
  assert.equal(h.posted.length, 1);
  assert.equal(h.posted[0].cipher, "~022222222");

  // Re-collapsing does not trigger additional requests and strips capsules again.
  assert.equal(contentScript.toggleCardCollapse(toggleBtn, opts), true);
  assert.doesNotMatch(panel.innerHTML, /data-uwe-boost/);
  assert.doesNotMatch(panel.innerHTML, /data-uwe-client-nums/);
  assert.equal(h.posted.length, 1);
});

test("boostBadge prioritizes detail cache intelligence over list cache", () => {
  contentScript.clearCaches();
  const h = harness();
  const settings = defaultSettings.DEFAULT_SETTINGS;
  const t = (key, params) => i18n.t("en", key, params);
  const listJob = {
    jobId: "~021111111",
    source: "list",
    context: "job",
    title: "TypeScript Chrome Extension",
    description: "Need browser extension with TypeScript and automation.",
    skills: ["Chrome Extension", "TypeScript", "Automation"],
    hourlyMin: 50,
    hourlyMax: 75,
    proposalCount: 4,
    postedAgeHours: 2,
    clientPaymentVerified: true,
    clientRating: 4.95,
    clientSpend: 25000,
    clientHireRate: 85
  };
  const listRes = scoreJob(listJob, settings);
  h.loader.request("~021111111");
  h.reply(h.posted[0], {
    ok: true,
    bids: [{ amount: 24 }, { amount: 20 }, { amount: 16 }, { amount: 12 }]
  });

  const listHtml = contentScript.boostBadge("~021111111", listJob, listRes, {
    settings,
    t,
    boostLoader: h.loader
  });
  assert.match(listHtml, /data-uwe-min-boost="13"/);
  assert.match(listHtml, /uwe-badge--boost-prime/);
  assert.match(listHtml, /Boost <b class="uwe-num">≥13<\/b> Connects/);
  assert.equal(
    contentScript.boostBadge("~021111111", { ...listJob, context: "history" }, listRes, {
      settings,
      t,
      boostLoader: h.loader
    }),
    ""
  );

  // Once detail cache reveals 3 active interviews, boostBadge(jobId) resolves detail cache -> 0c Organic.
  const detailJob = { ...listJob, source: "detail", lastViewedHours: 3, interviewCount: 3 };
  const detailRes = scoreJob(detailJob, settings);
  contentScript.cacheDetailScore(detailJob, detailRes);
  const detailHtml = contentScript.boostBadge("~021111111", null, null, {
    settings,
    t,
    boostLoader: h.loader
  });
  assert.match(detailHtml, /data-uwe-min-boost="0"/);
  assert.doesNotMatch(detailHtml, /uwe-badge--boost-prime/);
  assert.match(detailHtml, />No Boost<\/strong>/);
});

test("cardSignature tracks tail updates beyond 1200 chars and SPA uid swaps while ignoring panel UI", () => {
  const longBody = "Detailed technical requirements. ".repeat(60); // > 1800 chars
  const makeCard = (uid, tail, panelText) => {
    const panelNode = {
      nodeType: 1,
      classList: { contains: (c) => c === "uwe-card-panel" },
      childNodes: [{ nodeType: 3, nodeValue: panelText }]
    };
    const bodyNode = {
      nodeType: 1,
      classList: { contains: () => false },
      childNodes: [{ nodeType: 3, nodeValue: `${longBody} ${tail}` }]
    };
    return {
      nodeType: 1,
      classList: { contains: () => false },
      childNodes: [panelNode, bodyNode],
      getAttribute: (name) => (name === "data-ev-job-uid" ? uid : null)
    };
  };

  const base = contentScript.cardSignature(makeCard("~021111111", "$25K spent", "Boost …"));
  const panelOnly = contentScript.cardSignature(makeCard("~021111111", "$25K spent", "Boost 1c Top-4"));
  const tailChanged = contentScript.cardSignature(makeCard("~021111111", "$80K spent", "Boost …"));
  const uidSwapped = contentScript.cardSignature(makeCard("~022222222", "$25K spent", "Boost …"));

  assert.equal(base.sig, panelOnly.sig);
  assert.notEqual(base.sig, tailChanged.sig);
  assert.notEqual(base.sig, uidSwapped.sig);
  assert.equal(uidSwapped.rawJobId, "~022222222");

  // Cards without data-ev-job-uid using /best-matches/details/~... links must track href swaps
  // while ignoring /freelancers/~.../?referrer_url_path=/jobs/~... links.
  const makeHrefOnlyCard = (detailsHref) => ({
    nodeType: 1,
    classList: { contains: () => false },
    childNodes: [{ nodeType: 3, nodeValue: "Same body text" }],
    getAttribute: () => null,
    querySelectorAll: (sel) => {
      if (sel !== "a[href]") return [];
      return [
        {
          closest: () => null,
          getAttribute: (n) =>
            n === "href" ? "/freelancers/~019b5fabdfb27e5ad7/?referrer_url_path=/jobs/~029999999" : null
        },
        {
          closest: () => null,
          getAttribute: (n) => (n === "href" ? detailsHref : null)
        }
      ];
    }
  });
  const detailsA = contentScript.cardSignature(makeHrefOnlyCard("/best-matches/details/~02400000001"));
  const detailsB = contentScript.cardSignature(makeHrefOnlyCard("/best-matches/details/~02400000002"));
  assert.equal(detailsA.rawJobId, "~02400000001");
  assert.equal(detailsB.rawJobId, "~02400000002");
  assert.notEqual(detailsA.sig, detailsB.sig);
});
