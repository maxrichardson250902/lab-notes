"""Data Lab plate runs (datalab-plate v1): read a BMG LABTECH plate reader export (Voyager / MARS, "Microplate Time N" workbook) and keep the run.

What the workbook looks like: one sheet; a few header lines (User, Path, Test Name, Date, Time, the measurement); then one block per reading, titled "Time N (H h M min)",
holding the plate grids "1. Average over replicates ...", "2. Blank corrected ...", "3. Raw Data (filters)", "4. Volume 1" (injected volume per well) and "5. Layout" (the
name of the group each well belongs to). Grid rows are A.., columns 1..12; the run details (plate type, pump, injection speed, start data point, start time, the blank value
used) sit to the right of the first grids. Only the RAW values are stored: blank correction, normalisation and the averages are worked out in the app (static/features/
datalab_plate.js), so they can be changed and so each well can be excluded. The file's own blank value is kept to check our blank correction against.

  POST   /api/datalab/plates               (multipart: file, name?, project?) parse + store -> the plate run
  GET    /api/datalab/plates               the runs (no data)
  GET    /api/datalab/plates/{id}          meta + data + settings
  PUT    /api/datalab/plates/{id}          {name?, project?, settings?}
  DELETE /api/datalab/plates/{id}

A problem with the file gives a 400 that says what was expected; nothing is stored.
"""
import io
import json
import re
from datetime import datetime
from typing import Optional

from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from pydantic import BaseModel

from core.database import get_db, register_table

register_table("dl_plates", """CREATE TABLE IF NOT EXISTS dl_plates (
    id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, project TEXT, source TEXT,
    meta TEXT NOT NULL DEFAULT '{}', data TEXT NOT NULL DEFAULT '{}', settings TEXT NOT NULL DEFAULT '{}', created TEXT NOT NULL, updated TEXT NOT NULL)""")

router = APIRouter(prefix="/api/datalab", tags=["datalab_plate"])

TITLE = re.compile(r"^Time\s+(\d+)\s*\(\s*(?:(\d+)\s*h)?\s*(?:(\d+)\s*min)?\s*\)\s*$")
SECTION = re.compile(r"^(\d+)\.\s*(.+?)\s*$")
KEYVAL = re.compile(r"^([A-Za-z][A-Za-z ().]{1,40}):\s*(.*)$")
BLANKVAL = re.compile(r"^Blank\s+(-?[\d.]+(?:[eE][+-]?\d+)?)\s*$")
LETTER = re.compile(r"^[A-P]$")
BLANK_NAMES = {"b", "blank", "blanks", "blk"}
MAX_TIMES, MAX_WELLS = 3000, 384


class ParseError(ValueError):
    pass


def _num(v):
    return float(v) if isinstance(v, (int, float)) and not isinstance(v, bool) else None


def _matrix(rows, j):
    """The plate grid whose title is in column B of row j: the header row (1..N) follows, then one row per plate row letter."""
    hdr = rows[j + 1] if j + 1 < len(rows) else []
    ncols = 0
    for c in range(1, len(hdr)):
        if isinstance(hdr[c], (int, float)) and int(hdr[c]) == c:
            ncols = c
        else:
            break
    if not ncols:
        return None, 0
    out, k = {}, j + 2
    while k < len(rows) and isinstance(rows[k][0], str) and LETTER.match(rows[k][0].strip()):
        out[rows[k][0].strip()] = [rows[k][c] if c < len(rows[k]) else None for c in range(1, ncols + 1)]
        k += 1
    return out, ncols


def parse_bmg(data: bytes, filename: str = "") -> dict:
    from openpyxl import load_workbook
    try:
        wb = load_workbook(io.BytesIO(data), data_only=True, read_only=True)
    except Exception as e:
        raise ParseError("Could not read that file as an Excel workbook (%s)" % e)
    rows = None
    for ws in wb.worksheets:
        r = [list(x) for x in ws.iter_rows(values_only=True)]
        if any(isinstance(x[0], str) and TITLE.match(x[0].strip()) for x in r if x):
            rows = r
            break
    if rows is None:
        raise ParseError("This does not look like a BMG LABTECH plate export: no \"Time N (...)\" blocks were found in column A.")
    rows = [x if x else [] for x in rows]
    for x in rows:
        while len(x) < 3:
            x.append(None)

    starts = [i for i, x in enumerate(rows) if isinstance(x[0], str) and TITLE.match(x[0].strip())]
    if len(starts) > MAX_TIMES:
        raise ParseError("More than %d time points" % MAX_TIMES)
    warnings = []
    # header lines before the first block
    head = {}
    measurement = ""
    for x in rows[:starts[0]]:
        if isinstance(x[0], str) and x[0].strip():
            m = KEYVAL.match(x[0].strip())
            if m and m.group(1).strip().lower() in ("user", "path", "test name", "date", "time", "id1", "id2", "id3"):
                head[m.group(1).strip().lower()] = m.group(2).strip()
            elif not m:
                measurement = x[0].strip()

    labels, times_min, raws, layouts, vols, blank_file, extra = [], [], [], [], [], [], {}
    ncols_seen, wavelength = set(), ""
    for bi, s in enumerate(starts):
        e = starts[bi + 1] if bi + 1 < len(starts) else len(rows)
        t = TITLE.match(rows[s][0].strip())
        labels.append(rows[s][0].strip())
        times_min.append(int(t.group(2) or 0) * 60 + int(t.group(3) or 0))
        raw_here, lay, vol, nraw = None, None, None, 0
        for j in range(s + 1, e):
            cell = rows[j][1] if len(rows[j]) > 1 else None
            if not (isinstance(cell, str) and SECTION.match(cell.strip())):
                continue
            title = SECTION.match(cell.strip()).group(2)
            low = title.lower()
            mat, nc = _matrix(rows, j)
            if mat is None:
                continue
            ncols_seen.add(nc)
            if low.startswith("layout"):
                lay = mat
            elif low.startswith("volume"):
                vol = mat
            elif low.startswith("raw data"):
                nraw += 1
                raw_here = mat
                w = re.search(r"\(([^()]*)\)\s*$", title)
                if w:
                    wavelength = wavelength or w.group(1)
        if nraw > 1:
            raise ParseError("Time point %d has more than one raw measurement (several wavelengths or channels). Only one measurement per file is supported so far." % (bi + 1))
        if raw_here is None:
            raise ParseError("Time point %d (%s) has no \"Raw Data\" grid." % (bi + 1, labels[-1]))
        raws.append(raw_here); layouts.append(lay); vols.append(vol)
        # the run details to the right of the grids
        bval = None
        for j in range(s + 1, e):
            for c in range(2, len(rows[j])):
                v = rows[j][c]
                if isinstance(v, str):
                    mk = KEYVAL.match(v.strip())
                    if mk and bi == 0:
                        extra.setdefault(mk.group(1).strip(), mk.group(2).strip())
                    mb = BLANKVAL.match(v.strip())
                    if mb and bval is None:
                        bval = float(mb.group(1))
        blank_file.append(bval)
    if len(ncols_seen) != 1:
        raise ParseError("The plate grids have different widths (%s columns)." % sorted(ncols_seen))
    ncols = ncols_seen.pop()
    letters = sorted({l for r in raws for l in r})
    if len(letters) * ncols > MAX_WELLS:
        raise ParseError("More than %d wells" % MAX_WELLS)

    # layout (first block) and a check that the others agree
    if layouts[0] is None:
        warnings.append("The file has no Layout grid: every well is ungrouped. Name the groups in the plate view.")
        layout = {}
    else:
        layout = {"%s%d" % (l, c + 1): str(v).strip() for l, vals in layouts[0].items() for c, v in enumerate(vals) if v is not None and str(v).strip() != ""}
        if any(lay is not None and lay != layouts[0] for lay in layouts[1:]):
            warnings.append("The layout changes between time points; the first one is used.")
    volume = {}
    if vols[0] is not None:
        for l, vals in vols[0].items():
            for c, v in enumerate(vals):
                n = _num(v)
                if n is not None and n > 0:
                    volume["%s%d" % (l, c + 1)] = n

    wells, overflow = {}, 0
    for l in letters:
        for c in range(ncols):
            series = []
            for r in raws:
                v = r.get(l, [None] * ncols)[c]
                n = _num(v)
                if n is None and v not in (None, ""):
                    overflow += 1
                series.append(n)
            if any(v is not None for v in series):
                wells["%s%d" % (l, c + 1)] = series
    if not wells:
        raise ParseError("No numbers were found in the Raw Data grids.")
    if overflow:
        warnings.append("%d reading(s) were text (for example an overflow) and are treated as missing." % overflow)
    if any(times_min[i + 1] <= times_min[i] for i in range(len(times_min) - 1)):
        warnings.append("The time labels do not increase at every step.")

    # injection
    inj = None
    if volume:
        try:
            dp = int(float(extra.get("Start data point", "")))
        except ValueError:
            dp = None
        try:
            st = float(extra.get("Start Time", ""))
        except ValueError:
            st = None
        if dp is None or not (1 <= dp <= len(labels)):
            warnings.append("Wells have an injected volume but the file does not say when the injection started.")
        else:
            lab = times_min[dp - 1]
            tmin, src = float(lab), "label"
            if st is not None and abs(st / 60.0 - lab) <= 2.0:
                tmin, src = st / 60.0, "file"
            elif st is not None:
                warnings.append("The injection start time in the file (%.1f min) does not match data point %d (%d min); the data point's time is used." % (st / 60.0, dp, lab))
            inj = {"index": dp - 1, "data_point": dp, "time_min": round(tmin, 3), "time_source": src, "pump": extra.get("Used Pump"), "speed": extra.get("Injection Speed"),
                   "wells": len(volume), "volume": sorted(set(volume.values()))}
    groups = {}
    for w, g in layout.items():
        groups.setdefault(g, []).append(w)
    blank_groups = [g for g in groups if g.lower() in BLANK_NAMES]
    meta = {"test_name": head.get("test name", ""), "date": head.get("date", ""), "time": head.get("time", ""), "user": head.get("user", ""), "path": head.get("path", ""), "measurement": measurement,
            "wavelength": wavelength, "plate": extra.get("Plate", ""), "n_times": len(labels), "n_wells": len(wells), "n_groups": len(groups), "injection": inj,
            "blank_groups": blank_groups, "source": filename, "warnings": warnings}
    return {"meta": meta, "data": {"labels": labels, "times": times_min, "rows": letters, "cols": ncols, "layout": layout, "volume": volume, "wells": wells, "blank_file": blank_file}}


def _plate_row(r, full=False):
    d = {"id": r["id"], "name": r["name"], "project": r["project"] or "", "source": r["source"] or "", "created": r["created"], "updated": r["updated"]}
    meta = json.loads(r["meta"] or "{}")
    if full:
        d.update(meta=meta, data=json.loads(r["data"] or "{}"), settings=json.loads(r["settings"] or "{}"))
    else:
        d.update(n_times=meta.get("n_times", 0), n_wells=meta.get("n_wells", 0), n_groups=meta.get("n_groups", 0))
    return d


@router.post("/plates")
async def create_plate(file: UploadFile = File(...), name: Optional[str] = Form(None), project: Optional[str] = Form(None)):
    raw = await file.read()
    if len(raw) > 25_000_000:
        raise HTTPException(400, "That file is too large (25 MB limit)")
    if not (file.filename or "").lower().endswith((".xlsx", ".xlsm")):
        raise HTTPException(400, "Choose the .xlsx file exported from the BMG software")
    try:
        p = parse_bmg(raw, file.filename or "")
    except ParseError as e:
        raise HTTPException(400, str(e))
    nm = (name or "").strip() or p["meta"]["test_name"] or (file.filename or "Plate run").rsplit(".", 1)[0]
    now = datetime.now().isoformat(timespec="seconds")
    with get_db() as conn:
        cur = conn.execute("INSERT INTO dl_plates (name, project, source, meta, data, settings, created, updated) VALUES (?,?,?,?,?,?,?,?)",
                           (nm, (project or "").strip(), file.filename or "", json.dumps(p["meta"]), json.dumps(p["data"]), "{}", now, now))
        conn.commit()
        row = conn.execute("SELECT * FROM dl_plates WHERE id=?", (cur.lastrowid,)).fetchone()
    return _plate_row(row, True)


@router.get("/plates")
def list_plates():
    with get_db() as conn:
        rows = conn.execute("SELECT * FROM dl_plates ORDER BY updated DESC, id DESC").fetchall()
    return {"items": [_plate_row(r) for r in rows]}


@router.get("/plates/{pid}")
def get_plate(pid: int):
    with get_db() as conn:
        row = conn.execute("SELECT * FROM dl_plates WHERE id=?", (pid,)).fetchone()
    if not row:
        raise HTTPException(404, "Plate run not found")
    return _plate_row(row, True)


class PlatePatch(BaseModel):
    name: Optional[str] = None
    project: Optional[str] = None
    settings: Optional[dict] = None


@router.put("/plates/{pid}")
def update_plate(pid: int, b: PlatePatch):
    with get_db() as conn:
        row = conn.execute("SELECT * FROM dl_plates WHERE id=?", (pid,)).fetchone()
        if not row:
            raise HTTPException(404, "Plate run not found")
        name = row["name"] if b.name is None else b.name.strip()
        if not name:
            raise HTTPException(400, "Give the run a name")
        project = row["project"] if b.project is None else b.project.strip()
        settings = row["settings"]
        if b.settings is not None:
            s = json.dumps(b.settings)
            if len(s) > 400_000:
                raise HTTPException(400, "Those settings are too large")
            settings = s
        conn.execute("UPDATE dl_plates SET name=?, project=?, settings=?, updated=? WHERE id=?", (name, project, settings, datetime.now().isoformat(timespec="seconds"), pid))
        conn.commit()
        row = conn.execute("SELECT * FROM dl_plates WHERE id=?", (pid,)).fetchone()
    return _plate_row(row, True)


@router.delete("/plates/{pid}")
def delete_plate(pid: int):
    with get_db() as conn:
        if not conn.execute("SELECT 1 FROM dl_plates WHERE id=?", (pid,)).fetchone():
            raise HTTPException(404, "Plate run not found")
        conn.execute("DELETE FROM dl_plates WHERE id=?", (pid,))
        conn.commit()
    return {"deleted": pid}
