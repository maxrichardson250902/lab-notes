"""Repeating reminders (reminder-series v1).

"Every day this week" used to post SEVEN reminders, one per day: the first became overdue, the next day the second did, and they stacked up. A repeating reminder is ONE row:
  due_date      the first day
  repeat_until  the last day (blank = not repeating)
While today is inside the range it is "due today" (never overdue); only after the last day does it become overdue; it stays on the list until it is ticked, and ticking it
finishes every day that is left (it is one reminder, so there is nothing else to check off). The existing PUT /api/reminders/{id} (done, text, ...) works on it as on any reminder.

POST /api/reminders/series            {text, start, until, group_name?, priority?, notes?}  -> the reminder (until <= start makes an ordinary one-day reminder)
PUT  /api/reminders/{id}/repeat       {repeat_until: "YYYY-MM-DD" | null}                   -> change or remove the repeat (never before the first day)
GET  /api/reminders/merge-repeats     ?min_days=3                                           -> the sets of identical daily copies it would fold together (changes nothing)
POST /api/reminders/merge-repeats     {min_days: 3}                                         -> does it: the earliest of each set becomes the repeating reminder, the others are deleted

A "set" = open (not done) manual reminders with the SAME text, project, priority and notes on CONSECUTIVE days, at least min_days of them. Done ones, pipeline-linked ones and ones that
are already repeating are left alone.
"""
import re
from datetime import date, datetime, timedelta
from typing import Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from core.database import get_db, register_seed, ensure_column

register_seed(lambda conn: ensure_column(conn, "reminders", "repeat_until", "TEXT DEFAULT NULL"))

router = APIRouter(prefix="/api", tags=["reminder_series"])
_DAY = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_PRIO = {"high", "med", "low"}
MAX_DAYS = 400


def _day(s, what):
    if not s or not _DAY.match(str(s)):
        raise HTTPException(400, "%s must look like 2026-12-14" % what)
    try:
        return date.fromisoformat(s)
    except ValueError:
        raise HTTPException(400, "%s is not a real date" % what)


def _ensure(conn):
    ensure_column(conn, "reminders", "repeat_until", "TEXT DEFAULT NULL")


class SeriesBody(BaseModel):
    text: str
    start: str
    until: Optional[str] = None
    group_name: Optional[str] = None
    priority: Optional[str] = "med"
    notes: Optional[str] = None
    source: Optional[str] = "manual"


@router.post("/reminders/series")
def add_series(body: SeriesBody):
    text = (body.text or "").strip()
    if not text:
        raise HTTPException(400, "Add some text")
    a = _day(body.start, "start")
    b = _day(body.until, "until") if body.until else a
    if b < a:
        raise HTTPException(400, "The last day is before the first day")
    if (b - a).days + 1 > MAX_DAYS:
        raise HTTPException(400, "A repeating reminder can run for at most %d days" % MAX_DAYS)
    prio = (body.priority or "med").lower()
    prio = prio if prio in _PRIO else "med"
    gn = body.group_name.strip() if body.group_name else None
    notes = body.notes.strip() if body.notes else None
    now = datetime.utcnow().isoformat()
    with get_db() as conn:
        _ensure(conn)
        cur = conn.execute("INSERT INTO reminders (text,due_date,done,source,group_name,priority,notes,created,repeat_until) VALUES (?,?,0,?,?,?,?,?,?)",
                           (text, a.isoformat(), body.source or "manual", gn, prio, notes, now, b.isoformat() if b > a else None))
        conn.commit()
        row = dict(conn.execute("SELECT * FROM reminders WHERE id=?", (cur.lastrowid,)).fetchone())
    row["days"] = (b - a).days + 1
    return row


class RepeatBody(BaseModel):
    repeat_until: Optional[str] = None


@router.put("/reminders/{reminder_id}/repeat")
def set_repeat(reminder_id: int, body: RepeatBody):
    with get_db() as conn:
        _ensure(conn)
        r = conn.execute("SELECT id, due_date FROM reminders WHERE id=?", (reminder_id,)).fetchone()
        if not r:
            raise HTTPException(404, "Not found")
        until = (body.repeat_until or "").strip()
        if until:
            u = _day(until, "repeat_until")
            if not r["due_date"]:
                raise HTTPException(400, "Give the reminder a first day before making it repeat")
            if u < date.fromisoformat(r["due_date"]):
                raise HTTPException(400, "The last day is before the first day")
            if (u - date.fromisoformat(r["due_date"])).days + 1 > MAX_DAYS:
                raise HTTPException(400, "A repeating reminder can run for at most %d days" % MAX_DAYS)
            if u == date.fromisoformat(r["due_date"]):
                until = ""
            else:
                until = u.isoformat()
        conn.execute("UPDATE reminders SET repeat_until=? WHERE id=?", (until or None, reminder_id))
        conn.commit()
        return dict(conn.execute("SELECT * FROM reminders WHERE id=?", (reminder_id,)).fetchone())


def _sets(conn, min_days):
    rows = conn.execute("""SELECT id, text, due_date, group_name, priority, notes FROM reminders
                           WHERE kind='reminder' AND done=0 AND due_date IS NOT NULL AND due_date != ''
                             AND (repeat_until IS NULL OR repeat_until='') AND pipeline_step_id IS NULL
                             AND (source IS NULL OR source IN ('manual',''))
                           ORDER BY due_date, id""").fetchall()
    buckets = {}
    for r in rows:
        key = ((r["text"] or "").strip().lower(), (r["group_name"] or "").strip().lower(), r["priority"] or "med", (r["notes"] or "").strip())
        buckets.setdefault(key, []).append(r)
    out = []
    for key, items in buckets.items():
        seen, run = set(), []
        uniq = []
        for r in items:                                              # one per day: a second copy on the same day is not part of a run
            if r["due_date"] in seen:
                continue
            seen.add(r["due_date"])
            uniq.append(r)
        for r in uniq:
            d = date.fromisoformat(r["due_date"])
            if run and (d - date.fromisoformat(run[-1]["due_date"])).days == 1:
                run.append(r)
            else:
                if len(run) >= min_days:
                    out.append(run)
                run = [r]
        if len(run) >= min_days:
            out.append(run)
    sets = []
    for run in out:
        sets.append({"text": run[0]["text"], "group_name": run[0]["group_name"], "ids": [x["id"] for x in run], "start": run[0]["due_date"], "until": run[-1]["due_date"], "days": len(run)})
    sets.sort(key=lambda s: (s["start"], s["text"]))
    return sets


@router.get("/reminders/merge-repeats")
def merge_preview(min_days: int = 3):
    with get_db() as conn:
        _ensure(conn)
        return {"sets": _sets(conn, max(2, min(int(min_days or 3), 30)))}


class MergeBody(BaseModel):
    min_days: Optional[int] = 3


@router.post("/reminders/merge-repeats")
def merge_apply(body: MergeBody):
    with get_db() as conn:
        _ensure(conn)
        sets = _sets(conn, max(2, min(int(body.min_days or 3), 30)))
        removed = 0
        for s in sets:
            keep, rest = s["ids"][0], s["ids"][1:]
            conn.execute("UPDATE reminders SET repeat_until=? WHERE id=?", (s["until"], keep))
            for rid in rest:
                conn.execute("DELETE FROM reminders WHERE id=?", (rid,))
                removed += 1
        conn.commit()
        return {"merged": len(sets), "removed": removed, "sets": sets}
