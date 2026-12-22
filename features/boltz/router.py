"""Boltz feature — structure-prediction job queue, kept separate from
the protein page and from cloning.js.

Submitting a job here validates the protein (from a pasted sequence, a
DNA region translated from its first start codon, or a saved protein),
builds a Boltz-1 YAML input, and records the job as 'pending'. No Boltz
runner is wired up on the server yet (the SSH layer was retired and the
LLM/Boltz port is deferred), so a submitted job is NOT dispatched to a
GPU: the YAML and FASTA are downloadable for manual use, and the status
can be moved by hand (pending -> dispatched -> running -> done/error).
When a workstation runner exists, only the submit path needs to change
to dispatch instead of queueing.
"""
import json
import re
from datetime import datetime
from typing import Optional

from fastapi import APIRouter, HTTPException
from fastapi.responses import PlainTextResponse
from pydantic import BaseModel

from core.database import register_table, get_db

register_table("boltz_jobs", """CREATE TABLE IF NOT EXISTS boltz_jobs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    protein_id INTEGER,
    source TEXT DEFAULT 'manual',
    source_ref TEXT DEFAULT '',
    protein_sequence TEXT NOT NULL,
    dna_sequence TEXT DEFAULT '',
    parameters TEXT NOT NULL DEFAULT '{}',
    yaml TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending',
    error TEXT DEFAULT '',
    created TEXT NOT NULL,
    updated TEXT NOT NULL)""")

router = APIRouter(prefix="/api", tags=["boltz"])

AA_LETTERS = set("ACDEFGHIKLMNPQRSTVWY")
START_CODONS = ("ATG", "GTG", "TTG")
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
JOB_STATUSES = ("pending", "dispatched", "running", "done", "error", "cancelled")


def _clean_dna(seq):
    return "".join(ch for ch in (seq or "").upper() if ch.isalpha()).replace("U", "T")


def _translate_dna(dna, start=None, end=None):
    """Translate from the first start codon in the optional 1-based,
inclusive region. Raises ValueError with a user-facing reason."""
    seq = _clean_dna(dna)
    if not seq:
        raise ValueError("No DNA sequence given")
    start_idx = max(0, int(start) - 1) if start is not None else 0
    end_idx = min(len(seq), int(end)) if end is not None else len(seq)
    if end_idx <= start_idx:
        raise ValueError("DNA region is empty or inverted")
    region = seq[start_idx:end_idx]
    pos = None
    for i in range(0, max(0, len(region) - 2)):
        if region[i:i + 3] in START_CODONS:
            pos = i
            break
    if pos is None:
        raise ValueError("No start codon (ATG/GTG/TTG) in the DNA region")
    aa = []
    i = pos
    while i + 3 <= len(region):
        a = CODON_TO_AA.get(region[i:i + 3], "X")
        if a == "*":
            break
        aa.append(a)
        i += 3
    if not aa:
        raise ValueError("Start codon is immediately followed by a stop codon")
    return "".join(aa), {"start_codon": region[pos:pos + 3], "start_pos": start_idx + pos + 1}


def _validate_protein(seq):
    seq = "".join((seq or "").split()).upper()
    if len(seq) < 2:
        raise ValueError("Protein sequence needs at least 2 residues")
    bad = sorted(set(c for c in seq if c not in AA_LETTERS))
    if bad:
        raise ValueError("Not a protein sequence — unexpected characters: " + ", ".join(bad))
    return seq


def _int_param(value, default, lo, hi):
    try:
        return max(lo, min(hi, int(value)))
    except (TypeError, ValueError):
        return default


def _make_yaml(name, sequence, settings):
    recycle = _int_param(settings.get("recycle"), 3, 0, 10)
    samples = _int_param(settings.get("diffusion_samples"), 1, 1, 20)
    seed = _int_param(settings.get("seed"), 42, 0, 999999)
    msa = "auto" if settings.get("use_msa", True) else "single_sequence"
    lines = [
        "version: 1",
        "sequences:",
        "  - protein:",
        "      id: A",
        "      sequence: " + sequence,
        "      msa: " + msa,
        "settings:",
        "  recycle: %d" % recycle,
        "  diffusion_samples: %d" % samples,
        "  seed: %d" % seed,
    ]
    return "\n".join(lines) + "\n"


def _protein_from_saved(protein_id):
    """Resolve a saved protein to (protein sequence, dna sequence, source_ref).
    Reuses the protein feature's DNA lookup; raises HTTPException on failure."""
    try:
        from features.protein.router import _get_dna_component, _translate_from_start
    except Exception as e:
        raise HTTPException(503, "Protein lookup unavailable: %s" % e)
    with get_db() as conn:
        row = conn.execute("SELECT * FROM proteins WHERE id=?", (protein_id,)).fetchone()
    if not row:
        raise HTTPException(404, "Protein not found")
    row = dict(row)
    if not row.get("dna_kind") or not row.get("dna_id"):
        raise HTTPException(400, "That protein has no DNA component linked")
    comp = _get_dna_component(row["dna_kind"], row["dna_id"])
    if not comp["found"]:
        raise HTTPException(404, "DNA component not found")
    if row.get("coding_start") or row.get("coding_end"):
        tr = _translate_from_start(comp["sequence"], row.get("coding_start"), row.get("coding_end"))
    elif comp.get("cds_sequence"):
        tr = _translate_from_start(comp["cds_sequence"])
    else:
        tr = _translate_from_start(comp["sequence"])
    if not tr.get("ok"):
        raise HTTPException(400, "; ".join(tr.get("warnings") or ["Could not translate"] ))
    return tr["protein"], comp["sequence"], (row.get("name") or ("protein %s" % protein_id))


class SubmitJob(BaseModel):
    name: Optional[str] = None
    protein_sequence: Optional[str] = None
    dna_sequence: Optional[str] = None
    dna_start: Optional[int] = None
    dna_end: Optional[int] = None
    protein_id: Optional[int] = None
    source: Optional[str] = "manual"  # manual | protein | cloning | dna
    source_ref: Optional[str] = ""
    parameters: Optional[dict] = None


class StatusBody(BaseModel):
    status: str
    error: Optional[str] = ""


@router.post("/boltz/submit")
def submit_job(body: SubmitJob):
    dna_sequence = body.dna_sequence or ""
    protein_sequence = body.protein_sequence
    source_ref = body.source_ref or ""
    try:
        if protein_sequence:
            protein_sequence = _validate_protein(protein_sequence)
        elif body.dna_sequence:
            protein_sequence, meta = _translate_dna(body.dna_sequence, body.dna_start, body.dna_end)
            source_ref = source_ref or "DNA %s-%s (start %s at %s)" % (
                body.dna_start or 1, body.dna_end or len(_clean_dna(body.dna_sequence)),
                meta["start_codon"], meta["start_pos"])
        elif body.protein_id:
            protein_sequence, dna_sequence, resolved_ref = _protein_from_saved(body.protein_id)
            source_ref = source_ref or resolved_ref
        else:
            raise ValueError("Give a protein sequence, a DNA sequence, or a protein_id")
    except HTTPException:
        raise
    except ValueError as e:
        raise HTTPException(400, str(e))
    params = body.parameters if isinstance(body.parameters, dict) else {}
    name = (body.name or source_ref or "boltz job").strip()[:200]
    now = datetime.utcnow().isoformat()
    with get_db() as conn:
        cur = conn.execute(
            "INSERT INTO boltz_jobs (name, protein_id, source, source_ref, protein_sequence, dna_sequence, parameters, yaml, status, error, created, updated) "
            "VALUES (?,?,?,?,?,?,?,?,?,'pending','',?,?)",
            (name, body.protein_id, body.source or "manual", source_ref, protein_sequence,
             dna_sequence, json.dumps(params), _make_yaml(name, protein_sequence, params), now, now))
        conn.commit()
        row = dict(conn.execute("SELECT * FROM boltz_jobs WHERE id=?", (cur.lastrowid,)).fetchone())
    row["dispatched"] = False
    row["note"] = "Queued locally — no Boltz runner is configured yet; download the YAML to run it."
    return row


@router.get("/boltz/jobs")
def list_jobs():
    with get_db() as conn:
        rows = conn.execute("SELECT * FROM boltz_jobs ORDER BY created DESC LIMIT 100").fetchall()
    return {"items": [dict(r) for r in rows]}


@router.get("/boltz/jobs/{job_id}")
def get_job(job_id: int):
    with get_db() as conn:
        row = conn.execute("SELECT * FROM boltz_jobs WHERE id=?", (job_id,)).fetchone()
    if not row:
        raise HTTPException(404, "Boltz job not found")
    return dict(row)


@router.get("/boltz/jobs/{job_id}/yaml")
def download_yaml(job_id: int):
    with get_db() as conn:
        row = conn.execute("SELECT * FROM boltz_jobs WHERE id=?", (job_id,)).fetchone()
    if not row:
        raise HTTPException(404, "Boltz job not found")
    return PlainTextResponse(row["yaml"], media_type="text/yaml",
                             headers={"Content-Disposition": 'attachment; filename="%s.yaml"' % re.sub(r"[^A-Za-z0-9._-]", "_", row["name"])})


@router.get("/boltz/jobs/{job_id}/fasta")
def download_fasta(job_id: int):
    with get_db() as conn:
        row = conn.execute("SELECT * FROM boltz_jobs WHERE id=?", (job_id,)).fetchone()
    if not row:
        raise HTTPException(404, "Boltz job not found")
    text = ">%s\n%s\n" % (row["name"], row["protein_sequence"])
    return PlainTextResponse(text, media_type="text/plain",
                             headers={"Content-Disposition": 'attachment; filename="%s.fasta"' % re.sub(r"[^A-Za-z0-9._-]", "_", row["name"])})


@router.post("/boltz/jobs/{job_id}/status")
def update_job_status(job_id: int, body: StatusBody):
    if body.status not in JOB_STATUSES:
        raise HTTPException(400, "status must be one of " + ", ".join(JOB_STATUSES))
    with get_db() as conn:
        if not conn.execute("SELECT 1 FROM boltz_jobs WHERE id=?", (job_id,)).fetchone():
            raise HTTPException(404, "Boltz job not found")
        conn.execute("UPDATE boltz_jobs SET status=?, error=?, updated=? WHERE id=?",
                     (body.status, body.error or "", datetime.utcnow().isoformat(), job_id))
        conn.commit()
        row = dict(conn.execute("SELECT * FROM boltz_jobs WHERE id=?", (job_id,)).fetchone())
    return row


@router.delete("/boltz/jobs/{job_id}")
def delete_job(job_id: int):
    with get_db() as conn:
        conn.execute("DELETE FROM boltz_jobs WHERE id=?", (job_id,))
        conn.commit()
    return {"ok": True}
