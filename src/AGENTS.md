# `src/` · Extension Architecture & Module Routing

Zero-build MV3 source tree loaded directly by Chrome and Safari. Every JS module uses an IIFE wrapper exporting onto both `globalThis.UpworkEnhancer` (browser runtime) and CommonJS `module.exports` (Node tests) when `typeof module === "object" && module.exports`.

## Step-In Spec Routing

| Domain | Files | Specs & Notes |
|---|---|---|
| Scoring & Signals | `src/scoring/clientSignals.js`, `src/scoring/scoreJob.js` | [product-goals.md](../docs/active/product-goals.md) — pure deterministic scoring (`apply` / `watch` / `maybe` / `pass`), 5-dimension client fingerprint, paid-rate bait calibration, JSS guard, and Boost-ROI tactic tiers |
| Content Injection & Parser | `src/content/profileParser.js`, `src/content/clientHistoryParser.js`, `src/content/upworkParser.js`, `src/content/contentHelpers.js`, `src/content/contentDetailPanel.js`, `src/content/upworkContentScript.js`, `src/content/upworkContentScript.css`, `src/content/feedFilterMemory.js` | [product-goals.md](../docs/active/product-goals.md) — isolated-world DOM parsing, client history/activity extraction, badges, experimental low-score card auto-collapse, inline detail panel funnel, and Find Work filter memory |
| Boosted Bids Bridge | `src/content/boostBids.js`, `src/content/boostBridge.js` | [chrome-web-store-release.md](../docs/active/chrome-web-store-release.md) — `boostBridge.js` runs in `"world": "MAIN"` to invoke Upwork's page helper; max 10 lookups/min |
| Background SW & BYOK AI | `src/background/serviceWorker.js`, `src/background/aiClient.js`, `src/background/profilePreferences.js` | [PRIVACY_POLICY.md](../docs/PRIVACY_POLICY.md) — classic `importScripts(...)` SW (no `"type": "module"`), owns storage ACLs and all OpenAI-compatible fetch/SSE calls |
| Popup, Options & Shared UI | `src/shared/defaultSettings.js`, `src/shared/i18n.js`, `src/shared/tagEditor.js`, `src/popup/*`, `src/options/*` | [product-goals.md](../docs/active/product-goals.md) — shared keyboard/chip tag editor and English/Chinese i18n parity checked by `scripts/validate-extension.mjs` |
| Safari WebExtension Packaging | `manifest.json`, `scripts/safari.mjs`, `script/build_and_run.sh` | [safari.md](../docs/active/safari.md), [app-store-release.md](../docs/active/app-store-release.md) — `io.github.dreaifekks.UpworkEnhancer` bundle IDs |

## Canonical Primitives & Loading Order

- **Background service worker (`src/background/serviceWorker.js`)**: Classic MV3 service worker (no `"type": "module"`). Loads shared and background sibling modules via `importScripts("../shared/defaultSettings.js", "./profilePreferences.js", "./aiClient.js")`.
- **Content scripts (`manifest.json` `content_scripts[0].js`)**: Loaded strictly in array order inside the isolated world. Any change to `content_scripts[0].js` MUST keep matching `<script src="...">` order in `tests/fixtures/*.html`:
  1. `src/shared/defaultSettings.js`
  2. `src/shared/i18n.js`
  3. `src/scoring/clientSignals.js`
  4. `src/scoring/scoreJob.js`
  5. `src/content/profileParser.js`
  6. `src/content/clientHistoryParser.js`
  7. `src/content/upworkParser.js`
  8. `src/content/boostBids.js`
  9. `src/content/contentHelpers.js`
  10. `src/content/contentDetailPanel.js`
  11. `src/content/upworkContentScript.js`
  12. `src/content/feedFilterMemory.js`
- **Main-world bridge (`manifest.json` `content_scripts[1].js`)**: `src/content/boostBridge.js` runs alone in `"world": "MAIN"`; it has zero access to `chrome.*` APIs and communicates with the isolated world via `window.postMessage`.
- **Shared UI pages (`src/popup/popup.html`, `src/options/options.html`)**: Load `defaultSettings.js` → `i18n.js` → `tagEditor.js` before `popup.js` / `options.js`.
- **Dual export contract**: Every testable module attaches its exports to `root.UpworkEnhancer` and exports via `module.exports` so both browser pages and `node --test` execute the exact same source without a bundler.
