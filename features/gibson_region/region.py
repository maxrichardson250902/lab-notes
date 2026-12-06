"""Pure functions for choosing WHERE in a plasmid a Gibson insert goes.

Coordinates are the map's: 0-based, half-open (seq[start:end]); a region that wraps the origin has start > end;
start == end means "insert at this point, remove nothing".

cut_vector()      -> the vector as ONE linear piece that starts right after the removed region, runs around the circle and
                     ends right before it (this is what the Gibson primers amplify), with features remapped.
rotate_product()  -> put the assembled product back into the plasmid's original numbering.
"""
import re

MIN_KEPT = 50                      # a vector fragment shorter than this is not a backbone
FLANK = 20
MARKER_TYPE = "__gibson_vector_region__"
_ESSENTIAL = re.compile(r"(^|[^a-z])(ori|origin|kan|amp|bla|cm|cat|tet|spec|gent|gm|hyg|zeo|puro|neo|bsd|nat)[a-z0-9]*(r)?($|[^a-z])|resist", re.I)


def _norm(L, start, end):
    start, end = int(start), int(end)
    if L <= 0:
        raise ValueError("The vector sequence is empty")
    if start < 0 or end < 0 or start > L or end > L:
        raise ValueError("The region must lie inside the plasmid (1 to %d)" % L)
    if start == L:
        if end not in (0, L):
            raise ValueError("The region must lie inside the plasmid (1 to %d)" % L)
        start = end = 0
    return start, end


def parts_of(a, L):
    """The pieces of a feature, in original coordinates (a feature that wraps the origin has two)."""
    if a.get("parts"):
        return [(int(p[0]), int(p[1])) for p in a["parts"] if int(p[1]) > int(p[0])]
    s, e = int(a.get("start", 0)), int(a.get("end", 0))
    if e < s:                                                   # tolerate a feature stored as start > end
        return [(s, L), (0, e)]
    return [(s, e)] if e > s else []


def cut_vector(seq, annotations, start, end, name="vector", min_kept=MIN_KEPT):
    seq = "".join(str(seq).split())
    L = len(seq)
    start, end = _norm(L, start, end)
    removed = 0 if start == end else (end - start if end > start else L - start + end)
    if removed >= L or L - removed < min_kept:
        raise ValueError("That leaves only %d bp of vector: it must be at least %d bp" % (max(L - removed, 0), min_kept))
    wraps = start + removed > L
    if not wraps:
        e = start + removed                                     # end of the removed region (may equal L)
        kept = seq[e:] + seq[:start]
        segs = [(e, L, 0), (0, start, L - e)]                   # (orig start, orig end, offset in the vector fragment)
        shift = L - e                                           # rotate vector+insert left by this to restore the numbering
    else:
        e = start + removed - L
        kept = seq[e:start]
        segs = [(e, start, 0)]
        shift = None                                            # the origin was inside the removed region
    segs = [s for s in segs if s[1] > s[0]]
    removed_set, cut_set, out = [], [], []
    for a in annotations or []:
        if a.get("type") == MARKER_TYPE:
            continue
        orig = parts_of(a, L)
        if not orig:
            continue
        mapped = []
        for (ps, pe) in orig:
            for (ss, se, off) in segs:
                lo, hi = max(ps, ss), min(pe, se)
                if hi > lo:
                    mapped.append([lo - ss + off, hi - ss + off])
        merged = []
        for p in mapped:                                        # a feature across the old origin becomes one piece again
            if merged and merged[-1][1] == p[0]:
                merged[-1][1] = p[1]
            else:
                merged.append(list(p))
        info = {"name": a.get("name", "?"), "type": a.get("type", ""), "start": min(p[0] for p in orig), "end": max(p[1] for p in orig)}
        if not merged:
            removed_set.append(info)
            continue
        if sum(p[1] - p[0] for p in merged) < sum(pe - ps for ps, pe in orig):
            cut_set.append(info)
        n = dict(a)
        n["start"], n["end"] = merged[0][0], merged[-1][1]
        if len(merged) > 1:
            n["parts"] = merged
        else:
            n.pop("parts", None)
        out.append(n)
    flank_l = (seq[start - FLANK:start] if start >= FLANK else seq[start - FLANK:] + seq[:start]) if start else seq[-FLANK:]
    flank_r = (seq[end:end + FLANK] + seq[:max(0, end + FLANK - L)]) if end < L else seq[:FLANK]
    vec_start = e if removed else start                         # first base of the vector fragment, original coordinates
    warnings = []
    for f in cut_set:
        warnings.append("The removed region cuts through %s%s (it stays, but broken)" % (f["name"], " [" + f["type"] + "]" if f["type"] else ""))
    for f in removed_set:
        if f["type"] == "rep_origin" or _ESSENTIAL.search(f["name"] or ""):
            warnings.append("The removed region deletes %s: the new plasmid needs that from the insert" % f["name"])
    region = {
        "plasmid_length": L, "start": start, "end": end, "removed_len": removed, "kept_len": len(kept), "wraps": bool(wraps),
        "mode": "point" if removed == 0 else "replace", "vector_start": vec_start % L, "vector_end": start if start else L,
        "left_flank": flank_l, "right_flank": flank_r, "shift": shift, "name": name,
        "removed_features": removed_set, "cut_features": cut_set, "warnings": warnings,
    }
    marker = {"type": MARKER_TYPE, "name": "", "start": 0, "end": 0, "region": {k: region[k] for k in ("plasmid_length", "start", "end", "removed_len", "kept_len", "wraps", "mode", "vector_start", "vector_end", "shift", "name", "warnings")}}
    return {"vector": {"name": name, "seq": kept, "annotations": out + [marker]}, "region": region}


def rotate_product(seq, annotations, shift):
    """Rotate a circular product left by `shift`; annotations that straddle the cut are split in two."""
    P = len(seq)
    if not P:
        return seq, list(annotations or [])
    shift %= P
    new = seq[shift:] + seq[:shift]
    out = []
    for a in annotations or []:
        s, e = a.get("start", 0), a.get("end", 0)
        if e <= s:
            out.append(dict(a))
            continue
        ns, ne = s - shift, e - shift
        if ne <= 0:
            ns, ne = ns + P, ne + P
        elif ns < 0:
            out.append(dict(a, start=ns + P, end=P))
            out.append(dict(a, start=0, end=ne))
            continue
        out.append(dict(a, start=ns, end=ne))
    return new, out
