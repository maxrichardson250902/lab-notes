"""KLD tools: an insert BIN and an END editor for linear DNA.

POST /api/cloning/design-kld-bin
    Several inserts at the SAME site. shared = "reverse" | "forward": one annealing-only primer is designed once and kept fixed, and only the
    other primer is designed per insert (needs the KLD fixed-primer update). shared = "none": every insert gets an independent KLD design.
POST /api/cloning/design-ends
    Change the ends of a LINEAR piece of DNA (a gBlock, say) at both termini in one NORMAL PCR (not an inverse one): trim some bases off an end
    and/or add new bases there. The new end sequence rides on the 5' tail of each primer. Typical use: swap the sticky ends (Golden Gate overhangs,
    Gibson overlaps, restriction sites).
"""
import contextvars
import functools
import re
from typing import List, Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

router = APIRouter(prefix="/api", tags=["kld_tools"])

ENZYMES = {"BsaI": "GGTCTC", "BsmBI": "CGTCTC", "BbsI": "GAAGAC", "SapI": "GCTCTTC", "EcoRI": "GAATTC", "BamHI": "GGATCC"}


def _cl():
    from features.cloning import router as cl
    return cl


# ---- Dimers are judged by their MELTING TEMPERATURE against the annealing temperature -------------------------------------------------
# The designers judge a dimer by its energy at 25 C (the cold set-up), so a dimer that melts at 30 C is flagged although it cannot exist in a 60 C
# anneal. When an annealing temperature is given, a dimer that melts more than DIMER_MARGIN below it is ignored: the same rule the app already
# uses for hairpins. The setting lives in a ContextVar so it only affects the request that sets it.
ANNEAL = contextvars.ContextVar("kld_tools_anneal", default=None)
DIMER_MARGIN = 10.0


def _raw_het(a, b, mg=1.5):
    """(melting temperature in C, energy in kcal/mol) of the best dimer between two primers, or (None, None)."""
    try:
        import primer3
        x = primer3.calc_heterodimer(a.upper(), b.upper(), mv_conc=50, dv_conc=mg or 0.0, dntp_conc=0, dna_conc=250)
        return (round(x.tm, 1) if x.structure_found else None), round(x.dg / 1000.0, 2)
    except Exception:
        return None, None


def _raw_homo(a, mg=1.5):
    try:
        import primer3
        x = primer3.calc_homodimer(a.upper(), mv_conc=50, dv_conc=mg or 0.0, dntp_conc=0, dna_conc=250)
        return (round(x.tm, 1) if x.structure_found else None), round(x.dg / 1000.0, 2)
    except Exception:
        return None, None


def _install_dimer_rule():
    cl = _cl()
    if getattr(cl, "_anneal_rule_installed", False):
        return
    het0, homo0 = cl._calc_heterodimer_dg, cl._calc_homodimer_dg

    def het(seq1, seq2, temp_c=25.0, dv_conc=0.0):
        dg = het0(seq1, seq2, temp_c, dv_conc)
        ta = ANNEAL.get()
        if ta is None or not dg or dg >= 0:
            return dg
        tm, _ = _raw_het(seq1, seq2, dv_conc)
        return 0.0 if (tm is not None and tm < ta - DIMER_MARGIN) else dg

    def homo(seq, temp_c=25.0, dv_conc=0.0):
        res = homo0(seq, temp_c, dv_conc)
        ta = ANNEAL.get()
        if ta is None or not res:
            return res
        dg, tm = res
        return (0.0, tm) if (tm is not None and tm < ta - DIMER_MARGIN) else res
    cl._calc_heterodimer_dg, cl._calc_homodimer_dg = het, homo
    cl._anneal_rule_installed = True


def _with_anneal(fn):
    """Give a design function an annealing_temp keyword: inside it (and everything it calls) dimers follow the melting-temperature rule."""
    @functools.wraps(fn)
    def inner(*a, annealing_temp=None, **k):
        _install_dimer_rule()
        tok = ANNEAL.set(float(annealing_temp)) if annealing_temp else None
        try:
            return fn(*a, **k)
        finally:
            if tok is not None:
                ANNEAL.reset(tok)
    return inner


def _clean(s):
    return re.sub(r"\s+", "", s or "").upper()


def _dna(s, what):
    s = _clean(s)
    if re.search(r"[^ACGT]", s):
        raise HTTPException(400, "%s can only contain A, C, G and T" % what)
    return s


def _strip(p):
    return {k: v for k, v in (p or {}).items() if k != "alternatives"}


class BinInsert(BaseModel):
    name: str
    seq: str


class KldBinBody(BaseModel):
    template_seq: str
    start_pos: int
    end_pos: Optional[int] = None
    inserts: List[BinInsert]
    shared: Optional[str] = "reverse"
    annealing_tm_target: Optional[float] = 62.0
    annealing_temp: Optional[float] = None       # dimers that melt more than 10 C below this are ignored; blank = judge them by energy at 25 C as before
    max_primer_length: Optional[int] = 60
    mg_conc: Optional[float] = 1.5
    criteria: Optional[dict] = None


@_with_anneal
def design_bin(template_seq, start_pos, end_pos, inserts, shared="reverse", tm_target=62.0, max_len=60, mg_conc=1.5, criteria=None):
    cl = _cl()
    tpl = _clean(template_seq)
    s = int(start_pos)
    e = s if end_pos is None else int(end_pos)
    if not inserts:
        raise HTTPException(400, "Add at least one insert to the bin")
    shared = (shared or "reverse").lower()
    if shared not in ("reverse", "forward", "none"):
        raise HTTPException(400, "shared must be reverse, forward or none")
    fixed_fn = None
    if shared != "none":
        try:
            from features.kld_pin import router as kp
            fixed_fn = kp.design_kld_fixed
        except Exception:
            raise HTTPException(400, "Sharing one fixed primer needs the KLD fixed-primer update (lab-notes-kld-pin.py). Choose 'independent designs' or install it.")
    items, shared_primer = [], None
    for n, ins in enumerate(inserts, 1):
        name = (ins.name or "").strip() or "insert %d" % n
        try:
            seq = _dna(ins.seq, "The insert \u201c%s\u201d" % name)
            if shared == "none":
                r = cl.design_kld_primers(tpl, seq, s, e, False, False, float(tm_target or 62.0), int(max_len or 60), 1.5 if mg_conc is None else mg_conc, criteria)
            else:
                r = fixed_fn(tpl, seq, s, e, shared, shared_primer, float(tm_target or 62.0), int(max_len or 60), mg_conc, criteria)
                if shared_primer is None:
                    shared_primer = _strip(r["reverse"] if shared == "reverse" else r["forward"])
            items.append({"name": name, "ok": True, "insert_length": len(seq), "forward": _strip(r["forward"]), "reverse": _strip(r["reverse"]), "product_length": r.get("product_length"),
                          "insert_split": r.get("insert_split"), "warnings": r.get("warnings") or []})
        except HTTPException as ex:
            items.append({"name": name, "ok": False, "error": str(ex.detail)})
    return {"shared": shared, "shared_primer": shared_primer, "items": items, "ok_count": sum(1 for i in items if i["ok"])}


@router.post("/cloning/design-kld-bin")
def kld_bin(body: KldBinBody):
    return design_bin(body.template_seq, body.start_pos, body.end_pos, body.inserts, body.shared, body.annealing_tm_target, body.max_primer_length, body.mg_conc, body.criteria, annealing_temp=body.annealing_temp)


class EndsBody(BaseModel):
    seq: str
    left_trim: Optional[int] = 0
    left_add: Optional[str] = ""
    right_trim: Optional[int] = 0
    right_add: Optional[str] = ""
    annealing_tm_target: Optional[float] = 62.0
    annealing_temp: Optional[float] = None       # dimers that melt more than 10 C below this are ignored; blank = judge them by energy at 25 C as before
    max_primer_length: Optional[int] = 60
    mg_conc: Optional[float] = 1.5
    criteria: Optional[dict] = None
    check_enzymes: Optional[List[str]] = None


def _sites(seq, site):
    rc = _cl()._reverse_complement
    out = []
    for pat, strand in ((site, "+"), (rc(site), "-")):
        i = seq.find(pat)
        while i != -1:
            out.append({"pos": i, "strand": strand})
            i = seq.find(pat, i + 1)
    return sorted(out, key=lambda x: x["pos"])


@_with_anneal
def design_ends(seq, left_trim=0, left_add="", right_trim=0, right_add="", tm_target=62.0, max_len=60, mg_conc=1.5, criteria=None, check_enzymes=None):
    cl = _cl()
    rc = cl._reverse_complement
    crit = cl._resolve_criteria(criteria)
    tpl = _dna(seq, "The DNA")
    L = len(tpl)
    lt, rt = int(left_trim or 0), int(right_trim or 0)
    if lt < 0 or rt < 0:
        raise HTTPException(400, "Trim cannot be negative")
    if L - lt - rt < 40:
        raise HTTPException(400, "That leaves only %d bp of the DNA: at least 40 bp must stay to anneal both primers" % max(L - lt - rt, 0))
    add_l, add_r = _dna(left_add, "The start addition"), _dna(right_add, "The end addition")
    if not (lt or rt or add_l or add_r):
        raise HTTPException(400, "Nothing to change: trim or add something at one or both ends")
    mg = 1.5 if mg_conc is None else mg_conc
    max_len = int(max_len or 60)
    tm = float(tm_target or 62.0)
    tail_f, tail_r = add_l, rc(add_r)

    def pick(pos, d, tail, name):
        total = max(max_len, len(tail) + 40)
        c = cl._generate_primer_candidates(tpl, pos, d, tail, tm, min_len=12, max_len=total - len(tail), max_total=total, lightweight=False, mg_conc=mg, criteria=crit)
        if not c:
            raise HTTPException(400, "No viable %s primer at that end of the DNA" % name)
        return cl._pick_best_with_alternatives(c, name, max_alternatives=None)

    fwd = pick(lt, "forward", tail_f, "Forward")
    rev = pick(L - rt, "reverse", tail_r, "Reverse")
    core = tpl[lt:L - rt]
    product = add_l + core + add_r
    verified, why = False, ""
    try:
        r = cl.in_silico_pcr(tpl, fwd["full_seq"], rev["full_seq"], False, 2)
        verified = _clean(r["primary"]["product_seq"]) == product
        if not verified:
            why = "The simulated PCR does not give the expected product"
    except HTTPException as ex:
        why = str(ex.detail)
    warnings = []
    if why:
        warnings.append(why)
    if abs(fwd["tm"] - rev["tm"]) > crit["tm_deviation"]:
        warnings.append("Tm mismatch > %s\u00b0C" % crit["tm_deviation"])
    for nm, p in (("Forward", fwd), ("Reverse", rev)):
        dg = p.get("homodimer_dg", 0)
        if dg < crit["dimer_dg_fail"]:
            tmh, _ = _raw_homo(p["full_seq"], mg)
            ta = ANNEAL.get()
            warnings.append("%s primer has strong self-dimer (%s)" % (nm, ("it melts at %d \u00B0C, within %d \u00B0C of the %d \u00B0C annealing temperature" % (tmh, DIMER_MARGIN, ta)) if (ta is not None and tmh is not None) else "\u0394G = %s kcal/mol at 25 \u00B0C" % dg))
        if len(p["full_seq"]) > max_len:
            warnings.append("%s primer is %d nt, over the %d nt limit, because it carries a long new end" % (nm, len(p["full_seq"]), max_len))
    hits = {}
    for en in check_enzymes or []:
        site = ENZYMES.get(en)
        if site:
            h = _sites(core, site)
            if h:
                hits[en] = h
                warnings.append("The DNA already has %d %s site%s inside it (%s), so cutting with %s would cut it there too" % (len(h), en, "" if len(h) == 1 else "s", ", ".join(str(x["pos"] + 1) for x in h[:6]), en))
    return {"forward": _strip(fwd), "reverse": _strip(rev), "product_seq": product, "product_length": len(product), "core_length": len(core), "left_trim": lt, "right_trim": rt, "left_add": add_l, "right_add": add_r,
            "verified": verified, "site_hits": hits, "warnings": warnings}


# ══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
#  EDIT EXISTING STICKY ENDS: find the enzyme's recognition site, show the sticky part it would leave, and make primers that
#  bind AROUND that part and change only it. A normal PCR on linear DNA, so only sites near an end can be edited this way.
# ══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
# Type IIS enzymes: recognition site and the two cut offsets (bases after the site on the strand that carries it). The sticky part is
# the stretch between the two cuts, written here as it reads on the TOP strand of the DNA.
IIS = {
    "BsaI": {"site": "GGTCTC", "a": 1, "b": 5},
    "BsmBI": {"site": "CGTCTC", "a": 1, "b": 5},
    "BbsI": {"site": "GAAGAC", "a": 2, "b": 6},
    "SapI": {"site": "GCTCTTC", "a": 1, "b": 4},
    "AarI": {"site": "CACCTGC", "a": 4, "b": 8},
}
MAX_REACH = 100      # the sticky part must be within this many bases of the end, or one primer cannot cover it


def find_sites(seq, enzymes):
    cl = _cl()
    rc = cl._reverse_complement
    seq = _clean(seq)
    L = len(seq)
    out = []
    for en in enzymes or []:
        z = IIS.get(en)
        if not z:
            continue
        site = z["site"]
        for strand, pat in (("+", site), ("-", rc(site))):
            i = seq.find(pat)
            while i != -1:
                if strand == "+":
                    os_, oe = i + len(site) + z["a"], i + len(site) + z["b"]
                else:
                    os_, oe = i - z["b"], i - z["a"]
                inside = os_ >= 0 and oe <= L
                loc, editable, why = "outside", False, "the cut would fall outside the DNA"
                if inside:
                    near_left, near_right = oe <= MAX_REACH, (L - os_) <= MAX_REACH
                    if strand == "+" and near_left:                    # it points into the DNA from the start: the useful direction
                        if L - oe >= 40:
                            loc, editable, why = "left end", True, ""
                        else:
                            loc, editable, why = "internal", False, "not enough DNA is left beside it for two primers to bind"
                    elif strand == "-" and near_right:                 # it points into the DNA from the end
                        if os_ >= 40:
                            loc, editable, why = "right end", True, ""
                        else:
                            loc, editable, why = "internal", False, "not enough DNA is left beside it for two primers to bind"
                    elif not near_left and not near_right:
                        loc, editable, why = "internal", False, "it is %d bases from the start and %d from the end, too far from either end for one primer to cover" % (oe if strand == "+" else os_, L - (os_ if strand == "+" else oe))
                    else:                                              # near an end, but pointing out of the DNA
                        loc, editable, why = "points outward", False, "this site cuts toward the end of the DNA, not into it, so it makes no useful sticky end here"
                out.append({"enzyme": en, "pos": i, "strand": strand, "site": pat, "site_start": i + 1, "site_end": i + len(site), "overhang": seq[os_:oe] if inside else "",
                            "ov_start": os_ if inside else None, "ov_end": oe if inside else None, "location": loc, "editable": editable, "why": why})
                i = seq.find(pat, i + 1)
    out.sort(key=lambda s: s["pos"])
    return out


class FindBody(BaseModel):
    seq: str
    enzymes: List[str]


@router.post("/cloning/find-enzyme-sites")
def find_sites_endpoint(body: FindBody):
    seq = _dna(body.seq, "The DNA")
    return {"length": len(seq), "sites": find_sites(seq, body.enzymes)}


def _count_sites(seq, enzymes):
    n = {}
    for s in find_sites(seq, enzymes):
        n[s["enzyme"]] = n.get(s["enzyme"], 0) + 1
    return n


@_with_anneal
def design_edit_item(name, seq, changes, enzymes, tm_target=62.0, max_len=60, mg_conc=1.5, criteria=None):
    cl = _cl()
    rc = cl._reverse_complement
    seq = _dna(seq, "The DNA \u201c%s\u201d" % name)
    L = len(seq)
    sites = find_sites(seq, enzymes)
    left = right = None
    for ch in changes or []:
        m = [s for s in sites if s["enzyme"] == ch["enzyme"] and s["pos"] == ch["pos"] and s["strand"] == ch["strand"]]
        if not m:
            raise HTTPException(400, "There is no %s site at base %d (%s strand) in %s" % (ch["enzyme"], ch["pos"] + 1, ch["strand"], name))
        s = m[0]
        if not s["editable"]:
            raise HTTPException(400, "The %s site at base %d cannot be edited: %s" % (s["enzyme"], s["pos"] + 1, s["why"]))
        new = _dna(ch["new_overhang"], "The new sticky part")
        if len(new) != len(s["overhang"]):
            raise HTTPException(400, "%s leaves a %d base sticky part, so the new one needs %d letters (you gave %d)" % (s["enzyme"], len(s["overhang"]), len(s["overhang"]), len(new)))
        if new == s["overhang"]:
            continue
        if s["location"] == "left end":
            if left:
                raise HTTPException(400, "Two sites at the start of %s are being changed: change one at a time" % name)
            left = (s, new)
        else:
            if right:
                raise HTTPException(400, "Two sites at the end of %s are being changed: change one at a time" % name)
            right = (s, new)
    if not left and not right:
        raise HTTPException(400, "Nothing to change in %s: type a different sticky part for at least one end" % name)
    lt, add_l, rt, add_r = 0, "", 0, ""
    if left:
        s, new = left
        lt, add_l = s["ov_end"], seq[:s["ov_start"]] + new            # the primer carries the untouched bases before the sticky part, then the new ones
    if right:
        s, new = right
        rt, add_r = L - s["ov_start"], new + seq[s["ov_end"]:]
    r = design_ends(seq, lt, add_l, rt, add_r, tm_target, max_len, mg_conc, criteria, None)
    expect = seq
    if left:
        s, new = left
        expect = expect[:s["ov_start"]] + new + expect[s["ov_end"]:]
    if right:
        s, new = right
        expect = expect[:s["ov_start"]] + new + expect[s["ov_end"]:]
    verified = r["verified"] and r["product_seq"].upper() == expect and len(expect) == L
    fwd, rev = dict(r["forward"]), dict(r["reverse"])
    fwd["role"], rev["role"] = ("changed" if left else "plain"), ("changed" if right else "plain")
    fwd["mark"] = [left[0]["ov_start"], left[0]["ov_end"]] if left else None
    rev["mark"] = [L - right[0]["ov_end"], L - right[0]["ov_end"] + len(right[1])] if right else None      # position of the changed bases inside the reverse primer
    chg = []
    for end, sel in (("left", left), ("right", right)):
        if sel:
            s, new = sel
            chg.append({"end": end, "enzyme": s["enzyme"], "site_pos": s["pos"], "strand": s["strand"], "before": s["overhang"], "after": new, "ov_start": s["ov_start"], "ov_end": s["ov_end"],
                        "context": (expect[max(0, s["ov_start"] - 8):s["ov_start"]].lower() + "[" + new + "]" + expect[s["ov_end"]:s["ov_end"] + 8].lower())})
    warnings = list(r["warnings"])
    before, after = _count_sites(seq, enzymes), _count_sites(expect, enzymes)
    for en in enzymes:
        if before.get(en, 0) != after.get(en, 0):
            warnings.append("Changing the sticky part %s %s site(s): %d before, %d after" % ("created" if after.get(en, 0) > before.get(en, 0) else "destroyed", en, before.get(en, 0), after.get(en, 0)))
    others = [s for s in sites if s["location"] not in ("left end", "right end")]
    if others:
        warnings.append("%s also cuts %d other place%s in this DNA (%s), so a digest would cut it there too" % ("/".join(sorted({s["enzyme"] for s in others})), len(others), "" if len(others) == 1 else "s", ", ".join("%s base %d" % (s["enzyme"], s["pos"] + 1) for s in others[:5])))
    if not verified:
        warnings.append("The simulated PCR does not give exactly the DNA with only the sticky part changed")
    return {"name": name, "ok": True, "length": L, "sites": sites, "changes": chg, "forward": fwd, "reverse": rev, "product_length": len(expect), "product_seq": expect, "verified": bool(verified), "warnings": warnings,
            "template_bounds": {"fwd_anneal_start": lt, "rev_anneal_end": L - rt}, "seq": seq}


def _hamming(a, b):
    return sum(x != y for x, y in zip(a, b)) if len(a) == len(b) else 99


def _library_primers():
    try:
        from core.database import get_db
        with get_db() as conn:
            return [(r["name"], (r["sequence"] or "").upper()) for r in conn.execute("SELECT name, sequence FROM primers").fetchall() if r["sequence"]]
    except Exception:
        return []


def bin_checks(results, enzymes, mg_conc=1.5, criteria=None, library=None):
    """Checks across the whole bin. Each check: {level: ok|info|warn|bad, kind, text}."""
    cl = _cl()
    rc = cl._reverse_complement
    crit = cl._resolve_criteria(criteria)
    mg = 1.5 if mg_conc is None else mg_conc
    good = [(i, r) for i, r in enumerate(results) if r.get("ok")]
    out = []
    prims = []
    for i, r in good:
        for role, p in (("F", r["forward"]), ("R", r["reverse"])):
            prims.append({"item": i, "name": r["name"], "role": role, "seq": p["full_seq"].upper(), "p": p})

    def label(x):
        return "%s %s" % (x["name"], "forward" if x["role"] == "F" else "reverse")
    ta = ANNEAL.get()
    dimer_tms = []                                           # every dimer melting temperature looked at, for the summary line
    def dimer_level(tm, dg):
        """None (ignore it), 'warn' or 'bad'. With an annealing temperature a dimer matters only if it melts near or above it."""
        if ta is None or tm is None:
            return "bad" if dg < crit["dimer_dg_fail"] else ("warn" if dg < crit["dimer_dg_warn"] else None)
        if tm >= ta:
            return "bad"
        return "warn" if tm >= ta - DIMER_MARGIN else None
    def dimer_words(tm, dg):
        if ta is not None and tm is not None:
            return "the dimer melts at %d \u00B0C, %s the %d \u00B0C annealing temperature" % (tm, "at or above" if tm >= ta else "within %d \u00B0C of" % DIMER_MARGIN, ta)
        return "\u0394G %s kcal/mol at 25 \u00B0C" % dg
    # 1. each pair: do the two primers of one DNA clash or overlap on the DNA?
    flagged_dimer = False
    for i, r in good:
        f, rv = r["forward"], r["reverse"]
        tm, dg = _raw_het(f["full_seq"], rv["full_seq"], mg)
        if tm is not None:
            dimer_tms.append(tm)
        lv = dimer_level(tm, dg if dg is not None else 0)
        tb = r["template_bounds"]
        if tb["fwd_anneal_start"] + len(f["annealing"]) > tb["rev_anneal_end"] - len(rv["annealing"]):
            out.append({"level": "bad", "kind": "overlap", "text": "%s: the two primers overlap on the DNA, so it is too short for both to bind" % r["name"]})
        elif lv:
            flagged_dimer = True
            out.append({"level": lv, "kind": "dimer", "text": "%s: its forward and reverse primers can pair with each other (%s)" % (r["name"], dimer_words(tm, dg))})
    # 2. identical primers across the bin (kept once)
    groups = {}
    for x in prims:
        groups.setdefault(x["seq"], []).append(x)
    for seq, g in groups.items():
        if len({x["item"] for x in g}) > 1:
            out.append({"level": "info", "kind": "shared", "text": "%s use the SAME primer (%d nt): it only needs ordering once" % (" and ".join(label(x) for x in g), len(seq))})
    uniq = list({x["seq"]: x for x in prims}.values())
    # 3. primers of different DNAs that can pair with each other
    for x in uniq:
        tmh, _ = _raw_homo(x["seq"], mg)
        if tmh is not None:
            dimer_tms.append(tmh)
    if len(uniq) <= 60:
        for a in range(len(uniq)):
            for b in range(a + 1, len(uniq)):
                x, y = uniq[a], uniq[b]
                if x["item"] == y["item"]:
                    continue
                tm, dg = _raw_het(x["seq"], y["seq"], mg)
                if tm is not None:
                    dimer_tms.append(tm)
                lv = dimer_level(tm, dg if dg is not None else 0)
                if (lv == "bad") if ta is None else (lv is not None):
                    flagged_dimer = True
                    out.append({"level": "warn", "kind": "cross", "text": "%s and %s can pair with each other (%s): do not put them in the same tube" % (label(x), label(y), dimer_words(tm, dg))})
    else:
        out.append({"level": "info", "kind": "cross", "text": "%d different primers: the pairwise primer-dimer check was skipped (it is done for up to 60)" % len(uniq)})
    if ta is not None and dimer_tms and not flagged_dimer:
        top = max(dimer_tms)
        out.append({"level": "ok", "kind": "dimer-summary", "text": "Primer dimers: the strongest one between any two of these primers melts at %d \u00B0C, %d \u00B0C below the %d \u00B0C annealing temperature, so it will not form while cycling. (A dimer can still form while the reaction is set up cold; a hot-start polymerase avoids that.)" % (top, ta - top, ta)})
    # 4. do any primers also bind somewhere else on any DNA of the bin?
    tpls = [(r["name"], r["seq"]) for i, r in good]
    k = 12
    for x in uniq:
        p3 = x["seq"][-k:]
        r = results[x["item"]]
        tb = r["template_bounds"]
        own_end = tb["fwd_anneal_start"] + len(r["forward"]["annealing"]) if x["role"] == "F" else tb["rev_anneal_end"] - len(r["reverse"]["annealing"])
        hits = []
        for tn, ts in tpls:
            i = ts.find(p3)
            while i != -1:                                  # the primer's 3' end equals the top strand here: it binds the bottom strand and extends right
                if not (tn == r["name"] and x["role"] == "F" and i + k == own_end):
                    hits.append("%s, base %d (forward direction)" % (tn, i + 1))
                i = ts.find(p3, i + 1)
            j = ts.find(rc(p3))
            while j != -1:                                  # it binds the top strand and extends left
                if not (tn == r["name"] and x["role"] == "R" and j == own_end):
                    hits.append("%s, base %d (reverse direction)" % (tn, j + 1))
                j = ts.find(rc(p3), j + 1)
        if hits:
            out.append({"level": "warn", "kind": "offtarget", "text": "%s also matches its last %d bases at %s: it could prime there too" % (label(x), k, "; ".join(hits[:4]) + (" \u2026" if len(hits) > 4 else ""))})
    # 5. against the library
    for x in uniq:
        for ln, ls in library or []:
            if ls == x["seq"] or (len(ls) == len(x["seq"]) and ls == x["seq"]):
                out.append({"level": "info", "kind": "library", "text": "%s is identical to %s already in your primer list: reuse it" % (label(x), ln)}); break
        else:
            for ln, ls in library or []:
                if len(ls) >= 15 and ls[-15:] == x["seq"][-15:]:
                    out.append({"level": "info", "kind": "library", "text": "%s ends the same way as %s in your list (same last 15 bases): they bind the same site" % (label(x), ln)}); break
    # 6. the sticky parts themselves
    ends = []
    for i, r in good:
        edited = {c["end"]: c for c in r["changes"]}
        for s in r["sites"]:
            if s["location"] in ("left end", "right end"):
                e = "left" if s["location"] == "left end" else "right"
                oh = edited[e]["after"] if e in edited else s["overhang"]
                ends.append({"item": i, "name": r["name"], "end": e, "oh": oh, "changed": e in edited})
    seen_oh = {}
    for e in ends:
        seen_oh.setdefault(e["oh"], []).append(e)
    for oh, g in seen_oh.items():
        if oh == rc(oh):
            out.append({"level": "bad", "kind": "overhang", "text": "The sticky part %s is its own reverse complement (palindromic): fragments can join themselves or in the wrong orientation (%s)" % (oh, ", ".join("%s %s" % (e["name"], e["end"]) for e in g))})
        lefts, rights = [e for e in g if e["end"] == "left"], [e for e in g if e["end"] == "right"]
        if len(g) > 2 or len(lefts) > 1 or len(rights) > 1:
            out.append({"level": "warn", "kind": "overhang", "text": "The sticky part %s is used at %d ends (%s): a junction needs a unique one" % (oh, len(g), ", ".join("%s %s" % (e["name"], e["end"]) for e in g))})
        elif len(lefts) == 1 and len(rights) == 1 and lefts[0]["item"] != rights[0]["item"]:
            out.append({"level": "ok", "kind": "overhang", "text": "%s \u2192 %s join through %s" % (rights[0]["name"], lefts[0]["name"], oh)})
        elif len(g) == 1:
            out.append({"level": "info", "kind": "overhang", "text": "%s %s end (%s) has no partner in this bin: fine if it joins a vector or a part outside it" % (g[0]["name"], g[0]["end"], oh)})
    ohs = sorted(seen_oh)
    for a in range(len(ohs)):
        for b in range(a + 1, len(ohs)):
            x, y = ohs[a], ohs[b]
            if _hamming(x, y) <= 1 or _hamming(x, rc(y)) <= 1:
                out.append({"level": "warn", "kind": "overhang", "text": "The sticky parts %s and %s differ by only one base (counting the reverse complement): they can mis-ligate" % (x, y)})
    if not any(c["level"] in ("warn", "bad") for c in out):
        out.insert(0, {"level": "ok", "kind": "summary", "text": "No overlapping, clashing or off-target primers found, and the sticky parts look unambiguous"})
    return out


class EditChange(BaseModel):
    enzyme: str
    pos: int
    strand: str
    new_overhang: str


class EditItem(BaseModel):
    name: str
    seq: str
    changes: List[EditChange]
    annotations: Optional[List[dict]] = None      # features the DNA already has (the edit changes bases in place, so they stay valid)


class EditBody(BaseModel):
    items: List[EditItem]
    enzymes: List[str]
    annealing_tm_target: Optional[float] = 62.0
    annealing_temp: Optional[float] = None       # dimers that melt more than 10 C below this are ignored; blank = judge them by energy at 25 C as before
    max_primer_length: Optional[int] = 60
    mg_conc: Optional[float] = 1.5
    criteria: Optional[dict] = None
    check_library: Optional[bool] = True
    vector: Optional[dict] = None                 # {name, seq, annotations, enzyme}: if given, the edited DNAs are assembled into it


def assemble_into_vector(results, vector):
    """Join the edited DNAs into the vector with the app's own Golden Gate simulator. Returns ok only if EVERY DNA joined and the product is a circle."""
    cl = _cl()
    good = [r for r in results if r.get("ok")]
    vname = (vector.get("name") or "vector").strip() or "vector"
    enz = vector.get("enzyme") or "BsaI"
    if not good:
        return {"ok": False, "error": "Nothing was designed, so there is nothing to assemble", "vector": vname}
    try:
        a = cl.run_golden_gate_assembly([{"name": r["name"], "seq": r["product_seq"], "annotations": r.get("annotations") or []} for r in good],
                                        vector={"name": vname, "seq": _clean(vector.get("seq")), "annotations": vector.get("annotations") or []}, enzyme=enz)
    except HTTPException as ex:
        return {"ok": False, "error": str(ex.detail), "vector": vname}
    order = [x.get("name") for x in (a.get("assembly_order") or [])]
    unmatched = [w for w in (a.get("warnings") or []) if "Unmatched" in w]
    joined = all(r["name"] in order for r in good) and vname in order
    circle = bool(a.get("is_circular", True))
    ok = bool(a.get("product_seq")) and joined and not unmatched and circle
    why = ""
    if not ok:
        why = ("; ".join(unmatched) if unmatched else ("The pieces do not close into a circle" if not circle else "Not every DNA joined the vector"))
    return {"ok": ok, "error": why, "vector": vname, "enzyme": enz, "order": order, "product_seq": a.get("product_seq") if ok else "", "product_length": a.get("product_length") if ok else 0,
            "annotations": (a.get("product_annotations") or []) if ok else [], "warnings": [w for w in (a.get("warnings") or []) if "Unmatched" not in w]}


@_with_anneal
def design_edit_bin(items, enzymes, tm_target=62.0, max_len=60, mg_conc=1.5, criteria=None, check_library=True, vector=None):
    if not items:
        raise HTTPException(400, "Add at least one DNA to the bin")
    if not enzymes:
        raise HTTPException(400, "Choose at least one enzyme")
    results = []
    for n, it in enumerate(items, 1):
        name = (it.name or "").strip() or "DNA %d" % n
        try:
            results.append(dict(design_edit_item(name, it.seq, [c.dict() for c in it.changes], enzymes, tm_target, max_len, mg_conc, criteria), annotations=it.annotations or []))
        except HTTPException as ex:
            results.append({"name": name, "ok": False, "error": str(ex.detail)})
    checks = bin_checks(results, enzymes, mg_conc, criteria, _library_primers() if check_library else None)
    # what to save: the finished plasmid (if a vector was used), each edited gBlock, then each distinct primer once (one already in the library is offered as "skip")
    parts, seen = [], {}
    lib = {s: n for n, s in (_library_primers() if check_library else [])}
    good_idx = [i for i, r in enumerate(results) if r.get("ok")]
    assembly = assemble_into_vector(results, vector) if (vector and (vector.get("seq") or "").strip()) else None
    if assembly and assembly["ok"]:
        names = [results[i]["name"] for i in good_idx]
        pname = ("%s_%s" % (assembly["vector"], "_".join(names))).replace(" ", "_")[:60]
        parts.append({"name": pname, "seq": assembly["product_seq"], "kind": "plasmid", "items": good_idx, "requires_all": True, "topology": "circular", "annotations": assembly["annotations"],
                      "use": "Golden Gate assembly of %s into %s (%s)" % (", ".join(names), assembly["vector"], assembly["enzyme"])})
    for i in good_idx:
        r = results[i]
        what = ", ".join("%s \u2192 %s" % (c["before"], c["after"]) for c in r["changes"])
        parts.append({"name": "%s_edited" % r["name"].replace(" ", "_"), "seq": r["product_seq"], "kind": "gblock", "items": [i], "topology": "linear", "annotations": r.get("annotations") or [],
                      "use": "%s with new sticky parts (%s)" % (r["name"], what)})
    for i in good_idx:
        r = results[i]
        for role, p in (("F", r["forward"]), ("R", r["reverse"])):
            seq = p["full_seq"].upper()
            nm = "%s_%s%s" % (r["name"].replace(" ", "_"), "ov" if p["role"] == "changed" else "end", role)
            if seq in seen:
                parts[seen[seq]]["items"].append(i); parts[seen[seq]]["note"] = (parts[seen[seq]].get("note") or "") + (" also used by %s" % r["name"])
                continue
            seen[seq] = len(parts)
            part = {"name": nm, "seq": p["full_seq"], "kind": "primer", "items": [i]}
            if seq in lib:
                part["dest"], part["note"] = "skip", "already in your list as %s" % lib[seq]
            parts.append(part)
    for r in results:
        r.pop("seq", None)
    return {"items": results, "checks": checks, "parts": parts, "assembly": assembly, "ok_count": sum(1 for r in results if r.get("ok"))}


@router.post("/cloning/design-ends-edit")
def edit_ends(body: EditBody):
    return design_edit_bin(body.items, body.enzymes, body.annealing_tm_target, body.max_primer_length, body.mg_conc, body.criteria, body.check_library, body.vector, annealing_temp=body.annealing_temp)


# ══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
#  MATCH A VECTOR: find the enzyme's sites in a vector, work out the sticky ends the digest leaves on the backbone, and give the sticky
#  parts an insert needs at its start and end to join it. For several inserts, suggest distinct sticky parts for the junctions between them.
# ══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
def _vec_sites(seq, enzyme, circular):
    cl = _cl()
    rc = cl._reverse_complement
    z = IIS[enzyme]
    site, m, w = z["site"], len(z["site"]), z["b"] - z["a"]
    L = len(seq)
    ext = seq + (seq[:m - 1] if circular else "")
    out = []
    for strand, pat in (("+", site), ("-", rc(site))):
        i = ext.find(pat)
        while i != -1 and i < L:
            cut = (i + m + z["a"]) if strand == "+" else (i - z["b"])      # where the top strand is cut; the sticky part starts here either way
            inside = circular or (0 <= cut and cut + w <= L)
            if circular:
                cut %= L
                oh = (seq + seq)[cut:cut + w]
            else:
                oh = seq[cut:cut + w] if inside else ""
            out.append({"enzyme": enzyme, "pos": i, "strand": strand, "site_start": i + 1, "site_end": i + m, "cut": cut, "overhang": oh, "cuts": bool(inside)})
            i = ext.find(pat, i + 1)
    out.sort(key=lambda s: s["pos"])
    return out


def suggest_junctions(n, avoid, w):
    """n sticky parts for the junctions between inserts: not palindromic, not a single repeated base, and at least 2 bases different from every other
    sticky part in the assembly (and from their reverse complements). Not checked against ligation-fidelity data."""
    import itertools
    rc = _cl()._reverse_complement
    avoid = [a for a in avoid if a]
    cands = ["".join(c) for c in itertools.product("ACGT", repeat=w)]
    cands = [c for c in cands if c != rc(c) and len(set(c)) > 1]
    cands.sort(key=lambda c: (abs(sum(x in "GC" for x in c) / float(w) - 0.5), c))
    def pick(min_d):
        chosen = []
        for c in cands:
            if all(_hamming(c, x) >= min_d and _hamming(c, rc(x)) >= min_d for x in avoid + chosen):
                chosen.append(c)
                if len(chosen) == n:
                    return chosen
        return None
    got = pick(2)
    if got is not None:
        return got, True
    return (pick(1) or [])[:n], False


def vector_overhangs(seq, circular, enzyme, n_inserts=1):
    cl = _cl()
    rc = cl._reverse_complement
    seq = _dna(seq, "The vector")
    L = len(seq)
    if enzyme not in IIS:
        raise HTTPException(400, "Choose one of: " + ", ".join(IIS))
    if L < 60:
        raise HTTPException(400, "That sequence is only %d bp: it is too short to be a vector" % L)
    z = IIS[enzyme]
    w, m = z["b"] - z["a"], len(z["site"])
    sites = _vec_sites(seq, enzyme, circular)
    cutters = sorted([s for s in sites if s["cuts"]], key=lambda s: s["cut"])
    warnings = []
    if not sites:
        return {"length": L, "circular": bool(circular), "enzyme": enzyme, "overhang_len": w, "sites": [], "fragments": [], "recommended": None, "warnings": ["No %s site found in this sequence" % enzyme]}
    arcs = []
    k = len(cutters)
    if circular:
        for x in range(k):
            y = (x + 1) % k
            ln = (cutters[y]["cut"] - cutters[x]["cut"]) % L or L
            arcs.append((cutters[x], cutters[y], cutters[x]["cut"], ln))
    else:
        for x in range(k - 1):
            arcs.append((cutters[x], cutters[x + 1], cutters[x]["cut"], cutters[x + 1]["cut"] - cutters[x]["cut"]))
    frags = []
    for n, (ls, rs, start, ln) in enumerate(arcs):
        inside = 0
        for s in sites:
            rel = (s["pos"] - start) % L if circular else s["pos"] - start
            if 0 <= rel and rel + m <= ln:
                inside += 1
        left_oh, right_oh = ls["overhang"], rs["overhang"]
        fw = []
        if k == 1 and circular:
            fw.append("Only one %s site cuts this vector, so cutting it just opens the circle: there is no second end to give an insert a different sticky part" % enzyme)
        for nm, oh in (("start", right_oh), ("end", left_oh)):
            if oh and oh == rc(oh):
                fw.append("The sticky part %s (insert %s) is its own reverse complement (palindromic), so inserts can join in either orientation" % (oh, nm))
        if left_oh and right_oh and (left_oh == right_oh or left_oh == rc(right_oh) or _hamming(left_oh, right_oh) <= 1 or _hamming(left_oh, rc(right_oh)) <= 1):
            fw.append("The vector's two sticky parts %s and %s are identical or differ by one base: the insert could join the wrong way round" % (left_oh, right_oh))
        if inside:
            fw.append("This piece still contains %d %s site%s: the finished assembly would be cut again" % (inside, enzyme, "" if inside == 1 else "s"))
        if ln < 500:
            fw.append("This piece is only %s bp: check it is the backbone you want" % ln)
        frags.append({"id": n, "start": start + 1, "length": ln, "left_overhang": left_oh, "right_overhang": right_oh, "insert_start": right_oh, "insert_end": left_oh, "sites_inside": inside,
                      "left_site": {"pos": ls["pos"] + 1, "strand": ls["strand"]}, "right_site": {"pos": rs["pos"] + 1, "strand": rs["strand"]}, "warnings": fw})
        chain, distinct = None, True
        if n_inserts and n_inserts >= 2 and left_oh and right_oh:
            mid, distinct = suggest_junctions(n_inserts - 1, [left_oh, right_oh], w)
            chain = [right_oh] + mid + [left_oh]
        frags[-1]["chain"] = chain
        frags[-1]["chain_fully_distinct"] = distinct
    rec = None
    if frags:
        clean = [f for f in frags if f["sites_inside"] == 0]
        rec = max(clean or frags, key=lambda f: f["length"])["id"]
    if not circular:
        warnings.append("The vector is linear: only pieces between two cuts are offered")
    return {"length": L, "circular": bool(circular), "enzyme": enzyme, "overhang_len": w, "sites": sites, "fragments": frags, "recommended": rec, "warnings": warnings}


class VectorBody(BaseModel):
    seq: str
    circular: Optional[bool] = True
    enzyme: str
    n_inserts: Optional[int] = 1


@router.post("/cloning/vector-overhangs")
def vector_overhangs_endpoint(body: VectorBody):
    return vector_overhangs(body.seq, bool(body.circular), body.enzyme, body.n_inserts or 1)


@router.post("/cloning/design-ends")
def ends(body: EndsBody):
    return design_ends(body.seq, body.left_trim, body.left_add, body.right_trim, body.right_add, body.annealing_tm_target, body.max_primer_length, body.mg_conc, body.criteria, body.check_enzymes, annealing_temp=body.annealing_temp)
