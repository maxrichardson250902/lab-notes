"""LLM status — backend for the model/workstation state indicator.

PR 1: backend only. GET /api/llm/status reports off | waking | starting |
ready | busy | refused (with a reason) by combining the model's
/health probe with the wake service's /api/status, via core.llm.

The UI indicator and wake/start buttons land in PR 2; nothing here
writes to the database and no nav item is registered yet.
"""
from fastapi import APIRouter

from core.llm import get_llm_status

router = APIRouter(prefix="/api", tags=["llm_status"])


@router.get("/llm/status")
def llm_status():
    """Current model + workstation state. Never errors: an unreachable
    probe comes back as state 'off' with a reason, so the UI can always
    render something."""
    try:
        return get_llm_status()
    except Exception as e:  # get_llm_status is designed not to raise; belt and braces
        return {
            "state": "off",
            "llm_ready": False,
            "busy": False,
            "host_up": None,
            "ssh_ok": None,
            "wake_reachable": False,
            "detail": {},
            "reason": f"status check failed: {e}",
        }
