// ── Ask LLM ─────────────────────────────────────────────────────────────────
// Floating pill (like the protocol timer) that opens a draggable floating
// box for asking the Glimmer model questions, optionally about highlighted
// text or a whole project's lab history.
let _askInFlight = false;
let _askPanelOpen = false;
let _askProjectsLoaded = false;

function _askLoadGeom() {
  try { return JSON.parse(localStorage.getItem('lab_ask_geom') || 'null') || null; }
  catch (e) { return null; }
}
function _askSaveGeom(g) {
  try { localStorage.setItem('lab_ask_geom', JSON.stringify(g)); } catch (e) {}
}

function _askInjectStyles() {
  if (document.getElementById('ask-llm-css')) return;
  var style = document.createElement('style');
  style.id = 'ask-llm-css';
  style.textContent =
    '#ask-float{position:fixed;bottom:120px;right:16px;z-index:9900;pointer-events:auto}' +
    '.ask-pill{background:#5b7a5e;color:#fff;border:none;border-radius:20px;padding:8px 16px;' +
    'cursor:pointer;font-size:12px;font-weight:600;box-shadow:0 2px 12px rgba(60,52,42,.2);white-space:nowrap}' +
    '.ask-pill:hover{background:#4a6b4d}' +
    '#ask-panel{display:none;position:fixed;z-index:9901;width:min(640px,92vw);max-height:76vh;' +
    'flex-direction:column;background:#faf8f4;border:1px solid #d5cec0;border-radius:10px;' +
    'box-shadow:0 8px 28px rgba(60,52,42,.25);overflow:hidden}' +
    '#ask-panel.open{display:flex}' +
    '.ask-h{display:flex;align-items:center;gap:8px;padding:8px 12px;background:#f0ebe3;' +
    'border-bottom:1px solid #d5cec0;cursor:move;user-select:none;flex:0 0 auto}' +
    '.ask-h-title{font-size:13px;font-weight:700;color:#4a4139}' +
    '.ask-h-key{font-size:11px;color:#8a7f72;flex:1}' +
    '.ask-h-close{border:none;background:none;cursor:pointer;font-size:15px;color:#8a7f72;padding:2px 6px;line-height:1}' +
    '.ask-h-close:hover{background:#e8e2d8;color:#4a4139}' +
    '.ask-body{overflow-y:auto;padding:14px;display:flex;flex-direction:column;gap:8px}' +
    '.ask-body label{display:block;font-size:.72rem;font-weight:700;letter-spacing:.08em;' +
    'text-transform:uppercase;color:#8a7f72}' +
    '.ask-body textarea{width:100%;box-sizing:border-box;font-family:inherit;font-size:.85rem;' +
    'color:#4a4139;background:#fff;border:1px solid #d5cec0;border-radius:6px;padding:8px 10px;resize:vertical}' +
    '.ask-projects{max-height:140px;overflow-y:auto;border:1px solid #d5cec0;border-radius:6px;background:#fff;padding:6px 8px}' +
    '.ask-projects label{display:flex;gap:6px;align-items:center;font-size:.82rem;text-transform:none;letter-spacing:0;color:#4a4139;padding:2px 0;cursor:pointer}' +
    '.ask-answer{white-space:pre-wrap;font-size:.86rem;line-height:1.55;color:#4a4139;' +
    'background:#fff;border:1px solid #d5cec0;border-radius:6px;padding:10px;min-height:48px}' +
    '.ask-actions{display:flex;gap:8px;flex-wrap:wrap}' +
    '.ask-error{color:#c0796a;font-size:.84rem}' +
    '.ask-model-actions{display:none;gap:8px}' +
    '.ask-model-actions.show{display:flex}' +
    '.ask-status{font-size:.8rem;color:#8a7f72}' +
    '@media (max-width:640px){#ask-float{right:8px;bottom:136px}' +
    '#ask-panel{left:8px!important;right:8px!important;top:auto!important;bottom:8px!important;' +
    'width:auto!important;max-height:82vh}}';
  document.head.appendChild(style);
}

function _askPlacePanel() {
  var panel = document.getElementById('ask-panel');
  if (!panel) return;
  var g = _askLoadGeom();
  if (g && typeof g.x === 'number' && typeof g.y === 'number') {
    panel.style.left = Math.max(0, Math.min(g.x, Math.max(0, window.innerWidth - 140))) + 'px';
    panel.style.top = Math.max(0, Math.min(g.y, Math.max(0, window.innerHeight - 80))) + 'px';
    if (typeof g.w === 'number') panel.style.width = Math.max(320, Math.min(g.w, window.innerWidth - 16)) + 'px';
    return;
  }
  panel.style.left = Math.max(8, window.innerWidth - 640 - 16) + 'px';
  panel.style.top = Math.max(8, window.innerHeight - 760) + 'px';
}

function _askClosePanel() {
  var panel = document.getElementById('ask-panel');
  if (panel) panel.classList.remove('open');
  _askPanelOpen = false;
}

async function _askTogglePanel() {
  var panel = document.getElementById('ask-panel');
  if (!panel) return;
  var open = panel.classList.toggle('open');
  _askPanelOpen = open;
  if (open) {
    _askPlacePanel();
    // Capture whatever is highlighted right now, as the context \u2014
    // but never overwrite a context loaded from projects.
    var sel = (window.getSelection && window.getSelection().toString()) || '';
    var ctx = document.getElementById('ask-context');
    if (sel.trim() && ctx && !ctx.value.trim()) ctx.value = sel.trim();
    if (!_askProjectsLoaded) _askLoadProjects();
    var q = document.getElementById('ask-question');
    if (q) q.focus();
  }
}

async function _askLoadProjects() {
  var list = document.getElementById('ask-projects-list');
  if (!list) return;
  try {
    var r = await fetch('/api/workflow/projects');
    if (!r.ok) return;
    var data = await r.json();
    var projects = (data && data.projects) || [];
    list.innerHTML = '';
    if (!projects.length) {
      var empty = document.createElement('div');
      empty.className = 'ask-status';
      empty.textContent = 'No projects found yet.';
      list.appendChild(empty);
      return;
    }
    projects.forEach(function(p) {
      var label = document.createElement('label');
      var cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.value = p.name;
      var text = document.createElement('span');
      text.textContent = p.name + (p.day_count ? ' (' + p.day_count + ' days)' : '');
      label.appendChild(cb);
      label.appendChild(text);
      list.appendChild(label);
    });
    _askProjectsLoaded = true;
  } catch (e) {}
}

async function _askLoadProjectContext() {
  var list = document.getElementById('ask-projects-list');
  var status = document.getElementById('ask-projects-status');
  var ctx = document.getElementById('ask-context');
  var btn = document.getElementById('ask-load-projects-btn');
  if (!list) return;
  var checked = Array.prototype.filter.call(
    list.querySelectorAll('input[type="checkbox"]:checked'),
    function(cb) { return cb.checked; }
  ).map(function(cb) { return cb.value; });
  if (!checked.length) {
    if (status) status.textContent = 'Tick at least one project first.';
    return;
  }
  if (btn) { btn.disabled = true; btn.textContent = 'Loading...'; }
  try {
    var r = await fetch('/api/ask-llm/project-context?projects=' + encodeURIComponent(checked.join(',')));
    var data = null;
    try { data = await r.json(); } catch (e) { data = null; }
    if (!r.ok) {
      if (status) status.textContent = (data && typeof data.detail === 'string' && data.detail) || ('Load failed (HTTP ' + r.status + ')');
      return;
    }
    if (ctx) ctx.value = data.context || '';
    if (status) {
      status.textContent = 'Loaded ' + data.entries + ' entries, ' + data.days + ' workflow days' +
        (data.truncated ? ' \u2014 truncated at ' + data.chars + ' characters' : '') + '.';
    }
  } catch (e) {
    if (status) status.textContent = 'Load failed: ' + e.message;
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'Load selected projects'; }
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

function _askBindDrag(handle, panel) {
  handle.addEventListener('pointerdown', function(e) {
    if (e.button !== undefined && e.button !== 0) return;
    if (e.target.closest && e.target.closest('button')) return;
    e.preventDefault();
    try { handle.setPointerCapture(e.pointerId); } catch (x) {}
    var startX = e.clientX, startY = e.clientY;
    var rect = panel.getBoundingClientRect();
    var origX = rect.left, origY = rect.top;
    var done = false;
    var mv = function(ev) {
      if (ev.pointerType === 'mouse' && ev.buttons === 0) { up(); return; }
      panel.style.left = Math.max(0, Math.min(origX + (ev.clientX - startX), window.innerWidth - 140)) + 'px';
      panel.style.top = Math.max(0, Math.min(origY + (ev.clientY - startY), window.innerHeight - 60)) + 'px';
    };
    var up = function() {
      if (done) return; done = true;
      try { handle.releasePointerCapture(e.pointerId); } catch (x) {}
      ['pointermove', 'pointerup', 'pointercancel', 'lostpointercapture'].forEach(function(n) {
        handle.removeEventListener(n, n === 'pointermove' ? mv : up);
      });
      _askSaveGeom({ x: panel.offsetLeft, y: panel.offsetTop, w: panel.offsetWidth });
    };
    handle.addEventListener('pointermove', mv);
    handle.addEventListener('pointerup', up);
    handle.addEventListener('pointercancel', up);
    handle.addEventListener('lostpointercapture', up);
  });
}

function _askInjectPill() {
  if (document.getElementById('ask-float')) return;
  var float = document.createElement('div');
  float.id = 'ask-float';
  var pill = document.createElement('button');
  pill.type = 'button';
  pill.className = 'ask-pill';
  pill.id = 'ask-pill';
  pill.textContent = 'Ask LLM';
  pill.title = 'Ask the model a question \u2014 highlight text first to ask about it';
  pill.addEventListener('click', _askTogglePanel);
  float.appendChild(pill);
  document.body.appendChild(float);

  var panel = document.createElement('div');
  panel.id = 'ask-panel';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'Ask LLM');

  var header = document.createElement('div');
  header.className = 'ask-h';
  header.title = 'Drag to move';
  var title = document.createElement('span');
  title.className = 'ask-h-title';
  title.textContent = 'Ask LLM';
  var keyHint = document.createElement('span');
  keyHint.className = 'ask-h-key';
  keyHint.id = 'ask-key-hint';
  keyHint.textContent = '';
  var closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'ask-h-close';
  closeBtn.textContent = '\u2715';
  closeBtn.title = 'Close (Esc)';
  closeBtn.setAttribute('aria-label', 'Close');
  closeBtn.addEventListener('click', _askClosePanel);
  header.appendChild(title);
  header.appendChild(keyHint);
  header.appendChild(closeBtn);
  panel.appendChild(header);

  var body = document.createElement('div');
  body.className = 'ask-body';

  var projLabel = document.createElement('label');
  projLabel.textContent = 'Projects (whole lab history)';
  var projList = document.createElement('div');
  projList.className = 'ask-projects';
  projList.id = 'ask-projects-list';
  var projRow = document.createElement('div');
  projRow.className = 'ask-actions';
  var loadBtn = document.createElement('button');
  loadBtn.className = 'btn';
  loadBtn.id = 'ask-load-projects-btn';
  loadBtn.textContent = 'Load selected projects';
  loadBtn.addEventListener('click', _askLoadProjectContext);
  var projStatus = document.createElement('span');
  projStatus.className = 'ask-status';
  projStatus.id = 'ask-projects-status';
  projRow.appendChild(loadBtn);
  projRow.appendChild(projStatus);

  var ctxLabel = document.createElement('label');
  ctxLabel.textContent = 'Context (highlighted text or loaded projects)';
  var ctx = document.createElement('textarea');
  ctx.id = 'ask-context';
  ctx.rows = 4;
  ctx.placeholder = 'Highlight text anywhere, then open this box \u2014 it lands here. Or load whole projects above.';

  var qLabel = document.createElement('label');
  qLabel.textContent = 'Question';
  var q = document.createElement('textarea');
  q.id = 'ask-question';
  q.rows = 2;
  q.placeholder = 'Ask about the context above, or anything else...';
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
  var useSelBtn = document.createElement('button');
  useSelBtn.className = 'btn';
  useSelBtn.textContent = 'Use selection';
  useSelBtn.addEventListener('click', function() {
    var sel = (window.getSelection && window.getSelection().toString()) || '';
    if (sel.trim()) ctx.value = sel.trim();
  });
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
  actions.appendChild(useSelBtn);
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

  body.appendChild(projLabel);
  body.appendChild(projList);
  body.appendChild(projRow);
  body.appendChild(ctxLabel);
  body.appendChild(ctx);
  body.appendChild(qLabel);
  body.appendChild(q);
  body.appendChild(actions);
  body.appendChild(answerLabel);
  body.appendChild(answer);
  body.appendChild(err);
  body.appendChild(modelActions);
  panel.appendChild(body);
  document.body.appendChild(panel);

  _askBindDrag(header, panel);
  if (!window._askKeysBound) {
    window._askKeysBound = true;
    document.addEventListener('keydown', function(e) {
      if (e.key === 'Escape' && _askPanelOpen) { _askClosePanel(); return; }
      if (e.defaultPrevented) return;
      var handled = false;
      if (window._sc && typeof _sc.match === 'function') {
        try { handled = _sc.match(e, 'askllm'); } catch (x) { handled = false; }
      }
      if (!handled) {
        handled = e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey &&
          (e.key === 'A' || e.key === 'a');
      }
      if (handled) { e.preventDefault(); e.stopPropagation(); _askTogglePanel(); }
    }, true);
    document.addEventListener('click', function(e) {
      if (!_askPanelOpen) return;
      var p = document.getElementById('ask-panel');
      var f = document.getElementById('ask-float');
      if (p && f && !p.contains(e.target) && !f.contains(e.target)) _askClosePanel();
    });
    window.addEventListener('resize', function() { if (_askPanelOpen) _askPlacePanel(); });
  }
}

_askInjectStyles();
_askInjectPill();
