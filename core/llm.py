"""
LLM helpers — Glimmer 1.5 30B via llama-server on the workstation.

The model listens only on the workstation's localhost:8080, so the home
server reaches it through the public Cloudflare route. Server-to-server
calls carry a Cloudflare Access service token, supplied only through the
environment (CF_ACCESS_CLIENT_ID / CF_ACCESS_CLIENT_SECRET). No secrets
live in the repo.

Entry points
------------
* call_llm_3090(system, prompt, max_tokens) — synchronous, the signature
every existing feature already uses. Raises LLMUnavailable when the
model is off, loading, refused, or unreachable, so callers can treat
"off" as a normal state.
* call_llm_tools(messages, tools, max_tokens, timeout, tool_choice) —
synchronous multi-message call with an OpenAI-style `tools` array.
Returns {content, finish_reason, tool_calls}; raises LLMUnavailable
on failure. Used by tool-use harnesses (features/lab_agent).
* llm(prompt, system, max_tokens) — async version, returns "" on any
failure (callers treat that as 'LLM unavailable').
* get_llm_status() — combines GET $LLM_BASE_URL/health with the wake
service's GET $WAKE_BASE_URL/api/status and reports one of:
off | waking | starting | ready | busy | refused.
* fetch_url_text(url) — unchanged helper.

The old Claude (Anthropic) backend and the SSH/Ollama layer are gone
from this module. core/claude.py is left orphaned for now and
core/ssh.py is removed in a later PR; nothing here imports either.
"""
import httpx
import os
import re

DEFAULT_LLM_BASE_URL = "https://llm.maxemanuelrichardson.beer"
DEFAULT_LLM_MODEL = "muse-glimmer-1.5-30b"
DEFAULT_WAKE_BASE_URL = "https://wake.maxemanuelrichardson.beer"
DEFAULT_LLM_TIMEOUT_SECONDS = 300
PROBE_TIMEOUT_SECONDS = 5

TODO_API_URL = os.getenv("TODO_API_URL", "http://localhost:3000")


class LLMUnavailable(Exception):
    """The model is off, still loading, refused, or unreachable.

    Callers should surface this as a normal state, not a crash.
    """


def _env(name: str, default: str = "") -> str:
    """Read an env var live, so a test or runtime change is honoured."""
    return os.getenv(name, default) or default


def _base_url() -> str:
    return _env("LLM_BASE_URL", DEFAULT_LLM_BASE_URL).rstrip("/")


def _model() -> str:
    return _env("LLM_MODEL", DEFAULT_LLM_MODEL)


def _wake_base_url() -> str:
    return _env("WAKE_BASE_URL", DEFAULT_WAKE_BASE_URL).rstrip("/")


def _timeout_seconds() -> float:
    try:
        return float(_env("LLM_TIMEOUT_SECONDS", str(DEFAULT_LLM_TIMEOUT_SECONDS)))
    except ValueError:
        return float(DEFAULT_LLM_TIMEOUT_SECONDS)


def _cf_headers() -> dict:
    """Cloudflare Access service-token headers, only when both are set.

    Empty when the token is not configured (e.g. local testing against a
    plain llama-server), so the call goes through without Access headers.
    """
    client_id = _env("CF_ACCESS_CLIENT_ID")
    client_secret = _env("CF_ACCESS_CLIENT_SECRET")
    if client_id and client_secret:
        return {
            "CF-Access-Client-Id": client_id,
            "CF-Access-Client-Secret": client_secret,
        }
    return {}


def _messages(system: str, prompt: str) -> list:
    msgs = []
    if system:
        msgs.append({"role": "system", "content": system})
    msgs.append({"role": "user", "content": prompt})
    return msgs


def _chat_body(system: str, prompt: str, max_tokens: int) -> dict:
    # The model thinks before it answers, hence the recommended sampling
    # and generous token budget. Keep the sampling defaults here so every
    # caller gets the thinking behaviour.
    return {
        "model": _model(),
        "messages": _messages(system, prompt),
        "max_tokens": max_tokens,
        "temperature": 1.0,
        "top_p": 0.95,
        "top_k": 64,
        "stream": False,
    }


def _raise_for_status(resp: httpx.Response, what: str) -> None:
    """Translate HTTP failures into LLMUnavailable with a clear reason."""
    if resp.status_code == 200:
        return
    if resp.status_code in (401, 403):
        raise LLMUnavailable(
            f"{what}: refused by Cloudflare Access (HTTP {resp.status_code}) "
            "— is the service token set?"
        )
    if resp.status_code == 503:
        raise LLMUnavailable(f"{what}: model is loading or off (HTTP 503)")
    raise LLMUnavailable(f"{what}: HTTP {resp.status_code}")


def _extract_content(data) -> str:
    """Read only choices[0].message.content, defensively."""
    try:
        content = data["choices"][0]["message"]["content"]
    except (KeyError, IndexError, TypeError, AttributeError):
        raise LLMUnavailable("Model returned no choices[0].message.content")
    if not isinstance(content, str):
        raise LLMUnavailable("Model returned non-text content")
    return content.strip()


def _chat_sync(system: str, prompt: str, max_tokens: int,
               timeout: float | None = None) -> str:
    """One chat call. Raises LLMUnavailable on any failure."""
    effective_timeout = timeout if timeout is not None else _timeout_seconds()
    try:
        with httpx.Client(timeout=effective_timeout) as client:
            resp = client.post(
                f"{_base_url()}/v1/chat/completions",
                json=_chat_body(system, prompt, max_tokens),
                headers=_cf_headers(),
            )
    except httpx.TimeoutException:
        raise LLMUnavailable(
            f"Model timed out after {effective_timeout:g}s — "
            "it may be waking or loading"
        )
    except httpx.HTTPError as e:
        raise LLMUnavailable(f"Model unreachable: {e}")
    _raise_for_status(resp, "Model call")
    try:
        data = resp.json()
    except ValueError:
        raise LLMUnavailable("Model returned invalid JSON")
    return _extract_content(data)


def call_llm_3090(system: str, prompt: str, max_tokens: int = 2000,
                  timeout: float | None = None) -> str:
    """Synchronous chat call to Glimmer via llama-server.

    Same signature as before, so existing callers pick up the new backend
    with no change. Raises LLMUnavailable when the model is off, loading,
    refused, or unreachable. If the answer comes back empty, retry once
    with double the token budget. `timeout` overrides LLM_TIMEOUT_SECONDS
    for this call only (e.g. long Ask LLM answers); default is the env
    value / 300s.
    """
    content = _chat_sync(system, prompt, max_tokens, timeout=timeout)
    if not content:
        content = _chat_sync(system, prompt, max_tokens * 2, timeout=timeout)
    return content


def _chat_tools_sync(messages: list, tools: list, max_tokens: int,
                     timeout: float | None = None,
                     tool_choice: str = "auto") -> dict:
    """One chat call with tools. Returns the parsed first choice as
    {content, finish_reason, tool_calls}. Raises LLMUnavailable on any
    failure. Empty content with tool_calls is a normal tool turn, so
    (unlike _chat_sync) there is no empty-answer retry here."""
    effective_timeout = timeout if timeout is not None else _timeout_seconds()
    body = {
        "model": _model(),
        "messages": messages,
        "tools": tools,
        "tool_choice": tool_choice,
        "max_tokens": max_tokens,
        "temperature": 1.0,
        "top_p": 0.95,
        "top_k": 64,
        "stream": False,
    }
    try:
        with httpx.Client(timeout=effective_timeout) as client:
            resp = client.post(
                f"{_base_url()}/v1/chat/completions",
                json=body,
                headers=_cf_headers(),
            )
    except httpx.TimeoutException:
        raise LLMUnavailable(
            f"Model timed out after {effective_timeout:g}s — "
            "it may be waking or loading"
        )
    except httpx.HTTPError as e:
        raise LLMUnavailable(f"Model unreachable: {e}")
    _raise_for_status(resp, "Model call")
    try:
        data = resp.json()
    except ValueError:
        raise LLMUnavailable("Model returned invalid JSON")
    try:
        choice = data["choices"][0]
        message = choice["message"]
    except (KeyError, IndexError, TypeError, AttributeError):
        raise LLMUnavailable("Model returned no choices")
    return {
        "content": message.get("content")
        if isinstance(message.get("content"), str) else None,
        "finish_reason": choice.get("finish_reason"),
        "tool_calls": message.get("tool_calls")
        if isinstance(message.get("tool_calls"), list) else None,
    }


def call_llm_tools(messages: list, tools: list, max_tokens: int = 8000,
                   timeout: float | None = None,
                   tool_choice: str = "auto") -> dict:
    """Synchronous multi-message chat call with an OpenAI-style tools array.

    Returns {content, finish_reason, tool_calls} for the first choice:
    `content` is a string or None (None when the model only called tools),
    `tool_calls` is the list of requested calls or None. Raises
    LLMUnavailable when the model is off, loading, refused, or
    unreachable, so callers can treat "off" as a normal state.
    """
    return _chat_tools_sync(messages, tools, max_tokens, timeout=timeout,
                            tool_choice=tool_choice)


async def llm(prompt: str, system: str = "", max_tokens: int = 2000) -> str:
    """Async chat call. Returns "" on any failure (callers treat that as
    'LLM unavailable')."""
    try:
        async with httpx.AsyncClient(timeout=_timeout_seconds()) as client:
            resp = await client.post(
                f"{_base_url()}/v1/chat/completions",
                json=_chat_body(system, prompt, max_tokens),
                headers=_cf_headers(),
            )
        _raise_for_status(resp, "Model call")
        return _extract_content(resp.json())
    except Exception:
        return ""


def _probe_health() -> dict:
    """GET /health on the model route. Returns {ok, status_code, reason}."""
    try:
        with httpx.Client(timeout=PROBE_TIMEOUT_SECONDS) as client:
            resp = client.get(f"{_base_url()}/health", headers=_cf_headers())
        if resp.status_code == 200:
            return {"ok": True, "status_code": 200, "reason": ""}
        if resp.status_code in (401, 403):
            return {
                "ok": False,
                "status_code": resp.status_code,
                "reason": "refused by Cloudflare Access (service token missing or invalid)",
            }
        if resp.status_code == 503:
            return {"ok": False, "status_code": 503, "reason": "model loading"}
        return {"ok": False, "status_code": resp.status_code,
                "reason": f"health returned HTTP {resp.status_code}"}
    except httpx.TimeoutException:
        return {"ok": False, "status_code": None, "reason": "health probe timed out"}
    except httpx.HTTPError as e:
        return {"ok": False, "status_code": None, "reason": f"model unreachable: {e}"}


def _probe_wake() -> dict | None:
    """GET /api/status on the wake service, or None if unreachable.

    The wake service is not in this repo, so treat its payload
    defensively: every field is optional here.
    """
    try:
        with httpx.Client(timeout=PROBE_TIMEOUT_SECONDS) as client:
            resp = client.get(
                f"{_wake_base_url()}/api/status", headers=_cf_headers())
        if resp.status_code != 200:
            return None
        data = resp.json()
        return data if isinstance(data, dict) else None
    except Exception:
        return None


def get_llm_status() -> dict:
    """Combined model + workstation state for the UI.

    state is one of: off | waking | starting | ready | busy | refused.
    'waking' is not produced yet: the wake service's payload has not
    been inspected, so there is no confirmed field for an in-progress
    wake. Map it in PR 2 once the real payload is seen.
    Never raises — an unreachable probe becomes state 'off' (or
    'refused' when Access rejects the health probe).
    """
    health = _probe_health()
    wake = _probe_wake()

    if health["status_code"] in (401, 403):
        state, reason = "refused", health["reason"]
    elif wake is not None:
        host_up = bool(wake.get("host_up"))
        ssh_ok = bool(wake.get("ssh_ok"))
        llm_ready = bool(wake.get("llm_ready"))
        busy = bool(wake.get("busy"))
        if not host_up:
            state, reason = "off", "workstation is off"
        elif health["ok"]:
            state, reason = ("busy" if busy else "ready"), ""
        elif health["status_code"] == 503:
            state, reason = "starting", health["reason"]
        elif llm_ready and not health["ok"]:
            state, reason = "starting", "model reported ready but health is not 200 yet"
        elif not ssh_ok:
            state, reason = "off", "workstation up, SSH not reachable"
        else:
            state, reason = "off", "model not started"
    elif health["ok"]:
        state, reason = "ready", ""
    elif health["status_code"] == 503:
        state, reason = "starting", health["reason"]
    else:
        state, reason = "off", health["reason"]

    detail = {}
    if wake is not None:
        detail = wake.get("detail") if isinstance(wake.get("detail"), dict) else {}

    return {
        "state": state,
        "llm_ready": health["ok"],
        "busy": bool(wake.get("busy")) if wake is not None else False,
        "host_up": wake.get("host_up") if wake is not None else None,
        "ssh_ok": wake.get("ssh_ok") if wake is not None else None,
        "wake_reachable": wake is not None,
        "detail": detail,
        "reason": reason,
    }


async def fetch_url_text(url: str) -> str:
    """Fetch a URL and return cleaned text (HTML stripped)."""
    try:
        async with httpx.AsyncClient(timeout=15.0, follow_redirects=True,
                                      headers={"User-Agent": "Mozilla/5.0"}) as client:
            resp = await client.get(url)
            if resp.status_code == 200:
                text = resp.text
                text = re.sub(r"<script.*?>.*?</script>", "", text, flags=re.DOTALL)
                text = re.sub(r"<style.*?>.*?</style>", "", text, flags=re.DOTALL)
                text = re.sub(r"<[^>]+>", " ", text)
                text = re.sub(r"\s+", " ", text).strip()
                return text[:6000]
    except Exception as e:
        return f"Error fetching URL: {e}"
    return ""
