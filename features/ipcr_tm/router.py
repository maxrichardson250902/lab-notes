"""iPCR with the polymerase's own Tm (ipcr-tm v1).

The iPCR panel used to show Tm from the cloning designers' function (BioPython nearest-neighbour with its default salt), which reads about 10 C lower than the Tm Calculator's
Q5 for the same primer.  POST /api/dna/ipcr takes the same body as /api/cloning/in-silico-pcr plus `polymerase` (default q5), runs the same simulation
(primer_binding.ipcr.in_silico_pcr_v2) and then replaces the Tm values of the primary product with the Tm Calculator's engine run on the part of each primer that ANNEALS (the tail is left out),
for the polymerase chosen.  It also reports the annealing temperature by that polymerase's rule (Q5: lower Tm + 1 C, at most 72 C) in result["tm"].  Everything else in the result is unchanged,
so the existing iPCR screen draws it as before.  The designers' own Tm scale is NOT touched.
"""
import re
from typing import List, Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

router = APIRouter(prefix="/api", tags=["ipcr_tm"])


class IpcrBody(BaseModel):
    template_seq: str
    primer1: str
    primer2: str
    circular: Optional[bool] = True
    max_mismatches: Optional[int] = 2
    annotations: Optional[List[dict]] = None
    template_name: Optional[str] = "template"
    primer1_name: Optional[str] = "Primer 1"
    primer2_name: Optional[str] = "Primer 2"
    polymerase: Optional[str] = "q5"


@router.post("/dna/ipcr")
def ipcr_with_polymerase_tm(body: IpcrBody):
    from features.tm_calc import router as t
    from features.primer_binding import ipcr
    from features.dna_pairs import router as pr
    key = body.polymerase or "q5"
    if key not in t.POLYMERASES:
        raise HTTPException(400, "Unknown polymerase: %s" % key)
    poly = t.POLYMERASES[key]
    n1, n2 = body.primer1_name or "Primer 1", body.primer2_name or "Primer 2"
    if n1 == n2:                                  # the two have to be told apart to know which one is the forward primer
        n1, n2 = n1 + " (1)", n2 + " (2)"
    res = ipcr.in_silico_pcr_v2(body.template_seq, body.primer1, body.primer2, circular=body.circular if body.circular is not None else True,
                                max_mismatches=body.max_mismatches or 2, annotations=body.annotations or [], template_name=body.template_name or "template",
                                primer1_name=n1, primer2_name=n2)
    p = res["primary"]
    s1, s2 = re.sub(r"[^A-Za-z]", "", body.primer1), re.sub(r"[^A-Za-z]", "", body.primer2)
    f_seq, r_seq = (s1, s2) if p["fwd_primer"] == n1 else (s2, s1)
    tm_f = pr._tm_of(f_seq[p["fwd_tail_len"]:].upper(), key)
    tm_r = pr._tm_of(r_seq[p["rev_tail_len"]:].upper(), key)
    info = {"polymerase": key, "name": poly["name"], "ta": None, "scale": "Tm Calculator (%s)" % poly["name"]}
    if tm_f is not None and tm_r is not None:
        p["fwd_tm"], p["rev_tm"], p["tm_diff"] = tm_f, tm_r, round(abs(tm_f - tm_r), 1)
        info["ta"] = t._calc_ta(tm_f, tm_r, poly["ta_method"])
        res["warnings"] = [w for w in (res.get("warnings") or []) if not w.startswith("Tm difference between primers")]
        if p["tm_diff"] > 3:
            res["warnings"].insert(0, "Tm difference between primers is %s\u00b0C" % p["tm_diff"])
    else:
        info["note"] = "The Tm Calculator's engine could not be used (ambiguity codes, or a binding part under 8 nt): the designers' Tm is shown instead"
    res["tm"] = info
    return res
