"""Data Lab curve fitting (datalab stage 4a): nonlinear regression with scipy, on the XY tables.

The browser turns a table into groups of points ({name, x, y}, every replicate or the means) and posts them here; this module knows nothing about tables.
A fit gives, per group: parameters with SE and confidence intervals, goodness of fit (R squared, adjusted, Sy.x, AICc), derived quantities with delta-method SE
(growth models: mu_max, lag, doubling time, plateau), the fitted curve with a pointwise confidence band, and the residuals. Every result carries `checked_against`
(what tests/t_fit.py compared it with) and compared_with_prism: false; nothing here has been compared with Prism's output yet.

  GET    /api/datalab/fit/models            the model library (equation, parameters, derived quantities)
  POST   /api/datalab/fit/expr              {expr} -> {params}  the parameter names of a custom equation
  POST   /api/datalab/fit/run               {model, groups, weights, transform, params, expr, alpha, band}  -> result (nothing stored)
  POST   /api/datalab/fit/compare           {a: {model, expr?, params?}, b: {...}, groups, weights, transform, nested}  -> both fits per group + F test / AICc
  POST   /api/datalab/fit/groups            {model, expr?, groups, weights, transform, params, test?, alpha}  -> do the groups differ? global fits with a parameter shared vs separate
  GET    /api/datalab/fits?sheet_id=N       saved fits of a table
  POST   /api/datalab/fits                  {sheet_id, name, spec, result}
  PUT    /api/datalab/fits/{id}             {name?, spec?, result?}
  DELETE /api/datalab/fits/{id}

Weights: none, 1/y (sigma^2 proportional to y), 1/y2 (relative weighting). Data transform: none or ln(y) (points with y <= 0 are left out and the result says so).
Custom equation: a restricted arithmetic expression in x and your own parameter names (see _compile_expr); nothing else is evaluated.
"""
import ast
import json
import math
import warnings
from datetime import datetime
from typing import Any, Dict, List, Optional

import numpy as np
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel
from scipy import optimize, stats

from core.database import get_db, register_table

register_table("dl_fits", """CREATE TABLE IF NOT EXISTS dl_fits (
    id INTEGER PRIMARY KEY AUTOINCREMENT, sheet_id INTEGER NOT NULL, name TEXT NOT NULL,
    spec TEXT NOT NULL DEFAULT '{}', result TEXT NOT NULL DEFAULT '{}', created TEXT NOT NULL, updated TEXT NOT NULL)""")

router = APIRouter(prefix="/api/datalab", tags=["datalab-fit"])

MAX_GROUPS, MAX_POINTS, MAX_JSON = 40, 20000, 6_000_000
NGRID = 200
TOL = {"ftol": 1e-12, "xtol": 1e-12, "gtol": 1e-12}   # tight: a larger bounded problem stopped 0.3% above the true minimum with scipy's defaults
CHECKED = "lmfit (independent wrapper of scipy least squares) for parameters, SE and CI; statsmodels OLS/WLS for the linear model; the Puromycin data published with R's nls; hand formulas for R squared, AICc and the F test"


def _now() -> str:
    return datetime.now().isoformat(timespec="seconds")


def _f(x: Any):
    try:
        x = float(x)
    except (TypeError, ValueError):
        return None
    return x if math.isfinite(x) else None


# ---------------------------------------------------------------- the models
def _exp_plateau(x, Y0, Plateau, K):
    return Plateau + (Y0 - Plateau) * np.exp(-K * x)


def _decay2(x, Plateau, Span1, K1, Span2, K2):
    return Plateau + Span1 * np.exp(-K1 * x) + Span2 * np.exp(-K2 * x)


def _mm(x, Vmax, Km):
    return Vmax * x / (Km + x)


def _hill(x, Vmax, K, h):
    xs = np.maximum(x, 0.0)
    return Vmax * xs ** h / (K ** h + xs ** h)


def _4pl(x, Bottom, Top, EC50, HillSlope):
    xs = np.maximum(x, 0.0)
    return Bottom + (Top - Bottom) * xs ** HillSlope / (EC50 ** HillSlope + xs ** HillSlope)


def _4pl_logx(x, Bottom, Top, LogEC50, HillSlope):
    return Bottom + (Top - Bottom) / (1.0 + 10.0 ** ((LogEC50 - x) * HillSlope))


def _logistic(x, K, r, X0):
    return K / (1.0 + np.exp(-r * (x - X0)))


def _zw_logistic(x, y0, A, mu, lag):
    return y0 + A / (1.0 + np.exp(4.0 * mu * (lag - x) / A + 2.0))


def _zw_gompertz(x, y0, A, mu, lag):
    return y0 + A * np.exp(-np.exp(mu * math.e * (lag - x) / A + 1.0))


def _baranyi(x, y0, ymax, mu, h0):
    """Baranyi-Roberts with nu = mu, for y = ln(cells or OD). Stable forms: no exp() of a large positive number."""
    delta = ymax - y0
    if not (delta > 0 and mu > 0 and h0 >= 0):
        return np.full_like(x, np.nan, dtype=float)
    e_mt = np.exp(-mu * x)
    A = x + np.log(e_mt + np.exp(-h0) * (1.0 - e_mt)) / mu
    return y0 + mu * A - np.logaddexp(math.log1p(-math.exp(-delta)), mu * A - delta)


def _lin(x, Intercept, Slope):
    return Intercept + Slope * x


def _quad(x, a, b, c):
    return a + b * x + c * x * x


def _exp_growth(x, Y0, k):
    return Y0 * np.exp(k * x)


def _trapz(y, x):
    return np.trapezoid(y, x) if hasattr(np, "trapezoid") else np.trapz(y, x)


def _srt(x, y):
    o = np.argsort(x, kind="stable")
    return x[o], y[o]


def _max_slope(x, y):
    """(x at the steepest part, y there, slope) from the means at each x, slopes over 3 neighbouring x values."""
    ux = np.unique(x); my = np.array([y[x == u].mean() for u in ux])
    if len(ux) < 3:
        return float(ux[-1]), float(my[-1]), float((my[-1] - my[0]) / max(ux[-1] - ux[0], 1e-12))
    best = (None, None, -np.inf)
    for i in range(1, len(ux) - 1):
        s = (my[i + 1] - my[i - 1]) / (ux[i + 1] - ux[i - 1])
        if s > best[2]:
            best = (float(ux[i]), float(my[i]), float(s))
    return best


def _init_growth(x, y):
    base = float(np.mean(y[x <= np.sort(x)[min(len(x) - 1, 2)]])); top = float(np.max(y)); A = max(top - base, 1e-6)
    xm, ym, mu = _max_slope(x, y); mu = max(mu, 1e-6 * A); lag = max(0.0, xm - (ym - base) / mu)
    return base, top, A, mu, lag


MODELS: Dict[str, dict] = {
    "linear": {"label": "Straight line", "eq": "Y = Intercept + Slope*X", "params": ["Intercept", "Slope"], "f": _lin,
               "init": lambda x, y: list(np.polyfit(x, y, 1)[::-1])},
    "quadratic": {"label": "Quadratic (second-order polynomial)", "eq": "Y = a + b*X + c*X^2", "params": ["a", "b", "c"], "f": _quad,
                  "init": lambda x, y: list(np.polyfit(x, y, 2)[::-1])},
    "exp_growth": {"label": "Exponential growth", "eq": "Y = Y0*exp(k*X)", "params": ["Y0", "k"], "f": _exp_growth,
                   "init": lambda x, y: [float(np.exp(np.polyfit(x, np.log(np.maximum(y, 1e-12)), 1)[1])), float(np.polyfit(x, np.log(np.maximum(y, 1e-12)), 1)[0])]},
    "exp_plateau": {"label": "One-phase decay / association (approach to a plateau)", "eq": "Y = Plateau + (Y0 - Plateau)*exp(-K*X)", "params": ["Y0", "Plateau", "K"], "f": _exp_plateau,
                    "init": lambda x, y: [float(y[np.argmin(x)]), float(y[np.argmax(x)]), 3.0 / max(np.ptp(x), 1e-12)]},
    "decay2": {"label": "Two-phase decay", "eq": "Y = Plateau + Span1*exp(-K1*X) + Span2*exp(-K2*X)", "params": ["Plateau", "Span1", "K1", "Span2", "K2"], "f": _decay2,
               "init": lambda x, y: [float(np.min(y)), float((np.max(y) - np.min(y)) * 0.6), 10.0 / max(np.ptp(x), 1e-12), float((np.max(y) - np.min(y)) * 0.4), 1.0 / max(np.ptp(x), 1e-12)],
               "lo": [-np.inf, -np.inf, 0, -np.inf, 0], "notes": ["Which phase is called 1 and which 2 is arbitrary unless you constrain K1 > K2 by giving K1 a lower bound."]},
    "mm": {"label": "Michaelis-Menten", "eq": "Y = Vmax*X/(Km + X)", "params": ["Vmax", "Km"], "f": _mm,
           "init": lambda x, y: [float(np.max(y)) * 1.1, float(x[np.argmin(np.abs(y - np.max(y) / 2))]) or 1.0], "lo": [0, 0]},
    "hill": {"label": "Hill (saturation binding with cooperativity)", "eq": "Y = Vmax*X^h/(K^h + X^h)", "params": ["Vmax", "K", "h"], "f": _hill,
             "init": lambda x, y: [float(np.max(y)) * 1.1, float(np.median(x[x > 0])) if np.any(x > 0) else 1.0, 1.0], "lo": [0, 1e-12, 0.05], "needs_x_nonneg": True},
    "4pl": {"label": "Four-parameter logistic (dose-response, X = concentration)", "eq": "Y = Bottom + (Top - Bottom)/(1 + (EC50/X)^HillSlope)", "params": ["Bottom", "Top", "EC50", "HillSlope"], "f": _4pl,
            "init": lambda x, y: [float(np.min(y)), float(np.max(y)), float(np.exp(np.mean(np.log(x[x > 0])))) if np.any(x > 0) else 1.0, 1.0 if np.corrcoef(x, y)[0, 1] >= 0 else -1.0],
            "lo": [-np.inf, -np.inf, 1e-12, -np.inf], "needs_x_nonneg": True},
    "4pl_logx": {"label": "Four-parameter logistic (X already log10 of concentration)", "eq": "Y = Bottom + (Top - Bottom)/(1 + 10^((LogEC50 - X)*HillSlope))", "params": ["Bottom", "Top", "LogEC50", "HillSlope"], "f": _4pl_logx,
                 "init": lambda x, y: [float(np.min(y)), float(np.max(y)), float(np.median(x)), 1.0 if np.corrcoef(x, y)[0, 1] >= 0 else -1.0]},
    "logistic": {"label": "Logistic growth (3 parameters)", "eq": "Y = K/(1 + exp(-r*(X - X0)))", "params": ["K", "r", "X0"], "f": _logistic,
                 "init": lambda x, y: [float(np.max(y)) * 1.05, 4.0 / max(np.ptp(x), 1e-12), float(x[np.argmin(np.abs(y - np.max(y) / 2))])],
                 "derived": [("Maximum slope r*K/4", lambda p: p[1] * p[0] / 4.0, "y units per x unit"), ("Time of maximum slope (X0)", lambda p: p[2], "x units")]},
    "gompertz_zw": {"label": "Gompertz (Zwietering) growth curve", "eq": "Y = y0 + A*exp(-exp(mu*e*(lag - X)/A + 1))", "params": ["y0", "A", "mu", "lag"], "f": _zw_gompertz,
                    "init": lambda x, y: [_init_growth(x, y)[0], _init_growth(x, y)[2], _init_growth(x, y)[3], _init_growth(x, y)[4]], "lo": [-np.inf, 1e-12, 1e-12, 0],
                    "growth": True, "notes": ["Fit ln(y) (transform) to get mu as a specific growth rate and a doubling time; on untransformed data mu is a slope in y units per x unit."]},
    "logistic_zw": {"label": "Logistic (Zwietering) growth curve", "eq": "Y = y0 + A/(1 + exp(4*mu*(lag - X)/A + 2))", "params": ["y0", "A", "mu", "lag"], "f": _zw_logistic,
                    "init": lambda x, y: [_init_growth(x, y)[0], _init_growth(x, y)[2], _init_growth(x, y)[3], _init_growth(x, y)[4]], "lo": [-np.inf, 1e-12, 1e-12, 0],
                    "growth": True, "notes": ["Fit ln(y) (transform) to get mu as a specific growth rate and a doubling time; on untransformed data mu is a slope in y units per x unit."]},
    "baranyi": {"label": "Baranyi-Roberts growth curve (nu = mu), for ln(y)", "eq": "Y = y0 + mu*A(X) - ln(1 + (exp(mu*A(X)) - 1)/exp(ymax - y0)),  A(X) = X + ln(exp(-mu*X) + exp(-h0) - exp(-mu*X - h0))/mu", "params": ["y0", "ymax", "mu", "h0"], "f": _baranyi,
                "init": lambda x, y: [_init_growth(x, y)[0], _init_growth(x, y)[1], _init_growth(x, y)[3], max(0.1, _init_growth(x, y)[3] * _init_growth(x, y)[4])],
                "lo": [-np.inf, -np.inf, 1e-12, 0], "growth": True, "needs_ln": True, "needs_x_nonneg": True},
}

MODEL_DERIVED = {   # name, function of the full parameter vector, unit text; "ln": the value is on the transformed scale
    "gompertz_zw": [("Maximum specific growth rate mu", lambda p: p[2], "per x unit", "mu"), ("Lag time", lambda p: p[3], "x units", ""), ("Asymptote height A", lambda p: p[1], "transformed units", "")],
    "logistic_zw": [("Maximum specific growth rate mu", lambda p: p[2], "per x unit", "mu"), ("Lag time", lambda p: p[3], "x units", ""), ("Asymptote height A", lambda p: p[1], "transformed units", "")],
    "baranyi": [("Maximum specific growth rate mu", lambda p: p[2], "per x unit", "mu"), ("Lag time (h0/mu)", lambda p: p[3] / p[2], "x units", ""), ("Increase in ln(y), ymax - y0", lambda p: p[1] - p[0], "ln units", "")],
}


# ---------------------------------------------------------------- custom equations: a restricted expression, nothing else is evaluated
_FUNCS = {"exp": np.exp, "log": np.log, "ln": np.log, "log10": np.log10, "sqrt": np.sqrt, "sin": np.sin, "cos": np.cos, "tan": np.tan, "tanh": np.tanh, "abs": np.abs, "arctan": np.arctan}
_CONSTS = {"pi": math.pi, "e": math.e}


class _Floats(ast.NodeTransformer):
    def visit_Constant(self, node):
        if isinstance(node.value, bool) or not isinstance(node.value, (int, float)):
            raise HTTPException(400, "The equation may contain numbers, x, parameter names, + - * / ** ( ) and the functions %s" % ", ".join(sorted(_FUNCS)))
        return ast.copy_location(ast.Constant(value=float(node.value)), node)   # floats only, so 9**9**9**9 overflows at once instead of building a huge integer


def _compile_expr(expr: str):
    """-> (param_names in order of first appearance, function f(x, *params)). Only arithmetic, the names in _FUNCS / _CONSTS, x and parameter names are allowed."""
    expr = (expr or "").strip()
    if expr.lower().startswith("y"):
        expr = expr.split("=", 1)[1].strip() if "=" in expr else expr
    if not expr or len(expr) > 300:
        raise HTTPException(400, "Type an equation in x, for example  a*exp(-b*x) + c  (at most 300 characters)")
    try:
        tree = ast.parse(expr.replace("^", "**"), mode="eval")
    except SyntaxError:
        raise HTTPException(400, "That equation could not be read. Use x, your own parameter names, numbers, + - * / ^ and parentheses, e.g.  a*exp(-b*x) + c")
    ok_nodes = (ast.Expression, ast.BinOp, ast.UnaryOp, ast.Call, ast.Name, ast.Constant, ast.Load, ast.Add, ast.Sub, ast.Mult, ast.Div, ast.Pow, ast.USub, ast.UAdd)
    names: List[str] = []
    count = 0
    for n in ast.walk(tree):
        count += 1
        if count > 120 or not isinstance(n, ok_nodes):
            raise HTTPException(400, "The equation may contain only numbers, x, parameter names, + - * / ^ ( ) and the functions %s" % ", ".join(sorted(_FUNCS)))
        if isinstance(n, ast.Call):
            if not isinstance(n.func, ast.Name) or n.func.id not in _FUNCS or n.keywords or len(n.args) != 1:
                raise HTTPException(400, "Only these one-argument functions are allowed: %s" % ", ".join(sorted(_FUNCS)))
        if isinstance(n, ast.Name) and not (isinstance(getattr(n, "ctx", None), ast.Load)):
            raise HTTPException(400, "Bad equation")
    callfuncs = {id(n.func) for n in ast.walk(tree) if isinstance(n, ast.Call)}
    for n in sorted((n for n in ast.walk(tree) if isinstance(n, ast.Name) and id(n) not in callfuncs), key=lambda n: (n.lineno, n.col_offset)):   # parameters in the order you typed them
        if n.id in _FUNCS:
            raise HTTPException(400, "\"%s\" is a function; write it with an argument, for example %s(x)" % (n.id, n.id))
        if n.id != "x" and n.id not in _CONSTS and n.id not in names:
            if not n.id.isidentifier() or n.id.startswith("_"):
                raise HTTPException(400, "Bad parameter name")
            names.append(n.id)
    if not names:
        raise HTTPException(400, "The equation needs at least one parameter name (for example a, b, c)")
    if len(names) > 8:
        raise HTTPException(400, "At most 8 parameters")
    # a Name used as a function must be a known function and nothing else
    tree = ast.fix_missing_locations(_Floats().visit(tree))
    code = compile(tree, "<equation>", "eval")
    ns = dict(_FUNCS); ns.update(_CONSTS)

    def f(x, *p):
        local = dict(ns); local["x"] = x
        for nm, v in zip(names, p):
            local[nm] = float(v)
        with np.errstate(all="ignore"):
            r = eval(code, {"__builtins__": {}}, local)   # noqa: S307 - the tree was validated above: arithmetic on x and floats, whitelisted functions only
        return np.broadcast_to(np.asarray(r, dtype=float), np.shape(x)).copy()
    return names, f


class ModelSpec(BaseModel):
    model: str
    expr: Optional[str] = None
    params: Dict[str, dict] = {}


def _model(ms: ModelSpec):
    """-> dict(key, label, params, f, init, lo, hi, derived, growth, needs_ln, ...)"""
    if ms.model == "custom":
        names, f = _compile_expr(ms.expr or "")
        return {"key": "custom", "label": "Custom equation", "eq": "Y = " + (ms.expr or "").strip(), "params": names, "f": f, "init": lambda x, y: [1.0] * len(names), "lo": None, "hi": None, "derived": [], "growth": False, "notes": []}
    if ms.model not in MODELS:
        raise HTTPException(400, "Unknown model \"%s\"" % ms.model)
    m = dict(MODELS[ms.model]); m["key"] = ms.model
    m.setdefault("lo", None); m.setdefault("hi", None); m.setdefault("notes", [])
    m["derived"] = MODEL_DERIVED.get(ms.model) or [(d[0], d[1], d[2], "") for d in m.get("derived", [])]
    return m


@router.get("/fit/models")
def list_models():
    out = [{"key": k, "label": v["label"], "eq": v["eq"], "params": v["params"], "growth": bool(v.get("growth")), "needs_ln": bool(v.get("needs_ln")), "notes": v.get("notes", [])} for k, v in MODELS.items()]
    out.append({"key": "custom", "label": "Custom equation", "eq": "Y = your expression in x", "params": [], "growth": False, "needs_ln": False, "notes": ["Use x, your own parameter names, numbers, + - * / ^ and the functions %s." % ", ".join(sorted(_FUNCS))]})
    return {"models": out}


class ExprReq(BaseModel):
    expr: str


@router.post("/fit/expr")
def read_expr(b: ExprReq):
    """The parameter names of a custom equation, in the order they are typed (400 with a message if it cannot be used)."""
    names, _ = _compile_expr(b.expr)
    return {"params": names}


# ---------------------------------------------------------------- the fit
class Group(BaseModel):
    name: str
    x: List[Optional[float]]
    y: List[Optional[float]]


class FitReq(BaseModel):
    model: str
    expr: Optional[str] = None
    groups: List[Group]
    weights: str = "none"             # none | 1/y | 1/y2
    transform: str = "none"           # none | ln
    params: Dict[str, dict] = {}      # name -> {init?, lo?, hi?, fixed?}  (fixed = a constant value)
    alpha: float = 0.05
    band: bool = True


def _prep(g: Group, req_weights: str, transform: str, needs_x_nonneg: bool):
    notes = []
    pts = [(a, b) for a, b in zip(g.x, g.y) if a is not None and b is not None and math.isfinite(a) and math.isfinite(b)]
    x = np.array([p[0] for p in pts], dtype=float); y = np.array([p[1] for p in pts], dtype=float)
    if len(g.x) != len(g.y):
        raise HTTPException(400, "Group \"%s\": x and y must have the same length" % g.name)
    if transform == "ln":
        keep = y > 0
        if not np.all(keep):
            notes.append("Group %s: %d point%s with y <= 0 left out (ln of a non-positive number is undefined)." % (g.name, int((~keep).sum()), "" if (~keep).sum() == 1 else "s"))
        x, y = x[keep], y[keep]; y = np.log(y)
    if needs_x_nonneg and np.any(x < 0):
        raise HTTPException(400, "Group \"%s\": this model needs X >= 0 (if X is already a log concentration, use the log-X version)" % g.name)
    sigma = np.ones_like(y)
    if req_weights in ("1/y", "1/y2"):
        if np.any(y <= 0):
            raise HTTPException(400, "Group \"%s\": 1/y and 1/y2 weights need every y > 0 (or use no weighting)" % g.name)
        sigma = np.sqrt(y) if req_weights == "1/y" else y.copy()
    return x, y, sigma, notes


def _fit_group(m: dict, g: Group, req: FitReq, user: Dict[str, dict], notes_out: List[str]) -> dict:
    x, y, sigma, notes = _prep(g, req.weights, req.transform, bool(m.get("needs_x_nonneg")))
    notes_out.extend(notes)
    names = m["params"]; k = len(names); f = m["f"]
    fixed = {}
    for i, nm in enumerate(names):
        u = user.get(nm) or {}
        if u.get("fixed") is not None:
            fv = _f(u["fixed"])
            if fv is None:
                raise HTTPException(400, "Parameter %s: the fixed value must be a number" % nm)
            fixed[i] = fv
    free = [i for i in range(k) if i not in fixed]
    n = len(x); p_free = len(free); df = n - p_free
    if p_free == 0:
        raise HTTPException(400, "Every parameter is fixed; nothing to fit")
    if df < 1:
        raise HTTPException(400, "Group \"%s\": %d points are not enough to fit %d parameters (need at least %d)" % (g.name, n, p_free, p_free + 1))
    if np.ptp(x) == 0:
        raise HTTPException(400, "Group \"%s\": every x is the same" % g.name)
    try:
        p0 = list(m["init"](x, y))
    except Exception:
        p0 = [1.0] * k
    p0 = [float(v) if v is not None and math.isfinite(v) else 1.0 for v in p0]
    lo = list(m["lo"]) if m["lo"] is not None else [-np.inf] * k
    hi = list(m["hi"]) if m["hi"] is not None else [np.inf] * k
    for i, nm in enumerate(names):
        u = user.get(nm) or {}
        if _f(u.get("init")) is not None:
            p0[i] = float(u["init"])
        if _f(u.get("lo")) is not None:
            lo[i] = float(u["lo"])
        if _f(u.get("hi")) is not None:
            hi[i] = float(u["hi"])
        if lo[i] > hi[i]:
            raise HTTPException(400, "Parameter %s: the lower bound is above the upper bound" % nm)
    for i in free:   # a starting value must lie inside its bounds
        m_lo = lo[i] + 1e-9 * (1 + abs(lo[i])) if np.isfinite(lo[i]) else -np.inf
        m_hi = hi[i] - 1e-9 * (1 + abs(hi[i])) if np.isfinite(hi[i]) else np.inf
        p0[i] = float(min(max(p0[i], m_lo), m_hi))

    def full(pf):
        p = [0.0] * k
        for j, i in enumerate(free):
            p[i] = pf[j]
        for i, v in fixed.items():
            p[i] = v
        return p

    def g_free(xx, *pf):
        return f(xx, *full(pf))

    blo = [lo[i] for i in free]; bhi = [hi[i] for i in free]; bounded = any(np.isfinite(v) for v in blo + bhi)
    starts = [[p0[i] for i in free]]
    if not any((_f((user.get(names[i]) or {}).get("init")) is not None) for i in free):
        for mult in (0.5, 2.0, 0.1, 10.0):
            starts.append([p0[i] * mult if p0[i] != 0 else mult * 0.1 * max(np.ptp(y), 1.0) for i in free])
    best = None; last_err = None
    for s in starts:
        s = [min(max(v, blo[j] + 1e-9 if np.isfinite(blo[j]) else v), bhi[j] - 1e-9 if np.isfinite(bhi[j]) else v) for j, v in enumerate(s)]
        try:
            with warnings.catch_warnings():
                warnings.simplefilter("ignore")
                with np.errstate(all="ignore"):
                    kw = dict(p0=s, sigma=sigma, absolute_sigma=False, maxfev=20000, **TOL)
                    if bounded:
                        popt, pcov = optimize.curve_fit(g_free, x, y, bounds=(blo, bhi), method="trf", **kw)
                    else:
                        popt, pcov = optimize.curve_fit(g_free, x, y, method="lm", **kw)
                    kw["p0"] = popt   # one more pass from where it stopped, to be sure it has settled
                    try:
                        popt2, pcov2 = optimize.curve_fit(g_free, x, y, bounds=(blo, bhi), method="trf", **kw) if bounded else optimize.curve_fit(g_free, x, y, method="lm", **kw)
                        if np.sum(((y - g_free(x, *popt2)) / sigma) ** 2) <= np.sum(((y - g_free(x, *popt)) / sigma) ** 2):
                            popt, pcov = popt2, pcov2
                    except Exception:
                        pass
            res = (y - g_free(x, *popt)) / sigma; ss = float(np.sum(res ** 2))
            if math.isfinite(ss) and (best is None or ss < best[2] - 1e-12 * abs(best[2])):
                best = (popt, pcov, ss)
        except Exception as e:   # try the next starting point
            last_err = e
    if best is None:
        raise HTTPException(400, "Group \"%s\": the fit did not converge (%s). Try other initial values, bounds or a different model." % (g.name, str(last_err)[:120] if last_err else "no result"))
    popt, pcov, ss = best
    p = full(list(popt)); sig2 = ss / df
    se_free = np.sqrt(np.diag(pcov)) if np.all(np.isfinite(pcov)) else np.full(p_free, np.nan)
    tcrit = float(stats.t.ppf(1 - req.alpha / 2, df))
    msgs = []
    params = []
    for i, nm in enumerate(names):
        if i in fixed:
            params.append({"name": nm, "value": _f(p[i]), "fixed": True, "se": None, "lo": None, "hi": None, "at_bound": False})
            continue
        j = free.index(i); se = _f(se_free[j])
        atb = bool((np.isfinite(lo[i]) and abs(p[i] - lo[i]) <= 1e-6 * (1 + abs(lo[i]))) or (np.isfinite(hi[i]) and abs(p[i] - hi[i]) <= 1e-6 * (1 + abs(hi[i]))))
        params.append({"name": nm, "value": _f(p[i]), "fixed": False, "se": se, "lo": _f(p[i] - tcrit * se) if se is not None else None, "hi": _f(p[i] + tcrit * se) if se is not None else None, "at_bound": atb})
    if any(q["at_bound"] for q in params):
        msgs.append("A parameter ended on its bound (%s); its SE and interval are not reliable." % ", ".join(q["name"] for q in params if q["at_bound"]))
    if any((not q["fixed"]) and q["se"] is None for q in params):
        msgs.append("The standard errors could not be computed: the parameters are not well determined by these data (the model may be too flexible, or the data do not cover the curve).")
    # goodness of fit (weighted: w = 1/sigma^2)
    w = 1.0 / sigma ** 2; ybar = float(np.sum(w * y) / np.sum(w)); sst = float(np.sum(w * (y - ybar) ** 2))
    rsq = 1 - ss / sst if sst > 0 else None
    adj = 1 - (ss / df) / (sst / (n - 1)) if sst > 0 and n > 1 else None
    K = p_free + 1   # parameters plus the variance
    aic = n * math.log(ss / n) + 2 * K if ss > 0 else None
    aicc = (aic + 2 * K * (K + 1) / (n - K - 1)) if (aic is not None and n - K - 1 > 0) else None
    # covariance in the full parameter space (fixed parameters have zero variance), for derived quantities and the band
    cov = np.zeros((k, k))
    if np.all(np.isfinite(pcov)):
        for a, ia in enumerate(free):
            for b, ib in enumerate(free):
                cov[ia, ib] = pcov[a, b]
    cov_ok = bool(np.all(np.isfinite(pcov)))

    def delta(fn):
        pv = np.array(p, dtype=float); grad = np.zeros(k)
        for i in free:
            h = 1e-6 * max(abs(pv[i]), 1e-3); a = pv.copy(); b = pv.copy(); a[i] += h; b[i] -= h
            try:
                grad[i] = (fn(a) - fn(b)) / (2 * h)
            except Exception:
                return None
        v = float(grad @ cov @ grad)
        return math.sqrt(v) if v >= 0 and cov_ok else None

    derived = []
    back = (req.transform == "ln")
    for (lab, fn, unit, tag) in m.get("derived", []):
        try:
            val = float(fn(np.array(p)))
        except Exception:
            continue
        se = delta(fn); derived.append({"name": lab, "value": _f(val), "se": _f(se) if se is not None else None, "unit": unit})
        if tag == "mu" and back and val > 0:   # doubling time only makes sense for a specific growth rate (fit on ln y)
            dt = lambda pv, fn=fn: math.log(2) / fn(pv)
            derived.append({"name": "Doubling time ln(2)/mu", "value": _f(dt(np.array(p))), "se": _f(delta(dt)), "unit": "x units"})
    if m.get("growth") and not back:
        msgs.append("The data were not log-transformed, so mu is a slope in y units per x unit, not a specific growth rate; no doubling time is given. Choose the ln(y) transform for a doubling time.")
    # the curve (and band) on a grid over the data range, back-transformed when ln(y) was fitted
    xmin, xmax = float(np.min(x)), float(np.max(x))
    xs = np.geomspace(xmin, xmax, NGRID) if (xmin > 0 and xmax / xmin >= 100) else np.linspace(xmin, xmax, NGRID)
    with np.errstate(all="ignore"):
        yc = f(xs, *p)
    lo_b = hi_b = None
    if req.band and cov_ok and np.all(np.isfinite(yc)):
        J = np.zeros((NGRID, k))
        for i in free:
            h = 1e-6 * max(abs(p[i]), 1e-3); a = list(p); b = list(p); a[i] += h; b[i] -= h
            with np.errstate(all="ignore"):
                J[:, i] = (f(xs, *a) - f(xs, *b)) / (2 * h)
        var = np.einsum("ij,jk,ik->i", J, cov, J); half = tcrit * np.sqrt(np.maximum(var, 0))
        if np.all(np.isfinite(half)):
            lo_b, hi_b = yc - half, yc + half
    tr = (lambda v: np.exp(v)) if back else (lambda v: v)
    curve = {"x": [_f(v) for v in xs], "y": [_f(v) for v in tr(yc)], "lo": [_f(v) for v in tr(lo_b)] if lo_b is not None else None, "hi": [_f(v) for v in tr(hi_b)] if hi_b is not None else None}
    # area under the fitted curve over the data range (trapezoid on a fine grid; in the original y units)
    xa = np.linspace(xmin, xmax, 2000)
    with np.errstate(all="ignore"):
        ya = tr(f(xa, *p))
    auc = float(_trapz(ya, xa)) if np.all(np.isfinite(ya)) else None
    fit_y = f(x, *p)
    resid = [{"x": _f(a), "y": _f(b), "fit": _f(c), "res": _f((b - c) / s)} for a, b, c, s in zip(x[:5000], y[:5000], fit_y[:5000], sigma[:5000])]
    corr = None
    if cov_ok and p_free > 1:
        d = np.sqrt(np.diag(pcov))
        if np.all(d > 0):
            cm = pcov / np.outer(d, d); corr = {"names": [names[i] for i in free], "matrix": [[_f(v) for v in row] for row in cm]}
            try:   # dependency of parameter i = 1 - 1/(C^-1)_ii on the correlation matrix C; close to 1 means the data cannot fix it separately from the others
                inv = np.linalg.inv(cm); dep = 1.0 - 1.0 / np.diag(inv)
            except np.linalg.LinAlgError:
                dep = np.ones(p_free)
            for j, i in enumerate(free):
                params[i]["dependency"] = _f(dep[j])
            bad = [names[i] for j, i in enumerate(free) if dep[j] > 0.9999]
            if bad:
                msgs.append("Ambiguous fit: %s %s strongly dependent on the other parameters (dependency above 0.9999), so the data do not fix %s uniquely. Simplify the model, fix a parameter, or add data." % (", ".join(bad), "is" if len(bad) == 1 else "are", "it" if len(bad) == 1 else "them"))
    return {"name": g.name, "n": n, "df": df, "params": params, "ss": _f(ss), "sy_x": _f(math.sqrt(sig2)), "rsq": _f(rsq), "adj_rsq": _f(adj), "aic": _f(aic), "aicc": _f(aicc), "k_aic": K,
            "derived": derived, "curve": curve, "auc": _f(auc), "residuals": resid, "correlation": corr, "messages": msgs, "tcrit": _f(tcrit)}


def run_fit(req: FitReq) -> dict:
    if req.weights not in ("none", "1/y", "1/y2"):
        raise HTTPException(400, "weights must be none, 1/y or 1/y2")
    if req.transform not in ("none", "ln"):
        raise HTTPException(400, "transform must be none or ln")
    if not (0 < req.alpha < 1):
        raise HTTPException(400, "alpha must be between 0 and 1")
    if not req.groups or len(req.groups) > MAX_GROUPS or sum(len(g.x) for g in req.groups) > MAX_POINTS:
        raise HTTPException(400, "Choose between 1 and %d groups (at most %d points)" % (MAX_GROUPS, MAX_POINTS))
    names = [g.name for g in req.groups]
    if len(set(names)) != len(names):
        raise HTTPException(400, "Group names must be different")
    m = _model(ModelSpec(model=req.model, expr=req.expr, params=req.params))
    if m.get("needs_ln") and req.transform != "ln":
        raise HTTPException(400, "The Baranyi-Roberts model is written for ln(y): choose the ln(y) transform")
    notes: List[str] = list(m.get("notes", []))
    fits = []
    for g in req.groups:
        fits.append(_fit_group(m, g, req, req.params, notes))
    return {"title": "Curve fit: " + m["label"], "model": m["key"], "label": m["label"], "eq": m["eq"], "weights": req.weights, "transform": req.transform, "alpha": req.alpha,
            "param_names": m["params"], "fits": fits, "notes": notes, "checked_against": CHECKED, "compared_with_prism": False,
            "versions": {"numpy": np.__version__, "scipy": __import__("scipy").__version__}, "run": _now()}


@router.post("/fit/run")
def fit_run(req: FitReq):
    return run_fit(req)


class CompareReq(BaseModel):
    a: ModelSpec
    b: ModelSpec
    groups: List[Group]
    weights: str = "none"
    transform: str = "none"
    alpha: float = 0.05
    nested: bool = False      # the user says the model with fewer parameters is a special case of the other


@router.post("/fit/compare")
def fit_compare(req: CompareReq):
    ra = run_fit(FitReq(model=req.a.model, expr=req.a.expr, groups=req.groups, weights=req.weights, transform=req.transform, params=req.a.params, alpha=req.alpha, band=True))
    rb = run_fit(FitReq(model=req.b.model, expr=req.b.expr, groups=req.groups, weights=req.weights, transform=req.transform, params=req.b.params, alpha=req.alpha, band=True))
    rows = []
    for fa, fb in zip(ra["fits"], rb["fits"]):
        row = {"name": fa["name"], "n": fa["n"], "ss_a": fa["ss"], "ss_b": fb["ss"], "df_a": fa["df"], "df_b": fb["df"], "aicc_a": fa["aicc"], "aicc_b": fb["aicc"]}
        if fa["aicc"] is not None and fb["aicc"] is not None:
            d = fa["aicc"] - fb["aicc"]       # > 0 favours B
            row["delta_aicc"] = _f(d); row["prob_b"] = _f(1.0 / (1.0 + math.exp(max(min(d / 2.0, 700), -700)))); row["prob_a"] = _f(1.0 - row["prob_b"]) if row["prob_b"] is not None else None
            row["preferred_aicc"] = req.b.model if d > 0 else req.a.model
        if req.nested and fa["df"] != fb["df"]:
            simple, comp = (fa, fb) if fa["df"] > fb["df"] else (fb, fa)
            num = (simple["ss"] - comp["ss"]) / (simple["df"] - comp["df"]); den = comp["ss"] / comp["df"]
            if den > 0 and num >= 0:
                F = num / den; row["F"] = _f(F); row["F_df"] = [simple["df"] - comp["df"], comp["df"]]; row["F_p"] = _f(stats.f.sf(F, simple["df"] - comp["df"], comp["df"])); row["simple"] = "a" if simple is fa else "b"
        rows.append(row)
    notes = ["AICc counts the variance as a parameter (K = fitted parameters + 1). Only differences between models matter; the evidence ratio is exp(delta/2)."]
    if req.nested:
        notes.append("The F test (extra sum of squares) is valid only if the simpler model is a special case of the more complex one (nested).")
    else:
        notes.append("Models are not declared nested, so no F test is given; compare with AICc.")
    return {"a": ra, "b": rb, "rows": rows, "notes": notes, "checked_against": "hand formulas for the F test and AICc (tests/t_fit.py)", "compared_with_prism": False}


# ---------------------------------------------------------------- do the groups differ?  (global fit with shared parameters)
class GroupTestReq(BaseModel):
    model: str
    expr: Optional[str] = None
    groups: List[Group]
    weights: str = "none"
    transform: str = "none"
    params: Dict[str, dict] = {}
    test: List[str] = []          # parameter names to test one at a time (empty = every parameter that is not fixed)
    all_shared: bool = True       # also test "one curve fits every group" (all parameters shared)
    alpha: float = 0.05


def _global_fit(m: dict, preps, shared: set, user: Dict[str, dict], start: List[List[float]]):
    """One least-squares fit over every group at once. Parameters in `shared` have a single value; the others one per group. Returns (ss, n_theta, shared values, shared SEs) or raises."""
    names = m["params"]; k = len(names); f = m["f"]; G = len(preps)
    fixed = {i: float(user[names[i]]["fixed"]) for i in range(k) if (user.get(names[i]) or {}).get("fixed") is not None}
    lo = list(m["lo"]) if m["lo"] is not None else [-np.inf] * k
    hi = list(m["hi"]) if m["hi"] is not None else [np.inf] * k
    for i, nm in enumerate(names):
        u = user.get(nm) or {}
        if _f(u.get("lo")) is not None:
            lo[i] = float(u["lo"])
        if _f(u.get("hi")) is not None:
            hi[i] = float(u["hi"])
    slot = {}; theta0 = []; blo = []; bhi = []
    for i in range(k):
        if i in fixed:
            continue
        if i in shared:
            slot[(i, None)] = len(theta0); theta0.append(float(np.mean([start[g][i] for g in range(G)]))); blo.append(lo[i]); bhi.append(hi[i])
        else:
            for g in range(G):
                slot[(i, g)] = len(theta0); theta0.append(float(start[g][i])); blo.append(lo[i]); bhi.append(hi[i])
    xcat = np.concatenate([p[0] for p in preps]); ycat = np.concatenate([p[1] / p[2] for p in preps]); sig = np.concatenate([p[2] for p in preps])
    seg = np.cumsum([0] + [len(p[0]) for p in preps])
    N = len(xcat); nth = len(theta0)
    if N - nth < 1:
        raise ValueError("%d points are not enough for %d parameters" % (N, nth))

    def pvec(theta, g):
        out = [0.0] * k
        for i in range(k):
            out[i] = fixed[i] if i in fixed else theta[slot[(i, None)]] if i in shared else theta[slot[(i, g)]]
        return out

    def gfun(_x, *theta):
        out = np.empty(N)
        for g in range(G):
            a, b = seg[g], seg[g + 1]
            out[a:b] = f(xcat[a:b], *pvec(theta, g)) / sig[a:b]
        return out

    t0 = [min(max(v, blo[j] + 1e-9 * (1 + abs(blo[j])) if np.isfinite(blo[j]) else v), bhi[j] - 1e-9 * (1 + abs(bhi[j])) if np.isfinite(bhi[j]) else v) for j, v in enumerate(theta0)]
    bounded = any(np.isfinite(v) for v in blo + bhi); best = None; last = None
    for mult in (1.0, 0.7, 1.4):
        try:
            with warnings.catch_warnings():
                warnings.simplefilter("ignore")
                with np.errstate(all="ignore"):
                    kw = dict(maxfev=40000, **TOL)
                    run1 = (lambda p0: optimize.curve_fit(gfun, xcat, ycat, p0=p0, bounds=(blo, bhi), method="trf", **kw)) if bounded else (lambda p0: optimize.curve_fit(gfun, xcat, ycat, p0=p0, method="lm", **kw))
                    popt, pcov = run1([v * mult for v in t0])
                    for _ in range(2):   # polish: restart from where it stopped
                        popt2, pcov2 = run1(popt)
                        if np.sum((ycat - gfun(xcat, *popt2)) ** 2) <= np.sum((ycat - gfun(xcat, *popt)) ** 2):
                            popt, pcov = popt2, pcov2
            ss = float(np.sum((ycat - gfun(xcat, *popt)) ** 2))
            if math.isfinite(ss) and (best is None or ss < best[0]):
                best = (ss, popt, pcov)
        except Exception as e:
            last = e
    if best is None:
        raise ValueError(str(last)[:120] if last else "no result")
    ss, popt, pcov = best
    se = np.sqrt(np.diag(pcov)) if np.all(np.isfinite(pcov)) else np.full(nth, np.nan)
    vals = {names[i]: _f(popt[slot[(i, None)]]) for i in shared if (i, None) in slot}
    ses = {names[i]: _f(se[slot[(i, None)]]) for i in shared if (i, None) in slot}
    on_bound = sorted({names[i] for (i, g), j in slot.items() if (np.isfinite(blo[j]) and abs(popt[j] - blo[j]) <= 1e-6 * (1 + abs(blo[j]))) or (np.isfinite(bhi[j]) and abs(popt[j] - bhi[j]) <= 1e-6 * (1 + abs(bhi[j])))})
    return ss, nth, N, vals, ses, on_bound


@router.post("/fit/groups")
def fit_groups(req: GroupTestReq):
    """Do the groups differ? For each parameter: all parameters separate for every group (the sum of the separate fits) against that one parameter shared by all groups.
    Extra-sum-of-squares F test and AICc; also 'every parameter shared' (one curve for all the groups)."""
    if len(req.groups) < 2:
        raise HTTPException(400, "Choose at least two groups to compare")
    base = FitReq(model=req.model, expr=req.expr, groups=req.groups, weights=req.weights, transform=req.transform, params=req.params, alpha=req.alpha, band=False)
    sep = run_fit(base)                                  # validates everything and gives the separate fits
    m = _model(ModelSpec(model=req.model, expr=req.expr, params=req.params)); names = m["params"]
    fixed = {n for n in names if (req.params.get(n) or {}).get("fixed") is not None}
    free_names = [n for n in names if n not in fixed]
    todo = req.test or free_names
    for n in todo:
        if n not in names:
            raise HTTPException(400, "Unknown parameter \"%s\" for this model" % n)
        if n in fixed:
            raise HTTPException(400, "Parameter %s is fixed, so there is nothing to compare" % n)
    preps = [_prep(g, req.weights, req.transform, bool(m.get("needs_x_nonneg")))[:3] for g in req.groups]
    start = [[(q["value"] if q["value"] is not None else 1.0) for q in f["params"]] for f in sep["fits"]]
    ss_sep = sum(f["ss"] for f in sep["fits"]); df_sep = sum(f["df"] for f in sep["fits"]); N = sum(f["n"] for f in sep["fits"]); K_sep = sum(sum(1 for q in f["params"] if not q["fixed"]) for f in sep["fits"]) + 1
    if df_sep < 1:
        raise HTTPException(400, "Not enough points for separate fits of every group")

    def aicc(ss, K):
        aic = N * math.log(ss / N) + 2 * K if ss > 0 else None
        return (aic + 2 * K * (K + 1) / (N - K - 1)) if (aic is not None and N - K - 1 > 0) else None

    a_sep = aicc(ss_sep, K_sep); rows = []
    cases = [([n], n) for n in todo] + ([(free_names, None)] if req.all_shared else [])
    for share, label in cases:
        row = {"param": label, "all": label is None, "shared": share}
        try:
            ss_sh, nth, N_, vals, ses, on_bound = _global_fit(m, preps, {names.index(n) for n in share}, req.params, start)
        except Exception as e:
            row["error"] = "The global fit did not converge (%s)" % str(e)[:100]; rows.append(row); continue
        df_sh = N - nth; df1 = df_sh - df_sep
        row.update({"ss_sep": _f(ss_sep), "df_sep": df_sep, "ss_shared": _f(ss_sh), "df_shared": df_sh, "values": vals, "se": ses, "on_bound": on_bound})
        if df1 > 0 and ss_sep > 0:
            F = max(0.0, (ss_sh - ss_sep) / df1) / (ss_sep / df_sep)
            row.update({"F": _f(F), "df1": df1, "df2": df_sep, "p": _f(stats.f.sf(F, df1, df_sep))})
            if ss_sh < ss_sep * (1 - 1e-9):
                row["note"] = "The shared fit is not worse than the separate fits (the optimiser found a lower sum of squares); the test is not meaningful."
        a_sh = aicc(ss_sh, nth + 1); row["aicc_sep"] = _f(a_sep); row["aicc_shared"] = _f(a_sh)
        if a_sh is not None and a_sep is not None:
            d = a_sh - a_sep
            row["delta_aicc"] = _f(d); row["prob_shared"] = _f(1.0 / (1.0 + math.exp(max(min(d / 2.0, 700), -700)))); row["preferred"] = "shared" if d < 0 else "separate"
        rows.append(row)
    nt = len([r for r in rows if not r.get("all") and "p" in r])
    for r in rows:
        if "p" in r and r["p"] is not None and not r.get("all"):
            r["p_bonferroni"] = _f(min(1.0, r["p"] * max(nt, 1)))
    notes = ["Each row compares fitting every group with its own value of that parameter (all other parameters stay separate) against one shared value, by the extra-sum-of-squares F test (and AICc, K = parameters + 1).",
             "Several parameters are tested one at a time: the Bonferroni column multiplies each P by the number of parameters tested.",
             "This is a different question from comparing two fits' confidence intervals: it uses all the data at once and the pooled residual variance.",
             "The F test assumes the scatter of the data matches the weights you chose (equal scatter for no weights, scatter proportional to Y for 1/Y\u00b2). With mismatched weights it reports too many differences."]
    if req.weights != "none":
        notes.append("Weights are taken from the observed Y values, which adds some noise; with proportional scatter the false-positive rate is slightly above its nominal level (about 8% at a nominal 5% in a simulation of 150 runs).")
    return {"title": "Do the groups differ? " + sep["label"], "model": sep["model"], "label": sep["label"], "param_names": names, "groups": [g.name for g in req.groups], "rows": rows,
            "separate": [{"name": f["name"], "params": [{"name": q["name"], "value": q["value"], "se": q["se"]} for q in f["params"]], "ss": f["ss"], "df": f["df"]} for f in sep["fits"]],
            "ss_sep": _f(ss_sep), "df_sep": df_sep, "notes": notes, "alpha": req.alpha, "weights": req.weights, "transform": req.transform,
            "checked_against": "lmfit global fit with parameter expressions; hand formulas for the F test and AICc; type I error and power by simulation (tests/t_fit.py)", "compared_with_prism": False}


# ---------------------------------------------------------------- saved fits
class FitNew(BaseModel):
    sheet_id: int
    name: str
    spec: dict
    result: dict


class FitPut(BaseModel):
    name: Optional[str] = None
    spec: Optional[dict] = None
    result: Optional[dict] = None


def _row(r) -> dict:
    return {"id": r["id"], "sheet_id": r["sheet_id"], "name": r["name"], "spec": json.loads(r["spec"]), "result": json.loads(r["result"]), "created": r["created"], "updated": r["updated"]}


def _size_ok(*objs):
    if sum(len(json.dumps(o)) for o in objs) > MAX_JSON:
        raise HTTPException(400, "That fit is too large to store")


@router.get("/fits")
def list_fits(sheet_id: int):
    with get_db() as conn:
        return {"items": [_row(r) for r in conn.execute("SELECT * FROM dl_fits WHERE sheet_id = ? ORDER BY id", (sheet_id,)).fetchall()]}


@router.post("/fits")
def create_fit(b: FitNew):
    name = (b.name or "").strip()[:200] or "Fit"
    _size_ok(b.spec, b.result)
    with get_db() as conn:
        if not conn.execute("SELECT 1 FROM dl_sheets WHERE id = ?", (b.sheet_id,)).fetchone():
            raise HTTPException(404, "That table does not exist")
        now = _now()
        cur = conn.execute("INSERT INTO dl_fits (sheet_id, name, spec, result, created, updated) VALUES (?,?,?,?,?,?)", (b.sheet_id, name, json.dumps(b.spec), json.dumps(b.result), now, now))
        conn.commit()
        return _row(conn.execute("SELECT * FROM dl_fits WHERE id = ?", (cur.lastrowid,)).fetchone())


@router.put("/fits/{fid}")
def update_fit(fid: int, b: FitPut):
    with get_db() as conn:
        r = conn.execute("SELECT * FROM dl_fits WHERE id = ?", (fid,)).fetchone()
        if not r:
            raise HTTPException(404, "Fit not found")
        name = ((b.name or "").strip()[:200] or r["name"]) if b.name is not None else r["name"]
        spec = json.dumps(b.spec) if b.spec is not None else r["spec"]
        result = json.dumps(b.result) if b.result is not None else r["result"]
        _size_ok(json.loads(spec), json.loads(result))
        conn.execute("UPDATE dl_fits SET name=?, spec=?, result=?, updated=? WHERE id=?", (name, spec, result, _now(), fid))
        conn.commit()
        return _row(conn.execute("SELECT * FROM dl_fits WHERE id = ?", (fid,)).fetchone())


@router.delete("/fits/{fid}")
def delete_fit(fid: int):
    with get_db() as conn:
        if not conn.execute("SELECT 1 FROM dl_fits WHERE id = ?", (fid,)).fetchone():
            raise HTTPException(404, "Fit not found")
        conn.execute("DELETE FROM dl_fits WHERE id=?", (fid,))
        conn.commit()
        return {"deleted": fid}
