/* Settings view — UI for the user preferences exposed by features/settings/router.py
   Registers as a regular view ('settings') and a sidebar nav entry. On save,
   updates the backend AND calls applySettings() so changes take effect
   immediately without a reload.

   Each setting is described in SETTINGS_SPEC. To add a new one, add an entry
   there and a corresponding default on the backend (DEFAULTS in router.py).
   The render code walks this spec and produces the right input type for each. */

var SETTINGS_SPEC = [
  {
    key: 'wide_view_max_px',
    label: 'Wide view max width',
    hint: 'Maximum width for data-dense views (workflow, cloning, gel, sanger…). Set to 0 to fill the whole screen.',
    type: 'number',
    min: 0,    // 0 = no cap; backend treats anything <800 as no-cap too
    max: 4000,
    step: 100,
    suffix: 'px',
  },
  {
    key: 'default_view',
    label: 'View on app load',
    hint: 'Which view to open when you first load Lab Notes.',
    type: 'select',
    /* Options populated dynamically from the registered views — see below. */
    optionsFromViews: true,
  },
  {
    key: 'sidebar_auto_hide',
    label: 'Auto-hide sidebar on view change',
    hint: 'After clicking a nav item, the sidebar slides away. Hover the left edge of the screen to bring it back.',
    type: 'toggle',
  },
  {
    key: 'sidebar_peek_delay_ms',
    label: 'Sidebar peek delay',
    hint: 'How long to hover the left edge before the sidebar appears. Lower = snappier; higher = fewer accidental triggers.',
    type: 'number',
    min: 0,
    max: 3000,
    step: 50,
    suffix: 'ms',
  },
  {
    key: 'auto_save_delay_ms',
    label: 'Auto-save delay',
    hint: 'How long to wait after you stop typing before auto-saving (workflow doc, scratchpad, etc.). Lower = saves more often but more network traffic.',
    type: 'number',
    min: 300,
    max: 10000,
    step: 100,
    suffix: 'ms',
  },
  {
    key: 'wf_chip_idle_minutes',
    label: 'Workflow time-chip idle threshold',
    hint: 'On Enter, insert a time chip only if you\u2019ve been idle for at least this many minutes. Stops chips from spamming during active typing. Manual Ctrl+T always inserts.',
    type: 'number',
    min: 1,
    max: 60,
    step: 1,
    suffix: 'min',
  },
  {
    key: 'show_archived_items',
    label: 'Show archived items',
    hint: 'Include archived entries in DNA lists (plasmids, primers, gblocks, kit parts).',
    type: 'toggle',
  },
  {
    key: 'reminder_boot_delay_ms',
    label: 'Reminder pop-up boot delay',
    hint: 'Milliseconds to wait after page load before checking for due reminders. Higher = less likely to interrupt you as the page finishes loading.',
    type: 'number',
    min: 0,
    max: 60000,
    step: 500,
    suffix: 'ms',
  },
];

async function renderSettings(el) {
  /* Ensure settings are loaded (in case the user lands here before boot's
     loadSettings completed — defensive, shouldn't normally matter). */
  if (typeof loadSettings === 'function') await loadSettings();

  var s = S.settings || {};

  /* List of views that make sense as a default. Kept in sync with the sidebar
     in index.dev.html. _navItems is intentionally not used here because the
     sidebar is HTML-defined (not registered programmatically) so _navItems is
     empty. If the sidebar grows a new view, add it here too. */
  var viewOptions = [
    { value: 'notebook', label: 'Notebook' },
    { value: 'workflow', label: 'Daily Workflow' },
    { value: 'protocols', label: 'Protocol Library' },
    { value: 'summaries', label: 'Project Summaries' },
    { value: 'pipeline', label: 'Pipeline' },
    { value: 'timeline', label: 'Project Timelines' },
    { value: 'reminders', label: 'Reminders' },
    { value: 'cloning', label: 'Cloning Workbench' },
    { value: 'circuits', label: 'Circuits' },
    { value: 'import_data', label: 'DNA Manager' },
    { value: 'gel_annotation', label: 'Gel Annotation' },
    { value: 'sanger', label: 'Sanger' },
    { value: 'dilution', label: 'Dilution Calculator' },
    { value: 'tm_calc', label: 'Tm Calculator' },
    { value: 'scratch', label: 'Scratch Pad' },
  ];

  var html = '<div style="max-width:680px">';
  html += '<h2 style="font-family:var(--serif);font-size:24px;font-weight:600;margin-bottom:6px">Settings</h2>';
  html += '<div style="color:#8a7f72;font-size:13px;margin-bottom:24px">Changes save automatically and take effect right away.</div>';

  SETTINGS_SPEC.forEach(function(spec) {
    var current = (spec.key in s) ? s[spec.key] : '';
    html += '<div class="settings-row">';
    html += '  <div class="settings-row-head">';
    html += '    <div class="settings-row-label">' + esc(spec.label) + '</div>';
    if (spec.hint) html += '    <div class="settings-row-hint">' + esc(spec.hint) + '</div>';
    html += '  </div>';
    html += '  <div class="settings-row-input">';
    if (spec.type === 'number') {
      html += '<input type="number" id="set-' + spec.key + '" value="' + esc(current) +
              '" min="' + (spec.min != null ? spec.min : 0) +
              '" max="' + (spec.max != null ? spec.max : 999999) +
              '" step="' + (spec.step || 1) + '" />';
      if (spec.suffix) html += ' <span class="settings-suffix">' + esc(spec.suffix) + '</span>';
    } else if (spec.type === 'toggle') {
      html += '<label class="settings-toggle">';
      html += '  <input type="checkbox" id="set-' + spec.key + '"' + (current ? ' checked' : '') + ' />';
      html += '  <span class="settings-toggle-slider"></span>';
      html += '</label>';
    } else if (spec.type === 'select') {
      var opts = spec.optionsFromViews ? viewOptions : (spec.options || []);
      html += '<select id="set-' + spec.key + '">';
      opts.forEach(function(o) {
        var selected = (String(o.value) === String(current)) ? ' selected' : '';
        html += '<option value="' + esc(o.value) + '"' + selected + '>' + esc(o.label) + '</option>';
      });
      html += '</select>';
    } else if (spec.type === 'text') {
      html += '<input type="text" id="set-' + spec.key + '" value="' + esc(current) + '" />';
    }
    html += '  </div>';
    html += '</div>';
  });

  /* Reset button — escape hatch in case anyone saves a bad value */
  html += '<div style="margin-top:32px;padding-top:18px;border-top:1px solid var(--border)">';
  html += '  <button class="btn" style="color:#c0392b" onclick="settingsReset()">Reset all settings to defaults</button>';
  html += '  <span id="set-save-status" style="margin-left:14px;font-size:12px;color:#8a7f72">&nbsp;</span>';
  html += '</div>';
  html += '</div>';
  html += _settingsStyles();

  el.innerHTML = html;

  /* Bind change handlers — onChange (not oninput) so we don't fire on every
     keystroke for number inputs. */
  SETTINGS_SPEC.forEach(function(spec) {
    var inp = document.getElementById('set-' + spec.key);
    if (!inp) return;
    var evt = (spec.type === 'toggle' || spec.type === 'select') ? 'change' : 'change';
    inp.addEventListener(evt, function() {
      var val = (spec.type === 'toggle') ? inp.checked
              : (spec.type === 'number') ? parseInt(inp.value, 10)
              : inp.value;
      _settingsSave(spec.key, val);
    });
  });
}

async function _settingsSave(key, value) {
  var status = document.getElementById('set-save-status');
  if (status) status.textContent = 'Saving\u2026';
  try {
    var updated = await api('PUT', '/api/settings', { key: key, value: value });
    /* Merge full server response back into S.settings (backend may have
       clamped / coerced the value). */
    Object.assign(S.settings, updated);
    /* Re-apply UI side-effects */
    if (typeof applySettings === 'function') applySettings();
    if (status) status.textContent = 'Saved \u00b7 ' + new Date().toLocaleTimeString();
    /* If the user just changed wide_view_max_px or sidebar_auto_hide, the
       current view might look different now — but no re-render needed because
       both are pure CSS / class toggles. */
  } catch (e) {
    if (status) { status.textContent = 'Save failed'; status.style.color = '#c0392b'; }
  }
}

async function settingsReset() {
  if (!confirm('Reset all settings to defaults?')) return;
  try {
    var fresh = await api('POST', '/api/settings/reset', {});
    Object.assign(S.settings, fresh);
    if (typeof applySettings === 'function') applySettings();
    /* Re-render the settings view so inputs show the new (default) values */
    loadView();
  } catch (e) {
    toast('Reset failed: ' + e.message, true);
  }
}
window.settingsReset = settingsReset;

function _settingsStyles() {
  return '<style>' +
    '.settings-row { display:flex; align-items:flex-start; padding:14px 0; border-bottom:1px solid #ece7dd; gap:18px; }' +
    '.settings-row-head { flex:1; min-width:0; }' +
    '.settings-row-label { font-size:14px; font-weight:500; color:#4a4139; }' +
    '.settings-row-hint { font-size:12px; color:#8a7f72; margin-top:3px; line-height:1.4; }' +
    '.settings-row-input { flex-shrink:0; display:flex; align-items:center; gap:6px; min-width:140px; justify-content:flex-end; }' +
    '.settings-row-input input[type=number], .settings-row-input input[type=text] { padding:5px 8px; border:1px solid #d5cec0; border-radius:4px; background:#fff; font-family:inherit; font-size:13px; width:110px; }' +
    '.settings-row-input select { padding:5px 8px; border:1px solid #d5cec0; border-radius:4px; background:#fff; font-family:inherit; font-size:13px; }' +
    '.settings-suffix { font-size:11px; color:#8a7f72; }' +
    /* Toggle switch */
    '.settings-toggle { position:relative; display:inline-block; width:42px; height:22px; }' +
    '.settings-toggle input { opacity:0; width:0; height:0; }' +
    '.settings-toggle-slider { position:absolute; cursor:pointer; inset:0; background:#d5cec0; border-radius:22px; transition:.18s; }' +
    '.settings-toggle-slider:before { position:absolute; content:""; height:16px; width:16px; left:3px; bottom:3px; background:#fff; border-radius:50%; transition:.18s; }' +
    '.settings-toggle input:checked + .settings-toggle-slider { background:#5b7a5e; }' +
    '.settings-toggle input:checked + .settings-toggle-slider:before { transform:translateX(20px); }' +
    '</style>';
}

registerView('settings', renderSettings);

/* BEGIN (shortcuts-settings) */
(function () {
  if (window._sc) return;
  if (typeof registerView !== 'function' || typeof renderSettings !== 'function') { if (window.console) console.warn('shortcuts-settings: not installed, missing registerView / renderSettings'); return; }
  /* One place that knows every keyboard shortcut. Each handler in the app asks _sc.match(event, id) instead of testing keys itself, so a binding changed here
     takes effect everywhere at once. Bindings live in THIS browser (localStorage), because it is the browser that decides which keys a page may use: Firefox on
     Linux can take keys that Chrome or a phone does not. A binding is text like "Alt+P". "Mod" means Ctrl or the Command key (as before); recorded bindings name the exact keys. */
  var MAC = /Mac|iPhone|iPad/.test(navigator.platform || '');
  var LS = 'lab_shortcuts';
  var ACTIONS = [
    { id: 'search',   label: 'Search everything',                           where: 'Everywhere',                              ctx: 'global', def: 'Mod+K',           mod: true  },
    { id: 'primers',  label: 'Primer list (in the DNA manager: options bar)', where: 'Everywhere',                            ctx: 'global', def: 'Alt+P',           mod: true  },
    { id: 'help',     label: 'Show the list of shortcuts',                  where: 'Everywhere, when you are not typing in a box', ctx: 'global', def: '?',        mod: false },
    { id: 'timechip', label: 'Insert a time chip',                          where: 'Workflow day page',                       ctx: 'wf',     def: 'Alt+Shift+T',     mod: true  },
    { id: 'tagblock', label: 'Tag the block (or selected blocks) with a project', where: 'Workflow day page',                 ctx: 'wf',     def: 'Mod+G',           mod: true  },
    { id: 'tblrow',   label: 'Add a table row',                             where: 'Tables on the workflow day page',         ctx: 'wf',     def: 'Mod+Enter',       mod: true  },
    { id: 'tblcol',   label: 'Add a table column',                          where: 'Tables on the workflow day page',         ctx: 'wf',     def: 'Mod+Shift+Enter', mod: true  },
    { id: 'save',     label: 'Save what you are editing',                   where: 'Editing a workflow entry; the Pending editor', ctx: 'edit', def: 'Mod+Enter', mod: true  }
  ];
  var byId = {}; ACTIONS.forEach(function (a) { byId[a.id] = a; });
  var over = {};
  try { var raw = JSON.parse(localStorage.getItem(LS) || '{}') || {}; Object.keys(raw).forEach(function (k) { if (byId[k] && typeof raw[k] === 'string') over[k] = raw[k]; }); } catch (e) { over = {}; }
  function persist() { try { localStorage.setItem(LS, JSON.stringify(over)); } catch (e) { /* kept for this visit only */ } try { window.dispatchEvent(new CustomEvent('lab-shortcuts')); } catch (e) { /* nothing is listening */ } }
  function E(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }

  /* ---- bindings ---- */
  function get(id) { var a = byId[id]; if (!a) return ''; return Object.prototype.hasOwnProperty.call(over, id) ? over[id] : a.def; }
  function parse(str) {
    if (!str) return null;
    var parts = String(str).split('+'), key = parts.pop(); if (!key) return null;
    var s = { key: key, mod: false, ctrl: false, meta: false, alt: false, shift: false };
    parts.forEach(function (p) { if (p === 'Mod') s.mod = true; else if (p === 'Ctrl') s.ctrl = true; else if (p === 'Meta') s.meta = true; else if (p === 'Alt') s.alt = true; else if (p === 'Shift') s.shift = true; });
    return s;
  }
  function symbolKey(k) { return k.length === 1 && !/[A-Z0-9]/.test(k); }        // keys such as ? whose shift is part of the character
  function keyName(e) {
    var k = e.key;
    if (k && k.length === 1 && /[a-z0-9]/i.test(k)) return k.toUpperCase();         // by the character, so other keyboard layouts work
    var c = e.code || '';
    if (/^Key[A-Z]$/.test(c)) return c.charAt(3);                                   // Mac Option+P types a different character: go by the key
    if (/^Digit[0-9]$/.test(c)) return c.charAt(5);
    if (k === ' ' || k === 'Spacebar') return 'Space';
    if (k === '+') return 'Plus';
    if (k === 'Esc') return 'Escape';
    return (k && k.length === 1) ? k.toUpperCase() : k;
  }
  function match(e, id) {
    var b = get(id); if (!b) return false;
    var s = parse(b); if (!s || keyName(e) !== s.key) return false;
    if (s.mod) { if (!(e.ctrlKey || e.metaKey)) return false; } else if (!!e.ctrlKey !== s.ctrl || !!e.metaKey !== s.meta) return false;
    if (!!e.altKey !== s.alt) return false;
    if (!symbolKey(s.key) && !!e.shiftKey !== s.shift) return false;
    return true;
  }
  function prettyKey(k) { return k === 'Plus' ? '+' : k === 'Escape' ? 'Esc' : k === 'ArrowUp' ? '\u2191' : k === 'ArrowDown' ? '\u2193' : k === 'ArrowLeft' ? '\u2190' : k === 'ArrowRight' ? '\u2192' : k; }
  function pretty(b) {
    var s = parse(b); if (!s) return 'off';
    var p = [];
    if (s.mod) p.push(MAC ? '\u2318' : 'Ctrl'); if (s.ctrl) p.push('Ctrl'); if (s.meta) p.push(MAC ? '\u2318' : 'Meta'); if (s.alt) p.push(MAC ? '\u2325' : 'Alt'); if (s.shift) p.push('Shift');
    p.push(prettyKey(s.key)); return p.join(' + ');
  }
  function label(id) { return pretty(get(id)); }
  function canonical(b) { var s = parse(b); if (!s) return ''; var p = []; if (s.mod) p.push('Mod'); if (s.ctrl) p.push('Ctrl'); if (s.meta) p.push('Meta'); if (s.alt) p.push('Alt'); if (s.shift && !symbolKey(s.key)) p.push('Shift'); p.push(s.key); return p.join('+'); }
  function fromEvent(e) {
    var k = keyName(e); if (!k || /^(Control|Shift|Alt|Meta|AltGraph|OS|Hyper|Super|CapsLock|NumLock|Dead|Unidentified)$/.test(k)) return null;
    var p = []; if (e.ctrlKey) p.push('Ctrl'); if (e.metaKey) p.push('Meta'); if (e.altKey) p.push('Alt'); if (e.shiftKey && !symbolKey(k)) p.push('Shift'); p.push(k); return p.join('+');
  }

  /* ---- what the browser keeps for itself ---- */
  function hasCM(s) { return s.mod || s.ctrl || s.meta; }
  function reservedHard(s) {                         // keys a web page is never given (Firefox, Chrome), or that would break typing
    var cm = hasCM(s), k = s.key;
    if (cm && !s.alt && /^[TNWQ]$/.test(k)) return 'opens, closes or quits browser tabs and windows';
    if (cm && (k === 'Tab' || k === 'PageUp' || k === 'PageDown')) return 'switches browser tabs';
    if ((cm || s.alt) && /^[1-9]$/.test(k)) return 'switches to a browser tab';
    if (s.alt && (k === 'F4' || k === 'Tab')) return 'is used by your desktop';
    if (cm && !s.alt && !s.shift && /^[CVXZYA]$/.test(k)) return 'is used for copying, pasting, undo and select-all';
    return '';
  }
  function softWarn(s) {
    var cm = hasCM(s), k = s.key;
    if (cm && !s.alt && /^[KLFGHJDPSOURBIE]$/.test(k)) return 'Your browser also uses ' + pretty(canonicalOf(s)) + ' (search bar, find, history, print...). The app tries to take it first; if it does not work, pick another.';
    if (s.alt && !cm && /^[FEVSBTHDN]$/.test(k)) return 'Firefox uses Alt + ' + k + ' for its menus on Linux and Windows. The app tries to take it first; if it does not work, pick another.';
    if (s.alt && !cm && (k === 'ArrowLeft' || k === 'ArrowRight' || k === 'Home')) return 'Your browser uses this to go back, forward or home.';
    if (/^F([1-9]|1[0-2])$/.test(k)) return 'Your browser may use ' + k + ' itself.';
    return '';
  }
  function canonicalOf(s) { return canonical((s.mod ? 'Mod+' : '') + (s.ctrl ? 'Ctrl+' : '') + (s.meta ? 'Meta+' : '') + (s.alt ? 'Alt+' : '') + (s.shift ? 'Shift+' : '') + s.key); }
  function cmOptions(s) { return s.mod ? ['10', '01', '11'] : [(s.ctrl ? '1' : '0') + (s.meta ? '1' : '0')]; }
  function overlap(a, b) {
    if (a.key !== b.key || a.alt !== b.alt) return false;
    if (!symbolKey(a.key) && a.shift !== b.shift) return false;
    var x = cmOptions(a), y = cmOptions(b); return x.some(function (o) { return y.indexOf(o) >= 0; });
  }
  function conflict(id, s) {                         // another action that could fire on the same keys at the same time
    var me = byId[id], hit = null;
    ACTIONS.forEach(function (a) {
      if (hit || a.id === id) return; var b = parse(get(a.id)); if (!b) return;
      var together = me.ctx === 'global' || a.ctx === 'global' || me.ctx === a.ctx;
      if (together && overlap(s, b)) hit = a;
    });
    return hit;
  }
  function validate(id, b) {
    var a = byId[id], s = parse(b); if (!a || !s) return { error: 'Press a key together with Ctrl, Alt or \u2318.' };
    var anyMod = hasCM(s) || s.alt, fk = /^F([1-9]|1[0-2])$/.test(s.key);
    if (a.mod && !anyMod) return { error: 'Include Ctrl, Alt or \u2318, so it does not fire while you are typing.' };
    if (!a.mod && !anyMod && !(symbolKey(s.key) || fk)) return { error: 'Use a symbol key such as ? or an F key, or add Ctrl / Alt, so it does not fire when you type that letter.' };
    var why = reservedHard(s); if (why) return { error: pretty(b) + ' ' + why + '; the page never gets it. Pick another.' };
    var c = conflict(id, s); if (c) return { error: pretty(b) + ' is already used for \u201C' + c.label + '\u201D. Change that one first, or pick another.' };
    return { ok: true, warn: softWarn(s) };
  }
  function status(id) {                              // is the binding in force one that cannot work, or may be taken by the browser?
    var s = parse(get(id)); if (!s) return { off: true };
    var why = reservedHard(s); if (why) return { error: 'Your browser keeps this key (it ' + why + '), so it does nothing here. Change it.' };
    return { warn: softWarn(s) };
  }
  function set(id, b) {
    var a = byId[id]; if (!a) return;
    if (b !== '' && canonical(b) === canonical(a.def)) delete over[id];                        // pressing the default keys is the default
    else if (b !== '' && a.def.indexOf('Mod') === 0 && /^(Ctrl|Meta)\+/.test(b) && canonical(b.replace(/^(Ctrl|Meta)/, 'Mod')) === canonical(a.def)) delete over[id];
    else over[id] = b;
    persist();
  }
  function reset(id) { if (id) delete over[id]; else over = {}; persist(); }

  window._sc = { ACTIONS: ACTIONS, get: get, set: set, reset: reset, match: match, label: label, pretty: pretty, validate: validate, status: status, isCustom: function (id) { return Object.prototype.hasOwnProperty.call(over, id); } };

  /* ---- the Settings section ---- */
  (function css() {
    if (document.getElementById('sc-css')) return; var st = document.createElement('style'); st.id = 'sc-css';
    st.textContent = '.sc-box{margin-top:30px;padding-top:18px;border-top:1px solid var(--border,#e2ddd6)}.sc-box h3{font-family:var(--serif,serif);font-size:18px;font-weight:600;margin:0 0 4px}' +
      '.sc-intro{font-size:12.5px;color:#8a7f72;line-height:1.5;margin-bottom:10px}.sc-row{display:flex;gap:14px;align-items:flex-start;justify-content:space-between;padding:11px 0;border-bottom:1px solid #ece7dd}' +
      '.sc-info{flex:1 1 220px;min-width:0}.sc-label{font-size:14px;font-weight:500;color:#4a4139}.sc-where{font-size:11.5px;color:#8a7f72;margin-top:2px}.sc-msg{font-size:12px;margin-top:4px;line-height:1.4}.sc-msg.err{color:#c0392b}.sc-msg.warn{color:#a85a0c}.sc-msg.ok{color:#3d6b4f}' +
      '.sc-keys{display:flex;gap:6px;align-items:center;flex-wrap:wrap;justify-content:flex-end;flex:0 1 auto}.sc-kbd{display:inline-block;min-width:92px;text-align:center;padding:5px 10px;border:1px solid #cfc7b8;border-bottom-width:2px;border-radius:6px;background:#fff;font:600 12.5px var(--mono,monospace);color:#3a342d}' +
      '.sc-kbd.rec{border-color:#3d6b4f;background:#eef5ee;color:#3d6b4f;font-weight:500}.sc-kbd.off{color:#a39a8c;font-weight:400}.sc-b{padding:5px 10px;font:inherit;font-size:12px;border:1px solid #cfc7b8;background:#fff;color:#4a4139;border-radius:5px;cursor:pointer}.sc-b:hover:not([disabled]){background:#f0ede8}.sc-b[disabled]{opacity:.4;cursor:default}' +
      '@media (max-width:640px){.sc-row{flex-direction:column;gap:8px}.sc-info{flex:0 0 auto}.sc-keys{justify-content:flex-start}.sc-b{min-height:34px;padding:6px 12px}.sc-kbd{min-height:34px;line-height:22px}}';
    document.head.appendChild(st);
  })();

  var REC = null;                                    // { id, row }
  function stopRec() { if (!REC) return; window.removeEventListener('keydown', onRec, true); window.removeEventListener('keyup', swallowUp, true); REC = null; }
  function swallowUp(e) { if (REC) { e.preventDefault(); e.stopImmediatePropagation(); } }
  function say(row, text, kind) { var m = row.querySelector('.sc-msg'); if (!m) return; m.className = 'sc-msg' + (kind ? ' ' + kind : ''); m.textContent = text || ''; }
  function onRec(e) {
    if (!REC) return;
    if (!document.body.contains(REC.row)) { stopRec(); return; }
    e.preventDefault(); e.stopImmediatePropagation();
    var id = REC.id, row = REC.row;
    if (e.key === 'Escape') { stopRec(); paintRow(row, id); return; }
    if ((e.key === 'Backspace' || e.key === 'Delete') && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey) { stopRec(); set(id, ''); paintAll(); say(rowOf(id), 'Turned off. Press Change to set keys again.', 'ok'); return; }
    var b = fromEvent(e); if (!b) return;             // only a modifier so far: wait for the real key
    var v = validate(id, b); stopRec();
    if (v.error) { paintRow(row, id); say(row, v.error, 'err'); return; }
    set(id, b); paintAll(); say(rowOf(id), v.warn || ('Saved: ' + pretty(get(id)) + '. Try it now.'), v.warn ? 'warn' : 'ok');
  }
  function rowOf(id) { return document.querySelector('.sc-row[data-id="' + id + '"]'); }
  function paintRow(row, id) {
    var a = byId[id], b = get(id), st = status(id);
    row.querySelector('.sc-kbd').textContent = pretty(b); row.querySelector('.sc-kbd').className = 'sc-kbd' + (b ? '' : ' off');
    row.querySelector('[data-act=reset]').disabled = !_sc.isCustom(id);
    row.querySelector('[data-act=off]').textContent = b ? 'Turn off' : 'Turned off';
    row.querySelector('[data-act=off]').disabled = !b;
    if (st.error) say(row, st.error, 'err'); else if (st.warn) say(row, st.warn, 'warn'); else say(row, '', '');
  }
  function paintAll() { Array.prototype.forEach.call(document.querySelectorAll('.sc-row'), function (r) { paintRow(r, r.getAttribute('data-id')); }); }
  function startRec(id, row) {
    stopRec(); paintAll();
    var k = row.querySelector('.sc-kbd'); k.textContent = 'Press the keys\u2026'; k.className = 'sc-kbd rec'; say(row, 'Press the new keys. Esc cancels, Backspace turns the shortcut off.', '');
    REC = { id: id, row: row }; window.addEventListener('keydown', onRec, true); window.addEventListener('keyup', swallowUp, true);
  }
  function addSection(el) {
    if (!el || el.querySelector('.sc-box')) return;
    var box = document.createElement('div'); box.className = 'sc-box';
    box.innerHTML = '<h3>Keyboard shortcuts</h3><div class="sc-intro">Saved in this browser only, so each computer can have its own (Firefox on Linux can take keys that other browsers leave alone). Click <b>Change</b>, then press the keys you want. ' +
      'Keys that carry out an action while you type need Ctrl, Alt or \u2318 with them. The browser keeps some keys for itself (opening, closing and switching tabs) and the app never sees them, so those are refused.</div><div class="sc-list"></div>' +
      '<div style="margin-top:12px"><button type="button" class="sc-b" id="sc-reset-all">Reset all shortcuts to their defaults</button></div>';
    var list = box.querySelector('.sc-list');
    ACTIONS.forEach(function (a) {
      var row = document.createElement('div'); row.className = 'sc-row'; row.setAttribute('data-id', a.id);
      row.innerHTML = '<div class="sc-info"><div class="sc-label">' + E(a.label) + '</div><div class="sc-where">' + E(a.where) + '</div><div class="sc-msg" aria-live="polite"></div></div>' +
        '<div class="sc-keys"><span class="sc-kbd"></span><button type="button" class="sc-b" data-act="change">Change</button><button type="button" class="sc-b" data-act="off">Turn off</button><button type="button" class="sc-b" data-act="reset">Reset</button></div>';
      row.querySelector('[data-act=change]').addEventListener('click', function () { startRec(a.id, row); });
      row.querySelector('[data-act=off]').addEventListener('click', function () { stopRec(); set(a.id, ''); paintAll(); say(row, 'Turned off.', 'ok'); });
      row.querySelector('[data-act=reset]').addEventListener('click', function () { stopRec(); reset(a.id); paintAll(); say(row, 'Back to ' + pretty(a.def) + '.', 'ok'); });
      list.appendChild(row);
    });
    box.querySelector('#sc-reset-all').addEventListener('click', function () { stopRec(); reset(); paintAll(); });
    var resetBtn = Array.prototype.filter.call(el.querySelectorAll('button'), function (b) { return /settingsReset/.test(b.getAttribute('onclick') || ''); })[0];
    var anchor = resetBtn && resetBtn.parentElement;
    if (anchor && anchor.parentElement) anchor.parentElement.insertBefore(box, anchor); else (el.firstElementChild || el).appendChild(box);
    paintAll();
  }

  var orig = renderSettings;
  var wrapped = async function (el) { stopRec(); var r = await orig.apply(this, arguments); try { addSection(el); } catch (e) { if (window.console) console.warn('shortcuts-settings:', e && e.message ? e.message : e); } return r; };
  renderSettings = wrapped;
  registerView('settings', wrapped);                 // the view table held the original function, so register the wrapper
})();
/* END (shortcuts-settings) */

/* BEGIN (projects-retire) */
(function () {
  if (window._projRetire) return;
  if (typeof api !== 'function') { if (window.console) console.warn('projects-retire: not installed, api() is missing'); return; }
  /* Retired projects. The server only records WHICH names are retired (PUT /api/projects/<name>/retired); nothing in any block, entry or DNA row is changed.
     Here the names are kept out of pick lists and overviews, and shown again by one switch (Project settings, or the Settings page) that is saved in this browser:
       the project suggestion lists (the shared datalist), the DNA manager's project dropdowns, the Workflow tag picker, Notebook's project books, Summaries and Timeline.
     /api/projects still returns every project, with a `retired` flag added here, because the Workflow builds each project's block colours from that same list:
     leaving a retired project out would strip the colour from blocks already tagged with it. A project that is only typed or already on an entry still works. */
  var LS = 'lab_show_retired', RET = {}, orig = api;
  function showRetired() { try { return localStorage.getItem(LS) === '1'; } catch (e) { return false; } }
  function isRetired(name) { return Object.prototype.hasOwnProperty.call(RET, String(name)); }
  function hide(p) { return !showRetired() && isRetired(p && typeof p === 'object' ? p.name : p); }
  function load() { return orig('GET', '/api/projects/retired').then(function (r) { RET = {}; ((r && r.names) || []).forEach(function (n) { RET[n] = true; }); }, function () { /* none known: nothing is hidden */ }); }
  var ready = load();

  function dropRetired(d) {                       // Summaries / Timeline: remove the retired projects' items, whatever the exact shape
    function keep(x) { return !(x && typeof x === 'object' && typeof x.group_name === 'string' && isRetired(x.group_name)); }
    if (Array.isArray(d)) return d.filter(keep);
    if (d && typeof d === 'object') {
      Object.keys(d).forEach(function (k) {
        var v = d[k];
        if (Array.isArray(v)) d[k] = v.filter(keep);
        else if (v && typeof v === 'object' && !keep(v)) delete d[k];
      });
    }
    return d;
  }
  api = async function (method, path) {
    var m = String(method || 'GET').toUpperCase(), p = String(path || '');
    var d = await orig.apply(this, arguments);
    try {
      if (m === 'GET') {
        if (/^\/api\/projects(\?.*)?$/.test(p)) { await ready; if (d && Array.isArray(d.projects)) d.projects.forEach(function (x) { x.retired = isRetired(x.name); }); }
        else if (p === '/api/summaries' || p === '/api/timeline') { await ready; if (!showRetired()) d = dropRetired(d); }
      }
    } catch (e) { /* the unfiltered answer */ }
    return d;
  };

  async function setRetired(name, flag) {
    try { await orig('PUT', '/api/projects/' + encodeURIComponent(name) + '/retired', { retired: !!flag }); }
    catch (e) { toast('Could not ' + (flag ? 'retire' : 'restore') + ' it: ' + (e && e.message ? e.message : e), true); return; }
    if (flag) RET[name] = true; else delete RET[name];
    toast((flag ? 'Retired ' : 'Restored ') + name + (flag ? '. It is hidden from lists; nothing was changed or deleted.' : '.'));
    refreshAll();
  }
  function refreshAll() {
    try { if (typeof _refreshGlobalProjects === 'function') _refreshGlobalProjects(); } catch (e) { /* next boot */ }
    try { if (typeof _wfLoadKnownProjects === 'function') _wfLoadKnownProjects(); } catch (e) { /* next visit */ }
    try { if (typeof loadView === 'function') loadView(); } catch (e) { /* next visit */ }
  }
  function setShow(on) { try { localStorage.setItem(LS, on ? '1' : '0'); } catch (e) { /* this visit only */ } refreshAll(); }

  window._projRetire = { isRetired: isRetired, show: showRetired, set: setRetired, setShow: setShow, names: function () { return Object.keys(RET); } };
  window._projHide = hide;

  /* ---- Project settings: Retire / Restore on each project, and the retired ones folded away ---- */
  (function css() {
    if (document.getElementById('ret-css')) return; var st = document.createElement('style'); st.id = 'ret-css';
    st.textContent = 'details.pm-retired{margin-top:1rem;border:1px dashed #cfc7b8;border-radius:8px;padding:.3rem .6rem;background:#faf8f4}details.pm-retired>summary{cursor:pointer;font-size:.85rem;color:#7a7368;padding:.35rem 0}' +
      'details.pm-retired .pm-row{opacity:.8}.ret-show{display:inline-flex;gap:.4rem;align-items:center;font-size:.8rem;color:#4a4139;margin-right:.8rem;cursor:pointer}@media (max-width:640px){.pm-btn.ret-b{min-height:34px}}';
    document.head.appendChild(st);
  })();
  function showLabel() {
    var l = document.createElement('label'); l.className = 'ret-show'; l.id = 'ret-show-wrap';
    var cb = document.createElement('input'); cb.type = 'checkbox'; cb.id = 'ret-show'; cb.checked = showRetired();
    cb.addEventListener('change', function () { setShow(cb.checked); });
    l.appendChild(cb); l.appendChild(document.createTextNode(' Show retired projects in lists')); return l;
  }
  function decorate() {
    var list = document.querySelector('.pm-list');
    if (list && !list.getAttribute('data-ret')) {
      list.setAttribute('data-ret', '1');
      var rows = Array.prototype.filter.call(list.querySelectorAll('.pm-row[data-name]'), function (r) { return !r.classList.contains('pm-row-edit'); });
      rows.forEach(function (row) {
        var name = row.getAttribute('data-name'), actions = row.querySelector('.pm-actions'); if (!actions || actions.querySelector('.ret-b')) return;
        var b = document.createElement('button'); b.type = 'button'; b.className = 'pm-btn ret-b'; var r = isRetired(name);
        b.textContent = r ? 'Restore' : 'Retire'; b.title = r ? 'Put this project back in the lists' : 'Keep this project out of the lists. Nothing in your data changes';
        b.addEventListener('click', function () { setRetired(name, !r); }); actions.appendChild(b);
      });
      var gone = rows.filter(function (r) { return isRetired(r.getAttribute('data-name')); });
      if (gone.length) {
        var det = document.createElement('details'); det.className = 'pm-retired'; det.open = showRetired();
        var sm = document.createElement('summary'); sm.textContent = 'Retired (' + gone.length + ')'; det.appendChild(sm);
        gone.forEach(function (r) { det.appendChild(r); });
        list.parentNode.insertBefore(det, list.nextSibling);
      }
    }
    var head = document.querySelector('.pm-head-actions');
    if (head && !head.querySelector('#ret-show')) head.insertBefore(showLabel(), head.firstChild);
  }
  var pending = false;
  new MutationObserver(function () { if (pending) return; pending = true; requestAnimationFrame(function () { pending = false; try { decorate(); } catch (e) { /* the page works without the buttons */ } }); }).observe(document.body, { childList: true, subtree: true });

  /* ---- the same switch on the Settings page ---- */
  if (typeof renderSettings === 'function' && typeof registerView === 'function') {
    var oRS = renderSettings;
    var wrapped = async function (el) {
      var r = await oRS.apply(this, arguments);
      try {
        if (el && !el.querySelector('#ret-set-box')) {
          var box = document.createElement('div'); box.id = 'ret-set-box'; box.style.cssText = 'margin-top:26px;padding-top:16px;border-top:1px solid var(--border,#e2ddd6)';
          var h = document.createElement('div'); h.style.cssText = 'font-family:var(--serif,serif);font-size:18px;font-weight:600;margin-bottom:4px'; h.textContent = 'Retired projects';
          var p = document.createElement('div'); p.style.cssText = 'font-size:12.5px;color:#8a7f72;line-height:1.5;margin-bottom:8px'; p.textContent = 'Retire a project in Project settings to keep it out of the pick lists and overviews. Nothing in your data changes. This switch (saved in this browser) shows retired projects again.';
          box.appendChild(h); box.appendChild(p); var lab = showLabel(); lab.id = 'ret-set-wrap'; lab.querySelector('input').id = 'ret-set-show'; box.appendChild(lab);
          var anchor = el.querySelector('.sc-box') || Array.prototype.filter.call(el.querySelectorAll('button'), function (b) { return /settingsReset/.test(b.getAttribute('onclick') || ''); })[0];
          anchor = anchor && (anchor.classList && anchor.classList.contains('sc-box') ? anchor : anchor.parentElement);
          if (anchor && anchor.parentElement) anchor.parentElement.insertBefore(box, anchor); else (el.firstElementChild || el).appendChild(box);
        }
      } catch (e) { /* the page without the extra section */ }
      return r;
    };
    renderSettings = wrapped; registerView('settings', wrapped);
  }
})();
/* END (projects-retire) */
