"""Protocol organisation: General / Project / One-off (protocol-org v1).

Four columns are added to `protocols` (ensure_column, so existing databases migrate on startup and every existing protocol simply stays "unsorted"):
  scope      ''  = unsorted (nothing chosen yet)   'general'   'project' (belongs to one project)   'oneoff' (written for a specific day)
  project    the project name (required for 'project', optional for 'oneoff', cleared otherwise)
  day        YYYY-MM-DD, for a one-off (the day it was written up for)
  parent_id  the protocol a one-off was written up FROM (NULL for a brand-new one-off, e.g. a first quick-and-dirty try)
GET /api/protocols already does SELECT *, so the new fields reach the front end without touching that route.

PUT  /api/protocols/{id}/organise   set scope / project / day / parent
POST /api/protocols/{id}/write-up   copy a protocol into a new one-off for a day (title, day, project optional). The copy carries EVERYTHING (steps, tables, metadata form,
                                    pre-flight warnings, tags, auto-complete, notes), unlike the older /clone, which drops the metadata form and the warnings.
A write-up of a write-up points at the ORIGINAL protocol, so write-ups never nest more than one level.
"""
import json
import re
from datetime import datetime
from typing import Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from core.database import get_db, register_seed, ensure_column

router = APIRouter(prefix="/api", tags=["protocol_org"])

SCOPES = ("", "general", "project", "oneoff")
_DAY = re.compile(r"^\d{4}-\d{2}-\d{2}$")

register_seed(lambda conn: ensure_column(conn, "protocols", "scope", "TEXT NOT NULL DEFAULT ''"))
register_seed(lambda conn: ensure_column(conn, "protocols", "project", "TEXT NOT NULL DEFAULT ''"))
register_seed(lambda conn: ensure_column(conn, "protocols", "day", "TEXT NOT NULL DEFAULT ''"))
register_seed(lambda conn: ensure_column(conn, "protocols", "parent_id", "INTEGER"))


def _ensure(conn):
    """The columns are normally added at startup; this covers a database that was opened before this module was installed."""
    for col, decl in (("scope", "TEXT NOT NULL DEFAULT ''"), ("project", "TEXT NOT NULL DEFAULT ''"), ("day", "TEXT NOT NULL DEFAULT ''"), ("parent_id", "INTEGER")):
        ensure_column(conn, "protocols", col, decl)


def _clean(scope, project, day):
    scope = (scope or "").strip()
    if scope not in SCOPES:
        raise HTTPException(400, "scope must be one of: unsorted (empty), general, project, oneoff")
    project, day = (project or "").strip(), (day or "").strip()
    if day and not _DAY.match(day):
        raise HTTPException(400, "day must look like 2026-12-14")
    if scope == "project" and not project:
        raise HTTPException(400, "A project-specific protocol needs a project")
    if scope == "oneoff" and not day:
        day = datetime.now().strftime("%Y-%m-%d")
    if scope in ("", "general"):
        project, day = "", ""
    elif scope == "project":
        day = ""
    return scope, project, day


def _root(conn, pid):
    """The protocol a write-up should point at: follow 'based on' links up to the first one that is not itself a one-off."""
    seen = set()
    while pid and pid not in seen:
        seen.add(pid)
        r = conn.execute("SELECT id, scope, parent_id FROM protocols WHERE id=?", (pid,)).fetchone()
        if not r:
            return None
        if r["scope"] != "oneoff" or not r["parent_id"]:
            return r["id"]
        pid = r["parent_id"]
    return None


class OrganiseBody(BaseModel):
    scope: Optional[str] = ""
    project: Optional[str] = ""
    day: Optional[str] = ""
    parent_id: Optional[int] = None
    keep_parent: Optional[bool] = True


@router.put("/protocols/{protocol_id}/organise")
def organise(protocol_id: int, body: OrganiseBody):
    with get_db() as conn:
        _ensure(conn)
        row = conn.execute("SELECT * FROM protocols WHERE id=?", (protocol_id,)).fetchone()
        if not row:
            raise HTTPException(404, "Not found")
        scope, project, day = _clean(body.scope, body.project, body.day)
        parent = row["parent_id"] if body.keep_parent else None
        if body.parent_id is not None:
            if body.parent_id == protocol_id:
                raise HTTPException(400, "A protocol cannot be based on itself")
            parent = _root(conn, body.parent_id)
            if parent is None:
                raise HTTPException(404, "The protocol it is based on was not found")
        if scope != "oneoff":
            parent = None                           # only a one-off is a write-up of something
        conn.execute("UPDATE protocols SET scope=?, project=?, day=?, parent_id=?, updated=? WHERE id=?",
                     (scope, project, day, parent, datetime.utcnow().isoformat(), protocol_id))
        conn.commit()
        return dict(conn.execute("SELECT * FROM protocols WHERE id=?", (protocol_id,)).fetchone())


class WriteUpBody(BaseModel):
    title: Optional[str] = ""
    day: Optional[str] = ""
    project: Optional[str] = None


@router.post("/protocols/{protocol_id}/write-up")
def write_up(protocol_id: int, body: WriteUpBody):
    with get_db() as conn:
        _ensure(conn)
        row = conn.execute("SELECT * FROM protocols WHERE id=?", (protocol_id,)).fetchone()
        if not row:
            raise HTTPException(404, "Not found")
        p = dict(row)
        project = p.get("project") or "" if body.project is None else (body.project or "").strip()
        scope, project, day = _clean("oneoff", project, body.day)
        title = (body.title or "").strip() or "%s \u2014 %s" % (p["title"], datetime.strptime(day, "%Y-%m-%d").strftime("%d %b"))
        parent = _root(conn, protocol_id)
        now = datetime.utcnow().isoformat()
        p.pop("id", None)
        p.update({"title": title, "scope": "oneoff", "project": project, "day": day, "parent_id": parent, "created": now, "updated": now})
        cols = list(p.keys())
        cur = conn.execute("INSERT INTO protocols (%s) VALUES (%s)" % (",".join(cols), ",".join("?" * len(cols))), [p[c] for c in cols])
        conn.commit()
        return dict(conn.execute("SELECT * FROM protocols WHERE id=?", (cur.lastrowid,)).fetchone())
