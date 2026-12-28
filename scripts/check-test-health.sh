#!/usr/bin/env bash
set -euo pipefail

# Mechanical test-suite & source-file health gate (non-increasing ratchet ceilings):
# 1. tests/*.test.js (excluding tests/support/** VM harness helpers) must not add readFileSync
#    source-text scans against src/**/*.js (whether via string literal, template interpolation,
#    variable binding, or path.join/resolve). Reading static markup/config (manifest.json,
#    src/**/*.html, src/**/*.css) is permitted.
# 2. Test filenames must describe observable behavior (no round-*, stage-*, phase-*, or
#    review-regression fragment files).
# 3. Immutable external contract: docs/PRIVACY_POLICY.md must exist at its pinned root path.
# 4. Production source files (<= 1,200 LOC) and test files (<= 1,500 LOC) must not exceed
#    default ceilings or per-file legacy ratchet ceilings.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

python3 -c '
from __future__ import annotations

import os
import re
import subprocess
import sys
from pathlib import Path

MAX_SRC_JS_READFILESYNC = 17
MAX_PROD_FILE_LINES = 1200
MAX_TEST_FILE_LINES = 1500
SOURCE_CHECK_EXTS = (".js", ".mjs", ".cjs")

LEGACY_PROD_FILE_CEILINGS: dict[str, int] = {
    "src/content/upworkContentScript.js": 2350,
    "src/background/serviceWorker.js": 1460,
    "src/content/upworkParser.js": 1280,
}
LEGACY_TEST_FILE_CEILINGS: dict[str, int] = {}

# Leading token boundary (`^|[-_.]`) prevents `background-ai` from matching `round-`, while
# matching any `round-*`, `stage-*`, `phase-*`, `round2`, or `review-regression(s)` fragment name.
FRAGMENT_TEST_RE = re.compile(
    r"(?:^|[-_.])(?:(?:round|stage|phase)(?:\d+\b|[-_.][a-z0-9]+)|review[-_.]?regressions?\b)",
    re.IGNORECASE,
)
SRC_ROOT = Path("src").resolve()
JS_STRING_LIT_RE = re.compile(
    r"'\''(?:\\.|[^'\''\\])*'\''|\"(?:\\.|[^\"\\])*\"|`(?:\\.|[^`\\])*`",
    re.DOTALL,
)
INTERP_RE = re.compile(r"\$\{[^}]*\}")
SRC_SEGMENT_RE = re.compile(r"(?:^|[/\\])src(?:[/\\]|$)", re.IGNORECASE)
JS_EXT_RE = re.compile(r"\.(?:js|mjs|cjs)$", re.IGNORECASE)
JS_KEYWORD_SKIP = {
    "new", "import", "const", "let", "var", "true", "false", "null", "undefined",
    "path", "fs", "join", "resolve", "__dirname", "__filename", "process", "cwd", "URL",
}


def strip_js_comments(text: str) -> str:
    """Replace JS comments with spaces while preserving strings and line breaks."""
    out: list[str] = []
    i = 0
    n = len(text)
    while i < n:
        ch = text[i]
        nxt = text[i + 1] if i + 1 < n else ""
        if ch in ("'\''", "\"", "`"):
            quote = ch
            out.append(ch)
            i += 1
            while i < n:
                c = text[i]
                out.append(c)
                if c == "\\" and i + 1 < n:
                    i += 1
                    out.append(text[i])
                    i += 1
                    continue
                if c == quote:
                    i += 1
                    break
                i += 1
            continue
        if ch == "/" and nxt == "/":
            i += 2
            while i < n and text[i] != "\n":
                i += 1
            continue
        if ch == "/" and nxt == "*":
            i += 2
            while i + 1 < n and not (text[i] == "*" and text[i + 1] == "/"):
                if text[i] == "\n":
                    out.append("\n")
                i += 1
            i += 2
            continue
        out.append(ch)
        i += 1
    return "".join(out)


def extract_paren_arg(text: str, open_paren_idx: int) -> str:
    depth = 0
    i = open_paren_idx
    n = len(text)
    while i < n:
        ch = text[i]
        if ch in ("'\''", "\"", "`"):
            quote = ch
            i += 1
            while i < n:
                if text[i] == "\\" and i + 1 < n:
                    i += 2
                    continue
                if text[i] == quote:
                    i += 1
                    break
                i += 1
            continue
        if ch == "(":
            depth += 1
        elif ch == ")":
            depth -= 1
            if depth == 0:
                return text[open_paren_idx + 1 : i]
        i += 1
    return text[open_paren_idx + 1 :]


def split_first_arg(arg_str: str) -> str:
    depth = 0
    i = 0
    n = len(arg_str)
    while i < n:
        ch = arg_str[i]
        if ch in ("'\''", "\"", "`"):
            quote = ch
            i += 1
            while i < n:
                if arg_str[i] == "\\" and i + 1 < n:
                    i += 2
                    continue
                if arg_str[i] == quote:
                    i += 1
                    break
                i += 1
            continue
        if ch in "([{":
            depth += 1
        elif ch in ")]}":
            depth = max(0, depth - 1)
        elif ch == "," and depth == 0:
            return arg_str[:i].strip()
        i += 1
    return arg_str.strip()


def sanitize_lit(raw_lit: str) -> str:
    """Strip quotes and replace template `${...}` holes with a safe path token."""
    body = raw_lit[1:-1].strip().replace("\\", "/")
    if raw_lit.startswith("`"):
        body = INTERP_RE.sub("__var__", body)
    return body


def path_is_under_src_js(candidate: Path) -> bool:
    resolved = candidate.resolve()
    return JS_EXT_RE.search(resolved.name) is not None and SRC_ROOT in resolved.parents


def extract_candidate_idents(expr: str) -> list[str]:
    parts = [JS_STRING_LIT_RE.sub(" ", expr)]
    for m in JS_STRING_LIT_RE.finditer(expr):
        lit = m.group(0)
        if lit.startswith("`"):
            for interp in re.finditer(r"\$\{([^}]+)\}", lit):
                parts.append(interp.group(1))
    idents: list[str] = []
    for part in parts:
        for m in re.finditer(r"(?<![.\w$])([A-Za-z_$][\w$]*)\b(?!\s*[.(])", part):
            name = m.group(1)
            if name in JS_KEYWORD_SKIP or name in idents:
                continue
            idents.append(name)
    return idents


def extract_balanced_expr(text: str, start_idx: int, stop_chars: str) -> str:
    depth = 0
    i = start_idx
    n = len(text)
    while i < n:
        ch = text[i]
        if ch in ("'\''", "\"", "`"):
            quote = ch
            i += 1
            while i < n:
                if text[i] == "\\" and i + 1 < n:
                    i += 2
                    continue
                if text[i] == quote:
                    i += 1
                    break
                i += 1
            continue
        if ch in "([{":
            depth += 1
        elif ch in ")]}":
            if depth == 0 and ch in stop_chars:
                break
            depth = max(0, depth - 1)
        elif depth == 0 and ch in stop_chars:
            break
        i += 1
    return text[start_idx:i].strip()


def find_nearest_js_binding(prefix: str, ident: str) -> tuple[int, str] | None:
    esc = re.escape(ident)
    best: tuple[int, str] | None = None
    for m in re.finditer(rf"\bfor\s*\(\s*(?:const|let|var)\s+{esc}\s+of\s+", prefix):
        rhs = extract_balanced_expr(prefix, m.end(), ")")
        if best is None or m.start() > best[0]:
            best = (m.start(), rhs)
    for m in re.finditer(rf"\b(?:const|let|var)\s+{esc}\s*=\s*", prefix):
        rhs = extract_balanced_expr(prefix, m.end(), ";\n")
        if best is None or m.start() > best[0]:
            best = (m.start(), rhs)
    return best


def expand_expr_tokens(expr: str, prefix: str, limit: int, depth: int = 0) -> tuple[list[str], bool]:
    """Ordered path-segment expansion preserving template suffixes and variable-bound directories."""
    uses_dirname = "__dirname" in expr or "import.meta.url" in expr
    if depth > 4:
        return [sanitize_lit(m.group(0)) for m in JS_STRING_LIT_RE.finditer(expr)], uses_dirname

    tokens: list[str] = []
    i = 0
    n = len(expr)
    while i < n:
        ch = expr[i]
        if ch in ("'\''", "\"", "`"):
            m = JS_STRING_LIT_RE.match(expr, i)
            if m:
                lit = m.group(0)
                if lit.startswith("`"):
                    # Also expand identifiers inside `${...}` for side-effect dir signals
                    for interp in re.finditer(r"\$\{([^}]+)\}", lit):
                        sub_toks, sub_dir = expand_expr_tokens(interp.group(1), prefix, limit, depth + 1)
                        uses_dirname = uses_dirname or sub_dir
                        for st in sub_toks:
                            if SRC_SEGMENT_RE.search(st):
                                tokens.append(st)
                val = sanitize_lit(lit)
                if val:
                    tokens.append(val)
                i = m.end()
                continue
        ident_m = re.match(r"(?<![.\w$])([A-Za-z_$][\w$]*)\b(?!\s*[.(])", expr[i:])
        if ident_m:
            name = ident_m.group(1)
            if name in ("__dirname", "__filename"):
                uses_dirname = True
            elif name not in JS_KEYWORD_SKIP:
                binding = find_nearest_js_binding(prefix[:limit], name)
                if binding is not None:
                    bind_pos, rhs = binding
                    sub_toks, sub_dir = expand_expr_tokens(rhs, prefix, bind_pos, depth + 1)
                    uses_dirname = uses_dirname or sub_dir
                    tokens.extend(sub_toks)
            i += ident_m.end()
            continue
        i += 1
    return tokens, uses_dirname


def tokens_target_src_js(tokens: list[str], uses_dirname: bool, test_file: Path) -> bool:
    non_empty = [t for t in tokens if t]
    if not non_empty:
        return False

    for val in non_empty:
        if SRC_SEGMENT_RE.search(val) and JS_EXT_RE.search(val):
            return True
        if JS_EXT_RE.search(val):
            for base in (Path(".").resolve(), test_file.parent.resolve()):
                if path_is_under_src_js(base / val):
                    return True

    if len(non_empty) >= 2:
        bases = [test_file.parent.resolve(), Path(".").resolve()] if uses_dirname else [Path(".").resolve(), test_file.parent.resolve()]
        for base in bases:
            joined = Path(os.path.normpath(os.path.join(str(base), *non_empty)))
            if path_is_under_src_js(joined):
                return True
        if any(SRC_SEGMENT_RE.search(v) for v in non_empty) and any(JS_EXT_RE.search(v) for v in non_empty):
            return True

    return False


def readfilesync_targets_src_js(cleaned: str, call_start: int, arg_str: str, test_file: Path) -> bool:
    first_arg = split_first_arg(arg_str)
    prefix = cleaned[:call_start]
    tokens, uses_dirname = expand_expr_tokens(first_arg, prefix, call_start, 0)
    return tokens_target_src_js(tokens, uses_dirname, test_file)


def check_src_js_readfilesync() -> tuple[int, list[str]]:
    hits: list[str] = []
    tests_dir = Path("tests")
    if not tests_dir.exists():
        return 0, hits
    call_re = re.compile(r"\breadFileSync\s*\(")
    for path in sorted(tests_dir.rglob("*.test.js")):
        if "support" in path.parts:
            continue
        raw = path.read_text(encoding="utf-8", errors="replace")
        cleaned = strip_js_comments(raw)
        raw_lines = raw.splitlines()
        for m in call_re.finditer(cleaned):
            arg_str = extract_paren_arg(cleaned, m.end() - 1)
            if not readfilesync_targets_src_js(cleaned, m.start(), arg_str, path):
                continue
            lineno = cleaned.count("\n", 0, m.start()) + 1
            snippet = raw_lines[lineno - 1].strip() if lineno <= len(raw_lines) else ""
            hits.append(f"{path}:{lineno}: {snippet}")
    return len(hits), hits


def check_fragment_test_names() -> list[str]:
    hits: list[str] = []
    tests_dir = Path("tests")
    if not tests_dir.exists():
        return hits
    for path in sorted(tests_dir.rglob("*.test.js")):
        stem = path.name[: -len(".test.js")] if path.name.endswith(".test.js") else path.stem
        if FRAGMENT_TEST_RE.search(stem):
            hits.append(path.as_posix())
    return hits


def list_candidate_source_files() -> list[str]:
    out = subprocess.check_output(
        ["git", "ls-files", "--cached", "--others", "--exclude-standard"],
        text=True,
    )
    return sorted(set(line.strip() for line in out.splitlines() if line.strip()))


def is_test_source_file(rel: str) -> bool:
    return rel.startswith("tests/") or ".test." in rel or ".spec." in rel


def check_oversized_files() -> list[str]:
    hits: list[str] = []
    for rel in list_candidate_source_files():
        if not rel.endswith(SOURCE_CHECK_EXTS):
            continue
        p = Path(rel)
        if not p.is_file():
            continue
        with p.open("r", encoding="utf-8", errors="replace") as fp:
            line_count = sum(1 for _ in fp)
        if is_test_source_file(rel):
            ceiling = LEGACY_TEST_FILE_CEILINGS.get(rel, MAX_TEST_FILE_LINES)
            kind = "test"
        else:
            ceiling = LEGACY_PROD_FILE_CEILINGS.get(rel, MAX_PROD_FILE_LINES)
            kind = "prod"
        if line_count > ceiling:
            hits.append(f"{rel} ({kind}): {line_count} > ceiling {ceiling}")
    return hits


failures: list[str] = []

if not Path("docs/PRIVACY_POLICY.md").is_file():
    failures.append("[privacy-policy] docs/PRIVACY_POLICY.md is missing (pinned external store URL must not move)")

src_js_count, src_js_hits = check_src_js_readfilesync()
if src_js_count > MAX_SRC_JS_READFILESYNC:
    failures.append(
        f"[src-js-readFileSync] {src_js_count} > ceiling {MAX_SRC_JS_READFILESYNC} "
        "(do not scan src/**/*.js source text in tests/*.test.js; assert runtime behavior or DOM instead):\n  "
        + "\n  ".join(src_js_hits)
    )

fragment_hits = check_fragment_test_names()
if fragment_hits:
    failures.append(
        "[fragment-test-names] test filename matches banned phase/round/stage/review-regression pattern:\n  "
        + "\n  ".join(fragment_hits)
    )

oversized_hits = check_oversized_files()
if oversized_hits:
    failures.append(
        f"[oversized-files] {len(oversized_hits)} file(s) exceed line-count ceiling "
        f"(default prod <= {MAX_PROD_FILE_LINES}, test <= {MAX_TEST_FILE_LINES}):\n  "
        + "\n  ".join(oversized_hits)
    )

if failures:
    print("TEST HEALTH CHECK FAILED:", file=sys.stderr)
    for f in failures:
        print(f, file=sys.stderr)
    sys.exit(1)

print(
    f"check-test-health: OK "
    f"(src-js-readFileSync={src_js_count}/{MAX_SRC_JS_READFILESYNC}, "
    f"fragment-tests=0, "
    f"privacy-policy=present, "
    f"oversized-files=0 [prod<={MAX_PROD_FILE_LINES}, test<={MAX_TEST_FILE_LINES}])"
)
'
