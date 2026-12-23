"""Annotation editing on .gb files, with a revision history you can revert.

Writing annotations back into a user's own map files is only safe if every
write is undoable, so this keeps **the whole file** before each change
rather than a diff. A 5 kb plasmid's GenBank text is 20-40 kB; storing a
few dozen revisions of each costs less than one structure file, and an
exact byte-for-byte restore beats replaying edits that might not invert
cleanly.

Colours are stored as ApEinfo qualifiers (`ApEinfo_fwdcolor` /
`ApEinfo_revcolor`), which is what ApE, SnapGene and Benchling all read.
Names go in `/label` and `/gene`, because different viewers prefer
different ones and writing both avoids a feature that looks unnamed in
whichever tool you happen to open.
"""

import os
import re
from datetime import datetime

from core.database import register_table, get_db

register_table("gb_revisions", """CREATE TABLE IF NOT EXISTS gb_revisions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL,
    dna_id INTEGER NOT NULL,
    gb_path TEXT NOT NULL DEFAULT '',
    content TEXT NOT NULL DEFAULT '',
    feature_count INTEGER NOT NULL DEFAULT 0,
    source TEXT NOT NULL DEFAULT 'manual',
    summary TEXT NOT NULL DEFAULT '',
    created TEXT NOT NULL DEFAULT '',
    is_revert INTEGER NOT NULL DEFAULT 0)""")

MAX_REVISIONS = 50          # per record; oldest pruned beyond this
_COLOUR_RE = re.compile(r"^#[0-9A-Fa-f]{6}$")


def _now():
    return datetime.utcnow().isoformat()


def read_features(path):
    """Every feature in a .gb file, flattened for editing.

    Index is positional and is what an edit refers to, so a caller must
    re-read after any write — indices shift when features are removed.
    """
    out = []
    if not path or not os.path.isfile(path):
        return out
    try:
        from Bio import SeqIO
        rec = next(SeqIO.parse(path, "genbank"))
    except Exception:
        return out
    for i, f in enumerate(rec.features):
        q = f.qualifiers
        colour = ""
        for key in ("ApEinfo_fwdcolor", "ApEinfo_revcolor", "color", "colour"):
            if q.get(key):
                colour = str(q[key][0])
                break
        name = ""
        for key in ("label", "gene", "product", "note"):
            if q.get(key):
                name = str(q[key][0])
                break
        start, end = int(f.location.start) + 1, int(f.location.end)
        parts = list(getattr(f.location, "parts", []) or [])
        if len(parts) == 2:
            hi_part = next((q for q in parts if int(q.end) == len(rec.seq)), None)
            lo_part = next((q for q in parts if int(q.start) == 0), None)
            if hi_part is not None and lo_part is not None and hi_part is not lo_part:
                # Across the origin: min/max would say 1..N, so say 2951..60.
                start, end = int(hi_part.start) + 1, int(lo_part.end)
        out.append({
            "index": i,
            "type": f.type,
            "name": name,
            "colour": colour,
            "start": start,      # 1-based inclusive; > end when the feature wraps
            "end": end,
            "strand": -1 if getattr(f.location, "strand", 1) == -1 else 1,
            "note": str(q.get("note", [""])[0]) if q.get("note") else "",
        })
    return out


def snapshot(conn, kind, dna_id, gb_path, source, summary, is_revert=False):
    """Store the current file before it is changed. Returns the revision id
    or None when there is nothing on disk yet."""
    if not gb_path or not os.path.isfile(gb_path):
        return None
    try:
        with open(gb_path, "r", encoding="utf-8", errors="replace") as fh:
            content = fh.read()
    except OSError:
        return None
    n = len(read_features(gb_path))
    cur = conn.execute(
        "INSERT INTO gb_revisions (kind, dna_id, gb_path, content, feature_count, "
        "source, summary, created, is_revert) VALUES (?,?,?,?,?,?,?,?,?)",
        (kind, int(dna_id), gb_path, content, n, source, summary[:400],
         _now(), 1 if is_revert else 0))
    # Prune oldest beyond the cap, so a busy record cannot grow without end.
    conn.execute(
        "DELETE FROM gb_revisions WHERE kind=? AND dna_id=? AND id NOT IN "
        "(SELECT id FROM gb_revisions WHERE kind=? AND dna_id=? ORDER BY id DESC LIMIT ?)",
        (kind, int(dna_id), kind, int(dna_id), MAX_REVISIONS))
    return cur.lastrowid


def apply_edits(path, edits, additions=None, deletions=None):
    """Rewrite a .gb file's features.

    `edits`     {index: {name?, colour?, start?, end?, strand?, type?, note?}}
    `additions` [{name, start, end, strand?, type?, colour?, note?}]
    `deletions` [index, ...]

    Sequence and header are untouched — only the FEATURES table is
    rewritten, so nothing else in the file can be lost by an annotation
    edit. Returns the new feature count.
    """
    from Bio import SeqIO
    from Bio.SeqFeature import SeqFeature, FeatureLocation, CompoundLocation

    records = list(SeqIO.parse(path, "genbank"))
    if not records:
        raise ValueError("Not a readable GenBank file")
    rec = records[0]
    seq_len = len(rec.seq)
    deletions = set(deletions or [])
    edits = edits or {}

    def _set(feat, data):
        if data.get("name") is not None:
            # Both, because viewers disagree about which they show.
            feat.qualifiers["label"] = [str(data["name"])[:120]]
            feat.qualifiers["gene"] = [str(data["name"])[:120]]
        if data.get("note") is not None:
            feat.qualifiers["note"] = [str(data["note"])[:400]]
        col = data.get("colour")
        if col:
            if not _COLOUR_RE.match(str(col)):
                raise ValueError("Colour must be #rrggbb, got %r" % col)
            feat.qualifiers["ApEinfo_fwdcolor"] = [str(col)]
            feat.qualifiers["ApEinfo_revcolor"] = [str(col)]

    kept = []
    for i, feat in enumerate(rec.features):
        if i in deletions:
            continue
        data = edits.get(i) or edits.get(str(i))
        if data:
            start = int(data.get("start", int(feat.location.start) + 1))
            end = int(data.get("end", int(feat.location.end)))
            strand = int(data.get("strand", getattr(feat.location, "strand", 1) or 1))
            if start < 1 or end > seq_len or end <= start:
                raise ValueError("Feature %d: %d-%d is outside 1-%d" % (i, start, end, seq_len))
            feat.location = FeatureLocation(start - 1, end, strand=-1 if strand == -1 else 1)
            if data.get("type"):
                feat.type = str(data["type"])[:40]
            _set(feat, data)
        kept.append(feat)

    for add in (additions or []):
        start, end = int(add.get("start", 1)), int(add.get("end", 1))
        wrap = end < start       # crosses position 1 of a circular sequence
        if start < 1 or start > seq_len or end < 1 or end > seq_len or end == start:
            raise ValueError("New feature %d-%d is outside 1-%d" % (start, end, seq_len))
        strand = -1 if int(add.get("strand", 1)) == -1 else 1
        if wrap:
            # Pieces in READING order: a plus-strand feature reads up to the
            # end of the sequence then continues from 1; a minus-strand one
            # reads down to 1 then continues from the top.
            hi = FeatureLocation(start - 1, seq_len, strand=strand)
            lo = FeatureLocation(0, end, strand=strand)
            loc = CompoundLocation([hi, lo] if strand == 1 else [lo, hi])
        else:
            loc = FeatureLocation(start - 1, end, strand=strand)
        feat = SeqFeature(loc, type=str(add.get("type") or "CDS")[:40], qualifiers={})
        _set(feat, add)
        kept.append(feat)

    kept.sort(key=lambda f: (int(f.location.start), int(f.location.end)))
    rec.features = kept
    # molecule_type is required by the GenBank writer and is missing from
    # some files produced by older tools.
    rec.annotations.setdefault("molecule_type", "DNA")
    SeqIO.write(rec, path, "genbank")
    return len(kept)


def revert(conn, revision_id):
    """Restore a stored revision, snapshotting the current file first so the
    revert is itself undoable."""
    row = conn.execute("SELECT * FROM gb_revisions WHERE id=?", (revision_id,)).fetchone()
    if not row:
        raise ValueError("Revision not found")
    row = dict(row)
    path = row["gb_path"]
    if not path:
        raise ValueError("That revision has no file path")
    snapshot(conn, row["kind"], row["dna_id"], path, "revert",
             "Before reverting to revision %d" % revision_id, is_revert=True)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as fh:
        fh.write(row["content"])
    return row


def history(conn, kind, dna_id, limit=50):
    rows = conn.execute(
        "SELECT id, kind, dna_id, feature_count, source, summary, created, is_revert "
        "FROM gb_revisions WHERE kind=? AND dna_id=? ORDER BY id DESC LIMIT ?",
        (kind, int(dna_id), limit)).fetchall()
    return [dict(r) for r in rows]
