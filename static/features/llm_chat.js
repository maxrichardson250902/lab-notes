// ── LLM Chat ────────────────────────────────────────────────────────────────
// Landing page for longer, multi-turn conversations with the Glimmer model.
// Chats are persisted server-side; whole projects can be pulled into a chat
// as context blocks. The floating Ask LLM pill stays for quick questions.
var _lcState = { chatId: null, inFlight: false, projectsLoaded: false };

function _lcInjectStyles() {
  if (document.getElementById('llm-chat-css')) return;
  var style = document.createElement('style');
  style.id = 'llm-chat-css';
  style.textContent =
    /* Two-pane, full-height layout like .nb-layout: the chat list rail on
       the left, the conversation filling the rest. The view is registered
       wide, so .content uses --wide-cap (Settings) instead of the 1100px
       default. */
    '.lc-wrap{display:flex;gap:20px;height:calc(100vh - 120px);min-height:520px;align-items:stretch}' +
    '.lc-side{width:260px;min-width:260px;display:flex;flex-direction:column;gap:12px;overflow:hidden}' +
    '.lc-chat-list{flex:1;min-height:0;overflow-y:auto}' +
    '.lc-chat-item{display:flex;justify-content:space-between;align-items:center;gap:8px;' +
    'width:100%;box-sizing:border-box;padding:10px 12px;margin-bottom:2px;border:none;border-left:3px solid transparent;' +
    'background:transparent;cursor:pointer;font-size:13px;color:var(--muted);text-align:left;transition:background .1s}' +
    '.lc-chat-item:hover{background:var(--surface2)}' +
    '.lc-chat-item.active{background:var(--tag-bg);border-left-color:var(--accent);color:var(--text);font-weight:500}' +
    '.lc-chat-item .lc-del{border:none;background:none;cursor:pointer;color:var(--dim);padding:2px 4px;line-height:1}' +
    '.lc-chat-item .lc-del:hover{color:var(--red)}' +
    '.lc-main{flex:1;min-width:0;display:flex;flex-direction:column;gap:12px}' +
    '.lc-projects{background:var(--surface);border:1px solid var(--border);border-radius:6px;padding:14px 16px}' +
    '.lc-section-label{font-size:11px;letter-spacing:2px;text-transform:uppercase;color:var(--muted);' +
    'font-family:var(--mono);display:flex;align-items:center;gap:8px;margin-bottom:8px}' +
    '.lc-section-label::after{content:\'\'\';flex:1;height:1px;background:var(--border)}' +
    '.lc-projects-list{max-height:130px;overflow-y:auto;margin-bottom:10px;border:1px solid var(--border);border-radius:4px;padding:6px 10px}' +
    '.lc-projects-list label{display:flex;gap:6px;align-items:center;font-size:13px;color:var(--text);padding:3px 0;cursor:pointer}' +
    '.lc-messages{flex:1;min-height:0;overflow-y:auto;background:var(--surface);border:1px solid var(--border);' +
    'border-radius:6px;padding:16px;display:flex;flex-direction:column;gap:12px}' +
    '.lc-msg{padding:10px 14px;border-radius:6px;max-width:85%;white-space:pre-wrap;font-size:14px;line-height:1.55;color:var(--text)}' +
    '.lc-msg.user{align-self:flex-end;background:var(--tag-bg);border-left:3px solid var(--accent)}' +
    '.lc-msg.assistant{align-self:flex-start;background:var(--surface);border:1px solid var(--border)}' +
    '.lc-msg .lc-role{display:block;font-family:var(--mono);font-size:10.5px;letter-spacing:1px;' +
    'text-transform:uppercase;color:var(--dim);margin-bottom:4px}' +
    '.lc-context{align-self:center;background:var(--surface2);border:1px dashed var(--amber);border-radius:6px;' +
    'padding:6px 12px;font-size:12.5px;color:var(--amber);font-family:var(--mono)}' +
    '.lc-error{color:var(--red);font-size:13px}' +
    '.lc-model-actions{display:none;gap:10px}' +
    '.lc-model-actions.show{display:flex}' +
    '.lc-model-actions .btn:disabled{opacity:.45;cursor:default}' +
    '.lc-composer{display:flex;gap:10px;align-items:flex-end;background:var(--surface);' +
    'border:1px solid var(--border);border-radius:6px;padding:10px}' +
    '.lc-composer textarea{flex:1;width:auto;box-sizing:border-box;font-family:inherit;font-size:14px;' +
    'color:var(--text);background:var(--surface);border:1px solid var(--border2);border-radius:4px;padding:8px 10px;resize:vertical}' +
    '.lc-composer textarea:focus{outline:none;border-color:var(--accent)}' +
    '.lc-composer .btn:disabled{opacity:.45;cursor:default}' +
    '.lc-empty{color:var(--muted);font-size:13px;line-height:1.5}' +
    '@media (max-width:640px){.lc-wrap{flex-direction:column;height:auto;min-height:0}.lc-side{width:100%;min-width:0}.lc-chat-list{max-height:200px}.lc-messages{max-height:55vh}}';
  document.head.appendChild(style);
}

function _lcEl(tag, cls, text) {
  var el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text != null) el.textContent = text;
  return el;
}

function _lcChatListEl() { return document.getElementById('lc-chat-list'); }
function _lcMessagesEl() { return document.getElementById('lc-messages'); }

async function _lcLoadChats() {
  var list = _lcChatListEl();
  if (!list) return;
  list.innerHTML = '';
  try {
    var data = await api('GET', '/api/llm-chat/chats');
    (data.chats || []).forEach(function(chat) {
      var item = _lcEl('button', 'lc-chat-item' + (chat.id === _lcState.chatId ? ' active' : ''));
      item.type = 'button';
      var title = _lcEl('span', '', chat.title || 'New chat');
      title.style.overflow = 'hidden';
      title.style.textOverflow = 'ellipsis';
      title.style.whiteSpace = 'nowrap';
      title.style.flex = '1';
      title.style.minWidth = '0';
      var del = _lcEl('span', 'lc-del', '\u2715');
      del.title = 'Delete this chat';
      del.addEventListener('click', async function(e) {
        e.stopPropagation();
        if (!confirm('Delete this chat and all its messages?')) return;
        try { await api('DELETE', '/api/llm-chat/chats/' + chat.id); } catch (err) { toast('Delete failed: ' + err.message, true); return; }
        if (_lcState.chatId === chat.id) { _lcState.chatId = null; var m = _lcMessagesEl(); if (m) m.innerHTML = ''; }
        _lcLoadChats();
      });
      item.appendChild(title);
      item.appendChild(del);
      item.addEventListener('click', function() { _lcSelectChat(chat.id); });
      list.appendChild(item);
    });
  } catch (e) {
    list.appendChild(_lcEl('div', 'lc-empty', 'Could not load chats: ' + e.message));
  }
}

async function _lcSelectChat(chatId) {
  _lcState.chatId = chatId;
  _lcLoadChats();
  _lcLoadMessages();
}

async function _lcLoadMessages() {
  var area = _lcMessagesEl();
  if (!area || _lcState.chatId == null) return;
  area.innerHTML = '';
  try {
    var data = await api('GET', '/api/llm-chat/chats/' + _lcState.chatId);
    if (!data.messages || !data.messages.length) {
      area.appendChild(_lcEl('div', 'lc-empty', 'No messages yet. Pull some projects into context, then ask away.'));
      return;
    }
    data.messages.forEach(function(m) {
      if (m.role === 'context') {
        var meta = m.meta || {};
        var names = (meta.projects || []).join(', ');
        var text = '\uD83D\uDCE2 Context: ' + names +
          ' \u2014 ' + (meta.entries || 0) + ' entries, ' + (meta.days || 0) + ' workflow days' +
          (meta.truncated ? ' (truncated)' : '');
        area.appendChild(_lcEl('div', 'lc-context', text));
        return;
      }
      var bubble = _lcEl('div', 'lc-msg ' + m.role);
      bubble.appendChild(_lcEl('span', 'lc-role', m.role === 'user' ? 'You' : 'Assistant'));
      bubble.appendChild(document.createTextNode(m.content || ''));
      area.appendChild(bubble);
    });
    area.scrollTop = area.scrollHeight;
  } catch (e) {
    area.appendChild(_lcEl('div', 'lc-empty', 'Could not load messages: ' + e.message));
  }
}

async function _lcLoadProjects() {
  var list = document.getElementById('lc-projects-list');
  if (!list) return;
  try {
    var data = await api('GET', '/api/workflow/projects');
    var projects = (data && data.projects) || [];
    list.innerHTML = '';
    if (!projects.length) {
      list.appendChild(_lcEl('div', 'lc-empty', 'No projects found yet.'));
      return;
    }
    projects.forEach(function(p) {
      var label = _lcEl('label');
      var cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.value = p.name;
      label.appendChild(cb);
      label.appendChild(document.createTextNode(p.name + (p.day_count ? ' (' + p.day_count + ' days)' : '')));
      list.appendChild(label);
    });
    _lcState.projectsLoaded = true;
  } catch (e) {}
}

async function _lcPullContext() {
  var list = document.getElementById('lc-projects-list');
  var status = document.getElementById('lc-pull-status');
  var btn = document.getElementById('lc-pull-btn');
  if (_lcState.chatId == null) {
    if (status) status.textContent = 'Start a chat first.';
    return;
  }
  if (!list) return;
  var checked = Array.prototype.filter.call(
    list.querySelectorAll('input[type="checkbox"]:checked'),
    function(cb) { return cb.checked; }
  ).map(function(cb) { return cb.value; });
  if (!checked.length) {
    if (status) status.textContent = 'Tick at least one project first.';
    return;
  }
  if (btn) { btn.disabled = true; btn.textContent = 'Pulling...'; }
  try {
    var data = await api('POST', '/api/llm-chat/chats/' + _lcState.chatId + '/context', { projects: checked });
    if (status) {
      status.textContent = 'Pulled ' + data.entries + ' entries, ' + data.days + ' workflow days' +
        (data.truncated ? ' \u2014 truncated at ' + data.chars + ' characters' : '') + '.';
    }
    _lcLoadMessages();
    _lcLoadChats();
  } catch (e) {
    if (status) status.textContent = 'Pull failed: ' + e.message;
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'Pull into context'; }
  }
}

async function _lcRefreshModelGating() {
  var startBtn = document.getElementById('lc-start-btn');
  if (!startBtn) return;
  try {
    var s = await api('GET', '/api/llm/status');
    startBtn.disabled = !(s && s.host_up === true);
  } catch (e) {}
}

async function _lcModelAction(action, btn) {
  if (btn) btn.disabled = true;
  try {
    var resp = await fetch('/api/llm/' + action, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}'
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
  _lcRefreshModelGating();
}

async function _lcSend() {
  if (_lcState.inFlight) return;
  var input = document.getElementById('lc-input');
  var err = document.getElementById('lc-error');
  var modelActions = document.getElementById('lc-model-actions');
  var sendBtn = document.getElementById('lc-send');
  if (_lcState.chatId == null) {
    if (err) { err.textContent = 'Start a chat first.'; err.style.display = 'block'; }
    return;
  }
  var content = input ? input.value.trim() : '';
  if (!content) return;
  _lcState.inFlight = true;
  if (sendBtn) { sendBtn.disabled = true; sendBtn.textContent = 'Thinking...'; }
  if (err) { err.textContent = ''; err.style.display = 'none'; }
  if (modelActions) modelActions.classList.remove('show');
  try {
    var resp = await fetch('/api/llm-chat/chats/' + _lcState.chatId + '/messages', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: content })
    });
    var data = null;
    try { data = await resp.json(); } catch (e) { data = null; }
    if (!resp.ok) {
      if (err) {
        err.textContent = (data && typeof data.detail === 'string' && data.detail) || ('Request failed (HTTP ' + resp.status + ')');
        err.style.display = 'block';
      }
      if (resp.status === 503 && modelActions) {
        modelActions.classList.add('show');
        _lcRefreshModelGating();
      }
      return;
    }
    if (input) input.value = '';
    _lcLoadMessages();
    _lcLoadChats();
  } catch (e) {
    if (err) { err.textContent = 'Request failed: ' + e.message; err.style.display = 'block'; }
  } finally {
    _lcState.inFlight = false;
    if (sendBtn) { sendBtn.disabled = false; sendBtn.textContent = 'Send'; }
  }
}

async function _lcNewChat() {
  try {
    var chat = await api('POST', '/api/llm-chat/chats', {});
    _lcSelectChat(chat.id);
  } catch (e) {
    toast('Could not start a chat: ' + e.message, true);
  }
}

async function renderLLMChat(el) {
  var title = document.getElementById('page-title');
  if (title) title.textContent = 'LLM Chat';
  _lcInjectStyles();
  el.innerHTML =
    '<div class="lc-wrap">' +
    '  <div class="lc-side">' +
    '    <button class="btn primary" id="lc-new" style="width:100%">+ New chat</button>' +
    '    <div class="lc-chat-list" id="lc-chat-list"></div>' +
    '  </div>' +
    '  <div class="lc-main">' +
    '    <div class="lc-projects">' +
    '      <div class="lc-section-label">Projects (whole lab history)</div>' +
    '      <div class="lc-projects-list" id="lc-projects-list"></div>' +
    '      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">' +
    '        <button class="btn" id="lc-pull-btn">Pull into context</button>' +
    '        <span class="lc-empty" id="lc-pull-status"></span>' +
    '      </div>' +
    '    </div>' +
    '    <div class="lc-messages" id="lc-messages"></div>' +
    '    <div class="lc-error" id="lc-error" style="display:none"></div>' +
    '    <div class="lc-model-actions" id="lc-model-actions">' +
    '      <button class="btn" id="lc-wake-btn">Wake workstation</button>' +
    '      <button class="btn primary" id="lc-start-btn" disabled>Start model</button>' +
    '    </div>' +
    '    <div class="lc-composer">' +
    '      <textarea id="lc-input" rows="3" placeholder="Ask a follow-up... (Enter to send, Shift+Enter for a new line)"></textarea>' +
    '      <button class="btn primary" id="lc-send">Send</button>' +
    '    </div>' +
    '  </div>' +
    '</div>';

  document.getElementById('lc-new').addEventListener('click', _lcNewChat);
  document.getElementById('lc-pull-btn').addEventListener('click', _lcPullContext);
  document.getElementById('lc-send').addEventListener('click', _lcSend);
  var wakeBtn = document.getElementById('lc-wake-btn');
  wakeBtn.addEventListener('click', function() { _lcModelAction('wake', wakeBtn); });
  var startBtn = document.getElementById('lc-start-btn');
  startBtn.addEventListener('click', function() { _lcModelAction('llm-start', startBtn); });
  var input = document.getElementById('lc-input');
  input.addEventListener('keydown', function(e) {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); _lcSend(); }
  });

  if (!_lcState.projectsLoaded) _lcLoadProjects();
  await _lcLoadChats();
  if (_lcState.chatId == null) {
    var area = _lcMessagesEl();
    if (area) area.appendChild(_lcEl('div', 'lc-empty', 'Pick a chat on the left, or start a new one. Pull projects into context first if you want the model to know your lab history.'));
  } else {
    _lcLoadMessages();
  }
}

registerView('llm_chat', renderLLMChat, { wide: true });
