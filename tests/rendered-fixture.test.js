const test = require("node:test");
const assert = require("node:assert/strict");
const { mkdtempSync, readFileSync, rmSync, writeFileSync } = require("node:fs");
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
    assert.match(result.stdout, /dev · design · growth/);
    assert.match(result.stdout, /\$35\/hr median/);
    assert.match(result.stdout, /data-uwe-ai(=""|) disabled(=""|)/);
    assert.doesNotMatch(result.stdout, />Job<\/span>/);
    assert.match(
      result.stdout,
      /class="uwe-card-panel uwe-card-panel--apply[^"]*"[^>]*><span class="uwe-badge uwe-badge--verdict uwe-score-help"[^>]*><strong>95<\/strong><span>Apply<\/span>/
    );
    assert.doesNotMatch(
      result.stdout,
      /data-test="JobTileHeader"[^>]*>\s*<div class="uwe-card-panel/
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
    assert.doesNotMatch(result.stdout, /History:/);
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

test("flags JSS red-flag history and folds AI gate on split-div and referrer-query DOM in Chrome", (t) => {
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
    const baseHtml = readFileSync("tests/fixtures/mock-upwork.html", "utf8");
    const mutatedHtml = baseHtml
      .replace(/href="\.\.\/\.\.\/src\//g, `href="file://${resolve("src")}/`)
      .replace(/src="\.\.\/\.\.\/src\//g, `src="file://${resolve("src")}/`)
      .replace(
        "Great rendering work with clear communication.",
        "Client was unresponsive and didn't reply."
      )
      .replace(
        /<article class="history-item">\s*<a data-cy="job-title" href="\/jobs\/~024444444">[\s\S]*?<\/article>/,
        `<article class="history-item">
          <div>
            <a data-cy="job-title" href="/jobs/~024444444">Telegram Bot for AI Assistant</a>
            Billed: <a href="/freelancers/~0165dbd59845afa942/?referrer_url_path=/jobs/~024444444">Aleksei N.</a> $706.23. Fixed-price $706.23.
          </div>
          <div>3.0 stars. Client kept changing requirements.</div>
        </article>`
      )
      .replace(
        "</body>",
        `<script>
          document.documentElement.setAttribute(
            "data-probe-history-count",
            String(window.UpworkEnhancer.parseJobDetail(document).clientHistory.length)
          );
        </script></body>`
      );
    const tempHtmlPath = join(profileDir, "jss-red-flag-detail.html");
    writeFileSync(tempHtmlPath, mutatedHtml, "utf8");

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
        `file://${tempHtmlPath}`
      ],
      {
        encoding: "utf8",
        timeout: 15000
      }
    );

    assert.equal(
      result.status,
      0,
      result.stderr || result.stdout || "Chrome JSS red-flag render failed"
    );
    assert.match(result.stdout, /data-probe-history-count="3"/);
    assert.match(result.stdout, /class="uwe-action uwe-action--pass[^"]*"[^>]*>Pass</);
    assert.match(result.stdout, /JSS Red Flag/);
    assert.match(result.stdout, /<details class="uwe-ai-funnel" data-uwe-ai-gate(="")?>/);
    assert.match(
      result.stdout,
      /class="uwe-card-panel uwe-card-panel--pass[^"]*"[^>]* data-uwe-job-id="~021111111"[^>]* data-uwe-score-source="detail"/
    );
  } finally {
    rmSync(profileDir, { recursive: true, force: true });
  }
});

test("auto-collapses low-score feed cards in Chrome without collapsing high-score or history cards and toggles in place", (t) => {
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
    const baseHtml = readFileSync("tests/fixtures/mock-upwork.html", "utf8");
    const autoCollapseHtml = baseHtml
      .replace(/href="\.\.\/\.\.\/src\//g, `href="file://${resolve("src")}/`)
      .replace(/src="\.\.\/\.\.\/src\//g, `src="file://${resolve("src")}/`)
      .replace(
        '<script src="file://' + resolve("src") + '/shared/defaultSettings.js"></script>',
        `<script src="file://${resolve("src")}/shared/defaultSettings.js"></script>
        <script>
          window.UpworkEnhancer.DEFAULT_SETTINGS.experimentalAutoCollapse = true;
          window.UpworkEnhancer.DEFAULT_SETTINGS.autoCollapseThreshold = 58;
        </script>`
      )
      .replace(
        "</body>",
        `<script>
          window.setTimeout(() => {
            const highCard = document.querySelector('[data-ev-job-uid="~021111111"]');
            const lowCard = document.querySelector('[data-ev-job-uid="~022222222"]');
            const historyItem = document.querySelector('.history-item');
            const wasCollapsed = lowCard.classList.contains('uwe-job-card--collapsed');
            const titleHit = lowCard.querySelector('.uwe-collapse-title');
            if (titleHit) titleHit.click();
            const expandedViaBar = !lowCard.classList.contains('uwe-job-card--collapsed');
            const toggleAfterExpand = lowCard.querySelector('[data-uwe-card-toggle]');
            const toggleExpandedAttr = toggleAfterExpand ? toggleAfterExpand.getAttribute('aria-expanded') : '';
            if (toggleAfterExpand) toggleAfterExpand.click();
            const recollapsedViaToggle = lowCard.classList.contains('uwe-job-card--collapsed');
            const toggle = lowCard.querySelector('[data-uwe-card-toggle]');
            if (toggle) toggle.click();
            const expandedAfterClick = !lowCard.classList.contains('uwe-job-card--collapsed');
            document.documentElement.setAttribute(
              'data-probe-collapse',
              [
                wasCollapsed,
                expandedViaBar,
                toggleExpandedAttr === 'true',
                recollapsedViaToggle,
                expandedAfterClick,
                !highCard.classList.contains('uwe-job-card--collapsed'),
                !historyItem.classList.contains('uwe-job-card--collapsed')
              ].join(',')
            );
          }, 900);
        </script></body>`
      );
    const tempHtmlPath = join(profileDir, "auto-collapse-feed.html");
    writeFileSync(tempHtmlPath, autoCollapseHtml, "utf8");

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
        `file://${tempHtmlPath}`
      ],
      {
        encoding: "utf8",
        timeout: 15000
      }
    );

    assert.equal(
      result.status,
      0,
      result.stderr || result.stdout || "Chrome auto-collapse render failed"
    );
    assert.match(result.stdout, /data-probe-collapse="true,true,true,true,true,true,true"/);
    assert.match(result.stdout, /data-uwe-card-toggle="" aria-expanded="true">Collapse</);
  } finally {
    rmSync(profileDir, { recursive: true, force: true });
  }
});

test("renders minRoiBoost and list hard numbers in Chrome and saves Boost quota on collapsed cards until expand", (t) => {
  if (process.env.UWE_RUN_BROWSER_SMOKE !== "1") {
    t.skip("set UWE_RUN_BROWSER_SMOKE=1 to run the local Chrome fixture render");
    return;
  }

  const chrome = findChrome();
  if (!chrome) {
    t.skip("Chrome executable not found for rendered fixture smoke test");
    return;
  }

  function runScenario(bidsByCipher) {
    const profileDir = mkdtempSync(join(tmpdir(), "uwe-chrome-profile-"));
    try {
      const baseHtml = readFileSync("tests/fixtures/mock-upwork.html", "utf8");
      const smokeHtml = baseHtml
        .replace(/href="\.\.\/\.\.\/src\//g, `href="file://${resolve("src")}/`)
        .replace(/src="\.\.\/\.\.\/src\//g, `src="file://${resolve("src")}/`)
        .replace(
          `<script src="file://${resolve("src")}/shared/defaultSettings.js"></script>`,
          `<script>
            (function patchFileOriginPostMessage() {
              const origPost = window.postMessage.bind(window);
              window.postMessage = (message, targetOrigin, transfer) =>
                origPost(message, targetOrigin === "null" ? "*" : targetOrigin, transfer);
              const bidsMap = ${JSON.stringify(bidsByCipher)};
              window.__uweBoostRequests = [];
              window.addEventListener("message", (event) => {
                const data = event && event.data;
                if (!data || data.source !== "uwe-boost-request") return;
                window.__uweBoostRequests.push(data.cipher);
                const bids = bidsMap[data.cipher] || [];
                window.setTimeout(() => {
                  window.postMessage(
                    { source: "uwe-boost-response", id: data.id, ok: true, bids },
                    "*"
                  );
                }, 20);
              });
            })();
          </script>
          <script src="file://${resolve("src")}/shared/defaultSettings.js"></script>
          <script>
            window.UpworkEnhancer.DEFAULT_SETTINGS.experimentalAutoCollapse = true;
            window.UpworkEnhancer.DEFAULT_SETTINGS.autoCollapseThreshold = 58;
          </script>`
        )
        .replace(
          "</body>",
          `<script>
            window.setTimeout(() => {
              const highCard = document.querySelector('[data-ev-job-uid="~021111111"]');
              const lowCard = document.querySelector('[data-ev-job-uid="~022222222"]');
              const highPanel = highCard && highCard.querySelector('.uwe-card-panel');
              const lowPanel = lowCard && lowCard.querySelector('.uwe-card-panel');
              const beforeLowReqs = window.__uweBoostRequests.filter((id) => id === "~022222222").length;
              const beforeHighReqs = window.__uweBoostRequests.filter((id) => id === "~021111111").length;
              const beforeLowHasBoost = Boolean(lowPanel && lowPanel.querySelector('[data-uwe-boost]'));
              const beforeLowHasNums = Boolean(lowPanel && lowPanel.querySelector('[data-uwe-client-nums]'));
              const highNums = Array.from(highPanel.querySelectorAll('[data-uwe-num-chip]')).map((el) =>
                el.querySelector('span').textContent.trim()
              );
              const highBoostEl = highPanel.querySelector('[data-uwe-boost]');
              const highBoostVal = highBoostEl ? highBoostEl.querySelector('strong').textContent.trim() : "";
              const highBoostMin = highBoostEl ? highBoostEl.getAttribute('data-uwe-min-boost') : "";
              const highBoostPrime = Boolean(highBoostEl && highBoostEl.classList.contains('uwe-badge--boost-prime'));

              const toggle = lowCard.querySelector('[data-uwe-card-toggle]');
              if (toggle) toggle.click();

              window.setTimeout(() => {
                const afterLowReqs = window.__uweBoostRequests.filter((id) => id === "~022222222").length;
                const lowNums = Array.from(lowPanel.querySelectorAll('[data-uwe-num-chip]')).map((el) =>
                  el.querySelector('span').textContent.trim()
                );
                const lowBoostEl = lowPanel.querySelector('[data-uwe-boost]');
                const lowBoostVal = lowBoostEl ? lowBoostEl.querySelector('strong').textContent.trim() : "";
                const lowBoostMin = lowBoostEl ? lowBoostEl.getAttribute('data-uwe-min-boost') : "";
                const lowBoostPrime = Boolean(lowBoostEl && lowBoostEl.classList.contains('uwe-badge--boost-prime'));
                document.documentElement.setAttribute(
                  "data-probe-boost-smoke",
                  JSON.stringify({
                    beforeHighReqs,
                    beforeLowReqs,
                    beforeLowHasBoost,
                    beforeLowHasNums,
                    highNums,
                    highBoostVal,
                    highBoostMin,
                    highBoostPrime,
                    afterLowReqs,
                    lowNums,
                    lowBoostVal,
                    lowBoostMin,
                    lowBoostPrime
                  })
                );
              }, 300);
            }, 900);
          </script></body>`
        );
      const tempHtmlPath = join(profileDir, "boost-quota-smoke.html");
      writeFileSync(tempHtmlPath, smokeHtml, "utf8");

      const result = spawnSync(
        chrome,
        [
          "--headless=new",
          "--disable-gpu",
          "--no-first-run",
          "--no-default-browser-check",
          "--allow-file-access-from-files",
          `--user-data-dir=${profileDir}`,
          "--virtual-time-budget=2500",
          "--dump-dom",
          `file://${tempHtmlPath}`
        ],
        {
          encoding: "utf8",
          timeout: 15000
        }
      );

      assert.equal(
        result.status,
        0,
        result.stderr || result.stdout || "Chrome boost quota smoke failed"
      );
      const match = result.stdout.match(/data-probe-boost-smoke="([^"]+)"/);
      assert.ok(match, "probe attribute should be populated");
      const rawJson = match[1]
        .replace(/&quot;/g, '"')
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&amp;/g, "&");
      return JSON.parse(rawJson);
    } finally {
      rmSync(profileDir, { recursive: true, force: true });
    }
  }

  // Scenario 1: 4 bids on high-score card -> beat #4 (>=13c Slot #4); collapsed low-score card saves quota until Expand -> 0c Organic
  const beatFourth = runScenario({
    "~021111111": [{ amount: 24 }, { amount: 20 }, { amount: 16 }, { amount: 12 }],
    "~022222222": [{ amount: 24 }, { amount: 20 }, { amount: 16 }, { amount: 12 }]
  });
  assert.equal(beatFourth.beforeHighReqs, 1);
  assert.equal(beatFourth.beforeLowReqs, 0);
  assert.equal(beatFourth.beforeLowHasBoost, false);
  assert.equal(beatFourth.beforeLowHasNums, false);
  assert.deepEqual(beatFourth.highNums, [
    "Spent $25k · 82% hire · Paid $35/h",
    "$45-$75/h · <5 proposals"
  ]);
  assert.equal(beatFourth.highBoostVal, "Boost ≥13 Connects");
  assert.equal(beatFourth.highBoostMin, "13");
  assert.equal(beatFourth.highBoostPrime, true);
  assert.equal(beatFourth.afterLowReqs, 1);
  assert.deepEqual(beatFourth.lowNums, ["Spent $100", "$50 · 50+ proposals"]);
  assert.equal(beatFourth.lowBoostVal, "No Boost");
  assert.equal(beatFourth.lowBoostMin, "0");
  assert.equal(beatFourth.lowBoostPrime, false);

  // Scenario 2: empty bids on high-score card -> open Top-4 (Boost +1 Connect)
  const openTop4 = runScenario({
    "~021111111": [],
    "~022222222": []
  });
  assert.equal(openTop4.highBoostVal, "Boost +1 Connect");
  assert.equal(openTop4.highBoostMin, "1");
  assert.equal(openTop4.highBoostPrime, true);
  assert.equal(openTop4.beforeLowReqs, 0);
  assert.equal(openTop4.afterLowReqs, 1);
  assert.equal(openTop4.lowBoostVal, "No Boost");
});

test("pure-list Chrome regression: survives 70-card feed without cache eviction, tail-number edits, and SPA collapsed-card reuse", (t) => {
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
    const srcBase = `file://${resolve("src")}`;
    const longFiller = "Detailed TypeScript Chrome extension automation architecture notes. ".repeat(24);
    const extraCards = Array.from({ length: 70 }, (_, idx) => {
      const uid = `~0230000${String(idx + 10).padStart(3, "0")}`;
      return `<article class="mock-card" data-test="job-tile" data-ev-job-uid="${uid}">
        <a href="/jobs/${uid}">Filler job ${idx}</a>
        <h2>Filler job ${idx}</h2>
        <p>Standard web project. Payment verified. $40-$60/hr. Proposals: 10 to 15. Posted 1 day ago.</p>
        <p>4.8 stars, $10K spent, 70% hire rate</p>
      </article>`;
    }).join("\n");

    const pureListHtml = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Search Jobs - Upwork</title>
    <link rel="stylesheet" href="${srcBase}/content/upworkContentScript.css" />
  </head>
  <body>
    <section class="mock-list">
      <article class="mock-card" data-test="job-tile" data-ev-job-uid="~02100000001">
        <a href="/jobs/~02100000001">Chrome extension to qualify Upwork leads</a>
        <h2>Chrome extension to qualify Upwork leads</h2>
        <p>${longFiller}</p>
        <p class="tail-meta">
          Need a TypeScript browser extension with automation and API integration.
          Payment verified. $45-$75/hr. Proposals: Less than 5. Posted 2 hours ago.
        </p>
        <span class="air3-token">Chrome Extension</span>
        <span class="air3-token">TypeScript</span>
        <span class="air3-token">Automation</span>
        <p class="tail-client">4.95 stars, $25K spent, 82% hire rate</p>
      </article>

      <article class="mock-card" data-test="job-tile" data-ev-job-uid="~02200000001">
        <a class="card-link" href="/jobs/~02200000001">Full stack AI app, small budget</a>
        <h2>Full stack AI app, small budget</h2>
        <p>${longFiller}</p>
        <p>Must build everything ASAP, unpaid test required. Fixed-price $50. Proposals: 50+.</p>
        <p class="spa-client">Payment unverified. 3.8 stars, $100 spent</p>
      </article>

      <article class="mock-card" data-test="job-tile">
        <a class="details-only-link" href="/best-matches/details/~02400000001">Best-matches feed card without uid attr</a>
        <h2>Best-matches feed card without uid attr</h2>
        <p>Must build everything ASAP, unpaid test required. Fixed-price $50. Proposals: 50+.</p>
        <p>Payment unverified. 3.8 stars, $150 spent</p>
      </article>
      ${extraCards}
    </section>

    <script>
      (function setupPureListBridge() {
        const origPost = window.postMessage.bind(window);
        window.postMessage = (message, targetOrigin, transfer) =>
          origPost(message, targetOrigin === "null" ? "*" : targetOrigin, transfer);
        window.__uweRequests = [];
        window.__uwePending = [];
        window.addEventListener("message", (event) => {
          const data = event && event.data;
          if (!data || data.source !== "uwe-boost-request") return;
          window.__uweRequests.push(data.cipher);
          window.__uwePending.push(data);
        });
        window.__flushBoost = (bidsByCipher) => {
          const queue = window.__uwePending.splice(0);
          queue.forEach((req) => {
            window.postMessage(
              {
                source: "uwe-boost-response",
                id: req.id,
                ok: true,
                bids: bidsByCipher[req.cipher] || []
              },
              "*"
            );
          });
        };
      })();
    </script>
    <script src="${srcBase}/shared/defaultSettings.js"></script>
    <script>
      window.UpworkEnhancer.DEFAULT_SETTINGS.experimentalAutoCollapse = true;
      window.UpworkEnhancer.DEFAULT_SETTINGS.autoCollapseThreshold = 58;
    </script>
    <script src="${srcBase}/shared/i18n.js"></script>
    <script src="${srcBase}/scoring/clientSignals.js"></script>
    <script src="${srcBase}/scoring/scoreJob.js"></script>
    <script src="${srcBase}/content/profileParser.js"></script>
    <script src="${srcBase}/content/clientHistoryParser.js"></script>
    <script src="${srcBase}/content/upworkParser.js"></script>
    <script src="${srcBase}/content/boostBids.js"></script>
    <script src="${srcBase}/content/contentHelpers.js"></script>
    <script src="${srcBase}/content/contentDetailPanel.js"></script>
    <script src="${srcBase}/content/upworkContentScript.js"></script>
    <script src="${srcBase}/content/feedFilterMemory.js"></script>
    <script>
      window.setTimeout(() => {
        const cards = document.querySelectorAll('[data-test="job-tile"]');
        const firstCard = cards[0];
        const spaCard = cards[1];
        const detailsCard = cards[2];
        const hasSidebar = Boolean(document.querySelector(".uwe-sidebar"));

        // Flush async Boost response AFTER all 72 cards have rendered (old 60-entry LRU would have evicted card #1).
        window.__flushBoost({
          "~02100000001": [{ amount: 24 }, { amount: 20 }, { amount: 16 }, { amount: 12 }]
        });

        window.setTimeout(() => {
          const firstBoostEl = firstCard.querySelector("[data-uwe-boost]");
          const firstBoostVal = firstBoostEl ? firstBoostEl.querySelector("strong").textContent.trim() : "";
          const firstBoostMin = firstBoostEl ? firstBoostEl.getAttribute("data-uwe-min-boost") : "";
          const firstNumsBefore = Array.from(firstCard.querySelectorAll("[data-uwe-num-chip]")).map((el) =>
            el.querySelector("span").textContent.trim()
          );

          // Mutate tail numbers beyond 1,200 chars via in-place characterData (Vue/Nuxt style)
          // and reuse collapsed card #2 for a new job id + spend.
          firstCard.querySelector(".tail-meta").firstChild.nodeValue =
            "Need a TypeScript browser extension with automation and API integration. Payment verified. $45-$75/hr. Proposals: 5 to 10. Posted 2 hours ago.";
          firstCard.querySelector(".tail-client").firstChild.nodeValue = "4.95 stars, $80K spent, 90% hire rate";

          spaCard.setAttribute("data-ev-job-uid", "~02200000002");
          spaCard.querySelector(".card-link").setAttribute("href", "/jobs/~02200000002");
          spaCard.querySelector(".spa-client").firstChild.nodeValue = "Payment unverified. 3.8 stars, $400 spent";
          detailsCard.querySelector(".details-only-link").setAttribute("href", "/best-matches/details/~02400000002");

          window.setTimeout(() => {
            const firstNumsAfter = Array.from(firstCard.querySelectorAll("[data-uwe-num-chip]")).map((el) =>
              el.querySelector("span").textContent.trim()
            );
            const spaPanelJobId = spaCard.querySelector(".uwe-card-panel").getAttribute("data-uwe-job-id");
            const detailsPanelJobId = detailsCard.querySelector(".uwe-card-panel").getAttribute("data-uwe-job-id");
            const oldReqsBeforeExpand = window.__uweRequests.filter((id) => id === "~02200000001").length;
            const newReqsBeforeExpand = window.__uweRequests.filter((id) => id === "~02200000002").length;

            const toggle = spaCard.querySelector("[data-uwe-card-toggle]");
            if (toggle) toggle.click();
            const detailsToggle = detailsCard.querySelector("[data-uwe-card-toggle]");
            if (detailsToggle) detailsToggle.click();

            window.setTimeout(() => {
              window.__flushBoost({
                "~02200000002": [{ amount: 18 }, { amount: 14 }],
                "~02400000002": [{ amount: 10 }]
              });

              window.setTimeout(() => {
                const oldReqsAfterExpand = window.__uweRequests.filter((id) => id === "~02200000001").length;
                const newReqsAfterExpand = window.__uweRequests.filter((id) => id === "~02200000002").length;
                const detailsOldReqs = window.__uweRequests.filter((id) => id === "~02400000001").length;
                const detailsNewReqs = window.__uweRequests.filter((id) => id === "~02400000002").length;
                const spaNumsAfterExpand = Array.from(spaCard.querySelectorAll("[data-uwe-num-chip]")).map((el) =>
                  el.querySelector("span").textContent.trim()
                );
                const spaBoostAfterExpand = spaCard.querySelector("[data-uwe-boost] strong")?.textContent.trim() || "";

                document.documentElement.setAttribute(
                  "data-probe-pure-list",
                  JSON.stringify({
                    cardCount: cards.length,
                    hasSidebar,
                    firstBoostVal,
                    firstBoostMin,
                    firstNumsBefore,
                    firstNumsAfter,
                    spaPanelJobId,
                    detailsPanelJobId,
                    detailsOldReqs,
                    detailsNewReqs,
                    oldReqsBeforeExpand,
                    newReqsBeforeExpand,
                    oldReqsAfterExpand,
                    newReqsAfterExpand,
                    spaNumsAfterExpand,
                    spaBoostAfterExpand
                  })
                );
              }, 60);
            }, 60);
          }, 800);
        }, 60);
      }, 850);
    </script>
  </body>
</html>`;

    const tempHtmlPath = join(profileDir, "pure-list-regression.html");
    writeFileSync(tempHtmlPath, pureListHtml, "utf8");

    const result = spawnSync(
      chrome,
      [
        "--headless=new",
        "--disable-gpu",
        "--no-first-run",
        "--no-default-browser-check",
        "--allow-file-access-from-files",
        `--user-data-dir=${profileDir}`,
        "--virtual-time-budget=3000",
        "--dump-dom",
        `file://${tempHtmlPath}`
      ],
      {
        encoding: "utf8",
        timeout: 15000
      }
    );

    assert.equal(
      result.status,
      0,
      result.stderr || result.stdout || "Chrome pure-list regression failed"
    );
    const match = result.stdout.match(/data-probe-pure-list="([^"]+)"/);
    assert.ok(match, "pure-list probe attribute should be populated");
    const probe = JSON.parse(
      match[1]
        .replace(/&quot;/g, '"')
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&amp;/g, "&")
    );

    assert.equal(probe.cardCount, 73);
    assert.equal(probe.hasSidebar, false);
    assert.equal(probe.firstBoostVal, "Boost ≥13 Connects");
    assert.equal(probe.firstBoostMin, "13");
    assert.deepEqual(probe.firstNumsBefore, [
      "Spent $25k · 82% hire",
      "$45-$75/h · <5 proposals"
    ]);
    assert.deepEqual(probe.firstNumsAfter, [
      "Spent $80k · 90% hire",
      "$45-$75/h · 5-10 proposals"
    ]);
    assert.equal(probe.spaPanelJobId, "~02200000002");
    assert.equal(probe.detailsPanelJobId, "~02400000002");
    assert.equal(probe.detailsOldReqs, 0);
    assert.equal(probe.detailsNewReqs, 1);
    assert.equal(probe.oldReqsBeforeExpand, 0);
    assert.equal(probe.newReqsBeforeExpand, 0);
    assert.equal(probe.oldReqsAfterExpand, 0);
    assert.equal(probe.newReqsAfterExpand, 1);
    assert.deepEqual(probe.spaNumsAfterExpand, ["Spent $400", "$50 · 50+ proposals"]);
    assert.equal(probe.spaBoostAfterExpand, "No Boost");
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
