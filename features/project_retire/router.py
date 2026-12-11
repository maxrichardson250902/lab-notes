"""Retired projects.

A project in this app is only a name that is written into blocks, entries, DNA rows, reminders and hours; the `projects` table just holds an optional colour and
description. Retiring a project therefore changes NOTHING in the data: it only records that the name is retired, so the front end can keep it out of pick lists
and overviews (and show it again when asked). The record lives in its own small table, so the existing projects table and routes are untouched.
"""
from datetime import datetime

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from core.database import get_db, register_table

router = APIRouter(prefix="/api", tags=["project_retire"])

register_table("project_retired", """CREATE TABLE IF NOT EXISTS project_retired (
    name TEXT PRIMARY KEY, retired_on TEXT NOT NULL)""")


@router.get("/projects/retired")
def list_retired():
    with get_db() as conn:
        rows = [dict(r) for r in conn.execute("SELECT name, retired_on FROM project_retired ORDER BY name").fetchall()]
    return {"names": [r["name"] for r in rows], "items": rows}


class RetireBody(BaseModel):
    retired: bool = True


@router.put("/projects/{name:path}/retired")
def set_retired(name: str, body: RetireBody):
    name = (name or "").strip()
    if not name or len(name) > 200:
        raise HTTPException(400, "A project name is needed")
    with get_db() as conn:
        if body.retired:
            conn.execute("INSERT OR REPLACE INTO project_retired (name, retired_on) VALUES (?, ?)", (name, datetime.utcnow().isoformat()))
        else:
            conn.execute("DELETE FROM project_retired WHERE name=?", (name,))
        conn.commit()
    return {"name": name, "retired": bool(body.retired)}
