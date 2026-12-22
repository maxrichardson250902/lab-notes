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
    /* summaries: now part of the Notebook page */
    { value: 'pipeline', label: 'Pipeline' },
    /* timeline: now a tab of the Notebook page */
    { value: 'reminders', label: 'Reminders' },
    { value: 'cloning', label: 'Cloning Workbench' },
    { value: 'circuits', label: 'Circuits' },
    { value: 'import_data', label: 'DNA Manager' },
    { value: 'gel_annotation', label: 'Gel Annotation' },
    { value: 'sanger', label: 'Sanger' },
    { value: 'dilution', label: 'Dilution Calculator' },
    { value: 'tm_calc', label: 'Tm Calculator' },
    { value: 'scratch', label: 'Protocol runs' },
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
    { id: 'askllm',   label: 'Ask the LLM',                                 where: 'Everywhere',                              ctx: 'global', def: 'Ctrl+Shift+A',    mod: true  },
    { id: 'primers',  label: 'Primer list (in the DNA manager: options bar)', where: 'Everywhere',                            ctx: 'global', def: 'Alt+P',           mod: true  },
    { id: 'popwf',   label: 'Workflow popup',   where: 'Everywhere: the Workflow page in a movable popup',     ctx: 'global', def: 'Alt+W',           mod: true  },
    { id: 'popcirc', label: 'Circuits popup',   where: 'Everywhere: the Circuit designer in a movable popup',  ctx: 'global', def: 'Alt+C',           mod: true  },
    { id: 'poprun',  label: 'Protocols popup',  where: 'Everywhere: the Protocol library in a movable popup',  ctx: 'global', def: 'Alt+R',           mod: true  },
    { id: 'help',     label: 'Show the list of shortcuts',                  where: 'Everywhere, when you are not typing in a box', ctx: 'global', def: '?',        mod: false },
    { id: 'timechip', label: 'Insert a time chip',                          where: 'Workflow day page',                       ctx: 'wf',     def: 'Alt+Shift+T',     mod: true  },
    { id: 'dnacard',  label: 'Show the card of the DNA name at the cursor', where: 'Workflow day page (the cursor in or just after a DNA name)', ctx: 'wf', def: 'Alt+I', mod: true  },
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
  /* a binding changed in another window of this app (a popup frame, another browser tab) is picked up here too, so a key you rebind works everywhere at once */
  window.addEventListener('storage', function (e) {
    if (e.key !== LS) return;
    try { over = {}; var raw2 = JSON.parse(e.newValue || '{}') || {}; Object.keys(raw2).forEach(function (k) { if (byId[k] && typeof raw2[k] === 'string') over[k] = raw2[k]; }); } catch (err) { over = {}; }
    try { window.dispatchEvent(new CustomEvent('lab-shortcuts')); } catch (err) { /* nothing listening */ }
  });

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
    try { if (typeof loadView === 'function') loadView(); } catch (e) { /* the page works without the buttons */ }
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

/* BEGIN (quick-popups) */
(function () {
  /* Popups for Workflow, Circuits and Protocols (quick-popups). Like the Primers popup (Alt+P) these float over whatever page you are on, can be moved and resized, remember where you left them, and open from a
     shortcut or an edge tab. Each one holds the REAL page (the whole Workflow page, the Circuit designer, the Protocol library) in a frame, so everything on those pages works in the popup. The frame is this same
     app started in "embed" mode (/?embed=workflow): no sidebar, header, floating timer, edge tabs or daily check-in of its own, and it opens on the page it was asked for.
     Shortcuts (Settings > Keyboard shortcuts, rebindable like the rest): Alt+W Workflow, Alt+C Circuits, Alt+R Protocols. They also work while you are typing INSIDE a popup (the frame passes them up), and Alt+P
     from inside a popup opens the Primers popup in the main window. Esc closes the popup you last clicked in (when focus is not inside its frame).
     The Workflow page saves what you write, and two copies editing one day would overwrite each other, so the Workflow popup is PAUSED while the main window is on the Workflow page (and Alt+W says so); it
     comes back when you leave that page. The three edge tabs sit under the Primers tab; "Hide the tabs" in a popup's footer hides them (the shortcuts still work). Positions: localStorage lab_qp_geom. */
  var qs = new URLSearchParams(location.search), EM = qs.get('embed');
  var IDS = ['primers', 'popwf', 'popcirc', 'poprun'];
  if (EM) {                                                           // ---- this page IS a popup's frame ----
    window.__EMBED = true; window.__EMBED_VIEW = EM; document.documentElement.classList.add('embed');
    var cs = document.createElement('style'); cs.id = 'qp-embed-css';
    cs.textContent = 'html.embed #sidebar,html.embed #sidebar-peek-zone,html.embed header,html.embed #pf-tab,html.embed #pf-panel,html.embed #pf-help,html.embed #proto-timer-float,html.embed #cldw-root,html.embed #qp-root,html.embed #cl-hdr-zone,html.embed .toggle-sb{display:none!important}' +
      'html.embed #layout{display:block!important}html.embed #main{margin:0!important;width:100%!important;max-width:none!important}html.embed #content{padding-top:10px}';
    (document.head || document.documentElement).appendChild(cs);
    window.addEventListener('keydown', function (e) {                // the popup shortcuts (and Alt+P) belong to the main window: pass them up
      if (!window._sc) return;
      for (var i = 0; i < IDS.length; i++) { if (_sc.match(e, IDS[i])) { e.preventDefault(); e.stopImmediatePropagation(); try { parent.postMessage({ lab: 'shortcut', id: IDS[i] }, location.origin); } catch (x) { /* no parent */ } return; } }
    }, true);
    return;
  }
  if (!window._sc || typeof window.setView !== 'function') { if (window.console) console.warn('quick-popups: not installed, the shortcut registry or setView is missing'); return; }

  var POPS = [
    { id: 'popwf', key: 'workflow', title: 'Workflow', color: '#b9770e', note: 'Today\u2019s notes, timers and runs' },
    { id: 'popcirc', key: 'circuits', title: 'Circuits', color: '#7d3c98', note: 'The circuit designer' },
    { id: 'poprun', key: 'protocols', title: 'Protocols', color: '#1f6f8b', note: 'The protocol library' }
  ];
  var LSG = 'lab_qp_geom', LST = 'lab_qp_tabs', P = {}, Z = 7010, hot = null, geom = {};
  try { geom = JSON.parse(localStorage.getItem(LSG) || '{}') || {}; } catch (e) { geom = {}; }
  function saveGeom() { try { localStorage.setItem(LSG, JSON.stringify(geom)); } catch (e) { /* not remembered */ } }
  function tabsHidden() { try { return localStorage.getItem(LST) === '0'; } catch (e) { return false; } }
  function E(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function clamp(n, a, b) { return Math.max(a, Math.min(b, n)); }
  function say(m) { if (typeof toast === 'function') toast(m); }
  function keyText(p) { try { return _sc.pretty(_sc.get(p.id)); } catch (e) { return ''; } }
  function phone() { return window.innerWidth <= 640; }

  (function css() {
    if (document.getElementById('qp-css')) return; var st = document.createElement('style'); st.id = 'qp-css';
    st.textContent = '#qp-tabs{position:fixed;right:0;top:60%;z-index:6900;display:flex;flex-direction:column;gap:3px}.qp-tab{writing-mode:vertical-rl;padding:.62rem .28rem;font:600 .68rem var(--sans,sans-serif);letter-spacing:.1em;text-transform:uppercase;color:#fff;background:var(--c);border:none;border-radius:6px 0 0 6px;cursor:pointer;opacity:.85;box-shadow:-1px 1px 4px rgba(0,0,0,.18)}.qp-tab:hover,.qp-tab.on{opacity:1}.qp-tab.on{padding-right:.5rem;margin-left:-5px}' +
      '.qp{position:fixed;z-index:7010;display:none;flex-direction:column;background:#fffdf9;border:1px solid var(--c);border-top:3px solid var(--c);border-radius:8px;box-shadow:0 12px 40px rgba(0,0,0,.32);overflow:hidden;box-sizing:border-box;min-width:320px;min-height:240px}.qp.open{display:flex}' +
      '.qp-h{display:flex;align-items:center;gap:6px;padding:6px 8px 6px 12px;background:#f3efe8;background:color-mix(in srgb,var(--c) 12%,#fff);border-bottom:1px solid #e2ddd6;cursor:move;user-select:none;touch-action:none;flex:0 0 auto}.qp-t{font:700 .86rem var(--sans,sans-serif);color:var(--c)}.qp-k{font-size:.7rem;color:#8a7f72;flex:1}' +
      '.qp-ib{border:none;background:none;cursor:pointer;color:#8a7f72;font-size:1rem;line-height:1;padding:2px 6px;border-radius:4px}.qp-ib:hover{background:rgba(0,0,0,.07);color:#4a4139}.qp-b{flex:1;position:relative;min-height:0;background:#fff}.qp-f{position:absolute;inset:0;width:100%;height:100%;border:0;background:#fff}' +
      '.qp-note{position:absolute;inset:0;display:none;align-items:center;justify-content:center;text-align:center;padding:24px;background:#faf8f4;color:#4a4139;font-size:.86rem;line-height:1.55}.qp-foot{flex:0 0 auto;padding:3px 10px;border-top:1px solid #e2ddd6;font-size:.66rem;color:#8a7f72;display:flex;gap:10px;align-items:center;flex-wrap:wrap}.qp-foot a{color:var(--c);cursor:pointer;text-decoration:underline}' +
      '.qp-r{position:absolute;right:0;bottom:0;width:18px;height:18px;cursor:nwse-resize;touch-action:none;z-index:3;background:linear-gradient(135deg,transparent 52%,var(--c) 52%,var(--c) 60%,transparent 60%,transparent 74%,var(--c) 74%,var(--c) 82%,transparent 82%)}' +
      '@media (max-width:640px){.qp{left:0!important;right:0!important;top:auto!important;bottom:0!important;width:auto!important;height:80vh!important;border-radius:12px 12px 0 0;min-width:0}.qp-r{display:none}.qp-h{cursor:default}.qp-ib{min-width:36px;min-height:34px}.qp-tab{padding:.5rem .22rem;font-size:.62rem}}';
    document.head.appendChild(st);
  })();

  function drag(handle, move, end) {
    handle.addEventListener('pointerdown', function (e) {
      if (e.button !== undefined && e.button !== 0) return; if (e.target.closest && e.target.closest('button,a')) return;
      e.preventDefault(); try { handle.setPointerCapture(e.pointerId); } catch (x) { /* mouse events still arrive */ }
      var sx = e.clientX, sy = e.clientY, done = false, mv = function (ev) { if (ev.pointerType === 'mouse' && ev.buttons === 0) { up(); return; } move(ev.clientX - sx, ev.clientY - sy); }, up = function () {
        if (done) return; done = true; try { handle.releasePointerCapture(e.pointerId); } catch (x) { /* nothing held */ }
        ['pointermove', 'pointerup', 'pointercancel', 'lostpointercapture'].forEach(function (n) { handle.removeEventListener(n, n === 'pointermove' ? mv : up); }); if (end) end();
      };
      handle.addEventListener('pointermove', mv); handle.addEventListener('pointerup', up); handle.addEventListener('pointercancel', up); handle.addEventListener('lostpointercapture', up);
    });
  }
  function readGeom(p) { var r = p.el.getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) }; }
  function applyGeom(p) {
    var g = geom[p.pop.key], n = Object.keys(P).filter(function (k) { return P[k].open && k !== p.pop.key; }).length;
    if (!g || !(g.w > 0)) g = { w: 560, h: 640, x: window.innerWidth - 560 - 70 - n * 34, y: 64 + n * 34 };
    g.w = clamp(g.w, 320, Math.max(320, window.innerWidth - 16)); g.h = clamp(g.h, 240, Math.max(240, window.innerHeight - 16)); g.x = clamp(g.x, 0, Math.max(0, window.innerWidth - 140)); g.y = clamp(g.y, 0, Math.max(0, window.innerHeight - 80));
    p.el.style.left = g.x + 'px'; p.el.style.top = g.y + 'px'; p.el.style.width = g.w + 'px'; p.el.style.height = g.h + 'px';
  }
  function raise(p) { Z++; if (Z > 7090) { Z = 7010; Object.keys(P).forEach(function (k) { P[k].el.style.zIndex = 7010; }); } p.el.style.zIndex = Z; }
  function url(p) { return location.origin + '/?embed=' + encodeURIComponent(p.pop.key); }

  function ensureRoot() {
    var root = document.getElementById('qp-root'); if (root) return root;
    root = document.createElement('div'); root.id = 'qp-root';
    root.innerHTML = '<div id="qp-tabs" role="toolbar" aria-label="Popups">' + POPS.map(function (p) { return '<button type="button" class="qp-tab" id="qp-tab-' + p.key + '" data-k="' + p.key + '" style="--c:' + p.color + '" onclick="_qpToggle(\'' + p.key + '\')">' + p.title + '</button>'; }).join('') + '</div>' +
      POPS.map(function (p) {
        return '<section class="qp" id="qp-' + p.key + '" data-k="' + p.key + '" style="--c:' + p.color + '" role="dialog" aria-label="' + p.title + ' popup"><div class="qp-h" title="Drag to move"><span class="qp-t">' + p.title + '</span><span class="qp-k" id="qp-keys-' + p.key + '"></span>' +
          '<button type="button" class="qp-ib" data-act="reload" title="Reload this popup" aria-label="Reload">\u21bb</button><button type="button" class="qp-ib" data-act="main" title="Open this page in the main window and close the popup" aria-label="Open in the main window">\u2197</button><button type="button" class="qp-ib" data-act="close" title="Close (Esc)" aria-label="Close">\u2715</button></div>' +
          '<div class="qp-b"><iframe class="qp-f" title="' + p.title + '" loading="lazy"></iframe><div class="qp-note"></div></div>' +
          '<div class="qp-foot"><span>' + p.note + '</span><a data-act="tabs">Hide the edge tabs</a></div><div class="qp-r" title="Drag to resize"></div></section>';
      }).join('');
    document.body.appendChild(root);
    POPS.forEach(function (pop) {
      var el = document.getElementById('qp-' + pop.key), p = P[pop.key] = { pop: pop, el: el, frame: el.querySelector('iframe'), note: el.querySelector('.qp-note'), open: false, paused: false, loaded: false };
      var g0 = null; el.addEventListener('pointerdown', function () { hot = pop.key; raise(p); }, true);
      drag(el.querySelector('.qp-h'), function (dx, dy) { if (!g0) { g0 = readGeom(p); p.frame.style.pointerEvents = 'none'; } el.style.left = clamp(g0.x + dx, 0, window.innerWidth - 140) + 'px'; el.style.top = clamp(g0.y + dy, 0, window.innerHeight - 60) + 'px'; }, function () { g0 = null; p.frame.style.pointerEvents = ''; geom[pop.key] = readGeom(p); saveGeom(); });
      drag(el.querySelector('.qp-r'), function (dx, dy) { if (!g0) { g0 = readGeom(p); p.frame.style.pointerEvents = 'none'; } el.style.width = clamp(g0.w + dx, 320, window.innerWidth - g0.x - 4) + 'px'; el.style.height = clamp(g0.h + dy, 240, window.innerHeight - g0.y - 4) + 'px'; }, function () { g0 = null; p.frame.style.pointerEvents = ''; geom[pop.key] = readGeom(p); saveGeom(); });
      el.querySelector('.qp-h').addEventListener('dblclick', function (e) { if (e.target.closest && e.target.closest('button')) return; delete geom[pop.key]; saveGeom(); applyGeom(p); });
      el.addEventListener('click', function (e) {
        var a = e.target.closest && e.target.closest('[data-act]'); if (!a) return; var act = a.getAttribute('data-act');
        if (act === 'close') close(pop.key); else if (act === 'reload') { p.loaded = false; load(p); } else if (act === 'main') { close(pop.key); setView(pop.key); }
        else if (act === 'tabs') { var hid = tabsHidden(); try { localStorage.setItem(LST, hid ? '1' : '0'); } catch (x) { /* this visit only */ } paintTabs(); say(hid ? 'The edge tabs are showing again.' : 'The edge tabs are hidden. ' + POPS.map(function (q) { return keyText(q); }).join(', ') + ' still open the popups.'); }
      });
    });
    paintKeys(); return root;
  }
  function paintKeys() { POPS.forEach(function (p) { var k = document.getElementById('qp-keys-' + p.key), t = document.getElementById('qp-tab-' + p.key); if (k) k.textContent = keyText(p); if (t) t.title = p.title + ' popup (' + keyText(p) + ')'; }); }
  function paintTabs() {
    var t = document.getElementById('qp-tabs'); if (!t) return; var hide = tabsHidden(); t.style.display = hide ? 'none' : '';
    POPS.forEach(function (p) { var b = document.getElementById('qp-tab-' + p.key); if (b && P[p.key]) b.classList.toggle('on', !!P[p.key].open); });
    if (!hide) { var pf = document.getElementById('pf-tab'), top = 0.6 * window.innerHeight; if (pf && pf.offsetParent !== null) top = pf.getBoundingClientRect().bottom + 8; t.style.top = Math.min(top, Math.max(0, window.innerHeight - t.offsetHeight - 104)) + 'px'; }          // clear of the Timer pill at the bottom right
    Array.prototype.forEach.call(document.querySelectorAll('.qp-foot a[data-act="tabs"]'), function (a) { a.textContent = hide ? 'Show the edge tabs' : 'Hide the edge tabs'; });
  }
  function load(p) {
    if (p.loaded && !p.paused) return; if (p.paused) return; p.loaded = true; p.frame.src = url(p);
    p.frame.addEventListener('load', function () { try { if (p.open && !p.paused) p.frame.contentWindow.focus(); } catch (e) { /* cross-origin never happens here */ } }, { once: true });
  }
  function conflict(p) { return p.pop.key === 'workflow' && typeof S !== 'undefined' && S.view === 'workflow'; }
  function syncPause() {                                                // the Workflow page must not be edited in two places at once
    var p = P.workflow; if (!p) return; var c = conflict(p);
    if (c && !p.paused) { p.paused = true; p.loaded = false; p.frame.src = 'about:blank'; p.note.style.display = 'flex'; p.note.innerHTML = '<div><b>The Workflow page is open in the main window.</b><br>This popup is paused so the two cannot overwrite each other\u2019s notes. It comes back when you leave that page.</div>'; }
    else if (!c && p.paused) { p.paused = false; p.note.style.display = 'none'; if (p.open) load(p); }
  }
  function open(k) {
    ensureRoot(); var p = P[k]; if (!p) return;
    if (conflict(p)) { say('You are on the Workflow page already: it is right here.'); return; }
    if (p.paused) syncPause();
    if (!p.open) { p.open = true; applyGeom(p); p.el.classList.add('open'); }
    raise(p); hot = k; if (!p.loaded && !p.paused) load(p); else { try { if (!p.paused) p.frame.contentWindow.focus(); } catch (e) { /* not focusable yet */ } }
    paintTabs();
  }
  function close(k) { var p = P[k]; if (!p || !p.open) return; p.open = false; p.el.classList.remove('open'); if (hot === k) hot = null; paintTabs(); }
  function toggle(k) { ensureRoot(); var p = P[k]; if (p && p.open) close(k); else open(k); }
  window._qpToggle = toggle; window._qpOpen = open; window._qpClose = close;

  window.addEventListener('keydown', function (e) {                    // the shortcuts (registry: Settings > Keyboard shortcuts)
    if (e.defaultPrevented) return;
    for (var i = 0; i < POPS.length; i++) if (_sc.match(e, POPS[i].id)) { e.preventDefault(); e.stopPropagation(); toggle(POPS[i].key); return; }
    if (e.key === 'Escape' && hot && P[hot] && P[hot].open && !e.altKey && !e.ctrlKey && !e.metaKey && !document.querySelector('.prv-overlay, #al-ov, .modal-overlay')) { var h = hot; close(h); }
  }, true);
  window.addEventListener('message', function (e) {                    // a popup's frame passing a shortcut up
    if (e.origin !== location.origin || !e.data || e.data.lab !== 'shortcut') return;
    if (e.data.id === 'primers') { if (typeof window._pfToggle === 'function') window._pfToggle(); return; }
    POPS.forEach(function (p) { if (e.data.id === p.id) toggle(p.key); });
  });
  var oSet = window.setView;
  window.setView = function () { var r = oSet.apply(this, arguments); try { syncPause(); } catch (e) { /* the popup works without it */ } return r; };
  window.addEventListener('lab-shortcuts', paintKeys);
  window.addEventListener('resize', function () { Object.keys(P).forEach(function (k) { if (P[k].open && !phone()) applyGeom(P[k]); }); paintTabs(); });
  var boot = function () { ensureRoot(); paintTabs(); setInterval(function () { try { syncPause(); paintTabs(); } catch (e) { /* later */ } }, 900); };
  if (document.body) boot(); else document.addEventListener('DOMContentLoaded', boot);
})();
/* END (quick-popups) */
