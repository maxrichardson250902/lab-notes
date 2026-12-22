"""Ask the LLM — free-form questions, optionally about highlighted text.

POST /api/ask-llm {question, context} calls the Glimmer HTTP client
(core.llm.call_llm_3090). Stateless: no history table, nothing is
stored. `context` is whatever the user had highlighted (or typed)
when they opened the Ask pill.

GET /api/ask-llm/project-context?projects=A,B builds the whole lab
history for the selected projects — notebook entries plus workflow
day documents tagged with the project. The builder is shared with
the LLM Chat landing page (features.llm_chat).
"""
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from core.database import get_db
from core.llm import call_llm_3090, LLMUnavailable

router = APIRouter(prefix="/api", tags=["ask_llm"])

MAX_QUESTION_CHARS = 20000
MAX_CONTEXT_CHARS = 100000
MAX_PROJECTS = 10

SYSTEM = (
    "You are a lab notebook assistant for a scientist. "
    "Answer the question helpfully and concisely, in plain text. "
    "When text from the lab notes is provided, base your answer on it "
    "and say so; if the text does not contain the answer, say that "
    "plainly instead of guessing. Do not invent results, numbers, or "
    "protocol details that are not in the text."
)


class AskRequest(BaseModel):
    question: str
    context: str = ""


@router.post("/ask-llm")
def ask_llm(body: AskRequest):
    question = (body.question or "").strip()
    if not question:
        raise HTTPException(400, "question is required")
    if len(question) > MAX_QUESTION_CHARS:
        raise HTTPException(400, f"question is too long (max {MAX_QUESTION_CHARS} characters)")
    context = (body.context or "").strip()
    if len(context) > MAX_CONTEXT_CHARS:
        raise HTTPException(400, f"context is too long (max {MAX_CONTEXT_CHARS} characters)")
    prompt = question
    if context:
        prompt = f"Text from the lab notes:\n---\n{context}\n---\n\nQuestion: {question}"
    try:
        answer = call_llm_3090(SYSTEM, prompt, max_tokens=120000, timeout=3600)
    except LLMUnavailable as e:
        raise HTTPException(503, str(e))
    return {"answer": answer}


def build_project_context(names: list[str]) -> dict:
    """Build the whole lab history for `names` (validated by callers).

    Returns {projects, context, entries, days, truncated, chars}, with
    `context` capped at MAX_CONTEXT_CHARS and `truncated` set when the
    cap was hit.
    """
    # Lazy import: the workflow router owns the block/tag helpers, and
    # importing it at module load would couple feature startup order.
    from features.workflow.router import (
        _extract_blocks_html_for_group, html_to_plain_text,
    )

    parts: list[str] = []
    total = 0
    truncated = False
    entry_count = 0
    day_count = 0

    def _add(chunk: str) -> bool:
        nonlocal total, truncated
        if truncated:
            return False
        if total + len(chunk) > MAX_CONTEXT_CHARS:
            parts.append(chunk[:MAX_CONTEXT_CHARS - total])
            total = MAX_CONTEXT_CHARS
            truncated = True
            return True
        parts.append(chunk)
        total += len(chunk)
        return True

    with get_db() as conn:
        for name in names:
            entry_rows = conn.execute(
                "SELECT date, title, notes, results, yields, issues "
                "FROM entries WHERE group_name=? ORDER BY date ASC, created ASC",
                (name,)).fetchall()
            day_rows = conn.execute(
                "SELECT date, content, planning_content, analysis_content "
                "FROM day_documents "
                "WHERE content != '' OR planning_content != '' OR analysis_content != '' "
                "ORDER BY date ASC").fetchall()

            _add(f"## Project: {name}")
            if entry_rows:
                entry_count += len(entry_rows)
                lines = ["### Notebook entries"]
                for r in entry_rows:
                    lines.append(f"[{r['date']}] {r['title']}")
                    for label, key in (("Notes", "notes"), ("Results", "results"),
                                       ("Yields", "yields"), ("Issues", "issues")):
                        if r[key]:
                            lines.append(f"{label}: {r[key]}")
                _add("\n".join(lines))
            for r in day_rows:
                blocks = []
                for col in ("content", "planning_content", "analysis_content"):
                    for raw in _extract_blocks_html_for_group(r[col] or "", name):
                        text = html_to_plain_text(raw).strip()
                        if text:
                            blocks.append(text)
                if blocks:
                    day_count += 1
                    _add(f"### Workflow \u2014 {r['date']}\n" + "\n".join(blocks))
    return {
        "projects": names,
        "context": "\n\n".join(parts),
        "entries": entry_count,
        "days": day_count,
        "truncated": truncated,
        "chars": total,
    }


@router.get("/ask-llm/project-context")
def project_context(projects: str = ""):
    names = [p.strip() for p in projects.split(",") if p.strip()]
    if not names:
        raise HTTPException(400, "projects is required")
    if len(names) > MAX_PROJECTS:
        raise HTTPException(400, f"too many projects (max {MAX_PROJECTS})")
    return build_project_context(names)
