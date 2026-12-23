"""Data Lab figures (datalab stage 6a): a figure is a saved layout of panels, each panel one graph of one table or the curves of one plate run. The picture itself is composed in the browser by the same renderer
that draws the graphs (static/features/datalab_figure_core.js), so a figure always shows the current data and graph settings; the server stores only the layout.

  GET    /api/datalab/figures             list
  POST   /api/datalab/figures             {name, project?, spec?}
  GET    /api/datalab/figures/{id}
  PUT    /api/datalab/figures/{id}        {name?, project?, spec?}
  DELETE /api/datalab/figures/{id}

spec = {cols, gap, margin, labels: 'upper'|'lower'|'none', labelSize, align: 'top'|'center', scale, panels: [{sheet_id, graph_id} | {plate_id}]}   (checked here: shapes and limits only)
"""
import json
from datetime import datetime
from typing import Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from core.database import get_db, register_table

register_table("dl_figures", """CREATE TABLE IF NOT EXISTS dl_figures (
    id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, project TEXT NOT NULL DEFAULT '',
    spec TEXT NOT NULL DEFAULT '{}', created TEXT NOT NULL, updated TEXT NOT NULL)""")

router = APIRouter(prefix="/api/datalab", tags=["datalab-figure"])
MAX_PANELS = 24


def _now() -> str:
    return datetime.now().isoformat(timespec="seconds")


def _clean(spec: dict) -> dict:
    if not isinstance(spec, dict):
        raise HTTPException(400, "The figure layout must be an object")
    panels = spec.get("panels", [])
    if not isinstance(panels, list) or len(panels) > MAX_PANELS:
        raise HTTPException(400, "A figure holds at most %d panels" % MAX_PANELS)
    isint = lambda v: isinstance(v, int) and not isinstance(v, bool)
    for p in panels:
        if not isinstance(p, dict):
            raise HTTPException(400, "Every panel must be an object")
        if "plate_id" in p:   # the curves of a plate run, drawn with that run's saved settings
            if not isint(p["plate_id"]) or "sheet_id" in p or "graph_id" in p:
                raise HTTPException(400, "A plate panel has just a plate_id (an integer)")
        elif not isint(p.get("sheet_id")) or not isint(p.get("graph_id")):
            raise HTTPException(400, "Every panel needs a table (sheet_id) and a graph (graph_id), or a plate run (plate_id)")
    num = {"cols": (1, 6), "gap": (0, 200), "margin": (0, 200), "labelSize": (6, 72), "scale": (0.25, 8)}
    for k, (lo, hi) in num.items():
        if k in spec and (isinstance(spec[k], bool) or not isinstance(spec[k], (int, float)) or not (lo <= spec[k] <= hi)):
            raise HTTPException(400, "%s must be a number from %s to %s" % (k, lo, hi))
    if spec.get("labels", "upper") not in ("upper", "lower", "none"):
        raise HTTPException(400, "labels must be upper, lower or none")
    if spec.get("align", "top") not in ("top", "center"):
        raise HTTPException(400, "align must be top or center")
    if len(json.dumps(spec)) > 200_000:
        raise HTTPException(400, "That figure layout is too large")
    return spec


class FigIn(BaseModel):
    name: Optional[str] = "Figure"
    project: Optional[str] = ""
    spec: dict = {}


class FigPatch(BaseModel):
    name: Optional[str] = None
    project: Optional[str] = None
    spec: Optional[dict] = None


def _row(r) -> dict:
    return {"id": r["id"], "name": r["name"], "project": r["project"], "spec": json.loads(r["spec"] or "{}"), "created": r["created"], "updated": r["updated"]}


@router.get("/figures")
def list_figures():
    with get_db() as conn:
        out = []
        for r in conn.execute("SELECT * FROM dl_figures ORDER BY updated DESC, id DESC").fetchall():
            d = _row(r); out.append({"id": d["id"], "name": d["name"], "project": d["project"], "panels": len(d["spec"].get("panels", [])), "updated": d["updated"]})
        return {"items": out}


@router.post("/figures")
def create_figure(b: FigIn):
    spec = _clean(b.spec or {})
    name = (b.name or "").strip()[:200] or "Figure"
    with get_db() as conn:
        now = _now()
        cur = conn.execute("INSERT INTO dl_figures (name, project, spec, created, updated) VALUES (?,?,?,?,?)", (name, (b.project or "").strip()[:120], json.dumps(spec), now, now))
        conn.commit()
        return _row(conn.execute("SELECT * FROM dl_figures WHERE id = ?", (cur.lastrowid,)).fetchone())


@router.get("/figures/{fid}")
def get_figure(fid: int):
    with get_db() as conn:
        r = conn.execute("SELECT * FROM dl_figures WHERE id = ?", (fid,)).fetchone()
        if not r:
            raise HTTPException(404, "Figure not found")
        return _row(r)


@router.put("/figures/{fid}")
def update_figure(fid: int, b: FigPatch):
    with get_db() as conn:
        r = conn.execute("SELECT * FROM dl_figures WHERE id = ?", (fid,)).fetchone()
        if not r:
            raise HTTPException(404, "Figure not found")
        name = ((b.name or "").strip()[:200] or r["name"]) if b.name is not None else r["name"]
        project = (b.project or "").strip()[:120] if b.project is not None else r["project"]
        spec = json.dumps(_clean(b.spec)) if b.spec is not None else r["spec"]
        conn.execute("UPDATE dl_figures SET name=?, project=?, spec=?, updated=? WHERE id=?", (name, project, spec, _now(), fid))
        conn.commit()
        return _row(conn.execute("SELECT * FROM dl_figures WHERE id = ?", (fid,)).fetchone())


@router.delete("/figures/{fid}")
def delete_figure(fid: int):
    with get_db() as conn:
        if not conn.execute("SELECT 1 FROM dl_figures WHERE id = ?", (fid,)).fetchone():
            raise HTTPException(404, "Figure not found")
        conn.execute("DELETE FROM dl_figures WHERE id=?", (fid,))
        conn.commit()
        return {"deleted": fid}
