# Upwork Enhancer · Active Focus & Priority Steering

Zero-build, zero-runtime-dependency Manifest V3 browser extension (`dreaifekks/upwork-enhancer`, Apache-2.0, default branch `master`) for evaluating Upwork opportunities in context across Chrome and macOS Safari (`io.github.dreaifekks.UpworkEnhancer`).

## `Now` — High-Signal Opportunity Triage (Primary Focus)

- **Deterministic local scoring & client intelligence**: Fast, explainable badges (`Apply`, `Watch`, `Maybe`, `Pass`), 5-dimension client fingerprint & empirical paid-rate calibration (`src/scoring/clientSignals.js` + `src/content/clientHistoryParser.js`), Boost ROI timing tiers, and a two-stage model-saving AI funnel.
- **Boosted-bid visibility**: Page-level boosted-bid reads (`src/content/boostBridge.js` + `src/content/boostBids.js`) capped at 10 lookups per minute and toggleable in settings.
- **Workflow ergonomics**: Find Work feed filter memory (`src/content/feedFilterMemory.js`), experimental low-score feed card auto-collapse, screening-question drafting templates, and English/Chinese UI parity.

## `Keep` — Preserved Seams (Maintain, Do Not Over-Engineer)

- **Zero-bundler MV3 parity**: Keep classic `importScripts(...)` in `src/background/serviceWorker.js`, ordered `content_scripts[0].js` in `manifest.json` matching `tests/fixtures/*.html`, and dual `globalThis.UpworkEnhancer` + CommonJS `module.exports` for dependency-free Node testing across Chrome and macOS Safari (`io.github.dreaifekks.UpworkEnhancer`).
- **Local-only privacy posture**: All settings, templates, decisions, and feed filters stay in `chrome.storage.local` with no developer backend, no crawling, and no auto-apply. Keep `docs/PRIVACY_POLICY.md` at its fixed root `docs/` path for store listings.
- **Isolated optional BYOK AI**: OpenAI-compatible API calls (including `/models` discovery and SSE streaming) stay isolated inside the background service worker and activate only when configured by the user.

## `Parked` — Frozen Design Reserves (`docs/parked/`)

- **External MCP bridge & backend sync**: MCP server, local daemon sync, and centralized job-history backend ([docs/parked/mcp-direction.md](docs/parked/mcp-direction.md)).

## How to Pivot & Precedence

To shift focus later, update `Now / Keep / Parked` here and move specs between `docs/active/` and `docs/parked/`.
**Conflict precedence**: `FOCUS.md` → root & `src/AGENTS.md` → `docs/active/` → `docs/parked/` (reference only) → `docs/archive/` (historical provenance only).
