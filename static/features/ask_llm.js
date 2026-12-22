// ── Ask LLM ─────────────────────────────────────────────────────────────────
// Header pill (Ctrl+Shift+A) that opens a panel for asking the Glimmer
// model questions, optionally about whatever text is currently selected.
let _askInFlight = false;
let _askPanelOpen = false;

function _askInjectStyles() {
  if (document.getElementById('ask-llm-css')) return;
  var style = document.createElement('style');
  style.id = 'ask-llm-css';
  style.textContent =
    '.ask-wrap{position:relative}' +
    '.ask-panel{display:none;position:absolute;right:0;top:calc(100% + 8px);z-index:200;' +
    'width:min(560px,90vw);background:var(--bg,#fff);border:1px solid var(--border2,#d5cec0);' +
    'border-radius:10px;box-shadow:0 8px 28px rgba(0,0,0,.18);padding:14px;}' +
    '.ask-panel.open{display:block}' +
    '.ask-panel label{display:block;font-size:.72rem;font-weight:700;letter-spacing:.08em;' +
    'text-transform:uppercase;color:var(--muted,#8a7f72);margin:10px 0 4px}' +
    '.ask-panel label:first-child{margin-top:0}' +
    '.ask-panel textarea{width:100%;box-sizing:border-box;font-family:inherit;font-size:.85rem;' +
    'color:var(--text,#4a4139);background:var(--bg-alt,#faf8f4);border:1px solid var(--border2,#d5cec0);' +
    'border-radius:6px;padding:8px 10px;resize:vertical}' +
    '.ask-answer{white-space:pre-wrap;font-size:.86rem;line-height:1.55;' +
    'color:var(--text,#4a4139);background:var(--bg-alt,#faf8f4);border:1px solid var(--border2,#d5cec0);' +
    'border-radius:6px;padding:10px;min-height:48px}' +
    '.ask-actions{display:flex;gap:8px;margin-top:10px;flex-wrap:wrap}' +
    '.ask-error{color:var(--red,#c0796a);font-size:.84rem;margin-top:10px}' +
    '.ask-model-actions{display:none;gap:8px;margin-top:10px}' +
    '.ask-model-actions.show{display:flex}';
  document.head.appendChild(style);
}

function _askClosePanel() {
  var panel = document.getElementById('ask-panel');
  if (panel) panel.classList.remove('open');
  _askPanelOpen = false;
}

function _askTogglePanel() {
  var panel = document.getElementById('ask-panel');
  if (!panel) return;
  var open = panel.classList.toggle('open');
  _askPanelOpen = open;
  if (open) {
    // Capture whatever is highlighted right now, as the context.
    var sel = (window.getSelection && window.getSelection().toString()) || '';
    if (sel.trim()) {
      var ctx = document.getElementById('ask-context');
      if (ctx && !ctx.value.trim()) ctx.value = sel.trim();
    }
    var q = document.getElementById('ask-question');
    if (q) q.focus();
  }
}

async function _askRefreshModelGating() {
  var startBtn = document.getElementById('ask-start-btn');
  if (!startBtn) return;
  try {
    var r = await fetch('/api/llm/status');
    if (!r.ok) return;
    var s = await r.json();
    startBtn.disabled = !(s && s.host_up === true);
  } catch (e) {}
}

async function _askModelAction(action, btn) {
  if (btn) btn.disabled = true;
  try {
    var resp = await fetch('/api/llm/' + action, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}'
    });
    var data = null;
    try { data = await resp.json(); } catch (e) { data = null; }
    if (!resp.ok) {
      toast((data && data.reason) || ('Request failed (HTTP ' + resp.status + ')'), true);
    } else if (action === 'wake') {
      toast('Wake requested \u2014 workstation waking...');
    } else {
      toast('Model start requested \u2014 this can take minutes...');
    }
  } catch (e) {
    toast('Request failed: ' + e.message, true);
  }
  setTimeout(_askRefreshModelGating, 3000);
  _askRefreshModelGating();
}

async function _askSend() {
  if (_askInFlight) return;
  var q = document.getElementById('ask-question');
  var ctx = document.getElementById('ask-context');
  var answer = document.getElementById('ask-answer');
  var err = document.getElementById('ask-error');
  var modelActions = document.getElementById('ask-model-actions');
  var sendBtn = document.getElementById('ask-send-btn');
  var question = q ? q.value.trim() : '';
  if (!question) {
    if (err) { err.textContent = 'Type a question first.'; err.style.display = 'block'; }
    return;
  }
  _askInFlight = true;
  if (sendBtn) { sendBtn.disabled = true; sendBtn.textContent = 'Thinking...'; }
  if (err) { err.textContent = ''; err.style.display = 'none'; }
  if (modelActions) modelActions.classList.remove('show');
  if (answer) answer.textContent = 'Thinking...';
  try {
    var resp = await fetch('/api/ask-llm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        question: question,
        context: ctx ? ctx.value.trim() : ''
      })
    });
    var data = null;
    try { data = await resp.json(); } catch (e) { data = null; }
    if (!resp.ok) {
      var reason = (data && typeof data.detail === 'string' && data.detail) ||
        ('Request failed (HTTP ' + resp.status + ')');
      if (answer) answer.textContent = '';
      if (err) { err.textContent = reason; err.style.display = 'block'; }
      if (resp.status === 503 && modelActions) {
        modelActions.classList.add('show');
        _askRefreshModelGating();
      }
      return;
    }
    if (answer) answer.textContent = (data && data.answer) || '';
  } catch (e) {
    if (answer) answer.textContent = '';
    if (err) { err.textContent = 'Request failed: ' + e.message; err.style.display = 'block'; }
  } finally {
    _askInFlight = false;
    if (sendBtn) { sendBtn.disabled = false; sendBtn.textContent = 'Ask'; }
  }
}

function _askInjectPill() {
  if (document.getElementById('ask-wrap')) return;
  var host = document.querySelector('.header-right');
  if (!host) {
    if (!window._askPillRetried) {
      window._askPillRetried = true;
      setTimeout(_askInjectPill, 1000);
    }
    return;
  }
  var wrap = document.createElement('div');
  wrap.className = 'ask-wrap';
  wrap.id = 'ask-wrap';

  var pill = document.createElement('button');
  pill.type = 'button';
  pill.className = 'btn primary';
  pill.id = 'ask-pill';
  pill.textContent = 'Ask LLM';
  pill.title = 'Ask the model a question (Ctrl+Shift+A) \u2014 highlight text first to ask about it';
  pill.addEventListener('click', _askTogglePanel);
  wrap.appendChild(pill);

  var panel = document.createElement('div');
  panel.className = 'ask-panel';
  panel.id = 'ask-panel';

  var ctxLabel = document.createElement('label');
  ctxLabel.textContent = 'Context (highlighted text)';
  var ctx = document.createElement('textarea');
  ctx.id = 'ask-context';
  ctx.rows = 4;
  ctx.placeholder = 'Highlight text anywhere, then open this panel \u2014 it lands here. Or type/paste context.';

  var qLabel = document.createElement('label');
  qLabel.textContent = 'Question';
  var q = document.createElement('textarea');
  q.id = 'ask-question';
  q.rows = 2;
  q.placeholder = 'Ask about the text above, or anything else...';
  q.addEventListener('keydown', function(e) {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); _askSend(); }
  });

  var actions = document.createElement('div');
  actions.className = 'ask-actions';
  var sendBtn = document.createElement('button');
  sendBtn.className = 'btn primary';
  sendBtn.id = 'ask-send-btn';
  sendBtn.textContent = 'Ask';
  sendBtn.addEventListener('click', _askSend);
  var clearCtxBtn = document.createElement('button');
  clearCtxBtn.className = 'btn';
  clearCtxBtn.textContent = 'Clear context';
  clearCtxBtn.addEventListener('click', function() { ctx.value = ''; });
  var copyBtn = document.createElement('button');
  copyBtn.className = 'btn';
  copyBtn.textContent = 'Copy answer';
  copyBtn.addEventListener('click', function() {
    var a = document.getElementById('ask-answer');
    if (a && a.textContent && navigator.clipboard) {
      navigator.clipboard.writeText(a.textContent);
      toast('Answer copied');
    }
  });
  actions.appendChild(sendBtn);
  actions.appendChild(clearCtxBtn);
  actions.appendChild(copyBtn);

  var answerLabel = document.createElement('label');
  answerLabel.textContent = 'Answer';
  var answer = document.createElement('div');
  answer.className = 'ask-answer';
  answer.id = 'ask-answer';

  var err = document.createElement('div');
  err.className = 'ask-error';
  err.id = 'ask-error';
  err.style.display = 'none';

  var modelActions = document.createElement('div');
  modelActions.className = 'ask-model-actions';
  modelActions.id = 'ask-model-actions';
  var wakeBtn = document.createElement('button');
  wakeBtn.className = 'btn';
  wakeBtn.textContent = 'Wake workstation';
  wakeBtn.addEventListener('click', function() { _askModelAction('wake', wakeBtn); });
  var startBtn = document.createElement('button');
  startBtn.className = 'btn primary';
  startBtn.id = 'ask-start-btn';
  startBtn.textContent = 'Start model';
  startBtn.disabled = true;
  startBtn.addEventListener('click', function() { _askModelAction('llm-start', startBtn); });
  modelActions.appendChild(wakeBtn);
  modelActions.appendChild(startBtn);

  panel.appendChild(ctxLabel);
  panel.appendChild(ctx);
  panel.appendChild(qLabel);
  panel.appendChild(q);
  panel.appendChild(actions);
  panel.appendChild(answerLabel);
  panel.appendChild(answer);
  panel.appendChild(err);
  panel.appendChild(modelActions);
  wrap.appendChild(panel);
  host.insertBefore(wrap, host.firstChild);

  if (!window._askOutsideBound) {
    window._askOutsideBound = true;
    document.addEventListener('click', function(e) {
      var w = document.getElementById('ask-wrap');
      if (w && !w.contains(e.target)) _askClosePanel();
    });
    document.addEventListener('keydown', function(e) {
      if (e.key === 'Escape') _askClosePanel();
    });
  }
}

document.addEventListener('keydown', function(e) {
  if (e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey &&
      (e.key === 'A' || e.key === 'a')) {
    e.preventDefault();
    _askTogglePanel();
  }
});

_askInjectStyles();
_askInjectPill();
