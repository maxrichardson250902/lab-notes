"""Test complexity (DNA manager) - dna-complexity v1.

Two checks, both read-only:

PRIMERS (and a pair of primers) - hairpin, self-dimer, and for a pair the forward x reverse dimer.
  Energies and melting temperatures come from primer3 (the same engine the designers and the pending editor use), at 25 C like the
  designers, with 50 mM monovalent and 1.5 mM Mg.  A structure only matters if it can still exist when the primer is meant to anneal, so
  it is judged against the annealing temperature (for a pair: the pair's annealing temperature; for one primer: its own Tm), the rule the
  app already uses for hairpins and in the KLD designers:
      melts below (reference - 10 C)            -> ok
      melts within 10 C of the reference        -> watch
      melts at or above it, or dG <= -9 kcal/mol, or the 3' end pairs over 5+ bases  -> problem
  dG -9 kcal/mol is the designers' own "fail" level (criteria dimerDgFail).  The 3' check is separate and simple: how many bases at the
  3' end of one primer are the reverse complement of a stretch of the other (a polymerase can extend a 3' end that is paired).

GBLOCKS / PARTS - an approximation of a synthesis complexity screen.
  "problem" is used ONLY for limits IDT publishes for gBlocks Gene Fragments (125-3000 bp; GC below 25 % or above 75 %; runs of 10 or more
  A / T or 6 or more G / C).  Everything else is "watch" = worth fixing, using the numbers another vendor (Twist) publishes (global GC
  25-65 %; the highest and lowest 50 bp windows no more than 52 percentage points apart; repeats of 20 bp or more) plus stems of 12 bp or
  more that can fold back (hairpins).  IDT says the decision to accept a sequence is "complex and multifactorial", and its own screener is
  not public: this list will miss things and flag things IDT accepts.  Not checked: terminal regions, many small scattered repeats.
"""
import os
import re
from typing import List, Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from core.database import get_db

router = APIRouter(prefix="/api", tags=["dna_complexity"])

RANK = {"ok": 0, "info": 1, "watch": 2, "problem": 3}
P3 = dict(mv_conc=50, dv_conc=1.5, dntp_conc=0, dna_conc=250)
MARGIN = 10.0            # a structure melting this far below the annealing temperature is ignored (as the app does already)
DG_FAIL = -9.0           # kcal/mol at 25 C, the designers' dimerDgFail
HAIRPIN_MIN_DG = -2.0    # a hairpin weaker than this is not reported (as _has_hairpin)

# gBlock rules (see the module text for where each comes from)
GB_MIN, GB_MAX = 125, 3000
GC_PROBLEM_LO, GC_PROBLEM_HI = 25.0, 75.0       # IDT
GC_WATCH_HI = 65.0                              # Twist global GC upper limit (IDT rejects above 75)
GC_WINDOW, GC_SPREAD = 50, 52.0                 # Twist
RUN_AT_PROBLEM, RUN_GC_LISTED, RUN_AT_WATCH = 10, 6, 8   # IDT lists A/T runs of 10+ and G/C runs of 6+ as causes of problems; watch for A/T runs of 8-9
RUN_GC_PROBLEM = 8        # a G / C run is called a "problem" from here: 6-7 in a row turn up by chance in about 1 random 800 bp sequence in 6, so they are only "watch"
REPEAT_MIN = 20                                 # Twist
STEM_MIN, HAIRPIN_LOOP_MAX, INVERTED_MIN = 12, 50, 20
MAX_SCAN = 20000                                # repeats / hairpins are only scanned up to this length
MAX_OCC = 40                                    # a 12-mer that occurs more often than this is low-complexity DNA: not chased (it would make the scan cubic)

_COMP = str.maketrans("ACGT", "TGCA")


def _rc(s):
    return s.translate(_COMP)[::-1]


def _clean(seq):
    return re.sub(r"[^A-Za-z]", "", seq or "").upper().replace("U", "T")


def _worst(levels):
    best = "ok"
    for l in levels:
        if RANK[l] > RANK[best]:
            best = l
    return best


# ---- primers ------------------------------------------------------------------------------------------------------------------------------------

def _lines(res):
    out = []
    for ln in (getattr(res, "ascii_structure_lines", None) or []):
        t = ln.split("\t", 1)[-1].rstrip()
        if t.strip():
            out.append(t)
    return out


def _fold(kind, a, b=None):
    """primer3 hairpin / homodimer / heterodimer at 25 C. -> {found, tm, dg, lines} or {error}. dg in kcal/mol."""
    try:
        import primer3
    except Exception:
        return {"error": "primer3 is not installed"}
    try:
        if kind == "hairpin":
            r = primer3.calc_hairpin(a, temp_c=25, output_structure=True, **P3)
        elif kind == "homo":
            r = primer3.calc_homodimer(a, temp_c=25, output_structure=True, **P3)
        else:
            r = primer3.calc_heterodimer(a, b, temp_c=25, output_structure=True, **P3)
    except Exception as e:
        return {"error": "not analysed (%s)" % (str(e)[:90],)}
    if not r.structure_found:
        return {"found": False, "tm": None, "dg": None, "lines": []}
    return {"found": True, "tm": round(r.tm, 1), "dg": round(r.dg / 1000.0, 2), "lines": _lines(r)}


def three_prime_pairing(a, b):
    """How many bases at the 3' end of `a` are the reverse complement of some stretch of `b` (at least 3, else 0), and whether
    that stretch is at b's own 3' end (a 3'/3' dimer: both ends can be extended)."""
    best, at_end = 0, False
    for k in range(min(10, len(a)), 2, -1):
        site = _rc(a[-k:])
        i = b.find(site)
        if i >= 0:
            best, at_end = k, b.endswith(site)
            break
    return best, at_end


def _hairpin_level(res, ref):
    if not res or "error" in res or not res.get("found") or res["dg"] > HAIRPIN_MIN_DG:
        return "ok"
    if res["tm"] >= ref:
        return "problem"
    if res["tm"] >= ref - MARGIN:
        return "watch"
    return "ok"


def _dimer_level(res, ref, k3):
    if not res or "error" in res or not res.get("found"):
        return "ok"
    if res["tm"] < ref - MARGIN:
        return "ok"
    if res["tm"] >= ref or res["dg"] <= DG_FAIL or k3 >= 5:
        return "problem"
    return "watch"


def _fmt(res):
    return "melts at %.1f C, dG %.1f kcal/mol at 25 C" % (res["tm"], res["dg"])


def check_primer(seq, ref_tm, ref_note):
    s = _clean(seq)
    out = {"length": len(s), "ref_tm": ref_tm, "ref_note": ref_note, "hairpin": None, "self_dimer": None, "level": "ok", "findings": []}
    if len(s) < 8:
        out.update(level="info", findings=[{"level": "info", "text": "too short (under 8 nt) to analyse"}])
        return out
    if re.search(r"[^ACGT]", s):
        out.update(level="info", findings=[{"level": "info", "text": "has ambiguity codes: hairpin and dimer cannot be worked out"}])
        return out
    if len(s) > 60:
        out.update(level="info", findings=[{"level": "info", "text": "longer than 60 nt: the thermodynamic check (primer3) only accepts up to 60"}])
        return out
    hp = _fold("hairpin", s)
    hd = _fold("homo", s)
    k3, _ = three_prime_pairing(s, s)
    hp["level"], hd["level"] = _hairpin_level(hp, ref_tm), _dimer_level(hd, ref_tm, k3)
    hd["three_prime"] = k3
    out["hairpin"], out["self_dimer"] = hp, hd
    for name, r, lv in (("Hairpin", hp, hp["level"]), ("Self-dimer", hd, hd["level"])):
        if "error" in r:
            out["findings"].append({"level": "info", "text": "%s: %s" % (name, r["error"])})
        elif lv != "ok":
            extra = ""
            if name == "Self-dimer" and k3 >= 4:
                extra = "; its 3' end pairs over %d bases" % k3
            out["findings"].append({"level": lv, "text": "%s %s, within reach of %.1f C (%s)%s" % (name, _fmt(r), ref_tm, ref_note, extra)})
    out["level"] = _worst([f["level"] for f in out["findings"]])
    return out


def check_pair(f_seq, r_seq, ta, ref_note):
    """Hairpin and self-dimer of each primer plus the forward x reverse dimer, all against the pair's annealing temperature `ta`."""
    f, r = _clean(f_seq), _clean(r_seq)
    out = {"ta": ta, "fwd": check_primer(f, ta, ref_note), "rev": check_primer(r, ta, ref_note), "cross": None, "findings": []}
    if len(f) >= 8 and len(r) >= 8 and not re.search(r"[^ACGT]", f + r) and (len(f) <= 60 or len(r) <= 60):
        x = _fold("het", f, r)
        k_f, end_f = three_prime_pairing(f, r)
        k_r, end_r = three_prime_pairing(r, f)
        k3 = max(k_f, k_r)
        x["level"] = _dimer_level(x, ta, k3)
        x["three_prime_fwd"], x["three_prime_rev"] = k_f, k_r
        out["cross"] = x
        if "error" in x:
            out["findings"].append({"level": "info", "text": "Forward x reverse dimer: %s" % x["error"]})
        elif x["level"] != "ok":
            extra = []
            if k_f >= 4:
                extra.append("the forward primer's 3' end pairs with the reverse primer over %d bases" % k_f)
            if k_r >= 4:
                extra.append("the reverse primer's 3' end pairs with the forward primer over %d bases" % k_r)
            out["findings"].append({"level": x["level"], "text": "Forward x reverse dimer %s, within reach of the annealing temperature %.1f C%s" % (_fmt(x), ta, ("; " + "; ".join(extra)) if extra else "")})
    for who, c in (("Forward", out["fwd"]), ("Reverse", out["rev"])):
        for fi in c["findings"]:
            out["findings"].append({"level": fi["level"], "text": "%s primer: %s" % (who, fi["text"])})
    out["level"] = _worst([f["level"] for f in out["findings"]])
    return out


def _ref_tm_single(seq, key):
    """Reference temperature for one primer: its own Tm on the Tm Calculator's engine (binding part when it has a lower-case tail)."""
    try:
        from features.dna_tm import router as d
        bind, _tail = d._binding(seq)
        if len(bind) >= 8 and not re.search(r"[^ACGT]", bind):
            return round(d._tm(bind, key), 1), "the primer's own Tm"
    except Exception:
        pass
    return 55.0, "55 C assumed: the Tm could not be worked out"


# ---- gBlocks / parts: a synthesis screen --------------------------------------------------------------------------------------------------------

def _kmer_positions(s, k):
    pos = {}
    for i in range(len(s) - k + 1):
        pos.setdefault(s[i:i + k], []).append(i)
    return pos


def direct_repeats(s, k=12, min_len=REPEAT_MIN, cap=40):
    """Maximal direct repeats (the same stretch twice on the same strand). Tandem micro-repeats (period of 6 or less) are left to short_tandems."""
    pos = _kmer_positions(s, k)
    n, found = len(s), []
    for lst in pos.values():
        if len(lst) < 2 or len(lst) > MAX_OCC:
            continue
        for a in range(len(lst)):
            i = lst[a]
            for b in range(a + 1, len(lst)):
                j = lst[b]
                if i > 0 and s[i - 1] == s[j - 1]:
                    continue                      # not where this match starts
                L = k
                while j + L < n and s[i + L] == s[j + L]:
                    L += 1
                if L >= min_len and (j - i) > 6:
                    found.append((L, i, j))
    found.sort(reverse=True)
    kept = []
    for L, i, j in found:
        if any(i >= i2 and i + L <= i2 + L2 and j >= j2 and j + L <= j2 + L2 for L2, i2, j2 in kept):
            continue
        kept.append((L, i, j))
        if len(kept) >= cap:
            break
    return kept


def hairpins(s, k=STEM_MIN, cap=40):
    """Stems that can fold back: an arm and, further on, its reverse complement. -> [(stem_len, a0, a1, b1, b0)] (0-based, inclusive:
    left arm a0..a1, right arm b1..b0, loop = b1 - a1 - 1), loop >= 3."""
    n = len(s)
    pos = _kmer_positions(s, k)
    comp = {"A": "T", "T": "A", "G": "C", "C": "G"}
    seen, out = set(), []
    for p in range(n - k + 1):
        partners = pos.get(_rc(s[p:p + k]), ())
        if len(partners) > MAX_OCC:
            continue
        for q in partners:
            if q < p + k + 3:
                continue
            a0, b0 = p, q + k - 1
            while a0 > 0 and b0 < n - 1 and s[a0 - 1] == comp.get(s[b0 + 1]):
                a0 -= 1
                b0 += 1
            if (a0, b0) in seen:
                continue
            seen.add((a0, b0))
            a1, b1 = p + k - 1, q
            while (b1 - 1) - (a1 + 1) - 1 >= 3 and s[a1 + 1] == comp.get(s[b1 - 1]):      # one pair further in, still leaving a loop of 3 or more
                a1 += 1
                b1 -= 1
            out.append((a1 - a0 + 1, a0, a1, b1, b0))
    out.sort(reverse=True)
    return out[:cap * 3]


def short_tandems(s, min_span=20):
    """Short repeated units (1-6 nt) that run for at least min_span bases, other than single-base runs (reported as runs)."""
    out = []
    for u in range(2, 7):
        for m in re.finditer(r"((.{%d})\2{%d,})" % (u, max(2, -(-min_span // u) - 1)), s):
            unit = m.group(2)
            if any(u % d == 0 and unit == unit[:d] * (u // d) for d in range(1, u)):
                continue                          # e.g. ATAT is (AT)2: found at the smaller unit
            out.append((m.start(), m.end() - 1, unit, len(m.group(1)) // u))
    return out


def gc_profile(s, win=GC_WINDOW):
    if len(s) < win:
        return []
    gc = [1 if c in "GC" else 0 for c in s]
    tot = sum(gc[:win])
    out = [tot]
    for i in range(win, len(s)):
        tot += gc[i] - gc[i - win]
        out.append(tot)
    return [100.0 * v / win for v in out]


def _span(a, b):
    return {"start": a + 1, "end": b + 1}


def check_synthesis(seq, kind="gblock"):
    s = re.sub(r"[^A-Za-z]", "", seq or "").upper().replace("U", "T")
    n = len(s)
    out = {"length": n, "gc": None, "level": "ok", "findings": [], "profile": [], "kind": kind}
    F = out["findings"]
    if n == 0:
        out["level"] = "info"
        F.append({"check": "sequence", "level": "info", "text": "no sequence to check"})
        return out
    bad = re.findall(r"[^ACGT]", s)
    if bad:
        F.append({"check": "ambiguous", "level": "watch", "text": "%d base%s that are not A, C, G or T (e.g. N): a synthesis order needs real bases" % (len(bad), "" if len(bad) == 1 else "s")})
    t = re.sub(r"[^ACGT]", "", s)
    gc = 100.0 * sum(c in "GC" for c in t) / max(1, len(t))
    out["gc"] = round(gc, 1)
    if kind == "gblock":
        if n < GB_MIN or n > GB_MAX:
            F.append({"check": "length", "level": "problem", "text": "%s bp is outside the %d-%d bp that gBlocks Gene Fragments are made in (IDT)" % (format(n, ","), GB_MIN, GB_MAX)})
    else:
        if n < GB_MIN or n > GB_MAX:
            F.append({"check": "length", "level": "info", "text": "%s bp: gBlocks are %d-%d bp (only matters if this is ordered as one)" % (format(n, ","), GB_MIN, GB_MAX)})
    if gc < GC_PROBLEM_LO or gc > GC_PROBLEM_HI:
        F.append({"check": "gc", "level": "problem", "text": "overall GC is %.1f %%, outside IDT's %d-%d %%" % (gc, GC_PROBLEM_LO, GC_PROBLEM_HI)})
    elif gc > GC_WATCH_HI:
        F.append({"check": "gc", "level": "watch", "text": "overall GC is %.1f %%: above %d %%, the upper limit another vendor (Twist) publishes (IDT's limit is %d %%)" % (gc, GC_WATCH_HI, GC_PROBLEM_HI)})
    prof = gc_profile(t)
    if prof:
        hi, lo = max(prof), min(prof)
        ih, il = prof.index(hi), prof.index(lo)
        if hi - lo > GC_SPREAD:
            F.append({"check": "gc-window", "level": "watch", "text": "GC swings too much along the sequence: the highest 50 bp window is %.0f %% (bases %d-%d), the lowest %.0f %% (bases %d-%d); a difference of more than %d points is what Twist asks to avoid" % (hi, ih + 1, ih + GC_WINDOW, lo, il + 1, il + GC_WINDOW, GC_SPREAD), "start": min(ih, il) + 1, "end": max(ih, il) + GC_WINDOW})
        step = max(1, len(prof) // 120)
        out["profile"] = [round(v, 1) for v in prof[::step]]
        out["profile_step"] = step
        out["profile_window"] = GC_WINDOW
    runs = []
    for m in re.finditer(r"A{%d,}|T{%d,}|G{%d,}|C{%d,}" % (RUN_AT_WATCH, RUN_AT_WATCH, RUN_GC_LISTED, RUN_GC_LISTED), s):     # G / C runs only count from IDT's limit: 5 in a row is everyday DNA
        base, L = m.group(0)[0], len(m.group(0))
        lim = RUN_AT_PROBLEM if base in "AT" else RUN_GC_PROBLEM
        runs.append((L, base, m.start(), "problem" if L >= lim else "watch"))
    runs.sort(reverse=True)
    for L, base, st, lv in runs[:8]:
        F.append({"check": "run", "level": lv, "text": "a run of %d x %s at bases %d-%d%s" % (L, base, st + 1, st + L, (" (IDT lists %d or more %s as a cause of synthesis problems)" % ((RUN_AT_PROBLEM if base in "AT" else RUN_GC_LISTED), "A / T" if base in "AT" else "G / C")) if (base in "GC" or lv == "problem") else ""), "start": st + 1, "end": st + L})
    if len(runs) > 8:
        F.append({"check": "run", "level": "info", "text": "and %d more shorter runs" % (len(runs) - 8)})
    scan = 40 <= len(t) <= MAX_SCAN
    if len(t) > MAX_SCAN:
        F.append({"check": "repeat", "level": "info", "text": "longer than %s bases: repeats and hairpins were not scanned" % format(MAX_SCAN, ",")})
    if scan and any(len(v) > MAX_OCC for v in _kmer_positions(t, STEM_MIN).values()):
        F.append({"check": "repeat", "level": "watch", "text": "very repetitive (the same %d-base stretch occurs more than %d times): such DNA is hard to synthesize, and repeats / hairpins were only scanned in the rest of it" % (STEM_MIN, MAX_OCC)})
    reps = direct_repeats(t) if scan else []
    tandems = short_tandems(t)
    reps = [r for r in reps if not any(a <= r[1] and r[2] + r[0] - 1 <= b + 1 for a, b, _u, _n in tandems)]      # a short-unit tandem is reported once, below
    for L, i, j in reps[:8]:
        F.append({"check": "repeat", "level": "watch", "text": "a %d bp direct repeat: bases %d-%d appear again at %d-%d (%s)" % (L, i + 1, i + L, j + 1, j + L, "overlapping: a tandem repeat with a unit of %d bp" % (j - i) if j - i < L else "%d bp apart" % (j - i - L)), "start": i + 1, "end": j + L})
    if len(reps) > 8:
        F.append({"check": "repeat", "level": "info", "text": "and %d more direct repeats" % (len(reps) - 8)})
    for a, b, unit, times in tandems[:5]:
        F.append({"check": "tandem", "level": "watch", "text": "%s repeated %d times at bases %d-%d" % (unit, times, a + 1, b + 1), "start": a + 1, "end": b + 1})
    hps = []
    for stem, a0, a1, b1, b0 in (hairpins(t) if scan and len(t) >= 2 * STEM_MIN + 3 else []):
        loop = b1 - a1 - 1
        if loop <= HAIRPIN_LOOP_MAX or stem >= INVERTED_MIN:
            hps.append((stem, a0, a1, b1, b0, loop))
    for stem, a0, a1, b1, b0, loop in hps[:8]:
        word = "hairpin" if loop <= HAIRPIN_LOOP_MAX else "inverted repeat (too far apart to fold as a hairpin)"
        extra = ""
        if b0 - a0 + 1 <= 60:
            h = _fold("hairpin", t[a0:b0 + 1])
            if h.get("found"):
                extra = ", melts at %.1f C (dG %.1f kcal/mol)" % (h["tm"], h["dg"])
        F.append({"check": "hairpin", "level": "watch", "text": "%s: a %d bp stem (bases %d-%d pair with %d-%d) closing a %d nt loop%s" % (word, stem, a0 + 1, a1 + 1, b1 + 1, b0 + 1, loop, extra), "start": a0 + 1, "end": b0 + 1})
    if len(hps) > 8:
        F.append({"check": "hairpin", "level": "info", "text": "and %d more possible stems" % (len(hps) - 8)})
    out["level"] = _worst([f["level"] for f in F])
    return out


# ---- routes -------------------------------------------------------------------------------------------------------------------------------------

class ItemsBody(BaseModel):
    table: str
    ids: List[int]
    polymerase: str = "q5"


class SeqBody(BaseModel):
    sequence: str
    kind: str = "gblock"


class PairTestBody(BaseModel):
    pair_id: Optional[int] = None
    fwd_id: Optional[int] = None
    rev_id: Optional[int] = None
    plasmid_id: Optional[int] = None
    polymerase: str = "q5"


_FILE_PREFIX = {"gblocks": "gblock", "parts": "part"}


def _sequence_of(conn, table, row):
    seq = row["sequence"] if "sequence" in row.keys() else ""
    if seq and re.sub(r"[^A-Za-z]", "", seq):
        return seq
    try:
        from features.dna_pairs.router import read_gb_sequence, _gb_dir
        s, _c = read_gb_sequence(os.path.join(_gb_dir(), "%s_%d.gb" % (_FILE_PREFIX.get(table, table), row["id"])))
        return s or ""
    except Exception:
        return ""


@router.post("/dna/complexity")
def complexity(body: ItemsBody):
    if body.table not in ("primers", "gblocks", "parts"):
        raise HTTPException(400, "Test complexity works on primers, gBlocks and parts")
    if not body.ids or len(body.ids) > 300:
        raise HTTPException(400, "Choose between 1 and 300 entries")
    from features.tm_calc import router as t
    if body.polymerase not in t.POLYMERASES:
        raise HTTPException(400, "Unknown polymerase: %s" % body.polymerase)
    items = []
    with get_db() as conn:
        for i in body.ids:
            row = conn.execute("SELECT * FROM %s WHERE id=?" % body.table, (i,)).fetchone()
            if not row:
                continue
            seq = _sequence_of(conn, body.table, row)
            if body.table == "primers":
                ref, note = _ref_tm_single(seq, body.polymerase)
                res = check_primer(seq, ref, note)
                res["type"] = "primer"
            else:
                res = check_synthesis(seq, "gblock" if body.table == "gblocks" else "part")
                res["type"] = "gblock" if body.table == "gblocks" else "part"
            res.update({"id": row["id"], "name": row["name"]})
            items.append(res)
    counts = {k: sum(1 for x in items if x["level"] == k) for k in RANK}
    return {"items": items, "counts": counts}


@router.post("/dna/complexity/sequence")
def complexity_sequence(body: SeqBody):
    if len(body.sequence) > 200000:
        raise HTTPException(400, "That sequence is too long (200,000 bases at most)")
    return check_synthesis(body.sequence, body.kind if body.kind in ("gblock", "part") else "gblock")


@router.post("/dna/complexity/pair")
def complexity_pair(body: PairTestBody):
    from features.tm_calc import router as t
    from features.dna_pairs import router as pr
    if body.polymerase not in t.POLYMERASES:
        raise HTTPException(400, "Unknown polymerase: %s" % body.polymerase)
    with get_db() as conn:
        pr._ensure(conn)
        if body.pair_id:
            row = conn.execute("SELECT * FROM primer_pairs WHERE id=?", (body.pair_id,)).fetchone()
            if not row:
                raise HTTPException(404, "Pair not found")
            fid, rid, pid, name = row["fwd_id"], row["rev_id"], row["plasmid_id"], row["name"]
        else:
            if not (body.fwd_id and body.rev_id):
                raise HTTPException(400, "Give a pair id or two primer ids")
            fid, rid, pid, name = body.fwd_id, body.rev_id, body.plasmid_id, ""
        f, r = pr._primer(conn, fid), pr._primer(conn, rid)
        if not f or not r:
            raise HTTPException(404, "A primer of this pair has been deleted")
        ta, note = None, ""
        if pid:
            a, _, _ = pr.pair_analysis(conn, f, r, pid, body.polymerase)
            if a["ok"] and a["ta"] is not None:
                ta, note = a["ta"], "the pair's annealing temperature on %s" % body.polymerase.upper()
        if ta is None:
            tf, tr = _ref_tm_single(f["sequence"], body.polymerase)[0], _ref_tm_single(r["sequence"], body.polymerase)[0]
            ta, note = min(tf, tr), "the lower of the two primers' own Tm"
    res = check_pair(f["sequence"], r["sequence"], ta, note)
    res.update({"fwd_name": f["name"], "rev_name": r["name"], "name": name or "%s / %s" % (f["name"], r["name"]), "ta_note": note, "type": "pair"})
    return res
