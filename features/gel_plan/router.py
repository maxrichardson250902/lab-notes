"""Gel planner: what a lane should show (gel-plan v1).

POST /api/gel-plan/expected works out the band sizes for one lane from a DNA manager entry, so the planner (static/features/gel_plan.js) does not
ask the person to type them. It does not do the sequence maths itself: it calls the digest simulator and the in-silico PCR that Cloning already uses
(features.cloning.router.simulate_digest / in_silico_pcr), so a lane agrees with what the Digest and PCR tabs would show.

Modes
  asis    the entry as it is (a circular plasmid shows its length; it runs faster than a linear fragment of that size, which is said in the note)
  digest  restriction digest with 1-3 enzymes (the simulator's limit); a circular entry is cut as a circle, a linear one as a line
  pcr     product of the two primers on the entry as template (primers are DNA manager primers, by id)
The answer never raises for a problem with the lane (no sequence, enzyme not known, primers do not bind): it returns {"ok": false, "error": "..."} so one bad lane does not stop the rest.
"""
from typing import Optional, List

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from core.database import get_db
from features.cloning import router as _cl

router = APIRouter(prefix="/api", tags=["gel_plan"])

_KINDS = ("plasmid", "gblock", "part", "kitpart", "primer")


class LaneSpec(BaseModel):
    dna_kind: Optional[str] = None
    dna_id: Optional[int] = None
    mode: Optional[str] = "asis"            # asis | digest | pcr
    enzymes: Optional[List[str]] = None
    fwd_id: Optional[int] = None            # primer ids from the DNA manager (pcr)
    rev_id: Optional[int] = None


def _fix_primer(seq: str) -> str:
    """The PCR simulator reads a leading run of lower case as a 5' tail. A primer stored all in lower case has no tail, so make it upper case."""
    s = "".join((seq or "").split())
    return s.upper() if s and s == s.lower() else s


def _primer(pid: int) -> dict:
    with get_db() as conn:
        row = conn.execute("SELECT name, sequence FROM primers WHERE id=?", (pid,)).fetchone()
    if not row:
        raise ValueError("Primer %s is not in the DNA manager" % pid)
    seq = _fix_primer(row["sequence"] or "")
    if not seq:
        raise ValueError("Primer %s has no sequence" % (row["name"] or pid))
    return {"name": row["name"] or ("primer_%s" % pid), "seq": seq}


def _entry(kind: str, eid: int) -> dict:
    if kind not in _KINDS:
        raise ValueError("Pick a DNA entry first")
    if kind == "primer":
        p = _primer(eid)
        return {"name": p["name"], "seq": p["seq"].upper(), "circular": False}
    try:
        d = _cl.parse_sequence(kind, eid)
    except HTTPException as e:
        raise ValueError(str(e.detail))
    seq = "".join(str(d.get("seq") or d.get("sequence") or "").upper().split())
    if not seq:
        raise ValueError("That entry has no sequence")
    return {"name": d.get("name") or ("%s_%s" % (kind, eid)), "seq": seq,
            "circular": str(d.get("topology") or "").lower().startswith("circ")}


def _unique_desc(sizes):
    return sorted([int(s) for s in sizes if int(s) > 0], reverse=True)


def _text(sizes):
    """The text for the Expected column: largest first, no thousands separators (the gel page reads the first number in the text)."""
    return (", ".join(str(s) for s in sizes) + " bp") if sizes else ""


@router.post("/gel-plan/expected")
def gel_plan_expected(spec: LaneSpec):
    try:
        mode = (spec.mode or "asis").lower()
        if mode not in ("asis", "digest", "pcr"):
            raise ValueError("Unknown treatment: %s" % mode)
        if not spec.dna_kind or not spec.dna_id:
            raise ValueError("Pick a DNA entry first")
        e = _entry(spec.dna_kind, spec.dna_id)
        note = []
        if mode == "asis":
            sizes = [len(e["seq"])]
            if e["circular"]:
                note.append("Circular and uncut: it runs faster than a linear fragment of the same length, and as several forms if it is not all supercoiled.")
        elif mode == "digest":
            names = [x.strip() for x in (spec.enzymes or []) if x and x.strip()]
            if not names:
                raise ValueError("Name at least one enzyme")
            try:
                d = _cl.simulate_digest(e["seq"], names, circular=e["circular"])
            except HTTPException as ex:
                raise ValueError(str(ex.detail))
            sizes = [f["size"] for f in d["fragments"]]
            asked = {n.lower() for n in names}
            known = {str(x["name"]).lower() for x in d["enzymes"]}
            if asked - known:
                note.append("Not recognised, left out: " + ", ".join(sorted(asked - known)))
            for x in d["enzymes"]:
                if x["cuts"] == 0:
                    note.append("%s does not cut it" % x["name"])
            if d["num_cuts"] == 0:
                note.append("No cuts: the entry is shown whole" + (" (a circle)." if e["circular"] else "."))
        else:
            if not spec.fwd_id or not spec.rev_id:
                raise ValueError("Pick the forward and the reverse primer")
            f, r = _primer(spec.fwd_id), _primer(spec.rev_id)
            try:
                res = _cl.in_silico_pcr(template_seq=e["seq"], primer1=f["seq"], primer2=r["seq"], circular=e["circular"],
                                        template_name=e["name"], primer1_name=f["name"], primer2_name=r["name"])
            except HTTPException as ex:
                raise ValueError(str(ex.detail))
            sizes = [res["primary"]["product_length"]]
            for o in res.get("off_targets") or []:
                sizes.append(o["product_length"])
            if res.get("off_targets"):
                note.append("%d other possible product(s) are included in the sizes." % len(res["off_targets"]))
            for w in res.get("warnings") or []:
                note.append(str(w))
        sizes = _unique_desc(sizes)
        return {"ok": True, "name": e["name"], "length": len(e["seq"]), "circular": e["circular"], "mode": mode,
                "sizes": sizes, "text": _text(sizes), "note": note}
    except ValueError as ex:
        return {"ok": False, "error": str(ex)}
    except Exception as ex:                                             # never let one lane break the planner
        return {"ok": False, "error": "Could not work it out: %s" % ex}
