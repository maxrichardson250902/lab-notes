"""Protein feature — proteins linked to DNA components, translation from
start codons, structure files, and protein calculators (MW/kDa, pI, ...).

A protein row points at a DNA component (a part, gBlock, plasmid or kit
part). The coding region lives on that component: either its stored
sequence, or a CDS feature in its .gb file. Translation finds the first
start codon (ATG, else GTG/TTG, flagged) and translates from it to the
first stop. Explicit coding_start / coding_end on the protein row win
over both. Nothing here writes to the DNA tables.
"""
import os
import re
import uuid
from datetime import datetime
from typing import Optional

from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel

from core.database import register_table, get_db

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
    return {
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
    if row.get("coding_start") or row.get("coding_end"):
        tr = _translate_from_start(comp["sequence"], row.get("coding_start"), row.get("coding_end"))
    elif comp.get("cds_sequence"):
        tr = _translate_from_start(comp["cds_sequence"])
        if tr.get("ok"):
            tr["source"] = "CDS feature in .gb file"
    else:
        tr = _translate_from_start(comp["sequence"])
        if tr.get("ok") and not (row.get("coding_start") or row.get("coding_end")):
            tr["source"] = "first start codon in sequence (set coding_start/coding_end or a CDS annotation to be precise)"
    return comp, tr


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
        rows = conn.execute("SELECT * FROM proteins ORDER BY name ASC").fetchall()
        items = [dict(r) for r in rows]
        for item in items:
            n = conn.execute("SELECT COUNT(*) AS n FROM protein_structures WHERE protein_id=?",
                             (item["id"],)).fetchone()["n"]
            item["structure_count"] = n
    return {"items": items}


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
