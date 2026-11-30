"""Auto-annotation for the Cloning view.

* a feature library = bundled common features (feature_library.json, built from public NCBI
  records) + features learned from the user's own annotated .gb files + the short exact motifs
  that the Scan tab already knows about;
* fuzzy matching of every library feature on both strands, including across the origin of
  circular sequences (k-mer seeding, then ungapped / local-alignment verification);
* CDS sanity checks (frame, start, internal stops) that are also used on the suggestions.

Coordinates are 0-based half-open, like the rest of the Cloning feature. A feature that spans the
origin of a circular sequence is returned with `parts` (in transcript order, each part on the
feature's own strand) and start > end.
"""
import glob
import hashlib
import json
import os
import time
from collections import Counter
from typing import Dict, List, Optional

BASE = os.path.dirname(os.path.abspath(__file__))
LIB_PATH = os.path.join(BASE, "feature_library.json")

K = 12                    # seed length
FUZZY_MIN = 40            # shorter features are matched exactly only
MAX_SEQ = 300_000
START_CODONS = ("ATG",)
ALT_STARTS = ("GTG", "TTG", "CTG")
SOURCE_RANK = {"mine": 2, "bundled": 1, "motif": 0}

_TT = str.maketrans("ACGTNacgtn", "TGCANtgcan")


def revcomp(s: str) -> str:
    return s.translate(_TT)[::-1]


def clean_seq(s: str) -> str:
    s = "".join(c for c in (s or "").upper() if c.isalpha())
    return "".join(c if c in "ACGT" else "N" for c in s)


# --------------------------------------------------------------------------- #
#  Library
# --------------------------------------------------------------------------- #
_bundled_cache = {"mtime": None, "items": []}


def load_bundled() -> List[dict]:
    try:
        m = os.path.getmtime(LIB_PATH)
    except OSError:
        return []
    if _bundled_cache["mtime"] != m:
        with open(LIB_PATH, "r", encoding="utf-8") as f:
            items = json.load(f).get("features", [])
        for it in items:
            it["seq"] = clean_seq(it["seq"])
            it.setdefault("source", "bundled")
        _bundled_cache.update(mtime=m, items=items)
    return _bundled_cache["items"]


_EXCLUDE_TYPES = {"source", "primer_bind", "gene", "mRNA", "exon", "intron", "assembly_gap",
                  "gap", "variation", "operon", "STS", "misc_difference", "conflict"}
_mine_cache = {"key": None, "items": []}


def _feature_name(feat) -> str:
    q = feat.qualifiers
    for k in ("label", "gene", "product", "note"):
        v = (q.get(k) or [None])[0]
        if v:
            return str(v).strip()
    return ""


def harvest_user_library(gb_dir: str, type_colors: Optional[dict] = None,
                         exclude_origin: Optional[str] = None) -> List[dict]:
    """Learn features from the user's own annotated .gb files. Entries are merged by sequence:
    the most common label becomes the name, the others are kept as aliases."""
    try:
        files = sorted(glob.glob(os.path.join(gb_dir, "*.gb")))
    except Exception:
        return []
    key = (tuple((os.path.basename(f), os.stat(f).st_mtime_ns, os.stat(f).st_size) for f in files),)
    if _mine_cache["key"] != key:
        _mine_cache.update(key=key, items=_harvest_files(files, type_colors or {}))
    items = _mine_cache["items"]
    if exclude_origin:
        out = []
        for it in items:
            srcs = [s for s in it["origins"] if s != exclude_origin]
            if srcs:
                it = dict(it, origins=srcs, count=len(srcs))
                out.append(it)
        return out
    return items


def _harvest_files(files: List[str], type_colors: dict) -> List[dict]:
    from Bio import SeqIO
    by_seq: Dict[str, dict] = {}
    for fp in files:
        stem = os.path.splitext(os.path.basename(fp))[0]
        try:
            rec = next(iter(SeqIO.parse(fp, "genbank")), None)
        except Exception:
            continue
        if rec is None:
            continue
        L = len(rec.seq)
        for feat in rec.features:
            if feat.type in _EXCLUDE_TYPES:
                continue
            name = _feature_name(feat)
            try:
                n = len(feat.location)
            except Exception:
                continue
            if not name or name == feat.type or len(name) > 60 or n < 18 or n > 8000 or n > 0.9 * L:
                continue
            try:
                seq = clean_seq(str(feat.extract(rec.seq)))
            except Exception:
                continue
            if seq.count("N") > 0.02 * len(seq):
                continue
            h = hashlib.sha1(seq.encode()).hexdigest()
            e = by_seq.setdefault(h, {"seq": seq, "names": Counter(), "types": Counter(),
                                      "origins": [], "color": None})
            e["names"][name] += 1
            e["types"][feat.type] += 1
            if stem not in e["origins"]:
                e["origins"].append(stem)
            col = (feat.qualifiers.get("ApEinfo_fwdcolor") or [None])[0]
            if col and not e["color"]:
                e["color"] = col
    out = []
    for h, e in by_seq.items():
        name = e["names"].most_common(1)[0][0]
        typ = e["types"].most_common(1)[0][0]
        out.append({"name": name, "type": typ, "category": "My plasmids", "seq": e["seq"], "source": "mine",
                    "color": e["color"] or type_colors.get(typ, "#95A5A6"),
                    "aliases": [n for n in e["names"] if n != name][:4],
                    "origins": e["origins"], "count": len(e["origins"])})
    return out


# --------------------------------------------------------------------------- #
#  Matching
# --------------------------------------------------------------------------- #
def _aligner():
    from Bio import Align
    a = Align.PairwiseAligner()
    a.mode = "local"
    a.match_score = 1
    a.mismatch_score = -1
    a.open_gap_score = -2
    a.extend_gap_score = -1
    return a


def _kmer_index(T: str) -> Dict[str, List[int]]:
    idx: Dict[str, List[int]] = {}
    for i in range(len(T) - K + 1):
        k = T[i:i + K]
        if "N" in k:
            continue
        idx.setdefault(k, []).append(i)
    return idx


def _ungapped(T: str, q: str, d: int):
    m = len(q)
    if d < 0 or d + m > len(T):
        return None
    w = T[d:d + m]
    matches = sum(1 for a, b in zip(q, w) if a == b)
    return matches, d, d + m


def _local_verify(aligner, T: str, q: str, lo: int, hi: int):
    m = len(q)
    pad = 12
    a, b = max(0, lo - pad), min(len(T), hi + m + pad)
    if (b - a) * m > 6_000_000:
        return None
    try:
        aln = aligner.align(T[a:b], q)[0]
    except Exception:
        return None
    matches, qlen = 0, 0
    for (ts, te), (qs, qe) in zip(aln.aligned[0], aln.aligned[1]):
        qlen += qe - qs
        matches += sum(1 for x, y in zip(T[a + ts:a + te], q[qs:qe]) if x == y)
    start = a + int(aln.aligned[0][0][0])
    end = a + int(aln.aligned[0][-1][1])
    return matches, start, end, qlen


def _search_oriented(T, idx, q, L, circular, min_identity, aligner):
    """All hits of query q (already oriented) in T. Returns (start, end, matches, aligned_query_len)."""
    m = len(q)
    hits = []
    if m < FUZZY_MIN:
        pos = T.find(q)
        while pos != -1:
            if pos < L:
                hits.append((pos, pos + m, m, m))
            pos = T.find(q, pos + 1)
        return hits
    votes: Dict[int, int] = {}
    for j in range(0, m - K + 1):
        ps = idx.get(q[j:j + K])
        if not ps or len(ps) > 40:
            continue
        for p in ps:
            votes[p - j] = votes.get(p - j, 0) + 1
    if not votes:
        return hits
    need = max(3, int(0.03 * (m - K + 1)))
    diags = sorted(d for d, v in votes.items() if v >= need)
    tol = max(8, int(0.03 * m))
    clusters: List[List[int]] = []
    for d in diags:
        if clusters and d - clusters[-1][-1] <= tol:
            clusters[-1].append(d)
        else:
            clusters.append([d])
    clusters.sort(key=lambda c: -sum(votes[d] for d in c))
    for c in clusters[:8]:
        best = max(c, key=lambda d: votes[d])
        u = _ungapped(T, q, best)
        if u and u[0] / m >= min_identity:
            s, e = u[1], u[2]
            hits.append((s, e, u[0], m))
            continue
        v = _local_verify(aligner, T, q, min(c), max(c))
        if v and v[0] / m >= min_identity:
            hits.append((v[1], v[2], v[0], v[3]))
    return [h for h in hits if h[0] < L]


def _overlap(a0, a1, b0, b1) -> int:
    return max(0, min(a1, b1) - max(a0, b0))


def auto_annotate(seq: str, circular: bool, existing: Optional[List[dict]] = None, min_identity: float = 0.9,
                  include_short: bool = False, use_bundled: bool = True, use_mine: bool = True,
                  motifs: Optional[List[dict]] = None, gb_dir: Optional[str] = None,
                  exclude_origin: Optional[str] = None, type_colors: Optional[dict] = None,
                  budget_s: float = 20.0) -> dict:
    t0 = time.time()
    S = clean_seq(seq)
    L = len(S)
    if L == 0:
        return {"features": [], "library": {}, "truncated": False, "elapsed": 0.0}
    if L > MAX_SEQ:
        raise ValueError(f"Sequence too long for auto-annotate ({L:,} bp; limit {MAX_SEQ:,}).")
    min_identity = max(0.6, min(1.0, float(min_identity)))

    library: List[dict] = []
    counts = {"bundled": 0, "mine": 0, "motif": 0}
    if use_bundled:
        for it in load_bundled():
            library.append(it); counts["bundled"] += 1
    if use_mine and gb_dir:
        for it in harvest_user_library(gb_dir, type_colors, exclude_origin):
            library.append(it); counts["mine"] += 1
    for mo in (motifs or []):
        sq = clean_seq(mo.get("seq", ""))
        if len(sq) >= 20 or include_short:
            library.append({"name": mo["name"], "type": mo.get("type", "misc_feature"), "category": mo.get("category", ""),
                            "color": mo.get("color", "#95A5A6"), "seq": sq, "source": "motif"})
            counts["motif"] += 1

    maxlen = max((len(e["seq"]) for e in library), default=0)
    T = S + (S[:min(L, max(maxlen, 1)) - 1] if circular else "")
    idx = _kmer_index(T)
    aligner = _aligner()
    truncated = False
    raw = []
    for e in library:
        if time.time() - t0 > budget_s:
            truncated = True
            break
        q = e["seq"]
        if len(q) < 6 or "N" in q:
            continue
        for strand, qq in ((1, q), (-1, revcomp(q))):
            if strand == -1 and qq == q:
                continue  # palindromic motif: one hit is enough
            for s, en, matches, qlen in _search_oriented(T, idx, qq, L, circular, min_identity, aligner):
                m = len(q)
                raw.append({"entry": e, "start": s, "end": en, "strand": strand,
                            "identity": matches / m, "matches": matches, "coverage": qlen / m,
                            "mismatches": max(0, qlen - matches)})
    # best hit per (entry, strand, location)
    raw.sort(key=lambda h: (-h["identity"], -(h["end"] - h["start"])))
    uniq = []
    for h in raw:
        if any(u["entry"] is h["entry"] and u["strand"] == h["strand"] and
               _overlap(u["start"], u["end"], h["start"], h["end"]) > 0.5 * min(u["end"] - u["start"], h["end"] - h["start"])
               for u in uniq):
            continue
        uniq.append(h)
    # conflicts: same strand, >= 80% overlap -> keep the best, remember the others as alternatives
    def prio(h):
        return (round(h["identity"], 3), SOURCE_RANK.get(h["entry"]["source"], 0), h["end"] - h["start"])
    uniq.sort(key=prio, reverse=True)
    kept = []
    for h in uniq:
        conflict = None
        for k in kept:
            if k["strand"] != h["strand"]:
                continue
            ov = _overlap(k["start"], k["end"], h["start"], h["end"])
            if ov >= 0.8 * min(k["end"] - k["start"], h["end"] - h["start"]):
                conflict = k
                break
        if conflict is not None:
            nm = h["entry"]["name"]
            if nm != conflict["entry"]["name"] and nm not in conflict["alts"]:
                conflict["alts"].append(nm)
            continue
        h["alts"] = []
        kept.append(h)

    ex = existing or []
    out = []
    for h in kept:
        e = h["entry"]
        s, en = h["start"], h["end"]
        wraps = circular and en > L
        direction = h["strand"]
        feat = {"name": e["name"], "type": e.get("type", "misc_feature"), "category": e.get("category", ""),
                "color": e.get("color", "#95A5A6"), "direction": direction, "identity": round(h["identity"], 4),
                "mismatches": h["mismatches"], "coverage": round(h["coverage"], 3), "partial": h["coverage"] < 0.985,
                "source": e["source"], "wraps": bool(wraps), "alternatives": h["alts"][:4] + list(e.get("aliases", []))[:3]}
        if e["source"] == "mine":
            feat["origin"] = ", ".join(e.get("origins", [])[:3]) + (" …" if len(e.get("origins", [])) > 3 else "")
            feat["seen_in"] = e.get("count", 1)
        elif e.get("origin"):
            feat["origin"] = e["origin"]
        if wraps:
            a, b = (s, L), (0, en - L)
            feat["parts"] = [list(a), list(b)] if direction == 1 else [list(b), list(a)]
            feat["start"], feat["end"] = 0, L
            feat["wrap_start"], feat["wrap_end"] = s, en - L
        else:
            feat["start"], feat["end"] = s, en
        # already annotated?
        for a in ex:
            if _overlap(feat["start"], feat["end"], int(a.get("start", 0)), int(a.get("end", 0))) >= 0.8 * (feat["end"] - feat["start"]) and not wraps:
                feat["overlaps_existing"] = a.get("name") or a.get("type")
                break
        if feat["type"] == "CDS":
            chk = check_cds(S, {"start": feat["start"], "end": feat["end"], "direction": direction, "parts": feat.get("parts"),
                                "name": feat["name"], "type": "CDS"}, circular)
            feat["cds_status"] = chk["status"]
            feat["cds_messages"] = [c["message"] for c in chk["checks"] if c["level"] in ("error", "warn")][:3]
        out.append(feat)
    out.sort(key=lambda f: (f.get("wrap_start", f["start"]), f["name"]))
    return {"features": out, "library": counts, "truncated": truncated, "elapsed": round(time.time() - t0, 2),
            "min_identity": min_identity, "length": L}


# --------------------------------------------------------------------------- #
#  CDS sanity checks
# --------------------------------------------------------------------------- #
def _extract(S: str, start: int, end: int, direction: int, parts) -> Optional[str]:
    L = len(S)
    segs = [(int(p[0]), int(p[1])) for p in parts] if parts and len(parts) > 1 else [(int(start), int(end))]
    out = []
    for s, e in segs:
        if s < 0 or e > L or s >= e:
            return None
        seg = S[s:e]
        out.append(revcomp(seg) if direction == -1 else seg)
    return "".join(out)


def check_cds(seq: str, ann: dict, circular: bool = True) -> dict:
    """Frame / start / stop checks for one CDS annotation. `ann` needs start, end, direction and
    optionally parts, codon_start, transl_table."""
    from Bio.Seq import Seq
    S = clean_seq(seq)
    res = {"index": ann.get("index"), "name": ann.get("name"), "status": "ok", "checks": [],
           "protein_length": None, "hint": None}
    checks = res["checks"]
    direction = -1 if ann.get("direction") == -1 else 1
    nt = _extract(S, ann.get("start", 0), ann.get("end", 0), direction, ann.get("parts"))
    if nt is None:
        checks.append({"level": "error", "code": "out_of_range", "message": "Feature coordinates fall outside the sequence."})
        res["status"] = "error"
        return res
    cs = int(ann.get("codon_start") or 1)
    if cs in (2, 3):
        nt = nt[cs - 1:]
    n = len(nt)
    if n % 3:
        checks.append({"level": "error", "code": "length", "message":
                       f"Length {n} nt is not a multiple of 3 ({n % 3} extra) \u2014 frameshift or wrong boundary."})
    trim = nt[:n - n % 3]
    table = int(ann.get("transl_table") or 1)
    try:
        prot = str(Seq(trim).translate(table=table))
    except Exception:
        prot = str(Seq(trim).translate())
    if not prot:
        checks.append({"level": "error", "code": "empty", "message": "Too short to translate."})
        res["status"] = "error"
        return res
    internal = [i for i, c in enumerate(prot[:-1]) if c == "*"]
    if internal:
        more = f" (+{len(internal) - 1} more)" if len(internal) > 1 else ""
        checks.append({"level": "error", "code": "internal_stop", "aa": internal[0] + 1, "message":
                       f"Internal stop codon at amino acid {internal[0] + 1}{more}."})
    if not prot.endswith("*"):
        checks.append({"level": "info", "code": "no_stop", "message":
                       "No terminal stop codon (fine for an in-frame fusion or tag)."})
    first = trim[:3]
    if first not in START_CODONS:
        if first in ALT_STARTS:
            checks.append({"level": "info", "code": "alt_start", "message": f"Starts with {first} (alternative start codon)."})
        else:
            checks.append({"level": "warn", "code": "no_start", "message": f"Starts with {first}, not a start codon."})
    res["protein_length"] = len(prot.rstrip("*"))
    if internal or n % 3:
        open_offs = []
        for off in (1, 2):
            sub = nt[off:]
            sub = sub[:len(sub) - len(sub) % 3]
            if len(sub) >= 0.8 * n and "*" not in str(Seq(sub).translate(table=table))[:-1]:
                open_offs.append(off)
        if len(open_offs) == 1:
            o = open_offs[0]
            res["hint"] = (f"Reading frame +{o + 1} is open across this whole feature \u2014 "
                           f"likely a frameshift, or the boundary is off by {o} nt.")
        elif open_offs:   # GC-rich / codon-optimised genes often have several open frames
            res["hint"] = ("Reading frames +2 and +3 are both open across this whole feature \u2014 "
                           "likely a frameshift, or the boundary is off by 1 or 2 nt.")
    order = {"ok": 0, "info": 1, "warn": 2, "error": 3}
    worst = max((c["level"] for c in checks), key=lambda x: order[x], default="ok")
    res["status"] = worst
    return res
