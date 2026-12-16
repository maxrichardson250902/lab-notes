// ═══════════════════════════════════════════════════════════════════════════════
//  FLOATING PROTOCOL TIMER — persists in localStorage, survives view changes
//  proto-timer v2: the widget is ALWAYS on screen (a small "Timer" pill when nothing is running, so
//  a timer can be started from anywhere); a timer's label and its time can be EDITED in place (click
//  the label or the time); and the widget no longer rebuilds itself every half second, so text you
//  are typing (in the quick-add box or in an edit) is not wiped while a timer is counting down.
//  The functions other files use (protoTimerAdd, protoTimerParseDuration, protoTimerRemoveByTag,
//  ...) and the storage keys are unchanged, so running timers survive the update.
//  Usage: protoTimerAdd('Incubate at 37°C', 1800, 'PCR Protocol')
//         protoTimerAdd('Centrifuge', 300)
// ═══════════════════════════════════════════════════════════════════════════════

(function() {
  var STORAGE_KEY = 'lab_proto_timers';
  var COLLAPSED_KEY = 'lab_proto_timers_collapsed';
  var _tickInterval = null;
  var _audioCtx = null;
  var _editing = null;     // { id, field: 'label' | 'time' } while one is being edited
  var _lastSig = null;     // what the widget was last built for: if unchanged, a tick only updates the numbers

  // ── styles ────────────────────────────────────────────────────────────────
  var style = document.createElement('style');
  style.id = 'proto-timer-styles';
  style.textContent = [
    '#proto-timer-float{position:fixed;bottom:64px;right:16px;z-index:9999;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;pointer-events:auto}',
    '#proto-timer-float *{box-sizing:border-box}',
    '.ptf-panel{background:#faf8f4;border:1px solid #d5cec0;border-radius:10px;box-shadow:0 4px 24px rgba(60,52,42,.18);min-width:280px;max-width:340px;overflow:hidden;transition:opacity .15s}',
    '.ptf-header{display:flex;align-items:center;justify-content:space-between;padding:8px 12px;background:#f0ebe3;border-bottom:1px solid #d5cec0;cursor:move;user-select:none}',
    '.ptf-header-title{font-size:12px;font-weight:700;color:#4a4139;display:flex;align-items:center;gap:6px}',
    '.ptf-header-actions{display:flex;gap:4px}',
    '.ptf-header-actions button{background:none;border:none;cursor:pointer;font-size:14px;color:#8a7f72;padding:2px 4px;line-height:1;border-radius:3px}',
    '.ptf-header-actions button:hover{background:#e8e2d8;color:#4a4139}',
    '.ptf-body{max-height:320px;overflow-y:auto}',
    '.ptf-empty{padding:14px;text-align:center;color:#b0a898;font-size:12px;font-style:italic}',
    '.ptf-timer{padding:10px 12px;border-bottom:1px solid #e8e2d8;display:flex;align-items:center;gap:10px}',
    '.ptf-timer:last-child{border-bottom:none}',
    '.ptf-timer.done{background:#fff3cd}',
    '.ptf-timer.done .ptf-time{color:#856404;animation:ptf-flash 1s ease-in-out infinite}',
    '@keyframes ptf-flash{0%,100%{opacity:1}50%{opacity:.4}}',
    '.ptf-timer-info{flex:1;min-width:0}',
    '.ptf-timer-label{font-size:12px;font-weight:600;color:#4a4139;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.ptf-timer-proto{font-size:10px;color:#8a7f72;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.ptf-time{font-size:20px;font-weight:700;color:#4a4139;font-variant-numeric:tabular-nums;letter-spacing:-.5px;flex-shrink:0}',
    '.ptf-timer-btns{display:flex;gap:2px;flex-shrink:0}',
    '.ptf-timer-btns button{background:none;border:1px solid #d5cec0;border-radius:4px;cursor:pointer;font-size:12px;color:#8a7f72;padding:3px 6px;line-height:1}',
    '.ptf-timer-btns button:hover{background:#f0ebe3;color:#4a4139}',
    '.ptf-timer-btns button.pause{color:#5b7a5e;border-color:#c8d8c8}',
    '.ptf-timer-btns button.remove{color:#c0392b;border-color:#f0c0c0}',
    '.ptf-progress{height:3px;background:#e8e2d8;margin-top:6px;border-radius:2px;overflow:hidden}',
    '.ptf-progress-fill{height:100%;background:#5b7a5e;border-radius:2px;transition:width .5s linear}',
    '.ptf-timer.done .ptf-progress-fill{background:#ffc107}',
    /* collapsed pill */
    '.ptf-pill{display:none;background:#5b7a5e;color:#fff;border-radius:20px;padding:6px 14px;cursor:pointer;font-size:12px;font-weight:600;box-shadow:0 2px 12px rgba(60,52,42,.2);white-space:nowrap;user-select:none}',
    '.ptf-pill:hover{background:#4a6b4d}',
    '.ptf-pill .ptf-pill-time{font-variant-numeric:tabular-nums}',
    '.ptf-pill.has-done{background:#856404;animation:ptf-flash 1s ease-in-out infinite}',
    /* add timer form */
    '.ptf-add{padding:8px 12px;border-top:1px solid #e8e2d8;display:flex;gap:6px;align-items:center}',
    '.ptf-add input{flex:1;border:1px solid #d5cec0;border-radius:4px;padding:4px 8px;font-size:12px;font-family:inherit;outline:none;min-width:0}',
    '.ptf-add input:focus{border-color:#5b7a5e}',
    '.ptf-add button{background:#5b7a5e;color:#fff;border:none;border-radius:4px;padding:4px 10px;font-size:12px;font-weight:600;cursor:pointer;white-space:nowrap}',
    '.ptf-add button:hover{background:#4a6b4d}',
    /* v2: editable label / time, empty state, always-visible pill */
    '.ptf-edit-hit{cursor:text;border-radius:3px;border-bottom:1px dashed transparent}',
    '.ptf-edit-hit:hover{background:#f0ebe3;border-bottom-color:#b0a898}',
    '.ptf-edit{width:100%;border:1px solid #5b7a5e;border-radius:4px;padding:2px 5px;font:inherit;color:#4a4139;background:#fff;outline:none;min-width:0}',
    '.ptf-edit.bad{border-color:#c0392b;background:#fdf0ee}',
    '.ptf-time .ptf-edit{width:92px;font-size:16px;font-weight:700;text-align:right;font-variant-numeric:tabular-nums}',
    '.ptf-hint{padding:0 12px 8px;font-size:10px;color:#8a7f72}',
    '.ptf-pill.idle{background:#8a7f72}.ptf-pill.idle:hover{background:#6f655a}',
    '@media (max-width:480px){#proto-timer-float{right:8px;bottom:72px;left:8px;display:flex;justify-content:flex-end;pointer-events:none}#proto-timer-float>*{pointer-events:auto}body:has(#pf-panel.open) #proto-timer-float{display:none}.ptf-panel{min-width:0;width:100%;max-width:none}.ptf-time{font-size:18px}.ptf-timer-btns button,.ptf-add button,.ptf-header-actions button{min-height:34px;min-width:34px}.ptf-add input,.ptf-edit{font-size:16px}}'
  ].join('');
  if (!document.getElementById('proto-timer-styles')) document.head.appendChild(style);

  // ── state ─────────────────────────────────────────────────────────────────
  function loadTimers() {
    try { return JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]'); }
    catch(e) { return []; }
  }
  function saveTimers(timers) { localStorage.setItem(STORAGE_KEY, JSON.stringify(timers)); }
  function isCollapsed() { return localStorage.getItem(COLLAPSED_KEY) === '1'; }
  // with no timers the widget is a small pill until you open it (an explicit open is remembered); with timers it is as the user left it
  function effectiveCollapsed(timers) { return timers.length ? isCollapsed() : localStorage.getItem(COLLAPSED_KEY) !== '0'; }
  function setCollapsed(v) { localStorage.setItem(COLLAPSED_KEY, v ? '1' : '0'); }

  // ── time helpers ──────────────────────────────────────────────────────────
  function fmtTime(sec) {
    if (sec <= 0) return '0:00';
    var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    if (h > 0) return h + ':' + String(m).padStart(2,'0') + ':' + String(s).padStart(2,'0');
    return m + ':' + String(s).padStart(2,'0');
  }

  function parseDuration(text) {
    // "30 min", "5 minutes", "1h", "10s", "2 hours", "90 sec", "1.5 min", "1h30m"
    var total = 0, found = false;
    // compound: 1h30m, 1h 30m
    var compound = text.match(/(\d+)\s*h(?:ours?|r)?[\s]*(\d+)\s*m(?:in(?:utes?)?)?/i);
    if (compound) return parseInt(compound[1]) * 3600 + parseInt(compound[2]) * 60;
    // individual matches
    var patterns = [
      [/(\d+(?:\.\d+)?)\s*h(?:ours?|r)?/gi, 3600],
      [/(\d+(?:\.\d+)?)\s*min(?:utes?)?/gi, 60],
      [/(\d+(?:\.\d+)?)\s*m(?![a-z])/gi, 60],
      [/(\d+(?:\.\d+)?)\s*sec(?:onds?)?/gi, 1],
      [/(\d+(?:\.\d+)?)\s*s(?![a-z])/gi, 1]
    ];
    for (var i = 0; i < patterns.length; i++) {
      var re = patterns[i][0], mult = patterns[i][1], match;
      while ((match = re.exec(text)) !== null) { total += parseFloat(match[1]) * mult; found = true; }
      if (found) break; // use first matching unit type
    }
    return found ? Math.round(total) : 0;
  }

  function remaining(timer) {
    if (!timer.running) return timer.remainingSeconds;
    var elapsed = Math.floor((Date.now() - timer.resumedAt) / 1000);
    return Math.max(0, timer.remainingSeconds - elapsed);
  }

  // ── notifications ─────────────────────────────────────────────────────────
  function playBeep() {
    try {
      if (!_audioCtx) _audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      var osc = _audioCtx.createOscillator();
      var gain = _audioCtx.createGain();
      osc.connect(gain); gain.connect(_audioCtx.destination);
      osc.frequency.value = 880;
      gain.gain.setValueAtTime(0.3, _audioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, _audioCtx.currentTime + 0.5);
      osc.start(_audioCtx.currentTime);
      osc.stop(_audioCtx.currentTime + 0.5);
      // double beep
      setTimeout(function() {
        var o2 = _audioCtx.createOscillator();
        var g2 = _audioCtx.createGain();
        o2.connect(g2); g2.connect(_audioCtx.destination);
        o2.frequency.value = 1100;
        g2.gain.setValueAtTime(0.3, _audioCtx.currentTime);
        g2.gain.exponentialRampToValueAtTime(0.01, _audioCtx.currentTime + 0.5);
        o2.start(_audioCtx.currentTime); o2.stop(_audioCtx.currentTime + 0.5);
      }, 300);
    } catch(e) {}
  }

  function notifyDone(timer) {
    playBeep();
    if ('Notification' in window && Notification.permission === 'granted') {
      new Notification('Timer done!', { body: timer.label + (timer.protocol ? ' — ' + timer.protocol : ''), icon: '⏰' });
    } else if ('Notification' in window && Notification.permission !== 'denied') {
      Notification.requestPermission();
    }
  }

  // ── core ──────────────────────────────────────────────────────────────────
  function addTimer(label, totalSeconds, protocol, tag) {
    var timers = loadTimers();
    var id = 't_' + Date.now() + '_' + Math.random().toString(36).slice(2,6);
    timers.push({
      id: id, label: label, protocol: protocol || '',
      tag: tag || '',
      totalSeconds: totalSeconds, remainingSeconds: totalSeconds,
      running: true, resumedAt: Date.now(), done: false, notified: false
    });
    saveTimers(timers);
    setCollapsed(false);
    render();
    ensureTicking();
    // request notification permission early
    if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission();
  }

  // Remove every timer that carries this tag. Called by scratch.js when a
  // run is abandoned so only that run's timers vanish — timers from other
  // runs, or ad-hoc ones started outside a run, are untouched. A blank/null
  // tag matches nothing (guards against accidental "remove all" calls).
  function removeByTag(tag) {
    if (!tag) return 0;
    var before = loadTimers();
    var after = before.filter(function(t) { return t.tag !== tag; });
    if (after.length === before.length) return 0;
    saveTimers(after); render();
    if (!after.length) stopTicking();
    return before.length - after.length;
  }

  function removeTimer(id) {
    var timers = loadTimers().filter(function(t) { return t.id !== id; });
    saveTimers(timers); render();
    if (!timers.length) stopTicking();
  }

  function togglePause(id) {
    var timers = loadTimers();
    var t = timers.find(function(x) { return x.id === id; });
    if (!t || t.done) return;
    if (t.running) {
      // pause — snapshot remaining
      var elapsed = Math.floor((Date.now() - t.resumedAt) / 1000);
      t.remainingSeconds = Math.max(0, t.remainingSeconds - elapsed);
      t.running = false;
    } else {
      // resume
      t.resumedAt = Date.now();
      t.running = true;
    }
    saveTimers(timers); render(); ensureTicking();
  }

  function addMinute(id) {
    var timers = loadTimers();
    var t = timers.find(function(x) { return x.id === id; });
    if (!t) return;
    t.remainingSeconds += 60;
    t.totalSeconds += 60;
    if (t.done) { t.done = false; t.notified = false; t.running = true; t.resumedAt = Date.now(); }
    saveTimers(timers); render(); ensureTicking();
  }

  function tick() {
    var timers = loadTimers();
    var changed = false;
    timers.forEach(function(t) {
      if (!t.running || t.done) return;
      var rem = remaining(t);
      if (rem <= 0) {
        t.remainingSeconds = 0;
        t.running = false;
        t.done = true;
        if (!t.notified) { t.notified = true; changed = true; notifyDone(t); }
      }
    });
    if (changed) saveTimers(timers);
    render();
    // stop ticking if nothing active
    if (!timers.some(function(t) { return t.running && !t.done; })) stopTicking();
  }

  function ensureTicking() { if (!_tickInterval) _tickInterval = setInterval(tick, 500); }
  function stopTicking() { if (_tickInterval) { clearInterval(_tickInterval); _tickInterval = null; } }

  // ── quick-add parsing ─────────────────────────────────────────────────────
  function parseQuickAdd(text) {
    // "Incubate 30 min" or "5m centrifuge" or just "10:00"
    var colonMatch = text.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(.*)$/);
    if (colonMatch) {
      var secs = parseInt(colonMatch[1]) * 60 + parseInt(colonMatch[2]);
      if (colonMatch[3]) secs = parseInt(colonMatch[1]) * 3600 + parseInt(colonMatch[2]) * 60 + parseInt(colonMatch[3]);
      return { seconds: secs, label: colonMatch[4].trim() || 'Timer' };
    }
    var dur = parseDuration(text);
    if (dur > 0) {
      var label = text.replace(/\d+(?:\.\d+)?\s*(?:hours?|hr?|minutes?|mins?|seconds?|secs?|m(?![a-z])|s(?![a-z]))/gi, '').replace(/\s+/g, ' ').trim();
      return { seconds: dur, label: label || 'Timer' };
    }
    return null;
  }

  // ── editing ───────────────────────────────────────────────────────────────
  // A bare number is minutes ("10"); "m:ss" and "h:mm:ss" work; so do "90s", "1h30m", "5 min".
  function parseTimeEdit(text) {
    text = String(text || '').trim();
    if (!text) return null;
    var m = text.match(/^(\d+):(\d{1,2})(?::(\d{1,2}))?$/);
    var s = null;
    if (m) {
      var a = parseInt(m[1], 10), b = parseInt(m[2], 10), c = m[3] == null ? null : parseInt(m[3], 10);
      if (b > 59 || (c !== null && c > 59)) return null;
      s = c === null ? a * 60 + b : a * 3600 + b * 60 + c;
    } else if (/^\d+(?:\.\d+)?$/.test(text)) {
      s = Math.round(parseFloat(text) * 60);
    } else {
      s = parseDuration(text);
    }
    return s > 0 && s <= 360000 ? s : null;
  }

  function startEdit(id, field) {
    if (_editing && !(_editing.id === id && _editing.field === field)) commitEdit(_editing.id, true);
    _editing = { id: id, field: field };
    render();
    var inp = document.getElementById('ptf-edit');
    if (inp) { inp.focus(); try { inp.select(); } catch (e) {} }
  }

  function endEdit() { _editing = null; render(); }

  function commitEdit(id, fromBlur) {
    if (!_editing || _editing.id !== id) return;
    var ed = _editing, inp = document.getElementById('ptf-edit'), val = inp ? inp.value : '';
    var timers = loadTimers(), t = timers.find(function(x) { return x.id === id; });
    if (!t) { endEdit(); return; }
    if (ed.field === 'label') {
      t.label = val.trim() || 'Timer';
    } else {
      var secs = parseTimeEdit(val);
      if (secs === null) {
        if (fromBlur) { endEdit(); return; }          // leaving the box with nonsense in it: keep the old time
        if (inp) { inp.classList.add('bad'); inp.title = 'Try 10:00, 90s, 5 min, 1h30m (a bare number is minutes)'; }
        return;                                       // Enter with nonsense: stay in the box
      }
      var old = t.done ? 0 : remaining(t);
      var elapsed = t.done ? 0 : Math.max(0, t.totalSeconds - old);
      t.remainingSeconds = secs;
      t.totalSeconds = elapsed + secs;                // the progress bar keeps what has already elapsed
      t.resumedAt = Date.now();
      if (t.done) { t.done = false; t.notified = false; t.running = true; }
    }
    saveTimers(timers);
    _editing = null;
    render();
    ensureTicking();
  }

  function cancelEdit() { _editing = null; render(); }

  // ── render ────────────────────────────────────────────────────────────────
  function signature(timers, collapsed) {
    return (collapsed ? 'c' : 'e') + '|' + timers.map(function(t) { return [t.id, t.label, t.protocol, t.running ? 1 : 0, t.done ? 1 : 0].join('~'); }).join(',') + '|' + (_editing ? _editing.id + ':' + _editing.field : '');
  }

  // same structure as last time: only the numbers move, so an open edit box or half-typed quick-add is left alone
  function patchLive(timers) {
    var c = document.getElementById('proto-timer-float');
    var pill = c.querySelector('.ptf-pill-time');
    if (pill) {
      var firstRunning = timers.find(function(t) { return t.running && !t.done; });
      pill.textContent = firstRunning ? fmtTime(remaining(firstRunning)) : (timers.some(function(t) { return t.done; }) ? 'DONE!' : '--');
    }
    timers.forEach(function(t) {
      var row = c.querySelector('.ptf-timer[data-id="' + t.id + '"]'); if (!row) return;
      var rem = t.done ? 0 : remaining(t);
      var tm = row.querySelector('.ptf-time-text');
      if (tm) tm.textContent = t.done ? 'DONE' : fmtTime(rem);
      var fill = row.querySelector('.ptf-progress-fill');
      if (fill) fill.style.width = (t.totalSeconds > 0 ? Math.round(((t.totalSeconds - rem) / t.totalSeconds) * 100) : 100) + '%';
    });
  }

  function render() {
    var timers = loadTimers();
    if (!document.body) return;
    var container = document.getElementById('proto-timer-float');
    if (!container) {
      container = document.createElement('div');
      container.id = 'proto-timer-float';
      document.body.appendChild(container);
      _lastSig = null;
    }

    var collapsed = effectiveCollapsed(timers);
    var sig = signature(timers, collapsed);
    if (sig === _lastSig && container.firstChild) { patchLive(timers); return; }
    _lastSig = sig;

    // keep whatever is being typed in the quick-add box across a rebuild
    var q = document.getElementById('ptf-quick'), qVal = q ? q.value : '', qFocus = !!q && document.activeElement === q, qPos = q ? q.selectionStart : 0;

    var hasDone = timers.some(function(t) { return t.done; });

    if (collapsed) {
      var firstRunning = timers.find(function(t) { return t.running && !t.done; });
      var pillTime = firstRunning ? fmtTime(remaining(firstRunning)) : (hasDone ? 'DONE!' : '--');
      var idle = !timers.length;
      var pillLabel = idle ? 'Timer' : timers.length + ' timer' + (timers.length > 1 ? 's' : '');
      container.innerHTML = '<div class="ptf-pill' + (hasDone ? ' has-done' : '') + (idle ? ' idle' : '') + '" onclick="protoTimerExpand()" title="' + (idle ? 'Open the timer' : 'Show the timers') + '">&#9202; ' + pillLabel + (idle ? '' : ' &nbsp;<span class="ptf-pill-time">' + pillTime + '</span>') + '</div>';
      container.querySelector('.ptf-pill').style.display = 'inline-flex';
      return;
    }

    var html = '<div class="ptf-panel">';
    html += '<div class="ptf-header"><div class="ptf-header-title">&#9202; Timers <span style="font-weight:400;color:#8a7f72;font-size:11px">' + timers.length + '</span></div>';
    html += '<div class="ptf-header-actions"><button onclick="protoTimerCollapse()" title="Minimize">&#9472;</button><button onclick="protoTimerClearDone()" title="Clear finished">&#10003;</button></div></div>';
    html += '<div class="ptf-body">';
    if (!timers.length) html += '<div class="ptf-empty">No timers yet. Type a time below, e.g. &ldquo;30 min incubate&rdquo;.</div>';

    timers.forEach(function(t) {
      var rem = t.done ? 0 : remaining(t);
      var pct = t.totalSeconds > 0 ? Math.round(((t.totalSeconds - rem) / t.totalSeconds) * 100) : 100;
      var editLabel = _editing && _editing.id === t.id && _editing.field === 'label';
      var editTime = _editing && _editing.id === t.id && _editing.field === 'time';
      html += '<div class="ptf-timer' + (t.done ? ' done' : '') + '" data-id="' + t.id + '">';
      html += '<div class="ptf-timer-info">';
      if (editLabel) html += '<input id="ptf-edit" class="ptf-edit" type="text" value="' + _attr(t.label) + '" aria-label="Timer name" spellcheck="false" onkeydown="protoTimerEditKey(event,\'' + t.id + '\')" onblur="protoTimerEditBlur(\'' + t.id + '\')">';
      else html += '<div class="ptf-timer-label ptf-edit-hit" title="Click to rename" onclick="protoTimerEdit(\'' + t.id + '\',\'label\')">' + _esc(t.label) + '</div>';
      if (t.protocol) html += '<div class="ptf-timer-proto">' + _esc(t.protocol) + '</div>';
      html += '<div class="ptf-progress"><div class="ptf-progress-fill" style="width:' + pct + '%"></div></div></div>';
      if (editTime) html += '<div class="ptf-time"><input id="ptf-edit" class="ptf-edit" type="text" value="' + _attr(fmtTime(rem)) + '" aria-label="Time left" inputmode="text" spellcheck="false" onkeydown="protoTimerEditKey(event,\'' + t.id + '\')" onblur="protoTimerEditBlur(\'' + t.id + '\')"></div>';
      else html += '<div class="ptf-time ptf-edit-hit" title="Click to set the time" onclick="protoTimerEdit(\'' + t.id + '\',\'time\')"><span class="ptf-time-text">' + (t.done ? 'DONE' : fmtTime(rem)) + '</span></div>';
      html += '<div class="ptf-timer-btns">';
      if (!t.done) html += '<button class="pause" onclick="protoTimerToggle(\'' + t.id + '\')" title="' + (t.running ? 'Pause' : 'Resume') + '">' + (t.running ? '&#10074;&#10074;' : '&#9654;') + '</button>';
      html += '<button onclick="protoTimerAddMin(\'' + t.id + '\')" title="+1 min">+1m</button>';
      html += '<button class="remove" onclick="protoTimerRemove(\'' + t.id + '\')" title="Remove">&#215;</button>';
      html += '</div></div>';
    });

    html += '</div>';
    if (timers.length) html += '<div class="ptf-hint">Click a name or a time to edit it. Times: 10:00, 90s, 5 min, 1h30m (a bare number is minutes).</div>';
    // quick-add form
    html += '<div class="ptf-add"><input type="text" id="ptf-quick" placeholder="e.g. 30 min incubate" spellcheck="false" onkeydown="if(event.key===\'Enter\')protoTimerQuickAdd()"/>';
    html += '<button onclick="protoTimerQuickAdd()">Start</button></div>';
    html += '</div>';
    container.innerHTML = html;

    var q2 = document.getElementById('ptf-quick');
    if (q2 && qVal) { q2.value = qVal; if (qFocus) { q2.focus(); try { q2.setSelectionRange(qPos, qPos); } catch (e) {} } }
    if (_editing) { var ed = document.getElementById('ptf-edit'); if (ed && document.activeElement !== ed) { ed.focus(); try { ed.select(); } catch (e) {} } }
  }

  function _esc(s) { var d = document.createElement('div'); d.textContent = s; return d.innerHTML; }
  function _attr(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

  // ── global API ────────────────────────────────────────────────────────────
  window.protoTimerAdd = function(label, seconds, protocol, tag) { addTimer(label, seconds, protocol, tag); };
  window.protoTimerRemove = function(id) { removeTimer(id); };
  window.protoTimerRemoveByTag = function(tag) { return removeByTag(tag); };
  window.protoTimerToggle = function(id) { togglePause(id); };
  window.protoTimerAddMin = function(id) { addMinute(id); };
  window.protoTimerCollapse = function() { setCollapsed(true); render(); };
  window.protoTimerExpand = function() { setCollapsed(false); render(); };
  window.protoTimerParseDuration = parseDuration;
  window.protoTimerEdit = function(id, field) { startEdit(id, field); };
  window.protoTimerEditKey = function(ev, id) {
    if (ev.key === 'Enter') { ev.preventDefault(); commitEdit(id, false); }
    else if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); cancelEdit(); }
  };
  window.protoTimerEditBlur = function(id) { commitEdit(id, true); };
  window.protoTimerParseTime = parseTimeEdit;
  window.protoTimerClearDone = function() {
    var timers = loadTimers().filter(function(t) { return !t.done; });
    saveTimers(timers); render();
    if (!timers.length) stopTicking();
  };
  window.protoTimerQuickAdd = function() {
    var inp = document.getElementById('ptf-quick');
    if (!inp || !inp.value.trim()) return;
    var parsed = parseQuickAdd(inp.value.trim());
    if (!parsed || parsed.seconds <= 0) {
      inp.style.borderColor = '#c0392b';
      setTimeout(function() { inp.style.borderColor = ''; }, 1000);
      return;
    }
    inp.value = '';                       // clear first: the rebuild that addTimer triggers would otherwise put the typed text back
    addTimer(parsed.label, parsed.seconds, '');
  };

  // ── init: restore running timers and start ticking ────────────────────────
  var timers = loadTimers();
  if (timers.some(function(t) { return t.running && !t.done; })) ensureTicking();
  if (document.body) render(); else document.addEventListener('DOMContentLoaded', render);

})();
