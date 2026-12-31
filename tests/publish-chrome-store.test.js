const test = require("node:test");
const assert = require("node:assert/strict");

function jsonResponse(status, payload) {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 200 ? "OK" : "Bad Request",
    text: async () => (payload === undefined ? "" : JSON.stringify(payload))
  };
}

function baseEnv(overrides = {}) {
  return {
    CWS_ACCESS_TOKEN: "ya29.test-short-lived-oidc-token",
    CWS_PUBLISHER_ID: "00000000-0000-4000-8000-000000000001",
    CWS_EXTENSION_ID: "hbllclpgdhoenkgpmmlmmemcbljjoodc",
    CWS_PUBLISH_TYPE: "DEFAULT_PUBLISH",
    RELEASE_TAG: "v0.2.3",
    CWS_POLL_INTERVAL_MS: "5",
    CWS_POLL_TIMEOUT_MS: "200",
    ...overrides
  };
}

function silentLogger() {
  const logs = [];
  const warnings = [];
  return {
    logs,
    warnings,
    log: (msg) => logs.push(String(msg)),
    warn: (msg) => warnings.push(String(msg))
  };
}

test("publishChromeStore skips idempotently when target version is already published or submitted", async () => {
  const { publishChromeStore } = await import("../scripts/publish-chrome-store.mjs");
  const calls = [];

  const publishedOutcome = await publishChromeStore({
    zipPath: "dist/chrome/upwork-enhancer-v0.2.3.zip",
    env: baseEnv(),
    logger: silentLogger(),
    readZipBytes: () => {
      throw new Error("should not read zip when already published");
    },
    fetchImpl: async (url, opts) => {
      calls.push({ url, method: opts.method });
      return jsonResponse(200, {
        publishedItemRevisionStatus: {
          state: "PUBLISHED",
          distributionChannels: [{ crxVersion: "0.2.3" }]
        }
      });
    }
  });

  assert.equal(publishedOutcome.action, "skipped_published");
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /:fetchStatus$/);

  const submittedOutcome = await publishChromeStore({
    zipPath: "dist/chrome/upwork-enhancer-v0.2.3.zip",
    env: baseEnv(),
    logger: silentLogger(),
    readZipBytes: () => {
      throw new Error("should not read zip when already submitted");
    },
    fetchImpl: async () =>
      jsonResponse(200, {
        submittedItemRevisionStatus: {
          state: "PENDING_REVIEW",
          distributionChannels: [{ crxVersion: "0.2.3" }]
        }
      })
  });

  assert.equal(submittedOutcome.action, "skipped_submitted");
  assert.equal(submittedOutcome.state, "PENDING_REVIEW");
});

test("publishChromeStore blocks upload when a different revision is PENDING_REVIEW", async () => {
  const { publishChromeStore } = await import("../scripts/publish-chrome-store.mjs");

  await assert.rejects(
    () =>
      publishChromeStore({
        zipPath: "dist/chrome/upwork-enhancer-v0.2.3.zip",
        env: baseEnv(),
        logger: silentLogger(),
        readZipBytes: () => Buffer.from("PK"),
        fetchImpl: async () =>
          jsonResponse(200, {
            submittedItemRevisionStatus: {
              state: "PENDING_REVIEW",
              distributionChannels: [{ crxVersion: "0.2.2" }]
            }
          })
      }),
    /another revision \(0\.2\.2\) is currently PENDING_REVIEW/
  );
});

test("publishChromeStore polls IN_PROGRESS async upload and submits DEFAULT_PUBLISH", async () => {
  const { publishChromeStore } = await import("../scripts/publish-chrome-store.mjs");
  const calls = [];
  let statusPolls = 0;
  let sleepCalls = 0;
  const logger = silentLogger();

  const outcome = await publishChromeStore({
    zipPath: "dist/chrome/upwork-enhancer-v0.2.3.zip",
    env: baseEnv(),
    logger,
    sleepImpl: async () => {
      sleepCalls += 1;
    },
    readZipBytes: () => Buffer.from("PK-mock-chrome-zip"),
    fetchImpl: async (url, opts) => {
      calls.push({ url, method: opts.method, headers: opts.headers, body: opts.body });
      if (url.endsWith(":fetchStatus")) {
        statusPolls += 1;
        if (statusPolls === 1) {
          return jsonResponse(200, {
            publishedItemRevisionStatus: {
              state: "PUBLISHED",
              distributionChannels: [{ crxVersion: "0.1.21" }]
            }
          });
        }
        return jsonResponse(200, {
          lastAsyncUploadState: statusPolls >= 3 ? "SUCCEEDED" : "IN_PROGRESS"
        });
      }
      if (url.endsWith(":upload")) {
        return jsonResponse(200, {
          uploadState: "IN_PROGRESS",
          crxVersion: "0.2.3"
        });
      }
      if (url.endsWith(":publish")) {
        return jsonResponse(200, {
          state: "PENDING_REVIEW",
          warningInfo: { warnings: [{ code: "SAMPLE_WARN" }] }
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    }
  });

  assert.equal(outcome.action, "published");
  assert.equal(outcome.version, "0.2.3");
  assert.equal(outcome.state, "PENDING_REVIEW");
  assert.equal(sleepCalls, 2);
  assert.equal(calls.length, 5);
  assert.equal(calls[1].headers["Content-Type"], "application/zip");
  assert.deepEqual(JSON.parse(calls[4].body), { publishType: "DEFAULT_PUBLISH" });
  assert.equal(logger.warnings.length, 1);
});

test("publishChromeStore supports UPLOAD_ONLY and rejects mismatched zip crxVersion", async () => {
  const { publishChromeStore } = await import("../scripts/publish-chrome-store.mjs");
  const urls = [];

  const uploadOnly = await publishChromeStore({
    zipPath: "dist/chrome/upwork-enhancer-v0.2.3.zip",
    env: baseEnv({ CWS_PUBLISH_TYPE: "UPLOAD_ONLY" }),
    logger: silentLogger(),
    readZipBytes: () => Buffer.from("PK"),
    fetchImpl: async (url) => {
      urls.push(url);
      if (url.endsWith(":fetchStatus")) return jsonResponse(200, {});
      if (url.endsWith(":upload")) {
        return jsonResponse(200, { uploadState: "SUCCEEDED", crxVersion: "0.2.3" });
      }
      throw new Error(`Publish should not be called in UPLOAD_ONLY mode: ${url}`);
    }
  });

  assert.equal(uploadOnly.action, "uploaded_only");
  assert.equal(urls.length, 2);

  await assert.rejects(
    () =>
      publishChromeStore({
        zipPath: "dist/chrome/upwork-enhancer-v0.2.3.zip",
        env: baseEnv(),
        logger: silentLogger(),
        readZipBytes: () => Buffer.from("PK"),
        fetchImpl: async (url) => {
          if (url.endsWith(":fetchStatus")) return jsonResponse(200, {});
          return jsonResponse(200, { uploadState: "SUCCEEDED", crxVersion: "0.2.2" });
        }
      }),
    /Uploaded zip version \(0\.2\.2\) does not match expected version \(0\.2\.3\)/
  );
});
