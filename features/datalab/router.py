"""Data Lab (datalab v1): data tables and graphs, the start of a Prism-style analysis tool.

Tables ("sheets") and graphs are stored as JSON. The statistics shown on a graph (mean, SD, SEM, CI) are computed in the browser by static/features/datalab_core.js,
which is tested against numpy / scipy; later stages (tests, curve fitting) run here with scipy.

  GET    /api/datalab/sheets                     the tables (no data), newest first
  POST   /api/datalab/sheets                     {name, project, kind, data}
  GET    /api/datalab/sheets/{id}                the table with its data
  PUT    /api/datalab/sheets/{id}                {name?, project?, data?}
  POST   /api/datalab/sheets/{id}/duplicate      a copy with its graphs
  DELETE /api/datalab/sheets/{id}                the table and its graphs
  GET    /api/datalab/sheets/{id}/graphs         the graphs of a table
  POST   /api/datalab/graphs                     {sheet_id, name, spec}
  PUT    /api/datalab/graphs/{id}                {name?, spec?}
  DELETE /api/datalab/graphs/{id}
  POST   /api/datalab/parse                      (multipart file, sheet?) -> {rows, sheets, truncated}  .csv .tsv .txt .xlsx
  GET    /api/datalab/selftest                   numpy / scipy versions and a test fit

A sheet's data: {kind: "xy"|"column"|"grouped", xTitle?, yTitle?, cols: [{role: "x"|"label"|"y", group?}], rows: [[...]]}.
"""
import csv
import io
import json
from datetime import datetime
from typing import Optional

from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from pydantic import BaseModel

from core.database import get_db, register_table

register_table("dl_sheets", """CREATE TABLE IF NOT EXISTS dl_sheets (
    id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, project TEXT, kind TEXT NOT NULL DEFAULT 'xy',
    data TEXT NOT NULL DEFAULT '{}', created TEXT NOT NULL, updated TEXT NOT NULL)""")
register_table("dl_graphs", """CREATE TABLE IF NOT EXISTS dl_graphs (
    id INTEGER PRIMARY KEY AUTOINCREMENT, sheet_id INTEGER NOT NULL, name TEXT NOT NULL,
    spec TEXT NOT NULL DEFAULT '{}', created TEXT NOT NULL, updated TEXT NOT NULL)""")

router = APIRouter(prefix="/api/datalab", tags=["datalab"])

KINDS = ("xy", "column", "grouped")
MAX_COLS, MAX_ROWS, MAX_CELLS, MAX_JSON = 500, 20000, 600000, 8_000_000
ROLES = ("x", "label", "y")


def _now() -> str:
    return datetime.now().isoformat(timespec="seconds")


def _check_data(d: dict, kind: str) -> dict:
    if not isinstance(d, dict):
        raise HTTPException(400, "data must be an object")
    cols, rows = d.get("cols", []), d.get("rows", [])
    if not isinstance(cols, list) or not isinstance(rows, list):
        raise HTTPException(400, "data needs cols and rows lists")
    if len(cols) > MAX_COLS or len(rows) > MAX_ROWS or len(cols) * max(1, len(rows)) > MAX_CELLS:
        raise HTTPException(400, "That table is too large (limits: %d columns, %d rows, %d cells)" % (MAX_COLS, MAX_ROWS, MAX_CELLS))
    for c in cols:
        if not isinstance(c, dict) or c.get("role") not in ROLES:
            raise HTTPException(400, "every column needs a role: x, label or y")
    for r in rows:
        if not isinstance(r, list):
            raise HTTPException(400, "every row must be a list")
        if len(r) > len(cols):
            raise HTTPException(400, "a row has more cells than there are columns")
        for v in r:
            if v is not None and not isinstance(v, (int, float, str)):
                raise HTTPException(400, "cells hold numbers or text")
    if kind == "xy" and sum(1 for c in cols if c["role"] == "x") != 1:
        raise HTTPException(400, "an XY table needs exactly one X column")
    if kind == "grouped" and sum(1 for c in cols if c["role"] == "label") != 1:
        raise HTTPException(400, "a grouped table needs exactly one label column")
    if kind == "column" and any(c["role"] != "y" for c in cols):
        raise HTTPException(400, "a column table has only Y columns")
    out = dict(d); out["kind"] = kind
    if len(json.dumps(out)) > MAX_JSON:
        raise HTTPException(400, "That table is too large to store")
    return out


def _sheet_row(r, with_data=True) -> dict:
    d = {"id": r["id"], "name": r["name"], "project": r["project"] or "", "kind": r["kind"], "created": r["created"], "updated": r["updated"]}
    if with_data:
        d["data"] = json.loads(r["data"] or "{}")
    return d


class SheetIn(BaseModel):
    name: str
    project: Optional[str] = ""
    kind: str = "xy"
    data: dict


class SheetPatch(BaseModel):
    name: Optional[str] = None
    project: Optional[str] = None
    data: Optional[dict] = None


@router.get("/sheets")
def list_sheets():
    with get_db() as conn:
        rows = conn.execute("SELECT id, name, project, kind, created, updated FROM dl_sheets ORDER BY updated DESC, id DESC").fetchall()
        n = {r["sheet_id"]: r["c"] for r in conn.execute("SELECT sheet_id, COUNT(*) c FROM dl_graphs GROUP BY sheet_id").fetchall()}
    return {"items": [dict(_sheet_row(r, False), graphs=n.get(r["id"], 0)) for r in rows]}


@router.post("/sheets")
def create_sheet(b: SheetIn):
    if b.kind not in KINDS:
        raise HTTPException(400, "kind must be xy, column or grouped")
    name = (b.name or "").strip()
    if not name:
        raise HTTPException(400, "Give the table a name")
    data = _check_data(b.data, b.kind)
    now = _now()
    with get_db() as conn:
        cur = conn.execute("INSERT INTO dl_sheets (name, project, kind, data, created, updated) VALUES (?,?,?,?,?,?)", (name, (b.project or "").strip(), b.kind, json.dumps(data), now, now))
        conn.commit()
        row = conn.execute("SELECT * FROM dl_sheets WHERE id=?", (cur.lastrowid,)).fetchone()
    return _sheet_row(row)


@router.get("/sheets/{sid}")
def get_sheet(sid: int):
    with get_db() as conn:
        row = conn.execute("SELECT * FROM dl_sheets WHERE id=?", (sid,)).fetchone()
    if not row:
        raise HTTPException(404, "Table not found")
    return _sheet_row(row)


@router.put("/sheets/{sid}")
def update_sheet(sid: int, b: SheetPatch):
    with get_db() as conn:
        row = conn.execute("SELECT * FROM dl_sheets WHERE id=?", (sid,)).fetchone()
        if not row:
            raise HTTPException(404, "Table not found")
        name = row["name"] if b.name is None else b.name.strip()
        if not name:
            raise HTTPException(400, "Give the table a name")
        project = row["project"] if b.project is None else b.project.strip()
        data = row["data"]
        if b.data is not None:
            data = json.dumps(_check_data(b.data, row["kind"]))
        conn.execute("UPDATE dl_sheets SET name=?, project=?, data=?, updated=? WHERE id=?", (name, project, data, _now(), sid))
        conn.commit()
        row = conn.execute("SELECT * FROM dl_sheets WHERE id=?", (sid,)).fetchone()
    return _sheet_row(row)


@router.post("/sheets/{sid}/duplicate")
def duplicate_sheet(sid: int):
    now = _now()
    with get_db() as conn:
        row = conn.execute("SELECT * FROM dl_sheets WHERE id=?", (sid,)).fetchone()
        if not row:
            raise HTTPException(404, "Table not found")
        cur = conn.execute("INSERT INTO dl_sheets (name, project, kind, data, created, updated) VALUES (?,?,?,?,?,?)", (row["name"] + " (copy)", row["project"], row["kind"], row["data"], now, now))
        nid = cur.lastrowid
        for g in conn.execute("SELECT * FROM dl_graphs WHERE sheet_id=? ORDER BY id", (sid,)).fetchall():
            conn.execute("INSERT INTO dl_graphs (sheet_id, name, spec, created, updated) VALUES (?,?,?,?,?)", (nid, g["name"], g["spec"], now, now))
        conn.commit()
        out = conn.execute("SELECT * FROM dl_sheets WHERE id=?", (nid,)).fetchone()
    return _sheet_row(out)


@router.delete("/sheets/{sid}")
def delete_sheet(sid: int):
    with get_db() as conn:
        if not conn.execute("SELECT 1 FROM dl_sheets WHERE id=?", (sid,)).fetchone():
            raise HTTPException(404, "Table not found")
        conn.execute("DELETE FROM dl_graphs WHERE sheet_id=?", (sid,))
        for tbl in ("dl_analyses", "dl_fits"):   # saved analyses (stage 3) and fits (stage 4) belong to the table; those tables exist only when their feature is installed
            try:
                conn.execute("DELETE FROM %s WHERE sheet_id=?" % tbl, (sid,))
            except Exception:
                pass
        conn.execute("DELETE FROM dl_sheets WHERE id=?", (sid,))
        conn.commit()
    return {"deleted": sid}


# ---- graphs ----
class GraphIn(BaseModel):
    sheet_id: int
    name: Optional[str] = "Graph"
    spec: dict = {}


class GraphPatch(BaseModel):
    name: Optional[str] = None
    spec: Optional[dict] = None


def _graph_row(r) -> dict:
    return {"id": r["id"], "sheet_id": r["sheet_id"], "name": r["name"], "spec": json.loads(r["spec"] or "{}"), "created": r["created"], "updated": r["updated"]}


def _spec_ok(spec: dict) -> str:
    s = json.dumps(spec)
    if len(s) > 200_000:
        raise HTTPException(400, "That graph's settings are too large")
    return s


@router.get("/sheets/{sid}/graphs")
def sheet_graphs(sid: int):
    with get_db() as conn:
        rows = conn.execute("SELECT * FROM dl_graphs WHERE sheet_id=? ORDER BY id", (sid,)).fetchall()
    return {"items": [_graph_row(r) for r in rows]}


@router.post("/graphs")
def create_graph(b: GraphIn):
    now = _now()
    with get_db() as conn:
        if not conn.execute("SELECT 1 FROM dl_sheets WHERE id=?", (b.sheet_id,)).fetchone():
            raise HTTPException(404, "Table not found")
        cur = conn.execute("INSERT INTO dl_graphs (sheet_id, name, spec, created, updated) VALUES (?,?,?,?,?)", (b.sheet_id, (b.name or "Graph").strip() or "Graph", _spec_ok(b.spec), now, now))
        conn.commit()
        row = conn.execute("SELECT * FROM dl_graphs WHERE id=?", (cur.lastrowid,)).fetchone()
    return _graph_row(row)


@router.put("/graphs/{gid}")
def update_graph(gid: int, b: GraphPatch):
    with get_db() as conn:
        row = conn.execute("SELECT * FROM dl_graphs WHERE id=?", (gid,)).fetchone()
        if not row:
            raise HTTPException(404, "Graph not found")
        name = row["name"] if b.name is None else (b.name.strip() or row["name"])
        spec = row["spec"] if b.spec is None else _spec_ok(b.spec)
        conn.execute("UPDATE dl_graphs SET name=?, spec=?, updated=? WHERE id=?", (name, spec, _now(), gid))
        conn.execute("UPDATE dl_sheets SET updated=? WHERE id=?", (_now(), row["sheet_id"]))
        conn.commit()
        row = conn.execute("SELECT * FROM dl_graphs WHERE id=?", (gid,)).fetchone()
    return _graph_row(row)


@router.delete("/graphs/{gid}")
def delete_graph(gid: int):
    with get_db() as conn:
        if not conn.execute("SELECT 1 FROM dl_graphs WHERE id=?", (gid,)).fetchone():
            raise HTTPException(404, "Graph not found")
        conn.execute("DELETE FROM dl_graphs WHERE id=?", (gid,))
        conn.commit()
    return {"deleted": gid}


# ---- file import ----
def _cell(v):
    if v is None:
        return ""
    if isinstance(v, bool):
        return str(v)
    if isinstance(v, (int, float)):
        return v
    if hasattr(v, "isoformat"):
        return v.isoformat()
    return str(v).strip()


@router.post("/parse")
async def parse_file(file: UploadFile = File(...), sheet: Optional[str] = Form(None)):
    """Turn an uploaded table file into a grid of cells for the import step in the browser (nothing is stored)."""
    raw = await file.read()
    if len(raw) > 15_000_000:
        raise HTTPException(400, "That file is too large (15 MB limit)")
    name = (file.filename or "").lower()
    rows, sheets, truncated = [], [], False
    if name.endswith((".xlsx", ".xlsm")):
        from openpyxl import load_workbook
        try:
            wb = load_workbook(io.BytesIO(raw), data_only=True, read_only=True)
        except Exception as e:
            raise HTTPException(400, "Could not read that Excel file: %s" % e)
        sheets = wb.sheetnames
        ws = wb[sheet] if sheet in sheets else wb[sheets[0]]
        for r in ws.iter_rows(values_only=True):
            rows.append([_cell(v) for v in r[:MAX_COLS]])
            if len(rows) >= 5000:
                truncated = True
                break
    elif name.endswith((".csv", ".tsv", ".txt")) or not name:
        try:
            text = raw.decode("utf-8-sig")
        except UnicodeDecodeError:
            text = raw.decode("latin-1")
        try:
            dialect = csv.Sniffer().sniff(text[:5000], delimiters=",;\t")
        except csv.Error:
            dialect = csv.excel_tab if "\t" in text[:5000] else csv.excel
        for r in csv.reader(io.StringIO(text), dialect):
            rows.append([c.strip() for c in r[:MAX_COLS]])
            if len(rows) >= 5000:
                truncated = True
                break
    else:
        raise HTTPException(400, "Use a .csv, .tsv, .txt or .xlsx file")
    while rows and not any(str(c).strip() for c in rows[-1]):
        rows.pop()
    if not rows:
        raise HTTPException(400, "That file has no data")
    return {"rows": rows, "sheets": sheets, "truncated": truncated}


@router.get("/selftest")
def selftest():
    """The numeric stack and a known fit: logistic growth curve recovered from noiseless data."""
    try:
        import numpy as np
        import scipy
        from scipy import optimize, stats
    except ImportError as e:
        return {"ok": False, "error": "numpy / scipy are not installed in the container (%s). Rebuild the image: docker compose build" % e}
    t = np.linspace(0, 24, 25)
    f = lambda t, K, r, t0: K / (1 + np.exp(-r * (t - t0)))
    popt, _ = optimize.curve_fit(f, t, f(t, 1.6, 0.55, 8.0), p0=[1, 0.3, 6])
    ok = bool(np.allclose(popt, [1.6, 0.55, 8.0], atol=1e-6))
    return {"ok": ok, "numpy": np.__version__, "scipy": scipy.__version__, "fit": [float(x) for x in popt], "t975_df9": float(stats.t.ppf(0.975, 9))}
