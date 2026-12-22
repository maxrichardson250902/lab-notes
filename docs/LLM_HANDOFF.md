# Lab Notes — LLM integration handoff

Written 2026-12-22, after PR #14 merged. `main` tip: `87c81a9` (merge of PR #14).
Repo: `maxrichardson250902/lab-notes`. Host checkout: `~/services/lab-notes` on the home server (`max@maxrrr`), container on host networking, port **3003**.

## Goal

Rebuild the Lab Notes LLM integration around the **Glimmer 1.5 30B** model served by llama-server on the user's workstation, reached over HTTP via Cloudflare (replacing the old SSH/Ollama/Claude layer). Surfaces so far:

- **Header chip + popover** — LLM status with Wake / Start model buttons (one click from every view).
- **Ask LLM floating pill** — quick questions, optionally about highlighted text or a whole project's history. Draggable floating box, shortcut rebindable in Settings.
- **LLM Chat landing page** (sidebar) — longer, persisted, multi-turn conversations; whole projects pulled in as context blocks.

Enrichment (the old LLM feature) is **dropped** by the user — do not revive it. The pill and chat page are the LLM surfaces.

## Architecture (current)

- `core/llm.py` — single entry point `call_llm_3090(system, prompt, max_tokens=2000, timeout=None)`. Synchronous, OpenAI-compatible `POST $LLM_BASE_URL/v1/chat/completions` with `CF-Access-Client-Id` / `CF-Access-Client-Secret` headers (from env only, both must be set or Access refuses with 401/403). Model listens only on the workstation's localhost:8080; public routes are the LLM and wake domains behind Cloudflare Access (Service Auth policies for the token).
- Sampling defaults live in `core/llm.py`: temperature 1.0, top_p 0.95, top_k 64. Empty answers retry once at double token budget. Only `choices[0].message.content` is read. `timeout` defaults to `LLM_TIMEOUT_SECONDS` env (300s); ask_llm and llm_chat pass `timeout=3600`, `max_tokens=120000` (a ceiling, not a target).
- "Model off" is a normal state: `call_llm_3090` raises `LLMUnavailable`; callers return HTTP 503 and show Wake/Start buttons.
- `get_llm_status()` combines model `/health` with wake service `GET $WAKE_BASE_URL/api/status`. States: `off | waking | starting | ready | busy | refused`. **Note:** `waking` is not yet produced (no confirmed wake-service field for it — payload was never inspected).
- Wake actions: `POST /api/llm/wake` and `POST /api/llm/llm-start`, proxied by `features/llm_status/router.py` to the wake service (needs `X-Wake: 1`). Wake/start are async on the wake side; buttons return immediately.
- `features/ask_llm/router.py` — `POST /api/ask-llm {question, context}` (stateless, no DB; caps: question 20k, context 100k chars) and `GET /api/ask-llm/project-context?projects=A,B`. The builder `build_project_context(names)` lives here and is imported by llm_chat. It reads `entries` by `group_name` plus workflow `day_documents` blocks tagged with the project, via lazy imports from `features.workflow.router` (`_extract_blocks_html_for_group`, `html_to_plain_text`). Cap 100k chars with a `truncated` flag, max 10 projects.
- `features/llm_chat/router.py` — persisted chats. Tables `llm_chats` / `llm_chat_messages` registered via `register_table()` at import (additive only, created on container start by `init_all_tables()`). Endpoints under `/api/llm-chat/*`: list/create/get/delete chats, `POST /chats/{id}/context` (stores a `role='context'` message), `POST /chats/{id}/messages` (flattens history into one prompt for `call_llm_3090`; on 503 the just-sent user message is rolled back). Prompt cap 200k chars; oldest context blocks dropped from the prompt (not the DB) if over.
- Frontend: `static/features/ask_llm.js` (floating pill, `Ctrl+Shift+A` via the shortcut registry `window._sc`, fallback hardcoded) and `static/features/llm_chat.js` (wide view, two-pane layout). Both render answers with `textContent` only.
- Shortcuts: `static/features/settings.js` contains the `_sc` registry (localStorage `lab_shortcuts`, Settings → Keyboard shortcuts, conflict + browser-reserved checks). `askllm` is registered there with default `Ctrl+Shift+A`.

## PR history (all merged unless noted)

| PR | What |
|---|---|
| #2 | Glimmer HTTP client in `core/llm.py` |
| #3 | LLM status UI (chip + popover, wake/start) |
| #4 | Wake/start moved into header-chip popover |
| #5 | Remove SSH/Ollama/Claude layer; helpers moved verbatim to `core/runlog.py`; `core/ssh.py` left as a shim alias; `core/claude.py` tombstoned |
| #6 | Enrichment wake prompt — superseded, **merge status unconfirmed** (user dropped enrichment) |
| #7 | Ask LLM pill (stateless, selection context) + 3600s timeout |
| #8 | Ask LLM floating pill + project-context endpoint |
| #9 | Register `askllm` shortcut |
| #10 | Fix settings.js syntax error (dropped quote, line 151) |
| #11 | LLM Chat landing page + tables |
| #12 | LLM Chat restyle (design tokens, `wide: true`) |
| #13 | Add missing `features/llm_chat/__init__.py` (feature never registered → all 404s) |
| #14 | Fix unterminated CSS string swallowing half the chat stylesheet |

## Working rules for the next agent

- **PRs only.** Never write to `main`, never merge, never force. If a GitHub write fails, report the exact message and stop.
- **Ask first** before changing `core/`, compose, `requirements.txt`, `Dockerfile`, `.github/`, `.gitignore`, or `build.py` — exception: adding a feature name to `FEATURE_ORDER` in `build.py` is fine.
- Secrets only via environment variables. Never touch `.env`, keys, or `*.db`. Database changes additive only.
- One feature per session; small diffs, mostly in the feature's own files.
- Status is "written, not run" unless the human reports testing it. Hand over exact test/deploy commands.
- Use `ghread_read` for repo files (returns exact text, line numbers, SHA). `github_search_code` is unreliable (returns `incomplete_results: true, total_count: 0` or ignores the repo qualifier). Sandbox JS has no network.
- GitHub MCP tools can create/update/push files but **cannot delete files** and cannot do partial edits — large files must be re-pushed whole. Verify with `ghread_read` after a whole-file re-push, and have the user run `node --check <file>` on the host (node is available there). `node --check` stops at the first error, so re-run after fixing.
- `api()` in `static/core.js` throws a plain `Error` with the response **text** — no `.status`. Use raw `fetch` where the HTTP status matters (e.g. 503 gating).
- **Every new feature package needs an empty `__init__.py`**, or `features.discover_features` (`pkgutil.iter_modules`) never sees it and all its routes 404 silently.
- Feature tables: `register_table(name, "CREATE TABLE IF NOT EXISTS ...")` at router import time. No `core/` change needed.
- Views: `registerView('name', renderFn, { wide: true })` opts into `.content.wide` (`--wide-cap` from Settings → Wide view max width). New feature JS must be added to `FEATURE_ORDER` in `build.py` or it is silently skipped. Sidebar entries are hand-written nav items in `static/index.dev.html`.
- Build/deploy (from the `lab-notes-dev` skill; `NEW_FEATURE_PROMPT.md` in the repo is **stale** — it still references `core/ssh`, Claude, and `--no-cache` builds):
  - Static-only: `python3 build.py` + hard refresh ( `./static` is bind-mounted; the container serves the host's `index.html`).
  - Any `.py` or static: `python3 build.py && docker compose build && docker compose up -d` (cached build; **Python code is baked into the image — only `./static` is bind-mounted, so a `build.py`-only deploy leaves Python endpoints 404ing**).
  - `requirements.txt` / `Dockerfile`: same, with `docker compose build --no-cache` once.
  - Compose-only: `docker compose up -d`.
- Gotchas already hit: whole-file re-pushes of `settings.js` (703 lines) dropped a quote (PR #10) and an extra quote in a CSS `content:` string swallowed the rest of a stylesheet (PR #14). Verify after every whole-file push.

## Next steps (in rough priority order)

1. **Tool-calling probe** (decides the lab harness design): send a `tools` request through llama-server (check `--jinja` / chat template) and see whether Glimmer returns `finish_reason: tool_calls`. If yes, a real tool-use harness is possible (tools = Lab Notes API calls: search entries, read workflow days, DNA lookups...). If no, fall back to prompt-driven retrieval (model asks which project/data, server prefetches — like the current context pull).
2. **Two-harness question** (user asked, unanswered in code): a harness = system prompt + tools + loop + skills files; two harnesses can share **one** llama-server (different prompts/tool sets, parallel slots via `-np`) at no extra VRAM. Two separate instances cost ~2× VRAM (~19 GB observed per instance) and need the wake service + Cloudflare to manage two endpoints. Recommendation given: start with one server, two harnesses. Need `nvidia-smi` free memory before deciding on two instances.
3. **Lab harness with website skills**: skills as instruction files injected into the system prompt, tools wrapping existing API endpoints. Builds on (1).
4. **Cleanup PRs (separate, small):** delete the `core/ssh.py` shim (repoint imports in `features/enrichment`, `features/plan_converter`, `features/workflow` from `core.ssh` to `core.runlog` first); fix `plan_converter`'s initial stage still set to `"waking"`; decide on the orphaned `llm_spend` table; inline wake/start prompts for plan_converter and workflow Process Day (not yet done).
5. Verify whether PR #6 was ever merged; close it if not (enrichment is dropped).

## Open questions for the user

- Does the LLM Chat page now look right after PR #14? (They only ever saw the restyle in its broken, unstyled state — if the corrected look still isn't to their taste, revert PR #12's CSS to the pre-#12 version.)
- VRAM available on the workstation (`nvidia-smi`) — decides one vs two model instances.
- Do they want streaming answers in the chat page? Currently blocking requests (up to 3600s timeout); `stream: false` is hardcoded in `core/llm.py`.
