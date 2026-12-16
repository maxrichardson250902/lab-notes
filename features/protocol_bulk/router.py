"""Protocol groups and bulk edits (protocol-bulk v2).

A protocol's "group" is its project (scope 'project' + a project name; one-off write-ups can carry a project too). Until now a group existed only while some protocol had that name, so an empty
group could not exist and there was no way to rename or remove one. A small registry (protocol_groups) lets a group exist on its own.

GET    /api/protocol-groups                          -> [{name, count, one_offs, registered}] (registered groups and every project that protocols carry)
POST   /api/protocol-groups            {name}        add an (empty) group
PUT    /api/protocol-groups/rename     {old, new, merge}  rename it on every protocol; if `new` already exists the answer is 409 unless merge is true
DELETE /api/protocol-groups?name=...                 delete the group: its protocols are NOT deleted: project-specific ones become Unsorted (no scope, no project), one-off write-ups just lose the project
POST   /api/protocols/bulk-organise    {ids, action, project?}   action: project | general | unset
         project: the protocols join that project (a one-off write-up keeps being a one-off and just takes the project); general: General (one-offs are left as they are); unset: Unsorted (one-offs are left as they are)
POST   /api/protocols/bulk-delete      {ids}
PUT    /api/protocols/{id}/next        {ids}   the protocols to OFFER when a run of this one is saved (column next_ids, a JSON list; the person decides at the time)
"""
from datetime import datetime
from typing import List, Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from core.database import get_db, register_seed, register_table, ensure_column

register_table("protocol_groups", """CREATE TABLE IF NOT EXISTS protocol_groups (name TEXT PRIMARY KEY, created TEXT NOT NULL)""")
register_seed(lambda conn: ensure_column(conn, "protocols", "next_ids", "TEXT NOT NULL DEFAULT '[]'"))
for _c, _d in (("scope", "TEXT NOT NULL DEFAULT ''"), ("project", "TEXT NOT NULL DEFAULT ''"), ("day", "TEXT NOT NULL DEFAULT ''"), ("parent_id", "INTEGER")):
    register_seed(lambda conn, c=_c, d=_d: ensure_column(conn, "protocols", c, d))

router = APIRouter(prefix="/api", tags=["protocol_bulk"])


def _ensure(conn):
    conn.execute("CREATE TABLE IF NOT EXISTS protocol_groups (name TEXT PRIMARY KEY, created TEXT NOT NULL)")
    for c, d in (("scope", "TEXT NOT NULL DEFAULT ''"), ("project", "TEXT NOT NULL DEFAULT ''"), ("day", "TEXT NOT NULL DEFAULT ''"), ("parent_id", "INTEGER")):
        ensure_column(conn, "protocols", c, d)


def _name(s):
    s = " ".join((s or "").split())
    if not s:
        raise HTTPException(400, "Give the group a name")
    if len(s) > 80:
        raise HTTPException(400, "That name is too long (80 characters at most)")
    return s


def _find(conn, name):
    """The stored spelling of a group (case-insensitive), or None."""
    n = name.lower()
    for r in conn.execute("SELECT name FROM protocol_groups").fetchall():
        if r["name"].lower() == n:
            return r["name"]
    for r in conn.execute("SELECT DISTINCT project FROM protocols WHERE project != ''").fetchall():
        if r["project"].lower() == n:
            return r["project"]
    return None


@router.get("/protocol-groups")
def list_groups():
    with get_db() as conn:
        _ensure(conn)
        reg = {r["name"] for r in conn.execute("SELECT name FROM protocol_groups").fetchall()}
        out = {}
        for r in conn.execute("SELECT project, scope, COUNT(*) n FROM protocols WHERE project != '' GROUP BY project, scope").fetchall():
            g = out.setdefault(r["project"], {"name": r["project"], "count": 0, "one_offs": 0, "registered": r["project"] in reg})
            if r["scope"] == "oneoff":
                g["one_offs"] += r["n"]
            else:
                g["count"] += r["n"]
        for n in reg:
            out.setdefault(n, {"name": n, "count": 0, "one_offs": 0, "registered": True})
        return {"groups": sorted(out.values(), key=lambda g: g["name"].lower())}


class GroupBody(BaseModel):
    name: str


@router.post("/protocol-groups")
def add_group(body: GroupBody):
    n = _name(body.name)
    with get_db() as conn:
        _ensure(conn)
        have = _find(conn, n)
        if have:
            return {"name": have, "created": False}
        conn.execute("INSERT INTO protocol_groups (name, created) VALUES (?,?)", (n, datetime.utcnow().isoformat()))
        conn.commit()
    return {"name": n, "created": True}


class RenameBody(BaseModel):
    old: str
    new: str
    merge: Optional[bool] = False


@router.put("/protocol-groups/rename")
def rename_group(body: RenameBody):
    new = _name(body.new)
    with get_db() as conn:
        _ensure(conn)
        old = _find(conn, _name(body.old))
        if not old:
            raise HTTPException(404, "There is no group called \u201c%s\u201d" % body.old)
        other = _find(conn, new)
        if other and other.lower() != old.lower() and not body.merge:
            raise HTTPException(409, "There is already a group called \u201c%s\u201d. Merge into it to move this group's protocols there." % other)
        target = other if (other and other.lower() != old.lower()) else new
        cur = conn.execute("UPDATE protocols SET project=?, updated=? WHERE project=?", (target, datetime.utcnow().isoformat(), old))
        conn.execute("DELETE FROM protocol_groups WHERE name=?", (old,))
        if not _find(conn, target) or not conn.execute("SELECT 1 FROM protocol_groups WHERE name=?", (target,)).fetchone():
            conn.execute("INSERT OR IGNORE INTO protocol_groups (name, created) VALUES (?,?)", (target, datetime.utcnow().isoformat()))
        conn.commit()
        return {"old": old, "new": target, "moved": cur.rowcount, "merged": bool(other and other.lower() != old.lower())}


@router.delete("/protocol-groups")
def delete_group(name: str):
    with get_db() as conn:
        _ensure(conn)
        g = _find(conn, _name(name))
        if not g:
            raise HTTPException(404, "There is no group called \u201c%s\u201d" % name)
        now = datetime.utcnow().isoformat()
        a = conn.execute("UPDATE protocols SET scope='', project='', day='', parent_id=NULL, updated=? WHERE project=? AND scope='project'", (now, g)).rowcount
        b = conn.execute("UPDATE protocols SET project='', updated=? WHERE project=? AND scope!='project'", (now, g)).rowcount
        conn.execute("DELETE FROM protocol_groups WHERE name=?", (g,))
        conn.commit()
    return {"deleted": g, "to_unsorted": a, "one_offs_unlinked": b, "protocols_deleted": 0}


class BulkBody(BaseModel):
    ids: List[int]
    action: str
    project: Optional[str] = ""


@router.post("/protocols/bulk-organise")
def bulk_organise(body: BulkBody):
    ids = sorted(set(int(i) for i in body.ids))
    if not ids:
        raise HTTPException(400, "Nothing is selected")
    if body.action not in ("project", "general", "unset"):
        raise HTTPException(400, "action must be project, general or unset")
    now = datetime.utcnow().isoformat()
    changed = skipped = 0
    with get_db() as conn:
        _ensure(conn)
        proj = ""
        if body.action == "project":
            proj = _name(body.project)
            proj = _find(conn, proj) or proj
            conn.execute("INSERT OR IGNORE INTO protocol_groups (name, created) VALUES (?,?)", (proj, now))
        for pid in ids:
            r = conn.execute("SELECT id, scope FROM protocols WHERE id=?", (pid,)).fetchone()
            if not r:
                continue
            if body.action == "project":
                if r["scope"] == "oneoff":
                    conn.execute("UPDATE protocols SET project=?, updated=? WHERE id=?", (proj, now, pid))
                else:
                    conn.execute("UPDATE protocols SET scope='project', project=?, day='', parent_id=NULL, updated=? WHERE id=?", (proj, now, pid))
                changed += 1
            elif r["scope"] == "oneoff":
                skipped += 1                                          # a one-off write-up is not general or unsorted: it stays as it is
            else:
                conn.execute("UPDATE protocols SET scope=?, project='', day='', parent_id=NULL, updated=? WHERE id=?", ("general" if body.action == "general" else "", now, pid))
                changed += 1
        conn.commit()
    return {"changed": changed, "skipped_one_offs": skipped, "project": proj}


class DelBody(BaseModel):
    ids: List[int]


@router.post("/protocols/bulk-delete")
def bulk_delete(body: DelBody):
    ids = sorted(set(int(i) for i in body.ids))
    if not ids:
        raise HTTPException(400, "Nothing is selected")
    with get_db() as conn:
        n = 0
        for pid in ids:
            n += conn.execute("DELETE FROM protocols WHERE id=?", (pid,)).rowcount
        conn.commit()
    return {"deleted": n}


class NextBody(BaseModel):
    ids: List[int]


@router.put("/protocols/{protocol_id}/next")
def set_next(protocol_id: int, body: NextBody):
    import json
    with get_db() as conn:
        ensure_column(conn, "protocols", "next_ids", "TEXT NOT NULL DEFAULT '[]'")
        if not conn.execute("SELECT 1 FROM protocols WHERE id=?", (protocol_id,)).fetchone():
            raise HTTPException(404, "Not found")
        keep = []
        for i in body.ids:
            if i != protocol_id and i not in keep and conn.execute("SELECT 1 FROM protocols WHERE id=?", (i,)).fetchone():
                keep.append(i)
        if len(keep) > 8:
            raise HTTPException(400, "Eight next protocols at most")
        conn.execute("UPDATE protocols SET next_ids=?, updated=? WHERE id=?", (json.dumps(keep), datetime.utcnow().isoformat(), protocol_id))
        conn.commit()
        return {"id": protocol_id, "next_ids": keep}
