"""Assembly history + a Pending DNA list.

History  : every design made in the Assembly Designer (Gibson, Golden Gate, Digest-Ligate, and the two Run simulators) is recorded so it
           can be reopened later or its parts sent on without redoing it.
           GET /api/assembly-history[?mode=]   GET /api/assembly-history/{id}   POST /api/assembly-history   DELETE /api/assembly-history/{id}
Pending  : designed DNA that is NOT in the real lists yet (e.g. you only want to order the critical primers first). Each item remembers the
           design it came from. Release moves it into the real primer / gBlock / part lists (a clash with an existing name is refused, never
           overwritten).
           GET /api/pending   POST /api/pending   PATCH /api/pending/{id}   POST /api/pending/delete   POST /api/pending/release
"""
import json
import re
import sqlite3
import time
from typing import List, Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from core.database import get_db

router = APIRouter(prefix="/api", tags=["assembly_log"])
MAX_BYTES = 3_000_000
KEEP = 300
KINDS = ("primer", "gblock", "part", "plasmid")
LIB_TABLE = {"primer": "primers", "gblock": "gblocks", "part": "parts", "plasmid": "plasmids"}


def _cl():
    from features.cloning import router as cl
    return cl


def _now():
    return time.strftime("%Y-%m-%d %H:%M:%S")


def _init(conn):
    conn.execute("""CREATE TABLE IF NOT EXISTS pending_dna (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'primer',
        sequence TEXT NOT NULL, description TEXT DEFAULT '', project TEXT DEFAULT '', source_mode TEXT DEFAULT '', source_title TEXT DEFAULT '',
        history_id INTEGER, notes TEXT DEFAULT '', created TEXT, updated TEXT)""")
    for col in ("annotations TEXT", "topology TEXT"):                                  # a pending plasmid keeps its features
        try:
            conn.execute("ALTER TABLE pending_dna ADD COLUMN " + col)
        except sqlite3.OperationalError:
            pass
    conn.execute("""CREATE TABLE IF NOT EXISTS assembly_history (id INTEGER PRIMARY KEY AUTOINCREMENT, mode TEXT NOT NULL, title TEXT NOT NULL, dedupe_key TEXT,
        ts INTEGER, created TEXT, summary TEXT, data TEXT NOT NULL)""")


# ---- Pending ----------------------------------------------------------------------------------------------------------------------
class PendingItem(BaseModel):
    name: str
    kind: Optional[str] = "primer"
    sequence: str
    description: Optional[str] = ""
    project: Optional[str] = ""
    source_mode: Optional[str] = ""
    source_title: Optional[str] = ""
    history_id: Optional[int] = None
    notes: Optional[str] = ""
    annotations: Optional[List[dict]] = None
    topology: Optional[str] = None


class PendingBatch(BaseModel):
    items: List[PendingItem]


class PendingPatch(BaseModel):
    name: Optional[str] = None
    sequence: Optional[str] = None       # edit the DNA itself; the case is kept
    kind: Optional[str] = None
    notes: Optional[str] = None
    project: Optional[str] = None
    description: Optional[str] = None


class Ids(BaseModel):
    ids: List[int]
    date: Optional[str] = None      # the day (local) a release is logged under
    time: Optional[str] = None


def _seq(s):
    s = re.sub(r"\s+", "", s or "")                      # keep the case: a lower-case tail marks an overhang
    if not s or re.search(r"[^ACGTUNRYKMSWBDHVacgtunrykmswbdhv]", s):
        raise HTTPException(400, "A sequence can only contain DNA letters")
    return s


@router.get("/pending")
def list_pending():
    with get_db() as conn:
        _init(conn)
        rows = [dict(r) for r in conn.execute("SELECT * FROM pending_dna ORDER BY created DESC, id DESC").fetchall()]
    return {"items": rows, "count": len(rows)}


@router.post("/pending")
def add_pending(body: PendingBatch):
    if not body.items:
        raise HTTPException(400, "Nothing to add")
    now, ids = _now(), []
    with get_db() as conn:
        _init(conn)
        for it in body.items:
            name = (it.name or "").strip()
            kind = (it.kind or "primer").lower()
            if not name:
                raise HTTPException(400, "Every pending item needs a name")
            if kind not in KINDS:
                raise HTTPException(400, "Type must be one of: " + ", ".join(KINDS))
            cur = conn.execute("INSERT INTO pending_dna (name, kind, sequence, description, project, source_mode, source_title, history_id, notes, annotations, topology, created, updated) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
                               (name, kind, _seq(it.sequence), it.description or "", it.project or "", it.source_mode or "", it.source_title or "", it.history_id, it.notes or "",
                                json.dumps(it.annotations) if it.annotations else None, it.topology, now, now))
            ids.append(cur.lastrowid)
        conn.commit()
    return {"created": len(ids), "ids": ids}


@router.patch("/pending/{pid}")
def patch_pending(pid: int, body: PendingPatch):
    sets, vals, cleared = [], [], False
    for f in ("name", "kind", "notes", "project", "description"):
        v = getattr(body, f)
        if v is None:
            continue
        if f == "name" and not v.strip():
            raise HTTPException(400, "The name cannot be empty")
        if f == "kind" and v.lower() not in KINDS:
            raise HTTPException(400, "Type must be one of: " + ", ".join(KINDS))
        sets.append(f + "=?")
        vals.append(v.strip() if f == "name" else (v.lower() if f == "kind" else v))
    with get_db() as conn:
        _init(conn)
        row = conn.execute("SELECT sequence, annotations FROM pending_dna WHERE id=?", (pid,)).fetchone()
        if not row:
            raise HTTPException(404, "No such pending item")
        if body.sequence is not None:
            new_seq = _seq(body.sequence)
            if new_seq != row["sequence"]:
                sets.append("sequence=?")
                vals.append(new_seq)
                if row["annotations"] and len(new_seq) != len(row["sequence"]):
                    sets.append("annotations=?")             # the features no longer line up with the DNA
                    vals.append(None)
                    cleared = True
        if not sets:
            return {"updated": 0, "annotations_cleared": False}
        conn.execute("UPDATE pending_dna SET " + ", ".join(sets) + ", updated=? WHERE id=?", vals + [_now(), pid])
        conn.commit()
    return {"updated": 1, "annotations_cleared": cleared}


def _q5_tm(seq):
    """Tm on the Tm calculator's Q5 setting (NEB's method when that update is installed), so a primer shows the number NEB's calculator would."""
    try:
        import inspect
        from features.tm_calc import router as t
        p = t.POLYMERASES["q5"]
        extra = (p.get("tm_model"), p.get("na_eq_mm")) if "model" in inspect.signature(t._calc_nn_tm).parameters else ()
        return t._calc_nn_tm(seq, p["monovalent_mm"], p["mg_mm"], p["dntp_mm"], p.get("default_primer_nm", 250.0), *extra)
    except Exception:
        return _cl()._calc_tm(seq)


class InfoBody(BaseModel):
    seq: str


@router.post("/dna/primer-info")
def primer_info(body: InfoBody):
    """Length, GC and melting temperatures of a primer as the designers work them out (the same engine), for the editor's live read-out.
    A lower-case start marks a tail that does not bind: the Tm that matters is then the upper-case part's."""
    s = _seq(body.seq)
    up = s.upper().replace("U", "T")
    n = len(s)
    gc = round(100.0 * sum(c in "GC" for c in up) / n, 1)
    plain = not re.search(r"[^ACGT]", up)
    out = {"length": n, "gc_percent": gc, "tm": None, "binding_length": None, "binding_tm": None, "hairpin_tm": None, "homodimer_tm": None, "ambiguous": not plain}
    if not plain or n < 8:
        return out
    cl = _cl()
    out["tm"] = _q5_tm(up)                                     # the Tm calculator's Q5 number, i.e. what the NEB Tm Calculator gives
    out["tm_designer"] = cl._calc_tm(up)                       # the designers' own scale, which reads much lower
    m = re.search(r"[A-Z]+$", s)
    if m and re.search(r"[a-z]", s) and len(m.group(0)) >= 8:
        out["binding_length"] = len(m.group(0))
        out["binding_tm"] = _q5_tm(m.group(0).replace("U", "T"))
    try:
        import primer3
        h = primer3.calc_hairpin(up, mv_conc=50, dv_conc=1.5, dntp_conc=0, dna_conc=250)
        d = primer3.calc_homodimer(up, mv_conc=50, dv_conc=1.5, dntp_conc=0, dna_conc=250)
        out["hairpin_tm"] = round(h.tm, 1) if h.structure_found else None
        out["homodimer_tm"] = round(d.tm, 1) if d.structure_found else None
    except Exception:
        pass
    return out


@router.post("/pending/delete")
def delete_pending(body: Ids):
    if not body.ids:
        return {"deleted": 0}
    with get_db() as conn:
        _init(conn)
        cur = conn.execute("DELETE FROM pending_dna WHERE id IN (%s)" % ",".join("?" * len(body.ids)), body.ids)
        conn.commit()
    return {"deleted": cur.rowcount}


def _san(name):
    """The library stores each item as a GenBank record, which cannot have spaces in its name."""
    return re.sub(r"\s+", "_", (name or "").strip())


def _taken(conn, kind, name):
    tbl = LIB_TABLE.get(kind)
    if not tbl:
        return False
    try:
        return conn.execute("SELECT 1 FROM %s WHERE name=?" % tbl, (name,)).fetchone() is not None
    except sqlite3.OperationalError:
        return False


def _insert_part(cl, conn, name, seq, use, project, anns, topo):
    """bulk_save has no branch for parts (it would file them as plasmids), so parts are written here."""
    import os
    now = time.strftime("%Y-%m-%dT%H:%M:%S")
    cur = conn.execute("INSERT INTO parts (name, sequence, length, project, description, gb_file, created) VALUES (?,?,?,?,?,?,?)", (name, seq, len(seq), project or "", use or "", "pending", now))
    pid = cur.lastrowid
    fname = "part_%d.gb" % pid
    conn.execute("UPDATE parts SET gb_file=? WHERE id=?", (fname, pid))
    os.makedirs(cl.GB_DIR, exist_ok=True)
    with open(os.path.join(cl.GB_DIR, fname), "w") as f:
        f.write(cl._write_genbank({"name": name, "seq": seq, "length": len(seq), "annotations": anns or [], "topology": topo or "linear"}))
    return pid


def save_items(items):
    """items: [{name, seq, kind, use, project, annotations, topology}] go to the REAL lists, each in the list for its kind. A name that is already
    taken in that list stops everything (nothing is saved, nothing is overwritten) and the clashes are returned."""
    cl = _cl()
    clean = []
    for it in items:
        kind = (it.get("kind") or "primer").lower()
        if kind not in KINDS:
            raise HTTPException(400, "Type must be one of: " + ", ".join(KINDS))
        name = _san(it.get("name"))
        if not name:
            raise HTTPException(400, "Every item needs a name")
        clean.append(dict(it, kind=kind, name=name, seq=_seq(it.get("seq") or it.get("sequence"))))
    with get_db() as conn:
        _init(conn)
        clash = [{"name": c["name"], "kind": c["kind"]} for c in clean if _taken(conn, c["kind"], c["name"])]
    seen, dup = {}, []
    for c in clean:
        k = (c["kind"], c["name"])
        if k in seen:
            dup.append({"name": c["name"], "kind": c["kind"], "within": True})
        seen[k] = 1
    if clash or dup:
        return {"ok": False, "saved": [], "conflicts": clash + dup}
    saved = []
    for c in clean:
        if not (c.get("project") or "").strip():          # no project given: the project of the name's hundred, if there is one
            try:
                from features.dna_blocks.router import project_for_name
                with get_db() as _pc:
                    c["project"] = project_for_name(_pc, c["kind"], c["name"])
            except Exception:
                pass
        topo = c.get("topology") or ("circular" if c["kind"] == "plasmid" else "linear")
        if c["kind"] == "part":
            with get_db() as conn:
                pid = _insert_part(cl, conn, c["name"], c["seq"], c.get("use"), c.get("project"), c.get("annotations"), topo)
                conn.commit()
            saved.append({"id": pid, "name": c["name"], "kind": "part", "type": "part"})
            continue
        r = cl.bulk_save(cl.BulkSaveRequest(items=[{"name": c["name"], "seq": c["seq"], "type": c["kind"], "annotations": c.get("annotations") or [], "topology": topo}], overwrite=False))
        sid = r["saved"][0]["id"]
        if c.get("use") or c.get("project"):
            with get_db() as conn:
                try:
                    conn.execute("UPDATE %s SET use=?, project=? WHERE id=?" % LIB_TABLE[c["kind"]], (c.get("use") or "", c.get("project") or "", sid))
                except sqlite3.OperationalError:
                    try:
                        conn.execute("UPDATE %s SET use=? WHERE id=?" % LIB_TABLE[c["kind"]], (c.get("use") or "", sid))
                    except sqlite3.OperationalError:
                        pass
                conn.commit()
        saved.append({"id": sid, "name": c["name"], "kind": c["kind"], "type": c["kind"]})
    return {"ok": True, "saved": saved, "conflicts": []}


class SaveItem(BaseModel):
    name: str
    seq: str
    kind: Optional[str] = "primer"
    use: Optional[str] = ""
    project: Optional[str] = ""
    annotations: Optional[List[dict]] = None
    topology: Optional[str] = None
    dest: Optional[str] = "list"          # list | pending | skip


class SaveBody(BaseModel):
    items: List[SaveItem]
    source: Optional[dict] = None         # {mode, title, history_id}


def _log_save(src, lst, res, pend):
    """Write the day's DNA-tab entry for this save. Never raises and never changes the outcome of the save."""
    try:
        from features.dna_log import router as dl
    except Exception:
        return {"logged": False, "date": None}
    rows = []
    for it, sv in zip(lst, res.get("saved") or []):
        rows.append({"name": sv["name"], "kind": sv["kind"], "seq": it.get("seq") or "", "dest": "list", "use": it.get("use") or ""})
    for p in pend:
        rows.append({"name": p.name.strip(), "kind": (p.kind or "primer").lower(), "seq": p.seq or "", "dest": "pending", "use": p.use or ""})
    proj = next((i.get("project") for i in lst if i.get("project")), "") or next((p.project for p in pend if p.project), "")
    if not proj:                                   # a project the server filled in from the number (see dna_blocks) is not in the request items
        try:
            from features.dna_blocks.router import project_for_name
            with get_db() as _lc:
                proj = next((p for p in (project_for_name(_lc, sv["kind"], sv["name"]) for sv in (res.get("saved") or [])) if p), "")
        except Exception:
            pass
    return dl.log_save(dict(src, project=proj), rows)


@router.post("/dna/save")
def dna_save(body: SaveBody):
    """The one place DNA is saved from the Cloning page. Each item goes to its list, to Pending, or is skipped. If any list item's name is taken,
    NOTHING is saved (the clashes are returned) so the choice can be corrected."""
    src = body.source or {}
    lst = [i.dict() for i in body.items if (i.dest or "list") == "list"]
    pend = [i for i in body.items if i.dest == "pending"]
    for p in pend:
        if (p.kind or "primer").lower() not in KINDS:
            raise HTTPException(400, "Type must be one of: " + ", ".join(KINDS))
        _seq(p.seq)
        if not (p.name or "").strip():
            raise HTTPException(400, "Every item needs a name")
    res = save_items(lst) if lst else {"ok": True, "saved": [], "conflicts": []}
    if not res["ok"]:
        return dict(res, pending=0, skipped=0)
    if pend:
        now = _now()
        with get_db() as conn:
            _init(conn)
            for p in pend:
                conn.execute("INSERT INTO pending_dna (name, kind, sequence, description, project, source_mode, source_title, history_id, notes, annotations, topology, created, updated) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
                             (p.name.strip(), (p.kind or "primer").lower(), _seq(p.seq), p.use or "", p.project or "", src.get("mode") or "", src.get("title") or "", src.get("history_id"), "",
                              json.dumps(p.annotations) if p.annotations else None, p.topology, now, now))
            conn.commit()
    logged = _log_save(src, lst, res, pend)
    return dict(res, pending=len(pend), skipped=len([i for i in body.items if i.dest == "skip"]), logged=logged["logged"], log_date=logged["date"])


@router.get("/dna/next-primer-names")
def next_primer_names(n: int = 1):
    """The next free primer names by the lab's own rule (the DNA settings' prefix, then the number after the newest primer with that prefix)."""
    prefix, nxt = "P", 1
    with get_db() as conn:
        try:
            s = conn.execute("SELECT primer_prefix FROM dna_settings WHERE id=1").fetchone()
            if s and dict(s).get("primer_prefix"):
                prefix = dict(s)["primer_prefix"]
        except sqlite3.OperationalError:
            pass
        try:
            from features.dna_order.router import next_number          # the highest number in use, not the newest row
            nxt = next_number(conn, "primers", prefix)
        except sqlite3.OperationalError:
            pass
    n = max(1, min(int(n), 200))
    return {"prefix": prefix, "names": ["%s%d" % (prefix, nxt + k) for k in range(n)]}


@router.post("/pending/release")
def release_pending(body: Ids):
    """Move pending items into the real lists, each into the list for its type. A name that already exists there is NOT overwritten: it is reported
    and left pending. Spaces in names become underscores (reported)."""
    if not body.ids:
        return {"released": 0, "conflicts": [], "failed": [], "renamed": []}
    with get_db() as conn:
        _init(conn)
        rows = [dict(r) for r in conn.execute("SELECT * FROM pending_dna WHERE id IN (%s)" % ",".join("?" * len(body.ids)), body.ids).fetchall()]
        conflicts, todo = [], []
        for r in rows:
            lib = _san(r["name"])
            (conflicts if _taken(conn, r["kind"], lib) else todo).append({"id": r["id"], "name": lib, "kind": r["kind"]} if _taken(conn, r["kind"], lib) else r)
    done, failed, renamed = [], [], []
    for r in todo:
        try:
            anns = json.loads(r["annotations"]) if r.get("annotations") else None
            out = save_items([{"name": r["name"], "seq": r["sequence"], "kind": r["kind"], "use": r.get("description"), "project": r.get("project"), "annotations": anns, "topology": r.get("topology")}])
            if not out["ok"]:
                conflicts.append({"id": r["id"], "name": _san(r["name"]), "kind": r["kind"]}); continue
            done.append(r)
            if _san(r["name"]) != r["name"]:
                renamed.append({"from": r["name"], "to": _san(r["name"])})
        except Exception as e:                                 # one bad item must not stop the others
            failed.append({"id": r["id"], "name": r["name"], "error": str(getattr(e, "detail", e))[:160]})
    if done:
        with get_db() as conn:
            conn.execute("DELETE FROM pending_dna WHERE id IN (%s)" % ",".join("?" * len(done)), [r["id"] for r in done])
            conn.commit()
    logged = {"logged": False, "date": None}
    if done:
        try:
            from features.dna_log import router as dl
            groups = {}
            for r in done:
                groups.setdefault(r.get("source_title") or "an earlier design", []).append(r["name"])
            explain = ["Designed earlier in: %s (%s)" % (t, ", ".join(n[:6]) + (" \u2026" if len(n) > 6 else "")) for t, n in groups.items()]
            rows = [{"name": _san(r["name"]), "kind": r["kind"], "seq": r.get("sequence") or "", "dest": "list", "use": r.get("description") or ""} for r in done]
            logged = dl.log_save({"mode": "pending", "title": "Released from Pending into your DNA lists", "date": body.date, "time": body.time, "explain": explain}, rows)
        except Exception:
            pass
    return {"released": len(done), "conflicts": conflicts, "failed": failed, "renamed": renamed, "logged": logged["logged"], "log_date": logged["date"]}


# ---- History ----------------------------------------------------------------------------------------------------------------------
class HistoryBody(BaseModel):
    mode: str
    title: str
    summary: Optional[dict] = None
    data: dict
    dedupe_key: Optional[str] = None


@router.get("/assembly-history")
def list_history(mode: Optional[str] = None):
    with get_db() as conn:
        _init(conn)
        if mode:
            rows = conn.execute("SELECT id, mode, title, created, summary FROM assembly_history WHERE mode=? ORDER BY id DESC", (mode,)).fetchall()
        else:
            rows = conn.execute("SELECT id, mode, title, created, summary FROM assembly_history ORDER BY id DESC").fetchall()
    out = []
    for r in rows:
        try:
            s = json.loads(r["summary"] or "{}")
        except Exception:
            s = {}
        out.append({"id": r["id"], "mode": r["mode"], "title": r["title"], "created": r["created"], "summary": s})
    return {"items": out}


@router.get("/assembly-history/{hid}")
def get_history(hid: int):
    with get_db() as conn:
        _init(conn)
        r = conn.execute("SELECT id, mode, title, created, summary, data FROM assembly_history WHERE id=?", (hid,)).fetchone()
    if not r:
        raise HTTPException(404, "No such history entry")
    return {"id": r["id"], "mode": r["mode"], "title": r["title"], "created": r["created"], "summary": json.loads(r["summary"] or "{}"), "data": json.loads(r["data"])}


@router.post("/assembly-history")
def add_history(body: HistoryBody):
    raw = json.dumps(body.data)
    if len(raw) > MAX_BYTES:
        raise HTTPException(413, "That design is too large to keep in the history")
    ts = int(time.time())
    with get_db() as conn:
        _init(conn)
        if body.dedupe_key:                                  # the same design shown again within 10 minutes is not a new entry
            last = conn.execute("SELECT id, dedupe_key, ts FROM assembly_history WHERE mode=? ORDER BY id DESC LIMIT 1", (body.mode,)).fetchone()
            if last and last["dedupe_key"] == body.dedupe_key and ts - (last["ts"] or 0) < 600:
                return {"id": last["id"], "duplicate": True}
        cur = conn.execute("INSERT INTO assembly_history (mode, title, dedupe_key, ts, created, summary, data) VALUES (?,?,?,?,?,?,?)",
                           (body.mode, body.title.strip() or body.mode, body.dedupe_key, ts, _now(), json.dumps(body.summary or {}), raw))
        hid = cur.lastrowid
        conn.execute("DELETE FROM assembly_history WHERE id NOT IN (SELECT id FROM assembly_history ORDER BY id DESC LIMIT ?)", (KEEP,))
        conn.commit()
    return {"id": hid, "duplicate": False}


@router.delete("/assembly-history/{hid}")
def delete_history(hid: int):
    with get_db() as conn:
        _init(conn)
        conn.execute("DELETE FROM assembly_history WHERE id=?", (hid,))
        conn.commit()
    return {"deleted": hid}
