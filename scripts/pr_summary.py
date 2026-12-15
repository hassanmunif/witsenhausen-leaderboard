#!/usr/bin/env python3
"""Write a concise PR verification summary to $GITHUB_STEP_SUMMARY (or stdout).

Highlights:
  1. Any new or modified controller files under submissions/, with verified cost
     and comparison against the setting's standing record.
  2. A prominent reviewer warning if a PR touching submissions/ also modifies
     protected files (witsenhausen/, tests/, scripts/, workflows, or data/results.json).
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SENSITIVE_PREFIXES = ("witsenhausen/", "tests/", "scripts/", ".github/", "ci/")
PROTECTED_FILES = {"data/results.json", "data/bounds.json", "data/settings.json"}


def changed_files(base_ref: str) -> list[str]:
    for target in (f"origin/{base_ref}...HEAD", f"{base_ref}...HEAD"):
        r = subprocess.run(["git", "diff", "--name-only", target], cwd=ROOT, capture_output=True, text=True)
        if r.returncode == 0:
            return [line.strip() for line in r.stdout.splitlines() if line.strip()]
    return []


def build_summary(files: list[str], results: dict) -> str:
    sub_files = [f for f in files if f.startswith("submissions/") and f.endswith(".json")]
    flagged = [f for f in files if f.startswith(SENSITIVE_PREFIXES) or f in PROTECTED_FILES]

    lines = ["## Pull request verification summary", ""]
    if sub_files and flagged:
        lines += [
            "> [!WARNING]",
            "> This PR modifies controller files **and** core repository/data files:",
            "> " + ", ".join(f"`{f}`" for f in flagged),
            ">",
            "> Controller-only PRs should normally add or update only `submissions/<setting>/<name>.json` "
            "(do not commit `data/results.json`; CI rebuilds it on merge).",
            "",
        ]

    if not sub_files:
        lines.append("No controller files under `submissions/` were added or changed in this PR.")
        return "\n".join(lines) + "\n"

    by_file = {}
    records = {}
    for st in results["settings"]:
        rec = next((e for e in st["entries"] if e["id"] == st["record_id"]), None)
        records[st["id"]] = rec
        for e in st["entries"]:
            by_file[e["file"]] = (st, e)

    lines += [
        "| File | Setting | Verified cost $J(f)$ | Error est. | Pieces | Standing record | Status |",
        "|---|---|---:|---:|---:|---:|---|",
    ]
    for f in sub_files:
        if f not in by_file:
            lines.append(f"| `{f}` | - | - | - | - | - | Deleted or not scored |")
            continue
        st, e = by_file[f]
        r = e["result"]
        rec = records[st["id"]]
        rec_txt = f"`{rec['result']['cost']:.13f}`" if rec else "-"
        status = "**Record**" if e.get("is_record") else f"Rank `{'=' if e.get('tied') else ''}{e.get('rank')}`"
        lines.append(
            f"| `{f}` | `{st['id']}` | `{r['cost']:.14f}` | `±{r['error_estimate']:.1e}` | "
            f"`{r['n_pieces']:,}` | {rec_txt} | {status} |"
        )
    return "\n".join(lines) + "\n"


def main():
    base_ref = os.environ.get("GITHUB_BASE_REF", "main")
    files = changed_files(base_ref)
    results = json.loads((ROOT / "data" / "results.json").read_text(encoding="utf-8"))
    md = build_summary(files, results)
    summary_path = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary_path:
        with open(summary_path, "a", encoding="utf-8") as fh:
            fh.write(md)
    else:
        sys.stdout.write(md)


if __name__ == "__main__":
    main()
