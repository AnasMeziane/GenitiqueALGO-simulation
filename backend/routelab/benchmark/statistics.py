"""Paired statistics for the GA vs Simulated Annealing comparison.

Both algorithms run with the same seeds on the same matrix, so results are
*paired* by seed. We report, per instance:

* wins / ties / losses per seed;
* the Wilcoxon signed-rank test (two-sided) on the paired differences, exact
  when there are no tied magnitudes and n <= 25, otherwise the normal
  approximation with tie and continuity corrections;
* the Vargha-Delaney A12 effect size: the probability that a random SA run
  finds a shorter route than a random GA run (0.5 = no difference).

Implemented directly (no SciPy dependency) and tested against textbook values.
"""

from __future__ import annotations

import math
import statistics
from typing import Optional, Sequence

TIE_M = 0.01  # results closer than 1 cm are the same route length (rounding noise)


def average_ranks(values: Sequence[float]) -> list[float]:
    order = sorted(range(len(values)), key=lambda i: values[i])
    ranks = [0.0] * len(values)
    i = 0
    while i < len(order):
        j = i
        while j + 1 < len(order) and values[order[j + 1]] == values[order[i]]:
            j += 1
        r = (i + j) / 2 + 1
        for k in range(i, j + 1):
            ranks[order[k]] = r
        i = j + 1
    return ranks


def _exact_signed_rank_cdf(n: int) -> list[int]:
    """counts[w] = number of sign assignments of ranks 1..n whose positive-rank sum is w."""
    top = n * (n + 1) // 2
    counts = [0] * (top + 1)
    counts[0] = 1
    for r in range(1, n + 1):
        for w in range(top, r - 1, -1):
            counts[w] += counts[w - r]
    return counts


def wilcoxon_signed_rank(differences: Sequence[float], tie: float = TIE_M) -> dict:
    """Two-sided Wilcoxon signed-rank test of H0: median difference = 0 (zero differences dropped)."""
    d = [x for x in differences if abs(x) > tie]
    n = len(d)
    out: dict = {"n_nonzero": n, "zeros": len(differences) - n, "w_plus": None, "w_minus": None,
                 "p_value": None, "method": None}
    if n == 0:
        out["method"] = "all pairs equal"
        return out
    mags = [abs(x) for x in d]
    ranks = average_ranks(mags)
    w_plus = sum(r for r, x in zip(ranks, d) if x > 0)
    w_minus = sum(r for r, x in zip(ranks, d) if x < 0)
    out["w_plus"], out["w_minus"] = w_plus, w_minus
    tied = len(set(mags)) != len(mags)
    if not tied and n <= 25:
        counts = _exact_signed_rank_cdf(n)
        total = 2 ** n
        w = int(round(min(w_plus, w_minus)))
        p = 2 * sum(counts[: w + 1]) / total
        out["p_value"] = min(1.0, p)
        out["method"] = "exact"
    else:
        mean = n * (n + 1) / 4
        groups: dict[float, int] = {}
        for m in mags:
            groups[m] = groups.get(m, 0) + 1
        var = n * (n + 1) * (2 * n + 1) / 24 - sum(t ** 3 - t for t in groups.values()) / 48
        if var <= 0:
            out["p_value"], out["method"] = 1.0, "normal (degenerate)"
            return out
        z = (abs(w_plus - mean) - 0.5) / math.sqrt(var)
        out["p_value"] = min(1.0, math.erfc(max(z, 0.0) / math.sqrt(2)))
        out["method"] = "normal approximation"
    return out


def min_attainable_p(n: int) -> float:
    """Smallest two-sided exact p-value possible with n non-zero pairs (all of one sign)."""
    return min(1.0, 2 / 2 ** n) if n > 0 else 1.0


def vargha_delaney_a12(xs: Sequence[float], ys: Sequence[float], tie: float = TIE_M) -> Optional[float]:
    """P(X < Y) + 0.5 P(X = Y): probability that a run from xs is *shorter* than one from ys."""
    if not xs or not ys:
        return None
    wins = 0.0
    for x in xs:
        for y in ys:
            if abs(x - y) <= tie:
                wins += 0.5
            elif x < y:
                wins += 1.0
    return wins / (len(xs) * len(ys))


def a12_magnitude(a: Optional[float]) -> Optional[str]:
    if a is None:
        return None
    e = abs(a - 0.5)
    return "negligible" if e < 0.06 else "small" if e < 0.14 else "medium" if e < 0.21 else "large"


def compare_paired(instance: str, ga: dict[int, float], sa: dict[int, float], alpha: float = 0.05) -> dict:
    """Head-to-head summary for one instance. ``ga``/``sa`` map seed -> best distance (m)."""
    seeds = sorted(set(ga) & set(sa))
    diffs = [sa[s] - ga[s] for s in seeds]  # negative: SA's route is shorter
    sa_wins = sum(1 for x in diffs if x < -TIE_M)
    ga_wins = sum(1 for x in diffs if x > TIE_M)
    test = wilcoxon_signed_rank(diffs)
    a12 = vargha_delaney_a12([sa[s] for s in seeds], [ga[s] for s in seeds])
    p = test["p_value"]
    mean_diff = statistics.fmean(diffs) if diffs else 0.0
    if p is not None and p < alpha:
        verdict = "sa_better" if mean_diff < 0 else "ga_better"
    else:
        verdict = "no_significant_difference"
    return {
        "instance": instance, "pairs": len(seeds), "sa_wins": sa_wins, "ga_wins": ga_wins,
        "ties": len(seeds) - sa_wins - ga_wins,
        "mean_difference_m": round(mean_diff, 2),  # SA - GA
        "median_difference_m": round(statistics.median(diffs), 2) if diffs else 0.0,
        "wilcoxon_p": None if p is None else round(p, 5), "wilcoxon_method": test["method"],
        "min_attainable_p": round(min_attainable_p(test["n_nonzero"]), 5),
        "a12_sa_shorter": None if a12 is None else round(a12, 3), "a12_magnitude": a12_magnitude(a12),
        "alpha": alpha, "verdict": verdict,
    }
