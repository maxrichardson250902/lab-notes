"""Gibson: check a design by RUNNING it, and keep designs between sessions.

POST   /api/cloning/gibson-check          run the designed primers on the templates (in-silico PCR), assemble the products with the app's own
                                          Gibson simulator and compare the result with the design. Nothing is stored.
GET    /api/cloning/gibson-designs         list saved designs
GET    /api/cloning/gibson-designs/{id}    one saved design (the page rebuilds its state from `data`)
POST   /api/cloning/gibson-designs         save (id given = update)
DELETE /api/cloning/gibson-designs/{id}
"""
import json
import re
import time
from typing import List, Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from core.database import get_db

router = APIRouter(prefix="/api", tags=["gibson_tools"])
MAX_BYTES = 3_000_000


def _cl():
    from features.cloning import router as cl
    return cl


def _clean(s):
    return re.sub(r"\s+", "", s or "").upper()


class CheckFragment(BaseModel):
    name: str
    kind: str = "pcr"                      # "pcr": template + the two primers;  "seq": use the sequence as it is (a gBlock)
    template_seq: Optional[str] = None
    template_circular: Optional[bool] = False
    fwd: Optional[str] = None
    rev: Optional[str] = None
    seq: Optional[str] = None


class CheckBody(BaseModel):
    fragments: List[CheckFragment]
    expected_seq: Optional[str] = None
    circular: Optional[bool] = True
    min_overlap: Optional[int] = 15


def _same_circle(a, b, rc):
    a, b = a.upper(), b.upper()
    return len(a) == len(b) and (b in a + a or rc(b) in a + a)


def run_check(fragments, expected_seq=None, circular=True, min_overlap=15):
    cl = _cl()
    rc = cl._reverse_complement
    frs, info, notes = [], [], []
    for f in fragments:
        if f.kind == "seq":
            s = _clean(f.seq)
            if not s:
                return {"ok": False, "stage": "input", "fragment": f.name, "error": "No sequence for %s" % f.name, "fragments": info}
            frs.append({"name": f.name, "seq": s, "annotations": []})
            info.append({"name": f.name, "method": "used as given (gBlock)", "length": len(s)})
            continue
        try:
            r = cl.in_silico_pcr(_clean(f.template_seq), (f.fwd or "").strip(), (f.rev or "").strip(), bool(f.template_circular), 2)
        except HTTPException as e:
            return {"ok": False, "stage": "pcr", "fragment": f.name, "error": "PCR of %s failed: %s" % (f.name, e.detail), "fragments": info}
        p = r["primary"]
        n = len(r.get("products") or [])
        if n > 1:
            notes.append("The primers for %s can make %d different products (they bind in more than one place); the best one was used." % (f.name, n))
        seq = p["product_seq"].upper()
        frs.append({"name": f.name, "seq": seq, "annotations": []})
        info.append({"name": f.name, "method": "PCR", "length": len(seq), "amplicon_length": p.get("amplicon_length"),
                     "fwd_tail_len": p.get("fwd_tail_len"), "rev_tail_len": p.get("rev_tail_len"), "mismatches": p.get("total_mismatches", 0)})
    try:
        asm = cl.run_gibson_assembly(frs, bool(circular), int(min_overlap or 15), 60, 90.0)
    except HTTPException as e:
        return {"ok": False, "stage": "assembly", "error": "The fragments do not assemble: %s" % e.detail, "fragments": info, "notes": notes}
    prod = (asm.get("product_seq") or "").upper()
    out = {"ok": True, "stage": "done", "product_length": len(prod), "fragments": info, "notes": notes, "assembly_warnings": asm.get("warnings") or []}
    jn = []
    for j in asm.get("junctions") or []:
        jn.append({k: v for k, v in j.items() if isinstance(v, (int, float, bool)) or (isinstance(v, str) and len(v) < 80)})
    out["junctions"] = jn
    missing = [j.get("name") or "a junction" for j in jn if j.get("found") is False]
    if missing:
        out["missing_overlaps"] = missing
    if expected_seq:
        exp = _clean(expected_seq)
        out["expected_length"] = len(exp)
        out["matches_design"] = bool(circular and _same_circle(prod, exp, rc)) if circular else prod == exp
        if not out["matches_design"]:
            out["difference"] = ("No overlap was found at %s, so these fragments would not join." % ", ".join(missing)) if missing else (("The assembled product is %d bp but the design is %d bp." % (len(prod), len(exp))) if len(prod) != len(exp) else "The assembled product has the same length as the design but a different sequence.")
    return out


@router.post("/cloning/gibson-check")
def gibson_check(body: CheckBody):
    if len(body.fragments) < 2:
        raise HTTPException(400, "Need at least two fragments to assemble")
    return run_check(body.fragments, body.expected_seq, body.circular, body.min_overlap)


# ---- saved designs ----------------------------------------------------------------------------------------------------------------
def _init(conn):
    conn.execute("CREATE TABLE IF NOT EXISTS gibson_designs (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, data TEXT NOT NULL, created TEXT, updated TEXT)")


class DesignBody(BaseModel):
    id: Optional[int] = None
    name: str
    data: dict


def _summary(d):
    try:
        v = (d.get("vector") or {}).get("name") or ""
        ins = [f.get("name") for f in d.get("fragments") or []]
        bins = sum(len(b.get("fragments") or []) for b in d.get("bins") or []) if d.get("useBins") else 0
        res = d.get("result") or {}
        return {"vector": v, "inserts": ins[:6], "bin_options": bins, "product_length": res.get("product_length"), "has_result": bool(res)}
    except Exception:
        return {}


@router.get("/cloning/gibson-designs")
def list_designs():
    with get_db() as conn:
        _init(conn)
        rows = conn.execute("SELECT id, name, data, created, updated FROM gibson_designs ORDER BY updated DESC").fetchall()
    out = []
    for r in rows:
        try:
            s = _summary(json.loads(r["data"]))
        except Exception:
            s = {}
        out.append({"id": r["id"], "name": r["name"], "created": r["created"], "updated": r["updated"], "summary": s})
    return {"designs": out}


@router.get("/cloning/gibson-designs/{design_id}")
def get_design(design_id: int):
    with get_db() as conn:
        _init(conn)
        r = conn.execute("SELECT id, name, data, updated FROM gibson_designs WHERE id=?", (design_id,)).fetchone()
    if not r:
        raise HTTPException(404, "No such saved design")
    return {"id": r["id"], "name": r["name"], "updated": r["updated"], "data": json.loads(r["data"])}


@router.post("/cloning/gibson-designs")
def save_design(body: DesignBody):
    name = (body.name or "").strip()
    if not name:
        raise HTTPException(400, "Give the design a name")
    raw = json.dumps(body.data)
    if len(raw) > MAX_BYTES:
        raise HTTPException(413, "That design is too large to save (%d MB)" % (len(raw) // 1_000_000))
    now = time.strftime("%Y-%m-%d %H:%M:%S")
    with get_db() as conn:
        _init(conn)
        if body.id:
            cur = conn.execute("UPDATE gibson_designs SET name=?, data=?, updated=? WHERE id=?", (name, raw, now, body.id))
            if cur.rowcount == 0:
                raise HTTPException(404, "No such saved design")
            did = body.id
        else:
            cur = conn.execute("INSERT INTO gibson_designs (name, data, created, updated) VALUES (?,?,?,?)", (name, raw, now, now))
            did = cur.lastrowid
        conn.commit()
    return {"id": did, "name": name, "updated": now}


@router.delete("/cloning/gibson-designs/{design_id}")
def delete_design(design_id: int):
    with get_db() as conn:
        _init(conn)
        conn.execute("DELETE FROM gibson_designs WHERE id=?", (design_id,))
        conn.commit()
    return {"deleted": design_id}
