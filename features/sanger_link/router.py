"""Sanger runs <-> DNA entries (sanger-link v1).

A Sanger batch already records which DNA listing it was aligned against (sanger_batches.ref_table / ref_id, written when the alignment is run). This module
(1) reports which listings have a run that WORKED (the DNA manager's tick and its "Sanger verified" filter),
(2) lists the runs with their clones (pairs) so a run can be linked to a listing, or moved, from either side, one at a time or in a batch (older runs whose reference was
    never recorded, or whose names changed since),
(3) makes "the sequence as it came back": the listing's sequence with the counted differences of the clone that worked applied, saved as a NEW listing (the same code as
    "Update the reference": features.sanger_pairs.router.update_reference) so every Cloning feature works on it, and remembered so asking again opens the same listing.
Nothing here changes an existing listing's sequence. Linking only sets ref_table / ref_id on the run (that is also what "Update the reference" reads).

GET  /api/sanger-link/status                      {items: {"plasmids:12": {batches, worked, last_worked, worked_batches:[...]}}, unlinked: n}
GET  /api/sanger-link/runs                        every run with its clones and the listing it is linked to
GET  /api/sanger-link/batch/{bid}                 {linked: {table, id, name} | null}
PUT  /api/sanger-link/batch/{bid}                 {table, id, worked?, clone?}    table "" unlinks
POST /api/sanger-link/batches                     {links: [{batch_id, table, id}]}
POST /api/sanger-link/as-sequenced/{bid}          {clone?, dry_run?}
"""
import hashlib
from datetime import date, datetime
from typing import List, Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from core.database import get_db, register_table
from features.sanger_pairs import router as sp

router = APIRouter(prefix="/api", tags=["sanger_link"])

TABLES = ("plasmids", "gblocks", "kit_parts", "parts")
TYPE_OF = {"plasmids": "plasmid", "gblocks": "gblock", "kit_parts": "kitpart", "parts": "part"}
TABLE_OF = {"plasmid": "plasmids", "gblock": "gblocks", "kitpart": "kit_parts", "kit_part": "kit_parts", "part": "parts",
            "plasmids": "plasmids", "gblocks": "gblocks", "kit_parts": "kit_parts", "parts": "parts"}

register_table("sanger_derived", """CREATE TABLE IF NOT EXISTS sanger_derived (
    batch_id TEXT NOT NULL, clone TEXT NOT NULL DEFAULT '', sig TEXT NOT NULL, ftype TEXT NOT NULL, fid INTEGER NOT NULL, created TEXT NOT NULL,
    PRIMARY KEY (batch_id, clone, sig))""")


def _table(v) -> str:
    t = TABLE_OF.get(str(v or "").strip().lower())
    if not t:
        raise HTTPException(400, "A run can be linked to a plasmid, gBlock, part or kit part (not a primer)")
    return t


def _entry(conn, table: str, eid):
    try:
        row = conn.execute("SELECT id, name FROM %s WHERE id=?" % table, (int(eid),)).fetchone()
    except (TypeError, ValueError):
        row = None
    if not row:
        raise HTTPException(404, "That DNA entry no longer exists")
    return {"table": table, "id": int(row["id"]), "name": row["name"]}


def _name_of(conn, table, rid):
    if table not in TABLES or not rid:
        return None
    try:
        row = conn.execute("SELECT name FROM %s WHERE id=?" % table, (int(rid),)).fetchone()
    except (TypeError, ValueError):
        return None
    return row["name"] if row else None


@router.get("/sanger-link/status")
def status():
    with get_db() as conn:
        sp._ensure(conn)
        items: dict = {}
        for r in conn.execute("SELECT batch_id, ref_table, ref_id, worked, worked_clone, worked_at, created FROM sanger_batches "
                              "WHERE ref_table IN (%s) AND ref_id IS NOT NULL AND ref_id != ''" % ",".join("'%s'" % t for t in TABLES)).fetchall():
            k = "%s:%s" % (r["ref_table"], r["ref_id"])
            it = items.setdefault(k, {"batches": 0, "worked": 0, "last_worked": "", "worked_batches": []})
            it["batches"] += 1
            if r["worked"]:
                it["worked"] += 1
                it["worked_batches"].append({"batch_id": r["batch_id"], "clone": r["worked_clone"] or "", "worked_at": r["worked_at"] or "", "created": r["created"] or ""})
                it["last_worked"] = max(it["last_worked"], r["worked_at"] or r["created"] or "")
        for it in items.values():
            it["worked_batches"].sort(key=lambda b: b["worked_at"] or b["created"], reverse=True)
        total = {r[0] for r in conn.execute("SELECT DISTINCT batch_id FROM sanger_alignments WHERE batch_id IS NOT NULL AND batch_id != ''").fetchall()}
        linked = {r[0] for r in conn.execute("SELECT batch_id FROM sanger_batches WHERE ref_table IN (%s) AND ref_id IS NOT NULL AND ref_id != ''" % ",".join("'%s'" % t for t in TABLES)).fetchall()}
    return {"items": items, "unlinked": len(total - linked)}


@router.get("/sanger-link/runs")
def runs():
    out = []
    with get_db() as conn:
        sp._ensure(conn)
        for r in conn.execute("SELECT DISTINCT batch_id FROM sanger_alignments WHERE batch_id IS NOT NULL AND batch_id != ''").fetchall():
            bid = r["batch_id"]
            try:
                s = sp.summarize(conn, bid)
            except Exception:
                s = None
            if not s:
                continue
            b = conn.execute("SELECT ref_table, ref_id FROM sanger_batches WHERE batch_id=?", (bid,)).fetchone()
            tbl, rid = (b["ref_table"], b["ref_id"]) if b else ("", "")
            nm = _name_of(conn, tbl, rid)
            clones = [{"name": c["name"], "paired": c["paired"], "best_identity": c["best_identity"], "counted": c["counted"], "not_counted": c["not_counted"],
                       "reads": [x["name"] for x in c["reads"]]} for c in s["clones"]]
            out.append({"batch_id": bid, "created": s.get("created") or "", "ref_name": s.get("ref_name") or "", "reads": s["reads"], "worked": s["worked"], "worked_clone": s["worked_clone"],
                        "worked_at": s["worked_at"], "best_identity": s["best_identity"], "clones": clones,
                        "linked": ({"table": tbl, "id": int(rid), "name": nm, "type": TYPE_OF[tbl]} if nm else None)})
    out.sort(key=lambda x: x["created"], reverse=True)
    return {"items": out}


@router.get("/sanger-link/batch/{bid}")
def batch_link(bid: str):
    with get_db() as conn:
        sp._ensure(conn)
        b = conn.execute("SELECT ref_table, ref_id FROM sanger_batches WHERE batch_id=?", (bid,)).fetchone()
        nm = _name_of(conn, b["ref_table"], b["ref_id"]) if b else None
    return {"linked": ({"table": b["ref_table"], "id": int(b["ref_id"]), "name": nm, "type": TYPE_OF[b["ref_table"]]} if nm else None)}


def _set_link(conn, bid, table, eid):
    if not conn.execute("SELECT 1 FROM sanger_alignments WHERE batch_id=? LIMIT 1", (bid,)).fetchone():
        raise HTTPException(404, "That run was not found")
    if not conn.execute("SELECT 1 FROM sanger_batches WHERE batch_id=?", (bid,)).fetchone():
        conn.execute("INSERT INTO sanger_batches (batch_id, ref_sequence, ref_name, created) VALUES (?,?,?,?)", (bid, "", "", datetime.utcnow().isoformat()))
    if table == "":
        conn.execute("UPDATE sanger_batches SET ref_table='', ref_id='' WHERE batch_id=?", (bid,))
        return None
    e = _entry(conn, _table(table), eid)
    conn.execute("UPDATE sanger_batches SET ref_table=?, ref_id=? WHERE batch_id=?", (e["table"], str(e["id"]), bid))
    return e


class LinkBody(BaseModel):
    table: Optional[str] = ""
    id: Optional[int] = None
    worked: Optional[bool] = None
    clone: Optional[str] = ""


@router.put("/sanger-link/batch/{bid}")
def link_batch(bid: str, body: LinkBody):
    with get_db() as conn:
        sp._ensure(conn)
        e = _set_link(conn, bid, (body.table or ""), body.id)
        conn.commit()
    if body.worked is not None and e:
        sp.set_worked(bid, sp.WorkedBody(worked=bool(body.worked), clone=body.clone or ""))
    return {"batch_id": bid, "linked": e, "worked": body.worked}


class OneLink(BaseModel):
    batch_id: str
    table: str
    id: int


class ManyBody(BaseModel):
    links: List[OneLink]


@router.post("/sanger-link/batches")
def link_many(body: ManyBody):
    done, failed = 0, []
    with get_db() as conn:
        sp._ensure(conn)
        for l in body.links:
            try:
                _set_link(conn, l.batch_id, l.table, l.id); done += 1
            except HTTPException as e:
                failed.append({"batch_id": l.batch_id, "error": e.detail})
        conn.commit()
    return {"linked": done, "failed": failed}


class SeqBody(BaseModel):
    clone: Optional[str] = ""
    dry_run: Optional[bool] = False


@router.post("/sanger-link/as-sequenced/{bid}")
def as_sequenced(bid: str, body: SeqBody):
    with get_db() as conn:
        sp._ensure(conn)
        sm = sp.summarize(conn, bid)
        if not sm:
            raise HTTPException(404, "That run was not found")
        b = conn.execute("SELECT * FROM sanger_batches WHERE batch_id=?", (bid,)).fetchone()
        b = dict(b) if b else {}
        want = (body.clone or sm.get("worked_clone") or "").strip()
        clone = next((c for c in sm["clones"] if c["name"] == want), None) if want else (sm["clones"][0] if len(sm["clones"]) == 1 else None)
        if clone is None:
            raise HTTPException(400, "Say which clone worked (mark the run as worked and pick the clone) so its differences are the ones used")
        src = sp._source_entry(conn, b)
        if not src:
            raise HTTPException(400, "Link this run to the DNA entry it was aligned against first")
        table, rid, row = src
        keys = [m["key"] for m in clone["mutations"] if m["status"] != "discounted"]
        ftype = TYPE_OF[table]
        if not keys:
            return {"identical": True, "type": ftype, "id": rid, "name": row.get("name"), "clone": clone["name"], "changes": [], "created": False}
        sig = hashlib.sha1("|".join(sorted(keys)).encode()).hexdigest()[:12]
        ex = conn.execute("SELECT ftype, fid FROM sanger_derived WHERE batch_id=? AND clone=? AND sig=?", (bid, clone["name"], sig)).fetchone()
        if ex:
            nm = _name_of(conn, {v: k for k, v in TYPE_OF.items()}[ex["ftype"]], ex["fid"])
            if nm:
                return {"identical": False, "type": ex["ftype"], "id": int(ex["fid"]), "name": nm, "clone": clone["name"], "created": False, "exists": True, "changes": []}
            conn.execute("DELETE FROM sanger_derived WHERE batch_id=? AND clone=? AND sig=?", (bid, clone["name"], sig)); conn.commit()   # the listing was deleted: make it again
        base = "%s (sequenced %s)" % (sm["ref_name"] or row.get("name"), date.today().isoformat()); name, n = base, 2
        while sp._taken(conn, ftype, name):
            name = "%s %d" % (base, n); n += 1
        changes = [{"kind": m["kind"], "pos": m["pos"], "ref": m["ref"], "alt": m["alt"]} for m in clone["mutations"] if m["status"] != "discounted"]
        project = row.get("project") or ""
    if body.dry_run:
        return {"identical": False, "dry_run": True, "name": name, "clone": clone["name"], "changes": changes, "created": False}
    out = sp.update_reference(bid, sp.UpdBody(keys=keys, name=name, project=project, save_as=ftype, mark=True,
                                              use_text="Sequenced version of %s: %d counted difference(s) from Sanger clone %s applied (%s)" % (sm["ref_name"], len(keys), clone["name"], date.today().isoformat())))
    with get_db() as conn:
        conn.execute("INSERT OR REPLACE INTO sanger_derived (batch_id, clone, sig, ftype, fid, created) VALUES (?,?,?,?,?,?)",
                     (bid, clone["name"], sig, out["type"], int(out["id"]), datetime.utcnow().isoformat())); conn.commit()
    return {"identical": False, "type": out["type"], "id": int(out["id"]), "name": out["name"], "clone": clone["name"], "created": True, "changes": changes}
