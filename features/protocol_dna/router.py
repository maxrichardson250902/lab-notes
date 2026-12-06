"""Tm of the primers picked in a protocol run's "Run details" panel.

POST /api/protocol-dna/tm {fwd?, rev?, polymerase?}
It uses the Tm calculator's own engine and polymerase settings, so the numbers are the ones the Tm page gives, but it is READ-ONLY: it adds nothing to the
Tm history and writes nothing onto the primer records (the calculator does both every time it is used).
The same convention as the calculator: upper case = the part that binds, lower case = a tail that is ignored. A primer that is all one case is treated
as binding along its whole length."""
import re
from typing import Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

router = APIRouter(prefix="/api", tags=["protocol_dna"])
DEFAULT_POLYMERASE = "q5"


def _tm():
    from features.tm_calc import router as t
    return t


def _norm(s):
    return re.sub(r"[^a-z0-9]+", "", (s or "").lower())


def resolve_polymerase(hint):
    """A polymerase id, or free text such as "Q5", "Phusion HF" or "Taq": returns (id, how). how: hint | default."""
    P = _tm().POLYMERASES
    h = _norm(hint)
    if not h:
        return DEFAULT_POLYMERASE, "default"
    for k, p in P.items():                                            # the id or the full name, exactly
        if _norm(k) == h or _norm(p["name"]) == h:
            return k, "hint"
    best = None
    for k, p in P.items():                                            # the text starts with an id: "phusion hf" -> phusion (the longest id wins)
        if h.startswith(_norm(k)) and (best is None or len(_norm(k)) > len(_norm(best))):
            best = k
    if best:
        return best, "hint"
    for k, p in sorted(P.items(), key=lambda kv: len(kv[0])):         # the text is part of a name: "hifi" -> kapa_hifi
        if h in _norm(p["name"]) or h in _norm(k):
            return k, "hint"
    return DEFAULT_POLYMERASE, "default"


def _tm_value(t, bind, poly, nm):
    """The Tm calculator's own number for one primer. A polymerase may carry its own method and default primer concentration (Q5 follows NEB's)."""
    try:
        import inspect
        newer = "model" in inspect.signature(t._calc_nn_tm).parameters
    except Exception:
        newer = False
    if newer:
        return t._calc_nn_tm(bind, poly["monovalent_mm"], poly["mg_mm"], poly["dntp_mm"], nm, poly.get("tm_model"), poly.get("na_eq_mm"))
    return t._calc_nn_tm(bind, poly["monovalent_mm"], poly["mg_mm"], poly["dntp_mm"], nm)


def _primer(seq, poly, nm):
    raw = re.sub(r"\s+", "", seq or "")
    if not raw:
        return None
    if re.search(r"[^ACGTacgt]", raw):
        return {"length": len(raw), "error": "It has letters other than A, C, G and T (such as N), so its Tm is not worked out."}
    mixed = bool(re.search(r"[A-Z]", raw)) and bool(re.search(r"[a-z]", raw))
    bind = "".join(c for c in raw if c.isupper()) if mixed else raw.upper()
    if len(bind) < 6:
        return {"length": len(raw), "error": "The binding part (the upper case) is under 6 bases."}
    t = _tm()
    try:
        tm = _tm_value(t, bind, poly, nm)
    except ValueError as e:
        return {"length": len(raw), "error": str(e)}
    return {"length": len(raw), "binding_length": len(bind), "overhang_length": len(raw) - len(bind), "gc": round(100.0 * sum(c in "GC" for c in bind) / len(bind), 1), "tm": tm}


class TmBody(BaseModel):
    fwd: Optional[str] = None
    rev: Optional[str] = None
    polymerase: Optional[str] = None
    primer_nm: Optional[float] = None      # blank = the polymerase's own default (NEB's Q5: 500 nM)


@router.post("/protocol-dna/tm")
def protocol_tm(body: TmBody):
    t = _tm()
    pid, how = resolve_polymerase(body.polymerase)
    poly = t.POLYMERASES[pid]
    nm = body.primer_nm or poly.get("default_primer_nm", 250.0)
    f, r = _primer(body.fwd, poly, nm), _primer(body.rev, poly, nm)
    out = {"polymerase": {"id": pid, "name": poly["name"], "vendor": poly["vendor"]}, "resolved_from": how, "hint": (body.polymerase or ""), "fwd": f, "rev": r, "ta": None, "tm_diff": None, "warnings": []}
    if f and r and "tm" in f and "tm" in r:
        out["ta"] = t._calc_ta(f["tm"], r["tm"], poly["ta_method"])
        out["tm_diff"] = round(abs(f["tm"] - r["tm"]), 1)
        if out["tm_diff"] > 5:
            out["warnings"].append("The two Tm values differ by %.1f \u00B0C: aim for within about 3\u20135 \u00B0C." % out["tm_diff"])
    for nmx, p in (("Forward", f), ("Reverse", r)):
        if p and p.get("binding_length") and p["binding_length"] < 15:
            out["warnings"].append("%s primer: only %d bases bind, which is short." % (nmx, p["binding_length"]))
    return out
