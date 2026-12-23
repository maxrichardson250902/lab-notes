"""Data Lab statistics (datalab stage 3): tests on samples of numbers, run here with scipy / statsmodels, and saved analyses.

The browser turns a table into "samples" (a name and a list of numbers: a column, or the replicates of one cell) and posts them here; nothing in this module reads the
table itself, so the same code serves Column, Grouped and XY tables. Every result carries `checked_against`: the library routine it was compared with in tests/t_stats.py.
Tests that are not in that list are not offered. (Compared with Prism's own output: NOT yet, see HANDOVER.md.)

  POST   /api/datalab/stats/run              {test, samples, ...}  -> result (nothing stored)
  GET    /api/datalab/stats/tests            the tests, their options and what each was checked against
  GET    /api/datalab/analyses?sheet_id=N    saved analyses of a table
  POST   /api/datalab/analyses               {sheet_id, name, spec, result}
  PUT    /api/datalab/analyses/{id}          {name?, spec?, result?}
  DELETE /api/datalab/analyses/{id}

Sign convention: a difference is always (first sample) minus (second sample); for post hoc tables, row A minus row B in the order the samples were given.
"""
import json
import math
from datetime import datetime
from itertools import combinations
from typing import Any, List, Optional

import numpy as np
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel
from scipy import stats

from core.database import get_db, register_table

register_table("dl_analyses", """CREATE TABLE IF NOT EXISTS dl_analyses (
    id INTEGER PRIMARY KEY AUTOINCREMENT, sheet_id INTEGER NOT NULL, name TEXT NOT NULL,
    spec TEXT NOT NULL DEFAULT '{}', result TEXT NOT NULL DEFAULT '{}', created TEXT NOT NULL, updated TEXT NOT NULL)""")

router = APIRouter(prefix="/api/datalab", tags=["datalab-stats"])

MAX_SAMPLES, MAX_VALUES, MAX_JSON = 60, 20000, 4_000_000

# test key -> (title, family, what it was compared with)
TESTS = {
    "describe": ("Descriptive statistics", "describe", "numpy mean/std/percentile, scipy t quantile"),
    "normality": ("Normality tests", "normality", "scipy.stats.shapiro, scipy.stats.normaltest, statsmodels lilliefors"),
    "t_unpaired": ("Unpaired t test", "two", "hand formula (numpy only) and scipy.stats.ttest_ind"),
    "t_welch": ("Welch's t test", "two", "hand formula (numpy only) and scipy.stats.ttest_ind(equal_var=False)"),
    "t_paired": ("Paired t test", "two", "hand formula (numpy only) and scipy.stats.ttest_rel"),
    "t_one": ("One-sample t test", "one", "hand formula (numpy only) and scipy.stats.ttest_1samp"),
    "mannwhitney": ("Mann-Whitney test", "two", "scipy.stats.mannwhitneyu"),
    "wilcoxon": ("Wilcoxon matched-pairs signed-rank test", "two", "scipy.stats.wilcoxon"),
    "anova": ("One-way ANOVA", "many", "hand formula (numpy only), scipy.stats.f_oneway, statsmodels pairwise_tukeyhsd; Dunnett vs scipy.stats.dunnett"),
    "welch_anova": ("Welch's ANOVA", "many", "statsmodels.stats.oneway.anova_oneway(use_var='unequal') and a hand formula"),
    "kruskal": ("Kruskal-Wallis test", "many", "scipy.stats.kruskal; Dunn's test vs a hand formula (scikit-posthocs if installed)"),
}
DUNNETT_SEED = 20240607
POSTHOC = ("none", "tukey", "dunnett", "sidak", "bonferroni")
STAR = ((1e-4, "****"), (1e-3, "***"), (1e-2, "**"), (5e-2, "*"))


def _now() -> str:
    return datetime.now().isoformat(timespec="seconds")


def _f(x: Any):
    """JSON-safe float (nan / inf -> None)."""
    try:
        x = float(x)
    except (TypeError, ValueError):
        return None
    return x if math.isfinite(x) else None


def stars(p: Optional[float], alpha: float = 0.05) -> str:
    if p is None:
        return ""
    if p >= alpha:
        return "ns"
    for lim, s in STAR:
        if p < lim:
            return s
    return "ns"


class Sample(BaseModel):
    name: str
    values: List[Optional[float]]


class RunReq(BaseModel):
    test: str
    samples: List[Sample]
    alpha: float = 0.05
    alternative: str = "two-sided"     # two-sided | less | greater (the first sample relative to the second; t tests, Mann-Whitney, Wilcoxon)
    posthoc: str = "none"              # anova: none | tukey | dunnett | sidak | bonferroni;  kruskal: none | dunn
    control: Optional[str] = None      # the control sample for Dunnett (or comparisons "control")
    comparisons: str = "all"           # sidak / bonferroni / dunn: "all" pairs or only "control" vs the others
    mu0: float = 0.0                   # one-sample t test
    adjust: str = "bonferroni"         # Dunn's test: bonferroni | holm


def _arr(s: Sample) -> np.ndarray:
    return np.array([v for v in s.values if v is not None and math.isfinite(v)], dtype=float)


def _describe(name: str, x: np.ndarray, alpha: float) -> dict:
    n = len(x)
    if n == 0:
        return {"name": name, "n": 0}
    mean = float(np.mean(x))
    sd = float(np.std(x, ddof=1)) if n > 1 else None
    sem = sd / math.sqrt(n) if sd is not None else None
    ci = float(stats.t.ppf(1 - alpha / 2, n - 1)) * sem if sem is not None else None
    q1, med, q3 = (float(v) for v in np.percentile(x, [25, 50, 75]))
    return {"name": name, "n": n, "mean": _f(mean), "sd": _f(sd), "sem": _f(sem), "ci_half": _f(ci),
            "ci_lo": _f(mean - ci) if ci is not None else None, "ci_hi": _f(mean + ci) if ci is not None else None,
            "median": _f(med), "q1": _f(q1), "q3": _f(q3), "min": _f(np.min(x)), "max": _f(np.max(x))}


def _statsmodels():
    try:
        import statsmodels  # noqa: F401
    except ImportError:
        raise HTTPException(501, "This test needs the statsmodels package, which is not installed on the server (it is in requirements.txt; rebuild the image: docker compose build)")


def _dunnett(samples, control, alternative):
    """scipy.stats.dunnett with a fixed seed (newer scipy calls the argument rng, older random_state)."""
    try:
        return stats.dunnett(*samples, control=control, alternative=alternative, rng=np.random.default_rng(DUNNETT_SEED))
    except TypeError:
        return stats.dunnett(*samples, control=control, alternative=alternative, random_state=np.random.default_rng(DUNNETT_SEED))


def _need(groups: List[np.ndarray], names: List[str], k_min: int, n_min: int, what: str):
    if len(groups) < k_min:
        raise HTTPException(400, "%s needs at least %d samples; %d were selected" % (what, k_min, len(groups)))
    for g, nm in zip(groups, names):
        if len(g) < n_min:
            raise HTTPException(400, "%s needs at least %d numbers in every sample; \"%s\" has %d" % (what, n_min, nm, len(g)))


def _p_alt_note(alt: str) -> Optional[str]:
    return None if alt == "two-sided" else "One-sided P value (%s): the first sample is tested to be %s than the second." % (alt, alt)


def _pair_row(a: str, b: str, diff, lo, hi, stat_name: str, stat, p, alpha: float, extra: Optional[dict] = None) -> dict:
    p = _f(p)
    r = {"a": a, "b": b, "diff": _f(diff), "ci_lo": _f(lo), "ci_hi": _f(hi), "stat_name": stat_name, "stat": _f(stat), "p": p,
         "sig": bool(p is not None and p < alpha), "stars": stars(p, alpha)}
    if extra:
        r.update(extra)
    return r


# ---------------------------------------------------------------- the tests
def _t_two(req: RunReq, g: List[np.ndarray], names: List[str], welch: bool) -> dict:
    _need(g, names, 2, 2, "A t test")
    if len(g) != 2:
        raise HTTPException(400, "A t test compares exactly two samples; %d were selected (use ANOVA for more)" % len(g))
    a, b = g
    alt = req.alternative
    res = stats.ttest_ind(a, b, equal_var=not welch, alternative=alt)
    # the CI is always the two-sided one for the difference (scipy gives (-inf, x) for one-sided tests, so ask for it from a two-sided call)
    ci2 = stats.ttest_ind(a, b, equal_var=not welch).confidence_interval(confidence_level=1 - req.alpha)
    diff = a.mean() - b.mean()
    out = {"headline": [("t", _f(res.statistic)), ("df", _f(res.df)), ("P value", _f(res.pvalue))], "pairs": [
        _pair_row(names[0], names[1], diff, ci2.low, ci2.high, "t", res.statistic, res.pvalue, req.alpha, {"df": _f(res.df)})]}
    # F test to compare variances (two-sided)
    va, vb = a.var(ddof=1), b.var(ddof=1)
    if va > 0 and vb > 0:
        F = max(va, vb) / min(va, vb)
        dfn, dfd = (len(a) - 1, len(b) - 1) if va >= vb else (len(b) - 1, len(a) - 1)
        pF = min(1.0, 2 * float(stats.f.sf(F, dfn, dfd)))
        out["variance_test"] = {"name": "F test to compare variances", "F": _f(F), "df_num": dfn, "df_den": dfd, "p": _f(pF)}
    out["notes"] = [n for n in [_p_alt_note(alt)] if n]
    if not welch and out.get("variance_test") and out["variance_test"]["p"] is not None and out["variance_test"]["p"] < 0.05:
        out["notes"].append("The variances differ (F test P < 0.05); Welch's t test does not assume equal variances.")
    return out


def _t_paired(req: RunReq, ss: List[Sample]) -> dict:
    if len(ss) != 2:
        raise HTTPException(400, "A paired test compares exactly two samples; %d were selected" % len(ss))
    n0 = max(len(ss[0].values), len(ss[1].values))
    A = [(ss[0].values[i] if i < len(ss[0].values) else None) for i in range(n0)]
    B = [(ss[1].values[i] if i < len(ss[1].values) else None) for i in range(n0)]
    pairs = [(x, y) for x, y in zip(A, B) if x is not None and y is not None and math.isfinite(x) and math.isfinite(y)]
    return pairs


def _t_paired_run(req: RunReq, ss: List[Sample]) -> dict:
    pairs = _t_paired(req, ss)
    if len(pairs) < 3:
        raise HTTPException(400, "A paired t test needs at least 3 rows where both samples have a number; %d found. Rows must line up: row 1 of one sample is paired with row 1 of the other" % len(pairs))
    a = np.array([p[0] for p in pairs]); b = np.array([p[1] for p in pairs]); d = a - b
    if np.std(d, ddof=1) == 0:
        raise HTTPException(400, "Every pair has the same difference, so the t test is undefined (zero variance of the differences)")
    res = stats.ttest_rel(a, b, alternative=req.alternative)
    ci = stats.ttest_rel(a, b).confidence_interval(confidence_level=1 - req.alpha)
    r = float(np.corrcoef(a, b)[0, 1]) if len(a) > 2 and np.std(a) > 0 and np.std(b) > 0 else None
    out = {"headline": [("t", _f(res.statistic)), ("df", _f(res.df)), ("P value", _f(res.pvalue))],
           "pairs": [_pair_row(ss[0].name, ss[1].name, d.mean(), ci.low, ci.high, "t", res.statistic, res.pvalue, req.alpha, {"df": _f(res.df)})],
           "extra": {"pairs used": len(pairs), "SD of differences": _f(np.std(d, ddof=1)), "correlation r": _f(r)}, "notes": [n for n in [_p_alt_note(req.alternative)] if n]}
    if len(ss[0].values) != len(ss[1].values) or len(pairs) != len(ss[0].values):
        out["notes"].append("Rows where either sample is empty were left out (%d pairs used)." % len(pairs))
    out["_arrays"] = (a, b)
    return out


def _t_one(req: RunReq, g: List[np.ndarray], names: List[str]) -> dict:
    _need(g, names, 1, 3, "A one-sample t test")
    if len(g) != 1:
        raise HTTPException(400, "A one-sample t test takes exactly one sample; %d were selected" % len(g))
    x = g[0]
    if np.std(x, ddof=1) == 0:
        raise HTTPException(400, "Every value is the same, so the t test is undefined")
    res = stats.ttest_1samp(x, req.mu0, alternative=req.alternative)
    ci = stats.ttest_1samp(x, req.mu0).confidence_interval(confidence_level=1 - req.alpha)
    return {"headline": [("t", _f(res.statistic)), ("df", _f(res.df)), ("P value", _f(res.pvalue))],
            "pairs": [_pair_row(names[0], "hypothetical mean %g" % req.mu0, x.mean() - req.mu0, ci.low - req.mu0, ci.high - req.mu0, "t", res.statistic, res.pvalue, req.alpha, {"df": _f(res.df)})],
            "notes": [n for n in [_p_alt_note(req.alternative)] if n]}


def _mw(req: RunReq, g: List[np.ndarray], names: List[str]) -> dict:
    _need(g, names, 2, 1, "The Mann-Whitney test")
    if len(g) != 2:
        raise HTTPException(400, "The Mann-Whitney test compares exactly two samples; %d were selected (use Kruskal-Wallis for more)" % len(g))
    a, b = g
    res = stats.mannwhitneyu(a, b, alternative=req.alternative, method="auto")
    hl = float(np.median([x - y for x in a for y in b])) if len(a) * len(b) <= 250000 else None
    notes = [n for n in [_p_alt_note(req.alternative)] if n]
    notes.append("P value by scipy method 'auto' (exact when one of the samples has 8 or fewer values and there are no ties, otherwise the normal approximation with tie correction).")
    return {"headline": [("U", _f(res.statistic)), ("P value", _f(res.pvalue))], "pairs": [
        _pair_row(names[0], names[1], np.median(a) - np.median(b), None, None, "U", res.statistic, res.pvalue, req.alpha, {"diff_label": "difference between medians", "hodges_lehmann": _f(hl)})],
        "notes": notes}


def _wilcoxon(req: RunReq, ss: List[Sample]) -> dict:
    pairs = _t_paired(req, ss)
    if len(pairs) < 1:
        raise HTTPException(400, "No rows have a number in both samples")
    a = np.array([p[0] for p in pairs]); b = np.array([p[1] for p in pairs]); d = a - b
    nz = int(np.sum(d != 0))
    if nz < 1:
        raise HTTPException(400, "Every pair has a difference of zero; the signed-rank test is undefined")
    res = stats.wilcoxon(a, b, alternative=req.alternative, zero_method="wilcox", method="auto")
    notes = [n for n in [_p_alt_note(req.alternative)] if n]
    notes.append("Pairs with a difference of exactly zero are dropped (%d of %d). P value by scipy method 'auto'." % (len(d) - nz, len(d)))
    return {"headline": [("W", _f(res.statistic)), ("P value", _f(res.pvalue))], "pairs": [
        _pair_row(ss[0].name, ss[1].name, np.median(d), None, None, "W", res.statistic, res.pvalue, req.alpha, {"diff_label": "median of the differences"})],
        "extra": {"pairs used": len(pairs), "non-zero differences": nz}, "notes": notes}


def _anova_core(g: List[np.ndarray]) -> dict:
    N = sum(len(x) for x in g); k = len(g); grand = np.concatenate(g).mean()
    ssb = sum(len(x) * (x.mean() - grand) ** 2 for x in g); ssw = sum(((x - x.mean()) ** 2).sum() for x in g)
    dfb, dfw = k - 1, N - k
    return {"N": N, "k": k, "ssb": ssb, "ssw": ssw, "dfb": dfb, "dfw": dfw, "msb": ssb / dfb, "msw": ssw / dfw if dfw else float("nan")}


def _anova(req: RunReq, g: List[np.ndarray], names: List[str]) -> dict:
    _need(g, names, 2, 2, "One-way ANOVA")
    if req.posthoc not in POSTHOC:
        raise HTTPException(400, "Unknown post hoc test")
    c = _anova_core(g)
    if c["msw"] == 0:
        raise HTTPException(400, "Every value within each sample is identical, so ANOVA is undefined (zero within-group variance)")
    res = stats.f_oneway(*g)
    lev = stats.levene(*g, center="median")          # Brown-Forsythe
    out = {"headline": [("F", _f(res.statistic)), ("df", "%d, %d" % (c["dfb"], c["dfw"])), ("P value", _f(res.pvalue)), ("R squared", _f(c["ssb"] / (c["ssb"] + c["ssw"])))],
           "anova_table": [{"source": "Between groups", "ss": _f(c["ssb"]), "df": c["dfb"], "ms": _f(c["msb"]), "F": _f(res.statistic), "p": _f(res.pvalue)},
                           {"source": "Within groups (residual)", "ss": _f(c["ssw"]), "df": c["dfw"], "ms": _f(c["msw"])},
                           {"source": "Total", "ss": _f(c["ssb"] + c["ssw"]), "df": c["N"] - 1}],
           "variance_test": {"name": "Brown-Forsythe test (equal variances)", "F": _f(lev.statistic), "df_num": c["dfb"], "df_den": c["dfw"], "p": _f(lev.pvalue)},
           "pairs": [], "notes": []}
    if out["variance_test"]["p"] is not None and out["variance_test"]["p"] < req.alpha:
        out["notes"].append("The Brown-Forsythe test suggests the variances differ (P < %g). Ordinary ANOVA assumes equal variances; consider Welch's ANOVA." % req.alpha)
    ph = req.posthoc; k = len(g)
    ctrl = None
    if ph in ("dunnett",) or (ph in ("sidak", "bonferroni") and req.comparisons == "control"):
        if req.control not in names:
            raise HTTPException(400, "Choose the control sample for this comparison")
        ctrl = names.index(req.control)
    if ph == "tukey":
        t = stats.tukey_hsd(*g); ci = t.confidence_interval(confidence_level=1 - req.alpha)
        for i, j in combinations(range(k), 2):
            out["pairs"].append(_pair_row(names[i], names[j], g[i].mean() - g[j].mean(), ci.low[i, j], ci.high[i, j], "q", abs(t.statistic[i, j]) * math.sqrt(2), t.pvalue[i, j], req.alpha))
        out["posthoc_name"] = "Tukey's multiple comparisons test"
    elif ph == "dunnett":
        others = [i for i in range(k) if i != ctrl]
        alt = req.alternative if req.alternative in ("two-sided", "less", "greater") else "two-sided"
        # scipy integrates the multivariate t numerically with random numbers, so two identical calls differ by about 1e-4; a fixed seed makes a saved analysis reproducible
        d = _dunnett([g[i] for i in others], g[ctrl], alt)
        ci = _dunnett([g[i] for i in others], g[ctrl], "two-sided").confidence_interval(confidence_level=1 - req.alpha)
        for n_, i in enumerate(others):
            out["pairs"].append(_pair_row(names[i], names[ctrl], g[i].mean() - g[ctrl].mean(), ci.low[n_], ci.high[n_], "t", d.statistic[n_], d.pvalue[n_], req.alpha))
        out["posthoc_name"] = "Dunnett's multiple comparisons test (each sample minus the control)"
        out["notes"].append("Dunnett's P values and intervals come from numerical integration (scipy); they are accurate to about +/-0.0002, so a P value that close to your alpha is borderline.")
        if req.alternative != "two-sided":
            out["notes"].append("Dunnett's P values are one-sided (%s); the confidence intervals are the two-sided ones." % req.alternative)
    elif ph in ("sidak", "bonferroni"):
        pairs = [(i, ctrl) for i in range(k) if i != ctrl] if ctrl is not None else list(combinations(range(k), 2))
        m = len(pairs)
        for i, j in pairs:
            d = g[i].mean() - g[j].mean(); se = math.sqrt(c["msw"] * (1 / len(g[i]) + 1 / len(g[j]))); t = d / se
            praw = 2 * float(stats.t.sf(abs(t), c["dfw"]))
            if ph == "sidak":
                padj = 1 - (1 - praw) ** m; a_adj = 1 - (1 - req.alpha) ** (1 / m)
            else:
                padj = min(1.0, praw * m); a_adj = req.alpha / m
            tc = float(stats.t.ppf(1 - a_adj / 2, c["dfw"]))
            out["pairs"].append(_pair_row(names[i], names[j], d, d - tc * se, d + tc * se, "t", t, padj, req.alpha))
        out["posthoc_name"] = ("Sidak's" if ph == "sidak" else "Bonferroni's") + " multiple comparisons test (pooled variance, %d comparison%s)" % (m, "" if m == 1 else "s")
    if ph != "none":
        out["notes"].append("P values are adjusted for multiple comparisons; confidence intervals use the matching family-wise level (%g%%)." % (100 * (1 - req.alpha)))
    return out


def _welch_anova(req: RunReq, g: List[np.ndarray], names: List[str]) -> dict:
    _need(g, names, 2, 2, "Welch's ANOVA")
    if any(np.var(x, ddof=1) == 0 for x in g):
        raise HTTPException(400, "Welch's ANOVA needs some spread in every sample (one has zero variance)")
    _statsmodels()
    from statsmodels.stats.oneway import anova_oneway
    r = anova_oneway(list(g), use_var="unequal", welch_correction=True)
    return {"headline": [("Welch F", _f(r.statistic)), ("df", "%d, %.2f" % (len(g) - 1, r.df_denom)), ("P value", _f(r.pvalue))], "pairs": [],
            "notes": ["Post hoc tests for Welch's ANOVA (Games-Howell, Dunnett T3) are not available yet."]}


def _dunn(req: RunReq, g: List[np.ndarray], names: List[str]) -> dict:
    _need(g, names, 2, 1, "Kruskal-Wallis")
    allv = np.concatenate(g)
    if np.all(allv == allv[0]):
        raise HTTPException(400, "Every value is identical, so the Kruskal-Wallis test is undefined")
    res = stats.kruskal(*g)
    out = {"headline": [("H (tie-corrected)", _f(res.statistic)), ("df", len(g) - 1), ("P value", _f(res.pvalue))], "pairs": [], "notes": []}
    if len(allv) and min(len(x) for x in g) < 5:
        out["notes"].append("With samples this small the chi-square approximation for H is rough.")
    if req.posthoc == "dunn":
        ranks = stats.rankdata(allv); N = len(allv); idx = np.cumsum([0] + [len(x) for x in g])
        rbar = [ranks[idx[i]:idx[i + 1]].mean() for i in range(len(g))]
        _, cnt = np.unique(allv, return_counts=True); tie = float((cnt ** 3 - cnt).sum())
        var0 = (N * (N + 1) / 12.0) - tie / (12.0 * (N - 1))
        ctrl = None
        if req.comparisons == "control":
            if req.control not in names:
                raise HTTPException(400, "Choose the control sample for this comparison")
            ctrl = names.index(req.control)
        prs = [(i, ctrl) for i in range(len(g)) if i != ctrl] if ctrl is not None else list(combinations(range(len(g)), 2))
        raw = []
        for i, j in prs:
            z = (rbar[i] - rbar[j]) / math.sqrt(var0 * (1 / len(g[i]) + 1 / len(g[j]))); raw.append((i, j, z, 2 * float(stats.norm.sf(abs(z)))))
        m = len(raw); ps = [r[3] for r in raw]
        if req.adjust == "holm":
            order = np.argsort(ps); adj = [0.0] * m; run = 0.0
            for rank, o in enumerate(order):
                run = max(run, min(1.0, (m - rank) * ps[o])); adj[o] = run
        else:
            adj = [min(1.0, p * m) for p in ps]
        for (i, j, z, _), pa in zip(raw, adj):
            out["pairs"].append(_pair_row(names[i], names[j], rbar[i] - rbar[j], None, None, "z", z, pa, req.alpha, {"diff_label": "difference in mean rank"}))
        out["posthoc_name"] = "Dunn's multiple comparisons test (%s adjusted, %d comparison%s)" % ("Holm" if req.adjust == "holm" else "Bonferroni", m, "" if m == 1 else "s")
        out["notes"].append("Dunn's z uses the tie-corrected variance of the rank sums (as in Dunn 1964 with the usual tie correction).")
    return out


def _normality(req: RunReq, g: List[np.ndarray], names: List[str]) -> dict:
    rows = []
    for x, nm in zip(g, names):
        r = {"name": nm, "n": len(x), "tests": []}
        if len(x) >= 3 and np.ptp(x) > 0:
            w = stats.shapiro(x); r["tests"].append({"test": "Shapiro-Wilk", "stat_name": "W", "stat": _f(w.statistic), "p": _f(w.pvalue), "passes": bool(w.pvalue >= req.alpha)})
        if len(x) >= 8:
            k2 = stats.normaltest(x); r["tests"].append({"test": "D'Agostino-Pearson", "stat_name": "K2", "stat": _f(k2.statistic), "p": _f(k2.pvalue), "passes": bool(k2.pvalue >= req.alpha)})
        if len(x) >= 5 and np.ptp(x) > 0:
            _statsmodels()
            from statsmodels.stats.diagnostic import lilliefors
            ks, p = lilliefors(x, dist="norm", pvalmethod="table")
            r["tests"].append({"test": "Kolmogorov-Smirnov (Lilliefors)", "stat_name": "D", "stat": _f(ks), "p": _f(p), "passes": bool(p >= req.alpha)})
        if not r["tests"]:
            r["note"] = "Too few values or no spread (Shapiro-Wilk needs 3 distinct values, D'Agostino-Pearson 8)."
        rows.append(r)
    return {"normality": rows, "notes": ["A non-significant result does not prove the data are normal; with n below about 8 these tests have little power.",
                                         "Lilliefors P values come from a table and are reported as bounded (0.001 to 0.9)."]}


def run_test(req: RunReq) -> dict:
    if req.test not in TESTS:
        raise HTTPException(400, "Unknown test \"%s\"" % req.test)
    if not (0 < req.alpha < 1):
        raise HTTPException(400, "alpha must be between 0 and 1")
    if req.alternative not in ("two-sided", "less", "greater"):
        raise HTTPException(400, "alternative must be two-sided, less or greater")
    if not req.samples:
        raise HTTPException(400, "Choose at least one sample")
    if len(req.samples) > MAX_SAMPLES or sum(len(s.values) for s in req.samples) > MAX_VALUES:
        raise HTTPException(400, "Too many samples or values (limits: %d samples, %d values)" % (MAX_SAMPLES, MAX_VALUES))
    names = [s.name for s in req.samples]
    if len(set(names)) != len(names):
        raise HTTPException(400, "Sample names must be different (two samples are called the same)")
    g = [_arr(s) for s in req.samples]
    t = req.test
    title = TESTS[t][0]
    if t == "describe":
        out = {"groups_only": True, "notes": []}
    elif t == "normality":
        out = _normality(req, g, names)
    elif t == "t_unpaired":
        out = _t_two(req, g, names, False)
    elif t == "t_welch":
        out = _t_two(req, g, names, True)
    elif t == "t_paired":
        out = _t_paired_run(req, req.samples)
    elif t == "t_one":
        out = _t_one(req, g, names)
    elif t == "mannwhitney":
        out = _mw(req, g, names)
    elif t == "wilcoxon":
        out = _wilcoxon(req, req.samples)
    elif t == "anova":
        out = _anova(req, g, names)
    elif t == "welch_anova":
        out = _welch_anova(req, g, names)
    else:
        out = _dunn(req, g, names)
    out.pop("_arrays", None)
    out["headline"] = [[k, v] for k, v in out.get("headline", [])]
    out.update({"test": t, "title": title, "checked_against": TESTS[t][2], "alpha": req.alpha, "alternative": req.alternative,
                "groups": [_describe(nm, x, req.alpha) for nm, x in zip(names, g)],
                "versions": {"numpy": np.__version__, "scipy": __import__("scipy").__version__}, "run": _now(), "compared_with_prism": False})
    return out


@router.get("/stats/tests")
def list_tests():
    return {"tests": [{"key": k, "title": v[0], "family": v[1], "checked_against": v[2]} for k, v in TESTS.items()]}


@router.post("/stats/run")
def run(req: RunReq):
    return run_test(req)


# ---------------------------------------------------------------- saved analyses
class AnaNew(BaseModel):
    sheet_id: int
    name: str
    spec: dict
    result: dict


class AnaPut(BaseModel):
    name: Optional[str] = None
    spec: Optional[dict] = None
    result: Optional[dict] = None


def _row(r) -> dict:
    return {"id": r["id"], "sheet_id": r["sheet_id"], "name": r["name"], "spec": json.loads(r["spec"]), "result": json.loads(r["result"]), "created": r["created"], "updated": r["updated"]}


def _size_ok(*objs):
    if sum(len(json.dumps(o)) for o in objs) > MAX_JSON:
        raise HTTPException(400, "That analysis is too large to store")


@router.get("/analyses")
def list_analyses(sheet_id: int):
    with get_db() as conn:
        rows = conn.execute("SELECT * FROM dl_analyses WHERE sheet_id = ? ORDER BY id", (sheet_id,)).fetchall()
        return {"items": [_row(r) for r in rows]}


@router.post("/analyses")
def create_analysis(b: AnaNew):
    name = (b.name or "").strip()[:200] or "Analysis"
    _size_ok(b.spec, b.result)
    with get_db() as conn:
        if not conn.execute("SELECT 1 FROM dl_sheets WHERE id = ?", (b.sheet_id,)).fetchone():
            raise HTTPException(404, "That table does not exist")
        now = _now()
        cur = conn.execute("INSERT INTO dl_analyses (sheet_id, name, spec, result, created, updated) VALUES (?,?,?,?,?,?)", (b.sheet_id, name, json.dumps(b.spec), json.dumps(b.result), now, now))
        conn.commit()
        return _row(conn.execute("SELECT * FROM dl_analyses WHERE id = ?", (cur.lastrowid,)).fetchone())


@router.put("/analyses/{aid}")
def update_analysis(aid: int, b: AnaPut):
    with get_db() as conn:
        r = conn.execute("SELECT * FROM dl_analyses WHERE id = ?", (aid,)).fetchone()
        if not r:
            raise HTTPException(404, "Analysis not found")
        name = ((b.name or "").strip()[:200] or r["name"]) if b.name is not None else r["name"]
        spec = json.dumps(b.spec) if b.spec is not None else r["spec"]
        result = json.dumps(b.result) if b.result is not None else r["result"]
        _size_ok(json.loads(spec), json.loads(result))
        conn.execute("UPDATE dl_analyses SET name=?, spec=?, result=?, updated=? WHERE id=?", (name, spec, result, _now(), aid))
        conn.commit()
        return _row(conn.execute("SELECT * FROM dl_analyses WHERE id = ?", (aid,)).fetchone())


@router.delete("/analyses/{aid}")
def delete_analysis(aid: int):
    with get_db() as conn:
        if not conn.execute("SELECT 1 FROM dl_analyses WHERE id = ?", (aid,)).fetchone():
            raise HTTPException(404, "Analysis not found")
        conn.execute("DELETE FROM dl_analyses WHERE id=?", (aid,))
        conn.commit()
        return {"deleted": aid}
