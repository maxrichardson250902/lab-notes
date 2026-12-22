"""Primer tools for the lab_agent harness — read-only, built on the
app's existing engines rather than new science:

* binding / pairing numbers: features.primer_binding.anneal.find_sites
  and features.dna_pairs.pair_analysis (in-silico PCR + Tm on the part
  of the primer that actually anneals, same as the DNA manager);
* saved pairs: the primer_pairs table.

Primers and plasmids are accepted by name (exact, then unique
substring) or by numeric id, so the model can work from what the user
typed. Nothing here writes to the database.
"""
import json
import os
import re

from fastapi import HTTPException

from core.database import get_db
from features.lab_agent.tools import (
    _as_int, _as_str, _error, _json_text, _opt_int, MAX_TOOL_RESULT_CHARS,
)

_NOT_LETTER = re.compile(r"[^A-Za-z]")
_MAX_BOUND_PLASMIDS = 12  # partner scan guardrail; reported in the result


def _clean(seq):
    return _NOT_LETTER.sub("", seq or "")


def _resolve_primer(conn, ref):
    """Return (row dict, None) or (None, error dict) for a name or id."""
    ref = _as_str(ref)
    if not ref:
        return None, _error("primer is required")
    pid = _opt_int(ref)
    if pid is not None:
        row = conn.execute(
            "SELECT id, name, sequence, project, use FROM primers WHERE id=?",
            (pid,)).fetchone()
        return (dict(row), None) if row else (None, _error(f"no primer with id {pid}"))
    rows = conn.execute(
        "SELECT id, name, sequence, project, use FROM primers "
        "WHERE lower(name)=lower(?) ORDER BY id", (ref,)).fetchall()
    if len(rows) == 1:
        return dict(rows[0]), None
    if len(rows) > 1:
        return None, _error(f"multiple primers named {ref!r}: "
                            + ", ".join(r["name"] for r in rows) + "; use an id")
    rows = conn.execute(
        "SELECT id, name, sequence, project, use FROM primers "
        "WHERE lower(name) LIKE ? ORDER BY id LIMIT 6",
        (f"%{ref.lower()}%",)).fetchall()
    if len(rows) == 1:
        return dict(rows[0]), None
    if len(rows) > 1:
        return None, _error(f"{ref!r} matches several primers: "
                            + ", ".join(r["name"] for r in rows) + "; use an exact name or id")
    return None, _error(f"no primer named {ref!r}")


def _resolve_plasmid(conn, ref):
    """Return (row dict, None) or (None, error dict) for a name or id."""
    ref = _as_str(ref)
    if not ref:
        return None, _error("plasmid is required")
    pid = _opt_int(ref)
    if pid is not None:
        row = conn.execute(
            "SELECT id, name, project FROM plasmids WHERE id=?", (pid,)).fetchone()
        return (dict(row), None) if row else (None, _error(f"no plasmid with id {pid}"))
    rows = conn.execute(
        "SELECT id, name, project FROM plasmids WHERE lower(name)=lower(?) ORDER BY id",
        (ref,)).fetchall()
    if len(rows) == 1:
        return dict(rows[0]), None
    if len(rows) > 1:
        return None, _error(f"multiple plasmids named {ref!r}: "
                            + ", ".join(r["name"] for r in rows) + "; use an id")
    rows = conn.execute(
        "SELECT id, name, project FROM plasmids WHERE lower(name) LIKE ? "
        "ORDER BY id LIMIT 6", (f"%{ref.lower()}%",)).fetchall()
    if len(rows) == 1:
        return dict(rows[0]), None
    if len(rows) > 1:
        return None, _error(f"{ref!r} matches several plasmids: "
                            + ", ".join(r["name"] for r in rows) + "; use an exact name or id")
    return None, _error(f"no plasmid named {ref!r}")


def _tool_find_primer(primer):
    with get_db() as conn:
        row, err = _resolve_primer(conn, primer)
    return err if err else {"primer": row}


def _tool_primer_bindings(primer, plasmid=None):
    from features.dna_pairs import _gb_dir, read_gb_sequence
    from features.primer_binding import anneal
    with get_db() as conn:
        p, err = _resolve_primer(conn, primer)
        if err:
            return err
        if plasmid:
            target, err = _resolve_plasmid(conn, plasmid)
            if err:
                return err
            plasmids = [target]
        else:
            plasmids = [dict(r) for r in conn.execute(
                "SELECT id, name, project FROM plasmids ORDER BY id").fetchall()]
        seq = _clean(p["sequence"]).upper()
        if len(seq) < 15:
            return _error("this primer is shorter than 15 bases, too short to find where it binds")
        hits, scanned, nofile = [], 0, 0
        for pl in plasmids:
            tpl, circ = read_gb_sequence(os.path.join(
                _gb_dir(), "plasmid_%d.gb" % pl["id"]))
            if not tpl:
                nofile += 1
                continue
            scanned += 1
            for h in anneal.find_sites(seq, tpl, circ, 2, 12, 15):
                hits.append({
                    "plasmid_id": pl["id"], "plasmid": pl["name"],
                    "project": pl.get("project") or "",
                    "strand": h["strand"], "pos": h["pos"],
                    "anneal_len": h["length"], "mismatches": h["mismatches"],
                    "tail_len": h.get("tail_len"), "wraps": h.get("wraps"),
                })
    hits.sort(key=lambda x: (x["plasmid"].lower(), x["pos"]))
    return {
        "primer": {"id": p["id"], "name": p["name"], "sequence": p["sequence"]},
        "bindings": hits[:50],
        "scanned": scanned, "without_sequence": nofile,
    }


def _tool_existing_primer_pairs(primer):
    with get_db() as conn:
        p, err = _resolve_primer(conn, primer)
        if err:
            return err
        try:
            rows = conn.execute(
                "SELECT * FROM primer_pairs WHERE fwd_id=? OR rev_id=? ORDER BY id",
                (p["id"], p["id"])).fetchall()
        except Exception as e:
            return _error(f"primer_pairs lookup failed: {e}")
        out = []
        for r in rows:
            other_id = r["rev_id"] if r["fwd_id"] == p["id"] else r["fwd_id"]
            other = conn.execute("SELECT name FROM primers WHERE id=?", (other_id,)).fetchone()
            pl = conn.execute("SELECT name FROM plasmids WHERE id=?", (r["plasmid_id"],)).fetchone()
            out.append({
                "id": r["id"], "name": r["name"],
                "role": "fwd" if r["fwd_id"] == p["id"] else "rev",
                "other_primer_id": other_id,
                "other_primer_name": other["name"] if other else None,
                "plasmid_id": r["plasmid_id"],
                "plasmid_name": pl["name"] if pl else None,
                "use": r["use"] or "", "project": r["project"] or "",
                "notes": r["notes"] or "",
            })
    return {"primer": {"id": p["id"], "name": p["name"]}, "pairs": out}


def _validate_polymerase(polymerase):
    from features.dna_pairs import _poly
    try:
        _poly(polymerase)
    except HTTPException as e:
        return _error(str(e.detail))
    return None


def _tool_analyse_primer_pair(primer_a, primer_b, plasmid, polymerase="q5"):
    with get_db() as conn:
        a, err = _resolve_primer(conn, primer_a)
        if err:
            return err
        b, err = _resolve_primer(conn, primer_b)
        if err:
            return err
        pl, err = _resolve_plasmid(conn, plasmid)
        if err:
            return err
        if a["id"] == b["id"]:
            return _error("a pair needs two different primers")
        err = _validate_polymerase(polymerase)
        if err:
            return err
        from features.dna_pairs import _primer, pair_analysis
        analysis, prow, _msg = pair_analysis(
            conn, _primer(conn, a["id"]), _primer(conn, b["id"]),
            pl["id"], polymerase)
    return {
        "fwd": {"id": a["id"], "name": a["name"]},
        "rev": {"id": b["id"], "name": b["name"]},
        "plasmid": {"id": pl["id"], "name": pl["name"]},
        "polymerase": polymerase,
        "analysis": analysis,
    }


def _tool_primer_pair_partners(primer, polymerase="q5", max_results=10):
    from features.dna_pairs import _gb_dir, pair_analysis, read_gb_sequence
    from features.primer_binding import anneal
    with get_db() as conn:
        q, err = _resolve_primer(conn, primer)
        if err:
            return err
        err = _validate_polymerase(polymerase)
        if err:
            return err
        seq = _clean(q["sequence"]).upper()
        if len(seq) < 15:
            return _error("this primer is shorter than 15 bases, too short to find where it binds")
        # Stage 1: plasmids the query primer binds at all.
        bound = []
        for pl in conn.execute(
                "SELECT id, name, project FROM plasmids ORDER BY id").fetchall():
            tpl, circ = read_gb_sequence(os.path.join(
                _gb_dir(), "plasmid_%d.gb" % pl["id"]))
            if not tpl:
                continue
            sites = anneal.find_sites(seq, tpl, circ, 2, 12, 15)
            if sites:
                bound.append((dict(pl), sites))
        if not bound:
            return {"primer": {"id": q["id"], "name": q["name"]},
                    "partners": [],
                    "note": "this primer binds no plasmid that has a sequence file"}
        # Stage 2: other primers binding the opposite strand on those plasmids.
        others = [dict(r) for r in conn.execute(
            "SELECT id, name, sequence, project FROM primers WHERE id != ?",
            (q["id"],)).fetchall()]
        partners, seen = [], set()
        checked = bound[:_MAX_BOUND_PLASMIDS]
        for pl, q_sites in checked:
            tpl, circ = read_gb_sequence(os.path.join(
                _gb_dir(), "plasmid_%d.gb" % pl["id"]))
            if not tpl:
                continue
            q_strands = {h["strand"] for h in q_sites}
            for other in others:
                ose q = _clean(other["sequence"]).upper()
                if len(oseq) < 15 or (other["id"], pl["id"]) in seen:
                    continue
                o_sites = anneal.find_sites(oseq, tpl, circ, 2, 12, 15)
                if not o_sites:
                    continue
                o_strands = {h["strand"] for h in o_sites}
                if not (("fwd" in q_strands and "rev" in o_strands)
                        or ("rev" in q_strands and "fwd" in o_strands)):
                    continue  # same strand only: no product
                analysis, _prow, _msg = pair_analysis(
                    conn, q, other, pl["id"], polymerase)
                if not analysis.get("ok"):
                    continue
                seen.add((other["id"], pl["id"]))
                partners.append({
                    "partner_id": other["id"], "partner_name": other["name"],
                    "plasmid_id": pl["id"], "plasmid_name": pl["name"],
                    "region_bp": analysis.get("region_bp"),
                    "product_bp": analysis.get("product_bp"),
                    "tm_fwd": analysis.get("tm_fwd"), "tm_rev": analysis.get("tm_rev"),
                    "tm_diff": analysis.get("tm_diff"), "ta": analysis.get("ta"),
                    "swapped": analysis.get("swapped"),
                    "whole_plasmid": analysis.get("whole_plasmid"),
                    "warnings": analysis.get("warnings") or [],
                })
    partners.sort(key=lambda x: (
        x["tm_diff"] is None, x["tm_diff"] if x["tm_diff"] is not None else 999,
        x["region_bp"] if x["region_bp"] is not None else 1 << 30))
    return {
        "primer": {"id": q["id"], "name": q["name"]},
        "plasmids_bound": len(bound),
        "plasmids_checked": len(checked),
        "scanned_primers": len(others),
        "partners": partners[:_as_int(max_results, 10, 1, 25)],
    }


def _fn(name, description, properties, required):
    return {
        "type": "function",
        "function": {
            "name": name,
            "description": description,
            "parameters": {
                "type": "object",
                "properties": properties,
                "required": required,
            },
        },
    }


PRIMER_SPECS = [
    _fn("find_primer",
        "Look up one primer in the library by name or numeric id. "
        "Use before any other primer tool, and when the user mentions "
        "a primer by name.",
        {"primer": {"type": "string", "description": "Primer name (e.g. ER1) or id"}},
        ["primer"]),
    _fn("primer_bindings",
        "Find every plasmid (from the library) that this primer binds, "
        "with strand, position, mismatches and tail length. Optional "
        "plasmid restricts the scan to one plasmid.",
        {"primer": {"type": "string", "description": "Primer name or id"},
         "plasmid": {"type": "string", "description": "Optional plasmid name or id"}},
        ["primer"]),
    _fn("existing_primer_pairs",
        "List saved primer pairs this primer already belongs to, with "
        "the other primer and plasmid. Check before suggesting a new pair.",
        {"primer": {"type": "string", "description": "Primer name or id"}},
        ["primer"]),
    _fn("analyse_primer_pair",
        "Compute the numbers for one specific pair on one plasmid: "
        "region/product size, Tm of each annealed part, Tm difference, "
        "annealing temperature, mismatches, other products. Use when "
        "the user names two primers and a plasmid.",
        {"primer_a": {"type": "string", "description": "First primer name or id"},
         "primer_b": {"type": "string", "description": "Second primer name or id"},
         "plasmid": {"type": "string", "description": "Plasmid name or id"},
         "polymerase": {"type": "string", "description": "Polymerase key, e.g. q5", "default": "q5"}},
        ["primer_a", "primer_b", "plasmid"]),
    _fn("primer_pair_partners",
        "Find other library primers that could pair with this one on "
        "a plasmid it binds (opposite strand, viable product), ranked "
        "by Tm difference. Suggest candidates from this — do not invent "
        "new primer sequences.",
        {"primer": {"type": "string", "description": "Primer name or id"},
         "polymerase": {"type": "string", "description": "Polymerase key, e.g. q5", "default": "q5"},
         "max_results": {"type": "integer", "description": "Maximum partners", "default": 10}},
        ["primer"]),
]

PRIMER_DISPATCH = {
    "find_primer": _tool_find_primer,
    "primer_bindings": _tool_primer_bindings,
    "existing_primer_pairs": _tool_existing_primer_pairs,
    "analyse_primer_pair": _tool_analyse_primer_pair,
    "primer_pair_partners": _tool_primer_pair_partners,
}


def execute_primer_tool(name, arguments):
    """Execute one primer tool_call. Returns (text, truncated, ok) like
    features.lab_agent.tools.execute_tool. Never raises."""
    try:
        args = json.loads(arguments) if isinstance(arguments, str) else arguments
    except (TypeError, ValueError):
        return _json_text(_error("tool arguments were not valid JSON")), False, False
    if not isinstance(args, dict):
        return _json_text(_error("tool arguments must be a JSON object")), False, False
    fn = PRIMER_DISPATCH.get(name)
    if fn is None:
        return _json_text(_error(f"unknown tool: {name}")), False, False
    try:
        result = fn(**args)
    except TypeError as e:
        return _json_text(_error(f"bad arguments for {name}: {e}")), False, False
    except Exception as e:
        return _json_text(_error(f"{name} failed: {e}")), False, False
    text = _json_text(result)
    if len(text) > MAX_TOOL_RESULT_CHARS:
        return text[:MAX_TOOL_RESULT_CHARS] + "\n...[truncated]", True, True
    return text, False, True
