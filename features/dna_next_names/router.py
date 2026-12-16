"""Next free names, by project (dna-next-names v1).

GET /api/dna/next-names?kind=plasmid&project=Boltz&n=2  ->  {"names": ["pMR312", "pMR313"], "prefix": "pMR", "basis": "project", "highest": 311, "warnings": [...]}

The rule the Save popup uses to name what you save after an assembly: SET THE PROJECT, then take the HIGHEST NUMBER IN THAT PROJECT and add one.
  * "In that project" means an entry whose project is that project, plus (when the DNA manager's "Projects by the hundred" is on for this prefix) every entry whose number falls
    in a block that belongs to that project, even if the entry's own project box is empty.
  * A project with nothing yet but a block of its own starts at the first number of that block (pMR300 for the block 300-399).
  * A project with nothing at all, or no project, falls back to the old rule: one more than the highest number in the whole list.
  * A number that another project already uses is skipped (names are unique), and the answer says so; a number that lands in a block owned by a DIFFERENT project is flagged.
Prefixes are the DNA settings' own: the plasmid prefix (pMR), the primer prefix (MR), and g + the primer prefix for gBlocks, exactly as /api/dna/next-name uses.
"""
import re
from fastapi import APIRouter, HTTPException

from core.database import get_db
from features.dna_blocks.router import KIND_TABLE, _cfg, _projects
from features.dna_order.router import numbered, next_number

router = APIRouter(prefix="/api", tags=["dna_next_names"])


def _prefix(conn, kind):
    try:
        s = conn.execute("SELECT primer_prefix, plasmid_prefix FROM dna_settings WHERE id=1").fetchone()
    except Exception:
        s = None
    primer = (s["primer_prefix"] if s and s["primer_prefix"] else "MR")
    plasmid = (s["plasmid_prefix"] if s and s["plasmid_prefix"] else "pMR")
    return {"plasmid": plasmid, "primer": primer, "gblock": "g" + primer}[kind]


@router.get("/dna/next-names")
def next_names(kind: str = "plasmid", project: str = "", n: int = 1):
    if kind not in ("plasmid", "primer", "gblock"):
        raise HTTPException(400, "Only plasmids, primers and gBlocks are numbered")
    n = max(1, min(int(n or 1), 200))
    project = (project or "").strip()
    warnings = []
    with get_db() as conn:
        prefix = _prefix(conn, kind)
        tbl = KIND_TABLE[kind][0]
        rows = conn.execute("SELECT name, project FROM %s" % tbl).fetchall()
        taken, mine = set(), []                                           # taken: every number in use under this prefix; mine: the ones that belong to the project
        cfg = _cfg(conn, tbl, prefix)
        size = cfg[0] if cfg and cfg[1] else 0
        pm = _projects(conn, tbl, prefix) if size else {}
        owned = sorted(b for b, p in pm.items() if project and p.lower() == project.lower())
        for r in rows:
            nm = numbered(r["name"])
            if not nm or nm[0] != prefix:
                continue
            num = nm[1]
            taken.add(num)
            if project and ((r["project"] or "").strip().lower() == project.lower() or (size and (num // size) in owned)):
                mine.append(num)
        highest, basis = None, "global"
        if mine:
            highest, start, basis = max(mine), max(mine) + 1, "project"
        elif owned:
            start, basis = max(1, owned[0] * size), "hundred"
        else:
            start = next_number(conn, tbl, prefix)
            if project:
                warnings.append("%s has no %s numbered %s<number> yet, so this is the next free number in the whole list." % (project, kind + "s", prefix))
        names, num, skipped = [], start, []
        while len(names) < n and num < start + 100000:
            if num in taken:
                skipped.append(num)
            else:
                names.append("%s%d" % (prefix, num))
                if size and pm and project:
                    owner = pm.get(num // size, "")
                    if owner and owner.lower() != project.lower():
                        warnings.append("%s%d is in the block %d\u2013%d that belongs to %s." % (prefix, num, (num // size) * size, (num // size) * size + size - 1, owner))
            num += 1
        if skipped and basis != "global":
            warnings.append("Skipped %s: already used by another project." % ", ".join("%s%d" % (prefix, k) for k in skipped[:6]) + (" \u2026" if len(skipped) > 6 else ""))
    return {"kind": kind, "project": project, "prefix": prefix, "names": names, "basis": basis, "highest": highest, "warnings": warnings}
