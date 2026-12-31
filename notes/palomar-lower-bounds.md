# Lower bounds checked by Palomar

*Checked on 2026-12-31. Each bound is for $\sigma = 5$.*

[Palomar](https://palomar-registry.org/) is an independent service that checks Lean 4 proofs. Six lower bounds on this site have passed its full verification. This note records what was run, what the proved statements say, and what was not checked.

## The runs

| $k$ | Bound | Authors | Statement (pinned commit) | Theorem | Palomar run |
|---|---|---|---|---|---|
| 0.1 | $J^\star > 0.0523036481898$ | K. Zhang | [`Challenge.lean`](https://github.com/kzhang66/witsenhausen-tenth/blob/2dad43f93b4cb6f50710d07a2eb14e7ecdf6c243/Challenge.lean#L47) | `lower_bound_tenth` | [52613022930](https://github.com/PalomarRegistry/PalomarSubmission/actions/runs/52613022930) |
| 0.2 | $J^\star > 0.166922310095540647682618169$ | K. Zhang | [`BenchmarkChallenge.lean`](https://github.com/kzhang66/witsenhausen-classical/blob/8b7eb319af1c7507ceeeaf93b10cc162dc664a92/BenchmarkChallenge.lean#L228) | `benchmark_cost`, third part | [52729512675](https://github.com/PalomarRegistry/PalomarSubmission/actions/runs/52729512675) |
| 0.2 | $J^\star \ge 0.165435159591612$ | H. Munif et al. | [`Challenge.lean`](https://github.com/hassanmunif/witsenhausen-scalar-certificates/blob/da94e64a588e8bda84cc31b17ecba03951e68dea/palomar/Challenge.lean) | `lower_bound` | [52602369841](https://github.com/PalomarRegistry/PalomarSubmission/actions/runs/52602369841) |
| 0.3 | $J^\star > 0.3127834805198$ | K. Zhang | [`Challenge.lean`](https://github.com/kzhang66/witsenhausen-palomar/blob/4c76036ac48f4d973eb97885956ac2b00fd8681c/lower-bounds/k03/Challenge.lean#L47) | `lower_bound_three_tenths` | [52555279748](https://github.com/PalomarRegistry/PalomarSubmission/actions/runs/52555279748) |
| 0.4 | $J^\star > 0.4739682537791$ | K. Zhang | [`Challenge.lean`](https://github.com/kzhang66/witsenhausen-four-tenths/blob/804fbbf6fa967168d9ba675a33dd670c50d73e8f/Challenge.lean#L47) | `lower_bound_four_tenths` | [52641277865](https://github.com/PalomarRegistry/PalomarSubmission/actions/runs/52641277865) |
| 0.5 | $J^\star > 0.6353741076769$ | K. Zhang | [`Challenge.lean`](https://github.com/kzhang66/witsenhausen-five-tenths/blob/2cd30c771702f85b0e6b60760e446985011b9f2c/Challenge.lean#L47) | `lower_bound_five_tenths` | [52660796771](https://github.com/PalomarRegistry/PalomarSubmission/actions/runs/52660796771) |

For each run, Palomar built the commit, checked that the proved theorem is the one in the statement file, and replayed the proof with Lean's kernel and with con-ron, a second and independent checker. Both must accept for a run to pass. Each project's `comparator.json` allows only the axioms `propext`, `Classical.choice` and `Quot.sound`. The commits in the table are the ones in the run logs.

## The statements

All six files import only Mathlib. The state has law $N(0, 25)$ and the noise has law $N(0, 1)$, independent of it. The cost is

$$J(f, g) = k^2\,\mathbb{E}(f(X_0) - X_0)^2 + \mathbb{E}\big(f(X_0) - g(f(X_0) + V)\big)^2.$$

- **Munif et al.** take the infimum over all Borel measurable pairs, with costs in $[0, \infty]$.
- **Zhang** takes the infimum over the Borel measurable pairs for which both expectations are finite, with real-valued costs.

The two infima are equal. Since $k > 0$, a pair that Zhang's definition leaves out has infinite cost, so leaving it out does not change the infimum. The pairs that remain include $f = g = 0$, with cost $25 k^2$, so the infimum is over a nonempty set of nonnegative numbers. This argument was made by reading the files; it was not itself checked in Lean.

None of the theorems used here has a hypothesis. In particular, none assumes that an optimal pair exists.

## What was not checked

- **Registration.** A passing run is not yet a registry entry. Palomar also reviews how each project describes its result, and that step was still pending for the 0.165435159591612 bound on 2026-12-31. Palomar IDs will be added here once they exist.
- **NanoDa.** Palomar also tries a third, optional checker. It ran out of capacity or stack space on Zhang's five proofs, which Palomar does not count as a rejection.
- **The papers.** The runs check the Lean theorems, not the manuscripts.
- **The explicit controllers.** The 0.165435159591612 run does not cover the upper bound that its manuscript also proves.

The 0.165435159591612 bound is by the maintainer of this site and coauthors (see [About](https://witsenhausen.org/about.html)).
