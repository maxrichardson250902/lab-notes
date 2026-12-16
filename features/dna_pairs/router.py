"""Primer pairs (DNA manager) - dna-pairs v1.

A pair is two primers that amplify one region of ONE plasmid: (name, fwd_id, rev_id, plasmid_id, use, project, notes).
Pairs refer to primers and plasmids by id, so renaming or renumbering them keeps every pair valid; a primer may be in
any number of pairs. If a primer or plasmid is deleted the pair stays and says so (it is never silently dropped).

For every pair the numbers come from the SAME engines the rest of the app uses:
  * where each primer binds and how big the region is: features.primer_binding.ipcr.in_silico_pcr_v2 (3' anchor,
    5' tail found automatically, both strands, across the origin of a circular plasmid, inverse-PCR aware);
  * Tm: the Tm Calculator's engine on the part of the primer that really anneals to THIS plasmid (the tail is left out),
    on the polymerase you choose (default Q5, NEB method); annealing temperature by that polymerase's own rule
    (Q5: lower Tm + 1 C, at most 72 C); the Tm difference is shown beside it.
Region size = template bases from the forward primer's annealed 5' end to the reverse primer's annealed 5' end;
product size = the same plus any 5' tails (what the PCR product really measures).

POST /api/dna/pairs/candidates takes two primer ids and lists the plasmids that BOTH primers bind, so the pair can be
tied to the right plasmid.
"""
import os
import re
import threading
from datetime import datetime
from typing import List, Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from core.database import get_db, register_table

router = APIRouter(prefix="/api", tags=["dna_pairs"])

register_table("primer_pairs", """CREATE TABLE IF NOT EXISTS primer_pairs (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    name       TEXT NOT NULL,
    fwd_id     INTEGER NOT NULL,
    rev_id     INTEGER NOT NULL,
    plasmid_id INTEGER NOT NULL,
    use        TEXT DEFAULT '',
    project    TEXT DEFAULT '',
    notes      TEXT DEFAULT '',
    created    TEXT NOT NULL)""")

_NOT_LETTER = re.compile(r"[^A-Za-z]")
_LOCK = threading.Lock()
_SEQ_CACHE = {}       # (path, mtime, size) -> (sequence, circular)
_AN_CACHE = {}        # analysis cache: key -> dict (names are filled in afterwards)
_MAX_CACHE = 600


def _ensure(conn):
    conn.execute("""CREATE TABLE IF NOT EXISTS primer_pairs (
        id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, fwd_id INTEGER NOT NULL, rev_id INTEGER NOT NULL,
        plasmid_id INTEGER NOT NULL, use TEXT DEFAULT '', project TEXT DEFAULT '', notes TEXT DEFAULT '', created TEXT NOT NULL)""")


def _now():
    return datetime.utcnow().isoformat()


# ---- the plasmid's sequence (read the .gb text directly: much faster than parsing every feature) -------------------------------------------------

def _gb_dir():
    from features.cloning import router as cr
    return cr.GB_DIR


def read_gb_sequence(path):
    """(UPPER-case sequence, circular?) from a GenBank file's LOCUS line and ORIGIN block, or (None, None) when the file is not there / has no sequence."""
    try:
        st = os.stat(path)
    except OSError:
        return None, None
    key = (path, st.st_mtime_ns, st.st_size)
    with _LOCK:
        if key in _SEQ_CACHE:
            return _SEQ_CACHE[key]
    try:
        with open(path, "r", errors="replace") as f:
            txt = f.read()
    except OSError:
        return None, None
    m = re.search(r"^LOCUS[^\n]*", txt, re.M)
    circular = bool(m and "circular" in m.group(0).lower())
    o = re.search(r"^ORIGIN[^\n]*\n(.*?)^//", txt, re.M | re.S)
    seq = re.sub(r"[^A-Za-z]", "", re.sub(r"[0-9\s]", "", o.group(1))).upper() if o else ""
    out = (seq, circular) if seq else (None, None)
    with _LOCK:
        if len(_SEQ_CACHE) > 200:
            _SEQ_CACHE.clear()
        _SEQ_CACHE[key] = out
    return out


def plasmid_template(conn, plasmid_id):
    """-> (row or None, sequence or None, circular, message). message explains a missing plasmid / sequence."""
    row = conn.execute("SELECT id, name, project, gb_file FROM plasmids WHERE id=?", (plasmid_id,)).fetchone()
    if not row:
        return None, None, True, "this plasmid has been deleted"
    seq, circ = read_gb_sequence(os.path.join(_gb_dir(), "plasmid_%d.gb" % plasmid_id))
    if not seq:
        return row, None, True, "this plasmid has no sequence file, so the region cannot be worked out"
    return row, seq, circ, ""


# ---- the numbers --------------------------------------------------------------------------------------------------------------------------------

def _tm_engine():
    from features.tm_calc import router as t
    from features.dna_tm import router as d
    return t, d


def _poly(key):
    t, _ = _tm_engine()
    if key not in t.POLYMERASES:
        raise HTTPException(400, "Unknown polymerase: %s" % key)
    p = t.POLYMERASES[key]
    return {"id": key, "name": p["name"], "vendor": p["vendor"], "ta_rule": p.get("notes", "")}


def _tm_of(seq, key):
    """Tm (Tm Calculator engine) of an upper-case DNA string, or None (ambiguity codes, too short)."""
    s = (seq or "").upper().replace("U", "T")
    if len(s) < 8 or re.search(r"[^ACGT]", s):
        return None
    try:
        _, d = _tm_engine()
        return round(d._tm(s, key), 1)
    except Exception:
        return None


def _clean(seq):
    return _NOT_LETTER.sub("", seq or "")


def analyse(fwd, rev, tpl_seq, circular, plasmid_len_msg, key):
    """The numbers for one pair on one template. fwd / rev: {id, name, sequence} (or None when deleted). Never raises."""
    out = {"ok": False, "error": "", "swapped": False, "region_bp": None, "product_bp": None, "region": None,
           "plasmid_bp": len(tpl_seq) if tpl_seq else None, "circular": circular, "whole_plasmid": False,
           "tm_fwd": None, "tm_rev": None, "tm_diff": None, "ta": None, "other_products": [], "warnings": [],
           "fwd": None, "rev": None}
    if not fwd or not rev:
        out["error"] = "a primer of this pair has been deleted"
        return out
    fs, rs = _clean(fwd["sequence"]), _clean(rev["sequence"])
    out["fwd"] = {"id": fwd["id"], "length": len(fs), "anneal_len": None, "tail_len": None, "mismatches": None, "start": None, "end": None, "tm": None}
    out["rev"] = {"id": rev["id"], "length": len(rs), "anneal_len": None, "tail_len": None, "mismatches": None, "start": None, "end": None, "tm": None}
    t, _ = _tm_engine()
    poly = t.POLYMERASES[key]
    if not fs or not rs:
        out["error"] = "a primer has no sequence"
        return out
    if not tpl_seq:
        out["error"] = plasmid_len_msg or "no template sequence"
        return out
    from features.primer_binding import ipcr
    try:
        res = ipcr.in_silico_pcr_v2(tpl_seq, fs, rs, circular=circular, max_mismatches=2, annotations=None,
                                    template_name="plasmid", primer1_name="F", primer2_name="R")
    except HTTPException as e:
        out["error"] = str(e.detail)
        return out
    except Exception as e:  # never let one bad pair break the list
        out["error"] = "could not simulate the PCR: %s" % e
        return out
    p = res["primary"]
    swapped = p["fwd_primer"] == "R"          # the stored forward primer actually primes the other strand
    L = len(tpl_seq)
    f_info, r_info = (out["rev"], out["fwd"]) if swapped else (out["fwd"], out["rev"])   # who is really forward on the plasmid
    f_seq, r_seq = (rs, fs) if swapped else (fs, rs)
    f_info.update({"anneal_len": p["fwd_anneal_len"], "tail_len": p["fwd_tail_len"], "mismatches": p["fwd_mismatches"],
                   "start": p["fwd_pos"] + 1, "end": (p["fwd_pos"] + p["fwd_anneal_len"] - 1) % L + 1})
    r_info.update({"anneal_len": p["rev_anneal_len"], "tail_len": p["rev_tail_len"], "mismatches": p["rev_mismatches"],
                   "start": (p["rev_end"] - 1) % L + 1, "end": p["rev_pos"] + 1})
    f_bind = f_seq[p["fwd_tail_len"]:].upper()
    r_bind = r_seq[p["rev_tail_len"]:].upper()
    f_info["tm"], r_info["tm"] = _tm_of(f_bind, key), _tm_of(r_bind, key)
    tm_f, tm_r = out["fwd"]["tm"], out["rev"]["tm"]
    out["tm_fwd"], out["tm_rev"] = tm_f, tm_r
    if tm_f is not None and tm_r is not None:
        out["tm_diff"] = round(abs(tm_f - tm_r), 1)
        out["ta"] = t._calc_ta(tm_f, tm_r, poly["ta_method"])
    out["swapped"] = swapped
    out["region_bp"] = p["amplicon_length"]
    out["product_bp"] = p["product_length"]
    out["whole_plasmid"] = p["amplicon_length"] >= L      # back to back = the whole circle (a region exactly as long as the plasmid)
    first, last = p["fwd_pos"] + 1, (p["rev_end"] - 1) % L + 1
    out["region"] = {"start": first, "end": last, "wraps": bool(circular and (p["fwd_pos"] + p["amplicon_length"] > L))}
    for o in (res.get("off_targets") or [])[:5]:
        out["other_products"].append({"region_bp": o["amplicon_length"], "product_bp": o["product_length"]})
    if res.get("total_products", 1) > 1:
        out["warnings"].append("these primers can make %d other product%s on this plasmid (sizes %s)" % (
            res["total_products"] - 1, "" if res["total_products"] == 2 else "s",
            ", ".join("%s bp" % format(o["region_bp"], ",") for o in out["other_products"][:3]) + (" ..." if res["total_products"] - 1 > 3 else "")))
    if p["fwd_mismatches"] or p["rev_mismatches"]:
        out["warnings"].append("mismatches with the plasmid: forward %d, reverse %d" % (p["fwd_mismatches"], p["rev_mismatches"]))
    if out["tm_diff"] is not None and out["tm_diff"] > 3:
        out["warnings"].append("Tm difference %.1f C is more than 3 C (the annealing temperature is set by the lower Tm; a large gap can favour one primer)" % out["tm_diff"])
    if out["whole_plasmid"]:
        out["warnings"].append("the primers face away from each other: this is a whole-plasmid (inverse) PCR")
    out["ok"] = True
    return out


def _an_key(f, r, plasmid_id, path_sig, key):
    return (_clean(f["sequence"]) if f else None, _clean(r["sequence"]) if r else None, plasmid_id, path_sig, key)


def _path_sig(plasmid_id):
    path = os.path.join(_gb_dir(), "plasmid_%d.gb" % plasmid_id)
    try:
        st = os.stat(path)
        return (st.st_mtime_ns, st.st_size)
    except OSError:
        return None


def _primer(conn, pid):
    r = conn.execute("SELECT id, name, sequence, project FROM primers WHERE id=?", (pid,)).fetchone()
    return dict(r) if r else None


def pair_analysis(conn, f, r, plasmid_id, key):
    """Cached analysis of (f, r) on a plasmid. Returns (analysis, plasmid row, message)."""
    row, seq, circ, msg = plasmid_template(conn, plasmid_id)
    ck = _an_key(f, r, plasmid_id, _path_sig(plasmid_id), key)
    with _LOCK:
        hit = _AN_CACHE.get(ck)
    if hit is None:
        hit = analyse(f, r, seq, circ, msg, key)
        with _LOCK:
            if len(_AN_CACHE) > _MAX_CACHE:
                _AN_CACHE.clear()
            _AN_CACHE[ck] = hit
    import copy
    a = copy.deepcopy(hit)
    if not a["ok"] and not a["error"] and msg:
        a["error"] = msg
    return a, row, msg


def _decorate(conn, row, key):
    """One pair row -> the dict the front end draws."""
    f, r = _primer(conn, row["fwd_id"]), _primer(conn, row["rev_id"])
    a, prow, msg = pair_analysis(conn, f, r, row["plasmid_id"], key)
    item = {"id": row["id"], "name": row["name"], "fwd_id": row["fwd_id"], "rev_id": row["rev_id"], "plasmid_id": row["plasmid_id"],
            "use": row["use"] or "", "project": row["project"] or "", "notes": row["notes"] or "", "created": row["created"],
            "fwd_name": f["name"] if f else None, "rev_name": r["name"] if r else None,
            "fwd_sequence": f["sequence"] if f else "", "rev_sequence": r["sequence"] if r else "",
            "plasmid_name": prow["name"] if prow else None, "plasmid_project": (prow["project"] or "") if prow else "",
            "analysis": a}
    return item


# ---- routes -------------------------------------------------------------------------------------------------------------------------------------

class PreviewBody(BaseModel):
    fwd_id: int
    rev_id: int
    plasmid_id: int
    polymerase: str = "q5"


class CandBody(BaseModel):
    primer_ids: List[int]
    polymerase: str = "q5"


class PairBody(BaseModel):
    name: Optional[str] = ""
    fwd_id: int
    rev_id: int
    plasmid_id: int
    use: Optional[str] = ""
    project: Optional[str] = ""
    notes: Optional[str] = ""
    polymerase: str = "q5"


class PairUpdate(BaseModel):
    name: Optional[str] = None
    fwd_id: Optional[int] = None
    rev_id: Optional[int] = None
    plasmid_id: Optional[int] = None
    use: Optional[str] = None
    project: Optional[str] = None
    notes: Optional[str] = None


class RestoreBody(BaseModel):
    rows: List[dict]


@router.get("/dna/pairs")
def list_pairs(plasmid_id: Optional[int] = None, polymerase: str = "q5"):
    poly = _poly(polymerase)
    with get_db() as conn:
        _ensure(conn)
        if plasmid_id:
            rows = conn.execute("SELECT * FROM primer_pairs WHERE plasmid_id=? ORDER BY id", (plasmid_id,)).fetchall()
        else:
            rows = conn.execute("SELECT * FROM primer_pairs ORDER BY id").fetchall()
        items = [_decorate(conn, r, polymerase) for r in rows]
    return {"items": items, "polymerase": poly}


@router.post("/dna/pairs/preview")
def preview_pair(body: PreviewBody):
    """The numbers for a pair that is not saved yet (the Make pair dialog)."""
    poly = _poly(body.polymerase)
    if body.fwd_id == body.rev_id:
        raise HTTPException(400, "Choose two different primers")
    with get_db() as conn:
        f, r = _primer(conn, body.fwd_id), _primer(conn, body.rev_id)
        if not f or not r:
            raise HTTPException(404, "A primer was not found")
        a, prow, msg = pair_analysis(conn, f, r, body.plasmid_id, body.polymerase)
    return {"analysis": a, "fwd_name": f["name"], "rev_name": r["name"], "plasmid_name": prow["name"] if prow else None, "polymerase": poly}


@router.post("/dna/pairs/candidates")
def candidates(body: CandBody):
    """Which plasmids do BOTH of two primers bind (in opposite directions, so they make a product)?"""
    if len(body.primer_ids) != 2 or body.primer_ids[0] == body.primer_ids[1]:
        raise HTTPException(400, "Give two different primer ids")
    _poly(body.polymerase)
    from features.primer_binding import anneal
    out, scanned, nofile = [], 0, 0
    with get_db() as conn:
        f, r = _primer(conn, body.primer_ids[0]), _primer(conn, body.primer_ids[1])
        if not f or not r:
            raise HTTPException(404, "A primer was not found")
        fs, rs = _clean(f["sequence"]).upper(), _clean(r["sequence"]).upper()
        if len(fs) < 15 or len(rs) < 15:
            raise HTTPException(400, "A primer is shorter than 15 bases, too short to find where it binds")
        plasmids = conn.execute("SELECT id, name, project FROM plasmids ORDER BY id").fetchall()
        for p in plasmids:
            seq, circ = read_gb_sequence(os.path.join(_gb_dir(), "plasmid_%d.gb" % p["id"]))
            if not seq:
                nofile += 1
                continue
            scanned += 1
            sf = anneal.find_sites(fs, seq, circ, 2, 12, 15)
            sr = anneal.find_sites(rs, seq, circ, 2, 12, 15)
            if not sf or not sr:
                continue
            if not ({x["strand"] for x in sf} & {"fwd"} and {x["strand"] for x in sr} & {"rev"}) and not ({x["strand"] for x in sf} & {"rev"} and {x["strand"] for x in sr} & {"fwd"}):
                continue                                           # both on the same strand only: no product
            a, _, _ = pair_analysis(conn, f, r, p["id"], body.polymerase)
            if not a["ok"]:
                continue
            out.append({"plasmid_id": p["id"], "name": p["name"], "project": p["project"] or "", "region_bp": a["region_bp"],
                        "product_bp": a["product_bp"], "plasmid_bp": a["plasmid_bp"], "swapped": a["swapped"], "whole_plasmid": a["whole_plasmid"]})
            if len(out) >= 100:
                break
    out.sort(key=lambda x: (x["region_bp"], x["name"]))
    return {"items": out, "scanned": scanned, "without_sequence": nofile}


def _dup(conn, f_id, r_id, plasmid_id, ignore=None):
    for a, b in ((f_id, r_id), (r_id, f_id)):
        row = conn.execute("SELECT id, name FROM primer_pairs WHERE fwd_id=? AND rev_id=? AND plasmid_id=?", (a, b, plasmid_id)).fetchall()
        for x in row:
            if x["id"] != ignore:
                return x
    return None


def _name_taken(conn, name, plasmid_id, ignore=None):
    for x in conn.execute("SELECT id FROM primer_pairs WHERE plasmid_id=? AND lower(name)=lower(?)", (plasmid_id, name)).fetchall():
        if x["id"] != ignore:
            return True
    return False


@router.post("/dna/pairs")
def create_pair(body: PairBody):
    _poly(body.polymerase)
    if body.fwd_id == body.rev_id:
        raise HTTPException(400, "A pair needs two different primers")
    with get_db() as conn:
        _ensure(conn)
        f, r = _primer(conn, body.fwd_id), _primer(conn, body.rev_id)
        if not f or not r:
            raise HTTPException(404, "A primer was not found")
        if not conn.execute("SELECT 1 FROM plasmids WHERE id=?", (body.plasmid_id,)).fetchone():
            raise HTTPException(404, "The plasmid was not found")
        d = _dup(conn, body.fwd_id, body.rev_id, body.plasmid_id)
        if d:
            raise HTTPException(409, "These two primers are already a pair on this plasmid: \"%s\"" % d["name"])
        name = (body.name or "").strip() or "%s / %s" % (f["name"], r["name"])
        if _name_taken(conn, name, body.plasmid_id):
            raise HTTPException(409, "This plasmid already has a pair called \"%s\"" % name)
        cur = conn.execute("INSERT INTO primer_pairs (name, fwd_id, rev_id, plasmid_id, use, project, notes, created) VALUES (?,?,?,?,?,?,?,?)",
                           (name, body.fwd_id, body.rev_id, body.plasmid_id, (body.use or "").strip(), (body.project or "").strip(), (body.notes or "").strip(), _now()))
        conn.commit()
        row = conn.execute("SELECT * FROM primer_pairs WHERE id=?", (cur.lastrowid,)).fetchone()
        return _decorate(conn, row, body.polymerase)


@router.post("/dna/pairs/restore")
def restore_pairs(body: RestoreBody):
    """Put deleted pairs back with their old ids (Undo of Delete)."""
    n = 0
    with get_db() as conn:
        _ensure(conn)
        for x in body.rows[:500]:
            try:
                cur = conn.execute("INSERT OR IGNORE INTO primer_pairs (id, name, fwd_id, rev_id, plasmid_id, use, project, notes, created) VALUES (?,?,?,?,?,?,?,?,?)",
                                   (int(x["id"]), x["name"], int(x["fwd_id"]), int(x["rev_id"]), int(x["plasmid_id"]), x.get("use") or "", x.get("project") or "", x.get("notes") or "", x.get("created") or _now()))
                n += cur.rowcount
            except (KeyError, ValueError, TypeError):
                continue
        conn.commit()
    return {"restored": n}


@router.get("/dna/pairs/{pair_id}")
def get_pair(pair_id: int, polymerase: str = "q5"):
    _poly(polymerase)
    with get_db() as conn:
        _ensure(conn)
        row = conn.execute("SELECT * FROM primer_pairs WHERE id=?", (pair_id,)).fetchone()
        if not row:
            raise HTTPException(404, "Pair not found")
        return _decorate(conn, row, polymerase)


@router.put("/dna/pairs/{pair_id}")
def update_pair(pair_id: int, body: PairUpdate, polymerase: str = "q5"):
    _poly(polymerase)
    with get_db() as conn:
        _ensure(conn)
        row = conn.execute("SELECT * FROM primer_pairs WHERE id=?", (pair_id,)).fetchone()
        if not row:
            raise HTTPException(404, "Pair not found")
        new = dict(row)
        for k in ("name", "fwd_id", "rev_id", "plasmid_id", "use", "project", "notes"):
            v = getattr(body, k)
            if v is not None:
                new[k] = v.strip() if isinstance(v, str) else v
        if not (new["name"] or "").strip():
            raise HTTPException(400, "The pair needs a name")
        if new["fwd_id"] == new["rev_id"]:
            raise HTTPException(400, "A pair needs two different primers")
        if not _primer(conn, new["fwd_id"]) or not _primer(conn, new["rev_id"]):
            raise HTTPException(404, "A primer was not found")
        if not conn.execute("SELECT 1 FROM plasmids WHERE id=?", (new["plasmid_id"],)).fetchone():
            raise HTTPException(404, "The plasmid was not found")
        d = _dup(conn, new["fwd_id"], new["rev_id"], new["plasmid_id"], ignore=pair_id)
        if d:
            raise HTTPException(409, "These two primers are already a pair on this plasmid: \"%s\"" % d["name"])
        if _name_taken(conn, new["name"], new["plasmid_id"], ignore=pair_id):
            raise HTTPException(409, "This plasmid already has a pair called \"%s\"" % new["name"])
        conn.execute("UPDATE primer_pairs SET name=?, fwd_id=?, rev_id=?, plasmid_id=?, use=?, project=?, notes=? WHERE id=?",
                     (new["name"], new["fwd_id"], new["rev_id"], new["plasmid_id"], new["use"] or "", new["project"] or "", new["notes"] or "", pair_id))
        conn.commit()
        row = conn.execute("SELECT * FROM primer_pairs WHERE id=?", (pair_id,)).fetchone()
        return _decorate(conn, row, polymerase)


@router.delete("/dna/pairs/{pair_id}")
def delete_pair(pair_id: int):
    with get_db() as conn:
        _ensure(conn)
        row = conn.execute("SELECT * FROM primer_pairs WHERE id=?", (pair_id,)).fetchone()
        if not row:
            raise HTTPException(404, "Pair not found")
        conn.execute("DELETE FROM primer_pairs WHERE id=?", (pair_id,))
        conn.commit()
    return {"deleted": 1, "row": dict(row)}
