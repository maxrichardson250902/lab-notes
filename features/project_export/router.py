"""Project context export (project-export v1): everything the app holds about one project, as one file to hand to an LLM.

GET /api/project-export?project=NAME&format=txt|pdf|zip&sequences=none|short|all&extra_tabs=1
  txt  plain text with simple headings (paste or attach it)
  pdf  the same content, A4
  zip  the txt plus the project's .gb files (dna/<name>.gb), for a tool that can read GenBank

Sections, in this order: the project (description, counts, date range); the lab notebook, day by day (every block tagged with the project, in time order; with
extra_tabs=1 the Analysis and Planning tabs' tagged blocks are included and labelled); the protocols that were run (each protocol's steps once, and every run of
it with what was ticked and any deviation; the notebook text says which run / protocol a ported block belongs to); legacy notebook entries; the DNA in the project
(name, kind, use, length, resistance, the features of a sequence with a file, and the sequence itself as chosen: none, short ones only (up to 3000 bp), or all).
Nothing is written to the database. A part that cannot be read is skipped with a note, never an error for the whole file.
"""
import html as html_lib
import io
import json
import re
import zipfile
from datetime import datetime
from urllib.parse import quote

from fastapi import APIRouter, HTTPException
from fastapi.responses import Response

from core.database import get_db
from features.workflow import router as _wf
from features.cloning import router as _cl

router = APIRouter(prefix="/api", tags=["project_export"])

GB_DIR = "/data/gb_files"
SHORT_BP = 3000
_DNA_TABLES = [("primer", "primers"), ("plasmid", "plasmids"), ("gblock", "gblocks"), ("kitpart", "kit_parts"), ("part", "parts")]
_KIND_LABEL = {"primer": "Primer", "plasmid": "Plasmid", "gblock": "gBlock", "kitpart": "Kit part", "part": "Part"}
_TABS = [("content", "Workflow"), ("analysis_content", "Analysis"), ("planning_content", "Planning")]


# ---- gathering -----------------------------------------------------------------------------------------------------------------------------------
def _text(html: str) -> str:
    return _wf.html_to_plain_text(html or "").strip()


def _notebook(conn, project: str, extra_tabs: bool):
    """{date: [(tab label, plain text, raw html)]} for every block tagged with the project."""
    days: dict = {}
    try:                                                                  # the Workflow tab through the notebook's own function (it also covers days kept as legacy entries)
        for d in _wf.blocks_by_group(project, 5000).get("days", []):
            for b in d["blocks"]:
                days.setdefault(d["date"], []).append(("Workflow", _text(b), b))
    except Exception as e:
        days.setdefault("0000-00-00", []).append(("Workflow", "[the Workflow blocks could not be read: %s]" % e, ""))
    if extra_tabs:
        for col, label in _TABS[1:]:
            for r in conn.execute("SELECT date, %s AS c FROM day_documents WHERE %s != ''" % (col, col)).fetchall():
                for b in _wf._extract_blocks_html_for_group(r["c"], project):
                    days.setdefault(r["date"], []).append((label, _text(b), b))
    return days


def _steps_of(raw) -> list:
    try:
        v = json.loads(raw or "[]")
    except Exception:
        return []
    return [s for s in v if isinstance(s, dict)] if isinstance(v, list) else []


def _protocols(conn, project: str):
    """Runs of this project (protocol_runs, oldest first) and the protocols they belong to."""
    runs = [dict(r) for r in conn.execute("SELECT * FROM protocol_runs WHERE group_name = ? ORDER BY date ASC, id ASC", (project,)).fetchall()]
    prot: dict = {}
    for r in runs:
        if r["protocol_id"] not in prot:
            row = conn.execute("SELECT * FROM protocols WHERE id=?", (r["protocol_id"],)).fetchone()
            prot[r["protocol_id"]] = dict(row) if row else {"id": r["protocol_id"], "title": "(protocol %s was deleted)" % r["protocol_id"], "steps": "[]", "notes": ""}
    return runs, prot


def _dna(conn, project: str):
    out = []
    for kind, table in _DNA_TABLES:
        try:
            rows = conn.execute("SELECT * FROM %s WHERE project = ? ORDER BY name COLLATE NOCASE" % table, (project,)).fetchall()
        except Exception:
            continue
        for r in rows:
            d = dict(r); d["_kind"] = kind; out.append(d)
    return out


def _wrap(seq: str, n: int = 60) -> str:
    return "\n".join(seq[i:i + n] for i in range(0, len(seq), n))


def _dna_detail(d: dict, mode: str, notes: list):
    """(length, topology, features text, sequence or None, has_gb) for one DNA entry."""
    kind, eid = d["_kind"], d["id"]
    seq, feats, topo = "", [], ""
    has_gb = bool(d.get("gb_file")) and __import__("os").path.exists("%s/%s_%s.gb" % (GB_DIR, kind, eid))
    try:
        if has_gb or kind in ("plasmid", "kitpart"):
            p = _cl.parse_sequence(kind, eid)
            seq = "".join(str(p.get("seq") or p.get("sequence") or "").upper().split())
            topo = str(p.get("topology") or "").lower()
            for a in p.get("annotations") or []:
                nm = str(a.get("name") or a.get("label") or "").strip(); ty = str(a.get("type") or "").strip()
                if nm and ty.lower() != "source":
                    feats.append("%s (%s %s-%s%s)" % (nm, ty or "feature", a.get("start", "?"), a.get("end", "?"), " rev" if a.get("direction") in (-1, "rev", "reverse") or a.get("strand") in (-1, "-") else ""))
    except Exception as e:
        notes.append("%s %s: the file could not be read (%s)" % (_KIND_LABEL[kind], d.get("name"), e))
    if not seq:
        seq = "".join(str(d.get("sequence") or "").upper().split())
    length = len(seq) or d.get("length") or 0
    show = seq if (mode == "all" or (mode == "short" and 0 < len(seq) <= SHORT_BP)) else None
    return length, topo, feats, show, has_gb


# ---- the document model: a list of (kind, text) ----------------------------------------------------------------------------------------------------
def build(project: str, sequences: str = "short", extra_tabs: bool = True):
    notes: list = []
    with get_db() as conn:
        prow = conn.execute("SELECT * FROM projects WHERE name = ?", (project,)).fetchone()
        desc = (dict(prow).get("description") or "").strip() if prow else ""
        nb = _notebook(conn, project, extra_tabs)
        runs, prot = _protocols(conn, project)
        entries = [dict(r) for r in conn.execute("SELECT * FROM entries WHERE group_name = ? ORDER BY date ASC, id ASC", (project,)).fetchall()]
        dna = _dna(conn, project)
    dates = sorted(nb)
    pnum = {pid: i + 1 for i, pid in enumerate(prot)}
    # which run does a ported run block belong to: same day, same protocol title, in order
    run_pool: dict = {}
    for i, r in enumerate(runs):
        title = prot[r["protocol_id"]].get("title", "")
        run_pool.setdefault((r["date"], title.strip().lower()), []).append(i + 1)

    doc = []
    A = lambda k, t="": doc.append((k, t))
    A("h1", "Project: %s" % project)
    A("p", "Context exported from the Lab Notes app on %s. Everything below is the person's own record for this project." % datetime.now().strftime("%Y-%m-%d %H:%M"))
    if desc:
        A("h2", "Description"); A("p", desc)
    cnt = "%d notebook day(s) with tagged blocks" % len(dates) + (", from %s to %s" % (dates[0], dates[-1]) if dates else "")
    A("h2", "Overview")
    A("li", cnt); A("li", "%d protocol run(s) of %d protocol(s)" % (len(runs), len(prot))); A("li", "%d DNA entr%s in the DNA manager" % (len(dna), "y" if len(dna) == 1 else "ies"))
    if entries:
        A("li", "%d older notebook entr%s" % (len(entries), "y" if len(entries) == 1 else "ies"))

    A("h2", "Lab notebook, oldest first")
    if not dates:
        A("p", "No block is tagged with this project.")
    for d in dates:
        A("h3", d)
        for tab, text, raw in nb[d]:
            if not text:
                continue
            m = re.search(r"Completed protocol:\s*(.+?)\s*\(\d+\s*/\s*\d+ steps", text)
            ref = ""
            if m:
                pool = run_pool.get((d, m.group(1).strip().lower()))
                rid = pool.pop(0) if pool else None
                pid = next((p for p, pr in prot.items() if pr.get("title", "").strip().lower() == m.group(1).strip().lower()), None)
                if rid or pid:
                    ref = "[Run %s of protocol P%s: its steps are listed under \"Protocols run\" below]" % (rid or "?", pnum.get(pid, "?"))
            A("note", ("[%s tab] " % tab if tab != "Workflow" else "") + text + ("\n" + ref if ref else ""))

    A("h2", "Protocols run")
    if not runs:
        A("p", "No finished protocol run is recorded for this project.")
    for pid, pr in prot.items():
        A("h3", "P%d  %s" % (pnum[pid], pr.get("title")))
        steps = _steps_of(pr.get("steps"))
        if pr.get("notes"):
            A("p", str(pr["notes"]).strip())
        A("p", "The protocol's steps:")
        for i, s in enumerate(steps):
            A("li", "%d. %s" % (i + 1, str(s.get("text", "")).strip()) + ("  (note: %s)" % s["note"] if s.get("note") else ""))
        for ri, r in enumerate(runs):
            if r["protocol_id"] != pid:
                continue
            rs = _steps_of(r.get("steps_json"))
            A("p", "Run %d, %s: %s of %s steps done, %s deviation(s)." % (ri + 1, r["date"], r.get("steps_done"), r.get("steps_total"), r.get("deviations")))
            for i, s in enumerate(rs):
                line = "%d. [%s] %s" % (i + 1, "x" if s.get("done") else " ", str(s.get("text", "")).strip())
                if s.get("deviation"):
                    line += "\n      deviation: %s" % str(s["deviation"]).strip()
                A("li", line)

    if entries:
        A("h2", "Older notebook entries")
        for e in entries:
            A("h3", "%s  %s" % (e["date"], e.get("title") or ""))
            for lab, k in (("Notes", "notes"), ("Results", "results"), ("Yields", "yields"), ("Issues", "issues"), ("Summary", "summary")):
                if (e.get(k) or "").strip():
                    A("p", "%s: %s" % (lab, e[k].strip()))

    A("h2", "DNA in this project")
    if not dna:
        A("p", "No DNA manager entry has this project.")
    A("p", "Sequence detail: %s." % {"none": "names and details only", "short": "sequences up to %d bp are included" % SHORT_BP, "all": "all sequences are included"}[sequences])
    gb_files = []
    for d in dna:
        length, topo, feats, seq, has_gb = _dna_detail(d, sequences, notes)
        kind = _KIND_LABEL[d["_kind"]]
        head = "%s: %s" % (kind, d.get("name"))
        bits = []
        if length: bits.append("%s %s" % (length, "nt" if d["_kind"] == "primer" else "bp"))
        if topo: bits.append(topo)
        res = d.get("antibiotic_resistance") or d.get("resistance")
        if res: bits.append("resistance " + str(res))
        if d.get("subcategory"): bits.append("subcategory " + str(d["subcategory"]))
        if d.get("part_type"): bits.append("type " + str(d["part_type"]))
        if d.get("kit_name"): bits.append("kit " + str(d["kit_name"]))
        loc = d.get("box_location") or d.get("box_number") or ""
        if loc: bits.append("stored: %s" % loc)
        A("h3", head)
        if bits: A("p", " | ".join(str(b) for b in bits))
        use = (d.get("use") or d.get("description") or "").strip()
        if use: A("p", "Use: " + use)
        if feats:
            A("p", "Features: " + "; ".join(feats[:60]) + (" ... (%d more)" % (len(feats) - 60) if len(feats) > 60 else ""))
        if seq:
            A("pre", ">%s\n%s" % (d.get("name"), _wrap(seq)))
        elif length and sequences != "none":
            A("p", "(sequence not included: %d bp is over the %d bp limit for 'short'; choose 'all' to include it)" % (length, SHORT_BP) if sequences == "short" else "(no sequence stored)")
        if has_gb:
            gb_files.append((d["_kind"], d["id"], d.get("name")))
    if notes:
        A("h2", "Notes on this export")
        for n in notes: A("li", n)
    return doc, gb_files


# ---- renderers --------------------------------------------------------------------------------------------------------------------------------------
def to_txt(doc) -> str:
    out = []
    for k, t in doc:
        if k == "h1": out.append("# " + t + "\n")
        elif k == "h2": out.append("\n## " + t + "\n")
        elif k == "h3": out.append("\n### " + t)
        elif k == "li": out.append("- " + t)
        elif k == "pre": out.append(t)
        elif k == "note": out.append(t + "\n")
        else: out.append(t)
    s = "\n".join(out)
    words = len(s.split())
    return s + "\n\n(approx. %d words, about %d tokens)\n" % (words, int(words * 1.4))


_PDF_MAP = {"\u2713": "[x]", "\u2714": "[x]", "\u2192": "->", "\u2190": "<-", "\u2264": "<=", "\u2265": ">=", "\u2019": "'", "\u2018": "'", "\u201c": '"', "\u201d": '"', "\u2013": "-", "\u2014": "-", "\u2026": "...", "\u00b5": "\u00b5", "\u03b1": "alpha", "\u03b2": "beta", "\u03b3": "gamma", "\u03b4": "delta", "\u0394": "Delta", "\u00b1": "\u00b1", "\u2022": "-", "\u00d7": "x", "\u2212": "-", "\u2248": "~", "\u00b0": "\u00b0"}


def _lat(s: str) -> str:
    s = "".join(_PDF_MAP.get(c, c) for c in s)
    return s.encode("latin-1", "replace").decode("latin-1")


def to_pdf(doc, title: str) -> bytes:
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
    from reportlab.lib.units import mm
    from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Preformatted
    ss = getSampleStyleSheet()
    st = {"h1": ParagraphStyle("h1", parent=ss["Title"], fontSize=18, alignment=0, spaceAfter=6),
          "h2": ParagraphStyle("h2", parent=ss["Heading2"], fontSize=13, spaceBefore=12, spaceAfter=4),
          "h3": ParagraphStyle("h3", parent=ss["Heading3"], fontSize=10.5, spaceBefore=8, spaceAfter=2),
          "p": ParagraphStyle("p", parent=ss["BodyText"], fontSize=9, leading=12),
          "li": ParagraphStyle("li", parent=ss["BodyText"], fontSize=9, leading=12, leftIndent=10),
          "note": ParagraphStyle("note", parent=ss["BodyText"], fontSize=9, leading=12, leftIndent=6, spaceAfter=5)}
    pre = ParagraphStyle("pre", fontName="Courier", fontSize=7, leading=8.5, leftIndent=6)
    esc = lambda t: html_lib.escape(_lat(t)).replace("\n", "<br/>").replace("\t", "&nbsp;&nbsp;&nbsp;&nbsp;")
    fl = []
    for k, t in doc:
        if k == "pre":
            lines = _lat(t).split("\n")
            for i in range(0, len(lines), 50):
                fl.append(Preformatted("\n".join(lines[i:i + 50]), pre))
            fl.append(Spacer(1, 3))
        else:
            fl.append(Paragraph(esc(t), st.get(k, st["p"])))
    buf = io.BytesIO()
    d = SimpleDocTemplate(buf, pagesize=A4, leftMargin=16 * mm, rightMargin=16 * mm, topMargin=15 * mm, bottomMargin=15 * mm, title=_lat(title))
    d.build(fl)
    return buf.getvalue()


def _safe(s: str) -> str:
    return re.sub(r"[^A-Za-z0-9._-]+", "_", s).strip("_") or "project"


@router.get("/project-export")
def project_export(project: str, format: str = "txt", sequences: str = "short", extra_tabs: int = 1):
    project = (project or "").strip()
    if not project:
        raise HTTPException(400, "project is required")
    if format not in ("txt", "pdf", "zip"):
        raise HTTPException(400, "format must be txt, pdf or zip")
    if sequences not in ("none", "short", "all"):
        raise HTTPException(400, "sequences must be none, short or all")
    doc, gb_files = build(project, sequences, bool(extra_tabs))
    base = "%s_context_%s" % (_safe(project), datetime.now().strftime("%Y%m%d"))
    if format == "pdf":
        try:
            data, mt, fn = to_pdf(doc, "Project: " + project), "application/pdf", base + ".pdf"
        except ImportError:
            raise HTTPException(500, "reportlab is not installed in the container; use the text format")
    elif format == "zip":
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
            z.writestr(base + ".txt", to_txt(doc))
            used = set()
            for kind, eid, name in gb_files:
                p = "%s/%s_%s.gb" % (GB_DIR, kind, eid)
                fn_ = "dna/%s.gb" % _safe(str(name)); n = 2
                while fn_ in used:
                    fn_ = "dna/%s_%d.gb" % (_safe(str(name)), n); n += 1
                used.add(fn_)
                try:
                    z.write(p, fn_)
                except OSError:
                    pass
        data, mt, fn = buf.getvalue(), "application/zip", base + ".zip"
    else:
        data, mt, fn = to_txt(doc).encode("utf-8"), "text/plain; charset=utf-8", base + ".txt"
    return Response(content=data, media_type=mt, headers={"Content-Disposition": "attachment; filename=\"%s\"; filename*=UTF-8''%s" % (_safe(fn), quote(fn))})
