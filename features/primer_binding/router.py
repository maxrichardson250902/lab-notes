"""Which of my primers can bind this sequence?

POST /api/cloning/primer-binding   {seq, circular, min_match, max_mismatch, min_len}
  Checks every primer in the primer library against BOTH strands of the sequence (circular-aware) and returns where
  each one anneals.  A primer "binds" when

    * its 3' end matches the template exactly for at least `min_match` bases (the 3' end is what a polymerase
      extends, so a mismatch there kills priming), and
    * walking 5'-ward from that anchor, the match continues for at least `min_len` bases in total, tolerating up to
      `max_mismatch` mismatches (see anneal.py).  Whatever is left at the 5' end is reported as an un-annealed `tail`
      (restriction sites, overhangs, ...).
"""
import re

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from core.database import get_db

from . import anneal, ipcr   # noqa: F401  (importing ipcr installs the in-silico PCR overhang fix)

router = APIRouter(prefix="/api", tags=["primer_binding"])

_NOT_ACGT = re.compile(r"[^ACGT]")


class BindBody(BaseModel):
    seq: str
    circular: bool = True
    min_match: int = 15
    max_mismatch: int = 1
    min_len: int = 18
    max_hits: int = 800


def scan(tpl: str, circular: bool, primers: list, min_match: int, max_mm: int, min_len: int, max_hits: int):
    hits = []
    for p in primers:
        if len(p["seq"]) < min_match:
            continue
        for h in anneal.find_sites(p["seq"], tpl, circular, max_mm, min_match, min_len):
            hits.append({"id": p["id"], "name": p["name"], "project": p["project"], "direction": 1 if h["strand"] == "fwd" else -1,
                         "start": h["pos"], "length": h["length"], "wraps": h["wraps"], "mismatches": h["mismatches"],
                         "anneal_len": h["length"], "primer_len": h["primer_len"], "tail_len": h["tail_len"],
                         "full": h["mismatches"] == 0 and h["tail_len"] == 0})
            if len(hits) >= max_hits:
                return sorted(hits, key=lambda x: (x["start"], x["direction"]))
    return sorted(hits, key=lambda x: (x["start"], x["direction"]))


@router.post("/cloning/primer-binding")
def primer_binding(body: BindBody):
    tpl = _NOT_ACGT.sub("", (body.seq or "").upper())
    if len(tpl) < 20:
        raise HTTPException(400, "Load a sequence first.")
    if len(tpl) > 2_000_000:
        raise HTTPException(400, "That sequence is too long to scan.")
    min_match = max(8, min(int(body.min_match), 40))
    max_mm = max(0, min(int(body.max_mismatch), 4))
    min_len = max(min_match, min(int(body.min_len), 60))
    with get_db() as conn:
        rows = conn.execute("SELECT id, name, sequence, project FROM primers").fetchall()
    primers, skipped = [], 0
    for r in rows:
        s = _NOT_ACGT.sub("", (r["sequence"] or "").upper())
        if len(s) < min_match:
            skipped += 1
            continue
        primers.append({"id": r["id"], "name": r["name"] or f"primer {r['id']}", "seq": s, "project": (r["project"] or "").strip()})
    hits = scan(tpl, bool(body.circular), primers, min_match, max_mm, min_len, max(1, min(body.max_hits, 5000)))
    return {"hits": hits, "count": len(hits), "primers_checked": len(primers), "skipped_short": skipped,
            "projects": sorted({p["project"] for p in primers if p["project"]}),
            "settings": {"min_match": min_match, "max_mismatch": max_mm, "min_len": min_len, "circular": bool(body.circular)}}
