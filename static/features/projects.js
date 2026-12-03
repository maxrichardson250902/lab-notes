/* Projects management view — the single point-of-contact for editing the
   colours, descriptions, and lifecycle of every project name known to the
   app. Reads/writes through /api/projects. Colours edited here propagate
   to Workflow (block borders + pill), Notebook, Read mode, and PDFs. */

var _projMgr = {
  projects: [],
  filter: '',
  editing: null,   // project name currently being edited (inline)
};


async function renderProjects(el) {
  await _projMgrLoad();
  _projMgrInjectStyles();

  var projs = _projMgr.projects;
  if (_projMgr.filter) {
    var q = _projMgr.filter.toLowerCase();
    projs = projs.filter(function(p) { return p.name.toLowerCase().indexOf(q) !== -1; });
  }

  var html = '<div class="pm-container">';

  /* ── Header ────────────────────────────────────────────────────── */
  html += '<div class="pm-head">' +
    '<div>' +
      '<div class="pm-title">Projects</div>' +
      '<div class="pm-sub">Manage colours and descriptions for every project tag across the app. Colours here drive the block borders, pills, notebook, and printed PDFs.</div>' +
    '</div>' +
    '<div class="pm-head-actions">' +
      '<input id="pm-filter" placeholder="Filter\u2026" value="' + esc(_projMgr.filter) + '" class="pm-filter">' +
      '<button class="pm-btn pm-btn-primary" onclick="_projMgrShowNew()">+ New project</button>' +
    '</div>' +
  '</div>';

  /* ── New-project inline form (hidden by default) ─────────────────── */
  html += '<div id="pm-new-form" class="pm-new-form" style="display:none">' +
    '<input id="pm-new-name" placeholder="Project name" class="pm-inp">' +
    '<input id="pm-new-desc" placeholder="Description (optional)" class="pm-inp">' +
    '<input id="pm-new-color" type="color" value="#7a9e7e" class="pm-color-inp" title="Colour (leave default to use hash-based colour)">' +
    '<label class="pm-check"><input id="pm-new-usecolor" type="checkbox"> Use this colour</label>' +
    '<button class="pm-btn pm-btn-primary" onclick="_projMgrCreate()">Create</button>' +
    '<button class="pm-btn" onclick="_projMgrHideNew()">Cancel</button>' +
  '</div>';

  /* ── Project list ────────────────────────────────────────────────── */
  if (!projs.length) {
    html += '<div class="pm-empty">' +
      (_projMgr.filter
        ? 'No projects match "' + esc(_projMgr.filter) + '".'
        : 'No projects yet. They\'ll appear here as soon as any block, entry, or DNA item references one.') +
      '</div>';
  } else {
    html += '<div class="pm-list">';
    projs.forEach(function(p) {
      html += _projMgrRowHtml(p);
    });
    html += '</div>';
  }

  html += '</div>';
  el.innerHTML = html;

  /* ── Wiring ──────────────────────────────────────────────────────── */
  var fi = document.getElementById('pm-filter');
  if (fi) {
    fi.addEventListener('input', function() {
      _projMgr.filter = this.value;
      /* Re-render just the list, keep focus/cursor on the filter box */
      var caret = this.selectionStart;
      renderProjects(el).then(function() {
        var f = document.getElementById('pm-filter');
        if (f) { f.focus(); f.setSelectionRange(caret, caret); }
      });
    });
  }
}


function _projMgrRowHtml(p) {
  var isEditing = _projMgr.editing === p.name;
  var effectiveColor = p.color_override || _projMgrHueToRgb(p.hue, 42, 45);
  var swatch = '<span class="pm-swatch" style="background:' + effectiveColor + '" ' +
    'onclick="_projMgrToggleEdit(\'' + esc(p.name).replace(/'/g, "\\'") + '\')"></span>';
  var counts =
    p.day_count   + ' day'   + (p.day_count === 1 ? '' : 's')   + ' \u00b7 ' +
    p.entry_count + ' entr'  + (p.entry_count === 1 ? 'y' : 'ies') + ' \u00b7 ' +
    p.dna_count   + ' DNA';

  if (!isEditing) {
    return '<div class="pm-row" data-name="' + esc(p.name) + '">' +
      swatch +
      '<div class="pm-info">' +
        '<div class="pm-name">' + esc(p.name) + '</div>' +
        '<div class="pm-desc">' + (p.description ? esc(p.description) : '<span class="pm-noneset">no description</span>') + '</div>' +
      '</div>' +
      '<div class="pm-counts">' + counts + '</div>' +
      '<div class="pm-actions">' +
        '<button class="pm-btn pm-btn-mini" onclick="_projMgrToggleEdit(\'' + esc(p.name).replace(/'/g, "\\'") + '\')">edit</button>' +
        '<button class="pm-btn pm-btn-mini pm-btn-del" onclick="_projMgrDelete(\'' + esc(p.name).replace(/'/g, "\\'") + '\')">\u00d7</button>' +
      '</div>' +
    '</div>';
  }

  /* Editing row */
  var overrideColor = p.color_override || _projMgrHueToRgbHex(p.hue, 42, 45);
  var hasOverride = !!p.color_override;
  return '<div class="pm-row pm-row-edit" data-name="' + esc(p.name) + '">' +
    swatch +
    '<div class="pm-edit-form">' +
      '<div class="pm-edit-name">' + esc(p.name) + '</div>' +
      '<div class="pm-edit-row">' +
        '<label class="pm-check"><input type="checkbox" id="pm-e-usecolor" ' + (hasOverride ? 'checked' : '') + ' onchange="_projMgrToggleColorFieldEnabled(this)"> Colour override</label>' +
        '<input type="color" id="pm-e-color" value="' + esc(overrideColor) + '" class="pm-color-inp" ' + (hasOverride ? '' : 'disabled') + '>' +
        '<span class="pm-hint">' + (hasOverride ? '' : '(hash-based auto-colour: hue ' + p.hue + ')') + '</span>' +
      '</div>' +
      '<textarea id="pm-e-desc" placeholder="Description" class="pm-desc-inp">' + esc(p.description || '') + '</textarea>' +
      '<div class="pm-edit-actions">' +
        '<button class="pm-btn pm-btn-primary" onclick="_projMgrSave(\'' + esc(p.name).replace(/'/g, "\\'") + '\')">Save</button>' +
        '<button class="pm-btn" onclick="_projMgrToggleEdit(null)">Cancel</button>' +
      '</div>' +
    '</div>' +
    '<div class="pm-counts">' + counts + '</div>' +
  '</div>';
}


/* ── Data operations ─────────────────────────────────────────────── */

async function _projMgrLoad() {
  try {
    var d = await api('GET', '/api/projects');
    _projMgr.projects = d.projects || [];
  } catch (e) {
    _projMgr.projects = [];
    toast('Failed to load projects: ' + (e.message || String(e)), true);
  }
}

function _projMgrToggleEdit(name) {
  _projMgr.editing = name;
  var el = document.getElementById('content');
  if (el) renderProjects(el);
}

function _projMgrToggleColorFieldEnabled(cb) {
  var color = document.getElementById('pm-e-color');
  if (color) color.disabled = !cb.checked;
}

async function _projMgrSave(name) {
  var useColor = document.getElementById('pm-e-usecolor').checked;
  var color    = document.getElementById('pm-e-color').value;
  var desc     = document.getElementById('pm-e-desc').value;
  var body = {
    description: desc,
    color_override: useColor ? color : '',
  };
  try {
    await api('PUT', '/api/projects/' + encodeURIComponent(name), body);
    _projMgr.editing = null;
    /* Bump the global datalist / refresh caches so other views see any
       colour change immediately without a browser reload. */
    if (typeof _refreshGlobalProjects === 'function') await _refreshGlobalProjects();
    if (typeof _wfLoadKnownProjects === 'function') await _wfLoadKnownProjects();
    var el = document.getElementById('content');
    if (el) renderProjects(el);
    toast('Saved "' + name + '"');
  } catch (e) {
    toast('Save failed: ' + (e.message || String(e)), true);
  }
}

async function _projMgrDelete(name) {
  if (!confirm('Remove metadata for "' + name + '"?\n\nThis clears the colour override and description, but does NOT touch any block, entry, DNA item, or other reference to this project name. The name reverts to hash-based colouring.')) return;
  try {
    await api('DELETE', '/api/projects/' + encodeURIComponent(name));
    if (typeof _refreshGlobalProjects === 'function') await _refreshGlobalProjects();
    if (typeof _wfLoadKnownProjects === 'function') await _wfLoadKnownProjects();
    var el = document.getElementById('content');
    if (el) renderProjects(el);
    toast('Removed metadata for "' + name + '"');
  } catch (e) {
    toast('Delete failed: ' + (e.message || String(e)), true);
  }
}

function _projMgrShowNew() {
  var form = document.getElementById('pm-new-form');
  if (form) { form.style.display = 'flex'; setTimeout(function() { document.getElementById('pm-new-name').focus(); }, 0); }
}
function _projMgrHideNew() {
  var form = document.getElementById('pm-new-form');
  if (form) form.style.display = 'none';
}

async function _projMgrCreate() {
  var name  = document.getElementById('pm-new-name').value.trim();
  var desc  = document.getElementById('pm-new-desc').value.trim();
  var use   = document.getElementById('pm-new-usecolor').checked;
  var color = document.getElementById('pm-new-color').value;
  if (!name) { toast('Name required', true); return; }
  var body = { name: name, description: desc };
  if (use) body.color_override = color;
  try {
    await api('POST', '/api/projects', body);
    _projMgrHideNew();
    if (typeof _refreshGlobalProjects === 'function') await _refreshGlobalProjects();
    if (typeof _wfLoadKnownProjects === 'function') await _wfLoadKnownProjects();
    var el = document.getElementById('content');
    if (el) renderProjects(el);
    toast('Created "' + name + '"');
  } catch (e) {
    toast('Create failed: ' + (e.message || String(e)), true);
  }
}


/* ── Hue → hex helpers (client-only, for swatch display) ─────────── */

function _projMgrHueToRgb(h, s, l) {
  return 'hsl(' + h + ', ' + s + '%, ' + l + '%)';
}

function _projMgrHueToRgbHex(h, s, l) {
  /* Convert HSL to hex so <input type="color"> can be pre-filled correctly
     when the user opens the edit form on an auto-coloured project. HSL→RGB
     algorithm from wikipedia; s/l as percentages, h in degrees. */
  s = s / 100;
  l = l / 100;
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


/* ── Styles ──────────────────────────────────────────────────────── */

function _projMgrInjectStyles() {
  if (document.getElementById('pm-styles')) return;
  var s = document.createElement('style');
  s.id = 'pm-styles';
  s.textContent = [
    '.pm-container { max-width: 900px; margin: 0 auto; padding: 20px 4px; }',
    '.pm-head { display:flex; justify-content:space-between; align-items:flex-start; gap:14px; margin-bottom:18px; }',
    '.pm-title { font-size:22px; font-weight:600; color:#4a4139; }',
    '.pm-sub { font-size:12.5px; color:#8a7f72; margin-top:4px; max-width:520px; line-height:1.45; }',
    '.pm-head-actions { display:flex; gap:8px; align-items:center; }',
    '.pm-filter { padding:6px 10px; border:1px solid #d5cec0; border-radius:4px; font-size:13px; background:#faf8f4; min-width:180px; }',
    '.pm-btn { background:#f0ebe3; border:1px solid #d5cec0; color:#4a4139; padding:5px 12px; border-radius:4px; cursor:pointer; font-size:13px; font-family:inherit; }',
    '.pm-btn:hover { background:#e5dfd4; }',
    '.pm-btn-primary { background:#5b7a5e; color:#fff; border-color:#4a6b4d; }',
    '.pm-btn-primary:hover { background:#4a6b4d; }',
    '.pm-btn-mini { padding:3px 8px; font-size:11.5px; }',
    '.pm-btn-del { color:#c0392b; padding:2px 8px; font-size:14px; }',
    '.pm-btn-del:hover { background:#f5d5cf; }',
    '.pm-new-form { display:flex; gap:8px; align-items:center; padding:12px; background:#faf8f4; border:1px solid #d5cec0; border-radius:6px; margin-bottom:14px; flex-wrap:wrap; }',
    '.pm-inp { padding:5px 8px; border:1px solid #d5cec0; border-radius:3px; font-size:13px; }',
    '.pm-color-inp { width:36px; height:28px; padding:0; border:1px solid #d5cec0; border-radius:3px; cursor:pointer; }',
    '.pm-color-inp:disabled { opacity:.4; cursor:not-allowed; }',
    '.pm-check { display:flex; align-items:center; gap:5px; font-size:12px; color:#4a4139; }',
    '.pm-list { display:flex; flex-direction:column; gap:2px; }',
    '.pm-row { display:grid; grid-template-columns:22px 1fr auto auto; gap:12px; align-items:center; padding:10px 12px; background:#faf8f4; border:1px solid transparent; border-radius:4px; transition:background .1s; }',
    '.pm-row:hover { background:#f5f0e8; border-color:#e5dfd4; }',
    '.pm-row-edit { grid-template-columns:22px 1fr auto; align-items:flex-start; background:#f0ebe3; border-color:#c8bfae; padding:14px; }',
    '.pm-swatch { display:inline-block; width:16px; height:16px; border-radius:50%; border:2px solid #fff; box-shadow:0 0 0 1px #d5cec0; cursor:pointer; margin-top:2px; }',
    '.pm-info { min-width:0; }',
    '.pm-name { font-weight:600; font-size:14px; color:#4a4139; font-family:"SF Mono",Monaco,Consolas,monospace; }',
    '.pm-desc { font-size:12px; color:#8a7f72; margin-top:2px; line-height:1.4; }',
    '.pm-noneset { font-style:italic; color:#b8ac9c; }',
    '.pm-counts { font-size:11px; color:#8a7f72; font-family:"SF Mono",Monaco,Consolas,monospace; white-space:nowrap; }',
    '.pm-actions { display:flex; gap:4px; }',
    '.pm-edit-form { flex:1; display:flex; flex-direction:column; gap:8px; }',
    '.pm-edit-name { font-weight:600; font-size:15px; color:#4a4139; font-family:"SF Mono",Monaco,Consolas,monospace; }',
    '.pm-edit-row { display:flex; gap:10px; align-items:center; flex-wrap:wrap; }',
    '.pm-desc-inp { padding:6px 8px; border:1px solid #d5cec0; border-radius:3px; font-size:13px; min-height:50px; font-family:inherit; resize:vertical; }',
    '.pm-edit-actions { display:flex; gap:6px; }',
    '.pm-hint { font-size:11px; color:#8a7f72; font-style:italic; }',
    '.pm-empty { text-align:center; padding:36px 20px; color:#8a7f72; font-style:italic; }',
  ].join('\n');
  document.head.appendChild(s);
}


registerView('projects', renderProjects);
/* Label deliberately NOT "Projects" — index.html has a hard-coded
   <div class="nav-section">Projects</div> further down the sidebar for the
   group filter shortcuts. Using "Project settings" here keeps the two
   distinct so users don't see "Projects" twice in the sidebar. */
registerNav('projects', { name: 'projects', label: 'Project settings', icon: '\ud83c\udfa8', section: '' });

window._projMgrToggleEdit = _projMgrToggleEdit;
window._projMgrSave       = _projMgrSave;
window._projMgrDelete     = _projMgrDelete;
window._projMgrShowNew    = _projMgrShowNew;
window._projMgrHideNew    = _projMgrHideNew;
window._projMgrCreate     = _projMgrCreate;
window._projMgrToggleColorFieldEnabled = _projMgrToggleColorFieldEnabled;


/* ── Merge projects (project-merge) ───────────────────────────────────────────────────────────
   Adds a "Merge projects…" dialog to Project settings. Several names that really mean one project can be combined:
   every workflow block, notebook entry, DNA item, plan, hours entry, reminder... is moved to the final name
   (POST /api/projects/merge; the server snapshots the database first and does it all-or-nothing). */
var _pmm = { projects: [], sel: [], filter: '', mode: 'existing', target: '', newName: '', preview: null, previewKey: '', busy: false, done: null };

function _pmmEsc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }
function _pmmNorm(n) { return (n || '').toLowerCase().replace(/[^a-z0-9]+/g, ''); }
function _pmmUse(p) { return (p.day_count || 0) + (p.entry_count || 0) + (p.dna_count || 0); }
function _pmmCounts(p) {
  var bits = [(p.day_count || 0) + ' day' + (p.day_count === 1 ? '' : 's'), (p.entry_count || 0) + ' entr' + (p.entry_count === 1 ? 'y' : 'ies'), (p.dna_count || 0) + ' DNA'];
  return bits.join(' \u00b7 ');
}
function _pmmDupGroups(projs) {
  var g = {};
  (projs || []).forEach(function (p) { var k = _pmmNorm(p.name); if (k) (g[k] = g[k] || []).push(p.name); });
  return Object.keys(g).map(function (k) { return g[k]; }).filter(function (a) { return a.length > 1; });
}
function _pmmTarget() { return _pmm.mode === 'new' ? _pmm.newName.trim() : _pmm.target; }
function _pmmSources() { var t = _pmmTarget(); return _pmm.sel.filter(function (n) { return n !== t; }); }
function _pmmKey() { return JSON.stringify([_pmmSources().slice().sort(), _pmmTarget()]); }
function _pmmQ(sel) { return document.querySelector(sel); }

function _pmmInjectStyles() {
  if (document.getElementById('pmm-styles')) return;
  var s = document.createElement('style'); s.id = 'pmm-styles';
  s.textContent = [
    '.pmm-overlay { position:fixed; top:0; left:0; right:0; bottom:0; background:rgba(40,34,28,.45); z-index:5000; display:flex; align-items:center; justify-content:center; padding:12px; }',
    '.pmm-box { background:#faf8f4; border:1px solid #d5cec0; border-radius:10px; width:min(700px,100%); max-height:92vh; overflow:auto; padding:16px 18px; box-sizing:border-box; color:#4a4139; }',
    '.pmm-head { display:flex; justify-content:space-between; align-items:center; gap:10px; }',
    '.pmm-title { font-size:18px; font-weight:600; }',
    '.pmm-sub { font-size:12.5px; color:#8a7f72; margin:6px 0 10px; line-height:1.45; }',
    '.pmm-dups { font-size:12.5px; margin:0 0 10px; display:flex; flex-wrap:wrap; gap:6px; align-items:center; }',
    '.pmm-list { border:1px solid #e5dfd4; border-radius:6px; max-height:34vh; overflow:auto; background:#fff; margin:8px 0 12px; }',
    '.pmm-row { display:flex; align-items:center; gap:10px; padding:8px 10px; border-bottom:1px solid #f0ebe3; cursor:pointer; }',
    '.pmm-row:last-child { border-bottom:0; }',
    '.pmm-row:hover { background:#f5f0e8; }',
    '.pmm-row input { width:18px; height:18px; flex:0 0 auto; margin:0; }',
    '.pmm-name { flex:1; min-width:0; font-weight:600; font-size:13.5px; overflow-wrap:anywhere; font-family:"SF Mono",Monaco,Consolas,monospace; }',
    '.pmm-counts { font-size:11px; color:#8a7f72; white-space:nowrap; }',
    '.pmm-target { display:flex; flex-direction:column; gap:8px; margin:0 0 10px; font-size:13px; }',
    '.pmm-target label { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }',
    '.pmm-target select, .pmm-target input[type=text] { padding:6px 8px; border:1px solid #d5cec0; border-radius:4px; font-size:13px; min-width:0; max-width:100%; }',
    '.pmm-result { font-size:13px; margin:8px 0; }',
    '.pmm-tbl { border-collapse:collapse; width:100%; margin:6px 0; font-size:13px; }',
    '.pmm-tbl td, .pmm-tbl th { text-align:left; padding:4px 6px; border-bottom:1px solid #e5dfd4; }',
    '.pmm-tbl td:last-child, .pmm-tbl th:last-child { text-align:right; white-space:nowrap; }',
    '.pmm-warn { background:#fdf3d8; border:1px solid #ecd68a; color:#6b5200; padding:7px 10px; border-radius:6px; margin:6px 0; font-size:12.5px; }',
    '.pmm-ok { background:#e3f1e4; border:1px solid #a9d1ad; color:#25562b; padding:8px 10px; border-radius:6px; margin:6px 0; }',
    '.pmm-actions { display:flex; gap:8px; flex-wrap:wrap; margin-top:10px; position:sticky; bottom:-1px; background:#faf8f4; padding:10px 0 2px; border-top:1px solid #e5dfd4; }',
    '#pm-dup-banner { background:#fdf3d8; border:1px solid #ecd68a; color:#6b5200; padding:8px 12px; border-radius:6px; margin:0 0 14px; font-size:12.5px; display:flex; flex-wrap:wrap; gap:6px 8px; align-items:center; }',
    '@media (max-width:640px) { .pmm-overlay { padding:0; } .pmm-box { width:100%; height:100%; max-height:100%; border-radius:0; border:0; padding:14px; } .pmm-list { max-height:30vh; } .pmm-actions .pm-btn { min-height:40px; } .pmm-row { padding:11px 10px; } }'
  ].join('\n');
  document.head.appendChild(s);
}

async function _pmmOpen(preselect) {
  try { var d = await api('GET', '/api/projects'); _pmm.projects = d.projects || []; }
  catch (e) { toast('Could not load the project list', true); return; }
  var names = {}; _pmm.projects.forEach(function (p) { names[p.name] = p; });
  _pmm.sel = (preselect || []).filter(function (n) { return names[n]; });
  _pmm.filter = ''; _pmm.mode = 'existing'; _pmm.newName = ''; _pmm.preview = null; _pmm.previewKey = ''; _pmm.busy = false; _pmm.done = null;
  _pmmPickDefaultTarget();
  _pmmInjectStyles();
  var old = document.getElementById('pmm-overlay'); if (old) old.remove();
  var ov = document.createElement('div'); ov.id = 'pmm-overlay'; ov.className = 'pmm-overlay';
  ov.innerHTML = '<div class="pmm-box" role="dialog" aria-modal="true" aria-label="Merge projects"></div>';
  document.body.appendChild(ov);
  ov.addEventListener('click', _pmmClick); ov.addEventListener('change', _pmmChange); ov.addEventListener('input', _pmmInput);
  document.addEventListener('keydown', _pmmEsc_key);
  _pmmRender();
}
function _pmmEsc_key(e) { if (e.key === 'Escape') _pmmClose(); }
function _pmmClose() { document.removeEventListener('keydown', _pmmEsc_key); var ov = document.getElementById('pmm-overlay'); if (ov) ov.remove(); }

function _pmmPickDefaultTarget() {
  var byName = {}; _pmm.projects.forEach(function (p) { byName[p.name] = p; });
  if (_pmm.sel.indexOf(_pmm.target) >= 0) return;
  var best = _pmm.sel.slice().sort(function (a, b) { return _pmmUse(byName[b]) - _pmmUse(byName[a]) || (a < b ? -1 : 1); })[0];
  _pmm.target = best || '';
}

function _pmmInvalidate() { _pmm.preview = null; _pmm.previewKey = ''; _pmmRenderResult(); }

function _pmmRender() {
  var box = _pmmQ('#pmm-overlay .pmm-box'); if (!box) return;
  box.innerHTML =
    '<div class="pmm-head"><div class="pmm-title">Merge projects</div><button class="pm-btn" data-act="close" aria-label="Close">\u00d7</button></div>' +
    '<div class="pmm-sub">Tick the projects that are really the same, then choose the final name. Everything tagged with any of them (workflow blocks, notebook entries, DNA items, plans, hours, reminders\u2026) moves to the final project, so it all appears together in that project\u2019s notebook. A backup is saved first.</div>' +
    '<div id="pmm-dups" class="pmm-dups"></div>' +
    '<input id="pmm-filter" class="pm-filter" style="width:100%;box-sizing:border-box" placeholder="Filter projects\u2026" value="' + _pmmEsc(_pmm.filter) + '">' +
    '<div id="pmm-list" class="pmm-list"></div>' +
    '<div id="pmm-target" class="pmm-target"></div>' +
    '<div id="pmm-result" class="pmm-result"></div>' +
    '<div class="pmm-actions"><button class="pm-btn" data-act="preview">Preview</button><button class="pm-btn pm-btn-primary" data-act="merge">Merge</button><button class="pm-btn" data-act="close">Close</button></div>';
  _pmmRenderDups(); _pmmRenderList(); _pmmRenderTarget(); _pmmRenderResult();
}

function _pmmRenderDups() {
  var el = _pmmQ('#pmm-dups'); if (!el) return;
  var groups = _pmmDupGroups(_pmm.projects);
  if (!groups.length || _pmm.done) { el.style.display = 'none'; return; }
  el.style.display = '';
  el.innerHTML = '<span>Possible duplicates:</span>' + groups.slice(0, 6).map(function (g) {
    return '<button class="pm-btn pm-btn-mini" data-act="dup" data-names="' + _pmmEsc(JSON.stringify(g)) + '">' + g.map(_pmmEsc).join(' + ') + '</button>';
  }).join('');
}

function _pmmRenderList() {
  var el = _pmmQ('#pmm-list'); if (!el) return;
  var q = _pmm.filter.toLowerCase(), set = {}; _pmm.sel.forEach(function (n) { set[n] = true; });
  var rows = _pmm.projects.filter(function (p) { return !q || p.name.toLowerCase().indexOf(q) >= 0 || set[p.name]; })
    .sort(function (a, b) { return (set[b.name] ? 1 : 0) - (set[a.name] ? 1 : 0) || _pmmUse(b) - _pmmUse(a) || (a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1); });
  el.innerHTML = rows.length ? rows.map(function (p) {
    return '<label class="pmm-row"><input type="checkbox" data-name="' + _pmmEsc(p.name) + '"' + (set[p.name] ? ' checked' : '') + '>' +
      '<span class="pmm-name">' + _pmmEsc(p.name) + '</span><span class="pmm-counts">' + _pmmCounts(p) + '</span></label>';
  }).join('') : '<div class="pm-empty" style="padding:14px">No projects match.</div>';
}

function _pmmRenderTarget() {
  var el = _pmmQ('#pmm-target'); if (!el) return;
  var byName = {}; _pmm.projects.forEach(function (p) { byName[p.name] = p; });
  var opts = _pmm.sel.slice().sort(function (a, b) { return _pmmUse(byName[b]) - _pmmUse(byName[a]) || (a < b ? -1 : 1); }).map(function (n) {
    return '<option value="' + _pmmEsc(n) + '"' + (n === _pmm.target ? ' selected' : '') + '>' + _pmmEsc(n) + '</option>';
  }).join('');
  el.innerHTML =
    '<label><input type="radio" name="pmm-mode" value="existing"' + (_pmm.mode === 'existing' ? ' checked' : '') + '> Final project: one of the ticked ones' +
      '<select id="pmm-target-sel"' + (_pmm.mode === 'existing' ? '' : ' disabled') + '>' + (opts || '<option value="">(tick some projects first)</option>') + '</select></label>' +
    '<label><input type="radio" name="pmm-mode" value="new"' + (_pmm.mode === 'new' ? ' checked' : '') + '> Final project: a new name' +
      '<input type="text" id="pmm-new" placeholder="e.g. Fe-binding miniproteins" value="' + _pmmEsc(_pmm.newName) + '"' + (_pmm.mode === 'new' ? '' : ' disabled') + '></label>';
}

function _pmmRenderResult() {
  var el = _pmmQ('#pmm-result'); if (!el) return;
  var mergeBtn = _pmmQ('#pmm-overlay [data-act="merge"]'), prevBtn = _pmmQ('#pmm-overlay [data-act="preview"]');
  var t = _pmmTarget(), srcs = _pmmSources(), ready = !!t && srcs.length > 0 && !_pmm.busy && !_pmm.done;
  if (prevBtn) prevBtn.disabled = !ready;
  if (mergeBtn) mergeBtn.disabled = !(ready && _pmm.preview && _pmm.previewKey === _pmmKey());
  var html = '';
  function table(r) {
    var rows = (r.changes || []).map(function (c) {
      return '<tr><td>' + _pmmEsc(c.label) + (c.note ? ' <span style="color:#8a7f72">(' + _pmmEsc(c.note) + ')</span>' : '') + '</td><td>' + c.count + (c.days ? ' in ' + c.days + ' day' + (c.days === 1 ? '' : 's') : '') + '</td></tr>';
    }).join('');
    return '<table class="pmm-tbl"><tr><th>Where the name is used</th><th>Changed</th></tr>' + (rows || '<tr><td colspan="2" style="color:#8a7f72">Nothing is tagged with these names.</td></tr>') + '</table>';
  }
  if (_pmm.done) {
    var d = _pmm.done;
    html += '<div class="pmm-ok"><b>Merged ' + d.sources.length + ' project' + (d.sources.length === 1 ? '' : 's') + ' into \u201c' + _pmmEsc(d.target) + '\u201d.</b><br>Backup saved: <code>' + _pmmEsc(d.backup || '') + '</code></div>' + table(d);
  } else if (!t || !srcs.length) {
    html += '<div style="color:#8a7f72">' + (_pmm.sel.length ? 'Choose the final project (or type a new name) to continue.' : 'Tick two or more projects above.') + '</div>';
  } else if (_pmm.preview && _pmm.previewKey === _pmmKey()) {
    var isNew = !_pmm.projects.some(function (p) { return p.name === t; });
    html += '<div>Merging <b>' + srcs.map(_pmmEsc).join('</b>, <b>') + '</b> into <b>\u201c' + _pmmEsc(t) + '\u201d</b>' + (isNew ? ' (new project)' : '') + ':</div>' + table(_pmm.preview);
    (_pmm.preview.warnings || []).forEach(function (w) { html += '<div class="pmm-warn">' + _pmmEsc(w) + '</div>'; });
    (_pmm.preview.notes || []).forEach(function (w) { html += '<div class="pmm-warn">' + _pmmEsc(w) + '</div>'; });
  } else {
    html += '<div style="color:#8a7f72">Press <b>Preview</b> to see exactly what will change. Nothing is written until you press Merge.</div>';
  }
  el.innerHTML = html;
}

function _pmmClick(ev) {
  var ov = document.getElementById('pmm-overlay');
  if (ev.target === ov) { _pmmClose(); return; }
  var a = ev.target.closest && ev.target.closest('[data-act]'); if (!a) return;
  var act = a.getAttribute('data-act');
  if (act === 'close') _pmmClose();
  else if (act === 'dup') {
    var names = []; try { names = JSON.parse(a.getAttribute('data-names')); } catch (e) {}
    _pmm.sel = names.slice(); _pmm.mode = 'existing'; _pmm.target = ''; _pmmPickDefaultTarget(); _pmmInvalidate(); _pmmRenderList(); _pmmRenderTarget(); _pmmRenderResult();
  }
  else if (act === 'preview') _pmmDoPreview();
  else if (act === 'merge') _pmmDoMerge();
}
function _pmmChange(ev) {
  var t = ev.target;
  if (t.matches && t.matches('#pmm-list input[type=checkbox]')) {
    var n = t.getAttribute('data-name'), i = _pmm.sel.indexOf(n);
    if (t.checked && i < 0) _pmm.sel.push(n); else if (!t.checked && i >= 0) _pmm.sel.splice(i, 1);
    _pmmPickDefaultTarget(); _pmmInvalidate(); _pmmRenderTarget(); _pmmRenderResult();
  } else if (t.name === 'pmm-mode') {
    _pmm.mode = t.value; _pmmInvalidate(); _pmmRenderTarget(); _pmmRenderResult();
    if (_pmm.mode === 'new') { var ni = _pmmQ('#pmm-new'); if (ni) ni.focus(); }
  } else if (t.id === 'pmm-target-sel') { _pmm.target = t.value; _pmmInvalidate(); }
}
function _pmmInput(ev) {
  var t = ev.target;
  if (t.id === 'pmm-filter') { _pmm.filter = t.value; _pmmRenderList(); }
  else if (t.id === 'pmm-new') { _pmm.newName = t.value; _pmmInvalidate(); }
}

async function _pmmDoPreview() {
  var t = _pmmTarget(), srcs = _pmmSources(); if (!t || !srcs.length) return;
  _pmm.busy = true; _pmmRenderResult();
  try {
    var r = await api('POST', '/api/projects/merge/preview', { sources: srcs, target: t });
    _pmm.preview = r; _pmm.previewKey = _pmmKey();
  } catch (e) { _pmm.preview = null; toast('Preview failed: ' + (e.message || String(e)), true); }
  _pmm.busy = false; _pmmRenderResult();
}

async function _pmmDoMerge() {
  var t = _pmmTarget(), srcs = _pmmSources();
  if (!t || !srcs.length || !_pmm.preview || _pmm.previewKey !== _pmmKey()) return;
  if (!confirm('Merge ' + srcs.length + ' project' + (srcs.length === 1 ? '' : 's') + ' into "' + t + '"?\n\nEvery place those names are used is changed. A backup of the database is saved first.')) return;
  _pmm.busy = true; _pmmRenderResult();
  try {
    var r = await api('POST', '/api/projects/merge', { sources: srcs, target: t });
    _pmm.done = r; _pmm.preview = null;
    if (typeof _refreshGlobalProjects === 'function') await _refreshGlobalProjects();
    if (typeof _wfLoadKnownProjects === 'function') await _wfLoadKnownProjects();
    if (typeof S !== 'undefined') {
      if (r.sources.indexOf(S.nbBook) >= 0) S.nbBook = r.target;
      if (r.sources.indexOf(S.filterGroup) >= 0) S.filterGroup = r.target;
    }
    try { var d = await api('GET', '/api/projects'); _pmm.projects = d.projects || []; } catch (e) {}
    var el = document.getElementById('content'); if (el && document.querySelector('.pm-container') && typeof renderProjects === 'function') renderProjects(el);
    toast('Merged into "' + r.target + '"');
  } catch (e) { toast('Merge failed: ' + (e.message || String(e)), true); }
  _pmm.busy = false; _pmmRenderDups(); _pmmRenderResult();
  _pmmQ('#pmm-overlay [data-act="merge"]') && (_pmmQ('#pmm-overlay [data-act="merge"]').disabled = true);
}

/* Add the buttons to the Project settings page (it is redrawn often, so this runs whenever its DOM changes). */
function _pmmDecorate() {
  var head = document.querySelector('.pm-head-actions'); if (!head) return;
  if (!document.getElementById('pm-merge-btn')) {
    var b = document.createElement('button'); b.id = 'pm-merge-btn'; b.className = 'pm-btn'; b.textContent = 'Merge projects\u2026';
    b.onclick = function () { _pmmOpen([]); };
    head.insertBefore(b, head.lastElementChild);
  }
  [].forEach.call(document.querySelectorAll('.pm-row[data-name]:not(.pm-row-edit) .pm-actions'), function (acts) {
    if (acts.querySelector('.pm-merge-mini')) return;
    var row = acts.closest('.pm-row'), m = document.createElement('button');
    m.className = 'pm-btn pm-btn-mini pm-merge-mini'; m.textContent = 'merge\u2026'; m.title = 'Merge this project with others';
    m.onclick = function () { _pmmOpen([row.getAttribute('data-name')]); };
    acts.insertBefore(m, acts.firstChild);
  });
  var cont = document.querySelector('.pm-container');
  if (cont && !document.getElementById('pm-dup-banner') && typeof _projMgr !== 'undefined') {
    var groups = _pmmDupGroups(_projMgr.projects);
    if (groups.length) {
      _pmmInjectStyles();
      var bn = document.createElement('div'); bn.id = 'pm-dup-banner';
      bn.innerHTML = '<span>' + groups.length + ' possible duplicate' + (groups.length === 1 ? '' : 's') + ' found:</span>' + groups.slice(0, 4).map(function (g) {
        return '<button class="pm-btn pm-btn-mini" data-names="' + _pmmEsc(JSON.stringify(g)) + '">' + g.map(_pmmEsc).join(' + ') + '</button>';
      }).join('');
      [].forEach.call(bn.querySelectorAll('button'), function (bt) { bt.onclick = function () { _pmmOpen(JSON.parse(bt.getAttribute('data-names'))); }; });
      var h = cont.querySelector('.pm-head'); if (h && h.nextSibling) cont.insertBefore(bn, h.nextSibling); else cont.appendChild(bn);
    }
  }
}
(function () {
  var pending = false;
  function schedule() { if (pending) return; pending = true; requestAnimationFrame(function () { pending = false; _pmmDecorate(); }); }
  function start() { var c = document.getElementById('content'); if (!c || !window.MutationObserver) return; new MutationObserver(schedule).observe(c, { childList: true, subtree: true }); schedule(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
window._pmmOpen = _pmmOpen;
