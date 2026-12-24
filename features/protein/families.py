"""Families of related parts: a WT and what hangs off it.

Every construct is split into its parts (the stretches no tag, protease site or linker
claims). The same part turns up in several records: a gBlock that stores HIS-MBP-TEV, the
plasmids it was cloned into, a point mutant someone made later. This groups those parts and
picks the WT of each group, so the tree can be built from it instead of one protein per
plasmid. Pure logic, no database: the caller passes in the comparison functions.

A part is a dict with: kind, id, name, created, protein (the amino acids), start / end (the
forward 1-based inclusive nucleotide span of the part) and strand. Optional: use, description,
architecture, cds_name, project.

The rules (set by the user):
  * Tags are not part of a part, so they never make two constructs look different.
  * The WT of a group is the part from the EARLIEST record. A gBlock always counts as earlier
    than a plasmid; after that the record's created date, then its id.
  * A part that is not itself in a gBlock and sits in `hide_threshold` or more plasmids is
    treated as backbone (lacZ, a marker) and hidden. A part a gBlock carries is kept however
    many plasmids it is in: gBlocks hold the designed parts (MBP), plasmids hold the backbone.
  * A group with only one record has no relatives to reveal and is left out.
"""
from difflib import SequenceMatcher

from features.protein.modules import met_key


def rank(part):
    """Earliest first: gBlocks before everything else, then created, then id."""
    return (0 if part.get("kind") == "gblock" else 1, part.get("created") or "", part.get("id") or 0)


def drop_shadowed(parts, frac=0.6):
    """Within one record, drop a part that mostly lies across a longer one.

    A random stretch of DNA has stop-free runs in its other frames, so a real gene (MBP) is
    shadowed by short ORFs inside it. They are not genes, and because they travel wherever
    the real gene goes they would show up as families of their own. A part sharing most of its
    nucleotides with a longer part of the same record is that kind of artefact."""
    by_record, kept = {}, []
    for p in parts:
        by_record.setdefault((p["kind"], p["id"]), []).append(p)
    for items in by_record.values():
        items.sort(key=lambda p: -len(p.get("protein") or ""))
        spans = []
        for p in items:
            a, b = min(p["start"], p["end"]), max(p["start"], p["end"])
            over = sum(max(0, min(b, y) - max(a, x) + 1) for x, y in spans)
            if over >= frac * (b - a + 1):
                continue
            spans.append((a, b))
            kept.append(p)
    return kept


def common_core(texts):
    """The stretch every text shares. Parts of one cluster differ only at their ends (an
    overhang residue, a scar, the P1' residue after a protease site), so what they all have
    in common is the protein itself."""
    core = texts[0]
    for t in texts[1:]:
        m = SequenceMatcher(None, core, t, autojunk=False).find_longest_match(0, len(core), 0, len(t))
        core = core[m.a:m.a + m.size]
    return core


def align_mutant(wt, other, max_offset=12, max_diff=8):
    """(other cut to the window that lines up with wt, [mutations]) when `other` is a point
    mutant of `wt`, else None.

    Allows a shift of a few residues at the ends, because a mutant cloned elsewhere can carry a
    residue the WT's record does not (the Gly after a TEV site, an overhang residue). Mutations
    are numbered from residue 1 of `wt`, which has no start Met."""
    best = None
    for off in range(-max_offset, max_offset + 1):                 # other[i + off] lines up with wt[i]
        diff = n = 0
        for i in range(len(wt)):
            j = i + off
            if 0 <= j < len(other):
                n += 1
                diff += wt[i] != other[j]
        if n < max(30, 0.9 * len(wt)):
            continue
        if best is None or diff < best[1] or (diff == best[1] and abs(off) < abs(best[0])):
            best = (off, diff)
    if best is None or best[1] > max_diff:
        return None
    off = best[0]
    lo, hi = max(0, -off), min(len(wt), len(other) - off)
    muts = ["%s%d%s" % (wt[i], i + 1, other[i + off]) for i in range(lo, hi) if wt[i] != other[i + off]]
    return other[lo + off:hi + off], muts


def _find(parent, x):
    while parent[x] != x:
        parent[x] = parent[parent[x]]
        x = parent[x]
    return x


def narrow(part, core):
    """The part's span cut down to exactly `core` (its amino acids, no start Met), or None.

    A part can carry a residue or two of overhang at an end, or a Met the WT does not have.
    The nucleotide span is moved to where `core` sits inside the part's protein."""
    prot = part["protein"]
    off = prot.find(core)
    if off < 0 or off > 12 or not part.get("start") or not part.get("end"):
        return None
    n = 3 * len(core)
    if int(part.get("strand") or 1) == -1:
        end = part["end"] - 3 * off
        return {"start": end - n + 1, "end": end}
    start = part["start"] + 3 * off
    return {"start": start, "end": start + n - 1}


def build_families(parts, near_fn, hide_threshold=4, min_records=2):
    """-> {"families": [...], "hidden_common": n, "left_out": n}.

    near_fn(a, b) -> truthy when a and b are the same protein or differ only at an end."""
    # 1. identical parts (a leading Met does not count)
    parts = drop_shadowed(parts)
    clusters = {}
    for p in parts:
        if not p.get("protein"):
            continue
        clusters.setdefault(met_key(p["protein"]), []).append(p)
    keys = list(clusters)

    # 2. parts that differ only at an end are the same part (overhang residues, scar, Met)
    parent = {k: k for k in keys}
    for i, a in enumerate(keys):
        for b in keys[i + 1:]:
            if abs(len(a) - len(b)) <= 10 and near_fn(a, b):
                parent[_find(parent, a)] = _find(parent, b)
    merged = {}
    for k in keys:
        merged.setdefault(_find(parent, k), []).extend(clusters[k])

    cl = []
    for members in merged.values():
        members.sort(key=rank)
        # The protein of a cluster is what all its members share, so a residue of overhang on
        # one member (or the Gly after a TEV site on another) is not mistaken for protein.
        core = common_core([met_key(m["protein"]) for m in members])
        cl.append({"core": core, "parts": members, "first": rank(members[0])})

    # 3. clusters that are point mutants of each other belong to one family
    par = list(range(len(cl)))
    for i in range(len(cl)):
        for j in range(i + 1, len(cl)):
            a, b = cl[i]["core"], cl[j]["core"]
            if abs(len(a) - len(b)) <= 12 and align_mutant(a if len(a) >= len(b) else b, b if len(a) >= len(b) else a):
                par[_find(par, i)] = _find(par, j)
    groups = {}
    for i, c in enumerate(cl):
        groups.setdefault(_find(par, i), []).append(c)

    families, hidden, left_out = [], 0, 0
    for group in groups.values():
        group.sort(key=lambda c: c["first"])
        wt, others = group[0], group[1:]
        all_parts = [p for c in group for p in c["parts"]]
        records = {(p["kind"], p["id"]) for p in all_parts}
        gblock_records = {r for r in records if r[0] == "gblock"}
        plasmid_records = {r for r in records if r[0] == "plasmid"}
        if len(records) < min_records:
            left_out += 1
            continue
        if not gblock_records and hide_threshold and len(plasmid_records) >= hide_threshold:
            hidden += 1
            continue

        def member(c, relation, mutations=""):
            occ = []
            for p in c["parts"]:
                nr = narrow(p, c["core"])
                occ.append({"kind": p["kind"], "id": p["id"], "name": p.get("name") or "",
                            "strand": int(p.get("strand") or 1),
                            "architecture": p.get("architecture") or "",
                            "start": nr["start"] if nr else None, "end": nr["end"] if nr else None,
                            "placed": nr is not None, "use": p.get("use") or p.get("description") or ""})
            return {"protein": c["core"], "aa_len": len(c["core"]), "relation": relation,
                    "mutations": mutations, "occurrences": occ,
                    "first": {"kind": c["parts"][0]["kind"], "id": c["parts"][0]["id"], "name": c["parts"][0].get("name") or ""}}

        fam = {"wt": member(wt, "wt"), "mutants": [],
               "records": len(records), "gblocks": len(gblock_records), "plasmids": len(plasmid_records),
               "wt_from_gblock": wt["parts"][0]["kind"] == "gblock"}
        for c in others:
            # cut the mutant to the same window as the WT, so both have the same ends
            al = align_mutant(wt["core"], c["core"])
            if al is None:                       # joined through another mutant, not directly to the WT
                fam["mutants"].append(member(c, "mutant", ""))
                continue
            c = dict(c, core=al[0])
            fam["mutants"].append(member(c, "mutant", ", ".join(al[1])))
        families.append(fam)
    families.sort(key=lambda f: (not f["wt_from_gblock"], -f["records"], f["wt"]["first"]["name"]))
    return {"families": families, "hidden_common": hidden, "left_out": left_out}
