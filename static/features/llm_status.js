// ── LLM status ───────────────────────────────────────────────────────────────
// Header chip (polls GET /api/llm/status) + full view with wake/start
// buttons (POST /api/llm/wake, POST /api/llm/llm-start, proxied by
// features/llm_status/router.py). The wake service starts each action
// in the background, so button clicks return immediately and the UI
// keeps polling — a wake or model start can take minutes.

var _llmStatusCache = null;
var _llmStatusPollStarted = false;
var _llmActionInFlight = false;

var _LLM_STATE_LABELS = {
  off: 'Model off',
  waking: 'Waking…',
  starting: 'Starting…',
  ready: 'Ready',
  busy: 'Busy',
  refused: 'Refused',
};

function _injectLlmStatusStyles() {
  if (document.getElementById('llm-status-css')) return;
  var st = document.createElement('style');
  st.id = 'llm-status-css';
  st.textContent =
    '.llm-chip{display:flex;align-items:center;gap:6px;padding:6px 10px;' +
    'background:transparent;border:1px solid var(--border2);border-radius:4px;' +
    'color:var(--muted);font-family:var(--sans);font-size:12px;cursor:pointer;' +
    'white-space:nowrap;transition:all .15s}' +
    '.llm-chip:hover{border-color:var(--accent);color:var(--accent)}' +
    '.llm-dot{width:9px;height:9px;border-radius:50%;background:var(--dim);flex-shrink:0}' +
    '.llm-chip[data-state="ready"] .llm-dot{background:var(--accent)}' +
    '.llm-chip[data-state="waking"] .llm-dot,.llm-chip[data-state="starting"] .llm-dot{background:var(--amber)}' +
    '.llm-chip[data-state="busy"] .llm-dot{background:var(--blue)}' +
    '.llm-chip[data-state="refused"] .llm-dot{background:var(--red)}' +
    '.llm-status-card{background:var(--surface);border:1px solid var(--border);' +
    'border-radius:6px;padding:16px 18px;margin-bottom:16px;max-width:680px}' +
    '.llm-state-line{display:flex;align-items:center;gap:10px;font-family:var(--serif);' +
    'font-size:20px;font-weight:600}' +
    '.llm-state-line .llm-dot{width:11px;height:11px}' +
    '.llm-status-card[data-state="ready"] .llm-state-line .llm-dot{background:var(--accent)}' +
    '.llm-status-card[data-state="waking"] .llm-state-line .llm-dot,' +
    '.llm-status-card[data-state="starting"] .llm-state-line .llm-dot{background:var(--amber)}' +
    '.llm-status-card[data-state="busy"] .llm-state-line .llm-dot{background:var(--blue)}' +
    '.llm-status-card[data-state="refused"] .llm-state-line .llm-dot{background:var(--red)}' +
    '.llm-reason{margin-top:8px;color:var(--red);font-size:13px;line-height:1.5}' +
    '.llm-hint{margin-top:8px;color:var(--muted);font-size:13px;line-height:1.5}' +
    '.llm-actions{display:flex;gap:10px;margin:16px 0;flex-wrap:wrap}' +
    '.llm-actions .btn:disabled{opacity:.45;cursor:default}' +
    '.llm-facts{display:flex;flex-direction:column;gap:4px;font-size:13px}' +
    '.llm-fact{display:flex;gap:12px}' +
    '.llm-fact-name{color:var(--muted);font-family:var(--mono);font-size:11px;' +
    'letter-spacing:1px;text-transform:uppercase;min-width:130px;padding-top:1px}' +
    '.llm-fact-value{color:var(--text);word-break:break-word}';
  document.head.appendChild(st);
}

function _llmYesNo(v) {
  if (v === true) return 'Yes';
  if (v === false) return 'No';
  return 'Unknown';
}

function _paintLlmChip(status) {
  var chip = document.getElementById('llm-chip');
  if (!chip) return;
  var state = (status && status.state) || 'off';
  chip.dataset.state = state;
  var label = chip.querySelector('.llm-chip-label');
  if (label) label.textContent = _LLM_STATE_LABELS[state] || 'Model off';
}

function _paintLlmStatusBody(status) {
  var body = document.getElementById('llm-status-body');
  if (!body) return;
  var state = (status && status.state) || 'off';
  var canWake = state === 'off' && !_llmActionInFlight;
  var canStart = state === 'off' && status && status.host_up === true && !_llmActionInFlight;

  var hint = '';
  if (state === 'off' && status && status.host_up === false) {
    hint = 'Workstation is off. Use Wake workstation, then Start model once the host is up.';
  } else if (state === 'off' && status && status.host_up === true) {
    hint = 'Workstation is up but the model is not running. Use Start model.';
  } else if (state === 'waking' || state === 'starting') {
    hint = 'This can take minutes. Leave this page — the status keeps polling.';
  } else if (state === 'refused') {
    hint = 'Check the Cloudflare Access service token and that the wake app accepts it.';
  } else if (state === 'busy') {
    hint = 'A request is running on the model. Other requests queue.';
  } else if (state === 'ready') {
    hint = 'The model is ready to use.';
  }

  var html = '<div class="llm-status-card" data-state="' + esc(state) + '">';
  html += '<div class="llm-state-line"><span class="llm-dot"></span>' +
    esc(_LLM_STATE_LABELS[state] || 'Model off') + '</div>';
  if (status && status.reason) {
    html += '<div class="llm-reason">' + esc(status.reason) + '</div>';
  }
  if (hint) {
    html += '<div class="llm-hint">' + esc(hint) + '</div>';
  }
  html += '<div class="llm-actions">';
  html += '<button class="btn" id="llm-wake-btn"' + (canWake ? '' : ' disabled') + '>Wake workstation</button>';
  html += '<button class="btn primary" id="llm-start-btn"' + (canStart ? '' : ' disabled') + '>Start model</button>';
  html += '</div>';
  html += '<div class="llm-facts">';
  html += '<div class="llm-fact"><span class="llm-fact-name">Model ready</span><span class="llm-fact-value">' +
    esc(_llmYesNo(status ? status.llm_ready : null)) + '</span></div>';
  html += '<div class="llm-fact"><span class="llm-fact-name">Busy</span><span class="llm-fact-value">' +
    esc(_llmYesNo(status ? status.busy : null)) + '</span></div>';
  html += '<div class="llm-fact"><span class="llm-fact-name">Host up</span><span class="llm-fact-value">' +
    esc(_llmYesNo(status ? status.host_up : null)) + '</span></div>';
  html += '<div class="llm-fact"><span class="llm-fact-name">SSH ok</span><span class="llm-fact-value">' +
    esc(_llmYesNo(status ? status.ssh_ok : null)) + '</span></div>';
  html += '<div class="llm-fact"><span class="llm-fact-name">Wake reachable</span><span class="llm-fact-value">' +
    esc(_llmYesNo(status ? status.wake_reachable : null)) + '</span></div>';
  html += '</div>';
  if (status && status.detail && typeof status.detail === 'object' &&
      Object.keys(status.detail).length) {
    html += '<div class="llm-facts" style="margin-top:14px">';
    Object.keys(status.detail).forEach(function(k) {
      var v = status.detail[k];
      html += '<div class="llm-fact"><span class="llm-fact-name">' + esc(k) +
        '</span><span class="llm-fact-value">' +
        esc(typeof v === 'string' ? v : JSON.stringify(v)) + '</span></div>';
    });
    html += '</div>';
  }
  html += '</div>';
  body.innerHTML = html;

  var wakeBtn = document.getElementById('llm-wake-btn');
  if (wakeBtn) wakeBtn.addEventListener('click', function() { _llmAction('wake', wakeBtn); });
  var startBtn = document.getElementById('llm-start-btn');
  if (startBtn) startBtn.addEventListener('click', function() { _llmAction('llm-start', startBtn); });
}

async function _refreshLlmStatus() {
  try {
    var status = await api('GET', '/api/llm/status');
    _llmStatusCache = status;
  } catch (e) {
    _llmStatusCache = {
      state: 'off', llm_ready: false, busy: false,
      host_up: null, ssh_ok: null, wake_reachable: false, detail: {},
      reason: 'Could not reach status endpoint: ' + e.message,
    };
  }
  _paintLlmChip(_llmStatusCache);
  _paintLlmStatusBody(_llmStatusCache);
}

async function _llmAction(action, btn) {
  if (_llmActionInFlight) return;
  _llmActionInFlight = true;
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Sending…';
  }
  try {
    var resp = await fetch('/api/llm/' + action, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    var data = null;
    try { data = await resp.json(); } catch (e) { data = null; }
    if (!resp.ok) {
      toast((data && data.reason) || ('Request failed (HTTP ' + resp.status + ')'), true);
    } else if (action === 'wake') {
      toast('Wake requested — workstation waking…');
    } else {
      toast('Model start requested — this can take minutes…');
    }
    setTimeout(_refreshLlmStatus, 3000);
  } catch (e) {
    toast('Request failed: ' + e.message, true);
  } finally {
    _llmActionInFlight = false;
    _paintLlmStatusBody(_llmStatusCache);
  }
}

function _injectLlmChip() {
  if (document.getElementById('llm-chip')) return;
  var host = document.querySelector('.header-right');
  if (!host) {
    // Script may run before the header is parsed in some embedding; retry once.
    if (!window._llmChipRetried) {
      window._llmChipRetried = true;
      setTimeout(_injectLlmChip, 1000);
    }
    return;
  }
  var chip = document.createElement('button');
  chip.type = 'button';
  chip.id = 'llm-chip';
  chip.className = 'llm-chip';
  chip.dataset.state = 'off';
  chip.innerHTML = '<span class="llm-dot"></span><span class="llm-chip-label">Model off</span>';
  chip.title = 'LLM status — click for details';
  chip.addEventListener('click', function() { setView('llm_status'); });
  host.insertBefore(chip, host.firstChild);
}

function _startLlmStatusPoll() {
  if (_llmStatusPollStarted) return;
  _llmStatusPollStarted = true;
  _injectLlmStatusStyles();
  _injectLlmChip();
  _refreshLlmStatus();
  setInterval(_refreshLlmStatus, 20000);
}

async function renderLlmStatus(el) {
  var title = document.getElementById('page-title');
  if (title) title.textContent = 'LLM Status';
  el.innerHTML =
    '<div style="max-width:680px">' +
    '<h2 style="font-family:var(--serif);font-size:24px;font-weight:600;margin-bottom:6px">LLM Status</h2>' +
    '<div style="color:#8a7f72;font-size:13px;margin-bottom:24px">' +
    'Glimmer model on the workstation. Status is polled every 20 seconds.</div>' +
    '<div id="llm-status-body"><div class="llm-status-card">Checking…</div></div>' +
    '</div>';
  _startLlmStatusPoll();
  if (_llmStatusCache) _paintLlmStatusBody(_llmStatusCache);
  else _refreshLlmStatus();
}

registerView('llm_status', renderLlmStatus);

_startLlmStatusPoll();
