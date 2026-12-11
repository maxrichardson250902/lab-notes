"""Bulk Tm for primers (DNA manager).

The Primers table has a Tm column, but until now only the Tm Calculator page filled it in (when you calculated a named pair and it wrote the numbers back). This route calculates and stores Tm for
any set of primers with the SAME engine as the Tm Calculator (features/tm_calc) and the pending editor's read-out (features/assembly_log), on the polymerase you choose:
* a primer written with a lower-case tail (the lab's convention for an overhang that does not bind) is worked out on its upper-case, binding part only;
* anything shorter than 8 nt, or with ambiguity codes, is skipped and says why;
* the polymerase is stored beside the number exactly as the Tm Calculator stores it ("Q5 High-Fidelity (NEB)"), so the table's tooltip reads the same.
set-tm puts old values back (used by Undo)."""
import re
from typing import List, Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from core.database import get_db

router = APIRouter(prefix="/api", tags=["dna_tm"])


def _binding(seq):
    """(the part that binds, upper case with U as T, the length of the tail that does not). A lower-case start of at least... a tail needs an upper-case end of 8 nt or more."""
    s = re.sub(r"[^A-Za-z]", "", seq or "")
    m = re.search(r"[A-Z]+$", s)
    if m and re.search(r"[a-z]", s) and len(m.group(0)) >= 8:
        return m.group(0).upper().replace("U", "T"), len(s) - len(m.group(0))
    return s.upper().replace("U", "T"), 0


def _tm(seq, key):
    import inspect
    from features.tm_calc import router as t
    p = t.POLYMERASES[key]
    extra = (p.get("tm_model"), p.get("na_eq_mm")) if "model" in inspect.signature(t._calc_nn_tm).parameters else ()
    return t._calc_nn_tm(seq, p["monovalent_mm"], p["mg_mm"], p["dntp_mm"], p.get("default_primer_nm", 250.0), *extra)


def _folds(seq):
    """Hairpin and homodimer Tm of the whole primer (primer3, as the pending editor does), or (None, None)."""
    try:
        import primer3
        up = re.sub(r"[^A-Za-z]", "", seq or "").upper().replace("U", "T")
        h = primer3.calc_hairpin(up, mv_conc=50, dv_conc=1.5, dntp_conc=0, dna_conc=250)
        d = primer3.calc_homodimer(up, mv_conc=50, dv_conc=1.5, dntp_conc=0, dna_conc=250)
        return (round(h.tm, 1) if h.structure_found else None), (round(d.tm, 1) if d.structure_found else None)
    except Exception:
        return None, None


def _columns(conn):
    have = {r["name"] for r in conn.execute("PRAGMA table_info(primers)").fetchall()}
    for col, typ in (("tm", "REAL"), ("tm_polymerase", "TEXT")):
        if col not in have:
            conn.execute("ALTER TABLE primers ADD COLUMN %s %s" % (col, typ))


class CalcBody(BaseModel):
    ids: List[int]
    polymerase: str = "q5"


@router.post("/dna/calc-tm")
def calc_tm(body: CalcBody):
    from features.tm_calc import router as t
    if body.polymerase not in t.POLYMERASES:
        raise HTTPException(400, "Unknown polymerase: %s" % body.polymerase)
    if not body.ids or len(body.ids) > 5000:
        raise HTTPException(400, "Nothing to calculate (or too many at once)")
    poly = t.POLYMERASES[body.polymerase]
    label = "%s (%s)" % (poly["name"], poly["vendor"])
    out, done, skipped = [], 0, 0
    with get_db() as conn:
        _columns(conn)
        for pid in body.ids:
            r = conn.execute("SELECT id, name, sequence, tm, tm_polymerase FROM primers WHERE id=?", (pid,)).fetchone()
            if not r:
                continue
            bind, tail = _binding(r["sequence"])
            item = {"id": r["id"], "name": r["name"], "old_tm": r["tm"], "old_polymerase": r["tm_polymerase"], "tm": None, "polymerase": None, "length": len(re.sub(r"[^A-Za-z]", "", r["sequence"] or "")),
                    "binding_length": len(bind), "tail_length": tail, "hairpin_tm": None, "homodimer_tm": None, "skipped": ""}
            if not bind:
                item["skipped"] = "no sequence"
            elif re.search(r"[^ACGT]", bind):
                item["skipped"] = "has ambiguity codes"
            elif len(bind) < 8:
                item["skipped"] = "binding part shorter than 8 nt"
            if item["skipped"]:
                skipped += 1
            else:
                item["tm"] = round(_tm(bind, body.polymerase), 1)
                item["polymerase"] = label
                item["hairpin_tm"], item["homodimer_tm"] = _folds(r["sequence"])
                conn.execute("UPDATE primers SET tm=?, tm_polymerase=? WHERE id=?", (item["tm"], label, r["id"]))
                done += 1
            out.append(item)
        conn.commit()
    return {"ok": True, "updated": done, "skipped": skipped, "polymerase": label, "results": out}


class SetItem(BaseModel):
    id: int
    tm: Optional[float] = None
    tm_polymerase: Optional[str] = None


class SetBody(BaseModel):
    items: List[SetItem]


@router.post("/dna/set-tm")
def set_tm(body: SetBody):
    """Put stored Tm values back (Undo of a bulk calculation). null clears."""
    if not body.items or len(body.items) > 5000:
        raise HTTPException(400, "Nothing to set (or too many at once)")
    with get_db() as conn:
        _columns(conn)
        for it in body.items:
            conn.execute("UPDATE primers SET tm=?, tm_polymerase=? WHERE id=?", (it.tm, it.tm_polymerase, it.id))
        conn.commit()
    return {"ok": True, "updated": len(body.items)}
