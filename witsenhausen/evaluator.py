"""Reference cost evaluator for Witsenhausen's counterexample.

Model
-----
    X0 ~ N(0, sigma^2),  W ~ N(0, 1), independent
    X1 = f(X0)            first controller   (its input is U1 = f(X0) - X0)
    Y  = X1 + W           what the second controller observes
    J  = k^2 E[(f(X0) - X0)^2] + E[(X1 - g(Y))^2]

For any f the best second controller is the conditional mean
g*(y) = E[X1 | Y = y].  The evaluator always uses g*, so a controller is a
single function f and its score is J(f) = J(f, g*).

Controllers are piecewise affine with finitely many pieces (jumps allowed):

    f(x) = a_i + b_i x   for x in [t_i, t_{i+1}),   t_0 = -inf, t_n = +inf.

Any controller can be approximated arbitrarily well in cost by such
functions, and every controller in the literature (steps, sloped steps,
sampled tables) is of this form.

Method
------
* k^2 E[(f - X0)^2] and E[X1^2] are sums of closed-form truncated-Gaussian
  moments (no quadrature).
* Given y, each piece contributes in closed form to the density of Y and to
  E[X1 | Y = y]:

      int_{t_i}^{t_{i+1}} phi_sigma(x) phi(y - a_i - b_i x) dx
          = N(y; a_i, 1 + b_i^2 sigma^2) * [Phi(beta_i) - Phi(alpha_i)]

  because X0 restricted to the piece is, given y, a truncated Gaussian with
  mean mu_i = b_i sigma^2 (y - a_i) / (1 + b_i^2 sigma^2) and standard
  deviation s_i = sigma / sqrt(1 + b_i^2 sigma^2); alpha_i, beta_i are the
  piece edges in that standardized coordinate.  Everything is done in log
  space, so far tails neither underflow nor overflow.
* MMSE = E[(X1 - g*(Y))^2] = int p_Y(y) Var[X1 | Y = y] dy is the only
  numerical integral.  Integrating the conditional variance directly avoids
  the cancellation in E[X1^2] - E[g*(Y)^2] (every term is non-negative).
  It is computed with composite Gauss-Legendre quadrature on a window that
  holds all but a provably negligible part of the mass, then repeated with
  panels of half the width; the difference is the reported quadrature error.
* J = k^2 E[U1^2] + MMSE.
"""

from __future__ import annotations

import math
from dataclasses import asdict, dataclass

import numpy as np
from numpy.polynomial.legendre import leggauss
from scipy.special import log_ndtr, logsumexp

__all__ = [
    "EVALUATOR_VERSION",
    "PiecewiseAffine",
    "EvaluationResult",
    "evaluate",
    "posterior_mean",
]

EVALUATOR_VERSION = "1.1.0"

_LOG_SQRT_2PI = 0.5 * math.log(2.0 * math.pi)
# P(|N(0,1)| > 14) ~ 1.6e-44: margins used to bound the y-window.
_TAIL_Z = 14.0
# Positive-half Gauss-Legendre nodes and weights for symmetric integration on [-1, 1],
# used for short finite intervals in _trunc_moments to avoid log_ndtr subtraction.
_GL6_PAIRS = tuple((float(x), float(w)) for x, w in zip(*leggauss(6)) if x > 0.0)
_GL8_PAIRS = tuple((float(x), float(w)) for x, w in zip(*leggauss(8)) if x > 0.0)


# --------------------------------------------------------------------------
# Controllers
# --------------------------------------------------------------------------
@dataclass(frozen=True)
class PiecewiseAffine:
    """f(x) = intercepts[i] + slopes[i] * x on [breakpoints[i-1], breakpoints[i]).

    ``breakpoints`` has n-1 finite, strictly increasing entries; the first
    piece extends to -inf and the last to +inf.
    """

    breakpoints: np.ndarray
    intercepts: np.ndarray
    slopes: np.ndarray

    def __post_init__(self) -> None:
        t = np.asarray(self.breakpoints, dtype=float).ravel()
        a = np.asarray(self.intercepts, dtype=float).ravel()
        b = np.asarray(self.slopes, dtype=float).ravel()
        if a.shape != b.shape:
            raise ValueError("intercepts and slopes must have the same length")
        if a.size != t.size + 1:
            raise ValueError(
                f"need len(intercepts) == len(breakpoints) + 1, got {a.size} and {t.size}"
            )
        if t.size and (not np.all(np.isfinite(t)) or np.any(np.diff(t) <= 0)):
            raise ValueError("breakpoints must be finite and strictly increasing")
        if not (np.all(np.isfinite(a)) and np.all(np.isfinite(b))):
            raise ValueError("intercepts and slopes must be finite")
        object.__setattr__(self, "breakpoints", t)
        object.__setattr__(self, "intercepts", a)
        object.__setattr__(self, "slopes", b)

    @property
    def n_pieces(self) -> int:
        return int(self.intercepts.size)

    def edges(self) -> tuple[np.ndarray, np.ndarray]:
        lo = np.concatenate(([-np.inf], self.breakpoints))
        hi = np.concatenate((self.breakpoints, [np.inf]))
        return lo, hi

    def __call__(self, x):
        x = np.asarray(x, dtype=float)
        idx = np.searchsorted(self.breakpoints, x, side="right")
        return self.intercepts[idx] + self.slopes[idx] * x

    def with_breakpoints(self, extra) -> "PiecewiseAffine":
        """Same function, with additional (redundant) breakpoints inserted."""
        extra = np.asarray(extra, dtype=float).ravel()
        if self.breakpoints.size:
            # drop extras that (numerically) duplicate an existing breakpoint
            near = np.min(np.abs(extra[:, None] - self.breakpoints[None, :]), axis=1)
            extra = extra[near > 1e-9 * (1.0 + np.abs(extra))]
        t = np.union1d(self.breakpoints, extra)
        lo = np.concatenate(([-np.inf], t))
        hi = np.concatenate((t, [np.inf]))
        probe = np.where(
            np.isfinite(lo) & np.isfinite(hi),
            0.5 * (lo + hi),
            np.where(np.isfinite(lo), lo + 1.0, hi - 1.0),
        )
        probe[(~np.isfinite(lo)) & (~np.isfinite(hi))] = 0.0
        idx = np.searchsorted(self.breakpoints, probe, side="right")
        return PiecewiseAffine(t, self.intercepts[idx], self.slopes[idx])


# --------------------------------------------------------------------------
# Truncated standard normal moments
# --------------------------------------------------------------------------
def _log_phi(z):
    return -0.5 * z * z - _LOG_SQRT_2PI


def _gl_trunc_moments(l, h, mid, half, pairs, need_var: bool):
    """Truncated N(0,1) moments on finite [l, h] via symmetric Gauss-Legendre
    shifted about the midpoint (cancellation-free for short intervals)."""
    shift = np.abs(mid) * half
    i0 = np.zeros_like(mid)
    i1 = np.zeros_like(mid)
    i2 = np.zeros_like(mid) if need_var else None
    for xk, wk in pairs:
        d = half * xk
        base = -0.5 * d * d - shift
        md = mid * d
        wp = wk * np.exp(base - md)
        wm = wk * np.exp(base + md)
        i0 += wp + wm
        i1 += (wp - wm) * d
        if need_var:
            i2 += (wp + wm) * (d * d)
    with np.errstate(divide="ignore"):  # zero-width pieces have log P = -inf
        logh = np.log(half)
    logp = _log_phi(mid) + logh + shift + np.log(i0)
    dmean = i1 / i0
    mean = np.minimum(h, np.maximum(l, mid + dmean))
    if need_var:
        var = np.maximum(0.0, i2 / i0 - dmean * dmean)
        return logp, mean, var
    return logp, mean


def _trunc_moments(lo, hi, need_var: bool = False):
    """For Z ~ N(0,1) and lo < hi (either may be infinite) return

        log P(lo < Z < hi),  E[Z | lo < Z < hi],  Var[Z | lo < Z < hi] (optional)

    elementwise, to full double precision across narrow, moderate, and far-tail intervals.
    """
    lo = np.asarray(lo, dtype=float)
    hi = np.asarray(hi, dtype=float)
    lo, hi = np.broadcast_arrays(lo, hi)
    shape = lo.shape
    lo = lo.ravel()
    hi = hi.ravel()
    logp = np.empty(lo.size)
    mean = np.empty(lo.size)
    var = np.empty(lo.size) if need_var else None

    with np.errstate(invalid="ignore", over="ignore"):
        width = hi - lo
        mid_all = 0.5 * (lo + hi)
        mw = np.abs(mid_all) * width

    fin = np.isfinite(width)
    # 6th-order Hermite expansion around midpoint: machine precision for w < 0.05, |m|*w < 0.1
    # without calling exp().
    narrow = fin & (width < 0.05) & (mw < 0.1)
    # Symmetric Gauss-Legendre for moderate finite widths where log_ndtr subtraction loses digits.
    gl6 = fin & (~narrow) & (width < 0.25) & (mw < 1.2)
    gl8 = fin & (~narrow) & (~gl6) & (width < 0.5) & (mw < 2.5)
    wide = ~(narrow | gl6 | gl8)

    if narrow.any():
        l = lo[narrow]
        h = hi[narrow]
        m = mid_all[narrow]
        w = width[narrow]
        w2 = w * w
        w4 = w2 * w2
        m2 = m * m
        he2 = m2 - 1.0
        he4 = m2 * (m2 - 6.0) + 3.0
        he6 = m2 * (m2 * (m2 - 15.0) + 45.0) - 15.0
        d0 = he2 * w2 / 24.0 + he4 * w4 / 1920.0 + he6 * (w4 * w2) / 322560.0
        s0 = 1.0 + d0
        with np.errstate(divide="ignore"):  # zero-width pieces have log P = -inf
            logw_ = np.log(w)
        logp[narrow] = _log_phi(m) + logw_ + np.log1p(d0)
        he3 = m * (m2 - 3.0)
        he5 = m * (m2 * (m2 - 10.0) + 15.0)
        dmean = -(m / 12.0 + he3 * w2 / 480.0 + he5 * w4 / 53760.0) * w2 / s0
        mean[narrow] = np.minimum(h, np.maximum(l, m + dmean))
        if need_var:
            v = (1.0 / 12.0 + he2 * w2 / 160.0 + he4 * w4 / 10752.0) * w2 / s0 - dmean * dmean
            var[narrow] = np.maximum(0.0, v)

    if gl6.any():
        res = _gl_trunc_moments(lo[gl6], hi[gl6], mid_all[gl6], 0.5 * width[gl6], _GL6_PAIRS, need_var)
        logp[gl6], mean[gl6] = res[0], res[1]
        if need_var:
            var[gl6] = res[2]

    if gl8.any():
        res = _gl_trunc_moments(lo[gl8], hi[gl8], mid_all[gl8], 0.5 * width[gl8], _GL8_PAIRS, need_var)
        logp[gl8], mean[gl8] = res[0], res[1]
        if need_var:
            var[gl8] = res[2]

    if wide.any():
        l = lo[wide]
        h = hi[wide]
        lp = np.empty(l.size)
        upper = l >= 0.0
        lower = h <= 0.0
        mid = ~(upper | lower)
        with np.errstate(divide="ignore", invalid="ignore"):
            if lower.any():
                lh = log_ndtr(h[lower])
                ll = log_ndtr(l[lower])
                lp[lower] = lh + np.log(-np.expm1(ll - lh))
            if upper.any():
                lh = log_ndtr(-l[upper])
                ll = log_ndtr(-h[upper])
                lp[upper] = lh + np.log(-np.expm1(ll - lh))
            if mid.any():
                lp[mid] = np.log1p(
                    -(np.exp(log_ndtr(l[mid])) + np.exp(log_ndtr(-h[mid])))
                )
            logp[wide] = lp
            el = np.exp(_log_phi(l) - lp)  # phi(-inf) = 0 -> 0
            eh = np.exp(_log_phi(h) - lp)
            mu = el - eh
            mu = np.where(np.isfinite(lp), mu, 0.5 * (np.clip(l, -1e300, 1e300) + np.clip(h, -1e300, 1e300)))
            mean[wide] = np.minimum(h, np.maximum(l, mu))
            if need_var:
                lt = np.where(np.isfinite(l), l * el, 0.0)
                ht = np.where(np.isfinite(h), h * eh, 0.0)
                v = 1.0 + lt - ht - mu * mu
                var[wide] = np.where(np.isfinite(lp), np.maximum(v, 0.0), 0.0)

    out = (logp.reshape(shape), mean.reshape(shape))
    if need_var:
        out = out + (var.reshape(shape),)
    return out


# --------------------------------------------------------------------------
# Closed-form first-stage terms
# --------------------------------------------------------------------------
def _piece_moments(f: PiecewiseAffine, sigma: float):
    """Per piece: P(piece), E[X0 | piece], Var[X0 | piece]."""
    lo, hi = f.edges()
    logp, zmean, zvar = _trunc_moments(lo / sigma, hi / sigma, need_var=True)
    p = np.exp(logp)
    return p, sigma * zmean, sigma * sigma * zvar


def _second_moment(p, mean, var, a, b):
    """sum_i E[(a_i + b_i X0)^2 ; piece i] from per-piece moments."""
    centre = a + b * mean
    return float(math.fsum(p * (centre * centre + b * b * var)))


# --------------------------------------------------------------------------
# Second stage: density of Y and the conditional-mean controller
# --------------------------------------------------------------------------
def _log_weights_and_moments(f: PiecewiseAffine, sigma: float, y: np.ndarray, need_var: bool = False):
    """For y of shape (m,), return log w (n, m), piece-wise conditional means
    E[f(X0) | piece i, Y = y] (or shifted by y via dmeans), and optionally
    piece-wise conditional variances Var[f(X0) | piece i, Y = y]."""
    lo, hi = f.edges()
    a = f.intercepts[:, None]
    b = f.slopes[:, None]
    v = 1.0 + (b * sigma) ** 2
    s = sigma / np.sqrt(v)
    z = y[None, :] - a
    mu = (b * sigma * sigma / v) * z
    alpha = (lo[:, None] - mu) / s
    beta = (hi[:, None] - mu) / s
    if need_var:
        logp, tmean, tvar = _trunc_moments(alpha, beta, need_var=True)
        bad = ~np.isfinite(logp)
        if bad.any():
            tmean = np.where(bad, 0.0, tmean)
            tvar = np.where(bad, 0.0, tvar)
        logw = -0.5 * z * z / v - 0.5 * np.log(v) - _LOG_SQRT_2PI + logp
        # Shift means by y: (a - y) + b*(mu + s*tmean) = -z + b*(mu + s*tmean), O(1) even for huge offsets.
        dmeans = -z + b * (mu + s * tmean)
        pvars = (b * s) ** 2 * tvar
        return logw, dmeans, pvars
    logp, tmean = _trunc_moments(alpha, beta)
    bad = ~np.isfinite(logp)
    if bad.any():
        tmean = np.where(bad, 0.0, tmean)
    logw = -0.5 * z * z / v - 0.5 * np.log(v) - _LOG_SQRT_2PI + logp
    means = a + b * (mu + s * tmean)
    return logw, means


def _chunks(m: int, n_pieces: int):
    size = max(8, 1_500_000 // max(1, n_pieces))
    for start in range(0, m, size):
        yield slice(start, min(m, start + size))


def posterior_mean(f: PiecewiseAffine, sigma: float, y) -> np.ndarray:
    """The optimal second controller g*(y) = E[X1 | Y = y]."""
    y = np.atleast_1d(np.asarray(y, dtype=float))
    out = np.empty(y.size)
    for sl in _chunks(y.size, f.n_pieces):
        logw, means = _log_weights_and_moments(f, sigma, y[sl], need_var=False)
        L = logsumexp(logw, axis=0)
        out[sl] = np.sum(np.exp(logw - L[None, :]) * means, axis=0)
    return out


def _mmse_integrand(f: PiecewiseAffine, sigma: float, y: np.ndarray) -> np.ndarray:
    """p_Y(y) * Var[X1 | Y = y], non-negative everywhere."""
    out = np.empty(y.size)
    for sl in _chunks(y.size, f.n_pieces):
        logw, dmeans, pvars = _log_weights_and_moments(f, sigma, y[sl], need_var=True)
        L = logsumexp(logw, axis=0)
        alive = np.isfinite(L)
        if alive.all():
            pi = np.exp(logw - L[None, :])
            dg = np.sum(pi * dmeans, axis=0)
            cond_var = np.sum(pi * (pvars + (dmeans - dg[None, :]) ** 2), axis=0)
            out[sl] = np.exp(L) * cond_var
        else:
            res = np.zeros(L.size)
            if alive.any():
                la = L[alive]
                pi = np.exp(logw[:, alive] - la[None, :])
                dm = dmeans[:, alive]
                dg = np.sum(pi * dm, axis=0)
                cond_var = np.sum(pi * (pvars[:, alive] + (dm - dg[None, :]) ** 2), axis=0)
                res[alive] = np.exp(la) * cond_var
            out[sl] = res
    return out


def _panels(lo: float, hi: float, width: float, order: int):
    n = max(1, int(math.ceil((hi - lo) / width)))
    edges = np.linspace(lo, hi, n + 1)
    x, w = leggauss(order)
    half = 0.5 * np.diff(edges)[:, None]
    mid = 0.5 * (edges[:-1] + edges[1:])[:, None]
    return (mid + half * x[None, :]).ravel(), (half * w[None, :]).ravel()


def _x_window(f: PiecewiseAffine, sigma: float, tol: float = 1e-30) -> float:
    """Half-width X such that E[f(X0)^2 ; |X0| > X] < tol."""
    X = _TAIL_Z * sigma
    for _ in range(40):
        g = f.with_breakpoints([-X, X])
        lo, hi = g.edges()
        p, m, v = _piece_moments(g, sigma)
        outside = (hi <= -X) | (lo >= X)
        tail = _second_moment(p[outside], m[outside], v[outside],
                              g.intercepts[outside], g.slopes[outside])
        if tail < tol:
            return X
        X *= 1.5
    raise ValueError("controller grows too fast in the tails to be evaluated")


def _f_range(f: PiecewiseAffine, X: float) -> tuple[float, float]:
    t = f.breakpoints
    t = t[(t > -X) & (t < X)]
    xs = np.concatenate(([-X, X], t))
    vals = [f(xs)]
    if t.size:
        idx = np.searchsorted(f.breakpoints, t, side="left")  # piece ending at t
        vals.append(f.intercepts[idx] + f.slopes[idx] * t)
    vals = np.concatenate(vals)
    return float(vals.min()), float(vals.max())


# --------------------------------------------------------------------------
# Public API
# --------------------------------------------------------------------------
@dataclass
class EvaluationResult:
    k: float
    sigma: float
    cost: float              # J = k^2 E[U1^2] + MMSE
    stage1: float            # k^2 E[U1^2]
    power: float             # E[U1^2]
    mmse: float              # E[(X1 - E[X1|Y])^2]
    second_moment: float     # E[X1^2]
    mean_x1: float           # E[X1]
    error_estimate: float    # bound-style estimate of |cost - exact cost|
    quadrature_error: float  # |difference between the two quadrature resolutions|
    n_pieces: int
    n_nodes: int
    evaluator_version: str = EVALUATOR_VERSION

    def to_dict(self) -> dict:
        return asdict(self)


def evaluate(
    f: PiecewiseAffine,
    k: float,
    sigma: float,
    panel_width: float = 0.2,
    order: int = 16,
    check: bool = True,
) -> EvaluationResult:
    """Exact-up-to-quadrature cost J(f) of controller ``f`` for parameters
    (k, sigma), with the optimal second controller.

    The y-integral is computed with panels of ``panel_width`` and
    ``order``-point Gauss-Legendre rules; if ``check`` it is recomputed with
    half-width panels and the finer value is returned.
    """
    if not (k >= 0 and sigma > 0):
        raise ValueError("need k >= 0 and sigma > 0")
    k = float(k)
    sigma = float(sigma)

    p, m, v = _piece_moments(f, sigma)
    a, b = f.intercepts, f.slopes
    ex1sq = _second_moment(p, m, v, a, b)
    power = _second_moment(p, m, v, a, b - 1.0)
    mean_x1 = float(np.sum(p * (a + b * m)))

    X = _x_window(f, sigma)
    fmin, fmax = _f_range(f, X)
    ylo, yhi = fmin - _TAIL_Z, fmax + _TAIL_Z

    nodes, weights = _panels(ylo, yhi, panel_width, order)
    mmse = float(np.dot(weights, _mmse_integrand(f, sigma, nodes)))
    n_nodes = nodes.size
    qerr = 0.0
    if check:
        nodes2, weights2 = _panels(ylo, yhi, panel_width / 2.0, order)
        mmse_fine = float(np.dot(weights2, _mmse_integrand(f, sigma, nodes2)))
        qerr = abs(mmse_fine - mmse)
        mmse = mmse_fine
        n_nodes += nodes2.size

    stage1 = k * k * power
    cost = stage1 + mmse
    # Rounding: both stage1 and mmse are sums of non-negative terms (no E[X1^2] - E[g*^2]
    # cancellation), so rounding scales with cost rather than E[X1^2].
    rounding = 16 * np.finfo(float).eps * cost * math.sqrt(f.n_pieces)
    error = qerr + rounding
    return EvaluationResult(
        k=k,
        sigma=sigma,
        cost=cost,
        stage1=stage1,
        power=power,
        mmse=mmse,
        second_moment=ex1sq,
        mean_x1=mean_x1,
        error_estimate=float(error),
        quadrature_error=float(qerr),
        n_pieces=f.n_pieces,
        n_nodes=int(n_nodes),
    )
