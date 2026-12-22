"""Knowledge tools for the lab_agent harness — read-only lookups over
the DNA manager, protocols, Sanger results, plans, reminders, hours,
gel expectations, and codon usage.

Most tools query the tables directly (columns verified in the feature
routers they belong to) rather than guessing route-function names;
where a verified computation exists (next free names, Tm/complexity,
gel expected bands, codon CAI) the tool wraps it. Nothing here writes
to the database. execute_knowledge_tool() mirrors
primer_tools.execute_primer_tool: never raises, JSON text out.
"""
import difflib
import json
import os
import re
from datetime import date, timedelta

from fastapi import HTTPException

from core.database import get_db
from features.lab_agent.primer_tools import _resolve_primer
from features.lab_agent.tools import (
    _as_int, _as_str, _error, _json_text, _opt_int, MAX_TOOL_RESULT_CHARS,
)

_DNA_KINDS = {
    "primer": "primers", "plasmid": "plasmids", "gblock": "gblocks",
    "kitpart": "kit_parts", "part": "parts",
}


def _norm_kind(kind):
    return re.sub(r"[^a-z]", "", _as_str(kind).lower())


def _resolve_dna(conn, kind, ref):
    """Return (row dict, None) or (None, error dict) for a DNA entry."""
    table = _DNA_KINDS.get(_norm_kind(kind))
    if not table:
        return None, _error(f"kind must be one of: {', '.join(_DNA_KINDS)}")
    ref = _as_str(ref)
    if not ref:
        return None, _error("name or id is required")
    rid = _opt_int(ref)
    if rid is not None:
        row = conn.execute(f"SELECT * FROM {table} WHERE id=?", (rid,)).fetchone()
        return (dict(row), None) if row else (None, _error(f"no {kind} with id {rid}"))
    rows = conn.execute(
        f"SELECT * FROM {table} WHERE lower(name)=lower(?) ORDER BY id", (ref,)).fetchall()
    if len(rows) == 1:
        return dict(rows[0]), None
    if len(rows) > 1:
        return None, _error(f"multiple {kind} entries named {ref!r}: "
                            + ", ".join(r["name"] for r in rows) + "; use an id")
    rows = conn.execute(
        f"SELECT * FROM {table} WHERE lower(name) LIKE ? ORDER BY id LIMIT 6",
        (f"%{ref.lower()}%",)).fetchall()
    if len(rows) == 1:
        return dict(rows[0]), None
    if len(rows) > 1:
        return None, _error(f"{ref!r} matches several {kind} entries: "
                            + ", ".join(r["name"] for r in rows) + "; use an exact name or id")
    return None, _error(f"no {kind} named {ref!r}")


def _public_entry(row):
    """Row dict without the (potentially huge) sequence; adds length.

    Accepts a sqlite3.Row or a plain dict: Row has no .get(), so convert
    once up front (list_dna passes raw rows, find_dna passes dicts).
    """
    data = dict(row)
    out = {k: v for k, v in data.items() if k != "sequence"}
    seq = data.get("sequence")
    if isinstance(seq, str) and seq:
        out["length"] = len(re.sub(r"[^A-Za-z]", "", seq))
    return out


# ── DNA manager ──────────────────────────────────────────────────────────────

def _tool_find_dna(kind, name):
    with get_db() as conn:
        row, err = _resolve_dna(conn, kind, name)
    if err:
        return err
    return {"kind": _norm_kind(kind), "entry": _public_entry(row)}


def _tool_list_dna(kind, project="", limit=20):
    table = _DNA_KINDS.get(_norm_kind(kind))
    if not table:
        return _error(f"kind must be one of: {', '.join(_DNA_KINDS)}")
    limit = _as_int(limit, 20, 1, 100)
    with get_db() as conn:
        cols = {r["name"] for r in conn.execute(
            f"PRAGMA table_info({table})").fetchall()}
        sql, params = f"SELECT * FROM {table}", []
        if project and "project" in cols:
            sql += " WHERE project=?"
            params.append(_as_str(project))
        rows = conn.execute(sql + " ORDER BY name LIMIT ?", params + [limit]).fetchall()
    return {"kind": _norm_kind(kind), "project": _as_str(project) or None,
            "entries": [_public_entry(r) for r in rows]}


def _tool_next_free_name(kind, project="", n=1):
    if _norm_kind(kind) not in ("plasmid", "primer", "gblock"):
        return _error("next free names exist only for plasmid, primer and gblock")
    from features.dna_next_names.router import next_names
    try:
        return next_names(kind=_norm_kind(kind), project=_as_str(project),
                          n=_as_int(n, 1, 1, 20))
    except HTTPException as e:
        return _error(str(e.detail))


# ── Protocols ────────────────────────────────────────────────────────────────

def _tool_get_protocol(protocol):
    ref = _as_str(protocol)
    if not ref:
        return _error("protocol name or id is required")
    with get_db() as conn:
        pid = _opt_int(ref)
        if pid is not None:
            row = conn.execute("SELECT * FROM protocols WHERE id=?", (pid,)).fetchone()
        else:
            rows = conn.execute(
                "SELECT * FROM protocols WHERE lower(title)=lower(?) ORDER BY id", (ref,)).fetchall()
            row = rows[0] if len(rows) == 1 else None
            if not rows:
                rows = conn.execute(
                    "SELECT * FROM protocols WHERE lower(title) LIKE ? ORDER BY id LIMIT 6",
                    (f"%{ref.lower()}%",)).fetchall()
                if len(rows) == 1:
                    row = rows[0]
        if row is None:
            return _error(f"no protocol matching {ref!r}")
        out = dict(row)
        for field in ("steps", "recipe", "tags", "next_ids"):
            if isinstance(out.get(field), str) and out[field].strip():
                try:
                    out[field] = json.loads(out[field])
                except ValueError:
                    pass
        runs = [dict(r) for r in conn.execute(
            "SELECT id, protocol_id, date, group_name, entry_id "
            "FROM protocol_runs WHERE protocol_id=? ORDER BY date DESC LIMIT 10",
            (out["id"],)).fetchall()]
    return {"protocol": out, "recent_runs": runs}


# ── Sanger ───────────────────────────────────────────────────────────────────

def _tool_sanger_summaries():
    try:
        with get_db() as conn:
            rows = conn.execute(
                "SELECT b.batch_id, b.ref_name, b.project, b.worked, "
                "b.worked_clone, b.created, COUNT(a.id) AS alignments, "
                "MAX(a.identity_pct) AS best_identity "
                "FROM sanger_batches b LEFT JOIN sanger_alignments a "
                "ON a.batch_id = b.batch_id "
                "GROUP BY b.batch_id ORDER BY b.created DESC LIMIT 20").fetchall()
    except Exception as e:
        return _error(f"sanger summaries failed: {e}")
    return {"batches": [dict(r) for r in rows]}


def _tool_get_sanger_batch(batch_id):
    try:
        with get_db() as conn:
            batch = conn.execute(
                "SELECT batch_id, ref_name, project, worked, worked_clone, "
                "created FROM sanger_batches WHERE batch_id=?", (_as_str(batch_id),)).fetchone()
            if not batch:
                return _error(f"no Sanger batch {batch_id!r}")
            cols = {r["name"] for r in conn.execute(
                "PRAGMA table_info(sanger_alignments)").fetchall()}
            select = ["id", "name", "ab1_filename", "ref_name", "identity_pct",
                      "num_mismatches", "num_gaps", "is_reverse"]
            select += [c for c in ("pair_key", "pair_name") if c in cols]
            alignments = [dict(r) for r in conn.execute(
                f"SELECT {', '.join(select)} FROM sanger_alignments "
                "WHERE batch_id=? ORDER BY id", (_as_str(batch_id),)).fetchall()]
    except Exception as e:
        return _error(f"sanger batch lookup failed: {e}")
    return {"batch": dict(batch), "alignments": alignments}


# ── Primer quality (whole-primer, not annealed-part) ─────────────────────────

def _tool_primer_tm(primer, polymerase="q5"):
    from features.tm_calc import router as _tm
    if polymerase not in _tm.POLYMERASES:
        return _error(f"unknown polymerase: {polymerase}")
    with get_db() as conn:
        row, err = _resolve_primer(conn, primer)
        if err:
            return err
    from features.dna_tm import router as _dna_tm
    binding, tail_len = _dna_tm._binding(row["sequence"] or "")
    if len(binding) < 8:
        return _error("binding part is under 8 nt (or has ambiguity codes): no Tm")
    hairpin, homodimer = _dna_tm._folds(row["sequence"] or "")
    return {
        "id": row["id"], "name": row["name"], "sequence": row["sequence"],
        "polymerase": polymerase, "binding_part": binding, "tail_len": tail_len,
        "tm": _dna_tm._tm(binding, polymerase),
        "hairpin_tm": hairpin, "homodimer_tm": homodimer,
    }


def _tool_primer_complexity(primer, polymerase="q5"):
    from features.tm_calc import router as _tm
    if polymerase not in _tm.POLYMERASES:
        return _error(f"unknown polymerase: {polymerase}")
    with get_db() as conn:
        row, err = _resolve_primer(conn, primer)
        if err:
            return err
    from features.dna_complexity import router as _dc
    ref, note = _dc._ref_tm_single(row["sequence"] or "", polymerase)
    res = _dc.check_primer(row["sequence"] or "", ref, note)
    res.update({"id": row["id"], "name": row["name"], "polymerase": polymerase,
                "type": "primer"})
    return res


# ── Projects, plans, reminders ───────────────────────────────────────────────

def _tool_get_project_summary(project):
    with get_db() as conn:
        row = conn.execute(
            "SELECT * FROM project_summaries WHERE group_name=?",
            (_as_str(project),)).fetchone()
    if not row:
        return {"found": False, "project": _as_str(project)}
    out = dict(row)
    if isinstance(out.get("next_steps"), str) and out["next_steps"].strip():
        try:
            out["next_steps"] = json.loads(out["next_steps"])
        except ValueError:
            pass
    return {"found": True, "summary": out}


def _tool_open_reminders(project="", limit=20):
    limit = _as_int(limit, 20, 1, 100)
    with get_db() as conn:
        sql, params = "SELECT * FROM reminders WHERE done=0", []
        if project:
            sql += " AND group_name=?"
            params.append(_as_str(project))
        rows = conn.execute(
            sql + " ORDER BY due_date ASC, created ASC LIMIT ?",
            params + [limit]).fetchall()
    return {"project": _as_str(project) or None,
            "reminders": [dict(r) for r in rows]}


def _tool_upcoming_plans(days=21):
    days = _as_int(days, 21, 1, 400)
    today = date.today()
    with get_db() as conn:
        rows = conn.execute(
            "SELECT * FROM reminders WHERE kind='daily_plan' AND done=0 "
            "AND plan_date >= ? AND plan_date <= ? "
            "ORDER BY plan_date ASC, created ASC LIMIT 100",
            (today.isoformat(), (today + timedelta(days=days)).isoformat())).fetchall()
    return {"from": today.isoformat(), "days": days,
            "plans": [dict(r) for r in rows]}


def _resolve_plan(conn, ref):
    ref = _as_str(ref)
    if not ref:
        return None, _error("plan name or id is required")
    pid = _opt_int(ref)
    if pid is not None:
        row = conn.execute("SELECT * FROM plans WHERE id=?", (pid,)).fetchone()
        return (dict(row), None) if row else (None, _error(f"no plan with id {pid}"))
    rows = conn.execute(
        "SELECT * FROM plans WHERE lower(name)=lower(?) ORDER BY id", (ref,)).fetchall()
    if len(rows) == 1:
        return dict(rows[0]), None
    return None, _error(f"no plan named {ref!r}")


def _tool_get_plan(plan, version=None):
    with get_db() as conn:
        plan_row, err = _resolve_plan(conn, plan)
        if err:
            return err
        versions = [dict(r) for r in conn.execute(
            "SELECT version_no, source, note, created, LENGTH(content) AS chars "
            "FROM plan_versions WHERE plan_id=? ORDER BY version_no", (plan_row["id"],)).fetchall()]
        want = _opt_int(version) or (versions[-1]["version_no"] if versions else None)
        content = None
        if want is not None:
            vrow = conn.execute(
                "SELECT content FROM plan_versions WHERE plan_id=? AND version_no=?",
                (plan_row["id"], want)).fetchone()
            content = vrow["content"] if vrow else None
    return {"plan": plan_row, "versions": versions,
            "version": want, "content": content}


def _tool_diff_plan(plan, from_version, to_version):
    with get_db() as conn:
        plan_row, err = _resolve_plan(conn, plan)
        if err:
            return err
        contents = {}
        for v in (_opt_int(from_version), _opt_int(to_version)):
            if v is None:
                return _error("from_version and to_version must be integers")
            row = conn.execute(
                "SELECT content FROM plan_versions WHERE plan_id=? AND version_no=?",
                (plan_row["id"], v)).fetchone()
            if not row:
                return _error(f"plan {plan_row['name']!r} has no version {v}")
            contents[v] = row["content"]
    diff = "\n".join(difflib.unified_diff(
        contents[_opt_int(from_version)].splitlines(),
        contents[_opt_int(to_version)].splitlines(),
        fromfile=f"v{_opt_int(from_version)}", tofile=f"v{_opt_int(to_version)}",
        lineterm=""))
    return {"plan": plan_row["name"],
            "from_version": _opt_int(from_version),
            "to_version": _opt_int(to_version), "diff": diff[:12000]}


# ── Gel, hours, codon ────────────────────────────────────────────────────────

def _tool_gel_expected(dna_kind, dna, mode="asis", enzymes=None, primer_a=None, primer_b=None):
    from features.gel_plan.router import LaneSpec, gel_plan_expected
    with get_db() as conn:
        row, err = _resolve_dna(conn, dna_kind, dna)
        if err:
            return err
        dna_id = row["id"]
        fwd_id = rev_id = None
        if (mode or "asis").lower() == "pcr":
            for key, ref in (("fwd_id", primer_a), ("rev_id", primer_b)):
                prow, err = _resolve_primer(conn, ref)
                if err:
                    return err
                if key == "fwd_id":
                    fwd_id = prow["id"]
                else:
                    rev_id = prow["id"]
    return gel_plan_expected(LaneSpec(
        dna_kind=_norm_kind(dna_kind), dna_id=dna_id,
        mode=(mode or "asis").lower(),
        enzymes=[e for e in (enzymes or []) if isinstance(e, str) and e.strip()],
        fwd_id=fwd_id, rev_id=rev_id))


def _tool_hours_summary(project="", days=7):
    days = _as_int(days, 7, 1, 366)
    start = (date.today() - timedelta(days=days - 1)).isoformat()
    with get_db() as conn:
        sql, params = "SELECT * FROM hours_entries WHERE date_iso >= ?", [start]
        if project:
            sql += " AND project=?"
            params.append(_as_str(project))
        rows = [dict(r) for r in conn.execute(
            sql + " ORDER BY date_iso ASC LIMIT 200", params).fetchall()]
    by_category = {}
    total = 0.0
    for r in rows:
        try:
            hours = float(r.get("end_hour")) - float(r.get("start_hour"))
        except (TypeError, ValueError):
            continue
        total += hours
        by_category[r.get("category") or ""] = by_category.get(r.get("category") or "", 0.0) + hours
    return {"project": _as_str(project) or None, "from": start, "days": days,
            "total_hours": round(total, 1), "by_category": by_category,
            "entries": rows}


def _tool_codon_cai(dna, organism="ecoli_w3110"):
    from features.codon import router as _codon
    table_path = os.path.join(_codon.TABLES_DIR, f"{_as_str(organism)}.json")
    try:
        with open(table_path, encoding="utf-8") as fh:
            table = json.load(fh)
    except (OSError, ValueError):
        return _error(f"codon usage table {organism!r} not found "
                      "(only E. coli W3110 ships built in)")
    kind = _norm_kind(dna.get("kind")) if isinstance(dna, dict) else ""
    ref = _as_str(dna.get("ref")) if isinstance(dna, dict) else ""
    if not ref:
        return _error("dna must be {kind, ref} with kind gblock, part or plasmid")
    with get_db() as conn:
        row, err = _resolve_dna(conn, kind, ref)
        if err:
            return err
        seq = row.get("sequence") if isinstance(row.get("sequence"), str) else ""
        if not seq and kind == "plasmid":
            from features.dna_pairs import _gb_dir, read_gb_sequence
            seq, _circ = read_gb_sequence(os.path.join(
                _gb_dir(), "plasmid_%d.gb" % row["id"])) or ("", None)
    if not seq:
        return _error("that entry has no sequence")
    result = _codon.analyse_cds(seq, table)
    return {"entry": {"kind": kind, "id": row["id"], "name": row["name"]},
            "organism": table.get("name") or organism,
            "cai": result.get("cai"), "gc": result.get("gc"),
            "n_codons": result.get("n_codons"),
            "rare_codons": result.get("rare_codons")}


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


KNOWLEDGE_SPECS = [
    _fn("find_dna",
        "Look up one DNA manager entry (primer, plasmid, gblock, kitpart "
        "or part) by name or id. Returns metadata and length, not the "
        "sequence. Use before tools that need a DNA entry.",
        {"kind": {"type": "string", "description": "primer | plasmid | gblock | kitpart | part"},
         "name": {"type": "string", "description": "Entry name or numeric id"}},
        ["kind", "name"]),
    _fn("list_dna",
        "List DNA manager entries of one kind, optionally restricted to "
        "a project. Metadata and length only.",
        {"kind": {"type": "string", "description": "primer | plasmid | gblock | kitpart | part"},
         "project": {"type": "string", "description": "Optional project filter"},
         "limit": {"type": "integer", "default": 20}},
        ["kind"]),
    _fn("next_free_name",
        "Suggest the next free name for a plasmid, primer or gBlock, "
        "preferring the highest number in the given project. Suggest "
        "only — it creates nothing.",
        {"kind": {"type": "string", "description": "plasmid | primer | gblock"},
         "project": {"type": "string", "description": "Optional project"},
         "n": {"type": "integer", "description": "How many names", "default": 1}},
        ["kind"]),
    _fn("get_protocol",
        "Read one protocol by name or id: steps, recipe, tags, notes, "
        "and its recent runs (dates and projects). Use before answering "
        "how a protocol works or whether it was run.",
        {"protocol": {"type": "string", "description": "Protocol title or id"}},
        ["protocol"]),
    _fn("sanger_summaries",
        "Summarise recent Sanger batches: reference, project, worked "
        "flag/clone, alignment count and best identity.",
        {}, []),
    _fn("get_sanger_batch",
        "Read one Sanger batch's alignments (identity, mismatches, "
        "gaps, pair keys). Use after sanger_summaries to inspect a batch.",
        {"batch_id": {"type": "string", "description": "Batch id (batch_…)"}},
        ["batch_id"]),
    _fn("primer_tm",
        "Tm of a library primer on its binding part (lower-case tail "
        "ignored), plus hairpin and homodimer Tm, for a polymerase. "
        "Distinct from analyse_primer_pair, which uses the part that "
        "anneals to a specific plasmid.",
        {"primer": {"type": "string", "description": "Primer name or id"},
         "polymerase": {"type": "string", "description": "Polymerase key, e.g. q5", "default": "q5"}},
        ["primer"]),
    _fn("primer_complexity",
        "Hairpin / self-dimer and 3' pairing check for one library "
        "primer, judged against its annealing temperature. Reports "
        "ok / watch / problem per finding.",
        {"primer": {"type": "string", "description": "Primer name or id"},
         "polymerase": {"type": "string", "description": "Polymerase key, e.g. q5", "default": "q5"}},
        ["primer"]),
    _fn("get_project_summary",
        "Read the stored summary and next steps for a project (if the "
        "user has written one).",
        {"project": {"type": "string", "description": "Project name"}},
        ["project"]),
    _fn("open_reminders",
        "List open reminders (todos), optionally for one project, "
        "earliest due date first.",
        {"project": {"type": "string", "description": "Optional project filter"},
         "limit": {"type": "integer", "default": 20}},
        []),
    _fn("upcoming_plans",
        "List open daily-plan items (tasks and planned protocols) for "
        "the coming days.",
        {"days": {"type": "integer", "description": "Look-ahead in days", "default": 21}},
        []),
    _fn("get_plan",
        "Read a versioned project plan by name or id, with its version "
        "list and (by default) the latest version's content.",
        {"plan": {"type": "string", "description": "Plan name or id"},
         "version": {"type": "integer", "description": "Optional version number"}},
        ["plan"]),
    _fn("diff_plan",
        "Show the unified diff between two versions of a plan.",
        {"plan": {"type": "string", "description": "Plan name or id"},
         "from_version": {"type": "integer"},
         "to_version": {"type": "integer"}},
        ["plan", "from_version", "to_version"]),
    _fn("gel_expected",
        "Expected gel band sizes for a DNA entry: as-is length, a "
        "restriction digest, or a PCR product of two primers.",
        {"dna_kind": {"type": "string", "description": "plasmid | gblock | part | kitpart"},
         "dna": {"type": "string", "description": "DNA entry name or id"},
         "mode": {"type": "string", "description": "asis | digest | pcr", "default": "asis"},
         "enzymes": {"type": "array", "items": {"type": "string"},
                    "description": "Enzyme names (digest mode)"},
         "primer_a": {"type": "string", "description": "Forward primer name or id (pcr mode)"},
         "primer_b": {"type": "string", "description": "Reverse primer name or id (pcr mode)"}},
        ["dna_kind", "dna"]),
    _fn("hours_summary",
        "Hours logged in the last N days, optionally for one project, "
        "with totals by category and the individual entries.",
        {"project": {"type": "string", "description": "Optional project filter"},
         "days": {"type": "integer", "default": 7}},
        []),
    _fn("codon_cai",
        "Codon Adaptation Index, GC and rare-codon count for a "
        "gBlock, part or plasmid's sequence against an organism's "
        "usage table (default E. coli W3110). Scoring only, never "
        "optimisation.",
        {"dna": {"type": "object",
                 "description": "{\"kind\": \"gblock|part|plasmid\", \"ref\": \"name or id\"}",
                 "properties": {
                     "kind": {"type": "string"},
                     "ref": {"type": "string"}}},
         "organism": {"type": "string", "description": "Usage table id", "default": "ecoli_w3110"}},
        ["dna"]),
]

KNOWLEDGE_DISPATCH = {
    "find_dna": _tool_find_dna,
    "list_dna": _tool_list_dna,
    "next_free_name": _tool_next_free_name,
    "get_protocol": _tool_get_protocol,
    "sanger_summaries": _tool_sanger_summaries,
    "get_sanger_batch": _tool_get_sanger_batch,
    "primer_tm": _tool_primer_tm,
    "primer_complexity": _tool_primer_complexity,
    "get_project_summary": _tool_get_project_summary,
    "open_reminders": _tool_open_reminders,
    "upcoming_plans": _tool_upcoming_plans,
    "get_plan": _tool_get_plan,
    "diff_plan": _tool_diff_plan,
    "gel_expected": _tool_gel_expected,
    "hours_summary": _tool_hours_summary,
    "codon_cai": _tool_codon_cai,
}


def execute_knowledge_tool(name, arguments):
    """Execute one knowledge tool_call. Returns (text, truncated, ok).
    Never raises."""
    try:
        args = json.loads(arguments) if isinstance(arguments, str) else arguments
    except (TypeError, ValueError):
        return _json_text(_error("tool arguments were not valid JSON")), False, False
    if not isinstance(args, dict):
        return _json_text(_error("tool arguments must be a JSON object")), False, False
    fn = KNOWLEDGE_DISPATCH.get(name)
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
