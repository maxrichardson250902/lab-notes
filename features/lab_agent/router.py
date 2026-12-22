"""Lab agent — tool-use harness over the single Glimmer instance.

POST /api/lab-agent/chat {message} runs a tool loop against the model
and returns {answer, rounds, skills, trace}. The harness is a
system prompt + skills files (skills/*.md, injected at request time)
+ read-only tools (features.lab_agent.tools, primer_tools and
knowledge_tools) + the loop below. All tools are read-only: the agent
outputs text for the user to check and never creates, edits, or
deletes anything.

PR 1: backend only, stateless (no persistence). The loop runs up to
MAX_TOOL_ROUNDS tool rounds, then one final call with
tool_choice="none" so the model must answer from what it found.
LLMUnavailable becomes HTTP 503, like the other LLM features.
"""
from pathlib import Path

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from core.llm import call_llm_tools, LLMUnavailable
from features.lab_agent import knowledge_tools, primer_tools
from features.lab_agent.tools import TOOL_SPECS, execute_tool

router = APIRouter(prefix="/api", tags=["lab_agent"])

TOOL_SPECS_ALL = (TOOL_SPECS + primer_tools.PRIMER_SPECS
                  + knowledge_tools.KNOWLEDGE_SPECS)

MAX_MESSAGE_CHARS = 20000
MAX_TOOL_ROUNDS = 5
MAX_TOKENS = 8000
TIMEOUT_SECONDS = 600

BASE_SYSTEM = (
    "You are the Lab Notes agent for a scientist. You have read-only "
    "tools over their lab notebook, pipelines, primers, DNA manager, "
    "protocols, papers, and the web. Use tools whenever a question "
    "needs data from the lab notes, pipelines, or literature — do not "
    "answer such questions from memory. Base every factual claim on a "
    "tool result, and say which source it came from (date/project, "
    "pipeline step, DOI/URL). If a tool returns an error or no "
    "results, say so plainly and try a different query before "
    "concluding. You cannot create, edit, or delete anything: your "
    "output is text for the user to check. Never claim you changed "
    "anything. Answer in plain text."
)


def _load_skills():
    """Load skills/*.md (sorted) into the system prompt. Returns
    ([filenames], extra_prompt). Missing/unreadable files are skipped,
    never fatal — the base prompt still applies."""
    try:
        paths = sorted((Path(__file__).parent / "skills").glob("*.md"))
    except OSError:
        return [], ""
    names, parts = [], []
    for path in paths:
        try:
            text = path.read_text(encoding="utf-8").strip()
        except OSError:
            continue
        if text:
            names.append(path.name)
            parts.append(f"## {path.stem}\n{text}")
    return names, ("\n\n# Skills\n\n" + "\n\n".join(parts)) if parts else ""


def _assistant_message(result: dict) -> dict:
    """Echo the model's turn back verbatim, as the API expects it:
    tool_calls preserved, content "" when the model returned null."""
    return {
        "role": "assistant",
        "content": result["content"] if isinstance(result.get("content"), str) else "",
        "tool_calls": result["tool_calls"],
    }


def _execute(name, arguments):
    if name in primer_tools.PRIMER_DISPATCH:
        return primer_tools.execute_primer_tool(name, arguments)
    if name in knowledge_tools.KNOWLEDGE_DISPATCH:
        return knowledge_tools.execute_knowledge_tool(name, arguments)
    return execute_tool(name, arguments)


def _run_harness(message: str) -> dict:
    skill_names, skills_extra = _load_skills()
    messages = [
        {"role": "system", "content": BASE_SYSTEM + skills_extra},
        {"role": "user", "content": message},
    ]
    trace = []
    for round_no in range(1, MAX_TOOL_ROUNDS + 1):
        result = call_llm_tools(messages, TOOL_SPECS_ALL, max_tokens=MAX_TOKENS,
                                timeout=TIMEOUT_SECONDS, tool_choice="auto")
        if not result.get("tool_calls"):
            return {
                "answer": (result.get("content") or "").strip(),
                "rounds": round_no - 1,
                "skills": skill_names,
                "trace": trace,
            }
        messages.append(_assistant_message(result))
        for call in result["tool_calls"]:
            fn = call.get("function") or {}
            name = fn.get("name") or ""
            args_str = fn.get("arguments") or "{}"
            text, truncated, ok = _execute(name, args_str)
            trace.append({
                "round": round_no,
                "tool": name,
                "arguments": args_str,
                "ok": ok,
                "truncated": truncated,
                "result_chars": len(text),
            })
            messages.append({
                "role": "tool",
                "tool_call_id": call.get("id", ""),
                "name": name,
                "content": text,
            })
    # Round cap hit: one final call that must answer from what was found.
    result = call_llm_tools(messages, TOOL_SPECS_ALL, max_tokens=MAX_TOKENS,
                            timeout=TIMEOUT_SECONDS, tool_choice="none")
    answer = (result.get("content") or "").strip()
    if not answer:
        answer = (f"The model kept requesting tools after {MAX_TOOL_ROUNDS} "
                  "rounds and produced no final answer. See the trace.")
    return {
        "answer": answer,
        "rounds": MAX_TOOL_ROUNDS,
        "skills": skill_names,
        "trace": trace,
    }


class ChatRequest(BaseModel):
    message: str


@router.post("/lab-agent/chat")
def chat(body: ChatRequest):
    message = (body.message or "").strip()
    if not message:
        raise HTTPException(400, "message is required")
    if len(message) > MAX_MESSAGE_CHARS:
        raise HTTPException(400, f"message is too long (max {MAX_MESSAGE_CHARS} characters)")
    try:
        return _run_harness(message)
    except LLMUnavailable as e:
        raise HTTPException(503, str(e))
