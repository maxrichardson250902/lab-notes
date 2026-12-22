"""Retired in PR 3 — Claude backend removed.

LLM calls go through core/llm.py (Glimmer via Cloudflare). The
llm_spend table, if present in an existing database, is left
untouched and unused.
"""
