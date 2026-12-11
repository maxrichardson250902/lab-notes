"""Antibiotic resistance detection that reads genes, not primers or DNA sequence.

The DNA manager's detector searched ALL the text of EVERY feature of a GenBank file, primers included. A primer note such
as "sequence: AACCTCTTACG..." matched its gentamicin pattern (`\\baac`, meant for aacC1) and the plasmid was labelled
Gentamicin. This replaces `_parse_resistance_from_gb` in features.import_data.router when the app starts, so uploads AND
the "Rescan .gb files for resistance" button use it. It

  * only looks at features that can be a marker gene (CDS, gene, misc_feature, misc_marker) and ignores primers, promoters,
    terminators, origins, tags and repressors;
  * only reads the NAME fields of a feature (label, gene, product, standard_name, note, function), never its
    translation, colours or a pasted DNA sequence;
  * matches gene names as whole words (a Strep tag is not streptomycin resistance, a TetR repressor is not tetracycline
    resistance, `aacC1` is gentamicin but any sequence starting AAC is not);
  * can say WHY (which feature) for every antibiotic it reports.

It also adds a read-only preview of what a rescan would change, and an apply that only touches the plasmids you choose:
    GET  /api/plasmids/resistance-preview
    POST /api/plasmids/resistance-apply    {ids: [...]}
"""
import io
import os
import re
from typing import List

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from core.database import get_db

try:
    from Bio import SeqIO
    HAS_BIOPYTHON = True
except ImportError:                                            # pragma: no cover
    HAS_BIOPYTHON = False

router = APIRouter(prefix="/api", tags=["resistance"])

FEATURE_TYPES = {"cds", "gene", "misc_feature", "misc_marker", "mat_peptide"}
NAME_QUALIFIERS = ("label", "gene", "product", "standard_name", "note", "function", "locus_tag")
# a feature that is named after something that is NOT the gene itself
NOT_A_GENE = re.compile(r"(?<![A-Za-z0-9])(promoter|terminator|primer|operator|origin|enhancer|tag|repressor|regulator|binding site)(?![A-Za-z0-9])", re.I)
DNA_WORD = re.compile(r"^[ACGTUN]{8,}$", re.I)                 # a pasted sequence, not a name


def _w(x: str) -> "re.Pattern":
    return re.compile(r"(?<![A-Za-z0-9])(?:" + x + r")(?![A-Za-z0-9])", re.I)


# (pattern, antibiotic). Whole-word matches only.
_RULES = [(_w(p), ab) for ab, pats in {
    "Ampicillin": [r"bla", r"amp", r"ampR", r"Amp\(R\)", r"beta-lactamase", r"\u03b2-lactamase", r"ampicillin"],
    "Ampicillin/Carbenicillin": [r"carbenicillin"],
    "Kanamycin": [r"kan", r"kanR", r"Kan\(R\)", r"aph", r"aph\(3'{0,2}\)[-A-Za-z0-9]*", r"nptII", r"kanamycin",
                  r"aminoglycoside\s*\(?3'?\)?-?\s*phosphotransferase"],
    "Kanamycin/Neomycin": [r"neo", r"neoR", r"Neo\(R\)", r"neomycin"],
    "Kanamycin/G418": [r"G418"],
    "Chloramphenicol": [r"cat", r"cmR", r"Cm\(R\)", r"camR", r"chloramphenicol", r"chloramphenicol acetyltransferase", r"clm(?:[\s_-]*(?:R|ABr|AbR|ABR|\(R\)|resistance))?", r"(?:cm|cam|cmp|chl|chlor)[\s_-]*(?:R|ABr|AbR|ABR|\(R\)|resistance)", r"cmlA\d*"],
    "Tetracycline": [r"tetA", r"tet\(A\)", r"tet\(B\)", r"tetM", r"tet", r"tetracycline"],
    "Spectinomycin": [r"spec", r"specR", r"Spec\(R\)", r"aadA", r"spcR", r"spectinomycin"],
    "Streptomycin": [r"strA", r"strB", r"smR", r"strepR", r"StrepR", r"streptomycin", r"(?:strep|str|sm)[\s_-]*(?:R|ABr|AbR|ABR|\(R\)|resistance)"],
    "Erythromycin": [r"erm", r"ermR", r"erythromycin"],
    "Hygromycin": [r"hyg", r"hygR", r"Hyg\(R\)", r"hph", r"hygromycin"],
    "Zeocin": [r"zeo", r"zeoR", r"Zeo\(R\)", r"ble", r"Sh ble", r"zeocin"],
    "Blasticidin": [r"bsr", r"bsd", r"bsrR", r"BlastR", r"blasticidin"],
    "Puromycin": [r"pac", r"puro", r"puroR", r"Puro\(R\)", r"puromycin"],
    "Nourseothricin": [r"nat", r"natR", r"nourseothricin"],
    "Gentamicin": [r"gent", r"gentR", r"genR", r"Gen\(R\)", r"gmR", r"Gm\(R\)", r"aacC\d*", r"aac\(3\)[-A-Za-z0-9]*", r"gentamicin", r"gentamycin", r"(?:gen|gm)[\s_-]*(?:R|ABr|AbR|ABR|\(R\)|resistance)"],
    "Sulfonamide": [r"sulI", r"sul1", r"sulfonamide"],
    "Trimethoprim": [r"tmp", r"dfrA\d*", r"dhfr", r"trimethoprim"],
}.items() for p in pats]
_TETR = _w(r"tetR")                       # the Tet REPRESSOR in most expression vectors: only resistance if the annotation says so


def _text(f) -> str:
    parts = []
    for key in NAME_QUALIFIERS:
        for v in f.qualifiers.get(key, []):
            v = str(v)
            if re.match(r"^\s*sequence\s*:", v, re.I):
                continue
            parts.append(v)
    return " ".join(w for w in " ".join(parts).split() if not DNA_WORD.match(w.strip(".,;:()")))


def detect(contents: bytes):
    """-> (comma separated antibiotics, evidence list). Evidence: {antibiotic, feature, label, start, end, matched}."""
    if not HAS_BIOPYTHON:
        return "", []
    try:
        records = list(SeqIO.parse(io.StringIO(contents.decode("utf-8", errors="replace")), "genbank"))
    except Exception:
        return "", []
    found, evidence = {}, []
    for record in records:
        for f in record.features:
            if f.type.lower() not in FEATURE_TYPES:
                continue
            label = (f.qualifiers.get("label") or f.qualifiers.get("gene") or f.qualifiers.get("product") or [""])[0]
            names = " ".join(str(v) for k in ("label", "gene", "product", "standard_name") for v in f.qualifiers.get(k, []))
            if NOT_A_GENE.search(names):                      # "Tet repressor", "AmpR promoter", "Strep tag"... are not the gene
                continue
            text = _text(f)
            if not text:
                continue
            hits = []
            for rx, ab in _RULES:
                m = rx.search(text)
                if m:
                    hits.append((ab, m.group(0)))
            m = _TETR.search(text)
            if m and re.search(r"resist|efflux", text, re.I):
                hits.append(("Tetracycline", m.group(0)))
            for ab, matched in hits:
                if ab not in found:
                    found[ab] = True
                    evidence.append({"antibiotic": ab, "feature": f.type, "label": label, "start": int(f.location.start),
                                     "end": int(f.location.end), "matched": matched})
    return ", ".join(sorted(found)), evidence


def parse_resistance_from_gb(contents: bytes) -> str:
    return detect(contents)[0]


def install():
    from features.import_data import router as imp
    if getattr(imp, "_resistance_fix", False):
        return
    if not hasattr(imp, "_parse_resistance_from_gb"):
        print("resistance_fix: the DNA manager module looks different from the one this was written for; NOT installed")
        return
    imp._parse_resistance_from_gb = parse_resistance_from_gb
    imp._resistance_fix = True


install()


def _imp():
    from features.import_data import router as imp
    return imp


def _tokens(s: str):
    return {t.strip().lower() for t in re.split(r"[,;]", s or "") if t.strip()}


@router.get("/plasmids/resistance-preview")
def resistance_preview():
    imp = _imp()
    changes, unchanged, no_file = [], 0, 0
    with get_db() as conn:
        rows = conn.execute("SELECT id, name, antibiotic_resistance AS cur, gb_file FROM plasmids "
                            "WHERE gb_file IS NOT NULL AND gb_file != '' ORDER BY name").fetchall()
    for r in rows:
        path = os.path.join(imp.GB_DIR, f"plasmid_{r['id']}.gb")
        if not os.path.exists(path):
            no_file += 1
            continue
        with open(path, "rb") as fh:
            new, ev = detect(fh.read())
        cur_t, new_t = _tokens(r["cur"]), _tokens(new)
        if cur_t == new_t:
            unchanged += 1
            continue
        changes.append({"id": r["id"], "name": r["name"], "current": r["cur"] or "", "detected": new,
                        "added": sorted(new_t - cur_t), "removed": sorted(cur_t - new_t), "evidence": ev})
    return {"changes": changes, "unchanged": unchanged, "no_gb_file": no_file, "checked": len(rows)}


class ApplyBody(BaseModel):
    ids: List[int]


@router.post("/plasmids/resistance-apply")
def resistance_apply(body: ApplyBody):
    imp = _imp()
    updated = 0
    with get_db() as conn:
        for pid in body.ids[:5000]:
            path = os.path.join(imp.GB_DIR, f"plasmid_{int(pid)}.gb")
            if not os.path.exists(path):
                continue
            with open(path, "rb") as fh:
                new, _ = detect(fh.read())
            conn.execute("UPDATE plasmids SET antibiotic_resistance=? WHERE id=?", (new, int(pid)))
            updated += 1
        conn.commit()
    return {"updated": updated}
