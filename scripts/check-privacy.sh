#!/usr/bin/env bash
set -euo pipefail

# Scans:
# 1. All tracked Git index blobs (via `git ls-files --stage -z` + `git cat-file blob <sha>`),
#    plus modified working-tree versions, so staged secrets cannot hide behind local edits.
# 2. All untracked non-ignored files in the working tree.
# Public repository/bundle identifiers (dreaifekks/upwork-enhancer,
# io.github.dreaifekks.UpworkEnhancer, dreaife.tokyo) are permitted by design.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

python3 -c '
import hashlib
import re
import subprocess
import sys
from pathlib import Path

RE_TAILSCALE_IP = re.compile(r"\b100\.(?:6[4-9]|[7-9]\d|1[0-1]\d|12[0-7])\.\d{1,3}\.\d{1,3}\b")
RE_TS_NET = re.compile(r"\b[a-zA-Z0-9._-]+\." + r"ts\.net\b", re.IGNORECASE)
RE_EMAIL = re.compile(r"\b[a-zA-Z0-9._%+-]+@([a-zA-Z0-9.-]+\.[a-zA-Z]{2,})\b")
RE_HOME_PATH = re.compile(r"/(?:" + "home" + "|" + "Users" + r")/([a-zA-Z0-9._-]+)")
RE_PRIVATE_KEY = re.compile("BEGIN " + r"(?:[A-Z0-9]+ )*PRIVATE " + "KEY")
RE_API_KEY = re.compile(
    r"\b(?:"
    + "sk" + r"-(?:proj-|live-|test-)?[A-Za-z0-9_-]{20,}|"
    + "sk" + r"-ant-[A-Za-z0-9_-]{20,}|"
    + "gh[pousr]" + r"_[A-Za-z0-9]{24,}|"
    + "github_pat" + r"_[A-Za-z0-9_]{24,}|"
    + "AIza" + r"[0-9A-Za-z_-]{32,}"
    + r")\b"
)
RE_UPPER_10 = re.compile(r"\b[A-Z0-9]{10}\b")
RE_TEAM_CTX = re.compile(
    r"[\"`'\'']?(?:DEVELOPMENT_TEAM|SAFARI_DEVELOPMENT_TEAM|developmentTeam|team(?:\s+id)?)[\"`'\'']?\s*[:=]\s*[\"`'\'']?([A-Z0-9]{10})\b"
)

# SHA-256 fingerprint of retired hardcoded Apple Team ID (zero recoverable plaintext in public repo).
BLOCKED_TEAM_SHA256 = {"d315061911fff02bff34afc80e5f9161c9ac50de9cae50de9cae5c07c399db777077bcb9", "d315061911fff02bff34afc80e5f9161c9ac50de9cae5c07c399db777077bcb9"}
ALLOWED_TEAM_PLACEHOLDERS = {"YOURTEAMID", "TEAMID1234", "0000000000", "XXXXXXXXXX"}

ALLOWED_EMAIL_DOMAINS = {
    "example.com",
    "example.org",
    "example.net",
    "localhost",
    "users.noreply.github.com",
    "dreaife.tokyo",
}
ALLOWED_HOME_USERS = {"example", "user", "dev", "runner", "alice", "bob", "you"}

def is_allowed_ts_net(domain: str) -> bool:
    d = domain.lower()
    suffix = "example." + "ts.net"
    return d == suffix or d.endswith("." + suffix)

def redact(secret: str) -> str:
    if len(secret) <= 8:
        return "<redacted>"
    return f"{secret[:4]}...<redacted>"

def scan_bytes(label: str, raw: bytes, violations: list[str]) -> bool:
    if b"\x00" in raw:
        return False
    text = raw.decode("utf-8", errors="replace")
    for lineno, line in enumerate(text.splitlines(), 1):
        for m in RE_TAILSCALE_IP.finditer(line):
            violations.append(f"[tailscale-ip] {label}:{lineno}: {m.group(0)}")
        for m in RE_TS_NET.finditer(line):
            val = m.group(0)
            if not is_allowed_ts_net(val):
                violations.append(f"[ts-net-domain] {label}:{lineno}: {val}")
        for m in RE_EMAIL.finditer(line):
            domain = m.group(1).lower()
            if domain not in ALLOWED_EMAIL_DOMAINS:
                violations.append(f"[personal-email] {label}:{lineno}: {redact(m.group(0))}")
        for m in RE_HOME_PATH.finditer(line):
            user = m.group(1)
            if user not in ALLOWED_HOME_USERS:
                violations.append(f"[personal-home-path] {label}:{lineno}: {m.group(0)}")
        for m in RE_PRIVATE_KEY.finditer(line):
            violations.append(f"[private-key] {label}:{lineno}: {m.group(0)}")
        for m in RE_API_KEY.finditer(line):
            val = m.group(0)
            if "example" not in val.lower() and "placeholder" not in val.lower():
                violations.append(f"[api-credential] {label}:{lineno}: {redact(val)}")
        for m in RE_UPPER_10.finditer(line):
            token = m.group(0)
            digest = hashlib.sha256(token.encode("ascii")).hexdigest()
            if digest in BLOCKED_TEAM_SHA256:
                violations.append(f"[apple-team-id] {label}:{lineno}: blocked Apple Team ID fingerprint (use YOUR_TEAM_ID)")
        for m in RE_TEAM_CTX.finditer(line):
            token = m.group(1)
            if token not in ALLOWED_TEAM_PLACEHOLDERS:
                violations.append(f"[apple-team-id] {label}:{lineno}: concrete 10-char Team ID assigned (use YOUR_TEAM_ID)")
    return True

violations: list[str] = []
scanned = 0

stage_res = subprocess.run(["git", "ls-files", "--stage", "-z"], stdout=subprocess.PIPE, check=True)
tracked_paths: set[str] = set()
for entry in stage_res.stdout.split(b"\x00"):
    if not entry:
        continue
    meta, _, path_bytes = entry.partition(b"\t")
    parts = meta.decode("ascii").split()
    if len(parts) < 2:
        continue
    mode, blob_sha = parts[0], parts[1]
    if mode == "160000":
        continue
    rel = path_bytes.decode("utf-8", errors="surrogateescape")
    tracked_paths.add(rel)
    blob = subprocess.run(["git", "cat-file", "blob", blob_sha], stdout=subprocess.PIPE, check=True).stdout
    if scan_bytes(f"index:{rel}", blob, violations):
        scanned += 1
    p = Path(rel)
    if p.is_file():
        wt_raw = p.read_bytes()
        if wt_raw != blob:
            scan_bytes(f"worktree:{rel}", wt_raw, violations)

untracked_res = subprocess.run(
    ["git", "ls-files", "-z", "--others", "--exclude-standard"],
    stdout=subprocess.PIPE,
    check=True,
)
for entry in untracked_res.stdout.split(b"\x00"):
    if not entry:
        continue
    rel = entry.decode("utf-8", errors="surrogateescape")
    if rel in tracked_paths:
        continue
    p = Path(rel)
    if not p.is_file():
        continue
    if scan_bytes(f"untracked:{rel}", p.read_bytes(), violations):
        scanned += 1

if violations:
    print("PRIVACY CHECK FAILED:", file=sys.stderr)
    for v in violations:
        print(" ", v, file=sys.stderr)
    sys.exit(1)

print(f"check-privacy: OK ({scanned} index/untracked files scanned)")
'
