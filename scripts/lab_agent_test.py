#!/usr/bin/env python3
"""Test script for the lab_agent tool-use harness.

Three layers, in order of cost:

1. Spec integrity — every tool in TOOL_SPECS_ALL is unique, JSON-
   serialisable, has its required params in its properties, and is
   dispatched by features.lab_agent.router._execute without raising
   (bad arguments are fine; exceptions are not).
2. Tool layer — every tool is called directly through router._execute
   (the same dispatch the harness uses) with fixtures discovered from
   the live database, so the tests track the real library. Positive
   cases assert a usable payload; negative cases assert a plain
   {"error": ...} result rather than a crash. External-API tools
   (Europe PMC, Crossref, Bing, fetch_url) are soft: a network/HTTP
   failure is a WARN, not a FAIL. Nothing writes to the database.
3. Harness (needs the model) — _run_harness on a few questions;
   asserts a non-empty answer, a trace of known tools, and that an
   unknown primer is reported as not found rather than invented.
   --http additionally POSTs once to /api/lab-agent/chat.

Run (from ~/services/lab-notes, after pulling and rebuilding so the
script and features are baked into the image):

    docker compose exec lab-notes python3 scripts/lab_agent_test.py
    docker compose exec lab-notes python3 scripts/lab_agent_test.py --tools-only
    docker compose exec lab-notes python3 scripts/lab_agent_test.py --harness-only --http

Exit codes: 0 = no FAIL, 1 = at least one FAIL, 2 = model
unreachable (harness section only).
"""
import argparse
import json
import os
import sys

# Python puts the script's directory (scripts/) on sys.path, not the
# repo root, so `import core` fails under
# `docker compose exec lab-notes python3 scripts/lab_agent_test.py`.
# Add the repo root first (same fix as scripts/tool_probe.py).
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import httpx

from core.database import get_db
from core.llm import LLMUnavailable, _base_url, _cf_headers, _model
from features.lab_agent import router as agent
from features.lab_agent.tools import execute_tool

PASS, FAIL, SKIP, WARN = "PASS", "FAIL", "SKIP", "WARN"
COUNTS = {PASS: 0, FAIL: 0, SKIP: 0, WARN: 0}


def report(status, label, detail=""):
    COUNTS[status] += 1
    print(f"{status:4} {label}" + (f" — {detail}" if detail else ""))


# ── Tool invocation ──────────────────────────────────────────────────────────

def run_tool(name, args=None):
    """Call one tool through the harness dispatch. Returns
    (ok, text, parsed). parsed is the JSON-decoded result or None."""
    text, truncated, ok = agent._execute(name, json.dumps(args or {}))
    try:
        parsed = json.loads(text)
    except ValueError:
        parsed = None
    return ok, text, parsed


def expect_ok(label, name, args=None):
    try:
        ok, text, parsed = run_tool(name, args)
    except Exception as e:
        report(FAIL, label, f"executor raised {type(e).__name__}: {e}")
        return None
    if not ok:
        report(FAIL, label, f"executor ok=False: {text[:200]}")
        return None
    if parsed is None:
        report(FAIL, label, f"result not JSON: {text[:200]}")
        return None
    if isinstance(parsed, dict) and "error" in parsed:
        report(FAIL, label, f"tool returned error: {parsed['error']}")
        return None
    report(PASS, label)
    return parsed


def expect_error(label, name, args=None):
    """Graceful failure: executor returns ok=True with {"error": ...}."""
    try:
        ok, text, parsed = run_tool(name, args)
    except Exception as e:
        report(FAIL, label, f"executor raised {type(e).__name__}: {e}")
        return
    if not ok or not isinstance(parsed, dict) or "error" not in parsed:
        report(FAIL, label, f"expected graceful {{'error': ...}}, got ok={ok}: {text[:200]}")
        return
    report(PASS, label)


def expect_soft(label, name, args=None):
    """External-API tool: PASS on a payload, WARN (not FAIL) on a
    graceful error, FAIL only on a crash or non-JSON result."""
    try:
        ok, text, parsed = run_tool(name, args)
    except Exception as e:
        report(FAIL, label, f"executor raised {type(e).__name__}: {e}")
        return None
    if not ok or parsed is None:
        report(FAIL, label, f"ok={ok}, JSON={parsed is not None}: {text[:200]}")
        return None
    if isinstance(parsed, dict) and "error" in parsed:
        report(WARN, label, f"graceful error (external?): {parsed['error']}")
        return None
    report(PASS, label)
    return parsed


# ── Fixtures, discovered from the live database ─────────────────────────────

def _first(sql, params=()):
    try:
        with get_db() as conn:
            row = conn.execute(sql, params).fetchone()
    except Exception:
        return None
    return dict(row) if row else None


def fixtures():
    fx = {}
    for key, sql in (
        ("primer", "SELECT id, name FROM primers ORDER BY id LIMIT 1"),
        ("plasmid", "SELECT id, name FROM plasmids ORDER BY id LIMIT 1"),
        ("gblock", "SELECT id, name FROM gblocks ORDER BY id LIMIT 1"),
        ("part", "SELECT id, name FROM parts ORDER BY id LIMIT 1"),
        ("entry", "SELECT id FROM entries ORDER BY id LIMIT 1"),
        ("pipeline", "SELECT id, name FROM pipelines ORDER BY id LIMIT 1"),
        ("protocol", "SELECT id, title FROM protocols ORDER BY id LIMIT 1"),
        ("sanger_batch", "SELECT batch_id FROM sanger_batches ORDER BY created DESC LIMIT 1"),
        ("plan", "SELECT id, name FROM plans ORDER BY id LIMIT 1"),
        ("day", "SELECT date FROM day_documents ORDER BY date DESC LIMIT 1"),
    ):
        fx[key] = _first(sql)
    try:
        projects = execute_tool("list_projects", "{}")[0]
        fx["project"] = (json.loads(projects).get("projects") or [{}])[0].get("name")
    except Exception:
        fx["project"] = None
    try:
        with get_db() as conn:
            row = conn.execute(
                "SELECT id, version_no FROM plan_versions WHERE plan_id=? "
                "ORDER BY version_no LIMIT 2",
                (fx["plan"]["id"],)).fetchall() if fx.get("plan") else []
        fx["plan_versions"] = [dict(r) for r in row]
    except Exception:
        fx["plan_versions"] = []
    return fx


def need(label, fx, key):
    if not fx.get(key):
        report(SKIP, label, f"no {key} fixture in the database")
        return False
    return True


# ── Section 1: spec integrity ────────────────────────────────────────────────

def test_specs():
    print("\n=== Spec integrity ===")
    specs = agent.TOOL_SPECS_ALL
    names = []
    for spec in specs:
        fn = spec.get("function", {})
        params = fn.get("parameters", {})
        names.append(fn.get("name"))
        if spec.get("type") != "function" or not fn.get("name"):
            report(FAIL, f"spec shape: {fn.get('name')}", "missing type/function.name")
        if params.get("type") != "object":
            report(FAIL, f"spec parameters: {fn.get('name')}", "parameters.type != 'object'")
        props = params.get("properties", {})
        for req in params.get("required", []):
            if req not in props:
                report(FAIL, f"required param: {fn.get('name')}.{req}", "not in properties")
    dupes = sorted({n for n in names if names.count(n) > 1})
    if dupes:
        report(FAIL, "duplicate tool names", ", ".join(dupes))
    else:
        report(PASS, f"{len(names)} unique tool specs")
    try:
        json.dumps(specs)
        report(PASS, "all specs JSON-serialisable")
    except (TypeError, ValueError) as e:
        report(FAIL, "specs JSON-serialisable", str(e))
    for name in names:
        try:
            text, _trunc, _ok = agent._execute(name, "{}")
            json.loads(text)
            report(PASS, f"dispatch no-crash: {name}")
        except Exception as e:
            report(FAIL, f"dispatch no-crash: {name}", f"{type(e).__name__}: {e}")
    try:
        skill_names, _extra = agent._load_skills()
        if skill_names:
            report(PASS, f"skills load ({len(skill_names)} files)", ", ".join(skill_names))
        else:
            report(WARN, "skills load", "no skills/*.md found")
    except Exception as e:
        report(FAIL, "skills load", f"{type(e).__name__}: {e}")


# ── Section 2: tool layer ────────────────────────────────────────────────────

def test_base_tools(fx):
    print("\n=== Base tools ===")
    if need("search_all", fx, "project"):
        expect_ok("search_all (known project)", "search_all", {"query": fx["project"]})
    expect_error("search_all (empty query)", "search_all", {"query": ""})
    if need("get_entry", fx, "entry"):
        expect_ok("get_entry (real id)", "get_entry", {"entry_id": fx["entry"]["id"]})
    expect_error("get_entry (bad id)", "get_entry", {"entry_id": 999999999})
    result = expect_ok("list_projects", "list_projects", {})
    if result and not result.get("projects"):
        report(WARN, "list_projects", "no projects returned")
    if need("get_project_context", fx, "project"):
        expect_ok("get_project_context (1 project)", "get_project_context",
                  {"projects": [fx["project"]]})
    expect_error("get_project_context (4 projects)", "get_project_context",
                 {"projects": ["a", "b", "c", "d"]})
    if need("get_workflow_day", fx, "day"):
        expect_ok("get_workflow_day (real day)", "get_workflow_day", {"date": fx["day"]["date"]})
    expect_error("get_workflow_day (bad date format)", "get_workflow_day", {"date": "today"})
    expect_ok("list_pipelines", "list_pipelines", {})
    if need("get_pipeline", fx, "pipeline"):
        expect_ok("get_pipeline (real id)", "get_pipeline", {"pipeline_id": fx["pipeline"]["id"]})
    expect_error("get_pipeline (bad id)", "get_pipeline", {"pipeline_id": 999999999})
    expect_ok("list_pipeline_links", "list_pipeline_links", {})
    if need("list_pipeline_links filtered", fx, "pipeline"):
        expect_ok("list_pipeline_links (by pipeline)", "list_pipeline_links",
                  {"pipeline_id": fx["pipeline"]["id"]})
    expect_ok("ready_steps", "ready_steps", {})
    expect_ok("search_library_papers", "search_library_papers", {"query": "a", "limit": 5})
    expect_ok("search_library_papers (empty query returns all)", "search_library_papers",
              {"query": "", "limit": 3})
    expect_soft("search_papers (Europe PMC)", "search_papers",
                {"query": "CRISPR Cas9", "max_results": 2})
    expect_soft("lookup_doi (Crossref)", "lookup_doi", {"doi": "10.1038/nature12373"})
    expect_soft("web_search (Bing RSS)", "web_search", {"query": "CRISPR Cas9", "max_results": 2})
    expect_soft("fetch_url (example.com)", "fetch_url", {"url": "https://example.com"})
    expect_error("fetch_url (bad scheme)", "fetch_url", {"url": "ftp://example.com"})


def _find_binding_partner(fx):
    """Return (primer_name, plasmid_name, partner_name) for a real
    primer/plasmid/partner triple, or None if the library has none.
    Partner entries carry the plasmid, so take both names from the
    partner record (primer_bindings uses key 'plasmid', partners use
    'plasmid_name' / 'partner_name')."""
    if not fx.get("primer"):
        return None
    _ok, _text, partners = run_tool(
        "primer_pair_partners", {"primer": fx["primer"]["name"], "max_results": 3})
    if not isinstance(partners, dict) or not partners.get("partners"):
        return None
    first = partners["partners"][0]
    plasmid, partner = first.get("plasmid_name"), first.get("partner_name")
    if not plasmid or not partner:
        return None
    return fx["primer"]["name"], plasmid, partner


def test_primer_tools(fx):
    print("\n=== Primer tools ===")
    if need("find_primer", fx, "primer"):
        expect_ok("find_primer (real)", "find_primer", {"primer": fx["primer"]["name"]})
    expect_error("find_primer (unknown)", "find_primer", {"primer": "ZZZZNOTAPRIMER"})
    if need("primer_bindings", fx, "primer"):
        expect_ok("primer_bindings (real)", "primer_bindings", {"primer": fx["primer"]["name"]})
    if need("existing_primer_pairs", fx, "primer"):
        expect_ok("existing_primer_pairs (real)", "existing_primer_pairs",
                  {"primer": fx["primer"]["name"]})
    if need("primer_pair_partners", fx, "primer"):
        expect_ok("primer_pair_partners (real, capped)", "primer_pair_partners",
                  {"primer": fx["primer"]["name"], "max_results": 3})
    triple = _find_binding_partner(fx)
    if triple:
        a, plasmid, b = triple
        expect_ok("analyse_primer_pair (real triple)", "analyse_primer_pair",
                  {"primer_a": a, "primer_b": b, "plasmid": plasmid})
        expect_ok("gel_expected pcr (real triple)", "gel_expected",
                  {"dna_kind": "plasmid", "dna": plasmid, "mode": "pcr",
                   "primer_a": a, "primer_b": b})
    else:
        report(SKIP, "analyse_primer_pair", "no primer with a binding plasmid and a partner")
        report(SKIP, "gel_expected pcr", "no primer with a binding plasmid and a partner")


def test_knowledge_tools(fx):
    print("\n=== Knowledge tools ===")
    for key, kind in (("primer", "primer"), ("plasmid", "plasmid"),
                      ("gblock", "gblock"), ("part", "part")):
        if need(f"find_dna {kind}", fx, key):
            expect_ok(f"find_dna ({kind})", "find_dna",
                      {"kind": kind, "name": fx[key]["name"]})
    expect_error("find_dna (unknown)", "find_dna", {"kind": "primer", "name": "ZZZZNOTDNA"})
    expect_error("find_dna (bad kind)", "find_dna", {"kind": "virus", "name": "x"})
    for kind in ("primer", "plasmid", "gblock", "part", "kitpart"):
        result = expect_ok(f"list_dna ({kind})", "list_dna", {"kind": kind, "limit": 5})
        if result and not isinstance(result.get("entries"), list):
            report(FAIL, f"list_dna ({kind}) shape", "entries is not a list")
    expect_error("list_dna (bad kind)", "list_dna", {"kind": "virus"})
    for kind in ("plasmid", "primer", "gblock"):
        expect_ok(f"next_free_name ({kind})", "next_free_name", {"kind": kind})
    expect_error("next_free_name (bad kind)", "next_free_name", {"kind": "part"})
    if need("get_protocol", fx, "protocol"):
        expect_ok("get_protocol (real)", "get_protocol", {"protocol": fx["protocol"]["title"]})
    expect_error("get_protocol (unknown)", "get_protocol", {"protocol": "ZZZZNOTAPROTOCOL"})
    expect_ok("sanger_summaries", "sanger_summaries", {})
    if need("get_sanger_batch", fx, "sanger_batch"):
        expect_ok("get_sanger_batch (real)", "get_sanger_batch",
                  {"batch_id": fx["sanger_batch"]["batch_id"]})
    expect_error("get_sanger_batch (unknown)", "get_sanger_batch", {"batch_id": "batch_nope"})
    if need("primer_tm", fx, "primer"):
        expect_ok("primer_tm (real)", "primer_tm", {"primer": fx["primer"]["name"]})
        expect_ok("primer_complexity (real)", "primer_complexity",
                  {"primer": fx["primer"]["name"]})
    expect_error("primer_tm (bad polymerase)", "primer_tm",
                 {"primer": fx["primer"]["name"] if fx.get("primer") else "x",
                  "polymerase": "not-a-polymerase"})
    if need("get_project_summary", fx, "project"):
        result = expect_ok("get_project_summary (real)", "get_project_summary",
                           {"project": fx["project"]})
        if result and "found" not in result:
            report(FAIL, "get_project_summary shape", "no 'found' key")
    expect_ok("open_reminders", "open_reminders", {})
    expect_ok("upcoming_plans", "upcoming_plans", {"days": 21})
    if need("get_plan", fx, "plan"):
        expect_ok("get_plan (real)", "get_plan", {"plan": fx["plan"]["name"]})
        if len(fx.get("plan_versions") or []) >= 2:
            v1, v2 = fx["plan_versions"][0], fx["plan_versions"][1]
            expect_ok("diff_plan (two versions)", "diff_plan",
                      {"plan": fx["plan"]["name"],
                       "from_version": v1["version_no"], "to_version": v2["version_no"]})
        else:
            report(SKIP, "diff_plan", "plan has fewer than 2 versions")
    expect_error("get_plan (unknown)", "get_plan", {"plan": "ZZZZNOTAPlan"})
    if need("gel_expected asis", fx, "plasmid"):
        expect_ok("gel_expected (asis)", "gel_expected",
                  {"dna_kind": "plasmid", "dna": fx["plasmid"]["name"]})
        expect_ok("gel_expected (BsaI digest)", "gel_expected",
                  {"dna_kind": "plasmid", "dna": fx["plasmid"]["name"],
                   "mode": "digest", "enzymes": ["BsaI"]})
    expect_error("gel_expected (bad kind)", "gel_expected",
                 {"dna_kind": "virus", "dna": "x"})
    expect_ok("hours_summary", "hours_summary", {"days": 7})
    if fx.get("gblock"):
        expect_soft("codon_cai (gBlock)", "codon_cai",
                    {"dna": {"kind": "gblock", "ref": fx["gblock"]["name"]}})
    elif fx.get("plasmid"):
        expect_soft("codon_cai (plasmid)", "codon_cai",
                    {"dna": {"kind": "plasmid", "ref": fx["plasmid"]["name"]}})
    else:
        report(SKIP, "codon_cai", "no gBlock or plasmid fixture")


# ── Section 3: harness (needs the model) ─────────────────────────────────────

def _model_ready():
    try:
        with httpx.Client(timeout=5) as client:
            resp = client.get(f"{_base_url()}/health", headers=_cf_headers())
        return resp.status_code == 200
    except httpx.HTTPError:
        return False


def test_harness(fx):
    print("\n=== Harness (model) ===")
    if not _model_ready():
        print(f"Model at {_base_url()} is not ready — wake/start it first, then re-run.")
        return 2
    known = {spec["function"]["name"] for spec in agent.TOOL_SPECS_ALL}
    primer_name = fx["primer"]["name"] if fx.get("primer") else None
    questions = []
    if primer_name:
        questions.append((f"Which plasmids does {primer_name} bind to?", True))
    questions.append(("What should the next plasmid be called?", False))
    questions.append(("Which plasmids does ZZZZNOTAPRIMER bind to?", False))
    for question, expect_trace in questions:
        try:
            result = agent._run_harness(question)
        except LLMUnavailable as e:
            report(FAIL, f"harness: {question[:50]}...", f"LLMUnavailable: {e}")
            continue
        except Exception as e:
            report(FAIL, f"harness: {question[:50]}...", f"{type(e).__name__}: {e}")
            continue
        if not result.get("answer"):
            report(FAIL, f"harness: {question[:50]}...", "empty answer")
            continue
        unknown = {t["tool"] for t in result.get("trace", [])} - known
        if unknown:
            report(FAIL, f"harness: {question[:50]}...", f"trace used unknown tools: {sorted(unknown)}")
            continue
        if expect_trace and not result.get("trace"):
            report(FAIL, f"harness: {question[:50]}...", "expected tool use, trace is empty")
            continue
        report(PASS, f"harness: {question[:50]}...", f"rounds={result.get('rounds')}")
        if "ZZZZNOTAPRIMER" in question and "not" not in result["answer"].lower():
            report(WARN, f"harness: {question[:50]}...",
                   "answer does not clearly say not found")
    return 0


def test_http():
    print("\n=== HTTP endpoint ===")
    base = os.getenv("LAB_AGENT_URL", "http://localhost:3003").rstrip("/")
    try:
        with httpx.Client(timeout=agent.TIMEOUT_SECONDS + 60) as client:
            resp = client.post(f"{base}/api/lab-agent/chat",
                               json={"message": "List my projects."})
    except httpx.HTTPError as e:
        report(FAIL, "HTTP /api/lab-agent/chat", f"unreachable: {e}")
        return
    if resp.status_code != 200:
        report(FAIL, "HTTP /api/lab-agent/chat", f"HTTP {resp.status_code}: {resp.text[:200]}")
        return
    try:
        data = resp.json()
        assert data.get("answer") and isinstance(data.get("trace"), list)
        report(PASS, "HTTP /api/lab-agent/chat", f"rounds={data.get('rounds')}")
    except Exception as e:
        report(FAIL, "HTTP /api/lab-agent/chat", f"bad payload: {e}")


def main():
    parser = argparse.ArgumentParser(description="Test the lab_agent harness")
    parser.add_argument("--tools-only", action="store_true",
                        help="skip the model-dependent harness section")
    parser.add_argument("--harness-only", action="store_true",
                        help="skip spec/tool tests, run harness only")
    parser.add_argument("--http", action="store_true",
                        help="also POST once to /api/lab-agent/chat")
    args = parser.parse_args()
    print(f"lab_agent test — model {_model()} at {_base_url()}")
    fx = fixtures()
    if not args.harness_only:
        test_specs()
        test_base_tools(fx)
        test_primer_tools(fx)
        test_knowledge_tools(fx)
    if not args.tools_only:
        rc = test_harness(fx)
        if args.http:
            test_http()
        if rc == 2 and COUNTS[FAIL] == 0:
            return 2
    print("\n=== SUMMARY ===")
    for status in (PASS, WARN, SKIP, FAIL):
        print(f"  {status}: {COUNTS[status]}")
    return 1 if COUNTS[FAIL] else 0


if __name__ == "__main__":
    sys.exit(main())
