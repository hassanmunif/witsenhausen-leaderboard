#!/usr/bin/env python3
"""Verify a controller submission posted in a GitHub Issue.

Used by .github/workflows/submit-issue.yml (which runs on the trusted `main`
branch so submitters can never alter the evaluator or tests).

Extracts a `witsenhausen-controller/v1` JSON object from either:
  1. a fenced JSON block or raw JSON object in the issue body, or
  2. an attached `.json` file hosted on GitHub (`github.com` / `githubusercontent.com`).

Runs the exact same acceptance checks and reference evaluator as `scripts/score_all.py`,
compares the result against `data/results.json`, and writes:
  - a Markdown verification report for the issue comment (`--comment-out`)
  - a structured metadata JSON (`--meta-out`)
  - a normalized submission JSON ready to commit into a PR (`--submission-out`, on pass)
"""

from __future__ import annotations

import argparse
from datetime import datetime, timedelta, timezone
import hashlib
import json
import math
import os
import re
import sys
import tempfile
import urllib.parse
import urllib.request
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "scripts"))

import score_all  # noqa: E402
from witsenhausen import load_submission  # noqa: E402

ALLOWED_DOWNLOAD_HOSTS = {
    "github.com",
    "raw.githubusercontent.com",
    "objects.githubusercontent.com",
    "objects-origin.githubusercontent.com",
    "release-assets.githubusercontent.com",
    "user-images.githubusercontent.com",
    "private-user-images.githubusercontent.com",
}
# GitHub user-attachments URLs 302-redirect to signed GitHub-owned S3 buckets.
ALLOWED_REDIRECT_HOST_RE = re.compile(
    r"^github-production-[a-z0-9-]+\.s3(?:\.[a-z0-9-]+)?\.amazonaws\.com$"
)
MAX_DOWNLOAD_BYTES = 20 * 1024 * 1024  # 20 MB

# Auto-merge policy (Option A): new records and ties from trusted-age accounts
# within a tight date window, with anti-spam and duplicate-controller guards.
AUTO_MERGE_VERDICTS = {"new_record", "tie"}
MIN_ACCOUNT_AGE_DAYS = 14
MAX_AUTO_MERGES_PER_DAY = 5
MAX_DATE_DRIFT_PAST_DAYS = 2
MAX_DATE_DRIFT_FUTURE_DAYS = 1
AUTO_MERGE_FIELD_LIMITS = {
    "name": 140,
    "short_name": 60,
    "method": 500,
    "ai_assistance": 400,
    "notes": 1000,
}
MAX_AUTHORS = 12
MAX_AUTHOR_LEN = 80
MAX_SOURCE_URL_LEN = 300
TRUSTED_ASSOCIATIONS = {"OWNER", "MEMBER", "COLLABORATOR"}
AUTO_MERGE_LABEL = "auto-merged"


def parse_sections(body: str) -> dict[str, str]:
    """Parse GitHub Issue Form markdown (`### Heading\\n\\ncontent`) into a dict."""
    sections: dict[str, str] = {}
    current = None
    buf: list[str] = []
    for line in body.splitlines():
        m = re.match(r"^###\s+(.+?)\s*$", line)
        if m:
            if current is not None:
                sections[current] = "\n".join(buf).strip()
            current = m.group(1).lower()
            buf = []
        elif current is not None:
            buf.append(line)
    if current is not None:
        sections[current] = "\n".join(buf).strip()
    return sections


def _try_parse_json_object(text: str) -> dict | None:
    text = text.strip()
    if not text:
        return None
    try:
        obj = json.loads(text)
        return obj if isinstance(obj, dict) else None
    except json.JSONDecodeError:
        return None


def _extract_inline_json(text: str) -> tuple[dict | None, str | None]:
    """Try fenced code blocks first, then raw `{...}` JSON."""
    for m in re.finditer(r"```(?:json)?\s*\n(.*?)```", text, re.S | re.I):
        obj = _try_parse_json_object(m.group(1))
        if obj is not None:
            return obj, None
    # Strip any trailing/leading prose around outermost braces
    first = text.find("{")
    last = text.rfind("}")
    if first != -1 and last > first:
        snippet = text[first:last + 1]
        try:
            obj = json.loads(snippet)
            if isinstance(obj, dict):
                return obj, None
        except json.JSONDecodeError as exc:
            return None, f"Found JSON-like block, but it failed to parse: {exc}"
    return None, None


def _validate_download_url(url: str, *, is_redirect: bool = False) -> str:
    parsed = urllib.parse.urlsplit(url)
    if parsed.scheme != "https":
        raise ValueError(f"Refused non-HTTPS attachment URL: {url}")
    host = (parsed.hostname or "").lower()
    allowed = host in ALLOWED_DOWNLOAD_HOSTS or (is_redirect and bool(ALLOWED_REDIRECT_HOST_RE.fullmatch(host)))
    if not allowed:
        raise ValueError(f"Refused attachment URL from untrusted host {host!r}; upload the .json file directly to the GitHub issue.")
    return url


class _SafeRedirectHandler(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        resolved = urllib.parse.urljoin(req.full_url, newurl)
        _validate_download_url(resolved, is_redirect=True)
        new_req = super().redirect_request(req, fp, code, msg, headers, resolved)
        # Never forward GitHub Authorization headers to S3 or external redirect targets.
        if new_req is not None and (urllib.parse.urlsplit(resolved).hostname or "").lower() != "github.com":
            new_req.remove_header("Authorization")
            new_req.unredirected_hdrs.pop("Authorization", None)
        return new_req


def download_github_json(url: str, token: str | None = None) -> str:
    _validate_download_url(url, is_redirect=False)
    req = urllib.request.Request(url, headers={"User-Agent": "witsenhausen-leaderboard-verifier"})
    if token and (urllib.parse.urlsplit(url).hostname or "").lower() == "github.com":
        req.add_header("Authorization", f"Bearer {token}")
    opener = urllib.request.build_opener(_SafeRedirectHandler())
    with opener.open(req, timeout=30) as resp:
        data = resp.read(MAX_DOWNLOAD_BYTES + 1)
    if len(data) > MAX_DOWNLOAD_BYTES:
        raise ValueError(f"Attached JSON exceeds maximum allowed size ({MAX_DOWNLOAD_BYTES // (1024 * 1024)} MB).")
    return data.decode("utf-8")


def _find_attachment_urls(text: str) -> list[str]:
    urls = []
    # Markdown links [name.json](https://...) or bare https://github.com/user-attachments/files/...
    for m in re.finditer(r"https://[^\s)\]>\"']+", text):
        u = m.group(0).rstrip(".,;:")
        if "user-attachments/files/" in u or u.lower().endswith(".json"):
            if u not in urls:
                urls.append(u)
    return urls


def extract_submission_json(
    body: str,
    token: str | None = None,
    comment_body: str = "",
) -> tuple[dict | None, list[str]]:
    """Extract the controller submission dict from a /verify comment, the issue body, or an attached `.json` file.

    Checks any JSON or attachment inside `comment_body` first, then the `Controller JSON`
    form section, before falling back to the full issue body.
    """
    sections = parse_sections(body)
    candidates = ([comment_body] if comment_body.strip() else []) + [sections[k] for k in sections if "json" in k] + [body]

    parse_errors: list[str] = []
    seen_urls: set[str] = set()
    for chunk in candidates:
        obj, err = _extract_inline_json(chunk)
        if obj is not None:
            return obj, []
        if err and err not in parse_errors:
            parse_errors.append(err)

        for url in _find_attachment_urls(chunk):
            if url in seen_urls:
                continue
            seen_urls.add(url)
            try:
                raw = download_github_json(url, token=token)
            except Exception as exc:  # noqa: BLE001
                parse_errors.append(f"Could not download attachment {url}: {exc}")
                continue
            obj = _try_parse_json_object(raw)
            if obj is not None:
                return obj, []
            parse_errors.append(f"Attached file {url} is not a valid JSON object.")

    if not parse_errors:
        parse_errors.append(
            "No controller JSON was found in the issue. Paste a `witsenhausen-controller/v1` JSON object "
            "or drag-and-drop a `.json` file into the **Controller JSON** box."
        )
    return None, parse_errors


def sanitize_slug(raw: str | None, fallback_name: str, issue_number: int | None, setting_dir: Path) -> str:
    base = (raw or "").strip()
    if base.lower() in ("", "_no response_"):
        base = fallback_name
    slug = re.sub(r"[^a-z0-9]+", "-", base.lower()).strip("-")[:48].rstrip("-") or "submission"
    candidate = slug
    if (setting_dir / f"{candidate}.json").exists():
        suffix = f"-issue{issue_number}" if issue_number else "-new"
        stem = slug[:48 - len(suffix)].rstrip("-") or "submission"
        candidate = f"{stem}{suffix}"
        n = 2
        while (setting_dir / f"{candidate}.json").exists():
            extra = f"-{n}"
            stem = slug[:48 - len(suffix) - len(extra)].rstrip("-") or "submission"
            candidate = f"{stem}{suffix}{extra}"
            n += 1
    return candidate


def match_setting(sub: dict, sections: dict[str, str], settings: list[dict]) -> tuple[dict | None, list[str]]:
    problems = []
    sub_setting = sub.get("setting")
    matched = None
    if isinstance(sub_setting, dict) and isinstance(sub_setting.get("k"), (int, float)) and isinstance(sub_setting.get("sigma"), (int, float)):
        for s in settings:
            if math.isclose(float(sub_setting["k"]), s["k"]) and math.isclose(float(sub_setting["sigma"]), s["sigma"]):
                matched = s
                break
    if matched is None:
        valid = ", ".join(f"`{s['id']}` (k={s['k']}, sigma={s['sigma']})" for s in settings)
        problems.append(f"`setting` {sub_setting!r} does not match any leaderboard setting ({valid}).")
        return None, problems

    # Cross-check against the optional Issue Form setting field if provided
    form_setting = (sections.get("setting") or sections.get("setting (optional)") or "").strip()
    if form_setting and form_setting.lower() != "_no response_":
        form_id = form_setting.split()[0]
        if any(s["id"] == form_id for s in settings) and form_id != matched["id"]:
            problems.append(
                f"Issue form selected `{form_id}`, but the JSON `setting` matches `{matched['id']}` "
                f"(k={matched['k']}, sigma={matched['sigma']}). Please make them match."
            )
    return matched, problems


def fresh_setting_results(setting: dict, results_doc: dict, root: Path = ROOT) -> dict:
    """Return a copy of ``results_doc`` whose entries for ``setting`` reflect all files on disk.

    Reuses cached entries from ``data/results.json`` when the file SHA-256 and evaluator
    version match, and scores any newly merged or updated files under
    ``submissions/<setting_id>/`` on the fly so 1-file PR merges never leave the bot stale.
    """
    setting_id = setting["id"]
    tol = results_doc["record_rule"]["tolerance"]
    st = next((s for s in results_doc["settings"] if s["id"] == setting_id), None)
    if st is None:
        return results_doc
    sub_dir = root / "submissions" / setting_id
    if not sub_dir.is_dir():
        return results_doc

    cached = {
        (e["id"], e.get("sha256")): e
        for e in st.get("entries", [])
        if e.get("result", {}).get("evaluator_version") == score_all.EVALUATOR_VERSION
    }
    disk_files = sorted(sub_dir.glob("*.json"))
    changed = {p.stem for p in disk_files} != {e["id"] for e in st.get("entries", [])}
    fresh_entries = []
    for p in disk_files:
        digest = hashlib.sha256(p.read_bytes()).hexdigest()
        hit = cached.get((p.stem, digest))
        if hit is not None:
            fresh_entries.append(dict(hit))
        else:
            changed = True
            _, scored, problems = score_all.score_file(p, setting)
            if not problems and scored is not None:
                fresh_entries.append(scored)

    if not changed:
        return results_doc

    record, history = score_all.assign_records(fresh_entries, tol)
    fresh_entries = score_all.ranked(fresh_entries, tol)
    new_st = dict(st)
    new_st["entries"] = fresh_entries
    new_st["record_id"] = record["id"] if record else None
    new_st["record_history"] = history
    new_doc = dict(results_doc)
    new_doc["settings"] = [new_st if s["id"] == setting_id else s for s in results_doc["settings"]]
    return new_doc


def compare_with_standing(entry: dict, setting_id: str, results_doc: dict) -> dict:
    """Compare a newly verified entry with the standing leaderboard for its setting."""
    tol = results_doc["record_rule"]["tolerance"]
    st = next((s for s in results_doc["settings"] if s["id"] == setting_id), None)
    if st is None:
        return {"standing_cost": None, "standing_err": None, "delta": None, "verdict": "verified", "prospective_rank": 1}
    rec = next((e for e in st["entries"] if e["id"] == st["record_id"]), None)
    cost = entry["result"]["cost"]
    err = entry["result"]["error_estimate"]
    better_count = sum(1 for e in st["entries"] if e["result"]["cost"] < cost - (tol + err + e["result"]["error_estimate"]))
    rank = better_count + 1
    if rec is None:
        return {"standing_cost": None, "standing_err": None, "delta": None, "verdict": "new_record", "prospective_rank": 1}
    rec_cost = rec["result"]["cost"]
    rec_err = rec["result"]["error_estimate"]
    delta = cost - rec_cost
    margin = tol + err + rec_err
    if cost < rec_cost - margin:
        verdict = "new_record"
    elif abs(delta) <= margin:
        verdict = "tie"
    else:
        verdict = "verified"
    return {
        "standing_cost": rec_cost,
        "standing_err": rec_err,
        "standing_id": rec["id"],
        "delta": delta,
        "verdict": verdict,
        "prospective_rank": rank,
        "lower_bound": st["lower_bounds"]["best_value"],
    }


def _parse_iso_utc(ts: str) -> datetime:
    if ts.endswith("Z"):
        ts = ts[:-1] + "+00:00"
    dt = datetime.fromisoformat(ts)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _github_api_json(path: str, token: str | None = None):
    url = f"https://api.github.com{path}"
    headers = {
        "Accept": "application/vnd.github+json",
        "User-Agent": "witsenhausen-leaderboard-verifier",
    }
    if token:
        headers["Authorization"] = f"Bearer {token}"
    req = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(req, timeout=20) as resp:
        return json.loads(resp.read().decode("utf-8"))


def fetch_github_account_age_days(
    login: str,
    token: str | None = None,
    now: datetime | None = None,
) -> float:
    """Return the GitHub account age in days for ``login``."""
    data = _github_api_json(f"/users/{urllib.parse.quote(login, safe='')}", token=token)
    created = _parse_iso_utc(data["created_at"])
    ref = now or datetime.now(timezone.utc)
    return (ref - created).total_seconds() / 86400.0


def fetch_recent_auto_merges(
    repo: str,
    login: str,
    token: str | None = None,
    now: datetime | None = None,
) -> int:
    """Count PRs auto-merged in the last 24 hours on behalf of ``login``."""
    ref = now or datetime.now(timezone.utc)
    cutoff = ref - timedelta(hours=24)
    marker = f"(submitted by @{login})".lower()
    pulls = _github_api_json(
        f"/repos/{repo}/pulls?state=closed&sort=updated&direction=desc&per_page=50",
        token=token,
    )
    count = 0
    for pr in pulls:
        merged_at = pr.get("merged_at")
        if not merged_at:
            continue
        if _parse_iso_utc(merged_at) < cutoff:
            continue
        labels = {lbl.get("name", "") for lbl in pr.get("labels", [])}
        body = (pr.get("body") or "").lower()
        if AUTO_MERGE_LABEL in labels and marker in body:
            count += 1
    return count


def find_duplicate_controller(submitted_f, setting_dir: Path) -> str | None:
    """Return the filename of an existing submission in ``setting_dir`` with the
    same piecewise-affine controller, or ``None`` if no duplicate is found."""
    if not setting_dir.is_dir():
        return None
    for existing_path in sorted(setting_dir.glob("*.json")):
        try:
            _, existing_f = load_submission(existing_path)
        except Exception:  # noqa: BLE001
            continue
        if existing_f.n_pieces != submitted_f.n_pieces:
            continue
        if (
            np.allclose(submitted_f.breakpoints, existing_f.breakpoints, rtol=0.0, atol=1e-12)
            and np.allclose(submitted_f.intercepts, existing_f.intercepts, rtol=0.0, atol=1e-12)
            and np.allclose(submitted_f.slopes, existing_f.slopes, rtol=0.0, atol=1e-12)
        ):
            return existing_path.name
    return None


def check_auto_merge_eligibility(
    sub: dict,
    submitted_f,
    setting: dict,
    slug: str,
    target_rel: str,
    cmp: dict,
    *,
    root: Path = ROOT,
    issue_author: str = "",
    author_association: str = "",
    repo: str = "",
    token: str | None = None,
    now: datetime | None = None,
    account_age_days: float | None = None,
    recent_auto_merges: int | None = None,
) -> tuple[bool, list[str]]:
    """Decide whether a verified issue submission is eligible for Option A auto-merge.

    Only new records and ties pass; additional guardrails block backdated ties,
    duplicate copy-paste controllers, oversized metadata, spoofed local source URLs,
    brand-new accounts, and per-user daily floods. Any failure falls back safely to
    leaving the PR open for maintainer review.
    """
    reasons: list[str] = []
    ref_now = now or datetime.now(timezone.utc)
    today = ref_now.date()

    # 1. Option A record/tie gate
    if cmp.get("verdict") not in AUTO_MERGE_VERDICTS:
        reasons.append("does not beat or tie the standing verified record (only new records and ties auto-merge)")

    # 2. Prevent backdated ties and paper ports from auto-merging
    try:
        sub_date = datetime.strptime(str(sub.get("date", "")), "%Y-%m-%d").date()
        earliest = today - timedelta(days=MAX_DATE_DRIFT_PAST_DAYS)
        latest = today + timedelta(days=MAX_DATE_DRIFT_FUTURE_DAYS)
        if sub_date < earliest or sub_date > latest:
            reasons.append(
                f"date {sub.get('date')!r} is outside the auto-merge window "
                f"(must be within {MAX_DATE_DRIFT_PAST_DAYS} days of today UTC to prevent backdated ties)"
            )
    except ValueError:
        reasons.append("invalid date format")

    if sub.get("ported_by") is not None or sub.get("verified_on") is not None:
        reasons.append("paper reproductions with ported_by or verified_on require maintainer review")

    # 3. Target path safety and no-overwrite check
    expected_rel = f"submissions/{setting['id']}/{slug}.json"
    if target_rel != expected_rel or not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,47}", slug):
        reasons.append("unexpected target path or slug")
    elif (root / target_rel).exists():
        reasons.append(f"target file {target_rel} already exists")

    # 4. Metadata length caps and source URL hygiene
    for field, limit in AUTO_MERGE_FIELD_LIMITS.items():
        val = sub.get(field)
        if isinstance(val, str) and len(val) > limit:
            reasons.append(f"{field} exceeds auto-merge length limit ({limit} chars)")

    authors = sub.get("authors") or []
    if len(authors) > MAX_AUTHORS or any(len(str(a)) > MAX_AUTHOR_LEN for a in authors):
        reasons.append(f"authors exceed auto-merge limit (max {MAX_AUTHORS} authors, {MAX_AUTHOR_LEN} chars each)")

    source = sub.get("source")
    if source is not None and source != {}:
        if not isinstance(source, dict):
            reasons.append("source must be an object")
        else:
            src_url = source.get("url")
            if src_url is not None and src_url != "":
                if not (isinstance(src_url, str) and src_url.startswith("https://") and len(src_url) <= MAX_SOURCE_URL_LEN):
                    reasons.append("source.url must be an https:// URL (<= 300 chars) for auto-merge")

    # 5. Block copy-paste duplicate controllers (prevents tie farming)
    if submitted_f is not None:
        dup = find_duplicate_controller(submitted_f, root / "submissions" / setting["id"])
        if dup is not None:
            reasons.append(f"controller matches existing submission `{dup}`")

    # 6. Anti-spam GitHub account age & daily rate limit (skip API lookups if already ineligible)
    if not reasons and author_association.upper() not in TRUSTED_ASSOCIATIONS:
        if not issue_author:
            reasons.append("missing GitHub submitter login")
        else:
            age = account_age_days
            recent = recent_auto_merges
            if age is None or recent is None:
                if not repo:
                    reasons.append("GitHub account verification unavailable")
                else:
                    try:
                        if age is None:
                            age = fetch_github_account_age_days(issue_author, token=token, now=ref_now)
                        if recent is None:
                            recent = fetch_recent_auto_merges(repo, issue_author, token=token, now=ref_now)
                    except Exception:  # noqa: BLE001
                        reasons.append("could not verify GitHub account age or rate limit")
                        age = None
                        recent = None
            if age is not None and age < MIN_ACCOUNT_AGE_DAYS:
                reasons.append(f"GitHub account @{issue_author} is newer than {MIN_ACCOUNT_AGE_DAYS} days")
            if recent is not None and recent >= MAX_AUTO_MERGES_PER_DAY:
                reasons.append(f"@{issue_author} reached the daily auto-merge limit ({MAX_AUTO_MERGES_PER_DAY}/24h)")

    return (len(reasons) == 0), reasons


def format_failure_comment(errors: list[str]) -> str:
    bullets = "\n".join(f"- {e}" for e in errors)
    return (
        "### Verification failed\n\n"
        "The automatic verifier could not accept this submission:\n\n"
        f"{bullets}\n\n"
        "Edit the issue to fix the problems above (or comment `/verify` to re-run the check). "
        "You can also validate and preview your JSON locally on the "
        "[Contribute page](https://witsenhausen.org/contribute.html#submit).\n"
    )


def format_success_comment(
    entry: dict,
    setting: dict,
    cmp: dict,
    target_rel: str,
    *,
    auto_merge: bool = False,
    auto_merge_reasons: list[str] | None = None,
) -> str:
    r = entry["result"]
    verdict_label = {
        "new_record": "**New verified record**",
        "tie": "**Ties the standing verified record**",
        "verified": f"**Verified** (prospective verified rank #{cmp['prospective_rank']})",
    }[cmp["verdict"]]

    delta_str = "-"
    standing_str = "none yet"
    if cmp["standing_cost"] is not None:
        standing_str = f"`{cmp['standing_cost']:.14f}` (`{cmp['standing_id']}`)"
        sign = "+" if cmp["delta"] >= 0 else ""
        delta_str = f"`{sign}{cmp['delta']:.12e}`"

    lines = [
        f"### Verification passed: {verdict_label}",
        "",
        "| Field | Value |",
        "|---|---|",
        f"| Setting | `{setting['id']}` ($k = {setting['k']}$, $\\sigma = {setting['sigma']}$) |",
        f"| Verified cost $J(f)$ | **`{r['cost']:.14f}`** |",
        f"| Error estimate | `± {r['error_estimate']:.2e}` |",
        f"| First-stage cost $k^2 \\mathbb{{E}}[u_1^2]$ | `{r['stage1']:.14f}` |",
        f"| Estimation error $\\mathbb{{E}}[x_2^2]$ | `{r['mmse']:.14f}` |",
        f"| Pieces / quadrature nodes | `{r['n_pieces']:,}` / `{r['n_nodes']:,}` ({entry['eval_seconds']} s) |",
        f"| Standing verified record | {standing_str} |",
        f"| Delta vs. standing record | {delta_str} |",
        f"| Proposed file | `{target_rel}` |",
        f"| SHA-256 | `{entry['sha256'][:20]}…` |",
        f"| Evaluator | `v{r['evaluator_version']}` |",
        "",
    ]
    if entry.get("ai_assistance"):
        lines.append(f"**AI assistance declared:** {entry['ai_assistance']}\n")
    if auto_merge:
        lines.append(
            "This submission qualifies for **automatic merge** (new record or tie passing all automated checks). "
            "A pull request will be opened, checked against the full test and site build suite, and merged automatically."
        )
    else:
        lines.append(
            "A pull request adding this controller file will be opened automatically for maintainer review. "
            "Once merged, the leaderboard rebuilds automatically."
        )
        if auto_merge_reasons:
            lines.append(f"\n*Queued for maintainer review:* {'; '.join(auto_merge_reasons)}.")
    return "\n".join(lines) + "\n"


def verify_issue_body(
    body: str,
    issue_number: int | None = None,
    issue_author: str = "",
    token: str | None = None,
    root: Path = ROOT,
    comment_body: str = "",
    *,
    author_association: str = "",
    repo: str = "",
    now: datetime | None = None,
    account_age_days: float | None = None,
    recent_auto_merges: int | None = None,
) -> tuple[dict, str, str | None]:
    """Run end-to-end verification on an issue body (and optional `/verify` comment).

    Returns ``(meta, comment_markdown, normalized_json_or_none)``.
    """
    settings_doc = score_all.load_json(root / "data" / "settings.json")
    results_doc = score_all.load_json(root / "data" / "results.json")
    sections = parse_sections(body)

    sub, extract_errors = extract_submission_json(body, token=token, comment_body=comment_body)
    if sub is None:
        meta = {"valid": False, "auto_merge": False, "auto_merge_reasons": [], "errors": extract_errors}
        return meta, format_failure_comment(extract_errors), None

    setting, setting_errors = match_setting(sub, sections, settings_doc["settings"])
    if setting is None or setting_errors:
        meta = {"valid": False, "auto_merge": False, "auto_merge_reasons": [], "errors": setting_errors}
        return meta, format_failure_comment(setting_errors), None

    normalized = json.dumps(sub, indent=1, ensure_ascii=False) + "\n"
    fallback_slug = str(sub.get("short_name") or sub.get("name") or "")
    slug = sanitize_slug(sections.get("filename slug (optional)"), fallback_slug, issue_number, root / "submissions" / setting["id"])
    target_rel = f"submissions/{setting['id']}/{slug}.json"

    submitted_f = None
    with tempfile.TemporaryDirectory(prefix="wl-issue-") as tmp:
        tmp_path = Path(tmp) / f"{slug}.json"
        tmp_path.write_text(normalized, encoding="utf-8")
        try:
            _, submitted_f = load_submission(tmp_path)
            _, entry, problems = score_all.score_file(tmp_path, setting)
        except Exception as exc:  # noqa: BLE001
            problems = [str(exc)]
            entry = None

    if problems or entry is None:
        meta = {"valid": False, "auto_merge": False, "auto_merge_reasons": [], "errors": problems}
        return meta, format_failure_comment(problems), None

    fresh_doc = fresh_setting_results(setting, results_doc, root=root)
    cmp = compare_with_standing(entry, setting["id"], fresh_doc)
    auto_merge, auto_merge_reasons = check_auto_merge_eligibility(
        sub,
        submitted_f,
        setting,
        slug,
        target_rel,
        cmp,
        root=root,
        issue_author=issue_author,
        author_association=author_association,
        repo=repo,
        token=token,
        now=now,
        account_age_days=account_age_days,
        recent_auto_merges=recent_auto_merges,
    )
    comment = format_success_comment(
        entry,
        setting,
        cmp,
        target_rel,
        auto_merge=auto_merge,
        auto_merge_reasons=auto_merge_reasons,
    )
    r = entry["result"]
    verdict_tag = {"new_record": "NEW RECORD", "tie": "TIE", "verified": "VERIFIED"}[cmp["verdict"]]
    pr_title = f"Submission ({setting['id']}): {entry['name']} [{r['cost']:.13f}]"
    pr_body = (
        f"Automated pull request from issue #{issue_number} (submitted by @{issue_author}).\n\n"
        if issue_number else "Automated pull request from issue submission.\n\n"
    ) + (
        f"- **Verdict:** {verdict_tag}\n"
        f"- **Setting:** `{setting['id']}` (k = {setting['k']}, sigma = {setting['sigma']})\n"
        f"- **Verified cost:** `{r['cost']:.14f} ± {r['error_estimate']:.2e}`\n"
        f"- **File:** `{target_rel}`\n"
        f"- **Auto-merge eligible:** {'yes' if auto_merge else 'no'}\n"
        + (f"- **AI assistance:** {entry['ai_assistance']}\n" if entry.get("ai_assistance") else "")
        + (f"\nCloses #{issue_number}\n" if issue_number else "")
    )

    meta = {
        "valid": True,
        "setting_id": setting["id"],
        "slug": slug,
        "target_path": target_rel,
        "cost": r["cost"],
        "error_estimate": r["error_estimate"],
        "verdict": cmp["verdict"],
        "prospective_rank": cmp["prospective_rank"],
        "auto_merge": auto_merge,
        "auto_merge_reasons": auto_merge_reasons,
        "pr_title": pr_title,
        "pr_body": pr_body,
        "errors": [],
    }
    return meta, comment, normalized


def main(argv=None):
    ap = argparse.ArgumentParser(description="Verify a controller submission from a GitHub Issue body.")
    ap.add_argument("--body-file", type=Path, help="Read issue body from file (default: ISSUE_BODY env var)")
    ap.add_argument("--issue-number", type=int, default=int(os.environ.get("ISSUE_NUMBER") or 0) or None)
    ap.add_argument("--issue-author", default=os.environ.get("ISSUE_AUTHOR", ""))
    ap.add_argument("--author-association", default=os.environ.get("ISSUE_AUTHOR_ASSOCIATION", ""))
    ap.add_argument("--repo", default=os.environ.get("GITHUB_REPOSITORY", ""))
    ap.add_argument("--comment-out", type=Path, required=True, help="Write Markdown comment here")
    ap.add_argument("--meta-out", type=Path, required=True, help="Write verification metadata JSON here")
    ap.add_argument("--submission-out", type=Path, required=True, help="Write normalized submission JSON here when valid")
    args = ap.parse_args(argv)

    body = args.body_file.read_text(encoding="utf-8") if args.body_file else os.environ.get("ISSUE_BODY", "")
    comment_body = os.environ.get("COMMENT_BODY", "")
    token = os.environ.get("GITHUB_TOKEN") or None
    meta, comment, normalized = verify_issue_body(
        body=body,
        issue_number=args.issue_number,
        issue_author=args.issue_author,
        token=token,
        comment_body=comment_body,
        author_association=args.author_association,
        repo=args.repo,
    )
    args.comment_out.write_text(comment, encoding="utf-8")
    args.meta_out.write_text(json.dumps(meta, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    if normalized is not None:
        args.submission_out.write_text(normalized, encoding="utf-8")
    print(
        f"valid={meta['valid']} verdict={meta.get('verdict')} "
        f"auto_merge={meta.get('auto_merge')} target={meta.get('target_path')}"
    )


if __name__ == "__main__":
    main()
