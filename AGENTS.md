# dreaifekks/upwork-enhancer

Zero-bundler, zero-runtime-dependency Manifest V3 browser extension (Apache-2.0, default branch `master`) packaged from a single source tree for Chrome and macOS Safari (`io.github.dreaifekks.UpworkEnhancer`).

Read **[FOCUS.md](FOCUS.md)** first for current priorities (`Now / Keep / Parked`), and check **[docs/README.md](docs/README.md)** (`docs/active/` vs `docs/parked/` vs `docs/archive/`, plus fixed `docs/PRIVACY_POLICY.md`) before changing architecture, storage contracts, or store docs.

## Domain Guidance

- **Extension Source, MV3 Loading & Canonical Primitives (`src/`)**: Read **[src/AGENTS.md](src/AGENTS.md)** for Step-In Spec Routing, classic `importScripts(...)` / `content_scripts[0].js` ordering, `"world": "MAIN"` isolation for `boostBridge.js`, and dual `globalThis.UpworkEnhancer` + CommonJS `module.exports`.

## Commands

```sh
make check              # check-privacy + check-test-health + validate + test
make validate           # npm run validate (manifest, asset refs, node --check on src/ & scripts/, i18n parity)
make test               # npm test (node --test tests/*.test.js)
make test-smoke         # UWE_RUN_BROWSER_SMOKE=1 node --test tests/rendered-fixture.test.js
make check-privacy      # REQUIRED before commit; scans index blobs & untracked files
make check-test-health  # REQUIRED before commit; enforces file-size, privacy-policy & anti-cement ceilings
make check-attribution  # checks origin/master..HEAD (or BASE / TIP) for clean human git attribution
make package-chrome     # npm run package:extension -> dist/chrome/
make package-safari     # npm run package:safari -> dist/safari/
```

## Global Rules (Engineering, Hygiene & CI)

- **Zero-Build MV3 & Frozen External Contracts**: Do not add bundlers (Rollup/Vite/esbuild), TypeScript build steps, or runtime/DOM test dependencies (jsdom/happy-dom); keep `package.json` zero-dependency. Preserve `docs/PRIVACY_POLICY.md` at its exact root `docs/` path, `manifest.json` version (`0.2.1`) and permissions, `chrome.storage.local` keys (`uwe_settings_v1`, `uwe_decisions_v1`, `uwe_question_templates_v1`, `uwe_feed_filters_v1`), `io.github.dreaifekks.UpworkEnhancer` Safari identifiers, and the `master` branch name.
- **Public Repo Hygiene (Apache-2.0)**: Every commit MUST pass `make check-privacy` and `make check-attribution`. Never commit real Apple Team IDs (use `YOUR_TEAM_ID`), personal emails, local home paths, Tailscale IPs/`*.ts.net` domains, API keys, or private keys. Public repo/bundle identifiers (`dreaifekks/upwork-enhancer`, `io.github.dreaifekks.UpworkEnhancer`, `dreaife.tokyo`) are allowed. Use the configured Git identity with zero assistant names in authorship or `Co-authored-by` trailers.
- **Anti-Cement Testing & File-Size Discipline**:
  - Prefer L0 pure-function tests and L1 in-process VM/handler tests using `globalThis.UpworkEnhancer` or CommonJS `module.exports`.
  - Never add `readFileSync` source-text scans against `src/**/*.js` in `tests/*.test.js` (assert runtime behavior, DOM structure, or static HTML/CSS/manifest contracts instead).
  - Name test files after observable behavior — never `round-*`, `stage-*`, `phase-*`, or `review-regression`.
  - Respect file-size ceilings enforced by `make check-test-health`: production files `<= 1,200` lines, test files `<= 1,500` lines. Split cohesive sibling modules instead of expanding monoliths.
- **Branch, CI & Release Gate**: Never push, tag, or publish a release without explicit user instruction. Docs-only commits (`docs/`, root `*.md`, `**/AGENTS.md`, `**/CLAUDE.md`) still run `check-privacy`, `check-test-health`, and `check-attribution`, and skip packaging/tests unless `[ci]`, `[test]`, or `[verify]` appears in the head commit message. CI runs deterministically with zero automatic retries.
- **Documentation Lifecycle**: Keep `docs/PRIVACY_POLICY.md` pinned at `docs/PRIVACY_POLICY.md`. Place all internal specs under `docs/active/`, `docs/parked/`, or `docs/archive/` and index them in [docs/README.md](docs/README.md).
