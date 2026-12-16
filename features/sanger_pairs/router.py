"""Sanger pairs, best-of-pair scoring, a Worked button, the link to Workflow, and updating the reference from a result (sanger-pairs v2).

PAIRS. Two reads of one clone (a forward and a reverse read) can be paired before the run (the page sends the pairs right after /api/sanger/align) or afterwards. A pair is stored as the same pair_key (and a pair_name,
the clone's name) on the alignments of its two reads. Reads are the alignments that share an ab1_filename (a read that wraps the origin of a circular reference is two alignments).
THE RULE. A read's difference from the reference (a substitution, a deletion, an insertion) is looked up in its partner read:
  * the partner shows the same difference                                   -> confirmed (counted)
  * the partner does not cover that position                                -> counted (nothing to check it against)
  * the partner covers it and DISAGREES (shows the reference, or another base):
      the position's distance from each read's own primer end decides: the read that is nearer its own start is the more reliable one there.
      the partner nearer   -> the difference is NOT COUNTED against this read (it is most likely a base-calling error in the poor, far end of the read)
      this read nearer (or level) -> counted
  A forward read's primer end is the lowest reference position it covers, a reverse read's (aligned as the reverse complement) the highest. Differences that are not counted are listed, with the reason.
SCORES. A read's adjusted identity = its identity with the differences that are not counted taken out. A clone's score is its HIGHEST adjusted read identity (you only need one good read), the batch's score its best
clone; the pair's consensus identity (over everything either read covers) is shown beside it. A mean would hide a success behind one poor read.
WORKED. The batch can be marked worked (optionally naming the clone that worked). It is a plain flag you press.
WORKFLOW. The result can be written into a day of Workflow as one block anchored data-run-id="sg_<batch>" (written again in place when the pairs or the Worked flag change) with a link #sanger/<batch>.

UPDATE THE REFERENCE. The differences a result shows (the pair-aware list: counted and confirmed ones are ticked, the uncounted ones are not) are applied to the reference backbone the reads were aligned to, and the result is saved as a NEW DNA listing
(plasmid, gBlock, part or kit part). The original listing is never changed. When the backbone's own .gb file can be found (the batch remembers its table and id; older batches are matched by name) and still holds the sequence that was aligned,
the changes are made to THAT record, so every feature and its notes survive and are shifted past insertions and deletions (a feature that loses all its bases is dropped); otherwise the reference as it was aligned is used, with its simplified
features. A batch whose reference was rotated to keep reads from wrapping the origin is rotated back first. The changes can be marked as misc_difference features. A name already in use is refused.
GET  /api/sanger/batch/{id}/update-preview                                   what can be applied, and what the new listing would be called
POST /api/sanger/batch/{id}/update-reference {keys, name, project, save_as, circular, mark, dry_run}
PUT  /api/sanger/batch/{id}/pairs     {pairs:[{name?, files:[a, b]} | {name?, ids:[a, b]}]}   replaces the batch's pairs ([] unpairs everything)
GET  /api/sanger/batch/{id}/summary
GET  /api/sanger/summaries
PUT  /api/sanger/batch/{id}/worked    {worked, clone?}
POST /api/sanger/batch/{id}/to-workflow {date?, project?}
"""
import html as _h
import re
from collections import OrderedDict
from datetime import datetime, date

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel
from typing import List, Optional

from core.database import get_db, register_seed, ensure_column

for _c, _d in (("pair_key", "TEXT"), ("pair_name", "TEXT")):
    register_seed(lambda conn, c=_c, d=_d: ensure_column(conn, "sanger_alignments", c, d))
for _c, _d in (("worked", "INTEGER NOT NULL DEFAULT 0"), ("worked_clone", "TEXT"), ("worked_at", "TEXT"), ("workflow_date", "TEXT"), ("project", "TEXT"), ("ref_table", "TEXT"), ("ref_id", "TEXT"), ("ref_circular", "INTEGER"), ("made", "TEXT")):
    register_seed(lambda conn, c=_c, d=_d: ensure_column(conn, "sanger_batches", c, d))

router = APIRouter(prefix="/api", tags=["sanger_pairs"])
_DAY = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def _ensure(conn):
    for c, d in (("pair_key", "TEXT"), ("pair_name", "TEXT")):
        ensure_column(conn, "sanger_alignments", c, d)
    for c, d in (("worked", "INTEGER NOT NULL DEFAULT 0"), ("worked_clone", "TEXT"), ("worked_at", "TEXT"), ("workflow_date", "TEXT"), ("project", "TEXT"), ("ref_table", "TEXT"), ("ref_id", "TEXT"), ("ref_circular", "INTEGER"), ("made", "TEXT")):
        ensure_column(conn, "sanger_batches", c, d)


# ── reads and their differences ─────────────────────────────────────────────────

def read_of(rows):
    """One read = the alignment rows (pieces) of one AB1 file. Returns its coverage, differences and primer end, all in reference coordinates (0-based)."""
    cover, events, matches, total = {}, [], 0, 0
    for r in rows:
        ar, aq = (r["aligned_ref"] or "").upper(), (r["aligned_query"] or "").upper()
        idx = [i for i, c in enumerate(ar) if c != "-"]
        if not idx:
            continue
        first, last, pos, pend, ipos = idx[0], idx[-1], int(r["ref_start"] or 0), "", None
        for i in range(len(ar)):
            a, q = ar[i], aq[i] if i < len(aq) else "-"
            if a != "-":
                if pend:
                    events.append(("ins", ipos, "", pend)); pend = ""
                if q == "-":
                    cover[pos] = "-"; events.append(("del", pos, a, "-"))
                else:
                    cover[pos] = q; total += 1
                    if a == q:
                        matches += 1
                    else:
                        events.append(("sub", pos, a, q))
                pos += 1
            elif first < i < last and q != "-":
                if not pend:
                    ipos = pos
                pend += q
    if not cover:
        return None
    lo, hi = min(cover), max(cover) + 1
    rev = any(r["is_reverse"] for r in rows)
    name = re.sub(r" \(part \d+/\d+\)$", "", rows[0]["name"] or "")
    return {"ab1": rows[0]["ab1_filename"], "id": rows[0]["id"], "name": name, "rev": rev, "lo": lo, "hi": hi, "cover": cover, "events": events,
            "matches": matches, "total": total, "pend": (hi - 1) if rev else lo}


def judge(ev, me, other):
    """(status, reason) for one difference of read `me` given its partner `other` (None = a single read)."""
    kind, pos, ref, alt = ev
    if other is None:
        return "counted", "single read: nothing to check it against"
    mine_d = abs(pos - me["pend"]); od = abs(pos - other["pend"]); odir = "reverse" if other["rev"] else "forward"
    if kind in ("sub", "del"):
        if pos not in other["cover"]:
            return "counted", "only this read covers it"
        o = other["cover"][pos]
        if o == alt:
            return "confirmed", "the %s read shows it too" % odir
        what = "the reference base" if o == ref else ("a deletion" if o == "-" else "%s, not %s" % (o, alt))
    else:                                                               # an insertion before reference position `pos`
        if (pos - 1) not in other["cover"] or pos not in other["cover"]:
            return "counted", "only this read covers it"
        if any(e[0] == "ins" and e[1] == pos for e in other["events"]):
            return "confirmed", "the %s read shows it too" % odir
        what = "no insertion"
    if od < mine_d:
        return "discounted", "not counted: the %s read shows %s here and is nearer its start (%d bp) than this read is (%d bp)" % (odir, what, od, mine_d)
    return "counted", "the %s read shows %s here, but this read is nearer its start (%d bp, against %d bp)" % (odir, what, mine_d, od)


def _shown(pos, rot, length):
    return ((pos + rot) % length if (rot and length) else pos) + 1


def summarize(conn, bid):
    _ensure(conn)
    b = conn.execute("SELECT * FROM sanger_batches WHERE batch_id=?", (bid,)).fetchone()
    rows = conn.execute("SELECT * FROM sanger_alignments WHERE batch_id=? ORDER BY id", (bid,)).fetchall()
    if not rows:
        return None
    b = dict(b) if b else {}
    rot, rlen = int(b.get("rotation_offset") or 0), len(b.get("ref_sequence") or "")
    by_file = OrderedDict()
    for r in rows:
        by_file.setdefault(r["ab1_filename"], []).append(r)
    reads = OrderedDict((k, read_of(v)) for k, v in by_file.items())
    groups = OrderedDict()
    for k, v in by_file.items():
        pk = v[0]["pair_key"]
        groups.setdefault(("p", pk) if pk else ("s", k), []).append(k)
    clones = []
    for (kind, key), files in groups.items():
        rs = [reads[f] for f in files if reads[f]]
        if not rs:
            continue
        paired = len(rs) == 2
        muts, outr = OrderedDict(), []
        for i, rd in enumerate(rs):
            other = rs[1 - i] if paired else None
            discounted = 0
            for ev in rd["events"]:
                st, why = judge(ev, rd, other)
                if st == "discounted":
                    discounted += 1
                k = (ev[0], ev[1], ev[3]) if st != "discounted" else (ev[0], ev[1], ev[3], rd["ab1"])
                m = muts.setdefault(k, {"kind": ev[0], "pos": _shown(ev[1], rot, rlen), "rpos": ev[1], "key": "%s:%d:%s%s" % (ev[0], ev[1], ev[3] or "-", ":" + str(rd["id"]) if st == "discounted" else ""), "ref": ev[2], "alt": ev[3], "status": st, "reason": why, "reads": []})
                m["reads"].append(rd["name"])
            subs_counted = sum(1 for ev in rd["events"] if ev[0] == "sub" and judge(ev, rd, other)[0] != "discounted")
            tot = rd["total"] or 1
            outr.append({"id": rd["id"], "ab1": rd["ab1"], "name": rd["name"], "orientation": "reverse" if rd["rev"] else "forward", "length": rd["total"],
                         "identity": round(rd["matches"] / tot * 100, 2) if rd["total"] else 0.0, "adj_identity": round((tot - subs_counted) / tot * 100, 2) if rd["total"] else 0.0,
                         "differences": len(rd["events"]), "not_counted": discounted, "start": rd["lo"] + 1, "end": rd["hi"]})
        union = set()
        for rd in rs:
            union |= set(rd["cover"])
        csubs = sum(1 for m in muts.values() if m["kind"] == "sub" and m["status"] != "discounted")
        mlist = sorted(muts.values(), key=lambda m: (m["pos"], m["kind"]))
        name = (rows_name(by_file[files[0]]) if not paired else (by_file[files[0]][0]["pair_name"] or " + ".join(r["name"] for r in outr)))
        clones.append({"key": key if kind == "p" else None, "name": name, "paired": paired, "reads": outr, "best_identity": max(r["adj_identity"] for r in outr),
                       "consensus_identity": round((len(union) - csubs) / len(union) * 100, 2) if union else 0.0,
                       "counted": sum(1 for m in mlist if m["status"] != "discounted"), "not_counted": sum(1 for m in mlist if m["status"] == "discounted"), "mutations": mlist})
    best = max(clones, key=lambda c: c["best_identity"]) if clones else None
    return {"batch_id": bid, "ref_name": b.get("ref_name") or rows[0]["ref_name"], "created": b.get("created"), "worked": int(b.get("worked") or 0), "worked_clone": b.get("worked_clone") or "",
            "worked_at": b.get("worked_at") or "", "workflow_date": b.get("workflow_date") or "", "made": _made(b), "reads": len(by_file), "clones": clones,
            "best_identity": best["best_identity"] if best else 0.0, "best_clone": best["name"] if best else ""}


def _made(b):
    import json
    try:
        return json.loads(b.get("made") or "[]")
    except ValueError:
        return []


def rows_name(rows):
    return re.sub(r" \(part \d+/\d+\)$", "", rows[0]["name"] or "")


# ── endpoints ───────────────────────────────────────────────────────────────────

class PairSpec(BaseModel):
    name: Optional[str] = ""
    files: Optional[List[str]] = None
    ids: Optional[List[int]] = None


class PairsBody(BaseModel):
    pairs: List[PairSpec]


@router.put("/sanger/batch/{bid}/pairs")
def set_pairs(bid: str, body: PairsBody):
    with get_db() as conn:
        _ensure(conn)
        rows = conn.execute("SELECT id, ab1_filename, name FROM sanger_alignments WHERE batch_id=?", (bid,)).fetchall()
        if not rows:
            raise HTTPException(404, "Batch not found")
        files = sorted({r["ab1_filename"] for r in rows})
        def resolve(spec_file):
            for f in files:
                if f == spec_file or f.endswith("_" + spec_file):
                    return f
            raise HTTPException(400, "No read called %s in this batch" % spec_file)
        used, plan = set(), []
        for sp in body.pairs:
            if sp.files and len(sp.files) == 2:
                two = [resolve(x) for x in sp.files]
            elif sp.ids and len(sp.ids) == 2:
                m = {r["id"]: r["ab1_filename"] for r in rows}
                if any(i not in m for i in sp.ids):
                    raise HTTPException(400, "A read of this pair is not in this batch")
                two = [m[i] for i in sp.ids]
            else:
                raise HTTPException(400, "A pair needs exactly two reads")
            if two[0] == two[1] or used & set(two):
                raise HTTPException(400, "A read can be in one pair only, and a pair needs two different reads")
            used |= set(two); plan.append((two, (sp.name or "").strip()))
        conn.execute("UPDATE sanger_alignments SET pair_key=NULL, pair_name=NULL WHERE batch_id=?", (bid,))
        for n, (two, nm) in enumerate(plan, 1):
            for f in two:
                conn.execute("UPDATE sanger_alignments SET pair_key=?, pair_name=? WHERE batch_id=? AND ab1_filename=?", ("p%d" % n, nm or None, bid, f))
        conn.commit()
        _refresh_block(conn, bid)
        return summarize(conn, bid)


@router.get("/sanger/batch/{bid}/summary")
def get_summary(bid: str):
    with get_db() as conn:
        s = summarize(conn, bid)
    if not s:
        raise HTTPException(404, "Batch not found")
    return s


@router.get("/sanger/summaries")
def list_summaries():
    with get_db() as conn:
        _ensure(conn)
        out = []
        for r in conn.execute("SELECT DISTINCT batch_id FROM sanger_alignments WHERE batch_id IS NOT NULL AND batch_id != ''").fetchall():
            s = summarize(conn, r["batch_id"])
            if s:
                for c in s["clones"]:
                    c.pop("mutations", None)
                out.append(s)
    return {"items": out}


class WorkedBody(BaseModel):
    worked: bool
    clone: Optional[str] = ""


@router.put("/sanger/batch/{bid}/worked")
def set_worked(bid: str, body: WorkedBody):
    with get_db() as conn:
        _ensure(conn)
        if not conn.execute("SELECT 1 FROM sanger_alignments WHERE batch_id=? LIMIT 1", (bid,)).fetchone():
            raise HTTPException(404, "Batch not found")
        if not conn.execute("SELECT 1 FROM sanger_batches WHERE batch_id=?", (bid,)).fetchone():
            conn.execute("INSERT INTO sanger_batches (batch_id, ref_sequence, ref_name, created) VALUES (?,?,?,?)", (bid, "", "", datetime.utcnow().isoformat()))
        conn.execute("UPDATE sanger_batches SET worked=?, worked_clone=?, worked_at=? WHERE batch_id=?",
                     (1 if body.worked else 0, (body.clone or "").strip() if body.worked else "", datetime.now().isoformat() if body.worked else "", bid))
        conn.commit()
        _refresh_block(conn, bid)
        return summarize(conn, bid)


# ── the Workflow block ──────────────────────────────────────────────────────────

def _block(sm, project, hhmm):
    e = _h.escape
    head = '<span class="wf-time" contenteditable="false">%s</span> <strong>Sanger:</strong> <a href="#sanger/%s" class="wf-sg-link" title="Open this Sanger result">%s</a> \u2014 best %.1f%%%s' % (
        hhmm, e(sm["batch_id"], quote=True), e(sm["ref_name"] or "reference"), sm["best_identity"], (" (%s)" % e(sm["best_clone"])) if sm["best_clone"] else "")
    if sm.get("made"):
        head += " \u00b7 updated reference saved as %s" % ", ".join(e(m["name"]) for m in sm["made"])
    if sm["worked"]:
        head += ' <strong>\u2713 worked</strong>' + ((" (%s)" % e(sm["worked_clone"])) if sm["worked_clone"] else "")
    lines = "".join('<p>%s%s: best %.1f%%, %d difference%s counted%s</p>' % (e(c["name"]), " (forward + reverse)" if c["paired"] else "", c["best_identity"], c["counted"], "" if c["counted"] == 1 else "s",
                                                                          (", %d not counted" % c["not_counted"]) if c["not_counted"] else "") for c in sm["clones"])
    grp = (' data-groups="%s"' % e(project, quote=True)) if project else ""
    return '<div class="wf-block wf-protocol" data-run-id="sg_%s"%s>%s%s</div>' % (e(sm["batch_id"], quote=True), grp, head, lines)


def _anchor(bid):
    return re.compile(r'<div class="wf-block wf-protocol" data-run-id="sg_%s"[^>]*>.*?</div>' % re.escape(bid), re.S)


def _write_block(conn, bid, day, project):
    sm = summarize(conn, bid)
    blk = _block(sm, project, datetime.now().strftime("%H:%M"))
    pat, now = _anchor(bid), datetime.utcnow().isoformat()
    rows = conn.execute("SELECT date, content FROM day_documents").fetchall()
    for r in rows:                                                     # already written somewhere: written again in place
        if pat.search(r["content"] or ""):
            conn.execute("UPDATE day_documents SET content=?, updated=? WHERE date=?", (pat.sub(lambda m: blk, r["content"], count=1), now, r["date"]))
            return r["date"]
    row = conn.execute("SELECT content FROM day_documents WHERE date=?", (day,)).fetchone()
    if row:
        conn.execute("UPDATE day_documents SET content=?, updated=? WHERE date=?", ((row["content"] or "") + "\n" + blk, now, day))
    else:
        conn.execute("INSERT INTO day_documents (date, content, updated) VALUES (?,?,?)", (day, blk, now))
    conn.execute("INSERT OR IGNORE INTO workflow_migration_log (date, migrated_at) VALUES (?,?)", (day, now))
    return day


def _refresh_block(conn, bid):
    b = conn.execute("SELECT workflow_date, project FROM sanger_batches WHERE batch_id=?", (bid,)).fetchone()
    if b and b["workflow_date"]:
        _write_block(conn, bid, b["workflow_date"], b["project"] or "")
        conn.commit()


class WfBody(BaseModel):
    date: Optional[str] = ""
    project: Optional[str] = ""


@router.post("/sanger/batch/{bid}/to-workflow")
def to_workflow(bid: str, body: WfBody):
    day = body.date if (body.date and _DAY.match(body.date)) else date.today().isoformat()
    with get_db() as conn:
        _ensure(conn)
        if not conn.execute("SELECT 1 FROM sanger_alignments WHERE batch_id=? LIMIT 1", (bid,)).fetchone():
            raise HTTPException(404, "Batch not found")
        if not conn.execute("SELECT 1 FROM sanger_batches WHERE batch_id=?", (bid,)).fetchone():
            conn.execute("INSERT INTO sanger_batches (batch_id, ref_sequence, ref_name, created) VALUES (?,?,?,?)", (bid, "", "", datetime.utcnow().isoformat()))
        project = (body.project or "").strip()
        wrote = _write_block(conn, bid, day, project)
        conn.execute("UPDATE sanger_batches SET workflow_date=?, project=? WHERE batch_id=?", (wrote, project, bid))
        conn.commit()
        s = summarize(conn, bid)
    return {"date": wrote, "summary": s}


# ── update the reference from a result ──────────────────────────────────────────
import copy
import io
import json
import os
import pathlib

TABLE_PREFIXES = {"plasmids": ("plasmid",), "gblocks": ("gblock",), "kit_parts": ("kit_part", "kitpart"), "parts": ("part",)}
SAVE_AS = {"plasmid": ("plasmids", "plasmid"), "gblock": ("gblocks", "gblock"), "kitpart": ("kit_parts", "kitpart"), "part": ("parts", "part")}
GBDIR = "/data/gb_files"


class Shift:
    """Where positions go when the edits are made (insertions before an index, deletions of an index, in the same coordinates)."""
    def __init__(self, edits):
        self.ins = sorted((p, len(a)) for k, p, r, a in edits if k == "ins")
        self.dels = sorted(p for k, p, r, a in edits if k == "del")

    def start(self, x):                                              # an insertion AT a feature's first base is before the feature
        return x + sum(n for p, n in self.ins if p <= x) - sum(1 for d in self.dels if d < x)

    def end(self, x):                                                # an insertion AT a feature's end (exclusive) is after it
        return x + sum(n for p, n in self.ins if p < x) - sum(1 for d in self.dels if d < x)

    def base(self, p):
        return p + sum(n for q, n in self.ins if q <= p) - sum(1 for d in self.dels if d < p)

    def before_ins(self, p):
        return p + sum(n for q, n in self.ins if q < p) - sum(1 for d in self.dels if d < p)


def apply_to_seq(seq, edits):
    pieces = list(seq)
    for kind, pos, ref, alt in edits:
        if kind in ("sub", "del"):
            if pos >= len(seq) or seq[pos].upper() != (ref or "").upper():
                raise HTTPException(400, "The reference no longer has %s at position %d, so this change cannot be applied" % (ref, pos + 1))
            pieces[pos] = alt if kind == "sub" else ""
    for kind, pos, ref, alt in edits:
        if kind == "ins":
            pieces[pos] = alt + pieces[pos]
    return "".join(pieces)


def _label(kind, shown, ref, alt):
    return "Sanger: %s" % (("%s%d%s" % (ref, shown, alt)) if kind == "sub" else ("\u0394%s%d" % (ref, shown) if kind == "del" else "ins %s at %d" % (alt, shown)))


def _marks(edits, sh, new_len):
    out = []
    for kind, pos, ref, alt in edits:
        if kind == "sub":
            a = sh.base(pos); b = a + 1
        elif kind == "ins":
            a = sh.before_ins(pos); b = a + len(alt)
        else:
            j = pos + sum(n for q, n in sh.ins if q <= pos) - sum(1 for d in sh.dels if d < pos)
            a, b = max(0, j - 1), min(new_len, j + 1)
        if b > a:
            out.append((a, b, (kind, pos, ref, alt)))
    return out


def _source_entry(conn, b):
    table, rid = b.get("ref_table"), b.get("ref_id")
    if table not in TABLE_PREFIXES or not rid:
        hits = []
        for t in TABLE_PREFIXES:
            hits += [(t, str(x["id"])) for x in conn.execute("SELECT id FROM %s WHERE name=?" % t, (b.get("ref_name") or "",)).fetchall()]
        if len(hits) != 1:
            return None
        table, rid = hits[0]
    row = conn.execute("SELECT * FROM %s WHERE id=?" % table, (rid,)).fetchone()
    return (table, int(rid), dict(row)) if row else None


def _source_record(table, rid, row):
    from Bio import SeqIO
    names = ["%s_%s.gb" % (p, rid) for p in TABLE_PREFIXES[table]] + ([row["gb_file"]] if row.get("gb_file") and row["gb_file"] != "pending" else [])
    for n in names:
        f = pathlib.Path(GBDIR) / n
        if f.exists():
            try:
                return SeqIO.read(f, "genbank")
            except Exception:
                return None
    return None


def _plan(conn, bid):
    _ensure(conn)
    b = conn.execute("SELECT * FROM sanger_batches WHERE batch_id=?", (bid,)).fetchone()
    if not b or not (b["ref_sequence"] or "").strip():
        raise HTTPException(404, "This result has no stored reference to update")
    b = dict(b); seq = b["ref_sequence"].upper(); L = len(seq); rot = int(b.get("rotation_offset") or 0); k = (-rot) % L if L else 0
    orig = seq[k:] + seq[:k]
    src = _source_entry(conn, b); rec, used = None, "aligned"
    if src:
        rec = _source_record(*src)
        if rec is not None and str(rec.seq).upper() == orig:
            used = "original"
        else:
            rec = None
    circ = b.get("ref_circular")
    if circ is None:
        circ = 1 if (rot or (src and src[0] == "plasmids")) else 0
    return {"b": b, "seq": seq, "L": L, "rot": rot, "orig": orig, "src": src, "rec": rec, "used": used, "circular": bool(circ)}


def _edits(sm, plan, keys):
    byk = {m["key"]: m for c in sm["clones"] for m in c["mutations"]}
    sel, seen = [], {}
    for k in keys:
        m = byk.get(k)
        if not m:
            raise HTTPException(400, "A change that was ticked is not in this result any more (%s)" % k)
        slot = ("ins", m["rpos"]) if m["kind"] == "ins" else ("base", m["rpos"])
        if slot in seen and seen[slot]["key"] != k:
            raise HTTPException(409, "Two ticked changes want the same place (position %d): untick one" % m["pos"])
        seen[slot] = m; sel.append((m["kind"], m["rpos"], m["ref"], m["alt"], m["pos"]))
    return sel


def _build(plan, sel, mark):
    """Returns (new_seq, record_or_None, lite_annotations, stats) with the edits made in the coordinates of the path that is used."""
    from Bio.Seq import Seq
    from Bio.SeqFeature import SeqFeature, FeatureLocation, CompoundLocation
    from Bio.SeqRecord import SeqRecord
    shown = {(k, p): sh for k, p, r, a, sh in sel}
    st = {"subs": sum(1 for e in sel if e[0] == "sub"), "dels": sum(1 for e in sel if e[0] == "del"), "ins": sum(1 for e in sel if e[0] == "ins")}
    if plan["used"] == "original":
        L, rot = plan["L"], plan["rot"]
        edits = sorted([(k, (p + rot) % L, r, a) for k, p, r, a, sh in sel], key=lambda e: e[1]); disp = {(k, (p + rot) % L): sh for k, p, r, a, sh in sel}
        new = apply_to_seq(plan["orig"], edits); sh = Shift(edits); rec = plan["rec"]; feats, kept, short, dropped = [], 0, 0, 0
        for f in rec.features:
            parts, grown = [], False
            for part in f.location.parts:
                ns, ne = sh.start(int(part.start)), sh.end(int(part.end))
                if ne > ns:
                    parts.append(FeatureLocation(ns, ne, strand=part.strand)); grown = grown or (ne - ns) != (int(part.end) - int(part.start))
            if not parts:
                dropped += 1; continue
            feats.append(SeqFeature(parts[0] if len(parts) == 1 else CompoundLocation(parts), type=f.type, id=f.id, qualifiers=copy.deepcopy(f.qualifiers))); kept += 1; short += 1 if grown else 0
        if mark:
            for a, b, (k, p, r, al) in _marks(edits, sh, len(new)):
                lab = _label(k, disp[(k, p)], r, al)
                feats.append(SeqFeature(FeatureLocation(a, b, strand=1), type="misc_difference", qualifiers={"label": [lab], "note": ["Sanger-verified difference from the reference this was made from"], "ApEinfo_fwdcolor": ["#c25a4a"]}))
        out = SeqRecord(Seq(new), id=rec.id, name=rec.name, description=rec.description, features=feats, annotations=dict(rec.annotations))
        st.update({"kept": kept, "shortened": short, "dropped": dropped})
        return new, out, [], st
    edits = sorted([(k, p, r, a) for k, p, r, a, sh in sel], key=lambda e: e[1]); sh = Shift(edits); L, rot = plan["L"], plan["rot"]
    new_rot = apply_to_seq(plan["seq"], edits)
    annos = json.loads(plan["b"].get("ref_annotations") or "[]"); na, kept, short, dropped = [], 0, 0, 0
    for a in annos:
        s_, e_ = sh.start(int(a["start"])), sh.end(int(a["end"]))
        if e_ > s_:
            na.append({**a, "start": s_, "end": e_}); kept += 1; short += 1 if (e_ - s_) != (int(a["end"]) - int(a["start"])) else 0
        else:
            dropped += 1
    if mark:
        for a, b, (k, p, r, al) in _marks(edits, sh, len(new_rot)):
            na.append({"type": "misc_difference", "label": _label(k, shown[(k, p)], r, al), "start": a, "end": b, "strand": 1, "color": "#c25a4a"})
    new = new_rot
    if rot and L:
        from features.sanger.router import _rotate_ref_and_annos
        k2 = sh.base((L - rot) % L) % max(1, len(new_rot)); new, na = _rotate_ref_and_annos(new_rot, na, k2, len(new_rot))
    lite = [{"name": a.get("label") or a.get("type") or "feature", "start": int(a["start"]), "end": int(a["end"]), "direction": -1 if a.get("strand") == -1 else 1, "color": a.get("color") or "#95A5A6", "type": a.get("type") or "misc_feature"} for a in na]
    st.update({"kept": kept, "shortened": short, "dropped": dropped})
    return new, None, lite, st


def _taken(conn, save_as, name):
    t = SAVE_AS.get(save_as, SAVE_AS["plasmid"])[0]
    return bool(conn.execute("SELECT 1 FROM %s WHERE lower(name)=lower(?)" % t, ((name or "").strip(),)).fetchone())


@router.get("/sanger/batch/{bid}/update-preview")
def update_preview(bid: str):
    with get_db() as conn:
        plan = _plan(conn, bid); sm = summarize(conn, bid)
        src, ref_name = plan["src"], sm["ref_name"]
        changes = []
        for c in sm["clones"]:
            for m in c["mutations"]:
                changes.append({"key": m["key"], "kind": m["kind"], "pos": m["pos"], "ref": m["ref"], "alt": m["alt"], "status": m["status"], "reason": m["reason"], "reads": m["reads"], "clone": c["name"], "default": m["status"] != "discounted"})
        save_as = {"plasmids": "plasmid", "gblocks": "gblock", "kit_parts": "kitpart", "parts": "part"}.get(src[0] if src else "", "plasmid")
        name = "%s (seq-verified)" % ref_name
        return {"ref_name": ref_name, "length": plan["L"], "used": plan["used"], "circular": plan["circular"], "source": ({"table": src[0], "id": src[1], "project": src[2].get("project") or "", "name": src[2].get("name")} if src else None),
                "changes": changes, "suggest": {"name": name, "project": (src[2].get("project") or "") if src else "", "save_as": save_as, "taken": _taken(conn, save_as, name)}, "made": sm["made"]}


class UpdBody(BaseModel):
    keys: List[str]
    name: str
    project: Optional[str] = ""
    save_as: Optional[str] = "plasmid"
    circular: Optional[bool] = None
    mark: Optional[bool] = True
    use_text: Optional[str] = ""
    dry_run: Optional[bool] = False


@router.post("/sanger/batch/{bid}/update-reference")
def update_reference(bid: str, body: UpdBody):
    from features.cloning.router import save_product, SaveProductRequest, _locus
    save_as = (body.save_as or "plasmid").lower()
    if save_as not in SAVE_AS:
        raise HTTPException(400, "Save it as a plasmid, gBlock, part or kit part")
    name = (body.name or "").strip()
    with get_db() as conn:
        plan = _plan(conn, bid); sm = summarize(conn, bid); sel = _edits(sm, plan, body.keys)
        taken = bool(name) and _taken(conn, save_as, name)
    new, rec, lite, st = _build(plan, sel, bool(body.mark)) if sel else (plan["orig"] if plan["used"] == "original" else plan["seq"], None, [], {"subs": 0, "dels": 0, "ins": 0, "kept": 0, "shortened": 0, "dropped": 0})
    if not sel:
        raise HTTPException(400, "Tick at least one change to apply")
    info = {"length": len(new), "old_length": plan["L"], "applied": len(sel), "used": plan["used"], "name_taken": taken, **st}
    if body.dry_run:
        return info
    if not name:
        raise HTTPException(400, "Give the new listing a name")
    if taken:
        raise HTTPException(409, "There is already a %s called %s" % (save_as, name))
    circ = plan["circular"] if body.circular is None else bool(body.circular)
    use = (body.use_text or "").strip() or "Sanger-verified update of %s: %d change%s applied (%s)" % (sm["ref_name"], len(sel), "" if len(sel) == 1 else "s", date.today().isoformat())
    out = save_product(SaveProductRequest(mode="sanger", product_seq=new, product_annotations=lite, product_name=name, save_as=save_as, overwrite=False, topology="circular" if circ else "linear", template_name=sm["ref_name"], project=(body.project or "").strip() or None, use_text=use))
    new_id = out["plasmid_id"]; ftype = SAVE_AS[save_as][1]
    if rec is not None:
        from Bio import SeqIO
        rec.id = rec.name = _locus(name); rec.annotations["topology"] = "circular" if circ else "linear"; rec.annotations.setdefault("molecule_type", "DNA")
        rec.description = use
        buf = io.StringIO(); SeqIO.write(rec, buf, "genbank")
        with open(os.path.join(GBDIR, "%s_%d.gb" % (ftype, new_id)), "w") as f:
            f.write(buf.getvalue())
    with get_db() as conn:
        _ensure(conn)
        made = _made(dict(conn.execute("SELECT made FROM sanger_batches WHERE batch_id=?", (bid,)).fetchone() or {})) + [{"type": ftype, "id": new_id, "name": out["plasmid_name"], "date": date.today().isoformat(), "changes": len(sel)}]
        conn.execute("UPDATE sanger_batches SET made=? WHERE batch_id=?", (json.dumps(made), bid)); conn.commit()
        _refresh_block(conn, bid)
    return {**info, "id": new_id, "type": ftype, "name": out["plasmid_name"]}
