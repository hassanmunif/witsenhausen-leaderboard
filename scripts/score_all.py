#!/usr/bin/env python3
"""Score every submission with the reference evaluator and write data/results.json.

    python scripts/score_all.py            # score everything, refresh results.json
    python scripts/score_all.py --check    # validate + score, do not write (CI on pull requests)

Submissions live in submissions/<setting-id>/<name>.json.  A file is rejected
if it is malformed, if its "setting" disagrees with its folder, if its dates are
not written YYYY-MM-DD, if its optional "ai_assistance" is not a non-empty
string, or if its "claimed_cost" (optional) differs from the verified cost by
more than 1e-6.
Lower bounds are cached in data/bounds.json (recomputed when missing).
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import re
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from witsenhausen import EVALUATOR_VERSION, evaluate, load_submission, posterior_mean  # noqa: E402
from witsenhausen.bounds import BOUND_INFO, all_bounds  # noqa: E402
from witsenhausen.evaluator import _TAIL_Z, _f_range, _piece_moments, _x_window  # noqa: E402

BOUNDS_VERSION = "2"
CLAIM_TOLERANCE = 1e-6

# Acceptance limits. A controller is only scored if the evaluation stays small enough to run in the
# check, and a result is only ranked if it is physically possible and resolved accurately enough to
# compare with others.
MAX_PIECES = 100_000          # affine pieces
MAX_NODES = 5_000_000         # quadrature nodes (they grow with the spread of f's values)
MAX_WORK = 1_000_000_000      # pieces x nodes, roughly 2-3 minutes of evaluation
MAX_ERROR = 1e-6              # error estimate: absolute for costs up to 1, relative above


def evaluation_size(f, sigma, panel_width=0.2, order=16):
    """Quadrature nodes the evaluator will use for f (both resolutions), computed before evaluating."""
    lo, hi = _f_range(f, _x_window(f, sigma))
    span = (hi - lo) + 2.0 * _TAIL_Z
    return order * (max(1, math.ceil(span / panel_width)) + max(1, math.ceil(span / (panel_width / 2.0))))


def size_problems(f, sigma):
    """Reasons to refuse a controller before evaluating it."""
    arrays = [f.intercepts, f.slopes, f.breakpoints]
    if not all(np.all(np.isfinite(a)) for a in arrays):
        return ["the controller's breakpoints, intercepts and slopes must all be finite numbers"]
    if f.n_pieces > MAX_PIECES:
        return [f"the controller has {f.n_pieces:,} affine pieces; at most {MAX_PIECES:,} are accepted"]
    nodes = evaluation_size(f, sigma)
    if nodes > MAX_NODES or f.n_pieces * nodes > MAX_WORK:
        return [f"the controller is too large to evaluate in the check ({f.n_pieces:,} pieces, about {nodes:,} quadrature nodes); "
                "its values spread too widely or it has too many pieces"]
    return []


def metadata_problems(sub):
    """Dates are written YYYY-MM-DD (valid calendar dates, not in the future). "date" is when
    the result first appeared (for a controller taken from a paper, the paper's date); the optional
    "verified_on" is when this repository first scored the file, and "ported_by" names whoever made
    the file when that is not the authors."""
    problems = []
    max_date = datetime.now(timezone.utc).date() + timedelta(days=1)  # allow +1 day for UTC+14
    parsed_dates = {}
    for key in ("date", "verified_on"):
        v = sub.get(key)
        if key == "date" or v is not None:
            if not (isinstance(v, str) and re.fullmatch(r"\d{4}-\d{2}-\d{2}", v)):
                problems.append(f"{key} must be a date written YYYY-MM-DD, got {v!r}")
                continue
            try:
                dt = datetime.strptime(v, "%Y-%m-%d").date()
            except ValueError:
                problems.append(f"{key} is not a valid calendar date: {v!r}")
                continue
            if dt > max_date:
                problems.append(f"{key} {v!r} cannot be in the future")
                continue
            parsed_dates[key] = dt
    if "date" in parsed_dates and "verified_on" in parsed_dates and parsed_dates["verified_on"] < parsed_dates["date"]:
        problems.append(f"verified_on {sub['verified_on']} is earlier than date {sub['date']}")
    by = sub.get("ported_by")
    if by is not None and not (isinstance(by, str) and by.strip()):
        problems.append(f"ported_by must be a non-empty string, got {by!r}")
    # "ai_assistance": one sentence naming the AI model that helped and what it did
    ai = sub.get("ai_assistance")
    if ai is not None and not (isinstance(ai, str) and ai.strip()):
        problems.append(f"ai_assistance must be a non-empty string naming the AI model and what it did, got {ai!r}")
    for key in ("name", "short_name", "method", "ai_assistance", "notes"):
        val = sub.get(key)
        if isinstance(val, str) and val.count("$") % 2:
            problems.append(f"{key} has an odd number of '$' signs (unmatched inline LaTeX)")
    return problems


def result_problems(r):
    """Reasons not to rank an evaluated controller: impossible values or an unresolved cost."""
    values = {"cost": r.cost, "k^2 E[u1^2]": r.stage1, "E[x2^2]": r.mmse, "error estimate": r.error_estimate}
    bad = [name for name, v in values.items() if not math.isfinite(v)]
    if bad:
        return ["the evaluation produced non-finite values (" + ", ".join(bad) + "), so the cost cannot be trusted"]
    problems = []
    slack = r.error_estimate + 1e-12
    if r.stage1 < 0 or r.mmse < -slack or r.cost < -slack:
        problems.append(f"the evaluation gave an impossible negative value (cost {r.cost:.3e}, E[x2^2] {r.mmse:.3e}), "
                        "so the cost cannot be trusted")
    limit = MAX_ERROR * max(1.0, abs(r.cost))
    if r.error_estimate > limit:
        problems.append(f"the error estimate {r.error_estimate:.1e} is above the limit {limit:.0e}, "
                        "so the cost is not resolved accurately enough to rank")
    return problems


def load_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def bounds_for(settings, refresh=False):
    cache_path = ROOT / "data" / "bounds.json"
    cache = load_json(cache_path) if cache_path.exists() and not refresh else {}
    changed = False
    for s in settings:
        key = s["id"]
        entry = cache.get(key)
        if entry and entry.get("version") == BOUNDS_VERSION and entry.get("k") == s["k"] and entry.get("sigma") == s["sigma"]:
            continue
        t = time.time()
        print(f"  computing lower bounds for {key} ...", flush=True)
        b = all_bounds(s["k"], s["sigma"])
        cache[key] = {"version": BOUNDS_VERSION, "k": s["k"], "sigma": s["sigma"], **b,
                      "seconds": round(time.time() - t, 1)}
        changed = True
    # labels, sources and evidence levels always come from the code, not the cache
    for entry in cache.values():
        for name, bnd in entry["bounds"].items():
            if any(bnd.get(key) != value for key, value in BOUND_INFO[name].items()):
                bnd.update(BOUND_INFO[name])
                changed = True
    if changed:
        cache_path.write_text(json.dumps(cache, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    return cache


def step_summary(f, sigma, min_prob=1e-6):
    """Split f at its jumps into "steps" and report, for each one that carries
    probability, its x0-interval, its probability and its mean level E[x1 | step]."""
    p, m, _ = _piece_moments(f, sigma)
    a, b, t = f.intercepts, f.slopes, f.breakpoints
    left, right = a[:-1] + b[:-1] * t, a[1:] + b[1:] * t
    jump = np.abs(right - left) > 1e-7 * (1.0 + np.abs(left) + np.abs(right))
    starts = [0] + [int(i) + 1 for i in np.where(jump)[0]]
    ends = starts[1:] + [f.n_pieces]
    lo, hi = f.edges()
    steps = []
    for s0, e0 in zip(starts, ends):
        pr = float(p[s0:e0].sum())
        if pr < min_prob:
            continue
        level = float((p[s0:e0] * (a[s0:e0] + b[s0:e0] * m[s0:e0])).sum() / pr)
        steps.append({
            "lo": None if not np.isfinite(lo[s0]) else round(float(lo[s0]), 4),
            "hi": None if not np.isfinite(hi[e0 - 1]) else round(float(hi[e0 - 1]), 4),
            "prob": pr,
            "level": level,
        })
    xs = np.linspace(0.013, 6.0 * sigma, 97)
    odd = bool(np.allclose(f(xs), -f(-xs), atol=1e-9))
    n_steps = len(steps)
    # for an odd f, the steps reaching x0 > 0 say everything; keep at most the 60
    # most probable (the site shows 12), in order of x0
    if odd:
        steps = [s for s in steps if s["hi"] is None or s["hi"] > 1e-9]
    if len(steps) > 60:
        keep = set(sorted(range(len(steps)), key=lambda i: -steps[i]["prob"])[:60])
        steps = [s for i, s in enumerate(steps) if i in keep]
    return {"odd": odd, "n_steps": n_steps, "steps": steps}


def controller_samples(f, sigma, n=241, max_segments=1500):
    """Plot data: the exact pieces of x1 = f(x0) on [-6 sigma, 6 sigma] (or
    samples if there are too many pieces) and samples of the optimal second
    controller g*(y)."""
    L = 6.0 * sigma
    out = {}
    lo, hi = f.edges()
    keep = (hi > -L) & (lo < L)
    if keep.sum() <= max_segments:
        segs = []
        for l, h, a, b in zip(lo[keep], hi[keep], f.intercepts[keep], f.slopes[keep]):
            x0, x1 = max(l, -L), min(h, L)
            segs.append([round(float(x0), 6), round(float(a + b * x0), 6),
                         round(float(x1), 6), round(float(a + b * x1), 6)])
        out["segments"] = segs
    x = np.linspace(-L, L, 2 * n - 1)
    out["x"] = [round(float(v), 5) for v in x]
    out["f"] = [round(float(v), 6) for v in f(x)]
    y = np.linspace(-L - 4.0, L + 4.0, 2 * n - 1)
    gy = posterior_mean(f, sigma, y)
    out["y"] = [round(float(v), 5) for v in y]
    out["g"] = [round(float(v), 6) for v in gy]
    return out


def score_file(path: Path, setting: dict):
    sub, f = load_submission(path)
    problems = []
    k, sigma = setting["k"], setting["sigma"]
    if not (math.isclose(sub["setting"]["k"], k) and math.isclose(sub["setting"]["sigma"], sigma)):
        problems.append(f"setting {sub['setting']} does not match folder {setting['id']} (k={k}, sigma={sigma})")
        return sub, None, problems
    claimed = sub.get("claimed_cost")
    if claimed is not None and (isinstance(claimed, bool) or not isinstance(claimed, (int, float)) or not math.isfinite(claimed)):
        problems.append(f"claimed_cost must be a finite number, got {claimed!r}")
    problems += metadata_problems(sub)
    problems += size_problems(f, sigma)
    if problems:
        return sub, None, problems
    t = time.time()
    r = evaluate(f, k, sigma)
    secs = time.time() - t
    problems += result_problems(r)
    if not problems and claimed is not None and abs(float(claimed) - r.cost) > CLAIM_TOLERANCE:
        problems.append(f"claimed_cost {claimed} differs from verified cost {r.cost:.10f} by more than {CLAIM_TOLERANCE}")
    if problems:
        return sub, None, problems
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    try:
        rel_file = Path(os.path.relpath(path, ROOT)).as_posix()
    except ValueError:
        rel_file = path.name
    entry = {
        "id": path.stem,
        "file": rel_file,
        "sha256": digest,
        "name": sub["name"],
        "short_name": sub.get("short_name"),
        "authors": sub["authors"],
        "ported_by": sub.get("ported_by"),
        "date": sub["date"],
        "verified_on": sub.get("verified_on"),
        "method": sub.get("method", ""),
        "ai_assistance": sub.get("ai_assistance"),
        "source": sub.get("source", {}),
        "notes": sub.get("notes", ""),
        "claimed_cost": claimed,
        "result": r.to_dict(),
        "eval_seconds": round(secs, 3),
        "plot": controller_samples(f, sigma),
        "steps": step_summary(f, sigma),
    }
    return sub, entry, problems


def assign_records(entries, tol):
    """Chronological record rule: a new record must beat the standing record
    by more than tol + both error estimates."""
    order = sorted(entries, key=lambda e: (e["date"], e["result"]["cost"]))
    record = None
    history = []
    for e in order:
        c, err = e["result"]["cost"], e["result"]["error_estimate"]
        if record is None or c < record["result"]["cost"] - (tol + err + record["result"]["error_estimate"]):
            record = e
            history.append({"id": e["id"], "date": e["date"], "cost": c, "name": e["name"], "authors": e["authors"]})
    for e in entries:
        e["is_record"] = record is not None and e["id"] == record["id"]
    return record, history


def ranked(entries, tol):
    """Entries in rank order. Costs that the record rule cannot tell apart (within tol plus both error
    estimates of the lowest cost in the group) share a rank and are marked "tied"; within such a group
    the record holder comes first, then the earlier entry. Call after assign_records."""
    groups = []
    for e in sorted(entries, key=lambda e: e["result"]["cost"]):
        for g in groups:
            lead = g[0]["result"]
            if e["result"]["cost"] - lead["cost"] <= tol + e["result"]["error_estimate"] + lead["error_estimate"]:
                g.append(e)
                break
        else:
            groups.append([e])
    out = []
    for g in groups:
        g.sort(key=lambda e: (not e["is_record"], e["date"], e["result"]["cost"]))
        for e in g:
            e["rank"] = len(out) + 1
            e["tied"] = len(g) > 1
        out.extend(g)
    return out


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--check", action="store_true", help="validate and score without writing results.json")
    ap.add_argument("--refresh-bounds", action="store_true")
    args = ap.parse_args(argv)

    settings_doc = load_json(ROOT / "data" / "settings.json")
    settings = settings_doc["settings"]
    tol = settings_doc["record_rule"]["tolerance"]
    bounds = bounds_for(settings, refresh=args.refresh_bounds)

    failures = []
    out_settings = []
    known_ids = {s["id"] for s in settings}
    for folder in sorted((ROOT / "submissions").iterdir()):
        if folder.is_dir() and folder.name not in known_ids:
            failures.append(f"{folder.name}: unknown setting folder (see data/settings.json)")

    for s in settings:
        entries = []
        folder = ROOT / "submissions" / s["id"]
        for path in sorted(folder.glob("*.json")) if folder.exists() else []:
            try:
                _, entry, problems = score_file(path, s)
            except Exception as exc:  # noqa: BLE001
                failures.append(f"{path.relative_to(ROOT)}: {exc}")
                continue
            if problems:
                failures.extend(f"{path.relative_to(ROOT)}: {p}" for p in problems)
                continue
            entries.append(entry)
            r = entry["result"]
            print(f"  {s['id']:>9}  {r['cost']:.10f} ± {r['error_estimate']:.1e}  {entry['name']}")
        record, history = assign_records(entries, tol)
        entries = ranked(entries, tol)
        b = bounds[s["id"]]
        best_cost = record["result"]["cost"] if record else None
        out_settings.append({
            **s,
            "entries": entries,
            "record_id": record["id"] if record else None,
            "record_history": history,
            "lower_bounds": b,
            "gap": None if best_cost is None else {
                "best_verified": best_cost,
                "best_lower_bound": b["best_value"],
                "absolute": best_cost - b["best_value"],
                "ratio": best_cost / b["best_value"] if b["best_value"] > 0 else None,
            },
        })

    if failures:
        print("\nREJECTED:")
        for msg in failures:
            print("  - " + msg)
    if args.check:
        sys.exit(1 if failures else 0)

    results = {
        "generated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "evaluator_version": EVALUATOR_VERSION,
        "record_rule": settings_doc["record_rule"],
        "benchmark": settings_doc["benchmark"],
        "settings": out_settings,
        "rejected": failures,
    }
    (ROOT / "data" / "results.json").write_text(json.dumps(results, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"\nwrote data/results.json ({sum(len(s['entries']) for s in out_settings)} verified entries)")
    sys.exit(1 if failures else 0)


if __name__ == "__main__":
    main()
