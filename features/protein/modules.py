"""Fusion modules: the parts a construct is built from, and how to split one.

A real construct is rarely one protein. It is something like
Strep-MBP-TEV-POI or His6-SUMO-POI, and the useful questions are about the
pieces: which is the protein of interest, what is carrying it, where does
the protease cut, and does the tag interfere once it is on.

So a protein here is decomposed into an ordered list of MODULES plus the
leftover, which is the protein of interest (POI). Matching, folding and
naming can then work on whichever part is actually meant.

Two kinds of module, because they need different matching:

  short motifs  (His6, Strep-II, FLAG, TEV site, linkers)
      Exact substring. These are 6-15 residues; an identity threshold on
      something that short matches noise.

  carriers      (MBP, SUMO, GST, Trx, NusA ...)
      Full domains of 100-400 residues, matched by windowed identity.

**The carriers are NOT seeded.** Writing out a 370-residue MBP from memory
and being subtly wrong would mis-split every construct that uses it, and the
error would look like a real result. They are added by pasting the sequence
once, from whatever vector map the user actually uses, and are then
recognised everywhere.
"""

import re
from core.database import register_table, get_db, ensure_column

register_table("protein_modules", """CREATE TABLE IF NOT EXISTS protein_modules (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'tag',
    sequence TEXT NOT NULL DEFAULT '',
    match_mode TEXT NOT NULL DEFAULT 'exact',
    min_identity REAL NOT NULL DEFAULT 90.0,
    foldable INTEGER NOT NULL DEFAULT 0,
    aliases TEXT NOT NULL DEFAULT '',
    builtin INTEGER NOT NULL DEFAULT 0,
    notes TEXT NOT NULL DEFAULT '',
    created TEXT NOT NULL DEFAULT '')""")

# "vector" parts (lacZ, resistance markers, ...) are claimed like any other
# module but are never offered as a protein of interest. A "carrier" (MBP,
# SUMO) is different: it is usually a fusion partner, but it is a real
# protein and is offered as a POI in its own right.
CATEGORIES = ("tag", "carrier", "protease", "linker", "vector")

# Initiator methionine. Met aminopeptidase removes it when the NEXT residue is
# small (Gly, Ala, Ser, Thr, Cys, Pro, Val: the standard E. coli rule), which is
# most proteins. So the mature WT does not start with the Met of its start
# codon. One constant, so a different rule is a one-line change.
NME_SMALL = "AGSTCPV"


def drop_initiator_met(protein):
    """The protein as it is after Met aminopeptidase: leading Met removed when
    the next residue is small, otherwise unchanged."""
    p = protein or ""
    return p[1:] if len(p) > 2 and p[0] == "M" and p[1] in NME_SMALL else p


def met_key(protein):
    """A comparison key that ignores a leading Met, so the same protein
    matches whether or not its initiator Met was kept (at the start of a CDS)
    or absent (after a tag or protease site). Compare with this, never with
    the raw sequence."""
    p = protein or ""
    return p[1:] if p[:1] == "M" and len(p) > 1 else p


# Cloning scars: residues left in front of an affinity tag by the assembly
# method. Not protein, so trimmed from the POI and annotated on the map.
# One constant so a lab-specific scar is a one-line change.
SCARS = ("RS",)

# Linkers trimmed from a POI end ONLY where a recognised module abuts it,
# shortest first. "...KNG" + "GS" also ends in "GGS", so a longest-first or
# greedy G/S scan deletes the POI's own terminal glycine. Under-trimming
# leaves a linker residue (cosmetic); over-trimming deletes real sequence.
LINKER_MOTIFS = ("GS", "SG")

# Seeded modules. Every sequence here is a short, published motif that can
# be written down exactly. `foldable` says whether the piece is worth
# folding on its own — a 6-residue His tag is not a structure.
# Other names the same thing goes by, so an annotation reading
# "MBP (MalE native, StrepII fused)" is understood even when the module is
# only known by one of them.
ALIASES = {
    "His6": "6xHis, hexahistidine, His-tag, HisTag, 6His, polyhistidine",
    "His8": "8xHis, octahistidine, 8His",
    "His10": "10xHis, 10His, decahistidine",
    "Strep-II": "StrepII, Strep2, Strep tag, StrepTag, Strep-tag II, WSHPQFEK",
    "FLAG": "FLAG-tag, DYKDDDDK, 3xFLAG",
    "Myc": "c-Myc, myc-tag",
    "HA": "HA-tag, haemagglutinin, hemagglutinin",
    "V5": "V5-tag",
    "S-tag": "S tag",
    "Avi": "AviTag, BirA site",
    "Sortase": "SrtA, sortase A, LPETG",
}

# Carriers we know the NAME of but deliberately not the sequence. Having
# them here means an annotation that mentions one is understood and the
# user is told what to paste, rather than the mention passing silently.
# Names of vector parts that are never a POI. lacZ is not in cloning's
# bundled feature library, so it has to be pasted once like a carrier.
VECTOR_NAMES = {
    "lacZ": "lacZalpha, lacZ-alpha, beta-galactosidase, LacZ",
    "AmpR": "bla, ampicillin, carbenicillin",
    "KanR": "aph, kanamycin, neomycin, NeoR",
    "CmR": "chloramphenicol, cat",
    "TetR": "tetracycline, tet",
    "lacI": "lac repressor",
    "araC": "arabinose regulator",
    "ccdB": "suicide cassette",
    "sacB": "levansucrase",
}

KNOWN_CARRIER_NAMES = {
    "MBP": "MalE, maltose binding protein, maltose-binding",
    "SUMO": "Smt3, SUMO tag, His-SUMO",
    "GST": "glutathione S-transferase, GST-tag",
    "Trx": "thioredoxin, TrxA",
    "NusA": "NusA tag",
    "GFP": "eGFP, sfGFP, superfolder GFP",
    "Halo": "HaloTag",
    "SNAP": "SNAP-tag",
}

BUILTIN = [
    # name, category, sequence, foldable, notes
    ("His10",      "tag",      "HHHHHHHHHH", 0, "Decahistidine"),
    ("His8",       "tag",      "HHHHHHHH",   0, "Octahistidine"),
    ("His6",       "tag",      "HHHHHH",     0, "Hexahistidine"),
    ("Strep-II",   "tag",      "WSHPQFEK",   0, "Strep-Tactin binding"),
    ("FLAG",       "tag",      "DYKDDDDK",   0, ""),
    ("Myc",        "tag",      "EQKLISEEDL", 0, ""),
    ("HA",         "tag",      "YPYDVPDYA",  0, ""),
    ("V5",         "tag",      "GKPIPNPLLGLDST", 0, ""),
    ("S-tag",      "tag",      "KETAAAKFERQHMDS", 0, ""),
    ("Avi",        "tag",      "GLNDIFEAQKIEWHE", 0, "BirA biotinylation"),
    ("TEV site",   "protease", "ENLYFQ",     0, "Cuts after Q; ENLYFQ/G or /S"),
    ("3C/PreScission", "protease", "LEVLFQGP", 0, "Cuts between Q and G"),
    ("Thrombin",   "protease", "LVPRGS",     0, "Cuts between R and G"),
    ("Enterokinase", "protease", "DDDDK",     0, "Cuts after K"),
    ("Sortase",    "protease", "LPETGG",     0, ""),
    ("GS linker",  "linker",   "GGGGS",      0, "Repeat unit"),
    ("GSG linker", "linker",   "GSGSGS",     0, ""),
]


def seed_vector_components(conn, now=""):
    """Seed never-POI vector parts that cloning's bundled library has real
    sequences for (AmpR, KanR, TetR, lacI, araC ...). Reporters like EGFP are
    deliberately skipped: what you are expressing is often the reporter."""
    import json as _json
    try:
        from features.cloning.autoannotate import LIB_PATH
        from features.protein.cds_scan import translate_nt
        with open(LIB_PATH, "r", encoding="utf-8") as fh:
            feats = _json.load(fh).get("features", [])
    except Exception:
        return
    have = {r[0] for r in conn.execute(
        "SELECT name FROM protein_modules WHERE category='vector'").fetchall()}
    for feat in feats:
        if (feat.get("type") or "") != "CDS":
            continue
        name = (feat.get("name") or "").split(" (")[0].strip()
        if not name or name in have or name.upper().startswith(("EGFP", "GFP", "MCHERRY")):
            continue
        prot, _ = translate_nt(feat.get("seq") or "")
        if len(prot) < 40:
            continue
        conn.execute(
            "INSERT INTO protein_modules (name, category, sequence, match_mode, "
            "min_identity, foldable, builtin, aliases, notes, created) "
            "VALUES (?,?,?,?,?,?,1,?,?,?)",
            (name, "vector", prot, "identity", 85.0, 0,
             VECTOR_NAMES.get(name, ""), "Vector part, never the POI", now))
        have.add(name)


def seed_builtins(conn, now=""):
    """Insert the built-in modules once. Never overwrites a user's edits."""
    # A table created by an earlier version lacks columns added since. Add
    # them first: the vector seeding below writes `aliases`, and a missing
    # column there failed EVERY scan with a 500.
    ensure_column(conn, "protein_modules", "aliases", "TEXT NOT NULL DEFAULT ''")
    have = {r[0] for r in conn.execute(
        "SELECT name FROM protein_modules WHERE builtin=1").fetchall()}
    for name, cat, seq, foldable, notes in BUILTIN:
        if name in have:
            continue
        conn.execute(
            "INSERT INTO protein_modules (name, category, sequence, match_mode, "
            "min_identity, foldable, builtin, aliases, notes, created) "
            "VALUES (?,?,?,?,?,?,1,?,?,?)",
            (name, cat, seq, "exact", 100.0, int(foldable),
             ALIASES.get(name, ""), notes, now))
    # Seeding optional vector parts must never be able to break a scan.
    try:
        seed_vector_components(conn, now)
    except Exception:
        pass


def load_modules(conn):
    rows = conn.execute("SELECT * FROM protein_modules ORDER BY LENGTH(sequence) DESC").fetchall()
    return [dict(r) for r in rows]


# ── matching ─────────────────────────────────────────────────────────────────

def _identity(a, b):
    if len(a) != len(b) or not a:
        return 0.0
    same = sum(1 for x, y in zip(a, b) if x == y)
    return 100.0 * same / len(a)


def _find_occurrences(protein, mod):
    """Every place a module appears, as (start, end) 0-based half-open."""
    seq = (mod.get("sequence") or "").upper()
    if not seq or len(seq) > len(protein):
        return []
    out = []
    if (mod.get("match_mode") or "exact") == "exact":
        i = protein.find(seq)
        while i != -1:
            out.append((i, i + len(seq)))
            i = protein.find(seq, i + 1)
        return out
    # Windowed identity, for carriers. Ungapped on purpose: a gapped
    # alignment would need a real aligner, and a carrier domain in a
    # fusion is normally the vector's copy, so it is either the same or
    # a handful of point differences.
    thresh = float(mod.get("min_identity") or 90.0)
    n, m = len(protein), len(seq)
    best = None
    for i in range(0, n - m + 1):
        ident = _identity(seq, protein[i:i + m])
        if ident >= thresh and (best is None or ident > best[2]):
            best = (i, i + m, ident)
    return [(best[0], best[1])] if best else []


def decompose(protein, modules, min_core=20):
    """Split a protein into recognised modules plus the leftover core.

    Returns {"modules": [...], "core": str, "core_start": int,
             "core_end": int, "architecture": str, "segments": [...]}

    `segments` is every stretch no module claimed (at least `min_core`
    residues), in order, with 1-based inclusive aa coordinates. The core
    is the longest segment — the default POI for grouping and matching,
    because that is what a construct and its tagged sibling share — but
    the POI is not always the longest piece: in a carrier–protease–POI
    construct the real POI sits *after* the TEV/3C site and can be much
    shorter than the carrier. So every segment is returned, flagged with
    `downstream_of_protease` and `preceded_by`, and the caller can show
    and add each one on its own instead of guessing which one is meant.

    A trailing "RS" directly in front of an affinity tag is a cloning
    scar, not protein: it is trimmed from the segment (so the core is the
    100-aa protein, not the 102-aa scarred form) and recorded on the
    segment as `scar` / `scar_len` / `raw_end` / `next_module` /
    `next_module_len`, so the UI can still show the scarred and tagged
    forms.

    Overlaps are resolved longest-first, which is why `load_modules`
    orders by length: His8 wins over His6 at the same position, and a
    carrier wins over a linker that happens to sit inside it.
    """
    protein = (protein or "").upper()
    if not protein:
        return {"modules": [], "core": "", "core_start": 0, "core_end": 0,
                "architecture": "", "segments": []}

    hits = []
    for mod in modules:
        for (s, e) in _find_occurrences(protein, mod):
            hits.append({"start": s, "end": e, "name": mod["name"],
                         "protein": protein[s:e],
                         "category": mod.get("category") or "tag",
                         "foldable": bool(mod.get("foldable")),
                         "module_id": mod.get("id"),
                         "length": e - s})
    hits.sort(key=lambda h: (-(h["length"]), h["start"]))
    taken, kept = set(), []
    for h in hits:
        span = set(range(h["start"], h["end"]))
        if span & taken:
            continue
        taken |= span
        kept.append(h)
    kept.sort(key=lambda h: h["start"])

    # The core is the longest stretch no module claimed. A fusion can leave
    # several gaps (linkers between modules); the biggest is the default
    # POI, but all of them are kept as segments (see above).
    gaps, pos = [], 0
    for h in kept:
        if h["start"] > pos:
            gaps.append((pos, h["start"]))
        pos = h["end"]
    if pos < len(protein):
        gaps.append((pos, len(protein)))
    gaps = [g for g in gaps if (g[1] - g[0]) >= min_core]
    # Cloning scars: a trailing "RS" left by the assembly method, sitting
    # directly in front of an affinity tag. Hard-coded on purpose — it is
    # the scar this lab's constructs carry, and the protein of interest is
    # the stretch BEFORE it (100 aa, not 102). Trim it from the segment so
    # the core, the map and "Add to library" all use the clean protein;
    # the segment keeps scar / raw_end / next_module so the UI can still
    # show the scarred and tagged forms. Only in front of a tag module: an
    # "RS" before a protease site, or at the very end of the chain, is
    # sequence, not a scar.
    hit_by_start = {h["start"]: h for h in kept}
    scar_info = {}
    for gi, (s, e) in enumerate(gaps):
        nxt = hit_by_start.get(e)
        if not (nxt and nxt.get("category") == "tag"):
            continue
        for sc in SCARS:
            if e - s - len(sc) >= min_core and protein[e - len(sc):e] == sc:
                scar_info[gi] = {"scar": sc, "scar_len": len(sc), "raw_end": e,
                                 "next_module": nxt["name"],
                                 "next_module_len": nxt["end"] - nxt["start"]}
                gaps[gi] = (s, e - len(sc))
                break
    # The initiator Met of the CDS is not part of the mature protein when the
    # next residue is small. Only a stretch that begins at residue 1 can have
    # one; a POI after a tag or protease site never does.
    nme_idx = -1
    for gi, (gs0, ge0) in enumerate(gaps):
        if (gs0 == 0 and protein[:1] == "M" and len(protein) > 1 and protein[1] in NME_SMALL
                and ge0 - 1 >= min_core):
            gaps[gi] = (1, ge0)
            nme_idx = gi
        break
    core_idx = (max(range(len(gaps)), key=lambda i: gaps[i][1] - gaps[i][0])
                if gaps else -1)
    core_start, core_end = gaps[core_idx] if core_idx >= 0 else (0, 0)
    # Trim ONE linker motif, and only where a recognised module abuts that
    # end (see LINKER_MOTIFS for why it is not a greedy G/S run).
    if core_end > core_start:
        a, b = core_start, core_end
        if any(h["end"] == a for h in kept):
            for lk in LINKER_MOTIFS:
                if protein[a:a + len(lk)] == lk and (b - a - len(lk)) >= min_core:
                    a += len(lk)
                    break
        if any(h["start"] == b for h in kept) or any(
                sc_i.get("raw_end") == b + sc_i.get("scar_len", 0) for sc_i in scar_info.values()):
            for lk in LINKER_MOTIFS:
                if protein[b - len(lk):b] == lk and (b - a - len(lk)) >= min_core:
                    b -= len(lk)
                    break
        if (b - a) >= min_core:
            core_start, core_end = a, b
            if core_idx >= 0:
                gaps[core_idx] = (core_start, core_end)
    core = protein[core_start:core_end]

    segments = []
    for idx, (s, e) in enumerate(gaps):
        preceded_by = ""
        for h in kept:
            if h["end"] <= s:
                preceded_by = h["name"]
        info = scar_info.get(idx, {})
        segments.append({
            "start": s + 1, "end": e, "length": e - s,
            "protein": protein[s:e],
            "is_core": idx == core_idx,
            "downstream_of_protease": any(
                h.get("category") == "protease" and h["end"] <= s for h in kept),
            "preceded_by": preceded_by,
            "scar": info.get("scar", ""),
            "scar_len": info.get("scar_len", 0),
            "met_removed": idx == nme_idx,
            "raw_end": info.get("raw_end", e),
            "next_module": info.get("next_module", ""),
            "next_module_len": info.get("next_module_len", 0),
        })

    parts = []
    for h in kept:
        parts.append((h["start"], h["name"]))
    for seg in segments:
        parts.append((seg["start"] - 1,
                      "POI(%d aa)" % seg["length"] if seg["is_core"]
                      else "%d aa" % seg["length"]))
        if seg.get("scar"):
            # The scar sits between the trimmed segment and the tag.
            parts.append((seg["end"], "RS scar"))
    parts.sort()
    architecture = " - ".join(p[1] for p in parts)

    for h in kept:
        h["terminus"] = ("N" if h["end"] <= core_start else
                         ("C" if h["start"] >= core_end else "internal")) if core else "unknown"
    return {"modules": kept, "core": core, "core_start": core_start + 1,
            "core_end": core_end, "architecture": architecture,
            "segments": segments}


def core_of(protein, modules, min_core=20):
    """Just the POI, for matching one construct against another."""
    d = decompose(protein, modules, min_core=min_core)
    return d["core"] or protein


def suggest_name(record, cds_name, architecture_core_len=None):
    """A human name for a CDS, preferring the record's own 'use' note.

    Lab identifiers (pMR311, gMR24) are what the record is called; the
    'use' field is usually what the thing actually is, which is the better
    protein name.
    """
    for key in ("use", "description", "notes"):
        val = (record.get(key) or "").strip()
        if not val:
            continue
        # First clause only: these fields often run to a sentence. Break at
        # a full stop, semicolon, ", " or " (" (not a bare "(", which would
        # cut "Fe(III)" in half) and at a spaced dash.
        first = re.split(r"[.;\n]|,\s|\s\(|\s+[-\u2013\u2014]\s+", val)[0].strip()
        if len(first) > 60:       # still long: cut at a word boundary
            first = first[:60].rsplit(" ", 1)[0].strip()
        if 2 < len(first) <= 60:
            return first
    return (cds_name or "").strip() or (record.get("name") or "")


# ── recognising modules from annotation TEXT ─────────────────────────────────
# Sequence matching only works once a module's sequence is in the library.
# A .gb feature labelled "MBP (MalE native, StrepII fused)" already names
# its parts, and that text is worth reading: it tells us what the construct
# is even when we cannot split it yet.

def _norm(token):
    return re.sub(r"[^a-z0-9]", "", (token or "").lower())


def _name_keys(mod):
    """Every normalised name a module answers to."""
    keys = {_norm(mod.get("name"))}
    for alt in (mod.get("aliases") or "").split(","):
        k = _norm(alt)
        if k:
            keys.add(k)
    return {k for k in keys if len(k) >= 2}


def mentions_in_name(label, modules):
    """Modules named in an annotation label, plus carriers we know by name
    but have no sequence for.

    Returns {"matched": [...], "missing_sequence": [...], "tokens": [...]}
    `missing_sequence` is the useful one: the annotation says MBP, we know
    what MBP is, but nothing can be split until its sequence is pasted in.
    """
    text = label or ""
    # Split on anything that is not a letter or digit, keeping things like
    # "StrepII" and "6xHis" whole.
    tokens = [t for t in re.split(r"[^A-Za-z0-9]+", text) if t]
    norm_tokens = {_norm(t) for t in tokens if len(t) >= 2}
    # Also try adjacent pairs, so "maltose binding" and "TEV site" match.
    for i in range(len(tokens) - 1):
        norm_tokens.add(_norm(tokens[i] + tokens[i + 1]))

    matched, seen = [], set()
    for mod in modules:
        if not _name_keys(mod) & norm_tokens:
            continue
        if mod["name"] in seen:
            continue
        seen.add(mod["name"])
        matched.append({"name": mod["name"], "category": mod.get("category"),
                        "module_id": mod.get("id"),
                        "has_sequence": bool((mod.get("sequence") or "").strip())})

    missing = []
    for name, alts in list(KNOWN_CARRIER_NAMES.items()) + [("lacZ", VECTOR_NAMES["lacZ"])]:
        if name in seen:
            continue
        keys = {_norm(name)} | {_norm(a) for a in alts.split(",")}
        if keys & norm_tokens:
            missing.append(name)

    return {"matched": matched, "missing_sequence": missing, "tokens": tokens}


_NAME_FILLER = {"with", "and", "tag", "tagged", "fused", "fusion", "construct", "plus", "w", "no"}


def suggest_poi_name(records, cds_name, modules):
    """A name for the PROTEIN, not for any one record that carries it.

    A record's "use" note often describes the construct ("SmaO with His
    tag"), but the protein is the same across SmaO-His and SmaO-Strep. So:
    take the words the records' notes share, then drop trailing words that
    are tag/module names (read from the module library, not hard-coded) or
    connectors, leaving "SmaO".
    """
    tag_words = set(_NAME_FILLER)
    for m in modules or []:
        for key in [m.get("name") or ""] + (m.get("aliases") or "").split(","):
            for w in re.split(r"[^A-Za-z0-9]+", key):
                if len(w) >= 2:
                    tag_words.add(w.lower())
    tag_words |= {"his", "strep", "flag", "his6", "6xhis", "histag"}

    firsts = []
    for r in records or []:
        base = suggest_name(r, "")
        if base:
            firsts.append(base.split())
    words = []
    if firsts:
        words = firsts[0]
        for other in firsts[1:]:
            n = 0
            while n < len(words) and n < len(other) and words[n].lower() == other[n].lower():
                n += 1
            words = words[:n]
    while words and (words[-1].lower().strip("-+,()") in tag_words or not words[-1].strip("-+,()")):
        words = words[:-1]
    name = " ".join(words).strip(" -+,")
    if len(name) >= 2:
        return name
    # No shared opening ("SmaO with His tag" / "bare SmaO"): fall back to the
    # words EVERY note contains, in the first note's order, minus tag words.
    if len(firsts) > 1:
        shared = [w for w in firsts[0]
                  if all(w.lower() in [x.lower() for x in other] for other in firsts[1:])]
        shared = [w for w in shared if w.lower().strip("-+,()") not in tag_words]
        name = " ".join(shared).strip(" -+,")
        if len(name) >= 2:
            return name
    return suggest_name((records or [{}])[0], cds_name)


def clean_name(text, modules):
    """Tidy a free-text label into a protein-name candidate: drop a leading
    "Product:"-style prefix and trailing tag words / connectors
    ("SmaO with His tag" -> "SmaO")."""
    text = re.sub(r"^\s*[A-Za-z ]{2,20}:\s*", "", text or "").strip()
    tag_words = set(_NAME_FILLER) | {"his", "strep", "flag", "his6", "6xhis", "histag"}
    for m in modules or []:
        for key in [m.get("name") or ""] + (m.get("aliases") or "").split(","):
            for w in re.split(r"[^A-Za-z0-9]+", key):
                if len(w) >= 2:
                    tag_words.add(w.lower())
    words = text.split()
    while words and (words[-1].lower().strip("-+,()") in tag_words or not words[-1].strip("-+,()")):
        words = words[:-1]
    return " ".join(words).strip(" -+,")


def name_options(records, occurrences, common, modules, limit=8, priority=None,
                 common_source="shared by the records"):
    """Every plausible name for a protein, with where it came from, best
    first: the shared name, the map annotation labels, each record's "use"
    note (raw and tag-stripped), then the lab identifiers as a last resort.
    """
    out, seen = [], set()

    def add(text, source):
        text = (text or "").strip()
        if not (2 <= len(text) <= 80) or text.lower() in seen:
            return
        seen.add(text.lower())
        out.append({"name": text, "source": source})

    add(common, common_source)
    # gBlock notes first: they describe the PROTEIN, where a plasmid's note
    # usually describes the construct ("SmaO with His tag").
    for r in priority or []:
        who = r.get("name") or ""
        use = (r.get("use") or "").strip()
        first = suggest_name({"use": use}, "") if use else ""
        if first:
            add(clean_name(first, modules), "gBlock use \u00b7 %s" % who)
            add(first, "gBlock use \u00b7 %s" % who)
    for o in occurrences or []:
        lab = (o.get("cds_name") or "").strip()
        if lab:
            add(clean_name(lab, modules), "map annotation \u00b7 %s" % (o.get("name") or ""))
    for r in records or []:
        who = r.get("name") or ""
        for key in ("use", "description", "notes"):
            first = suggest_name({key: r.get(key)}, "")
            if first and first != who:
                add(clean_name(first, modules), "%s \u00b7 %s" % (key, who))
                add(first, "%s \u00b7 %s" % (key, who))
                break
    for o in occurrences or []:
        add(o.get("name"), "record name")
    return out[:limit]
