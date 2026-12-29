const test = require("node:test");
const assert = require("node:assert/strict");
const { mkdtempSync, readFileSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join, resolve } = require("node:path");
const { spawnSync } = require("node:child_process");

const MANIFEST_VERSION = JSON.parse(readFileSync("manifest.json", "utf8")).version;
const CHROME_CANDIDATES = [
  process.env.CHROME_BIN,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "google-chrome",
  "chromium",
  "chromium-browser"
].filter(Boolean);

test("renders score context labels for job cards and client history", (t) => {
  if (process.env.UWE_RUN_BROWSER_SMOKE !== "1") {
    t.skip("set UWE_RUN_BROWSER_SMOKE=1 to run the local Chrome fixture render");
    return;
  }

  const chrome = findChrome();
  if (!chrome) {
    t.skip("Chrome executable not found for rendered fixture smoke test");
    return;
  }

  const profileDir = mkdtempSync(join(tmpdir(), "uwe-chrome-profile-"));
  try {
    const fixtureUrl = `file://${resolve("tests/fixtures/mock-upwork.html")}`;
    const result = spawnSync(
      chrome,
      [
        "--headless=new",
        "--disable-gpu",
        "--no-first-run",
        "--no-default-browser-check",
        "--allow-file-access-from-files",
        `--user-data-dir=${profileDir}`,
        "--virtual-time-budget=2000",
        "--dump-dom",
        fixtureUrl
      ],
      {
        encoding: "utf8",
        timeout: 15000
      }
    );

    assert.equal(
      result.status,
      0,
      result.stderr || result.stdout || "Chrome fixture render failed"
    );
    assert.match(result.stdout, /class="uwe-card-panel[^"]*"/);
    assert.match(
      result.stdout,
      new RegExp(
        `data-uwe-content-script-version="${MANIFEST_VERSION.replace(/\./g, "\\.")}"`
      )
    );
    assert.match(result.stdout, /class="uwe-sidebar[^"]*"/);
    assert.match(
      result.stdout,
      /class="uwe-job-title">Chrome extension to qualify Upwork leads - Web Development</
    );
    assert.match(result.stdout, /class="uwe-client-intel"/);
    assert.match(result.stdout, /Direct Founder/);
    assert.match(result.stdout, /data-uwe-ai(=""|) disabled(=""|)/);
    assert.doesNotMatch(result.stdout, />Job<\/span>/);
    assert.match(
      result.stdout,
      /class="uwe-card-panel uwe-card-panel--apply[^"]*"[^>]*><span class="uwe-badge uwe-badge--verdict uwe-score-help"[^>]*><strong>95<\/strong><span>Apply<\/span>/
    );
    assert.match(result.stdout, /class="uwe-card-panel uwe-card-panel--pass[^"]*"/);
    assert.match(
      result.stdout,
      /class="uwe-badge uwe-badge--metric uwe-tone--weak uwe-score-help"[^>]*><i class="uwe-flag" aria-hidden="true"><\/i><span>Risk<\/span><strong>High<\/strong>/
    );
    assert.doesNotMatch(
      result.stdout,
      /uwe-tone--\w+ uwe-score-help"[^>]*><i class="uwe-flag"[^>]*><\/i><span>Risk<\/span><strong>Low</
    );
    assert.match(
      result.stdout,
      /History: 3D Artist Needed for Furniture 3D Modeling/
    );
    assert.match(
      result.stdout,
      /History: Telegram Bot for AI Assistant/
    );
    assert.doesNotMatch(result.stdout, /History: Yuriy L\./);
    assert.doesNotMatch(result.stdout, /History: Aleksei N\./);
    assert.doesNotMatch(
      result.stdout,
      /class="uwe-job-title">3D Artist Needed/
    );
  } finally {
    rmSync(profileDir, { recursive: true, force: true });
  }
});

test("renders slider job review inline before summary", (t) => {
  if (process.env.UWE_RUN_BROWSER_SMOKE !== "1") {
    t.skip("set UWE_RUN_BROWSER_SMOKE=1 to run the local Chrome fixture render");
    return;
  }

  const chrome = findChrome();
  if (!chrome) {
    t.skip("Chrome executable not found for rendered fixture smoke test");
    return;
  }

  const profileDir = mkdtempSync(join(tmpdir(), "uwe-chrome-profile-"));
  try {
    const fixtureUrl = `file://${resolve("tests/fixtures/mock-upwork.html")}?_modalInfo=slider`;
    const result = spawnSync(
      chrome,
      [
        "--headless=new",
        "--disable-gpu",
        "--no-first-run",
        "--no-default-browser-check",
        "--allow-file-access-from-files",
        `--user-data-dir=${profileDir}`,
        "--virtual-time-budget=2000",
        "--dump-dom",
        fixtureUrl
      ],
      {
        encoding: "utf8",
        timeout: 15000
      }
    );

    assert.equal(
      result.status,
      0,
      result.stderr || result.stdout || "Chrome fixture render failed"
    );
    assert.match(result.stdout, /class="uwe-sidebar[^"]*uwe-sidebar--inline/);
    const reviewIndex = result.stdout.indexOf('class="uwe-sidebar');
    const summaryIndex = result.stdout.indexOf('class="mock-summary"');
    assert.ok(reviewIndex >= 0, "review panel should render");
    assert.ok(summaryIndex > reviewIndex, "review panel should be before summary");
  } finally {
    rmSync(profileDir, { recursive: true, force: true });
  }
});

test("renders Upwork slider detail review with h4 title and long summary", (t) => {
  if (process.env.UWE_RUN_BROWSER_SMOKE !== "1") {
    t.skip("set UWE_RUN_BROWSER_SMOKE=1 to run the local Chrome fixture render");
    return;
  }

  const chrome = findChrome();
  if (!chrome) {
    t.skip("Chrome executable not found for rendered fixture smoke test");
    return;
  }

  const profileDir = mkdtempSync(join(tmpdir(), "uwe-chrome-profile-"));
  try {
    const fixtureUrl = `file://${resolve("tests/fixtures/mock-upwork-slider.html")}?_modalInfo=slider`;
    const result = spawnSync(
      chrome,
      [
        "--headless=new",
        "--disable-gpu",
        "--no-first-run",
        "--no-default-browser-check",
        "--allow-file-access-from-files",
        `--user-data-dir=${profileDir}`,
        "--virtual-time-budget=2000",
        "--dump-dom",
        fixtureUrl
      ],
      {
        encoding: "utf8",
        timeout: 15000
      }
    );

    assert.equal(
      result.status,
      0,
      result.stderr || result.stdout || "Chrome slider fixture render failed"
    );
    assert.match(result.stdout, /class="uwe-sidebar[^"]*uwe-sidebar--inline/);
    assert.match(result.stdout, /Opportunity Review/);
    assert.match(
      result.stdout,
      /Senior Full-Stack Engineer Needed to Stabilize or Rebuild Internal Data Automation Platform/
    );
    assert.match(result.stdout, /Client payment is verified/);
    assert.match(result.stdout, /Public proposal range is already high: 20 to 50/);
    assert.doesNotMatch(result.stdout, /Payment verification is missing or unclear/);
    assert.doesNotMatch(result.stdout, /Competition signals are incomplete/);
    assert.match(result.stdout, /class="uwe-sidebar__compact"/);
    assert.match(result.stdout, /aria-expanded="false"/);
    assert.match(result.stdout, /class="uwe-sidebar[^"]*uwe-sidebar--collapsed/);
    assert.match(result.stdout, /class="uwe-verdict__reason"/);
    assert.match(
      result.stdout,
      /class="uwe-breakdown__row uwe-tone--(good|fair|weak) uwe-score-help"/
    );
    assert.match(result.stdout, /class="uwe-section uwe-section--for"/);
    assert.match(result.stdout, /class="uwe-section uwe-section--against"/);
    assert.doesNotMatch(result.stdout, /History: Open job in a new window/);
    const reviewIndex = result.stdout.indexOf('class="uwe-sidebar');
    const summaryIndex = result.stdout.indexOf("Summary Job Description");
    assert.ok(reviewIndex >= 0, "review panel should render in slider");
    assert.ok(summaryIndex > reviewIndex, "review panel should be before slider summary");
  } finally {
    rmSync(profileDir, { recursive: true, force: true });
  }
});

test("renders saved-job detail preview with h4 title", (t) => {
  if (process.env.UWE_RUN_BROWSER_SMOKE !== "1") {
    t.skip("set UWE_RUN_BROWSER_SMOKE=1 to run the local Chrome fixture render");
    return;
  }

  const chrome = findChrome();
  if (!chrome) {
    t.skip("Chrome executable not found for rendered fixture smoke test");
    return;
  }

  const profileDir = mkdtempSync(join(tmpdir(), "uwe-chrome-profile-"));
  try {
    const fixtureUrl = `file://${resolve(
      "tests/fixtures/mock-upwork-saved-detail.html"
    )}?pageTitle=Job%20Details&referrer=/nx/search/jobs/saved/details/~022072337667605495293`;
    const result = spawnSync(
      chrome,
      [
        "--headless=new",
        "--disable-gpu",
        "--no-first-run",
        "--no-default-browser-check",
        "--allow-file-access-from-files",
        `--user-data-dir=${profileDir}`,
        "--virtual-time-budget=2000",
        "--dump-dom",
        fixtureUrl
      ],
      {
        encoding: "utf8",
        timeout: 15000
      }
    );

    assert.equal(
      result.status,
      0,
      result.stderr || result.stdout || "Chrome saved detail fixture render failed"
    );
    assert.match(result.stdout, /class="uwe-sidebar[^"]*uwe-sidebar--inline/);
    assert.match(result.stdout, /Opportunity Review/);
    assert.match(
      result.stdout,
      /Full-Stack Developer Needed for AI-Powered SaaS Platform Improvements/
    );
    const reviewIndex = result.stdout.indexOf('class="uwe-sidebar');
    const summaryIndex = result.stdout.indexOf("Summary We're looking");
    assert.ok(reviewIndex >= 0, "review panel should render in saved detail");
    assert.ok(summaryIndex > reviewIndex, "review panel should be before summary");
  } finally {
    rmSync(profileDir, { recursive: true, force: true });
  }
});

test("does not render detail review before the inline summary anchor is loaded", (t) => {
  if (process.env.UWE_RUN_BROWSER_SMOKE !== "1") {
    t.skip("set UWE_RUN_BROWSER_SMOKE=1 to run the local Chrome fixture render");
    return;
  }

  const chrome = findChrome();
  if (!chrome) {
    t.skip("Chrome executable not found for rendered fixture smoke test");
    return;
  }

  const profileDir = mkdtempSync(join(tmpdir(), "uwe-chrome-profile-"));
  try {
    const fixtureUrl = `file://${resolve(
      "tests/fixtures/mock-upwork-loading-detail.html"
    )}?referrer=/nx/search/jobs/saved/details/~022072337667605495293`;
    const result = spawnSync(
      chrome,
      [
        "--headless=new",
        "--disable-gpu",
        "--no-first-run",
        "--no-default-browser-check",
        "--allow-file-access-from-files",
        `--user-data-dir=${profileDir}`,
        "--virtual-time-budget=2000",
        "--dump-dom",
        fixtureUrl
      ],
      {
        encoding: "utf8",
        timeout: 15000
      }
    );

    assert.equal(
      result.status,
      0,
      result.stderr || result.stdout || "Chrome loading detail fixture render failed"
    );
    assert.doesNotMatch(result.stdout, /class="uwe-sidebar/);
  } finally {
    rmSync(profileDir, { recursive: true, force: true });
  }
});

test("does not render detail review on saved search list cards", (t) => {
  if (process.env.UWE_RUN_BROWSER_SMOKE !== "1") {
    t.skip("set UWE_RUN_BROWSER_SMOKE=1 to run the local Chrome fixture render");
    return;
  }

  const chrome = findChrome();
  if (!chrome) {
    t.skip("Chrome executable not found for rendered fixture smoke test");
    return;
  }

  const profileDir = mkdtempSync(join(tmpdir(), "uwe-chrome-profile-"));
  try {
    const fixtureUrl = `file://${resolve("tests/fixtures/mock-upwork-saved-list.html")}`;
    const result = spawnSync(
      chrome,
      [
        "--headless=new",
        "--disable-gpu",
        "--no-first-run",
        "--no-default-browser-check",
        "--allow-file-access-from-files",
        `--user-data-dir=${profileDir}`,
        "--virtual-time-budget=2000",
        "--dump-dom",
        fixtureUrl
      ],
      {
        encoding: "utf8",
        timeout: 15000
      }
    );

    assert.equal(
      result.status,
      0,
      result.stderr || result.stdout || "Chrome saved list fixture render failed"
    );
    assert.match(result.stdout, /class="uwe-card-panel[^"]*"/);
    assert.doesNotMatch(result.stdout, /class="uwe-sidebar/);
  } finally {
    rmSync(profileDir, { recursive: true, force: true });
  }
});

test("parses visible freelancer profile data", (t) => {
  if (process.env.UWE_RUN_BROWSER_SMOKE !== "1") {
    t.skip("set UWE_RUN_BROWSER_SMOKE=1 to run the local Chrome fixture render");
    return;
  }

  const chrome = findChrome();
  if (!chrome) {
    t.skip("Chrome executable not found for rendered fixture smoke test");
    return;
  }

  const profileDir = mkdtempSync(join(tmpdir(), "uwe-chrome-profile-"));
  try {
    const fixtureUrl = `file://${resolve("tests/fixtures/mock-profile.html")}`;
    const result = spawnSync(
      chrome,
      [
        "--headless=new",
        "--disable-gpu",
        "--no-first-run",
        "--no-default-browser-check",
        "--allow-file-access-from-files",
        `--user-data-dir=${profileDir}`,
        "--virtual-time-budget=1000",
        "--dump-dom",
        fixtureUrl
      ],
      {
        encoding: "utf8",
        timeout: 15000
      }
    );

    assert.equal(
      result.status,
      0,
      result.stderr || result.stdout || "Chrome profile fixture render failed"
    );
    assert.match(result.stdout, /Node\.js\/React Full-Stack Developer/);
    assert.match(result.stdout, /\$30\.00\/hr/);
    assert.match(result.stdout, /OpenAI API/);
    assert.match(result.stdout, /AI customer support chatbot/);
    assert.match(result.stdout, /Chinese: Native or Bilingual/);
  } finally {
    rmSync(profileDir, { recursive: true, force: true });
  }
});

function findChrome() {
  for (const candidate of CHROME_CANDIDATES) {
    const probe = spawnSync(candidate, ["--version"], {
      encoding: "utf8",
      timeout: 5000
    });
    if (probe.status === 0) {
      return candidate;
    }
  }
  return "";
}
