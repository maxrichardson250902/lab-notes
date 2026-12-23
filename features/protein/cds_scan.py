"""CDS scanning across the DNA manager, with amino-acid-level matching.

Two stages:

1. **Scan.** Every plasmid (or whatever sources are asked for) is read for
   coding sequences, two independent ways:
     - CDS features annotated in its .gb file, and
     - a de novo ATG-to-stop scan in all six frames (cloning's `find_orfs`,
       which already handles circular wrap-around).
   The two are reconciled, so each result says whether it is annotated, found
   only by the ORF scan, or both. That disagreement is the interesting part:
   an unannotated ORF is something not yet labelled, and an annotation whose
   ORF does not close cleanly is a frameshift or a wrong boundary.

2. **Match.** Each CDS is compared against every coding sequence found
   anywhere else in the DNA manager **at the amino acid level**, not the
   nucleotide level. That is the whole trick: a codon-optimised gBlock has a
   completely different nucleotide sequence but an identical protein, so it
   falls out of an exact AA comparison with no alignment and no fuzzy
   threshold to tune. Nucleotides are then used only to separate "the same
   clone" from "the same protein, different codons".

Deliberate limit: comparisons are position-for-position, so same-length
variants (point mutants, alanine scans) and clean truncations are classified,
while an internal indel that shifts every downstream residue is not. Catching
those needs a real alignment, which is a bigger job and a lot more false
positives on short CDSs.
"""

# Relations, ordered most to least specific. The UI groups by these.
RELATIONS = [
    "identical",        # same protein AND same DNA — the same sequence
    "codon_optimised",  # same protein, different DNA
    "alanine_scan",     # same length, every difference is a substitution TO Ala
    "alanine_revert",   # same length, every difference is FROM Ala
    "point_mutant",     # same length, a handful of substitutions
    "truncation",       # candidate is a clean prefix/suffix of the reference
    "extension",        # reference is a clean prefix/suffix of the candidate
    "fragment",         # candidate sits wholly inside the reference
]


def _lazy_cloning():
    """Imported lazily: features/cloning/router.py is heavy, and this module
    is also imported by tooling that has no need for it."""
    from features.cloning.router import find_orfs, _reverse_complement, _translate_seq
    return find_orfs, _reverse_complement, _translate_seq


def revcomp(seq):
    _, rc, _ = _lazy_cloning()
    return rc(seq)


# ── stage 1: collecting coding sequences ─────────────────────────────────────

def annotated_cds(path):
    """Every CDS feature in a .gb file, with its name, nucleotides and strand.

    Unlike the router's `_parse_gb_file`, which stops at the first CDS, this
    returns all of them — a plasmid routinely carries a marker, an origin and
    the insert, and the insert is rarely first.
    """
    out = []
    try:
        from Bio import SeqIO
    except ImportError:
        return out
    import os
    if not path or not os.path.isfile(path):
        return out
    try:
        records = list(SeqIO.parse(path, "genbank"))
    except Exception:
        return out
    if not records:
        return out
    rec = records[0]
    for feat in rec.features:
        if feat.type != "CDS":
            continue
        try:
            nt = str(feat.location.extract(rec.seq)).upper()
        except Exception:
            continue
        if len(nt) < 6:
            continue
        name = ""
        for key in ("gene", "label", "product", "note"):
            vals = feat.qualifiers.get(key)
            if vals:
                name = str(vals[0])
                break
        strand = -1 if getattr(feat.location, "strand", 1) == -1 else 1
        start, end, wraps = int(feat.location.start) + 1, int(feat.location.end), False
        # A join across the origin (…N and 1…) has min start 1 and max end N,
        # which describes the whole plasmid, not the CDS. Report it the way the
        # ORF scan does: start in the upper piece, end in the lower, start > end.
        parts = list(getattr(feat.location, "parts", []) or [])
        if len(parts) == 2:
            hi_part = next((q for q in parts if int(q.end) == len(rec.seq)), None)
            lo_part = next((q for q in parts if int(q.start) == 0), None)
            if hi_part is not None and lo_part is not None and hi_part is not lo_part:
                start, end, wraps = int(hi_part.start) + 1, int(lo_part.end), True
        out.append({
            "name": name or "unnamed CDS",
            "nt": nt,
            "strand": strand,
            "start": start,   # 1-based inclusive; > end when the CDS wraps the origin
            "end": end,
            "wraps": wraps,
        })
    return out


def translate_nt(nt):
    """Translate to the first stop; returns ('' , False) if nothing usable."""
    _, _, translate = _lazy_cloning()
    nt = (nt or "").upper()
    nt = nt[:len(nt) - len(nt) % 3]
    if not nt:
        return "", False
    prot = translate(nt)
    had_stop = "*" in prot
    # Everything up to the first stop. An internal stop means the annotation
    # is wrong or the frame is off; the caller is told via had_stop.
    prot = prot.split("*")[0]
    return prot, had_stop


def _overlaps(a0, a1, b0, b1):
    return max(0, min(a1, b1) - max(a0, b0))


def open_orfs(seq, min_aa):
    """ATG runs that reach the end of a LINEAR sequence without a stop.

    Golden Gate inserts routinely have no stop codon — the construct reads
    through into a vector-encoded affinity tag — so find_orfs, which needs
    a stop, misses the very thing the gBlock is for. Only used for linear
    records; on a circular one an open frame just wraps.
    """
    _, _, translate = _lazy_cloning()
    out = []
    seq = (seq or "").upper()
    for frame in range(3):
        i = frame
        while i < len(seq) - 2:
            if seq[i:i + 3] == "ATG":
                tail = seq[i:]
                tail = tail[:len(tail) - len(tail) % 3]
                prot = translate(tail)
                if "*" in prot:          # closes properly; find_orfs has it
                    break
                if len(prot) >= min_aa:
                    out.append({"protein": prot, "start": i, "end": len(seq),
                                "direction": 1, "open_end": True})
                break                     # first ATG in the frame only
            i += 3
    return out


def collect_cds(record, min_aa=50, include_unannotated=True, max_orfs=200,
                suppress_overlapping=True):
    """All coding sequences in one DNA record.

    `record` needs: kind, id, name, sequence, circular, gb_path.
    Returns a list of CDS dicts keyed for later matching.
    """
    find_orfs, rc, _ = _lazy_cloning()
    seq = (record.get("sequence") or "").upper()
    results = []
    seen = {}      # protein -> index in results, to merge the two sources

    def add(entry):
        prot = entry["protein"]
        if len(prot) < min_aa:
            return
        if prot in seen:
            # Same protein found by both routes: keep the annotation's name
            # and coordinates, but record that the ORF scan agrees.
            prior = results[seen[prot]]
            prior["sources"] = sorted(set(prior["sources"]) | set(entry["sources"]))
            if entry.get("name") and not prior.get("name"):
                prior["name"] = entry["name"]
            return
        seen[prot] = len(results)
        results.append(entry)

    # --- annotated CDS features
    for feat in annotated_cds(record.get("gb_path")):
        prot, had_stop = translate_nt(feat["nt"])
        if not prot:
            continue
        issues = []
        if len(feat["nt"]) % 3:
            issues.append("Length %d nt is not a multiple of 3." % len(feat["nt"]))
        if not had_stop:
            issues.append("No stop codon inside the annotated feature.")
        # An internal stop shows up as a translation shorter than the feature.
        if had_stop and len(prot) * 3 + 3 < len(feat["nt"]) - 2:
            issues.append("Internal stop codon — frame or boundary looks wrong.")
        add({
            "name": feat["name"],
            "protein": prot,
            "nt": feat["nt"],
            "strand": feat["strand"],
            "start": feat["start"],
            "end": feat["end"],
            "aa_len": len(prot),
            "sources": ["annotation"],
            "issues": issues,
        })

    # Spans of the CDSs the file already annotates. An ORF-scan hit lying
    # across one of these is almost always an artefact of reading the same
    # DNA in another frame or on the other strand, so it is dropped rather
    # than listed as a discovery.
    annotated_spans = [(r["start"] - 1, r["end"]) for r in results if r.get("start")]

    # --- de novo ATG -> stop scan
    if include_unannotated and seq:
        try:
            orfs = find_orfs(seq, min_length=max(min_aa * 3, 60),
                             circular=bool(record.get("circular")))
        except Exception:
            orfs = []
        for orf in orfs[:max_orfs]:
            strand = -1 if orf.get("direction") == -1 else 1
            start, end = orf.get("start"), orf.get("end")
            if start is None or end is None:
                continue
            # find_orfs maps reverse frames back with % len, so an ORF that
            # crosses position 1 of a circular sequence comes back with
            # start > end. That is a real ORF, not a bug, but it occupies two
            # disjoint spans on the top strand and cannot be stored as one
            # linear coding region.
            wraps = end <= start
            try:
                fwd = (seq[start:] + seq[:end]) if wraps else seq[start:end]
                nt = fwd if strand == 1 else rc(fwd)
            except Exception:
                nt = ""
            # Derive the protein from the rebuilt nt, not from find_orfs:
            # for an ORF crossing position 1 of a circular sequence the
            # returned protein can cover only the first chunk, so a tag
            # sitting past the origin (e.g. a C-terminal Strep-II) never
            # reaches decompose/find_tags even though the map, which draws
            # from nt, shows it. Re-translating keeps protein and nt in
            # agreement; fall back to the returned protein only if the nt
            # could not be rebuilt.
            prot = ""
            if nt:
                prot, _had_stop = translate_nt(nt)
            if not prot:
                prot = (orf.get("protein") or "").rstrip("*")
            if not prot:
                continue
            if suppress_overlapping and prot not in seen:
                if wraps:
                    segs = [(start, len(seq)), (0, end)]
                else:
                    segs = [(start, end)]
                span = max(1, sum(b - a for a, b in segs))
                hit = sum(_overlaps(a, b, a0, a1)
                          for a, b in segs for a0, a1 in annotated_spans)
                if hit >= 0.5 * span:
                    continue
            add({
                "name": "",
                "protein": prot,
                "nt": nt,
                "strand": strand,
                "start": (start or 0) + 1,
                "end": end,
                "aa_len": len(prot),
                "sources": ["orf_scan"],
                "wraps": wraps,
                "issues": [],
            })

    # Open reading frames that run off the end of a linear record.
    if include_unannotated and seq and not record.get("circular"):
        for orf in open_orfs(seq, min_aa):
            add({"name": "", "protein": orf["protein"],
                 "nt": seq[orf["start"]:orf["end"]], "strand": 1,
                 "start": orf["start"] + 1, "end": orf["end"],
                 "aa_len": len(orf["protein"]), "sources": ["open_orf"],
                 "wraps": False,
                 "issues": ["No stop codon — reads through to the end of the "
                            "record, which is normal for a Golden Gate insert "
                            "that continues into a vector-encoded tag."]})

    for i, r in enumerate(results):
        r["cds_index"] = i
        r["source_kind"] = record.get("kind")
        r["source_id"] = record.get("id")
        r["source_name"] = record.get("name") or ""
        r["source_project"] = record.get("project") or ""
        r["key"] = "%s:%s:%d" % (record.get("kind"), record.get("id"), i)
    return results


# ── stage 2: amino-acid-level classification ─────────────────────────────────

def classify(ref_protein, ref_nt, cand_protein, cand_nt, max_subs=25,
             min_fragment_aa=40, min_identity=70.0):
    """How a candidate protein relates to a reference protein.

    Returns (relation, substitutions, identity_percent) or (None, None, None)
    when the two are unrelated by these rules.

    Substitutions are 1-based [{position, from, to}].
    """
    if not ref_protein or not cand_protein:
        return None, None, None

    if ref_protein == cand_protein:
        # Same protein. Nucleotides decide whether it is the same sequence or
        # a re-coded version of it — this is the codon-optimisation case.
        same_dna = bool(ref_nt) and bool(cand_nt) and ref_nt.upper() == cand_nt.upper()
        return ("identical" if same_dna else "codon_optimised"), [], 100.0

    if len(ref_protein) == len(cand_protein):
        diffs = [{"position": i + 1, "from": a, "to": b}
                  for i, (a, b) in enumerate(zip(ref_protein, cand_protein)) if a != b]
        if not diffs or len(diffs) > max_subs:
            return None, None, None
        identity = round(100.0 * (len(ref_protein) - len(diffs)) / len(ref_protein), 2)
        if identity < min_identity:
            return None, None, None
        # Alanine scanning: every change is TO alanine. Checked before the
        # generic point-mutant case because it is the more specific claim.
        if all(d["to"] == "A" for d in diffs):
            return "alanine_scan", diffs, identity
        if all(d["from"] == "A" for d in diffs):
            return "alanine_revert", diffs, identity
        return "point_mutant", diffs, identity

    # Different lengths: only clean containment is classified. An internal
    # indel would shift every downstream residue and needs real alignment.
    short, long_ = sorted((cand_protein, ref_protein), key=len)
    if len(short) < min_fragment_aa:
        return None, None, None
    # For containment the "identity" is really coverage: how much of the
    # longer protein the shorter one accounts for. A short peptide sitting
    # inside a 900 aa ORF scores ~20% and means nothing, so the floor
    # matters more here than for substitution relations.
    identity = round(100.0 * len(short) / len(long_), 2)
    if identity < min_identity:
        return None, None, None
    if long_.startswith(short) or long_.endswith(short):
        rel = "truncation" if len(cand_protein) < len(ref_protein) else "extension"
        return rel, [], identity
    if short in long_:
        return "fragment", [], identity
    return None, None, None


# ── standard parts ───────────────────────────────────────────────────────────

_std_cache = {"mtime": None, "index": {}}


def standard_part_index():
    """Protein sequence -> name, for the CDSs in cloning's bundled feature
    library (AmpR, KanR, lacI, araC, EGFP, rop ...).

    Used only to NAME a recognised part. It is a short curated list and does
    not include, say, lacZ, so it is not reliable as the filter — occurrence
    count across the user's own records is. A fluorescent protein living in
    this same list is another reason not to filter on it.
    """
    import os, json
    try:
        from features.cloning.autoannotate import LIB_PATH
    except Exception:
        return {}
    try:
        m = os.path.getmtime(LIB_PATH)
    except OSError:
        return {}
    if _std_cache["mtime"] == m:
        return _std_cache["index"]
    index = {}
    try:
        with open(LIB_PATH, "r", encoding="utf-8") as fh:
            feats = json.load(fh).get("features", [])
    except Exception:
        feats = []
    for feat in feats:
        if (feat.get("type") or "") != "CDS":
            continue
        prot, _ = translate_nt(feat.get("seq") or "")
        if len(prot) >= 20:
            index[prot] = feat.get("name") or "standard part"
    _std_cache.update(mtime=m, index=index)
    return index


def _std_name(protein, index):
    """Exact hit, else a containment check — a library CDS may carry a few
    extra codons, or the user's copy may be tagged."""
    if protein in index:
        return index[protein]
    for seq, name in index.items():
        if len(protein) >= 20 and (protein in seq or seq in protein):
            shorter, longer = sorted((protein, seq), key=len)
            if len(shorter) >= 0.8 * len(longer):
                return name
    return ""


# ── grouping ─────────────────────────────────────────────────────────────────

def group_by_protein(entries, key_fn=None):
    """Collapse CDS entries that are the same protein into one.

    The same marker sitting in twenty plasmids was previously twenty rows,
    each with its own near-identical match list. One row with twenty
    occurrences is both shorter and more informative, because the occurrence
    count is itself the signal that it is backbone.
    """
    groups = {}
    order = []
    for e in entries:
        # The grouping key is normally the protein itself, but the scan
        # passes the POI core so a construct and its tagged sibling land in
        # ONE row. Without that, POI and POI+His6 are different strings and
        # show up as two near-identical listings.
        prot = (key_fn(e) if key_fn else e["protein"]) or e["protein"]
        g = groups.get(prot)
        if g is None:
            g = {
                "protein": e["protein"],
                "group_key": prot,
                "variants": [],
                "aa_len": e["aa_len"],
                "nt": e.get("nt") or "",
                "name": e.get("name") or "",
                "strand": e.get("strand", 1),
                "start": e.get("start"),
                "end": e.get("end"),
                "key": e["key"],
                "wraps": bool(e.get("wraps")),
                "sources": list(e.get("sources") or []),
                "issues": list(e.get("issues") or []),
                "occurrences": [],
                "record_keys": set(),
            }
            groups[prot] = g
            order.append(prot)
        if not g["name"] and e.get("name"):
            # Prefer a real annotation name over the first unnamed ORF.
            g["name"] = e["name"]
            g["key"], g["start"], g["end"] = e["key"], e.get("start"), e.get("end")
            g["strand"] = e.get("strand", 1)
            g["wraps"] = bool(e.get("wraps"))
        g["sources"] = sorted(set(g["sources"]) | set(e.get("sources") or []))
        for msg in (e.get("issues") or []):
            if msg not in g["issues"]:
                g["issues"].append(msg)
        g["record_keys"].add((e["source_kind"], e["source_id"]))
        # Keep each distinct full-length form, so a row can say "this POI
        # appears bare and with a C-terminal His6".
        if not any(v["protein"] == e["protein"] for v in g["variants"]):
            g["variants"].append({"protein": e["protein"], "aa_len": e["aa_len"],
                                  "name": e.get("name") or "",
                                  "start": e.get("start"), "end": e.get("end"),
                                  "strand": e.get("strand", 1),
                                  "source_kind": e["source_kind"], "source_id": e["source_id"],
                                  "key": e["key"]})
        # The shortest form is the cleanest representative: it is the one
        # carrying the fewest extra tags.
        if e["aa_len"] < g["aa_len"]:
            g["protein"], g["aa_len"] = e["protein"], e["aa_len"]
            g["nt"], g["strand"] = e.get("nt") or "", e.get("strand", 1)
            g["start"], g["end"], g["key"] = e.get("start"), e.get("end"), e["key"]
        g["occurrences"].append({
            "protein": e["protein"],
            "kind": e["source_kind"], "id": e["source_id"],
            "name": e["source_name"], "project": e["source_project"],
            "cds_name": e.get("name") or "", "start": e.get("start"),
            "end": e.get("end"), "strand": e.get("strand", 1),
        })
    out = []
    for prot in order:
        g = groups[prot]
        g["occurrence_count"] = len(g["record_keys"])
        out.append(g)
    return out


def match_cds(reference, catalogue, max_subs=25, max_matches=40, min_identity=70.0,
              ignore_tags=False):
    """Related coding sequences elsewhere in the library, grouped by protein.

    `reference` is a group from `group_by_protein`. Records the reference
    itself occupies are skipped, and candidates sharing a protein are merged
    into ONE match listing every record it sits in — otherwise a marker
    present in twenty plasmids produced twenty identical match rows.
    """
    ref_prot = reference["protein"]
    ref_nt = reference.get("nt") or ""
    own = reference.get("record_keys") or set()
    # With ignore_tags, a His-tagged construct and its untagged parent are
    # compared on their cores, so "same protein, now tagged" reads as
    # identical instead of unrelated. The nucleotide comparison is dropped
    # in that mode, since stripped cores no longer line up with the DNA.
    if ignore_tags:
        ref_prot = strip_tags(ref_prot) or ref_prot
        ref_nt = ""
    by_protein = {}
    for cand in catalogue:
        if (cand["source_kind"], cand["source_id"]) in own:
            continue
        cand_prot = cand["protein"]
        cand_nt = cand.get("nt") or ""
        if ignore_tags:
            cand_prot = strip_tags(cand_prot) or cand_prot
            cand_nt = ""
        rel, diffs, identity = classify(ref_prot, ref_nt, cand_prot,
                                        cand_nt, max_subs=max_subs,
                                        min_identity=min_identity)
        if not rel:
            continue
        g = by_protein.get(cand_prot)
        if g is None:
            g = {
                "relation": rel,
                "identity_percent": identity,
                "substitutions": diffs or [],
                "substitution_count": len(diffs or []),
                "aa_len": cand["aa_len"],
                "cds_name": cand.get("name") or "",
                "records": [],
                "_seen": set(),
            }
            by_protein[cand_prot] = g
        elif rel == "identical" and g["relation"] == "codon_optimised":
            # Same protein reached by two routes: prefer the stronger claim.
            g["relation"] = "identical"
        rk = (cand["source_kind"], cand["source_id"])
        if rk in g["_seen"]:
            continue
        g["_seen"].add(rk)
        g["records"].append({
            "kind": cand["source_kind"], "id": cand["source_id"],
            "name": cand["source_name"], "project": cand["source_project"],
            "cds_name": cand.get("name") or "", "key": cand["key"],
        })
    out = []
    for g in by_protein.values():
        g.pop("_seen", None)
        g["record_count"] = len(g["records"])
        g["name"] = g["records"][0]["name"] if g["records"] else ""
        out.append(g)
    order = {r: i for i, r in enumerate(RELATIONS)}
    out.sort(key=lambda m: (order.get(m["relation"], 99), m["substitution_count"],
                            -m["record_count"]))
    return out[:max_matches]


# ── Affinity / purification tags ─────────────────────────────────────────────
# Matching on protein means a tagged construct and its untagged parent are
# different sequences and will not match. Detecting the tags lets the scan
# strip them before comparing, so "same protein, now with a His tag" shows up
# as identical rather than as an unrelated sequence.
#
# Ordered longest-first so a greedy strip removes the specific tag before a
# shorter one that sits inside it.

TAGS = [
    ("His10",      "HHHHHHHHHH"),
    ("His8",       "HHHHHHHH"),
    ("His6",       "HHHHHH"),
    ("Strep-II",   "WSHPQFEK"),
    ("FLAG",       "DYKDDDDK"),
    ("Myc",        "EQKLISEEDL"),
    ("HA",         "YPYDVPDYA"),
    ("V5",         "GKPIPNPLLGLDST"),
    ("S-tag",      "KETAAAKFERQHMDS"),
    ("TEV site",   "ENLYFQ"),
    ("3C/PreSc.",  "LEVLFQGP"),
    ("Thrombin",   "LVPRGS"),
    ("Sortase",    "LPETGG"),
    ("Avi",        "GLNDIFEAQKIEWHE"),
]


def find_tags(protein):
    """Tags present in a protein, with 1-based position and which end.

    `terminus` is N when the tag sits in the first 10% of the chain, C when
    in the last 10%, otherwise internal — an internal "tag" is usually a
    coincidence in a long protein, so the caller can treat it differently.
    """
    out, n = [], len(protein or "")
    if not n:
        return out
    for name, motif in TAGS:
        start = protein.find(motif)
        while start != -1:
            frac = start / float(n)
            end = (start + len(motif)) / float(n)
            terminus = "N" if frac <= 0.12 else ("C" if end >= 0.88 else "internal")
            out.append({"name": name, "motif": motif, "position": start + 1,
                        "length": len(motif), "terminus": terminus})
            start = protein.find(motif, start + 1)
    # A His8 hit also matches His6; keep only the longest at each position.
    out.sort(key=lambda t: (t["position"], -t["length"]))
    kept, covered = [], set()
    for t in out:
        span = set(range(t["position"], t["position"] + t["length"]))
        if span & covered:
            continue
        covered |= span
        kept.append(t)
    return kept


def strip_tags(protein, tags=None):
    """Remove detected tags and the short linkers that flank them.

    Only N- and C-terminal tags are stripped; an internal match is far more
    likely to be coincidence than a real tag, and cutting it out would
    silently join two unrelated halves.
    """
    if not protein:
        return protein
    tags = tags if tags is not None else find_tags(protein)
    keep = [True] * len(protein)
    for t in tags:
        if t["terminus"] == "internal":
            continue
        for i in range(t["position"] - 1, t["position"] - 1 + t["length"]):
            if 0 <= i < len(keep):
                keep[i] = False
    out = "".join(c for c, k in zip(protein, keep) if k)
    # Trim a leading Met left stranded by an N-terminal tag, and the short
    # GS/SG linkers that almost always flank one.
    out = out.strip("GS")
    return out


# ── sub-regions of a CDS ─────────────────────────────────────────────────────
# A CDS is a construct, not a protein: Strep-MBP-TEV-POI translates as one
# chain, but only one stretch of it is usually wanted on its own. The UI
# shows a single segment on the map and creates a library protein from that
# segment, so a segment needs its own nucleotides and its own forward
# genomic coordinates.

def nt_for_aa(nt, aa_start, aa_end):
    """Nucleotides for residues aa_start..aa_end (1-based inclusive) of a
    coding sequence in frame. Returns "" when the range is unusable."""
    nt = (nt or "").upper()
    if not aa_start or not aa_end or aa_end < aa_start:
        return ""
    lo, hi = (aa_start - 1) * 3, aa_end * 3
    if lo < 0 or hi > len(nt) or hi - lo < 3:
        return ""
    return nt[lo:hi]


def genomic_span_for_aa(cds_start, cds_end, strand, aa_start, aa_end, wraps=False):
    """Forward 1-based inclusive genomic span for residues aa_start..aa_end
    of a CDS occupying cds_start..cds_end, or (None, None) when there is no
    single linear span (origin-spanning ORF, missing coordinates). For a
    minus-strand CDS residue 1 sits at the high-coordinate end."""
    if wraps or not cds_start or not cds_end or not aa_start or not aa_end:
        return None, None
    if aa_end < aa_start:
        return None, None
    if int(strand or 1) == -1:
        span = (cds_end - (aa_end - 1) * 3 - 2, cds_end - (aa_start - 1) * 3)
    else:
        span = (cds_start + (aa_start - 1) * 3, cds_start + aa_end * 3 - 1)
    if span[0] < cds_start or span[1] > cds_end or span[0] > span[1]:
        return None, None
    return span


def genomic_span_circular(cds_start, cds_end, strand, aa_start, aa_end, seq_len):
    """Forward 1-based inclusive span for residues aa_start..aa_end of a CDS,
    on a CIRCULAR sequence of length seq_len.

    A CDS that crosses position 1 is described by cds_start > cds_end
    (e.g. 2851..17 on a 3000 bp plasmid). The result may also wrap, in
    which case start > end. Works unchanged for ordinary linear spans, so
    it can replace genomic_span_for_aa everywhere.

    Reading order is what matters: a plus-strand CDS reads upward from
    cds_start; a minus-strand one reads DOWNWARD from cds_end. Position of
    nucleotide k (0-based, in reading order) is therefore
        plus : ((cds_start - 1 + k) mod L) + 1
        minus: ((cds_end   - 1 - k) mod L) + 1
    """
    try:
        cds_start, cds_end = int(cds_start), int(cds_end)
        aa_start, aa_end, L = int(aa_start), int(aa_end), int(seq_len)
    except (TypeError, ValueError):
        return None, None
    if not L or aa_start < 1 or aa_end < aa_start:
        return None, None
    total = (cds_end - cds_start + 1) if cds_end >= cds_start else (L - cds_start + 1 + cds_end)
    lo, hi = (aa_start - 1) * 3, aa_end * 3 - 1
    if hi >= total:
        return None, None
    if int(strand or 1) == -1:
        pos = lambda k: ((cds_end - 1 - k) % L) + 1
        return pos(hi), pos(lo)
    pos = lambda k: ((cds_start - 1 + k) % L) + 1
    return pos(lo), pos(hi)
