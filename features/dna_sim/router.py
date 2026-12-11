"""Gibson SIMULATION from DNA pieces and primers.

POST /api/cloning/gibson-simulate
  pieces: 2 or more of  {name, seq, circular, mode: "asis" | "pcr", fwd, rev}
    "pcr"  : the piece is a template (plasmid, gBlock, part ...): the two primers are run on it in silico (normal PCR on linear DNA, round the
             origin on a plasmid) and the PRODUCT, with whatever 5' tails the primers add, is what takes part in the assembly.
    "asis" : a linear piece used exactly as it is (e.g. a gBlock that already has its overlaps).
  The products are then joined the way Gibson does it (overlaps found at each junction). Pieces may be given in any orientation and, for up to
  four pieces, any order: the simulation tries the alternatives and says what it had to flip or reorder.
Returns each piece's PCR details, the assembled product and, for every junction, a strand-by-strand picture of the overlap that anneals.
"""
import itertools
import re
from typing import List, Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

router = APIRouter(prefix="/api", tags=["dna_sim"])
MAX_ATTEMPTS = 300


def _cl():
    from features.cloning import router as cl
    return cl


def _clean(s):
    return re.sub(r"\s+", "", s or "").upper()


class SimPiece(BaseModel):
    name: str
    seq: str
    circular: Optional[bool] = False
    mode: Optional[str] = "asis"
    fwd: Optional[str] = None
    rev: Optional[str] = None
    fwd_name: Optional[str] = None
    rev_name: Optional[str] = None
    annotations: Optional[List[dict]] = None     # the piece's features, as positions on ITS OWN sequence


class SimBody(BaseModel):
    pieces: List[SimPiece]
    circular: Optional[bool] = True
    min_overlap: Optional[int] = 15
    auto_orient: Optional[bool] = True
    auto_order: Optional[bool] = True


def _comp(s):
    return s.translate(str.maketrans("ACGTacgtN", "TGCAtgcaN"))


def diagram(a, b, a_start, b_start, ol, flank=14):
    """Three lines: A's 3' end (top strand), the base pairs, and the bottom strand of B that it anneals to."""
    left = a[max(0, a_start - flank):a_start]
    oa, ob = a[a_start:a_start + ol], b[b_start:b_start + ol]
    right = b[b_start + ol:b_start + ol + flank]
    bars = "".join("|" if x == y else "x" for x, y in zip(oa, ob))
    pad = " " * len(left)
    return {
        "top": "5\u2032-" + left.lower() + oa + "-3\u2032",
        "bars": "   " + pad + bars,
        "bottom": "3\u2032-" + pad + _comp(ob) + _comp(right).lower() + "-5\u2032",
        "overlap": oa, "mismatch_positions": [i for i, (x, y) in enumerate(zip(oa, ob)) if x != y],
        "gc": round(100.0 * sum(c in "GC" for c in oa) / max(1, len(oa)), 1),
    }


def _assemble(frs, circular, min_overlap):
    cl = _cl()
    try:
        asm = cl.run_gibson_assembly([{"name": f["name"], "seq": f["seq"], "annotations": f.get("annotations") or []} for f in frs], bool(circular), int(min_overlap or 15), 60, 90.0)
    except HTTPException as e:
        return None, False, str(e.detail)
    need = len(frs) if circular else len(frs) - 1
    good = [j for j in (asm.get("junctions") or []) if j.get("found")]
    return asm, bool(asm.get("product_seq")) and len(good) >= need, ""


def _candidates(n, auto_orient, auto_order):
    """(order, flips) to try: as given first, then flips, then reorderings. The first piece stays put (a circle has no start)."""
    seen, out = set(), []
    def add(o, f):
        k = (tuple(o), tuple(f))
        if k not in seen:
            seen.add(k); out.append((list(o), list(f)))
    base = list(range(n))
    add(base, [False] * n)
    if auto_orient:
        for fl in itertools.product([False, True], repeat=n - 1):
            add(base, [False] + list(fl))
    if auto_order and 3 <= n <= 4:
        for perm in itertools.permutations(range(1, n)):
            for fl in itertools.product([False, True], repeat=n - 1):
                add([0] + list(perm), [False] + list(fl)) if auto_orient or not any(fl) else None
    return out[:MAX_ATTEMPTS]


def _anns(p):
    """The piece's features as the assembler wants them: name, start, end, direction, color, type. Rows without a usable span are dropped."""
    out = []
    for a in (getattr(p, "annotations", None) or []):
        try:
            s, e = int(a.get("start", 0)), int(a.get("end", 0))
        except (TypeError, ValueError, AttributeError):
            continue
        if e > s >= 0:
            d = a.get("direction", 1)
            out.append({"name": a.get("name") or a.get("label") or "feature", "start": s, "end": e, "direction": d if d in (-1, 0, 1) else 1,
                        "color": a.get("color") or "#95A5A6", "type": a.get("type") or "misc_feature"})
    return out


def _keep(pr):
    """The features of a PCR product that came from the template. The PCR also adds its own primer and overhang marks; the assembled product does not need them."""
    own = {pr.get("fwd_primer", "") + " overhang", pr.get("fwd_primer", "") + " (fwd)", pr.get("rev_primer", "") + " (rev)", pr.get("rev_primer", "") + " overhang"}
    return [a for a in (pr.get("product_annotations") or []) if not (a.get("type") in ("overhang", "primer_bind") and a.get("name") in own)]


def _flip(anns, n):
    """Features on a piece that is used as its reverse complement: positions are counted from the other end and the strand turns over."""
    out = []
    for a in (anns or []):
        d = a.get("direction", 1)
        out.append(dict(a, start=n - a["end"], end=n - a["start"], direction=-d if d in (-1, 1) else d))
    return out


def run_simulation(pieces, circular=True, min_overlap=15, auto_orient=True, auto_order=True):
    cl = _cl()
    rc = cl._reverse_complement
    if len(pieces) < 2:
        raise HTTPException(400, "Choose at least two pieces of DNA")
    frs, info = [], []
    for p in pieces:
        seq = _clean(p.seq)
        if not seq:
            return {"success": False, "stage": "input", "error": "%s has no sequence" % p.name, "pieces": info}
        if (p.mode or "asis") == "pcr":
            if not (p.fwd or "").strip() or not (p.rev or "").strip():
                return {"success": False, "stage": "input", "error": "%s is set to PCR but needs a forward and a reverse primer" % p.name, "pieces": info}
            try:
                r = cl.in_silico_pcr(seq, _clean(p.fwd), _clean(p.rev), bool(p.circular), 2, _anns(p), p.name, p.fwd_name or "forward primer", p.rev_name or "reverse primer")
            except TypeError:
                r = cl.in_silico_pcr(seq, _clean(p.fwd), _clean(p.rev), bool(p.circular), 2)
            except HTTPException as e:
                return {"success": False, "stage": "pcr", "piece": p.name, "error": "PCR on %s failed: %s" % (p.name, e.detail), "pieces": info}
            pr = r["primary"]
            out = _clean(pr["product_seq"])
            n = len(r.get("products") or [])
            info.append({"name": p.name, "method": "PCR", "template_length": len(seq), "product_length": len(out), "amplicon_length": pr.get("amplicon_length"),
                         "fwd": {"name": p.fwd_name, "start": pr.get("fwd_pos"), "anneal_len": pr.get("fwd_anneal_len"), "tail_len": pr.get("fwd_tail_len"), "mismatches": pr.get("fwd_mismatches", 0), "tm": pr.get("fwd_tm")},
                         "rev": {"name": p.rev_name, "end": pr.get("rev_end"), "anneal_len": pr.get("rev_anneal_len"), "tail_len": pr.get("rev_tail_len"), "mismatches": pr.get("rev_mismatches", 0), "tm": pr.get("rev_tm")},
                         "extra_products": max(0, n - 1)})
            frs.append({"name": p.name, "seq": out, "annotations": _keep(pr), "given": len(_anns(p))})
        else:
            if p.circular:
                return {"success": False, "stage": "input", "piece": p.name, "error": "%s is circular DNA. To use part of it, set it to PCR and choose two primers; a whole plasmid cannot be a fragment as it is." % p.name, "pieces": info}
            info.append({"name": p.name, "method": "used as it is", "template_length": len(seq), "product_length": len(seq)})
            frs.append({"name": p.name, "seq": seq, "annotations": _anns(p), "given": len(_anns(p))})
    tried, best = 0, None
    for order, flips in _candidates(len(frs), auto_orient, auto_order):
        use = []
        for idx, fl in zip(order, flips):
            f = frs[idx]
            use.append({"name": f["name"] + (" (reverse complement)" if fl else ""), "seq": rc(f["seq"]) if fl else f["seq"], "annotations": _flip(f.get("annotations"), len(f["seq"])) if fl else (f.get("annotations") or []), "orig": idx, "flipped": fl})
        asm, ok, err = _assemble(use, circular, min_overlap)
        tried += 1
        if best is None:
            best = (use, asm, ok, err, order, flips)
        if ok:
            best = (use, asm, ok, err, order, flips)
            break
    use, asm, ok, err, order, flips = best
    res = {"success": bool(ok), "stage": "done" if ok else "assembly", "pieces": info, "attempts": tried, "order": [u["orig"] for u in use], "order_names": [frs[u["orig"]]["name"] for u in use],
           "flipped": [frs[u["orig"]]["name"] for u in use if u["flipped"]], "reordered": order != list(range(len(frs))), "circular": bool(circular)}
    if err:
        res["error"] = err
    if asm:
        res["product_seq"] = asm.get("product_seq") if ok else ""
        res["product_length"] = len(asm.get("product_seq") or "") if ok else 0
        res["warnings"] = asm.get("warnings") or []
        res["product_annotations"] = (asm.get("product_annotations") or []) if ok else []
        res["features"] = {"given": sum(f.get("given", 0) for f in frs), "carried": len([a for a in res["product_annotations"] if a.get("type") != "overlap"])}
        jn = []
        for j in asm.get("junctions") or []:
            a_i, b_i = j.get("from_idx"), j.get("to_idx")
            item = {k: v for k, v in j.items() if isinstance(v, (int, float, bool)) or (isinstance(v, str) and len(v) < 120)}
            item["from_name"] = use[a_i]["name"] if a_i is not None and a_i < len(use) else ""
            item["to_name"] = use[b_i]["name"] if b_i is not None and b_i < len(use) else ""
            if j.get("found") and a_i is not None and b_i is not None:
                item["diagram"] = diagram(use[a_i]["seq"], use[b_i]["seq"], j.get("a_start", 0), j.get("b_start", 0), j.get("overlap_len", 0))
            else:
                A, B = use[a_i]["seq"] if a_i is not None else "", use[b_i]["seq"] if b_i is not None else ""
                item["ends"] = {"a_end": A[-20:], "b_start": B[:20]}
            jn.append(item)
        res["junctions"] = jn
        if not ok:
            res["missing"] = [j.get("name") or "a junction" for j in jn if not j.get("found")]
            res["error"] = res.get("error") or ("No overlap of at least %d bp was found at: %s. Tried %d orientation/order combinations." % (min_overlap or 15, ", ".join(res["missing"]) or "the junctions", tried))
    return res


@router.post("/cloning/gibson-simulate")
def gibson_simulate(body: SimBody):
    return run_simulation(body.pieces, body.circular, body.min_overlap, body.auto_orient, body.auto_order)
