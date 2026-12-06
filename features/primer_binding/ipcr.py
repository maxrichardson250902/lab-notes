"""In-silico PCR that understands overhangs on either strand.

The cloning module's in_silico_pcr() only recognised an overhang if it was typed in lower case; a primer pasted from the
primer library (upper case, overhang included) was compared end to end against the template and reported as "does not
bind". This replaces in_silico_pcr() and _find_primer_bindings() inside features.cloning.router when this package loads:

  * the annealing part of each primer is found automatically (exact 3' end, then 5'-ward with a few mismatches allowed),
    on both strands and across the origin of a circular template; the rest is the 5' overhang, per binding site;
  * a typed lower-case prefix still works and is honoured exactly;
  * the PCR product is built from the primers' own sequences, so it carries each overhang and any deliberate mismatch
    (mutagenesis primers), as a real product would;
  * same response shape as before, plus fwd/rev_anneal_len and fwd/rev_tail_len.
"""
import re

from fastapi import HTTPException

from . import anneal

SEED = 12          # the 3' end that must match exactly (the old code used 12 too)
MIN_ANNEAL = 15    # shortest annealed stretch accepted when the overhang is detected automatically


def _cloning():
    from features.cloning import router as cr
    return cr


def _prep(seq: str):
    """-> (explicit overhang length, UPPER-case primer). Only a lower-case prefix followed by upper case counts as a typed
    overhang; an all-lower or all-upper primer is analysed automatically."""
    s = re.sub(r"\s+", "", seq or "")
    m = re.match(r"^([a-z]+)(?=.*[A-Z])", s)
    return (len(m.group(1)) if m else 0), s.upper()


def _sites(primer, tail, template, tpl_len, circular, max_mm):
    out = []
    for h in anneal.find_sites(primer, template, circular, max_mm, SEED, MIN_ANNEAL, explicit_tail=tail):
        end = h["pos"] + h["length"]
        if circular:
            end = end % tpl_len or tpl_len
        out.append({"pos": h["pos"], "end": end, "strand": h["strand"], "mismatches": h["mismatches"],
                    "anneal_len": h["length"], "tail_len": h["tail_len"]})
    return out


def _find_primer_bindings_v2(anneal_seq, template, tpl_len, circular=True, max_mm=2, min_seed=12):
    """Drop-in for the old function: sites where a primer anneals on either strand ({pos, end, strand, mismatches, ...}).
    `anneal_seq` may now be the whole primer, overhang included."""
    tail, primer = _prep(anneal_seq)
    return _sites(primer, tail, template.upper(), tpl_len, circular, max_mm)


def in_silico_pcr_v2(template_seq, primer1, primer2, circular=True, max_mismatches=2, annotations=None,
                     template_name="template", primer1_name="Primer 1", primer2_name="Primer 2"):
    cr = _cloning()
    template = re.sub(r"\s+", "", template_seq or "").upper()
    tpl_len = len(template)
    t1, p1 = _prep(primer1)
    t2, p2 = _prep(primer2)
    if len(p1) - t1 < 10 or len(p2) - t2 < 10:
        raise HTTPException(400, "Primer annealing regions must be at least 10bp")

    p1_sites = _sites(p1, t1, template, tpl_len, circular, max_mismatches)
    p2_sites = _sites(p2, t2, template, tpl_len, circular, max_mismatches)

    def why(name, p, t):
        return (f"{name} does not bind the template: its 3\u2032 end (the last {min(SEED, len(p) - t)} bases) matches nowhere on "
                f"either strand, or the match is shorter than {MIN_ANNEAL} bases. The 5\u2032 overhang is detected automatically; "
                f"only the annealing part has to match (up to {max_mismatches} mismatch(es) allowed).")
    if not p1_sites and not p2_sites:
        raise HTTPException(400, "Neither primer binds the template (even with mismatches). Each primer's 3\u2032 end must match the "
                                 "template exactly; the 5\u2032 overhang is detected automatically.")
    if not p1_sites:
        raise HTTPException(400, why(primer1_name or "Primer 1", p1, t1))
    if not p2_sites:
        raise HTTPException(400, why(primer2_name or "Primer 2", p2, t2))

    prim = {1: (primer1_name, p1), 2: (primer2_name, p2)}
    all_sites = [(1, s) for s in p1_sites] + [(2, s) for s in p2_sites]
    fwd_sites = [(pid, s) for pid, s in all_sites if s["strand"] == "fwd"]
    rev_sites = [(pid, s) for pid, s in all_sites if s["strand"] == "rev"]

    products = []
    for fwd_pid, fwd in fwd_sites:
        for rev_pid, rev in rev_sites:
            if fwd_pid == rev_pid and len(fwd_sites) > 1 and len(rev_sites) > 1:
                continue                                   # prefer different primers for fwd / rev
            fwd_start, rev_end = fwd["pos"], rev["end"]
            if circular:
                # Distance from the forward primer's 5' end round to the reverse primer's 5' end. If that is shorter than a real
                # product can be (<20 bp, which includes 0), the primers face AWAY from each other on the short side: they sit
                # back to back (whole-plasmid inverse PCR) and the product is the whole circle plus the overlap between them.
                # (A base of the overhang that happens to match the template widens the annealing part by a base, so back to
                # back can look like 1-3 bp the short way round, not only exactly 0.)
                amplicon_len = (rev_end - fwd_start) % tpl_len
                if amplicon_len < 20:
                    amplicon_len += tpl_len
            else:
                if fwd_start >= rev_end:
                    continue
                amplicon_len = rev_end - fwd_start
            if amplicon_len < 20 or amplicon_len > 50000:
                continue
            fwd_name, fwd_full = prim[fwd_pid]
            rev_name, rev_full = prim[rev_pid]
            f_tail, rev_tail = fwd_full[:fwd["tail_len"]], rev_full[:rev["tail_len"]]
            f_ann, r_ann = fwd_full[fwd["tail_len"]:], rev_full[rev["tail_len"]:]
            amplicon = (template * 3)[fwd_start:fwd_start + amplicon_len] if circular else template[fwd_start:rev_end]
            if amplicon_len >= len(f_ann) + len(r_ann):    # put each primer's own bases at the two ends (mismatches included)
                core = f_ann + amplicon[len(f_ann):amplicon_len - len(r_ann)] + anneal.revcomp(r_ann)
            else:
                core = amplicon                             # the two primers overlap: keep the template's bases
            rc_rev_tail = anneal.revcomp(rev_tail) if rev_tail else ""
            product_seq = f_tail.lower() + core.upper() + rc_rev_tail.lower()
            fwd_tm, rev_tm = cr._calc_tm(f_ann), cr._calc_tm(r_ann)
            products.append({
                "fwd_primer": fwd_name, "rev_primer": rev_name,
                "fwd_pos": fwd_start, "rev_pos": rev["pos"], "rev_end": rev_end,
                "fwd_strand": "fwd", "rev_strand": "rev",
                "fwd_mismatches": fwd["mismatches"], "rev_mismatches": rev["mismatches"],
                "amplicon_length": amplicon_len, "product_length": len(product_seq), "product_seq": product_seq,
                "fwd_tail": f_tail.lower(), "rev_tail_rc": rc_rev_tail.lower(),
                "fwd_anneal_len": len(f_ann), "rev_anneal_len": len(r_ann),
                "fwd_tail_len": len(f_tail), "rev_tail_len": len(rev_tail),
                "fwd_tm": fwd_tm, "rev_tm": rev_tm, "tm_diff": round(abs(fwd_tm - rev_tm), 1),
                "total_mismatches": fwd["mismatches"] + rev["mismatches"],
            })

    if not products:
        raise HTTPException(400, "No valid PCR products found \u2014 primers may face the same direction or be too far apart")
    products.sort(key=lambda p: (p["total_mismatches"], p["amplicon_length"]))
    primary = products[0]

    product_anns = []
    fwd_s, rev_e, tail_offset = primary["fwd_pos"], primary["rev_end"], len(primary["fwd_tail"])
    for a in annotations or []:
        a_start, a_end = a.get("start", 0), a.get("end", 0)
        if circular and fwd_s > rev_e:
            if a_start >= fwd_s:
                ns, ne = tail_offset + (a_start - fwd_s), tail_offset + (a_end - fwd_s)
            elif a_end <= rev_e:
                ns, ne = tail_offset + (tpl_len - fwd_s) + a_start, tail_offset + (tpl_len - fwd_s) + a_end
            else:
                continue
        else:
            if a_end <= fwd_s or a_start >= rev_e:
                continue
            ns, ne = tail_offset + (max(a_start, fwd_s) - fwd_s), tail_offset + (min(a_end, rev_e) - fwd_s)
        if ne > ns and ne <= len(primary["product_seq"]):
            product_anns.append({"name": a.get("name", "?"), "start": ns, "end": ne, "direction": a.get("direction", 1),
                                 "color": a.get("color", "#95A5A6"), "type": a.get("type", "misc_feature")})

    fwd_tail_len, rev_tail_len, prod_len = len(primary["fwd_tail"]), len(primary["rev_tail_rc"]), len(primary["product_seq"])
    fa, ra = primary["fwd_anneal_len"], primary["rev_anneal_len"]
    if fwd_tail_len:
        product_anns.append({"name": primary["fwd_primer"] + " overhang", "start": 0, "end": fwd_tail_len, "direction": 1,
                             "color": "rgba(41,128,185,0.25)", "type": "overhang"})
    product_anns.append({"name": primary["fwd_primer"] + " (fwd)", "start": fwd_tail_len, "end": fwd_tail_len + fa, "direction": 1,
                         "color": "#2980b9", "type": "primer_bind"})
    product_anns.append({"name": primary["rev_primer"] + " (rev)", "start": prod_len - rev_tail_len - ra, "end": prod_len - rev_tail_len,
                         "direction": -1, "color": "#8e44ad", "type": "primer_bind"})
    if rev_tail_len:
        product_anns.append({"name": primary["rev_primer"] + " overhang", "start": prod_len - rev_tail_len, "end": prod_len,
                             "direction": -1, "color": "rgba(142,68,173,0.25)", "type": "overhang"})
    primary["product_annotations"] = product_anns

    warnings = []
    if primary["tm_diff"] > 3:
        warnings.append(f"Tm difference between primers is {primary['tm_diff']}\u00b0C")
    if primary["fwd_mismatches"] > 0:
        warnings.append(f"Forward primer has {primary['fwd_mismatches']} mismatch(es) with template")
    if primary["rev_mismatches"] > 0:
        warnings.append(f"Reverse primer has {primary['rev_mismatches']} mismatch(es) with template")
    off_targets = products[1:10] if len(products) > 1 else []
    if off_targets:
        warnings.append(f"{len(products) - 1} additional off-target product(s) possible")

    return {
        "primary": primary,
        "off_targets": [{"amplicon_length": p["amplicon_length"], "product_length": p["product_length"], "fwd_pos": p["fwd_pos"],
                         "rev_pos": p["rev_pos"], "fwd_mismatches": p["fwd_mismatches"], "rev_mismatches": p["rev_mismatches"],
                         "fwd_primer": p["fwd_primer"], "rev_primer": p["rev_primer"]} for p in off_targets],
        "p1_bindings": len(p1_sites), "p2_bindings": len(p2_sites), "total_products": len(products), "warnings": warnings,
    }


def install():
    cr = _cloning()
    if getattr(cr, "_ipcr_overhang_fix", False):
        return
    if not all(hasattr(cr, n) for n in ("in_silico_pcr", "_find_primer_bindings", "_calc_tm", "_reverse_complement")):
        print("primer_binding: the cloning module looks different from the one this was written for; the iPCR overhang fix was NOT installed")
        return
    cr._find_primer_bindings = _find_primer_bindings_v2
    cr.in_silico_pcr = in_silico_pcr_v2
    cr._ipcr_overhang_fix = True


install()
