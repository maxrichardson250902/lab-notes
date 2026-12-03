"""Project merge: turn several project names into one, everywhere the name is stored.

A project is just a text name in many places (notebook entries, workflow day documents, DNA items, plans, hours,
reminders, ...). Merging rewrites every one of them to the final name inside ONE database transaction, after taking
a snapshot of the database, so it either fully happens or not at all.

  POST /api/projects/merge/preview   {sources:[...], target:"..."}   -> what WOULD change (nothing is written)
  POST /api/projects/merge           {sources:[...], target:"..."}   -> do it (snapshot first, all-or-nothing)
  GET  /api/projects/merge/log                                        -> the last merges
"""
import glob, html, json, os, re, sqlite3
from datetime import datetime
from typing import List

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from core.database import DB_PATH, get_db, register_table

register_table("project_merges", """CREATE TABLE IF NOT EXISTS project_merges (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    merged_at    TEXT NOT NULL,
    target       TEXT NOT NULL,
    sources_json TEXT NOT NULL,
    changes_json TEXT NOT NULL,
    backup       TEXT NOT NULL DEFAULT '')""")

router = APIRouter(prefix="/api", tags=["project_merge"])

BACKUP_DIR = "/data/backups"
KEEP_BACKUPS = 5

# (table, column, label): plain text columns holding a project name. Missing tables/columns are skipped.
TEXT_COLUMNS = [
    ("entries",          "group_name", "Notebook entries (legacy)"),
    ("workflow_entries", "group_name", "Workflow entries (legacy)"),
    ("reminders",        "group_name", "Reminders"),
    ("time_events",      "group_name", "Timed events"),
    ("active_runs",      "group_name", "Protocol runs in progress"),
    ("protocol_runs",    "group_name", "Protocol runs"),
    ("primers",          "project",    "Primers"),
    ("plasmids",         "project",    "Plasmids"),
    ("gblocks",          "project",    "gBlocks"),
    ("kit_parts",        "project",    "Kit parts"),
    ("parts",            "project",    "Parts"),
    ("plans",            "project",    "Plans"),
    ("hours_entries",    "project",    "Hours entries"),
]
# One row per project (UNIQUE): if the final project already has one it is kept and the others are dropped.
UNIQUE_TABLES = [
    ("project_summaries", "Project summary"),
    ("pipeline_memory",   "Pipeline memory"),
]
# day_documents holds the workflow/planning/analysis HTML; blocks carry data-groups="a,b".
DOC_COLUMNS = [
    ("content",           "Workflow blocks"),
    ("planning_content",  "Planning blocks"),
    ("analysis_content",  "Analysis blocks"),
]
TAG_RE = re.compile(r'(data-groups=")([^"]*)(")')


class MergeBody(BaseModel):
    sources: List[str]
    target: str


def _has_table(conn, t):
    return conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (t,)).fetchone() is not None


def _has_col(conn, t, c):
    return any(r[1] == c for r in conn.execute(f"PRAGMA table_info({t})"))


def _clean(body: MergeBody):
    target = (body.target or "").strip()
    if not target:
        raise HTTPException(400, "Choose the final project name.")
    if "," in target:
        raise HTTPException(400, "A project name can't contain a comma (commas separate the projects on a block).")
    if len(target) > 200 or re.search(r"[\x00-\x1f]", target):
        raise HTTPException(400, "That project name isn't valid.")
    srcs, seen = [], set()
    for s in body.sources or []:
        s = (s or "").strip()
        if s and s != target and s not in seen:
            seen.add(s)
            srcs.append(s)
    if not srcs:
        raise HTTPException(400, "Nothing to merge: pick at least one project other than the final one.")
    if len(srcs) > 200:
        raise HTTPException(400, "Too many projects at once (200 max).")
    return srcs, target


def _rewrite_tags(text, src_canon, target_canon):
    """Replace source names inside data-groups="..." lists. Tags that don't contain a source are left byte-for-byte alone."""
    changed = 0

    def sub(m):
        nonlocal changed
        toks = [html.unescape(t.strip()) for t in m.group(2).split(",") if t.strip()]
        out, seen, hit = [], set(), False
        for t in toks:
            t2 = target_canon if t in src_canon else t
            hit = hit or (t2 != t)
            if t2 not in seen:
                seen.add(t2)
                out.append(t2)
        if not hit:
            return m.group(0)
        changed += 1
        return m.group(1) + ",".join(html.escape(x) for x in out) + m.group(3)

    return TAG_RE.sub(sub, text), changed


def _run(conn, srcs, target, apply):
    ph = ",".join("?" * len(srcs))
    changes, warnings = [], []
    now = datetime.utcnow().isoformat()

    for table, col, label in TEXT_COLUMNS:
        if not (_has_table(conn, table) and _has_col(conn, table, col)):
            continue
        # rows named like a source, or like the final name with stray spaces ("Fe-binding "): everything except an exact match
        where, params = f"TRIM({col}) IN ({ph},?) AND {col} != ?", srcs + [target, target]
        n = conn.execute(f"SELECT COUNT(*) FROM {table} WHERE {where}", params).fetchone()[0]
        if n and apply:
            conn.execute(f"UPDATE {table} SET {col}=? WHERE {where}", [target] + params)
        if n:
            changes.append({"label": label, "table": table, "count": n})

    for table, label in UNIQUE_TABLES:
        if not (_has_table(conn, table) and _has_col(conn, table, "group_name")):
            continue
        n = conn.execute(f"SELECT COUNT(*) FROM {table} WHERE TRIM(group_name) IN ({ph})", srcs).fetchone()[0]
        if not n:
            continue
        has_target = conn.execute(f"SELECT 1 FROM {table} WHERE TRIM(group_name)=?", (target,)).fetchone() is not None
        if apply:
            if not has_target:
                conn.execute(f"UPDATE {table} SET group_name=? WHERE rowid=(SELECT rowid FROM {table} "
                             f"WHERE TRIM(group_name) IN ({ph}) ORDER BY rowid LIMIT 1)", [target] + srcs)
            conn.execute(f"DELETE FROM {table} WHERE TRIM(group_name) IN ({ph})", srcs)
        changes.append({"label": label, "table": table, "count": n,
                        "note": "the final project's own is kept" if has_target else "carried over to the final project"})

    if _has_table(conn, "day_documents"):
        src_c, tgt_c = {html.unescape(s) for s in srcs}, html.unescape(target)
        cols = [c for c, _ in DOC_COLUMNS if _has_col(conn, "day_documents", c)]
        tags = {c: 0 for c in cols}
        days = {c: set() for c in cols}
        for r in conn.execute("SELECT date, " + ",".join(cols) + " FROM day_documents").fetchall():
            for c in cols:
                v = r[c] or ""
                if "data-groups=" not in v:
                    continue
                new, n = _rewrite_tags(v, src_c, tgt_c)
                if n:
                    tags[c] += n
                    days[c].add(r["date"])
                    if apply:
                        conn.execute(f"UPDATE day_documents SET {c}=? WHERE date=?", (new, r["date"]))
        for c, label in DOC_COLUMNS:
            if tags.get(c):
                changes.append({"label": label, "table": "day_documents", "count": tags[c], "days": len(days[c])})

    if _has_table(conn, "projects"):
        reg = conn.execute(f"SELECT * FROM projects WHERE TRIM(name) IN ({ph},?) AND name != ?", srcs + [target, target]).fetchall()
        tgt_row = conn.execute("SELECT * FROM projects WHERE name=?", (target,)).fetchone()
        if apply:
            best_color = next((r["color_override"] for r in reg if r["color_override"]), None)
            best_desc = next((r["description"] for r in reg if (r["description"] or "").strip()), "")
            if tgt_row is None:
                conn.execute("INSERT INTO projects (name, color_override, description, created, updated) VALUES (?,?,?,?,?)",
                             (target, best_color, best_desc, now, now))
            else:
                if not tgt_row["color_override"] and best_color:
                    conn.execute("UPDATE projects SET color_override=?, updated=? WHERE name=?", (best_color, now, target))
                if not (tgt_row["description"] or "").strip() and best_desc:
                    conn.execute("UPDATE projects SET description=?, updated=? WHERE name=?", (best_desc, now, target))
            conn.execute(f"DELETE FROM projects WHERE TRIM(name) IN ({ph},?) AND name != ?", srcs + [target, target])
        if reg:
            changes.append({"label": "Project settings (colour and description)", "table": "projects", "count": len(reg)})

    if _has_table(conn, "pipelines") and _has_col(conn, "pipelines", "name"):
        n = conn.execute(f"SELECT COUNT(*) FROM pipelines WHERE TRIM(name) IN ({ph})", srcs).fetchone()[0]
        if n:
            warnings.append(f"{n} pipeline(s) have the same name as a merged project. Pipelines are left alone, so that name "
                            "can reappear in the project list.")

    rows = sum(c["count"] for c in changes if c["table"] != "projects")
    return {"target": target, "sources": srcs, "changes": changes, "total": rows, "warnings": warnings,
            "notes": ["If the Workflow view is open in another tab or on another device, reload it after merging. "
                      "Otherwise its next autosave can write the old project names back."]}


def _backup():
    os.makedirs(BACKUP_DIR, exist_ok=True)
    path = os.path.join(BACKUP_DIR, f"pre-merge-{datetime.utcnow():%Y%m%d-%H%M%S-%f}.db")
    src, dst = sqlite3.connect(DB_PATH), sqlite3.connect(path)
    try:
        src.backup(dst)
    finally:
        dst.close()
        src.close()
    for old in sorted(glob.glob(os.path.join(BACKUP_DIR, "pre-merge-*.db")))[:-KEEP_BACKUPS]:
        try:
            os.remove(old)
        except OSError:
            pass
    return path


@router.post("/projects/merge/preview")
def merge_preview(body: MergeBody):
    srcs, target = _clean(body)
    with get_db() as conn:
        return _run(conn, srcs, target, apply=False)


@router.post("/projects/merge")
def merge_projects(body: MergeBody):
    srcs, target = _clean(body)
    backup = _backup()
    with get_db() as conn:
        try:
            result = _run(conn, srcs, target, apply=True)
            conn.execute("INSERT INTO project_merges (merged_at, target, sources_json, changes_json, backup) VALUES (?,?,?,?,?)",
                         (datetime.utcnow().isoformat(), target, json.dumps(srcs), json.dumps(result["changes"]), backup))
            conn.commit()
        except Exception as e:
            conn.rollback()
            raise HTTPException(500, f"The merge failed and nothing was changed: {e}")
    result["backup"] = backup
    return result


@router.get("/projects/merge/log")
def merge_log(limit: int = 20):
    with get_db() as conn:
        rows = conn.execute("SELECT * FROM project_merges ORDER BY id DESC LIMIT ?", (max(1, min(limit, 200)),)).fetchall()
    return {"merges": [dict(r) for r in rows]}
