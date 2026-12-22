"""Data Lab templates (datalab stage 6b): named, reusable settings. kind "plate" = how a plate run was processed and drawn (blank, normalisation, time axis, group roles and labels, appearance, groups shown);
kind "graph" = the style of a graph (size, font, error bars, symbols, legend, axis scale, group colours). The server only stores them; capturing and applying are done in the browser
(static/features/datalab_template_core.js), which reports what matched and what was skipped.

  GET    /api/datalab/templates?kind=plate|graph
  POST   /api/datalab/templates          {kind, name, spec}
  PUT    /api/datalab/templates/{id}     {name?, spec?}
  DELETE /api/datalab/templates/{id}
Names are unique within a kind (case-insensitive); creating one with an existing name is a 409 so the browser can ask before replacing.
"""
import json
from datetime import datetime
from typing import Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from core.database import get_db, register_table

register_table("dl_templates", """CREATE TABLE IF NOT EXISTS dl_templates (
    id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, name TEXT NOT NULL,
    spec TEXT NOT NULL DEFAULT '{}', created TEXT NOT NULL, updated TEXT NOT NULL)""")

router = APIRouter(prefix="/api/datalab", tags=["datalab-template"])
KINDS = ("plate", "graph")
MAX_JSON = 300_000


def _now() -> str:
    return datetime.now().isoformat(timespec="seconds")


def _check(spec: dict):
    if not isinstance(spec, dict):
        raise HTTPException(400, "A template must be an object")
    if len(json.dumps(spec)) > MAX_JSON:
        raise HTTPException(400, "That template is too large")


class TplIn(BaseModel):
    kind: str
    name: str
    spec: dict


class TplPatch(BaseModel):
    name: Optional[str] = None
    spec: Optional[dict] = None


def _row(r) -> dict:
    return {"id": r["id"], "kind": r["kind"], "name": r["name"], "spec": json.loads(r["spec"] or "{}"), "created": r["created"], "updated": r["updated"]}


def _name(n: str) -> str:
    n = (n or "").strip()[:120]
    if not n:
        raise HTTPException(400, "Give the template a name")
    return n


@router.get("/templates")
def list_templates(kind: Optional[str] = None):
    if kind is not None and kind not in KINDS:
        raise HTTPException(400, "kind must be plate or graph")
    with get_db() as conn:
        rows = conn.execute("SELECT * FROM dl_templates" + (" WHERE kind = ?" if kind else "") + " ORDER BY name COLLATE NOCASE", (kind,) if kind else ()).fetchall()
        return {"items": [_row(r) for r in rows]}


@router.post("/templates")
def create_template(b: TplIn):
    if b.kind not in KINDS:
        raise HTTPException(400, "kind must be plate or graph")
    name = _name(b.name); _check(b.spec)
    with get_db() as conn:
        if conn.execute("SELECT 1 FROM dl_templates WHERE kind = ? AND lower(name) = lower(?)", (b.kind, name)).fetchone():
            raise HTTPException(409, "A %s template called \"%s\" already exists" % (b.kind, name))
        now = _now()
        cur = conn.execute("INSERT INTO dl_templates (kind, name, spec, created, updated) VALUES (?,?,?,?,?)", (b.kind, name, json.dumps(b.spec), now, now))
        conn.commit()
        return _row(conn.execute("SELECT * FROM dl_templates WHERE id = ?", (cur.lastrowid,)).fetchone())


@router.put("/templates/{tid}")
def update_template(tid: int, b: TplPatch):
    with get_db() as conn:
        r = conn.execute("SELECT * FROM dl_templates WHERE id = ?", (tid,)).fetchone()
        if not r:
            raise HTTPException(404, "Template not found")
        name = r["name"]
        if b.name is not None:
            name = _name(b.name)
            if conn.execute("SELECT 1 FROM dl_templates WHERE kind = ? AND lower(name) = lower(?) AND id <> ?", (r["kind"], name, tid)).fetchone():
                raise HTTPException(409, "A %s template called \"%s\" already exists" % (r["kind"], name))
        spec = r["spec"]
        if b.spec is not None:
            _check(b.spec); spec = json.dumps(b.spec)
        conn.execute("UPDATE dl_templates SET name=?, spec=?, updated=? WHERE id=?", (name, spec, _now(), tid))
        conn.commit()
        return _row(conn.execute("SELECT * FROM dl_templates WHERE id = ?", (tid,)).fetchone())


@router.delete("/templates/{tid}")
def delete_template(tid: int):
    with get_db() as conn:
        if not conn.execute("SELECT 1 FROM dl_templates WHERE id = ?", (tid,)).fetchone():
            raise HTTPException(404, "Template not found")
        conn.execute("DELETE FROM dl_templates WHERE id = ?", (tid,))
        conn.commit()
        return {"deleted": tid}
