"""Protein feature — proteins linked to DNA components, translation from
start codons, structure files, and protein calculators (MW/kDa, pI, ...).

A protein row points at a DNA component (a part, gBlock, plasmid or kit
part). The coding region lives on that component: either its stored
sequence, or a CDS feature in its .gb file. Translation finds the first
start codon (ATG, else GTG/TTG, flagged) and translates from it to the
first stop. Explicit coding_start / coding_end on the protein row win
over both. Nothing here writes to the DNA tables.
"""
import hashlib
import os
import re
import uuid
from datetime import datetime
from typing import Optional

from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel

from core.database import register_table, get_db, ensure_column

GB_DIR = "/data/gb_files"
PROTEIN_FILES_DIR = "/data/protein_files"
os.makedirs(GB_DIR, exist_ok=True)
os.makedirs(PROTEIN_FILES_DIR, exist_ok=True)

register_table("proteins", """CREATE TABLE IF NOT EXISTS proteins (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    description TEXT DEFAULT '',
    dna_kind TEXT,
    dna_id INTEGER,
    coding_start INTEGER,
    coding_end INTEGER,
    project TEXT DEFAULT '',
    notes TEXT DEFAULT '',
    created TEXT NOT NULL,
    updated TEXT NOT NULL)""")

register_table("protein_structures", """CREATE TABLE IF NOT EXISTS protein_structures (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    protein_id INTEGER,
    name TEXT NOT NULL,
    file_kind TEXT NOT NULL,
    filename TEXT NOT NULL,
    stored_name TEXT NOT NULL,
    source TEXT DEFAULT '',
    notes TEXT DEFAULT '',
    size INTEGER NOT NULL DEFAULT 0,
    created TEXT NOT NULL)""")

register_table("protein_calculations", """CREATE TABLE IF NOT EXISTS protein_calculations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    input_kind TEXT NOT NULL,
    input_length INTEGER NOT NULL DEFAULT 0,
    protein_length INTEGER NOT NULL DEFAULT 0,
    mw_da REAL,
    kda REAL,
    pi REAL,
    created TEXT NOT NULL)""")

router = APIRouter(prefix="/api", tags=["protein"])

# kind -> (table, sequence column or None, .gb file prefix or None)
# Plasmids and kit parts store no sequence column — their sequence comes
# from the .gb file in GB_DIR (plasmid_<id>.gb / kitpart_<id>.gb), the
# same layout features/import_data uses.
DNA_KINDS = {
    "part": ("parts", "sequence", "part"),
    "gblock": ("gblocks", "sequence", "gblock"),
    "plasmid": ("plasmids", None, "plasmid"),
    "kitpart": ("kit_parts", None, "kitpart"),
    "primer": ("primers", "sequence", None),
}
DNA_OPTION_KINDS = ["part", "gblock", "plasmid", "kitpart"]

CODON_TO_AA = {
    'TTT': 'F', 'TTC': 'F', 'TTA': 'L', 'TTG': 'L', 'CTT': 'L', 'CTC': 'L',
    'CTA': 'L', 'CTG': 'L', 'ATT': 'I', 'ATC': 'I', 'ATA': 'I', 'ATG': 'M',
    'GTT': 'V', 'GTC': 'V', 'GTA': 'V', 'GTG': 'V', 'TCT': 'S', 'TCC': 'S',
    'TCA': 'S', 'TCG': 'S', 'CCT': 'P', 'CCC': 'P', 'CCA': 'P', 'CCG': 'P',
    'ACT': 'T', 'ACC': 'T', 'ACA': 'T', 'ACG': 'T', 'GCT': 'A', 'GCC': 'A',
    'GCA': 'A', 'GCG': 'A', 'TAT': 'Y', 'TAC': 'Y', 'TAA': '*', 'TAG': '*',
    'CAT': 'H', 'CAC': 'H', 'CAA': 'Q', 'CAG': 'Q', 'AAT': 'N', 'AAC': 'N',
    'AAA': 'K', 'AAG': 'K', 'GAT': 'D', 'GAC': 'D', 'GAA': 'E', 'GAG': 'E',
    'TGT': 'C', 'TGC': 'C', 'TGA': '*', 'TGG': 'W', 'CGT': 'R', 'CGC': 'R',
    'CGA': 'R', 'CGG': 'R', 'AGT': 'S', 'AGC': 'S', 'AGA': 'R', 'AGG': 'R',
    'GGT': 'G', 'GGC': 'G', 'GGA': 'G', 'GGG': 'G',
}
START_CODONS = ("ATG", "GTG", "TTG")

# Average isotopic residue masses (Da) — the mass of the residue in a
# chain, i.e. amino acid minus water. Chain MW = sum + one water.
RESIDUE_MASS = {
    'A': 71.0788, 'R': 156.1875, 'N': 114.1038, 'D': 115.0886,
    'C': 103.1388, 'E': 129.1155, 'Q': 128.1307, 'G': 57.0519,
    'H': 137.1411, 'I': 113.1594, 'L': 113.1594, 'K': 128.1741,
    'M': 131.1925, 'F': 147.1766, 'P': 97.1167, 'S': 87.0782,
    'T': 101.1051, 'W': 186.2132, 'Y': 163.1760, 'V': 99.1326,
}
WATER_MASS = 18.01524
# Expasy ProtParam pKa set: N-term 7.5, C-term 3.55, Asp 3.65, Glu 4.25,
# His 6.0, Cys 8.35, Tyr 10.1, Lys 10.5, Arg 12.0.


def _table_exists(conn, name):
    return conn.execute(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name=?",
        (name,)).fetchone() is not None


_COMPLEMENT = str.maketrans("ACGTRYKMBVDHNacgtrykmbvdhn", "TGCAYRMKVBHDNtgcayrmkvbhdn")


def _revcomp_dna(seq):
    return _clean_dna(seq).translate(_COMPLEMENT)[::-1]


def _clean_dna(seq):
    return "".join(ch for ch in (seq or "").upper() if ch.isalpha()).replace("U", "T")


def _parse_gb_file(path):
    """Return (full sequence, first CDS sequence or None) from a GenBank file."""
    try:
        from Bio import SeqIO
    except ImportError:
        return "", None
    if not os.path.isfile(path):
        return "", None
    try:
        records = list(SeqIO.parse(path, "genbank"))
    except Exception:
        return "", None
    if not records:
        return "", None
    rec = records[0]
    full = str(rec.seq)
    cds = None
    for feat in rec.features:
        if feat.type == "CDS":
            try:
                cds = str(feat.location.extract(rec.seq))
            except Exception:
                cds = None
            break
    return full, cds


def _get_dna_component(kind, dna_id):
    """Look up a DNA component and its sequence (column first, then .gb file).
    Returns {found, kind, id, name, sequence, cds_sequence, source}."""
    info = DNA_KINDS.get((kind or "").lower())
    if not info:
        return {"found": False, "kind": kind, "id": dna_id, "name": "",
                "sequence": "", "cds_sequence": None, "source": "unknown kind"}
    table, seq_col, gb_prefix = info
    row = None
    try:
        with get_db() as conn:
            if _table_exists(conn, table):
                r = conn.execute("SELECT * FROM " + table + " WHERE id=?", (dna_id,)).fetchone()
                row = dict(r) if r else None
    except Exception:
        row = None
    if not row:
        return {"found": False, "kind": kind, "id": dna_id, "name": "",
                "sequence": "", "cds_sequence": None, "source": "not found"}
    seq = (row.get(seq_col) or "") if seq_col else ""
    cds = None
    source = "sequence column" if seq else "none"
    if gb_prefix:
        full, cds_found = _parse_gb_file(os.path.join(GB_DIR, "%s_%s.gb" % (gb_prefix, dna_id)))
        if full and not seq:
            seq = full
            source = "gb file"
        if cds_found:
            cds = cds_found
    return {"found": True, "kind": kind, "id": dna_id, "name": row.get("name") or "",
            "sequence": seq, "cds_sequence": cds, "source": source}


def _find_start(region):
    """First start codon in the region, scanning left to right."""
    for i in range(0, max(0, len(region) - 2)):
        if region[i:i + 3] in START_CODONS:
            return i, region[i:i + 3]
    return None, None


def _translate_from_start(seq, coding_start=None, coding_end=None):
    """Translate from the first start codon in the (optional) 1-based,
    inclusive coding region of `seq` to the first stop codon."""
    seq = _clean_dna(seq)
    warnings = []
    if not seq:
        return {"ok": False, "protein": "", "warnings": ["No DNA sequence available."],
                "dna_used": "", "coding_start": None, "coding_end": None}
    start_idx, end_idx = 0, len(seq)
    if coding_start is not None:
        try:
            start_idx = max(0, int(coding_start) - 1)
        except (TypeError, ValueError):
            start_idx = 0
    if coding_end is not None:
        try:
            end_idx = min(len(seq), int(coding_end))
        except (TypeError, ValueError):
            end_idx = len(seq)
    if end_idx <= start_idx:
        return {"ok": False, "protein": "", "warnings": ["Coding region is empty or inverted."],
                "dna_used": "", "coding_start": start_idx + 1, "coding_end": end_idx}
    region = seq[start_idx:end_idx]
    pos, codon = _find_start(region)
    if pos is None:
        return {"ok": False, "protein": "",
                "warnings": ["No start codon (ATG/GTG/TTG) found in the coding region."],
                "dna_used": region, "coding_start": start_idx + 1, "coding_end": end_idx}
    if codon != "ATG":
        warnings.append("Non-canonical start codon %s (ATG preferred)." % codon)
    aa = []
    stop_pos = None
    i = pos
    while i + 3 <= len(region):
        a = CODON_TO_AA.get(region[i:i + 3], "X")
        if a == "*":
            stop_pos = i + 1
            break
        aa.append(a)
        i += 3
    if stop_pos is None:
        warnings.append("No stop codon — translation runs to the end of the coding region.")
    if len(region) - i > 0:
        warnings.append("Trailing %d base(s) do not form a complete codon." % (len(region) - i))
    return {"ok": True, "protein": "".join(aa), "start_codon": codon,
            "start_pos": start_idx + pos + 1, "start_pos_in_region": pos + 1,
            "frame": (pos % 3) + 1, "stop_pos": stop_pos, "dna_used": region,
            "coding_start": start_idx + 1, "coding_end": end_idx, "warnings": warnings}


def _protein_stats(protein):
    """Length, MW/kDa, pI (Expasy ProtParam pKa set, bisection), composition,
    aromaticity, extinction coefficient, charged residue counts."""
    protein = "".join(c for c in (protein or "").upper() if c.isalpha())
    if not protein:
        return {"ok": False, "warnings": ["No protein sequence."]}
    counts = {}
    for c in protein:
        counts[c] = counts.get(c, 0) + 1
    warnings = []
    unknown = sorted(c for c in counts if c not in RESIDUE_MASS)
    if unknown:
        warnings.append("Unknown residues excluded from MW: " + ", ".join(unknown))
    length = len(protein)
    known = [c for c in protein if c in RESIDUE_MASS]
    mw = sum(RESIDUE_MASS[c] for c in known) + WATER_MASS if known else None

    def charge(ph):
        pos = 1.0 / (1.0 + 10 ** (ph - 7.5))
        pos += counts.get("H", 0) / (1.0 + 10 ** (ph - 6.0))
        pos += counts.get("K", 0) / (1.0 + 10 ** (ph - 10.5))
        pos += counts.get("R", 0) / (1.0 + 10 ** (ph - 12.0))
        neg = 1.0 / (1.0 + 10 ** (3.55 - ph))
        neg += counts.get("D", 0) / (1.0 + 10 ** (3.65 - ph))
        neg += counts.get("E", 0) / (1.0 + 10 ** (4.25 - ph))
        neg += counts.get("C", 0) / (1.0 + 10 ** (8.35 - ph))
        neg += counts.get("Y", 0) / (1.0 + 10 ** (10.1 - ph))
        return pos - neg

    lo, hi = 0.0, 14.0
    for _ in range(60):
        mid = (lo + hi) / 2.0
        if charge(mid) > 0:
            lo = mid
        else:
            hi = mid
    out = {
        "ok": True,
        "length": length,
        "mw_da": round(mw, 1) if mw else None,
        "kda": round(mw / 1000.0, 3) if mw else None,
        "pi": round((lo + hi) / 2.0, 2),
        "composition": {c: {"count": counts[c], "percent": round(100.0 * counts[c] / length, 1)}
                        for c in sorted(counts)},
        "aromaticity_percent": round(100.0 * (counts.get("F", 0) + counts.get("H", 0)
                                             + counts.get("W", 0) + counts.get("Y", 0)) / length, 1),
        "extinction_coefficient": 5500 * counts.get("W", 0) + 1490 * counts.get("Y", 0) + 125 * counts.get("C", 0),
        "charged_positive": counts.get("K", 0) + counts.get("R", 0) + counts.get("H", 0),
        "charged_negative": counts.get("D", 0) + counts.get("E", 0),
        "warnings": warnings,
        "pka_set": "Expasy ProtParam (N-term 7.5, C-term 3.55, Asp 3.65, Glu 4.25, His 6.0, Cys 8.35, Tyr 10.1, Lys 10.5, Arg 12.0)",
    }
    out.update(_biopython_extras(protein, warnings))
    return out


# Kyte-Doolittle GRAVY and the Guruprasad instability index both need lookup
# tables (the instability one is a 400-entry dipeptide matrix), so they come
# from Biopython rather than being re-typed here. Biopython raises on any
# residue outside the standard 20 — including the 'X' our own translator
# emits for ambiguous codons — so this is best-effort and returns None
# rather than failing the whole stats call.
def _biopython_extras(protein, warnings):
    blank = {"gravy": None, "instability_index": None, "instability_verdict": None}
    clean = "".join(c for c in protein if c in RESIDUE_MASS and c not in ("X",))
    if len(clean) < 5:
        return blank
    if len(clean) != len(protein):
        warnings.append("Non-standard residues excluded from GRAVY / instability.")
    try:
        from Bio.SeqUtils.ProtParam import ProteinAnalysis
        pa = ProteinAnalysis(clean)
        ii = pa.instability_index()
        return {
            "gravy": round(pa.gravy(), 3),
            "instability_index": round(ii, 2),
            # Guruprasad's own cutoff: >40 predicts a short in-vivo half-life.
            "instability_verdict": "unstable" if ii > 40 else "stable",
        }
    except Exception as e:
        warnings.append("GRAVY / instability unavailable: %s" % e)
        return blank


def _validate_coding(coding_start, coding_end):
    if coding_start is not None and int(coding_start) < 1:
        raise HTTPException(400, "coding_start must be >= 1")
    if coding_end is not None and int(coding_end) < 1:
        raise HTTPException(400, "coding_end must be >= 1")
    if coding_start is not None and coding_end is not None and int(coding_end) <= int(coding_start):
        raise HTTPException(400, "coding_end must be after coding_start")


def _translation_for_row(row):
    """(dna component, translation) for a proteins row, or (None, None)."""
    if not row.get("dna_kind") or not row.get("dna_id"):
        return None, None
    comp = _get_dna_component(row["dna_kind"], row["dna_id"])
    if not comp["found"]:
        return comp, {"ok": False, "protein": "", "warnings": ["DNA component not found."]}
    # coding_start / coding_end are ALWAYS stored in forward coordinates, so
    # they line up with what a sequence viewer shows. For a minus-strand CDS
    # the sequence is reverse-complemented and the span is mirrored onto the
    # new coordinate frame: forward [s, e] becomes [L-e+1, L-s+1].
    cstart, cend = row.get("coding_start"), row.get("coding_end")
    if int(row.get("strand") or 1) == -1:
        comp = dict(comp)
        fwd = _clean_dna(comp.get("sequence") or "")
        L = len(fwd)
        comp["sequence"] = _revcomp_dna(fwd)
        comp["cds_sequence"] = None
        if cstart is not None and cend is not None and L:
            cstart, cend = L - int(cend) + 1, L - int(cstart) + 1
    if cstart or cend:
        tr = _translate_from_start(comp["sequence"], cstart, cend)
    elif comp.get("cds_sequence"):
        tr = _translate_from_start(comp["cds_sequence"])
        if tr.get("ok"):
            tr["source"] = "CDS feature in .gb file"
    else:
        tr = _translate_from_start(comp["sequence"])
        if tr.get("ok") and not (row.get("coding_start") or row.get("coding_end")):
            tr["source"] = "first start codon in sequence (set coding_start/coding_end or a CDS annotation to be precise)"
    return comp, tr


# ── Cached card stats ────────────────────────────────────────────────────────
# The library view shows kDa / pI / length / charge for every protein at
# once. Computing those live would mean re-reading a .gb file off disk and
# re-translating once per card on every page load, so they're cached on the
# row instead and recomputed on write or on an explicit refresh.
#
# seq_hash is the invalidation key: if the translated sequence still hashes
# to the stored value, the cached numbers are still correct. That catches
# edits to the underlying DNA component, which a timestamp on the protein
# row would miss entirely.

_STAT_COLUMNS = [
    ("protein_seq", "TEXT DEFAULT ''"),
    ("seq_hash", "TEXT DEFAULT ''"),
    ("seq_len", "INTEGER"),
    ("kda", "REAL"),
    ("pi", "REAL"),
    ("ext_coeff", "INTEGER"),
    ("aromaticity", "REAL"),
    ("gravy", "REAL"),
    ("instability", "REAL"),
    ("charge_pos", "INTEGER"),
    ("charge_neg", "INTEGER"),
    ("colour", "TEXT DEFAULT ''"),
    ("stats_updated", "TEXT DEFAULT ''"),
    ("stats_note", "TEXT DEFAULT ''"),
    # -1 means the CDS reads on the reverse strand. coding_start/coding_end
    # stay in FORWARD coordinates; _translation_for_row mirrors them onto the
    # reverse complement when translating.
    ("strand", "INTEGER DEFAULT 1"),
]

# Distinguishable at a glance and readable against the cream page. Assigned
# round-robin by row id so a given protein keeps its colour across reloads.
CARD_COLOURS = [
    "#5b7a5e", "#7a5b6e", "#4f6d8a", "#8a6a4f", "#6b5b8a", "#3f7a72",
    "#8a5b5b", "#5f7a3f", "#7a7a3f", "#4a5b7a", "#7a4f6d", "#3f6d5b",
]


def _ensure_stat_columns(conn):
    for col, decl in _STAT_COLUMNS:
        ensure_column(conn, "proteins", col, decl)


def _seq_hash(seq):
    return hashlib.sha1((seq or "").encode("utf-8")).hexdigest()[:16]


def _compute_stats_for_row(row):
    """Resolve a protein row to its translated sequence and card stats.
    Returns a dict of column -> value ready to write onto the row."""
    comp, tr = _translation_for_row(row)
    if not tr or not tr.get("ok"):
        note = "No DNA component linked." if not comp else \
            "; ".join((tr or {}).get("warnings") or ["Could not translate."])
        return {"protein_seq": "", "seq_hash": "", "seq_len": None, "kda": None,
                "pi": None, "ext_coeff": None, "aromaticity": None, "gravy": None,
                "instability": None, "charge_pos": None, "charge_neg": None,
                "stats_updated": datetime.utcnow().isoformat(), "stats_note": note}
    seq = tr.get("protein") or ""
    s = _protein_stats(seq)
    return {
        "protein_seq": seq,
        "seq_hash": _seq_hash(seq),
        "seq_len": s.get("length"),
        "kda": s.get("kda"),
        "pi": s.get("pi"),
        "ext_coeff": s.get("extinction_coefficient"),
        "aromaticity": s.get("aromaticity_percent"),
        "gravy": s.get("gravy"),
        "instability": s.get("instability_index"),
        "charge_pos": s.get("charged_positive"),
        "charge_neg": s.get("charged_negative"),
        "stats_updated": datetime.utcnow().isoformat(),
        "stats_note": "; ".join(s.get("warnings") or []),
    }


def _write_stats(conn, protein_id, stats):
    cols = ", ".join("%s=?" % k for k in stats)
    conn.execute("UPDATE proteins SET " + cols + " WHERE id=?",
                 list(stats.values()) + [protein_id])


def _refresh_row_stats(conn, row):
    """Recompute and persist stats for one row; returns the merged row."""
    stats = _compute_stats_for_row(row)
    if not row.get("colour"):
        stats["colour"] = CARD_COLOURS[int(row["id"]) % len(CARD_COLOURS)]
    _write_stats(conn, row["id"], stats)
    merged = dict(row)
    merged.update(stats)
    return merged


class CreateProtein(BaseModel):
    name: str
    description: Optional[str] = ""
    dna_kind: Optional[str] = None
    dna_id: Optional[int] = None
    coding_start: Optional[int] = None
    coding_end: Optional[int] = None
    project: Optional[str] = ""
    notes: Optional[str] = ""


class UpdateProtein(BaseModel):
    name: Optional[str] = None
    description: Optional[str] = None
    dna_kind: Optional[str] = None
    dna_id: Optional[int] = None
    coding_start: Optional[int] = None
    coding_end: Optional[int] = None
    project: Optional[str] = None
    notes: Optional[str] = None


@router.get("/protein/proteins")
def list_proteins():
    with get_db() as conn:
        _ensure_stat_columns(conn)
        rows = conn.execute("SELECT * FROM proteins ORDER BY name ASC").fetchall()
        items = [dict(r) for r in rows]
        dirty = False
        for i, item in enumerate(items):
            # Fill on first sight only. A protein whose underlying DNA has
            # since been edited keeps stale numbers until someone hits
            # Refresh — the alternative is re-translating every .gb file on
            # every page load, which is what the cache exists to avoid.
            if not item.get("stats_updated"):
                items[i] = _refresh_row_stats(conn, item)
                dirty = True
            elif not item.get("colour"):
                colour = CARD_COLOURS[int(item["id"]) % len(CARD_COLOURS)]
                conn.execute("UPDATE proteins SET colour=? WHERE id=?", (colour, item["id"]))
                items[i]["colour"] = colour
                dirty = True
        if dirty:
            conn.commit()
        for item in items:
            item["structure_count"] = conn.execute(
                "SELECT COUNT(*) AS n FROM protein_structures WHERE protein_id=?",
                (item["id"],)).fetchone()["n"]
    return {"items": items}


class RefreshStats(BaseModel):
    protein_id: Optional[int] = None


@router.post("/protein/stats/refresh")
def refresh_stats(body: RefreshStats):
    """Recompute cached card stats. No protein_id means all of them."""
    with get_db() as conn:
        _ensure_stat_columns(conn)
        if body.protein_id:
            rows = conn.execute("SELECT * FROM proteins WHERE id=?", (body.protein_id,)).fetchall()
            if not rows:
                raise HTTPException(404, "Protein not found")
        else:
            rows = conn.execute("SELECT * FROM proteins").fetchall()
        updated = [_refresh_row_stats(conn, dict(r)) for r in rows]
        conn.commit()
    return {"ok": True, "updated": len(updated), "items": updated}


@router.post("/protein/proteins")
def create_protein(body: CreateProtein):
    if not (body.name or "").strip():
        raise HTTPException(400, "A name is required")
    _validate_coding(body.coding_start, body.coding_end)
    if (body.dna_kind or body.dna_id) and not (body.dna_kind and body.dna_id):
        raise HTTPException(400, "Link both a DNA kind and an id, or neither")
    if body.dna_kind and body.dna_kind.lower() not in DNA_KINDS:
        raise HTTPException(400, "dna_kind must be one of " + ", ".join(sorted(DNA_KINDS)))
    now = datetime.utcnow().isoformat()
    with get_db() as conn:
        cur = conn.execute(
            "INSERT INTO proteins (name, description, dna_kind, dna_id, coding_start, coding_end, project, notes, created, updated) "
            "VALUES (?,?,?,?,?,?,?,?,?,?)",
            (body.name.strip(), body.description or "", body.dna_kind, body.dna_id,
             body.coding_start, body.coding_end, body.project or "", body.notes or "", now, now))
        conn.commit()
        row = dict(conn.execute("SELECT * FROM proteins WHERE id=?", (cur.lastrowid,)).fetchone())
    return row


@router.get("/protein/proteins/{protein_id}")
def get_protein(protein_id: int):
    with get_db() as conn:
        row = conn.execute("SELECT * FROM proteins WHERE id=?", (protein_id,)).fetchone()
    if not row:
        raise HTTPException(404, "Protein not found")
    item = dict(row)
    comp, tr = _translation_for_row(item)
    item["dna"] = comp
    item["translation"] = tr
    item["stats"] = _protein_stats(tr["protein"]) if tr and tr.get("ok") else None
    return item


@router.put("/protein/proteins/{protein_id}")
def update_protein(protein_id: int, body: UpdateProtein):
    with get_db() as conn:
        existing = conn.execute("SELECT * FROM proteins WHERE id=?", (protein_id,)).fetchone()
    if not existing:
        raise HTTPException(404, "Protein not found")
    fields = {k: v for k, v in body.dict().items() if v is not None}
    if not fields:
        return dict(existing)
    merged = dict(existing)
    merged.update(fields)
    _validate_coding(merged.get("coding_start"), merged.get("coding_end"))
    if merged.get("dna_kind") and merged.get("dna_kind").lower() not in DNA_KINDS:
        raise HTTPException(400, "dna_kind must be one of " + ", ".join(sorted(DNA_KINDS)))
    fields["updated"] = datetime.utcnow().isoformat()
    with get_db() as conn:
        conn.execute("UPDATE proteins SET " + ", ".join(k + "=?" for k in fields) + " WHERE id=?",
                     tuple(fields.values()) + (protein_id,))
        conn.commit()
        row = dict(conn.execute("SELECT * FROM proteins WHERE id=?", (protein_id,)).fetchone())
    return row


@router.delete("/protein/proteins/{protein_id}")
def delete_protein(protein_id: int):
    with get_db() as conn:
        if not conn.execute("SELECT 1 FROM proteins WHERE id=?", (protein_id,)).fetchone():
            raise HTTPException(404, "Protein not found")
        conn.execute("DELETE FROM proteins WHERE id=?", (protein_id,))
        conn.commit()
    return {"ok": True}


@router.get("/protein/dna-options")
def dna_options(kind: Optional[str] = None, q: Optional[str] = None):
    kinds = [kind.lower()] if kind else DNA_OPTION_KINDS
    items = []
    for k in kinds:
        info = DNA_KINDS.get(k)
        if not info:
            continue
        table, seq_col, gb_prefix = info
        try:
            with get_db() as conn:
                if not _table_exists(conn, table):
                    continue
                rows = conn.execute("SELECT * FROM " + table + " ORDER BY name ASC").fetchall()
        except Exception:
            continue
        for r in rows:
            r = dict(r)
            if q and q.lower() not in (r.get("name") or "").lower():
                continue
            items.append({"kind": k, "id": r["id"], "name": r.get("name") or "",
                          "has_sequence": bool(r.get(seq_col)) if seq_col else False,
                          "has_gb": bool(r.get("gb_file")) if gb_prefix else False})
        if len(items) >= 200:
            break
    return {"items": items[:200]}


@router.get("/protein/dna/{kind}/{dna_id}/translate")
def translate_dna_component(kind: str, dna_id: int, coding_start: Optional[int] = None, coding_end: Optional[int] = None):
    comp = _get_dna_component(kind, dna_id)
    if not comp["found"]:
        raise HTTPException(404, "DNA component not found")
    if coding_start or coding_end:
        tr = _translate_from_start(comp["sequence"], coding_start, coding_end)
    elif comp.get("cds_sequence"):
        tr = _translate_from_start(comp["cds_sequence"])
        if tr.get("ok"):
            tr["source"] = "CDS feature in .gb file"
    else:
        tr = _translate_from_start(comp["sequence"])
    return {"dna": comp, "translation": tr,
            "stats": _protein_stats(tr["protein"]) if tr.get("ok") else None}


class CalculateRequest(BaseModel):
    sequence: str
    kind: Optional[str] = None  # "protein" | "dna" | None (auto-detect)


@router.post("/protein/calculate")
def calculate(body: CalculateRequest):
    raw = "".join((body.sequence or "").split())
    if not raw:
        raise HTTPException(400, "A sequence is required")
    kind = (body.kind or "").lower()
    if kind not in ("protein", "dna"):
        kind = "dna" if set(raw.upper()) <= set("ACGTN") else "protein"
    translation = None
    if kind == "dna":
        translation = _translate_from_start(raw)
        if not translation.get("ok"):
            raise HTTPException(400, "; ".join(translation.get("warnings") or ["Could not translate"] ))
        protein_seq = translation["protein"]
    else:
        protein_seq = "".join(c for c in raw.upper() if c.isalpha())
        if len(protein_seq) < 2:
            raise HTTPException(400, "Protein sequence needs at least 2 residues")
    stats = _protein_stats(protein_seq)
    now = datetime.utcnow().isoformat()
    with get_db() as conn:
        conn.execute(
            "INSERT INTO protein_calculations (input_kind, input_length, protein_length, mw_da, kda, pi, created) "
            "VALUES (?,?,?,?,?,?,?)",
            (kind, len(raw), stats.get("length", 0), stats.get("mw_da"), stats.get("kda"), stats.get("pi"), now))
        conn.commit()
    return {"input_kind": kind, "input_length": len(raw), "protein": protein_seq,
            "translation": translation, "stats": stats}


@router.get("/protein/calculations")
def calculation_history():
    with get_db() as conn:
        rows = conn.execute("SELECT * FROM protein_calculations ORDER BY created DESC LIMIT 50").fetchall()
    return {"items": [dict(r) for r in rows]}


@router.delete("/protein/calculations/{calc_id}")
def delete_calculation(calc_id: int):
    with get_db() as conn:
        conn.execute("DELETE FROM protein_calculations WHERE id=?", (calc_id,))
        conn.commit()
    return {"ok": True}


# ── Structure files ──────────────────────────────────────────────────────────

_ALLOWED_STRUCTURE = {".pdb": "pdb", ".cif": "cif", ".mmcif": "cif",
                      ".fasta": "fasta", ".fa": "fasta"}


async def _store_structure(protein_id, name, source, notes, file):
    if protein_id is not None:
        with get_db() as conn:
            if not conn.execute("SELECT 1 FROM proteins WHERE id=?", (protein_id,)).fetchone():
                raise HTTPException(404, "Protein not found")
    fname = file.filename or ""
    ext = os.path.splitext(fname)[1].lower()
    if ext not in _ALLOWED_STRUCTURE:
        raise HTTPException(400, "Structure files must be .pdb, .cif, .mmcif or .fasta")
    contents = await file.read()
    stored = "%s_%s" % (uuid.uuid4().hex, re.sub(r"[^A-Za-z0-9._-]", "_", os.path.basename(fname)))
    with open(os.path.join(PROTEIN_FILES_DIR, stored), "wb") as fh:
        fh.write(contents)
    now = datetime.utcnow().isoformat()
    with get_db() as conn:
        cur = conn.execute(
            "INSERT INTO protein_structures (protein_id, name, file_kind, filename, stored_name, source, notes, size, created) "
            "VALUES (?,?,?,?,?,?,?,?,?)",
            (protein_id, (name or os.path.splitext(fname)[0]).strip(), _ALLOWED_STRUCTURE[ext], fname,
             stored, source or "", notes or "", len(contents), now))
        conn.commit()
        row = dict(conn.execute("SELECT * FROM protein_structures WHERE id=?", (cur.lastrowid,)).fetchone())
    return row


@router.post("/protein/structures")
async def upload_structure(protein_id: Optional[int] = Form(None), name: Optional[str] = Form(""),
                           source: Optional[str] = Form(""), notes: Optional[str] = Form(""),
                           file: UploadFile = File(...)):
    return await _store_structure(protein_id, name, source, notes, file)


@router.post("/protein/proteins/{protein_id}/structures")
async def upload_structure_for_protein(protein_id: int, name: Optional[str] = Form(""),
                                       source: Optional[str] = Form(""), notes: Optional[str] = Form(""),
                                       file: UploadFile = File(...)):
    return await _store_structure(protein_id, name, source, notes, file)


@router.get("/protein/structures")
def list_structures(protein_id: Optional[int] = None):
    with get_db() as conn:
        if protein_id is not None:
            rows = conn.execute("SELECT * FROM protein_structures WHERE protein_id=? ORDER BY created DESC", (protein_id,)).fetchall()
        else:
            rows = conn.execute("SELECT * FROM protein_structures ORDER BY created DESC").fetchall()
    return {"items": [dict(r) for r in rows]}


@router.get("/protein/structures/{structure_id}/download")
def download_structure(structure_id: int):
    with get_db() as conn:
        row = conn.execute("SELECT * FROM protein_structures WHERE id=?", (structure_id,)).fetchone()
    if not row:
        raise HTTPException(404, "Structure not found")
    path = os.path.join(PROTEIN_FILES_DIR, row["stored_name"])
    if not os.path.isfile(path):
        raise HTTPException(404, "Structure file missing on disk")
    return FileResponse(path, filename=row["filename"], media_type="application/octet-stream")


@router.delete("/protein/structures/{structure_id}")
def delete_structure(structure_id: int):
    with get_db() as conn:
        row = conn.execute("SELECT * FROM protein_structures WHERE id=?", (structure_id,)).fetchone()
        if not row:
            raise HTTPException(404, "Structure not found")
        conn.execute("DELETE FROM protein_structures WHERE id=?", (structure_id,))
        conn.commit()
    path = os.path.join(PROTEIN_FILES_DIR, row["stored_name"])
    if os.path.isfile(path):
        os.remove(path)
    return {"ok": True}


# ── RCSB PDB bridge ──────────────────────────────────────────────────────────
# Two routes in: auto-suggest runs the protein's translated sequence through
# RCSB's sequence-search service and returns candidate entries with their
# percent identity, and fetch pulls one entry's mmCIF into protein_structures.
#
# Chosen over fetching by UniProt cross-reference because a protein row here
# links to a DNA component, not an accession — there is often no accession to
# look up. Sequence search works from what we actually have.
#
# Identity matters: a 28%-identity hit is a fold relative, not "the structure
# of this protein". The percentage is returned so the UI can show it rather
# than presenting hits as if they were all equivalent.

RCSB_SEARCH = "https://search.rcsb.org/rcsbsearch/v2/query"
RCSB_ENTRY = "https://data.rcsb.org/rest/v1/core/entry/"
RCSB_FILE = "https://files.rcsb.org/download/%s.cif"
_PDB_ID_RE = re.compile(r"^[0-9][A-Za-z0-9]{3}$")


class PdbFetch(BaseModel):
    pdb_id: str
    name: Optional[str] = ""


def _protein_sequence_or_400(protein_id):
    with get_db() as conn:
        _ensure_stat_columns(conn)
        row = conn.execute("SELECT * FROM proteins WHERE id=?", (protein_id,)).fetchone()
        if not row:
            raise HTTPException(404, "Protein not found")
        row = dict(row)
        seq = row.get("protein_seq") or ""
        if not seq:
            row = _refresh_row_stats(conn, row)
            conn.commit()
            seq = row.get("protein_seq") or ""
    if not seq:
        raise HTTPException(400, row.get("stats_note") or "No translated sequence for this protein")
    return row, seq


@router.get("/protein/proteins/{protein_id}/pdb-suggest")
def pdb_suggest(protein_id: int, identity: float = 0.3, rows: int = 10):
    import httpx
    row, seq = _protein_sequence_or_400(protein_id)
    if len(seq) < 20:
        raise HTTPException(400, "Sequence too short for an RCSB sequence search (needs 20+ residues)")
    identity = max(0.0, min(1.0, identity))
    rows = max(1, min(25, rows))
    query = {
        "query": {"type": "terminal", "service": "sequence",
                  "parameters": {"evalue_cutoff": 1, "identity_cutoff": identity,
                                 "sequence_type": "protein", "value": seq}},
        # verbose is required: the default response carries only identifier
        # and score, with no sequence_identity or alignment length at all.
        "request_options": {"scoring_strategy": "sequence",
                            "results_verbosity": "verbose",
                            "sort": [{"sort_by": "score", "direction": "desc"}],
                            "paginate": {"start": 0, "rows": rows}},
        "return_type": "polymer_entity",
    }
    try:
        with httpx.Client(timeout=25) as client:
            r = client.post(RCSB_SEARCH, json=query)
            if r.status_code == 204:
                return {"items": [], "note": "No RCSB hits at %d%% identity." % round(identity * 100)}
            r.raise_for_status()
            data = r.json()
    except httpx.HTTPError as e:
        raise HTTPException(502, "RCSB search failed: %s" % e)

    items = []
    for hit in (data.get("result_set") or []):
        ident = hit.get("identifier") or ""
        pdb_id = ident.split("_")[0]
        pct = cover = evalue = None
        for svc in (hit.get("services") or []):
            for node in (svc.get("nodes") or []):
                for ctx in (node.get("match_context") or []):
                    if ctx.get("sequence_identity") is not None:
                        pct = round(100.0 * float(ctx["sequence_identity"]), 1)
                    # Identity without coverage misleads: 100% over 20 of 300
                    # residues is a motif match, not this protein's structure.
                    if ctx.get("alignment_length") and len(seq):
                        cover = round(100.0 * float(ctx["alignment_length"]) / len(seq), 1)
                    if ctx.get("evalue") is not None:
                        evalue = ctx["evalue"]
        items.append({"pdb_id": pdb_id, "entity": ident,
                      "score": round(float(hit.get("score") or 0), 3),
                      "identity_percent": pct, "coverage_percent": cover,
                      "evalue": evalue, "title": ""})

    # One title lookup per unique entry. Capped, and failures are non-fatal —
    # a missing title shouldn't sink the whole suggestion list.
    try:
        with httpx.Client(timeout=15) as client:
            seen = {}
            for item in items[:10]:
                pid = item["pdb_id"]
                if pid not in seen:
                    try:
                        er = client.get(RCSB_ENTRY + pid)
                        seen[pid] = ((er.json().get("struct") or {}).get("title") or "") if er.status_code == 200 else ""
                    except Exception:
                        seen[pid] = ""
                item["title"] = seen[pid]
    except Exception:
        pass
    return {"items": items, "query_length": len(seq), "identity_cutoff": identity,
            "total_hits": data.get("total_count")}


@router.post("/protein/proteins/{protein_id}/pdb-fetch")
def pdb_fetch(protein_id: int, body: PdbFetch):
    import httpx
    pdb_id = (body.pdb_id or "").strip().upper()
    if not _PDB_ID_RE.match(pdb_id):
        raise HTTPException(400, "A PDB id is 4 characters, starting with a digit (e.g. 1TFD)")
    with get_db() as conn:
        if not conn.execute("SELECT 1 FROM proteins WHERE id=?", (protein_id,)).fetchone():
            raise HTTPException(404, "Protein not found")
    try:
        with httpx.Client(timeout=40, follow_redirects=True) as client:
            r = client.get(RCSB_FILE % pdb_id)
            if r.status_code == 404:
                raise HTTPException(404, "RCSB has no entry %s" % pdb_id)
            r.raise_for_status()
            content = r.content
    except HTTPException:
        raise
    except httpx.HTTPError as e:
        raise HTTPException(502, "Could not download %s from RCSB: %s" % (pdb_id, e))
    if not content or len(content) < 200:
        raise HTTPException(502, "RCSB returned an empty file for %s" % pdb_id)
    # A 200 carrying an HTML error page would otherwise be stored as a
    # structure and only fail later, in the viewer.
    if not content.lstrip()[:5].startswith(b"data_"):
        raise HTTPException(502, "RCSB did not return an mmCIF file for %s" % pdb_id)

    stored = "%s.cif" % uuid.uuid4().hex
    with open(os.path.join(PROTEIN_FILES_DIR, stored), "wb") as fh:
        fh.write(content)
    now = datetime.utcnow().isoformat()
    with get_db() as conn:
        cur = conn.execute(
            "INSERT INTO protein_structures (protein_id, name, file_kind, filename, stored_name, source, notes, size, created) "
            "VALUES (?,?,?,?,?,?,?,?,?)",
            (protein_id, (body.name or "PDB %s" % pdb_id).strip(), "cif", "%s.cif" % pdb_id,
             stored, "RCSB %s" % pdb_id,
             "Experimental structure from RCSB. B-factors are crystallographic, not pLDDT.",
             len(content), now))
        conn.commit()
        row = dict(conn.execute("SELECT * FROM protein_structures WHERE id=?", (cur.lastrowid,)).fetchone())
    return row


# ── CDS scan across the DNA manager ──────────────────────────────────────────
# Finds coding sequences in plasmids (annotated CDS features plus a de novo
# ATG->stop scan) and matches each one against coding sequences everywhere
# else in the DNA manager, comparing PROTEIN rather than nucleotides so a
# codon-optimised copy matches its parent exactly. See cds_scan.py.

from features.protein import cds_scan as _cds

# Which tables can be scanned or searched, and how to reach their sequence.
# Mirrors DNA_KINDS but adds the circular flag and the .gb path, both of
# which the ORF scan needs.
_SCAN_KINDS = {
    "plasmid": {"table": "plasmids", "seq_col": None, "gb": "plasmid", "circular": True},
    "kitpart": {"table": "kit_parts", "seq_col": None, "gb": "kitpart", "circular": True},
    "gblock":  {"table": "gblocks", "seq_col": "sequence", "gb": "gblock", "circular": False},
    "part":    {"table": "parts", "seq_col": "sequence", "gb": "part", "circular": False},
}


def _scan_records(conn, kinds):
    """Load DNA manager rows for the given kinds, with sequence and .gb path."""
    rows = []
    for kind in kinds:
        info = _SCAN_KINDS.get(kind)
        if not info:
            continue
        if not _table_exists(conn, info["table"]):
            continue
        cols = conn.execute("PRAGMA table_info(%s)" % info["table"]).fetchall()
        names = {c[1] for c in cols}
        for r in conn.execute("SELECT * FROM %s" % info["table"]).fetchall():
            r = dict(r)
            seq = ""
            if info["seq_col"] and info["seq_col"] in names:
                seq = _clean_dna(r.get(info["seq_col"]) or "")
            gb_path = os.path.join(GB_DIR, "%s_%s.gb" % (info["gb"], r["id"])) if info["gb"] else None
            if not seq and gb_path:
                full, _ = _parse_gb_file(gb_path)
                seq = _clean_dna(full)
            rows.append({
                "kind": kind, "id": r["id"], "name": r.get("name") or "",
                "project": r.get("project") or "", "sequence": seq,
                "circular": info["circular"], "gb_path": gb_path,
                "has_sequence": bool(seq),
            })
    return rows


class CdsScanRequest(BaseModel):
    sources: Optional[list] = None          # kinds to scan for CDSs
    targets: Optional[list] = None          # kinds to search for matches
    min_aa: Optional[int] = 50
    include_unannotated: Optional[bool] = True
    max_substitutions: Optional[int] = 25
    only_with_matches: Optional[bool] = False
    # A protein present in this many source records or more is treated as
    # backbone (markers, lacZ, origins) and hidden by default. Occurrence
    # count beats a curated list here: it adapts to whatever vectors are
    # actually in use. 0 disables the filter.
    common_threshold: Optional[int] = 4
    hide_common: Optional[bool] = True
    hide_standard_parts: Optional[bool] = False
    # Drop ORF-scan hits that lie across a CDS the .gb file already
    # annotates — same DNA read in another frame, not a discovery.
    suppress_overlapping: Optional[bool] = True
    # Floor for a match to be reported at all. For containment relations
    # (truncation / fragment / extension) this is coverage, where a short
    # peptide inside a long ORF scores ~20% and is meaningless.
    min_identity: Optional[float] = 70.0


@router.post("/protein/cds-scan")
def cds_scan(body: CdsScanRequest):
    sources = [k for k in (body.sources or ["plasmid"]) if k in _SCAN_KINDS]
    # Default to plasmids and gBlocks. Kit parts are shared backbone
    # fragments, so they match everything weakly and add noise.
    targets = [k for k in (body.targets or ["plasmid", "gblock"]) if k in _SCAN_KINDS]
    if not sources:
        raise HTTPException(400, "Pick at least one source kind to scan")
    min_aa = max(10, min(5000, int(body.min_aa or 50)))
    max_subs = max(1, min(200, int(body.max_substitutions or 25)))
    min_identity = max(0.0, min(100.0, float(body.min_identity if body.min_identity is not None else 70.0)))

    with get_db() as conn:
        all_kinds = sorted(set(sources) | set(targets))
        records = _scan_records(conn, all_kinds)

    # Build the catalogue once over everything, then pull the source CDSs out
    # of it. Scanning each record twice (once as source, once as target)
    # would double the ORF work on the common case where they overlap.
    catalogue, by_record = [], {}
    skipped = []
    for rec in records:
        if not rec["has_sequence"]:
            skipped.append({"kind": rec["kind"], "id": rec["id"], "name": rec["name"],
                            "reason": "no sequence on the row or in a .gb file"})
            continue
        found = _cds.collect_cds(rec, min_aa=min_aa,
                                 include_unannotated=bool(body.include_unannotated),
                                 suppress_overlapping=bool(body.suppress_overlapping))
        by_record[(rec["kind"], rec["id"])] = found
        # Only target kinds go into the catalogue that matches are drawn
        # from; a source-only kind is still scanned but never matched against.
        if rec["kind"] in targets:
            catalogue.extend(found)

    # Collapse identical proteins across source records into one row before
    # matching. The same marker in twenty plasmids was twenty near-identical
    # rows; it is now one row with twenty occurrences.
    source_entries = []
    for rec in records:
        if rec["kind"] in sources:
            source_entries.extend(by_record.get((rec["kind"], rec["id"]), []))
    groups = _cds.group_by_protein(source_entries)

    std_index = _cds.standard_part_index()
    threshold = int(body.common_threshold or 0)
    items, hidden_common, hidden_standard = [], 0, 0
    for g in groups:
        std = _cds._std_name(g["protein"], std_index)
        is_common = bool(threshold) and g["occurrence_count"] >= threshold
        if body.hide_common and is_common:
            hidden_common += 1
            continue
        if body.hide_standard_parts and std:
            hidden_standard += 1
            continue
        matches = _cds.match_cds(g, catalogue, max_subs=max_subs,
                                 min_identity=min_identity)
        if body.only_with_matches and not matches:
            continue
        first = g["occurrences"][0] if g["occurrences"] else {}
        items.append({
            "key": g["key"],
            "cds_name": g.get("name") or "",
            "protein": g["protein"],
            "aa_len": g["aa_len"],
            "nt_len": len(g.get("nt") or ""),
            "strand": g.get("strand", 1),
            "start": g.get("start"),
            "end": g.get("end"),
            "wraps": bool(g.get("wraps")),
            "sources": g.get("sources") or [],
            "issues": g.get("issues") or [],
            "kda": (_protein_stats(g["protein"]) or {}).get("kda"),
            "standard_part": std,
            "is_common": is_common,
            "occurrence_count": g["occurrence_count"],
            "occurrences": g["occurrences"],
            "source": {"kind": first.get("kind"), "id": first.get("id"),
                       "name": first.get("name"), "project": first.get("project")},
            "matches": matches,
            "match_count": len(matches),
        })

    items.sort(key=lambda it: (it["occurrence_count"], -it["match_count"], -it["aa_len"]))
    counts = {}
    for it in items:
        for m in it["matches"]:
            counts[m["relation"]] = counts.get(m["relation"], 0) + 1
    return {
        "items": items,
        "total_cds": len(items),
        "unique_proteins": len(groups),
        "hidden_common": hidden_common,
        "hidden_standard": hidden_standard,
        "common_threshold": threshold,
        "catalogue_size": len(catalogue),
        "records_scanned": len([r for r in records if r["has_sequence"]]),
        "skipped": skipped[:50],
        "relation_counts": counts,
        "sources": sources, "targets": targets, "min_aa": min_aa,
        "min_identity": min_identity,
    }


class CreateFromCds(BaseModel):
    kind: str
    dna_id: int
    start: int                      # 1-based inclusive, forward coordinates
    end: int
    strand: Optional[int] = 1
    name: str
    description: Optional[str] = ""
    project: Optional[str] = ""


@router.post("/protein/from-cds")
def create_from_cds(body: CreateFromCds):
    """Create a protein row straight from a scan hit."""
    if (body.kind or "").lower() not in DNA_KINDS:
        raise HTTPException(400, "kind must be one of " + ", ".join(sorted(DNA_KINDS)))
    if not (body.name or "").strip():
        raise HTTPException(400, "A name is required")
    if body.end is not None and body.start is not None and int(body.end) <= int(body.start):
        # Almost always an ORF crossing position 1 of a circular sequence.
        # A protein row holds ONE linear coding span, so there is nowhere to
        # put the second half.
        raise HTTPException(400,
            "This ORF spans the origin of the circular sequence (%s to %s), so it covers two "
            "separate spans and cannot be stored as one coding region. Submit it to Boltz "
            "directly, or rotate the sequence so the CDS does not cross position 1."
            % (body.start, body.end))
    _validate_coding(body.start, body.end)
    now = datetime.utcnow().isoformat()
    strand = -1 if int(body.strand or 1) == -1 else 1
    with get_db() as conn:
        _ensure_stat_columns(conn)
        cur = conn.execute(
            "INSERT INTO proteins (name, description, dna_kind, dna_id, coding_start, coding_end, "
            "strand, project, notes, created, updated) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
            (body.name.strip(), body.description or "", body.kind.lower(), body.dna_id,
             body.start, body.end, strand, body.project or "", "", now, now))
        conn.commit()
        row = dict(conn.execute("SELECT * FROM proteins WHERE id=?", (cur.lastrowid,)).fetchone())
        row = _refresh_row_stats(conn, row)
        conn.commit()
    return row
