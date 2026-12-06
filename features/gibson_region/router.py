"""Gibson assembly: choose WHERE in the vector the insert goes.

POST /api/cloning/gibson-vector-region   -> cuts the vector around a removed region (or opens it at a point) and returns it
                                            as one linear piece, features remapped, plus a plain description of what is removed.

The returned vector carries a marker entry in its `annotations` (type "__gibson_vector_region__", zero length, ignored by every
consumer that skips empty features). design_gibson is wrapped at startup: when the FIRST fragment carries that marker it
  * turns on the vector tag / reading-frame checks for the chosen site,
  * puts the assembled product back into the plasmid's ORIGINAL numbering (when the removed region does not span the origin),
  * adds the region's warnings and a `vector_region` summary (incl. where the vector primers anneal) to the result.
Everything else (primer design, tails, junctions) is the existing code, fed a vector that starts just after the removed
region and ends just before it, so the vector primers amplify "around" the region.
"""
from typing import List, Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from . import region as R

router = APIRouter(prefix="/api", tags=["gibson_region"])


class RegionBody(BaseModel):
    name: Optional[str] = "vector"
    seq: str
    annotations: Optional[List[dict]] = None
    start: int
    end: int


@router.post("/cloning/gibson-vector-region")
def gibson_vector_region(body: RegionBody):
    try:
        return R.cut_vector(body.seq, body.annotations or [], body.start, body.end, body.name or "vector")
    except ValueError as e:
        raise HTTPException(400, str(e))


def _marker(fragments):
    if not fragments:
        return None
    for a in (fragments[0].get("annotations") or []):
        if isinstance(a, dict) and a.get("type") == R.MARKER_TYPE and isinstance(a.get("region"), dict):
            return a["region"]
    return None


def install():
    from features.cloning import router as cl
    if getattr(cl, "_gibson_region_installed", False):
        return
    if not hasattr(cl, "design_gibson"):
        print("gibson_region: the cloning module looks different from the one this was written for; NOT installed")
        return
    orig = cl.design_gibson

    def design_gibson_region(fragments, *args, **kwargs):
        reg = _marker(fragments)
        if reg:
            fragments[0]["is_vector"] = True                       # vector tag / reading-frame checks at the chosen site
        result = orig(fragments, *args, **kwargs)
        if not reg or not isinstance(result, dict):
            return result
        circular = kwargs.get("circular", args[0] if args else True)
        vname = fragments[0].get("name", "vector")
        rotated = False
        if reg.get("shift") is not None and circular and result.get("product_seq"):
            seq, anns = R.rotate_product(result["product_seq"], result.get("product_annotations") or [], reg["shift"])
            result["product_seq"], result["product_annotations"] = seq, anns
            rotated = True
        prim = {p.get("name"): p for p in (result.get("primers") or []) if p}
        info = dict(reg)
        info.update({
            "product_numbering": "original" if rotated else "vector",
            "fwd_primer": (prim.get(vname + "_Fwd") or {}).get("name"), "rev_primer": (prim.get(vname + "_Rev") or {}).get("name"),
        })
        result["vector_region"] = info
        if reg.get("warnings"):
            result["warnings"] = list(reg["warnings"]) + list(result.get("warnings") or [])
        return result

    cl.design_gibson = design_gibson_region
    cl._gibson_region_installed = True


install()
