"""Ask the LLM — free-form questions, optionally about highlighted text.

POST /api/ask-llm {question, context} calls the Glimmer HTTP client
(core.llm.call_llm_3090). Stateless: no history table, nothing is
stored. `context` is whatever the user had highlighted (or typed)
when they opened the Ask pill.
"""
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from core.llm import call_llm_3090, LLMUnavailable

router = APIRouter(prefix="/api", tags=["ask_llm"])

MAX_QUESTION_CHARS = 20000
MAX_CONTEXT_CHARS = 100000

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
