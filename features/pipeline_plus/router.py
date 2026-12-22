"""Pipeline plus (pipeline-plus v2): fields, check-off, layout, text import, and the link to Workflow runs.

Steps get: output (what the step makes), depends (what it needs, as words), project (default: the pipeline's name), dna (names it uses, JSON list), done_at.
  PATCH /api/pipelines/{pid}/steps/{sid}/fields   {output, depends, project, dna, notes}
  POST  /api/pipelines/{pid}/steps/{sid}/done     {done}                      ticks a step off (and its reminder)
  POST  /api/pipelines/{pid}/positions            {positions: [{id, x, y}]}   one call for a whole layout
  GET   /api/pipeline-tools/claude-template       the text to paste into a Claude chat (it lists YOUR protocol names)
  POST  /api/pipeline-tools/parse-text            {text} -> steps / edges / warnings, protocols matched by name
  POST  /api/pipeline-tools/import                {pipeline_id | name, steps, edges}   adds them  (these three are under /pipeline-tools/ because /pipelines/{pid} would swallow them)
Links between a step and a Workflow run (pipeline_run_links):
  POST  /api/pipeline-links/run-finished          a run was saved: complete the planned link, or MATCH it to a step automatically
  POST  /api/pipeline-links/link                  {step_id, run_key, ..., state}  link by hand ('planned' until the run is saved, or 'done')
  GET   /api/pipeline-links?step_id= | ?pipeline_id= | ?run_key=
  GET   /api/pipeline-links/candidates?protocol_id=&project=&uses=a,b            the steps a run could be linked to, best first
  GET   /api/pipeline-links/recent-runs?protocol_id=&days=                        finished runs (for linking from the pipeline side)
  DELETE /api/pipeline-links/{id}?reopen=1
Matching (automatic): an OPEN step with the same protocol, whose project (or the pipeline's name) is the run's project, and whose "uses" names all appear in what the run used (MR84 satisfies 84).
When exactly one step is best, the run is linked and the step ticked; when several tie, nothing is guessed and the candidates are returned for a choice.
A finished run's block in the Workflow document gets a link back to the step (a plain <a class="wf-pl-link" href="#pipeline/PID/SID">: the sanitiser keeps those).
"""
import json
import re
from datetime import datetime, date
from typing import List, Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from core.database import get_db, register_seed, register_table, ensure_column

for _c, _t in (("strand", "TEXT NOT NULL DEFAULT ''"), ("output", "TEXT NOT NULL DEFAULT ''"), ("depends", "TEXT NOT NULL DEFAULT ''"), ("project", "TEXT NOT NULL DEFAULT ''"), ("dna", "TEXT NOT NULL DEFAULT '[]'"), ("done_at", "TEXT DEFAULT NULL")):
    register_seed(lambda conn, c=_c, t=_t: ensure_column(conn, "pipeline_steps", c, t))

register_table("pipeline_run_links", """CREATE TABLE IF NOT EXISTS pipeline_run_links (
    id INTEGER PRIMARY KEY AUTOINCREMENT, step_id INTEGER NOT NULL, pipeline_id INTEGER NOT NULL, run_key TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'done', mode TEXT NOT NULL DEFAULT 'manual', protocol_id INTEGER, protocol_title TEXT NOT NULL DEFAULT '',
    project TEXT NOT NULL DEFAULT '', uses TEXT NOT NULL DEFAULT '[]', run_date TEXT NOT NULL DEFAULT '', created TEXT NOT NULL,
    UNIQUE(step_id, run_key))""")

router = APIRouter(prefix="/api", tags=["pipeline_plus"])


def _ensure(conn):
    for c, t in (("strand", "TEXT NOT NULL DEFAULT ''"), ("output", "TEXT NOT NULL DEFAULT ''"), ("depends", "TEXT NOT NULL DEFAULT ''"), ("project", "TEXT NOT NULL DEFAULT ''"), ("dna", "TEXT NOT NULL DEFAULT '[]'"), ("done_at", "TEXT DEFAULT NULL")):
        ensure_column(conn, "pipeline_steps", c, t)


def _names(v):
    """A list of names from a list, or text separated by commas / semicolons / 'and' / line breaks."""
    if isinstance(v, list):
        items = v
    else:
        items = re.split(r"[,;\n]|\band\b|&|\+", str(v or ""))
    out = []
    for x in items:
        x = re.sub(r"^\s*(primers?|plasmids?|templates?|gblocks?|dna)\b[:\s]*", "", str(x).strip(), flags=re.I).strip(" .")
        if x and x.lower() not in ("none", "n/a", "-") and x not in out:
            out.append(x)
    return out


# ---------------------------------------------------------------- fields, done, positions
class FieldsBody(BaseModel):
    output: Optional[str] = None
    depends: Optional[str] = None
    project: Optional[str] = None
    dna: Optional[object] = None
    notes: Optional[str] = None


@router.patch("/pipelines/{pid}/steps/{sid}/fields")
def set_fields(pid: int, sid: int, body: FieldsBody):
    with get_db() as conn:
        _ensure(conn)
        if not conn.execute("SELECT 1 FROM pipeline_steps WHERE id=? AND pipeline_id=?", (sid, pid)).fetchone():
            raise HTTPException(404, "Step not found")
        sets, vals = [], []
        for k in ("output", "depends", "project", "notes"):
            v = getattr(body, k)
            if v is not None:
                sets.append("%s=?" % k); vals.append(str(v).strip())
        if body.dna is not None:
            sets.append("dna=?"); vals.append(json.dumps(_names(body.dna)))
        if sets:
            conn.execute("UPDATE pipeline_steps SET %s WHERE id=?" % ",".join(sets), vals + [sid])
            conn.commit()
        return dict(conn.execute("SELECT * FROM pipeline_steps WHERE id=?", (sid,)).fetchone())


def _set_done(conn, sid, done):
    now = datetime.utcnow().isoformat()
    conn.execute("UPDATE pipeline_steps SET status=?, done_at=? WHERE id=?", ("done" if done else "pending", now if done else None, sid))
    conn.execute("UPDATE reminders SET done=? WHERE pipeline_step_id=?", (1 if done else 0, sid))


class DoneBody(BaseModel):
    done: bool = True


@router.post("/pipelines/{pid}/steps/{sid}/done")
def step_done(pid: int, sid: int, body: DoneBody):
    with get_db() as conn:
        _ensure(conn)
        if not conn.execute("SELECT 1 FROM pipeline_steps WHERE id=? AND pipeline_id=?", (sid, pid)).fetchone():
            raise HTTPException(404, "Step not found")
        _set_done(conn, sid, body.done)
        conn.commit()
        return dict(conn.execute("SELECT * FROM pipeline_steps WHERE id=?", (sid,)).fetchone())


class Pos(BaseModel):
    id: int
    x: float
    y: float


class PosBody(BaseModel):
    positions: List[Pos]


@router.post("/pipelines/{pid}/positions")
def set_positions(pid: int, body: PosBody):
    with get_db() as conn:
        for p in body.positions:
            conn.execute("UPDATE pipeline_steps SET pos_x=?, pos_y=? WHERE id=? AND pipeline_id=?", (p.x, p.y, p.id, pid))
        conn.commit()
    return {"ok": True, "n": len(body.positions)}


# ---------------------------------------------------------------- the Claude template and the text import
def _protocol_titles(conn):
    try:
        return [r["title"] for r in conn.execute("SELECT title FROM protocols ORDER BY title").fetchall() if r["title"]]
    except Exception:
        return []


def _prefixes(conn):
    try:
        s = conn.execute("SELECT primer_prefix, plasmid_prefix FROM dna_settings WHERE id=1").fetchone()
    except Exception:
        s = None
    return (s["primer_prefix"] if s and s["primer_prefix"] else "MR"), (s["plasmid_prefix"] if s and s["plasmid_prefix"] else "pMR")


TEMPLATE = """I am planning an experiment and want it written as a PIPELINE of steps that I can paste straight into my lab notebook app. Please reply with ONLY the pipeline in the plain-text format below (no tables, no markdown headings, no commentary before or after).

Format, repeated for every step:

PIPELINE: <short name>
GOAL: <one line>

STEP 1: <short step title>
PROTOCOL: <one of my protocol names below, exactly as written, or leave out if none fits>
PROJECT: <project name, if I gave one>
USES: <the DNA / materials this step uses, comma separated, e.g. ER1, MR84, MR85>
NEEDS: <what must be ready before this step, in words>
OUTPUT: <what this step produces, in words>
AFTER: <numbers of the steps that must be finished first, comma separated, or none>
STRAND: <only when some steps run in parallel with others: a short name for the branch this step belongs to, the same name on every step of that branch; leave the line out otherwise>
NOTES: <anything else worth knowing: temperatures, times, controls>

STEP 2: ...

Rules:
- Number the steps from 1, one block per step, a blank line between blocks. Keep each line on one line.
- Put a step per bench action (a PCR, a gel, a digest, a ligation, a transformation, a miniprep, a sequencing submission...), and give waiting times their own step.
- AFTER lists step numbers only (for example "1, 3"). The first step has "none".
- USES: give the actual names I use (primers {primer_example}, plasmids like {plasmid_example}); do not invent names. If you do not know them, write what is needed in words, for example "forward primer for the insert".
- OUTPUT should say what the next step receives, for example "gel-purified ER1 insert, about 1.2 kb".
- If parts of the work run in parallel (for example one construct is cloned while another is prepared), give each parallel branch its own STRAND: name. Do NOT put strand labels in step titles or in GOAL, and do not write a list of the strands anywhere.
{protocols}{project}
MY EXPERIMENT:
<describe what you want to do here>
"""


@router.get("/pipeline-tools/claude-template")
def claude_template(pipeline_id: Optional[int] = None):
    with get_db() as conn:
        titles = _protocol_titles(conn)
        pm, plm = _prefixes(conn)
        proj = ""
        if pipeline_id:
            r = conn.execute("SELECT name FROM pipelines WHERE id=?", (pipeline_id,)).fetchone()
            if r:
                proj = r["name"]
    prot = ("\nMY PROTOCOLS (use these names exactly in PROTOCOL: lines):\n" + "\n".join("- " + t for t in titles) + "\n") if titles else ""
    pj = ("\nPROJECT NAME TO USE: %s\n" % proj) if proj else ""
    return {"template": TEMPLATE.format(protocols=prot, project=pj, primer_example="%s84, %s85" % (pm, pm), plasmid_example="%s12" % plm), "protocols": titles}


_KEYS = {
    "protocol": ("protocol", "protocols", "protocol name"), "project": ("project", "group"), "uses": ("uses", "use", "dna", "primers", "materials", "reagents", "templates"),
    "depends": ("needs", "need", "depends", "dependency", "dependencies", "requires", "inputs", "input", "prerequisites"), "output": ("output", "outputs", "produces", "result", "yields"),
    "after": ("after", "depends on", "follows", "previous", "previous steps", "prereq"), "notes": ("notes", "note", "details", "description", "conditions"),
    "strand": ("strand", "lane", "track", "branch"),
}
_KEYMAP = {alias: k for k, al in _KEYS.items() for alias in al}
_STEP = re.compile(r"^\s*(?:#{1,4}\s*)?(?:\*\*)?\s*step\s*(\d+)\s*[:.\)\-–]?\s*(?:\*\*)?\s*(.*?)\s*(?:\*\*)?\s*$", re.I)
_STEP_NUM = re.compile(r"^\s*(?:#{1,4}\s*)?(?:\*\*)?(\d+)\s*[.\):]\s+(.+?)(?:\*\*)?\s*$")
_KV = re.compile(r"^\s*(?:[-*•]\s*)?(?:\*\*)?([A-Za-z][A-Za-z ]{1,24}?)(?:\*\*)?\s*[:=]\s*(?:\*\*)?\s*(.*?)\s*$")


def _norm(s):
    return re.sub(r"[^a-z0-9]+", " ", (s or "").lower()).strip()


def match_protocol(name, protos):
    """-> (protocol_id | None, 'exact' | 'fuzzy' | 'none'); protos = [(id, title)]."""
    n = _norm(name)
    if not n:
        return None, "none"
    for pid, t in protos:
        if _norm(t) == n:
            return pid, "exact"
    best, bs = None, 0.0
    nt = set(n.split())
    for pid, t in protos:
        tt = _norm(t)
        ts = set(tt.split())
        if not ts:
            continue
        score = len(nt & ts) / float(len(nt | ts))
        if n in tt or tt in n:
            score = max(score, 0.8)
        if score > bs:
            best, bs = pid, score
    return (best, "fuzzy") if best and bs >= 0.5 else (None, "none")


def _after_list(s, nsteps):
    txt = (s or "").lower()
    if re.search(r"\b(none|n/?a|start|first)\b", txt) and not re.search(r"\d", txt):
        return []
    return [int(x) for x in re.findall(r"\d+", txt)]


# ---- strands (pipeline-strands): parallel branches of a pipeline ----
# A reply from Claude may tag steps with a strand ("[Strand A] Overnights ...", "STRAND: Cloning"). The tag is taken out of the step name (the strand is kept as its own field), the
# sentences about strands are taken out of the description, and an imported pipeline is laid out as LANES (one row per strand, time running left to right) instead of one long snake.
_STRAND_TAG = re.compile(r"^\s*[\[(]\s*(?:strand|lane|branch|track)\s*[:\-]?\s*([^\])]{1,40}?)\s*[\])]\s*[:\-\u2013]?\s*", re.I)
_STRAND_LEAD = re.compile(r"^\s*(?:strand|lane|branch|track)\s+([A-Za-z0-9]{1,3})\s*[:\-\u2013]\s+", re.I)
_STRAND_TAIL = re.compile(r"\s*[\[(]\s*(?:strand|lane|branch|track)\s*[:\-]?\s*([^\])]{1,40}?)\s*[\])]\s*$", re.I)
_STRAND_SENT = re.compile(r"\bstrands?\s+[A-Z0-9]\b|\bstrands\b|\b(?:each|every|the)\s+strand\b", re.I)
NW, NH, LANE_X, LANE_GAP, LANE_PAD = 188, 116, 40, 54, 36               # the same numbers as the Pipeline page (node size) and its lane layout


def _split_strand(name):
    """'[Strand A] Overnights ...' -> ('Overnights ...', 'A'); no tag -> (name, '')."""
    nm = (name or "").strip()
    for rx, tail in ((_STRAND_TAG, False), (_STRAND_LEAD, False), (_STRAND_TAIL, True)):
        m = rx.search(nm) if tail else rx.match(nm)
        if m:
            rest = (nm[:m.start()] + nm[m.end():]).strip(" -\u2013:")
            return (rest or nm), m.group(1).strip()
    return nm, ""


def _clean_goal(goal):
    """Takes the sentences about strands out of the description (they become lanes, so listing them is clutter). -> (clean, removed)"""
    parts = re.split(r"(?<=[.!?])\s+", (goal or "").strip())
    keep = [p for p in parts if not _STRAND_SENT.search(p)]
    return " ".join(keep).strip(), " ".join(p for p in parts if p not in keep).strip()


def lane_layout(strands, edges):
    """strands: the strand of every step ('' = none); edges: [(from_index, to_index)].
    -> [(x, y)] per step, y from 0. Columns are the longest chain of steps a step has to wait for (so a step is always to the right of what it needs), one lane per strand in order of
    first appearance (steps without a strand last); steps of one lane that wait for the same thing are stacked inside the lane instead of overlapping."""
    n = len(strands)
    preds = [[] for _ in range(n)]
    for a, b in edges:
        if isinstance(a, int) and isinstance(b, int) and 0 <= a < n and 0 <= b < n and a != b:
            preds[b].append(a)
    depth = [0] * n
    for _ in range(n + 1):                                              # longest path by relaxation; bounded, so a loop in the connections cannot hang it
        changed = False
        for b in range(n):
            d = max((depth[a] + 1 for a in preds[b]), default=0)
            if d > depth[b] and d <= n:
                depth[b], changed = d, True
        if not changed:
            break
    order = []
    for s in strands:
        if s and s not in order:
            order.append(s)
    if any(not s for s in strands):
        order.append("")
    pos, top = [None] * n, 0
    for lane in order:
        members = [i for i in range(n) if strands[i] == lane]
        seen, rows = {}, 1
        for i in members:
            sub = seen.get(depth[i], 0)
            seen[depth[i]] = sub + 1
            rows = max(rows, sub + 1)
            pos[i] = (60 + depth[i] * (NW + LANE_X), top + sub * (NH + 30))
        top += rows * (NH + 30) - 30 + LANE_GAP
    return pos


def parse_text(text, protos):
    text = (text or "").strip()
    warnings, steps, name, goal = [], [], "", ""
    if text.startswith("```"):
        text = re.sub(r"^```\w*\n?|\n?```$", "", text).strip()
    data = None
    if text[:1] in "{[":
        try:
            data = json.loads(text)
        except ValueError:
            data = None
    if data is not None:                                              # JSON: ours, or the plan converter's
        if isinstance(data, list):
            data = {"steps": data}
        name, goal = str(data.get("name") or data.get("pipeline") or ""), str(data.get("goal") or data.get("description") or "")
        for i, s in enumerate(data.get("steps") or []):
            lps = s.get("linked_protocols"); lp = s.get("protocol") or (lps[0] if isinstance(lps, list) and lps else "")
            steps.append({"n": i + 1, "name": str(s.get("title") or s.get("name") or "Step %d" % (i + 1)), "protocol": str(lp or ""), "project": str(s.get("project") or ""),
                          "uses": _names(s.get("uses") or s.get("linked_dna") or []), "depends": str(s.get("needs") or s.get("depends") or ", ".join(s.get("materials") or [])),
                          "output": str(s.get("output") or ""), "notes": str(s.get("notes") or s.get("description") or ""), "strand": str(s.get("strand") or s.get("lane") or ""),
                          "after": [int(a) + (0 if "after" in s else 1) for a in (s.get("after") or s.get("dependencies") or []) if str(a).lstrip("-").isdigit()]})
    else:
        cur, lines = None, text.split("\n")
        use_loose = not any(_STEP.match(l) for l in lines)
        for raw in lines:
            line = raw.rstrip()
            if not line.strip():
                continue
            m = _STEP.match(line) or (_STEP_NUM.match(line) if use_loose else None)
            if m:
                nm, sd = _split_strand(m.group(2).strip(" *"))
                cur = {"n": int(m.group(1)), "name": nm, "strand": sd, "protocol": "", "project": "", "uses": [], "depends": "", "output": "", "notes": "", "after": [], "_after": ""}
                steps.append(cur); continue
            kv = _KV.match(line)
            if kv:
                k = _KEYMAP.get(kv.group(1).strip().lower())
                v = kv.group(2).strip().strip("*").strip()
                if not cur:
                    if kv.group(1).strip().lower() in ("pipeline", "name", "title"):
                        name = v
                    elif kv.group(1).strip().lower() in ("goal", "aim", "description", "objective"):
                        goal = v
                    continue
                if k == "uses":
                    cur["uses"] = _names(v)
                elif k == "after":
                    cur["_after"] = v
                elif k == "strand":
                    cur["strand"] = v
                elif k:
                    cur[k] = (cur[k] + " " + v).strip() if cur[k] else v
                continue
            if cur and not cur["notes"] and not re.match(r"^\s*(pipeline|goal)\b", line, re.I):                  # a stray line belongs to the step's notes
                cur["notes"] = line.strip()
        for s in steps:
            s["after"] = _after_list(s.pop("_after", ""), len(steps))
    if not steps:
        warnings.append("No steps were found. The reply should have lines like \"STEP 1: Title\" followed by PROTOCOL: / USES: / OUTPUT: lines.")
    numbers = {s["n"]: i for i, s in enumerate(steps)}
    edges, seen = [], set()
    for i, s in enumerate(steps):
        for a in s["after"]:
            j = numbers.get(a)
            if j is None:
                warnings.append("Step %s says it comes after step %s, which does not exist." % (s["n"], a))
            elif j != i and (j, i) not in seen:
                seen.add((j, i)); edges.append({"from": j, "to": i})
    for s in steps:
        pid, how = match_protocol(s["protocol"], protos)
        s["protocol_id"], s["protocol_match"] = pid, how
        if s["protocol"] and how == "none":
            warnings.append("Step %s: no protocol of yours is called \"%s\" (pick one in the list, or leave it unlinked)." % (s["n"], s["protocol"]))
    for s in steps:                                                    # a strand written into the title (also in JSON replies) becomes the strand field
        s.setdefault("strand", "")
        if not s["strand"]:
            s["name"], s["strand"] = _split_strand(s["name"])
    strands, seen_s = [], {}
    for s in steps:
        if s["strand"]:
            seen_s[s["strand"]] = seen_s.get(s["strand"], 0) + 1
            if seen_s[s["strand"]] == 1:
                strands.append(s["strand"])
    goal_raw, goal_removed = goal, ""
    if len(strands) >= 2:                                              # only when there really are strands, so a DNA "strand" in a goal is left alone
        goal, goal_removed = _clean_goal(goal)
    return {"name": name, "goal": goal, "goal_raw": goal_raw, "goal_removed": goal_removed, "steps": steps, "edges": edges, "warnings": warnings, "strands": [{"id": k, "count": seen_s[k]} for k in strands]}


class TextBody(BaseModel):
    text: str


@router.post("/pipeline-tools/parse-text")
def parse_endpoint(body: TextBody):
    with get_db() as conn:
        protos = [(r["id"], r["title"]) for r in conn.execute("SELECT id, title FROM protocols").fetchall()] if _has(conn, "protocols") else []
    return parse_text(body.text, protos)


def _has(conn, t):
    return bool(conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (t,)).fetchone())


class ImportStep(BaseModel):
    name: str
    protocol_id: Optional[int] = None
    project: Optional[str] = ""
    uses: Optional[List[str]] = None
    depends: Optional[str] = ""
    output: Optional[str] = ""
    notes: Optional[str] = ""
    strand: Optional[str] = ""


class ImportBody(BaseModel):
    pipeline_id: Optional[int] = None
    name: Optional[str] = None
    description: Optional[str] = ""
    steps: List[ImportStep]
    edges: Optional[List[dict]] = None
    columns: Optional[int] = 4


@router.post("/pipeline-tools/import")
def import_steps(body: ImportBody):
    if not body.steps:
        raise HTTPException(400, "There are no steps to add")
    now = datetime.utcnow().isoformat()
    cols = max(1, min(body.columns or 4, 12))
    with get_db() as conn:
        _ensure(conn)
        pid = body.pipeline_id
        if pid:
            if not conn.execute("SELECT 1 FROM pipelines WHERE id=?", (pid,)).fetchone():
                raise HTTPException(404, "Pipeline not found")
        else:
            nm = (body.name or "").strip() or "Imported pipeline"
            pid = conn.execute("INSERT INTO pipelines (name, description, created, updated) VALUES (?,?,?,?)", (nm, body.description or "", now, now)).lastrowid
        mx = conn.execute("SELECT MAX(pos_y) m FROM pipeline_steps WHERE pipeline_id=?", (pid,)).fetchone()["m"]
        y0 = (mx + 150) if mx is not None else 80
        ids = []
        strands = [(s.strand or "").strip() for s in body.steps]
        lanes = lane_layout(strands, [(e.get("from"), e.get("to")) for e in (body.edges or [])]) if any(strands) else None
        for i, s in enumerate(body.steps):                              # with strands: lanes (one row per strand); without: a snake, four to a row, so they are readable straight away
            if lanes:
                x, y = lanes[i][0], y0 + lanes[i][1]
            else:
                r, c = divmod(i, cols)
                x, y = 60 + (c if r % 2 == 0 else cols - 1 - c) * 250, y0 + r * 150
            cur = conn.execute("INSERT INTO pipeline_steps (pipeline_id, name, notes, protocol_id, pos_x, pos_y, created, output, depends, project, dna, strand) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
                               (pid, s.name.strip() or "Step %d" % (i + 1), (s.notes or "").strip(), s.protocol_id, x, y, now, (s.output or "").strip(), (s.depends or "").strip(), (s.project or "").strip(), json.dumps(_names(s.uses or [])), strands[i]))
            ids.append(cur.lastrowid)
        n = 0
        for e in body.edges or []:
            a, b = e.get("from"), e.get("to")
            if isinstance(a, int) and isinstance(b, int) and 0 <= a < len(ids) and 0 <= b < len(ids) and a != b:
                conn.execute("INSERT INTO pipeline_edges (pipeline_id, from_step, to_step, created) VALUES (?,?,?,?)", (pid, ids[a], ids[b], now)); n += 1
        conn.execute("UPDATE pipelines SET updated=? WHERE id=?", (now, pid))
        conn.commit()
    return {"pipeline_id": pid, "steps": ids, "edges": n, "lanes": len(set(strands)) if any(strands) else 0}


# ---------------------------------------------------------------- matching runs to steps
def _tok_match(tok, values):
    t = tok.strip().lower()
    if not t:
        return True
    for v in values:
        v = v.strip().lower()
        if v == t:
            return True
        if t.isdigit() and re.fullmatch(r"[a-z]{1,6}" + t, v):
            return True                                                # 84 is satisfied by MR84 / pMR84 / gMR84
        if v == "p" + t or v == "g" + t:
            return True
    return False


def _upstream_done(conn, sid):
    rows = conn.execute("SELECT s.status FROM pipeline_edges e JOIN pipeline_steps s ON s.id=e.from_step WHERE e.to_step=?", (sid,)).fetchall()
    return all((r["status"] or "pending") == "done" for r in rows)


def _score(conn, step, pipe_name, protocol_id, project, values):
    if step["protocol_id"] != protocol_id:
        return None
    sp = (step["project"] or pipe_name or "").strip().lower()
    proj_ok = bool(project.strip()) and sp == project.strip().lower()
    uses = json.loads(step["dna"] or "[]")
    hits = sum(1 for u in uses if _tok_match(u, values))
    return {"step_id": step["id"], "pipeline_id": step["pipeline_id"], "pipeline": pipe_name, "name": step["name"], "project": step["project"] or pipe_name, "uses": uses,
            "project_ok": proj_ok, "uses_ok": hits == len(uses), "hits": hits, "ready": _upstream_done(conn, step["id"]), "done": (step["status"] or "pending") == "done",
            "auto": proj_ok and hits == len(uses)}


def _candidates(conn, protocol_id, project, values, include_done=False):
    _ensure(conn)
    out = []
    for s in conn.execute("SELECT s.*, p.name AS pname FROM pipeline_steps s JOIN pipelines p ON p.id=s.pipeline_id WHERE s.protocol_id=?", (protocol_id,)).fetchall():
        sc = _score(conn, s, s["pname"], protocol_id, project or "", values)
        if sc and (include_done or not sc["done"]):
            out.append(sc)
    out.sort(key=lambda c: (not c["auto"], -(c["project_ok"]), -c["hits"], not c["ready"], c["step_id"]))
    return out


@router.get("/pipeline-links/candidates")
def candidates(protocol_id: int, project: str = "", uses: str = "", include_done: bool = False):
    with get_db() as conn:
        return {"candidates": _candidates(conn, protocol_id, project, [u for u in (uses or "").split(",") if u.strip()], include_done)}


def _stamp(conn, run_key, pid, sid, label, run_date="", title=""):
    """Put a link back to the step inside the run's block of the Workflow document. A saved run has no block to find (its key is pr_<id>, and old runs were never anchored): the link goes in a line of its own at the end of that run's day, anchored with data-run-id so linking again updates it instead of adding another."""
    if not run_key:
        return False
    href = "#pipeline/%d/%d" % (pid, sid)
    chip = '<p><a href="%s" class="wf-pl-link" title="Open this step in Pipeline">\u26d3 Pipeline: %s</a></p>' % (href, re.sub(r"[<>&\"]", "", label))
    pat = re.compile(r'(<(div|p|ul|ol|table|pre|blockquote|h3|h4)\b[^>]*\bdata-run-id="%s"[^>]*>)(.*?)(</\2>)' % re.escape(run_key), re.S | re.I)
    for r in conn.execute("SELECT date, content, planning_content, analysis_content, dna_content FROM day_documents").fetchall():
        for col in ("content", "planning_content", "analysis_content", "dna_content"):
            cur = r[col] or ""
            m = pat.search(cur)
            if not m:
                continue
            inner = re.sub(r'<p><a href="#pipeline/\d+/\d+" class="wf-pl-link"[^>]*>.*?</a></p>', "", m.group(3), flags=re.S)
            new = cur[:m.start()] + m.group(1) + inner + chip + m.group(4) + cur[m.end():]
            conn.execute("UPDATE day_documents SET %s=?, updated=? WHERE date=?" % col, (new, datetime.utcnow().isoformat(), r["date"]))
            return True
    if re.match(r"^\d{4}-\d{2}-\d{2}$", run_date or ""):                      # no block anywhere: a line of its own on the day the run was done
        import html as _h
        hhmm = datetime.now().strftime("%H:%M")
        blk = '<div class="wf-block wf-protocol" data-run-id="%s"><span class="wf-time" contenteditable="false">%s</span> <strong>\u26d3 Linked run:</strong> %s%s</div>' % (_h.escape(run_key, quote=True), hhmm, _h.escape(title or "protocol run"), chip)
        row = conn.execute("SELECT content FROM day_documents WHERE date=?", (run_date,)).fetchone()
        now = datetime.utcnow().isoformat()
        if row:
            conn.execute("UPDATE day_documents SET content=?, updated=? WHERE date=?", ((row["content"] or "") + "\n" + blk, now, run_date))
        else:
            conn.execute("INSERT INTO day_documents (date, content, updated) VALUES (?,?,?)", (run_date, blk, now))
        conn.execute("INSERT OR IGNORE INTO workflow_migration_log (date, migrated_at) VALUES (?,?)", (run_date, now))
        return True
    return False


def _unstamp(conn, run_key, pid, sid):
    """Take the link back out of the Workflow day when a link is removed: the line made for a run that had no block goes entirely; in a run's own block only the chip for this step goes."""
    if not run_key:
        return
    href = "#pipeline/%d/%d" % (pid, sid)
    own = re.compile(r'\s*<div class="wf-block wf-protocol" data-run-id="%s">(?:(?!</div>).)*?Linked run:.*?</div>' % re.escape(run_key), re.S)
    chip = re.compile(r'<p><a href="%s" class="wf-pl-link"[^>]*>.*?</a></p>' % re.escape(href), re.S)
    for r in conn.execute("SELECT date, content, planning_content, analysis_content, dna_content FROM day_documents").fetchall():
        for col in ("content", "planning_content", "analysis_content", "dna_content"):
            cur = r[col] or ""
            new = chip.sub("", own.sub("", cur)) if (run_key in cur or href in cur) else cur
            if new != cur:
                conn.execute("UPDATE day_documents SET %s=?, updated=? WHERE date=?" % col, (new, datetime.utcnow().isoformat(), r["date"]))


def _link(conn, step_id, run_key, state, mode, protocol_id, title, project, uses, run_date):
    s = conn.execute("SELECT s.*, p.name AS pname FROM pipeline_steps s JOIN pipelines p ON p.id=s.pipeline_id WHERE s.id=?", (step_id,)).fetchone()
    if not s:
        raise HTTPException(404, "Step not found")
    now = datetime.utcnow().isoformat()
    conn.execute("INSERT INTO pipeline_run_links (step_id, pipeline_id, run_key, state, mode, protocol_id, protocol_title, project, uses, run_date, created) VALUES (?,?,?,?,?,?,?,?,?,?,?) "
                 "ON CONFLICT(step_id, run_key) DO UPDATE SET state=excluded.state, mode=excluded.mode, protocol_id=excluded.protocol_id, protocol_title=excluded.protocol_title, project=excluded.project, uses=excluded.uses, run_date=excluded.run_date",
                 (step_id, s["pipeline_id"], run_key, state, mode, protocol_id, title or "", project or "", json.dumps(uses or []), run_date or "", now))
    stamped = False
    if state == "done":
        _set_done(conn, step_id, True)
        stamped = _stamp(conn, run_key, s["pipeline_id"], step_id, "%s \u203a %s" % (s["pname"], s["name"]), run_date, title)
    conn.commit()
    return {"step_id": step_id, "pipeline_id": s["pipeline_id"], "pipeline": s["pname"], "step": s["name"], "state": state, "mode": mode, "stamped": stamped}


class LinkBody(BaseModel):
    step_id: int
    run_key: str
    state: Optional[str] = "done"
    mode: Optional[str] = "manual"
    protocol_id: Optional[int] = None
    protocol_title: Optional[str] = ""
    project: Optional[str] = ""
    uses: Optional[List[str]] = None
    run_date: Optional[str] = ""


@router.post("/pipeline-links/link")
def link_endpoint(body: LinkBody):
    if body.state not in ("planned", "done"):
        raise HTTPException(400, "state must be planned or done")
    with get_db() as conn:
        _ensure(conn)
        return _link(conn, body.step_id, body.run_key, body.state, body.mode or "manual", body.protocol_id, body.protocol_title, body.project, body.uses, body.run_date or date.today().isoformat())


class FinishedBody(BaseModel):
    run_key: str
    protocol_id: int
    protocol_title: Optional[str] = ""
    project: Optional[str] = ""
    values: Optional[List[str]] = None
    run_date: Optional[str] = ""


@router.post("/pipeline-links/run-finished")
def run_finished(body: FinishedBody):
    """A run was saved. A step the person linked by hand while it ran is completed; otherwise the run is matched to a step automatically."""
    vals = [v for v in (body.values or []) if v and str(v).strip()]
    rd = body.run_date or date.today().isoformat()
    with get_db() as conn:
        _ensure(conn)
        planned = conn.execute("SELECT * FROM pipeline_run_links WHERE run_key=? AND state='planned'", (body.run_key,)).fetchall()
        if planned:
            done = [_link(conn, p["step_id"], body.run_key, "done", p["mode"], body.protocol_id, body.protocol_title, body.project, vals, rd) for p in planned]
            return {"status": "linked", "how": "planned", "links": done}
        cands = _candidates(conn, body.protocol_id, body.project or "", vals)
        auto = [c for c in cands if c["auto"]]
        if auto:
            top = max(c["hits"] for c in auto)
            best = [c for c in auto if c["hits"] == top]
            if len(best) > 1:
                ready = [c for c in best if c["ready"]]
                best = ready if len(ready) == 1 else best
            if len(best) == 1:
                return {"status": "linked", "how": "auto", "links": [_link(conn, best[0]["step_id"], body.run_key, "done", "auto", body.protocol_id, body.protocol_title, body.project, vals, rd)]}
            return {"status": "ambiguous", "candidates": best}
        return {"status": "none", "candidates": cands}


@router.get("/pipeline-links")
def list_links(step_id: Optional[int] = None, pipeline_id: Optional[int] = None, run_key: Optional[str] = None):
    q, a = "SELECT l.*, s.name AS step_name, p.name AS pipeline_name FROM pipeline_run_links l LEFT JOIN pipeline_steps s ON s.id=l.step_id LEFT JOIN pipelines p ON p.id=l.pipeline_id WHERE 1=1", []
    for col, v in (("step_id", step_id), ("pipeline_id", pipeline_id), ("run_key", run_key)):
        if v is not None:
            q += " AND l.%s=?" % col; a.append(v)
    with get_db() as conn:
        return {"links": [dict(r) for r in conn.execute(q + " ORDER BY l.run_date DESC, l.id DESC", a).fetchall()]}


@router.get("/pipeline-links/ready")
def ready_steps(project: str = "", after_step: Optional[int] = None):
    """The planner: open steps that name a protocol and have everything in front of them done, those of `project` first. With after_step: only the steps that come straight after that step."""
    pj = (project or "").strip().lower()
    with get_db() as conn:
        _ensure(conn)
        out = []
        for s in conn.execute("SELECT s.*, p.name AS pname, pr.title AS ptitle FROM pipeline_steps s JOIN pipelines p ON p.id=s.pipeline_id LEFT JOIN protocols pr ON pr.id=s.protocol_id "
                              "WHERE s.protocol_id IS NOT NULL AND (s.status IS NULL OR s.status != 'done') ORDER BY p.updated DESC, s.id").fetchall():
            if not _upstream_done(conn, s["id"]):
                continue
            if after_step is not None and not conn.execute("SELECT 1 FROM pipeline_edges WHERE from_step=? AND to_step=?", (after_step, s["id"])).fetchone():
                continue
            out.append({"step_id": s["id"], "pipeline_id": s["pipeline_id"], "pipeline": s["pname"], "name": s["name"], "protocol_id": s["protocol_id"], "protocol_title": s["ptitle"] or "",
                        "project": s["project"] or s["pname"], "uses": json.loads(s["dna"] or "[]"), "output": s["output"] or "", "depends": s["depends"] or ""})
    out.sort(key=lambda x: (0 if pj and x["project"].lower() == pj else 1))
    return {"steps": out}


@router.delete("/pipeline-links/{link_id}")
def unlink(link_id: int, reopen: bool = False):
    with get_db() as conn:
        r = conn.execute("SELECT * FROM pipeline_run_links WHERE id=?", (link_id,)).fetchone()
        if not r:
            raise HTTPException(404, "Not found")
        conn.execute("DELETE FROM pipeline_run_links WHERE id=?", (link_id,))
        _unstamp(conn, r["run_key"], r["pipeline_id"], r["step_id"])
        if reopen and not conn.execute("SELECT 1 FROM pipeline_run_links WHERE step_id=? AND state='done'", (r["step_id"],)).fetchone():
            _set_done(conn, r["step_id"], False)
        conn.commit()
    return {"ok": True}


@router.get("/pipeline-links/recent-runs")
def recent_runs(protocol_id: Optional[int] = None, days: int = 90):
    since = date.fromordinal(date.today().toordinal() - max(1, min(days, 730))).isoformat()
    with get_db() as conn:
        q = "SELECT r.id, r.protocol_id, r.date, r.group_name, r.entry_id, p.title FROM protocol_runs r LEFT JOIN protocols p ON p.id=r.protocol_id WHERE r.date>=?"
        a = [since]
        if protocol_id:
            q += " AND r.protocol_id=?"; a.append(protocol_id)
        return {"runs": [dict(r) for r in conn.execute(q + " ORDER BY r.date DESC, r.id DESC LIMIT 60", a).fetchall()]}
