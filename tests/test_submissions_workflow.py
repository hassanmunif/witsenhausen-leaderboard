"""Tests for issue-based submission verification, hardened metadata checks,
PR summaries, and machine-readable agent discovery outputs."""

from __future__ import annotations

from datetime import datetime, timezone
import json
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "scripts"))

import build_site  # noqa: E402
import pr_summary  # noqa: E402
import score_all  # noqa: E402
import verify_issue  # noqa: E402


BENCHMARK = {"id": "k0.20_s5", "k": 0.2, "sigma": 5.0}


def sample_sub(**overrides):
    sub = {
        "schema": "witsenhausen-controller/v1",
        "name": "Test linear controller",
        "authors": ["Test Author"],
        "date": "2026-11-17",
        "setting": {"k": 0.2, "sigma": 5.0},
        "method": "Unit test linear baseline.",
        "controller": {"type": "linear", "gain": 0.96},
    }
    sub.update(overrides)
    return sub


# --------------------------------------------------------- hardened metadata
@pytest.mark.parametrize("extra, substr", [
    (dict(date="2026-02-31"), "not a valid calendar date"),
    (dict(date="2099-01-01"), "future"),
    (dict(verified_on="2099-01-01"), "future"),
    (dict(method="Cost $J(f) has unmatched dollar"), "odd number of '$'"),
])
def test_hardened_metadata_rejects_bad_dates_and_latex(tmp_path, extra, substr):
    path = tmp_path / "bad.json"
    path.write_text(json.dumps(sample_sub(**extra)), encoding="utf-8")
    _, entry, problems = score_all.score_file(path, BENCHMARK)
    assert entry is None and any(substr in p for p in problems)


def test_empty_author_entry_is_rejected(tmp_path):
    path = tmp_path / "bad-author.json"
    path.write_text(json.dumps(sample_sub(authors=["Valid", "  "])), encoding="utf-8")
    with pytest.raises(ValueError, match="authors must be a non-empty list of non-empty strings"):
        score_all.score_file(path, BENCHMARK)


# ------------------------------------------------------- issue verification
def test_verify_issue_scores_fenced_json_and_builds_report():
    sub = sample_sub(ai_assistance="Test Model wrote the parameters.")
    body = (
        "### Setting\n\n"
        "k0.20_s5 (Benchmark: k = 0.2, sigma = 5)\n\n"
        "### Filename slug (optional)\n\n"
        "my-test-linear\n\n"
        "### Controller JSON\n\n"
        "```json\n"
        + json.dumps(sub, indent=2)
        + "\n```\n"
    )
    meta, comment, normalized = verify_issue.verify_issue_body(body, issue_number=42, issue_author="tester")
    assert meta["valid"] is True
    assert meta["setting_id"] == "k0.20_s5"
    assert meta["target_path"] == "submissions/k0.20_s5/my-test-linear.json"
    assert meta["verdict"] == "verified"
    assert abs(meta["cost"] - 0.96) < 1e-4
    assert "Verification passed" in comment
    assert "AI assistance declared:" in comment
    assert normalized is not None and json.loads(normalized)["name"] == sub["name"]


def test_verify_issue_scores_raw_json_without_fences():
    sub = sample_sub()
    body = "### Controller JSON\n\n" + json.dumps(sub)
    meta, comment, _ = verify_issue.verify_issue_body(body, issue_number=7, issue_author="tester")
    assert meta["valid"] is True
    assert meta["setting_id"] == "k0.20_s5"
    assert "Verification passed" in comment


def test_verify_issue_rejects_setting_mismatch():
    sub = sample_sub(setting={"k": 0.2, "sigma": 5.0})
    body = (
        "### Setting\n\n"
        "k0.10_s5 (k = 0.1, sigma = 5)\n\n"
        "### Controller JSON\n\n"
        + json.dumps(sub)
    )
    meta, comment, normalized = verify_issue.verify_issue_body(body, issue_number=8)
    assert meta["valid"] is False
    assert normalized is None
    assert any("k0.10_s5" in e and "k0.20_s5" in e for e in meta["errors"])
    assert "Verification failed" in comment


def test_verify_issue_rejects_untrusted_attachment_host():
    body = "### Controller JSON\n\n[ctrl.json](https://evil.example.com/ctrl.json)"
    meta, comment, normalized = verify_issue.verify_issue_body(body, issue_number=9)
    assert meta["valid"] is False
    assert normalized is None
    assert any("untrusted host" in e for e in meta["errors"])


def test_attachment_redirect_allowlist():
    s3_url = "https://github-production-repository-file-5c1aeb.s3.amazonaws.com/12345/ctrl.json"
    # Direct S3 URLs are refused as initial links, but allowed on 302 redirect from GitHub
    with pytest.raises(ValueError, match="untrusted host"):
        verify_issue._validate_download_url(s3_url, is_redirect=False)
    assert verify_issue._validate_download_url(s3_url, is_redirect=True) == s3_url
    with pytest.raises(ValueError, match="untrusted host"):
        verify_issue._validate_download_url("https://evil.s3.amazonaws.com/ctrl.json", is_redirect=True)


def test_extract_prefers_controller_section_attachment_over_notes_json():
    expected = sample_sub(name="From attachment")
    orig = verify_issue.download_github_json
    try:
        verify_issue.download_github_json = lambda url, token=None: json.dumps(expected)
        body = (
            "### Controller JSON\n\n"
            "[ctrl.json](https://github.com/user-attachments/files/12345/ctrl.json)\n\n"
            "### Additional context (optional)\n\n"
            'Metadata note: {"not": "the submission"}\n'
        )
        obj, errs = verify_issue.extract_submission_json(body)
        assert errs == [] and obj == expected
    finally:
        verify_issue.download_github_json = orig


def test_verify_issue_accepts_attachment_in_verify_comment():
    expected = sample_sub(name="From verify comment")
    orig = verify_issue.download_github_json
    try:
        verify_issue.download_github_json = lambda url, token=None: json.dumps(expected)
        issue_body = (
            "### Setting\n\n"
            "k0.20_s5 (Benchmark: k = 0.2, sigma = 5)\n\n"
            "### Controller JSON\n\n"
            "Attaching ctrl.json in a /verify comment below.\n"
        )
        comment_body = "/verify\n\n[ctrl.json](https://github.com/user-attachments/files/99999/ctrl.json)"
        meta, comment, _ = verify_issue.verify_issue_body(
            issue_body, issue_number=15, issue_author="tester", comment_body=comment_body
        )
        assert meta["valid"] is True
        assert meta["setting_id"] == "k0.20_s5"
        assert "Verification passed" in comment
    finally:
        verify_issue.download_github_json = orig


def test_sanitize_slug_avoids_overwriting_existing_file_and_trailing_hyphen():
    existing_dir = ROOT / "submissions" / "k0.20_s5"
    slug = verify_issue.sanitize_slug("affine-optimal", "Fallback", 99, existing_dir)
    assert slug == "affine-optimal-issue99"
    assert not (existing_dir / f"{slug}.json").exists()
    long_name = "a" * 47 + " bbb"
    trimmed = verify_issue.sanitize_slug("", long_name, 100, existing_dir)
    assert len(trimmed) <= 48 and not trimmed.endswith("-")


def test_compare_with_standing_verdicts():
    results_doc = score_all.load_json(ROOT / "data" / "results.json")
    bench = next(s for s in results_doc["settings"] if s["id"] == "k0.20_s5")
    rec = next(e for e in bench["entries"] if e["id"] == bench["record_id"])
    rec_cost = rec["result"]["cost"]

    better = {"result": {"cost": rec_cost - 1e-6, "error_estimate": 1e-14}}
    tie = {"result": {"cost": rec_cost - 5e-14, "error_estimate": 1e-14}}
    worse = {"result": {"cost": rec_cost + 1e-4, "error_estimate": 1e-14}}

    assert verify_issue.compare_with_standing(better, "k0.20_s5", results_doc)["verdict"] == "new_record"
    assert verify_issue.compare_with_standing(tie, "k0.20_s5", results_doc)["verdict"] == "tie"
    assert verify_issue.compare_with_standing(worse, "k0.20_s5", results_doc)["verdict"] == "verified"


def test_fresh_setting_results_picks_up_unindexed_submission():
    results_doc = score_all.load_json(ROOT / "data" / "results.json")
    settings_doc = score_all.load_json(ROOT / "data" / "settings.json")
    bench_setting = next(s for s in settings_doc["settings"] if s["id"] == "k0.20_s5")
    bench = next(s for s in results_doc["settings"] if s["id"] == "k0.20_s5")
    rec_id = bench["record_id"]

    # Simulate a stale data/results.json that is missing the current record file (as after a 1-file PR merge)
    stale_entries = [e for e in bench["entries"] if e["id"] != rec_id]
    stale_bench = dict(bench, entries=stale_entries, record_id=stale_entries[0]["id"])
    stale_doc = dict(results_doc, settings=[stale_bench if s["id"] == "k0.20_s5" else s for s in results_doc["settings"]])

    refreshed = verify_issue.fresh_setting_results(bench_setting, stale_doc, root=ROOT)
    refreshed_bench = next(s for s in refreshed["settings"] if s["id"] == "k0.20_s5")
    assert refreshed_bench["record_id"] == rec_id
    assert any(e["id"] == rec_id for e in refreshed_bench["entries"])


# ---------------------------------------------- Option A auto-merge guardrails
def _distinct_controller():
    from witsenhausen import PiecewiseAffine
    return PiecewiseAffine(breakpoints=[0.0], intercepts=[-1.0, 1.0], slopes=[0.1, 0.1])


def test_auto_merge_allows_fresh_new_record_and_tie():
    now = datetime(2026, 12, 15, 12, 0, tzinfo=timezone.utc)
    sub = sample_sub(date="2026-12-15", source={"kind": "code", "url": "https://github.com/tester/repo"})
    f = _distinct_controller()
    for verdict in ("new_record", "tie"):
        ok, reasons = verify_issue.check_auto_merge_eligibility(
            sub, f, BENCHMARK, "fresh-record", "submissions/k0.20_s5/fresh-record.json",
            {"verdict": verdict},
            issue_author="researcher",
            now=now,
            account_age_days=120.0,
            recent_auto_merges=0,
        )
        assert ok is True and reasons == []


def test_auto_merge_rejects_non_record_backdated_and_paper_port():
    now = datetime(2026, 12, 15, 12, 0, tzinfo=timezone.utc)
    f = _distinct_controller()

    # Non-record stays manual
    ok, reasons = verify_issue.check_auto_merge_eligibility(
        sample_sub(date="2026-12-15"), f, BENCHMARK, "non-rec", "submissions/k0.20_s5/non-rec.json",
        {"verdict": "verified"}, issue_author="researcher", now=now, account_age_days=90.0, recent_auto_merges=0,
    )
    assert ok is False and any("standing verified record" in r for r in reasons)

    # Backdated tie stays manual (prevents stealing record tag)
    ok, reasons = verify_issue.check_auto_merge_eligibility(
        sample_sub(date="2020-01-01"), f, BENCHMARK, "backdated", "submissions/k0.20_s5/backdated.json",
        {"verdict": "tie"}, issue_author="researcher", now=now, account_age_days=90.0, recent_auto_merges=0,
    )
    assert ok is False and any("auto-merge window" in r for r in reasons)

    # Paper port stays manual
    ok, reasons = verify_issue.check_auto_merge_eligibility(
        sample_sub(date="2026-12-15", ported_by="Someone"), f, BENCHMARK, "port", "submissions/k0.20_s5/port.json",
        {"verdict": "new_record"}, issue_author="researcher", now=now, account_age_days=90.0, recent_auto_merges=0,
    )
    assert ok is False and any("ported_by" in r for r in reasons)


def test_auto_merge_rejects_duplicate_controller_spoofed_source_and_spam_limits():
    now = datetime(2026, 12, 15, 12, 0, tzinfo=timezone.utc)
    from witsenhausen import load_submission
    _, existing_f = load_submission(ROOT / "submissions" / "k0.20_s5" / "affine-optimal.json")
    f = _distinct_controller()

    # Exact duplicate of an existing controller in the same setting
    ok, reasons = verify_issue.check_auto_merge_eligibility(
        sample_sub(date="2026-12-15"), existing_f, BENCHMARK, "copycat", "submissions/k0.20_s5/copycat.json",
        {"verdict": "tie"}, issue_author="researcher", now=now, account_age_days=90.0, recent_auto_merges=0,
    )
    assert ok is False and any("matches existing submission" in r for r in reasons)

    # Relative source.url (would spoof "(this site)") and oversized name
    ok, reasons = verify_issue.check_auto_merge_eligibility(
        sample_sub(date="2026-12-15", name="x" * 150, source={"kind": "code", "url": "scripts/optimize_reference.py"}),
        f, BENCHMARK, "spoof", "submissions/k0.20_s5/spoof.json",
        {"verdict": "new_record"}, issue_author="researcher", now=now, account_age_days=90.0, recent_auto_merges=0,
    )
    assert ok is False
    assert any("length limit" in r for r in reasons)
    assert any("https://" in r for r in reasons)

    # Brand-new account or exceeded daily auto-merge rate limit
    ok, reasons = verify_issue.check_auto_merge_eligibility(
        sample_sub(date="2026-12-15"), f, BENCHMARK, "newbie", "submissions/k0.20_s5/newbie.json",
        {"verdict": "new_record"}, issue_author="newuser", now=now, account_age_days=3.0, recent_auto_merges=5,
    )
    assert ok is False
    assert any("newer than" in r for r in reasons)
    assert any("daily auto-merge limit" in r for r in reasons)

    # Repo owner bypasses account-age / rate-limit lookup
    ok, reasons = verify_issue.check_auto_merge_eligibility(
        sample_sub(date="2026-12-15"), f, BENCHMARK, "owner-rec", "submissions/k0.20_s5/owner-rec.json",
        {"verdict": "new_record"}, issue_author="hassanmunif", author_association="OWNER", now=now,
    )
    assert ok is True and reasons == []


def test_workflows_are_synced_and_wired_for_automerge():
    for name in ("pages.yml", "submit-issue.yml", "verify.yml"):
        dst_path = ROOT / ".github" / "workflows" / name
        assert dst_path.exists(), f"missing .github/workflows/{name}"
        src_path = ROOT / "ci" / "workflows" / name
        if src_path.exists():
            assert src_path.read_text(encoding="utf-8") == dst_path.read_text(encoding="utf-8"), (
                f"ci/workflows/{name} and .github/workflows/{name} differ"
            )
    pages_yml = (ROOT / ".github" / "workflows" / "pages.yml").read_text(encoding="utf-8")
    submit_yml = (ROOT / ".github" / "workflows" / "submit-issue.yml").read_text(encoding="utf-8")
    assert "workflow_call:" in pages_yml
    assert "ref: main" in pages_yml
    assert "uses: ./.github/workflows/pages.yml" in submit_yml


# -------------------------------------------------------------- PR summary
def test_pr_summary_warns_when_core_files_modified_with_submissions():
    results_doc = score_all.load_json(ROOT / "data" / "results.json")
    md = pr_summary.build_summary(
        ["submissions/k0.20_s5/affine-optimal.json", "witsenhausen/evaluator.py", "data/results.json"],
        results_doc,
    )
    assert "[!WARNING]" in md
    assert "witsenhausen/evaluator.py" in md
    assert "data/results.json" in md
    assert "0.96000000000000" in md


def test_pr_summary_clean_for_submission_only():
    results_doc = score_all.load_json(ROOT / "data" / "results.json")
    bench = next(s for s in results_doc["settings"] if s["id"] == "k0.20_s5")
    rec_file = next(e["file"] for e in bench["entries"] if e["id"] == bench["record_id"])
    md = pr_summary.build_summary([rec_file], results_doc)
    assert "[!WARNING]" not in md
    assert "**Record**" in md


# -------------------------------------------- agent discovery & build outputs
def test_agent_discovery_generators():
    site = build_site.load(ROOT / "data" / "site.json")
    results = build_site.load(ROOT / "data" / "results.json")
    literature = build_site.load(ROOT / "data" / "literature.json")["results"]

    llms = build_site.build_llms_txt(site, results, literature)
    for s in results["settings"]:
        assert f"`{s['id']}`" in llms
    assert "witsenhausen-controller/v1" in llms
    assert "python scripts/score_all.py --check" in llms

    api = build_site.build_api_leaderboard(site, results, literature)
    assert len(api["settings"]) == len(results["settings"])
    for s in api["settings"]:
        for e in s["entries"]:
            assert "plot" not in e
            assert "cost" in e["result"]

    schema = json.loads((ROOT / "schemas" / "witsenhausen-controller-v1.schema.json").read_text(encoding="utf-8"))
    assert schema["properties"]["schema"]["const"] == "witsenhausen-controller/v1"
    assert len(schema["properties"]["controller"]["oneOf"]) == 4

    robots = build_site.build_robots_txt(site)
    assert "Sitemap:" in robots
    sitemap = build_site.build_sitemap_xml(site, results["generated_at"])
    assert "llms.txt" in sitemap and "contribute.html" in sitemap
