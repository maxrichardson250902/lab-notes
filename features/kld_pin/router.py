"""KLD: keep ONE primer fixed and redesign only the other one.

Typical use: one reverse primer and a different forward primer for each insert sequence.
The existing designer splits the insert between the two primers (the reverse carries the FIRST `sp` bases, reverse-complemented,
the forward carries the rest), so a primer can only be reused when its tail stays valid for the next insert:
  * fixed reverse: the new insert must START with the bases the reverse carries (none, if it is annealing-only);
    the forward is redesigned to carry everything after them.
  * fixed forward: the new insert must END with the bases the forward carries; the reverse carries the rest.
Leave `fixed_primer` out and the fixed side is designed as an ANNEALING-ONLY primer (no insert bases), which can be reused with any insert.

POST /api/cloning/design-kld-fixed   -> same result shape as design-kld-primers (+ `pinned`), so the page shows it as usual.
"""
import re
from typing import Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

router = APIRouter(prefix="/api", tags=["kld_pin"])


def _cl():
    from features.cloning import router as cl
    return cl


def _clean(s):
    return re.sub(r"\s+", "", s or "").upper()


class FixedKLDRequest(BaseModel):
    template_seq: str
    insert_seq: Optional[str] = ""
    start_pos: int
    end_pos: Optional[int] = None
    fixed_side: str                                  # "reverse" | "forward"
    fixed_primer: Optional[dict] = None              # a primer from an earlier KLD result; None = design an annealing-only one
    annealing_tm_target: Optional[float] = 62.0
    max_primer_length: Optional[int] = 60
    mg_conc: Optional[float] = 1.5
    criteria: Optional[dict] = None


def design_kld_fixed(template_seq, insert_seq, start_pos, end_pos, fixed_side, fixed_primer=None, tm_target=62.0, max_len=60, mg_conc=1.5, criteria=None):
    cl = _cl()
    rc = cl._reverse_complement
    crit = cl._resolve_criteria(criteria)
    tpl, ins = _clean(template_seq), _clean(insert_seq)
    L = len(tpl)
    if not tpl:
        raise HTTPException(400, "Template sequence is empty")
    s = int(start_pos)
    e = s if end_pos is None else int(end_pos)
    if s < 0 or e < s or e > L:
        raise HTTPException(400, "Start and End must satisfy 0 <= Start <= End <= %d" % L)
    side = (fixed_side or "").lower()
    if side not in ("reverse", "forward"):
        raise HTTPException(400, "fixed_side must be 'reverse' or 'forward'")
    max_len = int(max_len or 60)
    mg = 1.5 if mg_conc is None else mg_conc
    created = fixed_primer is None
    name_fixed, name_other = ("Reverse", "Forward") if side == "reverse" else ("Forward", "Reverse")

    if created:                                       # an annealing-only primer: carries no insert bases, so it fits every insert
        pos, d = (s, "reverse") if side == "reverse" else (e, "forward")
        cands = cl._generate_primer_candidates(tpl, pos, d, "", float(tm_target or 62.0), min_len=12, max_len=max_len, max_total=max_len, lightweight=False, mg_conc=mg, criteria=crit)
        if not cands:
            raise HTTPException(400, "No viable %s primer at this position." % name_fixed.lower())
        fixed = cl._pick_best_with_alternatives(cands, name_fixed, max_alternatives=None)
        sp = 0 if side == "reverse" else len(ins)
    else:
        fp = fixed_primer
        full, tail, ann = _clean(fp.get("full_seq")), _clean(fp.get("tail")), _clean(fp.get("annealing"))
        if not full:
            raise HTTPException(400, "The fixed primer has no sequence")
        if tail + ann != full:                        # fall back to working the split out from the template
            ann = ""
            for n in range(len(full), 11, -1):
                if side == "reverse" and s >= n and rc(full[-n:]) == tpl[s - n:s]:
                    ann = full[-n:]; break
                if side == "forward" and e + n <= L and full[-n:] == tpl[e:e + n]:
                    ann = full[-n:]; break
            tail = full[:len(full) - len(ann)]
        if len(ann) < 12:
            raise HTTPException(400, "Could not tell which part of the fixed primer anneals to this template")
        if side == "reverse":
            if s < len(ann) or rc(ann) != tpl[s - len(ann):s]:
                i = tpl.find(rc(ann))
                raise HTTPException(400, "The fixed reverse primer does not anneal ending at Start (base %d). %s" % (s, ("It anneals ending at base %d: set Start to %d." % (i + len(ann), i + len(ann))) if i >= 0 else "It does not match this template."))
            k = len(tail)
            if len(ins) < k or ins[:k] != rc(tail):
                raise HTTPException(400, "The fixed reverse primer carries the first %d insert bases (%s); the new insert must start with them%s." % (k, rc(tail), (" but starts with " + ins[:k]) if len(ins) >= k else " and is too short"))
            sp = k
        else:
            if tpl[e:e + len(ann)] != ann:
                i = tpl.find(ann)
                raise HTTPException(400, "The fixed forward primer does not anneal starting at End (base %d). %s" % (e, ("It anneals starting at base %d: set End to %d." % (i, i)) if i >= 0 else "It does not match this template."))
            k = len(tail)
            if len(ins) < k or (k and ins[-k:] != tail):
                raise HTTPException(400, "The fixed forward primer carries the last %d insert bases (%s); the new insert must end with them%s." % (k, tail, (" but ends with " + ins[-k:]) if len(ins) >= k else " and is too short"))
            sp = len(ins) - k
        fixed = dict(fp)                              # come back EXACTLY as pinned (the designer writes tails in lower case: keep that)
        fixed.update({"alternatives": [], "name": name_fixed})
        raw = fp.get("full_seq") or ""
        if _clean(fp.get("tail")) + _clean(fp.get("annealing")) != full:
            fixed["tail"], fixed["annealing"] = raw[:len(tail)], raw[len(tail):]
        fixed.setdefault("tm", cl._calc_tm(ann))

    fixed_tm = cl._calc_tm(fixed["annealing"])
    tail_o, pos, d = (ins[sp:], e, "forward") if side == "reverse" else (rc(ins[:sp]), s, "reverse")
    max_total = max(max_len, len(tail_o) + 40)        # a long insert may need a long primer: allowed, and warned about below
    cands = cl._generate_primer_candidates(tpl, pos, d, tail_o, fixed_tm, min_len=12, max_len=max_total - len(tail_o), max_total=max_total, lightweight=False, mg_conc=mg, criteria=crit)
    if not cands:
        raise HTTPException(400, "No viable %s primer to go with the fixed %s primer." % (name_other.lower(), name_fixed.lower()))
    other = cl._pick_best_with_alternatives(cands, name_other, max_alternatives=None)
    fwd, rev = (other, fixed) if side == "reverse" else (fixed, other)
    if L - (e - s) < len(fwd["annealing"]) + len(rev["annealing"]):
        raise HTTPException(400, "The two annealing regions would overlap on this template")

    het = cl._calc_heterodimer_dg(fwd["full_seq"], rev["full_seq"], dv_conc=mg)
    w = ["The %s primer is the fixed one, unchanged (%d nt%s)." % (name_fixed.lower(), len(fixed["full_seq"]), ", annealing only" if not fixed["tail"] else ", carries %d insert bases" % len(fixed["tail"]))]
    if abs(fwd["tm"] - rev["tm"]) > crit["tm_deviation"]:
        w.append("Tm mismatch > %s\u00b0C" % crit["tm_deviation"])
    for nm, p in (("Forward", fwd), ("Reverse", rev)):
        dg = p.get("homodimer_dg", 0)
        if dg < crit["dimer_dg_fail"]:
            w.append("%s primer has strong self-dimer (\u0394G = %s kcal/mol)" % (nm, dg))
        elif dg < crit["dimer_dg_warn"]:
            w.append("%s primer has moderate self-dimer (\u0394G = %s kcal/mol)" % (nm, dg))
        if len(p["full_seq"]) > max_len:
            w.append("%s primer is %d nt, over the %d nt limit: it carries a long insert (consider a gBlock or two steps)" % (nm, len(p["full_seq"]), max_len))
    if het < crit["dimer_dg_fail"]:
        w.append("Strong heterodimer between primers (\u0394G = %s kcal/mol) \u2014 risk of primer-dimer or base skipping" % het)
    elif het < crit["dimer_dg_warn"]:
        w.append("Moderate heterodimer between primers (\u0394G = %s kcal/mol)" % het)
    return {
        "forward": fwd, "reverse": rev, "start_used": s, "end_used": e, "insert_split": sp, "split_position": sp, "insert_length": len(ins),
        "split_gc_score": round(cl._score_split(ins, sp), 2) if ins else 0.0, "product_length": L - (e - s) + len(ins),
        "search_stats": {"junction_pairs": 1, "split_points": 1, "candidates_generated": len(cands), "pairs_scored": 1, "pinned": side}, "warnings": w, "heterodimer_dg": het, "pareto_pairs": [],
        "pinned": side, "fixed_created": created,
    }


@router.post("/cloning/design-kld-fixed")
def kld_fixed_endpoint(body: FixedKLDRequest):
    return design_kld_fixed(body.template_seq, body.insert_seq, body.start_pos, body.end_pos, body.fixed_side, body.fixed_primer,
                            body.annealing_tm_target or 62.0, body.max_primer_length or 60, body.mg_conc, body.criteria)
