"""Lab agent tools — read-only lookups the model may call.

Each tool wraps an existing feature function (lazy-imported, like
features/ask_llm does for workflow) or a free, no-key external API:
Europe PMC for literature, Bing RSS for general web search. Nothing
here writes to the database. execute_tool() turns one tool_call into
a JSON string for the next round, guarding against bad arguments,
unknown tools, exceptions, and oversized results.
"""
import html as html_lib
import json
import re
import urllib.parse
import xml.etree.ElementTree as ET

import httpx
from fastapi import HTTPException

from core.database import get_db

MAX_TOOL_RESULT_CHARS = 16000
EXTERNAL_TIMEOUT_SECONDS = 15
_USER_AGENT = "lab-notes/1.0"
_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def _error(message):
    return {"error": message}


def _as_str(value, default=""):
    return value.strip() if isinstance(value, str) else default


def _as_int(value, default=None, lo=None, hi=None):
    try:
        out = int(value)
    except (TypeError, ValueError):
        return default
    if lo is not None:
        out = max(lo, out)
    if hi is not None:
        out = min(hi, out)
    return out


def _opt_int(value):
    return _as_int(value, None)


def _cap(value, limit):
    return value[:limit] if len(value) > limit else value


def _strip_html(raw):
    text = re.sub(r"<script.*?>.*?</script>", "", raw or "", flags=re.DOTALL)
    text = re.sub(r"<style.*?>.*?</style>", "", text, flags=re.DOTALL)
    text = re.sub(r"<[^>]+>", " ", text)
    return re.sub(r"\s+", " ", html_lib.unescape(text)).strip()


def _json_text(obj):
    try:
        return json.dumps(obj, default=str)
    except Exception:
        return json.dumps({"error": "result could not be serialised"})


# ── Lab notebook ─────────────────────────────────────────────────────────────

def _tool_search_all(query, limit=10):
    q = _as_str(query)
    if not q:
        return _error("query is required")
    from features.search.router import global_search
    return global_search(q=q, limit=_as_int(limit, 10, 1, 20))


def _tool_get_entry(entry_id):
    eid = _opt_int(entry_id)
    if eid is None:
        return _error("entry_id must be an integer")
    from features.entries.router import get_entry as _get_entry
    try:
        return _get_entry(eid)
    except HTTPException as e:
        return _error(str(e.detail))


def _tool_list_projects():
    from features.projects.router import list_projects as _list_projects
    data = _list_projects()
    return {"projects": [
        {
            "name": p.get("name"),
            "description": p.get("description", ""),
            "day_count": p.get("day_count", 0),
            "entry_count": p.get("entry_count", 0),
            "dna_count": p.get("dna_count", 0),
            "color_override": p.get("color_override"),
        }
        for p in data.get("projects", [])
    ]}


def _tool_get_project_context(projects):
    if not isinstance(projects, list) or not projects:
        return _error("projects must be a non-empty list of project names")
    names = [_as_str(p) for p in projects if _as_str(p)]
    if not names:
        return _error("projects must be a non-empty list of project names")
    if len(names) > 3:
        return _error("at most 3 projects per call")
    from features.ask_llm.router import build_project_context
    return build_project_context(names)


def _tool_get_workflow_day(date, project=""):
    d = _as_str(date)
    if not _DATE_RE.match(d):
        return _error("date must be YYYY-MM-DD")
    with get_db() as conn:
        row = conn.execute(
            "SELECT content, planning_content, analysis_content, dna_content "
            "FROM day_documents WHERE date=?", (d,)).fetchone()
    if not row:
        return {"date": d, "found": False}
    cols = {c: (row[c] or "") for c in
            ("content", "planning_content", "analysis_content", "dna_content")}
    if project:
        # Lazy import, same pattern as features/ask_llm.
        from features.workflow.router import (
            _extract_blocks_html_for_group, html_to_plain_text,
        )
        out = {}
        for col, raw in cols.items():
            blocks = []
            for raw_block in _extract_blocks_html_for_group(raw, project):
                text = html_to_plain_text(raw_block).strip()
                if text:
                    blocks.append(text)
            if blocks:
                out[col] = "\n".join(blocks)
        return {"date": d, "project": project, "found": True, "columns": out}
    return {
        "date": d, "project": None, "found": True,
        "columns": {col: _strip_html(raw) for col, raw in cols.items()
                    if _strip_html(raw)},
    }


# ── Pipelines ────────────────────────────────────────────────────────────────

def _tool_list_pipelines():
    from features.pipeline.router import list_pipelines as _list_pipelines
    return _list_pipelines()


def _tool_get_pipeline(pipeline_id):
    pid = _opt_int(pipeline_id)
    if pid is None:
        return _error("pipeline_id must be an integer")
    from features.pipeline.router import get_pipeline as _get_pipeline
    try:
        return _get_pipeline(pid)
    except HTTPException as e:
        return _error(str(e.detail))


def _tool_list_pipeline_links(pipeline_id=None, step_id=None, run_key=None):
    from features.pipeline_plus.router import list_links as _list_links
    return _list_links(
        step_id=_opt_int(step_id),
        pipeline_id=_opt_int(pipeline_id),
        run_key=_as_str(run_key) or None,
    )


def _tool_ready_steps(project=""):
    from features.pipeline_plus.router import ready_steps as _ready_steps
    return _ready_steps(project=_as_str(project))


# ── Papers ───────────────────────────────────────────────────────────────────

def _tool_search_library_papers(query, limit=10):
    q = _as_str(query)
    if not q:
        return _error("query is required")
    from features.papers.router import list_papers as _list_papers
    return _list_papers(q=q, limit=_as_int(limit, 10, 1, 20))


def _tool_search_papers(query, max_results=5):
    q = _as_str(query)
    if not q:
        return _error("query is required")
    n = _as_int(max_results, 5, 1, 10)
    try:
        with httpx.Client(timeout=EXTERNAL_TIMEOUT_SECONDS,
                          headers={"User-Agent": _USER_AGENT}) as client:
            resp = client.get(
                "https://www.ebi.ac.uk/europepmc/webservices/rest/search",
                params={"query": q, "format": "json", "pageSize": n,
                        "resultType": "core"},
            )
    except httpx.HTTPError as e:
        return _error(f"Europe PMC request failed: {e}")
    if resp.status_code != 200:
        return _error(f"Europe PMC returned HTTP {resp.status_code}")
    try:
        data = resp.json()
    except ValueError:
        return _error("Europe PMC returned invalid JSON")
    results = []
    for r in (data.get("resultList") or {}).get("result") or []:
        if not isinstance(r, dict):
            continue
        doi = r.get("doi") or ""
        results.append({
            "title": r.get("title") or "",
            "authors": r.get("authorString") or "",
            "journal": ((r.get("journalInfo") or {}).get("journal") or {}).get("title", ""),
            "year": r.get("pubYear") or "",
            "doi": doi,
            "url": f"https://doi.org/{doi}" if doi else "",
            "abstract": _cap(_as_str(r.get("abstractText")), 1000),
        })
    return {"source": "Europe PMC", "query": q, "results": results}


def _tool_lookup_doi(doi):
    d = _as_str(doi)
    if not d:
        return _error("doi is required")
    from features.papers.router import _fetch_crossref
    try:
        return _fetch_crossref(d)
    except HTTPException as e:
        return _error(str(e.detail))


# ── Web ──────────────────────────────────────────────────────────────────────

def _tool_web_search(query, max_results=5):
    q = _as_str(query)
    if not q:
        return _error("query is required")
    n = _as_int(max_results, 5, 1, 10)
    try:
        with httpx.Client(timeout=EXTERNAL_TIMEOUT_SECONDS,
                          headers={"User-Agent": _USER_AGENT}) as client:
            resp = client.get(
                "https://www.bing.com/search",
                params={"q": q, "format": "rss"},
            )
    except httpx.HTTPError as e:
        return _error(f"web search failed: {e}")
    if resp.status_code != 200:
        return _error(f"web search returned HTTP {resp.status_code}")
    try:
        root = ET.fromstring(resp.text)
    except ET.ParseError:
        return _error("web search returned unparsable results")
    results = []
    for item in root.findall(".//item")[:n]:
        title = _strip_html(item.findtext("title") or "")
        link = _as_str(item.findtext("link"))
        if title and link:
            results.append({
                "title": title,
                "url": link,
                "snippet": _cap(_strip_html(item.findtext("description") or ""), 400),
            })
    return {"source": "Bing RSS", "query": q, "results": results}


def _tool_fetch_url(url):
    u = _as_str(url)
    parsed = urllib.parse.urlparse(u)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        return _error("url must be an http(s) URL")
    try:
        with httpx.Client(timeout=EXTERNAL_TIMEOUT_SECONDS, follow_redirects=True,
                          headers={"User-Agent": _USER_AGENT}) as client:
            resp = client.get(u)
    except httpx.HTTPError as e:
        return _error(f"fetch failed: {e}")
    if resp.status_code != 200:
        return _error(f"fetch returned HTTP {resp.status_code}")
    return {"url": str(resp.url), "status": resp.status_code,
            "text": _cap(_strip_html(resp.text), 6000)}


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


TOOL_SPECS = [
    _fn("search_all",
        "Search the lab notes (notebook entries, protocols, primers, "
        "plasmids, gBlocks, kit parts, parts) by keyword. Start here for "
        "lab-data questions; follow hits with get_entry for full text.",
        {"query": {"type": "string", "description": "Keywords, e.g. 'MR84' or 'gel purification'"},
         "limit": {"type": "integer", "description": "Maximum results", "default": 10}},
        ["query"]),
    _fn("get_entry",
        "Read one notebook entry in full (notes, results, yields, issues) "
        "by its id, from search_all or elsewhere.",
        {"entry_id": {"type": "integer", "description": "Entry id"}},
        ["entry_id"]),
    _fn("list_projects",
        "List all known projects with their entry/day/DNA counts. Use "
        "this to resolve a project name before get_project_context.",
        {}, []),
    _fn("get_project_context",
        "Get a project's full history: notebook entries plus workflow "
        "day documents tagged with the project. Use for 'what happened "
        "in project X' questions. At most 3 projects per call.",
        {"projects": {"type": "array", "items": {"type": "string"},
                      "description": "Project names (max 3)"}},
        ["projects"]),
    _fn("get_workflow_day",
        "Read one Workflow day (YYYY-MM-DD) as plain text. Pass project "
        "to return only blocks tagged with that project.",
        {"date": {"type": "string", "description": "Day, YYYY-MM-DD"},
         "project": {"type": "string", "description": "Optional project filter"}},
        ["date"]),
    _fn("list_pipelines",
        "List all pipelines (id, name, description). Use before "
        "get_pipeline.",
        {}, []),
    _fn("get_pipeline",
        "Read one pipeline in full: steps (name, status, protocol_id, "
        "output, depends, project, dna) and edges between steps.",
        {"pipeline_id": {"type": "integer", "description": "Pipeline id"}},
        ["pipeline_id"]),
    _fn("list_pipeline_links",
        "List links between pipeline steps and Workflow protocol runs "
        "(run_date, protocol_title, uses, state, mode). Filter by "
        "pipeline_id, step_id, or run_key.",
        {"pipeline_id": {"type": "integer"},
         "step_id": {"type": "integer"},
         "run_key": {"type": "string"}},
        []),
    _fn("ready_steps",
        "List pipeline steps that are not done, name a protocol, and "
        "have all upstream steps done — i.e. ready to run next.",
        {"project": {"type": "string", "description": "Optional project filter"}},
        []),
    _fn("search_library_papers",
        "Search the local paper library (title, authors, journal, DOI) "
        "the user has already saved. Check this before search_papers.",
        {"query": {"type": "string"},
         "limit": {"type": "integer", "default": 10}},
        ["query"]),
    _fn("search_papers",
        "Search the literature via Europe PMC (biomedical focus) for "
        "titles, authors, journals, DOIs and abstracts. Use instead of "
        "answering literature questions from memory.",
        {"query": {"type": "string", "description": "Search terms"},
         "max_results": {"type": "integer", "default": 5}},
        ["query"]),
    _fn("lookup_doi",
        "Look up a DOI on Crossref for title, authors, journal, year, "
        "URL and abstract.",
        {"doi": {"type": "string", "description": "DOI, e.g. 10.1234/example"}},
        ["doi"]),
    _fn("web_search",
        "General web search (Bing). Snippets only and untrusted — follow "
        "promising results with fetch_url before stating facts from them.",
        {"query": {"type": "string"},
         "max_results": {"type": "integer", "default": 5}},
        ["query"]),
    _fn("fetch_url",
        "Fetch a URL (http/https only) and return its text, HTML stripped. "
        "Use to verify a web_search result or read a specific page.",
        {"url": {"type": "string"}},
        ["url"]),
]

_DISPATCH = {
    "search_all": _tool_search_all,
    "get_entry": _tool_get_entry,
    "list_projects": _tool_list_projects,
    "get_project_context": _tool_get_project_context,
    "get_workflow_day": _tool_get_workflow_day,
    "list_pipelines": _tool_list_pipelines,
    "get_pipeline": _tool_get_pipeline,
    "list_pipeline_links": _tool_list_pipeline_links,
    "ready_steps": _tool_ready_steps,
    "search_library_papers": _tool_search_library_papers,
    "search_papers": _tool_search_papers,
    "lookup_doi": _tool_lookup_doi,
    "web_search": _tool_web_search,
    "fetch_url": _tool_fetch_url,
}


def execute_tool(name, arguments):
    """Execute one tool_call. Returns (text, truncated, ok): text is the
    JSON string to feed back as a role: 'tool' message. Never raises."""
    try:
        args = json.loads(arguments) if isinstance(arguments, str) else arguments
    except (TypeError, ValueError):
        return _json_text(_error("tool arguments were not valid JSON")), False, False
    if not isinstance(args, dict):
        return _json_text(_error("tool arguments must be a JSON object")), False, False
    fn = _DISPATCH.get(name)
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
