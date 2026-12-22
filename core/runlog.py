"""Shared run-log state for the LLM-backed background jobs.

Moved out of core/ssh.py in PR 3. The model is now reached over HTTP
via Cloudflare (core/llm.py), so no SSH, Wake-on-LAN or LLM-backend
code lives here — just the timestamped log and the in-flight flag
that enrichment, plan_converter and workflow share, plus the
title-similarity helper enrichment uses for de-duplication.
"""
from datetime import datetime

# Shared enrichment state
enrich_running = False
enrich_log: list[str] = []


def elog(msg: str):
    global enrich_log
    entry = f"[{datetime.utcnow().strftime('%H:%M:%S')}] {msg}"
    enrich_log.append(entry)
    enrich_log = enrich_log[-40:]
    print(entry)


def title_similarity(a: str, b: str) -> float:
    """Simple word overlap similarity between two titles."""
    wa = set(a.lower().split())
    wb = set(b.lower().split())
    if not wa or not wb:
        return 0.0
    return len(wa & wb) / max(len(wa), len(wb))
