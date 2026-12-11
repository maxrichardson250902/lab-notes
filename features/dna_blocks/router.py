"""Projects by the hundred: which project a block of numbers belongs to (MR1-99, MR100-199, ...), set per prefix.

Some labs organise entries by number: pMR1-99 is one project, pMR100-199 another, and so on. This keeps that scheme in the database so the DNA manager can
show it, fill it in, and keep it true when entries are renumbered:

* config (table, prefix, block size, on / off) and, per block, the project that block stands for. Block n of size 100 holds the numbers n*100 .. n*100+99.
* "apply" writes the block's project into the entries of that prefix (only the empty ones, or all of them) and tells you exactly what changed, so it can be undone.
* when an entry is renumbered (dragged to a new place) into another block, its project follows, but only if it had no project or its project was the one its
  old block stood for. A project somebody typed in by hand is never overwritten.
"""
from typing import List, Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from core.database import get_db, register_table
from features.dna_order.router import TABLES, numbered

router = APIRouter(prefix="/api", tags=["dna_blocks"])

register_table("dna_block_cfg", """CREATE TABLE IF NOT EXISTS dna_block_cfg (
    tbl TEXT NOT NULL, prefix TEXT NOT NULL, size INTEGER NOT NULL DEFAULT 100, enabled INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (tbl, prefix))""")
register_table("dna_block_proj", """CREATE TABLE IF NOT EXISTS dna_block_proj (
    tbl TEXT NOT NULL, prefix TEXT NOT NULL, block INTEGER NOT NULL, project TEXT NOT NULL,
    PRIMARY KEY (tbl, prefix, block))""")


def _tbl(name):
    t = TABLES.get(name)
    if not t:
        raise HTTPException(400, "tbl must be one of %s" % list(TABLES))
    return t


def _cfg(conn, tbl, prefix):
    r = conn.execute("SELECT size, enabled FROM dna_block_cfg WHERE tbl=? AND prefix=?", (tbl, prefix)).fetchone()
    return (r["size"], bool(r["enabled"])) if r else None


def _projects(conn, tbl, prefix):
    return {r["block"]: r["project"] for r in conn.execute("SELECT block, project FROM dna_block_proj WHERE tbl=? AND prefix=?", (tbl, prefix)).fetchall()}


def adjust_projects(conn, table, prefix, changes, project_by_id):
    """Add old_project / new_project to each rename in `changes` (see the module note). Nothing is written here."""
    cfg = _cfg(conn, table, prefix)
    pm = _projects(conn, table, prefix) if cfg and cfg[1] else {}
    size = cfg[0] if cfg else 100
    for c in changes:
        cur = project_by_id.get(c["id"], "") or ""
        o, n = numbered(c["old_name"]), numbered(c["new_name"])
        new = cur
        if pm and o and n:
            old_map, new_map = pm.get(o[1] // size, ""), pm.get(n[1] // size, "")
            if new_map and cur in ("", old_map):
                new = new_map
        c["old_project"], c["new_project"] = cur, new
    return changes


@router.get("/dna/blocks")
def get_blocks():
    with get_db() as conn:
        cfg = [dict(r) for r in conn.execute("SELECT tbl, prefix, size, enabled FROM dna_block_cfg ORDER BY tbl, prefix").fetchall()]
        proj = [dict(r) for r in conn.execute("SELECT tbl, prefix, block, project FROM dna_block_proj ORDER BY tbl, prefix, block").fetchall()]
    return {"cfg": cfg, "proj": proj}


class CfgBody(BaseModel):
    tbl: str
    prefix: str
    size: int = 100
    enabled: bool = True


@router.put("/dna/blocks/config")
def put_config(body: CfgBody):
    tbl = _tbl(body.tbl)
    prefix = (body.prefix or "").strip()
    if not prefix or len(prefix) > 60:
        raise HTTPException(400, "A prefix is needed (up to 60 characters)")
    size = max(2, min(int(body.size), 100000))
    with get_db() as conn:
        conn.execute("INSERT INTO dna_block_cfg (tbl, prefix, size, enabled) VALUES (?,?,?,?) ON CONFLICT(tbl, prefix) DO UPDATE SET size=excluded.size, enabled=excluded.enabled",
                     (tbl, prefix, size, 1 if body.enabled else 0))
        conn.commit()
    return {"ok": True, "tbl": tbl, "prefix": prefix, "size": size, "enabled": bool(body.enabled)}


class ProjBody(BaseModel):
    tbl: str
    prefix: str
    block: int
    project: str = ""


@router.put("/dna/blocks/project")
def put_project(body: ProjBody):
    tbl = _tbl(body.tbl)
    prefix = (body.prefix or "").strip()
    if not prefix or body.block < 0:
        raise HTTPException(400, "A prefix and a block number are needed")
    project = (body.project or "").strip()
    if len(project) > 200:
        raise HTTPException(400, "That project name is too long")
    with get_db() as conn:
        if not _cfg(conn, tbl, prefix):
            conn.execute("INSERT INTO dna_block_cfg (tbl, prefix, size, enabled) VALUES (?,?,100,1)", (tbl, prefix))
        if project:
            conn.execute("INSERT INTO dna_block_proj (tbl, prefix, block, project) VALUES (?,?,?,?) ON CONFLICT(tbl, prefix, block) DO UPDATE SET project=excluded.project",
                         (tbl, prefix, body.block, project))
        else:
            conn.execute("DELETE FROM dna_block_proj WHERE tbl=? AND prefix=? AND block=?", (tbl, prefix, body.block))
        conn.commit()
    return {"ok": True, "block": body.block, "project": project}


class ApplyBody(BaseModel):
    tbl: str
    prefix: str
    mode: str = "empty"                 # "empty": only entries with no project; "all": every entry whose project differs
    block: Optional[int] = None         # restrict to one block
    execute: bool = False               # False = only list what would change


@router.post("/dna/blocks/apply")
def apply_blocks(body: ApplyBody):
    tbl = _tbl(body.tbl)
    if body.mode not in ("empty", "all"):
        raise HTTPException(400, "mode must be 'empty' or 'all'")
    prefix = (body.prefix or "").strip()
    with get_db() as conn:
        cfg = _cfg(conn, tbl, prefix)
        if not cfg or not cfg[1]:
            raise HTTPException(409, "Projects by the hundred are not switched on for %s" % prefix)
        size, pm = cfg[0], _projects(conn, tbl, prefix)
        changes = []
        for r in conn.execute("SELECT id, name, project FROM %s" % tbl).fetchall():
            nm = numbered(r["name"])
            if not nm or nm[0] != prefix:
                continue
            blk = nm[1] // size
            if body.block is not None and blk != body.block:
                continue
            want, cur = pm.get(blk), (r["project"] or "")
            if not want or cur == want:
                continue
            if body.mode == "empty" and cur.strip():
                continue
            changes.append({"id": r["id"], "name": r["name"], "old_project": cur, "new_project": want})
        if body.execute and changes:
            for c in changes:
                conn.execute("UPDATE %s SET project=? WHERE id=?" % tbl, (c["new_project"], c["id"]))
            conn.commit()
    return {"ok": True, "preview": not body.execute, "count": len(changes), "changes": changes}


class SetProjItem(BaseModel):
    id: int
    project: str = ""


class SetProjects(BaseModel):
    table: str
    items: List[SetProjItem]


@router.post("/dna/set-projects")
def set_projects(body: SetProjects):
    """Put projects back (used to undo a fill). Only the project column is touched."""
    tbl = _tbl(body.table)
    if not body.items or len(body.items) > 5000:
        raise HTTPException(400, "Nothing to set (or too many at once)")
    with get_db() as conn:
        for it in body.items:
            conn.execute("UPDATE %s SET project=? WHERE id=?" % tbl, ((it.project or "").strip(), it.id))
        conn.commit()
    return {"ok": True, "updated": len(body.items)}


# ---- the project a NEW entry gets from its number, and the details a save dialog asks for ----------------------------------------------------------------------
KIND_TABLE = {"plasmid": ("plasmids", "use"), "primer": ("primers", "use"), "gblock": ("gblocks", "use"), "part": ("parts", "description"), "kitpart": ("kit_parts", "description")}


def project_for_name(conn, kind_or_table, name):
    """The project the hundred of this name stands for ('' when the name is not prefix + number, the hundreds are off for that prefix, or the hundred has no project)."""
    tbl = (KIND_TABLE.get(kind_or_table) or (kind_or_table, ""))[0]
    if tbl not in TABLES.values():
        return ""
    nm = numbered(name)
    if not nm:
        return ""
    cfg = _cfg(conn, tbl, nm[0])
    if not cfg or not cfg[1]:
        return ""
    return _projects(conn, tbl, nm[0]).get(nm[1] // cfg[0], "")


def finish_save(kind, item_id, name, project=None, use=None):
    """After a product is saved: the Use the person typed (replacing the automatic 'PCR product from ...'), and the project they chose, or else the project of the name's
    hundred. An entry that already has a project keeps it unless one was chosen."""
    tbl, use_col = KIND_TABLE.get(kind, (None, None))
    if not tbl:
        return
    project = (project or "").strip()
    with get_db() as conn:
        row = conn.execute("SELECT project FROM %s WHERE id=?" % tbl, (item_id,)).fetchone()
        if not row:
            return
        cur = (row["project"] or "").strip()
        want = project or (cur or project_for_name(conn, tbl, name))
        sets, vals = [], []
        if want != cur:
            sets.append("project=?"); vals.append(want)
        if (use or "").strip():
            sets.append("%s=?" % use_col); vals.append(use.strip())
        if sets:
            conn.execute("UPDATE %s SET %s WHERE id=?" % (tbl, ", ".join(sets)), vals + [item_id])
            conn.commit()


@router.get("/dna/project-for")
def project_for(kind: str = "plasmid", name: str = ""):
    with get_db() as conn:
        return {"kind": kind, "name": name, "project": project_for_name(conn, kind, name)}


@router.get("/dna/next-name")
def next_name(kind: str = "plasmid"):
    """The next free name by the DNA settings' prefixes (primers and plasmids; gBlocks use g + the primer prefix, as the Cloning view does), and its project."""
    from features.dna_order.router import next_number
    if kind not in ("plasmid", "primer", "gblock"):
        raise HTTPException(400, "Only plasmids, primers and gBlocks are numbered")
    with get_db() as conn:
        try:
            s = conn.execute("SELECT primer_prefix, plasmid_prefix FROM dna_settings WHERE id=1").fetchone()
        except Exception:
            s = None
        primer = (s["primer_prefix"] if s and s["primer_prefix"] else "MR")
        plasmid = (s["plasmid_prefix"] if s and s["plasmid_prefix"] else "pMR")
        prefix = {"plasmid": plasmid, "primer": primer, "gblock": "g" + primer}[kind]
        tbl = KIND_TABLE[kind][0]
        name = "%s%d" % (prefix, next_number(conn, tbl, prefix))
        return {"kind": kind, "prefix": prefix, "name": name, "project": project_for_name(conn, tbl, name)}
