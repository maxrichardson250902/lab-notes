"""DNA numbering: the next free number, and moving an entry within a numbered run.

Names in the DNA manager are often "a prefix and a number" (MR92, pMR12, gMR5). Two things here:

* next_number(): the next number to hand out for a prefix is ONE MORE THAN THE HIGHEST NUMBER IN USE. The save routes used to take the most recently
  created row with that prefix and add one, which is wrong as soon as numbers were created out of order (MR112 made before MR92: "the end of the list" was MR92).
* reorder: drag an entry to a new place in the numbering and the entries it passes shift, like a queue. The NUMBERS IN USE stay the same (gaps stay gaps):
  the moved entry takes the number of the place it was dropped on, and the entries between move one place along into the numbers that open up.
  Only the names change (two-phase update, so no transient clash). The server works the plan out from the database, and a preview call changes nothing.
"""
import re
from datetime import datetime
from typing import List, Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from core.database import get_db

router = APIRouter(prefix="/api", tags=["dna_order"])

TABLES = {"primers": "primers", "plasmids": "plasmids", "gblocks": "gblocks", "kit_parts": "kit_parts", "parts": "parts"}
_TAIL_NUM = re.compile(r"^(.*?)(\d+)$")


def numbered(name):
    """(prefix, number) when the name is a prefix followed by a plain number (no leading zero), otherwise None."""
    m = _TAIL_NUM.match(name or "")
    if not m:
        return None
    digits = m.group(2)
    if digits != str(int(digits)):
        return None
    return m.group(1), int(digits)


def _like(prefix):
    return prefix.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def next_number(conn, table, prefix):
    """One more than the highest number that follows `prefix` in this table's names (1 when there are none). `table` must be one of TABLES' values."""
    if table not in TABLES.values():
        raise ValueError("unknown table")
    rx = re.compile(re.escape(prefix) + r"(\d+)", re.I)
    best = 0
    for r in conn.execute("SELECT name FROM %s WHERE name LIKE ? ESCAPE '\\'" % table, (_like(prefix) + "%",)).fetchall():
        m = rx.match(r["name"] or "")
        if m:
            best = max(best, int(m.group(1)))
    return best + 1


def _rename_two_phase(conn, table, pairs):
    """pairs: [(id, new_name)]. First every row to a unique temporary name, then to its final one, so no UNIQUE clash can happen half-way."""
    stamp = datetime.utcnow().timestamp()
    for rid, _ in pairs:
        conn.execute("UPDATE %s SET name=? WHERE id=?" % table, ("__order_tmp_%s_%s" % (rid, stamp), rid))
    for rid, new in pairs:
        conn.execute("UPDATE %s SET name=? WHERE id=?" % table, (new, rid))


def _check_new_names(rows, pairs):
    """pairs: [(id, new_name)]. Refuse if the names this operation WOULD CREATE clash with each other or with an entry it leaves alone.
    Duplicates that were already in the table (the update routes allow them) are not this operation's business and must not block it."""
    moving = {i for i, _ in pairs}
    taken = {r["name"] for r in rows if r["id"] not in moving}
    news = [n for _, n in pairs]
    if len(set(news)) != len(news) or any(n in taken for n in news):
        raise HTTPException(409, "That would give two entries the same name. Nothing was changed.")


class ReorderBody(BaseModel):
    table: str
    id: int                       # the entry that is moved
    target_id: int                # the entry whose place it takes
    execute: bool = False         # False = only work out what would change


def _plan(rows, item_id, target_id):
    byid = {r["id"]: r["name"] for r in rows}
    if item_id not in byid or target_id not in byid:
        raise HTTPException(404, "Entry not found")
    src, dst = numbered(byid[item_id]), numbered(byid[target_id])
    if not src:
        raise HTTPException(400, "%s is not a prefix followed by a number, so it cannot be moved in the numbering." % byid[item_id])
    if not dst or dst[0] != src[0]:
        raise HTTPException(400, "Move it within the same prefix (%s...). %s is not in that run." % (src[0], byid[target_id]))
    prefix = src[0]
    group = sorted((numbered(n)[1], i) for i, n in byid.items() if numbered(n) and numbered(n)[0] == prefix)
    ids = [i for _, i in group]
    nums = [n for n, _ in group]
    i, j = ids.index(item_id), ids.index(target_id)
    if i == j:
        return prefix, [], group
    order = ids[:]
    order.pop(i)
    order.insert(j, item_id)                  # the moved entry ends up where the target was; the ones it passed shift one place
    changes = []
    for k in range(min(i, j), max(i, j) + 1):
        rid, new = order[k], "%s%d" % (prefix, nums[k])
        if new != byid[rid]:
            changes.append({"id": rid, "old_name": byid[rid], "new_name": new})
    return prefix, changes, group


@router.post("/dna/reorder")
def reorder(body: ReorderBody):
    table = TABLES.get(body.table)
    if not table:
        raise HTTPException(400, "table must be one of %s" % list(TABLES))
    with get_db() as conn:
        rows = conn.execute("SELECT id, name, project FROM %s" % table).fetchall()
        prefix, changes, group = _plan(rows, body.id, body.target_id)
        names = {r["id"]: r["name"] for r in rows}
        try:                                                          # a move into another hundred carries the project of that hundred (see dna_blocks)
            from features.dna_blocks.router import adjust_projects
            adjust_projects(conn, table, prefix, changes, {r["id"]: (r["project"] or "") for r in rows})
        except Exception:
            for c in changes:
                c.setdefault("old_project", None); c.setdefault("new_project", None)
        _check_new_names(rows, [(c["id"], c["new_name"]) for c in changes])
        if body.execute and changes:
            _rename_two_phase(conn, table, [(c["id"], c["new_name"]) for c in changes])
            for c in changes:
                if c.get("new_project") is not None and c["new_project"] != c["old_project"]:
                    conn.execute("UPDATE %s SET project=? WHERE id=?" % table, (c["new_project"], c["id"]))
            conn.commit()
    return {"ok": True, "preview": not body.execute, "prefix": prefix, "changes": changes, "run_size": len(group), "renamed": len(changes) if body.execute else 0}


class RenameItem(BaseModel):
    id: int
    name: str
    project: Optional[str] = None          # given: the project is put back as well (undoing a move that changed it)


class RenameBatch(BaseModel):
    table: str
    renames: List[RenameItem]


@router.post("/dna/rename-batch")
def rename_batch(body: RenameBatch):
    """Rename several entries at once (used to undo a move). Refused as a whole if the result would give two entries the same name."""
    table = TABLES.get(body.table)
    if not table:
        raise HTTPException(400, "table must be one of %s" % list(TABLES))
    if not body.renames or len(body.renames) > 5000:
        raise HTTPException(400, "Nothing to rename (or too many at once)")
    with get_db() as conn:
        rows = conn.execute("SELECT id, name FROM %s" % table).fetchall()
        known = {r["id"] for r in rows}
        for it in body.renames:
            if it.id not in known:
                raise HTTPException(404, "Entry %s not found" % it.id)
            nm = (it.name or "").strip()
            if not nm or len(nm) > 200:
                raise HTTPException(400, "A name is empty or too long")
        _check_new_names(rows, [(it.id, (it.name or "").strip()) for it in body.renames])
        _rename_two_phase(conn, table, [(it.id, (it.name or "").strip()) for it in body.renames])
        for it in body.renames:
            if it.project is not None:
                conn.execute("UPDATE %s SET project=? WHERE id=?" % table, (it.project.strip(), it.id))
        conn.commit()
    return {"ok": True, "renamed": len(body.renames)}
