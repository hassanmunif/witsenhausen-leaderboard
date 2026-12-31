/* Witsenhausen leaderboard: maths rendering and the data-driven parts of each page
   (copied to site/assets/site.js). Every page loads this file. Pages with charts or
   tables also load assets/data.js first, which defines window.WL; <body data-page>
   says which page this is. */
(function () {
"use strict";
var D = window.WL || null;
var PAGE = document.body.getAttribute("data-page") || "";
var SVGNS = "http://www.w3.org/2000/svg";
var HAS_KATEX = typeof window.katex !== "undefined";

/* Links into the old single-page site (index.html#leaderboard) go to the page that now holds the section. */
var MOVED = { problem: 1, leaderboard: 1, verification: 1, history: 1, theory: 1, contribute: 1 };
if (PAGE === "index" && MOVED.hasOwnProperty(location.hash.slice(1))) {
  location.replace(location.hash.slice(1) + ".html");
  return;
}

/* ---------- maths: static \( \) and \[ \] via auto-render, data strings via $...$ ---------- */
if (HAS_KATEX && typeof window.renderMathInElement === "function") {
  window.renderMathInElement(document.body, {
    delimiters: [{ left: "\\[", right: "\\]", display: true }, { left: "\\(", right: "\\)", display: false }],
    throwOnError: false
  });
}
function tex(src, display) {
  var sp = document.createElement("span");
  if (HAS_KATEX) {
    try { window.katex.render(src, sp, { throwOnError: false, displayMode: !!display }); return sp; } catch (e) { /* fall through */ }
  }
  sp.textContent = src;
  return sp;
}
/* Text that may contain inline LaTeX between dollar signs (names and notes come from data files). */
function mt(str) {
  var frag = document.createDocumentFragment();
  String(str).split("$").forEach(function (seg, i) {
    if (i % 2) frag.append(tex(seg)); else if (seg) frag.append(document.createTextNode(seg.replace(/(\w)'(\w)/g, "$1’$2")));
  });
  return frag;
}
/* Mixed content: strings may hold $...$ maths, {href, text} objects become links. */
function rich(parts) {
  var frag = document.createDocumentFragment();
  parts.forEach(function (p) {
    if (p === null || p === undefined) return;
    if (typeof p === "string") frag.append(mt(p));
    else if (p instanceof Node) frag.append(p);
    else frag.append(h("a", { href: p.href, math: p.text }));
  });
  return frag;
}
/* The same text without LaTeX, for tooltips and screen readers: \sigma becomes σ, \sqrt{2} becomes √(2). */
var SYMBOLS = { sigma: "σ", gamma: "γ", kappa: "κ", lambda: "λ", mu: "μ", pi: "π", Phi: "Φ", varepsilon: "ε", epsilon: "ε",
  pm: "±", times: "×", cdot: "·", to: "→", approx: "≈", le: "≤", leq: "≤", ge: "≥", geq: "≥", infty: "∞" };
function plain(str) {
  return String(str).replace(/\$/g, "").replace(/\\[,;!: ]/g, " ")
    .replace(/\\sqrt\{([^}]*)\}/g, "√($1)").replace(/\\hat\{([^}]*)\}/g, "$1̂")
    .replace(/\\(?:mathrm|operatorname|text|mathbb)\{([^}]*)\}/g, "$1")
    .replace(/\\([a-zA-Z]+)/g, function (m, w) { return SYMBOLS.hasOwnProperty(w) ? SYMBOLS[w] : w; })
    .replace(/[{}]/g, "").replace(/\s+/g, " ");
}

/* ---------- DOM helpers (text always goes in as text nodes) ---------- */
function h(tag, attrs) {
  var e = document.createElement(tag);
  setAttrs(e, attrs);
  for (var i = 2; i < arguments.length; i++) add(e, arguments[i]);
  return e;
}
function s(tag, attrs) {
  var e = document.createElementNS(SVGNS, tag);
  setAttrs(e, attrs);
  for (var i = 2; i < arguments.length; i++) add(e, arguments[i]);
  return e;
}
function setAttrs(e, attrs) {
  if (!attrs) return;
  Object.keys(attrs).forEach(function (k) {
    var v = attrs[k];
    if (v === null || v === undefined || v === false) return;
    if (k === "text") e.textContent = v;
    else if (k === "math") e.append(mt(v));
    else if (k === "class") e.setAttribute("class", v);
    else if (k.slice(0, 2) === "on") e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? "" : v);
  });
}
function add(e, kid) {
  if (kid === null || kid === undefined || kid === false) return;
  if (Array.isArray(kid)) { kid.forEach(function (k) { add(e, k); }); return; }
  e.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
}
function clear(id) { var e = document.getElementById(id); e.textContent = ""; return e; }
function cssVar(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }

/* ---------- formatting ---------- */
/* Verified costs: fifteen decimals, so rounding stays below the evaluator's error estimate (about 1e-14). */
function fmtCost(c) { return c.toFixed(15); }
/* On the leaderboard: thirteen decimals at most, matching the 1e-13 record rule. The full value is in each
   cell's tooltip and in Details. */
function shortCost(c) { return c.toFixed(13); }
function shortPrinted(str) { var m = /\.(\d+)$/.exec(str); return m && m[1].length > 13 ? Number(str).toFixed(13) : str; }
/* Truncate a decimal lower-bound string past 13 decimal places without ever rounding up. */
function shortBound(str) {
  var s = String(str), i = s.indexOf(".");
  return i >= 0 && s.length - i - 1 > 13 ? s.slice(0, i + 14) : s;
}
/* An error estimate as plain text, for a tooltip: 3·10⁻¹¹. */
function errPlain(e) {
  var p = (e < 1e-15 ? 1e-15 : e).toExponential(0).split("e"), sup = "⁰¹²³⁴⁵⁶⁷⁸⁹";
  return p[0] + "·10" + String(+p[1]).replace("-", "⁻").replace(/\d/g, function (d) { return sup.charAt(+d); });
}
/* Four significant digits, rounded down: a lower bound is never shown higher than its computed value. */
function fmtBound(v) {
  if (!(v > 0) || !isFinite(v)) return String(v);
  var e = Math.floor(Math.log10(v)) - 3, scale = Math.pow(10, e);
  return (Math.floor(v / scale + 1e-9) * scale).toFixed(Math.max(0, -e));
}
function errTex(e) {
  var p = (e < 1e-15 ? 1e-15 : e).toExponential(0).split("e");
  return "\\pm\\," + p[0] + "\\times 10^{" + (+p[1]) + "}";
}
function num(v, d) { return v.toFixed(d).replace("-", "−"); }
function settingTex(st) { return "k = " + st.k + ",\\ \\sigma = " + st.sigma; }
function andJoin(names) {
  var parts = String(names).split(", ");
  return parts.length < 2 ? parts[0] : parts.slice(0, -1).join(", ") + " and " + parts[parts.length - 1];
}
function repoConfigured() { var r = D.site.repo_url || ""; return /^https?:\/\//.test(r) && r.indexOf("YOUR-GITHUB-USERNAME") < 0; }
function repoHref(path) { return repoConfigured() ? D.site.repo_url.replace(/\/$/, "") + "/blob/" + (D.site.branch || "main") + "/" + path : null; }
function safeHref(u) {
  if (!u) return null;
  if (/^https?:\/\//i.test(u)) return u;
  if (/^[\w.\-\/]+$/.test(u)) return repoHref(u);
  return null;
}
function linkOrText(label, url) {
  var href = safeHref(url);
  return href ? h("a", { href: href, rel: "noopener", math: label }) : h("span", { math: label });
}
/* "owner/repo", with the folder and short commit when the link names them, for a GitHub link; other links as they are. */
function repoLabel(url) {
  var m = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)(?:\/tree\/([^\/]+)(?:\/(.+))?)?\/?$/.exec(url);
  if (!m) return url;
  return m[1] + (m[3] ? " (" + m[3] + ")" : "") + (/^[0-9a-f]{40}$/.test(m[2] || "") ? " at " + m[2].slice(0, 7) : "");
}
function setting(id) { return D.settings.filter(function (x) { return x.id === id; })[0]; }
function entry(st, id) { return st.entries.filter(function (e) { return e.id === id; })[0]; }
function recordOf(st) { return entry(st, st.record_id); }
/* Claims that still stand: no verified submission reproduces them and none is disputed. */
function openClaims(id) {
  return D.literature.filter(function (r) { return r.setting === id && !r.verified_by && !r.disputed; });
}
function bestClaim(id) {
  return openClaims(id).sort(function (a, b) { return a.reported_cost - b.reported_cost; })[0];
}
/* Lower bounds: combine the parametric peer-reviewed bounds computed in witsenhausen/bounds.py with
   setting-specific bounds from data/bounds_literature.json. */
var VERIFIED_BOUND_LEVELS = { "Peer-reviewed": 1, "Lean-verified": 1, "Numerically verified": 1 };
var BOUND_EVIDENCE_ORDER = {
  "Lean-verified": 0,
  "Numerically verified": 1,
  "Lean (author-checked)": 2,
  "Peer-reviewed": 3,
  "Claimed": 4
};
function boundEvidenceRank(ev) {
  return BOUND_EVIDENCE_ORDER.hasOwnProperty(ev) ? BOUND_EVIDENCE_ORDER[ev] : 99;
}
function compareBounds(a, b) {
  return (b.value - a.value) ||
    (boundEvidenceRank(a.evidence) - boundEvidenceRank(b.evidence)) ||
    ((a.date || "") < (b.date || "") ? -1 : (a.date || "") > (b.date || "") ? 1 : 0);
}
var BOUND_IDEA = {
  grover_sahai: "information-theoretic",
  grover_park_sahai: "sphere packing",
  genie_two_point: "second controller told $|x_0|$",
  grover_wagner_sahai: "information embedding"
};
function allLowerBounds(st) {
  var out = [], bs = (st.lower_bounds && st.lower_bounds.bounds) || {};
  Object.keys(bs).forEach(function (k) {
    var b = bs[k];
    out.push({
      id: k,
      setting: st.id,
      parametric: true,
      value: b.value,
      value_rounded_down: b.value_rounded_down,
      display: fmtBound(b.value_rounded_down),
      full_value: b.value.toPrecision(10),
      evidence: b.evidence,
      name: b.label,
      equation: b.equation,
      idea: BOUND_IDEA[k] || null,
      authors: b.authors,
      year: b.year,
      date: String(b.year),
      url: b.source,
      source_label: b.source_label,
      note: b.note,
      disputed: null
    });
  });
  (D.bounds_literature || []).forEach(function (b) {
    if (b.setting !== st.id) return;
    out.push({
      id: b.id,
      setting: b.setting,
      parametric: false,
      value: b.reported_bound,
      value_rounded_down: b.reported_bound,
      display: shortBound(b.reported_as),
      full_value: b.reported_as,
      evidence: b.evidence,
      name: b.name,
      equation: null,
      idea: b.idea || null,
      authors: b.authors,
      year: b.year,
      date: b.date || String(b.year),
      url: b.url,
      paper_url: b.paper_url || null,
      code_url: b.code_url || null,
      title: b.title,
      venue: b.venue,
      method: b.method,
      artifacts: b.artifacts || null,
      assumptions: b.assumptions || null,
      ai_assistance: b.ai_assistance || null,
      verification: b.verification || null,
      disputed: b.disputed || null,
      notes: b.notes || ""
    });
  });
  return out;
}
function bestBoundByEvidence(st, level) {
  var list = allLowerBounds(st).filter(function (b) { return !b.disputed && b.evidence === level; });
  list.sort(function (a, b) { return b.value - a.value; });
  return list[0] || null;
}
function bestVerifiedBound(st) {
  var list = allLowerBounds(st).filter(function (b) { return !b.disputed && VERIFIED_BOUND_LEVELS[b.evidence]; });
  list.sort(compareBounds);
  return list[0] || null;
}
function bestUnverifiedBound(st) {
  var list = allLowerBounds(st).filter(function (b) { return !b.disputed && !VERIFIED_BOUND_LEVELS[b.evidence]; });
  list.sort(compareBounds);
  return list[0] || null;
}
function niceTicks(lo, hi, n) {
  var span = hi - lo, step = Math.pow(10, Math.floor(Math.log10(span / n)));
  var err = (span / n) / step;
  if (err >= 7.5) step *= 10; else if (err >= 3.5) step *= 5; else if (err >= 1.5) step *= 2;
  var out = [], t = Math.ceil(lo / step - 1e-9) * step;
  for (; t <= hi + step * 1e-9; t += step) out.push(+t.toPrecision(12));
  return { ticks: out, step: step };
}
function tickLabel(t, step) { return num(t, Math.max(0, -Math.floor(Math.log10(step) + 1e-9))); }
function fitWidth(box, w) {
  var bw = box.getBoundingClientRect().width;
  return Math.round(bw > 0 ? Math.min(w, Math.max(280, bw)) : w);
}

/* ---------- line plot with crosshair readout ---------- */
function linePlot(box, o) {
  var W0 = o.width || 540, H0 = o.height || 330, m = { t: 8, r: 12, b: 26, l: 40 };
  var W = fitWidth(box, W0), H = Math.round(H0 * Math.max(0.82, W / W0));
  var iw = W - m.l - m.r, ih = H - m.t - m.b;
  var X = function (x) { return m.l + (x - o.x[0]) / (o.x[1] - o.x[0]) * iw; };
  var Y = function (y) { return m.t + ih - (y - o.y[0]) / (o.y[1] - o.y[0]) * ih; };
  var plot = h("div", { class: "plot" });
  if (o.yLabel) box.append(h("p", { class: "ylab", math: o.yLabel }));
  box.append(plot);
  if (o.xLabel) box.append(h("p", { class: "xlab", math: o.xLabel }));
  var svg = s("svg", { class: "chart", viewBox: "0 0 " + W + " " + H, role: "img", "aria-label": o.aria || "" });
  var xt = niceTicks(o.x[0], o.x[1], o.xTicks || 6), yt = niceTicks(o.y[0], o.y[1], o.yTicks || 6);
  var grid = s("g", { class: "grid" });
  yt.ticks.forEach(function (t) { grid.append(s("line", { x1: m.l, x2: m.l + iw, y1: Y(t), y2: Y(t) })); });
  svg.append(grid);
  var ax = s("g", { class: "axis" });
  ax.append(s("line", { x1: m.l, x2: m.l + iw, y1: m.t + ih, y2: m.t + ih }));
  xt.ticks.forEach(function (t) { ax.append(s("text", { x: X(t), y: m.t + ih + 18, "text-anchor": "middle", text: tickLabel(t, xt.step) })); });
  yt.ticks.forEach(function (t) { ax.append(s("text", { x: m.l - 7, y: Y(t) + 4.5, "text-anchor": "end", text: tickLabel(t, yt.step) })); });
  svg.append(ax);
  var clipId = "c" + Math.random().toString(36).slice(2);
  svg.append(s("clipPath", { id: clipId }, s("rect", { x: m.l, y: m.t, width: iw, height: ih })));
  var layer = s("g", { "clip-path": "url(#" + clipId + ")" });
  (o.layers || []).forEach(function (L) {
    var d = "";
    if (L.segments) {
      var last = null;
      L.segments.forEach(function (sg) {
        var p0 = X(sg[0]).toFixed(2) + "," + Y(sg[1]).toFixed(2), p1 = X(sg[2]).toFixed(2) + "," + Y(sg[3]).toFixed(2);
        if (last && Math.abs(last[0] - sg[0]) < 1e-9 && Math.abs(last[1] - sg[1]) < 1e-9) d += "L" + p1;
        else d += "M" + p0 + "L" + p1;
        last = [sg[2], sg[3]];
      });
    } else if (L.points) {
      L.points.forEach(function (p, i) { d += (i ? "L" : "M") + X(p[0]).toFixed(2) + "," + Y(p[1]).toFixed(2); });
    }
    var path = s("path", { d: d, class: L.ref ? "ref" : (L.dashed ? "series dashed" : "series") });
    if (!L.ref) path.style.stroke = L.color;
    layer.append(path);
  });
  svg.append(layer);
  plot.append(svg);
  if (!o.readout) return;
  var tip = h("div", { class: "tip", role: "status" });
  plot.append(tip);
  var xh = s("line", { class: "xhair", y1: m.t, y2: m.t + ih, x1: -10, x2: -10, visibility: "hidden" });
  var dots = s("g");
  svg.append(xh, dots);
  var hit = s("rect", { class: "hit", x: m.l, y: m.t, width: iw, height: ih, tabindex: 0, "aria-label": (o.aria || "") + ". Use the left and right arrow keys to read values." });
  svg.append(hit);
  var cur = (o.x[0] + o.x[1]) / 2;
  function show(xv) {
    cur = Math.max(o.x[0], Math.min(o.x[1], xv));
    var rows = o.readout(cur);
    xh.setAttribute("x1", X(cur)); xh.setAttribute("x2", X(cur)); xh.setAttribute("visibility", "visible");
    while (dots.firstChild) dots.removeChild(dots.firstChild);
    tip.textContent = "";
    rows.forEach(function (r) {
      if (r.y !== undefined && r.color) dots.append(s("circle", { class: "dot", cx: X(cur), cy: Y(r.y), r: 4, fill: r.color }));
      var row = h("div", { class: "row" });
      if (r.color) { var k = h("i"); k.style.background = r.color; row.append(k); }
      row.append(h("span", { class: "v", text: r.value }), h("span", { class: "l", math: r.label }));
      tip.append(row);
    });
    var bw = plot.getBoundingClientRect().width, scale = bw / W, px = X(cur) * scale, tw = tip.offsetWidth;
    tip.style.left = (px + 14 + tw > bw ? Math.max(0, px - 14 - tw) : px + 14) + "px";
    tip.style.top = (m.t * scale + 4) + "px";
    tip.classList.add("on");
  }
  function hide() { xh.setAttribute("visibility", "hidden"); tip.classList.remove("on"); while (dots.firstChild) dots.removeChild(dots.firstChild); }
  hit.addEventListener("pointermove", function (ev) {
    var r = svg.getBoundingClientRect();
    show(o.x[0] + ((ev.clientX - r.left) * W / r.width - m.l) / iw * (o.x[1] - o.x[0]));
  });
  hit.addEventListener("pointerleave", hide);
  hit.addEventListener("blur", hide);
  hit.addEventListener("focus", function () { show(cur); });
  hit.addEventListener("keydown", function (ev) {
    var step = (o.x[1] - o.x[0]) / 100;
    if (ev.key === "ArrowRight") { show(cur + step); ev.preventDefault(); }
    if (ev.key === "ArrowLeft") { show(cur - step); ev.preventDefault(); }
  });
}
function interp(xs, ys, x) {
  if (x <= xs[0]) return ys[0];
  for (var i = 1; i < xs.length; i++) if (x <= xs[i]) {
    var t = (x - xs[i - 1]) / (xs[i] - xs[i - 1]);
    return ys[i - 1] + t * (ys[i] - ys[i - 1]);
  }
  return ys[ys.length - 1];
}
function segmentsOf(plot, xmin, xmax) {
  if (plot.segments) return plot.segments.filter(function (sg) { return sg[2] >= xmin && sg[0] <= xmax; });
  var out = [];
  for (var i = 0; i + 1 < plot.x.length; i++) out.push([plot.x[i], plot.f[i], plot.x[i + 1], plot.f[i + 1]]);
  return out;
}
function fAt(plot, x) {
  var sg = plot.segments;
  if (sg) for (var i = 0; i < sg.length; i++) if (x >= sg[i][0] && x <= sg[i][2]) {
    var t = (x - sg[i][0]) / ((sg[i][2] - sg[i][0]) || 1);
    return sg[i][1] + t * (sg[i][3] - sg[i][1]);
  }
  return interp(plot.x, plot.f, x);
}
function controllerPlot(box, e, sigma, opts) {
  opts = opts || {};
  var L = 6 * sigma, p = e.plot, col = cssVar("--s2"), cmp = opts.compare && opts.compare.plot ? opts.compare : null;
  var colCmp = cssVar("--s1");
  var ylo = Math.min(-L, Math.min.apply(null, p.f)), yhi = Math.max(L, Math.max.apply(null, p.f));
  var layers = [{ ref: true, points: [[-L, -L], [L, L]] }];
  if (cmp) {
    ylo = Math.min(ylo, Math.min.apply(null, cmp.plot.f));
    yhi = Math.max(yhi, Math.max.apply(null, cmp.plot.f));
    layers.push({ segments: segmentsOf(cmp.plot, -L, L), color: colCmp, dashed: true });
  }
  layers.push({ segments: segmentsOf(p, -L, L), color: col });
  linePlot(box, {
    height: opts.height || 350, x: [-L, L], y: [ylo, yhi],
    xLabel: "initial state $x_0$", yLabel: "$x_1 = f(x_0)$",
    aria: "First controller, " + plain(e.name) + ": x1 = f(x0) for x0 between " + (-L) + " and " + L,
    layers: layers,
    readout: function (x) {
      var fx = fAt(p, x);
      var rows = [{ value: num(fx, 3), label: "$= x_1$ at $x_0 = " + x.toFixed(2) + "$", y: fx, color: col }];
      if (cmp) {
        var rx = fAt(cmp.plot, x);
        rows.push({ value: num(rx, 3), label: "$= f_{\\mathrm{rec}}(x_0)$ record", y: rx, color: colCmp });
        rows.push({ value: num(fx - rx, 3), label: "$= \\Delta f$ (this − record)" });
      } else {
        rows.push({ value: num(fx - x, 3), label: "$= u_1 = x_1 - x_0$" });
      }
      return rows;
    }
  });
}
function secondControllerPlot(box, e, sigma, opts) {
  opts = opts || {};
  var p = e.plot, col = cssVar("--s2"), cmp = opts.compare && opts.compare.plot ? opts.compare : null;
  var colCmp = cssVar("--s1"), lo = p.y[0], hi = p.y[p.y.length - 1];
  var glo = Math.min.apply(null, p.g), ghi = Math.max.apply(null, p.g);
  var layers = [{ ref: true, points: [[lo, lo], [hi, hi]] }];
  if (cmp) {
    glo = Math.min(glo, Math.min.apply(null, cmp.plot.g));
    ghi = Math.max(ghi, Math.max.apply(null, cmp.plot.g));
    layers.push({ points: cmp.plot.y.map(function (y, i) { return [y, cmp.plot.g[i]]; }), color: colCmp, dashed: true });
  }
  layers.push({ points: p.y.map(function (y, i) { return [y, p.g[i]]; }), color: col });
  linePlot(box, {
    height: opts.height || 300, x: [lo, hi], y: [Math.min(glo, lo), Math.max(ghi, hi)],
    xLabel: "observation $y = x_1 + w$", yLabel: "$u_2 = g_f(y)$",
    aria: "Optimal second controller for " + plain(e.name),
    layers: layers,
    readout: function (y) {
      var g = interp(p.y, p.g, y);
      var rows = [{ value: num(g, 3), label: "$= g_f(y)$ at $y = " + y.toFixed(2) + "$", y: g, color: col }];
      if (cmp) {
        var rg = interp(cmp.plot.y, cmp.plot.g, y);
        rows.push({ value: num(rg, 3), label: "$= g_{\\mathrm{rec}}(y)$ record", y: rg, color: colCmp });
        rows.push({ value: num(g - rg, 3), label: "$= \\Delta g$ (this − record)" });
      }
      return rows;
    }
  });
}

/* ---------- home: 1968 to today convergence plot of upper and lower bounds on J*(0.2, 5) ---------- */
function boundYearX(b) {
  return /^\d{4}-\d{2}-\d{2}$/.test(b.date) ? dateToYear(b.date) : (+b.year) + 0.15;
}
/* The best verified cost, the best proven lower bound and how close they are, above the plot. */
function renderStanding() {
  var st = setting(D.benchmark), rec = recordOf(st), b = bestVerifiedBound(st), v = b.verification;
  var lo = shortCost(b.value_rounded_down), hi = shortCost(rec.result.cost), same = 0;
  while (same < hi.length && lo.charAt(same) === hi.charAt(same)) same++;
  same = Math.max(0, same - 2);  /* decimals, without the leading "0." */
  function cell(label, value, href, title, by) {
    return h("div", null, h("p", { class: "label", text: label }),
      h("p", { class: "value", title: title }, href ? h("a", { href: href, text: value }) : value), h("p", { class: "by" }, by));
  }
  var recHref = entryHref(st, rec.id), boundHref = entryHref(st, "bound/" + b.id);
  add(clear("standing"), [
    cell("Best controller", hi, recHref, "J(f) = " + fmtCost(rec.result.cost) + " ± " + errPlain(rec.result.error_estimate),
      [h("a", { href: recHref, text: shortAuthors(rec.authors || []) }), h("br"), evidenceTag("Numerically verified")]),
    cell("Best proven lower bound", b.display, boundHref, b.full_value,
      [h("a", { href: boundHref, text: shortAuthors(b.authors) }), h("br"), evidenceTag(b.evidence, null, true), v && v.url ? [" (", linkOrText(v.verified_by, v.url), ")"] : null]),
    same >= 4 ? cell("Agreement", same + " decimals", null, null, "The lowest possible cost lies between the two.")
      : cell("Gap", num(rec.result.cost - b.value_rounded_down, 4), null, null, "The lowest possible cost lies between the two.")]);
}
function monthYear(date) {
  var p = String(date).split("-");
  return p.length < 2 ? p[0] : ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][+p[1] - 1] + " " + p[0];
}
function renderProgress() {
  var box = clear("progress-plot");
  var st = setting(D.benchmark), rec = recordOf(st);
  var bestB = bestVerifiedBound(st), bestClB = bestUnverifiedBound(st);

  /* Upper-bound milestone frontier from all verified entries + non-disputed published claims. */
  var ubRaw = [];
  st.entries.forEach(function (e) {
    ubRaw.push({ x: e.verified_on ? (+e.date.slice(0, 4)) + 0.05 : dateToYear(e.date), y: e.result.cost,
      label: shortAuthors(e.authors || []), date: shownDate(e), val: shortCost(e.result.cost), kind: "verified" });
  });
  D.literature.filter(function (r) { return r.setting === D.benchmark && !r.verified_by && !r.disputed; }).forEach(function (r) {
    ubRaw.push({ x: r.year + 0.05, y: r.reported_cost, label: shortAuthors(r.authors), date: String(r.year),
      val: shortPrinted(fmtReported(r)), kind: "claimed" });
  });
  ubRaw.sort(function (a, b) { return (a.x - b.x) || (b.y - a.y); });
  var ubFront = [], bestU = Infinity;
  ubRaw.forEach(function (p) {
    if (p.y < bestU - 1e-12) { bestU = p.y; ubFront.push(p); }
  });
  var recX = dateToYear(rec.date);
  if (!ubFront.length || ubFront[ubFront.length - 1].x < recX) {
    ubFront.push({ x: recX, y: rec.result.cost, label: shortAuthors(rec.authors || []), date: rec.date,
      val: shortCost(rec.result.cost), kind: "verified" });
  }

  /* Proven lower-bound frontier (Peer-reviewed, Lean-verified, Numerically verified). */
  var lbRaw = allLowerBounds(st).filter(function (b) { return !b.disputed && VERIFIED_BOUND_LEVELS[b.evidence]; })
    .map(function (b) {
      return { x: boundYearX(b), y: b.value_rounded_down, label: b.parametric ? b.name.split(",")[0] : shortAuthors(b.authors),
        date: b.date, val: b.display, evidence: b.evidence };
    }).sort(function (a, b) { return (a.x - b.x) || (a.y - b.y); });
  var lbFront = [], bestL = -Infinity;
  lbRaw.forEach(function (p) {
    if (p.y > bestL + 1e-12) { bestL = p.y; lbFront.push(p); }
  });

  var x0 = 1966, xEnd = Math.max(ubFront[ubFront.length - 1].x, lbFront[lbFront.length - 1].x, bestClB ? boundYearX(bestClB) : 2026);
  var x1 = Math.ceil(xEnd) + 2;

  /* The best linear cost, 0.96, is far above everything since: the axis stops above the first nonlinear design,
     and the line of upper bounds comes in from the top. */
  var yTop = ubFront.length > 1 ? Math.ceil((ubFront[1].y + 0.06) * 20) / 20 : 1;
  var W = fitWidth(box, 1060), H = Math.round(300 * Math.max(0.86, Math.min(1, W / 800)));
  var m = { t: 26, r: 52, b: 30, l: 48 }, iw = W - m.l - m.r, ih = H - m.t - m.b;
  var X = function (x) { return m.l + (x - x0) / (x1 - x0) * iw; };
  var Y = function (y) { return m.t + ih - Math.min(y / yTop, 1.04) * ih; };
  var ink = cssVar("--ink");

  var plot = h("div", { class: "plot" });
  box.append(plot);
  var svg = s("svg", { class: "chart", viewBox: "0 0 " + W + " " + H, role: "img",
    "aria-label": "Upper and lower bounds on J*(0.2, 5) from 1968 to today. Upper bounds fall from 0.96 to " + shortCost(rec.result.cost) + "; proven lower bounds rise from 0.02089 to " + (bestB ? bestB.display : fmtBound(st.lower_bounds.best_value)) + "." });

  /* Arrowhead marker for axes */
  var mkId = "arr-" + Math.random().toString(36).slice(2);
  svg.append(s("defs", null,
    s("marker", { id: mkId, viewBox: "0 0 10 10", refX: 8, refY: 5, markerWidth: 6.5, markerHeight: 6.5, orient: "auto" },
      s("path", { d: "M 0 1.5 L 9 5 L 0 8.5 z", fill: ink }))));

  /* Light horizontal gridlines (skip 0.0 on the axis) */
  var yt = niceTicks(0, yTop, 5).ticks;
  var grid = s("g", { class: "grid" });
  yt.filter(function (t) { return t > 0; }).forEach(function (t) {
    var gl = s("line", { x1: m.l, x2: m.l + iw, y1: Y(t), y2: Y(t) });
    gl.style.opacity = "0.55";
    grid.append(gl);
  });
  svg.append(grid);

  var lin = entry(st, "affine-optimal");

  /* Helper to sample a step frontier at any year t */
  function stepAt(pts, t) {
    var cur = null;
    for (var i = 0; i < pts.length; i++) {
      if (pts[i].x <= t) cur = pts[i]; else break;
    }
    return cur;
  }
  function stepPath(pts, endX) {
    var d = "";
    pts.forEach(function (p, i) {
      if (i === 0) d += "M" + X(p.x).toFixed(1) + "," + Y(p.y).toFixed(1);
      else d += "L" + X(p.x).toFixed(1) + "," + Y(pts[i - 1].y).toFixed(1) + "L" + X(p.x).toFixed(1) + "," + Y(p.y).toFixed(1);
    });
    if (pts.length) d += "L" + X(endX).toFixed(1) + "," + Y(pts[pts.length - 1].y).toFixed(1);
    return d;
  }

  /* Shaded feasible region between upper frontier and proven lower frontier */
  if (ubFront.length && lbFront.length) {
    var xStart = Math.max(ubFront[0].x, lbFront[0].x);
    var topVerts = [], botVerts = [];
    var xs = {};
    ubFront.forEach(function (p) { if (p.x >= xStart) xs[p.x] = 1; });
    lbFront.forEach(function (p) { if (p.x >= xStart) xs[p.x] = 1; });
    xs[xStart] = 1; xs[xEnd] = 1;
    var sortedX = Object.keys(xs).map(Number).sort(function (a, b) { return a - b; });
    sortedX.forEach(function (tx, i) {
      var uPrev = i > 0 ? stepAt(ubFront, sortedX[i - 1]) : null;
      var lPrev = i > 0 ? stepAt(lbFront, sortedX[i - 1]) : null;
      var uCur = stepAt(ubFront, tx), lCur = stepAt(lbFront, tx);
      if (uPrev && uCur && uPrev.y !== uCur.y) topVerts.push([tx, uPrev.y]);
      if (uCur) topVerts.push([tx, uCur.y]);
      if (lPrev && lCur && lPrev.y !== lCur.y) botVerts.push([tx, lPrev.y]);
      if (lCur) botVerts.push([tx, lCur.y]);
    });
    var polyPts = topVerts.concat(botVerts.slice().reverse()).map(function (p) {
      return X(p[0]).toFixed(1) + "," + Y(p[1]).toFixed(1);
    }).join(" ");
    svg.append(s("polygon", { points: polyPts, fill: cssVar("--wash") }));
  }

  /* Axes with arrows and crisp ticks */
  var ax = s("g", { class: "axis" });
  ax.append(s("line", { x1: m.l, x2: m.l + iw + 12, y1: m.t + ih, y2: m.t + ih, "marker-end": "url(#" + mkId + ")" }));
  ax.append(s("line", { x1: m.l, x2: m.l, y1: m.t + ih, y2: m.t - 12, "marker-end": "url(#" + mkId + ")" }));
  yearTicks(1970, Math.floor(x1) - 1, 10).forEach(function (yr) {
    ax.append(s("line", { x1: X(yr), x2: X(yr), y1: m.t + ih, y2: m.t + ih + 4 }));
    ax.append(s("text", { x: X(yr), y: m.t + ih + 19, "text-anchor": "middle", text: String(yr) }));
  });
  yt.forEach(function (t) {
    ax.append(s("line", { x1: m.l - 4, x2: m.l, y1: Y(t), y2: Y(t) }));
    ax.append(s("text", { x: m.l - 9, y: Y(t) + 4.5, "text-anchor": "end", text: t.toFixed(1) }));
  });
  var yLbl = s("text", { x: m.l, y: m.t - 16, "text-anchor": "middle", text: "J" });
  yLbl.style.fontStyle = "italic";
  ax.append(yLbl);
  ax.append(s("text", { x: m.l + iw + 18, y: m.t + ih + 4, "text-anchor": "start", text: "year" }));
  svg.append(ax);

  /* Upper bound step line */
  var colU = cssVar("--s2"), colPeer = cssVar("--good"), colLean = cssVar("--lean"), colClaim = cssVar("--s1");
  var uPath = s("path", { d: stepPath(ubFront, xEnd), class: "series" });
  uPath.style.stroke = colU;
  svg.append(uPath);

  /* Lower bound step line, colored by evidence segment (peer-reviewed green, lean-verified violet) */
  for (var i = 0; i < lbFront.length; i++) {
    var p = lbFront[i], nextX = i + 1 < lbFront.length ? lbFront[i + 1].x : xEnd;
    var segCol = p.evidence === "Lean-verified" ? colLean : (p.evidence === "Numerically verified" ? colU : colPeer);
    if (i > 0) {
      var vSeg = s("path", { d: "M" + X(p.x).toFixed(1) + "," + Y(lbFront[i - 1].y).toFixed(1) + "L" + X(p.x).toFixed(1) + "," + Y(p.y).toFixed(1), class: "series" });
      vSeg.style.stroke = segCol;
      svg.append(vSeg);
    }
    var hSeg = s("path", { d: "M" + X(p.x).toFixed(1) + "," + Y(p.y).toFixed(1) + "L" + X(nextX).toFixed(1) + "," + Y(p.y).toFixed(1), class: "series" });
    hSeg.style.stroke = segCol;
    svg.append(hSeg);
  }

  /* Sparse milestone dots */
  var ubDots = ubFront.filter(function (p, idx) {
    if (idx === 0 || idx === ubFront.length - 1) return true;
    return Math.abs(ubFront[idx - 1].y - p.y) >= 0.015;
  });
  ubDots = ubDots.filter(function (p) { return p.y <= yTop; });
  ubDots.forEach(function (p) {
    svg.append(s("circle", { class: "dot", cx: X(p.x), cy: Y(p.y), r: 3.8, fill: colU }));
  });
  lbFront.forEach(function (p) {
    var c = p.evidence === "Lean-verified" ? colLean : (p.evidence === "Numerically verified" ? colU : colPeer);
    svg.append(s("circle", { class: "dot", cx: X(p.x), cy: Y(p.y), r: 3.8, fill: c }));
  });
  var hasClaim = bestClB && (!bestB || bestClB.value > bestB.value_rounded_down);
  var unvIsLean = !!(bestClB && bestClB.evidence === "Lean (author-checked)");
  var colUnv = unvIsLean ? colLean : colClaim;
  if (hasClaim) {
    var cx = X(boundYearX(bestClB)), cy = Y(bestClB.value);
    var cTick = s("line", { x1: cx - 7, x2: cx + 7, y1: cy, y2: cy, stroke: colUnv, "stroke-width": 2, "stroke-dasharray": "4 2" });
    svg.append(cTick);
    svg.append(s("circle", { class: unvIsLean ? "dot ring-lean" : "dot", cx: cx, cy: cy, r: 3.8, fill: unvIsLean ? cssVar("--page") : colUnv }));
  }

  /* What each line is, written on it, and who found each better controller */
  var labels = s("g", { class: "linelabels" }), wide = W >= 720;
  function put(x, y, text, color, anchor, bold, shaded) {
    var t = s("text", { class: shaded ? "lbl shaded" : "lbl", x: x, y: y, "text-anchor": anchor || "start", text: text });
    if (color) t.style.fill = color;
    if (bold) t.style.fontWeight = "700";
    labels.append(t);
  }
  var xIn = X(ubFront[0].x) + 12, first = ubDots[0], lbLast = lbFront[lbFront.length - 1];
  if (lin) put(xIn, m.t + 2, (wide ? "best linear controller: " : "best linear: ") + lin.result.cost.toFixed(2) + " ↑");
  put(xIn, Y(first.y) + (wide ? 20 : 38), "Best controller", colU, "start", true, true);
  put(xIn, Y(lbFront[0].y) - 9, wide ? "Best proven lower bound" : "Proven lower bound", lbFront[0].evidence === "Lean-verified" ? colLean : colPeer, "start", true, true);
  if (wide) {
    ubDots.slice(0, -1).forEach(function (p, i) {
      var close = i > 0 && X(p.x) - X(ubDots[i - 1].x) < 120;  /* then its label goes below the line */
      put(X(p.x) + (i ? 8 : 12), Y(p.y) + (close ? 20 : -9), p.label + ", " + p.date, null, "start", false, close);
    });
  }
  if (lbLast.evidence === "Lean-verified" && lbFront.length > 1) {
    put(X(lbLast.x) - 10, Y(lbLast.y * (wide ? 0.45 : 0.62)), "Lean-verified" + (wide ? " lower bounds" : "") + ", " + monthYear(lbLast.date), colLean, "end", true, true);
  }
  svg.append(labels);

  /* Single clean callout where the bounds meet: best proven lower bound (rounded down) and record cost */
  if (W >= 520) {
    var loTxt = (Math.floor(bestL * 1e4) / 1e4).toFixed(4), hiTxt = rec.result.cost.toFixed(4);
    svg.append(s("text", { class: "lbl", x: X(xEnd) - 8, y: Y(rec.result.cost) - 11, "text-anchor": "end",
      text: monthYear(lbLast.date > rec.date ? lbLast.date : rec.date) + ": " + (loTxt === hiTxt ? "both bounds " + hiTxt : loTxt + " to " + hiTxt) }));
  }

  /* Interactive crosshair scrubbing across 1968 to today */
  var tip = h("div", { class: "tip", role: "status" });
  plot.append(svg, tip);
  var xh = s("line", { class: "xhair", y1: m.t, y2: m.t + ih, x1: -10, x2: -10, visibility: "hidden" });
  var hiDots = s("g");
  svg.append(xh, hiDots);
  var hit = s("rect", { class: "hit", x: m.l, y: m.t, width: iw, height: ih, tabindex: 0,
    "aria-label": "Bounds on J*(0.2, 5) by year. Use left and right arrow keys to read values." });
  svg.append(hit);

  var cur = xEnd;
  function show(xv) {
    cur = Math.max(1968, Math.min(xEnd, xv));
    var u = stepAt(ubFront, cur), l = stepAt(lbFront, cur);
    xh.setAttribute("x1", X(cur)); xh.setAttribute("x2", X(cur)); xh.setAttribute("visibility", "visible");
    while (hiDots.firstChild) hiDots.removeChild(hiDots.firstChild);
    tip.textContent = "";
    var yrLabel = cur >= 2026.9 ? "Dec 2026" : String(Math.floor(cur));
    tip.append(h("div", { class: "l", text: yrLabel }));
    if (u) {
      hiDots.append(s("circle", { class: "dot", cx: X(cur), cy: Y(u.y), r: 4.5, fill: colU }));
      var ru = h("div", { class: "row" }); var ku = h("i"); ku.style.background = colU;
      ru.append(ku, h("span", { class: "v", text: u.val }), h("span", { class: "l", text: "upper (" + u.label + ", " + u.date + ")" }));
      tip.append(ru);
    }
    if (l) {
      var lc = l.evidence === "Lean-verified" ? colLean : (l.evidence === "Numerically verified" ? colU : colPeer);
      hiDots.append(s("circle", { class: "dot", cx: X(cur), cy: Y(l.y), r: 4.5, fill: lc }));
      var rl = h("div", { class: "row" }); var kl = h("i"); kl.style.background = lc;
      rl.append(kl, h("span", { class: "v", text: l.val }), h("span", { class: "l", text: l.evidence.toLowerCase() + " (" + l.label + ", " + l.date + ")" }));
      tip.append(rl);
    }
    if (hasClaim && cur >= boundYearX(bestClB) - 0.15) {
      var rc = h("div", { class: "row" }); var kc = h("i"); kc.style.background = colUnv;
      var clLbl = bestClB.evidence === "Claimed" ? "claimed" : bestClB.evidence;
      rc.append(kc, h("span", { class: "v", text: bestClB.display }), h("span", { class: "l", text: clLbl + " (" + shortAuthors(bestClB.authors) + ", " + bestClB.date + ")" }));
      tip.append(rc);
    }
    if (u && l && l.y > 0) {
      tip.append(h("div", { class: "l", text: "Proven gap: " + (u.y - l.y).toFixed(4) + " (" + (u.y / l.y).toFixed(2) + "×)" }));
    }
    var bw = plot.getBoundingClientRect().width, sc = bw / W, px = X(cur) * sc, tw = tip.offsetWidth;
    tip.style.left = (px + 14 + tw > bw ? Math.max(0, px - 14 - tw) : px + 14) + "px";
    tip.style.top = (m.t * sc + 6) + "px";
    tip.classList.add("on");
  }
  function hide() { xh.setAttribute("visibility", "hidden"); tip.classList.remove("on"); while (hiDots.firstChild) hiDots.removeChild(hiDots.firstChild); }
  hit.addEventListener("pointermove", function (ev) {
    var r = svg.getBoundingClientRect();
    show(x0 + ((ev.clientX - r.left) * W / r.width - m.l) / iw * (x1 - x0));
  });
  hit.addEventListener("pointerleave", hide);
  hit.addEventListener("blur", hide);
  hit.addEventListener("focus", function () { show(cur); });
  hit.addEventListener("keydown", function (ev) {
    if (ev.key === "ArrowRight") { show(cur + 1); ev.preventDefault(); }
    if (ev.key === "ArrowLeft") { show(cur - 1); ev.preventDefault(); }
  });

  var cap = clear("progress-cap");
  cap.append(rich([
    "$J^\\star(0.2, 5)$ is the lowest possible cost at the benchmark, $k = 0.2$ and $\\sigma = 5$ (", { href: "problem.html", text: "the problem" }, "). Each year it could still be anywhere in the shaded region. ",
    hasClaim ? "The dashed mark is a higher lower bound that is " + (unvIsLean ? "checked in Lean by its authors only. " : "claimed but not verified. ") : null,
    "Hover, or use the arrow keys, to read the values of a year."
  ]));
}

/* home: recent updates (data/news.json) */
function renderNews(n) {
  var sec = document.getElementById("news"), ul = document.getElementById("news-list");
  if (!sec || !ul) return;
  var items = (D.news || []).slice(0, n || 4);
  if (!items.length) { sec.hidden = true; return; }
  sec.hidden = false;
  ul.textContent = "";
  items.forEach(function (it) {
    var body = h("div", null, mt(it.text));
    if (it.link) {
      body.append(" ", h("a", { class: "morelink", href: it.link, text: (it.link_text || "Details") + " →" }));
    }
    ul.append(h("li", null, h("span", { class: "date", text: it.date }), body));
  });
}

/* home: top lower bounds at the benchmark, ranked exactly as on the leaderboard page */
function ineqValueCell(prefixTex, text, suffixTex, title) {
  var i = text.indexOf(".");
  return h("td", { class: "val", title: title || null },
    prefixTex ? h("span", { class: "ineq pre" }, tex(prefixTex)) : null,
    h("span", { class: "cost" }, h("span", { class: "ip", text: i < 0 ? text : text.slice(0, i) }), i < 0 ? null : h("span", { text: text.slice(i) })),
    suffixTex ? h("span", { class: "ineq post" }, tex(suffixTex)) : null);
}
/* the address of an entry on the leaderboard page, which opens its details; a bound's id comes after "bound/" */
function entryHref(st, id) { return "leaderboard.html#" + st.id + "/" + encodeEntryPath(id); }
function renderTopBounds(n) {
  var tb = document.getElementById("top-bound-rows");
  if (!tb) return;
  tb.textContent = "";
  var st = setting(D.benchmark);
  var suffix = "\\le J^\\star(" + st.k + ",\\," + st.sigma + ")";
  var active = allLowerBounds(st).filter(function (b) { return !b.disputed; });
  rankedBounds(active).slice(0, n).forEach(function (b) {
    var valTip = b.parametric ? "Rounded down from " + b.full_value : "As reported: " + b.full_value;
    var href = entryHref(st, "bound/" + b.id);
    var nameCell = b.parametric
      ? h("td", { class: "ctrl", title: plain(b.name) }, h("a", { href: href, text: b.name }), " ", h("a", { href: "problem.html#eq-" + b.equation, text: "(" + b.equation + ")" }))
      : h("td", { class: "ctrl", title: plain(b.name) }, h("a", { href: href, math: shortLabel(b.name) }));
    tb.append(h("tr", null,
      h("td", { class: "num", text: String(b.rank) }),
      ineqValueCell(null, b.display, suffix, valTip),
      h("td", { class: "evid" }, evidenceTag(b.evidence, null, true)),
      nameCell,
      h("td", null, h("a", { href: href, text: shortAuthors(b.authors) }), aiTag(b.ai_assistance)),
      h("td", { class: "nowrap", text: b.date })));
  });
  alignValues(tb);
}

/* home: the top of the benchmark leaderboard, ranked exactly as on the leaderboard page; the names open the
   details there */
function renderTop(n) {
  var st = setting(D.benchmark), tb = clear("top-rows");
  var prefix = "J^\\star(" + st.k + ",\\," + st.sigma + ") \\le";
  var claims = D.literature.filter(function (r) { return r.setting === st.id && !r.verified_by && !r.disputed; });
  var all = ranked(st.entries.map(function (e) { return { cost: e.result.cost, e: e }; })
    .concat(claims.map(function (p) { return { cost: p.reported_cost, p: p }; })), st);
  all.slice(0, n).forEach(function (x) {
    var e = x.e, p = x.p, href = entryHref(st, (e || p).id);
    tb.append(h("tr", null,
      h("td", { class: "num", text: String(x.rank) }),
      e ? ineqValueCell(prefix, shortCost(e.result.cost), null, "J(f) = " + fmtCost(e.result.cost) + " ± " + errPlain(e.result.error_estimate))
        : ineqValueCell(prefix, shortPrinted(fmtReported(p)), null, "As printed: " + fmtReported(p)),
      h("td", { class: "evid" }, evidenceTag(e ? "Numerically verified" : "Claimed"),
        e && e.id === st.record_id ? [" ", tagLabel("record", "record", "Record: the first verified entry to reach this cost, under the record rule on the Verification page")] : null),
      h("td", { class: "ctrl", title: plain(e ? e.name : p.method) }, h("a", { href: href, math: e ? entryLabel(e) : shortLabel(p.method) })),
      h("td", null, h("a", { href: href, text: shortAuthors(e ? e.authors || [] : p.authors) }), aiTag(e ? e.ai_assistance : p.ai_assistance)),
      h("td", { class: "nowrap", text: e ? shownDate(e) : String(p.year) })));
  });
  alignValues(tb);
}

/* ---------- leaderboard: controllers ranked by cost and lower bounds ranked by value, each with an evidence level.
   The address keeps the setting: leaderboard.html#k0.50_s5. ---------- */
var current = null;
var pendingOpenEntry = null;
var unfolded = { controllers: true, bounds: true };  /* which of the two leaderboards are open */
/* A paper's cost exactly as printed, without digits the paper did not give. */
function fmtReported(r) { return r.reported_as || String(r.reported_cost); }
function parseBoardHash() {
  var raw = decodeURIComponent(location.hash.slice(1));
  if (!raw) return { settingId: null, entryId: null, view: null };
  if (raw === "lower-bounds") return { settingId: null, entryId: null, view: "bounds" };
  if (raw === "controllers") return { settingId: null, entryId: null, view: "controllers" };
  var parts = raw.split("/");
  var sid = parts[0] && setting(parts[0]) ? parts[0] : null;
  var eid = sid && parts[1] ? parts.slice(1).join("/") : null;
  return { settingId: sid, entryId: eid, view: null };
}
/* A folded leaderboard keeps its heading, which opens it again. The All / Controllers / Lower bounds buttons
   are shortcuts to the same state: one leaderboard open and the other folded, or both open. */
function applyFolds() {
  var c = unfolded.controllers, b = unfolded.bounds;
  document.getElementById("controllers-sec").classList.toggle("folded", !c);
  document.getElementById("bounds-sec").classList.toggle("folded", !b);
  document.getElementById("fold-controllers").setAttribute("aria-expanded", String(c));
  document.getElementById("fold-bounds").setAttribute("aria-expanded", String(b));
  document.getElementById("view-all").setAttribute("aria-pressed", String(c && b));
  document.getElementById("view-controllers").setAttribute("aria-pressed", String(c && !b));
  document.getElementById("view-bounds").setAttribute("aria-pressed", String(b && !c));
}
function showBoards(view) {
  unfolded = { controllers: view !== "bounds", bounds: view !== "controllers" };
  applyFolds();
}
function openEntryRow(eid) {
  if (!eid) return;
  var isBound = eid.indexOf("bound/") === 0;
  unfolded[isBound ? "bounds" : "controllers"] = true;
  applyFolds();
  var selector = isBound ? "#bound-rows > tr[data-bound-id]" : "#board-rows > tr[data-entry-id]";
  var attr = isBound ? "data-bound-id" : "data-entry-id";
  var targetId = isBound ? eid.slice(6) : eid;
  var rows = document.querySelectorAll(selector);
  for (var i = 0; i < rows.length; i++) {
    if (rows[i].getAttribute(attr) === targetId) {
      var btn = rows[i].querySelector("button.rowtoggle");
      if (btn && btn.getAttribute("aria-expanded") !== "true") btn.click();
      rows[i].scrollIntoView({ behavior: "smooth", block: "nearest" });
      return;
    }
  }
}
function initLeaderboard() {
  var parsed = parseBoardHash();
  current = parsed.settingId || D.benchmark;
  pendingOpenEntry = parsed.entryId;
  showBoards(parsed.view || "all");
  var sel = clear("setting");
  D.settings.forEach(function (st) {
    sel.append(h("option", { value: st.id, text: (st.id === D.benchmark ? "Benchmark, " : "") + "k = " + st.k + ", σ = " + st.sigma }));
  });
  sel.value = current;
  sel.addEventListener("change", function () { selectSetting(sel.value); });
  [["view-all", "all"], ["view-controllers", "controllers"], ["view-bounds", "bounds"]].forEach(function (pair) {
    document.getElementById(pair[0]).addEventListener("click", function () { showBoards(pair[1]); });
  });
  ["controllers", "bounds"].forEach(function (k) {
    document.getElementById("fold-" + k).addEventListener("click", function () { unfolded[k] = !unfolded[k]; applyFolds(); });
  });
  /* The menu in the top bar works even when the address already ends in the chosen section. */
  document.querySelectorAll(".submenu a").forEach(function (a) {
    a.addEventListener("click", function () { showBoards(a.hash === "#lower-bounds" ? "bounds" : "controllers"); });
  });
  ["show-claimed", "show-verified", "show-disputed",
   "show-bound-peer", "show-bound-lean", "show-bound-numerical", "show-bound-lean-author", "show-bound-claimed", "show-bound-disputed"].forEach(function (id) {
    var el = document.getElementById(id);
    if (el) el.addEventListener("change", renderBoard);
  });
  renderBoard();
  window.addEventListener("hashchange", function () {
    var next = parseBoardHash();
    if (next.view) { showBoards(next.view); return; }
    if (next.settingId) {
      pendingOpenEntry = next.entryId;
      if (next.settingId !== current) { sel.value = next.settingId; selectSetting(next.settingId, next.entryId); }
      else if (next.entryId) { openEntryRow(next.entryId); pendingOpenEntry = null; }
    }
  });
}
function encodeEntryPath(entryId) {
  return String(entryId).split("/").map(encodeURIComponent).join("/");
}
function selectSetting(id, entryId) {
  current = id;
  try { history.replaceState(null, "", "#" + id + (entryId ? "/" + encodeEntryPath(entryId) : "")); } catch (e) { /* some browsers refuse this for files opened from disk */ }
  renderBoard();
}
/* "A, B" stays as it is; three or more authors become "A et al." (the full list is in Details). */
function shortAuthors(list) {
  var names = Array.isArray(list) ? list : String(list).split(", ");
  return names.length > 2 ? names[0] + " et al." : names.join(", ");
}
/* An evidence level opens the evidence behind the entry: the controller file of a verified cost, the paper of
   a claimed cost or of a lower bound. Its tooltip says what the level means. */
var EVIDENCE = {
  "Numerically verified": { cls: "numerical", tip: "Numerically verified: recomputed here from this controller file" },
  "Lean-verified": { cls: "lean", tip: "Lean-verified: formal Lean proof (standard axioms only) independently replayed and audited here" },
  "Lean (author-checked)": { cls: "lean-author", tip: "Lean (author-checked): public Lean 4 proof and author replay/axiom records; independent replay and audit here pending" },
  "Claimed": { cls: "claimed", tip: "Claimed: printed in this paper, not checked here" },
  "Peer-reviewed": { cls: "peer", tip: "Peer-reviewed: the proof is published; the value is computed here and rounded down" }
};
var BOUND_EVIDENCE = {
  "Peer-reviewed": { cls: "peer", tip: "Peer-reviewed: proved in a peer-reviewed paper" },
  "Lean-verified": { cls: "lean", tip: "Lean-verified: formal Lean proof (standard axioms only) independently replayed and audited here" },
  "Numerically verified": { cls: "numerical", tip: "Numerically verified: computer-assisted bound independently replayed here" },
  "Lean (author-checked)": { cls: "lean-author", tip: "Lean (author-checked): public Lean 4 proof and author replay/axiom records; independent replay and audit here pending" },
  "Claimed": { cls: "claimed", tip: "Claimed: stated in a preprint or manuscript, not yet peer-reviewed or independently verified here" }
};
function evidenceTag(level, href, isBound) {
  var map = isBound ? BOUND_EVIDENCE : EVIDENCE;
  var ev = map[level] || EVIDENCE[level] || { cls: "", tip: level };
  return h(href ? "a" : "span", { class: "ev " + ev.cls, href: href || null, rel: href ? "noopener" : null, title: ev.tip, text: level });
}
function tagLabel(text, cls, title, href) {
  return h(href ? "a" : "span", { class: "tag" + (cls ? " " + cls : ""), href: href || null, rel: href ? "noopener" : null, title: title, text: text });
}
/* An entry whose authors say an AI model helped ("ai_assistance" in its file, or in data/literature.json for a
   paper) is tagged after the names; the tooltip and the details say which model and what it did. */
function aiTag(text) { return text ? [" ", tagLabel("AI-assisted", "ai", "AI-assisted: " + plain(text))] : null; }
/* A name links to a page about the person when data/site.json lists one under "people", and otherwise to the
   paper or code the entry comes from. */
function authorLink(names, url) {
  var list = Array.isArray(names) ? names : String(names).split(", "), people = D.site.people || {};
  var href = (list.length === 1 && safeHref(people[list[0]])) || safeHref(url);
  return href ? h("a", { href: href, rel: "noopener", text: shortAuthors(list) }) : shortAuthors(list);
}
/* The table shows a name up to its first comma, bracket or formula; the full name is in the tooltip and in Details. */
function shortLabel(str) {
  var full = String(str), cut = full.search(/,\s| \(| \$/), out = cut > 0 ? full.slice(0, cut) : full;
  return out.split("$").length % 2 ? out : full;
}
/* A value cell. The integer part sits in a box as wide as the widest in its column (see alignValues), so the
   decimal points line up in a left-aligned column: the digits of Latin Modern all have the same width. */
function valueCell(text, title) {
  var i = text.indexOf(".");
  return h("td", { class: "val", title: title || null },
    h("span", { class: "cost" }, h("span", { class: "ip", text: i < 0 ? text : text.slice(0, i) }), i < 0 ? null : h("span", { text: text.slice(i) })));
}
function alignValues(tbody) {
  var w = 1;
  tbody.querySelectorAll(".ip").forEach(function (e) { w = Math.max(w, e.textContent.length); });
  tbody.style.setProperty("--ip", w + "ch");
}
function intervalTex(lo, hi) {
  return (lo === null ? "(-\\infty" : "[" + lo.toFixed(2)) + ",\\ " + (hi === null ? "\\infty" : hi.toFixed(2)) + ")";
}
/* At most 12 steps are listed: for an odd f the steps reaching x0 > 0, and if there are more than 12,
   the 12 most probable, in order of x0. The caption says how many there are. */
function stepsTable(e) {
  var sp = e.steps;
  if (!sp || !sp.steps.length) return null;
  var rows = sp.steps;
  if (sp.odd) rows = rows.filter(function (x) { return x.hi === null || x.hi > 1e-9; });
  if (!rows.length) return null;
  var total = sp.odd ? Math.ceil(sp.n_steps / 2) : sp.n_steps;
  if (rows.length > 12) {
    var cut = rows.map(function (x) { return x.prob; }).sort(function (a, b) { return b - a; })[11];
    rows = rows.filter(function (x) { return x.prob >= cut; }).slice(0, 12);
  }
  var count = rows.length < total ? " The " + rows.length + " most probable of these " + total + " are listed." : "";
  var tb = h("tbody");
  rows.forEach(function (x) {
    tb.append(h("tr", null, h("td", null, tex(intervalTex(x.lo, x.hi))), h("td", { text: x.prob.toFixed(6) }), h("td", { text: num(Math.abs(x.level) < 5e-7 ? 0 : x.level, 4) })));
  });
  return h("div", null,
    h("p", { class: "cap above", math: "Steps of $f$, the maximal intervals without a jump" + (sp.odd ? ". $f$ is odd, so only steps reaching $x_0 > 0$ are listed." : ".") + count }),
    h("table", { class: "mini" }, h("thead", null, h("tr", null, h("th", { math: "$x_0 \\in$" }), h("th", { text: "probability" }), h("th", { math: "$\\mathbb{E}[x_1 \\mid \\text{step}]$" }))), tb));
}
/* A click anywhere on a row opens its details in a row underneath, and a second click closes them. Clicks on
   a link, or while selecting text, are left alone. The "Details" control at the end of the row is a button, so the
   details can also be opened from the keyboard. */
function withDetails(row, label, build) {
  var open = null;
  var btn = h("button", { class: "rowtoggle", type: "button", "aria-expanded": "false", "aria-label": "Details: " + plain(label) },
    h("span", { text: "Details" }), s("svg", { viewBox: "0 0 16 16", "aria-hidden": "true" }, s("path", { d: "M4 6l4 4 4-4" })));
  function toggle() {
    if (open) { open.remove(); open = null; btn.setAttribute("aria-expanded", "false"); row.classList.remove("open"); return; }
    btn.setAttribute("aria-expanded", "true");
    row.classList.add("open");
    var parts = build();
    open = h("tr", { class: "detail" }, h("td", { colspan: row.children.length }, parts.node));
    row.after(open);
    if (parts.after) parts.after();
  }
  btn.addEventListener("click", toggle);
  row.addEventListener("click", function (ev) {
    if (ev.target.closest("a, button") || String(window.getSelection ? window.getSelection() : "")) return;
    toggle();
  });
  row.classList.add("expandable");
  row.append(h("td", { class: "go" }, btn));
  return row;
}
/* A controller taken from a paper (it has a verified_on date) is dated by the paper's year, like a claim;
   a new result by its full date. */
/* An entry made by code in this repository (the reference optimizer) is this site's own baseline: the tables
   name it by its short name, marked "(this site)". Its authors and AI note are shown as for any entry. */
function siteOwn(e) { return !!(e && e.source && e.source.kind === "code" && e.source.url && !/^https?:\/\//i.test(e.source.url)); }
function entryLabel(e) {
  if (!siteOwn(e)) return shortLabel(e.name);
  var n = e.short_name || shortLabel(e.name);
  return n.charAt(0).toUpperCase() + n.slice(1) + " (this site)";
}
function shownDate(e) { return e.verified_on ? e.date.slice(0, 4) : e.date; }
function entryPermalink(stId, entryId) {
  var base = (D.site.site_url || "").replace(/\/$/, "");
  var path = encodeEntryPath(entryId);
  if (base) return base + "/leaderboard.html#" + stId + "/" + path;
  return location.href.split("#")[0] + "#" + stId + "/" + path;
}
function copyLinkButton(stId, entryId) {
  var btn = h("button", { class: "btn", type: "button", text: "Copy link" });
  btn.addEventListener("click", function () {
    var url = entryPermalink(stId, entryId);
    try { history.replaceState(null, "", "#" + stId + "/" + encodeEntryPath(entryId)); } catch (e) { /* ignore */ }
    copyText(url, btn, "Copy link");
  });
  return btn;
}
function verifiedRow(e, rank, st, paper) {
  var r = e.result, label = entryLabel(e), rec = recordOf(st);
  var row = h("tr", { class: "verified", "data-entry-id": e.id },
    h("td", { class: "num", text: String(rank) }),
    valueCell(shortCost(r.cost), "J(f) = " + fmtCost(r.cost) + " ± " + errPlain(r.error_estimate)),
    h("td", { class: "evid" }, evidenceTag("Numerically verified", repoHref(e.file) || e.file),
      e.id === st.record_id ? [" ", tagLabel("record", "record", "Record: the first verified entry to reach this cost, under the record rule on the Verification page")] : null),
    h("td", { class: "ctrl", title: plain(e.name), math: label }),
    h("td", null, authorLink(e.authors || [], e.source && e.source.url), aiTag(e.ai_assistance)),
    h("td", { class: "nowrap", text: shownDate(e) }));
  return withDetails(row, label, function () {
    var c1 = h("div", { class: "chartbox" }), c2 = h("div", { class: "chartbox" });
    var cmpBox = null, cmpInput = null;
    if (rec && rec.id !== e.id) {
      cmpInput = h("input", { type: "checkbox" });
      var key = h("span", { class: "key" }); key.style.background = cssVar("--s1");
      cmpBox = h("label", { class: "cmp-toggle" }, cmpInput, "Compare with standing record ", key);
    }
    var bar = h("div", { class: "detailbar" },
      h("div", { class: "detailbar-left" }, cmpBox || h("span", { text: "Standing verified record for " + st.id })),
      copyLinkButton(st.id, e.id));
    function drawPlots() {
      var compareRec = cmpInput && cmpInput.checked ? rec : null;
      c1.textContent = ""; c2.textContent = "";
      controllerPlot(c1, e, st.sigma, { height: 290, compare: compareRec });
      secondControllerPlot(c2, e, st.sigma, { height: 290, compare: compareRec });
    }
    if (cmpInput) cmpInput.addEventListener("change", drawPlots);
    var kv = h("dl", { class: "kv" },
      h("dt", { text: "Controller" }), h("dd", { math: e.name }),
      e.method ? [h("dt", { text: "Method" }), h("dd", { math: e.method })] : null,
      h("dt", { text: "Authors" }), h("dd", { text: (e.authors || []).join(", ") }),
      e.ai_assistance ? [h("dt", { text: "AI assistance" }), h("dd", { math: e.ai_assistance })] : null,
      e.ported_by ? [h("dt", { text: "Controller file by" }), h("dd", { text: e.ported_by })] : null,
      e.verified_on ? [h("dt", { text: "Verified here" }), h("dd", { text: e.verified_on })] : null,
      paper ? [h("dt", { text: "Paper" }), h("dd", null, linkOrText(paper.title, paper.url), ". " + paper.venue + "."),
        h("dt", { text: "Cost as printed" }), h("dd", { text: fmtReported(paper) }),
        paper.notes ? [h("dt", { text: "On the printed cost" }), h("dd", { math: paper.notes })] : null] : null,
      h("dt", null, "Cost ", tex("J(f)")), h("dd", { text: fmtCost(r.cost) }),
      h("dt", { text: "Error estimate" }), h("dd", null, tex(errTex(r.error_estimate))),
      h("dt", null, "First-stage cost ", tex("k^2\\,\\mathbb{E}[u_1^2]")), h("dd", { text: r.stage1.toFixed(14) }),
      h("dt", null, "Estimation error ", tex("\\mathbb{E}[x_2^2]")), h("dd", { text: r.mmse.toFixed(14) }),
      h("dt", { text: "Pieces" }), h("dd", { text: String(r.n_pieces) }),
      h("dt", { text: "Controller file" }), h("dd", null, h("a", { href: e.file, download: true, text: e.file })),
      h("dt", { text: "SHA-256" }), h("dd", null, h("code", { text: e.sha256.slice(0, 20) + "…" })),
      h("dt", null, tex("\\mathbb{E}[u_1^2]")), h("dd", { text: r.power.toFixed(9) }),
      h("dt", null, tex("\\mathbb{E}[x_1^2]")), h("dd", { text: r.second_moment.toFixed(9) }),
      h("dt", { text: "Evaluation" }), h("dd", { text: "evaluator v" + r.evaluator_version + ", " + r.n_nodes.toLocaleString("en-US") + " quadrature nodes, " + e.eval_seconds + " s" }),
      e.source && e.source.url ? [h("dt", { text: "Source" }), h("dd", null, linkOrText(e.source.url, e.source.url))] : null,
      e.notes ? [h("dt", { text: "Notes" }), h("dd", { math: e.notes })] : null);
    return {
      node: h("div", { class: "detailgrid" }, bar, c1, c2, kv, stepsTable(e)),
      after: drawPlots
    };
  });
}
function claimedRow(p, rank, st) {
  var label = shortLabel(p.method), printed = fmtReported(p);
  var row = h("tr", { class: p.disputed ? "claimed disputed" : "claimed", "data-entry-id": p.id },
    h("td", { class: "num", text: String(rank) }),
    valueCell(shortPrinted(printed), "As printed: " + printed),
    h("td", { class: "evid" }, evidenceTag("Claimed", safeHref(p.url)),
      p.disputed ? [" ", tagLabel("disputed", null, "Disputed: there is evidence that the printed cost is not the cost of the paper’s controller", safeHref(p.disputed.note))] : null),
    h("td", { class: "ctrl", title: plain(p.method), math: label }),
    h("td", null, authorLink(p.authors, p.url), aiTag(p.ai_assistance)),
    h("td", { class: "nowrap", text: String(p.year) }));
  return withDetails(row, label, function () {
    var bar = h("div", { class: "detailbar" },
      h("div", { class: "detailbar-left" }, h("span", { text: p.disputed ? "Disputed published claim" : "Unverified published claim" })),
      copyLinkButton(st.id, p.id));
    return { node: h("div", { class: "detailgrid" }, bar, h("dl", { class: "kv", style: "grid-column: 1 / -1" },
      h("dt", { text: "Method" }), h("dd", { math: p.method }),
      h("dt", { text: "Authors" }), h("dd", { text: p.authors }),
      p.ai_assistance ? [h("dt", { text: "AI assistance" }), h("dd", { math: p.ai_assistance })] : null,
      h("dt", { text: "Paper" }), h("dd", null, linkOrText(p.title, p.url), ". " + p.venue + "."),
      h("dt", { text: "Shape of the controller" }), h("dd", { math: p.structure }),
      h("dt", { text: "Cost as printed" }), h("dd", { text: p.reported_as }),
      p.disputed ? [h("dt", { text: "Disputed" }), h("dd", null, mt(p.disputed.reason), " (" + p.disputed.date + ")"),
        p.disputed.note ? [h("dt", { text: "Note and scripts" }), h("dd", null, linkOrText(p.disputed.note, p.disputed.note))] : null] : null,
      p.notes ? [h("dt", { text: "Notes" }), h("dd", { math: p.notes })] : null)) };
  });
}
/* Rows in rank order, each with its rank label. Verified costs that the record rule cannot tell apart
   (within its tolerance plus both error estimates) share a rank, shown as "=1", and so do equal claimed
   costs. In a tie the record holder comes first, then the earlier entry. scripts/score_all.py ranks the
   verified entries the same way. renderBoard ranks every verified entry and every claim that is not
   disputed, before the tick boxes hide any, so hiding an evidence level never changes a rank. */
function ranked(rows, st) {
  var tol = D.record_rule.tolerance;
  function tied(a, b) {
    if (a.e && b.e) return Math.abs(a.cost - b.cost) <= tol + a.e.result.error_estimate + b.e.result.error_estimate;
    return !a.e && !b.e && a.cost === b.cost;
  }
  function first(x) { return x.e && x.e.id === st.record_id ? 0 : 1; }
  function when(x) { return x.e ? x.e.date : String(x.p.year); }
  var groups = [];
  rows.slice().sort(function (a, b) { return (a.cost - b.cost) || ((a.e ? 0 : 1) - (b.e ? 0 : 1)); }).forEach(function (x) {
    var g = groups.filter(function (g) { return tied(g[0], x); })[0];
    if (g) g.push(x); else groups.push([x]);
  });
  var out = [];
  groups.forEach(function (g) {
    g.sort(function (a, b) { return (first(a) - first(b)) || (when(a) < when(b) ? -1 : when(a) > when(b) ? 1 : 0) || (a.cost - b.cost); });
    var label = (g.length > 1 ? "=" : "") + (out.length + 1);
    g.forEach(function (x) { x.rank = label; out.push(x); });
  });
  return out;
}
/* Rank non-disputed lower bounds highest first; equal values share a rank ("=1"), ordered by
   evidence level (Lean-verified, Numerically verified, Lean (author-checked), Peer-reviewed,
   Claimed) and then earliest date. */
function rankedBounds(list) {
  var groups = [];
  list.slice().sort(compareBounds).forEach(function (x) {
    var g = groups.filter(function (g) { return g[0].value === x.value; })[0];
    if (g) g.push(x); else groups.push([x]);
  });
  var out = [];
  groups.forEach(function (g) {
    var label = (g.length > 1 ? "=" : "") + (out.length + 1);
    g.forEach(function (x) { x.rank = label; out.push(x); });
  });
  return out;
}
function boundRow(b, st) {
  var evHref = (b.verification && b.verification.note && safeHref(b.verification.note)) ||
    ((b.evidence === "Lean-verified" || b.evidence === "Numerically verified" || b.evidence === "Lean (author-checked)") && b.code_url && safeHref(b.code_url)) ||
    safeHref(b.url);
  var valTip = b.parametric ? "Rounded down from " + b.full_value : "As reported: " + b.full_value;
  /* the name, then in one pair of parentheses the idea behind the bound and the number of its equation */
  var eq = b.parametric ? h("a", { href: "problem.html#eq-" + b.equation, text: "Eq. " + b.equation }) : null;
  var nameCell = h("td", { class: "ctrl", title: plain(b.name) }, mt(b.parametric ? b.name : shortLabel(b.name)),
    b.idea || eq ? [" ", h("span", { class: "idea" }, "(", b.idea ? mt(b.idea) : null, b.idea && eq ? ", " : null, eq, ")")] : null);
  var row = h("tr", { class: b.disputed ? "claimed disputed" : (VERIFIED_BOUND_LEVELS[b.evidence] ? "verified" : "claimed"), "data-bound-id": b.id },
    h("td", { class: "num", text: String(b.rank) }),
    valueCell(b.display, valTip),
    h("td", { class: "evid" }, evidenceTag(b.evidence, evHref, true),
      b.disputed ? [" ", tagLabel("disputed", null, "Disputed: there is evidence against this claimed lower bound", safeHref(b.disputed.note))] : null),
    nameCell,
    h("td", null, authorLink(b.authors, b.url), aiTag(b.ai_assistance)),
    h("td", { class: "nowrap", text: b.date }));
  return withDetails(row, b.name, function () {
    var statusText = b.disputed ? "Disputed claimed lower bound"
      : b.parametric ? "Parametric peer-reviewed lower bound for " + st.id
      : b.evidence === "Lean-verified" ? "Independently Lean-verified lower bound"
      : b.evidence === "Numerically verified" ? "Independently numerically verified lower bound"
      : b.evidence === "Peer-reviewed" ? "Peer-reviewed lower bound"
      : b.evidence === "Lean (author-checked)" ? "Author-checked Lean 4 lower bound (independent replay and audit here pending)"
      : "Claimed lower bound (not yet peer-reviewed or independently verified here)";
    var bar = h("div", { class: "detailbar" },
      h("div", { class: "detailbar-left" }, h("span", { text: statusText })),
      copyLinkButton(st.id, "bound/" + b.id));
    var kv;
    if (b.parametric) {
      kv = h("dl", { class: "kv", style: "grid-column: 1 / -1" },
        h("dt", { text: "Bound" }), h("dd", null, b.name + " ", h("a", { href: "problem.html#eq-" + b.equation, text: "(equation " + b.equation + ")" })),
        h("dt", { text: "Value (rounded down)" }), h("dd", { text: b.display + " (computed: " + b.full_value + ")" }),
        h("dt", { text: "Authors" }), h("dd", { text: b.authors }),
        h("dt", { text: "Source" }), h("dd", null, linkOrText(b.source_label, b.url)),
        b.note ? [h("dt", { text: "Notes" }), h("dd", { math: b.note })] : null,
        h("dt", { text: "Implementation" }), h("dd", null, linkOrText("witsenhausen/bounds.py", "witsenhausen/bounds.py")));
    } else {
      kv = h("dl", { class: "kv", style: "grid-column: 1 / -1" },
        h("dt", { text: "Bound" }), h("dd", { math: b.name }),
        h("dt", { text: "Bound as reported" }), h("dd", { text: b.full_value }),
        b.method ? [h("dt", { text: "Method" }), h("dd", { math: b.method })] : null,
        h("dt", { text: "Authors" }), h("dd", { text: b.authors }),
        b.ai_assistance ? [h("dt", { text: "AI assistance" }), h("dd", { math: b.ai_assistance })] : null,
        h("dt", { text: "Paper" }), h("dd", null, linkOrText(b.title, b.paper_url || b.url), ". " + b.venue + "."),
        b.code_url ? [h("dt", { text: /^Lean/.test(b.evidence) ? "Lean proof" : "Code" }), h("dd", null, linkOrText(repoLabel(b.code_url), b.code_url))] : null,
        b.artifacts ? [h("dt", { text: "Proof artifacts" }), h("dd", { math: b.artifacts })] : null,
        b.assumptions ? [h("dt", { text: "Scope & assumptions" }), h("dd", { math: b.assumptions })] : null,
        b.verification ? [h("dt", { text: "Independent verification" }),
          h("dd", null, b.verification.summary ? [mt(b.verification.summary), " "] : null,
            "(", b.verification.verified_by ? [linkOrText(b.verification.verified_by, b.verification.url), ", "] : null, b.verification.verified_on + ")"),
          b.verification.note ? [h("dt", { text: "Audit note" }), h("dd", null, linkOrText(b.verification.note, b.verification.note))] : null] : null,
        b.disputed ? [h("dt", { text: "Disputed" }), h("dd", null, mt(b.disputed.reason), " (" + b.disputed.date + ")"),
          b.disputed.note ? [h("dt", { text: "Note and scripts" }), h("dd", null, linkOrText(b.disputed.note, b.disputed.note))] : null] : null,
        b.notes ? [h("dt", { text: "Notes" }), h("dd", { math: b.notes })] : null);
    }
    return { node: h("div", { class: "detailgrid" }, bar, kv) };
  });
}
function renderBoard() {
  var st = setting(current), rec = recordOf(st), lbs = st.lower_bounds;
  var subLink = document.getElementById("setting-submit");
  if (subLink) subLink.href = "contribute.html#" + current;
  var papers = D.literature.filter(function (r) { return r.setting === st.id; });
  var claims = papers.filter(function (r) { return !r.verified_by && !r.disputed; });
  var disputed = papers.filter(function (r) { return !r.verified_by && r.disputed; });
  var paperOf = {};
  papers.forEach(function (r) { if (r.verified_by) paperOf[r.verified_by] = r; });
  var best = bestClaim(st.id);
  var bestB = bestVerifiedBound(st), bestClB = bestUnverifiedBound(st);
  var bestBVal = bestB ? bestB.value_rounded_down : lbs.best_value;
  var bestBDisp = bestB ? bestB.display : fmtBound(lbs.best_value);
  var clIsLean = bestClB && bestClB.evidence === "Lean (author-checked)";
  var gapTip = rec
    ? "The best verified cost is " + (rec.result.cost / bestBVal).toFixed(2) + " times the best proven lower bound; they differ by " + (rec.result.cost - bestBVal).toFixed(4) +
      (bestClB && bestClB.value > bestBVal ? " (against the highest " + (clIsLean ? "author-checked" : "claimed") + " lower bound: " + (rec.result.cost - bestClB.value).toExponential(2) + ")." : ".")
    : null;
  /* a setting can have no verified entry yet (tests/test_data.py keeps the published ones from it) */
  add(clear("scorebar"), [
    h("span", { title: rec ? "J(f) = " + fmtCost(rec.result.cost) + " ± " + errPlain(rec.result.error_estimate) : null },
      "Best verified ", h("b", { text: rec ? shortCost(rec.result.cost) : "none yet" })),
    best ? h("span", { title: "As printed: " + fmtReported(best) }, "Best claimed ", h("b", { text: shortPrinted(fmtReported(best)) })) : null,
    h("span", { title: bestB ? bestB.name + " (" + bestB.evidence + "): " + bestB.full_value : null },
      "Best proven bound ", h("b", { text: bestBDisp })),
    bestClB && bestClB.value > bestBVal ? h("span", {
      title: "As reported: " + bestClB.full_value + " (" + shortAuthors(bestClB.authors) + ", " + bestClB.year + "; " +
        (clIsLean ? "Lean (author-checked), independent replay and audit here pending" : "not yet peer-reviewed or independently verified here") + ")"
    }, clIsLean ? "Best author-checked bound " : "Best claimed bound ", h("b", { text: bestClB.display })) : null,
    /* the gap: how many times the best verified cost exceeds the best proven lower bound (as on the home page) */
    rec ? h("span", { title: gapTip }, "Gap ", h("b", { text: (rec.result.cost / bestBVal).toFixed(2) + "×" })) : null]);

  /* Disputed claims are hidden unless their box is ticked; the box says how many there are. */
  document.getElementById("n-disputed").textContent = String(disputed.length);
  document.getElementById("disputed-toggle").hidden = !disputed.length;
  /* If deep-linking to a disputed claim, auto-tick Disputed so the row is visible. */
  if (pendingOpenEntry && disputed.some(function (p) { return p.id === pendingOpenEntry; })) {
    document.getElementById("show-disputed").checked = true;
  }
  var showClaimed = document.getElementById("show-claimed").checked, showVerified = document.getElementById("show-verified").checked;
  var showDisputed = document.getElementById("show-disputed").checked;
  var all = ranked(st.entries.map(function (e) { return { cost: e.result.cost, e: e }; })
    .concat(claims.map(function (p) { return { cost: p.reported_cost, p: p }; })), st);
  /* A disputed claim is not ranked: it sits where its printed cost would put it, with a dash for its rank. */
  disputed.forEach(function (p) {
    var i = 0;
    while (i < all.length && all[i].cost <= p.reported_cost) i++;
    all.splice(i, 0, { cost: p.reported_cost, p: p, rank: "–" });
  });
  var rows = all.filter(function (x) { return x.e ? showVerified : x.p.disputed ? showDisputed : showClaimed; });
  var tb = clear("board-rows");
  if (!rows.length) tb.append(h("tr", null, h("td", { colspan: 7, class: "empty", text: "Tick an evidence level to show entries." })));
  rows.forEach(function (x) { tb.append(x.e ? verifiedRow(x.e, x.rank, st, paperOf[x.e.id]) : claimedRow(x.p, x.rank, st)); });
  alignValues(tb);

  /* Lower bounds leaderboard */
  var rawBounds = allLowerBounds(st);
  var activeBounds = rawBounds.filter(function (b) { return !b.disputed; });
  var disputedBounds = rawBounds.filter(function (b) { return !!b.disputed; });
  var counts = { "Peer-reviewed": 0, "Lean-verified": 0, "Numerically verified": 0, "Lean (author-checked)": 0, "Claimed": 0 };
  activeBounds.forEach(function (b) { if (counts.hasOwnProperty(b.evidence)) counts[b.evidence]++; });
  var activeKinds = Object.keys(counts).filter(function (k) { return counts[k] > 0; }).length;
  var multiBoundTypes = activeKinds > 1 || disputedBounds.length > 0;
  document.getElementById("bound-ticks").hidden = !multiBoundTypes;
  document.getElementById("bound-peer-toggle").hidden = !counts["Peer-reviewed"];
  document.getElementById("bound-lean-toggle").hidden = !counts["Lean-verified"];
  document.getElementById("bound-numerical-toggle").hidden = !counts["Numerically verified"];
  document.getElementById("bound-lean-author-toggle").hidden = !counts["Lean (author-checked)"];
  document.getElementById("bound-claimed-toggle").hidden = !counts["Claimed"];
  document.getElementById("n-bound-disputed").textContent = String(disputedBounds.length);
  document.getElementById("bound-disputed-toggle").hidden = !disputedBounds.length;
  if (pendingOpenEntry && pendingOpenEntry.indexOf("bound/") === 0 &&
      disputedBounds.some(function (b) { return b.id === pendingOpenEntry.slice(6); })) {
    document.getElementById("show-bound-disputed").checked = true;
  }
  var showBPeer = document.getElementById("show-bound-peer").checked;
  var showBLean = document.getElementById("show-bound-lean").checked;
  var showBNumerical = document.getElementById("show-bound-numerical").checked;
  var showBLeanAuthor = document.getElementById("show-bound-lean-author").checked;
  var showBClaimed = document.getElementById("show-bound-claimed").checked;
  var showBDisputed = document.getElementById("show-bound-disputed").checked;

  var allB = rankedBounds(activeBounds);
  disputedBounds.forEach(function (b) {
    var i = 0;
    while (i < allB.length && allB[i].value >= b.value) i++;
    b.rank = "–";
    allB.splice(i, 0, b);
  });
  var boundRows = allB.filter(function (b) {
    if (b.disputed) return showBDisputed;
    if (!multiBoundTypes) return true;
    if (b.evidence === "Peer-reviewed") return showBPeer;
    if (b.evidence === "Lean-verified") return showBLean;
    if (b.evidence === "Numerically verified") return showBNumerical;
    if (b.evidence === "Lean (author-checked)") return showBLeanAuthor;
    return showBClaimed;
  });
  var lb = clear("bound-rows");
  if (!boundRows.length) lb.append(h("tr", null, h("td", { colspan: 7, class: "empty", text: "Tick an evidence level to show lower bounds." })));
  boundRows.forEach(function (b) { lb.append(boundRow(b, st)); });
  alignValues(lb);

  var vcBtn = document.getElementById("view-controllers"), vbBtn = document.getElementById("view-bounds");
  if (vcBtn) vcBtn.textContent = "Controllers (" + (st.entries.length + claims.length) + ")";
  if (vbBtn) vbBtn.textContent = "Lower bounds (" + activeBounds.length + ")";

  if (pendingOpenEntry) {
    var openId = pendingOpenEntry;
    pendingOpenEntry = null;
    openEntryRow(openId);
  }
}

/* ---------- history ---------- */
function historyChart(box, pts, o) {
  var W = fitWidth(box, 540), H = Math.round(320 * Math.max(0.85, W / 540)), m = { t: 12, r: 14, b: 26, l: 52 };
  var iw = W - m.l - m.r, ih = H - m.t - m.b;
  var X = function (x) { return m.l + (x - o.x[0]) / (o.x[1] - o.x[0]) * iw; };
  var Y = function (y) { return m.t + ih - (y - o.y[0]) / (o.y[1] - o.y[0]) * ih; };
  var plot = h("div", { class: "plot" });
  box.append(h("p", { class: "ylab", math: "cost $J$" }), plot, h("p", { class: "xlab", text: "year" }));
  var svg = s("svg", { class: "chart", viewBox: "0 0 " + W + " " + H, role: "img", "aria-label": o.aria });
  var yt = niceTicks(o.y[0], o.y[1], 5);
  var grid = s("g", { class: "grid" });
  yt.ticks.forEach(function (t) { grid.append(s("line", { x1: m.l, x2: m.l + iw, y1: Y(t), y2: Y(t) })); });
  svg.append(grid);
  var ax = s("g", { class: "axis" });
  ax.append(s("line", { x1: m.l, x2: m.l + iw, y1: m.t + ih, y2: m.t + ih }));
  o.xTicks.forEach(function (t) { ax.append(s("text", { x: X(t), y: m.t + ih + 18, "text-anchor": "middle", text: String(t) })); });
  yt.ticks.forEach(function (t) { ax.append(s("text", { x: m.l - 7, y: Y(t) + 4.5, "text-anchor": "end", text: tickLabel(t, yt.step) })); });
  svg.append(ax);
  /* reference lines, such as the strongest proven lower bound: dashed, labelled at the right, below the line
     because the costs are above it */
  (o.refs || []).forEach(function (r) {
    if (!(r.y >= o.y[0] && r.y <= o.y[1])) return;
    svg.append(s("line", { class: "refline", x1: m.l, x2: m.l + iw, y1: Y(r.y), y2: Y(r.y) }));
    svg.append(s("text", { class: "lbl", x: m.l + iw - 4, y: Y(r.y) + 21, "text-anchor": "end", text: r.label }));
  });
  var clipId = "hc" + Math.random().toString(36).slice(2);
  svg.append(s("clipPath", { id: clipId }, s("rect", { x: m.l, y: m.t - 6, width: iw, height: ih + 12 })));
  var yOut = o.y[1] + (o.y[1] - o.y[0]) * 0.25;  /* keeps above-range plateaus safely outside the clip box */
  function addFrontier(kind, color) {
    var list = pts.filter(function (p) { return p.kind === kind; }).sort(function (a, b) { return a.x - b.x || b.y - a.y; });
    var best = Infinity, d = "", started = false;
    list.forEach(function (p) {
      if (p.y < best) {
        if (started) d += "L" + X(p.x).toFixed(1) + "," + Y(Math.min(best, yOut)).toFixed(1);
        best = p.y;
        d += (started ? "L" : "M") + X(p.x).toFixed(1) + "," + Y(Math.min(best, yOut)).toFixed(1);
        started = true;
      }
    });
    if (started) d += "L" + X(o.x[1]).toFixed(1) + "," + Y(Math.min(best, yOut)).toFixed(1);
    if (!d) return;
    var path = s("path", { d: d, class: "series", "clip-path": "url(#" + clipId + ")" });
    path.style.stroke = color;
    svg.append(path);
  }
  addFrontier("reported", cssVar("--s1"));
  addFrontier("verified", cssVar("--s2"));
  var tip = h("div", { class: "tip", role: "status" });
  plot.append(svg, tip);
  pts.filter(function (p) { return p.y >= o.y[0] && p.y <= o.y[1] && p.x >= o.x[0] && p.x <= o.x[1]; }).forEach(function (p) {
    var color = p.kind === "verified" ? cssVar("--s2") : cssVar("--s1"), ring = p.kind === "disputed";
    var kind = { reported: "claimed", disputed: "claimed, disputed", verified: "numerically verified" }[p.kind];
    var pos = W >= 420 ? o.label(p) : null;
    if (pos) {
      /* a, m or b: above, level with or below the dot; l or r: to its left or right */
      var right = pos.charAt(1) === "r", dy = { a: -8, m: 4.5, b: 20 }[pos.charAt(0)];
      svg.append(s("text", { class: "lbl", x: X(p.x) + (right ? 11 : -11), y: Y(p.y) + dy, "text-anchor": right ? "start" : "end", text: p.short }));
    }
    var g = s("g", { class: "pt", tabindex: 0, "aria-label": plain(p.label) + ", " + p.year + ": " + p.value + " (" + kind + ")" });
    g.append(s("circle", { class: "hit", cx: X(p.x), cy: Y(p.y), r: 12 }));
    g.append(s("circle", { class: ring ? "dot ring" : "dot", cx: X(p.x), cy: Y(p.y), r: 4.5, fill: ring ? cssVar("--page") : color }));
    function show() {
      tip.textContent = "";
      var row = h("div", { class: "row" }); var k = h("i"); k.style.background = color;
      row.append(k, h("span", { class: "v", text: p.value }), h("span", { class: "l", text: kind }));
      tip.append(row, h("div", { class: "l", math: p.label + " (" + p.year + ")" }));
      if (p.note) tip.append(h("div", { class: "l", math: p.note }));
      var bw = plot.getBoundingClientRect().width, sc = bw / W, px = X(p.x) * sc, tw = tip.offsetWidth, th = tip.offsetHeight;
      tip.style.left = (px + 14 + tw > bw ? Math.max(0, px - 14 - tw) : px + 14) + "px";
      tip.style.top = Math.max(0, Math.min(Y(p.y) * sc - th / 2, H * sc - th)) + "px";
      tip.classList.add("on");
    }
    function hide() { tip.classList.remove("on"); }
    g.addEventListener("pointerenter", show); g.addEventListener("pointerleave", hide);
    g.addEventListener("focus", show); g.addEventListener("blur", hide);
    svg.append(g);
  });
}
var HIST = [];
function yearTicks(lo, hi, step) {
  var out = [];
  for (var y = Math.ceil(lo / step) * step; y <= hi; y += step) out.push(y);
  return out;
}
function dateToYear(dateStr) {
  var p = String(dateStr).split("-").map(Number);
  if (p.length === 3 && isFinite(p[0]) && isFinite(p[1]) && isFinite(p[2])) {
    return p[0] + Math.max(0.08, (p[1] - 1) / 12 + (p[2] - 1) / 365);
  }
  return (+String(dateStr).slice(0, 4)) + 0.25;
}
function zoomBounds(pts, rec) {
  var hi = 0.16740;
  var ys = pts.filter(function (p) { return p.x >= 2000 && p.y <= hi; }).map(function (p) { return p.y; });
  if (rec && rec.result && rec.result.cost < hi) ys.push(rec.result.cost);
  if (!ys.length) return [0.16685, hi];
  var minY = Math.min.apply(null, ys);
  var span = Math.max(hi - minY, 1e-4);
  var pad = Math.max(0.000045, span * 0.09);
  var step = Math.pow(10, Math.floor(Math.log10(span)) - 1) * 5;
  var lo = Math.min(0.16685, Math.floor((minY - pad) / step) * step);
  lo = +lo.toFixed(6);
  return [Math.max(0, lo), hi];
}
function fmtAxisBound(v) {
  return v.toFixed(5).replace(/0+$/, function (m, off, s) { return s.slice(off - 1, off) === "." ? "0" : ""; });
}
function renderHistoryCharts() {
  var maxDataYear = HIST.reduce(function (m, p) { return Math.max(m, Math.floor(p.x)); }, 2026);
  var yMax = Math.max(new Date().getFullYear(), maxDataYear) + 2;
  var st = setting(D.benchmark), rec = recordOf(st), bestB = bestVerifiedBound(st);
  var bestBVal = bestB ? bestB.value_rounded_down : st.lower_bounds.best_value;
  var bestBDisp = bestB ? bestB.display : fmtBound(st.lower_bounds.best_value);
  historyChart(clear("hist-all"), HIST, { x: [1964, yMax], y: [0, 1], xTicks: yearTicks(1970, yMax - 1, 10),
    aria: "Benchmark costs by year from 1968, claimed and numerically verified",
    refs: [{ y: bestBVal, label: "proven lower bound " + bestBDisp }],
    label: function (p) { return p.kind === "reported" && p.year === 1968 ? "ar" : null; } });
  var zb = zoomBounds(HIST, rec);
  var loTxt = zb[0].toFixed(5), hiTxt = zb[1].toFixed(5);
  var rangeEl = document.getElementById("hist-range");
  if (rangeEl) { rangeEl.textContent = ""; rangeEl.append(tex(loTxt + " \\le J \\le " + hiTxt)); }
  var place = { "mehmetoglu-2014": "bl", "tseng-tang-2017": "mr" };
  historyChart(clear("hist-zoom"), HIST, { x: [2000, yMax], y: zb, xTicks: yearTicks(2000, yMax - 1, 5),
    aria: "Benchmark costs since 2001 between " + fmtAxisBound(zb[0]) + " and " + fmtAxisBound(zb[1]),
    label: function (p) { return p.kind !== "verified" ? (place[p.id] || "ar") : (p.id === st.record_id ? "al" : null); } });
}
function renderHistory() {
  var st = setting(D.benchmark);
  D.literature.filter(function (r) { return r.setting === D.benchmark; }).forEach(function (r) {
    /* a disputed claim is drawn as a ring at its printed cost, and the line of best claimed costs skips it */
    HIST.push({ kind: r.disputed ? "disputed" : "reported", id: r.id, x: r.year, y: r.reported_cost, year: r.year, value: fmtReported(r),
      label: r.authors, short: (r.short || r.authors) + (r.disputed ? ", disputed" : ""), note: r.disputed ? r.disputed.reason : r.method });
  });
  /* a verified dot sits at the date of the controller it recomputes (slightly right of the integer paper year).
     The record is drawn last, so it stays on top of entries of the same year whose dots it covers. */
  st.entries.slice().sort(function (a, b) { return (a.id === st.record_id) - (b.id === st.record_id); }).forEach(function (e) {
    var yr = +e.date.slice(0, 4);
    HIST.push({ kind: "verified", id: e.id, x: dateToYear(e.date), y: e.result.cost, year: yr, value: fmtCost(e.result.cost), label: e.name, short: e.short_name || "verified here",
      note: (e.authors || []).join(", ") + (e.ai_assistance ? ", AI-assisted" : "") + (e.verified_on ? "; verified here on " + e.verified_on.replace(/-/g, "\u2011") : "") });
  });
  var lg = clear("hist-legend");
  var keys = [["--s1", "Claimed"], ["--s2", "Numerically verified"]];
  if (HIST.some(function (p) { return p.kind === "disputed"; })) keys.splice(1, 0, ["ring", "Claimed, disputed"]);
  keys.forEach(function (x) {
    var k = h("span", { class: x[0] === "ring" ? "key ring" : "key" });
    if (x[0] !== "ring") k.style.background = "var(" + x[0] + ")";
    lg.append(h("span", null, k, x[1]));
  });
  renderHistoryCharts();
}

/* ---------- theory and contribute ---------- */
/* "used here as (7)" in a claim refers to an equation on the problem page: the number becomes a link */
function claimParts(text) {
  var parts = [], re = /(used here as (?:bound )?)\((\d{1,2})\)/g, last = 0, m;
  while ((m = re.exec(text))) {
    parts.push(text.slice(last, m.index + m[1].length), { href: "problem.html#eq-" + m[2], text: "(" + m[2] + ")" });
    last = m.index + m[0].length;
  }
  parts.push(text.slice(last));
  return parts;
}
function renderTheory() {
  var ul = clear("theorylist");
  D.theory.forEach(function (t) {
    ul.append(h("li", null,
      h("span", { text: String(t.year) }),
      h("div", null, h("div", null, rich(claimParts(t.claim))),
        h("div", { class: "cite" }, t.authors + ", ", linkOrText(t.title, t.url), (/[.?!]$/.test(t.title) ? " " : ". ") + t.venue + ".")),
      h("div", { class: "kind" }, h("div", { text: t.kind }), h("span", { class: "ev " + (t.evidence === "Peer-reviewed" ? "peer" : "preprint"), text: t.evidence }))));
  });
}
/* ---------- clipboard helper (works on every page) ---------- */
/* btn shows "Copied" for a moment; a function in its place is called instead. */
function copyText(text, btn, idleLabel) {
  function done() {
    if (!btn) return;
    if (typeof btn === "function") { btn(); return; }
    btn.textContent = "Copied";
    setTimeout(function () { btn.textContent = idleLabel; }, 1600);
  }
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(done, function () { fallbackCopy(text, done); });
  } else {
    fallbackCopy(text, done);
  }
}
function fallbackCopy(text, done) {
  try {
    var ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.left = "-9999px";
    document.body.appendChild(ta);
    ta.select();
    if (document.execCommand("copy")) done();
    ta.remove();
  } catch (e) { /* clipboard unavailable */ }
}

/* ---------- contribute: AI agent prompts, browser JSON validator & record-overlay preview ---------- */
var contribPreviewState = null;

function todayISO() {
  var d = new Date();
  var m = String(d.getMonth() + 1).padStart(2, "0"), day = String(d.getDate()).padStart(2, "0");
  return d.getFullYear() + "-" + m + "-" + day;
}
function isValidCalendarDate(str) {
  if (typeof str !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(str)) return false;
  var p = str.split("-").map(Number);
  var dt = new Date(Date.UTC(p[0], p[1] - 1, p[2]));
  return dt.getUTCFullYear() === p[0] && dt.getUTCMonth() === p[1] - 1 && dt.getUTCDate() === p[2];
}
function isFutureDate(str) {
  var p = str.split("-").map(Number);
  var dt = Date.UTC(p[0], p[1] - 1, p[2]);
  var limit = Date.now() + 36 * 3600 * 1000;  /* allow +1 day for UTC+14 timezones */
  return dt > limit;
}
function isFiniteNum(v) { return typeof v === "number" && isFinite(v); }
function numArray(a) { return Array.isArray(a) && a.every(isFiniteNum); }
function strictlyIncreasing(a) {
  for (var i = 1; i < a.length; i++) if (!(a[i] > a[i - 1])) return false;
  return true;
}
function slugify(str) {
  var s = String(str || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48).replace(/-+$/, "");
  return s || "controller";
}
function settingLabel(st) {
  return (st.id === D.benchmark ? "Benchmark, " : "") + "k = " + st.k + ", σ = " + st.sigma;
}
function issueSettingOption(st) {
  return st.id === D.benchmark
    ? st.id + " (Benchmark: k = " + st.k + ", sigma = " + st.sigma + ")"
    : st.id + " (k = " + st.k + ", sigma = " + st.sigma + ")";
}
function findSettingByParams(obj) {
  if (!obj || typeof obj !== "object" || !isFiniteNum(obj.k) || !isFiniteNum(obj.sigma)) return null;
  for (var i = 0; i < D.settings.length; i++) {
    var st = D.settings[i];
    if (Math.abs(st.k - obj.k) <= 1e-9 && Math.abs(st.sigma - obj.sigma) <= 1e-9) return st;
  }
  return null;
}
function parseControllerSpec(spec) {
  if (!spec || typeof spec !== "object" || Array.isArray(spec)) return { errors: ["controller must be a JSON object"] };
  var kind = spec.type, bps, a, b;
  if (kind === "linear") {
    if (!isFiniteNum(spec.gain)) return { errors: ["controller.gain must be a finite number"] };
    return { pw: { breakpoints: [], intercepts: [0], slopes: [spec.gain] }, kind: kind, errors: [] };
  }
  if (kind === "piecewise_affine") {
    if (!numArray(spec.breakpoints) || !numArray(spec.intercepts) || !numArray(spec.slopes))
      return { errors: ["piecewise_affine requires numeric arrays breakpoints, intercepts, and slopes"] };
    if (spec.intercepts.length !== spec.slopes.length || spec.intercepts.length !== spec.breakpoints.length + 1)
      return { errors: ["need len(intercepts) == len(slopes) == len(breakpoints) + 1"] };
    if (!strictlyIncreasing(spec.breakpoints))
      return { errors: ["breakpoints must be strictly increasing"] };
    return { pw: { breakpoints: spec.breakpoints.slice(), intercepts: spec.intercepts.slice(), slopes: spec.slopes.slice() }, kind: kind, errors: [] };
  }
  if (kind === "odd_piecewise_affine") {
    if (!numArray(spec.breakpoints) || !numArray(spec.intercepts) || !numArray(spec.slopes))
      return { errors: ["odd_piecewise_affine requires numeric arrays breakpoints, intercepts, and slopes"] };
    var p = spec.breakpoints, c = spec.intercepts, d = spec.slopes;
    if (c.length !== d.length || c.length !== p.length + 1)
      return { errors: ["need len(intercepts) == len(slopes) == len(breakpoints) + 1"] };
    if (p.length && (p[0] <= 0 || !strictlyIncreasing(p)))
      return { errors: ["positive-half breakpoints must be > 0 and strictly increasing"] };
    var negT = p.slice().reverse().map(function (v) { return -v; });
    var negA = c.slice().reverse().map(function (v) { return -v; });
    var negB = d.slice().reverse();
    if (c[0] === 0) {
      bps = negT.concat(p);
      a = negA.slice(0, -1).concat(c);
      b = negB.slice(0, -1).concat(d);
    } else {
      bps = negT.concat([0], p);
      a = negA.concat(c);
      b = negB.concat(d);
    }
    return { pw: { breakpoints: bps, intercepts: a, slopes: b }, kind: kind, errors: [] };
  }
  if (kind === "points") {
    if (!numArray(spec.x) || !numArray(spec.y)) return { errors: ["points requires numeric arrays x and y"] };
    var x = spec.x, y = spec.y;
    if (x.length !== y.length || x.length < 2) return { errors: ["points requires at least two (x, y) pairs of equal length"] };
    if (!strictlyIncreasing(x)) return { errors: ["points.x must be strictly increasing"] };
    var extrap = spec.extrapolation === undefined ? "linear" : spec.extrapolation;
    if (extrap !== "linear" && extrap !== "constant") return { errors: ["points.extrapolation must be 'linear' or 'constant'"] };
    var slopes = [], inter = [];
    for (var i = 0; i + 1 < x.length; i++) {
      var sl = (y[i + 1] - y[i]) / (x[i + 1] - x[i]);
      if (!isFinite(sl)) return { errors: ["points produces non-finite slope"] };
      slopes.push(sl);
      inter.push(y[i] - sl * x[i]);
    }
    var leftA = extrap === "linear" ? inter[0] : y[0], leftB = extrap === "linear" ? slopes[0] : 0;
    var rightA = extrap === "linear" ? inter[inter.length - 1] : y[y.length - 1], rightB = extrap === "linear" ? slopes[slopes.length - 1] : 0;
    if (spec.odd) {
      if (x[0] !== 0 || y[0] !== 0) return { errors: ["odd points tables must start at (0, 0)"] };
      var oddRes = parseControllerSpec({
        type: "odd_piecewise_affine",
        breakpoints: x.slice(1),
        intercepts: inter.concat([rightA]),
        slopes: slopes.concat([rightB])
      });
      if (!oddRes.errors.length) oddRes.kind = "points";
      return oddRes;
    }
    return {
      pw: { breakpoints: x.slice(), intercepts: [leftA].concat(inter, [rightA]), slopes: [leftB].concat(slopes, [rightB]) },
      kind: kind,
      errors: []
    };
  }
  return { errors: ["unknown controller.type: " + JSON.stringify(kind) + " (expected linear, piecewise_affine, odd_piecewise_affine, or points)"] };
}
function evalPw(pw, x) {
  var bps = pw.breakpoints, lo = 0, hi = bps.length;
  while (lo < hi) {
    var mid = (lo + hi) >> 1;
    if (bps[mid] <= x) lo = mid + 1; else hi = mid;
  }
  return pw.intercepts[lo] + pw.slopes[lo] * x;
}
function pwPlotData(pw, sigma) {
  var L = 6 * sigma, bps = pw.breakpoints, a = pw.intercepts, b = pw.slopes, n = a.length;
  var first = 0, last = n - 1;
  while (first < bps.length && bps[first] <= -L) first++;
  while (last > 0 && bps[last - 1] >= L) last--;
  var count = last - first + 1, segs = null, pts = null, ymin = Infinity, ymax = -Infinity;
  if (count <= 1500) {
    segs = [];
    for (var i = first; i <= last; i++) {
      var x0 = i === 0 ? -L : Math.max(-L, bps[i - 1]);
      var x1 = i === n - 1 ? L : Math.min(L, bps[i]);
      if (x1 < x0) continue;
      var y0 = a[i] + b[i] * x0, y1 = a[i] + b[i] * x1;
      segs.push([x0, y0, x1, y1]);
      if (y0 < ymin) ymin = y0; if (y0 > ymax) ymax = y0;
      if (y1 < ymin) ymin = y1; if (y1 > ymax) ymax = y1;
    }
  } else {
    pts = [];
    for (var j = 0; j <= 480; j++) {
      var x = -L + (2 * L * j) / 480, y = evalPw(pw, x);
      pts.push([x, y]);
      if (y < ymin) ymin = y; if (y > ymax) ymax = y;
    }
  }
  return { segments: segs, points: pts, ymin: ymin, ymax: ymax };
}
function checkMonotoneOdd(pw, sigma) {
  var odd = true, mono = true, prev = -Infinity, N = 120;
  for (var i = 0; i <= N; i++) {
    var x = -6 * sigma + (12 * sigma * i) / N, y = evalPw(pw, x);
    if (y < prev - 1e-7) mono = false;
    prev = y;
  }
  for (var j = 1; j <= 40; j++) {
    var xp = (6 * sigma * j) / 40;
    if (Math.abs(evalPw(pw, xp) + evalPw(pw, -xp)) > 1e-7) { odd = false; break; }
  }
  return { odd: odd, mono: mono };
}
function validateSubmissionObj(sub) {
  var errors = [], warnings = [], limits = D.limits || { max_pieces: 100000 };
  if (!sub || typeof sub !== "object" || Array.isArray(sub)) return { errors: ["Top-level JSON must be an object."], warnings: [] };
  ["schema", "name", "authors", "date", "setting", "controller"].forEach(function (k) {
    if (!(k in sub)) errors.push("Missing required field '" + k + "'.");
  });
  if (sub.schema !== undefined && sub.schema !== "witsenhausen-controller/v1")
    errors.push("schema must be 'witsenhausen-controller/v1'.");
  if (sub.name !== undefined && (typeof sub.name !== "string" || !sub.name.trim()))
    errors.push("name must be a non-empty string.");
  if (sub.authors !== undefined) {
    if (!Array.isArray(sub.authors) || !sub.authors.length || !sub.authors.every(function (a) { return typeof a === "string" && a.trim(); }))
      errors.push("authors must be a non-empty list of non-empty strings.");
  }
  if (sub.date !== undefined) {
    if (!isValidCalendarDate(sub.date)) errors.push("date must be a valid calendar date written YYYY-MM-DD.");
    else if (isFutureDate(sub.date)) errors.push("date cannot be in the future.");
  }
  if (sub.verified_on !== undefined && sub.verified_on !== null) {
    if (!isValidCalendarDate(sub.verified_on)) errors.push("verified_on must be a valid calendar date written YYYY-MM-DD.");
    else if (isFutureDate(sub.verified_on)) errors.push("verified_on cannot be in the future.");
    else if (isValidCalendarDate(sub.date) && sub.verified_on < sub.date) errors.push("verified_on cannot be earlier than date.");
  }
  if (sub.ported_by !== undefined && sub.ported_by !== null && (typeof sub.ported_by !== "string" || !sub.ported_by.trim()))
    errors.push("ported_by must be a non-empty string.");
  if (sub.ai_assistance !== undefined && sub.ai_assistance !== null && (typeof sub.ai_assistance !== "string" || !sub.ai_assistance.trim()))
    errors.push("ai_assistance must be a non-empty sentence (or omit the field if no AI helped).");
  if (sub.claimed_cost !== undefined && sub.claimed_cost !== null && !isFiniteNum(sub.claimed_cost))
    errors.push("claimed_cost must be a finite number.");
  ["name", "short_name", "method", "ai_assistance", "notes"].forEach(function (k) {
    if (typeof sub[k] === "string" && (sub[k].split("$").length - 1) % 2 !== 0)
      errors.push(k + " has an odd number of $ signs (unmatched LaTeX delimiter).");
  });
  var st = null;
  if (sub.setting !== undefined) {
    st = findSettingByParams(sub.setting);
    if (!st) errors.push("setting must match one of the leaderboard settings (" + D.settings.map(function (s) { return "k=" + s.k + ", σ=" + s.sigma; }).join("; ") + ").");
  }
  var parsed = sub.controller !== undefined ? parseControllerSpec(sub.controller) : { errors: [] };
  parsed.errors.forEach(function (e) { errors.push(e); });
  var pw = parsed.pw || null;
  if (pw && pw.intercepts.length > limits.max_pieces)
    errors.push("Controller has " + pw.intercepts.length.toLocaleString("en-US") + " pieces; at most " + limits.max_pieces.toLocaleString("en-US") + " are accepted.");
  if (pw && st && !errors.length) {
    var props = checkMonotoneOdd(pw, st.sigma);
    if (!props.mono) warnings.push("Note: f(x0) decreases somewhere on [-6σ, 6σ] (an optimal controller is monotonically non-decreasing).");
    if (!sub.method || !String(sub.method).trim()) warnings.push("Tip: adding a one-sentence \"method\" field helps readers understand your controller.");
    return { errors: errors, warnings: warnings, pw: pw, st: st, kind: parsed.kind, nPieces: pw.intercepts.length, odd: props.odd, mono: props.mono };
  }
  return { errors: errors, warnings: warnings, pw: pw, st: st, kind: parsed.kind, nPieces: pw ? pw.intercepts.length : 0 };
}
function buildAgentPrompt(targetId, mode) {
  var base = (D.site.site_url || "").replace(/\/$/, "");
  var llmsUrl = base ? base + "/llms.txt" : "llms.txt";
  var apiUrl = base ? base + "/api/leaderboard.json" : "api/leaderboard.json";
  var contribUrl = base ? base + "/contribute.html" : "contribute.html";
  var repo = D.site.repo_url || "";
  var st = targetId === "any" ? null : setting(targetId);
  if (mode === "short") {
    if (st) {
      return "Read " + llmsUrl + " and follow its instructions to beat the standing verified record for " +
        st.id + " (k = " + st.k + ", sigma = " + st.sigma + ").";
    }
    return "Read " + llmsUrl + " and follow its instructions to make verified progress on Witsenhausen's counterexample " +
      "(beat a standing verified record, reproduce an unverified published claim, or tighten a proven lower bound).";
  }
  if (st) {
    return "Goal: beat the standing verified record on Witsenhausen's counterexample for " + st.id + " (k = " + st.k + ", sigma = " + st.sigma + ").\n\n" +
      "Problem: x0 ~ N(0, sigma^2) and w ~ N(0, 1) are independent. The first controller sets x1 = f(x0); the second sees y = x1 + w and always uses g*(y) = E[x1 | y]. " +
      "Minimize J(f) = k^2 E[(x1 - x0)^2] + E[(x1 - g*(y))^2].\n" +
      "Setting: " + st.id + " (k = " + st.k + ", sigma = " + st.sigma + "). Check the current standing record in data/results.json (or " + apiUrl + ").\n\n" +
      "1. Clone " + repo + " and run: pip install -r requirements.txt\n" +
      "2. Read README.md and inspect scripts/optimize_reference.py (the standing baseline).\n" +
      "3. Score candidates only with witsenhausen.evaluate(f, " + st.k + ", " + st.sigma + "). Build f with witsenhausen.odd_piecewise_affine(...), witsenhausen.PiecewiseAffine(...), or witsenhausen.from_points(...). You may use check=False during fast search, but verify final candidates with check=True. Do not edit witsenhausen/, tests/, scripts/, or data/results.json.\n" +
      "4. A new record must beat the standing verified record in data/results.json by strictly more than 1e-13 plus both error estimates (<= 100,000 pieces, error estimate <= 1e-6).\n" +
      "5. Save your controller to submissions/" + st.id + "/<your-slug>.json (schema witsenhausen-controller/v1, with today's YYYY-MM-DD \"date\", \"method\", \"claimed_cost\", and \"ai_assistance\" naming the AI model and what it did).\n" +
      "6. Run python scripts/score_all.py --check and open a pull request (or submit the validated JSON at " + contribUrl + "#" + st.id + ").\n" +
      "7. If you do not beat the record, report the best verified cost reached and what you tried.";
  }
  return "Goal: make verified progress on Witsenhausen's counterexample (beat a standing verified record, reproduce an unverified published claim, or tighten a proven lower bound).\n\n" +
    "Problem: x0 ~ N(0, sigma^2) and w ~ N(0, 1) independent; x1 = f(x0); y = x1 + w; J(f) = k^2 E[(x1 - x0)^2] + E[(x1 - E[x1 | y])^2].\n" +
    "Tracked settings: " + D.settings.map(function (x) { return x.id; }).join(", ") + ". Check the latest standing records in data/results.json (or " + apiUrl + ") and unverified claims in data/literature.json.\n\n" +
    "1. Clone " + repo + " and run: pip install -r requirements.txt\n" +
    "2. Read README.md, data/literature.json, and scripts/optimize_reference.py.\n" +
    "3. Score candidates only with witsenhausen.evaluate(f, k, sigma). You may use check=False during fast search, but verify final candidates with check=True. Do not edit witsenhausen/, tests/, scripts/, or data/results.json in a controller submission.\n" +
    "4. A new record must beat the standing verified record in data/results.json by strictly more than 1e-13 plus both error estimates (<= 100,000 pieces, error estimate <= 1e-6).\n" +
    "5. Save your controller to submissions/<setting-id>/<your-slug>.json (schema witsenhausen-controller/v1, with today's YYYY-MM-DD \"date\", \"method\", \"claimed_cost\", and \"ai_assistance\" naming the AI model and what it did).\n" +
    "6. Run python scripts/score_all.py --check and open a pull request (or submit the validated JSON at " + contribUrl + ").\n" +
    "7. If you do not beat a record, report the best verified cost reached and what you tried.";
}
function renderPreviewOverlay(pw, st) {
  var wrap = document.getElementById("sub-preview-wrap");
  var box = clear("sub-preview");
  if (!pw || !st) { wrap.hidden = true; return; }
  wrap.hidden = false;
  var L = 6 * st.sigma, rec = recordOf(st), subPlot = pwPlotData(pw, st.sigma);
  var colSub = cssVar("--s2"), colRec = cssVar("--s1");
  var ylo = Math.min(-L, subPlot.ymin), yhi = Math.max(L, subPlot.ymax);
  var layers = [{ ref: true, points: [[-L, -L], [L, L]] }];
  if (rec && rec.plot) {
    ylo = Math.min(ylo, Math.min.apply(null, rec.plot.f));
    yhi = Math.max(yhi, Math.max.apply(null, rec.plot.f));
    layers.push({ segments: segmentsOf(rec.plot, -L, L), color: colRec, dashed: true });
  }
  layers.push(subPlot.segments ? { segments: subPlot.segments, color: colSub } : { points: subPlot.points, color: colSub });
  linePlot(box, {
    height: 300, x: [-L, L], y: [ylo, yhi],
    xLabel: "initial state $x_0$", yLabel: "$x_1 = f(x_0)$",
    aria: "Preview of submitted controller overlaid against the standing record for " + st.id,
    layers: layers,
    readout: function (x) {
      var fx = evalPw(pw, x);
      var rows = [{ value: num(fx, 3), label: "$= f(x_0)$ submitted at $x_0 = " + x.toFixed(2) + "$", y: fx, color: colSub }];
      if (rec && rec.plot) {
        var rx = fAt(rec.plot, x);
        rows.push({ value: num(rx, 3), label: "$= f_{\\mathrm{rec}}(x_0)$ standing record", y: rx, color: colRec });
        rows.push({ value: num(fx - rx, 3), label: "$= \\Delta f$ (submitted − record)" });
      }
      return rows;
    }
  });
}
function redrawContribPreview() {
  if (contribPreviewState) renderPreviewOverlay(contribPreviewState.pw, contribPreviewState.st);
}
function renderContribute() {
  document.getElementById("example").textContent = D.example;

  /* 1. AI agent prompt panel */
  var hashId = decodeURIComponent(location.hash.slice(1));
  var initialSetting = setting(hashId) ? hashId : D.benchmark;
  var initialAgentTarget = setting(hashId) ? hashId : "any";
  var agentSel = document.getElementById("agent-setting");
  var modeShort = document.getElementById("mode-short"), modeFull = document.getElementById("mode-full");
  var promptBox = document.getElementById("prompt"), copyPromptBtn = document.getElementById("copy-prompt");
  var promptMode = "short";
  if (agentSel && promptBox) {
    clear("agent-setting");
    agentSel.append(h("option", { value: "any", text: "Any setting (open progress)" }));
    D.settings.forEach(function (st) {
      agentSel.append(h("option", { value: st.id, text: settingLabel(st) }));
    });
    agentSel.value = initialAgentTarget;
    function updatePrompt() {
      promptBox.textContent = buildAgentPrompt(agentSel.value, promptMode);
      modeShort.setAttribute("aria-pressed", String(promptMode === "short"));
      modeFull.setAttribute("aria-pressed", String(promptMode === "full"));
    }
    agentSel.addEventListener("change", updatePrompt);
    modeShort.addEventListener("click", function () { promptMode = "short"; updatePrompt(); });
    modeFull.addEventListener("click", function () { promptMode = "full"; updatePrompt(); });
    copyPromptBtn.addEventListener("click", function () { copyText(promptBox.textContent, copyPromptBtn, "Copy prompt"); });
    updatePrompt();
  }

  /* 2. Settings reference table */
  var stb = clear("settings-rows");
  D.settings.forEach(function (st) {
    var rec = recordOf(st), bestB = bestVerifiedBound(st), bestClB = bestUnverifiedBound(st);
    var lbDisp = bestB ? bestB.display : fmtBound(st.lower_bounds.best_value);
    var clKind = bestClB && bestClB.evidence === "Lean (author-checked)" ? "Lean (author-checked)" : "claimed";
    var lbTip = bestB ? bestB.name + " (" + bestB.evidence + ")" +
      (bestClB && bestClB.value > bestB.value_rounded_down ? "; highest " + clKind + ": " + bestClB.display + " (" + shortAuthors(bestClB.authors) + ", " + bestClB.year + ")" : "") : null;
    var pick = h("button", { class: "btn", type: "button", text: "Use in prompt" });
    pick.addEventListener("click", function () {
      if (agentSel) { agentSel.value = st.id; agentSel.dispatchEvent(new Event("change")); }
      var sec = document.getElementById("agent");
      if (sec && !sec.hidden) sec.scrollIntoView();
    });
    stb.append(h("tr", null,
      h("td", null, h("code", { text: st.id })),
      h("td", { class: "num", text: String(st.k) }),
      h("td", { class: "num", text: String(st.sigma) }),
      valueCell(rec ? shortCost(rec.result.cost) : "none", rec ? "J(f) = " + fmtCost(rec.result.cost) : null),
      valueCell(lbDisp, lbTip),
      h("td", { class: "nowrap" }, pick, " ", h("a", { href: "leaderboard.html#" + st.id, text: "Leaderboard" }))));
  });
  alignValues(stb);

  /* 3. Interactive browser validator, metadata helper & GitHub submitter */
  var ta = document.getElementById("sub-json");
  var fileInput = document.getElementById("sub-file");
  var dropZone = document.getElementById("sub-drop");
  var loadExBtn = document.getElementById("sub-load-example");
  var clearBtn = document.getElementById("sub-clear");
  var statusBox = document.getElementById("sub-status");
  var ghBtn = document.getElementById("sub-github");
  var dlBtn = document.getElementById("sub-download");
  var cpBtn = document.getElementById("sub-copy");
  var noteEl = document.getElementById("sub-submit-note");
  var meta = {
    setting: document.getElementById("meta-setting"),
    date: document.getElementById("meta-date"),
    name: document.getElementById("meta-name"),
    authors: document.getElementById("meta-authors"),
    method: document.getElementById("meta-method"),
    ai: document.getElementById("meta-ai"),
    sourceUrl: document.getElementById("meta-source-url"),
    claimed: document.getElementById("meta-claimed")
  };
  D.settings.forEach(function (st) {
    meta.setting.append(h("option", { value: st.id, text: settingLabel(st) }));
  });
  meta.setting.value = initialSetting;
  meta.date.value = todayISO();

  var validState = null;  /* { sub, st, pw, slug, jsonText, issueUrl, direct } */
  var uploadedSlug = null;
  var syncingMeta = false;

  function fillMetaFromSub(sub) {
    syncingMeta = true;
    var st = findSettingByParams(sub.setting);
    if (st) meta.setting.value = st.id;
    meta.date.value = typeof sub.date === "string" ? sub.date : todayISO();
    meta.name.value = typeof sub.name === "string" ? sub.name : "";
    meta.authors.value = Array.isArray(sub.authors) ? sub.authors.join(", ") : "";
    meta.method.value = typeof sub.method === "string" ? sub.method : "";
    meta.ai.value = typeof sub.ai_assistance === "string" ? sub.ai_assistance : "";
    meta.sourceUrl.value = sub.source && typeof sub.source.url === "string" ? sub.source.url : "";
    meta.claimed.value = isFiniteNum(sub.claimed_cost) ? String(sub.claimed_cost) : "";
    syncingMeta = false;
  }
  function applyMetaToJson() {
    if (syncingMeta) return;
    var raw = ta.value.trim(), obj = null;
    if (raw) {
      try { obj = JSON.parse(raw); } catch (e) { return; }
    }
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) obj = {};
    if (!obj.controller && obj.type) {
      obj = { controller: obj };
    }
    var st = setting(meta.setting.value) || setting(D.benchmark);
    var out = {
      schema: "witsenhausen-controller/v1",
      name: meta.name.value.trim() || obj.name || "My controller",
      authors: meta.authors.value.trim()
        ? meta.authors.value.split(",").map(function (s) { return s.trim(); }).filter(Boolean)
        : (Array.isArray(obj.authors) && obj.authors.length ? obj.authors : ["Your Name"]),
      date: meta.date.value.trim() || todayISO(),
      setting: { k: st.k, sigma: st.sigma }
    };
    if (meta.method.value.trim()) out.method = meta.method.value.trim();
    if (meta.ai.value.trim()) out.ai_assistance = meta.ai.value.trim();
    if (meta.sourceUrl.value.trim()) {
      out.source = { kind: (obj.source && obj.source.kind) || "code", url: meta.sourceUrl.value.trim() };
    }
    var cl = meta.claimed.value.trim();
    if (cl !== "") {
      var cn = Number(cl);
      out.claimed_cost = isFinite(cn) ? cn : cl;
    }
    if (obj.short_name) out.short_name = obj.short_name;
    if (obj.ported_by) out.ported_by = obj.ported_by;
    if (obj.verified_on) out.verified_on = obj.verified_on;
    if (obj.notes) out.notes = obj.notes;
    if (obj.controller) out.controller = obj.controller;
    ta.value = JSON.stringify(out, null, 2);
    validateAndRender(false);
  }
  Object.keys(meta).forEach(function (k) {
    meta[k].addEventListener("change", applyMetaToJson);
    if (meta[k].tagName === "INPUT") meta[k].addEventListener("input", applyMetaToJson);
  });

  function buildIssueAction(sub, st, slug, jsonText) {
    var repo = (D.site.repo_url || "").replace(/\/$/, "");
    if (!repoConfigured()) return { url: null, mode: "none" };
    var title = "[Submission] " + st.id + ": " + sub.name;
    var base = repo + "/issues/new?template=submit-controller.yml&labels=submission" +
      "&title=" + encodeURIComponent(title) +
      "&setting=" + encodeURIComponent(issueSettingOption(st)) +
      "&slug=" + encodeURIComponent(slug);
    var directUrl = base + "&json=" + encodeURIComponent(jsonText);
    if (directUrl.length <= 7500) return { url: directUrl, mode: "direct" };
    if (jsonText.length <= 60000) return { url: base, mode: "paste" };
    var attachMsg = "Attaching " + slug + ".json in a /verify comment below.";
    return { url: base + "&json=" + encodeURIComponent(attachMsg), mode: "attach" };
  }
  var defaultNoteHtml = noteEl.innerHTML;
  function setSubmitNote(mode, slug, kb) {
    if (mode === "paste") {
      noteEl.textContent = "Medium file (" + kb + " KB): clicking the button copies your JSON to the clipboard and opens the GitHub form. Paste (Ctrl+V / Cmd+V) into the Controller JSON box and click Create. Within about a minute, GitHub Actions verifies it and opens a pull request.";
    } else if (mode === "attach") {
      noteEl.textContent = "Large file (" + kb + " KB): clicking the button downloads " + slug + ".json and opens the GitHub form. Click Create, then reply with /verify and attach " + slug + ".json in the comment box (using GitHub's file-attach bar).";
    } else {
      noteEl.innerHTML = defaultNoteHtml;
    }
  }
  function triggerDownload(filename, text) {
    var blob = new Blob([text], { type: "application/json;charset=utf-8" });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
  }
  function setButtons(enabled) {
    ghBtn.disabled = !enabled || !repoConfigured();
    dlBtn.disabled = !enabled;
    cpBtn.disabled = !enabled;
  }
  function validateAndRender(syncMeta) {
    var raw = ta.value.trim();
    validState = null;
    contribPreviewState = null;
    if (!raw) {
      statusBox.className = "sub-status idle";
      statusBox.textContent = "";
      statusBox.append(h("p", { math: "Drop or paste a controller JSON to validate it and preview $x_1 = f(x_0)$ against the current record." }));
      renderPreviewOverlay(null, null);
      setButtons(false);
      ghBtn.textContent = "Verify & submit via GitHub →";
      setSubmitNote("direct");
      return;
    }
    var obj;
    try {
      obj = JSON.parse(raw);
    } catch (e) {
      statusBox.className = "sub-status err";
      statusBox.textContent = "";
      statusBox.append(h("p", { class: "status-title", text: "Invalid JSON syntax" }), h("p", { text: String(e.message || e) }));
      renderPreviewOverlay(null, null);
      setButtons(false);
      return;
    }
    /* Convenience: if the user pasted a bare controller object, wrap it with the metadata fields. */
    if (obj && typeof obj === "object" && !Array.isArray(obj) && !obj.controller && typeof obj.type === "string") {
      var st0 = setting(meta.setting.value) || setting(D.benchmark);
      obj = {
        schema: "witsenhausen-controller/v1",
        name: meta.name.value.trim() || "My controller",
        authors: meta.authors.value.trim() ? meta.authors.value.split(",").map(function (s) { return s.trim(); }).filter(Boolean) : ["Your Name"],
        date: meta.date.value.trim() || todayISO(),
        setting: { k: st0.k, sigma: st0.sigma },
        method: meta.method.value.trim() || "Describe how this controller was found",
        controller: obj
      };
      ta.value = JSON.stringify(obj, null, 2);
      document.getElementById("sub-meta-box").open = true;
    }
    if (syncMeta) fillMetaFromSub(obj);
    var res = validateSubmissionObj(obj);
    if (res.errors.length) {
      statusBox.className = "sub-status err";
      statusBox.textContent = "";
      var ulErr = h("ul");
      res.errors.forEach(function (msg) { ulErr.append(h("li", { text: msg })); });
      statusBox.append(h("p", { class: "status-title", text: res.errors.length === 1 ? "1 validation problem" : res.errors.length + " validation problems" }), ulErr);
      renderPreviewOverlay(res.pw, res.st);
      if (res.pw && res.st) contribPreviewState = { pw: res.pw, st: res.st };
      setButtons(false);
      return;
    }
    var jsonText = JSON.stringify(obj, null, 1) + "\n";
    var slug = slugify(uploadedSlug || obj.short_name || obj.name);
    var issue = buildIssueAction(obj, res.st, slug, jsonText);
    validState = { sub: obj, st: res.st, pw: res.pw, slug: slug, jsonText: jsonText, issueUrl: issue.url, mode: issue.mode };
    contribPreviewState = { pw: res.pw, st: res.st };
    statusBox.className = "sub-status ok";
    statusBox.textContent = "";
    var kb = (jsonText.length / 1024).toFixed(1);
    var summary = res.st.id + " · " + res.kind + " · " + res.nPieces.toLocaleString("en-US") + " piece" + (res.nPieces === 1 ? "" : "s") +
      " · " + (res.odd ? "odd" : "non-odd") + " · " + kb + " KB";
    statusBox.append(
      h("p", { class: "status-title", text: "Valid witsenhausen-controller/v1 submission" }),
      h("p", { class: "status-meta", text: summary })
    );
    if (issue.mode === "paste") {
      statusBox.append(h("p", { class: "status-warn", text: "Ready to paste: clicking the button copies your JSON and opens the GitHub form so you can press Ctrl+V in the Controller JSON box." }));
    } else if (issue.mode === "attach") {
      statusBox.append(h("p", { class: "status-warn", text: "Large file: clicking the button downloads " + slug + ".json and opens the GitHub form. Submit the issue, then reply with /verify and attach " + slug + ".json." }));
    }
    res.warnings.forEach(function (w) { statusBox.append(h("p", { class: "status-warn", text: w })); });
    renderPreviewOverlay(res.pw, res.st);
    setButtons(true);
    ghBtn.textContent = issue.mode === "direct" ? "Verify & submit via GitHub →"
      : issue.mode === "paste" ? "Copy JSON & open GitHub form →"
      : "Download & open GitHub form →";
    setSubmitNote(issue.mode, slug, kb);
  }

  ta.addEventListener("input", function () { if (!ta.value.trim()) uploadedSlug = null; validateAndRender(true); });
  fileInput.addEventListener("change", function () {
    var f = fileInput.files && fileInput.files[0];
    if (!f) return;
    uploadedSlug = f.name.replace(/\.json$/i, "");
    var reader = new FileReader();
    reader.onload = function () { ta.value = String(reader.result || ""); validateAndRender(true); };
    reader.readAsText(f);
    fileInput.value = "";
  });
  ["dragenter", "dragover"].forEach(function (ev) {
    dropZone.addEventListener(ev, function (e) { e.preventDefault(); dropZone.classList.add("over"); });
  });
  ["dragleave", "drop"].forEach(function (ev) {
    dropZone.addEventListener(ev, function (e) { e.preventDefault(); dropZone.classList.remove("over"); });
  });
  dropZone.addEventListener("drop", function (e) {
    var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (!f) return;
    uploadedSlug = f.name.replace(/\.json$/i, "");
    var reader = new FileReader();
    reader.onload = function () { ta.value = String(reader.result || ""); validateAndRender(true); };
    reader.readAsText(f);
  });
  loadExBtn.addEventListener("click", function () {
    uploadedSlug = null;
    var ex = JSON.parse(D.example);
    ex.date = todayISO();
    ta.value = JSON.stringify(ex, null, 2);
    validateAndRender(true);
  });
  clearBtn.addEventListener("click", function () {
    uploadedSlug = null;
    ta.value = "";
    validateAndRender(false);
  });
  ghBtn.addEventListener("click", function () {
    if (!validState || !validState.issueUrl) return;
    if (validState.mode === "paste") {
      copyText(validState.jsonText);
      noteEl.textContent = "JSON copied to clipboard. On the GitHub page that just opened, click inside the Controller JSON box, press Ctrl+V (or Cmd+V), and click Create.";
    } else if (validState.mode === "attach") {
      triggerDownload(validState.slug + ".json", validState.jsonText);
      noteEl.textContent = "Downloaded " + validState.slug + ".json. On GitHub, click Create on the issue, then post a /verify comment with " + validState.slug + ".json attached via GitHub's file-attach bar.";
    }
    window.open(validState.issueUrl, "_blank", "noopener");
  });
  dlBtn.addEventListener("click", function () {
    if (!validState) return;
    triggerDownload(validState.slug + ".json", validState.jsonText);
  });
  cpBtn.addEventListener("click", function () {
    if (!validState) return;
    copyText(validState.jsonText, cpBtn, "Copy JSON");
  });

  /* 4. Open targets list */
  var st = setting(D.benchmark), rec = recordOf(st), bestRep = bestClaim(D.benchmark), bestB = bestVerifiedBound(st);
  var bestBDisp = bestB ? bestB.display : fmtBound(st.lower_bounds.best_value);
  var first = ["A verified cost below the benchmark record, $" + shortCost(rec.result.cost) + "$, by the margin of the ", { href: "verification.html#record-rule", text: "record rule" }, "."];
  if (bestRep && bestRep.reported_cost < rec.result.cost) first.push(" In particular, a controller file that reproduces the $" + fmtReported(bestRep) + "$ claimed by " +
    andJoin(bestRep.authors) + " would settle whether that value or the verified record is the better one.");
  var ul = clear("targets");
  [
    first,
    ["A lower bound above $" + bestBDisp + "$ at the benchmark, or an independent check of a bound that is only claimed or author-checked (", { href: "#lower-bound", text: "how to submit one" }, ")."],
    ["A controller file that reproduces one of the ", { href: "leaderboard.html", text: "claimed costs on the leaderboard" }, ", or a check showing that a printed cost is wrong, which marks the claim as disputed."],
    ["A new result about the optimum for the ", { href: "theory.html", text: "theory log" }, ", or a correction to an entry."]
  ].forEach(function (parts) { ul.append(h("li", null, rich(parts))); });
}

/* Wire generic copy buttons on code blocks across all pages */
document.querySelectorAll("[data-copy-target]").forEach(function (btn) {
  var id = btn.getAttribute("data-copy-target"), idle = btn.textContent;
  btn.addEventListener("click", function () {
    var target = document.getElementById(id);
    if (target) copyText(target.textContent, btn, idle);
  });
});

/* Text that is copied when clicked (the email address on the About page). A small label over it says so. */
document.querySelectorAll("[data-copy-text]").forEach(function (btn) {
  var idle = "Click to copy", timer = null, status = h("span", { class: "sr-only", role: "status" });
  btn.setAttribute("data-tip", idle);
  btn.setAttribute("aria-label", btn.textContent + ", click to copy");
  btn.after(status);
  btn.addEventListener("click", function () {
    copyText(btn.getAttribute("data-copy-text"), function () {
      btn.setAttribute("data-tip", "Copied");
      btn.classList.add("copied");
      status.textContent = "Copied";
      clearTimeout(timer);
      timer = setTimeout(function () { btn.setAttribute("data-tip", idle); btn.classList.remove("copied"); status.textContent = ""; }, 1600);
    });
  });
});

/* ---------- start ---------- */
var redraw = null, recolor = null;  /* redraw: after a resize; recolor: after the theme changes */
if (D) {
  if (PAGE === "index") { renderStanding(); renderProgress(); renderNews(4); renderTop(4); renderTopBounds(4); redraw = recolor = renderProgress; }
  else if (PAGE === "leaderboard") { initLeaderboard(); recolor = renderBoard; }
  else if (PAGE === "history") { renderHistory(); redraw = recolor = renderHistoryCharts; }
  else if (PAGE === "theory") renderTheory();
  else if (PAGE === "contribute") { renderContribute(); redraw = recolor = redrawContribPreview; }
}
if (redraw) {
  var lastW = window.innerWidth, timer = null;
  window.addEventListener("resize", function () {
    clearTimeout(timer);
    timer = setTimeout(function () { if (Math.abs(window.innerWidth - lastW) >= 40) { lastW = window.innerWidth; redraw(); } }, 200);
  });
}
/* ---------- light and dark: the button in the top bar. The site starts light; a reader's choice is kept in
   localStorage ("wl-theme") and applied by the <head> before the page is drawn. ---------- */
function themeNow() {
  return document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
}
function showThemeButton(btn) {
  var next = themeNow() === "dark" ? "light" : "dark", svg = btn.querySelector("svg");
  while (svg.firstChild) svg.removeChild(svg.firstChild);
  if (next === "dark") svg.append(s("path", { d: "M13.2 10.4A5.6 5.6 0 0 1 5.6 2.8a5.6 5.6 0 1 0 7.6 7.6z", fill: "currentColor" }));
  else svg.append(s("circle", { cx: 8, cy: 8, r: 3, fill: "currentColor" }),
    s("path", { d: "M8 1.2v1.8M8 13v1.8M1.2 8H3M13 8h1.8M3.2 3.2l1.3 1.3M11.5 11.5l1.3 1.3M3.2 12.8l1.3-1.3M11.5 4.5l1.3-1.3",
      fill: "none", stroke: "currentColor", "stroke-width": 1.4, "stroke-linecap": "round" }));
  btn.setAttribute("aria-label", "Switch to " + next + " mode");
}
var themeBtn = document.getElementById("theme");
if (themeBtn) {
  showThemeButton(themeBtn);
  themeBtn.addEventListener("click", function () {
    var next = themeNow() === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    try { localStorage.setItem("wl-theme", next); } catch (e) { /* storage off: the choice lasts for this page only */ }
    showThemeButton(themeBtn);
    if (recolor) recolor();  /* charts were drawn with the old colours */
  });
}

/* An address that points inside a closed <details> (verification.html#eq-12, where the formulas are folded
   away) opens it, so the target can be shown. */
function openFolded() {
  var id = decodeURIComponent(location.hash.slice(1)), target = id && document.getElementById(id);
  var box = target && target.closest ? target.closest("details") : null;
  if (box && !box.open) { box.open = true; target.scrollIntoView(); }
}
openFolded();
window.addEventListener("hashchange", openFolded);

/* Fonts and maths change line heights after the browser has jumped to an #anchor
   (problem.html#eq-6); on a fresh visit, put the target back at the top of the window. */
window.addEventListener("load", function () {
  var nav = window.performance && performance.getEntriesByType ? performance.getEntriesByType("navigation")[0] : null;
  if (nav && nav.type !== "navigate") return;
  var id = decodeURIComponent(location.hash.slice(1)), target = id && document.getElementById(id);
  if (!target) return;
  (document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve()).then(function () {
    var root = document.documentElement, behaviour = root.style.scrollBehavior;
    root.style.scrollBehavior = "auto";
    target.scrollIntoView();
    root.style.scrollBehavior = behaviour;
  });
});
})();
