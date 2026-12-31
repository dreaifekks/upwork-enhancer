// Uploads a packaged Chrome extension zip and submits it via Chrome Web Store API v2.
// Usage: node scripts/publish-chrome-store.mjs <path-to-chrome.zip>
import { readFileSync, realpathSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";

function requiredEnv(env, name) {
  const value = env[name]?.trim();
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

async function apiRequest(fetchImpl, url, options) {
  const res = await fetchImpl(url, options);
  const text = await res.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { raw: text };
    }
  }
  if (!res.ok) {
    const detail = data?.error?.message || text || res.statusText;
    throw new Error(`CWS API ${res.status} on ${url}: ${detail}`);
  }
  return data;
}

export function revisionHasVersion(revision, version) {
  if (!revision || !version) return false;
  return (
    Array.isArray(revision.distributionChannels) &&
    revision.distributionChannels.some((ch) => ch.crxVersion === version)
  );
}

export async function publishChromeStore(options = {}) {
  const env = options.env || process.env;
  const zipPath = options.zipPath;
  if (!zipPath) {
    throw new Error("Usage: node scripts/publish-chrome-store.mjs <zip-path>");
  }

  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const sleepImpl = options.sleepImpl || delay;
  const readZipBytes = options.readZipBytes || ((targetPath) => readFileSync(targetPath));
  const logger = options.logger || console;

  const apiBase = (env.CWS_API_BASE || "https://chromewebstore.googleapis.com").replace(/\/+$/, "");
  const pollIntervalMs = Number(env.CWS_POLL_INTERVAL_MS || 5000);
  const pollTimeoutMs = Number(env.CWS_POLL_TIMEOUT_MS || 120000);

  const token = requiredEnv(env, "CWS_ACCESS_TOKEN");
  const publisherId = requiredEnv(env, "CWS_PUBLISHER_ID");
  const extensionId = requiredEnv(env, "CWS_EXTENSION_ID");
  const publishType = env.CWS_PUBLISH_TYPE?.trim() || "DEFAULT_PUBLISH";
  const expectedVersion = (env.RELEASE_TAG || "").trim().replace(/^v/, "");

  const itemResource = `publishers/${encodeURIComponent(publisherId)}/items/${encodeURIComponent(extensionId)}`;
  const statusUrl = `${apiBase}/v2/${itemResource}:fetchStatus`;
  const uploadUrl = `${apiBase}/upload/v2/${itemResource}:upload`;
  const publishUrl = `${apiBase}/v2/${itemResource}:publish`;
  const authHeaders = { Authorization: `Bearer ${token}` };

  const status = await apiRequest(fetchImpl, statusUrl, {
    method: "GET",
    headers: authHeaders
  });

  if (expectedVersion && revisionHasVersion(status?.publishedItemRevisionStatus, expectedVersion)) {
    logger.log(`Version ${expectedVersion} is already published on Chrome Web Store; skipping.`);
    return { action: "skipped_published", version: expectedVersion };
  }
  if (expectedVersion && revisionHasVersion(status?.submittedItemRevisionStatus, expectedVersion)) {
    const state = status.submittedItemRevisionStatus?.state || "SUBMITTED";
    logger.log(`Version ${expectedVersion} is already submitted (${state}); skipping.`);
    return { action: "skipped_submitted", version: expectedVersion, state };
  }
  if (status?.submittedItemRevisionStatus?.state === "PENDING_REVIEW") {
    const pendingVersions = (status.submittedItemRevisionStatus.distributionChannels || [])
      .map((ch) => ch.crxVersion)
      .filter(Boolean)
      .join(", ");
    throw new Error(
      `Cannot upload: another revision (${pendingVersions || "unknown"}) is currently PENDING_REVIEW.`
    );
  }

  const zipBytes = readZipBytes(zipPath);
  logger.log(`Uploading ${zipPath} (${zipBytes.length} bytes) to Chrome Web Store...`);
  const uploadRes = await apiRequest(fetchImpl, uploadUrl, {
    method: "POST",
    headers: {
      ...authHeaders,
      "Content-Type": "application/zip"
    },
    body: zipBytes
  });

  if (expectedVersion && uploadRes?.crxVersion && uploadRes.crxVersion !== expectedVersion) {
    throw new Error(
      `Uploaded zip version (${uploadRes.crxVersion}) does not match expected version (${expectedVersion}).`
    );
  }

  let uploadState = uploadRes?.uploadState;
  logger.log(`Upload response state: ${uploadState} (crxVersion=${uploadRes?.crxVersion || "unknown"})`);

  if (uploadState === "IN_PROGRESS") {
    const deadline = Date.now() + pollTimeoutMs;
    while (uploadState === "IN_PROGRESS") {
      if (Date.now() >= deadline) {
        throw new Error(
          `Timed out waiting for Chrome Web Store async upload processing after ${pollTimeoutMs}ms.`
        );
      }
      await sleepImpl(pollIntervalMs);
      const polled = await apiRequest(fetchImpl, statusUrl, {
        method: "GET",
        headers: authHeaders
      });
      uploadState = polled?.lastAsyncUploadState;
      logger.log(`Polled async upload state: ${uploadState}`);
    }
  }

  if (uploadState !== "SUCCEEDED") {
    throw new Error(
      `Chrome Web Store upload did not succeed (state=${uploadState}): ${JSON.stringify(uploadRes)}`
    );
  }

  if (publishType === "UPLOAD_ONLY") {
    logger.log("Upload completed with CWS_PUBLISH_TYPE=UPLOAD_ONLY; skipping publish submission.");
    return { action: "uploaded_only", version: uploadRes?.crxVersion || expectedVersion };
  }

  logger.log(`Submitting revision for review (publishType=${publishType})...`);
  const publishRes = await apiRequest(fetchImpl, publishUrl, {
    method: "POST",
    headers: {
      ...authHeaders,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ publishType })
  });

  logger.log(`Chrome Web Store publish response: state=${publishRes?.state || "unknown"}`);
  if (publishRes?.warningInfo?.warnings?.length) {
    logger.warn(`Chrome Web Store warnings: ${JSON.stringify(publishRes.warningInfo.warnings)}`);
  }

  return {
    action: "published",
    version: uploadRes?.crxVersion || expectedVersion,
    state: publishRes?.state || "unknown"
  };
}

function isDirectCliExecution() {
  if (!process.argv[1]) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
  } catch {
    return import.meta.url === pathToFileURL(process.argv[1]).href;
  }
}

if (isDirectCliExecution()) {
  publishChromeStore({ zipPath: process.argv[2] }).catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
