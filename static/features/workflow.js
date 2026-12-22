// ── DAILY WORKFLOW ───────────────────────────────────────────────────────────
var _workflowDate = todayLocal();
var _wfNotebookGroups = [];    // cached from /api/entries
var _wfSubgroupMap = {};       // {group: {subgroup: true}}
var _wfProcessJobId = null;    // active process-day job ID
var _wfPollTimer = null;       // polling interval handle

/* ── Read/Write mode state ────────────────────────────────────────────────
   Write mode is the existing single-day editor. Read mode is a scrolling
   book of past days (newest at top), 30-day windows, print-to-PDF as backup.
   Switching modes calls loadView() which re-runs renderWorkflow, which
   branches on _workflowMode at the top. */
var _workflowMode = 'write';   // 'write' | 'read'
var _readWindowEnd = todayLocal();  // ISO date; newest day in the window
var _readWindowDays = 30;      // window size

/* ── Active project selector ────────────────────────────────────────────────
   Sticky dropdown at the top of Write mode. When set, every newly-created
   empty block (Enter at end of a block, or first empty <p> at doc start) gets
   `data-groups="<project>"` automatically. Existing blocks are never touched
   — user's rule: "existing blocks should stay as they were, new blocks
   should be the new project until changed".
   Persisted in localStorage so it survives page reload / mode switch. */
var _wfActiveProject = null;         // string project name, or null = untagged
var _wfKnownProjects = [];           // [{name, day_count}, ...] from /api/workflow/projects

// ── Chip auto-insert idle tracker ───────────────────────────────────────────
// Timestamp of the user's last content-producing keydown (character keys,
// Backspace/Delete). Enter and pure modifier keys DON'T update this — Enter
// is what we're gating on, and modifier-only presses aren't "activity".
//
// The Enter handler compares (now - _wfLastActivityAt) against the user's
// configured wf_chip_idle_minutes threshold. If below threshold → user was
// recently active, don't stamp another chip. If above → insert chip and
// bump _wfLastActivityAt so the next Enter doesn't immediately re-stamp.
//
// Initial value = load time so the first Enter after loading the app
// (probably a while after last real activity, since docs aren't edited
// while the app is closed) will get a chip.
var _wfLastActivityAt = Date.now();

// Keys that DON'T count as "activity" for the idle tracker. Enter is what
// we gate on; modifiers/nav don't produce content; F-keys and Escape are
// meta. Backspace/Delete are intentionally NOT here — deleting is
// activity.
var _WF_NON_ACTIVITY_KEYS = {
  Enter: 1, Shift: 1, Control: 1, Alt: 1, Meta: 1, CapsLock: 1,
  ArrowUp: 1, ArrowDown: 1, ArrowLeft: 1, ArrowRight: 1,
  Tab: 1, Escape: 1, PageUp: 1, PageDown: 1, Home: 1, End: 1,
  F1: 1, F2: 1, F3: 1, F4: 1, F5: 1, F6: 1, F7: 1, F8: 1, F9: 1, F10: 1, F11: 1, F12: 1
};

// Fire-and-forget log to /api/time-events so the chip shows up in hours
// copy-from-workflow immediately, without waiting for the debounced doc
// save. Deduped on read against the live-parsed chip from the doc HTML,
// so no double-count.
function _wfLogChipEvent(dateIso, hh, mm, followingText) {
  var ts = dateIso + 'T' + hh + ':' + mm + ':00';
  fetch('/api/time-events/log', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({
      ts_iso: ts,
      event_type: 'workflow_chip',
      source_type: 'workflow_day',
      source_id: dateIso,
      content: (followingText || '').substring(0, 500)
    })
  }).catch(function() { /* silent — save+reparse will catch it later */ });
}

function _wfGetActiveProject() {
  if (_wfActiveProject !== null) return _wfActiveProject;
  try { _wfActiveProject = localStorage.getItem('wf-active-project') || ''; }
  catch (e) { _wfActiveProject = ''; }
  return _wfActiveProject;
}

function _wfSetActiveProject(name) {
  _wfActiveProject = (name || '').trim();
  try { localStorage.setItem('wf-active-project', _wfActiveProject); } catch (e) {}
  // Repaint the pill in-place without a full re-render.
  var pill = document.getElementById('wf-project-pill');
  if (pill) {
    var parent = pill.parentNode;
    var wrapper = document.createElement('div');
    wrapper.innerHTML = _wfProjectStatusPill();
    parent.replaceChild(wrapper.firstChild, pill);
  }

  /* Apply the new state to the CURRENT block too, so a mid-block
     selection retroactively tags whatever you're writing right now
     (not just the next Enter). Setting to '' clears the tag on the
     current block; setting to a project applies it. */
  var sel = window.getSelection();
  if (sel && sel.anchorNode) {
    var block = sel.anchorNode.parentNode;
    while (block && block.id !== 'wf-doc' &&
           !(block.matches && block.matches('p, div, h3, h4, blockquote'))) {
      block = block.parentNode;
    }
    if (block && block.id !== 'wf-doc') {
      if (_wfActiveProject) block.setAttribute('data-groups', _wfActiveProject);
      else block.removeAttribute('data-groups');
      if (window._wfDocApi) _wfDocDebouncedSave();
    }
  }
}

/* One-click clear from the pill's × button. Doesn't open the picker. */
function _wfClearActiveProject() {
  _wfSetActiveProject('');
}

/* Toolbar status pill — always visible, shows the current tagging
   state, always toggleable in ≤ 1 click.

   OFF (no project): "🏷 No project ▾" in muted state. Click the whole
     pill to open the picker.
   ON  (project set): "🏷 <project> ▾ ×" in active state. Click the
     label to open the picker (change project); click × to clear.

   Wrapped as one continuous button-group so it reads as a single
   control. The × is a separate <button> so its click doesn't
   propagate to the picker-opener. */
function _wfProjectStatusPill() {
  var p = _wfGetActiveProject();
  var active = !!p;
  var pillClass = 'wf-project-pill' + (active ? ' wf-project-pill-on' : '');
  var labelHtml = active
    ? '&#127991; ' + esc(p) + ' &#9662;'
    : '&#127991; No project &#9662;';
  var html = '<div id="wf-project-pill" class="' + pillClass + '" role="group">';
  html += '<button class="wf-project-pill-label" onclick="wfOpenTagPicker()" ' +
          'title="' + (active ? 'Change project (Ctrl+G)' : 'Set a project to tag new blocks (Ctrl+G)') + '">' +
          labelHtml + '</button>';
  if (active) {
    html += '<button class="wf-project-pill-x" onclick="_wfClearActiveProject()" ' +
            'title="Clear project — new blocks won\'t be tagged" aria-label="Clear project">&times;</button>';
  }
  html += '</div>';
  return html;
}

function _wfActiveProjectBtnLabel() {
  var p = _wfGetActiveProject();
  if (!p) return '&#127991; No project &#9662;';
  return '&#127991; ' + esc(p) + ' &#9662;';
}

async function _wfLoadKnownProjects() {
  try {
    var d = await api('GET', '/api/projects');
    _wfKnownProjects = d.projects || [];
    _wfInjectProjectColorCss();
  } catch (e) { _wfKnownProjects = []; }
}


function _wfProjectHue(name) {
  /* djb2 string hash → 0..359 hue. MUST match the server's _hash_hue so a
     block rendered server-side (PDFs) picks the same colour as the browser. */
  var h = 5381;
  for (var i = 0; i < name.length; i++) {
    h = (h * 33 + name.charCodeAt(i)) >>> 0;  // keep as unsigned 32-bit
  }
  return h % 360;
}


function _wfInjectProjectColorCss() {
  /* Generate one CSS block per project with per-project HSL colours and
     append it to <head>. Called after loading projects, before rendering
     blocks. Uses attribute selectors covering all four positions
     (exact / first / last / middle) since data-groups is comma-separated
     — a substring match would false-positive across similar project names
     like `pMR15` and `MR15`. */
  var styleEl = document.getElementById('wf-project-colors');
  if (!styleEl) {
    styleEl = document.createElement('style');
    styleEl.id = 'wf-project-colors';
    document.head.appendChild(styleEl);
  }
  var rules = [];
  _wfKnownProjects.forEach(function(p) {
    if (!p.name) return;
    var nameEsc = p.name.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    var selectors = [
      '[data-groups="' + nameEsc + '"]',
      '[data-groups^="' + nameEsc + ',"]',
      '[data-groups$=",' + nameEsc + '"]',
      '[data-groups*=",' + nameEsc + ',"]',
    ].join(', ');
    var primary, tint, pillBg, pillFg, pillBorder;
    if (p.color_override) {
      /* Explicit override: use it directly for the border. Tint via a fixed
         5% alpha derivation. Pill uses the override tinted lighter. */
      primary = p.color_override;
      tint    = p.color_override + '10';  /* naïve alpha via hex — works for #RRGGBB */
      pillBg  = p.color_override + '22';
      pillFg  = p.color_override;
      pillBorder = p.color_override;
    } else {
      var hue = (p.hue != null) ? p.hue : _wfProjectHue(p.name);
      primary    = 'hsl('  + hue + ', 42%, 42%)';
      tint       = 'hsla(' + hue + ', 42%, 42%, 0.06)';
      pillBg     = 'hsl('  + hue + ', 45%, 90%)';
      pillFg     = 'hsl('  + hue + ', 55%, 25%)';
      pillBorder = 'hsl('  + hue + ', 42%, 55%)';
    }
    rules.push(
      selectors + ' {' +
        ' --wf-tag-primary: ' + primary + ';' +
        ' --wf-tag-tint: '    + tint    + ';' +
        ' --wf-tag-pill-bg: ' + pillBg  + ';' +
        ' --wf-tag-pill-fg: ' + pillFg  + ';' +
        ' --wf-tag-pill-border: ' + pillBorder + ';' +
      ' }'
    );
  });
  styleEl.textContent = rules.join('\n');
}

function _wfOpenProjectPicker(anchorEl) {
  // Close any existing picker
  var existing = document.getElementById('wf-proj-pop');
  if (existing) { existing.remove(); return; }

  var pop = document.createElement('div');
  pop.id = 'wf-proj-pop';
  pop.className = 'wf-proj-pop';
  var r = anchorEl.getBoundingClientRect();
  pop.style.position = 'absolute';
  pop.style.top = (window.scrollY + r.bottom + 4) + 'px';
  pop.style.left = (window.scrollX + r.left) + 'px';
  pop.style.zIndex = 1200;

  var current = _wfGetActiveProject();
  var h = '<div class="wf-proj-head">Auto-tag new blocks with:</div>';
  h += '<div class="wf-proj-list">';
  h += '<div class="wf-proj-item' + (current === '' ? ' wf-proj-selected' : '') + '" data-name="">' +
       '<span style="color:#8a7f72">&mdash; None (leave blocks untagged) &mdash;</span></div>';
  _wfKnownProjects.filter(function(p) { return !(window._projHide && window._projHide(p)) || p.name === current; }).forEach(function(p) {
    var selCls = (p.name === current) ? ' wf-proj-selected' : '';
    var color;
    if (p.color_override) {
      color = p.color_override;
    } else {
      var hue = (p.hue != null) ? p.hue : _wfProjectHue(p.name);
      color = 'hsl(' + hue + ', 42%, 55%)';
    }
    /* Compute a hex value the native <input type="color"> can accept when
       the user opens the picker on an auto-coloured project. */
    var initialHex;
    if (p.color_override) {
      initialHex = p.color_override;
    } else {
      var hue = (p.hue != null) ? p.hue : _wfProjectHue(p.name);
      initialHex = _wfHslToHex(hue, 42, 55);
    }
    h += '<div class="wf-proj-item' + selCls + '" data-name="' + esc(p.name) + '">' +
         '<label class="wf-proj-swatch-wrap" style="background:' + color + '" ' +
                'title="Click to change colour for \'' + esc(p.name).replace(/'/g, "&#39;") + '\'" ' +
                'onclick="event.stopPropagation()">' +
           '<input type="color" value="' + esc(initialHex) + '" class="wf-proj-swatch-input" ' +
                  'onchange="_wfProjectSetColor(\'' + esc(p.name).replace(/'/g, "\\'") + '\', this.value)">' +
         '</label>' +
         '<span class="wf-proj-name">' + esc(p.name) + '</span>' +
         '<span class="wf-proj-count">' + (p.day_count || 0) + ' day' + (p.day_count === 1 ? '' : 's') + '</span>' +
         '</div>';
  });
  h += '</div>';
  h += '<div class="wf-proj-new">' +
    '<input type="text" id="wf-proj-new-input" placeholder="+ New project&hellip;" ' +
      'onkeydown="if(event.key===\'Enter\'){event.preventDefault();_wfProjectPickerAddNew();}">' +
    '<button class="wf-tool-btn" onclick="_wfProjectPickerAddNew()">Add</button>' +
    '</div>';
  pop.innerHTML = h;
  document.body.appendChild(pop);

  pop.querySelectorAll('.wf-proj-item').forEach(function(item) {
    item.addEventListener('click', function() {
      _wfSetActiveProject(this.dataset.name);
      pop.remove();
      document.removeEventListener('mousedown', outside, { capture: true });
    });
  });

  function outside(e) {
    if (pop.contains(e.target) || anchorEl.contains(e.target)) return;
    pop.remove();
    document.removeEventListener('mousedown', outside, { capture: true });
  }
  setTimeout(function() {
    document.addEventListener('mousedown', outside, { capture: true });
  }, 0);
}

function _wfProjectPickerAddNew() {
  var inp = document.getElementById('wf-proj-new-input');
  if (!inp) return;
  var name = inp.value.trim();
  if (!name) return;
  /* Register with the projects backend so it becomes globally visible in
     other views (notebook, etc.) and gets a stable colour. Best-effort —
     fall through to local list if the API is down. */
  api('POST', '/api/projects', { name: name })
    .catch(function(e) { console.warn('projects POST failed:', e); })
    .finally(function() {
      var already = _wfKnownProjects.some(function(p) { return p.name === name; });
      if (!already) {
        _wfKnownProjects.push({ name: name, day_count: 0, entry_count: 0,
                                 hue: _wfProjectHue(name), color_override: null });
      }
      _wfInjectProjectColorCss();
      _wfSetActiveProject(name);
      var pop = document.getElementById('wf-proj-pop');
      if (pop) pop.remove();
    });
}

function _wfHslToHex(h, s, l) {
  /* HSL → hex, matching _projMgrHueToRgbHex in projects.js so <input type="color">
     can be pre-filled correctly when opening the swatch on an auto-coloured
     project. Kept small: no error handling — inputs come from our own hash. */
  s = s / 100; l = l / 100;
  var c = (1 - Math.abs(2 * l - 1)) * s;
  var x = c * (1 - Math.abs((h / 60) % 2 - 1));
  var m = l - c / 2;
  var r, g, b;
  if (h < 60)      { r = c; g = x; b = 0; }
  else if (h < 120){ r = x; g = c; b = 0; }
  else if (h < 180){ r = 0; g = c; b = x; }
  else if (h < 240){ r = 0; g = x; b = c; }
  else if (h < 300){ r = x; g = 0; b = c; }
  else             { r = c; g = 0; b = x; }
  function hh(v) { return ('0' + Math.round((v + m) * 255).toString(16)).slice(-2); }
  return '#' + hh(r) + hh(g) + hh(b);
}


async function _wfProjectSetColor(name, hex) {
  /* Called from the inline colour picker in the workflow project selector.
     Writes the override to /api/projects/{name}, then refreshes local
     caches so the pill / border colours update immediately without a
     page reload. Silent-fail — a broken save just leaves the picker
     open and the old colour visible. */
  try {
    await api('PUT', '/api/projects/' + encodeURIComponent(name),
              { color_override: hex });
    await _wfLoadKnownProjects();
    if (typeof _refreshGlobalProjects === 'function') await _refreshGlobalProjects();
    /* Reopen the popover if it was closed by any auto-hide during the fetch */
    var pop = document.getElementById('wf-proj-pop');
    if (pop) pop.remove();
  } catch (e) { console.warn('colour save failed:', e); }
}


function _wfSwitchMode(mode) {
  if (mode !== 'write' && mode !== 'read') return;
  _workflowMode = mode;
  if (mode === 'read') {
    // Snap the read window to end at whatever day the user was viewing
    _readWindowEnd = _workflowDate;
  } else {
    // Coming back to Write mode — sync the editor to the window's end date
    _workflowDate = _readWindowEnd;
  }
  loadView();
}

function _wfShiftReadWindow(delta) {
  /* delta = number of days to shift. Positive = newer, negative = older.
     Capped at today for the newer end. */
  var dt = new Date(_readWindowEnd + 'T12:00:00');
  dt.setDate(dt.getDate() + delta);
  var today = todayLocal();
  var iso = dt.toISOString().slice(0, 10);
  if (iso > today) iso = today;
  _readWindowEnd = iso;
  loadView();
}

async function _loadWfNotebookGroups() {
  try {
    var data = await api('GET', '/api/entries');
    var seen = {}, subMap = {};
    (data.entries || []).forEach(function(e) {
      if (e.group_name) {
        seen[e.group_name] = true;
        if (e.subgroup) {
          if (!subMap[e.group_name]) subMap[e.group_name] = {};
          subMap[e.group_name][e.subgroup] = true;
        }
      }
    });
    _wfNotebookGroups = Object.keys(seen).sort();
    _wfSubgroupMap = subMap;
  } catch(ex) { _wfNotebookGroups = []; _wfSubgroupMap = {}; }
}

async function renderWorkflow(el) {
  if (_workflowMode === 'read') {
    return _wfRenderReadMode(el);
  }
  var data    = await api('GET', '/api/workflow/' + _workflowDate);
  var entries = data.entries || [];
  var today   = todayLocal();
  if (_workflowDate > today && _wfActiveTab !== 'planning') _wfActiveTab = 'planning';          // a day that has not happened opens on the Planning tab
  await _loadWfNotebookGroups();
  await _wfLoadKnownProjects();

  var html = '<div class="day-nav">' +
    '<button onclick="shiftDay(-1)">&#8592; Prev</button>' +
    '<div class="day-label"><button class="wf-date-btn" onclick="_wfOpenCalendar(this, \'write\')" title="Jump to a date">' + formatDate(_workflowDate) + ' &#9662;</button></div>' +
    (_workflowDate < (window._dpMaxDate ? window._dpMaxDate() : today)
      ? '<button onclick="shiftDay(1)">Next &#8594;</button>'
      : '<button disabled style="opacity:.3">Next &#8594;</button>') +
    '<button class="btn" onclick="_wfSwitchMode(\'read\')" title="Switch to Read mode (scrolling book of past days)" style="margin-left:10px">&#128218; Read mode</button>' +
    /* Active project selector — sticky dropdown; every NEW empty block gets
       auto-tagged with the selected project. Existing blocks are unchanged. */
    '<button class="btn wf-active-project-btn" id="wf-active-project-btn" ' +
      'onclick="_wfOpenProjectPicker(this)" ' +
      'title="Auto-tag new blocks with this project. Change any time; existing blocks stay tagged as they were." ' +
      'style="margin-left:6px">' + _wfActiveProjectBtnLabel() + '</button>' +
    /* Redact mode toggle — only shown when editing a past day. On today's
       page, no track-changes and no redact concept. */
    (_wfIsPastDay()
      ? '<button class="btn wf-redact-btn" id="wf-redact-btn" ' +
          'onclick="_wfToggleRedactMode()" ' +
          'title="Track-changes is ON by default for past days: deletions become strikethrough (Word-style). Toggle redact mode to make deletions permanent instead (for IP-sensitive content that should not appear in the audit trail)." ' +
          'style="margin-left:6px">' + _wfRedactBtnLabel() + '</button>'
      : '') +
    /* Short date for the button — full date in the title attribute. Two formats
       to keep the button compact: today shows "today", any other day shows
       "6 May" style. */
    (function() {
      var todayStr = todayLocal();
      var label;
      if (_workflowDate === todayStr) {
        label = '&#9881; Process today';
      } else {
        var dt = new Date(_workflowDate + 'T00:00:00');
        var short = dt.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
        label = '&#9881; Process \u00b7 ' + short;
      }
      return '<button class="btn" id="wf-process-btn" onclick="processWorkflowDay()" ' +
        'title="Send notes for ' + esc(_workflowDate) + ' to the 3090 to format into notebook entries" ' +
        'style="margin-left:10px">' + label + '</button>';
    })() +
  '</div>';

  // ── process-day progress overlay ──────────────────────────────────────────
  html += '<div id="wf-process-status" style="display:none;margin:8px 0;padding:14px 16px;background:#e8f0e8;border:1px solid #b5ccb5;border-radius:6px">' +
    // phase steps
    '<div id="wf-ps-phases" style="display:flex;align-items:center;gap:0;margin-bottom:10px;font-size:11px;font-weight:600">' +
      '<div class="wf-phase" id="wf-ph-waking" data-label="Wake 3090" style="flex:1;text-align:center">' +
        '<div class="wf-phase-dot" style="width:10px;height:10px;border-radius:50%;border:2px solid #b5ccb5;background:#faf8f4;margin:0 auto 3px"></div>' +
        '<div style="color:#8a7f72">Wake 3090</div>' +
      '</div>' +
      '<div style="flex:0 0 auto;height:2px;width:24px;background:#d5cec0;margin-bottom:14px"></div>' +
      '<div class="wf-phase" id="wf-ph-llm" data-label="Start LLM" style="flex:1;text-align:center">' +
        '<div class="wf-phase-dot" style="width:10px;height:10px;border-radius:50%;border:2px solid #b5ccb5;background:#faf8f4;margin:0 auto 3px"></div>' +
        '<div style="color:#8a7f72">Start LLM</div>' +
      '</div>' +
      '<div style="flex:0 0 auto;height:2px;width:24px;background:#d5cec0;margin-bottom:14px"></div>' +
      '<div class="wf-phase" id="wf-ph-processing" data-label="Format entries" style="flex:1;text-align:center">' +
        '<div class="wf-phase-dot" style="width:10px;height:10px;border-radius:50%;border:2px solid #b5ccb5;background:#faf8f4;margin:0 auto 3px"></div>' +
        '<div style="color:#8a7f72">Format entries</div>' +
      '</div>' +
      '<div style="flex:0 0 auto;height:2px;width:24px;background:#d5cec0;margin-bottom:14px"></div>' +
      '<div class="wf-phase" id="wf-ph-done" data-label="Done" style="flex:1;text-align:center">' +
        '<div class="wf-phase-dot" style="width:10px;height:10px;border-radius:50%;border:2px solid #b5ccb5;background:#faf8f4;margin:0 auto 3px"></div>' +
        '<div style="color:#8a7f72">Done</div>' +
      '</div>' +
    '</div>' +
    // main progress bar
    '<div style="height:6px;background:#c8d8c8;border-radius:3px;margin-bottom:8px;overflow:hidden">' +
      '<div id="wf-ps-bar" style="height:100%;width:0%;background:linear-gradient(90deg,#5b7a5e,#7a9e7e);border-radius:3px;transition:width 0.5s ease"></div>' +
    '</div>' +
    // stage text and detail
    '<div style="display:flex;align-items:baseline;justify-content:space-between">' +
      '<div id="wf-ps-stage" style="font-size:13px;color:#4a4139"></div>' +
      '<div id="wf-ps-pct" style="font-size:12px;color:#8a7f72;font-variant-numeric:tabular-nums"></div>' +
    '</div>' +
    '<div id="wf-ps-detail" style="font-size:12px;color:#8a7f72;margin-top:4px"></div>' +
  '</div>';

  if (data.summary) html += '<div class="day-summary">' + esc(data.summary) + '</div>';

  /* ── Unified day-document layout ──────────────────────────────────────
     Left column: the editable document.
     Right column: group sidebar (tag current block, show legend, project totals).
     Bottom of left column: the document toolbar.
  */
  html += '<div class="wf-doc-layout">' +
    '<div class="wf-doc-main">' +
      '<div class="wf-doc-tabs">' +
        '<div class="wf-doc-tab' + (_wfActiveTab === 'workflow' ? ' active' : '') + '" onclick="_wfSwitchTab(\'workflow\')">Workflow</div>' +
        '<div class="wf-doc-tab' + (_wfActiveTab === 'planning' ? ' active' : '') + '" onclick="_wfSwitchTab(\'planning\')">Planning</div>' +
        '<div class="wf-doc-tab' + (_wfActiveTab === 'analysis' ? ' active' : '') + '" onclick="_wfSwitchTab(\'analysis\')">Analysis</div>' +
        '<div class="wf-doc-tab' + (_wfActiveTab === 'dna' ? ' active' : '') + '" onclick="_wfSwitchTab(\'dna\')">DNA</div>' +
      '</div>' +
      '<div id="wf-doc" data-placeholder="' + _wfDocPlaceholderFor(_wfActiveTab) + '"></div>' +
      '<div class="wf-doc-toolbar">' +
        '<button class="wf-tool-btn" onclick="_wfDocApi.cmd(\'bold\')" title="Bold"><strong>B</strong></button>' +
        '<button class="wf-tool-btn" onclick="_wfDocApi.cmd(\'italic\')" title="Italic"><em>I</em></button>' +
        '<button class="wf-tool-btn" onclick="_wfDocApi.cmd(\'underline\')" title="Underline"><u>U</u></button>' +
        '<div class="wf-tool-sep"></div>' +
        '<button class="wf-tool-btn" onclick="_wfDocApi.cmd(\'insertUnorderedList\')">&bull; List</button>' +
        '<button class="wf-tool-btn" onclick="_wfDocApi.insertTable()" title="Insert 2x2 table (or press Tab)">&#9783; Table</button>' +
        '<button class="wf-tool-btn" onclick="_wfDocApi.insertImage()">&#128247; Image</button>' +
        '<button class="wf-tool-btn" onclick="_wfDocApi.insertGel()">&#129516; Gel</button>' +
        '<button class="wf-tool-btn" onclick="_gpInsertInDoc()" title="Plan a gel: comb, ladder, expected sizes from your DNA">&#129516; Gel plan</button>' +
        '<div class="wf-tool-sep"></div>' +
        '<button class="wf-tool-btn" onclick="wfInsertTimeChip()" title="Insert current time (Ctrl+T)">&#128338; Time</button>' +
        '<div class="wf-tool-sep"></div>' +
        _wfProjectStatusPill() +
        '<div style="flex:1"></div>' +
        '<div id="wf-doc-saved" style="font-size:11px;color:#8a7f72">\u00a0</div>' +
      '</div>' +
      /* Protocol picker — visible on Workflow (run) and Planning (plan)
         tabs, hidden on Analysis. Different button per tab so the same
         DOM slot flips role. */
      '<div style="margin-top:10px;padding-top:10px;border-top:1px solid var(--border)">' +
        '<div id="wf-proto-picker-wrap">' +
          _wfProtoPickerButton(_wfActiveTab) +
        '</div>' +
      '</div>' +
    '</div>' +
    '<div class="wf-doc-side">' +
      '<div class="wf-doc-side-h">Groups in this day</div>' +
      '<div id="wf-doc-side-groups" style="min-height:60px"></div>' +
      /* Active protocol runs land here. Refreshed on render, on storage events,
         and when a run is started/completed elsewhere. Stays hidden if no runs. */
      '<div id="wf-doc-side-runs-wrap" style="display:none">' +
        '<div class="wf-doc-side-h" style="margin-top:14px">Active protocol runs</div>' +
        '<div id="wf-doc-side-runs"></div>' +
      '</div>' +
      '<div class="wf-doc-side-h" style="margin-top:14px">Untagged blocks</div>' +
      '<div id="wf-doc-side-untagged" style="font-size:12px;color:#8a7f72"></div>' +
      '<div class="wf-doc-side-help">' +
        'Click a block then <strong>Groups\u2026</strong> to tag it. ' +
        'Untagged content is included as context with every group at end-of-day processing.' +
      '</div>' +
    '</div>' +
  '</div>';

  el.innerHTML = html;
  _wfInjectDocStyles();
  setTimeout(function() {
    var docEl = document.getElementById('wf-doc');
    if (!docEl) return;
    window._wfDocApi = wfEditorAttach(docEl, {
      placeholder: docEl.getAttribute('data-placeholder'),
      minHeight: '280px',
      onChange: function() {
        _wfDocDebouncedSave();
        _wfRefreshSidebar();
      },
      onBlur: function(html) { _wfSaveDoc(html); },
    });
    docEl.addEventListener('keydown', _wfDocKeydownExtras);
    docEl.addEventListener('input', _wfDocInputAutoMark);
    docEl.addEventListener('click', _wfRefreshCurrentBlock);
    docEl.addEventListener('keyup', _wfRefreshCurrentBlock);
    /* If redact mode was toggled on before this render (e.g., user was on
       an older day, clicked Redact ON, then navigated to another past day),
       restore the visual indicator. Reset the flag if we're now on today. */
    if (!_wfIsPastDay()) _wfRedactMode = false;
    if (_wfRedactMode && _wfIsPastDay()) docEl.classList.add('wf-redact-active');
    _wfLoadDoc();
    _wfRefreshActiveRuns();
    /* Listen for cross-tab run state changes (localStorage events fire only in
       OTHER tabs, but spLaunchRunDirect inside this tab updates DOM directly
       and we re-render on every doc save anyway). */
    window.addEventListener('storage', function(e) {
      if (e.key === 'lab_proto_runs') _wfRefreshActiveRuns();
    });
  }, 50);
}

/* ── Doc layout CSS (injected once) ───────────────────────────── */
var _wfDocStylesInjected = false;
function _wfInjectDocStyles() {
  if (_wfDocStylesInjected) return;
  _wfDocStylesInjected = true;
  var s = document.createElement('style');
  s.textContent = [
    '.wf-doc-layout { display:flex; gap:14px; margin-top:8px; align-items:flex-start; }',
    '.wf-doc-main { flex:1; min-width:0; background:var(--surface,#faf8f4); border:1px solid var(--border,#d5cec0); border-radius:6px; padding:12px 14px; }',
    /* Sidebar widens automatically when there are active runs (data-has-runs attr toggled below) */
    '.wf-doc-side { width:240px; flex-shrink:0; background:var(--surface,#faf8f4); border:1px solid var(--border,#d5cec0); border-radius:6px; padding:12px; font-size:12.5px; max-height:calc(100vh - 140px); overflow-y:auto; position:sticky; top:8px; }',
    '.wf-doc-side[data-has-runs="1"] { width:380px; }',
    '.wf-doc-side[data-has-runs="2"] { width:440px; }',
    '.wf-doc-side[data-has-runs="3"] { width:500px; }',
    '.wf-doc-side-h { font-variant:small-caps; font-size:11px; letter-spacing:.08em; color:#8a7f72; font-weight:600; margin-bottom:6px; }',
    '.wf-doc-side-help { margin-top:14px; padding-top:10px; border-top:1px solid #ece7dd; font-size:11px; color:#8a7f72; line-height:1.5; }',
    /* Active-run card in sidebar */
    '.wf-run-card { background:#fff; border:1px solid #d5cec0; border-radius:5px; padding:8px 10px; margin-bottom:8px; }',
    '.wf-run-card-head { display:flex; justify-content:space-between; align-items:flex-start; gap:6px; margin-bottom:4px; }',
    '.wf-run-card-title { font-size:12.5px; font-weight:600; color:#4a4139; line-height:1.25; flex:1; min-width:0; }',
    '.wf-run-card-group { font-size:10px; color:#8a7f72; font-family:"SF Mono",Monaco,Consolas,monospace; margin-top:2px; }',
    '.wf-run-progress-bar { height:3px; background:#ece7dd; border-radius:2px; overflow:hidden; margin:6px 0 4px 0; }',
    '.wf-run-progress-fill { height:100%; background:#5b7a5e; transition:width .2s; }',
    '.wf-run-progress-text { font-size:10.5px; color:#8a7f72; }',
    /* Compact recipe table — read-only summary, no inputs */
    '.wf-run-recipe { margin-top:6px; max-height:200px; overflow:auto; border:1px solid #ece7dd; border-radius:3px; }',
    '.wf-run-recipe table { width:100%; border-collapse:collapse; font-size:11px; }',
    '.wf-run-recipe th { background:#f0ebe3; padding:3px 6px; text-align:left; font-weight:600; color:#8a7f72; border-bottom:1px solid #e0d9cd; position:sticky; top:0; }',
    '.wf-run-recipe td { padding:3px 6px; border-bottom:1px solid #f0ebe3; color:#4a4139; white-space:nowrap; }',
    '.wf-run-recipe tr:last-child td { border-bottom:none; }',
    '.wf-run-resume { background:#5b7a5e; color:#fff; border:none; padding:5px; border-radius:3px; cursor:pointer; font-size:11px; }',
    '.wf-run-resume:hover { background:#4a6b4d; }',
    '.wf-run-finish { background:#faf8f4; color:#5b7a5e; border:1px solid #5b7a5e; padding:5px; border-radius:3px; cursor:pointer; font-size:11px; }',
    '.wf-run-finish:hover { background:#e8f0e8; }',
    '.wf-doc-toolbar { display:flex; gap:4px; align-items:center; flex-wrap:wrap; padding:6px 0 4px 0; margin-top:4px; border-top:1px solid #ece7dd; }',
    '.wf-tool-btn-primary { background:#5b7a5e !important; color:#fff !important; border-color:#5b7a5e !important; }',
    // Project status pill — sits in the toolbar; two-part control (label + ×).
    // Muted/greyed when no project set, solid green when one is active.
    '.wf-project-pill { display:inline-flex; align-items:stretch; border:1px solid #d5cec0; border-radius:6px; overflow:hidden; background:#faf8f4; }',
    '.wf-project-pill-label { background:transparent; border:none; padding:5px 10px; font-size:12px; color:#8a7f72; cursor:pointer; font-family:inherit; line-height:1.4; }',
    '.wf-project-pill-label:hover { background:#f0ebe0; color:#4a4139; }',
    '.wf-project-pill-x { background:transparent; border:none; border-left:1px solid #d5cec0; padding:0 8px; color:#8a7f72; cursor:pointer; font-size:15px; line-height:1; font-family:inherit; }',
    '.wf-project-pill-x:hover { background:#faf0ee; color:#c25a4a; }',
    '.wf-project-pill-on { border-color:#5b7a5e; background:#5b7a5e; }',
    '.wf-project-pill-on .wf-project-pill-label { color:#fff; font-weight:500; }',
    '.wf-project-pill-on .wf-project-pill-label:hover { background:rgba(255,255,255,0.12); color:#fff; }',
    '.wf-project-pill-on .wf-project-pill-x { border-left-color:rgba(255,255,255,0.28); color:rgba(255,255,255,0.85); }',
    '.wf-project-pill-on .wf-project-pill-x:hover { background:rgba(255,255,255,0.18); color:#fff; }',
    // Stretch the editor down the viewport so there's plenty of room to
    // write without the box feeling cramped on empty days. Viewport-
    // relative so it scales with window size; 260px reserves space for
    // header, tabs, and toolbar. Content beyond this scrolls naturally.
    '#wf-doc { min-height: calc(100vh - 260px); }',
    '#wf-doc .wf-block, #wf-doc p[data-groups], #wf-doc table[data-groups], #wf-doc ul[data-groups], #wf-doc ol[data-groups] { padding-left:8px; border-left:3px solid transparent; transition:border-color .15s; }',
    '#wf-doc [data-groups] { border-left-color: var(--wf-tag-primary, #7a9e7e); background: var(--wf-tag-tint, rgba(122,158,126,0.04)); position:relative; margin-top:14px; }',
    '#wf-doc .wf-task-done { border-left-color:#b89a3a; background:rgba(184,154,58,0.06); }',
    '#wf-doc .wf-protocol { border-left-color:#5b7aa0; background:rgba(91,122,160,0.06); }',
    /* Project-tag pill — floats just above the top-right edge of each tagged block.
       Pure CSS via ::after so it doesn't live in the DOM (contenteditable-safe,
       doesn't get copied out when the user selects and copies block text).
       Colours pulled from CSS custom properties set by _wfInjectProjectColorCss,
       with green fallback for untagged / unknown projects. */
    '#wf-doc [data-groups]::after { content: attr(data-groups); position:absolute; top:-9px; right:6px; font-family:"SF Mono",Monaco,Consolas,monospace; font-size:10px; line-height:1; color: var(--wf-tag-pill-fg, #3a5a3d); background: var(--wf-tag-pill-bg, #e8f0e8); border:1px solid var(--wf-tag-pill-border, #7a9e7e); padding:2px 8px 3px 8px; border-radius:9px; pointer-events:none; z-index:1; max-width:220px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }',
    '#wf-doc .wf-current-block { box-shadow: -3px 0 0 0 #5b7a5e inset; }',
    '.wf-time { display:inline-block; font-family:"SF Mono",Monaco,Consolas,monospace; font-size:.8em; padding:1px 6px; background:#f0ebe3; border-radius:3px; color:#8a7f72; user-select:none; margin-right:4px; }',
    /* Gutter timestamps: block-level data-ts renders as a monospaced
       time in a left gutter via ::before. Legacy inline .wf-time chips
       coexist — old docs keep their inline chips, new blocks get gutter. */
    '#wf-doc { padding-left: 60px; }',
    '#wf-doc [data-ts] { position: relative; }',
    '#wf-doc [data-ts]::before { content: attr(data-ts); position: absolute; left: -60px; top: 2px; width: 50px; text-align: right; color: #a89e91; font-family: "SF Mono",Monaco,Consolas,monospace; font-size: 11px; padding-right: 6px; pointer-events: none; user-select: none; }',
    /* Read-mode also inherits the gutter so timestamps stay visible when
       viewing past days without an editor. */
    '.wf-read-day-body { padding-left: 60px; }',
    '.wf-read-day-body [data-ts] { position: relative; }',
    '.wf-read-day-body [data-ts]::before { content: attr(data-ts); position: absolute; left: -60px; top: 2px; width: 50px; text-align: right; color: #a89e91; font-family: "SF Mono",Monaco,Consolas,monospace; font-size: 11px; padding-right: 6px; pointer-events: none; user-select: none; }',
    /* Narrow screens: hide the gutter, drop the padding so content
       still reads. Stamps stay in the DOM (attribute unchanged) and
       reappear when the viewport widens. */
    '@media (max-width: 640px) { #wf-doc { padding-left: 0; } #wf-doc [data-ts]::before { display: none; } .wf-read-day-body { padding-left: 0; } .wf-read-day-body [data-ts]::before { display: none; } }',
    '.wf-group-chip { display:inline-block; padding:2px 8px; background:#e8f0e8; color:#3a5a3d; border:1px solid #b5ccb5; border-radius:10px; font-size:11px; margin:2px 3px 2px 0; cursor:pointer; }',
    '.wf-group-chip.active { background:#5b7a5e; color:#fff; border-color:#5b7a5e; }',
    '.wf-tag-modal { position:fixed; inset:0; z-index:1100; background:rgba(60,52,42,.35); display:flex; align-items:center; justify-content:center; }',
    '.wf-tag-modal-inner { background:#faf8f4; border:1px solid #d5cec0; border-radius:8px; width:420px; max-width:92vw; padding:14px 16px; }',

    /* ── Date button (opens calendar picker) ─────────────────────────────── */
    '.wf-date-btn { background:transparent; border:1px solid transparent; padding:2px 8px; border-radius:4px; font:inherit; color:inherit; cursor:pointer; }',
    '.wf-date-btn:hover { background:#f0ebe3; border-color:#d5cec0; }',

    /* ── Active project selector button + popover ────────────────────────── */
    '.wf-active-project-btn { background:#e8f0e8; border:1px solid #b5ccb5; color:#4a4139; }',
    '.wf-active-project-btn:hover { background:#d8e5d8; }',
    /* ── Redact-mode button (only on past days) ──────────────────────────── */
    '.wf-redact-btn { background:#f5f0e8; border:1px solid #d5c8b0; color:#4a4139; }',
    '.wf-redact-btn:hover { background:#efe8d8; }',
    /* Editor gets a red-tinged border when redact mode is active, so the user
       can\'t forget they\'re about to make permanent deletions. */
    '#wf-doc.wf-redact-active { border:2px solid #c0392b; background:rgba(192,57,43,0.02); }',
    '#wf-doc.wf-redact-active::before { content: "REDACT MODE \u2014 deletions are permanent"; position:sticky; top:0; display:block; background:#c0392b; color:#fff; padding:2px 8px; font-size:11px; font-family:"SF Mono",Monaco,Consolas,monospace; letter-spacing:.05em; text-align:center; z-index:10; margin:-8px -8px 8px -8px; }',
    /* Track-changes strikethrough in the editor. Uses a slightly muted colour
       to match the print CSS + read-mode rendering. */
    '#wf-doc del, #wf-doc s { color:#8a7f72; text-decoration:line-through; text-decoration-thickness:1px; }',
    '.wf-read-day-body del, .wf-read-day-body s { color:#8a7f72; text-decoration:line-through; text-decoration-thickness:1px; }',
    '.wf-proj-pop { background:#faf8f4; border:1px solid #d5cec0; border-radius:6px; padding:8px 0 6px 0; box-shadow:0 4px 18px rgba(60,52,42,.15); width:280px; max-height:400px; overflow-y:auto; font-size:13px; }',
    '.wf-proj-head { padding:2px 12px 8px 12px; font-size:11px; color:#8a7f72; font-variant:small-caps; letter-spacing:.05em; border-bottom:1px solid #ece7dd; }',
    '.wf-proj-list { padding:4px 0; }',
    '.wf-proj-item { display:flex; align-items:center; gap:8px; padding:5px 12px; cursor:pointer; }',
    '.wf-proj-item:hover { background:#f0ebe3; }',
    '.wf-proj-selected { background:#d8e5d8; }',
    '.wf-proj-selected:hover { background:#c8d8c8; }',
    '.wf-proj-swatch { display:inline-block; width:10px; height:10px; border-radius:50%; border:1px solid rgba(0,0,0,0.15); flex-shrink:0; }',
    /* Interactive colour swatch: <label> is the visible circle; the invisible
       <input type="color"> inside it captures the click and opens the native
       picker. Matches static swatch dimensions but adds cursor + hover-ring. */
    '.wf-proj-swatch-wrap { display:inline-block; width:12px; height:12px; border-radius:50%; border:1px solid rgba(0,0,0,0.15); flex-shrink:0; cursor:pointer; position:relative; transition:box-shadow .1s; }',
    '.wf-proj-swatch-wrap:hover { box-shadow: 0 0 0 2px rgba(122,158,126,0.35); }',
    '.wf-proj-swatch-input { position:absolute; inset:0; opacity:0; width:100%; height:100%; cursor:pointer; padding:0; border:none; }',
    '.wf-proj-name { color:#4a4139; flex:1; }',
    '.wf-proj-count { font-size:11px; color:#8a7f72; }',
    '.wf-proj-new { display:flex; gap:4px; padding:8px 12px 4px 12px; border-top:1px solid #ece7dd; margin-top:4px; }',
    '.wf-proj-new input { flex:1; padding:4px 8px; border:1px solid #d5cec0; border-radius:3px; font-family:inherit; font-size:12px; }',

    /* ── Calendar picker popover ─────────────────────────────────────────── */
    '.wf-cal-pop { background:#faf8f4; border:1px solid #d5cec0; border-radius:6px; padding:10px 12px; box-shadow:0 4px 18px rgba(60,52,42,.15); font-size:12.5px; width:260px; }',
    '.wf-cal-head { display:flex; align-items:center; justify-content:space-between; margin-bottom:8px; }',
    '.wf-cal-title { font-weight:600; color:#4a4139; }',
    '.wf-cal-nav { background:transparent; border:none; padding:2px 8px; cursor:pointer; color:#5b7a5e; font-size:14px; border-radius:3px; }',
    '.wf-cal-nav:hover { background:#e8f0e8; }',
    '.wf-cal-dow { display:grid; grid-template-columns:repeat(7,1fr); gap:2px; margin-bottom:4px; font-size:10px; color:#8a7f72; text-align:center; font-variant:small-caps; }',
    '.wf-cal-grid { display:grid; grid-template-columns:repeat(7,1fr); gap:2px; }',
    '.wf-cal-day, .wf-cal-blank { aspect-ratio:1; display:flex; align-items:center; justify-content:center; font-size:12px; border-radius:3px; position:relative; }',
    '.wf-cal-day { cursor:pointer; color:#4a4139; }',
    '.wf-cal-day:hover { background:#e8f0e8; }',
    '.wf-cal-today { border:1px solid #5b7a5e; font-weight:600; }',
    '.wf-cal-selected { background:#5b7a5e; color:#fff; }',
    '.wf-cal-selected:hover { background:#4a6b4d; }',
    '.wf-cal-populated::after { content:""; position:absolute; bottom:3px; left:50%; transform:translateX(-50%); width:4px; height:4px; border-radius:50%; background:#b89a3a; }',
    '.wf-cal-selected.wf-cal-populated::after { background:#faf8f4; }',
    '.wf-cal-future { color:#c0b8a8; cursor:default; }',
    '.wf-cal-future:hover { background:transparent; }',
    '.wf-cal-legend { margin-top:8px; padding-top:8px; border-top:1px solid #ece7dd; font-size:10px; color:#8a7f72; display:flex; align-items:center; gap:2px; flex-wrap:wrap; }',
    '.wf-cal-dot { display:inline-block; width:4px; height:4px; border-radius:50%; background:#b89a3a; margin-right:2px; }',
    '.wf-cal-today-mark { display:inline-block; width:10px; height:10px; border:1px solid #5b7a5e; border-radius:2px; margin-right:2px; vertical-align:middle; }',

    /* ── Read mode (scrolling book of past days) ─────────────────────────── */
    '.wf-read-nav { align-items:center; }',
    /* Three-tab bar — same look in write and read modes. Sits above the
       editor / read-book. Underline on active tab, subtle hover. */
    '.wf-doc-tabs { display:flex; gap:0; border-bottom:1px solid #d5cec0; margin-bottom:12px; }',
    '.wf-doc-tab { padding:8px 18px; cursor:pointer; color:#8a7f72; border-bottom:2px solid transparent; font-size:13px; font-weight:600; user-select:none; transition:color .12s, border-color .12s; }',
    '.wf-doc-tab:hover { color:#4a4139; }',
    '.wf-doc-tab.active { color:#4a4139; border-bottom-color:#5b7a5e; }',
    '.wf-read-tabs { margin-top:8px; }',
    /* Planned-protocol block — inserted by wf_plan.js into the Planning
       tab editor. Renders as a card so it stands out from surrounding
       prose. Non-editable (contenteditable=false) inside; user can still
       delete the whole block from outside. */
    '.wf-plan-block { border:1px solid #d5cec0; border-left:4px solid #5b7aa0; background:#f4f2ec; border-radius:5px; padding:10px 14px; margin:10px 0; }',
    '.wf-plan-head { display:flex; align-items:center; gap:8px; margin-bottom:8px; font-size:13px; color:#4a4139; }',
    '.wf-plan-head strong { color:#4a4139; }',
    '.wf-plan-meta { width:100%; border-collapse:collapse; font-size:13px; margin:0; }',
    '.wf-plan-meta th { text-align:left; font-weight:600; color:#8a7f72; padding:3px 12px 3px 0; width:35%; white-space:nowrap; vertical-align:top; border:none; background:transparent; }',
    '.wf-plan-meta td { padding:3px 0; color:#4a4139; border:none; }',
    '.wf-plan-tbl { border-collapse:collapse; font-size:12px; margin:4px 0 0 0; width:auto; }',
    '.wf-plan-tbl th, .wf-plan-tbl td { border:1px solid #d5cec0; padding:3px 8px; text-align:left; color:#4a4139; background:#faf8f4; }',
    '.wf-plan-tbl th { background:#e8e2d8; font-weight:600; color:#8a7f72; font-size:11px; }',
    '.wf-read-book { max-width:820px; margin:12px auto; }',
    '.wf-read-day { background:var(--surface,#faf8f4); border:1px solid var(--border,#d5cec0); border-radius:6px; padding:14px 18px; margin-bottom:16px; }',
    '.wf-read-day-h { display:flex; align-items:baseline; gap:10px; margin-bottom:10px; padding-bottom:8px; border-bottom:1px solid #ece7dd; }',
    '.wf-read-day-h h2 { margin:0; font-size:15px; color:#4a4139; font-weight:600; }',
    '.wf-read-day-iso { font-family:"SF Mono",Monaco,Consolas,monospace; font-size:11px; color:#8a7f72; }',
    '.wf-read-src-tag { font-size:9.5px; color:#8a7f72; background:#f0ebe3; padding:1px 6px; border-radius:2px; font-variant:small-caps; letter-spacing:.05em; margin-left:auto; }',
    '.wf-read-day-body { font-size:13.5px; line-height:1.55; color:#4a4139; }',
    '.wf-read-day-body img { max-width:100%; height:auto; border-radius:3px; }',
    /* Gel embed — kept in sync with the copy in wf_editor.js's
       _wfInjectStyles. Duplicated here because that function only runs
       when an editor attaches; read-mode workflow pages (viewing past
       days without editing) never hit it, so without this the gel
       image would inherit the broad `.wf-read-day-body img` rule above
       and render OK on width but with none of the card framing / caption
       styling / cursor affordance. The scoped `.wf-read-day-body a.wf-gel-link img`
       selector below beats that rule (0,2,1 vs 0,1,1) so we control
       max-height explicitly. */
    'a.wf-gel-link { display:block; padding:8px; margin:10px 0; background:#f0ebe3; border:1px solid #d5cec0; border-radius:6px; color:#5b7a5e; text-decoration:none; cursor:pointer; max-width:100%; box-sizing:border-box; }',
    'a.wf-gel-link:hover { background:#e8e2d6; }',
    'a.wf-gel-link .wf-gel-thumb, .wf-read-day-body a.wf-gel-link img { display:block; width:auto; height:auto; max-width:100%; max-height:520px; margin:0 auto; border-radius:4px; background:#faf8f4; }',
    'a.wf-gel-link span { display:block; font-size:12px; color:#8a7f72; margin-top:6px; text-align:center; font-family:inherit; }',
    '.wf-read-day-body table { border-collapse:collapse; margin:6px 0; }',
    '.wf-read-day-body td, .wf-read-day-body th { border:1px solid #d5cec0; padding:3px 8px; }',
    /* Reuse the same block coloring rules from the editor for consistency */
    '.wf-read-day-body [data-groups] { padding-left:8px; border-left:3px solid var(--wf-tag-primary, #7a9e7e); background: var(--wf-tag-tint, rgba(122,158,126,0.04)); position:relative; margin-top:14px; }',
    '.wf-read-day-body .wf-task-done { border-left:3px solid #b89a3a; background:rgba(184,154,58,0.06); padding-left:8px; }',
    '.wf-read-day-body .wf-protocol { border-left:3px solid #5b7aa0; background:rgba(91,122,160,0.06); padding-left:8px; }',
    /* Project pill in Read mode / Notebook — identical to Workflow view so
       what you see in editing is what you see in review + PDF. */
    '.wf-read-day-body [data-groups]::after { content: attr(data-groups); position:absolute; top:-9px; right:6px; font-family:"SF Mono",Monaco,Consolas,monospace; font-size:10px; line-height:1; color: var(--wf-tag-pill-fg, #3a5a3d); background: var(--wf-tag-pill-bg, #e8f0e8); border:1px solid var(--wf-tag-pill-border, #7a9e7e); padding:2px 8px 3px 8px; border-radius:9px; pointer-events:none; z-index:1; max-width:220px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }',

    /* ── Print styles ─────────────────────────────────────────────────────
       When Read mode is printed (or window.print() invoked from anywhere),
       hide chrome and put each day on its own page. Applies globally — a
       Write mode print won\'t look great but that\'s not the intended flow. */
    '@media print {',
    '  body { background:#fff !important; }',
    '  .day-nav, .wf-read-nav, #wf-read-status, .wf-doc-toolbar, .wf-doc-side, .btn, button { display:none !important; }',
    '  .wf-read-book { max-width:none; margin:0; }',
    '  .wf-read-day { border:none; padding:0; margin:0 0 20mm 0; page-break-after:always; box-shadow:none; }',
    '  .wf-read-day:last-child { page-break-after:auto; }',
    '  .wf-read-day-h { border-bottom:1px solid #999; }',
    '  .wf-read-day-body img { max-width:100% !important; page-break-inside:avoid; }',
    '  .wf-read-day-body table { page-break-inside:avoid; }',
    '  .wf-read-src-tag { display:none !important; }',
    '  .wf-cal-pop { display:none !important; }',
    '}',
  ].join('\n');
  document.head.appendChild(s);
}

/* ── Document load / save ─────────────────────────────────────────────── */

var _wfDocSaveTimer = null;
var _wfCurrentBlock = null;

/* ── Three-tab day document ──────────────────────────────────────────────
   The single-editor pane hosts one of three tabs at a time: 'workflow'
   (protocol run notes, the original content column), 'planning' (things
   to run today, populated via "+ Plan a protocol"), and 'analysis'
   (results write-up). Backend stores each in its own column on
   day_documents. Client keeps all three cached in _wfTabContent to
   avoid re-fetching on tab switch; force-saves the active tab before
   swapping. Tab choice is NOT persisted across page loads — always
   defaults to 'workflow'.                                              */
var _wfActiveTab = 'workflow';
(function () { if (!document.getElementById('wf-dna-tab-style')) { var st = document.createElement('style'); st.id = 'wf-dna-tab-style'; st.textContent = '@media (max-width:380px){.wf-doc-tab{padding-left:6px !important;padding-right:6px !important;font-size:12px !important}}'; document.head.appendChild(st); } })();   /* four tabs must fit a small phone */
var _wfTabContent = { workflow: '', planning: '', analysis: '', dna: '' };
var _wfTabsForRead = 'workflow';   // Read-mode's independent tab state
async function _wfLoadDoc() {
  try {
    var data = await api('GET', '/api/workflow/' + _workflowDate + '/document');
    // Cache all three tabs so switching is instant.
    _wfTabContent = {
      workflow: data.content || '',
      planning: data.planning_content || '',
      analysis: data.analysis_content || '',
      dna: data.dna_content || ''
    };
    if (window._wfDocApi) {
      window._wfDocApi.setHtml(_wfTabContent[_wfActiveTab] || '');
      _wfMarkLoadedBlocks();
      _wfRefreshSidebar();
    }
  } catch(e) {}
}

/* Marker WeakSet — blocks present at doc-load time (from server-fetch
   or tab-switch) are considered "old" and should never get a timestamp
   stamped retroactively. Blocks created during the session (by Enter,
   paste, drag-drop, whatever) are NOT in this set and are stamp-
   eligible on their first input.

   WeakSet so entries auto-clear when blocks are removed from the DOM —
   no manual bookkeeping needed. */
var _wfLoadedBlocks = new WeakSet();

function _wfMarkLoadedBlocks() {
  var docEl = document.getElementById('wf-doc');
  if (!docEl) return;
  /* Only direct children — nested elements aren't blocks in the
     block-walker sense and don't get stamps themselves. */
  for (var i = 0; i < docEl.children.length; i++) {
    _wfLoadedBlocks.add(docEl.children[i]);
  }
}

// Tab bar per-tab UX: swap the visible editor content, force-save the
// current tab first so nothing is lost. Called on click of a tab pill.
async function _wfSwitchTab(nextTab) {
  if (nextTab === _wfActiveTab) return;
  if (!(nextTab in _wfTabContent)) return;
  /* If leaving Planning, force-flush any pending daily-plan sync
     before the tab swap. Otherwise a partial []-line typed just
     before switching would sit un-synced until the user came back. */
  if (_wfActiveTab === 'planning') _wfFlushDailyPlanSync();
  // Save current tab first (await) — the editor is a single instance
  // we're about to overwrite. Cached copy stays in sync.
  if (window._wfDocApi) {
    var html = window._wfDocApi.getHtml();
    _wfTabContent[_wfActiveTab] = html;
    // Fire-and-forget; if network is slow we don't want to block the tap.
    _wfSaveDoc(html, _wfActiveTab).catch(function(){});
  }
  _wfActiveTab = nextTab;
  var docEl = document.getElementById('wf-doc');
  if (docEl) docEl.setAttribute('data-placeholder', _wfDocPlaceholderFor(nextTab));
  if (window._wfDocApi) {
    window._wfDocApi.setHtml(_wfTabContent[nextTab] || '');
    _wfMarkLoadedBlocks();
  }
  // Re-render just the tab pills (highlight moves) and the protocol
  // picker button (Run vs Plan vs hidden). Cheap; no full renderWorkflow.
  document.querySelectorAll('.wf-doc-tab').forEach(function(el, i) {
    var name = ['workflow','planning','analysis','dna'][i];
    el.classList.toggle('active', name === nextTab);
  });
  var pickerWrap = document.getElementById('wf-proto-picker-wrap');
  if (pickerWrap) pickerWrap.innerHTML = _wfProtoPickerButton(nextTab);
  _wfRefreshSidebar();
}
window._wfSwitchTab = _wfSwitchTab;

function _wfProtoPickerButton(tab) {
  if (tab === 'workflow') {
    return '<button class="btn" style="color:#5b7a5e;font-size:12px" onclick="wfShowProtoPicker()">&#9654; Run a protocol</button>';
  }
  if (tab === 'planning') {
    return '<button class="btn" style="color:#5b7aa0;font-size:12px" onclick="wfShowPlanPicker()">&#128203; Plan a protocol</button>';
  }
  return '';   // Analysis tab has no protocol affordance
}

function _wfDocPlaceholderFor(tab) {
  if (tab === 'planning') {
    return 'What are you planning to do? Type "[]" at the start of a line to send it to Today\u2019s plan in Reminders (unfinished items roll over to tomorrow). Use "Plan a protocol" to insert a filled-in metadata block.';
  }
  if (tab === 'dna') {
    return 'A log of the DNA you save from the Cloning page: what was made, what happened and where it went. It is kept here, away from your lab notes, and you can edit or delete entries like any note.';
  }
  if (tab === 'analysis') {
    return 'Notes on results — attach gels, images, and text. Same tools as Workflow.';
  }
  return 'Start typing your day\u2019s notes \u2014 a timestamp will appear on every new line. Tab inserts a table. Paste / drop / + Image for images. Select a block + use the Groups menu to tag it.';
}
function _wfDocDebouncedSave() {
  if (_wfDocSaveTimer) clearTimeout(_wfDocSaveTimer);
  /* Delay comes from user settings (auto_save_delay_ms); fall back to 1500ms
     if settings aren't loaded yet for any reason. */
  var delay = (S.settings && S.settings.auto_save_delay_ms) || 1500;
  _wfDocSaveTimer = setTimeout(function() {
    if (window._wfDocApi) _wfSaveDoc(window._wfDocApi.getHtml());
  }, delay);
}
async function _wfSaveDoc(html, tabOverride) {
  if (!window._wfDocApi) return;
  // tabOverride lets _wfSwitchTab save the OUTGOING tab even after it's
  // flipped _wfActiveTab. Everything else uses the current active tab.
  var tab = tabOverride || _wfActiveTab;
  var saveEl = document.getElementById('wf-doc-saved');
  if (saveEl) saveEl.textContent = 'Saving\u2026';
  try {
    var resp = await fetch('/api/workflow/' + _workflowDate + '/document', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: html, tab: tab }),
    });
    if (!resp.ok) throw new Error(resp.statusText);
    // Refresh cache with what we just saved so a subsequent tab-swap
    // doesn't overwrite fresh content with a stale copy.
    _wfTabContent[tab] = html;
    if (tab === _wfActiveTab) window._wfDocApi.markClean();
    if (saveEl) saveEl.textContent = 'Saved \u00b7 ' + new Date().toLocaleTimeString();

    /* Daily-plan sync: when the tab being saved is Planning, defer the
       actual sync to a separate longer-inactivity timer. Regular saves
       fire every ~1.5s while typing, which meant sync was running
       mid-word and either creating dupes (before the growth fix) or
       needing complex growth-detection heuristics. Deferring by 10s of
       inactivity means the user has finished typing before we snapshot
       what to sync. See _wfSyncDailyPlan. Only runs for today's date. */
    if (tab === 'planning' && _workflowDate === todayLocal()) {
      _wfScheduleDailyPlanSync();
    }
  } catch(e) {
    if (saveEl) saveEl.textContent = 'Save failed';
  }
}

/* Debounce daily-plan sync — 10s of typing inactivity before we snapshot
   the []-lines and diff against DB. Successive saves reset the timer.
   Firing on tab switch away from Planning also flushes it (see caller
   in _wfSwitchTab). */
var _wfDailyPlanSyncTimer = null;
function _wfScheduleDailyPlanSync() {
  if (_wfDailyPlanSyncTimer) clearTimeout(_wfDailyPlanSyncTimer);
  _wfDailyPlanSyncTimer = setTimeout(function() {
    _wfDailyPlanSyncTimer = null;
    _wfSyncDailyPlan();
  }, 10000);
}

/* Force-flush any pending daily-plan sync. Used when switching AWAY from
   Planning, closing the doc, or navigating away — we want the sync to
   run before those transitions rather than getting lost. */
function _wfFlushDailyPlanSync() {
  if (_wfDailyPlanSyncTimer) {
    clearTimeout(_wfDailyPlanSyncTimer);
    _wfDailyPlanSyncTimer = null;
    _wfSyncDailyPlan();
  }
}

/* Scan the Planning-tab editor for all `[]`-prefixed lines and create
   daily-plan items for any that don't already exist. Diff-based against
   the DB (dedup by text) instead of the older per-block data-plan-id
   marker — that broke as soon as the editor put multiple lines in one
   paragraph (separated by <br>), because the block-level marker meant
   only the first line ever synced.

   Uses innerText (not textContent) so <br>-separated lines within one
   <p> parse correctly. Skips wf-plan-block cards (rendered protocols).

   Trade-offs vs the old model:
   - Editing the text of an already-synced item will create a duplicate
     under the new text (old one persists in the reminders view).
   - Removing an item from Planning does NOT remove it from reminders
     (soft, add-only sync — same as before, matches the "commit to the
     plan" intent).
   Both trade-offs match the previous documented behaviour. */
async function _wfSyncDailyPlan() {
  if (_wfActiveTab !== 'planning') return;
  var docEl = document.getElementById('wf-doc');
  if (!docEl) return;

  var extracted = _wfExtractPlanningTasks(docEl);
  if (!extracted.length) return;

  var today = (typeof _workflowDate === 'string' && _workflowDate) ? _workflowDate : todayLocal();      // the day whose Planning tab this is (it was always today, so a coming day could not be planned)
  var existing;
  try {
    var res = await api('GET', '/api/daily-plan?date=' + encodeURIComponent(today));
    existing = (res && res.items) || [];
  } catch(e) { return; }

  var todaysSource = 'planning:' + today;
  /* Only touch items we sourced from THIS DAY's planning. Rollovers from
     earlier dates or manually-added items must stay untouched. */
  var mineFromToday = existing.filter(function(it) { return it.source === todaysSource; });

  /* Build a set of extracted texts for quick existence checks. */
  var extractedSet = {};
  for (var e = 0; e < extracted.length; e++) extractedSet[extracted[e]] = true;

  /* Track which existing items have been "claimed" by an extracted line
     (either exact match or growth). Claimed items get updated in place
     instead of leaving a stale short version behind. */
  var claimed = {};

  /* Pass 1 — exact matches. If a line already has an exact reminder,
     mark it claimed so a "See if" doesn't accidentally get promoted
     into "See if ERCK" when both texts exist verbatim in Planning. */
  for (var i = 0; i < mineFromToday.length; i++) {
    if (extractedSet[mineFromToday[i].text]) claimed[mineFromToday[i].id] = true;
  }

  /* Pass 2 — for each extracted line that DIDN'T match exactly, look
     for an existing item whose text is a PROPER PREFIX of the line.
     If found (and not already claimed, and its text isn't itself in
     the extracted set — otherwise Pass 1 would have claimed it),
     that's a growth event: UPDATE the item to the new longer text.

     Prefer the LONGEST matching prefix — user typed "See if ERCK"
     after "See if"; the existing "See if" should promote all the
     way, not chain through intermediate items. */
  var toCreate = [];
  var toUpdate = [];   /* [{id, text}] */
  var seenGrowthTargets = {};

  for (var j = 0; j < extracted.length; j++) {
    var line = extracted[j];
    /* Exact match — Pass 1 already marked its claim. Nothing to do. */
    var exactId = _wfFindExisting(line, mineFromToday);
    if (exactId != null && claimed[exactId]) continue;
    /* Find the longest-prefix existing item that isn't already claimed
       or itself an extracted text (which means it should stay put).

       We accept ANY strict prefix — no whitespace-boundary requirement.
       The earlier version required a whitespace char right after the
       prefix so "Test" wouldn't promote into "Testify"; but that meant
       typing letter-by-letter across a word boundary (e.g. "See if E"
       → "See if ER") triggered CREATE instead of UPDATE, producing a
       cascade of duplicate items for every save mid-word. In practice
       user tasks are phrases; substring-prefix collisions between
       genuinely different tasks are rare, whereas mid-typing dupes are
       the observed pain. */
    var best = null;
    for (var k = 0; k < mineFromToday.length; k++) {
      var it = mineFromToday[k];
      if (claimed[it.id]) continue;
      if (extractedSet[it.text]) continue;      /* it stays as its own item */
      if (seenGrowthTargets[it.id]) continue;   /* already promoted this pass */
      if (line.length > it.text.length &&
          line.substr(0, it.text.length) === it.text) {
        if (!best || it.text.length > best.text.length) best = it;
      }
    }
    if (best) {
      toUpdate.push({ id: best.id, text: line });
      claimed[best.id] = true;
      seenGrowthTargets[best.id] = true;
      continue;
    }
    /* Pass 3 — skip creation if this line is itself a strict prefix of
       some existing item. Means the user shortened a line; fork model
       says don't remove/shorten, so don't create a new "short" version
       either. Same no-boundary rule as growth check. */
    var isShortenOfExisting = false;
    for (var m = 0; m < mineFromToday.length; m++) {
      var it2 = mineFromToday[m];
      if (it2.text.length > line.length &&
          it2.text.substr(0, line.length) === line) {
        isShortenOfExisting = true; break;
      }
    }
    if (isShortenOfExisting) continue;

    toCreate.push(line);
  }

  /* Apply updates first, then creates. Order doesn't matter for
     correctness but this keeps the DB in a consistent state through
     the batch. */
  for (var u = 0; u < toUpdate.length; u++) {
    try {
      await api('PUT', '/api/reminders/' + toUpdate[u].id, { text: toUpdate[u].text });
    } catch (err) { /* skip, next save retries */ }
  }
  for (var c = 0; c < toCreate.length; c++) {
    try {
      await api('POST', '/api/daily-plan', {
        text: toCreate[c],
        plan_date: today,
        source: todaysSource,
      });
    } catch (err) { /* skip */ }
  }
}

/* Tiny helpers for the sync. */
function _wfFindExisting(text, list) {
  for (var i = 0; i < list.length; i++) if (list[i].text === text) return list[i].id;
  return null;
}

/* Extract all `[]`-marked task texts from the Planning-tab editor.
   Handles both editor styles:
     - one <p> per line (textContent works)
     - one <p> with <br>-separated lines (needs innerText or DOM walk)
   Also handles the "-" or "*" bullet prefix (`- []`, `* []`).
   Skips wf-plan-block cards and their descendants (rendered protocols
   have their own metadata schema and shouldn't be captured as tasks). */
function _wfExtractPlanningTasks(docEl) {
  var results = [];
  /* Get every leaf-ish block (nothing that contains another block).
     If a block has a child block, its content is covered by the child
     — process the child instead to avoid double-counting. */
  var blocks = docEl.querySelectorAll('p, div, li, h3, h4, blockquote');
  for (var i = 0; i < blocks.length; i++) {
    var b = blocks[i];
    /* Skip container-only blocks — they have block descendants */
    if (b.querySelector('p, div, li, h3, h4, blockquote')) continue;
    /* Skip plan-block cards (protocol renders) */
    if (b.classList && b.classList.contains('wf-plan-block')) continue;
    var anc = b.parentNode;
    var skip = false;
    while (anc && anc.id !== 'wf-doc') {
      if (anc.classList && anc.classList.contains('wf-plan-block')) { skip = true; break; }
      anc = anc.parentNode;
    }
    if (skip) continue;

    /* innerText renders <br> as a newline. It triggers layout but the
       Planning tab is small enough that a full sweep is trivial. */
    var raw = b.innerText || b.textContent || '';
    /* Strip any leading time-chip text (chips are contenteditable=false
       and their content shows up in innerText). */
    var chip = b.querySelector('.wf-time');
    if (chip) raw = raw.replace(chip.textContent || '', '');
    var lines = raw.split(/\r?\n/);
    for (var li = 0; li < lines.length; li++) {
      var text = lines[li].trim();
      /* Accept:  "[]task"  " []task"  "-[]task"  "- []task"  "* []task" */
      var m = /^(?:[-*]\s*)?\[\s*\]\s*(.+)$/.exec(text);
      if (!m) continue;
      var itemText = m[1].trim();
      if (itemText) results.push(itemText);
    }
  }
  /* Dedupe within this batch too — user might have accidentally
     duplicated a line while typing. */
  var seen = {};
  return results.filter(function(t) {
    if (seen[t]) return false;
    seen[t] = true;
    return true;
  });
}

/* Time chip — inserts current HH:MM as a non-editable chip */
/* Time chip — inserts current HH:MM as a non-editable chip. Called both
   from the toolbar button (no args) and from the Ctrl+T keydown handler
   ({manual: true}). Manual insert bypasses the idle-threshold check
   (auto-insert enforces it separately in _wfDocKeydownExtras Enter path).
   Always fires the time_events log for immediate hours-copy visibility. */
/* Return the wall-clock timestamp (ms since epoch) of the most-recent
   time marker in the current doc, using today's date. Scans both:
     - inline .wf-time chips (legacy — kept in old docs, still authoritative)
     - block-level [data-ts] attributes (new gutter stamps)
   Returns 0 if the doc has neither — the caller treats 0 as "no last
   stamp, first stamp always allowed". */
function _wfLastChipTime() {
  var docEl = document.getElementById('wf-doc');
  if (!docEl) return 0;
  var maxMs = 0;
  var todayBase = new Date();
  todayBase.setHours(0, 0, 0, 0);
  var base = todayBase.getTime();
  function consumeTimeText(t) {
    var m = /^(\d{1,2}):(\d{2})/.exec(t || '');
    if (!m) return;
    var hh = parseInt(m[1], 10);
    var mm = parseInt(m[2], 10);
    if (isNaN(hh) || isNaN(mm) || hh > 23 || mm > 59) return;
    var ms = base + (hh * 3600 + mm * 60) * 1000;
    if (ms > maxMs) maxMs = ms;
  }
  var chips = docEl.querySelectorAll('.wf-time');
  for (var i = 0; i < chips.length; i++) {
    consumeTimeText((chips[i].textContent || '').trim());
  }
  var stamped = docEl.querySelectorAll('[data-ts]');
  for (var j = 0; j < stamped.length; j++) {
    consumeTimeText(stamped[j].getAttribute('data-ts') || '');
  }
  return maxMs;
}

function wfInsertTimeChip(opts) {
  if (!window._wfDocApi) return;
  var now = new Date();
  var hh = String(now.getHours()).padStart(2, '0');
  var mm = String(now.getMinutes()).padStart(2, '0');
  var chip = '<span class="wf-time" contenteditable="false">' + hh + ':' + mm + '</span>&nbsp;';
  document.execCommand('insertHTML', false, chip);
  _wfLastActivityAt = now.getTime();  /* manual insert counts as activity */
  var dateIso = (typeof _workflowDate !== 'undefined' && _workflowDate)
                ? _workflowDate : now.toISOString().slice(0, 10);
  // Following text is best-effort — take the containing block's text.
  var sel = window.getSelection();
  var followingText = '';
  if (sel && sel.anchorNode) {
    var b = sel.anchorNode.parentNode;
    while (b && b.id !== 'wf-doc' && !(b.matches && b.matches('p, div, h3, h4, blockquote'))) {
      b = b.parentNode;
    }
    if (b && b.id !== 'wf-doc') followingText = (b.textContent || '').trim();
  }
  _wfLogChipEvent(dateIso, hh, mm, followingText);
}

/* Doc-specific keydown: Ctrl+T (time), Ctrl+G (tag picker), Enter auto-time-chip */
/* ── Track changes on past-day edits ────────────────────────────────────────
   When editing a workflow day older than today, Backspace/Delete are
   intercepted: instead of removing text, the affected content is wrapped in
   <del> so the original writing stays visible with strikethrough. Insertions
   are plain — the "not-struck" text IS the new content.
   Redact mode toggles this off for the current session — while active,
   deletions work normally (permanent). Used for IP-sensitive content the
   user doesn't want in an audit trail.
   Editing today's page is never tracked (redact mode is irrelevant then). */
var _wfRedactMode = false;

function _wfIsPastDay() {
  var today = todayLocal();
  return _workflowDate < today;
}

function _wfIsTrackingActive() {
  return _wfIsPastDay() && !_wfRedactMode;
}

function _wfToggleRedactMode() {
  if (!_wfIsPastDay()) {
    toast('Redact mode only applies when editing past days');
    return;
  }
  _wfRedactMode = !_wfRedactMode;
  var btn = document.getElementById('wf-redact-btn');
  if (btn) btn.innerHTML = _wfRedactBtnLabel();
  var doc = document.getElementById('wf-doc');
  if (doc) doc.classList.toggle('wf-redact-active', _wfRedactMode);
  toast(_wfRedactMode
    ? 'Redact mode ON — deletions will be permanent'
    : 'Redact mode OFF — deletions will be tracked as strikethrough');
}

function _wfRedactBtnLabel() {
  if (!_wfIsPastDay()) return '';   /* button hidden on today's page */
  return _wfRedactMode
    ? '<span style="color:#c0392b">\u{1F513} Redact mode: ON</span>'
    : '\u{1F512} Redact mode: OFF';
}


function _wfWrapRangeAsDeleted(range) {
  /* Wrap the range's selected content in a <del> element. Handles the common
     case where the range is inside a single block; multi-block ranges get
     approximated (wrap each contained element separately if needed).
     Returns the <del> element so caller can position caret after it. */
  var contents = range.extractContents();
  var del = document.createElement('del');
  del.appendChild(contents);
  range.insertNode(del);
  /* Place caret after the <del> */
  var sel = window.getSelection();
  var newRange = document.createRange();
  newRange.setStartAfter(del);
  newRange.collapse(true);
  sel.removeAllRanges();
  sel.addRange(newRange);
  return del;
}


function _wfHandleTrackedDelete(direction) {
  /* direction: 'backward' (Backspace) or 'forward' (Delete).
     If selection is non-empty, wrap the whole selection in <del>.
     If empty, extend by one character in `direction` and wrap.
     Skips over content already inside <del> (avoids double-wrapping). */
  var sel = window.getSelection();
  if (!sel.rangeCount) return false;
  var range = sel.getRangeAt(0);

  /* If caret is already inside a <del>, let default behaviour happen — user
     is likely trying to remove already-struck content, which is fine. */
  var ancestor = range.startContainer.parentElement;
  while (ancestor && ancestor.tagName !== 'DEL' && ancestor.id !== 'wf-doc') {
    ancestor = ancestor.parentElement;
  }
  if (ancestor && ancestor.tagName === 'DEL') return false;

  if (!range.collapsed) {
    _wfWrapRangeAsDeleted(range);
    return true;
  }

  /* Empty selection — extend by one char and wrap.
     modify() is a WebKit/Blink API that grows the selection by a unit.
     Fallback: manual range extension for the current text node. */
  if (typeof sel.modify === 'function') {
    sel.modify('extend', direction === 'backward' ? 'backward' : 'forward', 'character');
    var r2 = sel.getRangeAt(0);
    if (!r2.collapsed) {
      _wfWrapRangeAsDeleted(r2);
      return true;
    }
    return false;
  }

  /* Fallback: same-text-node char step */
  var node = range.startContainer;
  var off  = range.startOffset;
  if (node.nodeType !== Node.TEXT_NODE) return false;
  if (direction === 'backward') {
    if (off <= 0) return false;
    range.setStart(node, off - 1);
    range.setEnd(node, off);
  } else {
    if (off >= (node.textContent || '').length) return false;
    range.setStart(node, off);
    range.setEnd(node, off + 1);
  }
  _wfWrapRangeAsDeleted(range);
  return true;
}


function _wfDocKeydownExtras(e) {
  /* Update the last-activity tracker on any content-producing keypress.
     Excludes Enter (that's what we gate on) and pure modifier keys
     (Shift/Ctrl/Alt/Meta/CapsLock — pressing Shift alone isn't "activity").
     Arrow keys and Tab are also excluded because caret navigation without
     input isn't real editing. Backspace/Delete DO count — user is
     actively modifying content. */
  if (!_WF_NON_ACTIVITY_KEYS[e.key]) {
    _wfLastActivityAt = Date.now();
  }

  /* Track-changes interception FIRST — must run before Ctrl+T / Enter etc.
     Only Backspace/Delete are affected. Only active for past days when
     redact mode is OFF. */
  if (_wfIsTrackingActive() && (e.key === 'Backspace' || e.key === 'Delete')) {
    var handled = _wfHandleTrackedDelete(e.key === 'Backspace' ? 'backward' : 'forward');
    if (handled) {
      e.preventDefault();
      if (window._wfDocApi) _wfDocDebouncedSave();
      return;
    }
  }
  if (window._sc ? _sc.match(e, 'timechip') : ((e.ctrlKey || e.metaKey) && (e.key === 't' || e.key === 'T'))) {
    /* Manual chip insert — bypasses the idle-threshold check. User asked
       for it explicitly, so we insert unconditionally. */
    e.preventDefault(); wfInsertTimeChip({manual: true}); return;
  }
  if (window._sc ? _sc.match(e, 'tagblock') : ((e.ctrlKey || e.metaKey) && (e.key === 'g' || e.key === 'G'))) {
    e.preventDefault(); wfOpenTagPicker(); return;
  }
  /* Auto-chip and auto-tag used to fire from the Enter handler, but that
     path required the browser to have inserted a new block AND our block-
     walker to recognise it AND the caret to have moved into an "empty"
     block. Any of those failing (Planning tab with plan-block cards, IME
     Enter, deep-nested selection, browser doing something weird) silently
     skipped the chip. Moved to _wfDocInputAutoMark (input event listener)
     which fires on any character typed and works from ANY caret position
     in the editor. */

  /* Post-Enter cleanup: browsers clone the parent block's class list
     AND some data-* attributes when creating a new block from Enter,
     which causes visual bleed (gold wf-task-done styling persisting
     into every subsequent block) and would break replace-run-block by
     giving multiple blocks the same data-run-id. Strip these from the
     NEW block after Enter's default fires.

     data-groups is deliberately KEPT — project tagging is meant to be
     "continuous until turned off", so inheriting it into new blocks
     is the correct behaviour.

     Runs unconditionally (no gating on old block state) because the
     cleanup is idempotent and trivial. */
  if (e.key === 'Enter' && !e.shiftKey) {
    setTimeout(function() {
      _wfRefreshCurrentBlock();
      var block = _wfCurrentBlock;
      if (!block) return;
      if (block.classList) {
        block.classList.remove('wf-task-done');
        block.classList.remove('wf-protocol');
      }
      ['data-ts', 'data-run-id', 'data-wells', 'data-plan-id'].forEach(function(a) {
        block.removeAttribute(a);
      });
    }, 0);
  }
}


/* Fires on every input to #wf-doc — any keystroke, paste, or IME commit.
   Two responsibilities: apply the active project's data-groups to the
   current block if it isn't tagged yet, and prepend a time chip if it's
   been > wf_chip_idle_minutes since the last chip anywhere in the doc.

   Both are idempotent — once done for a block they don't repeat on
   subsequent keystrokes (fast-path exit). Fires on ANY input so it works
   regardless of block type, tab (Workflow / Planning / Analysis), or DOM
   shape — none of the Enter-handler's failure modes apply here. */
function _wfDocInputAutoMark() {
  /* _wfRefreshCurrentBlock walks from sel.anchorNode up to the direct
     child of #wf-doc, recognising P/DIV/UL/OL/TABLE/PRE/BLOCKQUOTE/H3/H4.
     Populates _wfCurrentBlock. Refresh here because paste / IME can fire
     input without a preceding keyup. */
  _wfRefreshCurrentBlock();
  var block = _wfCurrentBlock;
  if (!block) return;

  var hasChip  = !!(block.querySelector && block.querySelector('.wf-time'));
  var hasTag   = !!(block.getAttribute && block.getAttribute('data-groups'));
  var activeProj = _wfGetActiveProject();
  var needTag  = activeProj && !hasTag;

  /* Fast path — both features already applied to this block. Nothing
     to compute. Handles the steady-state case where the user has been
     typing in the same block for a while. */
  if (hasChip && !needTag) return;

  /* Skip inside a plan-block (contenteditable=false renders it as a
     card; we don't want to tag or chip those). Cheap check on the
     block itself; walk up in case the block is inside one. */
  if (block.classList && block.classList.contains('wf-plan-block')) return;
  var anc = block.parentNode;
  while (anc && anc.id !== 'wf-doc') {
    if (anc.classList && anc.classList.contains('wf-plan-block')) return;
    anc = anc.parentNode;
  }

  var saveNeeded = false;

  /* ── Apply active project tag ─────────────────────────────────
     If a project is active and this block isn't already tagged,
     tag it. Idempotent — subsequent inputs to the same block skip
     via the fast path above. If the block was ALREADY tagged with a
     DIFFERENT project (e.g. previously set to Y then user switched
     the active pill to X), we leave the existing tag alone —
     switching the active pill only affects untagged blocks. */
  if (needTag) {
    block.setAttribute('data-groups', activeProj);
    saveNeeded = true;
  }

  /* ── Gutter timestamp on brand-new blocks ─────────────────────
     Only fires when:
     - not on Planning tab (task lists don't need timestamps)
     - not editing a past day (tracked-changes mode)
     - block has NO inline chip yet (old inline chips stay authoritative)
     - block has NO data-ts yet (stamped once, never overwritten)
     - block was CREATED during this session (not in _wfLoadedBlocks —
       so old blocks being edited don't get retroactive stamps, but
       new blocks created by Enter/paste/drag DO get stamped even
       when their initial content is > 2 chars)
     - threshold since last stamp is met (prevents spam) */
  if (_wfActiveTab !== 'planning' &&
      !hasChip &&
      !block.getAttribute('data-ts') &&
      !_wfLoadedBlocks.has(block) &&
      !(_wfIsTrackingActive && _wfIsTrackingActive())) {
    var thresholdMin = (typeof S !== 'undefined' && S.settings && S.settings.wf_chip_idle_minutes) || 2;
    var now = new Date();
    var lastChipMs = _wfLastChipTime();
    if (lastChipMs === 0 || (now.getTime() - lastChipMs) >= thresholdMin * 60 * 1000) {
      var hh = String(now.getHours()).padStart(2, '0');
      var mm = String(now.getMinutes()).padStart(2, '0');
      block.setAttribute('data-ts', hh + ':' + mm);
      saveNeeded = true;
      var blockText = (block.innerText || block.textContent || '').trim();
      var dateIso = (typeof _workflowDate !== 'undefined' && _workflowDate)
                    ? _workflowDate : todayLocal();
      _wfLogChipEvent(dateIso, hh, mm, blockText);
    }
  }

  if (saveNeeded && window._wfDocApi) _wfDocDebouncedSave();
}

/* Track current top-level block under caret */
function _wfRefreshCurrentBlock() {
  var sel = window.getSelection();
  if (!sel.anchorNode) { _wfCurrentBlock = null; return; }
  var docRoot = document.getElementById('wf-doc');
  if (!docRoot) return;
  var node = sel.anchorNode;
  while (node && node !== docRoot) {
    if (node.nodeType === 1 && /^(P|DIV|UL|OL|TABLE|PRE|BLOCKQUOTE|H3|H4)$/.test(node.tagName)) {
      while (node.parentNode && node.parentNode !== docRoot) node = node.parentNode;
      _wfCurrentBlock = node;
      Array.prototype.forEach.call(docRoot.querySelectorAll('.wf-current-block'), function(el) {
        el.classList.remove('wf-current-block');
      });
      node.classList.add('wf-current-block');
      return;
    }
    node = node.parentNode;
  }
  _wfCurrentBlock = null;
}

/* Sidebar refresh */
function _wfRefreshSidebar() {
  var docRoot = document.getElementById('wf-doc');
  if (!docRoot) return;
  var blocks = Array.prototype.filter.call(docRoot.children, function(c) {
    return /^(P|DIV|UL|OL|TABLE|PRE|BLOCKQUOTE|H3|H4)$/.test(c.tagName);
  });
  var counts = {};
  var untagged = 0;
  blocks.forEach(function(b) {
    var gs = (b.getAttribute('data-groups') || '').split(',').map(function(s) { return s.trim(); }).filter(Boolean);
    if (!gs.length) { untagged++; return; }
    gs.forEach(function(g) { counts[g] = (counts[g] || 0) + 1; });
  });
  var listEl = document.getElementById('wf-doc-side-groups');
  if (listEl) {
    var names = Object.keys(counts).sort();
    if (!names.length) {
      listEl.innerHTML = '<div style="color:#8a7f72;font-size:11px;font-style:italic">No tagged blocks yet</div>';
    } else {
      listEl.innerHTML = names.map(function(g) {
        return '<div style="display:flex;justify-content:space-between;padding:3px 0">' +
               '<span class="wf-group-chip active">' + esc(g) + '</span>' +
               '<span style="color:#8a7f72;font-size:11px">' + counts[g] + ' block' + (counts[g] > 1 ? 's' : '') + '</span>' +
               '</div>';
      }).join('');
    }
  }
  var untaggedEl = document.getElementById('wf-doc-side-untagged');
  if (untaggedEl) {
    untaggedEl.textContent = untagged === 0
      ? 'None \u2014 everything tagged.'
      : untagged + ' untagged block' + (untagged > 1 ? 's' : '') + ' (will be context for all groups).';
  }
}

/* ── Active-runs panel ──────────────────────────────────────────────────
   Reads lab_proto_runs from localStorage, renders one card per active run
   with a compact read-only recipe table. Resume button hands off to the
   protocol scratch view. Sidebar width auto-expands with run count. */
function _wfRefreshActiveRuns() {
  var wrap = document.getElementById('wf-doc-side-runs-wrap');
  var list = document.getElementById('wf-doc-side-runs');
  var side = document.querySelector('.wf-doc-side');
  if (!wrap || !list || !side) return;

  var runs = [];
  try { runs = JSON.parse(localStorage.getItem('lab_proto_runs') || '[]'); } catch(_) {}
  if (!runs.length) {
    wrap.style.display = 'none';
    side.removeAttribute('data-has-runs');
    return;
  }
  wrap.style.display = '';
  /* Cap data attribute at 3 so CSS doesn't need every integer — 3+ runs all use the 500px width */
  side.setAttribute('data-has-runs', String(Math.min(runs.length, 3)));

  list.innerHTML = runs.map(_wfRenderRunCard).join('');
}

function _wfRenderRunCard(run) {
  /* Defensive — older run objects may not have all fields. */
  if (!run || !run.protocol) return '';
  var steps = run.steps || [];
  var done = steps.filter(function(s) { return s.done; }).length;
  var pct = steps.length ? Math.round((done / steps.length) * 100) : 0;

  var html = '<div class="wf-run-card">';
  html += '<div class="wf-run-card-head">';
  html += '<div><div class="wf-run-card-title">' + esc(run.protocol.title || 'Protocol') + '</div>';
  if (run.group_name) {
    html += '<div class="wf-run-card-group">' + esc(run.group_name) +
            (run.subgroup ? ' / ' + esc(run.subgroup) : '') + '</div>';
  }
  html += '</div></div>';
  html += '<div class="wf-run-progress-bar"><div class="wf-run-progress-fill" style="width:' + pct + '%"></div></div>';
  html += '<div class="wf-run-progress-text">' + done + ' / ' + steps.length + ' steps \u00b7 ' + pct + '%</div>';

  /* Recipe — render only if there's actual data. Don't show empty tables. */
  if (run.recipe && run.recipe.rows && run.recipe.rows.length && run.recipe.cols && run.recipe.cols.length) {
    html += '<div class="wf-run-recipe"><table><thead><tr>';
    run.recipe.cols.forEach(function(c) {
      html += '<th>' + esc(c.label || c.name || '') + '</th>';
    });
    html += '</tr></thead><tbody>';
    run.recipe.rows.forEach(function(row) {
      html += '<tr>';
      run.recipe.cols.forEach(function(c) {
        var key = c.key || c.name || c.label || '';
        var val = row[key];
        if (val === undefined || val === null || val === '') val = '\u2014';
        html += '<td>' + esc(String(val)) + '</td>';
      });
      html += '</tr>';
    });
    html += '</tbody></table></div>';
  }

  /* Two-button row: Resume keeps the run going; Finish jumps to scratch view
     and highlights the save-to-entry button for one-tap completion. */
  var rid = esc(run.runId).replace(/\'/g, '&#39;');
  html += '<div style="display:flex;gap:4px;margin-top:6px">';
  html += '<button class="wf-run-resume" onclick="wfResumeRun(\'' + rid + '\')" style="flex:1">Resume</button>';
  html += '<button class="wf-run-finish" onclick="wfFinishRun(\'' + rid + '\')" title="Mark protocol finished" style="flex:1">\u2713 Finish</button>';
  html += '</div>';
  html += '</div>';
  return html;
}

function wfFinishRun(runId) {
  /* Hand off to scratch.js. spResumeAndFinish loads the run state, switches
     to the scratch view, and highlights the Save-to-Entry button. */
  if (typeof spResumeAndFinish === 'function') {
    spResumeAndFinish(runId);
  } else if (typeof setView === 'function') {
    /* Fallback: just resume into scratch view */
    if (typeof spResumeRunById === 'function') spResumeRunById(runId);
    else { setView('scratch'); }
  }
}
window.wfFinishRun = wfFinishRun;

/* Tag picker modal */
async function wfOpenTagPicker() {
  if (!_wfCurrentBlock) {
    toast('Click on a block first', true);
    return;
  }
  var candidates = {};
  _wfNotebookGroups.forEach(function(g) { candidates[g] = true; });
  /* every project the app knows, not only Notebook groups and tags already in this page (retired ones stay out) */
  [(typeof _wfKnownProjects !== 'undefined' ? _wfKnownProjects : []), (window._globalProjects || [])].forEach(function(list) {
    (list || []).forEach(function(p) { if (p && p.name && !(window._projHide && window._projHide(p))) candidates[p.name] = true; });
  });
  var docRoot = document.getElementById('wf-doc');
  if (docRoot) {
    Array.prototype.forEach.call(docRoot.querySelectorAll('[data-groups]'), function(el) {
      (el.getAttribute('data-groups') || '').split(',').forEach(function(g) {
        g = g.trim(); if (g) candidates[g] = true;
      });
    });
  }
  var current = (_wfCurrentBlock.getAttribute('data-groups') || '').split(',')
    .map(function(s) { return s.trim(); }).filter(Boolean);
  var currentSet = {}; current.forEach(function(g) { currentSet[g] = true; });

  var existing = document.getElementById('wf-tag-modal');
  if (existing) existing.remove();
  var modal = document.createElement('div');
  modal.id = 'wf-tag-modal';
  modal.className = 'wf-tag-modal';
  modal.onclick = function(e) { if (e.target === modal) wfCloseTagPicker(); };
  var groupNames = Object.keys(candidates).sort();
  var chipsHtml = groupNames.length
    ? groupNames.map(function(g) {
        var cls = 'wf-group-chip' + (currentSet[g] ? ' active' : '');
        return '<span class="' + cls + '" onclick="wfToggleTag(this, \'' + esc(g).replace(/'/g, '&#39;') + '\')">' + esc(g) + '</span>';
      }).join('')
    : '<div style="color:#8a7f72;font-size:12px">No groups yet \u2014 type one below.</div>';
  modal.innerHTML =
    '<div class="wf-tag-modal-inner">' +
      '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">' +
        '<div style="font-weight:600">Tag this block</div>' +
        '<span style="cursor:pointer;color:#8a7f72;font-size:1.2rem" onclick="wfCloseTagPicker()">&times;</span>' +
      '</div>' +
      '<div style="font-size:11.5px;color:#8a7f72;margin-bottom:8px">Click to toggle. Multiple allowed.</div>' +
      '<div id="wf-tag-chips" style="min-height:40px;padding:6px;background:#fff;border:1px solid #e0d9cd;border-radius:4px;margin-bottom:10px">' + chipsHtml + '</div>' +
      '<div style="display:flex;gap:6px;margin-bottom:10px">' +
        '<input id="wf-tag-new" type="text" list="global-projects" placeholder="New group name\u2026" ' +
          'style="flex:1;padding:5px 8px;border:1px solid #d5cec0;border-radius:4px;font-family:inherit" ' +
          'onkeydown="if(event.key===\'Enter\'){event.preventDefault();wfAddNewTag();}">' +
        /* datalist provides native browser autocomplete — uses candidate names
           gathered above (notebook groups + already used in this doc). */
        '<datalist id="wf-tag-suggestions">' +
        groupNames.map(function(g) { return '<option value="' + esc(g) + '">'; }).join('') +
        '</datalist>' +
        '<button class="wf-tool-btn" onclick="wfAddNewTag()">+ Add</button>' +
      '</div>' +
      '<div style="display:flex;justify-content:flex-end;gap:6px">' +
        '<button class="wf-tool-btn" onclick="wfCloseTagPicker()">Cancel</button>' +
        '<button class="wf-tool-btn wf-tool-btn-primary" onclick="wfApplyTags()">Apply</button>' +
      '</div>' +
    '</div>';
  document.body.appendChild(modal);
  setTimeout(function() { var inp = document.getElementById('wf-tag-new'); if (inp) inp.focus(); }, 50);
}

function wfCloseTagPicker() { var m = document.getElementById('wf-tag-modal'); if (m) m.remove(); }
function wfToggleTag(chipEl, name) {
  if (chipEl.classList.contains('active')) chipEl.classList.remove('active');
  else chipEl.classList.add('active');
}
function wfAddNewTag() {
  var inp = document.getElementById('wf-tag-new');
  if (!inp || !inp.value.trim()) return;
  var name = inp.value.trim();
  var existing = document.querySelectorAll('#wf-tag-chips .wf-group-chip');
  for (var i = 0; i < existing.length; i++) {
    if (existing[i].textContent.replace(/×/g, '').trim() === name) {
      existing[i].classList.add('active'); inp.value = ''; return;
    }
  }
  var holder = document.getElementById('wf-tag-chips');
  if (holder) {
    var chip = document.createElement('span');
    chip.className = 'wf-group-chip active';
    chip.textContent = name;
    chip.onclick = function() { wfToggleTag(chip, name); };
    holder.appendChild(chip);
  }
  inp.value = '';
}
function wfApplyTags() {
  if (!_wfCurrentBlock) { wfCloseTagPicker(); return; }
  var active = document.querySelectorAll('#wf-tag-chips .wf-group-chip.active');
  var names = [];
  Array.prototype.forEach.call(active, function(c) { names.push(c.textContent.replace(/×/g, '').trim()); });
  if (names.length) {
    _wfCurrentBlock.setAttribute('data-groups', names.join(','));
  } else {
    _wfCurrentBlock.removeAttribute('data-groups');
  }
  wfCloseTagPicker();
  _wfDocDebouncedSave();
  _wfRefreshSidebar();
}

// ── protocol picker ───────────────────────────────────────────────────────────
async function wfShowProtoPicker() {
  var wrap = document.getElementById('wf-proto-picker-wrap'); if (!wrap) return;
  wrap.innerHTML = '<div style="color:var(--muted);font-size:13px">Loading...</div>';

  var data = await api('GET', '/api/protocols');
  S.protocols = data.protocols || [];
  if (!S.protocols.length) {
    wrap.innerHTML = '<div style="color:var(--muted);font-size:13px;font-style:italic">No protocols saved yet — add one in the Protocols page first.</div>';
    return;
  }

  var currentGroup = document.getElementById('wf-group')?.value.trim() || '';
  var opts = S.protocols.map(function(p) { return '<option value="' + p.id + '">' + esc(p.title) + '</option>'; }).join('');

  // group dropdown for the picker
  var groupOpts = '<option value="">Select group...</option>' +
    _wfNotebookGroups.map(function(g) {
      return '<option value="' + esc(g) + '"' + (g === currentGroup ? ' selected' : '') + '>' + esc(g) + '</option>';
    }).join('');

  wrap.innerHTML =
    '<div style="background:#f0ebe3;border:1px solid #d5cec0;border-radius:8px;padding:12px;margin-top:6px">' +
      '<div style="display:flex;gap:8px;margin-bottom:8px;align-items:center">' +
        '<input type="text" id="wf-pk-q" placeholder="Search protocols..." spellcheck="false" style="flex:1" oninput="wfPickerFilter()"/>' +
        '<button class="btn" onclick="wfHideProtoPicker()">Cancel</button>' +
      '</div>' +
      '<select id="wf-pk-sel" size="4" style="width:100%;border:1px solid #d5cec0;border-radius:4px;background:#faf8f4;font-family:inherit;font-size:13px;margin-bottom:10px">' +
        opts +
      '</select>' +
      '<div style="display:flex;gap:8px;margin-bottom:8px">' +
        '<div style="flex:1">' +
          '<div style="font-size:.72rem;letter-spacing:.12em;text-transform:uppercase;color:#8a7f72;margin-bottom:4px">Notebook group</div>' +
          '<select id="wf-pk-group" style="width:100%;border:1px solid #d5cec0;border-radius:4px;background:#faf8f4;font-family:inherit;font-size:13px;padding:5px 8px" onchange="wfPickerGroupChanged()">' +
            groupOpts +
          '</select>' +
        '</div>' +
        '<div style="flex:1">' +
          '<div style="font-size:.72rem;letter-spacing:.12em;text-transform:uppercase;color:#8a7f72;margin-bottom:4px">Subgroup <span style="font-weight:400;text-transform:none;font-size:10px">(optional)</span></div>' +
          '<input type="text" id="wf-pk-subgroup" placeholder="e.g. protein expression testing" spellcheck="false" style="width:100%" list="wf-pk-subgroup-dl"/>' +
          '<datalist id="wf-pk-subgroup-dl"></datalist>' +
        '</div>' +
      '</div>' +
      '<div style="text-align:right">' +
        '<button class="btn primary" onclick="wfLaunchProtoRun()">&#9654; Start run</button>' +
      '</div>' +
    '</div>';

  document.getElementById('wf-pk-q')?.focus();
  // pre-populate subgroup suggestions if group already selected
  if (currentGroup) wfPickerGroupChanged();
}

function wfHideProtoPicker() {
  var wrap = document.getElementById('wf-proto-picker-wrap');
  if (wrap) wrap.innerHTML = '<button class="btn" style="color:#5b7a5e;font-size:12px" onclick="wfShowProtoPicker()">&#9654; Run a protocol</button>';
}

function wfPickerFilter() {
  var q = (document.getElementById('wf-pk-q')?.value || '').toLowerCase();
  document.querySelectorAll('#wf-pk-sel option').forEach(function(o) { o.style.display = (!q || o.textContent.toLowerCase().includes(q)) ? '' : 'none'; });
}

function wfPickerGroupChanged() {
  var group    = document.getElementById('wf-pk-group')?.value || '';
  var datalist = document.getElementById('wf-pk-subgroup-dl'); if (!datalist) return;
  var subs = Object.keys(_wfSubgroupMap[group] || {});
  datalist.innerHTML = subs.map(function(s) { return '<option value="' + esc(s) + '">'; }).join('');
}

function wfLaunchProtoRun() {
  var sel      = document.getElementById('wf-pk-sel');
  var group    = (document.getElementById('wf-pk-group')?.value || '').trim();
  var subgroup = (document.getElementById('wf-pk-subgroup')?.value || '').trim();
  if (!sel || !sel.value) { toast('Select a protocol first', true); return; }
  if (!group) { toast('Select a notebook group', true); document.getElementById('wf-pk-group')?.focus(); return; }

  var p = (S.protocols || []).find(function(x) { return x.id === parseInt(sel.value); });
  if (!p) return;

  /* Append a protocol-start block to today's document, tagged with the chosen group.
     Refresh the editor afterwards so the user sees the new line. */
  var now = new Date();
  var hh = String(now.getHours()).padStart(2, '0');
  var mm = String(now.getMinutes()).padStart(2, '0');
  var html = '<p class="wf-block wf-protocol">' +
             '<span class="wf-time" contenteditable="false">' + hh + ':' + mm + '</span> ' +
             '<strong>\u25b6 Started protocol:</strong> ' + esc(p.title) +
             '</p>';
  api('POST', '/api/workflow/document/append', {
    html: html,
    groups: [group],
  }).then(function() {
    /* Reload doc so the new block appears in the editor */
    if (typeof _wfLoadDoc === 'function') _wfLoadDoc();
  });

  if (typeof spLaunchRunDirect === 'function') {
    spLaunchRunDirect(p, group, subgroup);
    /* spLaunchRunDirect writes to localStorage. Refresh the sidebar so the
       new run appears without needing a page reload. */
    setTimeout(function() { _wfRefreshActiveRuns(); }, 100);
  } else {
    toast('scratch.js not loaded', true);
  }
}

// ── workflow helpers ──────────────────────────────────────────────────────────
function shiftDay(d) {
  var dt = new Date(_workflowDate + 'T12:00:00');
  dt.setDate(dt.getDate() + d);
  _workflowDate = dt.toISOString().slice(0, 10);
  loadView();
}

async function addWorkflowNote() {
  var grpInp = document.getElementById('wf-group');
  var group  = grpInp?.value.trim() || null;
  if (!window._wfInputApi) {
    /* Defensive fallback — should never hit in practice */
    return;
  }
  var html = window._wfInputApi.getHtml().trim();
  if (!html) return;
  /* If the content is just plain text (no HTML tags other than perhaps a stray <br>),
     send it as plain so old-style entries stay simple. Otherwise send as html
     so the server keeps the formatting and the LLM-strip helper kicks in later. */
  var textOnly = html.replace(/<br\s*\/?>/gi, '').replace(/<[^>]+>/g, '').trim();
  var hasRichContent = /<(img|table|ul|ol|strong|em|u|b|i|a)\b/i.test(html);
  if (hasRichContent) {
    await api('POST', '/api/workflow', { content: html, format: 'html', type: 'note', group_name: group });
  } else {
    /* Plain text with at most line breaks. Strip the wrapping <div>/<p>
       contenteditable adds, send as plain. */
    await api('POST', '/api/workflow', { content: textOnly, type: 'note', group_name: group });
  }
  window._wfInputApi.clear();
  await loadView();
}

function tagWorkflowEntry(id) {
  var group = prompt('Set project group for this entry (leave empty to clear):');
  if (group === null) return;
  api('PUT', '/api/workflow/' + id, { group_name: group || null }).then(function() { loadView(); toast('Tagged'); });
}

// ── Process Day — non-blocking with progress polling ────────────────────────

async function processWorkflowDay() {
  if (!confirm('Send all notes for ' + _workflowDate + ' to the 3090 for formatting into notebook entries?')) return;

  var btn = document.getElementById('wf-process-btn');
  if (btn) { btn.disabled = true; btn.style.opacity = '0.5'; }

  _wfShowProcessStatus('Starting...');

  try {
    var resp = await api('POST', '/api/workflow/process-day', { date: _workflowDate });

    if (resp.error) {
      _wfShowProcessError(resp.error, resp.job_id);
      if (btn) { btn.disabled = false; btn.style.opacity = '1'; }
      return;
    }

    if (!resp.job_id) {
      _wfShowProcessError('No job ID returned — unexpected server response');
      if (btn) { btn.disabled = false; btn.style.opacity = '1'; }
      return;
    }

    _wfProcessJobId = resp.job_id;
    _wfStartPolling(resp.job_id);

  } catch(e) {
    _wfShowProcessError('Request failed: ' + e.message);
    if (btn) { btn.disabled = false; btn.style.opacity = '1'; }
  }
}

function _wfStartPolling(jobId) {
  if (_wfPollTimer) clearInterval(_wfPollTimer);
  _wfAnimStart = Date.now();
  _wfAnimPhase = 'starting';
  _wfAnimTarget = 0;
  _wfAnimCurrent = 0;
  _wfPollTimer = setInterval(function() { _wfPollStatus(jobId); }, 2000);
  // smooth animation ticker — advances the bar between polls
  if (_wfAnimTimer) cancelAnimationFrame(_wfAnimTimer);
  _wfAnimTick();
}

function _wfStopPolling() {
  if (_wfPollTimer) { clearInterval(_wfPollTimer); _wfPollTimer = null; }
  if (_wfAnimTimer) { cancelAnimationFrame(_wfAnimTimer); _wfAnimTimer = null; }
}

// ── Progress animation state ────────────────────────────────────────────────
// Phase layout (% of overall bar):
//   waking:     0 – 30  (est ~30s)
//   llm_start: 30 – 50  (est ~20s)
//   processing: 50 – 95  (real progress from backend)
//   done:       100
var _wfAnimStart   = 0;
var _wfAnimPhase   = 'starting';
var _wfAnimTarget  = 0;     // target % from backend phase
var _wfAnimCurrent = 0;     // rendered %
var _wfAnimTimer   = null;

function _wfPhaseTarget(phase, progress, total) {
  // Maps backend phase to an overall 0–100 target %
  if (phase === 'starting')      return 2;
  if (phase === 'waking')        return Math.min(28, 5 + _wfElapsedPct(30, 23));   // creep 5→28 over 30s
  if (phase === 'waking_done')   return 30;
  if (phase === 'llm_starting')  return Math.min(48, 32 + _wfElapsedPct(20, 16));  // creep 32→48 over 20s
  if (phase === 'llm_ready')     return 50;
  if (phase === 'processing' && total > 0) return 50 + Math.round((progress / total) * 45);
  if (phase === 'processing')    return 52;
  if (phase === 'done')          return 100;
  return _wfAnimCurrent; // hold current on unknown
}

function _wfElapsedPct(estSeconds, range) {
  // Returns how much of `range` to fill based on time elapsed since phase started
  var elapsed = (Date.now() - _wfPhaseStartTime) / 1000;
  // ease-out curve: fast start, slows as it approaches the cap
  var t = Math.min(elapsed / estSeconds, 1);
  var eased = 1 - Math.pow(1 - t, 2);
  return Math.round(eased * range);
}

var _wfPhaseStartTime = Date.now();
var _wfLastPhase = '';

function _wfAnimTick() {
  // Smoothly approach target
  if (_wfAnimCurrent < _wfAnimTarget) {
    _wfAnimCurrent = Math.min(_wfAnimTarget, _wfAnimCurrent + 0.5);
  }
  var bar = document.getElementById('wf-ps-bar');
  var pctEl = document.getElementById('wf-ps-pct');
  if (bar) bar.style.width = Math.round(_wfAnimCurrent) + '%';
  if (pctEl) pctEl.textContent = Math.round(_wfAnimCurrent) + '%';

  // During estimated phases, keep recalculating target based on elapsed time
  if (_wfAnimPhase === 'waking' || _wfAnimPhase === 'llm_starting') {
    _wfAnimTarget = _wfPhaseTarget(_wfAnimPhase, 0, 0);
  }

  _wfAnimTimer = requestAnimationFrame(_wfAnimTick);
}

function _wfSetActivePhase(phase) {
  if (phase !== _wfLastPhase) {
    _wfPhaseStartTime = Date.now();
    _wfLastPhase = phase;
  }
  _wfAnimPhase = phase;

  // Update phase dots
  var phaseMap = {
    'starting':     [],
    'waking':       ['waking'],
    'waking_done':  ['waking'],
    'llm_starting': ['waking', 'llm'],
    'llm_ready':    ['waking', 'llm'],
    'processing':   ['waking', 'llm', 'processing'],
    'done':         ['waking', 'llm', 'processing', 'done']
  };
  var activeMap = {
    'waking':       'waking',
    'waking_done':  'waking',
    'llm_starting': 'llm',
    'llm_ready':    'llm',
    'processing':   'processing',
    'done':         'done'
  };

  var completed = phaseMap[phase] || [];
  var active    = activeMap[phase] || '';

  ['waking', 'llm', 'processing', 'done'].forEach(function(p) {
    var el = document.getElementById('wf-ph-' + p);
    if (!el) return;
    var dot   = el.querySelector('.wf-phase-dot');
    var label = el.querySelector('div:last-child');
    if (completed.indexOf(p) >= 0) {
      // completed or active
      if (p === active && phase !== 'done') {
        // currently active — pulsing
        dot.style.background = '#5b7a5e';
        dot.style.borderColor = '#5b7a5e';
        dot.style.boxShadow = '0 0 0 3px rgba(91,122,94,0.25)';
        label.style.color = '#4a4139';
        label.style.fontWeight = '700';
      } else {
        // completed
        dot.style.background = '#5b7a5e';
        dot.style.borderColor = '#5b7a5e';
        dot.style.boxShadow = 'none';
        label.style.color = '#5b7a5e';
        label.style.fontWeight = '600';
      }
    } else {
      // upcoming
      dot.style.background = '#faf8f4';
      dot.style.borderColor = '#b5ccb5';
      dot.style.boxShadow = 'none';
      label.style.color = '#8a7f72';
      label.style.fontWeight = '600';
    }
  });
}

async function _wfPollStatus(jobId) {
  try {
    var job = await api('GET', '/api/workflow/process-day/' + jobId);

    var stageEl = document.getElementById('wf-ps-stage');
    var detail  = document.getElementById('wf-ps-detail');
    var phase   = job.phase || 'starting';

    // Update phase dots and animation target
    _wfSetActivePhase(phase);
    _wfAnimTarget = _wfPhaseTarget(phase, job.progress || 0, job.total || 0);

    if (stageEl) stageEl.textContent = job.stage || 'Working...';

    // Show group progress during processing
    if (phase === 'processing' && job.total > 0 && detail) {
      detail.textContent = (job.progress || 0) + ' of ' + job.total + ' groups processed';
    }

    if (job.status === 'done') {
      _wfAnimTarget = 100;
      _wfAnimCurrent = 100;
      _wfStopPolling();

      // Force bar to 100
      var bar = document.getElementById('wf-ps-bar');
      if (bar) bar.style.width = '100%';
      var pctEl = document.getElementById('wf-ps-pct');
      if (pctEl) pctEl.textContent = '100%';

      var results = job.results || [];
      var errors  = job.errors || [];
      var msg = 'Created ' + results.length + ' notebook entries';
      if (errors.length) msg += ' (' + errors.length + ' failed)';
      if (stageEl) stageEl.textContent = msg;

      // Show per-group detail
      var detailParts = [];
      results.forEach(function(r) {
        detailParts.push('<span style="color:#5b7a5e">&#10003; ' + esc(r.group) + '</span>');
      });
      errors.forEach(function(e) {
        detailParts.push('<span style="color:#c0392b">&#10007; ' + esc(e.group) + ': ' + esc(e.error) + '</span>');
      });
      if (detail) detail.innerHTML = detailParts.join('<br>');

      // Auto-hide after 10 seconds
      setTimeout(function() {
        var statusEl = document.getElementById('wf-process-status');
        if (statusEl) statusEl.style.display = 'none';
        var btn = document.getElementById('wf-process-btn');
        if (btn) { btn.disabled = false; btn.style.opacity = '1'; }
      }, 10000);

      toast(msg);
      loadView();

    } else if (job.status === 'failed') {
      _wfStopPolling();
      _wfShowProcessError(job.stage || 'Processing failed');
      var btn = document.getElementById('wf-process-btn');
      if (btn) { btn.disabled = false; btn.style.opacity = '1'; }
    }

  } catch(e) {
    // Network error during poll — keep trying
    console.warn('Poll error:', e);
  }
}

function _wfShowProcessStatus(msg) {
  var statusEl = document.getElementById('wf-process-status');
  if (!statusEl) return;
  statusEl.style.display = '';
  statusEl.style.background = '#e8f0e8';
  statusEl.style.borderColor = '#b5ccb5';

  var stageEl = document.getElementById('wf-ps-stage');
  if (stageEl) { stageEl.textContent = msg; stageEl.style.color = '#4a4139'; }

  var bar = document.getElementById('wf-ps-bar');
  if (bar) bar.style.width = '0%';

  var pctEl = document.getElementById('wf-ps-pct');
  if (pctEl) pctEl.textContent = '0%';

  var detail = document.getElementById('wf-ps-detail');
  if (detail) detail.innerHTML = '';

  // Reset all phase dots
  _wfSetActivePhase('starting');
}

function _wfShowProcessError(msg, stuckJobId) {
  _wfStopPolling();
  var statusEl = document.getElementById('wf-process-status');
  if (!statusEl) return;
  statusEl.style.display = '';
  statusEl.style.background = '#fce8e8';
  statusEl.style.borderColor = '#e0b5b5';

  var stageEl = document.getElementById('wf-ps-stage');
  if (stageEl) { stageEl.textContent = msg; stageEl.style.color = '#c0392b'; }

  var pctEl = document.getElementById('wf-ps-pct');
  if (pctEl) pctEl.textContent = '';

  var detail = document.getElementById('wf-ps-detail');
  if (detail) {
    detail.innerHTML = '<button class="btn" style="font-size:11px;margin-top:4px;color:#c0392b" onclick="wfResetProcessDay()">Reset stuck job</button>' +
      '&nbsp;&nbsp;<button class="btn" style="font-size:11px;margin-top:4px" onclick="document.getElementById(\x27wf-process-status\x27).style.display=\x27none\x27">Dismiss</button>';
  }

  toast(msg, true);
}

async function wfResetProcessDay() {
  try {
    await api('POST', '/api/workflow/process-day/reset');
    toast('Process-day state reset');
    var statusEl = document.getElementById('wf-process-status');
    if (statusEl) statusEl.style.display = 'none';
    var btn = document.getElementById('wf-process-btn');
    if (btn) { btn.disabled = false; btn.style.opacity = '1'; }
  } catch(e) {
    toast('Reset failed: ' + e.message, true);
  }
}

function editWorkflowEntry(id) {
  var el = document.getElementById('wt-' + id); if (!el) return;
  var isHtml = el.getAttribute('data-format') === 'html';
  if (isHtml) {
    /* Rich edit — replace the rendered HTML with a contenteditable rich editor. */
    var current = el.innerHTML;
    /* Strip the wrapping .wf-rich-render div we added at render time so the editor
       starts with just the inner content. */
    var inner = current.replace(/^<div class="wf-rich-render">/, '').replace(/<\/div>$/, '');
    el.innerHTML = '<div id="we-rich-' + id + '"></div>' +
                   '<div style="margin-top:6px;font-size:11px;color:#8a7f72">Press Esc to cancel, Ctrl+Enter to save</div>';
    var area = document.getElementById('we-rich-' + id);
    var api = wfEditorAttach(area, {
      initialHtml: inner,
      minHeight: '40px',
    });
    api.focus();
    area.addEventListener('keydown', function(e) {
      if (e.key === 'Escape') { e.preventDefault(); loadView(); }
      if (window._sc ? _sc.match(e, 'save') : (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) {
        e.preventDefault();
        saveWorkflowEntry(id, api.getHtml(), 'html');
      }
    });
  } else {
    /* Plain edit — original behaviour */
    var current = el.textContent;
    el.innerHTML = '<textarea id="we-ta-' + id + '" style="min-height:60px;width:100%;background:transparent;border:none;border-bottom:1px solid var(--accent);color:var(--text);font-family:var(--sans);font-size:14px;outline:none;resize:none;padding:2px 0">' + esc(current) + '</textarea>';
    var ta = el.querySelector('textarea'); ta.focus();
    ta.addEventListener('keydown', function(e) {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); saveWorkflowEntry(id, this.value, 'plain'); }
      if (e.key === 'Escape') loadView();
    });
  }
}

async function saveWorkflowEntry(id, content, format) {
  var body = { content: content };
  if (format) body.format = format;
  await api('PUT', '/api/workflow/' + id, body);
  await loadView(); toast('Saved');
}

async function deleteWorkflowEntry(id) {
  await api('DELETE', '/api/workflow/' + id);
  await loadView();
}

function wfResumeRun(runId) {
  if (typeof spResumeRunById === 'function') spResumeRunById(runId);
  else toast('Could not resume', true);
}

function wfViewProtocolHistory(protoTitle) {
  // navigate to protocols page and open the matching card
  if (!S.protocols || !S.protocols.length) {
    api('GET', '/api/protocols').then(function(data) {
      S.protocols = data.protocols || [];
      _wfJumpToProtocol(protoTitle);
    });
  } else {
    _wfJumpToProtocol(protoTitle);
  }
}

function _wfJumpToProtocol(title) {
  var p = (S.protocols || []).find(function(x) { return x.title === title; });
  if (!p) { toast('Protocol not found', true); return; }
  if (typeof setView === 'function') {
    setView('protocols');
    // open the card after render
    setTimeout(function() {
      var card = document.getElementById('pc-' + p.id);
      if (card) {
        if (!card.classList.contains('open') && typeof protoToggle === 'function') protoToggle(p.id);
        card.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }, 300);
  }
}

registerView('workflow', renderWorkflow, {wide:true});
window.processWorkflowDay = processWorkflowDay;
window.wfResetProcessDay  = wfResetProcessDay;


/* ══════════════════════════════════════════════════════════════════════════
   READ MODE — scrolling book of past days
   ────────────────────────────────────────────────────────────────────────
   Not an editor. Renders a 30-day window of day content, newest at top.
   Populated by GET /api/workflow/documents/range which prefers day_documents
   but falls back to synthesising from workflow_entries.
   ══════════════════════════════════════════════════════════════════════════ */

async function _wfRenderReadMode(el) {
  var today = todayLocal();
  var end = _readWindowEnd;
  var days = _readWindowDays;
  // Compute window start for the label
  var startDt = new Date(end + 'T12:00:00');
  startDt.setDate(startDt.getDate() - (days - 1));
  var start = startDt.toISOString().slice(0, 10);

  // Newer button caps at today
  var canGoNewer = end < today;

  var html = '<div class="day-nav wf-read-nav">' +
    '<button onclick="_wfShiftReadWindow(-' + days + ')" title="Older 30 days">&#8592; Older</button>' +
    '<div class="day-label"><button class="wf-date-btn" onclick="_wfOpenCalendar(this, \'read\')" title="Jump to a date (window will end on that date)">' +
      formatDate(start) + ' &ndash; ' + formatDate(end) + ' &#9662;</button></div>' +
    (canGoNewer
      ? '<button onclick="_wfShiftReadWindow(' + days + ')" title="Newer 30 days">Newer &#8594;</button>'
      : '<button disabled style="opacity:.3">Newer &#8594;</button>') +
    '<button class="btn" onclick="_wfSwitchMode(\'write\')" title="Switch back to Write mode (edit today\'s notes)" style="margin-left:10px">&#9998; Write mode</button>' +
    '<button class="btn" onclick="_wfPrintPdf()" title="Print this 30-day window to PDF (save from your browser\'s print dialog)" style="margin-left:6px">&#128424; Print PDF</button>' +
    '</div>';

  // Read-mode tab bar — matches write mode. Independent state
  // (_wfTabsForRead) so switching tabs in read doesn't affect write.
  html += '<div class="wf-doc-tabs wf-read-tabs">' +
    '<div class="wf-doc-tab' + (_wfTabsForRead === 'workflow' ? ' active' : '') + '" onclick="_wfSwitchReadTab(\'workflow\')">Workflow</div>' +
    '<div class="wf-doc-tab' + (_wfTabsForRead === 'planning' ? ' active' : '') + '" onclick="_wfSwitchReadTab(\'planning\')">Planning</div>' +
    '<div class="wf-doc-tab' + (_wfTabsForRead === 'analysis' ? ' active' : '') + '" onclick="_wfSwitchReadTab(\'analysis\')">Analysis</div>' +
    '<div class="wf-doc-tab' + (_wfTabsForRead === 'dna' ? ' active' : '') + '" onclick="_wfSwitchReadTab(\'dna\')">DNA</div>' +
    '</div>';

  html += '<div id="wf-read-status" style="font-size:12px;color:#8a7f72;margin:6px 2px">Loading&hellip;</div>';
  html += '<div id="wf-read-book" class="wf-read-book"></div>';

  el.innerHTML = html;
  _wfInjectDocStyles();

  var resp;
  try {
    resp = await api('GET', '/api/workflow/documents/range?end=' + encodeURIComponent(end) +
                     '&days=' + days + '&tab=' + encodeURIComponent(_wfTabsForRead));
  } catch (ex) {
    document.getElementById('wf-read-status').textContent = 'Failed to load: ' + (ex.message || ex);
    return;
  }

  var docs = resp.documents || [];
  var status = document.getElementById('wf-read-status');
  var tabLabel = _wfTabsForRead === 'dna' ? 'DNA' : _wfTabsForRead.charAt(0).toUpperCase() + _wfTabsForRead.slice(1);
  if (docs.length === 0) {
    status.innerHTML = 'No ' + tabLabel.toLowerCase() + ' content in this 30-day window (' + esc(start) + ' &ndash; ' + esc(end) + '). ' +
      'Try an earlier window with the Older button, or switch tabs.';
    return;
  }
  status.innerHTML = docs.length + ' day' + (docs.length === 1 ? '' : 's') + ' with ' + tabLabel.toLowerCase() + ' content &middot; window ' + esc(start) + ' &ndash; ' + esc(end);

  var book = document.getElementById('wf-read-book');
  var pages = docs.map(function(d) {
    var srcTag = d.source === 'synth_workflow_entries'
      ? '<span class="wf-read-src-tag" title="Synthesised from workflow_entries (day_document not created yet)">legacy</span>'
      : '';
    return '<article class="wf-read-day">' +
      '<header class="wf-read-day-h">' +
        '<h2>' + esc(formatDate(d.date)) + '</h2>' +
        '<span class="wf-read-day-iso">' + esc(d.date) + '</span>' +
        srcTag +
      '</header>' +
      '<div class="wf-read-day-body">' + (d.content || '') + '</div>' +
    '</article>';
  });
  book.innerHTML = pages.join('');
}

// Read-mode tab switch: re-render by calling the same function again.
// Cheaper than a full renderWorkflow since it only re-fetches one range.
function _wfSwitchReadTab(nextTab) {
  if (nextTab === _wfTabsForRead) return;
  _wfTabsForRead = nextTab;
  var el = document.getElementById('content');
  if (el) _wfRenderReadMode(el);
}
window._wfSwitchReadTab = _wfSwitchReadTab;


/* ══════════════════════════════════════════════════════════════════════════
   CALENDAR PICKER — month view, dots for days with content, click to jump
   ────────────────────────────────────────────────────────────────────────
   Used by both Write and Read modes. Anchored to the button that opened it,
   fetches populated dates for the visible month via the dates-with-content
   endpoint, and calls _workflowDate (write) or _readWindowEnd (read) on pick.
   ══════════════════════════════════════════════════════════════════════════ */

var _wfCalState = { anchor: null, mode: null, viewYear: 0, viewMonth: 0, populated: {} };

async function _wfOpenCalendar(anchorEl, mode) {
  // Close any existing calendar
  _wfCloseCalendar();
  var startingDate = mode === 'read' ? _readWindowEnd : _workflowDate;
  var dt = new Date(startingDate + 'T12:00:00');
  _wfCalState.anchor = anchorEl;
  _wfCalState.mode = mode;
  _wfCalState.viewYear = dt.getFullYear();
  _wfCalState.viewMonth = dt.getMonth();  // 0-11

  var pop = document.createElement('div');
  pop.id = 'wf-calendar-pop';
  pop.className = 'wf-cal-pop';
  document.body.appendChild(pop);
  _wfCalPositionPop(anchorEl, pop);

  await _wfCalRender();

  // Close on outside click / Escape
  setTimeout(function() {
    document.addEventListener('mousedown', _wfCalOutsideClick, { capture: true });
    document.addEventListener('keydown', _wfCalKeydown);
  }, 0);
}

function _wfCloseCalendar() {
  var pop = document.getElementById('wf-calendar-pop');
  if (pop) pop.remove();
  document.removeEventListener('mousedown', _wfCalOutsideClick, { capture: true });
  document.removeEventListener('keydown', _wfCalKeydown);
  _wfCalState.anchor = null;
}

function _wfCalOutsideClick(e) {
  var pop = document.getElementById('wf-calendar-pop');
  if (!pop) return;
  if (pop.contains(e.target)) return;
  if (_wfCalState.anchor && _wfCalState.anchor.contains(e.target)) return;
  _wfCloseCalendar();
}

function _wfCalKeydown(e) {
  if (e.key === 'Escape') _wfCloseCalendar();
}

function _wfCalPositionPop(anchor, pop) {
  var r = anchor.getBoundingClientRect();
  pop.style.position = 'absolute';
  pop.style.top = (window.scrollY + r.bottom + 4) + 'px';
  pop.style.left = (window.scrollX + r.left) + 'px';
  pop.style.zIndex = 1200;
}

async function _wfCalRender() {
  var pop = document.getElementById('wf-calendar-pop');
  if (!pop) return;
  var y = _wfCalState.viewYear;
  var m = _wfCalState.viewMonth;
  var firstOfMonth = new Date(y, m, 1);
  var lastOfMonth = new Date(y, m + 1, 0);
  var monthStart = firstOfMonth.toISOString().slice(0, 10);
  var monthEnd = lastOfMonth.toISOString().slice(0, 10);

  // Fetch populated dates for this month
  var populated = {};
  try {
    var resp = await api('GET', '/api/workflow/documents/dates-with-content?start=' + monthStart + '&end=' + monthEnd);
    (resp.dates || []).forEach(function(d) { populated[d] = true; });
  } catch(ex) { /* silent — dots just won't show */ }
  _wfCalState.populated = populated;

  var today = todayLocal();
  var selectedDate = _wfCalState.mode === 'read' ? _readWindowEnd : _workflowDate;

  var monthNames = ['January','February','March','April','May','June',
                    'July','August','September','October','November','December'];

  var h = '<div class="wf-cal-head">' +
    '<button class="wf-cal-nav" onclick="_wfCalShiftMonth(-1)" title="Previous month">&#8592;</button>' +
    '<div class="wf-cal-title">' + monthNames[m] + ' ' + y + '</div>' +
    '<button class="wf-cal-nav" onclick="_wfCalShiftMonth(1)" title="Next month">&#8594;</button>' +
    '</div>';
  h += '<div class="wf-cal-dow">';
  ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].forEach(function(d) { h += '<div>' + d + '</div>'; });
  h += '</div>';
  h += '<div class="wf-cal-grid">';
  // Grid starts on Monday. JS getDay(): Sun=0..Sat=6. Convert to Mon=0..Sun=6.
  var firstDow = (firstOfMonth.getDay() + 6) % 7;
  // Leading blanks
  for (var i = 0; i < firstDow; i++) h += '<div class="wf-cal-blank"></div>';
  // Days
  for (var d = 1; d <= lastOfMonth.getDate(); d++) {
    var iso = y + '-' + String(m+1).padStart(2,'0') + '-' + String(d).padStart(2,'0');
    var cls = 'wf-cal-day';
    if (iso === today) cls += ' wf-cal-today';
    if (iso === selectedDate) cls += ' wf-cal-selected';
    if (populated[iso]) cls += ' wf-cal-populated';
    if (iso > today && _wfCalState.mode === 'read') cls += ' wf-cal-future';
    var clickAttr = (iso > today && _wfCalState.mode === 'read') ? '' : ' onclick="_wfCalPickDate(\'' + iso + '\')"';
    h += '<div class="' + cls + '"' + clickAttr + '>' + d + '</div>';
  }
  h += '</div>';
  h += '<div class="wf-cal-legend">' +
    '<span class="wf-cal-dot"></span> has content &nbsp;·&nbsp; ' +
    '<span class="wf-cal-today-mark"></span> today' +
    '</div>';
  pop.innerHTML = h;
}

function _wfCalShiftMonth(delta) {
  var y = _wfCalState.viewYear;
  var m = _wfCalState.viewMonth + delta;
  while (m < 0)  { m += 12; y -= 1; }
  while (m > 11) { m -= 12; y += 1; }
  _wfCalState.viewYear = y;
  _wfCalState.viewMonth = m;
  _wfCalRender();
}

function _wfCalPickDate(iso) {
  var mode = _wfCalState.mode;
  _wfCloseCalendar();
  if (mode === 'read') {
    _readWindowEnd = iso;
  } else {
    _workflowDate = iso;
  }
  loadView();
}


/* ══════════════════════════════════════════════════════════════════════════
   PRINT to PDF — uses the browser's print dialog
   ════════════════════════════════════════════════════════════════════════ */

function _wfPrintPdf() {
  // Just calls window.print(). Print CSS (added in _wfInjectDocStyles) hides
  // nav/status/toolbar/sidebar and starts each day on a new page.
  window.print();
}


/* Expose read-mode entrypoints for inline handlers */
window._wfSwitchMode          = _wfSwitchMode;
window._wfShiftReadWindow     = _wfShiftReadWindow;
window._wfOpenCalendar        = _wfOpenCalendar;
window._wfCalShiftMonth       = _wfCalShiftMonth;
window._wfCalPickDate         = _wfCalPickDate;
window._wfPrintPdf            = _wfPrintPdf;
window._wfOpenProjectPicker   = _wfOpenProjectPicker;
window._wfProjectPickerAddNew = _wfProjectPickerAddNew;
window._wfProjectSetColor     = _wfProjectSetColor;
window._wfToggleRedactMode    = _wfToggleRedactMode;

/* BEGIN (wf-multi-tag) */
(function () {
  var need = ['wfOpenTagPicker', 'wfApplyTags', 'wfCloseTagPicker', 'wfToggleTag'];
  var missing = need.filter(function (n) { return typeof window[n] !== 'function'; });
  if (missing.length || typeof _wfCurrentBlock === 'undefined') { if (window.console) console.warn('wf-multi-tag: not installed, missing ' + (missing.join(', ') || '_wfCurrentBlock')); return; }
  /* The "Tag this block" picker (Ctrl+G and the toolbar pill) used to look only at the block holding the caret. After Ctrl+A
     (or any selection across blocks) it tagged just the first block, or in Firefox refused with "Click on a block first".
     Now a selection that spans blocks tags every block it covers. Each tag chip has three states: on for all of them,
     dashed for some of them, off. Apply changes only the chips you actually touched, so a tag you leave alone stays as it was. */
  var BLOCK_RE = /^(P|DIV|UL|OL|TABLE|PRE|BLOCKQUOTE|H3|H4)$/;
  var M = null;                                   // { modal, blocks } for the picker that is open right now

  function tagsOf(b) { return (b.getAttribute('data-groups') || '').split(',').map(function (s) { return s.trim(); }).filter(Boolean); }
  function chipName(c) { return c.textContent.replace(/\u00D7/g, '').trim(); }

  /* the top-level blocks of #wf-doc that the selection really covers (a selection that only touches the start of the next block, as a triple-click does, leaves it out) */
  function selectedBlocks() {
    var root = document.getElementById('wf-doc'), sel = window.getSelection();
    if (!root || !sel || !sel.rangeCount || sel.isCollapsed) return [];
    var rg = sel.getRangeAt(0);
    if (!root.contains(rg.commonAncestorContainer)) return [];
    var out = [];
    Array.prototype.forEach.call(root.children, function (c) {
      if (!BLOCK_RE.test(c.tagName) || (c.classList && c.classList.contains('wf-plan-block'))) return;
      if (!rg.intersectsNode(c)) return;
      var ir = document.createRange(); ir.selectNodeContents(c);
      if (ir.compareBoundaryPoints(Range.START_TO_START, rg) < 0) ir.setStart(rg.startContainer, rg.startOffset);
      if (ir.compareBoundaryPoints(Range.END_TO_END, rg) > 0) ir.setEnd(rg.endContainer, rg.endOffset);
      var has = ir.toString().trim() !== '';
      if (!has && (c.textContent || '').trim() === '') {     // a block with no text at all (an empty line): only when the selection covers all of it
        var at = Array.prototype.indexOf.call(root.childNodes, c);
        has = rg.comparePoint(root, at) === 0 && rg.comparePoint(root, at + 1) === 0;
      }
      if (has) out.push(c);
    });
    /* Ctrl+A: Chromium ends the selection at the last piece of text, so an empty line at either end is not inside the range, while Firefox spans
       the whole editor. When the selected text is all the text there is, it is a select-all, and every block counts (empty lines too). */
    var norm = function (t) { return String(t || '').replace(/\s+/g, ''); }, selText = norm(rg.toString());
    if (selText !== '' && selText === norm(root.textContent)) {
      out = Array.prototype.filter.call(root.children, function (c) { return BLOCK_RE.test(c.tagName) && !(c.classList && c.classList.contains('wf-plan-block')); });
    }
    return out;
  }

  function css() {
    if (document.getElementById('wf-multi-tag-css')) return;
    var s = document.createElement('style'); s.id = 'wf-multi-tag-css';
    s.textContent = '.wf-group-chip.partial{background:#fff;border-style:dashed;color:#3a5a3d}.wf-group-chip.partial::after{content:" \\00B7\\20 some";font-size:10px;color:#8a7f72}';
    document.head.appendChild(s);
  }

  function decorate(blocks) {
    var modal = document.getElementById('wf-tag-modal'); if (!modal) return;
    var n = blocks.length;
    Array.prototype.forEach.call(modal.querySelectorAll('#wf-tag-chips .wf-group-chip'), function (c) {
      var name = chipName(c);
      var have = blocks.filter(function (b) { return tagsOf(b).indexOf(name) >= 0; }).length;
      c.classList.remove('active'); c.classList.remove('partial');
      c.setAttribute('data-init', have === n ? 'all' : (have ? 'some' : 'none'));
      if (have === n) c.classList.add('active'); else if (have) c.classList.add('partial');
    });
    if (n > 1) {
      var inner = modal.querySelector('.wf-tag-modal-inner');
      var title = inner && inner.children[0] && inner.children[0].firstElementChild, hint = inner && inner.children[1];
      if (title) title.textContent = 'Tag ' + n + ' blocks';
      if (hint) hint.textContent = 'Click to toggle. Applies to all ' + n + ' selected blocks; dashed means only some of them have it.';
    }
    css();
    M = { modal: modal, blocks: blocks };
  }

  var oOpen = wfOpenTagPicker;
  wfOpenTagPicker = function () {
    M = null;
    var blocks = []; try { blocks = selectedBlocks(); } catch (e) { blocks = []; }
    if (!blocks.length || (blocks.length === 1 && blocks[0] === _wfCurrentBlock)) return oOpen.apply(this, arguments);   // a caret, or one block: exactly as before
    var prev = _wfCurrentBlock, r;
    _wfCurrentBlock = blocks[0];                  // lets the original open (it refuses without a current block)
    try { r = oOpen.apply(this, arguments); } finally { _wfCurrentBlock = prev; }
    try { decorate(blocks); } catch (e) { M = null; /* the plain one-block picker stays */ }
    return r;
  };

  var oToggle = wfToggleTag;
  wfToggleTag = function (chipEl) {
    if (chipEl && chipEl.classList && chipEl.classList.contains('partial')) { chipEl.classList.remove('partial'); chipEl.classList.add('active'); return; }
    return oToggle.apply(this, arguments);
  };

  var oClose = wfCloseTagPicker;
  wfCloseTagPicker = function () { M = null; return oClose.apply(this, arguments); };

  var oApply = wfApplyTags;
  wfApplyTags = function () {
    var cur = M;
    if (!cur || cur.modal !== document.getElementById('wf-tag-modal')) return oApply.apply(this, arguments);
    var root = document.getElementById('wf-doc'), add = [], rem = [], changed = 0;
    Array.prototype.forEach.call(cur.modal.querySelectorAll('#wf-tag-chips .wf-group-chip'), function (c) {
      var name = chipName(c), init = c.getAttribute('data-init') || 'none', on = c.classList.contains('active');
      if (c.classList.contains('partial') && !on) return;               // not touched: leave every block as it is
      if (on && init !== 'all') add.push(name);
      if (!on && init !== 'none') rem.push(name);
    });
    cur.blocks.forEach(function (b) {
      if (!root || !root.contains(b)) return;
      var t = tagsOf(b), before = t.join(',');
      t = t.filter(function (g) { return rem.indexOf(g) < 0; });
      add.forEach(function (g) { if (t.indexOf(g) < 0) t.push(g); });
      if (t.join(',') === before) return;
      if (t.length) b.setAttribute('data-groups', t.join(',')); else b.removeAttribute('data-groups');
      changed++;
    });
    M = null; wfCloseTagPicker();
    if (changed) {
      if (typeof _wfDocDebouncedSave === 'function') _wfDocDebouncedSave();
      if (typeof _wfRefreshSidebar === 'function') _wfRefreshSidebar();
    }
    if (typeof toast === 'function') toast(changed ? 'Updated the tags on ' + changed + (changed === 1 ? ' block' : ' blocks') : 'No tags changed');
  };
})();
/* END (wf-multi-tag) */

/* BEGIN (wf-project-lists) */
(function () {
  if (typeof wfShowProtoPicker !== 'function') { if (window.console) console.warn('wf-project-lists: not installed, missing wfShowProtoPicker'); return; }
  /* "Run a protocol" on the Workflow page has a Notebook group drop-down built from _wfNotebookGroups, which only holds groups that have
     notebook entries. Projects that exist elsewhere (DNA, tags in the workflow, the project list) were missing. Add them all. */
  function E(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function cmp(a, b) { return typeof _dnaNaturalCmp === 'function' ? _dnaNaturalCmp(a, b) : (a < b ? -1 : a > b ? 1 : 0); }
  var orig = wfShowProtoPicker;
  wfShowProtoPicker = async function () {
    var r = await orig.apply(this, arguments);
    try {
      var sel = document.getElementById('wf-pk-group'); if (!sel) return r;
      var have = {}; Array.prototype.forEach.call(sel.options, function (o) { if (o.value) have[o.value] = 1; });
      var extra = (window._globalProjects || []).map(function (p) { return p && p.name; }).filter(function (n) { return n && !have[n]; });
      if (!extra.length) return r;
      var cur = sel.value, names = Object.keys(have).concat(extra).sort(cmp);
      sel.innerHTML = '<option value="">Select group...</option>' + names.map(function (n) { return '<option value="' + E(n) + '">' + E(n) + '</option>'; }).join('');
      sel.value = cur;
    } catch (e) { /* the original list stays */ }
    return r;
  };
})();
/* END (wf-project-lists) */

/* BEGIN (wf-first-line) */
(function () {
  if (typeof _wfRefreshCurrentBlock !== 'function' || typeof wfInsertTimeChip !== 'function' || typeof wfOpenTagPicker !== 'function') { if (window.console) console.warn('wf-first-line: not installed, a workflow function is missing'); return; }
  /* The first line of a page is loose text straight inside the editor, not inside a paragraph. Everything that works per block, the automatic time stamp, the active
     project tag and the "Tag this block" picker, found no block there and quietly did nothing; only lines after the first Enter worked. Loose lines are now wrapped in a
     <div> as you type (and before the tag picker opens). On a page that was already saved, loose content is wrapped when the page loads and counted as old, so it is not
     given today's time stamp. A "Time" button next to the project button puts the time in without any keys. */
  var BLOCK_RE = /^(P|DIV|UL|OL|TABLE|PRE|BLOCKQUOTE|H3|H4)$/;
  function root() { return document.getElementById('wf-doc'); }
  function isBlock(n) { return !!(n && n.nodeType === 1 && BLOCK_RE.test(n.tagName)); }
  function wrapLoose(rt, asLoaded) {
    var made = [], run = [];
    function flush() {
      if (!run.length) return;
      var has = run.some(function (n) { return n.nodeType === 3 ? n.nodeValue.trim() !== '' : true; });
      if (has) { var d = document.createElement('div'); rt.insertBefore(d, run[0]); run.forEach(function (n) { d.appendChild(n); }); made.push(d); if (asLoaded && typeof _wfLoadedBlocks !== 'undefined') _wfLoadedBlocks.add(d); }
      run = [];
    }
    Array.prototype.slice.call(rt.childNodes).forEach(function (n) { if (isBlock(n)) flush(); else run.push(n); });
    flush();
    return made;
  }
  function ensureBlock() {
    var rt = root(); if (!rt || !rt.isContentEditable) return false;
    var sel = window.getSelection(); if (!sel || !sel.rangeCount) return false;
    var an = sel.anchorNode; if (!an || !(rt === an || rt.contains(an))) return false;
    if (!sel.isCollapsed) {                                                                  // a real selection (Ctrl+A, a drag): never replace it with a caret.
      var loose = Array.prototype.some.call(rt.childNodes, function (n) { return !isBlock(n) && (n.nodeType !== 3 || n.nodeValue.trim() !== ''); });
      if (loose) { try { wrapLoose(rt, false); } catch (e) { /* the selection is left as it was */ } }          // live ranges follow the nodes as they move into the new <div>
      return true;
    }
    var top = an; while (top && top !== rt && top.parentNode !== rt) top = top.parentNode;
    if (top && top !== rt && isBlock(top)) return true;                                   // already inside a block
    var saved = { n: sel.anchorNode, o: sel.anchorOffset }, made = wrapLoose(rt, false);
    try {
      var r = document.createRange();
      if (saved.n === rt || !made.length) {                                              // the caret was in the editor itself (an empty page)
        var b = made[0] || rt.insertBefore(document.createElement('div'), null); if (!b.firstChild) b.appendChild(document.createElement('br'));
        r.selectNodeContents(b); r.collapse(!made.length);
      } else { r.setStart(saved.n, saved.o); r.collapse(true); }
      sel.removeAllRanges(); sel.addRange(r);
    } catch (e) { /* the caret stays where the browser put it */ }
    _wfRefreshCurrentBlock();
    return !!_wfCurrentBlock;
  }
  document.addEventListener('input', function (e) { var rt = root(); if (rt && (e.target === rt || rt.contains(e.target))) { try { ensureBlock(); } catch (x) { /* the editor works as before */ } } }, true);

  var oOpen = wfOpenTagPicker;
  wfOpenTagPicker = function () { try { ensureBlock(); } catch (e) { /* as before */ } return oOpen.apply(this, arguments); };
  if (typeof _wfMarkLoadedBlocks === 'function') {
    var oMark = _wfMarkLoadedBlocks;
    _wfMarkLoadedBlocks = function () { var rt = root(); if (rt) { try { wrapLoose(rt, true); } catch (e) { /* the page loads as it was */ } } return oMark.apply(this, arguments); };
  }

  (function css() {
    if (document.getElementById('wf-first-css')) return; var st = document.createElement('style'); st.id = 'wf-first-css';
    st.textContent = '#wf-tag-chips{max-height:46vh;overflow:auto}@media (max-width:640px){#wf-time-btn{min-height:34px}}'; document.head.appendChild(st);
  })();
  function timeNow() {
    var rt = root(); if (!rt) return; var sel = window.getSelection();
    if (!sel.rangeCount || !rt.contains(sel.anchorNode)) { rt.focus(); var last = rt.lastElementChild, r = document.createRange(); r.selectNodeContents(last || rt); r.collapse(false); sel.removeAllRanges(); sel.addRange(r); }
    try { ensureBlock(); } catch (e) { /* insert anyway */ }
    wfInsertTimeChip({ manual: true }); if (window._wfDocApi && typeof _wfDocDebouncedSave === 'function') _wfDocDebouncedSave();
  }
  window._wfTimeNow = timeNow;
  function addTimeBtn() {
    var anchor = document.getElementById('wf-active-project-btn'); if (!anchor || !anchor.parentNode) return;
    var b = document.getElementById('wf-time-btn');
    if (!b) {
      b = document.createElement('button'); b.type = 'button'; b.id = 'wf-time-btn'; b.className = 'btn'; b.style.cssText = 'margin-left:6px'; b.textContent = '\uD83D\uDD50 Time';
      b.addEventListener('mousedown', function (e) { e.preventDefault(); });          // keep the caret where it is in the page
      b.addEventListener('click', timeNow);
      anchor.parentNode.insertBefore(b, anchor.nextSibling);
    }
    var tip = 'Put the time here' + (window._sc ? ' (or press ' + _sc.label('timechip') + ')' : ''); if (b.title !== tip) b.title = tip;
  }
  var pending = false;
  new MutationObserver(function () { if (pending) return; pending = true; requestAnimationFrame(function () { pending = false; try { addTimeBtn(); } catch (e) { /* no button */ } }); }).observe(document.body, { childList: true, subtree: true });
  window.addEventListener('lab-shortcuts', function () { try { addTimeBtn(); } catch (e) { /* the tooltip updates next time */ } });
})();
/* END (wf-first-line) */

/* BEGIN (wf-edit-stamps) */
(function () {
  if (typeof wfInsertTimeChip !== 'function' || typeof _wfRefreshCurrentBlock !== 'function' || typeof _wfLoadedBlocks === 'undefined' || typeof _wfDocDebouncedSave !== 'function' || typeof _wfLogChipEvent !== 'function') { if (window.console) console.warn('wf-edit-stamps: not installed, a workflow function is missing'); return; }
  /* Workflow: manual stamps in the time column, edit stamps for old lines, and the edited text marked (wf-edit-stamps).
     1. The manual time (Time button / its shortcut) no longer types a chip into the sentence: it sets the line's time in the left column (data-ts). A line that already has a time
        gets a second one under it, marked with a pencil (data-te), meaning "edited / revisited at". The event is still logged for hours and the Work log. (The Planning tab keeps inline chips.)
     2. Going back to an old line stamps it automatically: the first thing you type or delete in a line that was written earlier (any line of a saved page, or one from this session whose
        time is more than the idle gap old) sets its pencil time, and the text you ADD is wrapped in <ins class="wf-ed" data-e="HH:MM">. Lines you are writing for the first time are
        left alone, so there is no pencil while you are still authoring. Pasted text and deletions stamp the line but cannot mark text.
     3. Hover the pencil time in the column and what was added to that line is underlined (a line with only deletions is tinted). On a narrow screen the read view shows the times as a
        small line above each block and keeps the added text faintly underlined, since there is no hover.
     The server keeps data-te, data-te-d and <ins> only because features/wf_edit_marks adds them to the sanitiser's allowlist. */
  var BLOCK_RE = /^(P|DIV|UL|OL|TABLE|PRE|BLOCKQUOTE|H3|H4)$/, PENCIL = '\\270E';
  function root() { return document.getElementById('wf-doc'); }
  function z(n) { return String(n).padStart(2, '0'); }
  function hhmm(d) { return z(d.getHours()) + ':' + z(d.getMinutes()); }
  function pageIsToday() { return typeof _workflowDate === 'undefined' || !_workflowDate || (typeof todayLocal === 'function' ? _workflowDate === todayLocal() : true); }
  function blockOf(n) { var rt = root(); while (n && n !== rt) { if (n.parentNode === rt) return (n.nodeType === 1 && BLOCK_RE.test(n.tagName)) ? n : null; n = n.parentNode; } return null; }
  function curBlock() { var s = window.getSelection(); return (s && s.anchorNode) ? blockOf(s.anchorNode) : null; }
  function isPlan(b) { return !!b && ((b.classList && b.classList.contains('wf-plan-block')) || b.getAttribute('contenteditable') === 'false'); }
  function tabOk() { return typeof _wfActiveTab === 'undefined' || _wfActiveTab === 'workflow' || _wfActiveTab === 'analysis'; }      // Planning keeps its chips; the DNA log keeps only its own attributes
  function idleMs() { var m = (typeof S !== 'undefined' && S.settings && S.settings.wf_chip_idle_minutes) || 2; return m * 60000; }

  /* the pencil time of a block: HH:MM, plus the DD/MM when the edit was made on another day from the page */
  function stampEdit(block, d) {
    var t = hhmm(d), changed = false;
    if (block.getAttribute('data-te') !== t) { block.setAttribute('data-te', t); changed = true; }
    if (pageIsToday()) { if (block.hasAttribute('data-te-d')) { block.removeAttribute('data-te-d'); changed = true; } }
    else { var dd = z(d.getDate()) + '/' + z(d.getMonth() + 1); if (block.getAttribute('data-te-d') !== dd) { block.setAttribute('data-te-d', dd); changed = true; } }
    return changed;
  }
  function lastStampMs(block) {                                    // the latest time on this block today, or null (no time, or not today's page)
    if (!pageIsToday()) return null;
    var best = null, base = new Date(); base.setHours(0, 0, 0, 0);
    ['data-ts', 'data-te'].forEach(function (a) { var m = /^(\d{1,2}):(\d{2})/.exec(block.getAttribute(a) || ''); if (m) { var ms = base.getTime() + (parseInt(m[1], 10) * 3600 + parseInt(m[2], 10) * 60) * 1000; if (best === null || ms > best) best = ms; } });
    return best;
  }
  function isOld(block, now) {
    if (_wfLoadedBlocks.has(block)) return true;                  // on the page when it was opened
    var last = lastStampMs(block); return last !== null && now.getTime() - last >= idleMs();      // written earlier in this session, and not touched for a while
  }

  /* ---- 1. the manual time goes in the column ---- */
  var oChip = wfInsertTimeChip;
  wfInsertTimeChip = function (opts) {
    try {
      if (window._wfDocApi && tabOk()) {
        _wfRefreshCurrentBlock(); var b = _wfCurrentBlock;
        if (b && b.parentNode === root() && !isPlan(b)) {
          var d = new Date(), t = hhmm(d);
          if (!b.getAttribute('data-ts')) b.setAttribute('data-ts', t); else if (t !== b.getAttribute('data-ts') || b.hasAttribute('data-te')) stampEdit(b, d);
          _wfLastActivityAt = d.getTime();
          var dateIso = (typeof _workflowDate !== 'undefined' && _workflowDate) ? _workflowDate : (typeof todayLocal === 'function' ? todayLocal() : d.toISOString().slice(0, 10));
          _wfLogChipEvent(dateIso, z(d.getHours()), z(d.getMinutes()), (b.textContent || '').trim());
          _wfDocDebouncedSave();
          return;
        }
      }
    } catch (e) { if (window.console) console.warn('wf-edit-stamps:', e && e.message ? e.message : e); }
    return oChip.apply(this, arguments);                          // no block to put it on (or the Planning tab): the inline chip, as before
  };

  /* ---- 2. going back to an old line ---- */
  var ST = { block: null, edit: false }, PRE = null;
  document.addEventListener('beforeinput', function (e) {
    var rt = root(); PRE = null; if (!rt || !(e.target === rt || rt.contains(e.target)) || !tabOk()) return;
    if (!/^(insert|delete)/.test(e.inputType || '') || e.inputType === 'insertParagraph' || e.inputType === 'insertLineBreak') { return; }
    var b = curBlock(); if (!b || isPlan(b)) return;
    var hadText = (b.textContent || '').replace(/\u200b/g, '').trim().length > 0;
    if (b !== ST.block) { ST.block = b; ST.edit = hadText && isOld(b, new Date()); }      // arriving at a line: is this a return to something written earlier?
    PRE = { block: b, type: e.inputType, data: e.data, composing: !!e.isComposing };
  }, true);
  function markInserted(b, data, t) {                              // wrap what was just typed so hovering the pencil time can underline it
    var sel = window.getSelection(); if (!sel.rangeCount || !sel.isCollapsed || !data) return;
    var node = sel.anchorNode, off = sel.anchorOffset;
    if (!node || node.nodeType !== 3 || off < data.length) return;
    if (node.parentNode && node.parentNode.closest && node.parentNode.closest('ins.wf-ed')) return;                  // typing inside a mark already
    if (node.nodeValue.substr(off - data.length, data.length) !== data) return;
    var r = document.createRange(); r.setStart(node, off - data.length); r.setEnd(node, off);
    var ins = document.createElement('ins'); ins.className = 'wf-ed'; ins.setAttribute('data-e', t);
    try { r.surroundContents(ins); } catch (x) { return; }
    var tn = ins.firstChild, cr = document.createRange(); cr.setStart(tn, tn.nodeValue.length); cr.collapse(true); sel.removeAllRanges(); sel.addRange(cr);        // the next character goes inside it
  }
  document.addEventListener('input', function (e) {
    var rt = root(); if (!rt || !(e.target === rt || rt.contains(e.target)) || !tabOk()) return;
    try {
      var b = curBlock(), it = e.inputType || '';
      if (b && (it === 'insertParagraph' || it === 'insertLineBreak')) {                               // Enter copies the block's attributes onto the new line: it is a new line, not an edit
        b.removeAttribute('data-te'); b.removeAttribute('data-te-d'); ST.block = b; ST.edit = false; PRE = null;
        Array.prototype.forEach.call(b.querySelectorAll('ins.wf-ed'), function (x) {                    // Enter at the end of marked text copies the empty mark onto the new line: take it off (text that really was added stays marked)
          if (x.textContent) return; var p = x.parentNode; while (x.firstChild) p.insertBefore(x.firstChild, x); p.removeChild(x);
        });
        return;
      }
      if (!PRE || !b || isPlan(b)) return;
      var edit = PRE.block === b ? ST.edit : (/^delete/.test(PRE.type) && isOld(b, new Date()));      // a delete at the start of a line joins it to the one above: that one was edited
      Array.prototype.forEach.call(b.querySelectorAll('ins.wf-ed'), function (x) { if (!x.textContent) x.remove(); });      // an undo can leave an empty mark
      if (!edit) return;
      var d = new Date(), t = hhmm(d), changed = stampEdit(b, d);
      if (PRE.type === 'insertText' && PRE.data && !PRE.composing && !e.isComposing) markInserted(b, PRE.data, t);
      if (changed) _wfDocDebouncedSave();
    } catch (x) { if (window.console) console.warn('wf-edit-stamps:', x && x.message ? x.message : x); }
    PRE = null;
  }, true);

  /* ---- 3. hovering the pencil time underlines the added text ---- */
  var hot = null, hotHost = null, ticking = false, lastEv = null;
  function setHot(b, host) {
    if (hot === b) return;
    if (hot) { hot.classList.remove('wf-ed-hot', 'wf-ed-all'); }
    if (hotHost) hotHost.classList.remove('wf-ed-help');
    hot = b; hotHost = host || null;
    if (hot) { hot.classList.add('wf-ed-hot'); if (!hot.querySelector('ins.wf-ed')) hot.classList.add('wf-ed-all'); if (hotHost) hotHost.classList.add('wf-ed-help'); }
  }
  function over(e) {
    var host = e.target && e.target.closest ? e.target.closest('#wf-doc, .wf-read-day-body') : null;
    if (!host || window.innerWidth <= 640) { setHot(null); return; }
    var blocks = host.querySelectorAll(':scope > [data-te]');
    for (var i = 0; i < blocks.length; i++) {
      var b = blocks[i], r = b.getBoundingClientRect();
      if (e.clientX < r.left - 62 || e.clientX > r.left - 2 || e.clientY < r.top - 2 || e.clientY > r.bottom + 2) continue;      // the column beside this block
      var lh = parseFloat(getComputedStyle(b, '::before').lineHeight) || 12, top = r.top + 2 + (b.hasAttribute('data-ts') ? lh : 0);
      if (e.clientY >= top - 3 && e.clientY <= top + lh + 3) { setHot(b, host); return; }
    }
    setHot(null);
  }
  document.addEventListener('mousemove', function (e) { lastEv = e; if (ticking) return; ticking = true; requestAnimationFrame(function () { ticking = false; try { over(lastEv); } catch (x) { /* no hover this time */ } }); }, { passive: true });
  document.addEventListener('mouseout', function (e) { if (!e.relatedTarget) setHot(null); });      // the pointer left the window
  window.addEventListener('blur', function () { setHot(null); });

  (function css() {
    if (document.getElementById('wf-edit-css')) return; var st = document.createElement('style'); st.id = 'wf-edit-css';
    var gut = 'position:absolute;left:-60px;top:2px;width:50px;text-align:right;color:#a89e91;font-family:"SF Mono",Monaco,Consolas,monospace;font-size:11px;line-height:12px;padding-right:6px;pointer-events:none;user-select:none;white-space:pre;';
    st.textContent =
      '#wf-doc [data-te], .wf-read-day-body [data-te]{position:relative}' +
      '#wf-doc [data-te]::before, .wf-read-day-body [data-te]::before{' + gut + '}' +
      '#wf-doc [data-ts][data-te]::before, .wf-read-day-body [data-ts][data-te]::before{content:attr(data-ts) "\\A' + PENCIL + '" attr(data-te)}' +
      '#wf-doc [data-ts][data-te][data-te-d]::before, .wf-read-day-body [data-ts][data-te][data-te-d]::before{content:attr(data-ts) "\\A' + PENCIL + '" attr(data-te-d)}' +
      '#wf-doc [data-te]:not([data-ts])::before, .wf-read-day-body [data-te]:not([data-ts])::before{content:"' + PENCIL + '" attr(data-te)}' +
      '#wf-doc [data-te][data-te-d]:not([data-ts])::before, .wf-read-day-body [data-te][data-te-d]:not([data-ts])::before{content:"' + PENCIL + '" attr(data-te-d)}' +
      'ins.wf-ed{text-decoration:none}' +
      '.wf-ed-hot ins.wf-ed{text-decoration:underline;text-decoration-color:#5b7a5e;text-decoration-thickness:2px;text-underline-offset:3px;background:rgba(91,122,94,.18);border-radius:2px}' +
      '.wf-ed-hot.wf-ed-all{background:rgba(91,122,94,.10)}' +
      '#wf-doc.wf-ed-help, .wf-read-day-body.wf-ed-help{cursor:help}' +
      /* narrow screens (reading on the phone): the column is hidden, so the times become a small line above each block and the added text stays faintly underlined */
      '@media (max-width:640px){' +
        'div.wf-read-day-body [data-ts]::before, div.wf-read-day-body [data-te]::before{display:block;position:static;width:auto;text-align:left;padding:0 0 2px;font-size:10.5px;line-height:12px;white-space:normal}' +
        'div.wf-read-day-body [data-ts][data-te]::before{content:attr(data-ts) "  ' + PENCIL + '" attr(data-te)}' +
        'div.wf-read-day-body [data-ts][data-te][data-te-d]::before{content:attr(data-ts) "  ' + PENCIL + '" attr(data-te-d)}' +
        'div.wf-read-day-body [data-te]:not([data-ts])::before{content:"' + PENCIL + '" attr(data-te)}' +
        'div.wf-read-day-body [data-te][data-te-d]:not([data-ts])::before{content:"' + PENCIL + '" attr(data-te-d)}' +
        'div.wf-read-day-body ins.wf-ed{text-decoration:underline dotted #5b7a5e;text-underline-offset:3px}' +
      '}';
    document.head.appendChild(st);
  })();
})();
/* END (wf-edit-stamps) */

/* BEGIN (protocol-organise-run) */
(function () {
  if (typeof wfShowProtoPicker !== 'function' || typeof wfPickerFilter !== 'function') { if (window.console) console.warn('protocol-organise-run: not installed, the run picker was not found'); return; }
  /* "Run a protocol" on the Workflow page: the protocol list is grouped (General / Project: x / Unsorted / One-off write-ups, newest first) instead of one flat list, there is a scope drop-down next to the
     search box (All / General / a project / One-off / Unsorted), and picking a protocol that belongs to a project pre-selects that project as the run's Notebook group when none is chosen yet.
     The grouping comes from window._protoOrg (the protocol-organise block in protocols.js); without it the original flat list stays. */
  var SC = 'all';
  function E(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function fill() {
    var sel = document.getElementById('wf-pk-sel'), O = window._protoOrg; if (!sel || !O) return;
    var q = ((document.getElementById('wf-pk-q') || {}).value || '').trim().toLowerCase(), list = S.protocols || [], by = O.model(list).byId, keep = sel.value;
    var secs = O.sections(list, SC, q);
    sel.innerHTML = secs.map(function (sc) {
      return '<optgroup label="' + E(sc.title) + '">' + sc.items.map(function (p) { return '<option value="' + p.id + '">' + E(p.title) + (O.scopeOf(p) === 'oneoff' && p.day && p.title.indexOf(O.dayLabel(p.day)) < 0 ? ' \u00b7 ' + E(O.dayLabel(p.day)) : '') + '</option>'; }).join('') + '</optgroup>';
    }).join('') || '<option disabled>Nothing matches</option>';
    if (keep) sel.value = keep;
  }
  function setup() {
    var sel = document.getElementById('wf-pk-sel'), q = document.getElementById('wf-pk-q'), O = window._protoOrg; if (!sel || !q || !O) return;
    sel.size = 7;
    if (!document.getElementById('wf-pk-scope')) {
      var s = document.createElement('select'); s.id = 'wf-pk-scope'; s.setAttribute('aria-label', 'Show protocols'); s.style.cssText = 'border:1px solid #d5cec0;border-radius:4px;background:#faf8f4;font-family:inherit;font-size:13px;padding:5px 6px;max-width:42%';
      var opts = O.scopeOptions(S.protocols || []); if (!opts.some(function (o) { return o[0] === SC; })) SC = 'all';
      s.innerHTML = opts.map(function (o) { return '<option value="' + E(o[0]) + '"' + (o[0] === SC ? ' selected' : '') + '>' + E(o[1]) + '</option>'; }).join('');
      s.onchange = function () { SC = s.value; fill(); };
      q.parentNode.insertBefore(s, q.nextSibling);
    }
    sel.addEventListener('change', function () {                               // a project protocol suggests its project as the run's group
      var p = (S.protocols || []).filter(function (x) { return String(x.id) === sel.value; })[0], g = document.getElementById('wf-pk-group');
      if (p && p.project && g && !g.value && Array.prototype.some.call(g.options, function (o) { return o.value === p.project; })) { g.value = p.project; if (typeof wfPickerGroupChanged === 'function') wfPickerGroupChanged(); }
    });
    fill();
  }
  var o = wfShowProtoPicker;
  wfShowProtoPicker = async function () { var r = await o.apply(this, arguments); try { setup(); } catch (e) { if (window.console) console.warn('protocol-organise-run:', e && e.message ? e.message : e); } return r; };
  wfPickerFilter = function () { try { fill(); } catch (e) { /* the list stays as it was */ } };
})();
/* END (protocol-organise-run) */

/* BEGIN (pipeline-run-hooks) */
(function () {
  /* The Workflow side of the pipeline link (pipeline-run-hooks); the server side is features/pipeline_plus.
     * When a protocol run is saved ("Save & complete"), it is matched to a pipeline stage: a stage the person linked by hand while it ran is completed; otherwise the stage with the same protocol, the same project (or
       the pipeline's name) and the DNA it names among what the run used (the run's fields: primers, template ...) is ticked off. Several equally good stages: the person is asked which; none: nothing is guessed.
     * Each active run in Workflow's side panel gets a small "link to a pipeline stage" control (manual).
     * A saved run's block in the day document carries a link back to the stage (a plain <a class="wf-pl-link" href="#pipeline/PID/SID">: the sanitiser keeps those); clicking it opens the stage in Pipeline.
     * "Run a protocol" lists the stages that are ready to run (planner): one click starts that protocol in that stage's project and plans the link. */
  function E(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  var CTX = {}, TIMER = null;

  function flat(v, out, depth) {                                       // every short text a run's fields hold: scalars, repeat rows, the DNA names picked
    if (v == null || depth > 5) return;
    if (typeof v === 'string' || typeof v === 'number') { var t = String(v).trim(); if (t && t.length <= 60) out.push(t); return; }
    if (Array.isArray(v)) { v.forEach(function (x) { flat(x, out, depth + 1); }); return; }
    if (typeof v === 'object') Object.keys(v).forEach(function (k) {
      if (k === '__dna') { Object.keys(v[k] || {}).forEach(function (f) { var e = v[k][f]; if (e && e.name) out.push(String(e.name)); }); return; }
      if (k.indexOf('__') === 0) return; flat(v[k], out, depth + 1);
    });
  }
  function usesOf(meta) { var out = []; flat(meta || {}, out, 0); var seen = {}; return out.filter(function (x) { if (seen[x]) return false; seen[x] = 1; return true; }); }

  async function runCtx(runId) {
    var rs = null;
    try { if (typeof _getRunByIdLocal === 'function' && runId) { var l = _getRunByIdLocal(runId); if (l) rs = { runId: l.runId, protocol: l.protocol, group_name: l.group_name, metadata: l.metadata || {} }; } } catch (e) { /* try the others */ }
    if (!rs && !runId && typeof _scratchProtoRun !== 'undefined' && _scratchProtoRun) rs = { runId: _scratchProtoRun.runId, protocol: _scratchProtoRun.protocol, group_name: _scratchProtoRun.group_name, metadata: _scratchProtoRun.metadata || {} };
    if (!rs) {
      try {
        var d = await api('GET', '/api/active-runs'), r = (d.runs || []).find(function (x) { return x.run_id === runId; });
        if (r) { var meta = {}, pr = {}; try { meta = JSON.parse(r.metadata_values || '{}') || {}; } catch (e) { /* none */ } try { pr = JSON.parse(r.protocol_json || '{}'); } catch (e) { /* none */ } rs = { runId: r.run_id, protocol: pr, group_name: r.group_name, metadata: meta }; }
      } catch (e) { /* no run */ }
    }
    return rs;
  }

  async function afterSave(ctx) {
    var gone = true; try { var d = await api('GET', '/api/active-runs'); gone = !(d.runs || []).some(function (r) { return r.run_id === ctx.runId; }); } catch (e) { /* assume saved */ }
    if (!gone) return;                                                  // the save failed: nothing to link yet
    var pid = ctx.protocol && ctx.protocol.id; if (!pid) return;
    var r = await api('POST', '/api/pipeline-links/run-finished', { run_key: 'run_' + ctx.runId, protocol_id: pid, protocol_title: ctx.protocol.title || '', project: ctx.group_name || '', values: usesOf(ctx.metadata), run_date: (typeof todayLocal === 'function' ? todayLocal() : '') });
    if (r.status === 'linked') { var l = r.links[0]; toast('Ticked off in Pipeline: ' + l.pipeline + ' \u203a ' + l.step + (r.how === 'auto' ? ' (matched automatically)' : '')); }
    else if (r.status === 'ambiguous') chooser(ctx, r.candidates);
    else if (r.status === 'none' && r.candidates && r.candidates.length) toast('Not linked to a pipeline stage (' + r.candidates.length + ' use this protocol, but not in this project with this DNA). Link it from Pipeline \u203a the stage \u203a Link a run.');
  }
  function chooser(ctx, cands) {
    var ov = document.createElement('div'); ov.id = 'wf-pl-choose'; ov.style.cssText = 'position:fixed;inset:0;background:rgba(40,36,30,.45);z-index:9500;display:flex;align-items:center;justify-content:center;padding:14px';
    ov.innerHTML = '<div style="background:#fffdf9;border-radius:10px;max-width:520px;width:100%;padding:16px 18px;box-shadow:0 12px 40px rgba(0,0,0,.35);font-size:13px;color:#4a4139"><div style="font-size:15px;font-weight:600;margin-bottom:4px">Which pipeline stage was this run?</div><div style="color:#8a7f72;font-size:12px;margin-bottom:8px">\u201C' + E(ctx.protocol.title || '') + '\u201D fits more than one stage equally well, so nothing was guessed.</div>' +
      cands.map(function (c, i) { return '<div style="display:flex;gap:8px;align-items:center;padding:5px 0;border-top:1px solid #f0ebe3"><span style="flex:1"><b>' + E(c.pipeline) + ' \u203a ' + E(c.name) + '</b>' + (c.uses && c.uses.length ? '<div style="color:#8a7f72;font-size:11px">' + E(c.uses.join(', ')) + '</div>' : '') + '</span><button class="btn primary" data-i="' + i + '" style="padding:4px 10px;font-size:12px">Link and tick off</button></div>'; }).join('') +
      '<div style="text-align:right;margin-top:10px"><button class="btn" id="wf-pl-skip">Leave unlinked</button></div></div>';
    document.body.appendChild(ov); ov.querySelector('#wf-pl-skip').onclick = function () { ov.remove(); };
    ov.querySelectorAll('button[data-i]').forEach(function (b) {
      b.onclick = async function () {
        var c = cands[parseInt(b.getAttribute('data-i'), 10)];
        try { var r = await api('POST', '/api/pipeline-links/link', { step_id: c.step_id, run_key: 'run_' + ctx.runId, state: 'done', mode: 'manual', protocol_id: ctx.protocol.id, protocol_title: ctx.protocol.title || '', project: ctx.group_name || '', uses: usesOf(ctx.metadata), run_date: (typeof todayLocal === 'function' ? todayLocal() : '') }); toast('Ticked off in Pipeline: ' + r.pipeline + ' \u203a ' + r.step); ov.remove(); } catch (e) { toast('Could not link it', true); }
      };
    });
  }

  /* ---- the control on an active run's card ---- */
  async function populate() {
    var els = document.querySelectorAll('.wf-run-pl:not([data-done])');
    for (var i = 0; i < els.length; i++) {
      var el = els[i], id = el.getAttribute('data-run'), c = CTX[id]; if (!c) continue; el.setAttribute('data-done', '1');
      try {
        var links = (await api('GET', '/api/pipeline-links?run_key=' + encodeURIComponent('run_' + id))).links || [];
        if (links.length) { var l = links[0]; el.innerHTML = '<span style="color:#3d6b4f">\u26D3 ' + E(l.pipeline_name || 'Pipeline') + ' \u203a ' + E(l.step_name || '') + ' <span style="color:#8a7f72">(planned)</span></span> <a style="color:#c0392b;cursor:pointer;margin-left:6px" title="Remove the link" data-un="' + l.id + '">\u2715</a>'; el.querySelector('[data-un]').onclick = async function () { await api('DELETE', '/api/pipeline-links/' + this.getAttribute('data-un')); el.removeAttribute('data-done'); populate(); }; continue; }
        var cs = (await api('GET', '/api/pipeline-links/candidates?protocol_id=' + c.protocol_id + '&project=' + encodeURIComponent(c.project) + '&uses=' + encodeURIComponent(c.uses.join(',')))).candidates || [];
        if (!cs.length) { el.style.display = 'none'; continue; }
        el.innerHTML = '<select style="width:100%;font-size:11px;padding:3px 4px;border:1px solid #d5cec0;border-radius:3px;background:#faf8f4"><option value="">\u26D3 Link to a pipeline stage\u2026</option>' + cs.map(function (x) { return '<option value="' + x.step_id + '">' + E(x.pipeline) + ' \u203a ' + E(x.name) + (x.auto ? '  \u2713 fits' : '') + '</option>'; }).join('') + '</select>';
        el.querySelector('select').onchange = async function () {
          if (!this.value) return;
          try { await api('POST', '/api/pipeline-links/link', { step_id: parseInt(this.value, 10), run_key: 'run_' + id, state: 'planned', mode: 'manual', protocol_id: c.protocol_id, protocol_title: c.title, project: c.project, uses: c.uses }); toast('Linked: the stage is ticked off when you save this run'); } catch (e) { toast('Could not link it', true); }
          el.removeAttribute('data-done'); populate();
        };
      } catch (e) { el.style.display = 'none'; }
    }
  }

  /* ---- the planner in "Run a protocol" ---- */
  async function plannerInto() {
    var wrap = document.getElementById('wf-proto-picker-wrap'), box = wrap && wrap.firstElementChild; if (!box || document.getElementById('wf-pl-plan')) return;
    var grp = (document.getElementById('wf-group') || {}).value || '', data = await api('GET', '/api/pipeline-links/ready?project=' + encodeURIComponent(grp)), items = (data.steps || []).slice(0, 8); if (!items.length || document.getElementById('wf-pl-plan')) return;
    window._plPlan = items;
    box.insertAdjacentHTML('afterbegin', '<div id="wf-pl-plan" style="border:1px solid #cfe0cf;background:#f4f9f4;border-radius:6px;padding:8px 10px;margin-bottom:10px"><div style="font-size:.72rem;letter-spacing:.12em;text-transform:uppercase;color:#3d6b4f;margin-bottom:4px">Planned in your pipelines (ready to run)</div>' +
      items.map(function (it, i) { return '<div style="display:flex;gap:8px;align-items:center;padding:3px 0"><span style="flex:1;font-size:12.5px"><b>' + E(it.protocol_title) + '</b>' + (it.uses.length ? ' \u00B7 ' + E(it.uses.join(', ')) : '') + '<span style="color:#8a7f72;font-size:11px;display:block">' + E(it.pipeline) + ' \u203a ' + E(it.name) + ' \u00B7 ' + E(it.project) + '</span></span><button class="btn" style="padding:3px 9px;font-size:12px;color:#3d6b4f" onclick="_plRunPlanned(' + i + ')">\u25B6 Run this</button></div>'; }).join('') + '</div>');
  }
  window._plRunPlanned = async function (i) {
    var it = (window._plPlan || [])[i], sel = document.getElementById('wf-pk-sel'), g = document.getElementById('wf-pk-group'); if (!it || !sel || !g) return;
    sel.value = String(it.protocol_id); if (sel.value !== String(it.protocol_id)) { toast('That protocol is not in the list', true); return; }
    if (!Array.prototype.some.call(g.options, function (o) { return o.value === it.project; })) { var op = document.createElement('option'); op.value = it.project; op.textContent = it.project; g.appendChild(op); }
    g.value = it.project; wfLaunchProtoRun();                           // the usual start (notes the start in today's document and opens the run)
    var rs = (typeof _scratchProtoRun !== 'undefined') ? _scratchProtoRun : null;
    if (rs && rs.runId) { try { await api('POST', '/api/pipeline-links/link', { step_id: it.step_id, run_key: 'run_' + rs.runId, state: 'planned', mode: 'manual', protocol_id: it.protocol_id, protocol_title: it.protocol_title, project: it.project, uses: it.uses }); } catch (e) { /* the run still started */ } }
    toast('Run started for \u201C' + it.name + '\u201D' + (it.uses.length ? '. Use: ' + it.uses.join(', ') : '') + '. It ticks the stage off when you save it.');
  };

  /* ---- the link back from a run's block ---- */
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a.wf-pl-link'); if (!a) return; var m = /#pipeline\/(\d+)\/(\d+)/.exec(a.getAttribute('href') || ''); if (!m || typeof window.plOpenStep !== 'function') return;
    e.preventDefault(); e.stopPropagation(); window.plOpenStep(parseInt(m[1], 10), parseInt(m[2], 10));
  }, true);
  (function css() { if (document.getElementById('wf-pl-css')) return; var st = document.createElement('style'); st.id = 'wf-pl-css'; st.textContent = 'a.wf-pl-link{color:#3d6b4f;text-decoration:underline;cursor:pointer;font-size:12px}'; document.head.appendChild(st); })();

  /* ---- in the run itself: which pipeline stage it is planned for, and the DNA to use ---- */
  var BN = {};
  async function bannerFor(runId) {
    if (BN[runId] && BN[runId].h && Date.now() - BN[runId].t < 4000) return BN[runId].h;          // only a banner is remembered, and only briefly: a link made a moment later must still show
    var h = ''; try {
      var l = ((await api('GET', '/api/pipeline-links?run_key=' + encodeURIComponent('run_' + runId))).links || []).filter(function (x) { return x.state === 'planned'; })[0];
      if (l) { var uses = []; try { uses = JSON.parse(l.uses || '[]'); } catch (e) { /* none */ }
        h = '<div class="pl-run-banner" style="background:#f4f9f4;border:1px solid #cfe0cf;border-radius:6px;padding:7px 11px;margin-bottom:10px;font-size:12.5px;color:#3d6b4f">\u26D3 Planned in your pipeline: <b>' + E(l.pipeline_name || '') + ' \u203a ' + E(l.step_name || '') + '</b>' + (uses.length ? ' \u00B7 use ' + uses.map(function (u) { return '<code class="pl-use" title="Click to copy" style="background:#e6efe6;padding:1px 6px;border-radius:3px;cursor:pointer">' + E(u) + '</code>'; }).join(' ') : '') + '<span style="color:#8a7f72"> \u00B7 saving this run ticks the stage off</span></div>'; }
    } catch (e) { /* no banner */ }
    if (h) BN[runId] = { t: Date.now(), h: h }; return h;
  }
  document.addEventListener('click', function (e) { var c = e.target.closest && e.target.closest('.pl-run-banner .pl-use'); if (!c) return; try { navigator.clipboard.writeText(c.textContent); toast('Copied ' + c.textContent); } catch (x) { /* copy by hand */ } });
  function install() {                                                  // after every script has run (the finish function lives in another file)
    if (typeof spSaveRunToEntry === 'function' && !spSaveRunToEntry.__pl) {
      var o = spSaveRunToEntry;
      spSaveRunToEntry = window.spSaveRunToEntry = async function (runId) {
        var ctx = null; try { ctx = await runCtx(runId); } catch (e) { /* no context: no link */ }
        var res = await o.apply(this, arguments); try { if (ctx) await afterSave(ctx); } catch (e) { /* the run itself is saved */ }
        return res;
      }; spSaveRunToEntry.__pl = true;
    }
    if (typeof _wfRenderRunCard === 'function' && !_wfRenderRunCard.__pl) {
      var oc = _wfRenderRunCard;
      _wfRenderRunCard = window._wfRenderRunCard = function (run) {
        var h = oc.apply(this, arguments); if (!h || !run || !run.runId || !run.protocol || !run.protocol.id) return h;
        CTX[run.runId] = { protocol_id: run.protocol.id, title: run.protocol.title || '', project: run.group_name || '', uses: usesOf(run.metadata || {}) };
        var i = h.lastIndexOf('</div>'); h = h.slice(0, i) + '<div class="wf-run-pl" data-run="' + E(run.runId) + '" style="margin-top:6px;font-size:11px"></div>' + h.slice(i);
        clearTimeout(TIMER); TIMER = setTimeout(populate, 40); return h;
      }; _wfRenderRunCard.__pl = true;
    }
    if (typeof _renderProtoRunInScratch === 'function' && !_renderProtoRunInScratch.__pl) {
      var orr = _renderProtoRunInScratch;
      _renderProtoRunInScratch = window._renderProtoRunInScratch = function (el) {
        var r = orr.apply(this, arguments); try { var id = (typeof _scratchProtoRun !== 'undefined' && _scratchProtoRun) ? _scratchProtoRun.runId : null; if (id && el) { var put = function (h) { if (h && el.isConnected && !el.querySelector('.pl-run-banner')) el.insertAdjacentHTML('afterbegin', h); return h; }; bannerFor(id).then(function (h) { if (!put(h)) setTimeout(function () { bannerFor(id).then(put); }, 1500); }); } /* once more a moment later: the link can be saved just after the run opens */ } catch (e) { /* no banner */ } return r;
      }; _renderProtoRunInScratch.__pl = true;
    }
    if (typeof wfShowProtoPicker === 'function' && !wfShowProtoPicker.__pl) {
      var op2 = wfShowProtoPicker;
      wfShowProtoPicker = window.wfShowProtoPicker = async function () { var r = await op2.apply(this, arguments); try { await plannerInto(); } catch (e) { /* the picker works without it */ } return r; }; wfShowProtoPicker.__pl = true;
    }
  }
  setTimeout(install, 0);
})();
/* END (pipeline-run-hooks) */

/* BEGIN (next-protocol) */
(function () {
  /* What next? (next-protocol). When a run is saved ("Save & complete") the app looks at the FINAL STEP: if it points at another protocol of yours ("Run transformation", "Run a gel to check the band",
     "Then colony PCR") it offers to start that protocol, in the same notebook group and subgroup, and if the run was ticked off a pipeline stage it also offers the pipeline stages that now follow.
     Nothing starts unless you choose it; "Not now" starts nothing. How a step is read (window._npDetect): the words of a protocol's title are looked for in the step (a close spelling counts: "transform"
     for "Transformation"); a step that names the whole title, or has a pointing word (run, start, then, next, proceed, check, verify, analyse ...) with a word of the title, counts; several protocols can fit
     ("run a PCR" fits Q5 PCR and Colony PCR): the best fit and those of the same project come first and you pick. */
  var STOP = {}; ('the and for with from into onto that this these those protocol protocols standard kit buffer method using use new old test one two') .split(' ').forEach(function (w) { STOP[w] = 1; });
  var CUE = /\b(run|start|begin|proceed|continue|move on|go on|then|next|perform|carry out|set up|follow(?:ed)? (?:by|with)|check|verify|confirm|analy[sz]e|assess|image|transform|screen)\b/i;
  function E(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function norm(s) { return String(s || '').toLowerCase().replace(/\([^)]*\)/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim(); }
  function words(s) { return norm(s).split(' ').filter(function (w) { return w.length >= 3 && !STOP[w]; }); }
  function wmatch(a, b) { if (a === b) return true; return Math.min(a.length, b.length) >= 5 && (a.indexOf(b) === 0 || b.indexOf(a) === 0); }

  window._npDetect = function (stepText, protocols, currentId, group) {
    var txt = norm(stepText); if (!txt) return []; var tw = txt.split(' '), cue = CUE.test(String(stepText)), out = [];
    (protocols || []).forEach(function (p) {
      if (p.id === currentId) return; var title = norm(p.title), pw = words(p.title); if (!title || !pw.length) return;
      var phrase = (' ' + txt + ' ').indexOf(' ' + title + ' ') >= 0, hit = pw.filter(function (w) { return tw.some(function (x) { return wmatch(x, w); }); }).length;
      if (!phrase && !hit) return; if (!(phrase || (cue && hit >= 1) || (hit === pw.length && pw.length >= 2))) return;
      var score = (phrase ? 5 : 0) + hit * 2 + (hit === pw.length ? 1 : 0) + (group && (p.project || '').toLowerCase() === String(group).toLowerCase() ? 0.5 : 0);
      out.push({ p: p, score: score });
    });
    out.sort(function (a, b) { return b.score - a.score || String(a.p.title).localeCompare(String(b.p.title)); }); return out.slice(0, 3);
  };

  async function runCtx(runId) {
    var rs = null;
    try { if (typeof _getRunByIdLocal === 'function' && runId) { var l = _getRunByIdLocal(runId); if (l) rs = { runId: l.runId, protocol: l.protocol, group_name: l.group_name, subgroup: l.subgroup || '', steps: l.steps || [] }; } } catch (e) { /* try the others */ }
    if (!rs && !runId && typeof _scratchProtoRun !== 'undefined' && _scratchProtoRun) rs = { runId: _scratchProtoRun.runId, protocol: _scratchProtoRun.protocol, group_name: _scratchProtoRun.group_name, subgroup: _scratchProtoRun.subgroup || '', steps: _scratchProtoRun.steps || [] };
    if (!rs) { try { var d = await api('GET', '/api/active-runs'), r = (d.runs || []).find(function (x) { return x.run_id === runId; }); if (r) { var pr = {}, st = []; try { pr = JSON.parse(r.protocol_json || '{}'); } catch (e) { /* none */ } try { st = JSON.parse(r.steps_json || '[]'); } catch (e) { /* none */ } rs = { runId: r.run_id, protocol: pr, group_name: r.group_name, subgroup: r.subgroup || '', steps: st }; } } catch (e) { /* no run */ } }
    return rs;
  }
  function lastStep(steps) { for (var i = (steps || []).length - 1; i >= 0; i--) { var t = steps[i] && steps[i].text; if (t && String(t).trim()) return String(t); } return ''; }

  async function offer(ctx) {
    var gone = true; try { var d = await api('GET', '/api/active-runs'); gone = !(d.runs || []).some(function (r) { return r.run_id === ctx.runId; }); } catch (e) { /* assume saved */ }
    if (!gone || !ctx.protocol || !ctx.protocol.id) return;
    var all = (typeof S !== 'undefined' && S.protocols && S.protocols.length) ? S.protocols : ((await api('GET', '/api/protocols')).protocols || []), sugg = {}, order = [];
    var add = function (p, why, extra) { var k = String(p.id); if (!sugg[k]) { sugg[k] = { p: p, why: [], extra: null }; order.push(k); } sugg[k].why.push(why); if (extra) sugg[k].extra = extra; };
    var last = lastStep(ctx.steps);
    window._npDetect(last, all, ctx.protocol.id, ctx.group_name).forEach(function (m) { add(m.p, 'the last step says \u201C' + (last.length > 90 ? last.slice(0, 88) + '\u2026' : last) + '\u201D'); });
    try {                                                              // protocols the person set by hand as "next" for this one
      var me = all.filter(function (x) { return x.id === ctx.protocol.id; })[0], mine = me ? JSON.parse(me.next_ids || '[]') : [];
      mine.forEach(function (id) { var p = all.filter(function (x) { return x.id === id; })[0]; if (p) add(p, 'you set this as next after \u201C' + (me.title || '') + '\u201D'); });
    } catch (e) { /* no manual list */ }
    try {                                                              // the stages that follow the one this run was ticked off
      var links = ((await api('GET', '/api/pipeline-links?run_key=' + encodeURIComponent('run_' + ctx.runId))).links || []).filter(function (l) { return l.state === 'done'; });
      for (var i = 0; i < links.length; i++) {
        var rd = (await api('GET', '/api/pipeline-links/ready?after_step=' + links[i].step_id)).steps || [];
        rd.forEach(function (it) { var p = all.filter(function (x) { return x.id === it.protocol_id; })[0]; if (p) add(p, 'next in your pipeline: ' + it.pipeline + ' \u203a ' + it.name, it); });
      }
    } catch (e) { /* no pipeline: the text suggestions stand */ }
    if (!order.length) return;
    for (var w = 0; w < 200 && document.getElementById('wf-pl-choose'); w++) await new Promise(function (r) { setTimeout(r, 400); });      // the pipeline question first, if there is one
    show(ctx, order.map(function (k) { return sugg[k]; }));
  }
  function show(ctx, list) {
    var old = document.getElementById('wf-next-proto'); if (old) old.remove();
    var ov = document.createElement('div'); ov.id = 'wf-next-proto'; ov.style.cssText = 'position:fixed;inset:0;background:rgba(40,36,30,.45);z-index:9400;display:flex;align-items:center;justify-content:center;padding:14px';
    ov.innerHTML = '<div style="background:#fffdf9;border-radius:10px;max-width:540px;width:100%;padding:16px 18px;box-shadow:0 12px 40px rgba(0,0,0,.35);font-size:13px;color:#4a4139"><div style="font-size:15px;font-weight:600;margin-bottom:2px">\u2713 Saved. What next?</div><div style="color:#8a7f72;font-size:12px;margin-bottom:8px">Nothing starts unless you choose it. A new run opens in <b>' + E(ctx.group_name || 'Protocols') + '</b>' + (ctx.subgroup ? ' / ' + E(ctx.subgroup) : '') + '.</div>' +
      list.map(function (s, i) { return '<div style="display:flex;gap:8px;align-items:center;padding:7px 0;border-top:1px solid #f0ebe3"><span style="flex:1"><b>' + E(s.p.title) + '</b><span style="display:block;color:#8a7f72;font-size:11.5px">' + s.why.map(E).join(' \u00B7 ') + '</span></span><button class="btn primary" data-i="' + i + '" style="padding:4px 11px;font-size:12px">\u25B6 Start</button></div>'; }).join('') +
      '<div style="text-align:right;margin-top:10px"><button class="btn" id="wf-np-no">Not now</button></div></div>';
    document.body.appendChild(ov); ov.querySelector('#wf-np-no').onclick = function () { ov.remove(); }; ov.onclick = function (e) { if (e.target === ov) ov.remove(); };
    ov.querySelectorAll('button[data-i]').forEach(function (b) { b.onclick = function () { start(ctx, list[parseInt(b.getAttribute('data-i'), 10)]); ov.remove(); }; });
  }
  async function start(ctx, s) {
    if (typeof spLaunchRunDirect !== 'function') { toast('That protocol could not be started from here', true); return; }
    var group = (s.extra && s.extra.project) || ctx.group_name || 'Protocols'; spLaunchRunDirect(s.p, group, ctx.subgroup || '');
    if (window._spPrefillUses && (s.extra && s.extra.uses) && s.extra.uses.length) window._spPrefillUses(s.extra.uses).then(function (n) { if (n) toast('Filled ' + n + ' DNA field' + (n === 1 ? '' : 's') + ' from the pipeline stage'); }, function () { /* the run is open anyway */ });
    var rs = (typeof _scratchProtoRun !== 'undefined') ? _scratchProtoRun : null;
    try { var n = new Date(), hh = String(n.getHours()).padStart(2, '0'), mm = String(n.getMinutes()).padStart(2, '0'); await api('POST', '/api/workflow/document/append', { html: '<p class="wf-block wf-protocol"><span class="wf-time" contenteditable="false">' + hh + ':' + mm + '</span> <strong>\u25B6 Started protocol:</strong> ' + E(s.p.title) + '</p>', groups: [group] }); } catch (e) { /* the run still starts */ }
    if (s.extra && rs && rs.runId) { try { await api('POST', '/api/pipeline-links/link', { step_id: s.extra.step_id, run_key: 'run_' + rs.runId, state: 'planned', mode: 'manual', protocol_id: s.p.id, protocol_title: s.p.title, project: s.extra.project, uses: s.extra.uses || [] }); } catch (e) { /* the run still starts */ } }
    toast('Started \u201C' + s.p.title + '\u201D in ' + group + (s.extra && s.extra.uses && s.extra.uses.length ? '. Use: ' + s.extra.uses.join(', ') : '')); if (typeof setView === 'function') setView('scratch');
  }

  function install() {                                                  // after the pipeline hooks, so this runs once the run is saved and matched
    if (typeof spSaveRunToEntry === 'function' && !spSaveRunToEntry.__np) {
      var o = spSaveRunToEntry;
      spSaveRunToEntry = window.spSaveRunToEntry = async function (runId) {
        var ctx = null; try { ctx = await runCtx(runId); } catch (e) { /* no context: no offer */ }
        var res = await o.apply(this, arguments); try { if (ctx) await offer(ctx); } catch (e) { /* the run itself is saved */ }
        return res;
      }; spSaveRunToEntry.__np = true;
    }
  }
  setTimeout(install, 0);
})();
/* END (next-protocol) */

/* BEGIN (day-plan) */
(function () {
  if (typeof renderWorkflow !== 'function' || typeof api !== 'function' || typeof todayLocal !== 'function') { if (window.console) console.warn('day-plan: not installed, the Workflow page was not found'); return; }
  /* Planning ahead (day-plan). A panel at the top of the Workflow and Planning tabs shows the plan for the day you are looking at.
     * You can now open FUTURE days (Next \u2192 and the calendar work beyond today); a future day opens on the Planning tab, and the Planning tab's [] lines are planned for THAT day (they used to be pinned to today).
     * "+ Protocol" plans a protocol for the day (project, the DNA it uses, a note; or pick a ready pipeline stage), "+ task" plans anything else; "Plan another day" jumps to any day.
     * When the day arrives the same panel is the work list: a protocol has a \u25B6 Run button (it starts the run in its project, notes the start in the day, and, for a pipeline stage, plans the stage's link);
       everything else has a tick box (ticking logs a done line in the day, as on the Reminders page). Saving the run ticks the protocol off; a run started some other way is matched to the ONE open plan item for that
       protocol and project that day. Items still open from earlier days come forward to today (the existing rollover) with "from <day>". This is the same plan as the Reminders page's "Today's plan".
     Server: features/day_plan (plan_type / protocol_id / plan_uses / run_key on the reminders rows with kind 'daily_plan'). */
  var DP = { date: null, items: [], upcoming: [], loaded: false, busy: false };
  function E(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function say(m, bad) { if (typeof toast === 'function') toast(m, !!bad); }
  function iso(d) { return d.toISOString().slice(0, 10); }
  function addDays(s, n) { var d = new Date(s + 'T12:00:00'); d.setDate(d.getDate() + n); return iso(d); }
  function nice(s) { var d = new Date(s + 'T12:00:00'); return isNaN(d.getTime()) ? s : d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }); }
  function short(s) { var d = new Date(s + 'T12:00:00'); return isNaN(d.getTime()) ? s : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }); }
  window._dpMaxDate = function () { return addDays(todayLocal(), 120); };
  function usesOf(it) { try { var a = JSON.parse(it.plan_uses || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } }
  function isProto(it) { return it.plan_type === 'protocol'; }
  function onWorkflow() { return typeof S !== 'undefined' && S.view === 'workflow' && (typeof _workflowMode === 'undefined' || _workflowMode !== 'read') && !!document.querySelector('.wf-doc-main'); }
  function showHere() { return onWorkflow() && (typeof _wfActiveTab === 'undefined' || _wfActiveTab === 'workflow' || _wfActiveTab === 'planning'); }

  (function css() {
    if (document.getElementById('dp-css')) return; var st = document.createElement('style'); st.id = 'dp-css';
    st.textContent = '#wf-dayplan{background:#fffdf9;border:1px solid #d9d2c4;border-left:4px solid #5b7aa0;border-radius:8px;padding:10px 14px;margin-bottom:12px;font-size:13px;color:#4a4139}#wf-dayplan.future{border-left-color:#b9770e;background:#fffaf0}' +
      '.dp-h{display:flex;gap:10px;align-items:baseline;flex-wrap:wrap;margin-bottom:6px}.dp-t{font-weight:700;font-size:13.5px}.dp-n{color:#8a7f72;font-size:12px}.dp-tools{margin-left:auto;display:flex;gap:6px;align-items:center;flex-wrap:wrap}' +
      '.dp-b{padding:3px 10px;border:1px solid #d5cec0;border-radius:4px;background:#faf8f4;cursor:pointer;font:inherit;font-size:12px;color:#4a4139}.dp-b:hover{background:#f0ebe3}.dp-date{padding:2px 6px;border:1px solid #d5cec0;border-radius:4px;font:inherit;font-size:12px;background:#fff}' +
      '.dp-note{background:#fdf3e1;border:1px solid #ecc983;color:#7a5a1a;border-radius:6px;padding:5px 10px;font-size:12px;margin-bottom:6px}.dp-up{font-size:12px;color:#8a7f72;margin-bottom:6px}.dp-up a{cursor:pointer;color:#3d6b4f;margin-right:10px;text-decoration:underline}' +
      '.dp-r{display:flex;gap:9px;align-items:flex-start;padding:5px 0;border-top:1px solid #f0ebe3}.dp-r.done .dp-tx{text-decoration:line-through;color:#a39a8c}.dp-x{flex:1;min-width:0;line-height:1.45}.dp-cb{width:17px;height:17px;margin-top:2px;accent-color:#5b7a5e;cursor:pointer}' +
      '.dp-run{padding:3px 11px;border:1px solid #5b7a5e;border-radius:4px;background:#5b7a5e;color:#fff;cursor:pointer;font:inherit;font-size:12px;white-space:nowrap}.dp-run:hover{background:#4a6a4d}.dp-ck{display:inline-flex;width:17px;height:17px;border:1.5px solid #b5aca0;border-radius:4px;align-items:center;justify-content:center;font-size:11px;color:#fff;margin-top:2px;flex:0 0 auto}.dp-ck.on{background:#5b7a5e;border-color:#5b7a5e}' +
      '.dp-chip{display:inline-block;background:#eef2f7;color:#456;border-radius:10px;padding:0 7px;font-size:11px;margin-left:6px}.dp-chip.p{background:#e6efe6;color:#3d6b4f}.dp-chip.c{background:#fdf0dc;color:#8a5a12}.dp-use{background:#e6efe6;padding:0 5px;border-radius:3px;font-size:11px;margin-left:4px}.dp-sub{display:block;color:#8a7f72;font-size:11.5px}' +
      '.dp-a{display:flex;gap:2px}.dp-a button{border:none;background:none;cursor:pointer;color:#a39a8c;font-size:13px;padding:1px 5px;border-radius:3px}.dp-a button:hover{background:rgba(0,0,0,.07);color:#4a4139}.dp-add{display:flex;gap:6px;margin-top:6px}.dp-add input{flex:1;padding:5px 8px;border:1px solid #d5cec0;border-radius:5px;font:inherit;font-size:12.5px;background:#fff}' +
      '#dp-modal{position:fixed;inset:0;background:rgba(40,36,30,.45);z-index:9000;display:flex;align-items:center;justify-content:center;padding:14px}#dp-modal .box{background:#fffdf9;border-radius:10px;width:min(520px,100%);max-height:92vh;overflow:auto;padding:16px 18px;box-shadow:0 12px 40px rgba(0,0,0,.35);font-size:13px;color:#4a4139}' +
      '#dp-modal h3{margin:0 0 8px;font-size:16px}#dp-modal label{display:block;font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:#8a7f72;margin:9px 0 3px}#dp-modal input,#dp-modal select{width:100%;box-sizing:border-box;padding:6px 8px;border:1px solid #d5cec0;border-radius:5px;font:inherit;background:#fff}#dp-modal .row{display:flex;gap:8px;justify-content:flex-end;margin-top:14px}' +
      '#dp-modal .rd{display:flex;gap:8px;align-items:center;padding:5px 0;border-top:1px solid #f0ebe3;font-size:12.5px}#dp-modal .rd span{flex:1}@media (max-width:640px){.dp-tools{margin-left:0}.dp-run{padding:6px 12px}}';
    document.head.appendChild(st);
  })();

  /* ---- data ---- */
  async function load() {
    var d = _workflowDate; if (d === todayLocal()) { try { await api('POST', '/api/daily-plan/rollover'); } catch (e) { /* the list still loads */ } }
    var r = await api('GET', '/api/daily-plan?date=' + encodeURIComponent(d)); DP.items = (r && r.items) || []; DP.date = d;
    try { DP.upcoming = ((await api('GET', '/api/day-plan/upcoming?days=30')).days || []).filter(function (x) { return x.date !== d; }); } catch (e) { DP.upcoming = []; }
    DP.loaded = true;
  }
  async function refresh() { try { await load(); } catch (e) { /* keep what is shown */ } draw(true); }

  /* ---- the panel ---- */
  function row(it) {
    var t = todayLocal(), future = DP.date > t, proto = isProto(it), u = usesOf(it), running = proto && it.run_key && !it.done, h = '<div class="dp-r' + (it.done ? ' done' : '') + '" data-id="' + it.id + '">';
    if (proto) h += it.done ? '<span class="dp-ck on" title="Done">\u2713</span>' : (future ? '<span class="dp-ck" title="Not yet: this day has not arrived"></span>' : (running ? '<button type="button" class="dp-run" data-dp="open" title="Go to the run">\u25B6 Open run</button>' : '<button type="button" class="dp-run" data-dp="run" title="Start this protocol now">\u25B6 Run</button>'));
    else h += '<input type="checkbox" class="dp-cb" data-dp="tick"' + (it.done ? ' checked' : '') + (future ? ' disabled title="Not yet: this day has not arrived"' : '') + ' aria-label="Done">';
    h += '<span class="dp-x"><span class="dp-tx">' + (proto ? '<b>' + E(it.text) + '</b>' : E(it.text)) + '</span>';
    if (it.group_name) h += '<span class="dp-chip p">' + E(it.group_name) + '</span>';
    u.forEach(function (x) { h += '<code class="dp-use">' + E(x) + '</code>'; });
    if (it.pipeline_step_id) h += '<span class="dp-chip" title="Part of a pipeline: saving the run ticks the stage off">\u26D3 pipeline</span>';
    if (it.carried_over_from && it.carried_over_from !== DP.date) h += '<span class="dp-chip c">from ' + E(short(it.carried_over_from)) + '</span>';
    if (running) h += '<span class="dp-sub">running now: saving the run ticks this off</span>';
    if (it.notes) h += '<span class="dp-sub">' + E(it.notes) + '</span>';
    h += '</span><span class="dp-a">' + (proto && !it.done && !future && !running ? '<button type="button" data-dp="pdone" title="Mark done without a run">\u2713</button>' : '') + (it.done ? '' : '<button type="button" data-dp="move" title="Move to another day">\uD83D\uDCC5</button>') + '<button type="button" data-dp="del" title="Remove from the plan">\u2715</button></span></div>';
    return h;
  }
  function html() {
    var t = todayLocal(), d = DP.date, future = d > t, items = DP.items, open = items.filter(function (i) { return !i.done; }).length, done = items.length - open;
    var h = '<div class="dp-h"><span class="dp-t">' + (d === t ? 'Planned for today' : (future ? 'Planning ahead' : 'Planned for this day')) + ' \u00B7 ' + E(nice(d)) + '</span><span class="dp-n">' + (items.length ? open + ' to do' + (done ? ', ' + done + ' done' : '') : 'nothing planned yet') + '</span>' +
      '<span class="dp-tools"><button type="button" class="dp-b" data-dp="proto">+ Protocol</button><button type="button" class="dp-b" data-dp="linkrun" title="Link a run you did on this day to a pipeline stage">\u26D3 Link a run</button><label style="font-size:12px;color:#8a7f72">Plan another day <input type="date" id="dp-goto" class="dp-date" min="' + t + '" max="' + window._dpMaxDate() + '"></label></span></div>';
    if (future) h += '<div class="dp-note">This day has not happened yet. When it arrives, protocols planned here get a \u25B6 Run button and everything else a tick box.</div>';
    if (DP.upcoming.length) h += '<div class="dp-up">Coming up: ' + DP.upcoming.slice(0, 8).map(function (x) { return '<a data-go="' + x.date + '">' + E(nice(x.date)) + ' \u00B7 ' + x.items + '</a>'; }).join('') + '</div>';
    h += items.map(row).join('');
    return h + '<div class="dp-add"><input id="dp-new" placeholder="+ add a task for this day and press Enter (or use + Protocol)" aria-label="Add a task"></div>';
  }
  function draw(force) {
    if (!showHere()) return; var main = document.querySelector('.wf-doc-main'), tabs = main && main.querySelector('.wf-doc-tabs'); if (!main || !tabs) return;
    var h = html(), panel = document.getElementById('wf-dayplan');
    if (!panel) { panel = document.createElement('div'); panel.id = 'wf-dayplan'; main.insertBefore(panel, tabs); }
    var cls = DP.date > todayLocal() ? 'future' : ''; if (panel.className !== cls) panel.className = cls;
    if (force || panel.getAttribute('data-h') !== h) { var keep = (document.getElementById('dp-new') || {}).value || '', hadFocus = document.activeElement && document.activeElement.id === 'dp-new'; panel.setAttribute('data-h', h); panel.innerHTML = h; var n = document.getElementById('dp-new'); if (n && keep) { n.value = keep; if (hadFocus) n.focus(); } }
  }
  var T = null; function schedule() { clearTimeout(T); T = setTimeout(ensure, 40); }
  async function ensure() {
    var panel = document.getElementById('wf-dayplan'); if (!showHere()) { if (panel) panel.remove(); return; }
    var fresh = !panel;                                                  // the page was drawn again (or opened): the plan may have changed elsewhere (Pipeline, Reminders), so read it again
    if (fresh || !DP.loaded || DP.date !== _workflowDate) { if (DP.busy) return; DP.busy = true; try { await load(); } catch (e) { DP.items = []; DP.date = _workflowDate; DP.loaded = true; } DP.busy = false; }
    draw(false);
  }
  new MutationObserver(function () { schedule(); }).observe(document.getElementById('content') || document.body, { childList: true, subtree: true });

  /* ---- doing things ---- */
  async function flushDoc() { try { if (window._wfDocApi && typeof _wfSaveDoc === 'function') await _wfSaveDoc(window._wfDocApi.getHtml(), _wfActiveTab); } catch (e) { /* nothing to flush */ } }
  function reloadDoc() { try { return typeof _wfLoadDoc === 'function' ? _wfLoadDoc() : null; } catch (e) { return null; } }
  function find(id) { return DP.items.filter(function (x) { return x.id === id; })[0]; }
  async function addTask() {
    var inp = document.getElementById('dp-new'), v = inp ? inp.value.trim() : ''; if (!v) return;
    try { await api('POST', '/api/daily-plan', { text: v, plan_date: DP.date, source: 'workflow:' + DP.date }); } catch (e) { say('Could not add it: ' + (e.message || e), true); return; }
    if (inp) inp.value = ''; await refresh(); var n = document.getElementById('dp-new'); if (n) n.focus();
  }
  async function tick(id, on) {
    var it = find(id); if (!it) return;
    try { await flushDoc(); if (isProto(it)) await api('POST', '/api/day-plan/' + id + '/tick', { done: on }); else await api('PUT', '/api/reminders/' + id, { done: on ? 1 : 0 }); } catch (e) { say('Could not update it: ' + (e.message || e), true); }
    if (!isProto(it)) await reloadDoc();                                      // ticking a task logs a done line in the day, unticking takes it out again: show the editor what the day now says
    refresh();
  }
  async function del(id) { var it = find(id); if (!it || !confirm('Remove \u201C' + it.text + '\u201D from the plan?')) return; try { await api('DELETE', '/api/reminders/' + id); } catch (e) { say('Could not remove it', true); } refresh(); }
  async function moveTo(id, day) {
    if (!day) return; try { await api('PUT', '/api/day-plan/' + id + '/move', { plan_date: day }); say('Moved to ' + nice(day)); } catch (e) { say('Could not move it: ' + (e.message || e), true); } refresh();
  }
  async function run(id) {
    var it = find(id); if (!it) return; if (DP.date !== todayLocal()) { say('A run can be started on the day itself', true); return; }
    var p = ((typeof S !== 'undefined' && S.protocols) || []).filter(function (x) { return x.id === it.protocol_id; })[0];
    if (!p) { try { p = ((await api('GET', '/api/protocols')).protocols || []).filter(function (x) { return x.id === it.protocol_id; })[0]; } catch (e) { /* reported below */ } }          // the list in memory can be out of date
    if (!p || typeof spLaunchRunDirect !== 'function') { say('That protocol could not be started from here', true); return; }
    var group = (it.group_name || '').trim(); if (!group) { group = (prompt('Which notebook group is this run for?', '') || '').trim(); if (!group) return; }
    await flushDoc(); var n = new Date(), hh = String(n.getHours()).padStart(2, '0'), mm = String(n.getMinutes()).padStart(2, '0');
    try { await api('POST', '/api/workflow/document/append', { html: '<p class="wf-block wf-protocol"><span class="wf-time" contenteditable="false">' + hh + ':' + mm + '</span> <strong>\u25B6 Started protocol:</strong> ' + E(p.title) + '</p>', groups: [group] }); } catch (e) { /* the run still starts */ }
    spLaunchRunDirect(p, group, ''); var rs = (typeof _scratchProtoRun !== 'undefined') ? _scratchProtoRun : null;
    if (window._spPrefillUses && usesOf(it).length && usesOf(it).length) window._spPrefillUses(usesOf(it)).then(function (n) { if (n) toast('Filled ' + n + ' DNA field' + (n === 1 ? '' : 's') + ' from the plan'); }, function () { /* the run is open anyway */ });
    if (rs && rs.runId) {
      try { await api('PUT', '/api/day-plan/' + id + '/run', { run_key: 'run_' + rs.runId }); } catch (e) { /* the run still starts */ }
      if (it.pipeline_step_id) { try { await api('POST', '/api/pipeline-links/link', { step_id: it.pipeline_step_id, run_key: 'run_' + rs.runId, state: 'planned', mode: 'manual', protocol_id: p.id, protocol_title: p.title, project: group, uses: usesOf(it) }); } catch (e) { /* the run still starts */ } }
    }
    setTimeout(function () { try { _wfRefreshActiveRuns(); } catch (e) { /* the card appears on the next refresh */ } }, 100); await reloadDoc();
    say('Run started: ' + p.title + ' in ' + group + (usesOf(it).length ? '. Use: ' + usesOf(it).join(', ') : '') + '. Saving it ticks this off.'); refresh();
  }

  /* ---- + Protocol ---- */
  async function openProto() {
    var old = document.getElementById('dp-modal'); if (old) old.remove();
    var all = (typeof S !== 'undefined' && S.protocols && S.protocols.length) ? S.protocols : ((await api('GET', '/api/protocols')).protocols || []); all = all.slice().sort(function (a, b) { return String(a.title).localeCompare(String(b.title)); });
    var projects = []; try { var g = await api('GET', '/api/protocol-groups'); projects = (g.groups || []).map(function (x) { return x.name; }); } catch (e) { /* free text */ }
    var ready = []; try { ready = ((await api('GET', '/api/pipeline-links/ready')).steps || []).slice(0, 6); } catch (e) { /* no pipelines */ }
    var ov = document.createElement('div'); ov.id = 'dp-modal'; ov.onclick = function (e) { if (e.target === ov) ov.remove(); };
    ov.innerHTML = '<div class="box"><h3>Plan a protocol for ' + E(nice(DP.date)) + '</h3>' +
      (ready.length ? '<div style="font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:#8a7f72;margin-bottom:2px">From your pipelines (ready to run)</div>' + ready.map(function (r, i) { return '<div class="rd"><span><b>' + E(r.protocol_title) + '</b>' + (r.uses.length ? ' \u00B7 ' + E(r.uses.join(', ')) : '') + '<br><small style="color:#8a7f72">' + E(r.pipeline) + ' \u203a ' + E(r.name) + '</small></span><button type="button" class="dp-b" data-rd="' + i + '">Use</button></div>'; }).join('') : '') +
      '<label>Protocol</label><select id="dp-p"><option value="">Choose\u2026</option>' + all.map(function (p) { return '<option value="' + p.id + '">' + E(p.title) + '</option>'; }).join('') + '</select>' +
      '<label>Project (the notebook group the run is saved under)</label><input id="dp-pj" list="dp-pjl" placeholder="e.g. SmaA peptides" autocomplete="off"><datalist id="dp-pjl">' + projects.map(function (x) { return '<option value="' + E(x) + '">'; }).join('') + '</datalist>' +
      '<label>DNA it uses (optional)</label><div style="display:flex;gap:6px"><input id="dp-u" placeholder="e.g. ER1, MR84, MR85"><button type="button" class="dp-b" id="dp-upick" style="white-space:nowrap">Choose\u2026</button></div>' + '<label>Note (optional)</label><input id="dp-nt" placeholder="e.g. Q5, 65 C anneal">' + '<label>Day</label><input type="date" id="dp-d" value="' + DP.date + '" min="' + todayLocal() + '">' +
      '<div class="row"><button type="button" class="dp-b" data-m="cancel">Cancel</button><button type="button" class="dp-run" data-m="save">Add to the plan</button></div></div>';
    document.body.appendChild(ov); var step = null;
    ov.onclick = async function (e) {
      if (e.target === ov) { ov.remove(); return; } var b = e.target.closest && e.target.closest('button'); if (!b) return;
      if (b.getAttribute('data-m') === 'cancel') { ov.remove(); return; }
      if (b.id === 'dp-upick') { if (window._dnaPickInto) window._dnaPickInto(document.getElementById('dp-u'), { title: 'DNA this protocol uses' }); return; }
      if (b.getAttribute('data-rd') != null) { var r = ready[parseInt(b.getAttribute('data-rd'), 10)]; document.getElementById('dp-p').value = String(r.protocol_id); document.getElementById('dp-pj').value = r.project || ''; document.getElementById('dp-u').value = (r.uses || []).join(', '); step = r.step_id; return; }
      if (b.getAttribute('data-m') === 'save') {
        var pid = parseInt(document.getElementById('dp-p').value, 10); if (!pid) { say('Choose a protocol', true); return; }
        try { var out = await api('POST', '/api/day-plan/protocol', { plan_date: document.getElementById('dp-d').value || DP.date, protocol_id: pid, project: document.getElementById('dp-pj').value, uses: document.getElementById('dp-u').value, note: document.getElementById('dp-nt').value, pipeline_step_id: step }); ov.remove(); say('Planned for ' + nice(out.plan_date)); }
        catch (er) { say('Could not plan it: ' + (er.message || er), true); return; } refresh();
      }
    };
  }

  /* ---- \u26D3 Link a run: a run done on this day (saved, or still running) to a pipeline stage, from Workflow ---- */
  async function openLinkRun() {
    var old = document.getElementById('dp-modal'); if (old) old.remove(); var day = DP.date, saved = [], live = [];
    try { saved = ((await api('GET', '/api/pipeline-links/recent-runs?days=730')).runs || []).filter(function (r) { return r.date === day; }); } catch (e) { /* none */ }
    if (day === todayLocal()) { try { live = ((await api('GET', '/api/active-runs')).runs || []); } catch (e) { /* none */ } }
    var rows = saved.map(function (r) { return { key: 'pr_' + r.id, state: 'done', title: r.title || 'protocol', pid: r.protocol_id, project: r.group_name || '', note: 'saved' }; }).concat(live.map(function (r) { var t = 'run'; try { t = JSON.parse(r.protocol_json || '{}').title || t; } catch (e) { /* keep */ } return { key: 'run_' + r.run_id, state: 'planned', title: t, pid: r.protocol_id, project: r.group_name || '', note: 'running now' }; }));
    for (var i = 0; i < rows.length; i++) { try { rows[i].c = (await api('GET', '/api/pipeline-links/candidates?protocol_id=' + rows[i].pid + '&project=' + encodeURIComponent(rows[i].project) + '&include_done=true')).candidates || []; } catch (e) { rows[i].c = []; } }
    var ov = document.createElement('div'); ov.id = 'dp-modal'; ov.onclick = function (e) { if (e.target === ov) ov.remove(); };
    ov.innerHTML = '<div class="box"><h3>Link a run to a pipeline stage</h3><div style="color:#8a7f72;font-size:12px">Runs done on ' + E(nice(day)) + '. Linking ticks the stage off and leaves a link back in the day.</div>' +
      (rows.length ? rows.map(function (r, i) { return '<div class="rd" style="flex-wrap:wrap"><span><b>' + E(r.title) + '</b>' + (r.project ? ' \u00B7 ' + E(r.project) : '') + ' <small style="color:#8a7f72">(' + r.note + ')</small></span>' + (r.c.length ? '<select data-s="' + i + '" style="flex:1 1 200px">' + r.c.map(function (c) { return '<option value="' + c.step_id + '">' + E(c.pipeline + ' \u203a ' + c.name) + (c.done ? ' (already done)' : '') + (c.auto ? ' \u2713 fits' : '') + '</option>'; }).join('') + '</select><button type="button" class="dp-run" data-lk="' + i + '">Link</button>' : '<small style="color:#8a7f72">no pipeline stage uses this protocol</small>') + '</div>'; }).join('') : '<div style="padding:12px 0;color:#8a7f72">No run was saved or is running on this day.</div>') +
      '<div class="row"><button type="button" class="dp-b" data-m="cancel">Close</button></div></div>';
    document.body.appendChild(ov);
    ov.onclick = async function (e) {
      if (e.target === ov) { ov.remove(); return; } var b = e.target.closest && e.target.closest('button'); if (!b) return; if (b.getAttribute('data-m') === 'cancel') { ov.remove(); return; }
      var k = b.getAttribute('data-lk'); if (k == null) return; var r = rows[parseInt(k, 10)], sel = ov.querySelector('select[data-s="' + k + '"]'), c = r.c.filter(function (x) { return String(x.step_id) === sel.value; })[0]; if (!c) return;
      try { await flushDoc(); await api('POST', '/api/pipeline-links/link', { step_id: c.step_id, run_key: r.key, state: r.state, mode: 'manual', protocol_id: r.pid, protocol_title: r.title, project: r.project, uses: c.uses || [], run_date: day }); ov.remove(); await reloadDoc(); say(r.state === 'done' ? 'Linked: ' + c.pipeline + ' \u203a ' + c.name + ' is ticked off' : 'Linked: ' + c.name + ' is ticked off when that run is saved'); }
      catch (er) { say('Could not link it: ' + (er.message || er), true); }
    };
  }

  /* ---- a protocol planned with the Planning tab's "Plan a protocol" card joins the plan (the card stays as the reference) ---- */
  async function adoptCards(had) {
    var now = Array.prototype.slice.call(document.querySelectorAll('#wf-doc .wf-plan-block')).filter(function (c) { return had.indexOf(c) < 0 && !c.getAttribute('data-plan-id'); }), any = false;
    for (var i = 0; i < now.length; i++) {
      var h = now[i].querySelector('.wf-plan-head strong'), title = h ? h.textContent.trim() : '', p = ((typeof S !== 'undefined' && S.protocols) || []).filter(function (x) { return x.title === title; })[0]; if (!p) continue;
      try { var out = await api('POST', '/api/day-plan/protocol', { plan_date: _workflowDate, protocol_id: p.id, project: (typeof _wfActiveProject === 'string' ? _wfActiveProject : '') || '' }); now[i].setAttribute('data-plan-id', String(out.id)); any = true; } catch (e) { /* the card is still there */ }
    }
    if (any) { try { if (typeof _wfDocDebouncedSave === 'function') _wfDocDebouncedSave(); } catch (e) { /* saved on the next edit */ } refresh(); }
  }

  /* ---- clicks ---- */
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('#wf-dayplan [data-go]'); if (a) { _workflowDate = a.getAttribute('data-go'); if (_workflowDate > todayLocal()) _wfActiveTab = 'planning'; loadView(); return; }
    var b = e.target.closest && e.target.closest('#wf-dayplan [data-dp]'); if (!b) return; var act = b.getAttribute('data-dp'), rowEl = b.closest('.dp-r'), id = rowEl ? parseInt(rowEl.getAttribute('data-id'), 10) : 0;
    if (act === 'proto') openProto(); else if (act === 'linkrun') openLinkRun(); else if (act === 'run') run(id); else if (act === 'open') { if (typeof setView === 'function') setView('scratch'); } else if (act === 'del') del(id); else if (act === 'pdone') tick(id, true);
    else if (act === 'move') { var inp = document.createElement('input'); inp.type = 'date'; inp.className = 'dp-date'; inp.min = todayLocal(); inp.setAttribute('aria-label', 'Move to'); rowEl.querySelector('.dp-a').appendChild(inp); inp.onchange = function () { moveTo(id, inp.value); }; try { inp.showPicker(); } catch (x) { inp.focus(); } }
  });
  document.addEventListener('change', function (e) {
    var t = e.target; if (!t || !t.closest) return;
    if (t.matches && t.matches('#wf-dayplan .dp-cb')) { tick(parseInt(t.closest('.dp-r').getAttribute('data-id'), 10), t.checked); return; }
    if (t.id === 'dp-goto' && t.value) { _workflowDate = t.value; if (t.value > todayLocal()) _wfActiveTab = 'planning'; loadView(); }
  });
  document.addEventListener('keydown', function (e) { if (e.key === 'Enter' && e.target && e.target.id === 'dp-new') { e.preventDefault(); addTask(); } });

  /* ---- the run is saved: tick off its plan item; the planning sync and tab switches refresh the panel ---- */
  async function runInfo(runId) {
    var rs = null;
    try { if (typeof _getRunByIdLocal === 'function' && runId) { var l = _getRunByIdLocal(runId); if (l) rs = { runId: l.runId, protocol: l.protocol, group: l.group_name }; } } catch (e) { /* try the others */ }
    if (!rs && !runId && typeof _scratchProtoRun !== 'undefined' && _scratchProtoRun) rs = { runId: _scratchProtoRun.runId, protocol: _scratchProtoRun.protocol, group: _scratchProtoRun.group_name };
    if (!rs) { try { var d = await api('GET', '/api/active-runs'), r = (d.runs || []).find(function (x) { return x.run_id === runId; }); if (r) { var pr = {}; try { pr = JSON.parse(r.protocol_json || '{}'); } catch (e) { /* none */ } rs = { runId: r.run_id, protocol: pr, group: r.group_name }; } } catch (e) { /* no run */ } }
    return rs;
  }
  async function finished(ctx) {
    var gone = true; try { var d = await api('GET', '/api/active-runs'); gone = !(d.runs || []).some(function (r) { return r.run_id === ctx.runId; }); } catch (e) { /* assume saved */ } if (!gone) return;
    var r = await api('POST', '/api/day-plan/run-finished', { run_key: 'run_' + ctx.runId, protocol_id: ctx.protocol && ctx.protocol.id, project: ctx.group || '', run_date: todayLocal() });
    if (r.status === 'ticked') { say('Ticked off in today\u2019s plan: ' + r.item.text); schedule(); if (DP.date === todayLocal()) { DP.loaded = false; } }
  }
  function install() {
    if (typeof spSaveRunToEntry === 'function' && !spSaveRunToEntry.__dp) {
      var o = spSaveRunToEntry; spSaveRunToEntry = window.spSaveRunToEntry = async function (runId) { var ctx = null; try { ctx = await runInfo(runId); } catch (e) { /* no context */ } var res = await o.apply(this, arguments); try { if (ctx) await finished(ctx); } catch (e) { /* the run itself is saved */ } return res; }; spSaveRunToEntry.__dp = true;
    }
    if (typeof _wfSwitchTab === 'function' && !_wfSwitchTab.__dp) { var os = _wfSwitchTab; _wfSwitchTab = window._wfSwitchTab = async function () { var r = await os.apply(this, arguments); schedule(); return r; }; _wfSwitchTab.__dp = true; }
    if (typeof window._wfPlanInsert === 'function' && !window._wfPlanInsert.__dp) {
      var op = window._wfPlanInsert; window._wfPlanInsert = function () { var had = Array.prototype.slice.call(document.querySelectorAll('#wf-doc .wf-plan-block')); var r = op.apply(this, arguments); setTimeout(function () { adoptCards(had); }, 80); return r; }; window._wfPlanInsert.__dp = true;
    }
    if (typeof _wfSyncDailyPlan === 'function' && !_wfSyncDailyPlan.__dp) { var oy = _wfSyncDailyPlan; _wfSyncDailyPlan = window._wfSyncDailyPlan = async function () { var r = await oy.apply(this, arguments); try { if (document.getElementById('wf-dayplan')) refresh(); } catch (e) { /* later */ } return r; }; _wfSyncDailyPlan.__dp = true; }
  }
  setTimeout(install, 0);
  window._dpRefresh = refresh;
})();
/* END (day-plan) */
