"""DNA log: every time DNA is saved from the Cloning page, one entry is written into the "DNA" tab of that Workflow day: what the process was,
what actually happened, and what was saved where. Kept on its own tab so it never mixes with the lab notes.

The tab itself (a `dna_content` column and a "dna" tab in the workflow whitelist) is added by the same update that installs this module. If it is not
there, nothing is written and nothing else is affected."""
import html as _html
import re
import sqlite3
import time
from datetime import datetime
from typing import List, Optional

from fastapi import APIRouter

from core.database import get_db

router = APIRouter(prefix="/api", tags=["dna_log"])

KIND_NAME = {"primer": "primer", "gblock": "gBlock", "part": "part", "plasmid": "plasmid"}
LIST_NAME = {"primer": "Primers list", "gblock": "gBlocks list", "part": "Parts list", "plasmid": "Plasmids list"}
MODE_BLURB = {
    "gibson": "Designed with the Gibson assembly designer.",
    "goldengate": "Designed with the Golden Gate assembly designer.",
    "digestligate": "Designed with the Digest-Ligate designer.",
    "kld": "Designed with the KLD (kinase-ligase-DpnI) primer designer.",
    "kld-bin": "Designed in the KLD insert bin: several inserts at one site.",
    "ends": "Made with the Ends tool: new ends added to a linear piece of DNA by a normal PCR.",
    "ends-edit": "Made with the Ends tool: the sticky parts of existing enzyme sites edited in place.",
    "primers": "Designed in the primer designer.",
    "custom": "A custom primer from the primer designer.",
    "product": "An assembled product saved from its preview.",
    "ipcr": "The product of an in-silico inverse PCR.",
    "run-gibson": "From a Gibson assembly simulation.",
    "pending": "Moved out of Pending.",
}


def _esc(s):
    return _html.escape(str(s if s is not None else ""), quote=True)


def _installed(conn):
    try:
        conn.execute("SELECT dna_content FROM day_documents LIMIT 1")
        return True
    except sqlite3.OperationalError:
        return False


def status():
    with get_db() as conn:
        return _installed(conn)


@router.get("/dna-log/status")
def dna_log_status():
    return {"installed": status()}


def _fmt_len(seq, kind):
    n = len(re.sub(r"\s+", "", seq or ""))
    return "%s %s" % (format(n, ","), "nt" if kind == "primer" else "bp")


def build_entry(title, mode, rows, explain=None, project="", context="", stamp=None, n_saved=0, n_pending=0, hhmm=""):
    """The HTML block for one save. All text is escaped; the workflow sanitiser then runs over the whole thing."""
    rid = "dna-save-%d" % int((stamp or time.time()) * 1000)
    h = '<div class="wf-block wf-dna" data-run-id="%s" data-ts="%s">' % (rid, _esc(hhmm))
    h += "<h4>\U0001F9EC %s</h4>" % _esc(title or "DNA saved")
    blurb = MODE_BLURB.get(mode or "")
    if blurb:
        h += "<p>%s</p>" % _esc(blurb)
    lines = [str(x).strip() for x in (explain or []) if str(x or "").strip()][:14]
    if lines:
        h += "<ul>" + "".join("<li>%s</li>" % _esc(x[:700]) for x in lines) + "</ul>"
    bits = []
    if n_saved:
        bits.append("%d saved to the DNA lists" % n_saved)
    if n_pending:
        bits.append("%d held in Pending" % n_pending)
    h += "<p><strong>%s.</strong></p>" % _esc("; ".join(bits) or "Nothing saved")
    h += "<table><thead><tr><th>Name</th><th>Type</th><th>Length</th><th>Went to</th><th>Details</th></tr></thead><tbody>"
    for r in rows:
        kind = r.get("kind") or "primer"
        went = "Pending" if r.get("dest") == "pending" else LIST_NAME.get(kind, "list")
        seq = re.sub(r"\s+", "", r.get("seq") or "")
        detail = ""
        if kind == "primer" and seq:
            detail = "<code>5\u2032-%s-3\u2032</code>" % _esc(seq[:140])
        extra = (r.get("use") or "").strip()
        if extra:
            detail += (" " if detail else "") + _esc(extra[:240])
        h += "<tr><td>%s</td><td>%s</td><td>%s</td><td>%s</td><td>%s</td></tr>" % (_esc(r.get("name")), _esc(KIND_NAME.get(kind, kind)), _esc(_fmt_len(seq, kind)), _esc(went), detail)
    h += "</tbody></table>"
    extra = []
    if project:
        extra.append("Project: %s" % project)
    if context:
        extra.append(context)
    if extra:
        h += "<p>%s</p>" % _esc(" \u00B7 ".join(extra))
    return h + "</div>", rid


def write_entry(date, html):
    """Append a block to the day's DNA tab. Returns False (and does nothing) if the DNA tab is not installed."""
    try:
        from features.workflow.router import sanitize_html
    except Exception:
        return False
    clean = sanitize_html(html)
    now = datetime.utcnow().isoformat()
    with get_db() as conn:
        if not _installed(conn):
            return False
        row = conn.execute("SELECT dna_content AS c FROM day_documents WHERE date=?", (date,)).fetchone()
        if row:
            conn.execute("UPDATE day_documents SET dna_content=?, updated=? WHERE date=?", ((row["c"] or "") + "\n" + clean, now, date))
        else:
            conn.execute("INSERT INTO day_documents (date, dna_content, updated) VALUES (?,?,?)", (date, clean, now))
        conn.execute("INSERT OR IGNORE INTO workflow_migration_log (date, migrated_at) VALUES (?,?)", (date, now))
        conn.commit()
    return True


def _clean_date(d):
    if d and re.fullmatch(r"\d{4}-\d{2}-\d{2}", str(d)):
        return str(d)
    return datetime.now().strftime("%Y-%m-%d")


def log_save(src, rows, title_fallback="DNA saved"):
    """src: {mode, title, date, time, explain: [..], project, context}. rows: [{name, kind, seq, dest, use}] (list and pending items only).
    Never raises: a logging problem must not undo or hide a save. Returns {logged, date}."""
    try:
        rows = [r for r in rows if r.get("dest") in ("list", "pending")]
        if not rows:
            return {"logged": False, "date": None}
        date = _clean_date(src.get("date"))
        hhmm = str(src.get("time") or datetime.now().strftime("%H:%M"))[:5]
        html, rid = build_entry(src.get("title") or title_fallback, src.get("mode"), rows, src.get("explain"), src.get("project") or "", src.get("context") or "", None,
                                sum(1 for r in rows if r["dest"] == "list"), sum(1 for r in rows if r["dest"] == "pending"), hhmm)
        ok = write_entry(date, html)
        return {"logged": bool(ok), "date": date if ok else None, "run_id": rid if ok else None}
    except Exception:
        return {"logged": False, "date": None}
