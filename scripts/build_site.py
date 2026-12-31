#!/usr/bin/env python3
"""Build the static site in site/ from web/ and data/*.json.

Run scripts/score_all.py first so data/results.json is current.  The build
needs only the Python standard library:

* web/layout.html + web/pages/<page>.html -> site/<page>.html, one file per page
* web/site.css, web/site.js               -> site/assets/
* data/*.json                             -> site/assets/data.js, read by the pages that draw charts and tables
* web/figures/preview.png                -> site/assets/       (the image shown when a link is shared)
* web/vendor/                             -> site/vendor/       (KaTeX and the Latin Modern fonts)
* submissions/                            -> site/submissions/  (so controller files can be downloaded)

The site uses no CDN, so the pages also work opened from disk (site/index.html).
"""

from __future__ import annotations

import hashlib
import html
import json
import re
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / "web"
SITE = ROOT / "site"

# One entry per page, in the order of the links in the top bar. The home page has no link of its own:
# the site title and its logo lead to it. "data" says whether the page needs assets/data.js. "menu" lists
# sections of the page (element id, label) offered in a menu under its link. A page without
# "nav" is linked from the footer (FOOTER_LINKS).
PAGES = [
    {"slug": "index", "nav": None, "title": None, "data": True,
     "description": "A verified leaderboard for Witsenhausen's counterexample: the best controllers found so far, "
                    "proven lower bounds, and the history of records."},
    {"slug": "leaderboard", "nav": "Leaderboards", "title": "Leaderboards", "data": True,
     "menu": [("controllers", "Controllers"), ("lower-bounds", "Lower bounds")],
     "description": "Controllers for Witsenhausen's counterexample ranked by cost, and lower bounds ranked by value, each with its evidence level."},
    {"slug": "problem", "nav": "Problem", "title": "The problem", "data": False,
     "description": "The formal statement of Witsenhausen's counterexample, why it is hard, its reduction to a single function, and lower bounds."},
    {"slug": "verification", "nav": None, "title": "Verification", "data": False,
     "description": "How the reference evaluator computes the cost of a piecewise-affine controller for Witsenhausen's "
                    "counterexample, and the checks it passes."},
    {"slug": "history", "nav": None, "title": "Record history on the benchmark", "data": True,
     "description": "How the best cost on the Witsenhausen benchmark k = 0.2, sigma = 5 has fallen since 1968, claimed in papers and numerically verified."},
    {"slug": "theory", "nav": "Theory", "title": "Theory", "data": True,
     "description": "Results about the optimal controllers for Witsenhausen's counterexample: existence, structure, complexity and bounds."},
    {"slug": "contribute", "nav": "Contribute", "title": "Contribute", "data": True,
     "description": "How to submit a controller for Witsenhausen's counterexample, with an example file and what would count as progress."},
    {"slug": "about", "nav": "About", "title": "About", "data": False,
     "description": "Who maintains the Witsenhausen leaderboard, how to reach them, what is listed, how disputed claims are handled, and how to cite it."},
]

EXAMPLE = {
    "schema": "witsenhausen-controller/v1",
    "name": "My sloped steps",
    "authors": ["Your Name"],
    "date": "2026-11-16",
    "setting": {"k": 0.2, "sigma": 5.0},
    "method": "How you found it, in one sentence",
    "source": {"kind": "code", "url": "https://github.com/you/your-code"},
    "claimed_cost": 0.168096953,
    "controller": {
        "type": "odd_piecewise_affine",
        "breakpoints": [3.2, 9.6, 16.1],
        "intercepts": [0.0, 6.3, 12.8, 19.6],
        "slopes": [0.05, 0.03, 0.02, 0.01],
    },
}

AGENT_PROMPT = """Goal: make verified progress on Witsenhausen's counterexample (beat a standing verified record, reproduce an unverified published claim, or tighten a proven lower bound).

Problem: x0 ~ N(0, sigma^2) and w ~ N(0, 1) are independent. The first controller sets x1 = f(x0); the second sees y = x1 + w and always uses the optimal conditional mean g*(y) = E[x1 | y]. Minimize J(f) = k^2 E[(x1 - x0)^2] + E[(x1 - g*(y))^2].
Check the latest standing records and lower bounds in data/results.json (or {api_url}) and unverified claims in data/literature.json.

1. Clone {repo} and run: pip install -r requirements.txt
2. Read README.md and inspect scripts/optimize_reference.py (the standing baseline).
3. Score candidates only with witsenhausen.evaluate(f, k, sigma). Build f with witsenhausen.odd_piecewise_affine(...), witsenhausen.PiecewiseAffine(...), or witsenhausen.from_points(...). You may use check=False during fast search, but verify final candidates with check=True. Do not edit witsenhausen/, tests/, scripts/, or data/results.json in a controller submission.
4. A new record must beat the standing verified record in data/results.json by strictly more than 1e-13 plus both error estimates (<= 100,000 pieces, error estimate <= 1e-6).
5. Save your controller to submissions/<setting-id>/<your-slug>.json (schema witsenhausen-controller/v1, with today's YYYY-MM-DD "date", "method", "claimed_cost", and "ai_assistance" naming the AI model and what it did).
6. Run python scripts/score_all.py --check and open a pull request (or submit the validated JSON at {contribute_url}).
7. If you do not beat a record, report the best verified cost reached and what you tried.
"""

LIMITS = {
    "max_pieces": 100_000,
    "max_nodes": 5_000_000,
    "max_work": 1_000_000_000,
    "max_error": 1e-6,
    "claim_tolerance": 1e-6,
}


def compact_json(obj, indent=2):
    """Pretty JSON with short lists and small objects kept on one line."""
    def fmt(o, level):
        pad = " " * (indent * level)
        if isinstance(o, dict):
            inline = json.dumps(o, ensure_ascii=False)
            if len(inline) <= 60 and not any(isinstance(v, (dict, list)) for v in o.values()):
                return inline
            items = [f'{pad}{" " * indent}{json.dumps(k)}: {fmt(v, level + 1)}' for k, v in o.items()]
            return "{\n" + ",\n".join(items) + "\n" + pad + "}"
        return json.dumps(o, ensure_ascii=False)
    return fmt(obj, 0)


def load(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def fill(template: str, values: dict, where: str) -> str:
    """Replace every __NAME__ in one pass, so inserted text is never scanned again."""
    def sub(m):
        if m.group(1) not in values:
            raise KeyError(f"{where}: no value for __{m.group(1)}__")
        return values[m.group(1)]
    return re.sub(r"__([A-Z][A-Z0-9_]*)__", sub, template)


def version(text: str) -> str:
    """Short content hash, appended to asset URLs so a new build is never mixed with a cached old file."""
    return hashlib.sha256(text.encode("utf-8")).hexdigest()[:10]


def repo_configured(url: str) -> bool:
    return bool(re.match(r"^https?://", url or "")) and "YOUR-GITHUB-USERNAME" not in url


CHEVRON = '<svg class="chev" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M4 6l4 4 4-4"/></svg>'


# GitHub's mark (from its Octicons set), for the link to the repository in the top bar.
GITHUB_MARK = ('<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path fill="currentColor" d="'
               'M8 0c4.42 0 8 3.58 8 8a8.013 8.013 0 0 1-5.45 7.59c-.4.08-.55-.17-.55-.38 0-.27.01-1.13.01-2.2 '
               '0-.75-.25-1.23-.54-1.48 1.78-.2 3.65-.88 3.65-3.95 0-.88-.31-1.59-.82-2.15.08-.2.36-1.02-.08-2.12 '
               '0 0-.67-.22-2.2.82-.64-.18-1.32-.27-2-.27-.68 0-1.36.09-2 .27-1.53-1.03-2.2-.82-2.2-.82-.44 1.1-.16 '
               '1.92-.08 2.12-.51.56-.82 1.28-.82 2.15 0 3.06 1.86 3.75 3.64 3.95-.23.2-.44.55-.51 1.07-.46.21-1.61'
               '.55-2.33-.66-.15-.24-.6-.83-1.23-.82-.67.01-.27.38.01.53.34.19.73.9.82 1.13.16.45.68 1.31 2.69.94 0 '
               '.67.01 1.3.01 1.49 0 .21-.15.45-.55.38A7.995 7.995 0 0 1 0 8c0-4.42 3.58-8 8-8Z"/></svg>')


def nav_html(current: str) -> str:
    links = []
    for p in PAGES[1:]:
        if not p["nav"] or p["slug"] == "contribute":
            continue  # linked from the footer, or, for Contribute, from the button on the right of the top bar
        here = ' aria-current="page"' if p["slug"] == current else ""
        chevron = CHEVRON if p.get("menu") else ""  # a link with a menu under it says so
        link = f'<a href="{p["slug"]}.html"{here}>{html.escape(p["nav"])}{chevron}</a>'
        if p.get("menu"):
            items = "".join(f'<a href="{p["slug"]}.html#{i}">{html.escape(label)}</a>' for i, label in p["menu"])
            link = f'<div class="menu">{link}<div class="submenu">{items}</div></div>'
        links.append(link)
    return "\n      ".join(links)


# The pages linked from the footer of every page, in order. About is in the top bar as well.
FOOTER_LINKS = [("about", "About"), ("verification", "Verification"), ("history", "Record history")]


def footer_links(current: str) -> str:
    here = ' aria-current="page"'
    return "".join(f'<a href="{slug}.html"{here if slug == current else ""}>{html.escape(label)}</a>'
                   for slug, label in FOOTER_LINKS)


# The site's mark in the top bar: the staircase of the favicon (web/layout.html). It sits inside the link
# to the home page, so the title reads as a logo. Its colours are set in site.css.
LOGO = ('<svg class="logo" viewBox="0 0 32 32" aria-hidden="true" focusable="false">'
        '<rect class="tile" width="32" height="32" rx="5"/><path d="M5 25h7v-7h7v-7h8"/></svg>')

PREVIEW_ALT = ("The words Witsenhausen leaderboard beside a staircase-shaped controller: "
               "verified progress on a control problem open since 1968.")


def social_html(site: dict, page: dict, title: str) -> str:
    """Open Graph and Twitter tags, so a shared link shows a title, a description and an image.
    They need absolute addresses, so they are left out until data/site.json gives site_url."""
    base = site.get("site_url", "")
    if not re.match(r"^https?://", base):
        return ""
    base = base.rstrip("/") + "/"
    url = base if page["slug"] == "index" else f'{base}{page["slug"]}.html'
    e = html.escape
    return "\n".join([
        f'<link rel="canonical" href="{e(url)}">',
        '<meta property="og:type" content="website">',
        f'<meta property="og:site_name" content="{e(site["title"])}">',
        f'<meta property="og:title" content="{e(title)}">',
        f'<meta property="og:description" content="{e(page["description"])}">',
        f'<meta property="og:url" content="{e(url)}">',
        f'<meta property="og:image" content="{e(base)}assets/preview.png">',
        '<meta property="og:image:width" content="1200">',
        '<meta property="og:image:height" content="630">',
        f'<meta property="og:image:alt" content="{e(PREVIEW_ALT)}">',
        '<meta name="twitter:card" content="summary_large_image">',
    ])


def build_api_leaderboard(site: dict, results: dict, literature: list, bounds_literature: list | None = None) -> dict:
    """Compact machine-readable leaderboard JSON (omits large plot sample arrays)."""
    bounds_literature = bounds_literature or []
    base = site.get("site_url", "").rstrip("/")
    settings_out = []
    for s in results["settings"]:
        entries = []
        for e in s["entries"]:
            steps = e.get("steps") or {}
            entries.append({
                "id": e["id"],
                "file": e["file"],
                "sha256": e["sha256"],
                "name": e["name"],
                "short_name": e.get("short_name"),
                "authors": e["authors"],
                "ported_by": e.get("ported_by"),
                "date": e["date"],
                "verified_on": e.get("verified_on"),
                "method": e.get("method", ""),
                "ai_assistance": e.get("ai_assistance"),
                "source": e.get("source", {}),
                "rank": e["rank"],
                "tied": e["tied"],
                "is_record": e["is_record"],
                "result": e["result"],
                "steps_summary": {"odd": steps.get("odd"), "n_steps": steps.get("n_steps")},
            })
        settings_out.append({
            "id": s["id"],
            "k": s["k"],
            "sigma": s["sigma"],
            "label": s.get("label", ""),
            "description": s.get("description", ""),
            "record_id": s["record_id"],
            "gap": s["gap"],
            "lower_bounds": s["lower_bounds"],
            "entries": entries,
        })
    return {
        "generated_at": results["generated_at"],
        "evaluator_version": results["evaluator_version"],
        "site_url": base + "/" if base else "",
        "repo_url": site.get("repo_url", ""),
        "schema_url": (f"{base}/schemas/witsenhausen-controller-v1.schema.json" if base else "schemas/witsenhausen-controller-v1.schema.json"),
        "record_rule": results["record_rule"],
        "limits": LIMITS,
        "benchmark": results["benchmark"],
        "settings": settings_out,
        "literature": literature,
        "bounds_literature": bounds_literature,
    }


def build_llms_txt(site: dict, results: dict, literature: list, bounds_literature: list | None = None) -> str:
    """Single-file entry point for AI agents following the llms.txt convention."""
    bounds_literature = bounds_literature or []
    base = site.get("site_url", "").rstrip("/")
    repo = site.get("repo_url", "").rstrip("/")
    tol = results["record_rule"]["tolerance"]
    lines = [
        f"# {site['title']}",
        "",
        f"> {site.get('tagline', 'Verified leaderboard for Witsenhausen’s counterexample.')}",
        "",
        "Every verified cost is recomputed from a declarative JSON controller file by a single open Python evaluator (`witsenhausen/evaluator.py`). No submitted code is executed.",
        "",
        "## Links",
        f"- Site: {base}/" if base else "- Site: index.html",
        f"- Contribute / browser validator: {base}/contribute.html" if base else "- Contribute: contribute.html",
        f"- Machine-readable leaderboard JSON: {base}/api/leaderboard.json" if base else "- Leaderboard JSON: api/leaderboard.json",
        f"- Submission JSON Schema: {base}/schemas/witsenhausen-controller-v1.schema.json" if base else "- Schema: schemas/witsenhausen-controller-v1.schema.json",
        f"- Repository: {repo}" if repo else "",
        f"- Issue submission form: {repo}/issues/new?template=submit-controller.yml" if repo else "",
        "",
        "## Problem definition",
        "- Independent random variables: `x0 ~ N(0, sigma^2)`, `w ~ N(0, 1)`.",
        "- First controller sets `x1 = f(x0)`. Second controller observes `y = x1 + w` and always uses the optimal conditional mean `g*(y) = E[x1 | y]`.",
        "- Objective to minimize: `J(f) = k^2 * E[(f(x0) - x0)^2] + E[(f(x0) - g*(y))^2]`.",
        "- A submission only specifies `f`; the evaluator always computes `g*`.",
        "",
        "## Current standings (verified records and proven lower bounds)",
        f"Scores generated: `{results['generated_at']}` (evaluator `v{results['evaluator_version']}`).",
        f"Record rule: a new record must beat the standing record by strictly more than `{tol:g}` plus both error estimates.",
        "",
        "| Setting ID | k | sigma | Best verified cost | Error est. | Record holder | Best proven lower bound | Gap |",
        "|---|---:|---:|---:|---:|---|---:|---:|",
    ]
    for s in results["settings"]:
        rec = next((e for e in s["entries"] if e["id"] == s["record_id"]), None)
        lb = s["lower_bounds"]["best_value"]
        if rec:
            r = rec["result"]
            gap = f"{r['cost'] / lb:.2f}x" if lb > 0 else "-"
            holder = f"{rec['id']} ({', '.join(rec['authors'])})"
            lines.append(
                f"| `{s['id']}` | {s['k']} | {s['sigma']} | `{r['cost']:.14f}` | `{r['error_estimate']:.1e}` | {holder} | `{lb:.5g}` | {gap} |"
            )
        else:
            lines.append(f"| `{s['id']}` | {s['k']} | {s['sigma']} | (none) | - | - | `{lb:.5g}` | - |")

    open_claims = [r for r in literature if not r.get("verified_by") and not r.get("disputed")]
    if open_claims:
        lines += [
            "",
            "## Unverified published claims (reproduction targets)",
            "Submitting a controller file that reproduces any of these published costs is also a high-value contribution:",
            "",
        ]
        for r in sorted(open_claims, key=lambda x: (x["setting"], x["reported_cost"])):
            lines.append(
                f"- `{r['setting']}`: `{r['reported_as']}` by {r['authors']} ({r['year']}), {r['method']} ({r['url']})"
            )

    extra_bounds = [b for b in bounds_literature if not b.get("disputed")]
    if extra_bounds:
        lines += [
            "",
            "## Additional lower bounds (data/bounds_literature.json)",
            "Setting-specific lower bounds tracked alongside the parametric peer-reviewed bounds in `witsenhausen/bounds.py`:",
            "",
        ]
        for b in sorted(extra_bounds, key=lambda x: (x["setting"], -x["reported_bound"])):
            lines.append(
                f"- `{b['setting']}`: `{b['reported_as']}` [{b['evidence']}], {b['name']} by {b['authors']} ({b['date']}) ({b['url']})"
            )

    lines += [
        "",
        "## Quickstart for AI agents",
        "```bash",
        f"git clone {repo}" if repo else "# clone the repository",
        "cd witsenhausen-leaderboard",
        "pip install -r requirements.txt",
        "python -m witsenhausen score submissions/k0.20_s5/reference-curved-steps.json",
        "python scripts/score_all.py --check",
        "```",
        "",
        "- Read `README.md` and inspect `scripts/optimize_reference.py` (the standing JAX L-BFGS curved-step baseline; requires optional `pip install \"jax[cpu]\"`; currently 8 sub-pieces/step at `k = 0.2` and 4 sub-pieces/step at `k = 0.1, 0.3, 0.4, 0.5`).",
        "- Build controllers with `witsenhausen.odd_piecewise_affine(...)`, `witsenhausen.PiecewiseAffine(...)`, or `witsenhausen.from_points(...)`.",
        "- Score candidates with `witsenhausen.evaluate(f, k, sigma)` (you may pass `check=False` during inner loops, then verify final candidates with default `check=True`).",
        "- Avoid `< 10 sigma` noise truncation during optimization: cutting at `5 sigma` underestimates step-controller costs by ~`2.5e-5` (see `notes/tseng-tang-2017.md`).",
        "- Note on `error_estimate`: `witsenhausen/evaluator.py` integrates the conditional variance `E[Var(X1 | Y)]` directly without `E[X1^2] - E[g*(Y)^2]` cancellation, and scales rounding error with `cost * sqrt(n_pieces)`. Keeping piece counts moderate keeps your error estimate near `1e-14`.",
        "- Parametric peer-reviewed lower bounds live in `witsenhausen/bounds.py`, and setting-specific / preprint / machine-checked bounds live in `data/bounds_literature.json`; tightening a lower bound or independently auditing an author-checked Lean or claimed interval-arithmetic bound (via PR) is also a major open target.",
        "",
        "## Submission format (`witsenhausen-controller/v1`)",
        "Place your file at `submissions/<setting-id>/<your-slug>.json`.",
        "- Required fields: `schema` (`\"witsenhausen-controller/v1\"`), `name`, `authors` (non-empty list of strings), `date` (today's `YYYY-MM-DD`, never future-dated), `setting` (`{\"k\": ..., \"sigma\": ...}`), `controller`.",
        "- Recommended fields: `method` (one sentence), `source` (`{\"kind\": \"code\"|\"paper\"|\"preprint\"|\"other\", \"url\": \"...\"}`), `claimed_cost` (must agree with reference evaluator within `1e-6`), and `ai_assistance` (one sentence naming the AI model and what it did).",
        "- Supported `controller.type` values:",
        "  - `linear`: `{\"type\": \"linear\", \"gain\": <float>}`",
        "  - `piecewise_affine`: `breakpoints` (n-1 strictly increasing), `intercepts` (n), `slopes` (n)",
        "  - `odd_piecewise_affine`: positive `breakpoints` (0 < p_1 < ... < p_m), `intercepts` (m+1), `slopes` (m+1), extended by `f(-x) = -f(x)`",
        "  - `points`: `x`, `y` (strictly increasing `x`), optional `odd` (starts at `(0, 0)`), `extrapolation` (`\"linear\"` or `\"constant\"`)",
        "- Acceptance limits: `<= 100,000` pieces, `<= 5,000,000` quadrature nodes, `pieces * nodes <= 10^9`, error estimate `<= 1e-6` (relative above 1), `|claimed_cost - verified_cost| <= 1e-6`.",
        "",
        "## Hard rules",
        "1. Do NOT modify `witsenhausen/`, `tests/`, `scripts/`, `data/bounds.json`, or `data/results.json` in a controller submission PR.",
        "2. Always run `python scripts/score_all.py --check` before submitting.",
        "",
        "## How to submit (automatic verification)",
        "1. **GitHub Pull Request**: add `submissions/<setting-id>/<slug>.json` and open a PR; CI verifies automatically.",
        "2. **GitHub Issue / Web Submit**: submit the JSON via the browser validator at `contribute.html` or open a GitHub Issue with the `submission` label; GitHub Actions scores it automatically, comments the exact verified cost, and opens a PR. Verified new records and ties (dated today, non-duplicate, from established GitHub accounts) auto-merge and redeploy automatically after passing all checks; other valid entries wait for maintainer merge.",
        "3. **Inclusion policy**: Every valid submission is verified automatically. The leaderboard table lists new records/ties, reproductions of unverified papers, and distinct methods/controller families (one best entry per method/team per setting).",
        "",
    ]
    return "\n".join(line for line in lines if line is not None)


def build_robots_txt(site: dict) -> str:
    base = site.get("site_url", "").rstrip("/")
    lines = ["User-agent: *", "Allow: /"]
    if re.match(r"^https?://", base):
        lines.append(f"Sitemap: {base}/sitemap.xml")
    return "\n".join(lines) + "\n"


def build_sitemap_xml(site: dict, generated_at: str) -> str:
    base = site.get("site_url", "").rstrip("/")
    if not re.match(r"^https?://", base):
        return ""
    lastmod = generated_at.split("T")[0]
    urls = [f"{base}/" if p["slug"] == "index" else f"{base}/{p['slug']}.html" for p in PAGES]
    urls.append(f"{base}/llms.txt")
    body = "\n".join(f"  <url><loc>{html.escape(u)}</loc><lastmod>{html.escape(lastmod)}</lastmod></url>" for u in urls)
    return '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + body + "\n</urlset>\n"


def main():
    site = load(ROOT / "data" / "site.json")
    results = load(ROOT / "data" / "results.json")
    literature = load(ROOT / "data" / "literature.json")["results"]
    bounds_literature = load(ROOT / "data" / "bounds_literature.json")["bounds"]
    theory = load(ROOT / "data" / "theory.json")["entries"]
    news = load(ROOT / "data" / "news.json")["entries"]

    repo = site.get("repo_url", "")
    base_url = site.get("site_url", "").rstrip("/")
    api_url = f"{base_url}/api/leaderboard.json" if base_url else "api/leaderboard.json"
    contribute_url = f"{base_url}/contribute.html" if base_url else "contribute.html"

    # ---- shared assets ----
    data = {
        "site": {**site, "generated_at": results["generated_at"], "evaluator_version": results["evaluator_version"]},
        "benchmark": results["benchmark"],
        "record_rule": results["record_rule"],
        "limits": LIMITS,
        "settings": results["settings"],
        "literature": literature,
        "bounds_literature": bounds_literature,
        "theory": theory,
        "news": news,
        "example": compact_json(EXAMPLE),
    }
    # The prompt for AI agents is only published when data/site.json says so.
    show_prompt = bool(site.get("show_agent_prompt"))
    if show_prompt:
        data["agent_prompt"] = AGENT_PROMPT.format(
            repo=repo,
            api_url=api_url,
            contribute_url=contribute_url,
        )
    blob = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    blob = blob.replace("\u2028", "\\u2028").replace("\u2029", "\\u2029")
    assets = {
        "site.css": (WEB / "site.css").read_text(encoding="utf-8"),
        "site.js": (WEB / "site.js").read_text(encoding="utf-8"),
        "data.js": "/* Generated by scripts/build_site.py from data/*.json; do not edit. */\nwindow.WL = " + blob + ";\n",
    }
    v = {name: version(text) for name, text in assets.items()}

    # ---- pieces every page shares ----
    generated = results["generated_at"]
    footer = [f'<span>Evaluator v{results["evaluator_version"]}</span>',
              f'<span>Scores generated {generated.replace("T", " ").replace("Z", " UTC")}</span>']
    repo_link = ""
    if repo_configured(repo):
        footer.append(f'<a href="{html.escape(repo)}" target="_blank" rel="noopener">GitHub repo</a>')
        repo_link = (f'<a class="gh" href="{html.escape(repo)}" target="_blank" rel="noopener" '
                     f'title="GitHub repository" aria-label="GitHub repository">{GITHUB_MARK}</a>')
    author = site.get("author") or {}
    if author.get("name"):
        name = html.escape(author["name"])
        if re.match(r"^https?://", author.get("url", "")):
            name = f'<a href="{html.escape(author["url"])}" rel="author">{name}</a>'
        footer.append(f'<span class="credit">Created by {name}</span>')
    page_values = {
        "AGENT_HIDDEN": "" if show_prompt else " hidden",
        "FIGURE_PROBLEM": (WEB / "figures" / "problem.svg").read_text(encoding="utf-8"),
        "FIGURE_PROBLEM_NARROW": (WEB / "figures" / "problem-narrow.svg").read_text(encoding="utf-8"),
        "REPO_URL": html.escape(repo.rstrip("/")),
        "SITE_URL": html.escape(base_url),
    }

    layout = (WEB / "layout.html").read_text(encoding="utf-8")
    SITE.mkdir(exist_ok=True)
    written = []
    for page in PAGES:
        slug = page["slug"]
        content = fill((WEB / "pages" / f"{slug}.html").read_text(encoding="utf-8"), page_values, f"web/pages/{slug}.html")
        scripts = ([f'<script src="assets/data.js?v={v["data.js"]}"></script>'] if page["data"] else []) + [
            '<script src="vendor/katex/katex.min.js"></script>',
            '<script src="vendor/katex/contrib/auto-render.min.js"></script>',
            f'<script src="assets/site.js?v={v["site.js"]}"></script>']
        here = ' aria-current="page"' if slug == "index" else ""
        contrib_here = ' aria-current="page"' if slug == "contribute" else ""
        title = site["title"] if slug == "index" else f'{page["title"]} – {site["title"]}'
        out = fill(layout, {
            "TITLE": html.escape(title),
            "DESCRIPTION": html.escape(page["description"]),
            "SOCIAL": social_html(site, page, title),
            "CSS_VERSION": v["site.css"],
            "PAGE": slug,
            "BRAND": f'<a class="brand" href="index.html"{here}>{LOGO}<span>{html.escape(site["title"])}</span></a>',
            "NAV": nav_html(slug),
            "CONTRIB_LINK": f'<a class="nav-cta" href="contribute.html"{contrib_here}>Contribute</a>',
            "REPO_LINK": repo_link,
            "CONTENT": content.rstrip("\n"),
            "FOOTER": footer_links(slug) + "".join(footer),
            "SCRIPTS": "\n".join(scripts),
        }, "web/layout.html")
        (SITE / f"{slug}.html").write_text(out, encoding="utf-8")
        written.append(f"{slug}.html")

    (SITE / "assets").mkdir(exist_ok=True)
    for name, text in assets.items():
        (SITE / "assets" / name).write_text(text, encoding="utf-8")
    shutil.copy2(WEB / "figures" / "preview.png", SITE / "assets" / "preview.png")
    (SITE / ".nojekyll").write_text("", encoding="utf-8")
    shutil.copytree(WEB / "vendor", SITE / "vendor", dirs_exist_ok=True)
    shutil.copytree(ROOT / "submissions", SITE / "submissions", dirs_exist_ok=True)

    # Machine-readable endpoints for AI agents and search engines
    (SITE / "llms.txt").write_text(build_llms_txt(site, results, literature, bounds_literature), encoding="utf-8")
    (SITE / "api").mkdir(exist_ok=True)
    (SITE / "api" / "leaderboard.json").write_text(
        json.dumps(build_api_leaderboard(site, results, literature, bounds_literature), indent=1, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    if (ROOT / "schemas").is_dir():
        shutil.copytree(ROOT / "schemas", SITE / "schemas", dirs_exist_ok=True)
    (SITE / "robots.txt").write_text(build_robots_txt(site), encoding="utf-8")
    sitemap = build_sitemap_xml(site, results["generated_at"])
    if sitemap:
        (SITE / "sitemap.xml").write_text(sitemap, encoding="utf-8")

    print(f"wrote {len(written)} pages to site/ ({', '.join(written)}), "
          f"site/assets/ (data.js {len(assets['data.js']) / 1024:.0f} KB), "
          f"site/llms.txt, site/api/leaderboard.json, site/schemas/, site/vendor/ and site/submissions/")


if __name__ == "__main__":
    main()
