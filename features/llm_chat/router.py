"""LLM Chat — landing page for longer, multi-turn conversations.

Chats and messages are persisted (llm_chats / llm_chat_messages,
registered via register_table, additive only). Whole projects can be
pulled into a conversation as stored context blocks — the same
builder the Ask LLM pill uses (features.ask_llm.router.
build_project_context).

The Glimmer HTTP client takes a single flattened prompt, so history
is flattened into one prompt string here: context blocks first, then
the conversation turns. No core/ change.
"""
import json
from datetime import datetime

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from core.database import register_table, get_db
from core.llm import call_llm_3090, LLMUnavailable
from features.ask_llm.router import build_project_context

register_table("llm_chats", """CREATE TABLE IF NOT EXISTS llm_chats (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL DEFAULT 'New chat',
    created TEXT NOT NULL,
    updated TEXT NOT NULL)""")

register_table("llm_chat_messages", """CREATE TABLE IF NOT EXISTS llm_chat_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    chat_id INTEGER NOT NULL,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    meta TEXT DEFAULT NULL,
    created TEXT NOT NULL)""")

router = APIRouter(prefix="/api", tags=["llm_chat"])

MAX_MESSAGE_CHARS = 20000
MAX_PROMPT_CHARS = 200000

SYSTEM_CHAT = (
    "You are a lab notebook assistant for a scientist. "
    "This is a multi-turn conversation: answer the latest question in "
    "the light of the earlier turns. When lab notes text is provided, "
    "base your answer on it and say so; if it does not contain the "
    "answer, say that plainly instead of guessing. Do not invent "
    "results, numbers, or protocol details that are not in the text. "
    "Answer in plain text."
)


def _now() -> str:
    return datetime.now().isoformat()


def _get_chat(conn, chat_id: int) -> None:
    if not conn.execute("SELECT id FROM llm_chats WHERE id=?", (chat_id,)).fetchone():
        raise HTTPException(404, "chat not found")


def _serialize_message(row) -> dict:
    d = dict(row)
    if d.get("meta"):
        try:
            d["meta"] = json.loads(d["meta"])
        except ValueError:
            d["meta"] = None
    return d


@router.get("/llm-chat/chats")
def list_chats():
    with get_db() as conn:
        rows = conn.execute(
            "SELECT c.id, c.title, c.created, c.updated, "
            "(SELECT COUNT(*) FROM llm_chat_messages m WHERE m.chat_id = c.id) "
            "AS message_count FROM llm_chats c ORDER BY c.updated DESC").fetchall()
    return {"chats": [dict(r) for r in rows]}


class CreateChat(BaseModel):
    title: str = ""


@router.post("/llm-chat/chats")
def create_chat(body: CreateChat):
    title = (body.title or "").strip() or "New chat"
    now = _now()
    with get_db() as conn:
        cur = conn.execute(
            "INSERT INTO llm_chats (title, created, updated) VALUES (?,?,?)",
            (title, now, now))
        conn.commit()
        chat_id = cur.lastrowid
    return {"id": chat_id, "title": title, "created": now, "updated": now,
            "message_count": 0}


@router.get("/llm-chat/chats/{chat_id}")
def get_chat(chat_id: int):
    with get_db() as conn:
        _get_chat(conn, chat_id)
        chat = dict(conn.execute(
            "SELECT * FROM llm_chats WHERE id=?", (chat_id,)).fetchone())
        rows = conn.execute(
            "SELECT * FROM llm_chat_messages WHERE chat_id=? "
            "ORDER BY id ASC", (chat_id,)).fetchall()
    return {"chat": chat, "messages": [_serialize_message(r) for r in rows]}


@router.delete("/llm-chat/chats/{chat_id}")
def delete_chat(chat_id: int):
    with get_db() as conn:
        _get_chat(conn, chat_id)
        conn.execute("DELETE FROM llm_chat_messages WHERE chat_id=?", (chat_id,))
        conn.execute("DELETE FROM llm_chats WHERE id=?", (chat_id,))
        conn.commit()
    return {"deleted": chat_id}


class PullContext(BaseModel):
    projects: list[str] = []


@router.post("/llm-chat/chats/{chat_id}/context")
def pull_context(chat_id: int, body: PullContext):
    names = [p.strip() for p in (body.projects or []) if p and p.strip()]
    if not names:
        raise HTTPException(400, "projects is required")
    if len(names) > 10:
        raise HTTPException(400, "too many projects (max 10)")
    with get_db() as conn:
        _get_chat(conn, chat_id)
    result = build_project_context(names)
    meta = json.dumps({
        "projects": result["projects"], "entries": result["entries"],
        "days": result["days"], "truncated": result["truncated"],
        "chars": result["chars"],
    })
    with get_db() as conn:
        cur = conn.execute(
            "INSERT INTO llm_chat_messages (chat_id, role, content, meta, created) "
            "VALUES (?, 'context', ?, ?, ?)", (chat_id, result["context"], meta, _now()))
        conn.execute("UPDATE llm_chats SET updated=? WHERE id=?", (_now(), chat_id))
        conn.commit()
        message_id = cur.lastrowid
    return {"message_id": message_id, "projects": result["projects"],
            "entries": result["entries"], "days": result["days"],
            "truncated": result["truncated"], "chars": result["chars"]}


class SendMessage(BaseModel):
    content: str


def _build_prompt(messages: list[dict], new_content: str) -> str:
    context_blocks = [m for m in messages if m["role"] == "context"]
    turns = [m for m in messages if m["role"] in ("user", "assistant")]
    turn_text = "\n".join(
        ("User" if m["role"] == "user" else "Assistant") + ": " + m["content"]
        for m in turns)
    # Drop the oldest context blocks from the prompt (not the DB) if the
    # flattened prompt would blow the cap.
    dropped = 0
    while True:
        parts = []
        for c in context_blocks[dropped:]:
            parts.append(f"Text from the lab notes:\n---\n{c['content']}\n---")
        if turn_text:
            parts.append("Conversation so far:\n" + turn_text)
        parts.append(f"User: {new_content}\nAssistant:")
        prompt = "\n\n".join(parts)
        if len(prompt) <= MAX_PROMPT_CHARS or dropped >= len(context_blocks):
            return prompt
        dropped += 1


@router.post("/llm-chat/chats/{chat_id}/messages")
def send_message(chat_id: int, body: SendMessage):
    content = (body.content or "").strip()
    if not content:
        raise HTTPException(400, "content is required")
    if len(content) > MAX_MESSAGE_CHARS:
        raise HTTPException(400, f"message is too long (max {MAX_MESSAGE_CHARS} characters)")
    with get_db() as conn:
        _get_chat(conn, chat_id)
        rows = conn.execute(
            "SELECT * FROM llm_chat_messages WHERE chat_id=? ORDER BY id ASC",
            (chat_id,)).fetchall()
        history = [_serialize_message(r) for r in rows]
        first_user = not any(m["role"] == "user" for m in history)
        cur = conn.execute(
            "INSERT INTO llm_chat_messages (chat_id, role, content, created) "
            "VALUES (?, 'user', ?, ?)", (chat_id, content, _now()))
        user_id = cur.lastrowid
        conn.commit()
    prompt = _build_prompt(history, content)
    try:
        answer = call_llm_3090(SYSTEM_CHAT, prompt, max_tokens=120000, timeout=3600)
    except LLMUnavailable as e:
        # Nothing stored for a turn the model never answered.
        with get_db() as conn:
            conn.execute("DELETE FROM llm_chat_messages WHERE id=?", (user_id,))
            conn.commit()
        raise HTTPException(503, str(e))
    now = _now()
    with get_db() as conn:
        cur = conn.execute(
            "INSERT INTO llm_chat_messages (chat_id, role, content, created) "
            "VALUES (?, 'assistant', ?, ?)", (chat_id, answer, now))
        assistant_id = cur.lastrowid
        updates = ["updated=?"]
        params = [now]
        if first_user:
            updates.append("title=?")
            params.append(content[:60])
        params.append(chat_id)
        conn.execute(f"UPDATE llm_chats SET {', '.join(updates)} WHERE id=?", params)
        conn.commit()
        row = dict(conn.execute(
            "SELECT * FROM llm_chat_messages WHERE id=?", (assistant_id,)).fetchone())
    return {"message": row}
