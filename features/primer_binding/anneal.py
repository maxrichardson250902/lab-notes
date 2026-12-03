"""Where does a primer anneal, and what part of it is an un-annealed 5' overhang?

Shared by the primer-library scan (features/primer_binding) and the in-silico PCR fix (features/primer_binding/ipcr).

A site is an alignment of the primer's 3' end to the template (either strand, circular aware):

  * the last `seed` bases (the 3' anchor) must match EXACTLY: a polymerase extends from the 3' end;
  * walking 5'-ward, the match may continue through up to `max_mm` mismatches;
  * the 5'-most annealed base must itself match;
  * a mismatch only counts as being INSIDE the annealed region if at least `commit` matching bases follow it
    (5'-ward). A handful of chance matches at the edge of an overhang (a restriction site that happens to resemble the
    template for a base or two) is not evidence of annealing, so that stretch is reported as overhang instead;
  * whatever is left at the 5' end is the overhang (tail).

Among the lengths that qualify the longest one wins.
"""
_COMP = str.maketrans("ACGT", "TGCA")
COMMIT = 5
MAX_PER_PRIMER = 25


def revcomp(s: str) -> str:
    return s.translate(_COMP)[::-1]


def _walk(n, seed, max_mm, commit, cmp_at):
    """Extend 5'-ward from the exact 3' anchor. cmp_at(k) -> True/False for the k-th base beyond the anchor, None when a
    linear template ends. Returns (annealed length, mismatches) for the longest qualifying alignment."""
    best_len, best_mm, mm, run = seed, 0, 0, 0
    for k in range(n - seed):
        ok = cmp_at(k)
        if ok is None:
            break
        if ok:
            run += 1
            if mm == 0 or run >= commit:
                best_len, best_mm = seed + k + 1, mm
        else:
            mm += 1
            run = 0
            if mm > max_mm:
                break
    return best_len, best_mm


def _forward_site(s, tpl, L, circular, idx, m, max_mm, commit):
    n = len(s)

    def cmp_at(k):
        q = idx - 1 - k
        if q < 0:
            if not circular:
                return None
            q += L
        return s[n - m - 1 - k] == tpl[q]

    length, mm = _walk(n, m, max_mm, commit, cmp_at)
    return (idx + m - length) % L, length, mm


def _reverse_site(rc, tpl, L, circular, idx, m, max_mm, commit):
    n = len(rc)

    def cmp_at(k):
        q = idx + m + k
        if q >= L:
            if not circular:
                return None
            q -= L
        return rc[m + k] == tpl[q]

    length, mm = _walk(n, m, max_mm, commit, cmp_at)
    return idx, length, mm


def find_sites(primer: str, tpl: str, circular: bool = True, max_mm: int = 1, seed: int = 15, min_len: int = 18,
               commit: int = COMMIT, explicit_tail: int = 0):
    """All sites where `primer` (5'->3', any case) anneals to `tpl` (upper case ACGT). Returns a list of
    {strand: 'fwd'|'rev', pos, length, end, mismatches, tail_len, primer_len, wraps}; pos/end are template coordinates of
    the ANNEALED part (end exclusive, may exceed len(tpl) for a site across the origin of a circular template).

    explicit_tail: the user marked this many 5' bases as overhang; only the rest may anneal, and all of it must
    (within max_mm) - the older "lowercase = tail" behaviour."""
    s = primer.upper()
    if explicit_tail:
        s_anneal = s[explicit_tail:]
    else:
        s_anneal = s
    na, L = len(s_anneal), len(tpl)
    m = min(seed, na)
    if m < 8 or L < m:
        return []
    need = na if explicit_tail else min(min_len, na)
    rc = revcomp(s_anneal)
    ext = tpl + (tpl[:na] if circular else "")
    out = []
    for strand, anchor in (("fwd", s_anneal[-m:]), ("rev", rc[:m])):
        i, found = 0, 0
        while found < MAX_PER_PRIMER:
            idx = ext.find(anchor, i)
            if idx < 0 or idx >= L:
                break
            i = idx + 1
            start, length, mm = (_forward_site(s_anneal, tpl, L, circular, idx, m, max_mm, commit) if strand == "fwd"
                                 else _reverse_site(rc, tpl, L, circular, idx, m, max_mm, commit))
            if length < need:
                continue
            found += 1
            out.append({"strand": strand, "pos": start, "length": length, "end": start + length, "mismatches": mm,
                        "tail_len": explicit_tail + (na - length), "primer_len": len(s), "wraps": start + length > L})
    return sorted(out, key=lambda x: (x["pos"], x["strand"]))
