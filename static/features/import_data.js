// DNA Manager feature — primers, plasmids, gBlocks, kit parts, storage boxes, .gb files, auto-linking

var _dna = {
  tab: 'primers',
  primers: [], plasmids: [], gblocks: [], kitParts: [], parts: [], boxes: [],
  projects: [],
  subcategories: {},  // project -> [subcategories]
  groupByProject: false,
  importState: {},
  settings: { primer_prefix: '', plasmid_prefix: '' },
  linkRegex: null,
  showSettings: false,
  search: { primers: '', plasmids: '', gblocks: '', kitParts: '', parts: '', boxes: '' },
  sort: {
    primers: { col: 'name', dir: 'asc' },
    plasmids: { col: 'name', dir: 'asc' },
    gblocks: { col: 'name', dir: 'asc' },
    kitParts: { col: 'name', dir: 'asc' },
    parts: { col: 'name', dir: 'asc' },
    boxes: { col: 'name', dir: 'asc' }
  },
  filter: { project: '', kit_name: '', part_type: '' },
  selected: { primers: {}, plasmids: {}, gblocks: {}, kitParts: {}, parts: {} },
  boxView: null,        // currently viewed box id
  boxAssignCell: null,  // cell being assigned {row, col}
  chips: { primers: {}, plasmids: {}, gblocks: {}, kitParts: {}, parts: {} },  // quick filters per tab
  drawer: null,         // { mode: 'add'|'view', tab, id } while the side drawer is open
  lastBox: null         // box last used in the add drawer (remembered for the session)
};

// ══════════════════════════════════════════════════════════════════════════════
//  SORTING & FILTERING HELPERS
// ══════════════════════════════════════════════════════════════════════════════

function _dnaFilterItems(items, query, fields) {
  if (!query) return items;
  var lc = query.toLowerCase();
  return items.filter(function(item) {
    for (var i = 0; i < fields.length; i++) {
      var val = (item[fields[i]] || '').toString().toLowerCase();
      if (val.indexOf(lc) !== -1) return true;
    }
    return false;
  });
}

function _dnaFilterByProject(items) {
  var proj = _dna.filter.project;
  if (!proj) return items;
  return items.filter(function(item) { return (item.project || '') === proj; });
}

function _dnaSortItems(items, col, dir) {
  var sorted = items.slice();
  sorted.sort(function(a, b) {
    var va = (a[col] || '').toString();
    var vb = (b[col] || '').toString();
    var cmp = _dnaNaturalCmp(va, vb);
    return dir === 'asc' ? cmp : -cmp;
  });
  return sorted;
}

function _dnaNaturalCmp(a, b) {
  // Split strings into runs of non-digits and digits
  var ra = a.match(/(\d+|\D+)/g) || [];
  var rb = b.match(/(\d+|\D+)/g) || [];
  var len = Math.min(ra.length, rb.length);
  for (var i = 0; i < len; i++) {
    var pa = ra[i], pb = rb[i];
    var na = parseInt(pa, 10), nb = parseInt(pb, 10);
    if (!isNaN(na) && !isNaN(nb)) {
      if (na !== nb) return na - nb;
    } else {
      var la = pa.toLowerCase(), lb = pb.toLowerCase();
      if (la < lb) return -1;
      if (la > lb) return 1;
    }
  }
  return ra.length - rb.length;
}

function _dnaSortBy(tab, col) {
  var s = _dna.sort[tab];
  if (s.col === col) {
    s.dir = (s.dir === 'asc') ? 'desc' : 'asc';
  } else {
    s.col = col;
    s.dir = 'asc';
  }
  _dnaRenderTable();
}

function _dnaSortIndicator(tab, col) {
  var s = _dna.sort[tab];
  if (s.col !== col) return ' <span class="dna-sort-arrow dna-sort-neutral">\u2195</span>';
  if (s.dir === 'asc') return ' <span class="dna-sort-arrow">\u25B2</span>';
  return ' <span class="dna-sort-arrow">\u25BC</span>';
}

function _dnaOnSearch(tab) {
  var input = document.getElementById('dna-search-' + tab);
  _dna.search[tab] = input ? input.value : '';
  _dnaRenderTable();
}

function _dnaClearSearch(tab) {
  _dna.search[tab] = '';
  var input = document.getElementById('dna-search-' + tab);
  if (input) input.value = '';
  _dnaRenderTable();
}

function _dnaRenderTable() {
  var wrap = document.getElementById('dna-table-area');
  if (!wrap) return;
  var t = _dna.tab;
  if (t === 'primers') wrap.innerHTML = _dnaPrimerTable();
  else if (t === 'plasmids') wrap.innerHTML = _dnaPlasmidTable();
  else if (t === 'gblocks') wrap.innerHTML = _dnaGblockTable();
  else if (t === 'kitParts') wrap.innerHTML = _dnaKitPartTable();
  else if (t === 'parts') wrap.innerHTML = _dnaPartsTable();
  else if (t === 'boxes') wrap.innerHTML = _dnaBoxViewContent();
}

// ══════════════════════════════════════════════════════════════════════════════
//  MAIN RENDER
// ══════════════════════════════════════════════════════════════════════════════

async function renderDnaManager(el) {
  if (!_dna._keepDrawer) _dna.drawer = null;
  _dna._keepDrawer = false;
  /* Consume search-nav params from global search.
     dnaTable values come from the DB table names; we map them to the local
     tab-key convention (mostly identical except kit_parts → kitParts). */
  var navParams = (typeof consumeNavParams === 'function') ? consumeNavParams('import_data') : null;
  if (navParams && navParams.dnaTable) {
    var TABLE_TO_TAB = {
      primers: 'primers',
      plasmids: 'plasmids',
      gblocks: 'gblocks',
      kit_parts: 'kitParts',
      parts: 'parts',
    };
    var tab = TABLE_TO_TAB[navParams.dnaTable];
    if (tab) {
      _dna.tab = tab;
      /* Pre-fill the per-tab search box with the item's name so it stands out
         in the list. Cleared next render unless the user types something. */
      if (navParams.dnaName) {
        _dna.search[tab] = navParams.dnaName;
      }
      /* Remember the id so we can highlight the row after render. */
      _dna._scrollToId = navParams.dnaId;
      _dna._scrollToTab = tab;
    }
  }
  await _dnaLoadAll();

  var html = '<div class="dna-manager">';

  // header
  html += '<div style="display:flex;align-items:baseline;justify-content:space-between;margin-bottom:1.2rem">';
  html += '<h2 style="margin:0;font-weight:600">DNA Manager</h2>';
  html += '<div style="display:flex;gap:.4rem">';
  html += _dnaAddButton();
  html += '<button class="btn' + (_dna.groupByProject ? ' dna-btn-active' : '') + '" onclick="_dnaToggleGroup()" style="font-size:.85rem">\uD83D\uDCC1 Group by Project</button>';
  html += '<button class="btn" onclick="_dnaToggleSettings()" style="font-size:.85rem">\u2699 Settings</button>';
  html += '<button class="btn" onclick="_dnaShowImport()" style="font-size:.85rem">Import CSV / Excel</button>';
  html += '</div></div>';

  // settings panel
  html += '<div id="dna-settings-panel" style="display:' + (_dna.showSettings ? '' : 'none') + '">';
  html += _dnaSettingsPanel();
  html += '</div>';

  // tabs
  html += '<div class="dna-tabs">';
  var tabs = [
    { key: 'primers', label: 'Primers', count: _dna.primers.length },
    { key: 'plasmids', label: 'Plasmids', count: _dna.plasmids.length },
    { key: 'gblocks', label: 'gBlocks', count: _dna.gblocks.length },
    { key: 'kitParts', label: 'Kit Parts', count: _dna.kitParts.length },
    { key: 'parts', label: 'Parts', count: _dna.parts.length },
    { key: 'boxes', label: 'Box View', count: _dna.boxes.length }
  ];
  for (var i = 0; i < tabs.length; i++) {
    var t = tabs[i];
    html += '<span class="dna-tab' + (_dna.tab === t.key ? ' active' : '') + '" onclick="_dnaSetTab(\x27' + t.key + '\x27)">' + t.label + ' <small class="muted">(' + t.count + ')</small></span>';
  }
  html += '</div>';

  html += '<div id="dna-table-area">';
  if (_dna.tab === 'primers') html += _dnaPrimerTable();
  else if (_dna.tab === 'plasmids') html += _dnaPlasmidTable();
  else if (_dna.tab === 'gblocks') html += _dnaGblockTable();
  else if (_dna.tab === 'kitParts') html += _dnaKitPartTable();
  else if (_dna.tab === 'parts') html += _dnaPartsTable();
  else if (_dna.tab === 'boxes') html += _dnaBoxViewContent();
  html += '</div>';

  html += '</div>';

  // overlay (for modals)
  html += '<div id="dna-import-overlay" style="display:none"></div>';
  html += _dnaDrawerHTML();

  // popover container
  if (!document.getElementById('dna-popover')) {
    var pop = document.createElement('div');
    pop.id = 'dna-popover';
    pop.className = 'dna-popover';
    pop.style.display = 'none';
    document.body.appendChild(pop);
  }

  html += _dnaStyles();
  el.innerHTML = html;

  /* Search-nav highlight: find the row whose visible text contains the
     navigated item's name and flash it. This is a heuristic (rows have no
     stable DOM ids tied to row id) but works well enough since we've already
     pre-filtered the table to just that name. */
  if (_dna._scrollToId && _dna._scrollToTab === _dna.tab) {
    var targetName = (_dna.search[_dna.tab] || '').toLowerCase();
    setTimeout(function() {
      var rows = el.querySelectorAll('tr');
      var found = null;
      for (var i = 0; i < rows.length; i++) {
        if (targetName && rows[i].textContent.toLowerCase().indexOf(targetName) !== -1) {
          found = rows[i];
          break;
        }
      }
      if (found) {
        found.scrollIntoView({ behavior: 'smooth', block: 'center' });
        found.style.transition = 'background-color 1.2s';
        var orig = found.style.backgroundColor;
        found.style.backgroundColor = '#fff4d6';
        setTimeout(function() { found.style.backgroundColor = orig; }, 1600);
      }
      _dna._scrollToId = null;
      _dna._scrollToTab = null;
    }, 50);
  }
}

// ══════════════════════════════════════════════════════════════════════════════
//  DATA
// ══════════════════════════════════════════════════════════════════════════════

async function _dnaLoadAll() {
  try { _dna.primers = (await api('GET', '/api/primers')).items || []; } catch(e) { _dna.primers = []; }
  try { _dna.plasmids = (await api('GET', '/api/plasmids')).items || []; } catch(e) { _dna.plasmids = []; }
  try { _dna.gblocks = (await api('GET', '/api/gblocks')).items || []; } catch(e) { _dna.gblocks = []; }
  try { _dna.kitParts = (await api('GET', '/api/kit-parts')).items || []; } catch(e) { _dna.kitParts = []; }
  try { _dna.parts = (await api('GET', '/api/parts')).items || []; } catch(e) { _dna.parts = []; }
  try { _dna.boxes = (await api('GET', '/api/boxes')).items || []; } catch(e) { _dna.boxes = []; }
  try { _dna.settings = await api('GET', '/api/dna/settings'); } catch(e) {}
  try {
    /* Draw project names from the global registry (unions across every source
       in the app — Workflow tags, Notebook groups, DNA tables, etc.) so the
       DNA picker autocompletes against the same list as everywhere else.
       Subcategories are still DNA-domain-specific and come from the same
       /api/projects response (server folds them in). */
    var projData = await api('GET', '/api/projects');
    _dna.projects = (projData.projects || []).map(function(p) { return p.name; });
    _dna.subcategories = projData.subcategories || {};
  } catch(e) { _dna.projects = []; _dna.subcategories = {}; }
  _dnaBuildRegex();
}

function _dnaSetTab(t) {
  _dna.selected = { primers: {}, plasmids: {}, gblocks: {}, kitParts: {}, parts: {} };
  _dna.tab = t;
  _dnaRefresh();
}

async function _dnaRefresh() {
  /* renderDnaManager loads everything itself - loading here as well meant every
     refresh fetched all the lists twice. _keepDrawer stops the re-render closing an
     open drawer; a normal navigation into the view still starts with it closed. */
  var el = document.querySelector('.dna-manager');
  if (el) { _dna._keepDrawer = true; await renderDnaManager(el.parentElement || el); }
}

// ══════════════════════════════════════════════════════════════════════════════
//  SETTINGS PANEL
// ══════════════════════════════════════════════════════════════════════════════

function _dnaToggleSettings() {
  _dna.showSettings = !_dna.showSettings;
  var p = document.getElementById('dna-settings-panel');
  if (p) p.style.display = _dna.showSettings ? '' : 'none';
}

function _dnaSettingsPanel() {
  var s = _dna.settings;
  return (
    '<div class="card" style="margin-bottom:1rem;padding:1rem">' +
      '<div class="dna-section-hdr" style="margin-top:0">AUTO-LINK SETTINGS</div>' +
      '<p class="muted" style="font-size:.82rem;margin:.3rem 0 .8rem">Set prefixes so names like <code>pMR1</code> or <code>MR5</code> auto-link in notebook entries.</p>' +
      '<div style="display:flex;gap:1rem;flex-wrap:wrap;align-items:end">' +
        '<label class="dna-setting-label">Primer prefix<input id="dna-set-primer" class="dna-input" value="' + esc(s.primer_prefix || '') + '" placeholder="e.g. MR" style="width:8rem"></label>' +
        '<label class="dna-setting-label">Plasmid prefix<input id="dna-set-plasmid" class="dna-input" value="' + esc(s.plasmid_prefix || '') + '" placeholder="e.g. pMR" style="width:8rem"></label>' +
        '<button class="btn btn-sm" onclick="_dnaSaveSettings()">Save</button>' +
      '</div>' +
      '<p class="muted" style="font-size:.78rem;margin-top:.5rem">Primer prefix + number (e.g. MR5) links to primers. Plasmid prefix + number (e.g. pMR1) links to plasmids.</p>' +
    '</div>'
  );
}

async function _dnaSaveSettings() {
  var pp = (document.getElementById('dna-set-primer') || {}).value || '';
  var pl = (document.getElementById('dna-set-plasmid') || {}).value || '';
  try {
    _dna.settings = await api('POST', '/api/dna/settings', { primer_prefix: pp.trim(), plasmid_prefix: pl.trim() });
    _dnaBuildRegex();
    toast('Settings saved.');
  } catch(e) { toast('Error: ' + e.message); }
}

// ══════════════════════════════════════════════════════════════════════════════
//  SEARCH BAR + PROJECT FILTER
// ══════════════════════════════════════════════════════════════════════════════

function _dnaSearchBar(tab, totalCount, filteredCount) {
  var query = _dna.search[tab] || '';
  var countLabel = '';
  if (filteredCount !== totalCount) {
    countLabel = filteredCount + ' of ' + totalCount + ' items';
  } else {
    countLabel = totalCount + ' items';
  }
  var html = '<div class="dna-search-bar">';
  html += '<span class="dna-search-count">' + esc(countLabel) + '</span>';
  html += '<div style="display:flex;gap:.5rem;align-items:center">';

  // project filter
  if (_dna.projects.length > 0) {
    html += '<select class="dna-input" style="font-size:.82rem;padding:.25rem .4rem" onchange="_dnaFilterProject(this.value)">';
    html += '<option value="">All projects</option>';
    for (var i = 0; i < _dna.projects.length; i++) {
      var sel = _dna.filter.project === _dna.projects[i] ? ' selected' : '';
      html += '<option value="' + esc(_dna.projects[i]) + '"' + sel + '>' + esc(_dna.projects[i]) + '</option>';
    }
    html += '</select>';
  }

  html += '<div class="dna-search-input-wrap">';
  html += '<input id="dna-search-' + tab + '" class="dna-input dna-search-input" type="text" placeholder="Search\u2026" value="' + esc(query) + '" oninput="_dnaOnSearch(\x27' + tab + '\x27)">';
  if (query) {
    html += '<span class="dna-search-clear" onclick="_dnaClearSearch(\x27' + tab + '\x27)">\u00d7</span>';
  }
  html += '</div></div></div>';
  html += _dnaChipsRow(tab);
  return html;
}

function _dnaFilterProject(val) {
  _dna.filter.project = val;
  _dnaRenderTable();
}

// ══════════════════════════════════════════════════════════════════════════════
//  MULTI-SELECT & BULK DELETE
// ══════════════════════════════════════════════════════════════════════════════

function _dnaToggleSel(tab, id) {
  var sel = _dna.selected[tab];
  if (sel[id]) delete sel[id];
  else sel[id] = true;
  _dnaRenderTable();
}

function _dnaToggleAll(tab, ids) {
  var sel = _dna.selected[tab];
  var allChecked = ids.length > 0 && ids.every(function(id) { return sel[id]; });
  if (allChecked) {
    ids.forEach(function(id) { delete sel[id]; });
  } else {
    ids.forEach(function(id) { sel[id] = true; });
  }
  _dnaRenderTable();
}

function _dnaSelCount(tab) {
  return Object.keys(_dna.selected[tab]).length;
}

function _dnaClearSel(tab) {
  _dna.selected[tab] = {};
}

var _dnaBulkTypeMap = {
  primers: 'primer', plasmids: 'plasmid', gblocks: 'gblock', kitParts: 'kit_part', parts: 'part'
};
var _dnaBulkTypeLabels = [
  { key: 'primer', label: 'Primers' },
  { key: 'plasmid', label: 'Plasmids' },
  { key: 'gblock', label: 'gBlocks' },
  { key: 'kit_part', label: 'Kit Parts' },
  { key: 'part', label: 'Parts' }
];

function _dnaBulkBar(tab, endpoint) {
  var count = _dnaSelCount(tab);
  if (count === 0) return '';
  var fromType = _dnaBulkTypeMap[tab] || tab;

  var html = '<div class="dna-bulk-bar">';
  html += '<span class="dna-bulk-count">' + count + ' selected</span>';

  // Set Project dropdown
  html += '<div class="dna-bulk-group">';
  html += '<select id="dna-bulk-proj-' + tab + '" class="dna-input dna-bulk-select"><option value="">Set project\u2026</option>';
  for (var i = 0; i < _dna.projects.length; i++) {
    html += '<option value="' + esc(_dna.projects[i]) + '">' + esc(_dna.projects[i]) + '</option>';
  }
  html += '<option value="__clear__">\u2014 Clear project \u2014</option>';
  html += '</select>';
  html += '<button class="btn btn-sm dna-bulk-apply" onclick="_dnaBulkSetField(\x27' + tab + '\x27,\x27' + endpoint + '\x27,\x27project\x27,\x27dna-bulk-proj-' + tab + '\x27)">Apply</button>';
  html += '</div>';

  // Set Subcategory dropdown
  var allSubs = {};
  Object.keys(_dna.subcategories).forEach(function(p) {
    (_dna.subcategories[p] || []).forEach(function(s) { allSubs[s] = 1; });
  });
  var subList = Object.keys(allSubs).sort();
  if (subList.length > 0) {
    html += '<div class="dna-bulk-group">';
    html += '<select id="dna-bulk-sub-' + tab + '" class="dna-input dna-bulk-select"><option value="">Set subcategory\u2026</option>';
    for (var j = 0; j < subList.length; j++) {
      html += '<option value="' + esc(subList[j]) + '">' + esc(subList[j]) + '</option>';
    }
    html += '<option value="__clear__">\u2014 Clear \u2014</option>';
    html += '</select>';
    html += '<button class="btn btn-sm dna-bulk-apply" onclick="_dnaBulkSetField(\x27' + tab + '\x27,\x27' + endpoint + '\x27,\x27subcategory\x27,\x27dna-bulk-sub-' + tab + '\x27)">Apply</button>';
    html += '</div>';
  }

  // Move to type dropdown
  html += '<div class="dna-bulk-group">';
  html += '<select id="dna-bulk-move-' + tab + '" class="dna-input dna-bulk-select"><option value="">Move to\u2026</option>';
  _dnaBulkTypeLabels.forEach(function(t) {
    if (t.key !== fromType) {
      html += '<option value="' + t.key + '">' + esc(t.label) + '</option>';
    }
  });
  html += '</select>';
  html += '<button class="btn btn-sm dna-bulk-apply" onclick="_dnaBulkMove(\x27' + tab + '\x27,\x27dna-bulk-move-' + tab + '\x27)">Move</button>';
  html += '</div>';

  html += '<div style="flex:1"></div>';
  // IDT export — only meaningful for items with sequences (primer/gblock/part)
  if (tab === 'primers' || tab === 'gblocks' || tab === 'parts') {
    html += '<button class="btn btn-sm" style="background:#5b7a5e;color:#fff;font-size:.76rem" title="Export selected for IDT order (matches their template)" onclick="_dnaExportIdt(\x27' + tab + '\x27,\x27xlsx\x27)">\u{1F4E5} XLSX</button>';
    html += '<button class="btn btn-sm" style="background:#5b7a5e;color:#fff;font-size:.76rem" title="Export selected as CSV" onclick="_dnaExportIdt(\x27' + tab + '\x27,\x27csv\x27)">CSV</button>';
  }
  html += '<button class="btn btn-sm" style="background:#8a7f72;color:#fff;font-size:.76rem" title="Renumber selected items" onclick="_dnaShowReindex(\x27' + tab + '\x27,true)">\u{1F522} Reindex</button>';
  html += '<button class="btn btn-sm" style="background:#c0392b;color:#fff;font-size:.76rem" onclick="_dnaBulkDelete(\x27' + tab + '\x27,\x27' + endpoint + '\x27)">Delete</button>';
  html += '<button class="btn btn-sm" style="font-size:.76rem" onclick="_dnaClearSel(\x27' + tab + '\x27);_dnaRenderTable()">\u00d7 Clear</button>';
  html += '</div>';
  return html;
}

async function _dnaBulkSetField(tab, endpoint, field, selectId) {
  var sel = _dna.selected[tab];
  var ids = Object.keys(sel).map(Number);
  if (!ids.length) return;
  var dropdown = document.getElementById(selectId);
  if (!dropdown || !dropdown.value) { toast('Select a value first.'); return; }
  var value = dropdown.value === '__clear__' ? '' : dropdown.value;
  var errors = 0;
  for (var i = 0; i < ids.length; i++) {
    try {
      var body = {};
      body[field] = value;
      await api('PUT', '/api/' + endpoint + '/' + ids[i], body);
    } catch(e) { errors++; }
  }
  _dna.selected[tab] = {};
  if (errors) toast(errors + ' item(s) failed to update.', true);
  else toast(ids.length + ' item(s) updated.');
  _dnaRefresh();
}

async function _dnaBulkMove(tab, selectId) {
  var sel = _dna.selected[tab];
  var ids = Object.keys(sel).map(Number);
  if (!ids.length) return;
  var dropdown = document.getElementById(selectId);
  if (!dropdown || !dropdown.value) { toast('Select a destination type.'); return; }
  var toType = dropdown.value;
  var fromType = _dnaBulkTypeMap[tab];
  if (!confirm('Move ' + ids.length + ' item(s) to ' + toType + '?')) return;
  var errors = 0;
  for (var i = 0; i < ids.length; i++) {
    try {
      await api('POST', '/api/dna/move', { from_type: fromType, from_id: ids[i], to_type: toType });
    } catch(e) { errors++; }
  }
  _dna.selected[tab] = {};
  if (errors) toast(errors + ' item(s) failed to move.', true);
  else toast(ids.length + ' item(s) moved.');
  var tabMap = { primer: 'primers', plasmid: 'plasmids', gblock: 'gblocks', kit_part: 'kitParts', part: 'parts' };
  _dna.tab = tabMap[toType] || _dna.tab;
  _dnaRefresh();
}

async function _dnaBulkDelete(tab, endpoint) {
  var sel = _dna.selected[tab];
  var ids = Object.keys(sel).map(Number);
  if (!ids.length) return;
  if (!confirm('Delete ' + ids.length + ' item(s)? This cannot be undone.')) return;
  var errors = 0;
  for (var i = 0; i < ids.length; i++) {
    try {
      await api('DELETE', '/api/' + endpoint + '/' + ids[i]);
    } catch(e) { errors++; }
  }
  _dna.selected[tab] = {};
  if (errors) toast(errors + ' item(s) failed to delete.', true);
  else toast(ids.length + ' item(s) deleted.');
  _dnaRefresh();
}

// IDT export — POSTs the selected items to /api/dna/export-idt and triggers
// a browser download. Tab → backend type singular: primers→primer etc.
// Currently only supports primer/gblock/part tabs (others have no sequence).
var _dnaExportTypeMap = { primers: 'primer', gblocks: 'gblock', parts: 'part' };

async function _dnaExportIdt(tab, format) {
  var backendType = _dnaExportTypeMap[tab];
  if (!backendType) { toast('Export not supported on this tab.', true); return; }
  var sel = _dna.selected[tab] || {};
  var ids = Object.keys(sel).map(Number);
  if (!ids.length) { toast('Nothing selected.', true); return; }

  var items = ids.map(function(id) { return { type: backendType, id: id }; });

  try {
    // Use fetch directly — api() typically parses JSON, but we need the raw blob
    var resp = await fetch('/api/dna/export-idt', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: items, format: format }),
    });
    if (!resp.ok) {
      // Try to extract a useful message from the error JSON
      var msg = 'Export failed (' + resp.status + ')';
      try { var j = await resp.json(); if (j.detail) msg = j.detail; } catch(_) {}
      toast(msg, true);
      return;
    }
    var blob = await resp.blob();
    // Filename comes from Content-Disposition if present, else fall back
    var fname = 'IDT_order.' + format;
    var cd = resp.headers.get('Content-Disposition') || '';
    var m = /filename="([^"]+)"/.exec(cd);
    if (m) fname = m[1];

    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = fname;
    document.body.appendChild(a);
    a.click();
    setTimeout(function() {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 100);
    toast('Exported ' + ids.length + ' item(s) to ' + format.toUpperCase() + '.');
  } catch(e) {
    toast('Export failed: ' + (e.message || 'Unknown'), true);
  }
}

function _dnaCheckboxTh(tab, visibleIds) {
  var sel = _dna.selected[tab];
  var allChecked = visibleIds.length > 0 && visibleIds.every(function(id) { return sel[id]; });
  return '<th style="width:2rem;text-align:center"><input type="checkbox" ' + (allChecked ? 'checked' : '') + ' onchange="_dnaToggleAll(\x27' + tab + '\x27,' + JSON.stringify(visibleIds) + ')"></th>';
}

function _dnaCheckboxTd(tab, id) {
  var checked = _dna.selected[tab][id] ? ' checked' : '';
  return '<td style="text-align:center"><input type="checkbox"' + checked + ' onchange="_dnaToggleSel(\x27' + tab + '\x27,' + id + ')"></td>';
}

// ══════════════════════════════════════════════════════════════════════════════
//  ARCHIVE (private flag)
// ══════════════════════════════════════════════════════════════════════════════
// Individual DNA entries carry a `private` boolean. When
// S.settings.show_archived_items is off, archived entries don't reach the
// frontend (backend filters via X-Show-Archived header). When on, they
// come through and each row gets a toggle to archive or unarchive.
//
// This is NOT security. Backend still trusts the header from the client,
// and anyone technical can add the header manually via DevTools or curl.
// It's a UX filter for hiding personal/IP-sensitive entries from a
// non-technical viewer with app access.

// Table-name mapping: some UI-side tabs use kebab-case while the backend
// uses snake_case. The archive endpoint uses the backend name.
var _DNA_ARCHIVE_TABLE_MAP = {
  'primers':   'primers',
  'plasmids':  'plasmids',
  'gblocks':   'gblocks',
  'kit-parts': 'kit_parts',
  'parts':     'parts',
};

function _dnaArchiveModeOn() {
  // S is a top-level let in core.js and lives in the same bundled scope
  // as this file after build.py concatenates everything. window.S doesn't
  // work because top-level let/const bindings aren't attached to the
  // global object in browsers — that was the bug.
  return !!(typeof S !== 'undefined' && S.settings && S.settings.show_archived_items);
}

// Returns HTML for the actions cell: delete button, plus archive toggle
// when archive mode is on. Merged into one <td> so tables don't need a
// new column header.
function _dnaActionCell(uiTable, item) {
  var html = '<td style="white-space:nowrap">';
  if (_dnaArchiveModeOn()) {
    var backendTable = _DNA_ARCHIVE_TABLE_MAP[uiTable] || uiTable;
    var isPrivate = !!item.private;
    var icon = isPrivate ? '&#128194;' : '&#128193;';  // folder / open folder
    var title = isPrivate ? 'Unarchive (make visible)' : 'Archive (hide when Show archived is off)';
    var cls = isPrivate ? 'dna-arch dna-arch-on' : 'dna-arch';
    html += '<span class="' + cls + '" onclick="_dnaToggleArchived(\x27' + backendTable + '\x27,' + item.id + ',' + (!isPrivate) + ')" title="' + title + '">' + icon + '</span> ';
  }
  html += '<span class="dna-info" onclick="_dnaDrawerOpen(\x27view\x27,\x27' + uiTable + '\x27,' + item.id + ')" title="Details">\u24D8</span>';
  html += '<span class="dna-del" onclick="_dnaDeleteItem(\x27' + uiTable + '\x27,' + item.id + ')" title="Delete">\u00d7</span>';
  html += '</td>';
  return html;
}

async function _dnaToggleArchived(backendTable, itemId, newPrivate) {
  try {
    await api('POST', '/api/dna/toggle-archived/' + backendTable + '/' + itemId, {private: !!newPrivate});
    // Refresh the local cache so the row's icon updates and, if the setting
    // is off (never gets here in normal flow), the entry drops out on
    // subsequent renders.
    await _dnaLoadAll();
    _dnaRenderTable();
    toast(newPrivate ? 'Archived' : 'Unarchived');
  } catch (e) {
    toast('Archive toggle failed: ' + (e.message || e), true);
  }
}

// ══════════════════════════════════════════════════════════════════════════════
//  STOCK STATUS (traffic lights)
// ══════════════════════════════════════════════════════════════════════════════

var _dnaStockColors = { green: '#5b7a5e', amber: '#d4a017', red: '#c0392b', blue: '#4682B4' };
var _dnaStockLabels = { stock_dna: 'DNA', stock_glycerol: 'Glycerol', stock_verified: 'Verified' };
var _dnaStockTitles = { blue: 'Not made / On order', green: 'Have / Arrived', amber: 'Low / Running out', red: 'Out / Failed' };
var _dnaStockStates = ['', 'blue', 'green', 'amber', 'red'];

function _dnaStockDot(endpoint, id, field, value) {
  var color = _dnaStockColors[value] || '#d5cec0';
  var label = _dnaStockLabels[field] || field;
  var title = label + ': ' + (_dnaStockTitles[value] || 'Not set');
  return '<span class="dna-stock-dot" style="color:' + color + '" title="' + esc(title) + '" ' +
    'onclick="event.stopPropagation();_dnaStockCycle(\x27' + endpoint + '\x27,' + id + ',\x27' + field + '\x27,\x27' + (value || '') + '\x27)">\u25CF</span>';
}

function _dnaStockCell(endpoint, item, fields) {
  return fields.map(function(f) {
    return _dnaStockDot(endpoint, item.id, f, item[f] || '');
  }).join('');
}

function _dnaStockHeader(fields) {
  var tips = fields.map(function(f) { return _dnaStockLabels[f] || f; });
  return '<th title="' + esc(tips.join(' / ')) + '" style="white-space:nowrap">Stock <span class="muted" style="font-size:.68rem">(' + tips.join('/') + ')</span></th>';
}

async function _dnaStockCycle(endpoint, id, field, current) {
  var idx = _dnaStockStates.indexOf(current || '');
  var next = _dnaStockStates[(idx + 1) % _dnaStockStates.length];
  var body = {};
  body[field] = next;
  try {
    await api('PUT', '/api/' + endpoint + '/' + id, body);
    // Update local data without full refresh for snappy feel
    var lists = { primers: _dna.primers, plasmids: _dna.plasmids, gblocks: _dna.gblocks, 'kit-parts': _dna.kitParts, parts: _dna.parts };
    var list = lists[endpoint];
    if (list) {
      for (var i = 0; i < list.length; i++) {
        if (list[i].id === id) { list[i][field] = next; break; }
      }
    }
    _dnaRenderTable();
    _dnaDrawerRender(false);
  } catch(e) { toast('Error updating stock status', true); }
}

// Stock status for edit modals
function _dnaStockEditRow(item, fields) {
  var html = '<div style="display:flex;gap:.8rem;align-items:center;flex-wrap:wrap">';
  html += '<span class="muted" style="font-size:.82rem">Stock:</span>';
  fields.forEach(function(f) {
    var val = item[f] || '';
    var label = _dnaStockLabels[f] || f;
    html += '<label class="dna-stock-edit-label">' + label;
    html += '<select id="dna-ed-' + f + '" class="dna-input" style="font-size:.82rem;padding:.2rem .3rem">';
    html += '<option value=""' + (!val ? ' selected' : '') + '>\u2014</option>';
    html += '<option value="blue"' + (val === 'blue' ? ' selected' : '') + '>\uD83D\uDD35 Not made</option>';
    html += '<option value="green"' + (val === 'green' ? ' selected' : '') + '>\uD83D\uDFE2 Have</option>';
    html += '<option value="amber"' + (val === 'amber' ? ' selected' : '') + '>\uD83D\uDFE1 Low</option>';
    html += '<option value="red"' + (val === 'red' ? ' selected' : '') + '>\uD83D\uDD34 Out</option>';
    html += '</select></label>';
  });
  html += '</div>';
  return html;
}

// ══════════════════════════════════════════════════════════════════════════════
//  CROSS-LINK BUTTONS
// ══════════════════════════════════════════════════════════════════════════════

function _dnaCrossLinks(type, item) {
  var html = '';
  if (item.gb_file || item.sequence) {
    var cloningType = type === 'kit_part' ? 'kitpart' : type;
    html += '<span class="dna-xlink" onclick="_dnaGoCloning(\x27' + cloningType + '\x27,' + item.id + ')" title="View in Cloning">\uD83E\uDDEC</span>';
    html += '<span class="dna-xlink" onclick="_dnaGoSanger(\x27' + cloningType + '\x27,' + item.id + ')" title="Align (Sanger)">\uD83D\uDCCA</span>';
  }
  return html;
}

function _dnaGoCloning(type, id) {
  if (typeof S !== 'undefined') S._pendingSelect = { type: type, id: id };
  if (typeof setView === 'function') setView('cloning');
}

function _dnaGoSanger(type, id) {
  if (typeof S !== 'undefined') S._pendingSanger = { type: type, id: id };
  if (typeof setView === 'function') setView('sanger');
}

// ══════════════════════════════════════════════════════════════════════════════
//  PRIMER TABLE
// ══════════════════════════════════════════════════════════════════════════════

function _dnaPrimerTable() {
  var allItems = _dna.primers;
  var projFiltered = _dnaFilterByProject(allItems);
  var searchFields = ['name', 'sequence', 'use', 'box_number', 'project'];
  var filtered = _dnaApplyChips('primers', _dnaFilterItems(projFiltered, _dna.search.primers, searchFields));
  var s = _dna.sort.primers;
  var items = _dnaSortItems(filtered, s.col, s.dir);

  var html = '<div class="dna-section-hdr">PRIMERS</div>';
  html += _dnaSearchBar('primers', allItems.length, filtered.length);

  if (!allItems.length) {
    html += '<div class="dna-empty">No primers yet \u2014 use <b>+ Add</b> or import from a file.</div>';
  } else if (!items.length) {
    html += '<div class="dna-empty">No primers match your search.</div>';
  } else {
    var visibleIds = items.map(function(p) { return p.id; });
    html += _dnaBulkBar('primers', 'primers');
    html += '<div class="dna-table-wrap"><table class="dna-table"><thead><tr>';
    html += _dnaCheckboxTh('primers', visibleIds);
    html += '<th class="dna-th-sort" onclick="_dnaSortBy(\x27primers\x27,\x27name\x27)">Name' + _dnaSortIndicator('primers', 'name') + '</th>';
    html += '<th class="dna-th-sort" onclick="_dnaSortBy(\x27primers\x27,\x27sequence\x27)">Sequence' + _dnaSortIndicator('primers', 'sequence') + '</th>';
    html += '<th class="dna-th-sort" onclick="_dnaSortBy(\x27primers\x27,\x27use\x27)">Use' + _dnaSortIndicator('primers', 'use') + '</th>';
    html += '<th class="dna-th-sort" onclick="_dnaSortBy(\x27primers\x27,\x27project\x27)">Project' + _dnaSortIndicator('primers', 'project') + '</th>';
    html += '<th class="dna-th-sort" onclick="_dnaSortBy(\x27primers\x27,\x27box_number\x27)">Box #' + _dnaSortIndicator('primers', 'box_number') + '</th>';
    html += '<th>Tm</th>';
    html += _dnaStockHeader(['stock_dna']);
    html += '<th>.gb</th><th>Links</th><th style="width:2rem"></th>';
    html += '</tr></thead><tbody>';
    html += _dnaRenderRows(items, function(p) {
      var row = '<tr>';
      row += _dnaCheckboxTd('primers', p.id);
      row += '<td class="dna-cell-name dna-editable" onclick="_dnaEditPrimer(' + p.id + ')">' + esc(p.name) + '</td>';
      row += '<td class="dna-cell-seq" title="Click to edit" onclick="_dnaEditSeq(' + p.id + ')" style="cursor:pointer"><code>' + _dnaStyledSeqShort(p.sequence || '') + '</code></td>';
      row += '<td>' + esc(p.use || '') + '</td>';
      row += '<td>' + _dnaProjBadge(p) + '</td>';
      row += '<td>' + esc(p.box_number || '') + ' ' + _dnaBoxPositionBadges('primer', p.id) + '</td>';
      row += '<td>' + (p.tm ? '<span title="' + esc(p.tm_polymerase || '') + '">' + Number(p.tm).toFixed(1) + '\u00b0</span>' : '<span class="muted">\u2014</span>') + '</td>';
      row += '<td>' + _dnaStockCell('primers', p, ['stock_dna']) + '</td>';
      row += '<td>' + _dnaGbCell('primer', p) + '</td>';
      row += '<td>' + _dnaCrossLinks('primer', p) + '</td>';
      row += _dnaActionCell('primers', p);
      row += '</tr>';
      return row;
    });
    html += '</tbody></table></div>';
  }

  return html;
}

function _dnaAddPrimerRow() {
  var html = '<div class="dna-add-row">';
  html += '<input id="dna-p-name" placeholder="Primer name" class="dna-input" style="flex:2">';
  html += '<input id="dna-p-seq" placeholder="Sequence" class="dna-input" style="flex:3">';
  html += '<input id="dna-p-use" placeholder="Use" class="dna-input" style="flex:2">';
  html += '<input id="dna-p-project" placeholder="Project" class="dna-input" style="flex:1" list="global-projects">';
  html += '<input id="dna-p-box" placeholder="Box #" class="dna-input" style="flex:1">';
  html += '<button class="btn btn-sm" onclick="_dnaAddPrimer()">Add</button>';
  html += '</div>';
  html += _dnaProjectDatalist();
  return html;
}

function _dnaProjectDatalist() {
  var html = '<datalist id="dna-proj-list">';
  for (var i = 0; i < _dna.projects.length; i++) {
    html += '<option value="' + esc(_dna.projects[i]) + '">';
  }
  html += '</datalist>';
  // subcategory datalist — all known subcategories across all projects
  html += '<datalist id="dna-sub-list">';
  var allSubs = {};
  Object.keys(_dna.subcategories).forEach(function(proj) {
    (_dna.subcategories[proj] || []).forEach(function(s) { allSubs[s] = 1; });
  });
  Object.keys(allSubs).sort().forEach(function(s) {
    html += '<option value="' + esc(s) + '">';
  });
  html += '</datalist>';
  return html;
}

function _dnaToggleGroup() {
  _dna.groupByProject = !_dna.groupByProject;
  _dnaRefresh();
}

// Group items by project > subcategory, returns [{project, subcategory, items}]
function _dnaGroupItems(items) {
  var groups = {};
  items.forEach(function(item) {
    var proj = item.project || '';
    var sub = item.subcategory || '';
    var key = proj + '|||' + sub;
    if (!groups[key]) groups[key] = { project: proj, subcategory: sub, items: [] };
    groups[key].items.push(item);
  });
  // Sort: items with project first, then by project name, then subcategory
  var result = Object.values(groups);
  result.sort(function(a, b) {
    if (a.project && !b.project) return -1;
    if (!a.project && b.project) return 1;
    var cp = _dnaNaturalCmp(a.project, b.project);
    if (cp !== 0) return cp;
    return _dnaNaturalCmp(a.subcategory, b.subcategory);
  });
  return result;
}

function _dnaGroupHeader(project, subcategory, count) {
  var label = project || 'Ungrouped';
  if (subcategory) label += ' \u203A ' + subcategory;
  return '<tr class="dna-group-row"><td colspan="99"><span class="dna-group-label">' +
    esc(label) + '</span> <span class="muted" style="font-size:.76rem">(' + count + ')</span></td></tr>';
}

function _dnaRenderRows(items, rowFn) {
  var html = '';
  if (!_dna.groupByProject) {
    items.forEach(function(item) { html += rowFn(item); });
  } else {
    var groups = _dnaGroupItems(items);
    groups.forEach(function(g) {
      html += _dnaGroupHeader(g.project, g.subcategory, g.items.length);
      g.items.forEach(function(item) { html += rowFn(item); });
    });
  }
  return html;
}

function _dnaProjBadge(item) {
  if (!item.project) return '<span class="muted">\u2014</span>';
  var label = esc(item.project);
  if (item.subcategory) label += ' <span class="dna-sub-sep">\u203A</span> ' + esc(item.subcategory);
  return '<span class="dna-project-badge">' + label + '</span>';
}

function _dnaStyledSeqShort(seq) {
  var out = '';
  var count = 0;
  for (var i = 0; i < seq.length; i++) {
    var c = seq[i];
    if (!'ACGTacgt'.includes(c)) continue;
    if (count >= 40) { out += '...'; break; }
    if (c === c.toLowerCase() && c !== c.toUpperCase()) {
      out += '<span style="color:#c0a88a">' + esc(c) + '</span>';
    } else {
      out += esc(c);
    }
    count++;
  }
  return out;
}

async function _dnaAddPrimer() {
  var name = (document.getElementById('dna-p-name') || {}).value || '';
  if (!name.trim()) { toast('Primer name is required.'); return; }
  try {
    await api('POST', '/api/primers', {
      name: name.trim(),
      sequence: (document.getElementById('dna-p-seq') || {}).value || '',
      use: (document.getElementById('dna-p-use') || {}).value || '',
      box_number: (document.getElementById('dna-p-box') || {}).value || '',
      project: (document.getElementById('dna-p-project') || {}).value || ''
    });
    toast('Primer added.'); _dnaRefresh();
  } catch(e) { toast('Error: ' + e.message); }
}

// ══════════════════════════════════════════════════════════════════════════════
//  PLASMID TABLE
// ══════════════════════════════════════════════════════════════════════════════

function _dnaPlasmidTable() {
  var allItems = _dna.plasmids;
  var projFiltered = _dnaFilterByProject(allItems);
  var searchFields = ['name', 'use', 'box_location', 'glycerol_location', 'project', 'antibiotic_resistance'];
  var filtered = _dnaApplyChips('plasmids', _dnaFilterItems(projFiltered, _dna.search.plasmids, searchFields));
  var s = _dna.sort.plasmids;
  var items = _dnaSortItems(filtered, s.col, s.dir);
  var anyGb = allItems.some(function(p) { return p.gb_file; });

  var html = '<div class="dna-section-hdr">PLASMIDS</div>';
  html += _dnaSearchBar('plasmids', allItems.length, filtered.length);

  if (!allItems.length) {
    html += '<div class="dna-empty">No plasmids yet \u2014 use <b>+ Add</b> or import from a file.</div>';
  } else if (!items.length) {
    html += '<div class="dna-empty">No plasmids match your search.</div>';
  } else {
    var visibleIds = items.map(function(p) { return p.id; });
    html += _dnaBulkBar('plasmids', 'plasmids');
    html += '<div class="dna-table-wrap"><table class="dna-table"><thead><tr>';
    html += _dnaCheckboxTh('plasmids', visibleIds);
    html += '<th class="dna-th-sort" onclick="_dnaSortBy(\x27plasmids\x27,\x27name\x27)">Name' + _dnaSortIndicator('plasmids', 'name') + '</th>';
    html += '<th class="dna-th-sort" onclick="_dnaSortBy(\x27plasmids\x27,\x27use\x27)">Use' + _dnaSortIndicator('plasmids', 'use') + '</th>';
    html += '<th>Resistance</th>';
    html += '<th class="dna-th-sort" onclick="_dnaSortBy(\x27plasmids\x27,\x27project\x27)">Project' + _dnaSortIndicator('plasmids', 'project') + '</th>';
    html += '<th class="dna-th-sort" onclick="_dnaSortBy(\x27plasmids\x27,\x27box_location\x27)">Box' + _dnaSortIndicator('plasmids', 'box_location') + '</th>';
    html += '<th class="dna-th-sort" onclick="_dnaSortBy(\x27plasmids\x27,\x27glycerol_location\x27)">Glycerol' + _dnaSortIndicator('plasmids', 'glycerol_location') + '</th>';
    html += _dnaStockHeader(['stock_dna', 'stock_glycerol', 'stock_verified']);
    html += '<th>.gb</th><th>Links</th><th style="width:2rem"></th>';
    html += '</tr></thead><tbody>';
    html += _dnaRenderRows(items, function(p) {
      var row = '<tr>';
      row += _dnaCheckboxTd('plasmids', p.id);
      row += '<td class="dna-cell-name dna-editable" onclick="_dnaEditPlasmid(' + p.id + ')">' + esc(p.name) + '</td>';
      row += '<td>' + esc(p.use || '') + '</td>';
      row += '<td>' + _dnaResistanceCell(p) + '</td>';
      row += '<td>' + _dnaProjBadge(p) + '</td>';
      row += '<td>' + esc(p.box_location || '') + ' ' + _dnaBoxPositionBadges('plasmid', p.id) + '</td>';
      row += '<td>' + esc(p.glycerol_location || '') + '</td>';
      row += '<td>' + _dnaStockCell('plasmids', p, ['stock_dna', 'stock_glycerol', 'stock_verified']) + '</td>';
      row += '<td>' + _dnaGbCell('plasmid', p) + '</td>';
      row += '<td>' + _dnaCrossLinks('plasmid', p) + '</td>';
      row += _dnaActionCell('plasmids', p);
      row += '</tr>';
      return row;
    });
    html += '</tbody></table></div>';

    if (anyGb) {
      html += '<div style="margin-top:.3rem;text-align:right">';
      html += '<button class="btn btn-sm" onclick="_dnaRescanResistance()" title="Re-parse all .gb files" style="font-size:.78rem;color:#8a7f72">\uD83D\uDD0D Rescan .gb files for resistance</button>';
      html += '</div>';
    }
  }

  return html;
}

function _dnaResistanceCell(p) {
  var res = p.antibiotic_resistance || '';
  if (!res) {
    if (p.gb_file) return '<span class="muted" style="font-size:.78rem">none detected</span>';
    return '<span class="muted">\u2014</span>';
  }
  var parts = res.split(',');
  var html = '';
  parts.forEach(function(r) {
    r = r.trim();
    if (r) html += '<span class="dna-resist-badge">' + esc(r) + '</span> ';
  });
  return html;
}

async function _dnaRescanResistance() {
  try {
    var data = await api('POST', '/api/plasmids/rescan-resistance');
    toast(data.updated + ' plasmid(s) rescanned.');
    _dnaRefresh();
  } catch(e) { toast('Error: ' + e.message); }
}

async function _dnaAddPlasmid() {
  var name = (document.getElementById('dna-pl-name') || {}).value || '';
  if (!name.trim()) { toast('Plasmid name is required.'); return; }
  try {
    await api('POST', '/api/plasmids', {
      name: name.trim(),
      use: (document.getElementById('dna-pl-use') || {}).value || '',
      box_location: (document.getElementById('dna-pl-box') || {}).value || '',
      glycerol_location: (document.getElementById('dna-pl-gly') || {}).value || '',
      project: (document.getElementById('dna-pl-project') || {}).value || ''
    });
    toast('Plasmid added.'); _dnaRefresh();
  } catch(e) { toast('Error: ' + e.message); }
}

// ══════════════════════════════════════════════════════════════════════════════
//  GBLOCK TABLE
// ══════════════════════════════════════════════════════════════════════════════

function _dnaGblockTable() {
  var allItems = _dna.gblocks;
  var projFiltered = _dnaFilterByProject(allItems);
  var searchFields = ['name', 'sequence', 'use', 'project', 'supplier', 'order_id', 'box_number', 'notes'];
  var filtered = _dnaApplyChips('gblocks', _dnaFilterItems(projFiltered, _dna.search.gblocks, searchFields));
  var s = _dna.sort.gblocks;
  var items = _dnaSortItems(filtered, s.col, s.dir);

  var html = '<div class="dna-section-hdr">GBLOCKS</div>';
  html += _dnaSearchBar('gblocks', allItems.length, filtered.length);

  if (!allItems.length) {
    html += '<div class="dna-empty">No gBlocks yet \u2014 use <b>+ Add</b> or import from a file.</div>';
  } else if (!items.length) {
    html += '<div class="dna-empty">No gBlocks match your search.</div>';
  } else {
    var visibleIds = items.map(function(g) { return g.id; });
    html += _dnaBulkBar('gblocks', 'gblocks');
    html += '<div class="dna-table-wrap"><table class="dna-table"><thead><tr>';
    html += _dnaCheckboxTh('gblocks', visibleIds);
    html += '<th class="dna-th-sort" onclick="_dnaSortBy(\x27gblocks\x27,\x27name\x27)">Name' + _dnaSortIndicator('gblocks', 'name') + '</th>';
    html += '<th class="dna-th-sort" onclick="_dnaSortBy(\x27gblocks\x27,\x27length\x27)">Length' + _dnaSortIndicator('gblocks', 'length') + '</th>';
    html += '<th>GC%</th>';
    html += '<th class="dna-th-sort" onclick="_dnaSortBy(\x27gblocks\x27,\x27use\x27)">Use' + _dnaSortIndicator('gblocks', 'use') + '</th>';
    html += '<th class="dna-th-sort" onclick="_dnaSortBy(\x27gblocks\x27,\x27project\x27)">Project' + _dnaSortIndicator('gblocks', 'project') + '</th>';
    html += '<th class="dna-th-sort" onclick="_dnaSortBy(\x27gblocks\x27,\x27supplier\x27)">Supplier' + _dnaSortIndicator('gblocks', 'supplier') + '</th>';
    html += '<th>Order ID</th><th>Box #</th>';
    html += _dnaStockHeader(['stock_dna']);
    html += '<th>.gb</th><th>Links</th><th style="width:2rem"></th>';
    html += '</tr></thead><tbody>';
    html += _dnaRenderRows(items, function(g) {
      var gc = _dnaCalcGC(g.sequence || '');
      var row = '<tr>';
      row += _dnaCheckboxTd('gblocks', g.id);
      row += '<td class="dna-cell-name dna-editable" onclick="_dnaEditGblock(' + g.id + ')">' + esc(g.name) + '</td>';
      row += '<td>' + (g.length || 0) + ' bp</td>';
      row += '<td>' + gc + '%</td>';
      row += '<td>' + esc(g.use || '') + '</td>';
      row += '<td>' + _dnaProjBadge(g) + '</td>';
      row += '<td>' + esc(g.supplier || '') + '</td>';
      row += '<td>' + esc(g.order_id || '') + '</td>';
      row += '<td>' + esc(g.box_number || '') + ' ' + _dnaBoxPositionBadges('gblock', g.id) + '</td>';
      row += '<td>' + _dnaStockCell('gblocks', g, ['stock_dna']) + '</td>';
      row += '<td>' + _dnaGbCell('gblock', g) + '</td>';
      row += '<td>' + _dnaCrossLinks('gblock', g) + '</td>';
      row += _dnaActionCell('gblocks', g);
      row += '</tr>';
      return row;
    });
    html += '</tbody></table></div>';
  }

  return html;
}

function _dnaCalcGC(seq) {
  var clean = seq.replace(/[^ACGTacgt]/g, '');
  if (!clean.length) return '0.0';
  var gc = clean.replace(/[^GCgc]/g, '').length;
  return (gc / clean.length * 100).toFixed(1);
}

function _dnaShowGblockForm() {
  var ov = document.getElementById('dna-import-overlay');
  if (!ov) return;
  var html = '<div class="dna-modal" style="max-width:600px">';
  html += '<div style="display:flex;justify-content:space-between;align-items:baseline">';
  html += '<h3 style="margin:0">Add gBlock</h3>';
  html += '<span class="dna-del" onclick="_dnaCloseOverlay()" style="font-size:1.4rem">\u00d7</span>';
  html += '</div>';
  html += '<div style="display:flex;flex-direction:column;gap:.6rem;margin-top:1rem">';
  html += '<input id="dna-gb-name" class="dna-input" placeholder="Name (e.g. gBlock_GFP_spacer_RFP)">';
  html += '<textarea id="dna-gb-seq" class="dna-seq-textarea" placeholder="Paste DNA sequence\u2026" rows="4"></textarea>';
  html += '<div style="display:flex;gap:.5rem;flex-wrap:wrap">';
  html += '<input id="dna-gb-use" class="dna-input" placeholder="Use" style="flex:2">';
  html += '<input id="dna-gb-project" class="dna-input" placeholder="Project" style="flex:1" list="global-projects">';
  html += '</div>';
  html += '<div style="display:flex;gap:.5rem;flex-wrap:wrap">';
  html += '<input id="dna-gb-supplier" class="dna-input" placeholder="Supplier" value="IDT" style="flex:1">';
  html += '<input id="dna-gb-order" class="dna-input" placeholder="Order ID" style="flex:1">';
  html += '<input id="dna-gb-box" class="dna-input" placeholder="Box #" style="flex:1">';
  html += '</div>';
  html += '<textarea id="dna-gb-notes" class="dna-input" placeholder="Notes" rows="2" style="resize:vertical"></textarea>';
  html += '<div style="display:flex;gap:.5rem;align-items:center">';
  html += '<label class="dna-gb-upload-label"><span class="dna-gb-upload-btn">\uD83D\uDCCE Attach .gb file</span><input type="file" id="dna-gb-file" accept=".gb,.gbk,.genbank" style="display:none" onchange="_dnaFormFileLabel(this,\x27dna-gb-file-name\x27)"></label>';
  html += '<span id="dna-gb-file-name" class="muted" style="font-size:.82rem"></span>';
  html += '</div>';
  html += '<button class="btn btn-sm" style="align-self:flex-start;background:#5b7a5e;color:#fff" onclick="_dnaSubmitGblock()">Save gBlock</button>';
  html += '</div>';
  html += _dnaProjectDatalist();
  html += '</div>';
  ov.innerHTML = html;
  ov.style.display = '';
}

async function _dnaSubmitGblock() {
  var name = (document.getElementById('dna-gb-name') || {}).value || '';
  if (!name.trim()) { toast('Name is required.'); return; }
  try {
    var item = await api('POST', '/api/gblocks', {
      name: name.trim(),
      sequence: (document.getElementById('dna-gb-seq') || {}).value || '',
      use: (document.getElementById('dna-gb-use') || {}).value || '',
      project: (document.getElementById('dna-gb-project') || {}).value || '',
      supplier: (document.getElementById('dna-gb-supplier') || {}).value || 'IDT',
      order_id: (document.getElementById('dna-gb-order') || {}).value || '',
      box_number: (document.getElementById('dna-gb-box') || {}).value || '',
      notes: (document.getElementById('dna-gb-notes') || {}).value || ''
    });
    // Upload .gb file if selected
    var fileInput = document.getElementById('dna-gb-file');
    if (fileInput && fileInput.files.length && item.id) {
      await _dnaUploadGbForNew('gblocks', item.id, fileInput);
    }
    toast('gBlock added.');
    _dnaCloseOverlay();
    _dnaRefresh();
  } catch(e) { toast('Error: ' + e.message); }
}

// ══════════════════════════════════════════════════════════════════════════════
//  KIT PARTS TABLE
// ══════════════════════════════════════════════════════════════════════════════

var _dnaKitNames = ['MoClo Toolkit', 'iGEM Distribution Kit', 'CIDAR MoClo', 'Custom'];
var _dnaPartTypes = ['Level 0', 'Level 1', 'Level 2', 'Promoter', 'RBS', 'CDS', 'Terminator', 'Connector', 'Resistance Marker', 'Origin', 'Other'];

function _dnaKitPartTable() {
  var allItems = _dna.kitParts;
  var projFiltered = _dnaFilterByProject(allItems);

  // additional kit/type filters
  var afterKit = projFiltered;
  if (_dna.filter.kit_name) {
    afterKit = afterKit.filter(function(p) { return (p.kit_name || '') === _dna.filter.kit_name; });
  }
  if (_dna.filter.part_type) {
    afterKit = afterKit.filter(function(p) { return (p.part_type || '') === _dna.filter.part_type; });
  }

  var searchFields = ['name', 'kit_name', 'part_type', 'description', 'project', 'resistance', 'notes'];
  var filtered = _dnaApplyChips('kitParts', _dnaFilterItems(afterKit, _dna.search.kitParts, searchFields));
  var s = _dna.sort.kitParts;
  var items = _dnaSortItems(filtered, s.col, s.dir);

  var html = '<div class="dna-section-hdr">KIT PARTS</div>';

  // filter chips row
  html += '<div style="display:flex;gap:.4rem;flex-wrap:wrap;margin-bottom:.5rem">';
  // kit name chips
  var kits = {};
  allItems.forEach(function(p) { if (p.kit_name) kits[p.kit_name] = 1; });
  var kitList = Object.keys(kits).sort();
  kitList.forEach(function(k) {
    var active = _dna.filter.kit_name === k;
    html += '<span class="dna-chip' + (active ? ' active' : '') + '" onclick="_dnaToggleKitFilter(\x27kit_name\x27,\x27' + k.replace(/'/g, '\x27') + '\x27)">' + esc(k) + '</span>';
  });
  // part type chips
  var types = {};
  allItems.forEach(function(p) { if (p.part_type) types[p.part_type] = 1; });
  var typeList = Object.keys(types).sort();
  typeList.forEach(function(t) {
    var active = _dna.filter.part_type === t;
    html += '<span class="dna-chip dna-chip-type' + (active ? ' active' : '') + '" onclick="_dnaToggleKitFilter(\x27part_type\x27,\x27' + t.replace(/'/g, '\x27') + '\x27)">' + esc(t) + '</span>';
  });
  if (_dna.filter.kit_name || _dna.filter.part_type) {
    html += '<span class="dna-chip dna-chip-clear" onclick="_dnaClearKitFilters()">Clear filters \u00d7</span>';
  }
  html += '</div>';

  html += _dnaSearchBar('kitParts', allItems.length, filtered.length);

  if (!allItems.length) {
    html += '<div class="dna-empty">No kit parts yet \u2014 use <b>+ Add</b> or import from a file.</div>';
  } else if (!items.length) {
    html += '<div class="dna-empty">No kit parts match your filters.</div>';
  } else {
    var visibleIds = items.map(function(p) { return p.id; });
    html += _dnaBulkBar('kitParts', 'kit-parts');
    html += '<div class="dna-table-wrap"><table class="dna-table"><thead><tr>';
    html += _dnaCheckboxTh('kitParts', visibleIds);
    html += '<th class="dna-th-sort" onclick="_dnaSortBy(\x27kitParts\x27,\x27name\x27)">Name' + _dnaSortIndicator('kitParts', 'name') + '</th>';
    html += '<th class="dna-th-sort" onclick="_dnaSortBy(\x27kitParts\x27,\x27kit_name\x27)">Kit' + _dnaSortIndicator('kitParts', 'kit_name') + '</th>';
    html += '<th class="dna-th-sort" onclick="_dnaSortBy(\x27kitParts\x27,\x27part_type\x27)">Type' + _dnaSortIndicator('kitParts', 'part_type') + '</th>';
    html += '<th>Description</th>';
    html += '<th class="dna-th-sort" onclick="_dnaSortBy(\x27kitParts\x27,\x27project\x27)">Project' + _dnaSortIndicator('kitParts', 'project') + '</th>';
    html += '<th>Resistance</th>';
    html += '<th>Box</th>';
    html += _dnaStockHeader(['stock_dna', 'stock_glycerol', 'stock_verified']);
    html += '<th>.gb</th><th>Links</th><th style="width:2rem"></th>';
    html += '</tr></thead><tbody>';
    html += _dnaRenderRows(items, function(p) {
      var row = '<tr>';
      row += _dnaCheckboxTd('kitParts', p.id);
      row += '<td class="dna-cell-name"><span class="dna-editable" onclick="_dnaEditKitPart(' + p.id + ')">' + esc(p.name) + '</span>';
      if (p.source_url) row += ' <a href="' + esc(p.source_url) + '" target="_blank" title="Source" class="dna-ext-link">\u2197</a>';
      row += '</td>';
      row += '<td>' + esc(p.kit_name || '') + '</td>';
      row += '<td>' + (p.part_type ? '<span class="dna-type-badge">' + esc(p.part_type) + '</span>' : '') + '</td>';
      row += '<td style="max-width:200px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="' + esc(p.description || '') + '">' + esc(p.description || '') + '</td>';
      row += '<td>' + _dnaProjBadge(p) + '</td>';
      row += '<td>' + esc(p.resistance || '') + '</td>';
      row += '<td>' + esc(p.box_location || '') + ' ' + _dnaBoxPositionBadges('kit_part', p.id) + '</td>';
      row += '<td>' + _dnaStockCell('kit-parts', p, ['stock_dna', 'stock_glycerol', 'stock_verified']) + '</td>';
      row += '<td>' + _dnaGbCell('kit-part', p, 'kitpart') + '</td>';
      row += '<td>' + _dnaCrossLinks('kit_part', p) + '</td>';
      row += _dnaActionCell('kit-parts', p);
      row += '</tr>';
      return row;
    });
    html += '</tbody></table></div>';
  }

  return html;
}

function _dnaToggleKitFilter(key, val) {
  if (_dna.filter[key] === val) _dna.filter[key] = '';
  else _dna.filter[key] = val;
  _dnaRenderTable();
}

function _dnaClearKitFilters() {
  _dna.filter.kit_name = '';
  _dna.filter.part_type = '';
  _dnaRenderTable();
}

function _dnaShowKitPartForm() {
  var ov = document.getElementById('dna-import-overlay');
  if (!ov) return;
  var html = '<div class="dna-modal" style="max-width:600px">';
  html += '<div style="display:flex;justify-content:space-between;align-items:baseline">';
  html += '<h3 style="margin:0">Add Kit Part</h3>';
  html += '<span class="dna-del" onclick="_dnaCloseOverlay()" style="font-size:1.4rem">\u00d7</span>';
  html += '</div>';
  html += '<div style="display:flex;flex-direction:column;gap:.6rem;margin-top:1rem">';
  html += '<input id="dna-kp-name" class="dna-input" placeholder="Name (e.g. pGT400, J23100)">';
  html += '<div style="display:flex;gap:.5rem">';
  html += '<select id="dna-kp-kit" class="dna-input" style="flex:1"><option value="">Kit\u2026</option>';
  _dnaKitNames.forEach(function(k) { html += '<option value="' + esc(k) + '">' + esc(k) + '</option>'; });
  html += '</select>';
  html += '<select id="dna-kp-type" class="dna-input" style="flex:1"><option value="">Part type\u2026</option>';
  _dnaPartTypes.forEach(function(t) { html += '<option value="' + esc(t) + '">' + esc(t) + '</option>'; });
  html += '</select>';
  html += '</div>';
  html += '<input id="dna-kp-desc" class="dna-input" placeholder="Description">';
  html += '<div style="display:flex;gap:.5rem;flex-wrap:wrap">';
  html += '<input id="dna-kp-project" class="dna-input" placeholder="Project" style="flex:1" list="global-projects">';
  html += '<input id="dna-kp-resist" class="dna-input" placeholder="Resistance (e.g. Amp)" style="flex:1">';
  html += '</div>';
  html += '<div style="display:flex;gap:.5rem;flex-wrap:wrap">';
  html += '<input id="dna-kp-box" class="dna-input" placeholder="Box location" style="flex:1">';
  html += '<input id="dna-kp-gly" class="dna-input" placeholder="Glycerol location" style="flex:1">';
  html += '</div>';
  html += '<input id="dna-kp-url" class="dna-input" placeholder="Source URL (e.g. Addgene link)">';
  html += '<textarea id="dna-kp-notes" class="dna-input" placeholder="Notes" rows="2" style="resize:vertical"></textarea>';
  html += '<div style="display:flex;gap:.5rem;align-items:center">';
  html += '<label class="dna-gb-upload-label"><span class="dna-gb-upload-btn">\uD83D\uDCCE Attach .gb file</span><input type="file" id="dna-kp-file" accept=".gb,.gbk,.genbank" style="display:none" onchange="_dnaFormFileLabel(this,\x27dna-kp-file-name\x27)"></label>';
  html += '<span id="dna-kp-file-name" class="muted" style="font-size:.82rem"></span>';
  html += '</div>';
  html += '<button class="btn btn-sm" style="align-self:flex-start;background:#5b7a5e;color:#fff" onclick="_dnaSubmitKitPart()">Save Kit Part</button>';
  html += '</div>';
  html += _dnaProjectDatalist();
  html += '</div>';
  ov.innerHTML = html;
  ov.style.display = '';
}

async function _dnaSubmitKitPart() {
  var name = (document.getElementById('dna-kp-name') || {}).value || '';
  if (!name.trim()) { toast('Name is required.'); return; }
  try {
    var item = await api('POST', '/api/kit-parts', {
      name: name.trim(),
      kit_name: (document.getElementById('dna-kp-kit') || {}).value || '',
      part_type: (document.getElementById('dna-kp-type') || {}).value || '',
      description: (document.getElementById('dna-kp-desc') || {}).value || '',
      project: (document.getElementById('dna-kp-project') || {}).value || '',
      resistance: (document.getElementById('dna-kp-resist') || {}).value || '',
      box_location: (document.getElementById('dna-kp-box') || {}).value || '',
      glycerol_location: (document.getElementById('dna-kp-gly') || {}).value || '',
      source_url: (document.getElementById('dna-kp-url') || {}).value || '',
      notes: (document.getElementById('dna-kp-notes') || {}).value || ''
    });
    // Upload .gb file if selected
    var fileInput = document.getElementById('dna-kp-file');
    if (fileInput && fileInput.files.length && item.id) {
      await _dnaUploadGbForNew('kit-parts', item.id, fileInput);
    }
    toast('Kit part added.');
    _dnaCloseOverlay();
    _dnaRefresh();
  } catch(e) { toast('Error: ' + e.message); }
}

// ══════════════════════════════════════════════════════════════════════════════
//  PARTS TABLE (assembled/constructed parts)
// ══════════════════════════════════════════════════════════════════════════════

function _dnaPartsTable() {
  var allItems = _dna.parts;
  var projFiltered = _dnaFilterByProject(allItems);
  var searchFields = ['name', 'description', 'sequence', 'project', 'subcategory', 'part_type', 'source_feature', 'notes'];
  var filtered = _dnaApplyChips('parts', _dnaFilterItems(projFiltered, _dna.search.parts, searchFields));
  var s = _dna.sort.parts;
  var items = _dnaSortItems(filtered, s.col, s.dir);

  var html = '<div class="dna-section-hdr">PARTS</div>';
  html += _dnaSearchBar('parts', allItems.length, filtered.length);

  if (!allItems.length) {
    html += '<div class="dna-empty">No parts yet \u2014 use <b>+ Add</b> or build from the Circuit Builder.</div>';
  } else if (!items.length) {
    html += '<div class="dna-empty">No parts match your search.</div>';
  } else {
    var visibleIds = items.map(function(p) { return p.id; });
    html += _dnaBulkBar('parts', 'parts');
    html += '<div class="dna-table-wrap"><table class="dna-table"><thead><tr>';
    html += _dnaCheckboxTh('parts', visibleIds);
    html += '<th class="dna-th-sort" onclick="_dnaSortBy(\x27parts\x27,\x27name\x27)">Name' + _dnaSortIndicator('parts', 'name') + '</th>';
    html += '<th class="dna-th-sort" onclick="_dnaSortBy(\x27parts\x27,\x27part_type\x27)">Type' + _dnaSortIndicator('parts', 'part_type') + '</th>';
    html += '<th class="dna-th-sort" onclick="_dnaSortBy(\x27parts\x27,\x27length\x27)">Length' + _dnaSortIndicator('parts', 'length') + '</th>';
    html += '<th>Description</th>';
    html += '<th class="dna-th-sort" onclick="_dnaSortBy(\x27parts\x27,\x27project\x27)">Project' + _dnaSortIndicator('parts', 'project') + '</th>';
    html += '<th>Source</th>';
    html += '<th>Box</th>';
    html += _dnaStockHeader(['stock_dna', 'stock_glycerol', 'stock_verified']);
    html += '<th>.gb</th><th>Links</th><th style="width:2rem"></th>';
    html += '</tr></thead><tbody>';
    html += _dnaRenderRows(items, function(p) {
      var row = '<tr>';
      row += _dnaCheckboxTd('parts', p.id);
      row += '<td class="dna-cell-name dna-editable" onclick="_dnaEditPart(' + p.id + ')">' + esc(p.name) + '</td>';
      row += '<td>' + (p.part_type ? '<span class="dna-type-badge">' + esc(p.part_type) + '</span>' : '') + '</td>';
      row += '<td>' + (p.length || 0) + ' bp</td>';
      row += '<td style="max-width:200px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="' + esc(p.description || '') + '">' + esc(p.description || '') + '</td>';
      row += '<td>' + _dnaProjBadge(p) + '</td>';
      row += '<td>' + esc(p.source_feature || '') + '</td>';
      row += '<td>' + esc(p.box_location || '') + ' ' + _dnaBoxPositionBadges('part', p.id) + '</td>';
      row += '<td>' + _dnaStockCell('parts', p, ['stock_dna', 'stock_glycerol', 'stock_verified']) + '</td>';
      row += '<td>' + _dnaGbCell('part', p) + '</td>';
      row += '<td>' + _dnaCrossLinks('part', p) + '</td>';
      row += _dnaActionCell('parts', p);
      row += '</tr>';
      return row;
    });
    html += '</tbody></table></div>';
  }

  return html;
}

function _dnaShowPartForm() {
  var ov = document.getElementById('dna-import-overlay');
  if (!ov) return;
  var typeOpts = ['Assembled', 'Construct', 'Module', 'Cassette', 'Fragment', 'Other'];
  var html = '<div class="dna-modal" style="max-width:600px">';
  html += '<div style="display:flex;justify-content:space-between;align-items:baseline">';
  html += '<h3 style="margin:0">Add Part</h3>';
  html += '<span class="dna-del" onclick="_dnaCloseOverlay()" style="font-size:1.4rem">\u00d7</span>';
  html += '</div>';
  html += '<div style="display:flex;flex-direction:column;gap:.6rem;margin-top:1rem">';
  html += '<input id="dna-pt-name" class="dna-input" placeholder="Name">';
  html += '<div style="display:flex;gap:.5rem">';
  html += '<select id="dna-pt-type" class="dna-input" style="flex:1"><option value="">Part type\u2026</option>';
  typeOpts.forEach(function(t) { html += '<option value="' + esc(t) + '">' + esc(t) + '</option>'; });
  html += '</select>';
  html += '<input id="dna-pt-source" class="dna-input" placeholder="Source (e.g. Circuit Builder)" style="flex:1">';
  html += '</div>';
  html += '<input id="dna-pt-desc" class="dna-input" placeholder="Description">';
  html += '<textarea id="dna-pt-seq" class="dna-seq-textarea" placeholder="Paste DNA sequence\u2026" rows="3"></textarea>';
  html += '<div style="display:flex;gap:.5rem;flex-wrap:wrap">';
  html += '<input id="dna-pt-project" class="dna-input" placeholder="Project" style="flex:1" list="global-projects">';
  html += '<input id="dna-pt-sub" class="dna-input" placeholder="Subcategory" style="flex:1" list="dna-sub-list">';
  html += '</div>';
  html += '<div style="display:flex;gap:.5rem;flex-wrap:wrap">';
  html += '<input id="dna-pt-box" class="dna-input" placeholder="Box location" style="flex:1">';
  html += '<input id="dna-pt-gly" class="dna-input" placeholder="Glycerol location" style="flex:1">';
  html += '</div>';
  html += '<textarea id="dna-pt-notes" class="dna-input" placeholder="Notes" rows="2" style="resize:vertical"></textarea>';
  html += '<div style="display:flex;gap:.5rem;align-items:center">';
  html += '<label class="dna-gb-upload-label"><span class="dna-gb-upload-btn">\uD83D\uDCCE Attach .gb file</span><input type="file" id="dna-pt-file" accept=".gb,.gbk,.genbank" style="display:none" onchange="_dnaFormFileLabel(this,\x27dna-pt-file-name\x27)"></label>';
  html += '<span id="dna-pt-file-name" class="muted" style="font-size:.82rem"></span>';
  html += '</div>';
  html += '<button class="btn btn-sm" style="align-self:flex-start;background:#5b7a5e;color:#fff" onclick="_dnaSubmitPart()">Save Part</button>';
  html += '</div>';
  html += _dnaProjectDatalist();
  html += '</div>';
  ov.innerHTML = html;
  ov.style.display = '';
}

async function _dnaSubmitPart() {
  var name = (document.getElementById('dna-pt-name') || {}).value || '';
  if (!name.trim()) { toast('Name is required.'); return; }
  try {
    var item = await api('POST', '/api/parts', {
      name: name.trim(),
      part_type: (document.getElementById('dna-pt-type') || {}).value || '',
      source_feature: (document.getElementById('dna-pt-source') || {}).value || '',
      description: (document.getElementById('dna-pt-desc') || {}).value || '',
      sequence: (document.getElementById('dna-pt-seq') || {}).value || '',
      project: (document.getElementById('dna-pt-project') || {}).value || '',
      subcategory: (document.getElementById('dna-pt-sub') || {}).value || '',
      box_location: (document.getElementById('dna-pt-box') || {}).value || '',
      glycerol_location: (document.getElementById('dna-pt-gly') || {}).value || '',
      notes: (document.getElementById('dna-pt-notes') || {}).value || ''
    });
    var fileInput = document.getElementById('dna-pt-file');
    if (fileInput && fileInput.files.length && item.id) {
      await _dnaUploadGbForNew('parts', item.id, fileInput);
    }
    toast('Part added.');
    _dnaCloseOverlay();
    _dnaRefresh();
  } catch(e) { toast('Error: ' + e.message); }
}

// ══════════════════════════════════════════════════════════════════════════════
//  BOX VIEW
// ══════════════════════════════════════════════════════════════════════════════

function _dnaBoxViewContent() {
  if (_dna.boxView !== null) {
    var box = null;
    for (var i = 0; i < _dna.boxes.length; i++) {
      if (_dna.boxes[i].id === _dna.boxView) { box = _dna.boxes[i]; break; }
    }
    if (box) return _dnaBoxGrid(box);
    _dna.boxView = null;
  }
  return _dnaBoxList();
}

function _dnaBoxList() {
  var allItems = _dna.boxes;

  // Add computed fields for sorting
  var items = allItems.map(function(b) {
    var layout = b.layout || {};
    var count = Object.keys(layout).length;
    var total = (b.rows || 9) * (b.cols || 9);
    return {
      id: b.id, name: b.name, rows: b.rows, cols: b.cols,
      box_type: b.box_type || 'mixed', location: b.location || '',
      count: count, total: total, layout: layout,
      _size: b.rows + 'x' + b.cols,
      _fill: count + '/' + total
    };
  });

  // Search
  var query = _dna.search.boxes || '';
  if (query) {
    var lc = query.toLowerCase();
    items = items.filter(function(b) {
      return b.name.toLowerCase().indexOf(lc) !== -1 ||
             b.box_type.toLowerCase().indexOf(lc) !== -1 ||
             b.location.toLowerCase().indexOf(lc) !== -1;
    });
  }

  // Sort
  var s = _dna.sort.boxes;
  items = _dnaSortItems(items, s.col, s.dir);

  var html = '<div class="dna-section-hdr">STORAGE BOXES</div>';
  html += _dnaSearchBar('boxes', allItems.length, items.length);

  if (!allItems.length) {
    html += '<div class="dna-empty">No storage boxes yet \u2014 create one to start tracking physical locations.</div>';
  } else if (!items.length) {
    html += '<div class="dna-empty">No boxes match your search.</div>';
  } else {
    html += '<div class="dna-table-wrap"><table class="dna-table"><thead><tr>';
    html += '<th class="dna-th-sort" onclick="_dnaSortBy(\x27boxes\x27,\x27name\x27)">Name' + _dnaSortIndicator('boxes', 'name') + '</th>';
    html += '<th class="dna-th-sort" onclick="_dnaSortBy(\x27boxes\x27,\x27_size\x27)">Size' + _dnaSortIndicator('boxes', '_size') + '</th>';
    html += '<th class="dna-th-sort" onclick="_dnaSortBy(\x27boxes\x27,\x27box_type\x27)">Type' + _dnaSortIndicator('boxes', 'box_type') + '</th>';
    html += '<th class="dna-th-sort" onclick="_dnaSortBy(\x27boxes\x27,\x27location\x27)">Location' + _dnaSortIndicator('boxes', 'location') + '</th>';
    html += '<th class="dna-th-sort" onclick="_dnaSortBy(\x27boxes\x27,\x27count\x27)">Items' + _dnaSortIndicator('boxes', 'count') + '</th>';
    html += '<th style="width:2rem"></th>';
    html += '</tr></thead><tbody>';
    items.forEach(function(b) {
      html += '<tr style="cursor:pointer" onclick="_dnaOpenBox(' + b.id + ')">';
      html += '<td class="dna-cell-name">' + esc(b.name) + '</td>';
      html += '<td>' + b.rows + ' \u00d7 ' + b.cols + '</td>';
      html += '<td>' + esc(b.box_type) + '</td>';
      html += '<td>' + esc(b.location) + '</td>';
      html += '<td>' + b.count + ' / ' + b.total + '</td>';
      html += '<td><span class="dna-del" onclick="event.stopPropagation();_dnaDeleteBox(' + b.id + ')" title="Delete">\u00d7</span></td>';
      html += '</tr>';
    });
    html += '</tbody></table></div>';
  }

  html += '<div style="margin-top:.6rem"><button class="btn btn-sm" onclick="_dnaShowBoxForm()">\u002B Add Box</button></div>';
  return html;
}

function _dnaOpenBox(id) {
  _dna.boxView = id;
  _dnaRenderTable();
}

function _dnaBackToBoxList() {
  _dna.boxView = null;
  _dnaRenderTable();
}

function _dnaBoxGrid(box) {
  var layout = box.layout || {};
  var nRows = box.rows || 9;
  var nCols = box.cols || 9;

  var html = '<div style="display:flex;align-items:baseline;gap:.8rem;margin-bottom:.8rem">';
  html += '<span class="dna-back-link" onclick="_dnaBackToBoxList()">\u2190 All Boxes</span>';
  html += '<h3 style="margin:0;font-weight:600">' + esc(box.name) + '</h3>';
  if (box.location) html += '<span class="muted" style="font-size:.85rem">' + esc(box.location) + '</span>';
  html += '</div>';

  // color legend
  html += '<div style="display:flex;gap:.8rem;margin-bottom:.6rem;font-size:.78rem;color:#8a7f72">';
  html += '<span>\u25A0 <span style="color:#7bafd4">Primer</span></span>';
  html += '<span>\u25A0 <span style="color:#7aad7e">Plasmid</span></span>';
  html += '<span>\u25A0 <span style="color:#d4a95a">gBlock</span></span>';
  html += '<span>\u25A0 <span style="color:#a98bd4">Kit Part</span></span>';
  html += '<span>\u25A0 <span style="color:#d4905a">Part</span></span>';
  html += '</div>';

  html += '<div class="dna-box-grid-wrap"><table class="dna-box-grid"><thead><tr><th></th>';
  for (var c = 1; c <= nCols; c++) {
    html += '<th>' + c + '</th>';
  }
  html += '</tr></thead><tbody>';

  for (var r = 0; r < nRows; r++) {
    var rowLetter = String.fromCharCode(65 + r);
    html += '<tr><td class="dna-box-row-label">' + rowLetter + '</td>';
    for (var cc = 1; cc <= nCols; cc++) {
      var key = rowLetter + cc;
      var cell = layout[key];
      if (cell) {
        var itemName = _dnaLookupBoxItem(cell.type, cell.id);
        var colorClass = 'dna-box-' + (cell.type || 'mixed');
        html += '<td class="dna-box-cell occupied ' + colorClass + '" title="' + esc(key + ': ' + itemName) + '" onclick="_dnaBoxCellClick(\x27' + rowLetter + '\x27,' + cc + ',' + box.id + ')">';
        html += '<span class="dna-box-cell-name">' + esc(_dnaTruncate(itemName, 6)) + '</span>';
        html += '</td>';
      } else {
        html += '<td class="dna-box-cell empty" onclick="_dnaBoxCellClick(\x27' + rowLetter + '\x27,' + cc + ',' + box.id + ')">&nbsp;</td>';
      }
    }
    html += '</tr>';
  }
  html += '</tbody></table></div>';
  return html;
}

function _dnaTruncate(s, max) {
  if (!s) return '';
  if (s.length <= max) return s;
  return s.slice(0, max) + '\u2026';
}

function _dnaLookupBoxItem(type, id) {
  var list = [];
  if (type === 'primer') list = _dna.primers;
  else if (type === 'plasmid') list = _dna.plasmids;
  else if (type === 'gblock') list = _dna.gblocks;
  else if (type === 'kit_part') list = _dna.kitParts;
  else if (type === 'part') list = _dna.parts;
  for (var i = 0; i < list.length; i++) {
    if (list[i].id === id) return list[i].name || ('ID ' + id);
  }
  return type + ' #' + id;
}

function _dnaBoxCellClick(row, col, boxId) {
  var box = null;
  for (var i = 0; i < _dna.boxes.length; i++) {
    if (_dna.boxes[i].id === boxId) { box = _dna.boxes[i]; break; }
  }
  if (!box) return;
  var key = row + col;
  var layout = box.layout || {};
  var cell = layout[key];

  var ov = document.getElementById('dna-import-overlay');
  if (!ov) return;

  if (cell) {
    // occupied — show details + all positions of this item in this box
    var itemName = _dnaLookupBoxItem(cell.type, cell.id);
    var otherCells = [];
    Object.keys(layout).forEach(function(k) {
      if (k !== key && layout[k].type === cell.type && layout[k].id === cell.id) {
        otherCells.push(k);
      }
    });
    otherCells.sort(function(a, b) { return _dnaNaturalCmp(a, b); });

    var html = '<div class="dna-modal" style="max-width:400px">';
    html += '<div style="display:flex;justify-content:space-between;align-items:baseline">';
    html += '<h3 style="margin:0">Cell ' + esc(key) + '</h3>';
    html += '<span class="dna-del" onclick="_dnaCloseOverlay()" style="font-size:1.4rem">\u00d7</span>';
    html += '</div>';
    html += '<div style="margin-top:.8rem">';
    html += '<p><strong>' + esc(itemName) + '</strong> <span class="muted">(' + esc(cell.type) + ')</span></p>';
    if (otherCells.length > 0) {
      html += '<p class="muted" style="font-size:.82rem;margin-top:.4rem">Also in ' + otherCells.length + ' other cell(s): <strong>' + esc(otherCells.join(', ')) + '</strong></p>';
    }
    // All positions across all boxes
    var allPos = _dnaFindAllBoxPositions(cell.type, cell.id);
    var otherBoxPos = allPos.filter(function(p) { return p.box_id !== boxId; });
    if (otherBoxPos.length > 0) {
      html += '<p class="muted" style="font-size:.78rem;margin-top:.3rem">Other boxes: ';
      otherBoxPos.forEach(function(p, i) {
        if (i > 0) html += ', ';
        html += esc(p.box_name) + ' ' + esc(p.cell);
      });
      html += '</p>';
    }
    html += '<div style="display:flex;gap:.4rem;margin-top:.6rem">';
    html += '<button class="btn btn-sm" style="background:#c0392b;color:#fff" onclick="_dnaRemoveCell(' + boxId + ',\x27' + row + '\x27,' + col + ')">Remove from cell</button>';
    html += '<button class="btn btn-sm" onclick="_dnaRemoveAllOfItem(' + boxId + ',\x27' + cell.type + '\x27,' + cell.id + ')">Remove all in this box</button>';
    html += '</div>';
    html += '</div></div>';
    ov.innerHTML = html;
    ov.style.display = '';
  } else {
    // empty — assign modal
    _dna.boxAssignCell = { row: row, col: col, boxId: boxId };
    _dnaShowAssignModal(boxId, row, col);
  }
}

// Find all box positions for an item across all loaded boxes
function _dnaFindAllBoxPositions(type, id) {
  var positions = [];
  _dna.boxes.forEach(function(box) {
    var layout = box.layout || {};
    Object.keys(layout).forEach(function(key) {
      if (layout[key].type === type && layout[key].id === id) {
        positions.push({ box_id: box.id, box_name: box.name, cell: key });
      }
    });
  });
  return positions;
}

// Get a display string of box positions for an item (for table views)
function _dnaBoxPositionBadges(type, id) {
  var positions = _dnaFindAllBoxPositions(type, id);
  if (positions.length === 0) return '';
  var html = '';
  positions.forEach(function(p) {
    html += '<span class="dna-box-pos-badge" title="' + esc(p.box_name) + '">' + esc(p.cell) + '</span>';
  });
  return html;
}

function _dnaShowAssignModal(boxId, row, col) {
  var ov = document.getElementById('dna-import-overlay');
  if (!ov) return;

  var allItems = _dnaGetAllItems();

  var html = '<div class="dna-modal" style="max-width:420px">';
  html += '<div style="display:flex;justify-content:space-between;align-items:baseline">';
  html += '<h3 style="margin:0">Assign to ' + esc(row + col) + '</h3>';
  html += '<span class="dna-del" onclick="_dnaCloseOverlay()" style="font-size:1.4rem">\u00d7</span>';
  html += '</div>';
  html += '<div style="display:flex;gap:.5rem;align-items:center;margin-top:.8rem">';
  html += '<input id="dna-box-assign-search" class="dna-input" placeholder="Search items\u2026" oninput="_dnaBoxAssignFilter()" style="flex:1">';
  html += '<label style="font-size:.78rem;color:#8a7f72;white-space:nowrap">Qty <input id="dna-box-assign-qty" type="number" min="1" max="99" value="1" class="dna-input" style="width:3rem;text-align:center"></label>';
  html += '</div>';
  html += '<div id="dna-box-assign-list" style="max-height:300px;overflow-y:auto;margin-top:.5rem">';
  html += _dnaBoxAssignList(allItems, '');
  html += '</div></div>';
  ov.innerHTML = html;
  ov.style.display = '';
}

function _dnaGetAllItems() {
  var allItems = [];
  _dna.primers.forEach(function(p) { allItems.push({ type: 'primer', id: p.id, name: p.name }); });
  _dna.plasmids.forEach(function(p) { allItems.push({ type: 'plasmid', id: p.id, name: p.name }); });
  _dna.gblocks.forEach(function(g) { allItems.push({ type: 'gblock', id: g.id, name: g.name }); });
  _dna.kitParts.forEach(function(k) { allItems.push({ type: 'kit_part', id: k.id, name: k.name }); });
  _dna.parts.forEach(function(p) { allItems.push({ type: 'part', id: p.id, name: p.name }); });
  return allItems;
}

function _dnaBoxAssignFilter() {
  var q = (document.getElementById('dna-box-assign-search') || {}).value || '';
  var el = document.getElementById('dna-box-assign-list');
  if (el) el.innerHTML = _dnaBoxAssignList(_dnaGetAllItems(), q);
}

function _dnaBoxAssignList(allItems, query) {
  var lc = (query || '').toLowerCase();
  var filtered = allItems;
  if (lc) {
    filtered = allItems.filter(function(it) {
      return it.name.toLowerCase().indexOf(lc) !== -1 || it.type.indexOf(lc) !== -1;
    });
  }
  if (!filtered.length) return '<div class="dna-empty" style="padding:.5rem">No matching items.</div>';
  var html = '';
  filtered.forEach(function(it) {
    // Show existing box positions next to name
    var posCount = _dnaFindAllBoxPositions(it.type, it.id).length;
    html += '<div class="dna-box-assign-item" onclick="_dnaAssignCell(\x27' + it.type + '\x27,' + it.id + ')">';
    html += '<span class="dna-cell-name">' + esc(it.name) + '</span>';
    html += '<span class="muted" style="font-size:.78rem;margin-left:.4rem">' + esc(it.type) + '</span>';
    if (posCount > 0) html += '<span class="muted" style="font-size:.72rem;margin-left:auto">' + posCount + ' in boxes</span>';
    html += '</div>';
  });
  return html;
}

async function _dnaAssignCell(type, id) {
  var c = _dna.boxAssignCell;
  if (!c) return;
  var qty = parseInt((document.getElementById('dna-box-assign-qty') || {}).value, 10) || 1;

  if (qty <= 1) {
    // Single cell assign
    try {
      await api('PUT', '/api/boxes/' + c.boxId + '/cell', {
        row: c.row, col: c.col, item_type: type, item_id: id
      });
      toast('Assigned to ' + c.row + c.col + '.');
    } catch(e) { toast('Error: ' + e.message); }
  } else {
    // Multi-cell: fill consecutive empty cells starting from the clicked one
    var box = null;
    for (var i = 0; i < _dna.boxes.length; i++) {
      if (_dna.boxes[i].id === c.boxId) { box = _dna.boxes[i]; break; }
    }
    if (!box) return;
    var layout = box.layout || {};
    var nRows = box.rows || 9;
    var nCols = box.cols || 9;

    // Build ordered list of all cells starting from the clicked one
    var startRowIdx = c.row.charCodeAt(0) - 65;
    var startColIdx = c.col - 1;
    var cells = [];
    for (var ri = 0; ri < nRows; ri++) {
      for (var ci = 0; ci < nCols; ci++) {
        // Start from the clicked cell, wrap around
        var r = (startRowIdx + Math.floor((startColIdx + ri * nCols + ci) / nCols)) % nRows;
        var cc = (startColIdx + ci) % nCols;
        // Simpler: iterate row-by-row starting from clicked position
        cells.push({ r: ri, c: ci });
      }
    }
    // Actually, just iterate all cells in order from the clicked position
    var emptyCells = [];
    for (var row = startRowIdx; row < nRows && emptyCells.length < qty; row++) {
      var colStart = (row === startRowIdx) ? startColIdx : 0;
      for (var col = colStart; col < nCols && emptyCells.length < qty; col++) {
        var key = String.fromCharCode(65 + row) + (col + 1);
        if (!layout[key]) {
          emptyCells.push({ row: String.fromCharCode(65 + row), col: col + 1 });
        }
      }
    }

    if (emptyCells.length === 0) { toast('No empty cells available.', true); return; }
    try {
      await api('PUT', '/api/boxes/' + c.boxId + '/multi-cell', {
        cells: emptyCells, item_type: type, item_id: id
      });
      toast(emptyCells.length + ' cell(s) assigned.');
    } catch(e) { toast('Error: ' + e.message); }
  }

  _dna.boxAssignCell = null;
  _dnaCloseOverlay();
  _dnaRefresh();
}

async function _dnaRemoveCell(boxId, row, col) {
  try {
    await api('DELETE', '/api/boxes/' + boxId + '/cell', { row: row, col: col });
    toast('Cell cleared.');
    _dnaCloseOverlay();
    _dnaRefresh();
  } catch(e) { toast('Error: ' + e.message); }
}

async function _dnaRemoveAllOfItem(boxId, type, id) {
  var box = null;
  for (var i = 0; i < _dna.boxes.length; i++) {
    if (_dna.boxes[i].id === boxId) { box = _dna.boxes[i]; break; }
  }
  if (!box) return;
  var layout = box.layout || {};
  var cellsToRemove = [];
  Object.keys(layout).forEach(function(key) {
    if (layout[key].type === type && layout[key].id === id) {
      var match = key.match(/^([A-Z])(\d+)$/);
      if (match) cellsToRemove.push({ row: match[1], col: parseInt(match[2], 10) });
    }
  });
  if (!cellsToRemove.length) return;
  if (!confirm('Remove from all ' + cellsToRemove.length + ' cell(s) in this box?')) return;
  var errors = 0;
  for (var i = 0; i < cellsToRemove.length; i++) {
    try {
      await api('DELETE', '/api/boxes/' + boxId + '/cell', cellsToRemove[i]);
    } catch(e) { errors++; }
  }
  toast(cellsToRemove.length + ' cell(s) cleared.');
  _dnaCloseOverlay();
  _dnaRefresh();
}

function _dnaShowBoxForm() {
  var ov = document.getElementById('dna-import-overlay');
  if (!ov) return;
  var html = '<div class="dna-modal" style="max-width:420px">';
  html += '<div style="display:flex;justify-content:space-between;align-items:baseline">';
  html += '<h3 style="margin:0">New Storage Box</h3>';
  html += '<span class="dna-del" onclick="_dnaCloseOverlay()" style="font-size:1.4rem">\u00d7</span>';
  html += '</div>';
  html += '<div style="display:flex;flex-direction:column;gap:.6rem;margin-top:1rem">';
  html += '<input id="dna-bx-name" class="dna-input" placeholder="Box name (e.g. Primer Box 1)">';
  html += '<div style="display:flex;gap:.5rem">';
  html += '<label class="dna-setting-label">Rows<input id="dna-bx-rows" class="dna-input" type="number" value="9" min="1" max="26" style="width:4rem"></label>';
  html += '<label class="dna-setting-label">Cols<input id="dna-bx-cols" class="dna-input" type="number" value="9" min="1" max="26" style="width:4rem"></label>';
  html += '</div>';
  html += '<select id="dna-bx-type" class="dna-input"><option value="mixed">Mixed</option><option value="primer">Primer</option><option value="plasmid">Plasmid</option><option value="gblock">gBlock</option><option value="kit_part">Kit Part</option><option value="part">Part</option></select>';
  html += '<input id="dna-bx-loc" class="dna-input" placeholder="Location (e.g. -20\u00b0C Freezer 1, Shelf 2)">';
  html += '<button class="btn btn-sm" style="align-self:flex-start;background:#5b7a5e;color:#fff" onclick="_dnaSubmitBox()">Create Box</button>';
  html += '</div></div>';
  ov.innerHTML = html;
  ov.style.display = '';
}

async function _dnaSubmitBox() {
  var name = (document.getElementById('dna-bx-name') || {}).value || '';
  if (!name.trim()) { toast('Box name is required.'); return; }
  try {
    await api('POST', '/api/boxes', {
      name: name.trim(),
      rows: parseInt((document.getElementById('dna-bx-rows') || {}).value, 10) || 9,
      cols: parseInt((document.getElementById('dna-bx-cols') || {}).value, 10) || 9,
      box_type: (document.getElementById('dna-bx-type') || {}).value || 'mixed',
      location: (document.getElementById('dna-bx-loc') || {}).value || ''
    });
    toast('Box created.');
    _dnaCloseOverlay();
    _dnaRefresh();
  } catch(e) { toast('Error: ' + e.message); }
}

async function _dnaDeleteBox(id) {
  if (!confirm('Delete this storage box?')) return;
  try { await api('DELETE', '/api/boxes/' + id); toast('Box deleted.'); _dnaRefresh(); }
  catch(e) { toast('Error: ' + e.message); }
}

// ══════════════════════════════════════════════════════════════════════════════
//  REINDEX (close naming gaps)
// ══════════════════════════════════════════════════════════════════════════════

var _dnaReindexDefaults = {
  primers: function() { return _dna.settings.primer_prefix || 'MR'; },
  plasmids: function() { return _dna.settings.plasmid_prefix || 'pMR'; },
  gblocks: function() { return 'gBlock_'; },
  kitParts: function() { return ''; },
  parts: function() { return ''; }
};
var _dnaReindexEndpoints = {
  primers: 'primers', plasmids: 'plasmids', gblocks: 'gblocks', kitParts: 'kit_parts', parts: 'parts'
};

function _dnaShowReindex(tab, useSelection) {
  var endpoint = _dnaReindexEndpoints[tab] || tab;
  var defaultPrefix = (_dnaReindexDefaults[tab] || function() { return ''; })();

  // If called from the bulk bar, lock to the current selection.
  // Selection is stored as a {id: true} map under _dna.selected[tab].
  var selIds = [];
  if (useSelection) {
    var selMap = (_dna.selected && _dna.selected[tab]) || {};
    selIds = Object.keys(selMap).map(Number);
    if (!selIds.length) {
      toast('No items selected.');
      return;
    }
  }
  // Stash for the preview/execute calls — avoids passing a JSON-encoded list
  // through onclick attributes (escaping nightmare).
  _dna._reindexCtx = {
    tab: tab,
    endpoint: endpoint,
    ids: selIds,           // empty array = "all matching", non-empty = selection
    useSelection: !!useSelection,
  };

  var ov = document.getElementById('dna-import-overlay');
  if (!ov) return;

  var titleSuffix = useSelection ? ' (' + selIds.length + ' selected)' : '';

  var html = '<div class="dna-modal" style="max-width:560px">';
  html += '<div style="display:flex;justify-content:space-between;align-items:baseline">';
  html += '<h3 style="margin:0">Reindex' + titleSuffix + '</h3>';
  html += '<span class="dna-del" onclick="_dnaCloseOverlay()" style="font-size:1.4rem">\u00d7</span>';
  html += '</div>';

  if (useSelection) {
    html += '<p class="muted" style="font-size:.82rem;margin:.5rem 0">Operating on <strong>' + selIds.length + '</strong> selected item(s). Items that don\'t match the prefix below will be ignored.</p>';
  } else {
    html += '<p class="muted" style="font-size:.82rem;margin:.5rem 0">Renumber items matching a prefix to close gaps (e.g. MR1, MR3, MR7 \u2192 MR1, MR2, MR3).</p>';
  }

  // Mode toggle — only shown when working from a selection (sequential-only
  // makes sense for whole-table renumbering).
  if (useSelection) {
    html += '<div style="margin-bottom:.7rem;font-size:.85rem">';
    html += '<label style="display:flex;align-items:flex-start;gap:.4rem;margin-bottom:.3rem;cursor:pointer">';
    html += '<input type="radio" name="dna-reindex-mode" value="sequential" checked style="margin-top:.2rem">';
    html += '<span><strong>Sequential</strong> \u2014 renumber selected items contiguously from <em>start_num</em>, closing gaps among them.</span>';
    html += '</label>';
    html += '<label style="display:flex;align-items:flex-start;gap:.4rem;cursor:pointer">';
    html += '<input type="radio" name="dna-reindex-mode" value="shift" style="margin-top:.2rem">';
    html += '<span><strong>Shift</strong> \u2014 pack selected items into <em>start_num</em>, <em>start_num+1</em>, \u2026 Unselected items keep their names (refuses if a target slot is taken).</span>';
    html += '</label>';
    html += '</div>';
  }

  html += '<div style="display:flex;gap:.6rem;align-items:end;margin-bottom:.8rem">';
  html += '<label class="dna-edit-label">Prefix<input id="dna-reindex-prefix" class="dna-input" value="' + esc(defaultPrefix) + '" style="width:8rem"></label>';
  html += '<label class="dna-edit-label">Start at<input id="dna-reindex-start" class="dna-input" type="number" min="1" value="1" style="width:5rem"></label>';
  html += '<button class="btn btn-sm" style="background:#5b7a5e;color:#fff" onclick="_dnaReindexPreview()">Preview</button>';
  html += '</div>';
  html += '<div id="dna-reindex-preview"></div>';
  html += '</div>';
  ov.innerHTML = html;
  ov.style.display = '';
}

function _dnaReindexReadCtx() {
  // Pull the inputs + stashed context. Returns null on error.
  var ctx = _dna._reindexCtx || {};
  var prefix = ((document.getElementById('dna-reindex-prefix') || {}).value || '').trim();
  var startNum = parseInt((document.getElementById('dna-reindex-start') || {}).value, 10) || 1;
  if (!prefix) { toast('Enter a prefix.'); return null; }
  var modeEl = document.querySelector('input[name="dna-reindex-mode"]:checked');
  var mode = modeEl ? modeEl.value : 'sequential';
  return {
    endpoint: ctx.endpoint,
    prefix: prefix,
    start_num: startNum,
    ids: (ctx.ids && ctx.ids.length) ? ctx.ids : null,
    mode: mode,
  };
}

async function _dnaReindexPreview() {
  var c = _dnaReindexReadCtx();
  if (!c) return;
  var el = document.getElementById('dna-reindex-preview');
  if (!el) return;
  el.innerHTML = '<div class="muted" style="padding:.5rem">Loading preview\u2026</div>';

  var body = {
    table: c.endpoint, prefix: c.prefix, start_num: c.start_num,
    mode: c.mode, execute: false,
  };
  if (c.ids) body.ids = c.ids;

  try {
    var data = await api('POST', '/api/dna/reindex', body);
    _dnaRenderReindexPreview(el, data, c);
  } catch(e) {
    // Collision case — backend returns HTTP 409 with structured detail.
    // Different api() implementations surface this slightly differently;
    // try a few shapes.
    var detail = (e && (e.detail || e.body || e.response)) || null;
    if (detail && typeof detail === 'object' && Array.isArray(detail.blocked)) {
      _dnaRenderReindexBlocked(el, detail, c);
    } else {
      el.innerHTML = '<div class="muted" style="color:#c0392b;padding:.5rem">Error: ' + esc(e.message || 'Unknown') + '</div>';
    }
  }
}

function _dnaRenderReindexPreview(el, data, c) {
  if (!data.changes || data.changes.length === 0) {
    var msg;
    if (data.total_items === 0) {
      msg = 'No items match prefix "' + esc(c.prefix) + '".';
    } else if (data.selected_count === 0) {
      msg = 'None of the selected items match this prefix.';
    } else {
      msg = 'No renames needed \u2014 already in target order.';
    }
    el.innerHTML = '<div class="muted" style="padding:.5rem">' + msg + '</div>';
    return;
  }

  var scopeStr;
  if (c.ids) {
    scopeStr = '<strong>' + data.changes.length + '</strong> rename(s) across <strong>' +
               (data.selected_count || c.ids.length) + '</strong> selected item(s)';
  } else {
    scopeStr = '<strong>' + data.changes.length + '</strong> rename(s) needed out of ' +
               data.total_items + ' items';
  }

  var html = '<div style="font-size:.82rem;margin-bottom:.5rem">' + scopeStr + ':</div>';
  html += '<div style="max-height:250px;overflow-y:auto;border:1px solid #e8e2d8;border-radius:4px">';
  html += '<table class="dna-table" style="font-size:.82rem"><thead><tr><th>Current</th><th></th><th>New</th></tr></thead><tbody>';
  data.changes.forEach(function(ch) {
    html += '<tr>';
    html += '<td><code style="color:#c0392b">' + esc(ch.old_name) + '</code></td>';
    html += '<td style="text-align:center;color:#8a7f72">\u2192</td>';
    html += '<td><code style="color:#5b7a5e">' + esc(ch.new_name) + '</code></td>';
    html += '</tr>';
  });
  html += '</tbody></table></div>';
  html += '<div style="margin-top:.6rem;display:flex;gap:.4rem">';
  html += '<button class="btn btn-sm" style="background:#c0392b;color:#fff" onclick="_dnaReindexExecute()">Apply Renames</button>';
  html += '<button class="btn btn-sm" onclick="_dnaCloseOverlay()">Cancel</button>';
  html += '</div>';
  el.innerHTML = html;
}

function _dnaRenderReindexBlocked(el, detail, c) {
  var html = '<div style="background:#fdf0e0;border:1px solid #e8c39d;border-radius:4px;padding:.6rem;margin-bottom:.5rem;font-size:.82rem">';
  html += '<div style="font-weight:600;color:#9a6210;margin-bottom:.3rem">Cannot rename \u2014 ' + detail.blocked.length + ' target slot(s) already taken</div>';
  html += '<div style="font-size:.78rem;color:#8a7f72;margin-bottom:.4rem">' + esc(detail.detail || '') + '</div>';
  html += '<table class="dna-table" style="font-size:.78rem"><thead><tr><th>Want to use</th><th>For</th><th>Already held by</th></tr></thead><tbody>';
  detail.blocked.forEach(function(b) {
    html += '<tr>';
    html += '<td><code style="color:#c0392b">' + esc(b.target_name) + '</code></td>';
    html += '<td><code>' + esc(b.would_rename) + '</code></td>';
    html += '<td><code style="color:#8a7f72">id ' + b.occupied_by_id + '</code></td>';
    html += '</tr>';
  });
  html += '</tbody></table></div>';
  html += '<div style="display:flex;gap:.4rem"><button class="btn btn-sm" onclick="_dnaCloseOverlay()">Close</button></div>';
  el.innerHTML = html;
}

async function _dnaReindexExecute() {
  var c = _dnaReindexReadCtx();
  if (!c) return;
  var body = {
    table: c.endpoint, prefix: c.prefix, start_num: c.start_num,
    mode: c.mode, execute: true,
  };
  if (c.ids) body.ids = c.ids;

  try {
    var data = await api('POST', '/api/dna/reindex', body);
    toast(data.renamed + ' item(s) renamed.');
    if (c.ids && _dna.selected && _dna.selected[c.endpoint === 'kit_parts' ? 'kitParts' : c.endpoint]) {
      // Clear the selection for the affected tab so the bulk bar disappears
      var tabKey = c.endpoint === 'kit_parts' ? 'kitParts' : c.endpoint;
      _dna.selected[tabKey] = {};
    }
    _dnaCloseOverlay();
    _dnaRefresh();
  } catch(e) {
    var detail = (e && (e.detail || e.body || e.response)) || null;
    if (detail && typeof detail === 'object' && Array.isArray(detail.blocked)) {
      // Race condition — collision appeared between preview and execute.
      // Re-render the modal preview area with the block message.
      var el = document.getElementById('dna-reindex-preview');
      if (el) _dnaRenderReindexBlocked(el, detail, c);
      else toast('Reindex blocked: ' + detail.blocked.length + ' target slot(s) taken.', true);
    } else {
      toast('Reindex failed: ' + (e.message || 'Unknown'), true);
    }
  }
}

function _dnaReindexButton(tab) {
  return '<button class="btn btn-sm" onclick="_dnaShowReindex(\x27' + tab + '\x27)" style="font-size:.78rem;color:#8a7f72" title="Close naming gaps">\u{1F522} Reindex</button>';
}

// ══════════════════════════════════════════════════════════════════════════════
//  EDIT MODALS (with subcategory + move)
// ══════════════════════════════════════════════════════════════════════════════

function _dnaEditField(id, label, value, opts) {
  opts = opts || {};
  var tag = opts.tag || 'input';
  var extra = opts.extra || '';
  var html = '<label class="dna-edit-label">' + esc(label);
  if (tag === 'textarea') {
    html += '<textarea id="' + id + '" class="dna-input" rows="' + (opts.rows || 2) + '" style="resize:vertical' + (opts.mono ? ';font-family:SF Mono,Monaco,Consolas,monospace;font-size:.85rem' : '') + '"' + extra + '>' + esc(value || '') + '</textarea>';
  } else if (tag === 'select') {
    html += '<select id="' + id + '" class="dna-input"' + extra + '>';
    (opts.options || []).forEach(function(o) {
      var ov = typeof o === 'object' ? o.value : o;
      var ol = typeof o === 'object' ? o.label : o;
      html += '<option value="' + esc(ov) + '"' + (ov === value ? ' selected' : '') + '>' + esc(ol) + '</option>';
    });
    html += '</select>';
  } else {
    html += '<input id="' + id + '" class="dna-input" value="' + esc(value || '') + '"' + extra + (opts.list ? ' list="' + opts.list + '"' : '') + '>';
  }
  html += '</label>';
  return html;
}

function _dnaEditRow() {
  var parts = Array.prototype.slice.call(arguments);
  return '<div style="display:flex;gap:.5rem;flex-wrap:wrap">' + parts.join('') + '</div>';
}

function _dnaProjSubRow(project, subcategory) {
  return _dnaEditRow(
    _dnaEditField('dna-ed-project', 'Project', project, { list: 'dna-proj-list' }),
    _dnaEditField('dna-ed-sub', 'Subcategory', subcategory, { list: 'dna-sub-list' })
  );
}

function _dnaMoveSection(fromType, fromId) {
  var types = [
    { value: 'primer', label: 'Primer' },
    { value: 'plasmid', label: 'Plasmid' },
    { value: 'gblock', label: 'gBlock' },
    { value: 'kit_part', label: 'Kit Part' },
    { value: 'part', label: 'Part' }
  ].filter(function(t) { return t.value !== fromType; });
  var html = '<div class="dna-move-section">';
  html += '<span class="muted" style="font-size:.78rem">Move to:</span> ';
  types.forEach(function(t) {
    html += '<button class="btn btn-sm dna-move-btn" onclick="_dnaMoveTo(\x27' + fromType + '\x27,' + fromId + ',\x27' + t.value + '\x27)">' + t.label + '</button> ';
  });
  html += '</div>';
  return html;
}

function _dnaEditModal(title, fieldsHtml, saveFn, moveHtml) {
  var ov = document.getElementById('dna-import-overlay');
  if (!ov) return;
  var html = '<div class="dna-modal" style="max-width:560px">';
  html += '<div style="display:flex;justify-content:space-between;align-items:baseline">';
  html += '<h3 style="margin:0">' + title + '</h3>';
  html += '<span class="dna-del" onclick="_dnaCloseOverlay()" style="font-size:1.4rem">\u00d7</span>';
  html += '</div>';
  html += '<div class="dna-edit-form">' + fieldsHtml + '</div>';
  html += '<div style="display:flex;gap:.5rem;margin-top:1rem">';
  html += '<button class="btn btn-sm" style="background:#5b7a5e;color:#fff" onclick="' + saveFn + '">Save</button>';
  html += '<button class="btn btn-sm" onclick="_dnaCloseOverlay()">Cancel</button>';
  html += '</div>';
  if (moveHtml) html += moveHtml;
  html += _dnaProjectDatalist();
  html += '</div>';
  ov.innerHTML = html;
  ov.style.display = '';
}

function _dnaFindById(arr, id) {
  for (var i = 0; i < arr.length; i++) {
    if (arr[i].id === id) return arr[i];
  }
  return null;
}

async function _dnaMoveTo(fromType, fromId, toType) {
  if (!confirm('Move this item to ' + toType + '? Common fields will be preserved.')) return;
  try {
    await api('POST', '/api/dna/move', { from_type: fromType, from_id: fromId, to_type: toType });
    toast('Moved to ' + toType + '.');
    _dnaCloseOverlay();
    var tabMap = { primer: 'primers', plasmid: 'plasmids', gblock: 'gblocks', kit_part: 'kitParts', part: 'parts' };
    _dna.tab = tabMap[toType] || _dna.tab;
    _dnaRefresh();
  } catch(e) { toast('Move failed: ' + (e.message || 'unknown error'), true); }
}

// ── Edit Primer ──

function _dnaEditPrimer(id) {
  var p = _dnaFindById(_dna.primers, id);
  if (!p) return;
  var html = '';
  html += _dnaEditField('dna-ed-name', 'Name', p.name);
  html += _dnaEditField('dna-ed-seq', 'Sequence', p.sequence, { tag: 'textarea', rows: 3, mono: true });
  html += _dnaEditRow(
    _dnaEditField('dna-ed-use', 'Use', p.use),
    _dnaEditField('dna-ed-box', 'Box #', p.box_number)
  );
  html += _dnaProjSubRow(p.project, p.subcategory);
  html += _dnaStockEditRow(p, ['stock_dna']);
  _dnaEditModal('Edit Primer \u2014 ' + esc(p.name), html, '_dnaEditPrimerSave(' + id + ')', _dnaMoveSection('primer', id));
}

async function _dnaEditPrimerSave(id) {
  try {
    await api('PUT', '/api/primers/' + id, {
      name: (document.getElementById('dna-ed-name') || {}).value || '',
      sequence: (document.getElementById('dna-ed-seq') || {}).value || '',
      use: (document.getElementById('dna-ed-use') || {}).value || '',
      project: (document.getElementById('dna-ed-project') || {}).value || '',
      subcategory: (document.getElementById('dna-ed-sub') || {}).value || '',
      box_number: (document.getElementById('dna-ed-box') || {}).value || '',
      stock_dna: (document.getElementById('dna-ed-stock_dna') || {}).value || ''
    });
    toast('Primer updated.'); _dnaCloseOverlay(); _dnaRefresh();
  } catch(e) { toast('Error: ' + e.message); }
}

// ── Edit Plasmid ──

function _dnaEditPlasmid(id) {
  var p = _dnaFindById(_dna.plasmids, id);
  if (!p) return;
  var html = '';
  html += _dnaEditField('dna-ed-name', 'Name', p.name);
  html += _dnaEditField('dna-ed-use', 'Use', p.use);
  html += _dnaEditRow(
    _dnaEditField('dna-ed-resist', 'Antibiotic Resistance', p.antibiotic_resistance),
    _dnaEditField('dna-ed-box', 'Box Location', p.box_location)
  );
  html += _dnaEditField('dna-ed-gly', 'Glycerol Location', p.glycerol_location);
  html += _dnaProjSubRow(p.project, p.subcategory);
  html += _dnaStockEditRow(p, ['stock_dna', 'stock_glycerol', 'stock_verified']);
  _dnaEditModal('Edit Plasmid \u2014 ' + esc(p.name), html, '_dnaEditPlasmidSave(' + id + ')', _dnaMoveSection('plasmid', id));
}

async function _dnaEditPlasmidSave(id) {
  try {
    await api('PUT', '/api/plasmids/' + id, {
      name: (document.getElementById('dna-ed-name') || {}).value || '',
      use: (document.getElementById('dna-ed-use') || {}).value || '',
      project: (document.getElementById('dna-ed-project') || {}).value || '',
      subcategory: (document.getElementById('dna-ed-sub') || {}).value || '',
      antibiotic_resistance: (document.getElementById('dna-ed-resist') || {}).value || '',
      box_location: (document.getElementById('dna-ed-box') || {}).value || '',
      glycerol_location: (document.getElementById('dna-ed-gly') || {}).value || '',
      stock_dna: (document.getElementById('dna-ed-stock_dna') || {}).value || '',
      stock_glycerol: (document.getElementById('dna-ed-stock_glycerol') || {}).value || '',
      stock_verified: (document.getElementById('dna-ed-stock_verified') || {}).value || ''
    });
    toast('Plasmid updated.'); _dnaCloseOverlay(); _dnaRefresh();
  } catch(e) { toast('Error: ' + e.message); }
}

// ── Edit gBlock ──

function _dnaEditGblock(id) {
  var g = _dnaFindById(_dna.gblocks, id);
  if (!g) return;
  var html = '';
  html += _dnaEditField('dna-ed-name', 'Name', g.name);
  html += _dnaEditField('dna-ed-seq', 'Sequence', g.sequence, { tag: 'textarea', rows: 3, mono: true });
  html += _dnaEditRow(
    _dnaEditField('dna-ed-use', 'Use', g.use),
    _dnaEditField('dna-ed-supplier', 'Supplier', g.supplier)
  );
  html += _dnaEditRow(
    _dnaEditField('dna-ed-order', 'Order ID', g.order_id),
    _dnaEditField('dna-ed-box', 'Box #', g.box_number)
  );
  html += _dnaProjSubRow(g.project, g.subcategory);
  html += _dnaEditField('dna-ed-notes', 'Notes', g.notes, { tag: 'textarea', rows: 2 });
  html += _dnaStockEditRow(g, ['stock_dna']);
  _dnaEditModal('Edit gBlock \u2014 ' + esc(g.name), html, '_dnaEditGblockSave(' + id + ')', _dnaMoveSection('gblock', id));
}

async function _dnaEditGblockSave(id) {
  try {
    await api('PUT', '/api/gblocks/' + id, {
      name: (document.getElementById('dna-ed-name') || {}).value || '',
      sequence: (document.getElementById('dna-ed-seq') || {}).value || '',
      use: (document.getElementById('dna-ed-use') || {}).value || '',
      project: (document.getElementById('dna-ed-project') || {}).value || '',
      subcategory: (document.getElementById('dna-ed-sub') || {}).value || '',
      supplier: (document.getElementById('dna-ed-supplier') || {}).value || '',
      order_id: (document.getElementById('dna-ed-order') || {}).value || '',
      box_number: (document.getElementById('dna-ed-box') || {}).value || '',
      notes: (document.getElementById('dna-ed-notes') || {}).value || '',
      stock_dna: (document.getElementById('dna-ed-stock_dna') || {}).value || ''
    });
    toast('gBlock updated.'); _dnaCloseOverlay(); _dnaRefresh();
  } catch(e) { toast('Error: ' + e.message); }
}

// ── Edit Kit Part ──

function _dnaEditKitPart(id) {
  var p = _dnaFindById(_dna.kitParts, id);
  if (!p) return;
  var kitOpts = ['', 'MoClo Toolkit', 'iGEM Distribution Kit', 'CIDAR MoClo', 'Custom'].map(function(k) { return { value: k, label: k || 'Kit\u2026' }; });
  var typeOpts = ['', 'Level 0', 'Level 1', 'Level 2', 'Promoter', 'RBS', 'CDS', 'Terminator', 'Connector', 'Resistance Marker', 'Origin', 'Other'].map(function(t) { return { value: t, label: t || 'Part type\u2026' }; });
  var html = '';
  html += _dnaEditField('dna-ed-name', 'Name', p.name);
  html += _dnaEditRow(
    _dnaEditField('dna-ed-kit', 'Kit', p.kit_name, { tag: 'select', options: kitOpts }),
    _dnaEditField('dna-ed-type', 'Part Type', p.part_type, { tag: 'select', options: typeOpts })
  );
  html += _dnaEditField('dna-ed-desc', 'Description', p.description);
  html += _dnaEditRow(
    _dnaEditField('dna-ed-resist', 'Resistance', p.resistance),
    _dnaEditField('dna-ed-box', 'Box Location', p.box_location)
  );
  html += _dnaEditField('dna-ed-gly', 'Glycerol Location', p.glycerol_location);
  html += _dnaEditField('dna-ed-url', 'Source URL', p.source_url);
  html += _dnaProjSubRow(p.project, p.subcategory);
  html += _dnaEditField('dna-ed-notes', 'Notes', p.notes, { tag: 'textarea', rows: 2 });
  html += _dnaStockEditRow(p, ['stock_dna', 'stock_glycerol', 'stock_verified']);
  _dnaEditModal('Edit Kit Part \u2014 ' + esc(p.name), html, '_dnaEditKitPartSave(' + id + ')', _dnaMoveSection('kit_part', id));
}

async function _dnaEditKitPartSave(id) {
  try {
    await api('PUT', '/api/kit-parts/' + id, {
      name: (document.getElementById('dna-ed-name') || {}).value || '',
      kit_name: (document.getElementById('dna-ed-kit') || {}).value || '',
      part_type: (document.getElementById('dna-ed-type') || {}).value || '',
      description: (document.getElementById('dna-ed-desc') || {}).value || '',
      project: (document.getElementById('dna-ed-project') || {}).value || '',
      subcategory: (document.getElementById('dna-ed-sub') || {}).value || '',
      resistance: (document.getElementById('dna-ed-resist') || {}).value || '',
      box_location: (document.getElementById('dna-ed-box') || {}).value || '',
      glycerol_location: (document.getElementById('dna-ed-gly') || {}).value || '',
      source_url: (document.getElementById('dna-ed-url') || {}).value || '',
      notes: (document.getElementById('dna-ed-notes') || {}).value || '',
      stock_dna: (document.getElementById('dna-ed-stock_dna') || {}).value || '',
      stock_glycerol: (document.getElementById('dna-ed-stock_glycerol') || {}).value || '',
      stock_verified: (document.getElementById('dna-ed-stock_verified') || {}).value || ''
    });
    toast('Kit part updated.'); _dnaCloseOverlay(); _dnaRefresh();
  } catch(e) { toast('Error: ' + e.message); }
}

// ── Edit Part ──

function _dnaEditPart(id) {
  var p = _dnaFindById(_dna.parts, id);
  if (!p) return;
  var typeOpts = ['', 'Assembled', 'Construct', 'Module', 'Cassette', 'Fragment', 'Other'].map(function(t) { return { value: t, label: t || 'Part type\u2026' }; });
  var html = '';
  html += _dnaEditField('dna-ed-name', 'Name', p.name);
  html += _dnaEditRow(
    _dnaEditField('dna-ed-type', 'Part Type', p.part_type, { tag: 'select', options: typeOpts }),
    _dnaEditField('dna-ed-source', 'Source', p.source_feature)
  );
  html += _dnaEditField('dna-ed-desc', 'Description', p.description);
  html += _dnaEditField('dna-ed-seq', 'Sequence', p.sequence, { tag: 'textarea', rows: 3, mono: true });
  html += _dnaEditRow(
    _dnaEditField('dna-ed-box', 'Box Location', p.box_location),
    _dnaEditField('dna-ed-gly', 'Glycerol Location', p.glycerol_location)
  );
  html += _dnaProjSubRow(p.project, p.subcategory);
  html += _dnaEditField('dna-ed-notes', 'Notes', p.notes, { tag: 'textarea', rows: 2 });
  html += _dnaStockEditRow(p, ['stock_dna', 'stock_glycerol', 'stock_verified']);
  _dnaEditModal('Edit Part \u2014 ' + esc(p.name), html, '_dnaEditPartSave(' + id + ')', _dnaMoveSection('part', id));
}

async function _dnaEditPartSave(id) {
  try {
    await api('PUT', '/api/parts/' + id, {
      name: (document.getElementById('dna-ed-name') || {}).value || '',
      part_type: (document.getElementById('dna-ed-type') || {}).value || '',
      source_feature: (document.getElementById('dna-ed-source') || {}).value || '',
      description: (document.getElementById('dna-ed-desc') || {}).value || '',
      sequence: (document.getElementById('dna-ed-seq') || {}).value || '',
      project: (document.getElementById('dna-ed-project') || {}).value || '',
      subcategory: (document.getElementById('dna-ed-sub') || {}).value || '',
      box_location: (document.getElementById('dna-ed-box') || {}).value || '',
      glycerol_location: (document.getElementById('dna-ed-gly') || {}).value || '',
      notes: (document.getElementById('dna-ed-notes') || {}).value || '',
      stock_dna: (document.getElementById('dna-ed-stock_dna') || {}).value || '',
      stock_glycerol: (document.getElementById('dna-ed-stock_glycerol') || {}).value || '',
      stock_verified: (document.getElementById('dna-ed-stock_verified') || {}).value || ''
    });
    toast('Part updated.'); _dnaCloseOverlay(); _dnaRefresh();
  } catch(e) { toast('Error: ' + e.message); }
}

// ══════════════════════════════════════════════════════════════════════════════
//  GENERIC DELETE
// ══════════════════════════════════════════════════════════════════════════════

async function _dnaDeleteItem(endpoint, id) {
  if (!confirm('Delete this item?')) return;
  try { await api('DELETE', '/api/' + endpoint + '/' + id); toast('Deleted.'); _dnaRefresh(); }
  catch(e) { toast('Error: ' + e.message); }
}

// ══════════════════════════════════════════════════════════════════════════════
//  .GB FILE CELL + UPLOAD (generic)
// ══════════════════════════════════════════════════════════════════════════════

function _dnaGbCell(apiType, item, filePrefix) {
  // apiType: 'primer', 'plasmid', 'gblock', 'kit-part'
  // filePrefix: override for file storage (e.g. 'kitpart')
  var plural = apiType + 's';
  if (apiType === 'kit-part') plural = 'kit-parts';
  if (item.gb_file) {
    return '<a href="/api/' + plural + '/' + item.id + '/gb" class="dna-gb-link" title="Download ' + esc(item.gb_file) + '">\u2b07 ' + esc(item.gb_file) + '</a>' +
           ' <span class="dna-del" onclick="_dnaRemoveGb(\x27' + apiType + '\x27,' + item.id + ')" title="Remove .gb">\u00d7</span>';
  }
  return '<label class="dna-gb-upload" title="Attach .gb file">\uD83D\uDCCE' +
         '<input type="file" accept=".gb,.gbk,.genbank" style="display:none" onchange="_dnaUploadGb(\x27' + apiType + '\x27,' + item.id + ',this)">' +
         '</label>';
}

async function _dnaUploadGb(type, id, input) {
  if (!input.files.length) return;
  var plural = type + 's';
  if (type === 'kit-part') plural = 'kit-parts';
  var fd = new FormData();
  fd.append('file', input.files[0]);
  try {
    var resp = await fetch('/api/' + plural + '/' + id + '/gb', { method: 'POST', body: fd });
    if (!resp.ok) { var e = await resp.json().catch(function(){return {};}); toast(e.detail || 'Upload failed'); return; }
    var result = await resp.json();
    if (type === 'plasmid' && result.antibiotic_resistance) {
      toast('.gb file attached \u2014 resistance detected: ' + result.antibiotic_resistance);
    } else {
      toast('.gb file attached.');
    }
    _dnaRefresh();
  } catch(e) { toast('Upload error: ' + e.message); }
}

async function _dnaRemoveGb(type, id) {
  if (!confirm('Remove .gb file?')) return;
  var plural = type + 's';
  if (type === 'kit-part') plural = 'kit-parts';
  try { await api('DELETE', '/api/' + plural + '/' + id + '/gb'); toast('Removed.'); _dnaRefresh(); }
  catch(e) { toast('Error: ' + e.message); }
}

// Helper: upload .gb file after creating a new item
async function _dnaUploadGbForNew(endpoint, id, fileInput) {
  var fd = new FormData();
  fd.append('file', fileInput.files[0]);
  try {
    var resp = await fetch('/api/' + endpoint + '/' + id + '/gb', { method: 'POST', body: fd });
    if (!resp.ok) {
      var e = await resp.json().catch(function() { return {}; });
      toast('.gb upload failed: ' + (e.detail || 'unknown error'), true);
    }
  } catch(e) { toast('.gb upload error: ' + e.message, true); }
}

// Helper: show selected filename next to file input
function _dnaFormFileLabel(input, labelId) {
  var el = document.getElementById(labelId);
  if (!el) return;
  if (input.files.length) {
    el.textContent = input.files[0].name;
  } else {
    el.textContent = '';
  }
}

// ══════════════════════════════════════════════════════════════════════════════
//  SEQUENCE CASE EDITOR (overhang / annealing)
// ══════════════════════════════════════════════════════════════════════════════

function _dnaEditSeq(id) {
  var primer = null;
  for (var i = 0; i < _dna.primers.length; i++) {
    if (_dna.primers[i].id === id) { primer = _dna.primers[i]; break; }
  }
  if (!primer) return;

  var ov = document.getElementById('dna-import-overlay');
  if (!ov) return;

  var html =
    '<div class="dna-modal" style="max-width:540px">' +
      '<div style="display:flex;justify-content:space-between;align-items:baseline">' +
        '<h3 style="margin:0">Edit Sequence \u2014 ' + esc(primer.name) + '</h3>' +
        '<span class="dna-del" onclick="_dnaCloseOverlay()" style="font-size:1.4rem">\u00d7</span>' +
      '</div>' +
      '<p class="muted" style="font-size:.82rem;margin:.4rem 0 .8rem">' +
        'Select bases then click a button. <strong>UPPERCASE</strong> = annealing region, ' +
        '<span style="color:#c0a88a">lowercase</span> = overhang (ignored for Tm calculation).' +
      '</p>' +
      '<textarea id="dna-seq-editor" class="dna-seq-textarea" spellcheck="false">' + esc(primer.sequence || '') + '</textarea>' +
      '<div style="display:flex;gap:.5rem;margin-top:.6rem;flex-wrap:wrap">' +
        '<button class="btn btn-sm" onclick="_dnaSeqSetCase(false)" style="background:#c0a88a;color:#fff">Make Overhang</button>' +
        '<button class="btn btn-sm" onclick="_dnaSeqSetCase(true)" style="background:#5b7a5e;color:#fff">Make Annealing</button>' +
        '<button class="btn btn-sm" onclick="_dnaSeqAllUpper()">All Annealing</button>' +
        '<button class="btn btn-sm" onclick="_dnaSeqAllLower()">All Overhang</button>' +
        '<div style="flex:1"></div>' +
        '<button class="btn btn-sm" onclick="_dnaSeqSave(' + id + ')" style="background:#4a4139;color:#fff">Save</button>' +
      '</div>' +
      '<div id="dna-seq-preview" style="margin-top:.8rem"></div>' +
    '</div>';

  ov.innerHTML = html;
  ov.style.display = '';

  _dnaSeqUpdatePreview();
  document.getElementById('dna-seq-editor').addEventListener('input', _dnaSeqUpdatePreview);
}

function _dnaCloseOverlay() {
  var ov = document.getElementById('dna-import-overlay');
  if (ov) { ov.innerHTML = ''; ov.style.display = 'none'; }
}

function _dnaSeqSetCase(upper) {
  var ta = document.getElementById('dna-seq-editor');
  if (!ta) return;
  var start = ta.selectionStart;
  var end = ta.selectionEnd;
  if (start === end) { toast('Select some bases first.'); return; }
  var before = ta.value.slice(0, start);
  var selected = ta.value.slice(start, end);
  var after = ta.value.slice(end);
  ta.value = before + (upper ? selected.toUpperCase() : selected.toLowerCase()) + after;
  ta.setSelectionRange(start, end);
  ta.focus();
  _dnaSeqUpdatePreview();
}

function _dnaSeqAllUpper() {
  var ta = document.getElementById('dna-seq-editor');
  if (!ta) return;
  ta.value = ta.value.toUpperCase();
  _dnaSeqUpdatePreview();
}

function _dnaSeqAllLower() {
  var ta = document.getElementById('dna-seq-editor');
  if (!ta) return;
  ta.value = ta.value.toLowerCase();
  _dnaSeqUpdatePreview();
}

function _dnaSeqUpdatePreview() {
  var ta = document.getElementById('dna-seq-editor');
  var prev = document.getElementById('dna-seq-preview');
  if (!ta || !prev) return;
  var seq = ta.value;
  var anneal = seq.replace(/[^ACGT]/g, '');
  var over = seq.replace(/[^acgt]/g, '');
  var total = anneal.length + over.length;
  var gc = anneal.length ? (anneal.replace(/[^GC]/g, '').length / anneal.length * 100).toFixed(1) : '0.0';
  var styled = '';
  for (var i = 0; i < seq.length; i++) {
    var c = seq[i];
    if (!'ACGTacgt'.includes(c)) continue;
    if (c === c.toLowerCase() && c !== c.toUpperCase()) {
      styled += '<span style="color:#c0a88a">' + esc(c) + '</span>';
    } else {
      styled += '<strong>' + esc(c) + '</strong>';
    }
  }
  prev.innerHTML =
    '<div class="dna-section-hdr" style="margin-top:0">PREVIEW</div>' +
    '<code style="font-family:' + "'SF Mono'" + ',Monaco,Consolas,monospace;font-size:.85rem;word-break:break-all;line-height:1.6">' + styled + '</code>' +
    '<div class="muted" style="font-size:.78rem;margin-top:.4rem">' +
      total + ' bp total \u00b7 ' + anneal.length + ' bp annealing \u00b7 ' + over.length + ' bp overhang \u00b7 ' + gc + '% GC (annealing)' +
    '</div>';
}

async function _dnaSeqSave(id) {
  var ta = document.getElementById('dna-seq-editor');
  if (!ta) return;
  try {
    await api('PUT', '/api/primers/' + id, { sequence: ta.value });
    toast('Sequence updated.');
    _dnaCloseOverlay();
    _dnaRefresh();
  } catch(e) { toast('Error: ' + e.message); }
}

// ══════════════════════════════════════════════════════════════════════════════
//  IMPORT MODAL — extended for all 4 types
// ══════════════════════════════════════════════════════════════════════════════

function _dnaShowImport() {
  _dna.importState = {};
  var ov = document.getElementById('dna-import-overlay');
  if (ov) { ov.innerHTML = _dnaImportModal(); ov.style.display = ''; }
}

function _dnaImportModal() {
  return (
    '<div class="dna-modal">' +
      '<div style="display:flex;justify-content:space-between;align-items:baseline">' +
        '<h3 style="margin:0">Import from File</h3>' +
        '<span class="dna-del" onclick="_dnaCloseOverlay()" style="font-size:1.4rem">\u00d7</span>' +
      '</div>' +
      '<p class="muted" style="margin:.6rem 0 1rem">Upload a .csv, .tsv, or .xlsx file and map its columns.</p>' +
      '<div id="dna-import-body">' + _dnaImportUploadStep() + '</div>' +
    '</div>'
  );
}

function _dnaImportUploadStep() {
  return '<div><input type="file" id="dna-import-file" accept=".csv,.tsv,.xlsx,.xls"> ' +
         '<button class="btn btn-sm" onclick="_dnaImportUpload()">Upload &amp; Preview</button></div>';
}

async function _dnaImportUpload() {
  var input = document.getElementById('dna-import-file');
  if (!input || !input.files.length) { toast('Select a file first.'); return; }
  var fd = new FormData();
  fd.append('file', input.files[0]);
  try {
    var resp = await fetch('/api/import/upload', { method: 'POST', body: fd });
    if (!resp.ok) { var e = {}; try{e=await resp.json();}catch(x){} toast(e.detail||'Upload failed'); return; }
    _dna.importState = await resp.json();
    _dnaImportShowMapping();
  } catch(e) { toast('Upload error: ' + e.message); }
}

function _buildOpts(headers, selectedIdx) {
  var html = '<option value="-1">\u2014 skip \u2014</option>';
  for (var i = 0; i < headers.length; i++) {
    html += '<option value="' + i + '"' + (i === selectedIdx ? ' selected' : '') + '>' + esc(headers[i]) + '</option>';
  }
  return html;
}

function _guessCol(headers, patterns) {
  for (var j = 0; j < headers.length; j++) {
    var lc = (headers[j] || '').toLowerCase();
    for (var p = 0; p < patterns.length; p++) { if (lc.indexOf(patterns[p]) !== -1) return j; }
  }
  return -1;
}

function _dnaImportShowMapping() {
  var s = _dna.importState, h = s.headers || [];
  var gName = _guessCol(h, ['name']);
  var gSeq  = _guessCol(h, ['seq']);
  var gUse  = _guessCol(h, ['use', 'purpose', 'application', 'note']);
  var gBox  = _guessCol(h, ['box']);
  var gGly  = _guessCol(h, ['glycerol', 'gly']);
  var gProj = _guessCol(h, ['project', 'proj']);
  var gKit  = _guessCol(h, ['kit']);
  var gType = _guessCol(h, ['type', 'part_type']);
  var gDesc = _guessCol(h, ['desc']);
  var gRes  = _guessCol(h, ['resist']);
  var gSupp = _guessCol(h, ['supplier', 'vendor']);
  var gOrd  = _guessCol(h, ['order']);
  var gNotes = _guessCol(h, ['note']);
  var gUrl  = _guessCol(h, ['url', 'link', 'source']);

  var html = '<div class="dna-section-hdr" style="margin-top:0">COLUMN MAPPING \u2014 ' + esc(s.filename) + '</div>';

  html += '<div style="margin-bottom:1rem"><label>Import as <select id="dna-imp-type" onchange="_dnaImpTypeChanged()">' +
          '<option value="primer">Primers</option><option value="plasmid">Plasmids</option>' +
          '<option value="gblock">gBlocks</option><option value="kit_part">Kit Parts</option>' +
          '<option value="part">Parts</option></select></label></div>';

  // Primer columns
  html += '<div id="dna-imp-cols-primer" class="dna-col-grid">';
  html += '<label>Name<select id="dna-imp-name">' + _buildOpts(h, gName) + '</select></label>';
  html += '<label>Sequence<select id="dna-imp-seq">' + _buildOpts(h, gSeq) + '</select></label>';
  html += '<label>Use<select id="dna-imp-use">' + _buildOpts(h, gUse) + '</select></label>';
  html += '<label>Box #<select id="dna-imp-box">' + _buildOpts(h, gBox) + '</select></label>';
  html += '<label>Project<select id="dna-imp-proj">' + _buildOpts(h, gProj) + '</select></label>';
  html += '</div>';

  // Plasmid columns
  html += '<div id="dna-imp-cols-plasmid" class="dna-col-grid" style="display:none">';
  html += '<label>Name<select id="dna-imp-pl-name">' + _buildOpts(h, gName) + '</select></label>';
  html += '<label>Use<select id="dna-imp-pl-use">' + _buildOpts(h, gUse) + '</select></label>';
  html += '<label>Box Location<select id="dna-imp-pl-box">' + _buildOpts(h, gBox) + '</select></label>';
  html += '<label>Glycerol<select id="dna-imp-pl-gly">' + _buildOpts(h, gGly) + '</select></label>';
  html += '<label>Project<select id="dna-imp-pl-proj">' + _buildOpts(h, gProj) + '</select></label>';
  html += '</div>';

  // gBlock columns
  html += '<div id="dna-imp-cols-gblock" class="dna-col-grid" style="display:none">';
  html += '<label>Name<select id="dna-imp-gb-name">' + _buildOpts(h, gName) + '</select></label>';
  html += '<label>Sequence<select id="dna-imp-gb-seq">' + _buildOpts(h, gSeq) + '</select></label>';
  html += '<label>Use<select id="dna-imp-gb-use">' + _buildOpts(h, gUse) + '</select></label>';
  html += '<label>Supplier<select id="dna-imp-gb-supp">' + _buildOpts(h, gSupp) + '</select></label>';
  html += '<label>Order ID<select id="dna-imp-gb-ord">' + _buildOpts(h, gOrd) + '</select></label>';
  html += '<label>Box #<select id="dna-imp-gb-box">' + _buildOpts(h, gBox) + '</select></label>';
  html += '<label>Project<select id="dna-imp-gb-proj">' + _buildOpts(h, gProj) + '</select></label>';
  html += '<label>Notes<select id="dna-imp-gb-notes">' + _buildOpts(h, gNotes) + '</select></label>';
  html += '</div>';

  // Kit Part columns
  html += '<div id="dna-imp-cols-kit_part" class="dna-col-grid" style="display:none">';
  html += '<label>Name<select id="dna-imp-kp-name">' + _buildOpts(h, gName) + '</select></label>';
  html += '<label>Kit<select id="dna-imp-kp-kit">' + _buildOpts(h, gKit) + '</select></label>';
  html += '<label>Part Type<select id="dna-imp-kp-type">' + _buildOpts(h, gType) + '</select></label>';
  html += '<label>Description<select id="dna-imp-kp-desc">' + _buildOpts(h, gDesc) + '</select></label>';
  html += '<label>Resistance<select id="dna-imp-kp-resist">' + _buildOpts(h, gRes) + '</select></label>';
  html += '<label>Box<select id="dna-imp-kp-box">' + _buildOpts(h, gBox) + '</select></label>';
  html += '<label>Glycerol<select id="dna-imp-kp-gly">' + _buildOpts(h, gGly) + '</select></label>';
  html += '<label>Source URL<select id="dna-imp-kp-url">' + _buildOpts(h, gUrl) + '</select></label>';
  html += '<label>Project<select id="dna-imp-kp-proj">' + _buildOpts(h, gProj) + '</select></label>';
  html += '<label>Notes<select id="dna-imp-kp-notes">' + _buildOpts(h, gNotes) + '</select></label>';
  html += '</div>';

  // Part columns
  html += '<div id="dna-imp-cols-part" class="dna-col-grid" style="display:none">';
  html += '<label>Name<select id="dna-imp-pt-name">' + _buildOpts(h, gName) + '</select></label>';
  html += '<label>Description<select id="dna-imp-pt-desc">' + _buildOpts(h, gDesc) + '</select></label>';
  html += '<label>Sequence<select id="dna-imp-pt-seq">' + _buildOpts(h, gSeq) + '</select></label>';
  html += '<label>Part Type<select id="dna-imp-pt-type">' + _buildOpts(h, gType) + '</select></label>';
  html += '<label>Box<select id="dna-imp-pt-box">' + _buildOpts(h, gBox) + '</select></label>';
  html += '<label>Glycerol<select id="dna-imp-pt-gly">' + _buildOpts(h, gGly) + '</select></label>';
  html += '<label>Project<select id="dna-imp-pt-proj">' + _buildOpts(h, gProj) + '</select></label>';
  html += '<label>Notes<select id="dna-imp-pt-notes">' + _buildOpts(h, gNotes) + '</select></label>';
  html += '</div>';

  html += _dnaImportPreview(h, s.preview || []);
  html += '<div style="margin-top:1rem;display:flex;gap:.5rem">';
  html += '<button class="btn btn-sm" style="background:#5b7a5e;color:#fff" onclick="_dnaImportExecute()">Import</button>';
  html += '<button class="btn btn-sm" onclick="_dnaCloseOverlay()">Cancel</button></div>';

  var body = document.getElementById('dna-import-body');
  if (body) body.innerHTML = html;
}

function _dnaImpTypeChanged() {
  var t = document.getElementById('dna-imp-type').value;
  var types = ['primer', 'plasmid', 'gblock', 'kit_part', 'part'];
  types.forEach(function(ty) {
    var el = document.getElementById('dna-imp-cols-' + ty);
    if (el) el.style.display = (ty === t) ? '' : 'none';
  });
}

function _dnaImportPreview(headers, rows) {
  if (!rows.length) return '<p class="muted">No data rows in file.</p>';
  var html = '<div style="overflow-x:auto;margin-top:.8rem"><table class="dna-table"><thead><tr>';
  for (var i = 0; i < headers.length; i++) html += '<th>' + esc(headers[i]) + '</th>';
  html += '</tr></thead><tbody>';
  for (var r = 0; r < rows.length; r++) {
    html += '<tr>';
    for (var c = 0; c < headers.length; c++) {
      var v = (rows[r] && rows[r][c] != null) ? String(rows[r][c]) : '';
      html += '<td>' + esc(v) + '</td>';
    }
    html += '</tr>';
  }
  html += '</tbody></table></div>';
  html += '<p class="muted" style="font-size:.8rem">Preview: first ' + rows.length + ' row(s)</p>';
  return html;
}

function _impVal(id) {
  var v = parseInt((document.getElementById(id) || {}).value, 10);
  return isNaN(v) || v < 0 ? null : v;
}

async function _dnaImportExecute() {
  var s = _dna.importState;
  var recType = document.getElementById('dna-imp-type').value;
  var body = { temp_id: s.temp_id, ext: s.ext, filename: s.filename, record_type: recType };

  if (recType === 'primer') {
    body.col_name = _impVal('dna-imp-name');
    body.col_sequence = _impVal('dna-imp-seq');
    body.col_use = _impVal('dna-imp-use');
    body.col_box_number = _impVal('dna-imp-box');
    body.col_project = _impVal('dna-imp-proj');
    if (body.col_name === null) { toast('Please select a Name column.'); return; }
  } else if (recType === 'plasmid') {
    body.col_name = _impVal('dna-imp-pl-name');
    body.col_use = _impVal('dna-imp-pl-use');
    body.col_box_location = _impVal('dna-imp-pl-box');
    body.col_glycerol_location = _impVal('dna-imp-pl-gly');
    body.col_project = _impVal('dna-imp-pl-proj');
    if (body.col_name === null) { toast('Please select a Name column.'); return; }
  } else if (recType === 'gblock') {
    body.col_name = _impVal('dna-imp-gb-name');
    body.col_sequence = _impVal('dna-imp-gb-seq');
    body.col_use = _impVal('dna-imp-gb-use');
    body.col_supplier = _impVal('dna-imp-gb-supp');
    body.col_order_id = _impVal('dna-imp-gb-ord');
    body.col_box_number = _impVal('dna-imp-gb-box');
    body.col_project = _impVal('dna-imp-gb-proj');
    body.col_notes = _impVal('dna-imp-gb-notes');
    if (body.col_name === null) { toast('Please select a Name column.'); return; }
  } else if (recType === 'kit_part') {
    body.col_name = _impVal('dna-imp-kp-name');
    body.col_kit_name = _impVal('dna-imp-kp-kit');
    body.col_part_type = _impVal('dna-imp-kp-type');
    body.col_description = _impVal('dna-imp-kp-desc');
    body.col_resistance = _impVal('dna-imp-kp-resist');
    body.col_box_location = _impVal('dna-imp-kp-box');
    body.col_glycerol_location = _impVal('dna-imp-kp-gly');
    body.col_source_url = _impVal('dna-imp-kp-url');
    body.col_project = _impVal('dna-imp-kp-proj');
    body.col_notes = _impVal('dna-imp-kp-notes');
    if (body.col_name === null) { toast('Please select a Name column.'); return; }
  } else if (recType === 'part') {
    body.col_name = _impVal('dna-imp-pt-name');
    body.col_description = _impVal('dna-imp-pt-desc');
    body.col_sequence = _impVal('dna-imp-pt-seq');
    body.col_part_type = _impVal('dna-imp-pt-type');
    body.col_box_location = _impVal('dna-imp-pt-box');
    body.col_glycerol_location = _impVal('dna-imp-pt-gly');
    body.col_project = _impVal('dna-imp-pt-proj');
    body.col_notes = _impVal('dna-imp-pt-notes');
    if (body.col_name === null) { toast('Please select a Name column.'); return; }
  }

  try {
    var data = await api('POST', '/api/import/execute', body);
    toast(data.record_count + ' ' + data.record_type + '(s) imported.');
    _dnaCloseOverlay();
    var tabMap = { primer: 'primers', plasmid: 'plasmids', gblock: 'gblocks', kit_part: 'kitParts', part: 'parts' };
    _dna.tab = tabMap[data.record_type] || 'primers';
    _dnaRefresh();
  } catch(e) { toast('Import failed: ' + (e.message || 'Unknown error')); }
}

// ══════════════════════════════════════════════════════════════════════════════
//  AUTO-LINKING ENGINE (all DNA types)
// ══════════════════════════════════════════════════════════════════════════════

function _dnaBuildRegex() {
  var patterns = [];

  // 1. Prefix-based patterns for primers/plasmids (e.g. MR5, pMR1)
  var pp = (_dna.settings.plasmid_prefix || '').trim();
  var pr = (_dna.settings.primer_prefix || '').trim();
  if (pp) patterns.push(_dnaEscRe(pp) + '\\d+');
  if (pr) patterns.push(_dnaEscRe(pr) + '\\d+');

  // 2. All named items (exact match) — skip names with spaces or too short
  _dna.nameLookup = {};
  var lists = [
    { arr: _dna.primers, type: 'primer' },
    { arr: _dna.plasmids, type: 'plasmid' },
    { arr: _dna.gblocks, type: 'gblock' },
    { arr: _dna.kitParts, type: 'kit_part' },
    { arr: _dna.parts, type: 'part' }
  ];
  var nameSet = {};
  lists.forEach(function(l) {
    l.arr.forEach(function(item) {
      var n = (item.name || '').trim();
      if (n.length >= 2 && n.indexOf(' ') === -1) {
        nameSet[n] = true;
      }
      // Always add to lookup (even names with spaces — for popover)
      if (n) _dna.nameLookup[n.toLowerCase()] = { type: l.type, item: item };
    });
  });

  // Sort by length descending so longer names match first
  var names = Object.keys(nameSet).sort(function(a, b) { return b.length - a.length; });
  names.forEach(function(n) { patterns.push(_dnaEscRe(n)); });

  if (!patterns.length) { _dna.linkRegex = null; return; }
  _dna.linkRegex = new RegExp('\\b(' + patterns.join('|') + ')\\b', 'g');
}

function _dnaEscRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

function _dnaLinkifyElement(el) {
  if (!_dna.linkRegex) return;
  if (el.dataset && el.dataset.dnaLinked) return;
  if (el.closest && (el.closest('.dna-manager') || el.closest('.dna-popover') || el.closest('.dna-modal'))) return;
  var tag = (el.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'script' || tag === 'style' || tag === 'code') return;

  var walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
    acceptNode: function(n) {
      var p = n.parentElement;
      if (!p) return NodeFilter.FILTER_ACCEPT;
      var pt = p.tagName.toLowerCase();
      if (pt === 'script' || pt === 'style' || pt === 'textarea' || pt === 'input' || pt === 'code') return NodeFilter.FILTER_REJECT;
      if (p.classList && p.classList.contains('dna-link')) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    }
  }, false);

  var textNodes = [];
  while (walker.nextNode()) textNodes.push(walker.currentNode);

  textNodes.forEach(function(node) {
    var text = node.textContent;
    _dna.linkRegex.lastIndex = 0;
    if (!_dna.linkRegex.test(text)) return;
    _dna.linkRegex.lastIndex = 0;
    var frag = document.createDocumentFragment();
    var lastIdx = 0;
    var match;
    while ((match = _dna.linkRegex.exec(text)) !== null) {
      if (match.index > lastIdx) frag.appendChild(document.createTextNode(text.slice(lastIdx, match.index)));
      var a = document.createElement('a');
      a.className = 'dna-link';
      a.href = '#';
      a.dataset.dnaName = match[0];
      a.textContent = match[0];
      frag.appendChild(a);
      lastIdx = match.index + match[0].length;
    }
    if (lastIdx > 0) {
      if (lastIdx < text.length) frag.appendChild(document.createTextNode(text.slice(lastIdx)));
      node.parentNode.replaceChild(frag, node);
    }
  });

  if (el.dataset) el.dataset.dnaLinked = '1';
}

function _dnaLinkifyAll() {
  if (!_dna.linkRegex) return;
  var target = document.getElementById('main') || document.getElementById('content') || document.body;
  var candidates = target.querySelectorAll('.card, .entry, .entry-content, [class*="content"], p, div, td, li, span, h1, h2, h3, h4');
  for (var i = 0; i < candidates.length; i++) {
    _dnaLinkifyElement(candidates[i]);
  }
}

var _dnaObserver = null;

function _dnaStartObserver() {
  if (_dnaObserver) return;
  var target = document.getElementById('main') || document.getElementById('content') || document.body;
  _dnaObserver = new MutationObserver(function(mutations) {
    if (!_dna.linkRegex) return;
    mutations.forEach(function(m) {
      m.addedNodes.forEach(function(node) {
        if (node.nodeType === 1) _dnaLinkifyElement(node);
      });
    });
  });
  _dnaObserver.observe(target, { childList: true, subtree: true });
  _dnaLinkifyAll();
}

var _dnaOrigSetView = null;

function _dnaHookSetView() {
  if (_dnaOrigSetView) return;
  if (typeof setView !== 'function') return;
  _dnaOrigSetView = setView;
  setView = function(name) {
    _dnaOrigSetView(name);
    setTimeout(_dnaLinkifyAll, 200);
    setTimeout(_dnaLinkifyAll, 800);
  };
}

// ══════════════════════════════════════════════════════════════════════════════
//  POPOVER (all DNA types)
// ══════════════════════════════════════════════════════════════════════════════

document.addEventListener('click', function(e) {
  var link = e.target.closest('.dna-link');
  if (!link) { _dnaClosePopover(); return; }
  e.preventDefault();
  e.stopPropagation();
  _dnaShowPopover(link);
});

document.addEventListener('keydown', function(e) { if (e.key === 'Escape') { _dnaClosePopover(); _dnaCloseOverlay(); } });

function _dnaShowPopover(linkEl) {
  var name = linkEl.dataset.dnaName;
  if (!name) return;

  // Look up in unified name map
  var lookup = (_dna.nameLookup || {})[name.toLowerCase()];
  var type = lookup ? lookup.type : null;
  var item = lookup ? lookup.item : null;

  var pop = document.getElementById('dna-popover');
  if (!pop) return;

  var html = '<div class="dna-pop-header">';
  html += '<strong>' + esc(name) + '</strong>';
  html += '<span class="dna-del" onclick="_dnaClosePopover()" style="font-size:1.1rem">\u00d7</span>';
  html += '</div>';

  if (!item) {
    html += '<div class="dna-pop-body"><span class="muted">Not found in database.</span></div>';
  } else {
    var typeLabels = { primer: 'PRIMER', plasmid: 'PLASMID', gblock: 'GBLOCK', kit_part: 'KIT PART', part: 'PART' };
    html += '<div class="dna-pop-body">';
    html += '<div class="dna-pop-type">' + (typeLabels[type] || type) + '</div>';
    // Common fields
    if (item.sequence) html += '<div class="dna-pop-row"><span class="dna-pop-label">Sequence</span><code class="dna-pop-seq">' + esc((item.sequence || '').substring(0, 60)) + (item.sequence.length > 60 ? '\u2026' : '') + '</code></div>';
    if (item.use || item.description) html += '<div class="dna-pop-row"><span class="dna-pop-label">Use</span>' + esc(item.use || item.description || '') + '</div>';
    if (item.project) html += '<div class="dna-pop-row"><span class="dna-pop-label">Project</span>' + esc(item.project) + (item.subcategory ? ' \u203A ' + esc(item.subcategory) : '') + '</div>';
    if (item.antibiotic_resistance) html += '<div class="dna-pop-row"><span class="dna-pop-label">Resistance</span>' + esc(item.antibiotic_resistance) + '</div>';
    if (item.resistance) html += '<div class="dna-pop-row"><span class="dna-pop-label">Resistance</span>' + esc(item.resistance) + '</div>';
    if (item.kit_name) html += '<div class="dna-pop-row"><span class="dna-pop-label">Kit</span>' + esc(item.kit_name) + '</div>';
    if (item.part_type) html += '<div class="dna-pop-row"><span class="dna-pop-label">Type</span>' + esc(item.part_type) + '</div>';
    if (item.box_number) html += '<div class="dna-pop-row"><span class="dna-pop-label">Box #</span>' + esc(item.box_number) + '</div>';
    if (item.box_location) html += '<div class="dna-pop-row"><span class="dna-pop-label">Box</span>' + esc(item.box_location) + '</div>';
    if (item.tm) html += '<div class="dna-pop-row"><span class="dna-pop-label">Tm</span>' + Number(item.tm).toFixed(1) + '\u00b0C</div>';
    if (item.length) html += '<div class="dna-pop-row"><span class="dna-pop-label">Length</span>' + item.length + ' bp</div>';
    // Box grid positions
    var boxPos = _dnaFindAllBoxPositions(type, item.id);
    if (boxPos.length) {
      html += '<div class="dna-pop-row"><span class="dna-pop-label">Grid</span>';
      boxPos.forEach(function(p) { html += '<span class="dna-box-pos-badge">' + esc(p.box_name) + ' ' + esc(p.cell) + '</span> '; });
      html += '</div>';
    }
    // .gb download
    var endpoints = { primer: 'primers', plasmid: 'plasmids', gblock: 'gblocks', kit_part: 'kit-parts', part: 'parts' };
    if (item.gb_file) html += '<div class="dna-pop-row"><a href="/api/' + (endpoints[type] || type + 's') + '/' + item.id + '/gb" class="dna-gb-link">\u2b07 ' + esc(item.gb_file) + '</a></div>';
    html += '</div>';

    // Footer with links
    html += '<div class="dna-pop-footer" style="display:flex;gap:.8rem">';
    html += '<a href="#" onclick="_dnaGoToManager(\x27' + esc(type || '') + '\x27);return false;">DNA Manager \u2192</a>';
    if (item.gb_file || item.sequence) {
      var cloningType = type === 'kit_part' ? 'kitpart' : type;
      html += '<a href="#" onclick="_dnaGoCloning(\x27' + cloningType + '\x27,' + item.id + ');_dnaClosePopover();return false;">View in Cloning \u2192</a>';
    }
    html += '</div>';
  }

  pop.innerHTML = html;
  var rect = linkEl.getBoundingClientRect();
  pop.style.display = '';
  var popW = pop.offsetWidth || 280;
  var popH = pop.offsetHeight || 200;
  var left = rect.left + window.scrollX;
  var top = rect.bottom + window.scrollY + 6;
  if (left + popW > window.innerWidth - 16) left = window.innerWidth - popW - 16;
  if (left < 8) left = 8;
  if (top + popH > window.innerHeight + window.scrollY - 16) top = rect.top + window.scrollY - popH - 6;
  pop.style.left = left + 'px';
  pop.style.top = top + 'px';
}

function _dnaClosePopover() {
  var pop = document.getElementById('dna-popover');
  if (pop) pop.style.display = 'none';
}

function _dnaFindByName(arr, name) {
  var lc = name.toLowerCase();
  for (var i = 0; i < arr.length; i++) {
    if ((arr[i].name || '').toLowerCase() === lc) return arr[i];
  }
  return null;
}

function _dnaGoToManager(type) {
  _dnaClosePopover();
  var tabMap = { primer: 'primers', plasmid: 'plasmids', gblock: 'gblocks', kit_part: 'kitParts', part: 'parts' };
  _dna.tab = tabMap[type] || 'primers';
  if (typeof setView === 'function') setView('import_data');
}

// ══════════════════════════════════════════════════════════════════════════════
//  SIDE DRAWER — one add form for all five DNA types + a detail view
//  Mounted inside .dna-manager but outside #dna-table-area, so searching,
//  sorting and stock-dot clicks (which only re-render the table) never touch it.
// ══════════════════════════════════════════════════════════════════════════════

var _DNA_TYPES = {
  primers:  { label: 'Primer',   endpoint: 'primers',   boxType: 'primer',   gbType: 'primer',   boxText: 'box_number',   stock: ['stock_dna'], editFn: '_dnaEditPrimer',  unit: 'nt' },
  plasmids: { label: 'Plasmid',  endpoint: 'plasmids',  boxType: 'plasmid',  gbType: 'plasmid',  boxText: 'box_location', stock: ['stock_dna', 'stock_glycerol', 'stock_verified'], editFn: '_dnaEditPlasmid', unit: 'bp' },
  gblocks:  { label: 'gBlock',   endpoint: 'gblocks',   boxType: 'gblock',   gbType: 'gblock',   boxText: 'box_number',   stock: ['stock_dna'], editFn: '_dnaEditGblock',  unit: 'bp' },
  kitParts: { label: 'Kit part', endpoint: 'kit-parts', boxType: 'kit_part', gbType: 'kit-part', gbPrefix: 'kitpart', boxText: 'box_location', stock: ['stock_dna', 'stock_glycerol', 'stock_verified'], editFn: '_dnaEditKitPart', unit: 'bp' },
  parts:    { label: 'Part',     endpoint: 'parts',     boxType: 'part',     gbType: 'part',     boxText: 'box_location', stock: ['stock_dna', 'stock_glycerol', 'stock_verified'], editFn: '_dnaEditPart',    unit: 'bp' }
};
var _DNA_TAB_ORDER = ['primers', 'plasmids', 'gblocks', 'kitParts', 'parts'];

var _DNA_ADD_FIELDS = {
  primers: [
    [{ k: 'name', label: 'Name', req: true, ph: 'e.g. MR0123_fwd' }],
    [{ k: 'sequence', label: 'Sequence 5\u2032\u21923\u2032', kind: 'seq', ph: 'ATGC\u2026' }],
    [{ k: 'use', label: 'Use' }],
    [{ k: 'project', label: 'Project', list: 'global-projects' }, { k: 'subcategory', label: 'Subcategory', list: 'dna-sub-list' }],
    [{ k: 'box_number', label: 'Box label (text)' }]
  ],
  plasmids: [
    [{ k: 'name', label: 'Name', req: true, ph: 'e.g. pMR045' }],
    [{ k: 'use', label: 'Use' }],
    [{ k: 'project', label: 'Project', list: 'global-projects' }, { k: 'subcategory', label: 'Subcategory', list: 'dna-sub-list' }],
    [{ k: 'box_location', label: 'Box location (text)' }, { k: 'glycerol_location', label: 'Glycerol location' }]
  ],
  gblocks: [
    [{ k: 'name', label: 'Name', req: true, ph: 'e.g. gBlock_GFP_spacer_RFP' }],
    [{ k: 'sequence', label: 'Sequence', kind: 'seq', ph: 'Paste DNA sequence\u2026' }],
    [{ k: 'use', label: 'Use' }],
    [{ k: 'project', label: 'Project', list: 'global-projects' }, { k: 'subcategory', label: 'Subcategory', list: 'dna-sub-list' }],
    [{ k: 'supplier', label: 'Supplier', def: 'IDT' }, { k: 'order_id', label: 'Order ID' }],
    [{ k: 'box_number', label: 'Box label (text)' }],
    [{ k: 'notes', label: 'Notes', kind: 'area' }]
  ],
  kitParts: [
    [{ k: 'name', label: 'Name', req: true, ph: 'e.g. pGT400, J23100' }],
    [{ k: 'kit_name', label: 'Kit', kind: 'select', opts: 'kits' }, { k: 'part_type', label: 'Part type', kind: 'select', opts: 'types' }],
    [{ k: 'description', label: 'Description' }],
    [{ k: 'project', label: 'Project', list: 'global-projects' }, { k: 'subcategory', label: 'Subcategory', list: 'dna-sub-list' }],
    [{ k: 'resistance', label: 'Resistance', ph: 'e.g. Amp' }],
    [{ k: 'box_location', label: 'Box location (text)' }, { k: 'glycerol_location', label: 'Glycerol location' }],
    [{ k: 'source_url', label: 'Source URL', ph: 'e.g. Addgene link' }],
    [{ k: 'notes', label: 'Notes', kind: 'area' }]
  ],
  parts: [
    [{ k: 'name', label: 'Name', req: true }],
    [{ k: 'part_type', label: 'Part type', kind: 'select', opts: 'partTypes' }, { k: 'source_feature', label: 'Source', ph: 'e.g. Circuit Builder' }],
    [{ k: 'description', label: 'Description' }],
    [{ k: 'sequence', label: 'Sequence', kind: 'seq', ph: 'Paste DNA sequence\u2026' }],
    [{ k: 'project', label: 'Project', list: 'global-projects' }, { k: 'subcategory', label: 'Subcategory', list: 'dna-sub-list' }],
    [{ k: 'box_location', label: 'Box location (text)' }, { k: 'glycerol_location', label: 'Glycerol location' }],
    [{ k: 'notes', label: 'Notes', kind: 'area' }]
  ]
};

var _DNA_VIEW_FIELDS = {
  primers:  [['Use', 'use'], ['Project', 'project'], ['Subcategory', 'subcategory'], ['Box label', 'box_number'], ['Added', 'created']],
  plasmids: [['Use', 'use'], ['Project', 'project'], ['Subcategory', 'subcategory'], ['Resistance', 'antibiotic_resistance'], ['Box location', 'box_location'], ['Glycerol', 'glycerol_location'], ['Added', 'created']],
  gblocks:  [['Use', 'use'], ['Project', 'project'], ['Subcategory', 'subcategory'], ['Supplier', 'supplier'], ['Order ID', 'order_id'], ['Length', 'length'], ['Box label', 'box_number'], ['Notes', 'notes'], ['Added', 'created']],
  kitParts: [['Kit', 'kit_name'], ['Part type', 'part_type'], ['Description', 'description'], ['Project', 'project'], ['Subcategory', 'subcategory'], ['Resistance', 'resistance'], ['Box location', 'box_location'], ['Glycerol', 'glycerol_location'], ['Source', 'source_url'], ['Notes', 'notes'], ['Added', 'created']],
  parts:    [['Description', 'description'], ['Part type', 'part_type'], ['Source', 'source_feature'], ['Source ID', 'source_id'], ['Project', 'project'], ['Subcategory', 'subcategory'], ['Box location', 'box_location'], ['Glycerol', 'glycerol_location'], ['Notes', 'notes'], ['Added', 'created']]
};

function _dnaTabKey(k) { return ({ 'kit-parts': 'kitParts', 'kit_parts': 'kitParts' })[k] || k; }

function _dnaAddButton() {
  var cfg = _DNA_TYPES[_dna.tab];
  if (!cfg) return '';   // Box View has its own "add box" flow
  return '<button class="btn" id="dna-add-btn" onclick="_dnaDrawerOpen(\x27add\x27)" style="font-size:.85rem;background:#5b7a5e;color:#fff;border-color:#5b7a5e">\uFF0B Add ' + esc(cfg.label.toLowerCase()) + '</button>';
}

function _dnaDrawerHTML() {
  var d = _dna.drawer, inner = '';
  if (d) {
    inner = d.mode === 'add' ? _dnaDrawerAddInner() : _dnaDrawerViewInner();
    if (!inner) _dna.drawer = null;   // viewed item no longer exists (deleted)
  }
  return '<div id="dna-drawer" class="dna-drawer' + (_dna.drawer ? ' open' : '') + '">' + inner + '</div>';
}

/* animate=true swaps in a fresh element (slide-in); false only updates the contents. */
function _dnaDrawerRender(animate) {
  var el = document.getElementById('dna-drawer');
  if (!el) return;
  if (animate) { el.outerHTML = _dnaDrawerHTML(); return; }
  var open = !!_dna.drawer;
  var inner = '';
  if (open) {
    inner = _dna.drawer.mode === 'add' ? _dnaDrawerAddInner() : _dnaDrawerViewInner();
    if (!inner) { _dna.drawer = null; open = false; }
  }
  el.className = 'dna-drawer' + (open ? ' open' : '');
  el.innerHTML = inner;
}

function _dnaDrawerOpen(mode, tab, id) {
  var t = _dnaTabKey(tab || _dna.tab);
  if (!_DNA_TYPES[t]) t = 'primers';
  _dna.drawer = { mode: mode, tab: t, id: id || null, busy: false };
  _dnaDrawerRender(true);
  if (mode === 'add') { var n = document.getElementById('dna-dw-name'); if (n) n.focus(); }
}

function _dnaDrawerClose() { _dna.drawer = null; _dnaDrawerRender(false); }

function _dnaDwKits() { return _dnaKitNames; }
function _dnaDwTypes(which) {
  if (which !== 'partTypes') return _dnaPartTypes;
  var seen = {}, out = [];
  _dnaPartTypes.concat((_dna.parts || []).map(function(p) { return p.part_type || ''; })).forEach(function(t) { if (t && !seen[t]) { seen[t] = 1; out.push(t); } });
  return out;
}

function _dnaDwField(f) {
  var id = 'dna-dw-' + f.k;
  var h = '<div style="flex:1;min-width:0"><label class="dna-lbl" for="' + id + '">' + esc(f.label) + (f.req ? ' *' : '') + '</label>';
  var w = 'style="width:100%;box-sizing:border-box"';
  if (f.kind === 'seq') {
    h += '<textarea id="' + id + '" class="dna-seq-textarea" rows="4" spellcheck="false" placeholder="' + esc(f.ph || '') + '"></textarea>';
  } else if (f.kind === 'area') {
    h += '<textarea id="' + id + '" class="dna-input" rows="2" style="width:100%;box-sizing:border-box;resize:vertical"></textarea>';
  } else if (f.kind === 'select') {
    var opts = f.opts === 'kits' ? _dnaDwKits() : _dnaDwTypes(f.opts);
    h += '<select id="' + id + '" class="dna-input" ' + w + '><option value="">\u2014</option>';
    opts.forEach(function(o) { h += '<option value="' + esc(o) + '">' + esc(o) + '</option>'; });
    h += '</select>';
  } else {
    h += '<input id="' + id + '" class="dna-input" ' + w + ' value="' + esc(f.def || '') + '" placeholder="' + esc(f.ph || '') + '"' + (f.list ? ' list="' + f.list + '"' : '') + ' autocomplete="off">';
  }
  return h + '</div>';
}

function _dnaBoxFree(box) {
  var total = (box.rows || 9) * (box.cols || 9);
  return Math.max(0, total - Object.keys(box.layout || {}).length);
}

function _dnaBoxPickerHTML(selId, qtyId, preselect) {
  if (!_dna.boxes.length) return '<div class="muted" style="font-size:.8rem">No storage boxes yet \u2014 create one in Box View to auto-assign slots.</div>';
  var h = '<div style="display:flex;gap:.5rem;align-items:flex-end">';
  h += '<div style="flex:1;min-width:0"><label class="dna-lbl" for="' + selId + '">Store in box</label>';
  h += '<select id="' + selId + '" class="dna-input" style="width:100%"><option value="">\u2014 none \u2014</option>';
  _dna.boxes.forEach(function(b) {
    var free = _dnaBoxFree(b);
    h += '<option value="' + b.id + '"' + (free ? '' : ' disabled') + (String(b.id) === String(preselect) ? ' selected' : '') + '>' + esc(b.name) + ' (' + free + ' free)</option>';
  });
  h += '</select></div>';
  h += '<div style="width:4.4rem"><label class="dna-lbl" for="' + qtyId + '">Qty</label><input id="' + qtyId + '" class="dna-input" type="number" min="1" value="1" style="width:100%;box-sizing:border-box"></div></div>';
  h += '<div class="muted" style="font-size:.74rem;margin-top:.25rem">Takes the next free slot(s) in order: A1, A2 \u2026 B1 \u2026</div>';
  return h;
}

function _dnaDrawerAddInner() {
  var d = _dna.drawer, cfg = _DNA_TYPES[d.tab];
  var h = '<div class="dna-drawer-hd"><div><div class="dna-lbl" style="margin:0">Add to DNA Manager</div>';
  h += '<h3 style="margin:.1rem 0 0;font-weight:600">New ' + esc(cfg.label.toLowerCase()) + '</h3></div>';
  h += '<span class="dna-del" onclick="_dnaDrawerClose()" style="font-size:1.5rem" title="Close (Esc)">\u00d7</span></div>';
  h += '<div class="dna-drawer-bd">';
  h += '<div class="dna-seg">';
  _DNA_TAB_ORDER.forEach(function(t) {
    h += '<span class="' + (t === d.tab ? 'on' : '') + '" onclick="_dnaDrawerSetType(\x27' + t + '\x27)">' + esc(_DNA_TYPES[t].label) + '</span>';
  });
  h += '</div>';
  _DNA_ADD_FIELDS[d.tab].forEach(function(row) {
    h += '<div style="display:flex;gap:.5rem">' + row.map(_dnaDwField).join('') + '</div>';
  });
  h += '<div><label class="dna-lbl" for="dna-dw-file">.gb file (optional)</label><input type="file" id="dna-dw-file" accept=".gb,.gbk,.gen,.genbank" style="font-size:.8rem"></div>';
  var pre = _dna.lastBox;
  var lb = null; _dna.boxes.forEach(function(b) { if (b.id === pre) lb = b; });
  h += '<div class="dna-dw-sec">' + _dnaBoxPickerHTML('dna-dw-box', 'dna-dw-qty', (lb && _dnaBoxFree(lb)) ? pre : '') + '</div>';
  h += _dnaProjectDatalist();
  h += '</div>';
  h += '<div class="dna-drawer-ft"><button class="btn" id="dna-dw-submit" style="background:#5b7a5e;color:#fff;border-color:#5b7a5e" onclick="_dnaDrawerSubmit()">Add ' + esc(cfg.label.toLowerCase()) + '</button>';
  h += '<button class="btn" onclick="_dnaDrawerClose()">Cancel</button><span class="muted" style="margin-left:auto;font-size:.72rem">Enter \u21b5 to add</span></div>';
  return h;
}

function _dnaDrawerSetType(t) {
  var d = _dna.drawer;
  if (!d || d.mode !== 'add' || !_DNA_TYPES[t] || t === d.tab) return;
  var keep = {};   // carry over anything already typed into fields the new type shares
  document.querySelectorAll('#dna-drawer [id^="dna-dw-"]').forEach(function(el) { keep[el.id] = el.value; });
  d.tab = t;
  _dnaDrawerRender(false);
  Object.keys(keep).forEach(function(id) {
    var el = document.getElementById(id);
    if (el && keep[id] && (el.tagName !== 'INPUT' || el.type !== 'file') && el.tagName !== 'SELECT') el.value = keep[id];
  });
  var n = document.getElementById('dna-dw-name'); if (n) n.focus();
}

async function _dnaDrawerSubmit() {
  var d = _dna.drawer;
  if (!d || d.mode !== 'add' || d.busy) return;
  var cfg = _DNA_TYPES[d.tab], body = {};
  _DNA_ADD_FIELDS[d.tab].forEach(function(row) {
    row.forEach(function(f) { var el = document.getElementById('dna-dw-' + f.k); body[f.k] = el ? el.value.trim() : ''; });
  });
  if (!body.name) { toast('Name is required.'); var n = document.getElementById('dna-dw-name'); if (n) n.focus(); return; }
  var boxSel = document.getElementById('dna-dw-box');
  var boxId = boxSel && boxSel.value ? parseInt(boxSel.value, 10) : null;
  var qty = Math.max(1, parseInt((document.getElementById('dna-dw-qty') || {}).value, 10) || 1);
  var btn = document.getElementById('dna-dw-submit');
  d.busy = true; if (btn) btn.disabled = true;
  var item;
  try { item = await api('POST', '/api/' + cfg.endpoint, body); }
  catch (e) { d.busy = false; if (btn) btn.disabled = false; toast('Error: ' + e.message); return; }
  var notes = [];
  var fileInput = document.getElementById('dna-dw-file');
  if (fileInput && fileInput.files && fileInput.files.length && item && item.id) await _dnaUploadGbForNew(cfg.endpoint, item.id, fileInput);
  if (boxId && item && item.id) {
    try {
      var r = await api('POST', '/api/boxes/' + boxId + '/assign-next', { item_type: cfg.boxType, item_id: item.id, qty: qty });
      notes.push('stored in ' + r.box_name + ' ' + r.cells.join(', '));
      _dna.lastBox = boxId;
    } catch (e) { notes.push('NOT stored in a box: ' + e.message); }
  }
  toast(cfg.label + ' added' + (notes.length ? ' \u2014 ' + notes.join('; ') : '') + '.');
  _dna.drawer = null;
  _dna.tab = d.tab;
  await _dnaRefresh();
  _dnaFlashRow(body.name);
}

function _dnaFlashRow(name) {
  var want = String(name || '').trim().toLowerCase(), hit = null;
  var rows = document.querySelectorAll('#dna-table-area tbody tr');
  for (var i = 0; i < rows.length && !hit; i++) {
    var cells = rows[i].querySelectorAll('td');
    for (var j = 0; j < cells.length; j++) { if (cells[j].textContent.trim().toLowerCase() === want) { hit = rows[i]; break; } }
  }
  if (!hit) return;
  if (hit.scrollIntoView) hit.scrollIntoView({ behavior: 'smooth', block: 'center' });
  hit.style.transition = 'background-color 1.2s';
  var orig = hit.style.backgroundColor;
  hit.style.backgroundColor = '#fff4d6';
  setTimeout(function() { hit.style.backgroundColor = orig; }, 1800);
}

/* ── detail view ─────────────────────────────────────────────────────────── */
function _dnaDrawerItem() {
  var d = _dna.drawer, found = null;
  (_dna[d.tab] || []).forEach(function(x) { if (x.id === d.id) found = x; });
  return found;
}

function _dnaDrawerViewInner() {
  var d = _dna.drawer, cfg = _DNA_TYPES[d.tab], item = _dnaDrawerItem();
  if (!item) return '';
  var h = '<div class="dna-drawer-hd"><div><div class="dna-lbl" style="margin:0">' + esc(cfg.label) + (item.private ? ' \u00b7 archived' : '') + '</div>';
  h += '<h3 style="margin:.1rem 0 0;font-weight:600;word-break:break-word">' + esc(item.name || '') + '</h3></div>';
  h += '<span class="dna-del" onclick="_dnaDrawerClose()" style="font-size:1.5rem" title="Close (Esc)">\u00d7</span></div>';
  h += '<div class="dna-drawer-bd">';

  var kv = '';
  _DNA_VIEW_FIELDS[d.tab].forEach(function(f) {
    var v = item[f[1]];
    if (v === undefined || v === null || String(v).trim() === '') return;
    var shown = esc(String(v));
    if (f[1] === 'created') shown = esc(String(v).slice(0, 10));
    else if (f[1] === 'source_url' && /^https?:\/\//i.test(String(v))) shown = '<a href="' + esc(String(v)) + '" target="_blank" rel="noopener">' + esc(String(v)) + '</a>';
    else if (f[1] === 'length') shown = esc(String(v)) + ' bp';
    kv += '<dt>' + esc(f[0]) + '</dt><dd>' + shown + '</dd>';
  });
  if (kv) h += '<dl class="dna-kv">' + kv + '</dl>';

  var seq = String(item.sequence || '').replace(/\s+/g, '');
  if (seq) {
    var meta = seq.length + ' ' + cfg.unit + ' \u00b7 GC ' + _dnaCalcGC(seq) + '%';
    if (item.tm) meta += ' \u00b7 Tm ' + Number(item.tm).toFixed(1) + '\u00b0C';
    h += '<div class="dna-dw-sec"><div style="display:flex;justify-content:space-between;align-items:baseline"><label class="dna-lbl" style="margin:0">Sequence</label>';
    h += '<span class="muted" style="font-size:.74rem">' + esc(meta) + ' \u00b7 <a href="javascript:void(0)" onclick="_dnaCopySeq()">copy</a></span></div>';
    h += '<div class="dna-seqbox">' + esc(seq) + '</div></div>';
  }

  h += '<div class="dna-dw-sec"><label class="dna-lbl">Stock</label><div style="display:flex;gap:1.1rem;flex-wrap:wrap;font-size:.82rem">';
  cfg.stock.forEach(function(f) {
    h += '<span>' + esc(_dnaStockLabels[f] || f) + ' ' + _dnaStockDot(cfg.endpoint, item.id, f, item[f] || '') + '</span>';
  });
  h += '</div></div>';

  var pos = _dnaFindAllBoxPositions(cfg.boxType, item.id);
  h += '<div class="dna-dw-sec"><label class="dna-lbl">Storage</label>';
  if (pos.length) {
    h += '<div style="font-size:.84rem;margin-bottom:.5rem">' + pos.map(function(p) { return esc(p.box_name) + ' \u00b7 <b>' + esc(p.cell) + '</b>'; }).join('<br>') + '</div>';
  } else {
    h += '<div class="muted" style="font-size:.82rem;margin-bottom:.5rem">Not in any box slot yet.</div>';
  }
  h += _dnaBoxPickerHTML('dna-dv-box', 'dna-dv-qty', _dna.lastBox);
  if (_dna.boxes.length) h += '<button class="btn btn-sm" style="margin-top:.4rem" onclick="_dnaDrawerStore()">Store</button>';
  h += '</div>';

  h += '<div class="dna-dw-sec" style="display:flex;gap:1rem;align-items:center;flex-wrap:wrap"><span><span class="dna-lbl" style="display:inline;margin-right:.3rem">.gb</span>' + _dnaGbCell(cfg.gbType, item, cfg.gbPrefix) + '</span>' + _dnaCrossLinks(cfg.boxType, item) + '</div>';
  h += '</div>';
  h += '<div class="dna-drawer-ft"><button class="btn" onclick="' + cfg.editFn + '(' + item.id + ')">Edit</button>';
  h += '<button class="btn" onclick="_dnaDeleteItem(\x27' + cfg.endpoint + '\x27,' + item.id + ')" style="color:#c0392b">Delete</button>';
  h += '<button class="btn" style="margin-left:auto" onclick="_dnaDrawerClose()">Close</button></div>';
  return h;
}

function _dnaCopySeq() {
  var d = _dna.drawer, item = d && _dnaDrawerItem();
  if (!item) return;
  var seq = String(item.sequence || '').replace(/\s+/g, '');
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(seq).then(function() { toast('Sequence copied.'); });
  else toast('Copy not available in this browser.', true);
}

async function _dnaDrawerStore() {
  var d = _dna.drawer, item = d && d.mode === 'view' ? _dnaDrawerItem() : null;
  if (!item) return;
  var cfg = _DNA_TYPES[d.tab];
  var sel = document.getElementById('dna-dv-box');
  var boxId = sel && sel.value ? parseInt(sel.value, 10) : null;
  if (!boxId) { toast('Pick a box first.'); return; }
  var qty = Math.max(1, parseInt((document.getElementById('dna-dv-qty') || {}).value, 10) || 1);
  try {
    var r = await api('POST', '/api/boxes/' + boxId + '/assign-next', { item_type: cfg.boxType, item_id: item.id, qty: qty });
    _dna.lastBox = boxId;
    toast('Stored in ' + r.box_name + ' ' + r.cells.join(', ') + '.');
    await _dnaRefresh();
  } catch (e) { toast('Error: ' + e.message); }
}

/* Escape closes the drawer (unless a modal is open - the modal's own Esc handler wins);
   Enter in a single-line field submits the add form. Capture phase so we see the
   overlay's state before its own handler hides it. */
document.addEventListener('keydown', function(e) {
  if (!_dna.drawer) return;
  var ov = document.getElementById('dna-import-overlay');
  var modalOpen = ov && ov.style.display !== 'none';
  if (e.key === 'Escape') { if (!modalOpen) _dnaDrawerClose(); return; }
  if (e.key === 'Enter' && _dna.drawer.mode === 'add' && !modalOpen && e.target && e.target.closest && e.target.closest('#dna-drawer') &&
      e.target.tagName === 'INPUT' && e.target.type !== 'file') { e.preventDefault(); _dnaDrawerSubmit(); }
}, true);

// ══════════════════════════════════════════════════════════════════════════════
//  QUICK FILTER CHIPS (under the search bar)
// ══════════════════════════════════════════════════════════════════════════════

var _DNA_CHIPS = [
  { key: 'noBox',   label: 'No box' },
  { key: 'noGb',    label: 'No .gb', skip: 'primers' },
  { key: 'low',     label: 'Low / out' },
  { key: 'onOrder', label: 'Not made / on order' }
];

/* ids of this tab's items that sit in a Box View slot (computed once per render) */
function _dnaBoxedIds(tab) {
  var type = _DNA_TYPES[tab].boxType, ids = {};
  _dna.boxes.forEach(function(b) {
    var lay = b.layout || {};
    Object.keys(lay).forEach(function(k) { if (lay[k] && lay[k].type === type) ids[lay[k].id] = true; });
  });
  return ids;
}

function _dnaChipTest(tab, key, item, boxed) {
  var cfg = _DNA_TYPES[tab];
  if (key === 'noBox') return !boxed[item.id] && !String(item[cfg.boxText] || '').trim();
  if (key === 'noGb') return !item.gb_file;
  var states = cfg.stock.map(function(f) { return item[f] || ''; });
  if (key === 'low') return states.some(function(x) { return x === 'amber' || x === 'red'; });
  if (key === 'onOrder') return states.some(function(x) { return x === 'blue'; });
  return true;
}

function _dnaApplyChips(tab, items) {
  var on = _dna.chips[tab] || {};
  var keys = Object.keys(on).filter(function(k) { return on[k]; });
  if (!keys.length) return items;
  var boxed = _dnaBoxedIds(tab);
  return items.filter(function(it) { return keys.every(function(k) { return _dnaChipTest(tab, k, it, boxed); }); });
}

function _dnaChipsRow(tab) {
  if (!_DNA_TYPES[tab]) return '';
  var on = _dna.chips[tab] || {}, all = _dna[tab] || [], boxed = _dnaBoxedIds(tab), any = false;
  var h = '<div class="dna-chips">';
  _DNA_CHIPS.forEach(function(c) {
    if (c.skip === tab) return;
    var n = all.filter(function(it) { return _dnaChipTest(tab, c.key, it, boxed); }).length;
    var isOn = !!on[c.key]; if (isOn) any = true;
    h += '<span class="dna-chip' + (isOn ? ' on' : '') + '" onclick="_dnaToggleChip(\x27' + tab + '\x27,\x27' + c.key + '\x27)">' + esc(c.label) + '<small>' + n + '</small></span>';
  });
  if (any) h += '<span class="dna-chip" onclick="_dnaClearChips(\x27' + tab + '\x27)">\u00d7 Clear</span>';
  return h + '</div>';
}

function _dnaToggleChip(tab, key) {
  if (!_dna.chips[tab]) _dna.chips[tab] = {};
  _dna.chips[tab][key] = !_dna.chips[tab][key];
  _dnaRenderTable();
}
function _dnaClearChips(tab) { _dna.chips[tab] = {}; _dnaRenderTable(); }

// ══════════════════════════════════════════════════════════════════════════════
//  STYLES
// ══════════════════════════════════════════════════════════════════════════════

function _dnaStyles() {
  return '<style>' +
    '.dna-manager { }' +
    '.dna-tabs { display:flex; gap:0; margin-bottom:0; border-bottom:1px solid #d5cec0; flex-wrap:wrap; }' +
    '.dna-tab { padding:.55rem 1rem; cursor:pointer; font-size:.88rem; color:#8a7f72; border-bottom:2px solid transparent; transition:all .15s; white-space:nowrap; }' +
    '.dna-tab:hover { color:#5a5148; }' +
    '.dna-tab.active { color:#4a4139; border-bottom-color:#8a7f72; font-weight:600; }' +
    '.dna-tab small { font-weight:400; }' +
    '.dna-section-hdr { font-size:.72rem; letter-spacing:.12em; color:#8a7f72; text-transform:uppercase; padding:.6rem 0 .5rem; margin-top:.8rem; border-bottom:1px solid #d5cec0; margin-bottom:.6rem; }' +
    '.dna-table-wrap { overflow-x:auto; margin-bottom:.5rem; }' +
    '.dna-table { width:100%; border-collapse:collapse; font-size:.86rem; }' +
    '.dna-table th { text-align:left; padding:.45rem .5rem; color:#8a7f72; font-weight:500; font-size:.76rem; letter-spacing:.05em; text-transform:uppercase; border-bottom:1px solid #d5cec0; }' +
    '.dna-table td { padding:.45rem .5rem; border-bottom:1px solid #e8e2d8; color:#4a4139; }' +
    '.dna-table tr:hover td { background:#f5f1eb; }' +
    '.dna-cell-name { font-weight:600; white-space:nowrap; }' +
    '.dna-editable { cursor:pointer; border-bottom:1px dashed #d5cec0; }' +
    '.dna-editable:hover { color:#5b7a5e; border-bottom-color:#5b7a5e; }' +
    '.dna-edit-form { display:flex; flex-direction:column; gap:.6rem; margin-top:1rem; }' +
    '.dna-edit-label { display:flex; flex-direction:column; font-size:.82rem; color:#8a7f72; gap:.2rem; flex:1; min-width:120px; }' +
    '.dna-cell-seq code { font-family:"SF Mono",Monaco,Consolas,monospace; font-size:.82rem; color:#6b614f; background:#f0ebe3; padding:.1rem .3rem; border-radius:3px; }' +
    '.dna-empty { color:#a89e90; padding:2rem 1rem; text-align:center; font-style:italic; }' +
    '.dna-add-row { display:flex; gap:.4rem; align-items:center; margin-top:.6rem; padding-top:.6rem; border-top:1px solid #e8e2d8; }' +
    '.dna-input { padding:.35rem .5rem; border:1px solid #d5cec0; border-radius:4px; font-size:.85rem; background:#faf8f4; color:#4a4139; }' +
    '.dna-input:focus { outline:none; border-color:#8a7f72; }' +
    '.dna-del { cursor:pointer; color:#b09e8e; font-size:1.1rem; line-height:1; }' +
    '.dna-del:hover { color:#c0392b; }' +
    '.dna-arch { cursor:pointer; color:#b09e8e; font-size:1rem; line-height:1; margin-right:6px; }' +
    '.dna-arch:hover { color:#4a6fa5; }' +
    '.dna-arch-on { color:#4a6fa5; }' +
    '.dna-arch-on:hover { color:#8a7f72; }' +
    '.dna-setting-label { display:flex; flex-direction:column; font-size:.82rem; color:#8a7f72; gap:.2rem; }' +

    /* project badge */
    '.dna-project-badge { display:inline-block; font-size:.74rem; padding:.12rem .4rem; background:#e8e2d8; color:#5a5148; border-radius:3px; font-weight:500; white-space:nowrap; }' +
    '.dna-sub-sep { color:#b09e8e; margin:0 .1rem; }' +

    /* active toggle button */
    '.dna-btn-active { background:#5b7a5e !important; color:#fff !important; border-color:#5b7a5e !important; }' +

    /* group rows */
    '.dna-group-row td { background:#f0ebe3; padding:.4rem .6rem; border-bottom:1px solid #d5cec0; }' +
    '.dna-group-label { font-size:.78rem; font-weight:600; color:#5a5148; letter-spacing:.04em; }' +

    /* move section */
    '.dna-move-section { margin-top:.8rem; padding-top:.8rem; border-top:1px solid #e8e2d8; display:flex; align-items:center; gap:.4rem; flex-wrap:wrap; }' +
    '.dna-move-btn { font-size:.76rem !important; padding:.2rem .5rem !important; }' +

    /* type badge for kit parts */
    '.dna-type-badge { display:inline-block; font-size:.74rem; padding:.12rem .4rem; background:#ede8f5; color:#6b5a8e; border-radius:3px; font-weight:500; white-space:nowrap; }' +

    /* filter chips */
    '.dna-chip { display:inline-block; font-size:.76rem; padding:.2rem .5rem; background:#f0ebe3; color:#6b614f; border:1px solid #d5cec0; border-radius:12px; cursor:pointer; transition:all .15s; }' +
    '.dna-chip:hover { background:#e8e2d8; }' +
    '.dna-chip.active { background:#5b7a5e; color:#fff; border-color:#5b7a5e; }' +
    '.dna-chip-type { background:#ede8f5; border-color:#d4cee8; color:#6b5a8e; }' +
    '.dna-chip-type.active { background:#7b6a9e; border-color:#7b6a9e; color:#fff; }' +
    '.dna-chip-clear { background:transparent; border-color:#c0392b; color:#c0392b; font-size:.74rem; }' +
    '.dna-chip-clear:hover { background:#c0392b; color:#fff; }' +

    /* cross-link icons */
    '.dna-xlink { cursor:pointer; font-size:.95rem; margin-right:.2rem; opacity:.7; transition:opacity .15s; }' +
    '.dna-xlink:hover { opacity:1; }' +

    /* external link */
    '.dna-ext-link { color:#5b7a5e; text-decoration:none; font-size:.8rem; }' +
    '.dna-ext-link:hover { text-decoration:underline; }' +

    /* back link */
    '.dna-back-link { cursor:pointer; color:#5b7a5e; font-size:.88rem; }' +
    '.dna-back-link:hover { text-decoration:underline; }' +

    /* search bar */
    '.dna-search-bar { display:flex; align-items:center; justify-content:space-between; gap:.8rem; margin-bottom:.5rem; }' +

    /* bulk action bar */
    '.dna-bulk-bar { display:flex; align-items:center; gap:.5rem; padding:.5rem .7rem; margin-bottom:.5rem; background:#fef3e2; border:1px solid #f0d9a8; border-radius:4px; font-size:.8rem; color:#6b5a2e; flex-wrap:wrap; }' +
    '.dna-bulk-count { font-weight:600; white-space:nowrap; }' +
    '.dna-bulk-group { display:flex; align-items:center; gap:.2rem; }' +
    '.dna-bulk-select { font-size:.76rem !important; padding:.2rem .3rem !important; max-width:140px; }' +
    '.dna-bulk-apply { font-size:.72rem !important; padding:.18rem .4rem !important; background:#6b5a2e; color:#fff; border-color:#6b5a2e; }' +
    '.dna-bulk-apply:hover { background:#5a4a1e; }' +
    '.dna-search-count { font-size:.8rem; color:#8a7f72; white-space:nowrap; }' +
    '.dna-search-input-wrap { position:relative; }' +
    '.dna-search-input { width:14rem; padding-right:1.6rem !important; }' +
    '.dna-search-clear { position:absolute; right:.4rem; top:50%; transform:translateY(-50%); cursor:pointer; color:#b09e8e; font-size:1rem; line-height:1; }' +
    '.dna-search-clear:hover { color:#c0392b; }' +

    /* sortable headers */
    '.dna-th-sort { cursor:pointer; user-select:none; white-space:nowrap; }' +
    '.dna-th-sort:hover { color:#4a4139; }' +
    '.dna-sort-arrow { font-size:.65rem; vertical-align:middle; margin-left:.15rem; }' +
    '.dna-sort-neutral { color:#ccc5b8; }' +

    /* resistance badges */
    '.dna-resist-badge { display:inline-block; font-size:.75rem; padding:.15rem .45rem; background:#e8f0e8; color:#3d5a3f; border:1px solid #b8cfb8; border-radius:3px; font-weight:500; letter-spacing:.02em; white-space:nowrap; }' +

    /* .gb */
    '.dna-gb-link { color:#5b7a5e; font-size:.82rem; text-decoration:none; white-space:nowrap; }' +
    '.dna-gb-link:hover { text-decoration:underline; }' +
    '.dna-gb-upload { cursor:pointer; color:#b09e8e; font-size:.95rem; }' +
    '.dna-gb-upload:hover { color:#5b7a5e; }' +
    '.dna-gb-upload-label { cursor:pointer; }' +
    '.dna-gb-upload-btn { display:inline-block; padding:.3rem .6rem; border:1px dashed #b8cfb8; border-radius:4px; font-size:.82rem; color:#5b7a5e; transition:all .15s; }' +
    '.dna-gb-upload-btn:hover { background:#eef4ee; border-style:solid; }' +

    /* sequence editor */
    '.dna-seq-textarea { width:100%; min-height:80px; font-family:"SF Mono",Monaco,Consolas,monospace; font-size:.88rem; padding:.5rem; border:1px solid #d5cec0; border-radius:4px; background:#faf8f4; color:#4a4139; resize:vertical; letter-spacing:.05em; line-height:1.5; }' +
    '.dna-seq-textarea:focus { outline:none; border-color:#8a7f72; }' +

    /* side drawer, chips, detail view */
    '.dna-drawer { position:fixed; top:0; right:0; bottom:0; width:min(430px,94vw); background:#faf8f4; border-left:1px solid #d5cec0; box-shadow:-8px 0 28px rgba(60,52,42,.16); z-index:900; display:none; flex-direction:column; }' +
    '.dna-drawer.open { display:flex; animation:dna-drawer-in .16s ease-out; }' +
    '@keyframes dna-drawer-in { from { transform:translateX(24px); opacity:.4; } to { transform:none; opacity:1; } }' +
    '.dna-drawer-hd { display:flex; align-items:center; justify-content:space-between; padding:.9rem 1.1rem .6rem; border-bottom:1px solid #e8e2d8; }' +
    '.dna-drawer-bd { flex:1; overflow-y:auto; padding:.9rem 1.1rem; display:flex; flex-direction:column; gap:.7rem; }' +
    '.dna-drawer-ft { padding:.7rem 1.1rem; border-top:1px solid #e8e2d8; display:flex; gap:.5rem; align-items:center; }' +
    '.dna-seg { display:flex; border:1px solid #d5cec0; border-radius:6px; overflow:hidden; }' +
    '.dna-seg span { flex:1; text-align:center; padding:.32rem .15rem; font-size:.74rem; cursor:pointer; background:#faf8f4; color:#4a4139; border-right:1px solid #e8e2d8; white-space:nowrap; }' +
    '.dna-seg span:last-child { border-right:none; }' +
    '.dna-seg span.on { background:#5b7a5e; color:#fff; }' +
    '.dna-lbl { display:block; font-size:.66rem; letter-spacing:.1em; text-transform:uppercase; color:#8a7f72; font-weight:600; margin-bottom:.2rem; }' +
    '.dna-chips { display:flex; gap:.4rem; flex-wrap:wrap; margin:.5rem 0 .2rem; }' +
    '.dna-chip { font-size:.74rem; padding:.18rem .65rem; border:1px solid #d5cec0; border-radius:999px; background:#faf8f4; color:#4a4139; cursor:pointer; user-select:none; }' +
    '.dna-chip:hover { border-color:#8a7f72; }' +
    '.dna-chip.on { background:#5b7a5e; border-color:#5b7a5e; color:#fff; }' +
    '.dna-chip small { opacity:.65; margin-left:.35rem; }' +
    '.dna-info { cursor:pointer; color:#8a7f72; margin-right:.45rem; }' +
    '.dna-info:hover { color:#5b7a5e; }' +
    '.dna-kv { display:grid; grid-template-columns:7.5rem 1fr; gap:.3rem .7rem; font-size:.84rem; margin:0; }' +
    '.dna-kv dt { color:#8a7f72; }' +
    '.dna-kv dd { margin:0; color:#4a4139; word-break:break-word; }' +
    '.dna-seqbox { font-family:ui-monospace,Menlo,Consolas,monospace; font-size:.74rem; line-height:1.5; background:#fff; border:1px solid #e8e2d8; border-radius:5px; padding:.5rem .6rem; word-break:break-all; max-height:9rem; overflow-y:auto; }' +
    '.dna-dw-sec { border-top:1px solid #e8e2d8; padding-top:.7rem; }' +

    /* overlay + modal */
    '#dna-import-overlay { position:fixed; top:0; left:0; right:0; bottom:0; background:rgba(60,52,42,.35); display:flex; align-items:center; justify-content:center; z-index:999; }' +
    '.dna-modal { background:#faf8f4; border:1px solid #d5cec0; border-radius:8px; padding:1.5rem 2rem; max-width:720px; width:90vw; max-height:85vh; overflow-y:auto; box-shadow:0 8px 30px rgba(60,52,42,.18); }' +
    '.dna-col-grid { display:flex; flex-wrap:wrap; gap:.8rem; margin-bottom:.5rem; }' +
    '.dna-col-grid label { display:flex; flex-direction:column; font-size:.82rem; color:#8a7f72; gap:.2rem; }' +
    '.dna-col-grid select { padding:.3rem .4rem; border:1px solid #d5cec0; border-radius:4px; font-size:.85rem; background:#fff; color:#4a4139; }' +

    /* auto-link */
    'a.dna-link { color:#5b7a5e; text-decoration:none; border-bottom:1px dashed #5b7a5e; cursor:pointer; font-weight:500; }' +
    'a.dna-link:hover { color:#3d5a3f; border-bottom-style:solid; }' +

    /* popover */
    '.dna-popover { position:absolute; z-index:1000; background:#faf8f4; border:1px solid #d5cec0; border-radius:8px; box-shadow:0 6px 24px rgba(60,52,42,.18); width:280px; font-size:.88rem; }' +
    '.dna-pop-header { display:flex; justify-content:space-between; align-items:center; padding:.7rem 1rem; border-bottom:1px solid #e8e2d8; }' +
    '.dna-pop-body { padding:.7rem 1rem; }' +
    '.dna-pop-type { font-size:.7rem; letter-spacing:.1em; text-transform:uppercase; color:#8a7f72; margin-bottom:.4rem; }' +
    '.dna-pop-row { margin-bottom:.35rem; color:#4a4139; }' +
    '.dna-pop-label { color:#8a7f72; font-size:.78rem; margin-right:.4rem; }' +
    '.dna-pop-seq { font-family:"SF Mono",Monaco,Consolas,monospace; font-size:.78rem; color:#6b614f; background:#f0ebe3; padding:.1rem .3rem; border-radius:3px; word-break:break-all; }' +
    '.dna-pop-footer { padding:.5rem 1rem; border-top:1px solid #e8e2d8; }' +
    '.dna-pop-footer a { color:#5b7a5e; text-decoration:none; font-size:.82rem; }' +
    '.dna-pop-footer a:hover { text-decoration:underline; }' +

    /* box grid */
    '.dna-box-grid-wrap { overflow-x:auto; }' +
    '.dna-box-grid { border-collapse:collapse; }' +
    '.dna-box-grid th { font-size:.72rem; color:#8a7f72; padding:.2rem .1rem; text-align:center; min-width:3.2rem; }' +
    '.dna-box-row-label { font-size:.72rem; color:#8a7f72; font-weight:600; padding:.2rem .4rem; text-align:center; }' +
    '.dna-box-cell { width:3.2rem; height:2.6rem; text-align:center; vertical-align:middle; border:1px solid #e8e2d8; cursor:pointer; transition:background .15s; font-size:.7rem; }' +
    '.dna-box-cell.empty { background:#f8f6f2; }' +
    '.dna-box-cell.empty:hover { background:#ede8df; }' +
    '.dna-box-cell.occupied:hover { filter:brightness(.95); }' +
    '.dna-box-cell-name { font-weight:600; font-size:.68rem; line-height:1.1; word-break:break-all; }' +
    '.dna-box-primer { background:#d6eaf8; color:#2e6da0; }' +
    '.dna-box-plasmid { background:#d5f5d5; color:#2d6a30; }' +
    '.dna-box-gblock { background:#fde8c8; color:#8a6a2e; }' +
    '.dna-box-kit_part { background:#e8ddf5; color:#5a3d8a; }' +
    '.dna-box-part { background:#f5e0d0; color:#8a5a3d; }' +
    '.dna-box-mixed { background:#e8e2d8; color:#5a5148; }' +

    /* box assign list */
    '.dna-box-assign-item { padding:.4rem .6rem; cursor:pointer; border-bottom:1px solid #e8e2d8; transition:background .1s; }' +
    '.dna-box-assign-item:hover { background:#f5f1eb; }' +

    /* box position badges in tables */
    '.dna-box-pos-badge { display:inline-block; font-size:.68rem; padding:.1rem .3rem; background:#e8e2d8; color:#5a5148; border-radius:2px; margin-right:.2rem; font-family:"SF Mono",Monaco,Consolas,monospace; }' +

    /* stock status dots */
    '.dna-stock-dot { cursor:pointer; font-size:1rem; margin-right:.15rem; transition:transform .1s; display:inline-block; line-height:1; }' +
    '.dna-stock-dot:hover { transform:scale(1.3); }' +
    '.dna-stock-edit-label { display:flex; flex-direction:column; font-size:.78rem; color:#8a7f72; gap:.15rem; }' +
  '</style>';
}

// ══════════════════════════════════════════════════════════════════════════════
//  INIT — deferred to avoid calling api() before core.js loads
// ══════════════════════════════════════════════════════════════════════════════

function _dnaInitLinking() {
  if (typeof api !== 'function') return;
  Promise.all([
    api('GET', '/api/dna/settings').catch(function() { return {}; }),
    api('GET', '/api/primers').catch(function() { return {items:[]}; }),
    api('GET', '/api/plasmids').catch(function() { return {items:[]}; }),
    api('GET', '/api/gblocks').catch(function() { return {items:[]}; }),
    api('GET', '/api/kit-parts').catch(function() { return {items:[]}; }),
    api('GET', '/api/parts').catch(function() { return {items:[]}; })
  ]).then(function(results) {
    _dna.settings = results[0] || {};
    _dna.primers = (results[1] && results[1].items) || [];
    _dna.plasmids = (results[2] && results[2].items) || [];
    _dna.gblocks = (results[3] && results[3].items) || [];
    _dna.kitParts = (results[4] && results[4].items) || [];
    _dna.parts = (results[5] && results[5].items) || [];
    _dnaBuildRegex();
    _dnaStartObserver();
    _dnaHookSetView();
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', _dnaInitLinking);
} else {
  setTimeout(_dnaInitLinking, 0);
}

// Register with core
registerView('import_data', renderDnaManager, {wide:true});


/* BEGIN (resistance-review) */
/* ── Review resistance calls (resistance-review) ─────────────────────────────────────────────────────────────────────
   Next to "Rescan .gb files for resistance": shows, per plasmid, the current resistance label against what the (fixed)
   detector finds in its .gb file and WHICH FEATURE it came from, so you can apply only the changes you agree with.
   GET /api/plasmids/resistance-preview, POST /api/plasmids/resistance-apply. */
(function () {
  function E(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function injectStyles() {
    if (document.getElementById('rr-styles')) return;
    var st = document.createElement('style'); st.id = 'rr-styles';
    st.textContent = '.rr-ov{position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(40,34,28,.45);z-index:5000;display:flex;align-items:center;justify-content:center;padding:12px}' +
      '.rr-box{background:#faf8f4;border:1px solid #d5cec0;border-radius:10px;width:min(720px,100%);max-height:92vh;overflow:auto;padding:16px 18px;box-sizing:border-box;color:#4a4139}' +
      '.rr-row{display:flex;gap:.7rem;align-items:flex-start;padding:.55rem 0;border-top:1px solid #ece6db}.rr-row input{width:18px;height:18px;margin:.15rem 0 0;flex:0 0 auto}' +
      '.rr-pill{display:inline-block;font-size:.72rem;padding:.05rem .45rem;border-radius:999px;margin:0 .25rem .15rem 0}.rr-del{background:#f6dcd8;color:#8a2a1c;text-decoration:line-through}.rr-add{background:#dcebdd;color:#235a2c}.rr-keep{background:#ece6db;color:#6b6054}' +
      '.rr-why{font-size:.72rem;color:#8a7f72;margin-top:.1rem;overflow-wrap:anywhere}.rr-act{display:flex;gap:.5rem;flex-wrap:wrap;margin-top:.8rem;position:sticky;bottom:-1px;background:#faf8f4;padding:.6rem 0 .1rem;border-top:1px solid #e5dfd4}' +
      '@media (max-width:640px){.rr-ov{padding:0}.rr-box{width:100%;height:100%;max-height:100%;border-radius:0;border:0;padding:14px}.rr-act .btn{min-height:40px}}';
    document.head.appendChild(st);
  }
  function close() { var o = document.getElementById('rr-ov'); if (o) o.remove(); document.removeEventListener('keydown', onKey); }
  function onKey(e) { if (e.key === 'Escape') close(); }
  async function open() {
    injectStyles(); close();
    var ov = document.createElement('div'); ov.id = 'rr-ov'; ov.className = 'rr-ov'; ov.innerHTML = '<div class="rr-box"><div style="font-size:.9rem;color:#8a7f72">Reading the .gb files\u2026</div></div>';
    document.body.appendChild(ov); document.addEventListener('keydown', onKey);
    ov.addEventListener('click', function (ev) { if (ev.target === ov) close(); });
    var d; try { d = await api('GET', '/api/plasmids/resistance-preview'); } catch (e) { ov.firstChild.innerHTML = '<div style="color:#c0392b">Could not read the plasmids: ' + E(e.message || e) + '</div><div class="rr-act"><button class="btn btn-sm" data-rr="close">Close</button></div>'; ov.onclick = function (ev) { if (ev.target.getAttribute && ev.target.getAttribute('data-rr') === 'close') close(); }; return; }
    var box = ov.firstChild, ch = d.changes || [];
    var h = '<div style="display:flex;justify-content:space-between;align-items:center;gap:.6rem"><div style="font-size:1.1rem;font-weight:600">Review resistance calls</div><button class="btn btn-sm" data-rr="close" aria-label="Close">\u00d7</button></div>' +
      '<div style="font-size:.78rem;color:#8a7f72;margin:.35rem 0 .5rem;line-height:1.45">Compares each plasmid\u2019s resistance label with what its .gb file actually annotates (marker genes only: not primers, promoters, tags or DNA sequence). ' +
      d.checked + ' plasmid' + (d.checked === 1 ? '' : 's') + ' with a .gb file checked, ' + d.unchanged + ' already match.</div>';
    if (!ch.length) h += '<div style="padding:.8rem 0;font-size:.85rem">Nothing to change: every label already matches its .gb file.</div><div class="rr-act"><button class="btn btn-sm" data-rr="close">Close</button></div>';
    else {
      h += '<div style="font-size:.78rem;margin-bottom:.2rem">Tick the changes to apply (' + ch.length + ' plasmid' + (ch.length === 1 ? '' : 's') + '):</div><div id="rr-list">';
      ch.forEach(function (c) {
        var cur = (c.current || '').split(',').map(function (x) { return x.trim(); }).filter(Boolean), keep = cur.filter(function (x) { return c.removed.indexOf(x.toLowerCase()) < 0; }),
            gone = cur.filter(function (x) { return c.removed.indexOf(x.toLowerCase()) >= 0; }),
            came = (c.detected || '').split(',').map(function (x) { return x.trim(); }).filter(function (x) { return x && c.added.indexOf(x.toLowerCase()) >= 0; });   // show the names as written, not the lower-cased comparison keys
        var why = (c.evidence || []).map(function (e) { return E(e.antibiotic) + ' \u2190 ' + E(e.feature) + ' \u201c' + E(e.label || e.matched) + '\u201d ' + e.start + '..' + e.end; }).join(' \u00b7 ');
        h += '<label class="rr-row"><input type="checkbox" data-id="' + c.id + '" checked><span style="flex:1;min-width:0"><b>' + E(c.name) + '</b><br>' +
          keep.map(function (x) { return '<span class="rr-pill rr-keep">' + E(x) + '</span>'; }).join('') +
          gone.map(function (x) { return '<span class="rr-pill rr-del">' + E(x) + '</span>'; }).join('') + came.map(function (x) { return '<span class="rr-pill rr-add">+ ' + E(x) + '</span>'; }).join('') +
          (!cur.length ? '<span class="rr-pill rr-keep">(blank)</span>' : '') +
          '<div class="rr-why">' + (why ? 'found in: ' + why : 'no resistance gene is annotated in this .gb file' + (c.removed.length ? ' (a primer, a tag, or a typed-in value)' : '')) + '</div></span></label>';
      });
      h += '</div><div class="rr-act"><button class="btn btn-sm" data-rr="apply" style="background:#5b7a5e;color:#fff;border:none;font-weight:600">Apply selected</button><button class="btn btn-sm" data-rr="close">Close</button></div>';
    }
    box.innerHTML = h;
    var upd = function () { var n = box.querySelectorAll('#rr-list input:checked').length, b = box.querySelector('[data-rr=apply]'); if (b) { b.textContent = 'Apply selected (' + n + ')'; b.disabled = !n; } };
    upd(); box.addEventListener('change', upd);
    box.addEventListener('click', async function (ev) {
      var t = ev.target.closest && ev.target.closest('[data-rr]'); if (!t) return;
      if (t.getAttribute('data-rr') === 'close') { close(); return; }
      if (t.getAttribute('data-rr') === 'apply') {
        var ids = [].map.call(box.querySelectorAll('#rr-list input:checked'), function (i) { return parseInt(i.getAttribute('data-id'), 10); });
        t.disabled = true;
        try { var r = await api('POST', '/api/plasmids/resistance-apply', { ids: ids }); toast(r.updated + ' plasmid' + (r.updated === 1 ? '' : 's') + ' updated.'); close(); if (typeof _dnaRefresh === 'function') _dnaRefresh(); }
        catch (e) { toast('Error: ' + (e.message || e)); t.disabled = false; }
      }
    });
  }
  function addButton() {
    var b = document.querySelector('button[onclick="_dnaRescanResistance()"]');
    if (!b || document.getElementById('dna-rr-btn')) return;
    var nb = document.createElement('button'); nb.id = 'dna-rr-btn'; nb.className = 'btn btn-sm'; nb.textContent = '\uD83D\uDD0E Review resistance calls'; nb.title = 'See what a rescan would change, and apply only what you agree with';
    nb.style.cssText = 'font-size:.78rem;color:#8a7f72;margin-right:.4rem'; nb.onclick = open; b.parentNode.insertBefore(nb, b);
  }
  var pending = false;
  function schedule() { if (pending) return; pending = true; requestAnimationFrame(function () { pending = false; try { addButton(); } catch (e) { if (window.console) console.warn('resistance-review:', e && e.message ? e.message : e); } }); }
  function start() { var c = document.getElementById('content'); if (!c || !window.MutationObserver) return; new MutationObserver(schedule).observe(c, { childList: true, subtree: true }); schedule(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
/* END (resistance-review) */


/* BEGIN (pending-dna) */
/* ── DNA manager: the Pending tab (pending-dna) ───────────────────────────────────────────────────────────────────────────
   Pending = DNA you have designed but not ordered yet (for example everything except the critical primers, until those are tested).
   Parts arrive here from "Choose parts" in the Assembly Designer. They are grouped by the design they came from. Release moves them into
   the real Primers / gBlocks / Parts lists (a name that already exists is never overwritten); Copy gives a name<TAB>sequence list for
   ordering. Added to the tab bar by watching the page, so the original DNA manager code is untouched. */
(function () {
  var P = { items: null, loading: false, q: '', sel: {}, msg: '', last: '', editing: null, draft: null, info: null };
  var KIND = { primer: 'primer', gblock: 'gBlock', part: 'part' };
  function E(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function errText(e) { var m = (e && e.message) ? e.message : String(e); try { var j = JSON.parse(m); if (j && j.detail) return typeof j.detail === 'string' ? j.detail : JSON.stringify(j.detail); } catch (x) {} return m; }
  function toast2(m, bad) { if (typeof toast === 'function') toast(m, !!bad); }
  function when(s) { s = String(s || ''); return s.length >= 16 ? s.slice(5, 16).replace('-', '/') : s; }
  function styles() {
    if (document.getElementById('pn-styles')) return;
    var st = document.createElement('style'); st.id = 'pn-styles';
    st.textContent = '.pn-card{display:flex;gap:.4rem;align-items:center;flex-wrap:wrap;padding:.5rem .6rem;border:1px solid #e5dfd4;border-radius:6px;background:#fff;margin-bottom:.35rem}.pn-card input[type=text]{min-width:0;padding:.28rem .4rem;border:1px solid #d5cec0;border-radius:3px;font-size:.78rem;box-sizing:border-box}' +
      '.pn-seq{flex-basis:100%;font-family:ui-monospace,Menlo,Consolas,monospace;font-size:.7rem;color:#4a4139;overflow-wrap:anywhere;line-height:1.4}.pn-btn{padding:.25rem .6rem;font-size:.72rem;border-radius:4px;cursor:pointer;background:#fff;font-family:inherit}' +
      '.pn-grp{display:flex;align-items:center;gap:.5rem;flex-wrap:wrap;margin:.8rem 0 .35rem;padding:.4rem .6rem;border-radius:6px;background:#f1ece2}' +
      '.pn-edit{box-sizing:border-box;flex:1 1 100%;min-width:0;max-width:100%;margin-top:.3rem;padding:.55rem .65rem;background:#faf8f4;border:1px solid #e5dfd4;border-radius:5px}.pn-edit textarea{width:100%;box-sizing:border-box;font-family:ui-monospace,Menlo,Consolas,monospace;font-size:.76rem;padding:.4rem;border:1px solid #d5cec0;border-radius:3px;line-height:1.4}' +
      '.pn-lab{font-size:.66rem;letter-spacing:.08em;text-transform:uppercase;color:#8a7f72;font-weight:600;margin-bottom:.2rem}.pn-tools{display:flex;gap:.3rem;flex-wrap:wrap;margin:.3rem 0}.pn-info{font-size:.74rem;color:#4a4139;line-height:1.5;min-height:1.1rem}.pn-row{display:flex;gap:.5rem;flex-wrap:wrap;align-items:center;margin-top:.4rem}.pn-row label{font-size:.74rem;display:flex;align-items:center;gap:.3rem;flex:1 1 180px;min-width:0}.pn-row input[type=text]{flex:1;min-width:0;padding:.28rem .4rem;border:1px solid #d5cec0;border-radius:3px;font-size:.78rem}' +
      '@media (max-width:640px){.pn-btn{min-height:34px}.pn-card input[type=text],.pn-card select,.pn-edit input[type=text]{min-height:34px;font-size:16px}.pn-edit textarea{font-size:16px}}';
    document.head.appendChild(st);
  }
  async function load() {
    if (P.loading) return; P.loading = true;
    try { P.items = (await api('GET', '/api/pending')).items || []; P.msg = P.msg; } catch (e) { P.items = P.items || []; P.msg = errText(e); }
    P.loading = false; decorate(true);
  }
  function groups(items) {
    var g = {}, order = [];
    items.forEach(function (it) { var k = (it.source_title || '(no design)') + '|' + (it.source_mode || '') + '|' + (it.history_id || ''); if (!g[k]) { g[k] = { key: k, title: it.source_title || 'Not from a design', mode: it.source_mode || '', when: it.created, items: [] }; order.push(k); } g[k].items.push(it); });
    return order.map(function (k) { return g[k]; });
  }
  function selIds() { return Object.keys(P.sel).filter(function (k) { return P.sel[k]; }).map(Number); }
  function visible() { var q = P.q.toLowerCase(); return (P.items || []).filter(function (it) { return !q || (it.name + ' ' + it.source_title + ' ' + it.kind + ' ' + (it.notes || '')).toLowerCase().indexOf(q) >= 0; }); }
  function listHtml() {
    var vis = visible();
    if (P.items === null) return '<div style="padding:1rem;color:#8a7f72;">Loading\u2026</div>';
    if (!P.items.length) return '<div style="padding:1.2rem;color:#8a7f72;border:1px dashed #d5cec0;border-radius:6px;line-height:1.5;">Nothing pending. In the Cloning page, after a design, press <b>Choose parts</b> and send the parts you are not ordering yet here. They wait in this tab until you release them.</div>';
    if (!vis.length) return '<div style="padding:1rem;color:#8a7f72;">No pending parts match \u201c' + E(P.q) + '\u201d.</div>';
    var h = '';
    groups(vis).forEach(function (gr, gi) {
      var ids = gr.items.map(function (i) { return i.id; }), allOn = ids.every(function (i) { return P.sel[i]; });
      h += '<div class="pn-grp"><input type="checkbox" ' + (allOn ? 'checked' : '') + ' onchange="_pnGroup(' + gi + ',this.checked)" aria-label="Select this design\u2019s parts"><span style="flex:1 1 180px;min-width:0;overflow-wrap:anywhere;"><b>' + E(gr.title) + '</b><br><span style="font-size:.7rem;color:#8a7f72;">' + E(gr.mode || '') + (gr.mode ? ' \u00B7 ' : '') + gr.items.length + ' part' + (gr.items.length === 1 ? '' : 's') + ' \u00B7 ' + E(when(gr.when)) + '</span></span>' +
        '<button type="button" class="pn-btn" onclick="_pnRelease([' + ids.join(',') + '])" style="color:#fff;background:#5b7a5e;border:none;font-weight:600;" title="Move all of these into the real lists">Release these ' + ids.length + '</button>' +
        '<button type="button" class="pn-btn" onclick="_pnCopy([' + ids.join(',') + '])" style="color:#4682B4;border:1px solid #4682B4;">Copy</button>' +
        '<button type="button" class="pn-btn" onclick="_pnDelete([' + ids.join(',') + '])" style="color:#c0392b;border:1px solid #e8b4b0;" aria-label="Delete this design\u2019s pending parts">\u2715</button></div>';
      gr.items.forEach(function (it) {
        h += '<div class="pn-card"><input type="checkbox" ' + (P.sel[it.id] ? 'checked' : '') + ' onchange="_pnSel(' + it.id + ',this.checked)" aria-label="Select">' +
          '<input type="text" value="' + E(it.name) + '" onchange="_pnEdit(' + it.id + ',\'name\',this.value)" style="flex:1 1 140px;" aria-label="Name">' +
          '<select onchange="_pnEdit(' + it.id + ',\'kind\',this.value)" style="padding:.25rem .3rem;border:1px solid #d5cec0;border-radius:3px;font-size:.76rem;background:#fff;"><option value="primer"' + (it.kind === 'primer' ? ' selected' : '') + '>primer</option><option value="gblock"' + (it.kind === 'gblock' ? ' selected' : '') + '>gBlock</option><option value="part"' + (it.kind === 'part' ? ' selected' : '') + '>part</option></select>' +
          '<span style="font-size:.72rem;color:#8a7f72;">' + it.sequence.length + ' nt</span>' +
          '<input type="text" value="' + E(it.notes || '') + '" placeholder="note" onchange="_pnEdit(' + it.id + ',\'notes\',this.value)" style="flex:1 1 120px;" aria-label="Note">' +
          '<button type="button" class="pn-btn" onclick="_pnOpenEdit(' + it.id + ')" style="' + (P.editing === it.id ? 'color:#fff;background:#8E44AD;border:1px solid #8E44AD;' : 'color:#8E44AD;border:1px solid #8E44AD;') + '" title="Edit this ' + E(it.kind) + '\u2019s sequence and details">\u270E Edit</button>' +
          '<button type="button" class="pn-btn" onclick="_pnRelease([' + it.id + '])" style="color:#5b7a5e;border:1px solid #5b7a5e;">Release</button>' +
          '<button type="button" class="pn-btn" onclick="_pnDelete([' + it.id + '])" style="color:#c0392b;border:1px solid #e8b4b0;" aria-label="Delete">\u2715</button>' +
          '<div class="pn-seq">' + E(it.sequence) + '</div>' + (P.editing === it.id ? editorHtml(it) : '') + '</div>';
      });
    });
    return h;
  }
  function root() {
    var n = selIds().length;
    return '<div id="pn-root"><div style="display:flex;align-items:center;gap:.4rem;flex-wrap:wrap;margin:.2rem 0 .5rem;"><input id="pn-q" type="text" value="' + E(P.q) + '" placeholder="search name, design, note\u2026" oninput="_pnSearch(this.value)" style="flex:1 1 180px;min-width:0;padding:.3rem .5rem;border:1px solid #d5cec0;border-radius:4px;font-size:.8rem;box-sizing:border-box;">' +
      '<button type="button" class="pn-btn" id="pn-rel" onclick="_pnRelease(null)" style="color:#fff;background:#5b7a5e;border:none;font-weight:600;">Release selected</button>' +
      '<button type="button" class="pn-btn" onclick="_pnCopy(null)" style="color:#4682B4;border:1px solid #4682B4;">Copy selected (name \u21E5 sequence)</button>' +
      '<button type="button" class="pn-btn" onclick="_pnDelete(null)" style="color:#c0392b;border:1px solid #e8b4b0;">Delete selected</button></div>' +
      '<div style="font-size:.74rem;color:#8a7f72;margin-bottom:.2rem;">Designed but not ordered. Release a design\u2019s parts into the real lists once the critical one has worked. Release never overwrites a name that already exists.</div>' +
      '<div id="pn-msg" style="font-size:.76rem;color:#4a4139;min-height:1.1rem;">' + E(P.msg) + '</div><div id="pn-list">' + listHtml() + '</div></div>';
  }
  function decorate(force) {
    var bar = document.querySelector('.dna-tabs'); if (!bar || typeof _dna === 'undefined') return;
    styles();
    var tab = document.getElementById('pn-tab'), n = P.items ? P.items.length : '\u2026';
    if (!tab) { tab = document.createElement('span'); tab.id = 'pn-tab'; tab.onclick = function () { _dnaSetTab('pending'); }; bar.appendChild(tab); }
    var cls = 'dna-tab' + (_dna.tab === 'pending' ? ' active' : ''), html = '\u23F3 Pending <small class="muted">(' + n + ')</small>';
    if (tab.className !== cls) tab.className = cls; if (tab.innerHTML !== html) tab.innerHTML = html;
    if (P.items === null && !P.loading) load();
    if (_dna.tab === 'pending') {
      var area = document.getElementById('dna-table-area'); if (!area) return;
      var existing = document.getElementById('pn-root');
      if (!existing || force) { var h = root(); if (area.innerHTML !== h && (!existing || document.activeElement === null || !existing.contains(document.activeElement) || force)) area.innerHTML = h; }
    }
  }
  function paintList() { var el = document.getElementById('pn-list'); if (el) el.innerHTML = listHtml(); var m = document.getElementById('pn-msg'); if (m) m.textContent = P.msg; var t = document.getElementById('pn-tab'); if (t) t.innerHTML = '\u23F3 Pending <small class="muted">(' + (P.items ? P.items.length : '\u2026') + ')</small>'; }

  window._pnSearch = function (v) { P.q = v; paintList(); };
  window._pnSel = function (id, on) { P.sel[id] = !!on; };
  window._pnGroup = function (gi, on) { var gr = groups(visible())[gi]; if (!gr) return; gr.items.forEach(function (i) { P.sel[i.id] = !!on; }); paintList(); };

  /* ---- editing a pending item's sequence and details ---- */
  var COMP = { A: 'T', T: 'A', G: 'C', C: 'G', U: 'A', R: 'Y', Y: 'R', K: 'M', M: 'K', B: 'V', V: 'B', D: 'H', H: 'D', S: 'S', W: 'W', N: 'N' };
  var OKSEQ = /^[ACGTUNRYKMSWBDHVacgtunrykmswbdhv]*$/;
  function cleanSeq(s) { return String(s || '').replace(/\s+/g, ''); }
  function rcSeq(s) { return s.split('').reverse().map(function (c) { var u = c.toUpperCase(), k = COMP[u] || u; return c === u ? k : k.toLowerCase(); }).join(''); }
  function itemOf(id) { return (P.items || []).filter(function (i) { return i.id === id; })[0]; }
  function dirty(it) { var d = P.draft; return !!(d && it && (cleanSeq(d.sequence) !== it.sequence || (d.description || '') !== (it.description || '') || (d.project || '') !== (it.project || ''))); }
  function infoHtml(it) {
    var s = cleanSeq(P.draft.sequence);
    if (!s) return '<span style="color:#c0392b;">The sequence cannot be empty.</span>';
    if (!OKSEQ.test(s)) return '<span style="color:#c0392b;">Only DNA letters are allowed (A, C, G, T and the ambiguity codes such as N, R, Y).</span>';
    var up = s.toUpperCase(), gc = Math.round(1000 * (up.match(/[GC]/g) || []).length / up.length) / 10, h = '<b>' + s.length + ' ' + (it.kind === 'primer' ? 'nt' : 'bp') + '</b> \u00B7 GC ' + gc + '%', d = P.info && P.info.seq === s ? P.info.data : null;
    if (it.kind === 'primer') {
      if (d) {
        if (d.tm != null) h += ' \u00B7 Tm (Q5) <b>' + d.tm + ' \u00B0C</b>';
        if (d.binding_tm != null) h += ' \u00B7 binding part (the upper case, ' + d.binding_length + ' nt) Tm (Q5) <b>' + d.binding_tm + ' \u00B0C</b>';
        if (d.ambiguous) h += ' \u00B7 <span style="color:#8a7f72;">Tm is not worked out with ambiguity codes</span>';
        var extra = []; if (d.homodimer_tm != null && d.homodimer_tm >= 40) extra.push('self-dimer melts at ' + d.homodimer_tm + ' \u00B0C'); if (d.hairpin_tm != null && d.hairpin_tm >= 40) extra.push('hairpin melts at ' + d.hairpin_tm + ' \u00B0C');
        if (extra.length) h += '<br><span style="color:#8a6d3b;">' + extra.join(' \u00B7 ') + ' (it matters if that is near your annealing temperature)</span>';
      } else if (s.length >= 8) h += ' \u00B7 <span style="color:#8a7f72;">working out Tm\u2026</span>';
    }
    return h;
  }
  function paintInfo() { var el = document.getElementById('pn-ed-info'), it = itemOf(P.editing); if (el && it && P.draft) el.innerHTML = infoHtml(it); }
  var infoTimer = null;
  function schedInfo() {
    clearTimeout(infoTimer);
    infoTimer = setTimeout(async function () {
      if (!P.draft) return; var s = cleanSeq(P.draft.sequence);
      if (s.length < 8 || !OKSEQ.test(s)) { P.info = { seq: s, data: null }; paintInfo(); return; }
      try { var d = await api('POST', '/api/dna/primer-info', { seq: s }); if (P.draft && cleanSeq(P.draft.sequence) === s) { P.info = { seq: s, data: d }; paintInfo(); } } catch (e) { /* the local length and GC still show */ }
    }, 350);
  }
  function editorHtml(it) {
    var d = P.draft || {};
    return '<div class="pn-edit">' +
      '<div class="pn-lab">Sequence <span style="text-transform:none;letter-spacing:0;font-weight:400;">\u00B7 a lower-case start marks a tail that does not bind</span></div>' +
      '<textarea id="pn-ed-seq" rows="3" spellcheck="false" autocapitalize="off" autocomplete="off" oninput="_pnDraft(\'sequence\',this.value)" onkeydown="_pnEdKey(event,' + it.id + ')" aria-label="Sequence">' + E(d.sequence) + '</textarea>' +
      '<div class="pn-tools"><button type="button" class="pn-btn" onclick="_pnSeqTool(\'upper\')" style="color:#4a4139;border:1px solid #d5cec0;">UPPER</button><button type="button" class="pn-btn" onclick="_pnSeqTool(\'lower\')" style="color:#4a4139;border:1px solid #d5cec0;">lower</button><button type="button" class="pn-btn" onclick="_pnSeqTool(\'rc\')" style="color:#4682B4;border:1px solid #4682B4;" title="Reverse complement, keeping upper and lower case">Reverse complement</button></div>' +
      '<div class="pn-info" id="pn-ed-info">' + infoHtml(it) + '</div>' +
      '<div class="pn-row"><label>Description <input type="text" value="' + E(d.description || '') + '" oninput="_pnDraft(\'description\',this.value)" onkeydown="_pnEdKey(event,' + it.id + ')" aria-label="Description"></label><label>Project <input type="text" value="' + E(d.project || '') + '" oninput="_pnDraft(\'project\',this.value)" onkeydown="_pnEdKey(event,' + it.id + ')" aria-label="Project"></label></div>' +
      '<div class="pn-row"><button type="button" class="pn-btn" onclick="_pnSaveEdit(' + it.id + ')" style="color:#fff;background:#5b7a5e;border:none;font-weight:600;">Save changes</button><button type="button" class="pn-btn" onclick="_pnCancelEdit()" style="color:#4a4139;border:1px solid #d5cec0;">Cancel</button><span id="pn-ed-msg" style="font-size:.74rem;color:#c0392b;flex:1 1 160px;"></span></div></div>';
  }
  window._pnOpenEdit = function (id) {
    var cur = itemOf(P.editing);
    if (P.editing === id) { if (dirty(cur)) { toast2('Save or cancel your changes first', true); return; } P.editing = null; P.draft = null; paintList(); return; }
    if (cur && dirty(cur)) { toast2('Save or cancel the open edit first (' + cur.name + ')', true); return; }
    var it = itemOf(id); if (!it) return;
    P.editing = id; P.draft = { sequence: it.sequence, description: it.description || '', project: it.project || '' }; P.info = null; paintList(); schedInfo();
    setTimeout(function () { var ta = document.getElementById('pn-ed-seq'); if (ta) { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); } }, 40);
  };
  window._pnCancelEdit = function () { P.editing = null; P.draft = null; P.info = null; paintList(); };
  window._pnDraft = function (k, v) { if (!P.draft) return; P.draft[k] = v; var m = document.getElementById('pn-ed-msg'); if (m) m.textContent = ''; if (k === 'sequence') { paintInfo(); schedInfo(); } };
  window._pnEdKey = function (e, id) { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); window._pnSaveEdit(id); } else if (e.key === 'Escape') { e.preventDefault(); window._pnCancelEdit(); } };
  window._pnSeqTool = function (t) {
    var ta = document.getElementById('pn-ed-seq'); if (!ta || !P.draft) return; var s = cleanSeq(ta.value);
    if (!OKSEQ.test(s)) { toast2('Fix the letters first: only DNA letters are allowed', true); return; }
    s = t === 'upper' ? s.toUpperCase() : (t === 'lower' ? s.toLowerCase() : rcSeq(s)); ta.value = s; P.draft.sequence = s; paintInfo(); schedInfo();
  };
  window._pnSaveEdit = async function (id) {
    var it = itemOf(id), d = P.draft; if (!it || !d) return; var seq = cleanSeq(d.sequence), body = {}, msg = document.getElementById('pn-ed-msg');
    if (!seq) { if (msg) msg.textContent = 'The sequence cannot be empty.'; return; }
    if (!OKSEQ.test(seq)) { if (msg) msg.textContent = 'Only DNA letters are allowed.'; return; }
    if (seq !== it.sequence) body.sequence = seq; if ((d.description || '') !== (it.description || '')) body.description = d.description || ''; if ((d.project || '') !== (it.project || '')) body.project = d.project || '';
    if (!Object.keys(body).length) { window._pnCancelEdit(); return; }
    try {
      var r = await api('PATCH', '/api/pending/' + id, body);
      Object.keys(body).forEach(function (k) { it[k] = body[k]; });
      P.msg = r.annotations_cleared ? 'Saved. The length changed, so this item\u2019s features (which would no longer line up) were removed.' : ''; toast2(r.annotations_cleared ? 'Saved (features removed: the length changed)' : 'Saved');
      P.editing = null; P.draft = null; P.info = null;
    } catch (e) { if (msg) msg.textContent = errText(e); return; }
    paintList(); var m = document.getElementById('pn-msg'); if (m) m.textContent = P.msg;
  };

  window._pnEdit = async function (id, field, val) {
    var body = {}; body[field] = val;
    try { await api('PATCH', '/api/pending/' + id, body); (P.items || []).forEach(function (i) { if (i.id === id) i[field] = field === 'name' ? val.trim() : val; }); P.msg = ''; }
    catch (e) { P.msg = errText(e); await load(); }
    paintList();
  };
  function pick(ids) { return (ids && ids.length) ? ids : (selIds().length ? selIds() : null); }
  window._pnTsv = function (ids) { var set = {}; (ids || []).forEach(function (i) { set[i] = 1; }); return (P.items || []).filter(function (i) { return set[i.id]; }).map(function (i) { return i.name + '\t' + i.sequence; }).join('\n'); };
  window._pnCopy = function (ids) {
    ids = pick(ids); if (!ids) { toast2('Tick some parts first, or use a design\u2019s Copy button', true); return; }
    var t = window._pnTsv(ids); try { navigator.clipboard.writeText(t).then(function () { toast2('Copied ' + ids.length + ' part' + (ids.length === 1 ? '' : 's') + ' (name, tab, sequence)'); }, function () { toast2('Copying was blocked by the browser', true); }); } catch (e) { toast2('Copying is not available here', true); }
  };
  window._pnDelete = async function (ids) {
    ids = pick(ids); if (!ids) { toast2('Tick some parts first', true); return; }
    if (!confirm('Delete ' + ids.length + ' pending part' + (ids.length === 1 ? '' : 's') + '? This does not touch your real lists.')) return;
    try { var r = await api('POST', '/api/pending/delete', { ids: ids }); ids.forEach(function (i) { delete P.sel[i]; }); P.msg = 'Deleted ' + r.deleted + '.'; } catch (e) { P.msg = errText(e); }
    await load(); paintList();
  };
  window._pnRelease = async function (ids) {
    ids = pick(ids); if (!ids) { toast2('Tick some parts first, or use a design\u2019s Release button', true); return; }
    try {
      var _now = new Date(), r = await api('POST', '/api/pending/release', { ids: ids, date: (typeof todayLocal === 'function' ? todayLocal() : _now.toISOString().slice(0, 10)), time: String(_now.getHours()).padStart(2, '0') + ':' + String(_now.getMinutes()).padStart(2, '0') }), bits = [];
      if (r.released) bits.push('Released ' + r.released + ' into your lists.');
      if (r.logged) bits.push('Logged on the DNA page.');
      if (r.renamed && r.renamed.length) bits.push('Spaces became underscores: ' + r.renamed.map(function (x) { return x.from + ' \u2192 ' + x.to; }).join(', ') + '.');
      if (r.conflicts && r.conflicts.length) bits.push('Left pending, the name already exists in your lists: ' + r.conflicts.map(function (c) { return c.name; }).join(', ') + ' (rename it here first).');
      if (r.failed && r.failed.length) bits.push('Could not release: ' + r.failed.map(function (f) { return f.name + ' (' + f.error + ')'; }).join('; ') + '.');
      P.msg = bits.join(' ') || 'Nothing was released.'; ids.forEach(function (i) { delete P.sel[i]; }); toast2(r.released ? 'Released ' + r.released : 'Nothing released', !r.released);
    } catch (e) { P.msg = errText(e); }
    await load(); paintList();
    if (typeof _dnaLoadAll === 'function') { try { await _dnaLoadAll(); } catch (e) { /* the tab counts catch up on the next visit */ } }
  };

  var pending = false;
  function schedule() { if (pending) return; pending = true; requestAnimationFrame(function () { pending = false; try { decorate(false); } catch (e) { if (window.console) console.warn('pending-dna:', e && e.message ? e.message : e); } }); }
  function start() { var c = document.getElementById('content'); if (!c || !window.MutationObserver) return; new MutationObserver(schedule).observe(c, { childList: true, subtree: true }); schedule(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
/* END (pending-dna) */
