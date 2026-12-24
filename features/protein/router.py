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
import json
import os
import re
import uuid
from datetime import datetime
from typing import Optional

from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse, PlainTextResponse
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

# Additional DNA occurrences of a protein already in the library. A
# protein row points at ONE component; the same protein usually sits in
# several records, and batch-adding a scan hit that is already known
# records those extra occurrences here instead of creating a duplicate.
# A link carries the occurrence's whole-CDS span, as found by the scan.
register_table("protein_links", """CREATE TABLE IF NOT EXISTS protein_links (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    protein_id INTEGER NOT NULL,
    dna_kind TEXT NOT NULL,
    dna_id INTEGER NOT NULL,
    coding_start INTEGER,
    coding_end INTEGER,
    strand INTEGER DEFAULT 1,
    cds_name TEXT DEFAULT '',
    created TEXT NOT NULL,
    UNIQUE(protein_id, dna_kind, dna_id, coding_start, coding_end))""")

# Extra columns on protein_links, added in place so existing rows survive.
# A link is one DNA record that carries the protein, with how it is built
# (SmaO-RS-His6 vs SmaO-RS-Strep-II) and whether the map has been annotated.
_LINK_COLUMNS = [
    ("architecture", "TEXT DEFAULT ''"),
    ("cds_start", "INTEGER"),
    ("cds_end", "INTEGER"),
    ("annotated", "INTEGER DEFAULT 0"),
    # The variant's own protein (the whole translated CDS, tags and all) and
    # its name ("His6 fusion"). The WT is the protein row itself.
    ("variant_seq", "TEXT DEFAULT ''"),
    ("variant_label", "TEXT DEFAULT ''"),
    ("mutations", "TEXT DEFAULT ''"),     # set when this record carries a MUTANT of the protein
]

# The engineering tree. A protein can have a parent: a mutant of it, a homolog
# of it, or a derivative (extended, truncated, re-linkered). The mutations are
# worked out by alignment against the parent, and numbered from the first
# residue AFTER the start Met (add 1 for numbering that counts Met).
_TREE_COLUMNS = [
    ("parent_id", "INTEGER"),
    ("relation", "TEXT DEFAULT ''"),
    ("mutations", "TEXT DEFAULT ''"),
    ("identity", "REAL"),
]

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

from features.protein.dna_utils import CODON_TO_AA, START_CODONS, clean_dna as _clean_dna, revcomp_dna as _revcomp_dna

# Average isotopic residue masses (Da) — the mass of the residue in a
# chain, i.e. amino acid minus water. Chain MW = sum + one water.
RESIDUE_MASS = {
    'A': 71.0788, 'R': 156.1875, 'N': 114.1038, 'D': 115.0886,
    'C': 103.1388, 'E': 129.1155, 'Q': 128.1307, 'G': 57.0519,
    'H': 137.1411, 'I': 113.1594, 'L': 113.1594, 'K': 128.1741,
    'M': 131.1825, 'F': 147.1766, 'P': 97.1167, 'S': 87.0782,
    'T': 101.1051, 'W': 186.2132, 'Y': 163.1760, 'V': 99.1326,
}
WATER_MASS = 18.01524
# Expasy ProtParam pKa set: N-term 7.5, C-term 3.55, Asp 3.65, Glu 4.25,
# His 6.0, Cys 8.35, Tyr 10.1, Lys 10.5, Arg 12.0.


def _table_exists(conn, name):
    return conn.execute(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name=?",
        (name,)).fetchone() is not None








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


def _translate_from_start(seq, coding_start=None, coding_end=None, exact=False):
    """Translate from the first start codon in the (optional) 1-based,
    inclusive coding region of `seq` to the first stop codon.

    exact=True: the region IS the coding sequence. Translate it in frame
    from its first codon, with no search for a start codon. Needed for a
    span saved from a scan, because the protein of interest often does not
    begin with Met (the stretch after a TEV site, a mature carrier). The
    search looks for ATG/GTG/TTG in ANY frame, so it lands mid-protein or in
    the wrong frame and the saved protein comes back as a short fragment."""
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
        return {"ok": False, "protein": "",
                "warnings": ["Coding region is empty or inverted."],
                "dna_used": seq, "coding_start": start_idx + 1, "coding_end": end_idx}
    region = seq[start_idx:end_idx]
    pos, codon = (0, region[:3]) if exact else _find_start(region)
    if pos is None:
        return {"ok": False, "protein": "",
                "warnings": ["No start codon (ATG/GTG/TTG) found in the coding region."],
                "dna_used": region, "coding_start": start_idx + 1, "coding_end": end_idx}
    if codon != "ATG" and not exact:
        # exact means the first codon is simply codon 1 (a Met-less protein, or a gBlock whose
        # start codon comes from the assembly), so it is not a start codon to criticise
        warnings.append("Non-canonical start codon %s (ATG preferred)." % codon)
    if not exact and coding_start is not None and pos > 0:
        warnings.append("Translation starts at the first start codon, %d base%s into the region (frame %d), "
                        "not at the region's first base. If the region begins inside the gene, translate it "
                        "from its first base instead." % (pos, "" if pos == 1 else "s", (pos % 3) + 1))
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
    # A gBlock has no start codon of its own: the BsaI overhang it is assembled
    # into supplies it. So when a region is given on a gBlock, the region starts
    # at codon 1 and nothing is searched for. (A plasmid keeps the start-codon
    # search and check, because there the start codon is expected to be present.)
    exact = bool(row.get("span_exact")) or (row.get("dna_kind") == "gblock" and bool(cstart or cend))
    # A CDS across the origin of a circular record is stored with
    # coding_start > coding_end (e.g. 2951..60). Join the two pieces in
    # forward orientation, then translate that as an ordinary span.
    if cstart and cend and int(cend) < int(cstart):
        fwd = _clean_dna(comp.get("sequence") or "")
        if int(cstart) > len(fwd) or int(cend) > len(fwd):
            return comp, {"ok": False, "protein": "", "warnings": ["Coding span is outside the sequence."]}
        joined = fwd[int(cstart) - 1:] + fwd[:int(cend)]
        if int(row.get("strand") or 1) == -1:
            joined = _revcomp_dna(joined)
        comp = dict(comp)
        comp["sequence"], comp["cds_sequence"] = joined, None
        return comp, _translate_from_start(joined, 1, len(joined), exact=exact)
    if int(row.get("strand") or 1) == -1:
        comp = dict(comp)
        fwd = _clean_dna(comp.get("sequence") or "")
        L = len(fwd)
        comp["sequence"] = _revcomp_dna(fwd)
        comp["cds_sequence"] = None
        if cstart is not None and cend is not None and L:
            cstart, cend = L - int(cend) + 1, L - int(cstart) + 1
    if cstart or cend:
        tr = _translate_from_start(comp["sequence"], cstart, cend, exact=exact)
    elif comp.get("cds_sequence"):
        tr = _translate_from_start(comp["cds_sequence"])
        if tr.get("ok"):
            tr["source"] = "CDS feature in .gb file"
    else:
        tr = _translate_from_start(comp["sequence"])
        if tr.get("ok") and not (row.get("coding_start") or row.get("coding_end")):
            tr["source"] = "first start codon in sequence (set coding_start/coding_end or a CDS annotation to be precise)"
    return comp, tr


def _kmer_set(seq, k=4):
    seq = _mods.met_key(seq or "")
    return {seq[i:i + k] for i in range(max(0, len(seq) - k + 1))}


def _differs_only_at_ends(cmp_, ref_len, reach=4, max_overhang=8):
    """True when two proteins differ only within a few residues of an end.

    A Golden Gate gBlock's reading frame runs through its overhang, so it
    encodes the protein plus (or minus) a residue or two, and the aligner may
    line one of those up against the protein's last residue as a substitution.
    That is the overhang, not a mutation. A difference deep inside the
    protein IS a mutation, and an indel never counts.
    """
    if cmp_ is None or cmp_.get("n_indel"):
        return False
    if abs(cmp_.get("n_ext", 0)) + abs(cmp_.get("c_ext", 0)) > max_overhang:
        return False
    subs = [m for m in cmp_.get("mutations") or []]
    if len(subs) > 3:
        return False
    for m in subs:
        mm = re.match(r"^[A-Z](\d+)[A-Z]$", m)
        if not mm:
            return False
        pos = int(mm.group(1))
        if not (pos <= reach or pos > ref_len - reach):
            return False
    return True


_ALIGNER = None


def _aligner():
    global _ALIGNER
    if _ALIGNER is None:
        from Bio import Align
        from Bio.Align import substitution_matrices
        al = Align.PairwiseAligner()
        al.substitution_matrix = substitution_matrices.load("BLOSUM62")
        al.open_gap_score, al.extend_gap_score = -10.0, -0.5
        # Overhangs are free: a longer or shorter construct is a truncation or
        # an extension, not a pile of mismatches.
        try:
            al.end_gap_score = 0.0                      # newer Biopython
        except AttributeError:
            al.target_end_gap_score = 0.0               # older Biopython
            al.query_end_gap_score = 0.0
        _ALIGNER = al
    return _ALIGNER


def _compare_proteins(ref, cand):
    """How `cand` differs from `ref`, ignoring the start Met on both.

    Returns {kind, identity, mutations, summary, n_sub, n_indel, n_ext, c_ext}
    with kind one of identical | point_mutant | extension | truncation |
    derivative | homolog | unrelated. Mutations are substitutions numbered on
    `ref` ("G31W"), internal indels as "del31-33" / "ins34+AG"; terminal
    differences are reported separately as n_ext / c_ext (positive = cand is
    longer there, negative = shorter).
    """
    a, b = _mods.met_key(ref), _mods.met_key(cand)
    if not a or not b:
        return None
    out = {"kind": "", "identity": 0.0, "mutations": [], "summary": "", "n_sub": 0,
           "n_indel": 0, "n_ext": 0, "c_ext": 0}
    if a == b:
        out.update(kind="identical", identity=100.0, summary="identical")
        return out
    if len(a) == len(b):
        subs = [(i + 1, x, y) for i, (x, y) in enumerate(zip(a, b)) if x != y]
        out["mutations"] = ["%s%d%s" % (x, i, y) for i, x, y in subs]
        out["n_sub"] = len(subs)
        out["identity"] = round(100.0 * (len(a) - len(subs)) / len(a), 2)
    else:
        aln = _aligner().align(a, b)[0]
        tb, qb = aln.aligned
        matches, muts = 0, []
        for (ts, te), (qs, qe) in zip(tb, qb):
            for k in range(te - ts):
                x, y = a[ts + k], b[qs + k]
                if x == y:
                    matches += 1
                else:
                    muts.append("%s%d%s" % (x, ts + k + 1, y))
        out["n_sub"] = len(muts)
        for i in range(1, len(tb)):
            t_gap, q_gap = tb[i][0] - tb[i - 1][1], qb[i][0] - qb[i - 1][1]
            at = int(tb[i - 1][1])
            if t_gap:
                muts.append("del%d-%d" % (at + 1, at + t_gap)); out["n_indel"] += 1
            if q_gap:
                muts.append("ins%d+%s" % (at, b[int(qb[i - 1][1]):int(qb[i - 1][1]) + q_gap])); out["n_indel"] += 1
        out["mutations"] = muts
        out["n_ext"] = int(qb[0][0]) - int(tb[0][0])               # +k: cand extends the N-terminus
        out["c_ext"] = (len(b) - int(qb[-1][1])) - (len(a) - int(tb[-1][1]))
        out["identity"] = round(100.0 * matches / max(len(a), len(b)), 2)
    # name it
    ends = out["n_ext"] != 0 or out["c_ext"] != 0
    if out["n_sub"] + out["n_indel"] == 0 and ends:
        net = out["n_ext"] + out["c_ext"]
        out["kind"] = "extension" if net > 0 else "truncation"
    elif (out["n_sub"] <= 8 and out["identity"] >= 95.0 and not out["n_indel"] and not ends):
        out["kind"] = "point_mutant"
    elif out["identity"] >= 90.0:
        out["kind"] = "derivative"
    elif out["identity"] >= 30.0:
        out["kind"] = "homolog"
    else:
        out["kind"] = "unrelated"
    bits = []
    if out["mutations"]:
        shown = out["mutations"][:6]
        bits.append(", ".join(shown) + (" +%d more" % (len(out["mutations"]) - 6) if len(out["mutations"]) > 6 else ""))
    if out["n_ext"]:
        bits.append("%+d aa at the N-terminus" % out["n_ext"])
    if out["c_ext"]:
        bits.append("%+d aa at the C-terminus" % out["c_ext"])
    out["summary"] = "; ".join(bits) or "no differences"
    if out["kind"] in ("homolog", "unrelated"):
        # A list of dozens of substitutions says nothing; the count and identity do.
        out["summary"] = "%d differences" % (out["n_sub"] + out["n_indel"])
    return out


# ── Duplicate detection ──────────────────────────────────────────────────────
# Two proteins that differ only within a few residues of an end (a leftover
# linker or scar, the extra Arg a gBlock overhang adds, a one-residue
# truncation) are the same protein as far as the library is concerned. A point
# mutant is NOT: those are deliberate and belong in the engineering tree.
NEAR_END_AA = 10


def _near_duplicate(ref, cand):
    """None, or {relation, summary, identity} when `cand` is `ref` or differs
    from it only within NEAR_END_AA residues of an end. relation is
    identical | ends. The start Met is ignored on both."""
    a, b = _mods.met_key(ref), _mods.met_key(cand)
    if not a or not b:
        return None
    if a == b:
        return {"relation": "identical", "summary": "identical", "identity": 100.0}
    if abs(len(a) - len(b)) > NEAR_END_AA or min(len(a), len(b)) < 20:
        return None
    c_ = _compare_proteins(a, b)
    if not c_:
        return None
    if abs(c_.get("n_ext", 0)) + abs(c_.get("c_ext", 0)) > NEAR_END_AA:
        return None
    if c_["kind"] in ("extension", "truncation") or (
            c_["kind"] in ("point_mutant", "derivative") and _differs_only_at_ends(c_, len(a))):
        return {"relation": "ends", "summary": c_["summary"], "identity": c_["identity"]}
    return None


def _find_library_duplicates(conn, seq, exclude_id=None, module_lib=None):
    """Library proteins that ARE this sequence, differ from it only at an end,
    or (given module_lib) carry the same protein of interest under different
    tags. Identical first."""
    seq = seq or ""
    if not seq:
        return []
    mine = _kmer_set(seq)
    core = None
    if module_lib:
        core = _mods.met_key(_mods.core_of(seq, module_lib) or seq)
    out = []
    for r in conn.execute("SELECT id, name, protein_seq FROM proteins WHERE protein_seq != ''").fetchall():
        if exclude_id is not None and r["id"] == exclude_id:
            continue
        other = r["protein_seq"]
        near = _near_duplicate(other, seq)
        if near:
            out.append({"id": r["id"], "name": r["name"], "relation": near["relation"],
                        "summary": near["summary"], "identity": near["identity"]})
            continue
        if core is not None and len(core) >= 30:
            ks = _kmer_set(other)
            if ks and mine and len(mine & ks) >= 0.5 * min(len(mine), len(ks)):
                if _mods.met_key(_mods.core_of(other, module_lib) or other) == core:
                    out.append({"id": r["id"], "name": r["name"], "relation": "core",
                                "summary": "same protein, different tags", "identity": 100.0})
    out.sort(key=lambda m: {"identical": 0, "core": 1, "ends": 2}.get(m["relation"], 3))
    return out


def _duplicate_error(matches, what):
    """The 409 for a protein the library already holds. The browser reads
    `code` and `existing_id`, so it can offer a way past it."""
    m = matches[0]
    how = {"identical": "is identical to", "core": "carries the same protein as",
           "ends": "is nearly identical to"}.get(m["relation"], "matches")
    more = " (%s)" % m["summary"] if m["relation"] == "ends" else ""
    msg = "%s %s '%s' (#%d)%s, which is already in the library." % (what, how, m["name"], m["id"], more)
    return HTTPException(409, detail={
        "code": "duplicate", "message": msg, "existing_id": m["id"], "existing_name": m["name"],
        "relation": m["relation"], "summary": m["summary"]})


def _check_new_row_duplicate(conn, row, force=False):
    """Run right after a protein row is created. Works out its sequence and,
    unless `force`, takes the row back out and refuses when the library
    already holds that protein. Returns the row with its stats filled in."""
    row = _refresh_row_stats(conn, row)
    if force or not row.get("protein_seq"):
        return row
    _modules_ready(conn)
    module_lib = _mods.load_modules(conn)
    dups = _find_library_duplicates(conn, row["protein_seq"], exclude_id=row["id"], module_lib=module_lib)
    if dups:
        conn.execute("DELETE FROM proteins WHERE id=?", (row["id"],))
        conn.commit()
        raise _duplicate_error(dups, "This region")
    return row


def _trim_initiator_met(conn, row):
    """Remove the initiator Met from a stored protein by moving its coding span
    three nucleotides in, then check that the new span translates to EXACTLY
    the old sequence minus its Met. Anything that does not verify is left
    alone. Handles the minus strand and spans that cross the origin.
    Returns (ok, message)."""
    seq = row.get("protein_seq") or ""
    if _mods.drop_initiator_met(seq) == seq:
        return False, "nothing to remove (no Met, or the next residue is not small)"
    cs, ce = row.get("coding_start"), row.get("coding_end")
    if not (row.get("dna_kind") and cs and ce):
        return False, "no coding span stored"
    comp = _get_dna_component(row["dna_kind"], row["dna_id"])
    L = len(_clean_dna(comp.get("sequence") or "")) if comp.get("found") else 0
    if not L:
        return False, "DNA record not found"
    if int(row.get("strand") or 1) == -1:
        ns, ne = int(cs), ((int(ce) - 1 - 3) % L) + 1
    else:
        ns, ne = ((int(cs) - 1 + 3) % L) + 1, int(ce)
    probe = dict(row, coding_start=ns, coding_end=ne, span_exact=1)
    _, tr = _translation_for_row(probe)
    if not (tr and tr.get("ok") and tr["protein"] == seq[1:]):
        return False, ("the span did not start exactly at the Met, so it cannot be moved in "
                       "safely; edit it by hand")
    conn.execute("UPDATE proteins SET coding_start=?, coding_end=?, span_exact=1 WHERE id=?",
                 (ns, ne, row["id"]))
    _refresh_row_stats(conn, probe)
    return True, "%d -> %d aa" % (len(seq), len(seq) - 1)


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
    # 1 = coding_start..coding_end IS the coding sequence (saved from a scan),
    # so translate it from its first codon instead of searching for a start.
    ("span_exact", "INTEGER DEFAULT 0"),
]

# Distinguishable at a glance and readable against the cream page. Assigned
# round-robin by row id so a given protein keeps its colour across reloads.
CARD_COLOURS = [
    "#5b7a5e", "#7a5b6e", "#4f6d8a", "#8a6a4f", "#6b5b8a", "#3f7a72",
    "#8a5b5b", "#5f7a3f", "#7a7a3f", "#4a5b7a", "#7a4f6d", "#3f6d5b",
]


def _ensure_stat_columns(conn):
    for col, decl in _STAT_COLUMNS + _TREE_COLUMNS:
        ensure_column(conn, "proteins", col, decl)
    if _table_exists(conn, "protein_links"):
        for col, decl in _LINK_COLUMNS:
            ensure_column(conn, "protein_links", col, decl)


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
    force: Optional[bool] = False           # save even if the library already holds this protein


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
            item["variant_count"] = (conn.execute(
                "SELECT COUNT(*) AS n FROM protein_links WHERE protein_id=?", (item["id"],)
            ).fetchone()["n"] if _table_exists(conn, "protein_links") else 0)
            item["has_thumbnail"] = os.path.isfile(
                os.path.join(PROTEIN_FILES_DIR, "thumbs", "protein_%d.png" % item["id"]))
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
        _ensure_stat_columns(conn)
        row = _check_new_row_duplicate(conn, row, bool(body.force))
        conn.commit()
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
        # Its children move up to ITS parent (or become roots), not vanish.
        par = conn.execute("SELECT parent_id FROM proteins WHERE id=?", (protein_id,)).fetchone()
        conn.execute("UPDATE proteins SET parent_id=? WHERE parent_id=?",
                     ((par["parent_id"] if par else None), protein_id))
        # Everything that hangs off the protein goes with it. Before, its links,
        # structure rows and files were left behind for a protein that no longer
        # existed. Boltz jobs are kept (they are results); they just lose the pointer.
        stored = [r["stored_name"] for r in conn.execute(
            "SELECT stored_name FROM protein_structures WHERE protein_id=?", (protein_id,)).fetchall()]
        conn.execute("DELETE FROM protein_structures WHERE protein_id=?", (protein_id,))
        if _table_exists(conn, "protein_links"):
            conn.execute("DELETE FROM protein_links WHERE protein_id=?", (protein_id,))
        if _table_exists(conn, "boltz_jobs"):
            conn.execute("UPDATE boltz_jobs SET protein_id=NULL WHERE protein_id=?", (protein_id,))
        conn.execute("DELETE FROM proteins WHERE id=?", (protein_id,))
        conn.commit()
    # Files last, after the rows are gone, so a failure here leaves only a stray file.
    for name in stored + [None]:
        path = os.path.join(PROTEIN_FILES_DIR, name) if name else _thumb_path(protein_id)
        try:
            if name is None or name:
                if os.path.isfile(path):
                    os.remove(path)
        except OSError:
            pass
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
def translate_dna_component(kind: str, dna_id: Optional[int] = None, coding_start: Optional[int] = None,
                            coding_end: Optional[int] = None, strand: Optional[int] = 1):
    comp = _get_dna_component(kind, dna_id)
    if not comp["found"]:
        raise HTTPException(404, "DNA component not found")
    # Coordinates are always forward; a minus-strand region is mirrored onto
    # the reverse complement, the same convention the proteins table uses.
    # (cstart / cend used to be set only in the minus-strand branch, so any
    # region on the forward strand crashed with an UnboundLocalError.)
    cstart, cend = coding_start, coding_end
    if int(strand or 1) == -1:
        comp = dict(comp)
        fwd = _clean_dna(comp.get("sequence") or "")
        L = len(fwd)
        comp["sequence"] = _revcomp_dna(fwd)
        comp["cds_sequence"] = None
        if coding_start is not None and coding_end is not None and L:
            cstart, cend = L - int(coding_end) + 1, L - int(coding_start) + 1
    if coding_start or coding_end:
        # gBlock: no start codon of its own (see _translation_for_row), so codon 1 is the region's first base
        tr = _translate_from_start(comp["sequence"], cstart, cend, exact=(kind or "").lower() == "gblock")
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
            raise HTTPException(400, "; ".join(translation.get("warnings") or ["Could not translate"]))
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
                        evalue = ctx.get("evalue")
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
from features.protein import modules as _mods
from features.protein import families as _fam

# Which tables can be scanned or searched, and how to reach their sequence.
# Mirrors DNA_KINDS but adds the circular flag and the .gb path, both of
# which the ORF scan needs.
_SCAN_KINDS = {
    "plasmid": {"table": "plasmids", "seq_col": None, "gb": "plasmid", "circular": True},
    "kitpart": {"table": "kit_parts", "seq_col": None, "gb": "kitpart", "circular": True},
    "gblock":  {"table": "gblocks", "seq_col": "sequence", "gb": "gblock", "circular": False},
    "part":    {"table": "parts", "seq_col": "sequence", "gb": "part", "circular": False},
}

# Kinds read from stop to stop with no start codon required (see cds_scan.frame_segments):
# a gBlock has no start codon of its own, because the BsaI overhang it is assembled into
# supplies it. Add "part" / "kitpart" here if they are assembly pieces that behave the same.
FRAME_SCAN_KINDS = {"gblock"}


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
                # Carried so a CDS can be named after what the record is
                # FOR rather than its lab identifier. plasmids/gblocks use
                # "use"; parts/kit_parts use "description".
                "use": r.get("use") or "",
                "description": r.get("description") or "",
                "created": r.get("created") or "",
                "notes": r.get("notes") or "",
            })
    return rows


def first_kind_of(group):
    occ = (group.get("occurrences") or [{}])[0]
    return occ.get("kind")


def first_id_of(group):
    occ = (group.get("occurrences") or [{}])[0]
    return occ.get("id")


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
    # Cards the scan marks "probably another frame" (mostly covered by a longer ORF in the same
    # record) are the same DNA read in another frame, not proteins. Hidden unless asked for.
    hide_other_frame: Optional[bool] = True
    # A short ORF is only listed when something stands behind it: an annotation, a recognised tag
    # or fusion part, a gBlock with a restriction site that carries the same protein, or a protein
    # already in the library. Random ORFs of 40-60 aa recur in every plasmid of a shared backbone
    # and have none of these. "Short" is under `short_aa`.
    hide_short_unsupported: Optional[bool] = True
    short_aa: Optional[int] = 100
    hide_standard_parts: Optional[bool] = False
    # Drop ORF-scan hits that lie across a CDS the .gb file already
    # annotates — same DNA read in another frame, not a discovery.
    suppress_overlapping: Optional[bool] = True
    # Floor for a match to be reported at all. For containment relations
    # (truncation / fragment / extension) this is coverage, where a short
    # peptide inside a long ORF scores ~20% and is meaningless.
    min_identity: Optional[float] = 70.0
    # Strip terminal His/Strep/FLAG etc. before comparing, so a tagged
    # construct matches its untagged parent.
    ignore_tags: Optional[bool] = True
    # Collapse constructs that share a protein of interest into one row.
    group_by_core: Optional[bool] = True
    # Link records that carry a protein already in the library. Creates
    # nothing and never writes a .gb.
    auto_link: Optional[bool] = False


@router.post("/protein/cds-scan")
def cds_scan(body: CdsScanRequest):
    sources = [k for k in (body.sources or ["plasmid"]) if k in _SCAN_KINDS]
    # Default to plasmids and gBlocks. Kit parts are shared backbone
    # fragments, so they match everything weakly and add noise.
    targets = [k for k in (body.targets or ["plasmid", "gblock"]) if k in _SCAN_KINDS]
    if not sources:
        raise HTTPException(400, "Pick at least one kind to scan")
    min_aa = max(10, min(5000, int(body.min_aa or 50)))
    max_subs = max(1, min(200, int(body.max_substitutions or 25)))
    min_identity = max(0.0, min(100.0, float(body.min_identity if body.min_identity is not None else 70.0)))

    with get_db() as conn:
        all_kinds = sorted(set(sources) | set(targets))
        records = _scan_records(conn, all_kinds)
        _modules_ready(conn)
        conn.commit()
        module_lib = _mods.load_modules(conn)
    by_key = {(r["kind"], r["id"]): r for r in records}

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
                                 suppress_overlapping=bool(body.suppress_overlapping),
                                 # only as a search target: as a source it would offer the
                                 # overhang's first codons as part of a new protein
                                 frame_scan=rec["kind"] in FRAME_SCAN_KINDS and rec["kind"] not in sources)
        by_record[(rec["kind"], rec["id"])] = found
        # Only target kinds go into the catalogue that matches are drawn
        # from; a source-only kind is still scanned but never matched against.
        if rec["kind"] in targets:
            catalogue.extend(found)

    # Collapse identical proteins across source records into one row before
    # matching. The same marker in twenty plasmids was previously twenty rows,
    # each with its own near-identical match list. One row with twenty
    # occurrences is both shorter and more informative, because the occurrence
    # count is itself the signal that it is backbone.
    source_entries = []
    for rec in records:
        if rec["kind"] in sources:
            source_entries.extend(by_record.get((rec["kind"], rec["id"]), []))
    # Group on the POI core so a construct and its tagged sibling are one
    # row, not two. Falls back to the whole protein when nothing is
    # recognised, which is the old behaviour.
    def _group_key(entry):
        if not body.group_by_core:
            return entry["protein"]
        return _mods.met_key(_mods.core_of(entry["protein"], module_lib) or entry["protein"])

    groups = _cds.group_by_protein(source_entries, key_fn=_group_key)

    # Every gBlock's CDSs, indexed by the same POI key the cards use. A gBlock
    # is usually the cleanest description of the protein (its "use" says what
    # it IS), but it only ever appeared on a card as a match against the whole
    # tagged construct, so its note never reached the name suggestions.
    gb_entries = []
    for (gkind, gid), gfound in by_record.items():
        if gkind != "gblock":
            continue
        grow = by_key.get((gkind, gid)) or {}
        guse = (grow.get("use") or grow.get("description") or grow.get("notes") or "").strip()
        info = {"id": gid, "name": grow.get("name") or "", "use": guse}
        for ge in gfound:
            gcore = _group_key(ge)
            gb_entries.append((_kmer_set(gcore), gcore, info))

    def _gblocks_for(core):
        """gBlocks that encode this protein. NOT by exact sequence: a Golden
        Gate gBlock's reading frame runs through its 3' overhang (AGGT -> an
        extra Arg), so it encodes the protein plus a residue or two that the
        plasmid turns into a scar. Same protein = identical, or differing only
        by a few residues at the ends, with nothing different inside."""
        mine = _kmer_set(core)
        found = {}
        if not mine:
            return []
        for ks, gcore, info in gb_entries:
            if info["id"] in found:
                continue
            if gcore == core:
                found[info["id"]] = info
                continue
            if not ks or len(mine & ks) < 0.6 * min(len(mine), len(ks)):
                continue
            c_ = _compare_proteins(core, gcore)
            if c_ and c_["kind"] != "unrelated" and _differs_only_at_ends(c_, len(_mods.met_key(core))):
                found[info["id"]] = info
        return list(found.values())

    # Everything already in the protein library, so the scan can say "you
    # have this one" instead of offering to create a duplicate.
    with get_db() as conn:
        _ensure_stat_columns(conn)
        # Fill stats for any protein that has never been computed, or a
        # protein saved moments ago would be invisible here and the scan
        # would offer to create it again.
        pending = [dict(r) for r in conn.execute(
            "SELECT * FROM proteins WHERE stats_updated IS NULL OR stats_updated=''").fetchall()]
        if pending:
            for row in pending:
                _refresh_row_stats(conn, row)
            conn.commit()
        lib_rows = [dict(r) for r in conn.execute(
            "SELECT id, name, protein_seq, colour FROM proteins WHERE protein_seq != ''").fetchall()]
    lib = []
    for r in lib_rows:
        lib.append({"id": r["id"], "name": r["name"], "colour": r.get("colour") or "",
                    "protein": r["protein_seq"],
                    "core": _mods.met_key(_mods.core_of(r["protein_seq"], module_lib) or r["protein_seq"])})

    _kmers = _kmer_set

    lib_kmers = [(lp, _kmers(lp["protein"])) for lp in lib]

    def _nearest_library(seq):
        """The closest library protein and how it differs, or None. A shared
        4-mer filter picks a few candidates; only those are aligned."""
        mine = _kmers(seq)
        if not mine or not lib_kmers:
            return None
        scored = []
        for lp, ks in lib_kmers:
            if ks:
                scored.append((len(mine & ks) / float(min(len(mine), len(ks))), lp))
        scored.sort(key=lambda t: -t[0])
        best = None
        for frac, lp in scored[:3]:
            if frac < 0.08:
                break
            c_ = _compare_proteins(lp["protein"], seq)
            if c_ and c_["kind"] not in ("unrelated",) and (best is None or c_["identity"] > best[1]["identity"]):
                best = (lp, c_)
        if not best:
            return None
        lp, c_ = best
        return {"id": lp["id"], "name": lp["name"], "colour": lp.get("colour") or "",
                "kind": c_["kind"], "identity": c_["identity"], "summary": c_["summary"],
                "mutations": ", ".join(c_["mutations"]),
                # differs only at an end: probably the same protein, not a new one
                "ends_only": bool(_near_duplicate(lp["protein"], seq))}

    # Which (protein, record) pairs are already linked, so a card can say
    # "linked" instead of offering to add the same record again.
    linked_pairs, annotated_pairs = set(), set()
    with get_db() as conn:
        for r in conn.execute("SELECT id, dna_kind, dna_id FROM proteins").fetchall():
            linked_pairs.add((r["id"], (r["dna_kind"] or "").lower(), r["dna_id"]))
        if _table_exists(conn, "protein_links"):
            for r in conn.execute("SELECT protein_id, dna_kind, dna_id, annotated FROM protein_links").fetchall():
                linked_pairs.add((r["protein_id"], (r["dna_kind"] or "").lower(), r["dna_id"]))
                if r["annotated"]:
                    annotated_pairs.add((r["protein_id"], (r["dna_kind"] or "").lower(), r["dna_id"]))

    def _piece_status(seq, occurrences):
        """Is this exact protein in the library, and are all the records
        that carry it already linked to it?"""
        for lp in lib:
            if _mods.met_key(lp["protein"]) == _mods.met_key(seq):
                recs = [(o["kind"], o["id"]) for o in occurrences]
                done = all((lp["id"], (k or "").lower(), i) in linked_pairs for k, i in recs)
                marked = all((lp["id"], (k or "").lower(), i) in annotated_pairs for k, i in recs)
                return {"id": lp["id"], "name": lp["name"], "colour": lp["colour"],
                        "all_linked": done, "all_annotated": marked}
        return None

    arch_cache = {}

    def _arch_of(protein):
        if protein not in arch_cache:
            arch_cache[protein] = _mods.decompose(protein, module_lib)["architecture"]
        return arch_cache[protein]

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
        arch = _mods.decompose(g["protein"], module_lib)
        named = _mods.mentions_in_name(
            " ".join(filter(None, [g.get("name"),
                                   (by_key.get((first_kind_of(g), first_id_of(g))) or {}).get("use"),
                                   (by_key.get((first_kind_of(g), first_id_of(g))) or {}).get("description")])),
            module_lib)
        gblocks = sorted(_gblocks_for(g.get("group_key") or ""), key=lambda x: x["name"])
        gb_noted = [x for x in gblocks if x["use"]]
        suggested = _mods.suggest_poi_name(
            gb_noted or [by_key.get((o.get("kind"), o.get("id"))) or {} for o in g["occurrences"]],
            g.get("name"), module_lib)
        # Does the library already hold this protein? Compare cores, so a
        # saved untagged protein matches a tagged construct here.
        gcore = _mods.met_key(arch.get("core") or g["protein"])
        lib_match = None
        for lp in lib:
            if _mods.met_key(lp["protein"]) == _mods.met_key(g["protein"]) or lp["core"] == gcore:
                lib_match = {"id": lp["id"], "name": lp["name"], "colour": lp["colour"],
                             "relation": "identical" if _mods.met_key(lp["protein"]) == _mods.met_key(g["protein"]) else "same POI"}
                break
        if lib_match is None:
            for lp in lib:
                rel, diffs, ident = _cds.classify(gcore, "", lp["core"], "",
                                                  max_subs=max_subs, min_identity=min_identity)
                if rel:
                    lib_match = {"id": lp["id"], "name": lp["name"], "colour": lp["colour"],
                                 "relation": rel, "identity_percent": ident}
                    break

        matches = _cds.match_cds(g, catalogue, max_subs=max_subs,
                                 min_identity=min_identity,
                                 ignore_tags=bool(body.ignore_tags))
        if body.only_with_matches and not matches:
            continue
        # Segments: every unclaimed stretch, with its own nucleotides and
        # forward genomic span, so a POI that is not the longest piece
        # (e.g. the stretch after a TEV site) can be mapped and added on
        # its own. poi_* is the core (longest) segment, or the whole CDS
        # when nothing was recognised.
        full_nt = g.get("nt") or ""
        seg_items = []
        for seg in (arch.get("segments") or []):
            gs, ge = _cds.genomic_span_for_aa(
                g.get("start"), g.get("end"), g.get("strand", 1),
                seg["start"], seg["end"], wraps=bool(g.get("wraps")))
            seg_items.append({
                "aa_start": seg["start"], "aa_end": seg["end"],
                "length": seg["length"], "protein": seg.get("protein") or "",
                "is_core": bool(seg.get("is_core")),
                "downstream_of_protease": bool(seg.get("downstream_of_protease")),
                "preceded_by": seg.get("preceded_by") or "",
                "met_removed": bool(seg.get("met_removed")),
                "scar": seg.get("scar") or "",
                "scar_len": int(seg.get("scar_len", 0)),
                "raw_end": seg.get("raw_end") or seg["end"],
                "next_module": seg.get("next_module") or "",
                "next_module_len": int(seg.get("next_module_len", 0)),
                "nt": _cds.nt_for_aa(full_nt, seg["start"], seg["end"]),
                "genomic_start": gs, "genomic_end": ge,
            })
        for sg in seg_items:
            sg["role"] = "poi"
            sg["library"] = _piece_status(sg["protein"], g["occurrences"])
        # Carriers (MBP, SUMO ...) are usually just a tag, but they are real
        # proteins and are offered as a piece you can add in their own right:
        # the first record where MBP is what you express gives it a card, and
        # every later construct just lists it as part of how it is built.
        for m in (arch.get("modules") or []):
            if m.get("category") != "carrier" or not m.get("protein"):
                continue
            a0, a1 = m["start"] + 1, m["end"]
            cs, ce = _cds.genomic_span_for_aa(
                g.get("start"), g.get("end"), g.get("strand", 1), a0, a1,
                wraps=bool(g.get("wraps")))
            seg_items.append({
                "aa_start": a0, "aa_end": a1, "length": a1 - a0 + 1,
                "protein": m["protein"], "is_core": False, "role": "carrier",
                "carrier_name": m["name"], "preceded_by": "", "next_module": "",
                "downstream_of_protease": False, "scar": "", "scar_len": 0,
                "raw_end": a1, "next_module_len": 0,
                "nt": _cds.nt_for_aa(g.get("nt") or "", a0, a1),
                "genomic_start": cs, "genomic_end": ce,
                "library": _piece_status(m["protein"], g["occurrences"]),
            })
        seg_items.sort(key=lambda x: x["aa_start"])
        core_seg = next((s for s in seg_items if s["is_core"]), None)
        near_library = None
        if core_seg and not core_seg.get("library"):
            near_library = _nearest_library(core_seg["protein"])
        if core_seg:
            poi_nt, poi_start, poi_end = (core_seg["nt"], core_seg["genomic_start"],
                                          core_seg["genomic_end"])
        else:
            poi_nt, poi_start, poi_end = full_nt, g.get("start"), g.get("end")
        first = g["occurrences"][0] if g["occurrences"] else {}
        items.append({
            "key": g["key"],
            "cds_name": g.get("name") or "",
            "protein": g["protein"],
            "aa_len": g["aa_len"],
            # The nucleotides themselves, so the UI can draw a sequence map.
            # Without this the map had nothing to render.
            "nt": g.get("nt") or "",
            "nt_len": len(g.get("nt") or ""),
            "strand": g.get("strand", 1),
            "start": g.get("start"),
            "end": g.get("end"),
            "wraps": bool(g.get("wraps")),
            "sources": g.get("sources") or [],
            "issues": g.get("issues") or [],
            "kda": (_protein_stats(g["protein"]) or {}).get("kda"),
            "standard_part": std,
            "tags": _cds.find_tags(g["protein"]),
            # How the construct is put together, and which part is the
            # actual protein of interest.
            "architecture": arch.get("architecture") or "",
            "modules": arch.get("modules") or [],
            "core": arch.get("core") or "",
            "core_len": len(arch.get("core") or ""),
            "core_start": arch.get("core_start"),
            "core_end": arch.get("core_end"),
            "segments": seg_items,
            "poi_nt": poi_nt,
            "poi_start": poi_start,
            "poi_end": poi_end,
            "suggested_name": suggested,
            "near_library": near_library,
            "gblocks": gblocks,
            "gblock_use": " | ".join("%s: %s" % (x["name"], x["use"]) for x in gb_noted[:3]),
            "name_options": _mods.name_options(
                [by_key.get((o.get("kind"), o.get("id"))) or {} for o in g["occurrences"]],
                g["occurrences"], suggested, module_lib, priority=gb_noted,
                common_source="gBlock use" if gb_noted else "shared by the records"),
            "record_use": " | ".join(filter(None, [
                ((by_key.get((o.get("kind"), o.get("id"))) or {}).get("use") or "").strip()[:120]
                for o in g["occurrences"][:3]])),
            # What the annotation TEXT names, independent of sequence
            # matching — an annotation can say "MBP (MalE native)" long
            # before the MBP sequence is in the library.
            "library_match": lib_match,
            "variants": [{"aa_len": v["aa_len"], "name": v["name"],
                          "architecture": _mods.decompose(v["protein"], module_lib)["architecture"],
                          "kind": v["source_kind"], "id": v["source_id"],
                          "start": v["start"], "end": v["end"], "strand": v["strand"]}
                         for v in (g.get("variants") or [])],
            "variant_count": len(g.get("variants") or []),
            "named_modules": named.get("matched") or [],
            "needs_sequence_for": named.get("missing_sequence") or [],
            "is_common": is_common,
            "occurrence_count": g["occurrence_count"],
            "occurrences": [dict(o, architecture=_arch_of(o.get("protein") or g["protein"]))
                            for o in g["occurrences"]],
            "source": {"kind": first.get("kind"), "id": first.get("id"),
                       "name": first.get("name"), "project": first.get("project")},
            "matches": matches,
            "match_count": len(matches),
        })

    items.sort(key=lambda it: (it["occurrence_count"], -it["match_count"], -it["aa_len"]))

    # An ORF that is mostly covered by a LONGER ORF in the same record is
    # almost always the same DNA read in another frame or on the other strand,
    # not a protein. The scan only suppresses those when they overlap an
    # ANNOTATED CDS, so unannotated plasmids (the usual case here) leave a
    # crowd of them. Flag, do not hide: the card is still shown.
    def _ivs(o):
        a, b = int(o["start"]), int(o["end"])
        return [(a, b)] if b >= a else [(a, 10 ** 9), (1, b)]    # wrapped: two pieces

    def _overlap(x, y):
        return sum(max(0, min(p[1], q[1]) - max(p[0], q[0]) + 1) for p in x for q in y)

    # Among ORFs that overlap in a record, the real one is the one with
    # evidence: an annotation, then recognised tags. Length is only the
    # tiebreak, because accidental ORFs can be long. The others are flagged.
    def _score(it):
        return (1 if "annotation" in (it.get("sources") or []) else 0,
                1 if it.get("modules") else 0, it["aa_len"])

    per_record = {}
    for it in items:
        for o in it["occurrences"]:
            per_record.setdefault((o["kind"], o["id"]), []).append((it, o))
    shadow = {id(it): [] for it in items}
    for group in per_record.values():
        for it, o in group:
            mine = _ivs(o)
            def _shadowed_by(other, o2):
                if other is it or not _score(other) > _score(it):
                    return False
                ov = _overlap(mine, _ivs(o2))
                if ov >= 0.5 * min(it["aa_len"], other["aa_len"]) * 3:
                    return True
                # A partial overlap counts only against an ORF that has real
                # evidence (annotation or tags): it is then an out-of-frame
                # read-through. 30 nt floor, so genes that overlap by a few
                # nucleotides, as operons do, are never caught.
                return bool(_score(other)[0] or _score(other)[1]) and ov >= 30
            shadow[id(it)].append(any(_shadowed_by(other, o2) for other, o2 in group))
    for it in items:
        flags = shadow[id(it)]
        it["probable_other_frame"] = bool(flags) and all(flags)

    # Near-duplicates of EACH OTHER. near_library only looks at proteins that
    # are already saved, so with an empty library (or two new constructs of one
    # protein) every row looked new and bulk add made them all unrelated roots.
    # The row with the most records is kept; the others point at it.
    def _poi_seg(it):
        return (next((x for x in it["segments"] if x.get("role") == "poi" and x.get("is_core")), None)
                or next((x for x in it["segments"] if x.get("role") == "poi"), None))

    fresh = []
    for it in items:
        seg = _poi_seg(it)
        if seg and not seg.get("library") and not it.get("probable_other_frame"):
            fresh.append((it, seg["protein"]))
    fresh.sort(key=lambda t: (-t[0]["occurrence_count"], len(t[1]), t[0]["key"]))
    kept_rows = []
    for it, prot in fresh:
        hit = None
        for rit, rprot in kept_rows:
            near = _near_duplicate(rprot, prot)
            if near:
                hit = (rit, near)
                break
        if hit:
            it["batch_dup_of"] = {"key": hit[0]["key"], "summary": hit[1]["summary"],
                                  "name": hit[0].get("suggested_name") or hit[0].get("cds_name") or "",
                                  "relation": hit[1]["relation"]}
        else:
            kept_rows.append((it, prot))

    # Auto-link: a record carrying a protein that is ALREADY in the library
    # is linked to it, unless it is already linked. Nothing new is created.
    # Database only (never writes a .gb). Idempotent: linking twice changes
    # nothing, so it cannot duplicate.
    auto = {"linked": [], "skipped": []}
    if body.auto_link:
        for it in items:
            seg = (next((x for x in it["segments"] if x.get("role") == "poi" and x.get("is_core")), None)
                   or next((x for x in it["segments"] if x.get("role") == "poi"), None))
            lib_hit = seg.get("library") if seg else None
            if not lib_hit or lib_hit["all_linked"]:
                continue
            occs = [{"kind": o["kind"], "id": o["id"], "start": o["start"], "end": o["end"],
                     "strand": o["strand"]} for o in it["occurrences"]]
            try:
                r = adopt_poi(AdoptBody(poi_sequence=seg["protein"], occurrences=occs,
                                        protein_id=lib_hit["id"], annotate=False))
                lib_hit["all_linked"] = True
                auto["linked"].append({"name": lib_hit["name"], "protein_id": lib_hit["id"],
                                       "records": len(r["linked"]),
                                       "skipped": len(r.get("skipped") or [])})
            except HTTPException as e:
                auto["skipped"].append({"name": lib_hit["name"], "reason": str(e.detail)[:160]})

    # Other-frame ORFs: flagged above, hidden here. A card whose protein is already saved is kept.
    hidden_other_frame = 0
    if body.hide_other_frame:
        kept = [it for it in items if not it.get("probable_other_frame")
                or any(s.get("library") for s in it.get("segments") or [])]
        hidden_other_frame = len(items) - len(kept)
        items = kept

    # Short ORFs with nothing behind them. The evidence is the same the scan uses elsewhere
    # (annotation, tags / fusion parts), plus a gBlock that has a BsaI site and carries the
    # protein (a designed part), plus the library.
    def _gblock_with_site(ref):
        rec = by_key.get(("gblock", ref))
        return bool(rec and _cds.bsai_region(rec.get("sequence") or ""))

    def _supported(it):
        if "annotation" in (it.get("sources") or []) or it.get("modules") or it.get("library_match"):
            return True
        if any(s.get("library") for s in it.get("segments") or []):
            return True
        if any(_gblock_with_site(g.get("id")) for g in it.get("gblocks") or []):
            return True
        return any(o.get("kind") == "gblock" and _gblock_with_site(o.get("id")) for o in it.get("occurrences") or [])

    hidden_short = 0
    short_aa = max(20, min(2000, int(body.short_aa or 100)))
    if body.hide_short_unsupported:
        kept = [it for it in items if it["aa_len"] >= short_aa or _supported(it)]
        hidden_short = len(items) - len(kept)
        items = kept

    counts = {}
    for it in items:
        for m in it["matches"]:
            counts[m["relation"]] = counts.get(m["relation"], 0) + 1
    return {
        "items": items,
        "hidden_other_frame": hidden_other_frame,
        "hidden_short": hidden_short,
        "short_aa": short_aa,
        "total_cds": len(items),
        "unique_proteins": len(groups),
        "hidden_common": hidden_common,
        "hidden_standard": hidden_standard,
        "common_threshold": threshold,
        "catalogue_size": len(catalogue),
        "gblocks_scanned": sum(1 for (k, _i) in by_record if k == "gblock"),
        "records_scanned": len([r for r in records if r["has_sequence"]]),
        "skipped": skipped[:50],
        "relation_counts": counts,
        "sources": sources, "targets": targets, "min_aa": min_aa,
        "min_identity": min_identity,
        "auto": auto,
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
    force: Optional[bool] = False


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
            "strand, project, notes, created, updated, span_exact) VALUES (?,?,?,?,?,?,?,?,?,?,?,1)",
            (body.name.strip(), body.description or "", body.kind.lower(), body.dna_id,
             body.start, body.end, strand, body.project or "", "", now, now))
        conn.commit()
        row = dict(conn.execute("SELECT * FROM proteins WHERE id=?", (cur.lastrowid,)).fetchone())
        row = _check_new_row_duplicate(conn, row, bool(body.force))
        conn.commit()
    return row


# ── Linked DNA occurrences and batch add ──────────────────────────────────────
# A protein row points at ONE DNA component. Batch-adding a scan hit that
# is already in the library records its extra occurrences in protein_links
# instead of creating a duplicate; a new hit creates one protein from its
# span and links the rest. Links carry the occurrence's whole-CDS span.

def _links_for(conn, protein_id):
    if not _table_exists(conn, "protein_links"):
        return []
    return [dict(r) for r in conn.execute(
        "SELECT * FROM protein_links WHERE protein_id=? ORDER BY created ASC, id ASC",
        (protein_id,)).fetchall()]


def _add_link(conn, protein_id, kind, dna_id, start, end, strand, cds_name=""):
    """Record one occurrence. Returns True only if a new row was inserted.

    Skips spans that duplicate the protein's primary link or an existing
    link, and spans that are not a single linear region."""
    try:
        kind = (kind or "").lower()
        start, end = int(start), int(end)
        strand = -1 if int(strand or 1) == -1 else 1
    except (TypeError, ValueError):
        return False
    if kind not in DNA_KINDS or not start or end <= start:
        return False
    row = conn.execute("SELECT dna_kind, dna_id, coding_start, coding_end FROM proteins WHERE id=?",
                       (protein_id,)).fetchone()
    if row and (row["dna_kind"] or "").lower() == kind and row["dna_id"] == dna_id \
            and row["coding_start"] == start and row["coding_end"] == end:
        return False  # already the primary link
    if conn.execute("SELECT 1 FROM protein_links WHERE protein_id=? AND dna_kind=? AND dna_id=? "
                    "AND coding_start=? AND coding_end=?",
                    (protein_id, kind, dna_id, start, end)).fetchone():
        return False  # already linked
    conn.execute(
        "INSERT INTO protein_links (protein_id, dna_kind, dna_id, coding_start, coding_end, "
        "strand, cds_name, created) VALUES (?,?,?,?,?,?,?,?)",
        (protein_id, kind, dna_id, start, end, strand, cds_name or "",
         datetime.utcnow().isoformat()))
    return True


@router.get("/protein/proteins/{protein_id}/links")
def list_protein_links(protein_id: int):
    with get_db() as conn:
        if not conn.execute("SELECT 1 FROM proteins WHERE id=?", (protein_id,)).fetchone():
            raise HTTPException(404, "Protein not found")
        return {"items": _links_for(conn, protein_id)}


@router.delete("/protein/proteins/{protein_id}/links/{link_id}")
def delete_protein_link(protein_id: int, link_id: int):
    with get_db() as conn:
        cur = conn.execute("DELETE FROM protein_links WHERE id=? AND protein_id=?",
                           (link_id, protein_id))
        conn.commit()
        if not cur.rowcount:
            raise HTTPException(404, "Link not found")
    return {"ok": True}


class BatchAddLink(BaseModel):
    kind: str
    dna_id: int
    start: int
    end: int
    strand: Optional[int] = 1
    cds_name: Optional[str] = ""


class BatchAddEntry(BaseModel):
    key: Optional[str] = None      # scan item key, echoed back in the result
    kind: str
    dna_id: int
    start: int
    end: int
    strand: Optional[int] = 1
    name: str
    description: Optional[str] = ""
    project: Optional[str] = ""
    protein_id: Optional[int] = None   # library match the UI saw, if any
    links: Optional[list] = None       # other occurrences of this protein


class BatchAddBody(BaseModel):
    entries: list


@router.post("/protein/batch-add")
def batch_add(body: BatchAddBody):
    """Add many scan hits at once, without duplicates.

    An entry naming a protein already in the library becomes LINKS: its
    span plus every listed occurrence is recorded on that protein instead
    of creating a second row. A new entry creates one protein from its
    span and links the rest. One bad entry never blocks the others;
    everything is reported back as created / linked / skipped.
    """
    entries = body.entries or []
    if not entries:
        raise HTTPException(400, "Nothing to add")
    created, linked, skipped = [], [], []
    with get_db() as conn:
        _ensure_stat_columns(conn)
        for entry in entries:
            if not isinstance(entry, dict):
                skipped.append({"key": None, "name": "", "reason": "malformed entry"})
                continue
            try:
                name = (entry.get("name") or "").strip()
                kind = (entry.get("kind") or "").lower()
                if kind not in DNA_KINDS:
                    skipped.append({"key": entry.get("key"), "name": name,
                                    "reason": "unknown kind"})
                    continue
                if not name:
                    skipped.append({"key": entry.get("key"), "name": "",
                                    "reason": "no name"})
                    continue
                start, end = entry.get("start"), entry.get("end")
                if not start or not end or int(end) <= int(start):
                    skipped.append({"key": entry.get("key"), "name": name,
                                    "reason": "spans the origin or has no linear span"})
                    continue
                strand = -1 if int(entry.get("strand") or 1) == -1 else 1
                extra = [l for l in (entry.get("links") or []) if isinstance(l, dict)]
                pid = entry.get("protein_id")
                if pid and conn.execute("SELECT id, name FROM proteins WHERE id=?",
                                        (pid,)).fetchone():
                    added = 0
                    if _add_link(conn, pid, kind, entry.get("dna_id"),
                                 start, end, strand):
                        added += 1
                    for l in extra:
                        if _add_link(conn, pid, l.get("kind"), l.get("dna_id"),
                                     l.get("start"), l.get("end"),
                                     l.get("strand", 1), l.get("cds_name") or ""):
                            added += 1
                    linked.append({"key": entry.get("key"), "protein_id": pid,
                                   "name": name, "added": added})
                    continue
                now = datetime.utcnow().isoformat()
                cur = conn.execute(
                    "INSERT INTO proteins (name, description, dna_kind, dna_id, coding_start, "
                    "coding_end, strand, project, notes, created, updated, span_exact) "
                    "VALUES (?,?,?,?,?,?,?,?,?,?,?,1)",
                    (name, entry.get("description") or "", kind, entry.get("dna_id"),
                     int(start), int(end), strand, entry.get("project") or "", "", now, now))
                new_id = cur.lastrowid
                try:
                    _check_new_row_duplicate(
                        conn, dict(conn.execute("SELECT * FROM proteins WHERE id=?", (new_id,)).fetchone()),
                        bool(entry.get("force")))
                except HTTPException as dup:
                    skipped.append({"key": entry.get("key"), "name": name,
                                    "reason": dup.detail["message"] if isinstance(dup.detail, dict) else str(dup.detail)})
                    continue
                for l in extra:
                    _add_link(conn, new_id, l.get("kind"), l.get("dna_id"),
                              l.get("start"), l.get("end"),
                              l.get("strand", 1), l.get("cds_name") or "")
                created.append({"key": entry.get("key"), "protein_id": new_id,
                                "name": name})
            except Exception as e:
                skipped.append({"key": entry.get("key"),
                                "name": (entry.get("name") or ""),
                                "reason": str(e)[:200]})
        conn.commit()
    return {"created": created, "linked": linked, "skipped": skipped}


# ── Card thumbnails ──────────────────────────────────────────────────────────
# The viewer renders a structure with 3Dmol in the browser; when it does, the
# page posts a PNG snapshot back here and the library card shows it. Doing it
# browser-side avoids needing a headless GL renderer in the container, and
# costs one small write per structure rather than one per card.

THUMB_DIR = os.path.join(PROTEIN_FILES_DIR, "thumbs")
os.makedirs(THUMB_DIR, exist_ok=True)


def _thumb_path(protein_id):
    return os.path.join(THUMB_DIR, "protein_%d.png" % int(protein_id))
_MAX_THUMB_BYTES = 2 * 1024 * 1024


class ThumbBody(BaseModel):
    png: str          # data:image/png;base64,....

@router.post("/protein/proteins/{protein_id}/thumbnail")
def put_thumbnail(protein_id: int, body: ThumbBody):
    import base64
    with get_db() as conn:
        if not conn.execute("SELECT 1 FROM proteins WHERE id=?", (protein_id,)).fetchone():
            raise HTTPException(404, "Protein not found")
    raw = (body.png or "").strip()
    if "," in raw:
        raw = raw.split(",", 1)[1]
    try:
        data = base64.b64decode(raw, validate=True)
    except Exception:
        raise HTTPException(400, "Not valid base64 PNG data")
    if not data.startswith(b"\x89PNG"):
        raise HTTPException(400, "Not a PNG")
    if len(data) > _MAX_THUMB_BYTES:
        raise HTTPException(400, "Thumbnail too large")
    with open(_thumb_path(protein_id), "wb") as fh:
        fh.write(data)
    return {"ok": True, "bytes": len(data)}


@router.get("/protein/proteins/{protein_id}/thumbnail")
def get_thumbnail(protein_id: int):
    path = _thumb_path(protein_id)
    if not os.path.isfile(path):
        raise HTTPException(404, "No thumbnail")
    return FileResponse(path, media_type="image/png")


@router.delete("/protein/proteins/{protein_id}/thumbnail")
def delete_thumbnail(protein_id: int):
    path = _thumb_path(protein_id)
    if os.path.isfile(path):
        os.remove(path)
    return {"ok": True}


@router.get("/protein/dna/{kind}/{dna_id}/sequence")
def dna_sequence(kind: str, dna_id: int):
    """Raw sequence plus annotated CDS features, for the fold launcher's
    region picker. Kept separate from /translate so the picker can draw a
    map and list candidate coding regions before anything is translated."""
    comp = _get_dna_component(kind, dna_id)
    if not comp["found"]:
        raise HTTPException(404, "DNA component not found")
    info = _SCAN_KINDS.get((kind or "").lower())
    gb_path = os.path.join(GB_DIR, "%s_%s.gb" % (info["gb"], dna_id)) if info else None
    feats = _cds.annotated_cds(gb_path) if gb_path else []
    out = []
    for f in feats:
        prot, _ = _cds.translate_nt(f["nt"])
        out.append({"name": f["name"], "start": f["start"], "end": f["end"],
                    "strand": f["strand"], "aa_len": len(prot), "protein": prot})
    return {"kind": kind, "id": dna_id, "name": comp.get("name") or "",
            "sequence": comp.get("sequence") or "",
            "length": len(comp.get("sequence") or ""),
            "circular": bool(info and info.get("circular")),
            "cds": out}


@router.get("/protein/fold-targets")
def fold_targets(q: Optional[str] = None):
    """Everything foldable, for the launcher's pickers: saved proteins and
    DNA records, in one call."""
    ql = (q or "").lower()
    with get_db() as conn:
        _ensure_stat_columns(conn)
        rows = [dict(r) for r in conn.execute(
            "SELECT id,name,project,seq_len,kda,protein_seq,colour,dna_kind,dna_id "
            "FROM proteins ORDER BY name ASC").fetchall()]
    proteins = [{"id": r["id"], "name": r["name"], "project": r["project"],
                 "aa_len": r["seq_len"], "kda": r["kda"], "colour": r["colour"],
                 "has_sequence": bool(r["protein_seq"]),
                 "dna_kind": r["dna_kind"], "dna_id": r["dna_id"]}
                for r in rows if not ql or ql in (r["name"] or "").lower()]
    dna = dna_options(None, q).get("items", [])
    return {"proteins": proteins, "dna": dna}


# ── Fusion modules ───────────────────────────────────────────────────────────
# The pieces a construct can be built from. Short motifs ship built in; carriers
# like MBP and SUMO are added by pasting a sequence once, because writing out a
# 370-residue MBP from memory and being slightly wrong would mis-split every construct
# that uses it.

def _modules_ready(conn):
    _mods.seed_builtins(conn, datetime.utcnow().isoformat())


class ModuleBody(BaseModel):
    name: str
    category: Optional[str] = "tag"
    sequence: str
    match_mode: Optional[str] = None
    min_identity: Optional[float] = 90.0
    foldable: Optional[bool] = None
    notes: Optional[str] = ""


@router.get("/protein/modules")
def list_modules():
    with get_db() as conn:
        _modules_ready(conn)
        conn.commit()
        items = _mods.load_modules(conn)
    return {"items": items, "categories": list(_mods.CATEGORIES)}


@router.post("/protein/modules")
def add_module(body: ModuleBody):
    seq = "".join(c for c in (body.sequence or "").upper() if c.isalpha())
    if len(seq) < 3:
        raise HTTPException(400, "A module needs at least 3 residues")
    bad = sorted(set(c for c in seq if c not in RESIDUE_MASS))
    if bad:
        raise HTTPException(400, "Not a protein sequence — unexpected: " + ", ".join(bad))
    cat = (body.category or "tag").lower()
    if cat not in _mods.CATEGORIES:
        raise HTTPException(400, "category must be one of " + ", ".join(_mods.CATEGORIES))
    # Short motifs must match exactly; identity on 6 residues is noise.
    mode = (body.match_mode or ("exact" if len(seq) < 25 else "identity")).lower()
    if mode not in ("exact", "identity"):
        raise HTTPException(400, "match_mode must be exact or identity")
    foldable = bool(body.foldable) if body.foldable is not None else (len(seq) >= 40)
    now = datetime.utcnow().isoformat()
    with get_db() as conn:
        _modules_ready(conn)
        cur = conn.execute(
            "INSERT INTO protein_modules (name, category, sequence, match_mode, "
            "min_identity, foldable, builtin, notes, created) VALUES (?,?,?,?,?,?,0,?,?)",
            (body.name.strip()[:80], cat, seq, mode,
             max(50.0, min(100.0, float(body.min_identity or 90.0))),
             int(foldable), (body.notes or "")[:400], now))
        conn.commit()
        row = dict(conn.execute("SELECT * FROM protein_modules WHERE id=?", (cur.lastrowid,)).fetchone())
    return row


@router.delete("/protein/modules/{module_id}")
def delete_module(module_id: int):
    with get_db() as conn:
        row = conn.execute("SELECT builtin FROM protein_modules WHERE id=?", (module_id,)).fetchone()
        if not row:
            raise HTTPException(404, "Module not found")
        conn.execute("DELETE FROM protein_modules WHERE id=?", (module_id,))
        conn.commit()
    return {"ok": True}


class AsModuleBody(BaseModel):
    name: Optional[str] = None
    category: Optional[str] = None
    min_identity: Optional[float] = 90.0
    notes: Optional[str] = ""


@router.post("/protein/proteins/{protein_id}/as-module")
def protein_as_module(protein_id: int, body: AsModuleBody):
    """Copy a saved protein's translated sequence into the fusion modules.

    This is how a carrier like MBP gets into the library: create it from a
    CDS scan (POI only), open it, and add it here — the next scan then
    recognises it by sequence instead of only by annotation text. The
    sequence is re-translated from the linked DNA when the cached stats
    are missing, so it cannot be stale from a previous edit.
    """
    with get_db() as conn:
        _ensure_stat_columns(conn)
        row = conn.execute("SELECT * FROM proteins WHERE id=?", (protein_id,)).fetchone()
        if not row:
            raise HTTPException(404, "Protein not found")
        row = dict(row)
        if not row.get("protein_seq"):
            row = _refresh_row_stats(conn, row)
            conn.commit()
        seq = "".join(c for c in (row.get("protein_seq") or "").upper() if c.isalpha())
        if len(seq) < 3:
            raise HTTPException(400, "No translated sequence for this protein — link a DNA component and recompute first")
        bad = sorted(set(c for c in seq if c not in RESIDUE_MASS))
        if bad:
            raise HTTPException(400, "Not a protein sequence — unexpected: " + ", ".join(bad))
        cat = (body.category or "").lower()
        if not cat:
            cat = "carrier" if len(seq) >= 25 else "tag"
        if cat not in _mods.CATEGORIES:
            raise HTTPException(400, "category must be one of " + ", ".join(_mods.CATEGORIES))
        name = (body.name or row.get("name") or "").strip()[:80]
        if not name:
            raise HTTPException(400, "A name is required")
        if conn.execute("SELECT 1 FROM protein_modules WHERE lower(name)=lower(?)",
                        (name,)).fetchone():
            raise HTTPException(409, "A fusion module named %s already exists" % name)
        mode = "exact" if len(seq) < 25 else "identity"
        now = datetime.utcnow().isoformat()
        _modules_ready(conn)
        cur = conn.execute(
            "INSERT INTO protein_modules (name, category, sequence, match_mode, "
            "min_identity, foldable, builtin, aliases, notes, created) "
            "VALUES (?,?,?,?,?,?,0,'',?,?)",
            (name, cat, seq, mode,
             max(50.0, min(100.0, float(body.min_identity if body.min_identity is not None else 90.0))),
             int(len(seq) >= 40),
             (body.notes or ("Added from protein #%d" % protein_id))[:400], now))
        conn.commit()
        return dict(conn.execute("SELECT * FROM protein_modules WHERE id=?",
                                 (cur.lastrowid,)).fetchone())


class DecomposeBody(BaseModel):
    sequence: str


@router.post("/protein/decompose")
def decompose_protein(body: DecomposeBody):
    """Split a protein into its recognised modules plus the POI."""
    seq = "".join(c for c in (body.sequence or "").upper() if c.isalpha())
    if not seq:
        raise HTTPException(400, "No sequence")
    with get_db() as conn:
        _modules_ready(conn)
        conn.commit()
        mods = _mods.load_modules(conn)
    d = _mods.decompose(seq, mods)
    d["length"] = len(seq)
    return d


# ── LLM annotation assistant ────────────────────────────────────────────────
# Reads a scan's results and proposes tidier names, a short "use" line, and
# links between things. Everything it returns is a SUGGESTION — nothing is
# written until the user accepts it. The model runs on the same 3090 as
# Boltz, so it cannot be called while a fold is running; that contention is
# handled by the Boltz runner waiting, not here.

class LlmAnnotateBody(BaseModel):
    items: list                      # trimmed scan items
    instruction: Optional[str] = ""


_LLM_ANNOTATE_SYSTEM = (
    "You are a molecular biology lab assistant. You are given coding sequences "
    "found in a researcher's plasmid and gBlock collection, with any existing "
    "annotation text, the detected fusion architecture, and which other records "
    "they match.\n"
    "For each item propose:\n"
    "  name  - a short, human protein name. Prefer what the thing IS over lab "
    "identifiers like pMR311 or gMR24. Keep it under 50 characters.\n"
    "  use   - one short sentence on what it is for. Empty string if you cannot tell.\n"
    "  links - short notes about relationships to the other listed items, by their key.\n"
    "Rules: do not invent function you cannot support from the text given. If an "
    "item is only an unnamed ORF with no annotation and no matches, say so with "
    "an empty name rather than guessing. Never claim a protein's activity from "
    "its length alone.\n"
    "Reply with JSON only, no prose, no markdown fence:\n"
    '{"items":[{"key":"...","name":"...","use":"...","confidence":"high|medium|low",'
    '"links":[{"key":"...","note":"..."}],"reason":"..."}]}'
)


@router.post("/protein/llm-annotate")
def llm_annotate(body: LlmAnnotateBody):
    try:
        from core.llm import call_llm_3090, get_llm_status, LLMUnavailable
    except Exception as e:
        raise HTTPException(503, "LLM helper unavailable: %s" % e)

    items = body.items or []
    if not items:
        raise HTTPException(400, "Nothing to annotate")
    if len(items) > 40:
        items = items[:40]

    # Fail fast when the model is off instead of waiting out the full
    # timeout (300s) on a dead route. 'busy' still goes through: the
    # server serialises requests.
    try:
        status = get_llm_status()
    except Exception:
        status = {}
    if status.get("state") in ("off", "refused", "starting"):
        raise HTTPException(503, "The model is %s (%s) — wake the workstation and try again."
                            % (status.get("state"), status.get("reason") or "unavailable"))

    lines = []
    for it in items:
        src = it.get("source") or {}
        bits = [
            "key: %s" % it.get("key"),
            "record: %s #%s %s" % (src.get("kind"), src.get("id"), src.get("name") or ""),
            "length: %s aa" % it.get("aa_len"),
        ]
        if it.get("cds_name"):
            bits.append("annotation: %s" % it["cds_name"])
        if it.get("gblock_use"):
            bits.append("gBlock note (best description of the protein): %s" % it["gblock_use"])
        if it.get("record_use"):
            bits.append("record note: %s" % it["record_use"])
        if it.get("architecture"):
            bits.append("architecture: %s" % it["architecture"])
        if it.get("named_modules"):
            bits.append("named parts: %s" % ", ".join(
                m.get("name", "") for m in it["named_modules"]))
        if it.get("matches"):
            bits.append("matches: %s" % "; ".join(
                "%s %s in %s" % (m.get("relation"), m.get("identity_percent"), m.get("name"))
                for m in it["matches"][:4]))
        lines.append(" | ".join(str(b) for b in bits))

    # The model THINKS before it answers (see _chat_body in core/llm.py), and
    # that thinking is paid for out of max_tokens. At 3000 tokens for 40
    # items the budget was spent before any JSON came out, so the call
    # returned an empty string and failed with a baffling "unusable JSON".
    # So: small batches, a budget in line with the other LLM features
    # (they use 120000), and a long timeout. A batch that fails does not
    # lose the batches that worked.
    BATCH, TOKENS, TIMEOUT = 6, 24000, 900
    known = {it.get("key") for it in items}
    out, errors = [], []

    def _parse(raw):
        text = (raw or "").strip()
        if not text:
            raise ValueError("the model returned nothing (it most likely ran out of its "
                             "thinking budget before answering)")
        if text.startswith("```"):
            text = re.sub(r"^```[a-zA-Z]*\s*", "", text)
            text = re.sub(r"\s*```$", "", text)
        i, j = text.find("{"), text.rfind("}")
        if i < 0 or j <= i:
            i, j = text.find("["), text.rfind("]")
        if i < 0 or j <= i:
            raise ValueError("no JSON in the reply: " + " ".join(text.split())[:100])
        try:
            data = json.loads(text[i:j + 1])
        except Exception:
            raise ValueError("the reply was cut off or malformed: "
                             + " ".join(text.split())[:100])
        if isinstance(data, list):
            return data
        if isinstance(data, dict):
            return data.get("items") or []
        raise ValueError("unexpected JSON (not an object or a list)")

    for n in range(0, len(lines), BATCH):
        chunk = lines[n:n + BATCH]
        prompt = "Coding sequences:\n" + "\n".join(chunk)
        if (body.instruction or "").strip():
            prompt += "\n\nExtra instruction from the user: " + body.instruction.strip()[:400]
        try:
            raw = call_llm_3090(_LLM_ANNOTATE_SYSTEM, prompt, max_tokens=TOKENS, timeout=TIMEOUT)
            raw_items = _parse(raw)
        except LLMUnavailable as e:
            errors.append(str(e))
            break               # the model is down; the remaining batches would fail too
        except Exception as e:
            errors.append("batch %d: %s" % (n // BATCH + 1, e))
            continue
        for s_item in raw_items:
            if not isinstance(s_item, dict) or s_item.get("key") not in known:
                continue        # never accept a key the model invented
            links_raw = s_item.get("links") if isinstance(s_item.get("links"), list) else []
            out.append({
                "key": s_item.get("key"),
                "name": str(s_item.get("name") or "")[:80],
                "use": str(s_item.get("use") or "")[:300],
                "confidence": str(s_item.get("confidence") or "")[:10],
                "reason": str(s_item.get("reason") or "")[:300],
                "links": [{"key": l.get("key"), "note": str(l.get("note") or "")[:200]}
                          for l in links_raw
                          if isinstance(l, dict) and l.get("key") in known][:5],
            })
    if not out and errors:
        raise HTTPException(503 if "Model" in errors[0] or "model" in errors[0] else 502,
                            "LLM annotate failed: " + errors[0])
    return {"items": out, "asked": len(items), "errors": errors}


class ApplyAnnotationBody(BaseModel):
    kind: str                 # DNA record kind
    dna_id: int
    use: Optional[str] = None
    name: Optional[str] = None     # protein name, if a protein is created


@router.post("/protein/apply-annotation")
def apply_annotation(body: ApplyAnnotationBody):
    """Write an accepted 'use' note back onto the DNA record.

    Only touches the free-text note column. It never rewrites a sequence
    or a .gb file.
    """
    info = DNA_KINDS.get((body.kind or "").lower())
    if not info:
        raise HTTPException(400, "Unknown kind")
    table = info[0]
    with get_db() as conn:
        if not _table_exists(conn, table):
            raise HTTPException(404, "No such table")
        cols = {c[1] for c in conn.execute("PRAGMA table_info(%s)" % table).fetchall()}
        col = "use" if "use" in cols else ("description" if "description" in cols else None)
        if not col:
            raise HTTPException(400, "That record type has no note field to write to")
        if body.use is None:
            raise HTTPException(400, "Nothing to write")
        conn.execute("UPDATE %s SET \"%s\"=? WHERE id=?" % (table, col),
                     (body.use[:500], body.dna_id))
        conn.commit()
    return {"ok": True, "column": col}


# ── Annotation editing with history ─────────────────────────────────────────
# Every write snapshots the whole .gb file first, so any change can be
# reverted exactly. Only the FEATURES table is rewritten — sequence and
# header are left alone.

from features.protein import gb_history as _gbh


def _gb_path_for(kind, dna_id):
    info = _SCAN_KINDS.get((kind or "").lower())
    if not info or not info.get("gb"):
        raise HTTPException(400, "That record type has no .gb file")
    return os.path.join(GB_DIR, "%s_%s.gb" % (info["gb"], dna_id))


@router.get("/protein/gb/{kind}/{dna_id}/features")
def gb_features(kind: str, dna_id: int):
    path = _gb_path_for(kind, dna_id)
    if not os.path.isfile(path):
        raise HTTPException(404, "No .gb file for that record")
    with get_db() as conn:
        revs = _gbh.history(conn, kind, dna_id, limit=50)
    return {"kind": kind, "id": dna_id, "features": _gbh.read_features(path),
            "revisions": revs}


class GbEditBody(BaseModel):
    edits: Optional[dict] = None        # {index: {name, colour, start, end, strand, type, note}}
    additions: Optional[list] = None
    deletions: Optional[list] = None
    summary: Optional[str] = ""
    source: Optional[str] = "manual"


@router.post("/protein/gb/{kind}/{dna_id}/annotate")
def gb_annotate(kind: str, dna_id: int, body: GbEditBody):
    path = _gb_path_for(kind, dna_id)
    if not os.path.isfile(path):
        raise HTTPException(404, "No .gb file for that record")
    if not (body.edits or body.additions or body.deletions):
        raise HTTPException(400, "No changes given")
    with get_db() as conn:
        rev = _gbh.snapshot(conn, kind, dna_id, path, body.source or "manual",
                            body.summary or "Annotation edit")
        try:
            n = _gbh.apply_edits(path, body.edits or {}, body.additions or [],
                                 body.deletions or [])
        except ValueError as e:
            conn.rollback()
            raise HTTPException(400, str(e))
        except Exception as e:
            # The snapshot is already stored, so the file can be restored
            # even if the writer failed partway.
            conn.commit()
            raise HTTPException(500, "Could not write the file: %s (revision %s holds the "
                                     "previous version)" % (e, rev))
        conn.commit()
    return {"ok": True, "revision": rev, "features": n,
            "note": "Revision %s holds the version before this change." % rev}


@router.get("/protein/gb/history/{revision_id}")
def gb_revision(revision_id: int):
    with get_db() as conn:
        row = conn.execute("SELECT * FROM gb_revisions WHERE id=?", (revision_id,)).fetchone()
    if not row:
        raise HTTPException(404, "Revision not found")
    row = dict(row)
    return PlainTextResponse(row["content"], media_type="chemical/seq-na-genbank",
                             headers={"Content-Disposition":
                                      'attachment; filename="%s_%s_rev%d.gb"'
                                      % (row["kind"], row["dna_id"], revision_id)})


@router.post("/protein/gb/history/{revision_id}/revert")
def gb_revert(revision_id: int):
    with get_db() as conn:
        try:
            row = _gbh.revert(conn, revision_id)
        except ValueError:
            raise HTTPException(404, "Revision not found")
        conn.commit()
    return {"ok": True, "kind": row["kind"], "dna_id": row["dna_id"],
            "restored_from": revision_id,
            "note": "The version replaced by this revert was snapshotted first."}


@router.delete("/protein/gb/history/{revision_id}")
def gb_delete_revision(revision_id: int):
    with get_db() as conn:
        conn.execute("DELETE FROM gb_revisions WHERE id=?", (revision_id,))
        conn.commit()
    return {"ok": True}


class AnnotateCdsBody(BaseModel):
    kind: str
    dna_id: int
    start: int
    end: int
    strand: Optional[int] = 1
    name: str
    colour: Optional[str] = "#5b7a5e"
    type: Optional[str] = "CDS"
    note: Optional[str] = ""


@router.post("/protein/gb/annotate-cds")
def annotate_cds(body: AnnotateCdsBody):
    """Write a scan hit back onto the record as a CDS feature.

    Refuses when a feature of the same type already covers that span, so
    re-running a scan cannot pile duplicates onto a map.
    """
    path = _gb_path_for(body.kind, body.dna_id)
    if not os.path.isfile(path):
        raise HTTPException(404, "No .gb file for that record")
    existing = _gbh.read_features(path)
    for f in existing:
        if f["type"] == (body.type or "CDS") and f["start"] == body.start and f["end"] == body.end:
            raise HTTPException(409, "A %s feature already covers %d-%d (%s)"
                                % (f["type"], f["start"], f["end"], f["name"] or "unnamed"))
    with get_db() as conn:
        rev = _gbh.snapshot(conn, body.kind, body.dna_id, path, "cds-scan",
                            "Before annotating %s at %d-%d" % (body.name, body.start, body.end))
        try:
            n = _gbh.apply_edits(path, {}, [{
                "name": body.name, "start": body.start, "end": body.end,
                "strand": body.strand, "type": body.type or "CDS",
                "colour": body.colour or "#5b7a5e", "note": body.note or "",
            }], [])
        except ValueError as e:
            raise HTTPException(400, str(e))
        conn.commit()
    return {"ok": True, "revision": rev, "features": n}


# ── Adopt a POI: protein + linked records + annotated maps ───────────────────
# One action for "this construct contains a protein I care about":
#   1. find the protein in the library by sequence, or create it
#   2. link EVERY record that carries it, with how each one is built
#      (SmaO-RS-His6 in one record, SmaO-RS-Strep-II in another)
#   3. write the POI, the tags, the protease site and the cloning scar onto
#      each record's .gb, one history snapshot per file
#
# The server re-derives the architecture from the DNA itself rather than
# trusting what the browser sends, so a stale scan cannot write wrong
# coordinates onto a map.

_FEATURE_COLOURS = {"tag": "#7b8cde", "carrier": "#b07cc6", "protease": "#e08a5b",
                    "vector": "#9aa0a6", "scar": "#d4a017", "linker": "#b3a695"}


def _locate_piece(kind, dna_id, cds_start, cds_end, strand, poi_seq, module_lib, fuzzy=False):
    """Find `poi_seq` inside the CDS at cds_start..cds_end of a record.

    Returns {"ok": True, aa_start, aa_end, span, features, architecture,
    cds_span} or {"ok": False, "reason": ...}. Features are every module and
    the scar with forward genomic spans.
    """
    try:
        cds_start, cds_end = int(cds_start), int(cds_end)
    except (TypeError, ValueError):
        return {"ok": False, "reason": "no coordinates"}
    if cds_end == cds_start:
        return {"ok": False, "reason": "empty coding span"}
    comp = _get_dna_component(kind, dna_id)
    if not comp.get("found"):
        return {"ok": False, "reason": "record not found"}
    seq = _clean_dna(comp.get("sequence") or "")
    if not seq:
        return {"ok": False, "reason": "record has no sequence"}
    if cds_end > len(seq) or cds_start > len(seq):
        return {"ok": False, "reason": "CDS runs past the end of the sequence"}
    strand = -1 if int(strand or 1) == -1 else 1
    # cds_end < cds_start means the CDS crosses position 1 of a circular map.
    nt = seq[cds_start - 1:cds_end] if cds_end > cds_start else seq[cds_start - 1:] + seq[:cds_end]
    if strand == -1:
        nt = _revcomp_dna(nt)
    protein, _ = _cds.translate_nt(nt)
    d = _mods.decompose(protein, module_lib)

    a0 = a1 = None
    scar = None
    for sg in d.get("segments") or []:
        if _mods.met_key(sg.get("protein")) == _mods.met_key(poi_seq):
            a0, a1 = sg["start"], sg["end"]
            if sg.get("scar"):
                scar = (sg["end"] + 1, sg.get("raw_end") or sg["end"] + sg["scar_len"], sg["scar"])
            break
    if a0 is None:
        for m in d.get("modules") or []:
            if m.get("category") == "carrier" and _mods.met_key(m.get("protein")) == _mods.met_key(poi_seq):
                a0, a1 = m["start"] + 1, m["end"]
                break
    mutant = None
    if a0 is None and fuzzy:
        # No exact copy. Is there a POINT MUTANT of it (same length, a few
        # substitutions)? Pick the stretch with the highest identity.
        best = None
        for sg in d.get("segments") or []:
            cmp_ = _compare_proteins(poi_seq, sg.get("protein"))
            if cmp_ and cmp_["kind"] == "point_mutant" and (best is None or cmp_["identity"] > best[1]["identity"]):
                best = (sg, cmp_)
        if best:
            sg, mutant = best
            a0, a1 = sg["start"], sg["end"]
            if sg.get("scar"):
                scar = (sg["end"] + 1, sg.get("raw_end") or sg["end"] + sg["scar_len"], sg["scar"])
    if a0 is None:
        return {"ok": False, "reason": "this protein is not in that CDS"}

    def span(x, y):
        return _cds.genomic_span_circular(cds_start, cds_end, strand, x, y, len(seq))

    poi_span = span(a0, a1)
    if not poi_span[0]:
        return {"ok": False, "reason": "no single linear span for the POI"}
    feats = []
    for m in d.get("modules") or []:
        if m.get("category") == "linker":
            continue
        if m["start"] + 1 == a0 and m["end"] == a1:
            continue                     # the POI itself, annotated separately
        ms = span(m["start"] + 1, m["end"])
        if ms[0]:
            feats.append({"name": m["name"], "category": m.get("category") or "tag",
                          "start": ms[0], "end": ms[1]})
    if scar:
        ss = span(scar[0], scar[1])
        if ss[0]:
            feats.append({"name": "%s scar" % scar[2], "category": "scar",
                          "start": ss[0], "end": ss[1]})
    matched = protein[a0 - 1:a1]       # exactly what this record encodes
    return {"ok": True, "aa_start": a0, "aa_end": a1, "span": poi_span,
            "features": feats, "architecture": d.get("architecture") or "",
            "cds_span": (cds_start, cds_end), "strand": strand,
            "poi_protein": matched,
            "mutant": bool(mutant), "mutations": (mutant or {}).get("mutations") or [],
            "mutations_text": ", ".join((mutant or {}).get("mutations") or []),
            # The variant as it is after Met aminopeptidase, so it matches the WT.
            "cds_protein": _mods.drop_initiator_met(protein),
            "label": (_mutant_label(mutant, d, a0, a1) if mutant
                      else _variant_label(protein, matched, d, a0, a1))}


def _mutant_label(cmp_, d, a0, a1):
    """"G31W mutant", or "G31W, A45T mutant . His6 fusion" when it is tagged."""
    muts = cmp_.get("mutations") or []
    head = ", ".join(muts[:3]) + (" +%d" % (len(muts) - 3) if len(muts) > 3 else "")
    names = [m["name"] for m in sorted(d.get("modules") or [], key=lambda m: m["start"])
             if m.get("category") in ("tag", "carrier") and not (m["start"] + 1 == a0 and m["end"] == a1)]
    return "%s mutant" % head + ((" \u00b7 " + " + ".join(names) + " fusion") if names else "")


def _variant_label(protein, poi_seq, d, a0, a1):
    """What kind of variant a CDS is relative to the WT: "WT", "His6
    fusion", "Strep-II + MBP fusion". Named from the recognised tags and
    carriers (the POI itself excluded); protease sites and linkers are
    part of how a fusion is built, not what it is called."""
    names = [m["name"] for m in sorted(d.get("modules") or [], key=lambda m: m["start"])
             if m.get("category") in ("tag", "carrier")
             and not (m["start"] + 1 == a0 and m["end"] == a1)]
    if names:
        return " + ".join(names) + " fusion"
    return "WT" if _mods.met_key(protein) == _mods.met_key(poi_seq) else "variant"


def _upsert_link(conn, protein_id, kind, dna_id, loc, annotated):
    kind = kind.lower()
    cs, ce = loc["span"]
    row = conn.execute(
        "SELECT id FROM protein_links WHERE protein_id=? AND dna_kind=? AND dna_id=? "
        "AND coding_start=? AND coding_end=?", (protein_id, kind, dna_id, cs, ce)).fetchone()
    vals = (loc["architecture"], loc["cds_span"][0], loc["cds_span"][1], 1 if annotated else 0,
            loc.get("cds_protein") or "", loc.get("label") or "", loc.get("mutations_text") or "")
    if row:
        conn.execute("UPDATE protein_links SET architecture=?, cds_start=?, cds_end=?, "
                     "annotated=?, variant_seq=?, variant_label=?, mutations=? WHERE id=?", vals + (row["id"],))
        return False
    conn.execute(
        "INSERT INTO protein_links (protein_id, dna_kind, dna_id, coding_start, coding_end, "
        "strand, cds_name, created, architecture, cds_start, cds_end, annotated, "
        "variant_seq, variant_label, mutations) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        (protein_id, kind, dna_id, cs, ce, loc["strand"], "", datetime.utcnow().isoformat()) + vals)
    return True


def _annotate_record(conn, kind, dna_id, protein_name, colour, loc):
    """Write POI + tags + scar onto one record's .gb. Returns (n_added, why)."""
    try:
        path = _gb_path_for(kind, dna_id)
    except HTTPException:
        return 0, "no .gb for this record type"
    if not os.path.isfile(path):
        return 0, "no .gb file"
    existing = {(f["start"], f["end"], (f["name"] or "").lower())
                for f in _gbh.read_features(path)}
    existing_spans = {(f["type"], f["start"], f["end"]) for f in _gbh.read_features(path)}
    adds = []
    ps, pe = loc["span"]
    # A CDS already annotated at this protein (same start codon, ending at most
    # a stop codon later) counts as annotated: adding "SmaO" over it would put
    # two overlapping CDS features on the map.
    already = False
    for f in _gbh.read_features(path):
        if f["type"] != "CDS" or f["strand"] != loc["strand"]:
            continue
        if loc["strand"] == 1 and f["start"] == ps and 0 <= f["end"] - pe <= 3:
            already = True
        if loc["strand"] == -1 and f["end"] == pe and 0 <= ps - f["start"] <= 3:
            already = True
    if (not already and ("CDS", ps, pe) not in existing_spans
            and (ps, pe, protein_name.lower()) not in existing):
        adds.append({"name": protein_name, "type": "CDS", "start": ps, "end": pe,
                     "strand": loc["strand"], "colour": colour or "#5b7a5e",
                     "note": "Protein of interest (lab-notes)"})
    for f in loc["features"]:
        if (f["start"], f["end"], f["name"].lower()) in existing:
            continue
        adds.append({"name": f["name"], "type": "misc_feature", "start": f["start"],
                     "end": f["end"], "strand": loc["strand"],
                     "colour": _FEATURE_COLOURS.get(f["category"], "#7b8cde"),
                     "note": "%s (lab-notes)" % f["category"]})
    if not adds:
        return 0, "already annotated"
    _gbh.snapshot(conn, kind, dna_id, path, "adopt",
                  "Before annotating %s and its tags" % protein_name)
    _gbh.apply_edits(path, {}, adds, [])
    return len(adds), ""


class AdoptOccurrence(BaseModel):
    kind: str
    id: int
    start: int
    end: int
    strand: Optional[int] = 1


class AdoptBody(BaseModel):
    poi_sequence: str
    occurrences: list
    name: Optional[str] = ""
    project: Optional[str] = ""
    protein_id: Optional[int] = None
    annotate: Optional[bool] = True
    # A NEW protein can hang off a parent in the engineering tree.
    parent_id: Optional[int] = None
    relation: Optional[str] = None          # mutant | homolog | derivative; worked out if omitted
    # Linking into an existing protein's table: also accept records carrying a
    # point mutant of it (shown as "G31W mutant" rows, promotable later).
    allow_mutants: Optional[bool] = False
    # A NEW protein that is nearly identical to one already saved is refused
    # (409), unless it is given a parent (the person chose the relation) or this.
    allow_near_duplicate: Optional[bool] = False


def _set_parent(conn, child_id, parent_id, parent_seq, child_seq, relation=None):
    """Hang a protein off a parent and record how it differs. Refuses a cycle."""
    if int(child_id) == int(parent_id):
        raise HTTPException(400, "A protein cannot be its own parent")
    # Walk up from the proposed parent: if we reach the child it would loop.
    seen, cur = set(), int(parent_id)
    while cur and cur not in seen:
        if cur == int(child_id):
            raise HTTPException(400, "That would make a loop: the parent is already a descendant of this protein")
        seen.add(cur)
        up = conn.execute("SELECT parent_id FROM proteins WHERE id=?", (cur,)).fetchone()
        cur = up["parent_id"] if up and up["parent_id"] else 0
    cmp_ = _compare_proteins(parent_seq, child_seq) or {"kind": "unrelated", "identity": None, "mutations": [], "summary": ""}
    rel = (relation or _RELATION_OF.get(cmp_["kind"], "derivative"))
    # A list of 44 substitutions says nothing about a homolog; the identity does.
    if cmp_["kind"] in ("homolog", "unrelated"):
        muts = "%d differences" % (cmp_.get("n_sub", 0) + cmp_.get("n_indel", 0)) if cmp_["kind"] == "homolog" else ""
    else:
        muts = ", ".join(cmp_["mutations"])
    if cmp_.get("n_ext") or cmp_.get("c_ext"):
        extra = []
        if cmp_["n_ext"]:
            extra.append("%+d N-term" % cmp_["n_ext"])
        if cmp_["c_ext"]:
            extra.append("%+d C-term" % cmp_["c_ext"])
        muts = (muts + "; " if muts else "") + ", ".join(extra)
    conn.execute("UPDATE proteins SET parent_id=?, relation=?, mutations=?, identity=? WHERE id=?",
                 (int(parent_id), rel, muts, cmp_.get("identity"), int(child_id)))


_RELATION_OF = {"point_mutant": "mutant", "extension": "derivative", "truncation": "derivative",
                "derivative": "derivative", "homolog": "homolog", "identical": "derivative",
                "unrelated": "homolog"}


@router.post("/protein/adopt")
def adopt_poi(body: AdoptBody):
    poi = "".join(c for c in (body.poi_sequence or "").upper() if c.isalpha())
    if len(poi) < 10:
        raise HTTPException(400, "No protein sequence to add")
    occs = [o for o in (body.occurrences or []) if isinstance(o, dict)]
    if not occs:
        raise HTTPException(400, "No DNA records given")

    with get_db() as conn:
        _ensure_stat_columns(conn)
        _modules_ready(conn)
        module_lib = _mods.load_modules(conn)

        located, skipped = [], []
        for o in occs:
            kind = (o.get("kind") or "").lower()
            if kind not in DNA_KINDS:
                skipped.append({"kind": kind, "id": o.get("id"), "reason": "unknown record type"})
                continue
            loc = _locate_piece(kind, o.get("id"), o.get("start"), o.get("end"),
                                o.get("strand", 1), poi, module_lib)
            if not loc["ok"] and body.allow_mutants and body.protein_id:
                # Compare against the PROTEIN's own sequence, not whatever the
                # browser sent, so the mutations are named against the parent.
                prow = conn.execute("SELECT protein_seq FROM proteins WHERE id=?",
                                    (body.protein_id,)).fetchone()
                if prow and prow["protein_seq"]:
                    loc = _locate_piece(kind, o.get("id"), o.get("start"), o.get("end"),
                                        o.get("strand", 1), prow["protein_seq"], module_lib, fuzzy=True)
            if loc["ok"]:
                located.append((kind, o.get("id"), o.get("name") or "", loc))
            else:
                skipped.append({"kind": kind, "id": o.get("id"), "reason": loc["reason"]})
        if not located:
            raise HTTPException(400, "Could not place this protein in any of the records: "
                                + "; ".join("%s #%s %s" % (s["kind"], s["id"], s["reason"])
                                            for s in skipped[:4]))

        # Find or create the protein.
        created = False
        pid = body.protein_id
        if pid and not conn.execute("SELECT 1 FROM proteins WHERE id=?", (pid,)).fetchone():
            raise HTTPException(404, "Protein not found")
        if not pid:
            for r in conn.execute("SELECT id, protein_seq FROM proteins").fetchall():
                if not r["protein_seq"]:
                    continue
                if _mods.met_key(r["protein_seq"]) == _mods.met_key(poi):
                    pid = r["id"]
                    break
        # Not the same protein, but one differing only at an end (or the same
        # protein under other tags): refuse, unless the person chose a parent
        # for it. Without this, each construct of one protein became its own
        # unrelated card.
        if not pid and not body.parent_id and not body.allow_near_duplicate:
            near = _find_library_duplicates(conn, poi, module_lib=module_lib)
            if near:
                raise _duplicate_error(near, "This protein")
        row = None
        if not pid:
            name = (body.name or "").strip()
            if not name:
                raise HTTPException(400, "A name is required for a new protein")
            k0, i0, _n0, l0 = located[0]
            now = datetime.utcnow().isoformat()
            cur = conn.execute(
                "INSERT INTO proteins (name, description, dna_kind, dna_id, coding_start, "
                "coding_end, strand, project, notes, created, updated, span_exact) "
                "VALUES (?,?,?,?,?,?,?,?,?,?,?,1)",
                (name, "Added from the CDS scan", k0, i0, l0["span"][0], l0["span"][1],
                 l0["strand"], body.project or "", "", now, now))
            pid = cur.lastrowid
            created = True
        row = dict(conn.execute("SELECT * FROM proteins WHERE id=?", (pid,)).fetchone())
        row = _refresh_row_stats(conn, row)
        if created and body.parent_id:
            par = conn.execute("SELECT id, protein_seq FROM proteins WHERE id=?", (body.parent_id,)).fetchone()
            if not par:
                conn.execute("DELETE FROM proteins WHERE id=?", (pid,))
                conn.commit()
                raise HTTPException(404, "The parent protein no longer exists")
            _set_parent(conn, pid, par["id"], par["protein_seq"], row.get("protein_seq") or "", body.relation)
            row = dict(conn.execute("SELECT * FROM proteins WHERE id=?", (pid,)).fetchone())
        poi_made = located[0][3].get("poi_protein") or poi
        if created and row.get("protein_seq") and row["protein_seq"] != poi_made:
            # The stored span must translate back to exactly this protein;
            # anything else means the coordinates were wrong, so undo.
            conn.execute("DELETE FROM proteins WHERE id=?", (pid,))
            conn.commit()
            raise HTTPException(500, "The saved span did not translate back to the protein "
                                     "(%s vs %s aa); nothing was added."
                                % (len(row.get("protein_seq") or ""), len(poi_made)))

        linked, annotated, notes = [], 0, []
        for kind, dna_id, rname, loc in located:
            n_added, why = (0, "annotation off")
            if body.annotate is not False:
                try:
                    fname = row["name"] + ((" " + loc["mutations_text"]) if loc.get("mutations_text") else "")
                    n_added, why = _annotate_record(conn, kind, dna_id, fname,
                                                    row.get("colour"), loc)
                except Exception as e:
                    n_added, why = 0, "could not write the map: %s" % e
            annotated += n_added
            _upsert_link(conn, pid, kind, dna_id, loc, n_added > 0 or why == "already annotated")
            linked.append({"kind": kind, "id": dna_id, "name": rname,
                           "architecture": loc["architecture"], "features_added": n_added})
            if why and why not in ("already annotated", "annotation off"):
                notes.append("%s #%s: %s" % (kind, dna_id, why))
        conn.commit()
    return {"ok": True, "protein_id": pid, "name": row["name"], "created": created,
            "linked": linked, "skipped": skipped, "features_added": annotated, "notes": notes}


# ── Variants of one protein ──────────────────────────────────────────────────

_BUSY_JOB = ("pending", "waking", "waiting-gpu", "running")


def _fold_state(conn, seq, protein_id):
    """Has this exact sequence been folded? {state: done|busy|none, job_id,
    structure_id}. A job counts only if it was a single chain, so a cofold
    that merely starts with the same protein is not mistaken for it."""
    out = {"state": "none", "job_id": None, "structure_id": None}
    if not seq or not _table_exists(conn, "boltz_jobs"):
        return out
    done = busy = None
    for j in conn.execute("SELECT id, status, parameters FROM boltz_jobs WHERE protein_sequence=? "
                          "ORDER BY id DESC", (seq,)).fetchall():
        try:
            single = int((json.loads(j["parameters"] or "{}")).get("copies") or 1) == 1
        except Exception:
            single = True
        if not single:
            continue
        if j["status"] == "done" and done is None:
            done = j["id"]
        elif j["status"] in _BUSY_JOB and busy is None:
            busy = j["id"]
    if done:
        st = conn.execute("SELECT id FROM protein_structures WHERE protein_id=? AND source=? "
                          "ORDER BY id DESC", (protein_id, "Boltz job %d" % done)).fetchone()
        return {"state": "done", "job_id": done, "structure_id": st["id"] if st else None}
    if busy:
        return {"state": "busy", "job_id": busy, "structure_id": None}
    return out


@router.get("/protein/proteins/{protein_id}/variants")
def protein_variants(protein_id: int):
    """The WT plus every DNA record that carries a variant of it.

    The protein row is the WT. Each link is one record: how it is built,
    what the variant is called, and whether it has been folded.
    """
    with get_db() as conn:
        _ensure_stat_columns(conn)
        _modules_ready(conn)
        p = conn.execute("SELECT * FROM proteins WHERE id=?", (protein_id,)).fetchone()
        if not p:
            raise HTTPException(404, "Protein not found")
        p = dict(p)
        if not p.get("protein_seq"):
            p = _refresh_row_stats(conn, p)
        wt_seq = p.get("protein_seq") or ""
        module_lib = _mods.load_modules(conn)
        rows = []
        for l in _links_for(conn, protein_id):
            k = (l["dna_kind"] or "").lower()
            # Links made before variants were tracked have no sequence or
            # label. Work them out from the record, once, and keep it.
            if not l.get("variant_seq") and l.get("cds_start") and l.get("cds_end"):
                loc = _locate_piece(k, l["dna_id"], l["cds_start"], l["cds_end"],
                                    l.get("strand") or 1, wt_seq, module_lib)
                if loc.get("ok"):
                    conn.execute("UPDATE protein_links SET variant_seq=?, variant_label=?, "
                                 "architecture=? WHERE id=?",
                                 (loc["cds_protein"], loc["label"], loc["architecture"], l["id"]))
                    l["variant_seq"], l["variant_label"] = loc["cds_protein"], loc["label"]
                    l["architecture"] = loc["architecture"]
            comp = _get_dna_component(k, l["dna_id"]) if k in DNA_KINDS else {}
            rows.append((l, k, comp.get("name") or ""))
        conn.commit()

        def item(l, k, name):
            seq = l.get("variant_seq") or ""
            return {"link_id": l["id"], "kind": k, "id": l["dna_id"], "name": name,
                    "label": l.get("variant_label") or "unknown build",
                    "architecture": l.get("architecture") or "", "length": len(seq) or None,
                    "start": l.get("coding_start"), "end": l.get("coding_end"),
                    "strand": l.get("strand") or 1, "annotated": bool(l.get("annotated")),
                    "has_sequence": bool(seq), "fold": _fold_state(conn, seq, protein_id),
                    "mutations": l.get("mutations") or "", "is_mutant": bool(l.get("mutations"))}

        items = [item(l, k, n) for (l, k, n) in rows]
        wt_row = next((i for i in items if i["label"] == "WT"), None)
        if wt_row:
            items.remove(wt_row)
        wt = {"name": p.get("name"), "length": len(wt_seq), "fold": _fold_state(conn, wt_seq, protein_id),
              "dna": ({"link_id": wt_row["link_id"], "kind": wt_row["kind"], "id": wt_row["id"],
                       "name": wt_row["name"]} if wt_row else None)}
        # The row the protein was first made from, if no link describes it.
        pk = (p.get("dna_kind") or "").lower()
        if wt["dna"] is None and pk in DNA_KINDS and not any(
                i["kind"] == pk and i["id"] == p.get("dna_id") for i in items):
            wt["dna"] = {"link_id": None, "kind": pk, "id": p.get("dna_id"),
                         "name": (_get_dna_component(pk, p.get("dna_id")) or {}).get("name") or "",
                         "origin": True}
        parent = None
        if p.get("parent_id"):
            pr = conn.execute("SELECT id, name FROM proteins WHERE id=?", (p["parent_id"],)).fetchone()
            if pr:
                parent = {"id": pr["id"], "name": pr["name"], "relation": p.get("relation") or "",
                          "mutations": p.get("mutations") or "", "identity": p.get("identity")}
        children = []
        for c_ in conn.execute("SELECT * FROM proteins WHERE parent_id=? ORDER BY name", (protein_id,)).fetchall():
            c_ = dict(c_)
            children.append({"id": c_["id"], "name": c_["name"], "relation": c_.get("relation") or "",
                             "mutations": c_.get("mutations") or "", "identity": c_.get("identity"),
                             "seq_len": c_.get("seq_len"), "colour": c_.get("colour") or "",
                             "variant_count": conn.execute("SELECT COUNT(*) AS n FROM protein_links WHERE protein_id=?",
                                                           (c_["id"],)).fetchone()["n"],
                             "fold": _fold_state(conn, c_.get("protein_seq") or "", c_["id"])})
    return {"wt": wt, "items": items, "parent": parent, "children": children}


class FoldVariantBody(BaseModel):
    link_id: Optional[int] = None       # None = the WT
    use_msa: Optional[bool] = False


@router.post("/protein/proteins/{protein_id}/fold-variant")
def fold_variant(protein_id: int, body: FoldVariantBody):
    """Fold the WT or one variant with Boltz. The finished model attaches
    to this protein by itself, named after the variant."""
    from features.boltz.router import submit_job, SubmitJob, AA_LETTERS
    with get_db() as conn:
        _ensure_stat_columns(conn)
        p = conn.execute("SELECT * FROM proteins WHERE id=?", (protein_id,)).fetchone()
        if not p:
            raise HTTPException(404, "Protein not found")
        p = dict(p)
        if body.link_id:
            l = conn.execute("SELECT * FROM protein_links WHERE id=? AND protein_id=?",
                             (body.link_id, protein_id)).fetchone()
            if not l:
                raise HTTPException(404, "Variant not found")
            seq, label = l["variant_seq"] or "", l["variant_label"] or "variant"
            if not seq:
                raise HTTPException(400, "This variant has no sequence yet. Open the protein "
                                         "page again to work it out, or re-add the record.")
        else:
            seq, label = p.get("protein_seq") or "", "WT"
        if not seq:
            raise HTTPException(400, "Nothing to fold")
        bad = sorted(set(c for c in seq if c not in AA_LETTERS))
        if bad:
            raise HTTPException(400, "Boltz will not accept %s in this sequence (usually an "
                                     "ambiguous base in the DNA)." % ", ".join(bad))
        if _fold_state(conn, seq, protein_id)["state"] == "busy":
            raise HTTPException(409, "Already folding")
        name = "%s \u2014 %s" % (p.get("name") or "protein", label)
    job = submit_job(SubmitJob(
        name=name, protein_sequence=seq, protein_id=protein_id, source="protein",
        source_ref=name,
        parameters={"copies": 1, "intent": "monomer", "use_msa": bool(body.use_msa),
                    "attach_protein_id": protein_id}))
    return {"ok": True, "job_id": (job or {}).get("id"),
            "dispatched": bool((job or {}).get("dispatched"))}


class FindVariantsBody(BaseModel):
    kinds: Optional[list] = None
    include_mutants: Optional[bool] = True


class FamiliesBody(BaseModel):
    kinds: Optional[list] = None            # default plasmid + gblock
    min_part_aa: Optional[int] = 50         # shortest part worth reporting
    common_threshold: Optional[int] = 4     # plasmids carrying a part that no gBlock has => backbone, hidden
    show_in_library: Optional[bool] = True  # parts already saved are listed too, so they can be linked


@router.post("/protein/families")
def protein_families(body: FamiliesBody):
    """READ-ONLY preview: the parts of every construct, grouped into families (a WT and what
    hangs off it). See features/protein/families.py for the rules. Nothing is saved; the
    browser adds what the person ticks, through /protein/adopt."""
    kinds = [k for k in (body.kinds or ["plasmid", "gblock"]) if k in _SCAN_KINDS]
    min_part = max(20, min(2000, int(body.min_part_aa or 50)))
    with get_db() as conn:
        _ensure_stat_columns(conn)
        _modules_ready(conn)
        conn.commit()
        module_lib = _mods.load_modules(conn)
        records = _scan_records(conn, kinds)
        lib = [dict(r) for r in conn.execute(
            "SELECT id, name, protein_seq FROM proteins WHERE protein_seq != ''").fetchall()]
    by_key = {(r["kind"], r["id"]): r for r in records}

    parts, scanned = [], 0
    for rec in records:
        if not rec["has_sequence"]:
            continue
        scanned += 1
        for e in _cds.collect_cds(rec, min_aa=min_part, include_unannotated=True,
                                  frame_scan=rec["kind"] in FRAME_SCAN_KINDS):
            d = _mods.decompose(e["protein"], module_lib)
            for seg in d.get("segments") or []:
                if seg.get("length", 0) < min_part or not seg.get("protein"):
                    continue
                gs, ge = _cds.genomic_span_for_aa(e.get("start"), e.get("end"), e.get("strand", 1),
                                                  seg["start"], seg["end"], wraps=bool(e.get("wraps")))
                if not gs:
                    continue
                parts.append({"kind": rec["kind"], "id": rec["id"], "name": rec["name"], "created": rec.get("created") or "",
                              "project": rec.get("project") or "", "use": rec.get("use") or "",
                              "description": rec.get("description") or "", "protein": seg["protein"],
                              "start": gs, "end": ge, "strand": e.get("strand", 1),
                              "architecture": d.get("architecture") or "", "cds_name": e.get("name") or ""})
    out = _fam.build_families(
        parts, near_fn=lambda a, b: _near_duplicate(a, b), hide_threshold=int(body.common_threshold or 0))

    def in_library(text):
        k = _mods.met_key(text)
        for lp in lib:
            if _mods.met_key(lp["protein_seq"]) == k:
                return {"id": lp["id"], "name": lp["name"]}
        return None

    def name_options(member):
        recs = [by_key.get((o["kind"], o["id"])) or {} for o in member["occurrences"]]
        recs.sort(key=lambda r: (0 if r.get("kind") == "gblock" else 1, r.get("created") or "", r.get("id") or 0))
        # The earliest record's own note, tags dropped, first: that is where the protein was
        # named. Then the words the notes share, then each record's note.
        names = []
        suggested = _mods.suggest_poi_name(recs[:6], "", module_lib)
        for cand in [_mods.clean_name(r.get("use") or r.get("description") or "", module_lib) for r in recs[:1]] + \
                    [suggested] + [_mods.clean_name(r.get("use") or r.get("description") or "", module_lib) for r in recs[1:]]:
            if cand and cand not in names:
                names.append(cand)
        return names

    for fam in out["families"]:
        wt = fam["wt"]
        wt["library"] = in_library(wt["protein"])
        wt["name_options"] = name_options(wt)
        wt["suggested_name"] = (wt["name_options"] or [""])[0]
        for m in fam["mutants"]:
            m["library"] = in_library(m["protein"])
            base = wt["suggested_name"]
            m["suggested_name"] = ("%s %s" % (base, m["mutations"]) if base and m["mutations"] else
                                   ((m["name_options"] if "name_options" in m else name_options(m)) or [""])[0])
            m["name_options"] = [m["suggested_name"]] + [n for n in name_options(m) if n != m["suggested_name"]]
    out.update({"records_scanned": scanned, "parts": len(parts), "common_threshold": int(body.common_threshold or 0)})
    return out


def _trim_to_protein(entry, poi):
    """A stop-to-stop segment from a gBlock can begin with a few codons of overhang before
    the protein. Move the segment's start to where `poi` begins, so decompose sees the
    protein at position 1. Returns a trimmed copy of the entry, or None when the protein
    is not in it (see cds_scan.trim_to_reference)."""
    off = _cds.trim_to_reference(entry["protein"], poi)
    if off is None:
        return None
    out = dict(entry)
    out["protein"] = entry["protein"][off:]
    out["aa_len"] = len(out["protein"])
    if entry.get("strand", 1) == -1:
        out["end"] = entry["end"] - 3 * off
    else:
        out["start"] = entry["start"] + 3 * off
    return out


@router.post("/protein/proteins/{protein_id}/find-variants")
def find_variants(protein_id: int, body: FindVariantsBody):
    """Search the DNA manager for records that carry this exact protein,
    however it is tagged, and that are not linked yet."""
    kinds = [k for k in (body.kinds or ["plasmid", "gblock"]) if k in _SCAN_KINDS]
    with get_db() as conn:
        _ensure_stat_columns(conn)
        p = conn.execute("SELECT * FROM proteins WHERE id=?", (protein_id,)).fetchone()
        if not p:
            raise HTTPException(404, "Protein not found")
        p = dict(p)
        if not p.get("protein_seq"):
            p = _refresh_row_stats(conn, p)
            conn.commit()
        poi = p.get("protein_seq") or ""
        if not poi:
            raise HTTPException(400, "That protein has no sequence")
        _modules_ready(conn)
        conn.commit()
        module_lib = _mods.load_modules(conn)
        records = _scan_records(conn, kinds)
        have = {(l["dna_kind"].lower(), l["dna_id"]) for l in _links_for(conn, protein_id)}
        if p.get("dna_kind"):
            have.add((p["dna_kind"].lower(), p["dna_id"]))

    found, scanned = [], 0
    for rec in records:
        if not rec["has_sequence"]:
            continue
        scanned += 1
        for e in _cds.collect_cds(rec, min_aa=max(10, len(poi)), include_unannotated=True,
                                  frame_scan=rec["kind"] in FRAME_SCAN_KINDS):
            if "frame_scan" in e.get("sources", []):
                e = _trim_to_protein(e, poi)
                if e is None:
                    continue
            if e["aa_len"] < len(poi) - 1:
                continue
            loc = None
            if _mods.met_key(poi) in e["protein"] or any(
                    _mods.met_key(poi) == _mods.met_key(m.get("protein"))
                    for m in _mods.decompose(e["protein"], module_lib)["modules"]):
                loc = _locate_piece(rec["kind"], rec["id"], e.get("start"), e.get("end"),
                                    e.get("strand", 1), poi, module_lib)
            if (not loc or not loc["ok"]) and body.include_mutants:
                # Not an exact copy: is it a point mutant of it?
                loc = _locate_piece(rec["kind"], rec["id"], e.get("start"), e.get("end"),
                                    e.get("strand", 1), poi, module_lib, fuzzy=True)
            if not loc or not loc["ok"]:
                continue
            found.append({"kind": rec["kind"], "id": rec["id"], "name": rec["name"],
                          "use": rec.get("use") or rec.get("description") or "",
                          "architecture": loc["architecture"], "start": e.get("start"),
                          "end": e.get("end"), "strand": e.get("strand", 1),
                          "mutant": bool(loc.get("mutant")), "mutations": loc.get("mutations_text") or "",
                          "poi_protein": loc.get("poi_protein") or "",
                          "linked": (rec["kind"], rec["id"]) in have})
            break
    found.sort(key=lambda f: (f["linked"], f["mutant"], f["name"]))
    return {"items": found, "scanned": scanned, "protein": p.get("name")}



# ── The engineering tree ─────────────────────────────────────────────────────
# Homologs sit at the top, point mutants under them, fusions (the DNA records)
# under each. A parent link is just proteins.parent_id.

class ParentBody(BaseModel):
    parent_id: Optional[int] = None         # None = make it a root
    relation: Optional[str] = None


@router.put("/protein/proteins/{protein_id}/parent")
def set_protein_parent(protein_id: int, body: ParentBody):
    with get_db() as conn:
        _ensure_stat_columns(conn)
        row = conn.execute("SELECT * FROM proteins WHERE id=?", (protein_id,)).fetchone()
        if not row:
            raise HTTPException(404, "Protein not found")
        if not body.parent_id:
            conn.execute("UPDATE proteins SET parent_id=NULL, relation='', mutations='', identity=NULL WHERE id=?",
                         (protein_id,))
            conn.commit()
            return {"ok": True, "parent_id": None}
        par = conn.execute("SELECT * FROM proteins WHERE id=?", (body.parent_id,)).fetchone()
        if not par:
            raise HTTPException(404, "Parent protein not found")
        _set_parent(conn, protein_id, par["id"], par["protein_seq"] or "", row["protein_seq"] or "", body.relation)
        conn.commit()
        out = dict(conn.execute("SELECT parent_id, relation, mutations, identity FROM proteins WHERE id=?",
                                (protein_id,)).fetchone())
    return {"ok": True, **out}


class PromoteBody(BaseModel):
    link_id: int
    name: Optional[str] = ""


@router.post("/protein/proteins/{protein_id}/promote")
def promote_variant(protein_id: int, body: PromoteBody):
    """Move a MUTANT row out of this protein's table into its own protein,
    with its own card, structure and variants, still hanging off this one in
    the tree. A small mutation that has turned into a project."""
    with get_db() as conn:
        _ensure_stat_columns(conn)
        _modules_ready(conn)
        par = conn.execute("SELECT * FROM proteins WHERE id=?", (protein_id,)).fetchone()
        if not par:
            raise HTTPException(404, "Protein not found")
        par = dict(par)
        l = conn.execute("SELECT * FROM protein_links WHERE id=? AND protein_id=?", (body.link_id, protein_id)).fetchone()
        if not l:
            raise HTTPException(404, "That row is not in this protein's table")
        l = dict(l)
        if not l.get("mutations"):
            raise HTTPException(400, "Only a mutant row can be moved out: a fusion of the same protein "
                                     "has nothing to separate from it")
        module_lib = _mods.load_modules(conn)
        loc = _locate_piece((l["dna_kind"] or "").lower(), l["dna_id"], l.get("cds_start"), l.get("cds_end"),
                            l.get("strand") or 1, par.get("protein_seq") or "", module_lib, fuzzy=True)
        if not loc.get("ok") or not loc.get("mutant"):
            raise HTTPException(400, "Could not find the mutant in that record any more: %s" % loc.get("reason", ""))
        mutant_seq = loc["poi_protein"]
        name = (body.name or "").strip() or ("%s %s" % (par["name"], loc["mutations_text"])).strip()
    # Create the child as its own protein (adopt handles span, links, round-trip check)...
    child = adopt_poi(AdoptBody(
        poi_sequence=mutant_seq, name=name, project=par.get("project") or "", annotate=False,
        parent_id=protein_id, relation="mutant",
        occurrences=[{"kind": (l["dna_kind"] or "").lower(), "id": l["dna_id"],
                      "start": l.get("cds_start"), "end": l.get("cds_end"), "strand": l.get("strand") or 1}]))
    # ...then take the row out of this protein's table: it lives under the child now.
    with get_db() as conn:
        conn.execute("DELETE FROM protein_links WHERE id=?", (body.link_id,))
        conn.commit()
    return {"ok": True, "protein_id": child["protein_id"], "name": child["name"]}


@router.get("/protein/duplicates")
def protein_duplicates():
    """Read-only: groups of library proteins that are the same protein (same
    sequence, a difference only at an end, or the same protein of interest
    under other tags). A protein and its direct parent are left alone, because
    that pairing was chosen."""
    with get_db() as conn:
        _ensure_stat_columns(conn)
        _modules_ready(conn)
        conn.commit()
        module_lib = _mods.load_modules(conn)
        rows = [dict(r) for r in conn.execute(
            "SELECT id, name, project, protein_seq, seq_len, parent_id, created FROM proteins "
            "WHERE protein_seq != '' ORDER BY id").fetchall()]
        nlinks = {}
        if _table_exists(conn, "protein_links"):
            for r in conn.execute("SELECT protein_id, COUNT(*) AS n FROM protein_links GROUP BY protein_id").fetchall():
                nlinks[r["protein_id"]] = r["n"]
        nstruct = {}
        if _table_exists(conn, "protein_structures"):
            for r in conn.execute("SELECT protein_id, COUNT(*) AS n FROM protein_structures GROUP BY protein_id").fetchall():
                nstruct[r["protein_id"]] = r["n"]
    by = {r["id"]: r for r in rows}
    parent = {r["id"]: r["id"] for r in rows}

    def find(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    def linked_in_tree(a, b):
        return by[a].get("parent_id") == b or by[b].get("parent_id") == a

    for i, a in enumerate(rows):
        for b in rows[i + 1:]:
            if linked_in_tree(a["id"], b["id"]):
                continue
            if _near_duplicate(a["protein_seq"], b["protein_seq"]):
                parent[find(a["id"])] = find(b["id"])
    cores = {}
    for r in rows:
        c_ = _mods.met_key(_mods.core_of(r["protein_seq"], module_lib) or r["protein_seq"])
        if len(c_) >= 30:
            cores.setdefault(c_, []).append(r["id"])
    for ids in cores.values():
        for other in ids[1:]:
            if not linked_in_tree(ids[0], other):
                parent[find(other)] = find(ids[0])
    clusters = {}
    for r in rows:
        clusters.setdefault(find(r["id"]), []).append(r["id"])
    groups = []
    for ids in clusters.values():
        if len(ids) < 2:
            continue
        # keep the one that has the most attached to it, then the oldest
        keeper = sorted(ids, key=lambda i: (-(nlinks.get(i, 0) + nstruct.get(i, 0)), i))[0]
        members = []
        for i in sorted(ids, key=lambda i: (i != keeper, i)):
            r = by[i]
            note = ""
            if i != keeper:
                near = _near_duplicate(by[keeper]["protein_seq"], r["protein_seq"])
                note = (near["summary"] if near else "same protein, different tags")
            members.append({"id": i, "name": r["name"], "seq_len": r["seq_len"], "project": r["project"] or "",
                            "links": nlinks.get(i, 0), "structures": nstruct.get(i, 0),
                            "parent_id": r.get("parent_id"), "keeper": i == keeper, "note": note})
        groups.append({"keeper_id": keeper, "members": members})
    groups.sort(key=lambda g: (-len(g["members"]), g["keeper_id"]))
    return {"groups": groups, "proteins": sum(len(g["members"]) for g in groups),
            "checked": len(rows)}


@router.get("/protein/tree")
def protein_tree():
    """Every protein with its parent and how it differs, plus its fusion rows,
    so the page can draw and search the whole engineering tree in one go."""
    with get_db() as conn:
        _ensure_stat_columns(conn)
        rows = [dict(r) for r in conn.execute("SELECT * FROM proteins ORDER BY name").fetchall()]
        links = {}
        if _table_exists(conn, "protein_links"):
            for l in conn.execute("SELECT * FROM protein_links ORDER BY id").fetchall():
                links.setdefault(l["protein_id"], []).append(dict(l))
        nodes = []
        for r in rows:
            fusions = []
            for l in links.get(r["id"], []):
                k = (l["dna_kind"] or "").lower()
                nm = (_get_dna_component(k, l["dna_id"]) or {}).get("name") if k in DNA_KINDS else ""
                fusions.append({"link_id": l["id"], "label": l.get("variant_label") or "unknown build",
                                "kind": k, "id": l["dna_id"], "name": nm or "",
                                "mutations": l.get("mutations") or "",
                                "fold": _fold_state(conn, l.get("variant_seq") or "", r["id"])["state"]})
            nodes.append({"id": r["id"], "name": r["name"], "parent_id": r.get("parent_id"),
                          "relation": r.get("relation") or "", "mutations": r.get("mutations") or "",
                          "identity": r.get("identity"), "seq_len": r.get("seq_len"),
                          "colour": r.get("colour") or "",
                          "fold": _fold_state(conn, r.get("protein_seq") or "", r["id"])["state"],
                          "fusions": fusions})
    return {"nodes": nodes}
