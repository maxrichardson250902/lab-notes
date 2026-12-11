"""DNA edit log: edits made to DNA in the DNA manager are written into the day's DNA tab, next to the saves from Cloning (features/dna_log).

The front end sends one short line per change (a rename, a project, a stock light, a move that renumbered entries, a delete ...). All the lines of one working spell go into ONE
"DNA edits" block: an edit that arrives within three minutes of the previous one is added to the same block instead of making a new one, so changing fifty entries is one block with
fifty lines, not fifty blocks. The Work log's copy-from-workflow (features/time_events) reads the block as one line: "DNA edits (50): ...".
Like the saves, a logging problem never affects the edit itself, and nothing is written if the DNA tab is not installed."""
import re
import threading
import time
from datetime import datetime
from typing import List, Optional

from fastapi import APIRouter
from pydantic import BaseModel

from core.database import get_db

router = APIRouter(prefix="/api", tags=["dna_edit_log"])

WINDOW_MS = 180000          # edits closer together than this share a block
MAX_LINES = 300             # lines in one block (then a new block starts)
_RID = re.compile(r'data-run-id="dna-edit-(\d+)-(\d+)"')
_LOCK = threading.Lock()    # two log calls must not read-modify-write the same day at once


def _clean(lines):
    out = []
    for l in lines or []:
        s = " ".join(str(l or "").split())[:300]
        if s:
            out.append(s)
    return out[:MAX_LINES]


def append_edit(date, hhmm, lines):
    from features.dna_log import router as dl
    now_ms = int(time.time() * 1000)
    lis = "".join("<li>%s</li>" % dl._esc(l) for l in lines)
    with _LOCK:
        try:
            with get_db() as conn:
                if not dl._installed(conn):
                    return False
                row = conn.execute("SELECT dna_content AS c FROM day_documents WHERE date=?", (date,)).fetchone()
                cur = (row["c"] if row else "") or ""
                found = list(_RID.finditer(cur))
                if found:
                    m = found[-1]
                    start, end = cur.rfind("<div", 0, m.start()), cur.find("</div>", m.end())
                    if start >= 0 and end > 0 and now_ms - int(m.group(2)) < WINDOW_MS and cur[start:end].count("<li>") + len(lines) <= MAX_LINES:
                        block = cur[start:end]
                        ul_end = block.rfind("</ul>")
                        if ul_end >= 0:                                              # the same spell: add to its list and move its 'last edit' time on
                            block = block[:ul_end] + lis + block[ul_end:]
                            block = block.replace(m.group(0), 'data-run-id="dna-edit-%s-%d"' % (m.group(1), now_ms), 1)
                            conn.execute("UPDATE day_documents SET dna_content=?, updated=? WHERE date=?", (cur[:start] + block + cur[end:], datetime.utcnow().isoformat(), date))
                            conn.commit()
                            return True
        except Exception:
            pass                                                                       # fall through: a new block is the safe thing to do
        html = '<div class="wf-block wf-dna" data-run-id="dna-edit-%d-%d" data-ts="%s"><h4>\U0001F9EC DNA edits</h4><ul>%s</ul></div>' % (now_ms, now_ms, dl._esc(hhmm), lis)
        return bool(dl.write_entry(date, html))


class EditLog(BaseModel):
    date: Optional[str] = None
    time: Optional[str] = None
    lines: List[str] = []


@router.post("/dna-log/edit")
def log_edit(body: EditLog):
    """Never raises: a logging problem must not hide or undo an edit."""
    try:
        from features.dna_log import router as dl
        lines = _clean(body.lines)
        if not lines:
            return {"logged": False, "date": None}
        date = dl._clean_date(body.date)
        hhmm = body.time if (body.time and re.fullmatch(r"\d{1,2}:\d{2}", body.time)) else datetime.now().strftime("%H:%M")
        ok = append_edit(date, hhmm[:5], lines)
        return {"logged": bool(ok), "date": date if ok else None, "lines": len(lines)}
    except Exception:
        return {"logged": False, "date": None}
