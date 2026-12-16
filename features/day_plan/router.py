"""Planning ahead (day-plan v1): protocols and tasks planned for a day, which become a Run button and tick boxes in Workflow when the day arrives.

The plan already existed as "daily plan" items (rows of the reminders table with kind='daily_plan' and a plan_date: GET/POST /api/daily-plan, rollover of undone items to today, shown on the Reminders page,
and ticking one logs a task-done line into that day's Workflow document). It was only ever for TODAY (the Planning tab pinned every line to today). This module adds what a plan for a FUTURE day needs:

  plan_type    'task' (default: what was there) or 'protocol'
  protocol_id  the protocol to run; group_name is the project; plan_uses (JSON list) the DNA it uses; notes the note; pipeline_step_id the pipeline stage it belongs to
  run_key      'run_<runId>' once the Run button started it

POST /api/day-plan/protocol              {plan_date, protocol_id, project?, uses?, note?, pipeline_step_id?}   plan a protocol for a day (any date)
PUT  /api/day-plan/{id}/move             {plan_date}                                                           move an open item to another day
PUT  /api/day-plan/{id}/run              {run_key}                                                             the Run button started it
POST /api/day-plan/{id}/tick             {done}                                                                tick / untick WITHOUT logging a line (the run's own completion block is the record)
POST /api/day-plan/run-finished          {run_key, protocol_id, project, run_date}                             a run was saved: tick the item it was started from; else the ONE open item for that protocol (and project) that day
GET  /api/day-plan/upcoming              ?days=21                                                              how many open items each coming day has
GET  /api/day-plan/by-step               ?step_id=                                                             open items planned for a pipeline stage
Rolling over (existing) only moves items dated BEFORE today, so plans for coming days are never touched.
"""
import json
import re
from datetime import datetime, date, timedelta
from typing import List, Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from core.database import get_db, register_seed, ensure_column

for _c, _d in (("plan_type", "TEXT NOT NULL DEFAULT 'task'"), ("protocol_id", "INTEGER"), ("plan_uses", "TEXT NOT NULL DEFAULT '[]'"), ("run_key", "TEXT")):
    register_seed(lambda conn, c=_c, d=_d: ensure_column(conn, "reminders", c, d))

router = APIRouter(prefix="/api", tags=["day_plan"])
_DAY = re.compile(r"^\d{4}-\d{2}-\d{2}$")
MAX_AHEAD = 400


def _ensure(conn):
    for c, d in (("plan_type", "TEXT NOT NULL DEFAULT 'task'"), ("protocol_id", "INTEGER"), ("plan_uses", "TEXT NOT NULL DEFAULT '[]'"), ("run_key", "TEXT")):
        ensure_column(conn, "reminders", c, d)


def _day(s):
    if not s or not _DAY.match(str(s)):
        raise HTTPException(400, "The day must look like 2026-12-17")
    try:
        d = date.fromisoformat(s)
    except ValueError:
        raise HTTPException(400, "That is not a real date")
    if d > date.today() + timedelta(days=MAX_AHEAD):
        raise HTTPException(400, "That is more than %d days away" % MAX_AHEAD)
    return d


def _names(v):
    items = v if isinstance(v, list) else re.split(r"[,;\n]|\band\b|&|\+", str(v or ""))
    out = []
    for x in items:
        x = re.sub(r"^\s*(primers?|plasmids?|templates?|gblocks?|dna)\b[:\s]*", "", str(x).strip(), flags=re.I).strip(" .")
        if x and x.lower() not in ("none", "n/a", "-") and x not in out:
            out.append(x)
    return out


def _item(conn, item_id):
    r = conn.execute("SELECT * FROM reminders WHERE id=? AND kind='daily_plan'", (item_id,)).fetchone()
    if not r:
        raise HTTPException(404, "Not found")
    return r


class ProtoBody(BaseModel):
    plan_date: str
    protocol_id: int
    project: Optional[str] = ""
    uses: Optional[object] = None
    note: Optional[str] = ""
    pipeline_step_id: Optional[int] = None


@router.post("/day-plan/protocol")
def plan_protocol(body: ProtoBody):
    d = _day(body.plan_date)
    with get_db() as conn:
        _ensure(conn)
        p = conn.execute("SELECT id, title FROM protocols WHERE id=?", (body.protocol_id,)).fetchone()
        if not p:
            raise HTTPException(404, "That protocol does not exist")
        project, uses = (body.project or "").strip(), _names(body.uses or [])
        if body.pipeline_step_id:
            st = conn.execute("SELECT s.project, s.dna, p.name AS pname FROM pipeline_steps s JOIN pipelines p ON p.id=s.pipeline_id WHERE s.id=?", (body.pipeline_step_id,)).fetchone()
            if not st:
                raise HTTPException(404, "That pipeline stage does not exist")
            project = project or (st["project"] or st["pname"] or "")
            if not uses:
                try:
                    uses = json.loads(st["dna"] or "[]")
                except ValueError:
                    uses = []
        cur = conn.execute("INSERT INTO reminders (text, done, kind, plan_date, source, priority, created, group_name, notes, pipeline_step_id, plan_type, protocol_id, plan_uses) VALUES (?,0,'daily_plan',?,?,?,?,?,?,?,'protocol',?,?)",
                           (p["title"], d.isoformat(), "plan:protocol", "med", datetime.utcnow().isoformat(), project or None, (body.note or "").strip() or None, body.pipeline_step_id, p["id"], json.dumps(uses)))
        conn.commit()
        return dict(conn.execute("SELECT * FROM reminders WHERE id=?", (cur.lastrowid,)).fetchone())


class MoveBody(BaseModel):
    plan_date: str


@router.put("/day-plan/{item_id}/move")
def move_item(item_id: int, body: MoveBody):
    d = _day(body.plan_date)
    with get_db() as conn:
        r = _item(conn, item_id)
        if r["done"]:
            raise HTTPException(400, "A ticked item stays on the day it was done")
        conn.execute("UPDATE reminders SET plan_date=? WHERE id=?", (d.isoformat(), item_id))
        conn.commit()
        return dict(conn.execute("SELECT * FROM reminders WHERE id=?", (item_id,)).fetchone())


class RunBody(BaseModel):
    run_key: Optional[str] = None


@router.put("/day-plan/{item_id}/run")
def set_run(item_id: int, body: RunBody):
    with get_db() as conn:
        _ensure(conn)
        _item(conn, item_id)
        conn.execute("UPDATE reminders SET run_key=? WHERE id=?", (body.run_key or None, item_id))
        conn.commit()
        return dict(conn.execute("SELECT * FROM reminders WHERE id=?", (item_id,)).fetchone())


class TickBody(BaseModel):
    done: bool = True


def _tick(conn, r, done):
    conn.execute("UPDATE reminders SET done=? WHERE id=?", (1 if done else 0, r["id"]))
    if r["pipeline_step_id"]:
        try:
            from features.reminders.router import _mark_step_status
            _mark_step_status(conn, r["pipeline_step_id"], "done" if done else "pending")
        except Exception:
            pass


@router.post("/day-plan/{item_id}/tick")
def tick_item(item_id: int, body: TickBody):
    with get_db() as conn:
        r = _item(conn, item_id)
        _tick(conn, r, body.done)
        conn.commit()
        return dict(conn.execute("SELECT * FROM reminders WHERE id=?", (item_id,)).fetchone())


class FinishedBody(BaseModel):
    run_key: str
    protocol_id: Optional[int] = None
    project: Optional[str] = ""
    run_date: Optional[str] = ""


@router.post("/day-plan/run-finished")
def run_finished(body: FinishedBody):
    """A run was saved. The item the Run button started is ticked; otherwise, if exactly ONE open protocol item for that protocol (and project, when both name one) is planned for that day, it is ticked."""
    day = body.run_date if (body.run_date and _DAY.match(body.run_date)) else date.today().isoformat()
    with get_db() as conn:
        _ensure(conn)
        r = conn.execute("SELECT * FROM reminders WHERE kind='daily_plan' AND run_key=? AND done=0", (body.run_key,)).fetchone()
        how = "started"
        if not r and body.protocol_id:
            cands = conn.execute("SELECT * FROM reminders WHERE kind='daily_plan' AND plan_type='protocol' AND done=0 AND run_key IS NULL AND protocol_id=? AND plan_date=?", (body.protocol_id, day)).fetchall()
            pj = (body.project or "").strip().lower()
            cands = [c for c in cands if not pj or not (c["group_name"] or "").strip() or (c["group_name"] or "").strip().lower() == pj]
            if len(cands) == 1:
                r, how = cands[0], "matched"
                conn.execute("UPDATE reminders SET run_key=? WHERE id=?", (body.run_key, r["id"]))
        if not r:
            return {"status": "none"}
        _tick(conn, r, True)
        conn.commit()
        return {"status": "ticked", "how": how, "item": dict(conn.execute("SELECT * FROM reminders WHERE id=?", (r["id"],)).fetchone())}


@router.get("/day-plan/upcoming")
def upcoming(days: int = 21, start: str = ""):
    s = date.fromisoformat(start) if start and _DAY.match(start) else date.today()
    e = s + timedelta(days=max(1, min(days, MAX_AHEAD)))
    with get_db() as conn:
        _ensure(conn)
        rows = conn.execute("SELECT plan_date, COUNT(*) n, SUM(CASE WHEN plan_type='protocol' THEN 1 ELSE 0 END) p FROM reminders WHERE kind='daily_plan' AND done=0 AND plan_date>=? AND plan_date<=? GROUP BY plan_date ORDER BY plan_date",
                            (s.isoformat(), e.isoformat())).fetchall()
        return {"days": [{"date": r["plan_date"], "items": r["n"], "protocols": r["p"] or 0} for r in rows]}


@router.get("/day-plan/by-step")
def by_step(step_id: int):
    with get_db() as conn:
        _ensure(conn)
        return {"items": [dict(r) for r in conn.execute("SELECT * FROM reminders WHERE kind='daily_plan' AND pipeline_step_id=? AND done=0 ORDER BY plan_date", (step_id,)).fetchall()]}
