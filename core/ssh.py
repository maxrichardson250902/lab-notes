"""Retired in PR 3 — the SSH / Ollama / llama.cpp backend is gone.

The LLM is reached over HTTP via Cloudflare (core/llm.py). The only
helpers that survived the removal — elog, enrich_log, enrich_running
and title_similarity — now live in core/runlog.py. This module is an
alias for that module, so existing `import core.ssh as _ssh` callers
keep working (including `_ssh.enrich_running = ...` assignments and
the enrich_log rebinding in elog). Delete this shim once those
imports are repointed to core.runlog.
"""
import sys

from core import runlog

sys.modules[__name__] = runlog
