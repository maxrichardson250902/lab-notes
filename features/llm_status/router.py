"""LLM status — backend for the model/workstation state indicator.

PR 1: backend only. GET /api/llm/status reports off | waking | starting |
ready | busy | refused (with a reason) by combining the model's
/health probe with the wake service's /api/status, via core.llm.

PR 2: UI indicator and wake/start buttons. POST /api/llm/wake and
POST /api/llm/llm-start proxy the wake service's /api/wake and
/api/llm-start (the browser cannot call the Access-protected wake
service directly, and the home-server container cannot reach the
host's 127.0.0.1). Nothing here writes to the database.

The wake service starts each action in the background, so these
proxies return as soon as the wake service accepts the request —
never block on a wake or model start that can take minutes.
"""
import os

import httpx
from fastapi import APIRouter
from fastapi.responses import JSONResponse

from core.llm import DEFAULT_WAKE_BASE_URL, get_llm_status

router = APIRouter(prefix="/api", tags=["llm_status"])

WAKE_TIMEOUT_SECONDS = 10


def _wake_base_url() -> str:
    return (os.getenv("WAKE_BASE_URL") or DEFAULT_WAKE_BASE_URL).rstrip("/")


def _cf_headers() -> dict:
    """Cloudflare Access service-token headers, only when both are set.

    Kept local to this feature (mirroring core.llm) so PR 2 does not
    touch core/. The wake app must accept service-token auth — i.e. a
    Service Auth policy for this token. If it still requires a
    Cf-Access-Jwt-Assertion header, the upstream answers 401/403 and
    _wake_action surfaces that reason instead of pretending success.
    """
    client_id = os.getenv("CF_ACCESS_CLIENT_ID")
    client_secret = os.getenv("CF_ACCESS_CLIENT_SECRET")
    if client_id and client_secret:
        return {
            "CF-Access-Client-Id": client_id,
            "CF-Access-Client-Secret": client_secret,
        }
    return {}


def _wake_action(action: str) -> JSONResponse:
    """Proxy POST $WAKE_BASE_URL/api/<action> with X-Wake: 1.

    `action` is only ever called with the literals "wake" and
    "llm-start" from the two routes below — never user input.
    """
    try:
        with httpx.Client(timeout=WAKE_TIMEOUT_SECONDS) as client:
            resp = client.post(
                f"{_wake_base_url()}/api/{action}",
                headers={**_cf_headers(), "X-Wake": "1"},
            )
    except httpx.TimeoutException:
        return JSONResponse(
            status_code=502,
            content={"ok": False, "action": action,
                     "reason": "wake service did not respond in time"},
        )
    except httpx.HTTPError as e:
        return JSONResponse(
            status_code=502,
            content={"ok": False, "action": action,
                     "reason": f"wake service unreachable: {e}"},
        )
    if resp.status_code in (401, 403):
        return JSONResponse(
            status_code=502,
            content={"ok": False, "action": action,
                     "reason": f"refused by Cloudflare Access (HTTP {resp.status_code}) "
                               "— is the service token set, and does the wake app "
                               "have a Service Auth policy for it?"},
        )
    if not (200 <= resp.status_code < 300):
        return JSONResponse(
            status_code=502,
            content={"ok": False, "action": action,
                     "reason": f"wake service returned HTTP {resp.status_code}"},
        )
    upstream = None
    try:
        parsed = resp.json()
        upstream = parsed if isinstance(parsed, dict) else None
    except ValueError:
        pass
    return JSONResponse(
        status_code=200,
        content={"ok": True, "action": action,
                 "status_code": resp.status_code, "upstream": upstream},
    )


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


@router.post("/llm/wake")
def llm_wake():
    """Ask the wake service to wake the workstation. Returns once the
    wake service accepts the request; waking takes minutes."""
    return _wake_action("wake")


@router.post("/llm/llm-start")
def llm_start():
    """Ask the wake service to start the model. Returns once the wake
    service accepts the request; starting takes minutes."""
    return _wake_action("llm-start")
