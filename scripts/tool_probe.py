#!/usr/bin/env python3
"""Tool-calling probe for Glimmer 1.5 30B via llama-server.

Decides whether the model returns real tool calls (finish_reason
"tool_calls" + choices[0].message.tool_calls), which is what a tool-use
harness for Lab Notes depends on. If the server was started without
--jinja, or its chat template has no tool support, this typically
comes back as a plain text answer or an HTTP error instead.

This does NOT use core.llm.call_llm_3090: that helper sends no `tools`
and discards tool_calls/finish_reason. It reuses only the env/headers
helpers (_base_url, _model, _cf_headers, _timeout_seconds) so the probe
talks to exactly the route the app uses. No secrets are printed and
nothing is written to the database.

Run (from ~/services/lab-notes, after pulling and rebuilding so the
script is baked into the image):

    docker compose exec lab-notes python3 scripts/tool_probe.py

Exit codes: 0 = tool call obtained, 1 = no tool call, 2 = model
unreachable/off (wake/start it first and re-run).
"""
import json
import os
import sys

# Python puts the script's directory (scripts/) on sys.path, not the
# repo root, so `import core` fails under
# `docker compose exec lab-notes python3 scripts/tool_probe.py`.
# Add the repo root first.
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import httpx

from core.llm import _base_url, _model, _cf_headers, _timeout_seconds

MAX_TOKENS = 4000
HEALTH_TIMEOUT_SECONDS = 5

TOOLS = [
    {
        "type": "function",
        "function": {
            "name": "search_entries",
            "description": (
                "Search the lab notebook for entries matching a query. "
                "Use this whenever the answer needs data from the lab "
                "notes instead of guessing."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "query": {
                        "type": "string",
                        "description": "Search text, e.g. a plasmid name like MR84.",
                    },
                    "project": {
                        "type": "string",
                        "description": "Optional project name to restrict the search to.",
                    },
                    "max_results": {
                        "type": "integer",
                        "description": "Maximum number of entries to return.",
                        "default": 5,
                    },
                },
                "required": ["query"],
            },
        },
    }
]

SYSTEM = (
    "You are a lab notebook assistant for a scientist. You have tools "
    "for looking up lab data. When a question needs data from the lab "
    "notes, use a tool instead of guessing. Do not invent results, "
    "numbers, or protocol details."
)
PROMPT = (
    "Find the notebook entries about plasmid MR84. Search for them — "
    "do not guess what is in the lab notes."
)


def _print_raw(label, resp):
    print(f"\n--- {label}: HTTP {resp.status_code} ---")
    try:
        print(json.dumps(resp.json(), indent=2))
    except ValueError:
        print(resp.text[:2000])


def _classify(data):
    """Return (verdict, tool_calls). Verdicts: TOOL_CALL,
    MALFORMED_TOOL_CALL, TEXT_ANSWER, EMPTY, BAD_RESPONSE."""
    try:
        choice = data["choices"][0]
        message = choice["message"]
        finish_reason = choice.get("finish_reason")
    except (KeyError, IndexError, TypeError, AttributeError):
        return "BAD_RESPONSE", None
    tool_calls = message.get("tool_calls") if isinstance(message, dict) else None
    if isinstance(tool_calls, list) and tool_calls:
        for call in tool_calls:
            try:
                fn = call["function"]
                json.loads(fn["arguments"])  # arguments arrive as a JSON string
                if not call.get("id") or not fn.get("name"):
                    return "MALFORMED_TOOL_CALL", tool_calls
            except (KeyError, TypeError, ValueError):
                return "MALFORMED_TOOL_CALL", tool_calls
        if finish_reason == "tool_calls":
            return "TOOL_CALL", tool_calls
        return "MALFORMED_TOOL_CALL", tool_calls
    content = message.get("content") if isinstance(message, dict) else None
    if isinstance(content, str) and content.strip():
        return "TEXT_ANSWER", None
    return "EMPTY", None


def _run(messages, label, tool_choice=None, tools=True):
    """One chat call with (optionally) tools. Returns (verdict, data)."""
    print(f"\n=== {label} ===")
    body = {
        "model": _model(),
        "messages": messages,
        "max_tokens": MAX_TOKENS,
        "temperature": 1.0,
        "top_p": 0.95,
        "top_k": 64,
        "stream": False,
    }
    if tools:
        body["tools"] = TOOLS
        body["tool_choice"] = tool_choice or "auto"
    try:
        with httpx.Client(timeout=_timeout_seconds()) as client:
            resp = client.post(
                f"{_base_url()}/v1/chat/completions",
                json=body,
                headers=_cf_headers(),
            )
    except httpx.TimeoutException:
        print(f"VERDICT: TIMEOUT after {_timeout_seconds():g}s")
        return "TIMEOUT", None
    except httpx.HTTPError as e:
        print(f"VERDICT: UNREACHABLE: {e}")
        return "UNREACHABLE", None
    _print_raw(label, resp)
    if resp.status_code != 200:
        print(f"VERDICT: HTTP_{resp.status_code}")
        return f"HTTP_{resp.status_code}", None
    try:
        data = resp.json()
    except ValueError:
        print("VERDICT: BAD_RESPONSE (invalid JSON)")
        return "BAD_RESPONSE", None
    verdict, tool_calls = _classify(data)
    print(f"VERDICT: {verdict}")
    if tool_calls:
        for call in tool_calls:
            print(f"  tool_call id={call.get('id')} "
                  f"name={call['function'].get('name')} "
                  f"arguments={call['function'].get('arguments')}")
    return verdict, data


def _fake_search_entries(arguments):
    """Canned result for the round-trip test. Clearly fake on purpose."""
    try:
        args = json.loads(arguments) if isinstance(arguments, str) else arguments
    except ValueError:
        args = {}
    if not isinstance(args, dict):
        args = {}
    return json.dumps({
        "fake": True,
        "note": "Canned probe result, not real lab data.",
        "query": args.get("query", ""),
        "results": [
            {
                "date": "2026-12-20",
                "title": "MR84 transformation",
                "snippet": "FAKE RESULT: probe only.",
            }
        ],
    })


def _round_trip(first_data):
    """Feed the model's tool calls back with fake results and see if it
    then answers from the result instead of calling a tool again."""
    print("\n=== Round-trip: tool result fed back ===")
    try:
        assistant_msg = first_data["choices"][0]["message"]
        tool_calls = assistant_msg["tool_calls"]
    except (KeyError, IndexError, TypeError):
        print("ROUND-TRIP: INCOMPLETE (no tool_calls to feed back)")
        return
    messages = [
        {"role": "system", "content": SYSTEM},
        {"role": "user", "content": PROMPT},
        {
            "role": "assistant",
            # Echo the assistant turn verbatim (tool_calls preserved);
            # content is "" when the model returned null.
            "content": assistant_msg.get("content")
            if isinstance(assistant_msg.get("content"), str) else "",
            "tool_calls": tool_calls,
        },
    ]
    for call in tool_calls:
        messages.append({
            "role": "tool",
            "tool_call_id": call.get("id", ""),
            "name": call["function"].get("name", ""),
            "content": _fake_search_entries(call["function"].get("arguments", "{}")),
        })
    verdict, data = _run(messages, "Round-trip", tools=True, tool_choice="auto")
    content = ""
    try:
        content = data["choices"][0]["message"].get("content") or ""
    except (TypeError, AttributeError, KeyError, IndexError):
        pass
    if verdict == "TEXT_ANSWER" and isinstance(content, str) and content.strip():
        print("ROUND-TRIP: PASS (model answered from the tool result)")
    else:
        print(f"ROUND-TRIP: INCOMPLETE (verdict={verdict}; "
              "check the raw response above)")


def main():
    print(f"Probe target: {_base_url()} model={_model()} "
          f"timeout={_timeout_seconds():g}s max_tokens={MAX_TOKENS}")
    try:
        with httpx.Client(timeout=HEALTH_TIMEOUT_SECONDS) as client:
            resp = client.get(f"{_base_url()}/health", headers=_cf_headers())
    except httpx.HTTPError as e:
        print(f"Health probe failed: {e}")
        print("Model unreachable — wake/start it first (header chip), then re-run.")
        return 2
    print(f"Health: HTTP {resp.status_code}")
    if resp.status_code != 200:
        print("Model is not ready — wake/start it first (header chip), then re-run.")
        return 2

    messages = [
        {"role": "system", "content": SYSTEM},
        {"role": "user", "content": PROMPT},
    ]
    verdict, data = _run(messages, "Test 1: tool_choice=auto")
    if verdict != "TOOL_CALL":
        verdict, data = _run(
            messages, "Test 2: tool_choice=required", tool_choice="required")

    if verdict != "TOOL_CALL":
        print(f"\nRESULT: FAIL — no usable tool call (last verdict: {verdict}).")
        print("Likely: llama-server started without --jinja, or its chat "
              "template has no tool support. Fix that on the workstation, "
              "then re-run. Do not build the harness on prompt-driven "
              "retrieval until this is confirmed.")
        return 1

    print("\nRESULT: PASS — Glimmer returns tool calls.")
    _round_trip(data)
    return 0


if __name__ == "__main__":
    sys.exit(main())
