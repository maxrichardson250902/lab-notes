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
    _dna.projects = (projData.projects || []).filter(function(p) { return !(window._projHide && window._projHide(p)); }).map(function(p) { return p.name; });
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
  if (count === 0 && !_dna.barPinned) return '';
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
  var subList = Object.keys(allSubs).sort(_dnaNaturalCmp);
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
  Object.keys(allSubs).sort(_dnaNaturalCmp).forEach(function(s) {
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
  var kitList = Object.keys(kits).sort(_dnaNaturalCmp);
  kitList.forEach(function(k) {
    var active = _dna.filter.kit_name === k;
    html += '<span class="dna-chip' + (active ? ' active' : '') + '" onclick="_dnaToggleKitFilter(\x27kit_name\x27,\x27' + k.replace(/'/g, '\x27') + '\x27)">' + esc(k) + '</span>';
  });
  // part type chips
  var types = {};
  allItems.forEach(function(p) { if (p.part_type) types[p.part_type] = 1; });
  var typeList = Object.keys(types).sort(_dnaNaturalCmp);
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
  if (el.closest && (el.closest('.dna-manager') || el.closest('.dna-popover') || el.closest('.dna-modal') || el.closest('.rb'))) return;
  var tag = (el.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'script' || tag === 'style' || tag === 'code') return;

  var walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
    acceptNode: function(n) {
      var p = n.parentElement;
      if (!p) return NodeFilter.FILTER_ACCEPT;
      var pt = p.tagName.toLowerCase();
      if (pt === 'script' || pt === 'style' || pt === 'textarea' || pt === 'input' || pt === 'code') return NodeFilter.FILTER_REJECT;
      if (p.classList && p.classList.contains('dna-link')) return NodeFilter.FILTER_REJECT;
      if (p.closest && p.closest('svg')) return NodeFilter.FILTER_REJECT;     /* an HTML link inside SVG text is not drawn: it made map labels (SeqViz) that match a DNA name disappear */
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
    if (type !== 'primer' && (item.gb_file || ((type === 'gblock' || type === 'part') && item.sequence))) html += '<a href="#" onclick="_dnaGoSanger(\x27' + (type === 'kit_part' ? 'kitpart' : type) + '\x27,' + item.id + ');return false;">Sanger \u2192</a>';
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
      '<div class="pn-row"><label>Description <input type="text" value="' + E(d.description || '') + '" oninput="_pnDraft(\'description\',this.value)" onkeydown="_pnEdKey(event,' + it.id + ')" aria-label="Description"></label><label>Project <input type="text" value="' + E(d.project || '') + '" list="global-projects" oninput="_pnDraft(\'project\',this.value)" onkeydown="_pnEdKey(event,' + it.id + ')" aria-label="Project"></label></div>' +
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
  window._pnEdKey = function (e, id) { if (window._sc ? _sc.match(e, 'save') : ((e.ctrlKey || e.metaKey) && e.key === 'Enter')) { e.preventDefault(); window._pnSaveEdit(id); } else if (e.key === 'Escape') { e.preventDefault(); window._pnCancelEdit(); } };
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

/* BEGIN (natural-order-dna) */
(function () {
  if (typeof _dnaLoadAll !== 'function' || typeof _dnaNaturalCmp !== 'function' || typeof _dna === 'undefined') { if (window.console) console.warn('natural-order-dna: not installed, missing _dnaLoadAll or _dnaNaturalCmp'); return; }
  /* The tabs already sort by name when drawn, but the box-assign list, the box drop-downs and anything else that reads the
     raw lists got the server's text order (p1, p10, p11, p2). Put the raw lists in natural order once, when they load.
     Projects are left alone on purpose: the server orders those by use. */
  var KEYS = ['primers', 'plasmids', 'gblocks', 'kitParts', 'parts', 'boxes'];
  function nm(x) { return String(x && x.name != null ? x.name : ''); }
  function natSort(list) {
    var pairs = list.map(function (x, i) { return [x, i]; });
    pairs.sort(function (a, b) { return _dnaNaturalCmp(nm(a[0]), nm(b[0])) || (a[1] - b[1]); });
    return pairs.map(function (p) { return p[0]; });
  }
  var orig = _dnaLoadAll;
  _dnaLoadAll = async function () {
    var r = await orig.apply(this, arguments);
    try { KEYS.forEach(function (k) { if (Array.isArray(_dna[k]) && _dna[k].length > 1) _dna[k] = natSort(_dna[k]); }); } catch (e) { /* keep the server's order */ }
    return r;
  };
})();
/* END (natural-order-dna) */

/* BEGIN (primer-float) */
(function () {
  if (typeof api !== 'function' || typeof toast !== 'function') { if (window.console) console.warn('primer-float: not installed, missing api/toast'); return; }
  /* A floating primer list you can pop in front of anything with Alt+P (or the Primers tab on the right edge), and a shortcut list on "?".
     The panel sits on top of every page and every popup, can be dragged by its title bar and resized, remembers where you left it, and stays open while
     you move between pages. Type to narrow the list; Up/Down choose; Enter copies the sequence, Shift+Enter copies "name <tab> sequence", Alt+Enter opens the primer in the
     DNA manager; Esc closes. */
  var LS = 'lab_primer_float', TTL = 30000;
  var ST = { open: false, items: null, stamp: 0, q: '', sel: 0, busy: false, failed: false, shown: [], before: null, hot: false };     // hot: your last click was in the panel
  var cfg = {}; try { cfg = JSON.parse(localStorage.getItem(LS) || '{}') || {}; } catch (e) { cfg = {}; }
  function save() { try { localStorage.setItem(LS, JSON.stringify(cfg)); } catch (e) { /* not remembered */ } }
  function E(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function nat(a, b) { return typeof _dnaNaturalCmp === 'function' ? _dnaNaturalCmp(String(a), String(b)) : String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' }); }
  var MAC = /Mac|iPhone|iPad/.test(navigator.platform || '');
  var MOD = MAC ? '\u2318' : 'Ctrl';
  /* the keys come from the shortcut registry (Settings > Keyboard shortcuts) when it is there, and are the defaults when it is not */
  function scMatch(e, id) {
    if (window._sc) return _sc.match(e, id);
    if (id === 'primers') return e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && (e.code === 'KeyP' || String(e.key || '').toLowerCase() === 'p');
    if (id === 'help') return e.key === '?' && !e.altKey && !e.ctrlKey && !e.metaKey;
    return false;
  }
  function scLabel(id, dflt) { return window._sc ? _sc.label(id) : dflt; }

  (function css() {
    if (document.getElementById('pf-css')) return; var st = document.createElement('style'); st.id = 'pf-css';
    st.textContent =
      '#pf-tab{position:fixed;right:0;top:42%;z-index:6900;writing-mode:vertical-rl;padding:.7rem .3rem;font:600 .72rem var(--sans,sans-serif);letter-spacing:.12em;text-transform:uppercase;color:#fff;background:var(--accent,#3d6b4f);border:none;border-radius:6px 0 0 6px;cursor:pointer;opacity:.8;box-shadow:-1px 1px 4px rgba(0,0,0,.18)}#pf-tab:hover,#pf-tab.on{opacity:1}' +
      '#pf-panel{position:fixed;z-index:7000;display:none;flex-direction:column;width:380px;height:460px;min-width:280px;min-height:200px;max-width:96vw;max-height:94vh;resize:both;overflow:hidden;background:var(--surface,#fff);color:var(--text,#2c2a27);border:1px solid var(--border2,#cec8be);border-radius:8px;box-shadow:0 8px 28px rgba(0,0,0,.22);font-family:var(--sans,sans-serif)}' +
      '#pf-panel.open{display:flex}.pf-head{display:flex;align-items:center;gap:.4rem;padding:.45rem .6rem;background:var(--surface2,#f0ede8);border-bottom:1px solid var(--border,#e2ddd6);cursor:move;touch-action:none;user-select:none}' +
      '.pf-title{font-weight:600;font-size:.82rem;flex:1}.pf-count{font-weight:400;color:var(--muted,#7a7368);font-size:.74rem}.pf-ib{border:none;background:none;cursor:pointer;color:var(--muted,#7a7368);font-size:1rem;line-height:1;padding:.2rem .35rem;border-radius:4px}.pf-ib:hover{background:rgba(0,0,0,.07);color:var(--text,#2c2a27)}' +
      '.pf-q{margin:.5rem .6rem .3rem;padding:.4rem .55rem;border:1px solid var(--border2,#cec8be);border-radius:5px;font:inherit;font-size:.82rem;background:#fff;color:inherit}.pf-q:focus{outline:2px solid var(--accent,#3d6b4f);outline-offset:-1px}' +
      '.pf-list{flex:1;overflow:auto;padding:0 .35rem .4rem}.pf-row{padding:.4rem .5rem;border-radius:5px;border:1px solid transparent;cursor:default}.pf-row.sel{background:rgba(61,107,79,.1);border-color:rgba(61,107,79,.35)}' +
      '.pf-r1{display:flex;align-items:baseline;gap:.5rem;flex-wrap:wrap}.pf-name{font-weight:600;font-size:.82rem}.pf-meta{font-size:.7rem;color:var(--muted,#7a7368)}' +
      '.pf-seq{font:.72rem var(--mono,monospace);word-break:break-all;color:#4a4139;margin:.15rem 0 .25rem;line-height:1.35}.pf-btns{display:flex;gap:.3rem;flex-wrap:wrap}' +
      '.pf-b{padding:.15rem .5rem;font:inherit;font-size:.7rem;border:1px solid var(--border2,#cec8be);background:#fff;color:var(--text,#2c2a27);border-radius:4px;cursor:pointer}.pf-b:hover{background:var(--surface2,#f0ede8)}' +
      '.pf-foot{padding:.35rem .6rem;border-top:1px solid var(--border,#e2ddd6);font-size:.66rem;color:var(--muted,#7a7368);line-height:1.5;display:flex;gap:.6rem;align-items:center;flex-wrap:wrap}.pf-foot a{color:var(--accent,#3d6b4f);cursor:pointer;margin-left:auto;text-decoration:underline}' +
      '.pf-empty{padding:1.2rem .8rem;color:var(--muted,#7a7368);font-size:.8rem;text-align:center}' +
      '#pf-help{position:fixed;inset:0;z-index:7100;display:none;align-items:center;justify-content:center;background:rgba(40,36,30,.35);padding:12px}#pf-help.open{display:flex}' +
      '.pf-hbox{background:var(--surface,#fff);color:var(--text,#2c2a27);border-radius:10px;max-width:560px;width:100%;max-height:88vh;overflow:auto;padding:1rem 1.1rem;box-shadow:0 10px 36px rgba(0,0,0,.3);font-family:var(--sans,sans-serif)}' +
      '.pf-hbox h3{margin:.1rem 0 .6rem;font-size:1rem}.pf-hbox h4{margin:.9rem 0 .3rem;font-size:.7rem;letter-spacing:.1em;text-transform:uppercase;color:var(--muted,#7a7368)}' +
      '.pf-k{display:flex;gap:.7rem;align-items:baseline;padding:.2rem 0;font-size:.82rem;border-bottom:1px solid var(--border,#e2ddd6)}.pf-k kbd{flex:0 0 auto;min-width:9.5rem;font:600 .72rem var(--mono,monospace);color:#3a342d}.pf-k span{flex:1}' +
      '@media (max-width:640px){#pf-panel{left:0!important;right:0!important;top:auto!important;bottom:0!important;width:auto!important;max-width:none;height:min(72vh,540px)!important;resize:none;border-radius:12px 12px 0 0}.pf-head{cursor:default}.pf-q{font-size:16px;min-height:38px}.pf-b{min-height:34px;padding:.2rem .7rem}.pf-ib{min-width:34px;min-height:34px}#pf-tab{padding:.8rem .4rem}.pf-k{flex-wrap:wrap}.pf-k kbd{min-width:0;flex-basis:100%}}';
    document.head.appendChild(st);
  })();

  var panel, tab, help, listEl, qEl, countEl;
  function build() {
    if (panel) return;
    panel = document.createElement('div'); panel.id = 'pf-panel'; panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', 'Primer list');
    panel.innerHTML =
      '<div class="pf-head" id="pf-head"><span class="pf-title">Primers <span class="pf-count" id="pf-count"></span></span>' +
      '<button type="button" class="pf-ib" id="pf-refresh" title="Reload the list" aria-label="Reload the list">\u21BB</button>' +
      '<button type="button" class="pf-ib" id="pf-close" title="Close (Esc)" aria-label="Close">\u2715</button></div>' +
      '<input class="pf-q" id="pf-q" type="text" placeholder="Search name, sequence, use, project\u2026" autocomplete="off" spellcheck="false" aria-label="Search primers">' +
      '<div class="pf-list" id="pf-list" role="listbox"></div>' +
      '<div class="pf-foot"><span>\u2191\u2193 choose \u00B7 Enter copies the sequence \u00B7 Shift+Enter name + sequence \u00B7 Alt+Enter opens it in the DNA manager \u00B7 Esc closes</span><a id="pf-hide" title="Hide the Primers tab on the edge of the screen (the keys still work)">hide tab</a></div>';
    document.body.appendChild(panel);
    tab = document.createElement('button'); tab.id = 'pf-tab'; tab.type = 'button'; tab.textContent = 'Primers'; tab.title = 'Primer list (' + scLabel('primers', 'Alt + P') + ')'; tab.setAttribute('aria-label', 'Primer list');
    document.body.appendChild(tab);
    help = document.createElement('div'); help.id = 'pf-help'; help.setAttribute('role', 'dialog'); help.setAttribute('aria-label', 'Keyboard shortcuts');
    document.body.appendChild(help);
    listEl = panel.querySelector('#pf-list'); qEl = panel.querySelector('#pf-q'); countEl = panel.querySelector('#pf-count');
    tab.addEventListener('click', toggle);
    panel.querySelector('#pf-close').addEventListener('click', function () { close(); });
    panel.querySelector('#pf-refresh').addEventListener('click', function () { load(true); });
    panel.querySelector('#pf-hide').addEventListener('click', function () { cfg.tabHidden = true; save(); paintTab(); toast('The Primers tab is hidden. ' + scLabel('primers', 'Alt + P') + ' still opens the list; press ' + scLabel('help', '?') + ' to bring the tab back.'); });
    qEl.addEventListener('input', function () { ST.q = qEl.value; ST.sel = 0; paintList(); });
    qEl.addEventListener('keydown', onKey);
    listEl.addEventListener('click', onListClick);
    help.addEventListener('mousedown', function (e) { if (e.target === help) closeHelp(); });
    dragSetup(); paintTab();
    if (typeof ResizeObserver === 'function') { var t; new ResizeObserver(function () { if (!ST.open || narrow() || window.__pfDocked) return; clearTimeout(t); t = setTimeout(function () { var r = panel.getBoundingClientRect(); cfg.w = Math.round(r.width); cfg.h = Math.round(r.height); save(); }, 300); }).observe(panel); }
  }
  function narrow() { return window.matchMedia && window.matchMedia('(max-width:640px)').matches; }
  function paintTab() { if (tab) { tab.style.display = cfg.tabHidden ? 'none' : ''; tab.classList.toggle('on', ST.open); tab.title = 'Primer list (' + scLabel('primers', 'Alt + P') + ')'; } }
  window.addEventListener('lab-shortcuts', function () { try { paintTab(); } catch (e) { /* the tooltip updates next time */ } });

  /* ---- position: drag by the title bar, remembered, always kept on screen ---- */
  function place() {
    if (narrow()) { panel.style.width = panel.style.height = panel.style.left = panel.style.top = ''; return; }
    var w = Math.min(cfg.w || 380, window.innerWidth - 12), h = Math.min(cfg.h || 460, window.innerHeight - 12);
    var x = (typeof cfg.x === 'number') ? cfg.x : window.innerWidth - w - 16, y = (typeof cfg.y === 'number') ? cfg.y : 72;
    x = Math.max(6, Math.min(x, window.innerWidth - Math.min(w, 120))); y = Math.max(6, Math.min(y, window.innerHeight - 44));
    panel.style.width = w + 'px'; panel.style.height = h + 'px'; panel.style.left = x + 'px'; panel.style.top = y + 'px'; panel.style.right = panel.style.bottom = 'auto';
  }
  function dragSetup() {
    var head = panel.querySelector('#pf-head'), d = null;
    head.addEventListener('pointerdown', function (e) {
      if (narrow() || (e.target.closest && e.target.closest('button'))) return;
      var r = panel.getBoundingClientRect(); d = { dx: e.clientX - r.left, dy: e.clientY - r.top, id: e.pointerId };
      try { head.setPointerCapture(e.pointerId); } catch (x) { /* older browsers: the move still works over the header */ }
      e.preventDefault();
    });
    head.addEventListener('pointermove', function (e) {
      if (!d) return;
      var x = Math.max(6 - panel.offsetWidth + 120, Math.min(e.clientX - d.dx, window.innerWidth - 120)), y = Math.max(0, Math.min(e.clientY - d.dy, window.innerHeight - 44));
      panel.style.left = x + 'px'; panel.style.top = y + 'px'; panel.style.right = panel.style.bottom = 'auto';
    });
    function end() { if (!d) return; d = null; var r = panel.getBoundingClientRect(); cfg.x = Math.round(r.left); cfg.y = Math.round(r.top); save(); }
    head.addEventListener('pointerup', end); head.addEventListener('pointercancel', end);
  }
  window.addEventListener('resize', function () { if (ST.open && panel) place(); });

  /* ---- data ---- */
  function load(force) {
    if (ST.busy) return;
    if (!force && ST.items && Date.now() - ST.stamp < TTL) { paintList(); return; }
    ST.busy = true; ST.failed = false; if (!ST.items) paintList();
    api('GET', '/api/primers').then(function (r) {
      ST.items = ((r && r.items) || []).slice().sort(function (a, b) { return nat(a.name || '', b.name || '') || (a.id - b.id); });
      ST.stamp = Date.now(); ST.busy = false; paintList();
    }, function () { ST.busy = false; ST.failed = true; paintList(); });
  }
  function clean(s) { return String(s || '').replace(/\s+/g, ''); }
  function filtered() {
    var q = ST.q.trim().toLowerCase(); if (!ST.items) return [];
    if (!q) return ST.items;
    var qs = q.replace(/\s+/g, '');
    return ST.items.filter(function (p) { return String(p.name || '').toLowerCase().indexOf(q) >= 0 || clean(p.sequence).toLowerCase().indexOf(qs) >= 0 || [p.use, p.project, p.subcategory, p.box_number].some(function (v) { return v != null && String(v).toLowerCase().indexOf(q) >= 0 && String(v) !== 'None'; }); });
  }
  function paintList() {
    if (!listEl) return;
    var items = filtered(); ST.shown = items; if (ST.sel >= items.length) ST.sel = Math.max(0, items.length - 1);
    countEl.textContent = ST.items ? '(' + (ST.q.trim() ? items.length + ' of ' + ST.items.length : ST.items.length) + ')' : '';
    if (!ST.items) { listEl.innerHTML = '<div class="pf-empty">' + (ST.failed ? 'Could not load the primers. <a href="#" onclick="return false" id="pf-retry">Try again</a>' : 'Loading\u2026') + '</div>'; var rt = listEl.querySelector('#pf-retry'); if (rt) rt.addEventListener('click', function () { load(true); }); return; }
    if (!items.length) { listEl.innerHTML = '<div class="pf-empty">' + (ST.q.trim() ? 'No primer matches \u201C' + E(ST.q.trim()) + '\u201D.' : 'No primers in the DNA manager yet.') + '</div>'; return; }
    listEl.innerHTML = items.map(function (p, i) {
      var seq = clean(p.sequence), meta = [seq ? seq.length + ' nt' : 'no sequence'];
      if (p.project) meta.push(E(p.project)); if (p.box_number && p.box_number !== 'None') meta.push('box ' + E(p.box_number)); if (p.use && p.use !== 'None') meta.push(E(p.use));
      return '<div class="pf-row' + (i === ST.sel ? ' sel' : '') + '" role="option" data-i="' + i + '" data-id="' + (p.id == null ? '' : p.id) + '"><div class="pf-r1"><span class="pf-name">' + E(p.name) + '</span><span class="pf-meta">' + meta.join(' \u00B7 ') + '</span></div>' +
        (seq ? '<div class="pf-seq">' + E(seq) + '</div>' : '') +
        '<div class="pf-btns"><button type="button" class="pf-b" data-act="seq"' + (seq ? '' : ' disabled') + '>Copy sequence</button><button type="button" class="pf-b" data-act="both"' + (seq ? '' : ' disabled') + '>Copy name + sequence</button><button type="button" class="pf-b" data-act="open">\u2197 DNA manager</button></div></div>';
    }).join('');
    var cur = listEl.querySelector('.pf-row.sel'); if (cur && cur.scrollIntoView) cur.scrollIntoView({ block: 'nearest' });
  }
  function setSel(i) {
    if (!ST.shown.length) return; ST.sel = Math.max(0, Math.min(i, ST.shown.length - 1));
    Array.prototype.forEach.call(listEl.querySelectorAll('.pf-row'), function (r) { r.classList.toggle('sel', +r.getAttribute('data-i') === ST.sel); });
    var cur = listEl.querySelector('.pf-row.sel'); if (cur && cur.scrollIntoView) cur.scrollIntoView({ block: 'nearest' });
  }

  /* ---- actions ---- */
  function fallbackCopy(t) {
    var ta = document.createElement('textarea'); ta.value = t; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
    document.body.appendChild(ta); ta.select(); try { ta.setSelectionRange(0, t.length); } catch (e) { /* select() is enough */ }
    var ok = false; try { ok = document.execCommand('copy'); } catch (e) { ok = false; } ta.remove(); return ok;
  }
  function copyText(t) {                          // the clipboard API only exists on https or localhost; the fallback covers a plain-http server
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(t).then(function () { return true; }, function () { return fallbackCopy(t); });
    return Promise.resolve(fallbackCopy(t));
  }
  function act(i, how) {
    var p = ST.shown[i]; if (!p) return; var seq = clean(p.sequence);
    if (how === 'open') {
      if (typeof navigateWith !== 'function') { toast('Cannot open the DNA manager from here', true); return; }
      close(true); navigateWith('import_data', { dnaTable: 'primers', dnaId: p.id, dnaName: p.name }); return;
    }
    if (!seq) { toast(p.name + ' has no sequence', true); return; }
    var txt = (how === 'both') ? p.name + '\t' + seq : seq;
    copyText(txt).then(function (ok) {
      toast(ok ? 'Copied ' + (how === 'both' ? 'name + sequence of ' : 'the sequence of ') + p.name + ' (' + seq.length + ' nt)' : 'Could not copy. Select the sequence and copy it by hand.', !ok);
      if (ST.open && qEl && document.activeElement !== qEl && !narrow()) qEl.focus();
    });
  }
  function onListClick(e) {
    var row = e.target.closest ? e.target.closest('.pf-row') : null; if (!row) return;
    var i = +row.getAttribute('data-i'); setSel(i);
    var b = e.target.closest ? e.target.closest('button[data-act]') : null; if (b) act(i, b.getAttribute('data-act'));
  }
  function onKey(e) {
    if (e.key === 'ArrowDown') { e.preventDefault(); setSel(ST.sel + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setSel(ST.sel - 1); }
    else if (e.key === 'Enter') { e.preventDefault(); act(ST.sel, e.altKey ? 'open' : (e.shiftKey ? 'both' : 'seq')); }
  }

  /* ---- open / close ---- */
  function open() {
    build(); closeHelp();
    ST.before = document.activeElement; ST.open = true; ST.hot = true; panel.classList.add('open'); place(); paintTab(); load(false);
    setTimeout(function () { qEl.focus(); qEl.select(); }, 0);
  }
  function close(keepFocus) {
    if (!panel || !ST.open) return;
    ST.open = false; ST.hot = false; panel.classList.remove('open'); paintTab();
    var b = ST.before; ST.before = null;
    if (!keepFocus && b && b.focus && document.contains(b)) { try { b.focus(); } catch (e) { /* the page keeps its focus */ } }
  }
  function toggle() { if (ST.open) close(); else open(); }

  /* ---- the shortcut list ---- */
  function shortcutRows() {
    var L = function (id, d) { return scLabel(id, d); };
    return [
      ['Everywhere', [
        [L('search', MOD + ' + K'), 'Search the notebook, protocols and DNA inventory'],
        [L('primers', 'Alt + P'), 'Primer list: pops in front of anything; press again or Esc to put it away (in the DNA manager this key shows its options bar instead)'],
        [L('help', '?'), 'This list (when you are not typing in a box)'],
        ['Esc', 'Close the popup that is open']]],
      ['Primer list', [
        ['\u2191  \u2193', 'Choose a primer (type first to narrow the list)'],
        ['Enter', 'Copy its sequence'],
        ['Shift + Enter', 'Copy name, a tab, then the sequence'],
        ['Alt + Enter', 'Open it in the DNA manager']]],
      ['Workflow day page', [
        [L('timechip', MOD + ' + T'), 'Insert a time chip'],
        [L('tagblock', MOD + ' + G'), 'Tag the block you are in with a project (select several blocks, or ' + MOD + ' + A, to tag them all)'],
        ['Tab  /  Shift + Tab', 'In a table: next / previous cell (Tab in the last cell adds a row)'],
        [L('tblrow', MOD + ' + Enter') + '  /  ' + L('tblcol', MOD + ' + Shift + Enter'), 'In a table: add a row / add a column'],
        ['Backspace', 'In an empty table cell: delete that row'],
        [L('save', MOD + ' + Enter') + '  /  Esc', 'Editing an entry: save / cancel']]],
      ['DNA manager', [
        [L('primers', 'Alt + P'), 'Show / hide the options bar (Set project, Set subcategory, Move, Delete). Tick rows, or press Select all shown, then choose'],
        ['\u270E Edit mode', 'The button beside Group by Project. Turns on the drag grips and lets you type in Name, Use, Project and the other boxes. Off, nothing can be changed by accident'],
        ['Drag the \u283F grip', 'In edit mode: move an entry to a new place in the numbering (MR92, pMR12 ...). The ones it passes shift and are renumbered at once; the floating Undo puts them back. Needs the list sorted by Name with no search or filter on'],
        [L('save', MOD + ' + Enter') + '  /  Esc', 'Pending tab editor: save / cancel'],
        ['Enter  /  Esc', 'Add drawer: save / close']]]
    ];
  }
  function helpHtml() {
    var h = '<div class="pf-hbox"><div style="display:flex;align-items:center"><h3 style="flex:1">Keyboard shortcuts</h3><button type="button" class="pf-ib" id="pf-hclose" aria-label="Close">\u2715</button></div>';
    shortcutRows().forEach(function (g) { h += '<h4>' + E(g[0]) + '</h4>'; g[1].forEach(function (k) { h += '<div class="pf-k"><kbd>' + E(k[0]) + '</kbd><span>' + E(k[1]) + '</span></div>'; }); });
    h += '<div style="margin-top:.8rem;font-size:.74rem;color:var(--muted,#7a7368)">' + (MAC ? '\u2318 is Command.' : 'On a Mac, Ctrl is \u2318.') + ' Change any of these in <a href="#" id="pf-tosettings" style="color:var(--accent,#3d6b4f)">Settings</a>.' +
      (cfg.tabHidden ? ' <a href="#" id="pf-showtab" style="color:var(--accent,#3d6b4f)">Show the Primers tab again</a>' : '') + '</div></div>';
    return h;
  }
  function openHelp() {
    build(); help.innerHTML = helpHtml(); help.classList.add('open');
    var c = help.querySelector('#pf-hclose'); if (c) c.addEventListener('click', closeHelp);
    var st = help.querySelector('#pf-tosettings'); if (st) st.addEventListener('click', function (e) { e.preventDefault(); closeHelp(); if (typeof setView === 'function') setView('settings'); });
    var s = help.querySelector('#pf-showtab'); if (s) s.addEventListener('click', function (e) { e.preventDefault(); cfg.tabHidden = false; save(); paintTab(); openHelp(); });
  }
  function closeHelp() { if (help) help.classList.remove('open'); }
  function helpOpen() { return !!(help && help.classList.contains('open')); }
  function typing(t) { return !!(t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))); }

  document.addEventListener('keydown', function (e) {
    if (scMatch(e, 'primers')) {
      e.preventDefault(); e.stopPropagation();
      /* the floating list wins if it is open (Alt+P puts it away); otherwise a page can claim the key for itself (the DNA manager shows its options bar); otherwise open the list */
      if (ST.open) close(); else if (!(typeof window._pfContextHook === 'function' && window._pfContextHook())) open();
      return;
    }
    if (scMatch(e, 'help') && !typing(e.target)) { e.preventDefault(); if (helpOpen()) closeHelp(); else openHelp(); return; }
    if (e.key === 'Escape') {
      if (helpOpen()) { e.preventDefault(); e.stopPropagation(); closeHelp(); return; }
      if (ST.open && panel && (panel.contains(e.target) || ST.hot)) { e.preventDefault(); e.stopPropagation(); close(); }     // only while you are working in the list (focus in it, or your last click was on it), so Esc elsewhere still closes the popup under it
    }
  }, true);

  document.addEventListener('pointerdown', function (e) { ST.hot = !!(ST.open && panel && panel.contains(e.target)); }, true);

  window._pfToggle = toggle; window._pfHelp = function () { if (helpOpen()) closeHelp(); else openHelp(); };
  var boot = function () { build(); }; if (document.body) boot(); else document.addEventListener('DOMContentLoaded', boot);
})();
/* END (primer-float) */

/* BEGIN (dna-options-bar) */
(function () {
  var need = ['_dnaBulkBar', '_dnaRenderTable', '_dnaSelCount', '_dnaClearSel', '_dnaCheckboxTh', '_dnaBulkSetField', '_dnaBulkMove', '_dnaBulkDelete', 'setView'];
  var missing = need.filter(function (n) { return typeof window[n] !== 'function'; });
  if (missing.length || typeof _dna === 'undefined') { if (window.console) console.warn('dna-options-bar: not installed, missing ' + (missing.join(', ') || '_dna')); return; }
  /* The DNA manager's options bar (Set project, Set subcategory, Move to, Delete, Reindex, exports) only appeared once a row was ticked. Alt+P now shows it
     whenever you want (the same key that opens the floating primer list elsewhere): the bar says "0 selected", has a Select all shown button (it ticks the rows
     the current search / filter is showing), and a Close bar button. Alt+P again closes it and clears the ticks. The bar is dropped when you leave the page.
     With nothing ticked the actions tell you so instead of silently doing nothing. */
  var BULK_TABS = ['primers', 'plasmids', 'gblocks', 'kitParts', 'parts'];
  (function css() {
    if (document.getElementById('dob-css')) return; var st = document.createElement('style'); st.id = 'dob-css';
    st.textContent = '.dna-bulk-bar{flex-wrap:wrap}.dna-bulk-bar .dob-hint{font-size:.74rem;color:#8a7f72}@media (max-width:640px){.dna-bulk-bar .btn{min-height:34px}}';
    document.head.appendChild(st);
  })();

  var oTh = _dnaCheckboxTh;                       // called each time a table is drawn with the ids it is showing: remember them for Select all shown
  _dnaCheckboxTh = function (tab, ids) { _dna._shown = _dna._shown || {}; _dna._shown[tab] = (ids || []).slice(); return oTh.apply(this, arguments); };

  window._dnaSelectShown = function (tab) {
    var ids = (_dna._shown || {})[tab] || [];
    if (!ids.length) { toast('Nothing is showing in this list.', true); return; }
    ids.forEach(function (id) { _dna.selected[tab][id] = true; });
    _dnaRenderTable();
  };

  var oBar = _dnaBulkBar;
  _dnaBulkBar = function (tab, endpoint) {
    var h = oBar.apply(this, arguments); if (!h) return h;
    try {
      var n = _dnaSelCount(tab);
      var extra = '<button type="button" class="btn btn-sm" style="font-size:.76rem" title="Tick every row that is showing now (respects the search and filters)" onclick="_dnaSelectShown(\'' + tab + '\')">Select all shown</button>' +
                  (n === 0 ? '<span class="dob-hint">Tick rows, or Select all shown, then choose an action</span>' : '');
      var close = _dna.barPinned ? '<button type="button" class="btn btn-sm" style="font-size:.76rem" title="Close the bar (' + (window._sc ? _sc.label('primers') : 'Alt + P') + ')" onclick="_dnaToggleBar()">\u2715 Close bar</button>' : '';
      h = h.replace('</span>', '</span>' + extra);                                  // the first </span> closes the "N selected" label
      h = h.replace(/<\/div>\s*$/, close + '</div>');
    } catch (e) { /* the plain bar */ }
    return h;
  };

  ['_dnaBulkSetField', '_dnaBulkMove', '_dnaBulkDelete'].forEach(function (name) {
    var o = window[name];
    window[name] = function (tab) {
      if (_dnaSelCount(tab) === 0) { toast('Tick some rows first (or use Select all shown).', true); return; }
      return o.apply(this, arguments);
    };
  });

  window._dnaToggleBar = function () {
    var tab = _dna.tab; if (BULK_TABS.indexOf(tab) < 0) return false;
    if (_dna.barPinned || _dnaSelCount(tab) > 0) { _dna.barPinned = false; _dnaClearSel(tab); } else { _dna.barPinned = true; }
    _dnaRenderTable();
    if (_dna.barPinned) setTimeout(function () { var b = document.querySelector('.dna-bulk-bar'); if (b && b.scrollIntoView) b.scrollIntoView({ block: 'nearest' }); }, 30);
    return true;
  };
  window._pfContextHook = function () {            // asked by the Alt+P handler (primer-float): true = this page used the key
    return typeof S !== 'undefined' && S.view === 'import_data' && BULK_TABS.indexOf(_dna.tab) >= 0 ? window._dnaToggleBar() : false;
  };

  var oSV = setView;
  setView = function (v) { if (v !== 'import_data') _dna.barPinned = false; return oSV.apply(this, arguments); };
})();
/* END (dna-options-bar) */

/* BEGIN (dna-drag-reorder) */
(function () {
  if (typeof _dna === 'undefined' || typeof api !== 'function' || typeof toast !== 'function' || typeof S === 'undefined' || typeof _dnaRefresh !== 'function') { if (window.console) console.warn('dna-drag-reorder: not installed, missing _dna / api / toast / S / _dnaRefresh'); return; }
  /* Drag an entry (by the grip at the start of its name) to a new place in the numbering. The entries it passes shift along like a queue and are
     renumbered; the numbers in use stay the same (gaps stay gaps). Only names that are a prefix and a number (MR92, pMR12) can move, and only within their
     own prefix. The server works the plan out; you see it and confirm before anything changes, and Undo puts the old names back.
     It needs the list in name order with nothing filtered out, because rows you cannot see would be renumbered too. Works with a mouse and with touch.
     The grips only exist while the DNA manager is in EDIT MODE (the Edit mode button), so a stray drag cannot renumber anything. A move happens at once; a floating
     Undo (a stack: each press undoes the one before) puts the names back, and the projects that followed the numbers. */
  var TABS = { primers: ['primers', 'primers'], plasmids: ['plasmids', 'plasmids'], gblocks: ['gblocks', 'gblocks'], kitParts: ['kitParts', 'kit_parts'], parts: ['parts', 'parts'] };   // tab: [list in _dna, table for the API]
  (function css() {
    if (document.getElementById('ddr-css')) return; var st = document.createElement('style'); st.id = 'ddr-css';
    st.textContent = '.ddr-h{display:inline-block;width:1.1rem;margin-right:.3rem;text-align:center;cursor:grab;touch-action:none;user-select:none;-webkit-user-select:none;color:#a39a8c;font-size:.95rem;line-height:1}' +
      '.ddr-h::before{content:"\\283F"}.ddr-h:hover{color:#3d6b4f}.ddr-h.off{opacity:.35}.ddr-h.off:hover{color:#a39a8c}' +
      'tr.ddr-src{opacity:.45}tr.ddr-up>td{box-shadow:inset 0 3px 0 #3d6b4f}tr.ddr-down>td{box-shadow:inset 0 -3px 0 #3d6b4f}' +
      '#ddr-ghost{position:fixed;z-index:7200;pointer-events:none;padding:.25rem .6rem;border-radius:6px;background:#3d6b4f;color:#fff;font:600 .78rem var(--sans,sans-serif);box-shadow:0 4px 14px rgba(0,0,0,.3);white-space:nowrap}' +
      '#ddr-undo{position:fixed;left:50%;bottom:18px;transform:translateX(-50%);z-index:7200;display:flex;gap:.8rem;align-items:center;max-width:94vw;padding:.55rem .9rem;border-radius:8px;background:#2c2a27;color:#fff;font:.8rem var(--sans,sans-serif);box-shadow:0 6px 22px rgba(0,0,0,.3)}' +
      '#ddr-undo button{border:1px solid #fff;background:transparent;color:#fff;border-radius:5px;padding:.2rem .7rem;cursor:pointer;font:inherit;font-weight:600}@media (max-width:640px){#ddr-undo button{min-height:34px}.ddr-h{width:1.6rem;font-size:1.15rem}}';
    document.head.appendChild(st);
  })();

  function parseName(name) {                      // a prefix and a plain number (no leading zero), same rule as the server
    var m = /^(.*?)(\d+)$/.exec(String(name || '')); if (!m) return null;
    if (m[2] !== String(parseInt(m[2], 10))) return null;
    return { prefix: m[1], num: parseInt(m[2], 10) };
  }
  function nat(a, b) { return typeof _dnaNaturalCmp === 'function' ? _dnaNaturalCmp(String(a), String(b)) : (a < b ? -1 : a > b ? 1 : 0); }
  function errMsg(e) {
    var m = (e && e.message) ? e.message : String(e);
    try { var j = JSON.parse(m), d = j.detail; m = (d && typeof d === 'object') ? (d.detail || JSON.stringify(d)) : (d || m); } catch (x) { /* plain text */ }
    return m;
  }

  /* ---- put a grip on every row that can move ---- */
  function rowsOf(tbl, tab) {
    var byId = {}; (_dna[TABS[tab][0]] || []).forEach(function (it) { byId[it.id] = it; });
    var out = [];
    Array.prototype.forEach.call(tbl.querySelectorAll('tbody tr'), function (tr) {
      var cb = tr.querySelector('input[type=checkbox][onchange*="_dnaToggleSel"]'); if (!cb) return;
      var m = /_dnaToggleSel\('(\w+)',(\d+)\)/.exec(cb.getAttribute('onchange') || ''); if (!m || m[1] !== tab) return;
      var it = byId[+m[2]]; if (it) out.push({ tr: tr, it: it });
    });
    return out;
  }
  function eligibility(tab, rows) {
    var s = _dna.sort && _dna.sort[tab];
    if (!s || s.col !== 'name' || s.dir !== 'asc') return 'Sort by Name (A to Z) to reorder entries.';
    if (rows.length !== (_dna[TABS[tab][0]] || []).length) return 'Clear the search and filters first: rows you cannot see would be renumbered as well.';
    var names = rows.map(function (r) { return r.it.name; }), sorted = names.slice().sort(nat);
    for (var i = 0; i < names.length; i++) if (names[i] !== sorted[i]) return 'The list is not in plain name order (grouping or another sort is on). Turn it off to reorder.';
    return '';
  }
  function decorate() {
    if (S.view !== 'import_data' || !TABS[_dna.tab] || !_dna.editMode) return;
    var tab = _dna.tab, tbl = document.querySelector('.dna-table'); if (!tbl || tbl.getAttribute('data-ddr')) return;
    var rows = rowsOf(tbl, tab), why = eligibility(tab, rows);
    rows.forEach(function (r) {
      var pn = parseName(r.it.name); if (!pn) return;
      var cell = r.tr.querySelector('td.dna-cell-name') || r.tr.children[1]; if (!cell || cell.querySelector('.ddr-h')) return;
      var h = document.createElement('span'); h.className = 'ddr-h' + (why ? ' off' : '');
      h.title = why || 'Drag to move this entry. The entries it passes shift and are renumbered.';
      h.setAttribute('data-id', r.it.id); h.setAttribute('data-prefix', pn.prefix); h.setAttribute('aria-hidden', 'true');
      h.addEventListener('click', function (e) { e.stopPropagation(); });                 // the name cell opens the editor; the grip must not
      cell.insertBefore(h, cell.firstChild);
    });
    tbl.setAttribute('data-ddr', tab);
  }
  var pending = false;
  new MutationObserver(function () { if (pending) return; pending = true; requestAnimationFrame(function () { pending = false; try { decorate(); } catch (e) { /* no grips this time */ } }); }).observe(document.body, { childList: true, subtree: true });

  /* ---- the drag ---- */
  var D = null;                                    // { tab, id, name, prefix, srcTr, ghost, target, dir, raf, py, scroller }
  function scrollerOf(el) { for (var e = el.parentElement; e; e = e.parentElement) { var o = getComputedStyle(e).overflowY; if ((o === 'auto' || o === 'scroll') && e.scrollHeight > e.clientHeight) return e; } return document.scrollingElement || document.documentElement; }
  function clearMarks() { Array.prototype.forEach.call(document.querySelectorAll('tr.ddr-up,tr.ddr-down'), function (r) { r.classList.remove('ddr-up', 'ddr-down'); }); }
  function end() {
    if (!D) return; cancelAnimationFrame(D.raf); clearMarks();
    if (D.srcTr) D.srcTr.classList.remove('ddr-src');
    if (D.ghost && D.ghost.parentNode) D.ghost.parentNode.removeChild(D.ghost);
    document.body.style.userSelect = ''; document.body.style.webkitUserSelect = '';
    var d = D; D = null; return d;
  }
  function overRow(x, y) {
    if (D.ghost) D.ghost.style.display = 'none';
    var el = document.elementFromPoint(x, y); if (D.ghost) D.ghost.style.display = '';
    var tr = el && el.closest ? el.closest('.dna-table tbody tr') : null; if (!tr) return null;
    var h = tr.querySelector('.ddr-h'); return h ? { tr: tr, h: h } : null;
  }
  function onMove(e) {
    if (!D || e.pointerId !== D.pid) return;
    D.ghost.style.left = (e.clientX + 14) + 'px'; D.ghost.style.top = (e.clientY + 10) + 'px'; D.py = e.clientY;
    clearMarks(); D.target = null;
    var o = overRow(e.clientX, e.clientY);
    if (o && o.tr !== D.srcTr && o.h.getAttribute('data-prefix') === D.prefix) {
      D.target = { id: +o.h.getAttribute('data-id'), tr: o.tr };
      o.tr.classList.add((D.srcTr.compareDocumentPosition(o.tr) & Node.DOCUMENT_POSITION_PRECEDING) ? 'ddr-up' : 'ddr-down');
    }
    e.preventDefault();
  }
  function tick() {                                // scroll while the pointer is near the top or bottom edge of the list's scroll area
    if (!D) return;
    var r = D.scroller === document.scrollingElement || D.scroller === document.documentElement ? { top: 0, bottom: window.innerHeight } : D.scroller.getBoundingClientRect();
    if (D.py < r.top + 56) D.scroller.scrollTop -= 14; else if (D.py > r.bottom - 56) D.scroller.scrollTop += 14;
    D.raf = requestAnimationFrame(tick);
  }
  function swallowClick() {                      // releasing a drag over a name cell makes the browser click it, which would open the editor: eat that one click
    var f = function (e) { e.stopPropagation(); e.preventDefault(); };
    document.addEventListener('click', f, true); setTimeout(function () { document.removeEventListener('click', f, true); }, 350);
  }
  function onUp(e) {
    if (!D || e.pointerId !== D.pid) return;
    swallowClick();
    document.removeEventListener('pointermove', onMove, true); document.removeEventListener('pointerup', onUp, true); document.removeEventListener('pointercancel', onCancel, true); document.removeEventListener('keydown', onKey, true);
    var tgt = D.target, d = end();
    if (tgt && d) move(d.tab, d.id, d.name, tgt.id);
  }
  function onCancel() { if (D) swallowClick(); document.removeEventListener('pointermove', onMove, true); document.removeEventListener('pointerup', onUp, true); document.removeEventListener('pointercancel', onCancel, true); document.removeEventListener('keydown', onKey, true); end(); }
  function onKey(e) { if (e.key === 'Escape' && D) { e.preventDefault(); e.stopPropagation(); onCancel(); } }

  document.addEventListener('pointerdown', function (e) {
    var h = e.target && e.target.closest ? e.target.closest('.ddr-h') : null; if (!h || D) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    var tab = _dna.tab, tr = h.closest('tr');
    if (h.classList.contains('off')) { e.preventDefault(); toast(h.title, true); return; }
    var it = null; (_dna[TABS[tab][0]] || []).forEach(function (x) { if (x.id === +h.getAttribute('data-id')) it = x; });
    if (!it || !tr) return;
    e.preventDefault();
    var ghost = document.createElement('div'); ghost.id = 'ddr-ghost'; ghost.textContent = it.name; ghost.style.left = (e.clientX + 14) + 'px'; ghost.style.top = (e.clientY + 10) + 'px'; document.body.appendChild(ghost);
    tr.classList.add('ddr-src'); document.body.style.userSelect = 'none'; document.body.style.webkitUserSelect = 'none';
    D = { tab: tab, id: it.id, name: it.name, prefix: h.getAttribute('data-prefix'), srcTr: tr, ghost: ghost, target: null, pid: e.pointerId, py: e.clientY, scroller: scrollerOf(tr), raf: 0 };
    document.addEventListener('pointermove', onMove, true); document.addEventListener('pointerup', onUp, true); document.addEventListener('pointercancel', onCancel, true); document.addEventListener('keydown', onKey, true);
    D.raf = requestAnimationFrame(tick);
  }, true);

  /* ---- the move: preview, confirm, apply, offer Undo ---- */
  /* ---- Undo: a floating stack ---- */
  var UNDO = [], undoTimer = 0;
  function paintUndo() {
    var bar = document.getElementById('ddr-undo');
    if (!UNDO.length) { if (bar) bar.remove(); return; }
    if (!bar) { bar = document.createElement('div'); bar.id = 'ddr-undo'; document.body.appendChild(bar); }
    var top = UNDO[UNDO.length - 1];
    bar.textContent = '';
    var span = document.createElement('span'); span.textContent = top.label + (UNDO.length > 1 ? '  (' + (UNDO.length - 1) + ' earlier)' : '');
    var b = document.createElement('button'); b.type = 'button'; b.textContent = 'Undo'; b.setAttribute('data-act', 'undo');
    var x = document.createElement('button'); x.type = 'button'; x.textContent = '\u2715'; x.setAttribute('aria-label', 'Dismiss'); x.setAttribute('data-act', 'dismiss'); x.style.borderColor = 'transparent';
    b.addEventListener('click', function () { var op = UNDO.pop(); paintUndo(); if (op) op.fn(); });
    x.addEventListener('click', function () { UNDO.length = 0; paintUndo(); });
    bar.appendChild(span); bar.appendChild(b); bar.appendChild(x);
    clearTimeout(undoTimer); undoTimer = setTimeout(function () { UNDO.length = 0; paintUndo(); }, 90000);
  }
  function pushUndo(label, fn) { UNDO.push({ label: label, fn: fn }); if (UNDO.length > 30) UNDO.shift(); paintUndo(); }
  window._dnaUndo = { push: pushUndo, clear: function () { UNDO.length = 0; paintUndo(); }, size: function () { return UNDO.length; } };
  async function move(tab, id, name, targetId) {
    var table = TABS[tab][1], res;
    try { res = await api('POST', '/api/dna/reorder', { table: table, id: id, target_id: targetId, execute: true }); } catch (e) { toast(errMsg(e), true); return; }
    var ch = res.changes || []; if (!ch.length) return;
    _dna._scrollToId = id; _dna._scrollToTab = tab;
    _dnaRefresh();
    var mine = ch.filter(function (c) { return c.id === id; })[0];
    var followed = ch.filter(function (c) { return c.new_project != null && c.new_project !== c.old_project; }).length;
    pushUndo('Moved ' + name + ' to ' + (mine ? mine.new_name : '') + ' (' + ch.length + ' renamed' + (followed ? ', ' + followed + ' project' + (followed === 1 ? '' : 's') + ' followed the numbers' : '') + ')', async function () {
      try {
        await api('POST', '/api/dna/rename-batch', { table: table, renames: ch.map(function (c) { return { id: c.id, name: c.old_name, project: c.old_project == null ? null : c.old_project }; }) });
        toast('Put back: ' + ch.length + ' name(s) restored.');
      } catch (e) { toast('Could not undo: ' + errMsg(e), true); }
      _dnaRefresh();
    });
  }
  window._ddrDecorate = decorate;
})();
/* END (dna-drag-reorder) */

/* BEGIN (dna-edit-mode) */
(function () {
  if (typeof _dna === 'undefined' || typeof api !== 'function' || typeof toast !== 'function' || typeof S === 'undefined' || typeof _dnaRenderTable !== 'function' || typeof _dnaRefresh !== 'function' || typeof setView !== 'function') { if (window.console) console.warn('dna-edit-mode: not installed, missing a DNA manager function'); return; }
  /* DNA manager: Edit mode, groups, and projects by the hundred.
     EDIT MODE (a button beside Group by Project). Off: the table is read-only, there are no drag grips, clicking a name opens the editor as before, so nothing can be
     changed or renumbered by accident. On: drag grips appear (reorder, see the drag block), Name / Use / Project and the other text columns become boxes you type in (saved when you
     leave the box; Esc puts it back), and each hundred gets a project chooser.
     GROUPS: "Group by prefix" folds the list under a heading per prefix (pMR, pET ...), each with a caret to hide it, so entries outside your own numbering sit together.
     PROJECTS BY THE HUNDRED: switch it on for a prefix (edit mode, banner) and its entries fall under headings pMR 1-99, 100-199 ... Choose what project each hundred is. An
     entry with no project shows its hundred's project dimmed (and shows up when you filter by that project) without being changed; "Fill empty" / "Set all" write it into the
     entries, and the server keeps it true when entries are renumbered. Every change here can be undone from the floating Undo. */
  var TABS = { primers: ['primers', 'primers', 'primers'], plasmids: ['plasmids', 'plasmids', 'plasmids'], gblocks: ['gblocks', 'gblocks', 'gblocks'], kitParts: ['kitParts', 'kit_parts', 'kit-parts'], parts: ['parts', 'parts', 'parts'] };   // tab: [list in _dna, table, API path]
  var EDIT = {
    primers: { use: 'use', project: 'project' }, plasmids: { use: 'use', project: 'project' },
    gblocks: { use: 'use', project: 'project', supplier: 'supplier', 'order id': 'order_id' },
    kitParts: { kit: 'kit_name', type: 'part_type', description: 'description', project: 'project' },
    parts: { type: 'part_type', description: 'description', project: 'project' }
  };
  var LABEL = { name: 'name', use: 'use', project: 'project', supplier: 'supplier', order_id: 'order ID', kit_name: 'kit', part_type: 'type', description: 'description' };
  (function css() {
    if (document.getElementById('dem-css')) return; var st = document.createElement('style'); st.id = 'dem-css';
    st.textContent = '#dem-banner{margin:0 0 .8rem;padding:.6rem .8rem;border:1px solid #3d6b4f;border-radius:8px;background:#eef5ee;font-size:.8rem;color:#2f4a38;line-height:1.5}#dem-banner b{font-weight:600}#dem-banner .dem-row{display:flex;gap:.8rem;flex-wrap:wrap;align-items:center;margin-top:.45rem}' +
      '#dem-banner .dem-pfx{display:flex;gap:.5rem;align-items:center;flex-wrap:wrap;font-size:.78rem}#dem-banner input[type=number]{width:4.2rem}' +
      '.dem-in{width:100%;min-width:5rem;box-sizing:border-box;padding:.2rem .35rem;font-size:.82rem}.dem-in.ok{border-color:#3d6b4f;background:#f2f8f2}.dem-in.bad{border-color:#c0392b}td .dem-in{margin:0}td.dna-cell-name .dem-in{width:calc(100% - 1.5rem);min-width:6rem}' +
      'tr.dgp-h>td{background:#f0ede8;font-size:.8rem;padding:.35rem .6rem;cursor:pointer;user-select:none}tr.dgp-h.b>td{background:#f7f4ee;padding-left:1.6rem}tr.dgp-hide{display:none}' +
      '.dgp-caret{display:inline-block;width:1rem;color:#7a7368}.dgp-range{font-weight:600;margin:0 .3rem}.dgp-proj{width:12rem;max-width:42vw;padding:.15rem .35rem;font-size:.78rem;margin-left:.4rem}.dgp-b{margin-left:.4rem;padding:.12rem .5rem;font-size:.72rem;border:1px solid #cfc7b8;background:#fff;border-radius:4px;cursor:pointer}.dgp-b[disabled]{opacity:.4;cursor:default}' +
      '.dem-auto{opacity:.6;font-style:italic}@media (max-width:640px){.dgp-proj{width:100%;max-width:none;margin:.3rem 0 0}.dgp-b{min-height:34px;padding:.2rem .7rem}.dna-input.dem-in,.dna-input.dgp-proj{font-size:16px!important;min-height:34px}}';
    document.head.appendChild(st);
  })();

  /* ---------- helpers ---------- */
  function parseName(name) { var m = /^(.*?)(\d+)$/.exec(String(name || '')); if (!m || m[2] !== String(parseInt(m[2], 10))) return null; return { prefix: m[1], num: parseInt(m[2], 10) }; }
  function leadKey(name) { var m = /^[A-Za-z]+/.exec(String(name || '')); return m ? m[0] : '#'; }
  function nat(a, b) { return typeof _dnaNaturalCmp === 'function' ? _dnaNaturalCmp(String(a), String(b)) : (a < b ? -1 : a > b ? 1 : 0); }
  function errMsg(e) { var m = (e && e.message) ? e.message : String(e); try { var j = JSON.parse(m), d = j.detail; m = (d && typeof d === 'object') ? (d.detail || JSON.stringify(d)) : (d || m); } catch (x) { /* plain text */ } return m; }
  function items(tab) { return _dna[TABS[tab][0]] || []; }
  function headerTexts(tbl) { var r = tbl.tHead && tbl.tHead.rows[0]; return r ? Array.prototype.map.call(r.cells, function (th) { return th.textContent.replace(/[\u25B2\u25BC\u2195]/g, '').trim().toLowerCase(); }) : []; }
  function rowsOf(tbl, tab) {
    var by = {}; items(tab).forEach(function (it) { by[it.id] = it; }); var out = [];
    Array.prototype.forEach.call(tbl.querySelectorAll('tbody tr'), function (tr) {
      var cb = tr.querySelector('input[type=checkbox][onchange*="_dnaToggleSel"]'); if (!cb) return;
      var m = /_dnaToggleSel\('(\w+)',(\d+)\)/.exec(cb.getAttribute('onchange') || ''); if (!m || m[1] !== tab) return;
      var it = by[+m[2]]; if (it) out.push({ tr: tr, it: it });
    });
    return out;
  }
  function rerender() { if (S.view === 'import_data') { try { _dnaRenderTable(); } catch (e) { /* drawn on the next visit */ } } }
  function undo(label, fn) { if (window._dnaUndo) window._dnaUndo.push(label, fn); }

  /* ---------- stored preferences (this browser) ---------- */
  var PREF = {}; try { PREF = JSON.parse(localStorage.getItem('lab_dna_view') || '{}') || {}; } catch (e) { PREF = {}; }
  function savePref() { try { localStorage.setItem('lab_dna_view', JSON.stringify(PREF)); } catch (e) { /* kept for this visit */ } }
  function collapsed(tab) { PREF.collapsed = PREF.collapsed || {}; PREF.collapsed[tab] = PREF.collapsed[tab] || {}; return PREF.collapsed[tab]; }

  /* ---------- projects by the hundred (server) ---------- */
  var BL = { loaded: false, loading: false, cfg: {}, proj: {} };
  function loadBlocks() {
    if (BL.loading) return; BL.loading = true;
    api('GET', '/api/dna/blocks').then(function (r) {
      BL.cfg = {}; BL.proj = {};
      (r.cfg || []).forEach(function (c) { BL.cfg[c.tbl + '|' + c.prefix] = { size: c.size, enabled: !!c.enabled }; });
      (r.proj || []).forEach(function (p) { BL.proj[p.tbl + '|' + p.prefix + '|' + p.block] = p.project; });
      BL.loaded = true; BL.loading = false; paintBanner(); rerender();
    }, function () { BL.loading = false; BL.loaded = true; });
  }
  function cfgOf(tab, prefix) { var c = BL.cfg[TABS[tab][1] + '|' + prefix]; return c && c.enabled ? c : null; }
  function projOf(tab, prefix, block) { return BL.proj[TABS[tab][1] + '|' + prefix + '|' + block] || ''; }
  function derived(tab, it) { var pn = parseName(it.name); if (!pn) return ''; var c = cfgOf(tab, pn.prefix); return c ? projOf(tab, pn.prefix, Math.floor(pn.num / c.size)) : ''; }
  function anyEnabled(tab) { var t = TABS[tab][1]; return Object.keys(BL.cfg).some(function (k) { return k.indexOf(t + '|') === 0 && BL.cfg[k].enabled; }); }
  function groupOn(tab) { PREF.group = PREF.group || {}; return (tab in PREF.group) ? !!PREF.group[tab] : anyEnabled(tab); }

  /* ---------- toolbar and banner ---------- */
  function injectToolbar() {
    var anchor = document.querySelector('button[onclick="_dnaToggleGroup()"]'); if (!anchor) return;
    if (!document.getElementById('dem-edit-btn')) {
      var e = document.createElement('button'); e.type = 'button'; e.id = 'dem-edit-btn'; e.className = 'btn'; e.style.fontSize = '.85rem'; e.onclick = window._dnaEditToggle;
      var g = document.createElement('button'); g.type = 'button'; g.id = 'dem-group-btn'; g.className = 'btn'; g.style.fontSize = '.85rem'; g.onclick = window._dnaGroupToggle; g.title = 'Fold the list under a heading for each prefix (pMR, pET ...)';
      anchor.parentNode.insertBefore(g, anchor.nextSibling); anchor.parentNode.insertBefore(e, anchor.nextSibling);
    }
    var eb = document.getElementById('dem-edit-btn'), gb = document.getElementById('dem-group-btn');
    var et = _dna.editMode ? '\u2714 Done editing' : '\u270E Edit mode', gt = '\u25A4 Group by prefix';
    if (eb.textContent !== et) eb.textContent = et;                    // only change what differs: every change to the page starts another pass of decorate()
    if (gb.textContent !== gt) gb.textContent = gt;
    eb.className = 'btn' + (_dna.editMode ? ' dna-btn-active' : ''); eb.title = _dna.editMode ? 'Leave edit mode' : 'Reorder entries and edit fields in place';
    gb.className = 'btn' + (groupOn(_dna.tab) ? ' dna-btn-active' : '');
    paintBanner();
  }
  function paintBanner() {
    var tabs = document.querySelector('.dna-tabs'), old = document.getElementById('dem-banner');
    if (!_dna.editMode || !tabs || !TABS[_dna.tab]) { if (old) old.remove(); return; }
    var tab = _dna.tab, counts = {};
    items(tab).forEach(function (it) { var pn = parseName(it.name); if (pn) counts[pn.prefix] = (counts[pn.prefix] || 0) + 1; });
    var pfx = Object.keys(counts).filter(function (p) { return counts[p] >= 3; }).sort(function (a, b) { return counts[b] - counts[a] || nat(a, b); });
    var sig = tab + '|' + JSON.stringify(counts) + '|' + JSON.stringify(BL.cfg);
    if (old && old.getAttribute('data-sig') === sig) return;          // nothing to redraw
    var box = old || document.createElement('div'); box.id = 'dem-banner'; box.setAttribute('data-sig', sig); box.textContent = '';
    var head = document.createElement('div'); head.innerHTML = '<b>Edit mode.</b> Drag the \u283F grip to move an entry: the ones it passes are renumbered (Undo appears at the bottom). Type in Name, Use, Project and the other boxes; each saves when you leave it, and Esc puts it back.';
    box.appendChild(head);
    if (pfx.length) {
      var row = document.createElement('div'); row.className = 'dem-row'; row.style.cssText = 'max-height:7.5rem;overflow:auto;align-items:flex-start'; var lab = document.createElement('span'); lab.textContent = 'Projects by the hundred:'; lab.style.fontWeight = '600'; row.appendChild(lab);
      pfx.forEach(function (p) {
        var c = BL.cfg[TABS[tab][1] + '|' + p], on = !!(c && c.enabled), wrap = document.createElement('label'); wrap.className = 'dem-pfx'; wrap.style.cursor = 'pointer';
        var cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = on;
        var sz = document.createElement('input'); sz.type = 'number'; sz.min = 2; sz.max = 100000; sz.value = c ? c.size : 100; sz.title = 'Numbers per block'; sz.style.display = on ? '' : 'none';
        function save() { putConfig(tab, p, parseInt(sz.value, 10) || 100, cb.checked); }
        cb.addEventListener('change', save); sz.addEventListener('change', save);
        wrap.appendChild(cb); wrap.appendChild(document.createTextNode(' ' + p + ' (' + counts[p] + ') ')); wrap.appendChild(sz); if (on) wrap.appendChild(document.createTextNode(' per block'));
        row.appendChild(wrap);
      });
      box.appendChild(row);
    } else { var none = document.createElement('div'); none.className = 'dem-row'; none.textContent = 'Projects by the hundred need a prefix with a few numbered entries (pMR1, pMR2 ...).'; none.style.opacity = '.7'; box.appendChild(none); }
    if (!old) tabs.parentNode.insertBefore(box, tabs);
  }
  async function putConfig(tab, prefix, size, enabled) {
    try { await api('PUT', '/api/dna/blocks/config', { tbl: TABS[tab][1], prefix: prefix, size: size, enabled: enabled }); } catch (e) { toast('Could not save: ' + errMsg(e), true); return; }
    PREF.group = PREF.group || {}; if (enabled) PREF.group[tab] = true; savePref();
    BL.loaded = false; BL.loading = false; loadBlocks();
  }

  window._dnaEditToggle = function () {
    _dna.editMode = !_dna.editMode; if (!_dna.editMode && window._dnaUndo) { /* the stack stays: leaving edit mode does not forget what you did */ }
    if (_dna.editMode && !BL.loaded) loadBlocks();
    rerender(); setTimeout(injectToolbar, 0);
  };
  window._dnaGroupToggle = function () { PREF.group = PREF.group || {}; PREF.group[_dna.tab] = !groupOn(_dna.tab); savePref(); rerender(); setTimeout(injectToolbar, 0); };

  /* ---------- the table ---------- */
  function colOf(heads, name) { return heads.indexOf(name); }
  function showInherited(tbl, tab, rows, heads) {
    var pc = colOf(heads, 'project'); if (pc < 0 || _dna.editMode) return;
    rows.forEach(function (r) {
      if ((r.it.project || '').trim()) return; var d = derived(tab, r.it); if (!d) return;
      var cell = r.tr.cells[pc]; if (!cell) return;
      cell.innerHTML = '<span class="dna-project-badge dem-auto" title="From the hundred this number is in. Not saved on the entry (use Edit mode, then Fill empty).">' + esc(d) + '</span>';
    });
  }
  function flash(inp, ok) { inp.classList.remove('ok', 'bad'); inp.classList.add(ok ? 'ok' : 'bad'); setTimeout(function () { inp.classList.remove('ok', 'bad'); }, 1200); }
  function editify(cell, field, it, tab, isName) {
    var orig = it[field] == null ? '' : String(it[field]);
    var inp = document.createElement('input'); inp.type = 'text'; inp.className = 'dna-input dem-in'; inp.value = orig; inp.setAttribute('aria-label', (LABEL[field] || field) + ' of ' + it.name);
    if (field === 'project') { inp.setAttribute('list', 'global-projects'); var d = derived(tab, it); if (d) inp.placeholder = '(' + d + ')'; }
    var grip = isName ? cell.querySelector('.ddr-h') : null;
    if (isName) { cell.removeAttribute('onclick'); cell.classList.remove('dna-editable'); }
    cell.textContent = ''; if (grip) cell.appendChild(grip); cell.appendChild(inp);
    inp.addEventListener('click', function (e) { e.stopPropagation(); });
    inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); inp.blur(); } else if (e.key === 'Escape') { e.stopPropagation(); inp.value = orig; inp.blur(); } });
    inp.addEventListener('change', async function () {
      var nv = inp.value.trim(), ov = it[field] == null ? '' : String(it[field]); if (nv === ov) return;
      if (field === 'name' && !nv) { inp.value = ov; toast('A name is needed.', true); return; }
      if (field === 'name' && items(tab).some(function (x) { return x.id !== it.id && String(x.name) === nv; })) { inp.value = ov; flash(inp, false); toast('Another entry is already called ' + nv + '.', true); return; }     // the server would accept two entries with one name
      var path = '/api/' + TABS[tab][2] + '/' + it.id, body = {}; body[field] = nv;
      try { await api('PUT', path, body); } catch (e) { inp.value = ov; flash(inp, false); toast('Could not save ' + (LABEL[field] || field) + ': ' + errMsg(e), true); return; }
      it[field] = nv; orig = nv; flash(inp, true);
      undo('Changed the ' + (LABEL[field] || field) + ' of ' + (field === 'name' ? ov : it.name), async function () {
        var b2 = {}; b2[field] = ov; try { await api('PUT', path, b2); } catch (e) { toast('Could not undo: ' + errMsg(e), true); } _dnaRefresh();
      });
      if (field === 'name') { _dna._scrollToId = it.id; _dna._scrollToTab = tab; _dnaRefresh(); }
    });
  }
  function decorateEdit(tbl, tab, rows, heads) {
    var map = EDIT[tab] || {}, colField = {};
    heads.forEach(function (h, i) { if (map[h]) colField[i] = map[h]; });
    rows.forEach(function (r) {
      var nameCell = r.tr.querySelector('td.dna-cell-name'); if (nameCell) editify(nameCell, 'name', r.it, tab, true);
      Object.keys(colField).forEach(function (i) { var cell = r.tr.cells[+i]; if (cell) editify(cell, colField[i], r.it, tab, false); });
    });
  }

  function decorateGroups(tbl, tab, rows) {
    var s = _dna.sort && _dna.sort[tab];
    if (!groupOn(tab) || _dna.groupByProject || !s || s.col !== 'name' || s.dir !== 'asc' || !rows.length) return;
    var cols = (tbl.tHead && tbl.tHead.rows[0]) ? tbl.tHead.rows[0].cells.length : 9, col = collapsed(tab), tid = TABS[tab][1];
    var lastPre = null, lastBlk = null, preCount = {}, blkInfo = {};
    rows.forEach(function (r) {                                   // first pass: which group and block each row is in, and what is in them
      var pn = parseName(r.it.name), pre = leadKey(r.it.name), c = pn ? cfgOf(tab, pn.prefix) : null, blk = c ? Math.floor(pn.num / c.size) : null;
      r.pre = pre; r.blk = blk != null ? pn.prefix + ':' + blk : null; r.pn = pn; r.size = c ? c.size : 0;
      r.tr.setAttribute('data-gp', pre); if (r.blk) r.tr.setAttribute('data-gb', r.blk);
      preCount[pre] = (preCount[pre] || 0) + 1;
      if (r.blk) { var b = blkInfo[r.blk] = blkInfo[r.blk] || { prefix: pn.prefix, block: blk, size: c.size, n: 0, empty: 0, off: 0 }; b.n++; var want = projOf(tab, pn.prefix, blk), cur = (r.it.project || '').trim(); if (want && !cur) b.empty++; if (want && cur !== want) b.off++; }
    });
    rows.forEach(function (r) {
      if (r.pre !== lastPre) {
        lastPre = r.pre; lastBlk = null;
        var h = document.createElement('tr'); h.className = 'dna-group-row dgp-h p'; h.setAttribute('data-gp', r.pre); h.setAttribute('data-k', 'p:' + r.pre);
        h.innerHTML = '<td colspan="' + cols + '"><span class="dgp-caret"></span><span class="dna-group-label">' + esc(r.pre === '#' ? '(other)' : r.pre) + '</span> <span class="muted" style="font-size:.76rem">(' + preCount[r.pre] + ')</span></td>';
        r.tr.parentNode.insertBefore(h, r.tr);
      }
      if (r.blk && r.blk !== lastBlk) {
        lastBlk = r.blk; var bi = blkInfo[r.blk], lo = bi.block === 0 ? 1 : bi.block * bi.size, hi = bi.block * bi.size + bi.size - 1, pj = projOf(tab, bi.prefix, bi.block);
        var bh = document.createElement('tr'); bh.className = 'dna-group-row dgp-h b'; bh.setAttribute('data-gp', r.pre); bh.setAttribute('data-k', 'b:' + r.blk);
        var td = document.createElement('td'); td.colSpan = cols;
        td.innerHTML = '<span class="dgp-caret"></span><b>' + esc(bi.prefix) + '</b> <span class="dgp-range">' + lo + '\u2013' + hi + '</span> <span class="muted" style="font-size:.76rem">(' + bi.n + ')</span>';
        if (_dna.editMode) {
          var inp = document.createElement('input'); inp.type = 'text'; inp.className = 'dna-input dgp-proj'; inp.setAttribute('list', 'global-projects'); inp.placeholder = 'Project for ' + lo + '\u2013' + hi; inp.value = pj; inp.setAttribute('aria-label', 'Project for ' + bi.prefix + ' ' + lo + ' to ' + hi);
          inp.addEventListener('click', function (e) { e.stopPropagation(); });
          inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); inp.blur(); } else if (e.key === 'Escape') { e.stopPropagation(); inp.value = pj; inp.blur(); } });
          inp.addEventListener('change', function () { setBlockProject(tab, bi, inp.value.trim(), pj); });
          td.appendChild(inp);
          [['empty', 'Fill empty', bi.empty], ['all', 'Set all', bi.off]].forEach(function (d) {
            var b = document.createElement('button'); b.type = 'button'; b.className = 'dgp-b'; b.textContent = d[1] + ' (' + (pj ? d[2] : 0) + ')'; b.disabled = !pj || !d[2];
            b.title = d[0] === 'empty' ? 'Write this project into the entries of this hundred that have none' : 'Write this project into every entry of this hundred';
            b.addEventListener('click', function (e) { e.stopPropagation(); applyBlock(tab, bi, d[0]); }); td.appendChild(b);
          });
        } else if (pj) { td.appendChild(document.createTextNode('  \u2192 ')); var bd = document.createElement('span'); bd.className = 'dna-project-badge'; bd.textContent = pj; td.appendChild(bd); }
        else td.appendChild(document.createElement('span')).textContent = '  (no project chosen)';
        bh.appendChild(td); r.tr.parentNode.insertBefore(bh, r.tr);
      }
    });
    Array.prototype.forEach.call(tbl.querySelectorAll('tr.dgp-h'), function (h) {
      h.addEventListener('click', function () { var k = h.getAttribute('data-k'); col[k] = !col[k]; if (!col[k]) delete col[k]; savePref(); applyCollapse(tbl, tab); });
    });
    applyCollapse(tbl, tab);
  }
  function applyCollapse(tbl, tab) {
    var col = collapsed(tab);
    Array.prototype.forEach.call(tbl.querySelectorAll('tbody tr'), function (tr) {
      var gp = tr.getAttribute('data-gp'); if (gp == null) return;
      var isHead = tr.classList.contains('dgp-h'), isP = isHead && tr.classList.contains('p'), gb = tr.getAttribute('data-gb');
      var hide = isP ? false : !!(col['p:' + gp] || (gb && col['b:' + gb] && !isHead));
      tr.classList.toggle('dgp-hide', hide);
      if (isHead) { var key = tr.getAttribute('data-k'); tr.querySelector('.dgp-caret').textContent = col[key] ? '\u25B8' : '\u25BE'; }
    });
  }
  async function setBlockProject(tab, bi, project, previous) {
    if (project === previous) return;
    try { await api('PUT', '/api/dna/blocks/project', { tbl: TABS[tab][1], prefix: bi.prefix, block: bi.block, project: project }); } catch (e) { toast('Could not save: ' + errMsg(e), true); rerender(); return; }
    BL.proj[TABS[tab][1] + '|' + bi.prefix + '|' + bi.block] = project; if (!project) delete BL.proj[TABS[tab][1] + '|' + bi.prefix + '|' + bi.block];
    rerender();
    undo('Project for ' + bi.prefix + ' ' + (bi.block === 0 ? 1 : bi.block * bi.size) + '\u2013' + (bi.block * bi.size + bi.size - 1) + ' set to ' + (project || 'nothing'), async function () {
      try { await api('PUT', '/api/dna/blocks/project', { tbl: TABS[tab][1], prefix: bi.prefix, block: bi.block, project: previous || '' }); BL.proj[TABS[tab][1] + '|' + bi.prefix + '|' + bi.block] = previous || ''; if (!previous) delete BL.proj[TABS[tab][1] + '|' + bi.prefix + '|' + bi.block]; } catch (e) { toast('Could not undo: ' + errMsg(e), true); }
      rerender();
    });
  }
  async function applyBlock(tab, bi, mode) {
    var res; try { res = await api('POST', '/api/dna/blocks/apply', { tbl: TABS[tab][1], prefix: bi.prefix, mode: mode, block: bi.block, execute: true }); } catch (e) { toast('Could not fill: ' + errMsg(e), true); return; }
    var ch = res.changes || []; if (!ch.length) { toast('Nothing to change.'); return; }
    _dnaRefresh();
    undo('Set the project of ' + ch.length + ' ' + (ch.length === 1 ? 'entry' : 'entries') + ' in ' + bi.prefix + ' ' + (bi.block === 0 ? 1 : bi.block * bi.size) + '\u2013' + (bi.block * bi.size + bi.size - 1), async function () {
      try { await api('POST', '/api/dna/set-projects', { table: TABS[tab][1], items: ch.map(function (c) { return { id: c.id, project: c.old_project || '' }; }) }); toast('Put back: ' + ch.length + ' project(s) restored.'); } catch (e) { toast('Could not undo: ' + errMsg(e), true); }
      _dnaRefresh();
    });
  }

  /* ---------- run after every draw ---------- */
  function decorate() {
    if (S.view !== 'import_data' || !TABS[_dna.tab]) return;
    injectToolbar();
    if (!BL.loaded && !BL.loading) loadBlocks();
    var tab = _dna.tab, tbl = document.querySelector('.dna-table'); if (!tbl || tbl.getAttribute('data-dem')) return;
    tbl.setAttribute('data-dem', tab);                            // marked first, so the changes below do not start another pass
    var rows = rowsOf(tbl, tab), heads = headerTexts(tbl); if (!rows.length) return;
    showInherited(tbl, tab, rows, heads);
    if (_dna.editMode) decorateEdit(tbl, tab, rows, heads);
    decorateGroups(tbl, tab, rows);
  }
  var pending = false;
  new MutationObserver(function () { if (pending) return; pending = true; requestAnimationFrame(function () { pending = false; try { decorate(); } catch (e) { if (window.console) console.warn('dna-edit-mode:', e && e.message ? e.message : e); } }); }).observe(document.body, { childList: true, subtree: true });

  /* a project filter should also find entries that only inherit the project from their hundred */
  var oFilter = _dnaFilterByProject;
  _dnaFilterByProject = function (list) {
    var proj = _dna.filter && _dna.filter.project, tab = _dna.tab;
    if (!proj || !BL.loaded || !TABS[tab]) return oFilter.apply(this, arguments);
    return list.filter(function (it) { var p = (it.project || '').trim(); return p === proj || (!p && derived(tab, it) === proj); });
  };

  var oSV = setView;
  setView = function (v) { if (v !== 'import_data') { _dna.editMode = false; if (window._dnaUndo) window._dnaUndo.clear(); } return oSV.apply(this, arguments); };
  window._demState = function () { return { blocks: BL, pref: PREF }; };
})();
/* END (dna-edit-mode) */

/* BEGIN (dna-stock) */
(function () {
  if (typeof _dnaStockCell !== 'function' || typeof _dnaBulkBar !== 'function' || typeof _dnaStockCycle !== 'function' || typeof _dna === 'undefined' || typeof api !== 'function') { if (window.console) console.warn('dna-stock: not installed, a DNA manager function is missing'); return; }
  /* Stock status: the three small circles (DNA / Glycerol / Verified) become ONE rectangle split into segments, larger, each segment carrying its letter and its colour
     (blue not made / on order, green have, amber low, red out, grey not set). Clicking a segment still cycles that light, exactly as the circle did.
     BULK: the options bar gets "Set stock": choose the light (or all three), choose the state, Apply to the ticked rows. It can be undone from the floating Undo. */
  var LETTER = { stock_dna: 'D', stock_glycerol: 'G', stock_verified: 'V' };
  var FIELDS = { primers: ['stock_dna'], plasmids: ['stock_dna', 'stock_glycerol', 'stock_verified'], gblocks: ['stock_dna'], kitParts: ['stock_dna', 'stock_glycerol', 'stock_verified'], parts: ['stock_dna', 'stock_glycerol', 'stock_verified'] };
  var LIST = { primers: function () { return _dna.primers; }, plasmids: function () { return _dna.plasmids; }, gblocks: function () { return _dna.gblocks; }, kitParts: function () { return _dna.kitParts; }, parts: function () { return _dna.parts; } };
  (function css() {
    if (document.getElementById('dsr-css')) return; var st = document.createElement('style'); st.id = 'dsr-css';
    st.textContent = '.dsr{display:inline-flex;vertical-align:middle;border-radius:7px;overflow:hidden;border:1px solid rgba(0,0,0,.12);box-shadow:0 1px 2px rgba(0,0,0,.08)}' +
      '.dsr-s{display:flex;align-items:center;justify-content:center;width:30px;height:24px;font:700 .72rem var(--sans,sans-serif);cursor:pointer;user-select:none;-webkit-user-select:none;border-left:2px solid #fff}.dsr-s:first-child{border-left:0}' +
      '.dsr-s:hover{filter:brightness(1.12)}.dsr-s:focus-visible{outline:2px solid #2f4a38;outline-offset:-2px}' +
      '.dsr-s.s-none{background:#e6e1d8;color:#8f8678}.dsr-s.s-blue{background:#4682B4;color:#fff}.dsr-s.s-green{background:#5b7a5e;color:#fff}.dsr-s.s-amber{background:#d4a017;color:#2e2400}.dsr-s.s-red{background:#c0392b;color:#fff}' +
      '@media (max-width:640px){.dsr-s{width:36px;height:34px;font-size:.85rem}}';
    document.head.appendChild(st);
  })();
  _dnaStockCell = function (endpoint, item, fields) {
    var h = '<span class="dsr" role="group" aria-label="Stock status">';
    fields.forEach(function (f) {
      var v = item[f] || '', title = (_dnaStockLabels[f] || f) + ': ' + (_dnaStockTitles[v] || 'Not set') + ' (click to change)';
      h += '<span class="dsr-s ' + (v ? 's-' + v : 's-none') + '" role="button" tabindex="0" title="' + esc(title) + '" aria-label="' + esc(title) + '" onkeydown="if(event.key===\'Enter\'||event.key===\' \'){event.preventDefault();this.click()}" ' +
           'onclick="event.stopPropagation();_dnaStockCycle(\'' + endpoint + '\',' + item.id + ',\'' + f + '\',\'' + v + '\')">' + (LETTER[f] || '?') + '</span>';
    });
    return h + '</span>';
  };

  var oBar = _dnaBulkBar;
  _dnaBulkBar = function (tab, endpoint) {
    var h = oBar.apply(this, arguments); if (!h) return h;
    try {
      var fs = FIELDS[tab] || ['stock_dna'], g = '<div class="dna-bulk-group">';
      if (fs.length > 1) {
        g += '<select id="dna-bulk-stockf-' + tab + '" class="dna-input dna-bulk-select" title="Which stock light to set">';
        fs.forEach(function (f) { g += '<option value="' + f + '">' + esc(_dnaStockLabels[f] || f) + '</option>'; });
        g += '<option value="__all__">All three</option></select>';
      }
      g += '<select id="dna-bulk-stocks-' + tab + '" class="dna-input dna-bulk-select" title="The state to give the ticked rows"><option value="">Set stock\u2026</option>' +
           '<option value="blue">\uD83D\uDD35 Not made / on order</option><option value="green">\uD83D\uDFE2 Have / arrived</option><option value="amber">\uD83D\uDFE1 Low / running out</option><option value="red">\uD83D\uDD34 Out / failed</option><option value="__clear__">Clear (not set)</option></select>' +
           '<button type="button" class="btn btn-sm dna-bulk-apply" onclick="_dnaBulkStock(\'' + tab + '\',\'' + endpoint + '\')">Apply</button></div>';
      var marker = '<button class="btn btn-sm" style="background:#c0392b', i = h.indexOf(marker);
      if (i >= 0) h = h.slice(0, i) + g + h.slice(i);
    } catch (e) { /* the bar without the stock group */ }
    return h;
  };
  window._dnaBulkStock = async function (tab, endpoint) {
    if (_dnaSelCount(tab) === 0) { toast('Tick some rows first (or use Select all shown).', true); return; }
    var ss = document.getElementById('dna-bulk-stocks-' + tab), val = ss ? ss.value : ''; if (!val) { toast('Choose a stock state first.', true); return; }
    var fsel = document.getElementById('dna-bulk-stockf-' + tab), pick = fsel ? fsel.value : 'stock_dna';
    var fields = pick === '__all__' ? (FIELDS[tab] || ['stock_dna']) : [pick], value = val === '__clear__' ? '' : val;
    var list = (LIST[tab] ? LIST[tab]() : []) || [], ids = Object.keys(_dna.selected[tab]).map(Number), old = {}, changed = [], errors = 0;
    for (var i = 0; i < ids.length; i++) {
      var it = list.filter(function (x) { return x.id === ids[i]; })[0], body = {}, was = {}, any = false;
      fields.forEach(function (f) { var cur = it ? (it[f] || '') : ''; was[f] = cur; if (cur !== value) { body[f] = value; any = true; } });
      if (!any) continue;
      try { await api('PUT', '/api/' + endpoint + '/' + ids[i], body); old[ids[i]] = was; changed.push(ids[i]); if (it) Object.keys(body).forEach(function (f) { it[f] = value; }); } catch (e) { errors++; }
    }
    if (errors) toast(errors + ' item(s) failed to update.', true);
    else toast(changed.length ? changed.length + ' item(s) updated.' : 'Nothing to change: they already have that.');
    if (!changed.length) return;
    _dnaRefresh();
    if (window._dnaUndo) window._dnaUndo.push('Set stock on ' + changed.length + (changed.length === 1 ? ' entry' : ' entries'), async function () {
      for (var k = 0; k < changed.length; k++) { try { await api('PUT', '/api/' + endpoint + '/' + changed[k], old[changed[k]]); } catch (e) { toast('Could not undo one of them.', true); } }
      _dnaRefresh();
    });
  };
})();
/* END (dna-stock) */

/* BEGIN (dna-edit-log) */
(function () {
  if (typeof api !== 'function' || typeof _dna === 'undefined') { if (window.console) console.warn('dna-edit-log: not installed, api() or _dna is missing'); return; }
  /* Edits made to DNA in the DNA manager are written into the day's DNA tab (and so into the Work log's copy-from-workflow), next to the saves from Cloning.
     Everything the DNA manager does to an entry goes through api(), so this wraps api(): a PUT, DELETE or POST on a DNA route is compared with the entry as it was
     in the list a moment before, and one plain line is made for what changed ("MR5 (primer): project (none) -> ProjA"). The renumbering, fill and undo routes get a line of
     their own. Lines are queued and sent together after a short pause (one request for a bulk edit), and the server puts a spell of edits into ONE block. */
  var EP = { primers: ['primers', 'primer'], plasmids: ['plasmids', 'plasmid'], gblocks: ['gblocks', 'gBlock'], 'kit-parts': ['kitParts', 'kit part'], parts: ['parts', 'part'] };
  var LABEL = { use: 'use', project: 'project', subcategory: 'subcategory', box_number: 'box #', box_location: 'box', glycerol_location: 'glycerol box', stock_dna: 'DNA stock', stock_glycerol: 'glycerol stock', stock_verified: 'verified',
                supplier: 'supplier', order_id: 'order ID', kit_name: 'kit', part_type: 'type', description: 'description', notes: 'notes', resistance: 'resistance', private: 'archived', tm: 'Tm' };
  var STOCK = { '': 'not set', blue: 'not made / on order', green: 'have', amber: 'low', red: 'out' };
  var SKIP = { id: 1, created: 1, updated: 1, gb_file: 1, length: 1, gc: 1, import_id: 1, tm_polymerase: 1 };
  var oApi = api, Q = [], T0 = null, timer = 0;
  function two(n) { return String(n).padStart(2, '0'); }
  function now() { var d = new Date(); return { date: d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()), time: two(d.getHours()) + ':' + two(d.getMinutes()) }; }
  function flush() {
    clearTimeout(timer); timer = 0; if (!Q.length) return;
    var lines = Q.splice(0, Q.length), t = T0 || now(); T0 = null;
    oApi('POST', '/api/dna-log/edit', { date: t.date, time: t.time, lines: lines }).catch(function () { /* a logging problem never matters */ });
  }
  function push(lines) {
    lines = (lines || []).filter(Boolean); if (!lines.length) return;
    if (!Q.length) T0 = now(); Array.prototype.push.apply(Q, lines);
    clearTimeout(timer); timer = setTimeout(flush, 900);
  }
  window.addEventListener('pagehide', function () {                      // do not lose what is still queued when the page closes
    if (!Q.length) return; var t = T0 || now(), blob = new Blob([JSON.stringify({ date: t.date, time: t.time, lines: Q.splice(0, Q.length) })], { type: 'application/json' });
    try { navigator.sendBeacon('/api/dna-log/edit', blob); } catch (e) { /* lost */ }
  });
  function show(f, v) {
    if (f.indexOf('stock_') === 0) return STOCK[v == null ? '' : v] || String(v);
    if (v == null || v === '') return '(none)'; v = String(v); return v.length > 60 ? v.slice(0, 57) + '\u2026' : v;
  }
  function route(path) { var m = /^\/api\/(primers|plasmids|gblocks|kit-parts|parts)(?:\/(\d+))?$/.exec(path); return m ? { ep: m[1], id: m[2] ? parseInt(m[2], 10) : null } : null; }
  function oldOf(ep, id) { var l = _dna[EP[ep][0]] || [], it = null; l.forEach(function (x) { if (x.id === id) it = x; }); return it ? Object.assign({}, it) : null; }
  function putLine(ep, old, body) {
    var bits = [];
    Object.keys(body || {}).forEach(function (f) {
      if (SKIP[f] || typeof body[f] === 'object') return;
      var a = old[f] == null ? '' : String(old[f]), b = body[f] == null ? '' : String(body[f]); if (a === b) return;
      if (f === 'name') bits.push('renamed to ' + b);
      else if (f === 'sequence') bits.push('sequence changed (' + a.replace(/\s/g, '').length + ' to ' + b.replace(/\s/g, '').length + ' nt)');
      else bits.push((LABEL[f] || f) + ' ' + show(f, a) + ' \u2192 ' + show(f, b));
    });
    return bits.length ? old.name + ' (' + EP[ep][1] + '): ' + bits.join('; ') : '';
  }
  function names(ch, n) { return ch.slice(0, n).map(function (c) { return c.old_name + '\u2192' + c.new_name; }).join(', ') + (ch.length > n ? ', \u2026' : ''); }

  api = async function (method, path, body) {
    var m = String(method || 'GET').toUpperCase(), p = String(path || ''), r = null, old = null;
    if (m === 'PUT' || m === 'DELETE' || m === 'POST') { r = route(p); if (r && r.id && m !== 'POST') old = oldOf(r.ep, r.id); }
    var res = await oApi.apply(this, arguments);
    try {
      if (r && m === 'PUT' && old) push([putLine(r.ep, old, body)]);
      else if (r && m === 'DELETE' && old) push(['deleted ' + old.name + ' (' + EP[r.ep][1] + ')']);
      else if (r && m === 'POST' && !r.id && res && res.name) push(['added ' + res.name + ' (' + EP[r.ep][1] + ')']);
      else if (m === 'POST' && p === '/api/dna/reorder' && body && body.execute && res && res.changes && res.changes.length) {
        var mv = res.changes.filter(function (c) { return c.id === body.id; })[0], fo = res.changes.filter(function (c) { return c.new_project != null && c.new_project !== c.old_project; }).length;
        push(['Moved ' + (mv ? mv.old_name + ' to ' + mv.new_name : 'an entry') + ': ' + res.changes.length + ' renamed (' + names(res.changes, 4) + ')' + (fo ? '; ' + fo + ' project' + (fo === 1 ? '' : 's') + ' followed the numbers' : '')]);
      } else if (m === 'POST' && p === '/api/dna/rename-batch' && body && body.renames) push(['Undid a move: ' + body.renames.length + ' name' + (body.renames.length === 1 ? '' : 's') + ' put back']);
      else if (m === 'POST' && p === '/api/dna/set-projects' && body && body.items) push(['Put back the project of ' + body.items.length + ' entr' + (body.items.length === 1 ? 'y' : 'ies')]);
      else if (m === 'POST' && p === '/api/dna/blocks/apply' && body && body.execute && res && res.count) push(['Filled the project ' + ((res.changes && res.changes[0] && res.changes[0].new_project) || '') + ' into ' + res.count + ' ' + body.prefix + ' entr' + (res.count === 1 ? 'y' : 'ies') + (body.mode === 'all' ? ' (all of them)' : ' (the empty ones)')]);
      else if (m === 'PUT' && p === '/api/dna/blocks/project' && body) {
        var st = window._demState ? window._demState() : null, cfg = st && st.blocks && st.blocks.cfg[body.tbl + '|' + body.prefix], size = (cfg && cfg.size) || 100;
        push([body.prefix + ' ' + (body.block === 0 ? 1 : body.block * size) + '\u2013' + (body.block * size + size - 1) + ': project ' + (body.project ? 'set to ' + body.project : 'cleared')]);
      } else if (m === 'POST' && p === '/api/dna/reindex' && body && body.execute && res && res.changes && res.changes.length) push(['Renumbered ' + res.changes.length + ' ' + body.prefix + ' entr' + (res.changes.length === 1 ? 'y' : 'ies') + ' (reindex)']);
    } catch (e) { /* the edit itself went through; only its log line is missing */ }
    return res;
  };
  window._dnaEditLogFlush = flush;
})();
/* END (dna-edit-log) */

/* BEGIN (dna-tm) */
(function () {
  if (typeof _dnaBulkBar !== 'function' || typeof _dnaSelCount !== 'function' || typeof _dnaRefresh !== 'function' || typeof _dna === 'undefined' || typeof api !== 'function') { if (window.console) console.warn('dna-tm: not installed, a DNA manager function is missing'); return; }
  /* Primers tab, options bar: "Calculate Tm" for the ticked primers. It uses the Tm Calculator's engine on the polymerase chosen beside the button, works out a primer with a lower-case
     tail on its binding (upper-case) part only, stores the number and the polymerase in the Tm column's record, and says what it skipped and which primers could fold back on themselves.
     It can be undone from the floating Undo, and it is written to the DNA tab like any other edit. */
  var POLY = [{ id: 'q5', name: 'Q5 High-Fidelity' }], KEY = 'lab_tm_poly';
  function chosen() { try { return localStorage.getItem(KEY) || 'q5'; } catch (e) { return 'q5'; } }
  api('GET', '/api/tm/polymerases').then(function (r) { if (r && r.items && r.items.length) POLY = r.items.map(function (p) { return { id: p.id, name: p.name }; }); }, function () { /* the Q5 default */ });
  var oBar = _dnaBulkBar;
  _dnaBulkBar = function (tab, endpoint) {
    var h = oBar.apply(this, arguments); if (!h || tab !== 'primers') return h;
    try {
      var cur = chosen(), g = '<div class="dna-bulk-group"><select id="dna-bulk-tmpoly" class="dna-input dna-bulk-select" title="Polymerase to calculate Tm for" onchange="_dnaTmRemember(this.value)">';
      POLY.forEach(function (p) { g += '<option value="' + esc(p.id) + '"' + (p.id === cur ? ' selected' : '') + '>' + esc(p.name) + '</option>'; });
      g += '</select><button type="button" class="btn btn-sm dna-bulk-apply" title="Work out Tm for the ticked primers and keep it in the Tm column" onclick="_dnaBulkTm()">Calculate Tm</button></div>';
      var marker = '<button class="btn btn-sm" style="background:#c0392b', i = h.indexOf(marker);
      if (i >= 0) h = h.slice(0, i) + g + h.slice(i);
    } catch (e) { /* the bar without the Tm group */ }
    return h;
  };
  window._dnaTmRemember = function (v) { try { localStorage.setItem(KEY, v); } catch (e) { /* this visit only */ } };
  window._dnaBulkTm = async function () {
    if (_dnaSelCount('primers') === 0) { toast('Tick some rows first (or use Select all shown).', true); return; }
    var sel = document.getElementById('dna-bulk-tmpoly'), poly = sel ? sel.value : 'q5', ids = Object.keys(_dna.selected.primers).map(Number), res;
    var before = {}; (_dna.primers || []).forEach(function (p) { if (ids.indexOf(p.id) >= 0) before[p.id] = { tm: p.tm == null ? null : p.tm, tm_polymerase: p.tm_polymerase || null }; });
    try { res = await api('POST', '/api/dna/calc-tm', { ids: ids, polymerase: poly }); } catch (e) { toast('Could not calculate: ' + (e && e.message ? e.message : e), true); return; }
    var rows = res.results || [], fold = rows.filter(function (r) { return (r.hairpin_tm != null && r.hairpin_tm >= 40) || (r.homodimer_tm != null && r.homodimer_tm >= 40); }).length;
    rows.forEach(function (r) { (_dna.primers || []).forEach(function (p) { if (p.id === r.id && !r.skipped) { p.tm = r.tm; p.tm_polymerase = r.polymerase; } }); });
    var msg = 'Tm calculated for ' + res.updated + ' primer' + (res.updated === 1 ? '' : 's') + ' (' + res.polymerase + ')';
    if (res.skipped) msg += '. Skipped ' + res.skipped + ': ' + rows.filter(function (r) { return r.skipped; }).slice(0, 3).map(function (r) { return r.name + ' (' + r.skipped + ')'; }).join(', ') + (res.skipped > 3 ? ', \u2026' : '');
    if (fold) msg += '. ' + fold + ' could fold back on themselves (hairpin or self-dimer Tm of 40 \u00B0C or more)';
    toast(msg + '.', !!res.skipped && !res.updated);
    if (!res.updated) return;
    _dnaRefresh();
    api('POST', '/api/dna-log/edit', { lines: ['Calculated Tm (' + res.polymerase + ') for ' + res.updated + ' primer' + (res.updated === 1 ? '' : 's')], date: (function () { var d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); })(), time: (function () { var d = new Date(); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); })() }).catch(function () { /* the log is optional */ });
    if (window._dnaUndo) window._dnaUndo.push('Calculated Tm for ' + res.updated + ' primer' + (res.updated === 1 ? '' : 's'), async function () {
      try { await api('POST', '/api/dna/set-tm', { items: rows.filter(function (r) { return !r.skipped; }).map(function (r) { return { id: r.id, tm: r.old_tm == null ? null : r.old_tm, tm_polymerase: r.old_polymerase || null }; }) }); toast('Put back: the Tm values are as they were.'); } catch (e) { toast('Could not undo: ' + (e && e.message ? e.message : e), true); }
      _dnaRefresh();
    });
  };
})();
/* END (dna-tm) */

/* BEGIN (dna-pairs) */
(function () {
  if (typeof _dna === 'undefined' || typeof api !== 'function' || typeof _dnaBulkBar !== 'function' || typeof _dnaSelCount !== 'function' || typeof _dnaRefresh !== 'function' || typeof _dnaSetTab !== 'function') { if (window.console) console.warn('dna-pairs: not installed, a DNA manager function is missing'); return; }
  /* DNA manager: primer PAIRS and TEST COMPLEXITY (dna-pairs).
     PAIRS: a Pairs tab (added to the tab bar by watching the page, like Pending) lists pairs of primers that amplify a region of ONE plasmid: region size, product size
     (with tails), each primer's Tm on the polymerase you choose, the Tm difference and the annealing temperature. "Make pair" appears in the options bar on the Primers tab
     when exactly two primers are ticked; it lists the plasmids both primers bind (forward / reverse is worked out from where they bind). A primer can be in several pairs.
     "Load into Cloning" opens the plasmid with both primers in the iPCR panel, as a piece in Gibson Simulate, and on the map (the pairs-cloning block in cloning.js).
     TEST COMPLEXITY: in the options bar of Primers, gBlocks and Parts (and on each pair): hairpin / self-dimer / forward x reverse dimer for primers, a synthesis screen
     (GC, runs, repeats, hairpins) for gBlocks and parts. Read-only. Pair edits go to the DNA edit log and can be undone from the floating Undo. */
  var KEY = 'lab_tm_poly';
  var P = { items: null, loading: false, q: '', plasmid: '', poly: 'q5', polys: [{ id: 'q5', name: 'Q5 High-Fidelity' }], editing: null, msg: '' };
  try { P.poly = localStorage.getItem(KEY) || 'q5'; } catch (e) { /* q5 */ }
  var LV = { ok: ['#5b7a5e', 'ok'], info: ['#8a7f72', 'note'], watch: ['#b9770e', 'watch'], problem: ['#c0392b', 'problem'] };
  function E(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function N(n) { return n == null ? '' : Number(n).toLocaleString(); }
  function errText(e) { var m = (e && e.message) ? e.message : String(e); try { var j = JSON.parse(m); if (j && j.detail) return typeof j.detail === 'string' ? j.detail : JSON.stringify(j.detail); } catch (x) { /* plain text */ } return m; }
  function say(m, bad) { if (typeof toast === 'function') toast(m, !!bad); }
  function polyName() { var p = P.polys.filter(function (x) { return x.id === P.poly; })[0]; return p ? p.name : P.poly; }
  function stamp() { var d = new Date(), z = function (n) { return String(n).padStart(2, '0'); }; return { date: d.getFullYear() + '-' + z(d.getMonth() + 1) + '-' + z(d.getDate()), time: z(d.getHours()) + ':' + z(d.getMinutes()) }; }
  function logLines(lines) { var t = stamp(); api('POST', '/api/dna-log/edit', { date: t.date, time: t.time, lines: lines }).catch(function () { /* the log is optional */ }); }
  function undo(label, fn) { if (window._dnaUndo) window._dnaUndo.push(label, async function () { await fn(); logLines(['Undone: ' + label]); }); }
  api('GET', '/api/tm/polymerases').then(function (r) { if (r && r.items && r.items.length) { P.polys = r.items.map(function (p) { return { id: p.id, name: p.name }; }); } }, function () { /* the Q5 default */ });

  function styles() {
    if (document.getElementById('dpr-styles')) return;
    var st = document.createElement('style'); st.id = 'dpr-styles';
    st.textContent = '.dpr-card{border:1px solid #e5dfd4;border-radius:6px;background:#fff;padding:.55rem .7rem;margin-bottom:.45rem}.dpr-card.dpr-bad{border-color:#e8b4b0;background:#fdf7f6}' +
      '.dpr-head{display:flex;align-items:baseline;gap:.5rem;flex-wrap:wrap}.dpr-name{font-weight:600;color:#3d352c;overflow-wrap:anywhere}.dpr-dim{font-size:.74rem;color:#8a7f72}' +
      '.dpr-prim{font-size:.76rem;color:#4a4139;margin:.3rem 0;line-height:1.55;overflow-wrap:anywhere}.dpr-chips{display:flex;flex-wrap:wrap;gap:.35rem;margin:.3rem 0}' +
      '.dpr-chip{border:1px solid #e5dfd4;border-radius:5px;padding:.2rem .5rem;background:#faf8f4;font-size:.74rem;color:#4a4139;line-height:1.35}.dpr-chip b{font-size:.86rem;color:#2f2a24}.dpr-chip small{display:block;font-size:.64rem;letter-spacing:.06em;text-transform:uppercase;color:#8a7f72;font-weight:600}' +
      '.dpr-chip.dpr-amber{border-color:#e8c27a;background:#fdf5e6}.dpr-warn{font-size:.74rem;color:#8a6d3b;margin:.15rem 0}.dpr-err{font-size:.76rem;color:#a52a1f;margin:.2rem 0}' +
      '.dpr-btn{padding:.25rem .6rem;font-size:.72rem;border-radius:4px;cursor:pointer;background:#fff;font-family:inherit;border:1px solid #d5cec0;color:#4a4139}.dpr-btn:disabled{opacity:.45;cursor:default}.dpr-row{display:flex;gap:.35rem;flex-wrap:wrap;align-items:center;margin-top:.35rem}' +
      '.dpr-in{padding:.28rem .4rem;border:1px solid #d5cec0;border-radius:3px;font-size:.78rem;box-sizing:border-box;min-width:0;font-family:inherit;background:#fff}.dpr-lab{font-size:.64rem;letter-spacing:.08em;text-transform:uppercase;color:#8a7f72;font-weight:600;margin:.4rem 0 .15rem}' +
      '.dpr-edit{margin-top:.4rem;padding:.55rem .65rem;background:#faf8f4;border:1px solid #e5dfd4;border-radius:5px}.dpr-edit .dpr-in{width:100%}' +
      '#dpr-modal{position:fixed;inset:0;z-index:7200;background:rgba(40,34,26,.45);display:flex;align-items:flex-start;justify-content:center;overflow:auto;padding:4vh .6rem}' +
      '#dpr-box{background:#fffdf9;border:1px solid #d5cec0;border-radius:8px;max-width:780px;width:100%;padding:.9rem 1rem;box-shadow:0 8px 30px rgba(0,0,0,.25);box-sizing:border-box}' +
      '.dpr-badge{display:inline-block;border-radius:10px;padding:.02rem .5rem;font-size:.68rem;font-weight:700;color:#fff;letter-spacing:.03em}.dpr-pre{margin:.2rem 0;padding:.4rem .5rem;background:#faf8f4;border:1px solid #e8e2d8;border-radius:4px;font-family:ui-monospace,Menlo,Consolas,monospace;font-size:.7rem;line-height:1.3;overflow-x:auto;white-space:pre}' +
      '.dpr-find{font-size:.76rem;color:#4a4139;line-height:1.5;padding:.15rem 0;border-top:1px solid #f0ebe3}@media (max-width:640px){.dpr-btn{min-height:36px}.dpr-in{min-height:36px;font-size:16px}#dpr-box{padding:.7rem}}';
    document.head.appendChild(st);
  }

  /* ---- data ---- */
  async function load() {
    P.loading = true;
    try { var r = await api('GET', '/api/dna/pairs?polymerase=' + encodeURIComponent(P.poly)); P.items = r.items || []; P.msg = ''; }
    catch (e) { if (!P.items) P.items = []; P.msg = 'Could not load the pairs: ' + errText(e); }
    P.loading = false;
    if (typeof window._pairCacheClear === 'function') window._pairCacheClear();
  }
  function item(id) { return (P.items || []).filter(function (x) { return x.id === id; })[0]; }
  function plasmidList() { return (_dna.plasmids || []).slice(); }
  function primerOf(id) { return (_dna.primers || []).filter(function (p) { return p.id === id; })[0]; }

  /* ---- the Pairs tab ---- */
  function chips(a) {
    if (!a || !a.ok) return '';
    var h = '<div class="dpr-chips">';
    h += '<div class="dpr-chip"><small>Region</small><b>' + N(a.region_bp) + ' bp</b> <span class="dpr-dim">bases ' + N(a.region.start) + '\u2013' + N(a.region.end) + (a.region.wraps ? ' (across the origin)' : '') + '</span></div>';
    if (a.product_bp !== a.region_bp) h += '<div class="dpr-chip"><small>Product with tails</small><b>' + N(a.product_bp) + ' bp</b></div>';
    if (a.tm_fwd != null && a.tm_rev != null) {
      h += '<div class="dpr-chip"><small>Tm ' + E(polyName()) + '</small><b>' + a.tm_fwd + ' / ' + a.tm_rev + ' \u00B0C</b></div>';
      h += '<div class="dpr-chip' + (a.tm_diff > 3 ? ' dpr-amber' : '') + '"><small>Tm difference</small><b>' + a.tm_diff + ' \u00B0C</b></div>';
      h += '<div class="dpr-chip"><small>Annealing temp</small><b>' + a.ta + ' \u00B0C</b></div>';
    } else h += '<div class="dpr-chip dpr-amber"><small>Tm</small>not worked out (ambiguity codes or a binding part under 8 nt)</div>';
    return h + '</div>';
  }
  function primerLine(w, name, info, seqLen, swapped) {
    if (!info || info.anneal_len == null) return '<b>' + w + '</b> ' + E(name || '(deleted primer)');
    var asFwd = (w === 'F') !== !!swapped, arrow = asFwd ? '\u2192' : '\u2190';
    return '<b>' + w + '</b> ' + E(name) + ' ' + arrow + ' <span class="dpr-dim">' + info.anneal_len + ' nt anneal' + (info.tail_len ? ' + ' + info.tail_len + ' nt tail' : '') + (info.mismatches ? ', ' + info.mismatches + ' mismatch' + (info.mismatches > 1 ? 'es' : '') : '') + ', Tm ' + (info.tm == null ? '?' : info.tm + ' \u00B0C') + '</span>';
  }
  function cardHtml(it) {
    var a = it.analysis || {}, bad = !a.ok, pl = it.plasmid_name;
    var h = '<div class="dpr-card' + (bad ? ' dpr-bad' : '') + '" data-pid="' + it.id + '"><div class="dpr-head"><span class="dpr-name">' + E(it.name) + '</span>';
    h += '<span class="dpr-dim">on ' + (pl ? '<a href="#" onclick="_dprOpenPlasmid(' + it.plasmid_id + ');return false;" style="color:#4682B4">' + E(pl) + '</a>' : '<i>(deleted plasmid)</i>') + (a.plasmid_bp ? ' \u00B7 ' + N(a.plasmid_bp) + ' bp ' + (a.circular ? 'circular' : 'linear') : '') + '</span>';
    if (it.project) h += '<span class="dpr-dim">\u00B7 ' + E(it.project) + '</span>';
    if (it.use) h += '<span class="dpr-dim">\u00B7 ' + E(it.use) + '</span>';
    h += '</div><div class="dpr-prim">' + primerLine('F', it.fwd_name, a.fwd, null, a.swapped) + '<br>' + primerLine('R', it.rev_name, a.rev, null, a.swapped) + '</div>';
    h += chips(a);
    if (bad) h += '<div class="dpr-err">Not checked: ' + E(a.error || 'unknown problem') + '</div>';
    if (a.ok && a.swapped) h += '<div class="dpr-warn">\u21C5 The primer saved as forward primes the other strand of this plasmid. <a href="#" onclick="_dprSwap(' + it.id + ');return false;" style="color:#8a6d3b">Swap them</a></div>';
    (a.warnings || []).forEach(function (w) { h += '<div class="dpr-warn">\u26A0\uFE0F ' + E(w) + '</div>'; });
    if (it.notes) h += '<div class="dpr-dim" style="margin:.2rem 0;white-space:pre-wrap">' + E(it.notes) + '</div>';
    var canLoad = a.ok || (a.error && a.error.indexOf('deleted') < 0 && it.plasmid_name);
    h += '<div class="dpr-row"><button type="button" class="dpr-btn" style="color:#fff;background:#5b7a5e;border-color:#5b7a5e;font-weight:600" ' + (canLoad ? '' : 'disabled ') + 'onclick="_dprLoad(' + it.id + ')" title="Open the plasmid with both primers in iPCR, Gibson Simulate and on the map">Load into Cloning</button>' +
      '<button type="button" class="dpr-btn" onclick="_dprTestPair(' + it.id + ')" style="color:#8E44AD;border-color:#8E44AD">Test complexity</button>' +
      '<button type="button" class="dpr-btn" onclick="_dprSwap(' + it.id + ')" title="Swap forward and reverse">\u21C5 Swap</button>' +
      '<button type="button" class="dpr-btn" onclick="_dprEdit(' + it.id + ')">Edit</button>' +
      '<button type="button" class="dpr-btn" onclick="_dprDelete(' + it.id + ')" style="color:#c0392b;border-color:#e8b4b0">Delete</button></div>';
    if (P.editing === it.id) h += editHtml(it);
    return h + '</div>';
  }
  function editHtml(it) {
    var o = '<option value="">\u2014</option>' + plasmidList().map(function (p) { return '<option value="' + p.id + '"' + (p.id === it.plasmid_id ? ' selected' : '') + '>' + E(p.name) + '</option>'; }).join('');
    return '<div class="dpr-edit"><div class="dpr-lab" style="margin-top:0">Name</div><input class="dpr-in" id="dpr-e-name" value="' + E(it.name) + '">' +
      '<div class="dpr-lab">Plasmid</div><div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap"><button type="button" class="dpr-btn" onclick="_dprPickPlasmid()">Choose from your DNA lists\u2026</button><span id="dpr-e-pln" class="dpr-dim">' + E((plasmidList().filter(function (p) { return p.id === it.plasmid_id; })[0] || {}).name || 'none') + '</span></div><select class="dpr-in" id="dpr-e-pl" style="display:none">' + o + '</select>' +
      '<div class="dpr-lab">Use</div><input class="dpr-in" id="dpr-e-use" value="' + E(it.use) + '">' +
      '<div class="dpr-lab">Project</div><input class="dpr-in" id="dpr-e-proj" list="global-projects" value="' + E(it.project) + '">' +
      '<div class="dpr-lab">Notes</div><textarea class="dpr-in" id="dpr-e-notes" rows="2">' + E(it.notes) + '</textarea>' +
      '<div class="dpr-row"><button type="button" class="dpr-btn" style="color:#fff;background:#5b7a5e;border-color:#5b7a5e" onclick="_dprSaveEdit(' + it.id + ')">Save</button><button type="button" class="dpr-btn" onclick="_dprEdit(null)">Cancel</button></div></div>';
  }
  function visible() {
    var q = (P.q || '').toLowerCase();
    return (P.items || []).filter(function (it) {
      if (P.plasmid && String(it.plasmid_id) !== String(P.plasmid)) return false;
      if (!q) return true;
      return [it.name, it.fwd_name, it.rev_name, it.plasmid_name, it.use, it.project, it.notes].join(' ').toLowerCase().indexOf(q) >= 0;
    });
  }
  function listHtml() {
    if (P.items === null) return '<div class="dpr-dim" style="padding:.6rem">Loading\u2026</div>';
    var v = visible();
    if (!v.length) return '<div class="dpr-dim" style="padding:.8rem">' + (P.items.length ? 'No pair matches.' : 'No pairs yet. On the Primers tab tick two primers, then use <b>Make pair</b> in the options bar (Alt+P shows it).') + '</div>';
    return v.map(cardHtml).join('');
  }
  function rootHtml() {
    var seen = {}, opts = '<option value="">all plasmids</option>';
    (P.items || []).forEach(function (it) { if (!seen[it.plasmid_id]) { seen[it.plasmid_id] = 1; opts += '<option value="' + it.plasmid_id + '"' + (String(P.plasmid) === String(it.plasmid_id) ? ' selected' : '') + '>' + E(it.plasmid_name || '(deleted plasmid)') + '</option>'; } });
    var po = P.polys.map(function (p) { return '<option value="' + E(p.id) + '"' + (p.id === P.poly ? ' selected' : '') + '>' + E(p.name) + '</option>'; }).join('');
    return '<div id="dpr-root"><div class="dpr-row" style="margin:.2rem 0 .5rem"><input class="dpr-in" id="dpr-q" value="' + E(P.q) + '" placeholder="search name, primer, plasmid, use\u2026" oninput="_dprSearch(this.value)" style="flex:1 1 180px">' +
      '<select class="dpr-in" onchange="_dprPlasmid(this.value)" title="Show the pairs of one plasmid">' + opts + '</select>' +
      '<select class="dpr-in" onchange="_dprPoly(this.value)" title="Polymerase the Tm and annealing temperature are worked out for">' + po + '</select>' +
      '<button type="button" class="dpr-btn" onclick="_dprReload()">Reload</button></div>' +
      '<div class="dpr-dim" style="margin-bottom:.4rem">A pair belongs to one plasmid. Region = the plasmid bases between the two annealed 5\u2032 ends; product adds any tails. Tm is the Tm Calculator\u2019s engine on the part of each primer that anneals to that plasmid.</div>' +
      '<div id="dpr-msg" class="dpr-err">' + E(P.msg) + '</div><div id="dpr-list">' + listHtml() + '</div></div>';
  }
  function paint() { var l = document.getElementById('dpr-list'); if (l) l.innerHTML = listHtml(); var m = document.getElementById('dpr-msg'); if (m) m.textContent = P.msg; tabLabel(); }
  function tabLabel() { var t = document.getElementById('dpr-tab'); if (!t) return; var c = P.items ? P.items.length : '\u2026', cls = 'dna-tab' + (_dna.tab === 'pairs' ? ' active' : ''), html = '\uD83D\uDD17 Pairs <small class="muted">(' + c + ')</small>'; if (t.className !== cls) t.className = cls; if (t.innerHTML !== html) t.innerHTML = html; }
  function decorate() {
    var bar = document.querySelector('.dna-tabs'); if (!bar) return; styles();
    var tab = document.getElementById('dpr-tab');
    if (!tab) { tab = document.createElement('span'); tab.id = 'dpr-tab'; tab.onclick = function () { _dnaSetTab('pairs'); }; bar.appendChild(tab); }
    tabLabel();
    if (P.items === null && !P.loading) load().then(function () { paint(); var r = document.getElementById('dpr-root'); if (!r && _dna.tab === 'pairs') decorate(); });
    if (_dna.tab === 'pairs') {
      var area = document.getElementById('dna-table-area'); if (!area) return;
      if (!document.getElementById('dpr-root')) area.innerHTML = rootHtml();
    }
  }
  window._dprSearch = function (v) { P.q = v; paint(); };
  window._dprPlasmid = function (v) { P.plasmid = v; paint(); };
  window._dprPoly = async function (v) { P.poly = v; try { localStorage.setItem(KEY, v); } catch (e) { /* this visit only */ } await load(); var a = document.getElementById('dna-table-area'); if (a && _dna.tab === 'pairs') a.innerHTML = rootHtml(); tabLabel(); };
  window._dprReload = async function () { await load(); var a = document.getElementById('dna-table-area'); if (a && _dna.tab === 'pairs') a.innerHTML = rootHtml(); tabLabel(); };
  window._dprOpenPlasmid = function (id) { var p = plasmidList().filter(function (x) { return x.id === id; })[0]; if (typeof navigateWith === 'function') navigateWith('import_data', { dnaTable: 'plasmids', dnaId: id, dnaName: p ? p.name : '' }); };
  window._dprEdit = function (id) { P.editing = id; paint(); };

  /* ---- edit / swap / delete (each can be undone, each is written to the DNA edit log) ---- */
  function body(it) { return { name: it.name, fwd_id: it.fwd_id, rev_id: it.rev_id, plasmid_id: it.plasmid_id, use: it.use, project: it.project, notes: it.notes }; }
  async function put(id, changes, label, logText) {
    var it = item(id), before = it ? body(it) : null;
    try { await api('PUT', '/api/dna/pairs/' + id + '?polymerase=' + encodeURIComponent(P.poly), changes); } catch (e) { say(errText(e), true); return false; }
    await load(); paint(); logLines([logText]);
    undo(label, async function () { try { await api('PUT', '/api/dna/pairs/' + id + '?polymerase=' + encodeURIComponent(P.poly), before); say('Put back.'); } catch (e) { say('Could not undo: ' + errText(e), true); } await load(); paint(); });
    return true;
  }
  window._dprSaveEdit = async function (id) {
    var it = item(id); if (!it) return;
    var ch = { name: document.getElementById('dpr-e-name').value, plasmid_id: parseInt(document.getElementById('dpr-e-pl').value, 10) || it.plasmid_id, use: document.getElementById('dpr-e-use').value, project: document.getElementById('dpr-e-proj').value, notes: document.getElementById('dpr-e-notes').value };
    var diff = []; ['name', 'use', 'project', 'notes'].forEach(function (k) { if ((it[k] || '') !== (ch[k] || '').trim()) diff.push(k); }); if (ch.plasmid_id !== it.plasmid_id) diff.push('plasmid');
    if (!diff.length) { P.editing = null; paint(); return; }
    P.editing = null;
    if (await put(id, ch, 'Edited pair ' + it.name, 'Pair ' + it.name + ': changed ' + diff.join(', '))) say('Pair saved.');
  };
  window._dprSwap = async function (id) { var it = item(id); if (!it) return; if (await put(id, { fwd_id: it.rev_id, rev_id: it.fwd_id }, 'Swapped pair ' + it.name, 'Pair ' + it.name + ': forward and reverse swapped')) say('Forward and reverse swapped.'); };
  window._dprDelete = async function (id) {
    var it = item(id); if (!it) return; if (!confirm('Delete the pair "' + it.name + '"? The primers and the plasmid are not touched.')) return;
    var res; try { res = await api('DELETE', '/api/dna/pairs/' + id); } catch (e) { say(errText(e), true); return; }
    await load(); paint(); logLines(['Deleted pair ' + it.name]); say('Pair deleted.');
    undo('Deleted pair ' + it.name, async function () { try { await api('POST', '/api/dna/pairs/restore', { rows: [res.row] }); say('Put back: pair ' + it.name + '.'); } catch (e) { say('Could not undo: ' + errText(e), true); } await load(); paint(); });
  };
  window._dprLoad = function (id) {
    var it = item(id); if (!it) return;
    window._pairPending = { id: it.id, name: it.name, plasmid_id: it.plasmid_id, fwd: { id: it.fwd_id, name: it.fwd_name, sequence: it.fwd_sequence }, rev: { id: it.rev_id, name: it.rev_name, sequence: it.rev_sequence }, at: Date.now() };
    if (typeof navigateWith === 'function') navigateWith('cloning', { type: 'plasmid', id: it.plasmid_id });
  };

  /* ---- generic pop-up ---- */
  function modal(html) {
    closeModal(); styles();
    var m = document.createElement('div'); m.id = 'dpr-modal'; m.innerHTML = '<div id="dpr-box">' + html + '</div>';
    m.addEventListener('mousedown', function (ev) { if (ev.target === m) closeModal(); });
    document.body.appendChild(m);
    return m;
  }
  function closeModal() { var m = document.getElementById('dpr-modal'); if (m) m.remove(); }
  window._dprClose = closeModal;
  document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape' && document.getElementById('dpr-modal')) { ev.stopPropagation(); closeModal(); } }, true);

  /* ---- Make pair ---- */
  var D = null;
  window._dnaMakePair = async function () {
    var ids = Object.keys(_dna.selected.primers || {}).map(Number);
    if (ids.length !== 2) { say(ids.length < 2 ? 'Tick two primers first (you ticked ' + ids.length + ').' : 'A pair is exactly two primers: you ticked ' + ids.length + '.', true); return; }
    var a = primerOf(ids[0]), b = primerOf(ids[1]); if (!a || !b) { say('Could not find the ticked primers.', true); return; }
    D = { a: a, b: b, fwd: a.id, rev: b.id, cands: [], pid: null, filter: '', preview: null, err: '', name: '', use: '', project: '', notes: '', busy: true, unchecked: false, nameTouched: false };
    paintMake();
    try { var c = await api('POST', '/api/dna/pairs/candidates', { primer_ids: [a.id, b.id], polymerase: P.poly }); D.cands = c.items || []; D.scanned = c.scanned; D.nofile = c.without_sequence; }
    catch (e) { D.err = errText(e); }
    D.busy = false;
    if (D.cands.length === 1) { D.pid = D.cands[0].plasmid_id; D.fwd = D.cands[0].swapped ? b.id : a.id; D.rev = D.cands[0].swapped ? a.id : b.id; }   // with several matches you choose: guessing would tie the pair to the wrong plasmid
    defaults(); paintMake(); if (D.pid) runPreview();
  };
  function defaults() {
    var f = primerOf(D.fwd), r = primerOf(D.rev), pl = plasmidList().filter(function (p) { return p.id === D.pid; })[0];
    if (!D.nameTouched) D.name = (f ? f.name : '') + ' / ' + (r ? r.name : '');
    if (!D.project) D.project = (pl && pl.project) || (f && f.project) || '';
  }
  async function runPreview() {
    if (!D || !D.pid) return; var tok = D.tok = (D.tok || 0) + 1; D.preview = null; D.err = ''; paintMake();
    try {
      var r = await api('POST', '/api/dna/pairs/preview', { fwd_id: D.fwd, rev_id: D.rev, plasmid_id: D.pid, polymerase: P.poly });
      if (!D || tok !== D.tok) return;
      if (r.analysis.ok && r.analysis.swapped) { var t = D.fwd; D.fwd = D.rev; D.rev = t; D.preview = null; defaults(); return runPreview(); }   // orientation follows the plasmid
      D.preview = r.analysis;
    } catch (e) { if (!D || tok !== D.tok) return; D.err = errText(e); }
    paintMake();
  }
  function paintMake() {
    if (!D) return;
    var f = primerOf(D.fwd), r = primerOf(D.rev), isC = {}; D.cands.forEach(function (c) { isC[c.plasmid_id] = c; });
    var q = (D.filter || '').toLowerCase();
    var og1 = D.cands.map(function (c) { return '<option value="' + c.plasmid_id + '"' + (c.plasmid_id === D.pid ? ' selected' : '') + '>' + E(c.name) + ' \u2014 ' + N(c.region_bp) + ' bp region</option>'; }).join('');
    var og2 = plasmidList().filter(function (p) { return !isC[p.id] && (!q || p.name.toLowerCase().indexOf(q) >= 0); }).slice(0, 400).map(function (p) { return '<option value="' + p.id + '"' + (p.id === D.pid ? ' selected' : '') + '>' + E(p.name) + '</option>'; }).join('');
    var h = '<div style="display:flex;justify-content:space-between;align-items:baseline"><b style="font-size:1rem">Make a primer pair</b><button type="button" class="dpr-btn" onclick="_dprClose()">\u2715</button></div>';
    h += '<div class="dpr-prim" style="margin-top:.4rem"><b>Forward</b> ' + E(f && f.name) + ' <span class="dpr-dim">' + (f && f.sequence ? E(String(f.sequence).slice(0, 48)) + (f.sequence.length > 48 ? '\u2026' : '') : '') + '</span><br><b>Reverse</b> ' + E(r && r.name) + ' <span class="dpr-dim">' + (r && r.sequence ? E(String(r.sequence).slice(0, 48)) + (r.sequence.length > 48 ? '\u2026' : '') : '') + '</span> <button type="button" class="dpr-btn" onclick="_dprMkSwap()">\u21C5 Swap</button></div>';
    h += '<div class="dpr-lab">Plasmid this pair amplifies from</div>';
    if (D.busy) h += '<div class="dpr-dim">Looking for the plasmids both primers bind\u2026</div>';
    else {
      h += D.cands.length ? '<div class="dpr-dim" style="margin-bottom:.2rem">' + D.cands.length + ' plasmid' + (D.cands.length === 1 ? '' : 's') + ' of ' + N(D.scanned) + ' with a sequence ' + (D.cands.length === 1 ? 'is' : 'are') + ' bound by both primers (listed first).' + (D.cands.length > 1 && !D.pid ? ' <b>Choose the one this pair is for.</b>' : '') + '</div>' : '<div class="dpr-warn">No plasmid with a sequence is bound by both primers' + (D.err ? ' (' + E(D.err) + ')' : '') + '. You can still tie the pair to a plasmid below; the numbers then cannot be checked.</div>';
      h += '<input class="dpr-in" placeholder="filter the other plasmids\u2026" value="' + E(D.filter) + '" oninput="_dprMkFilter(this.value)" style="margin-bottom:.25rem"><select class="dpr-in" id="dpr-mk-pl" onchange="_dprMkPlasmid(this.value)"><option value="">\u2014 choose a plasmid \u2014</option>' + (og1 ? '<optgroup label="Both primers bind">' + og1 + '</optgroup>' : '') + '<optgroup label="Other plasmids (not checked)">' + og2 + '</optgroup></select>';
    }
    if (D.pid) {
      var a = D.preview;
      if (a && a.ok) h += '<div style="margin-top:.4rem">' + chips(a) + (a.warnings || []).map(function (w) { return '<div class="dpr-warn">\u26A0\uFE0F ' + E(w) + '</div>'; }).join('') + '</div>';
      else if (D.err) h += '<div class="dpr-err">Not checked: ' + E(D.err) + '</div>';
      else if (a && !a.ok) h += '<div class="dpr-err">Not checked: ' + E(a.error) + '</div>';
      else h += '<div class="dpr-dim" style="margin-top:.3rem">Working out the region\u2026</div>';
    }
    h += '<div class="dpr-lab">Name</div><input class="dpr-in" value="' + E(D.name) + '" oninput="_dprMkSet(\'name\',this.value)">';
    h += '<div class="dpr-lab">Use</div><input class="dpr-in" value="' + E(D.use) + '" oninput="_dprMkSet(\'use\',this.value)" placeholder="e.g. clone the insert, colony PCR">';
    h += '<div class="dpr-lab">Project</div><input class="dpr-in" list="global-projects" value="' + E(D.project) + '" oninput="_dprMkSet(\'project\',this.value)">';
    h += '<div class="dpr-lab">Notes</div><textarea class="dpr-in" rows="2" oninput="_dprMkSet(\'notes\',this.value)">' + E(D.notes) + '</textarea>';
    var unchecked = D.pid && !(D.preview && D.preview.ok);
    h += '<div class="dpr-row" style="margin-top:.6rem"><button type="button" class="dpr-btn" style="color:#fff;background:' + (unchecked ? '#b9770e' : '#5b7a5e') + ';border-color:' + (unchecked ? '#b9770e' : '#5b7a5e') + ';font-weight:600" ' + (D.pid && !D.busy ? '' : 'disabled ') + 'onclick="_dprMkSave()">' + (unchecked && D.unchecked ? 'Save anyway' : 'Save pair') + '</button><button type="button" class="dpr-btn" onclick="_dprClose()">Cancel</button></div>';
    if (unchecked && D.unchecked) h += '<div class="dpr-warn">The numbers could not be checked for this plasmid. Press again to save the pair as it is.</div>';
    var keep = document.activeElement, id = keep && keep.getAttribute && keep.getAttribute('oninput'), pos = keep && keep.selectionStart;
    var m = document.getElementById('dpr-box'); if (m) m.innerHTML = h; else modal(h);
    if (id) { var again = [].filter.call(document.querySelectorAll('#dpr-box [oninput]'), function (x) { return x.getAttribute('oninput') === id; })[0]; if (again) { again.focus(); try { again.setSelectionRange(pos, pos); } catch (e) { /* not a text box */ } } }
  }
  window._dprMkSet = function (k, v) { if (!D) return; D[k] = v; if (k === 'name') D.nameTouched = true; D.unchecked = false; };
  window._dprMkFilter = function (v) { if (D) { D.filter = v; paintMake(); } };
  window._dprMkPlasmid = function (v) { if (!D) return; D.pid = parseInt(v, 10) || null; var c = D.cands.filter(function (x) { return x.plasmid_id === D.pid; })[0]; if (c) { D.fwd = c.swapped ? D.b.id : D.a.id; D.rev = c.swapped ? D.a.id : D.b.id; } D.project = ''; D.unchecked = false; defaults(); if (D.pid) runPreview(); else paintMake(); };
  window._dprMkSwap = function () { if (!D) return; var t = D.fwd; D.fwd = D.rev; D.rev = t; D.unchecked = false; defaults(); if (D.pid) runPreview(); else paintMake(); };
  window._dprMkSave = async function () {
    if (!D || !D.pid) return;
    var unchecked = !(D.preview && D.preview.ok); if (unchecked && !D.unchecked) { D.unchecked = true; paintMake(); return; }
    var res; try { res = await api('POST', '/api/dna/pairs', { name: D.name, fwd_id: D.fwd, rev_id: D.rev, plasmid_id: D.pid, use: D.use, project: D.project, notes: D.notes, polymerase: P.poly }); } catch (e) { say(errText(e), true); return; }
    closeModal(); D = null; _dna.selected.primers = {}; await load(); try { await _dnaRefresh(); } catch (e) { /* the tab counts catch up */ }
    say('Pair "' + res.name + '" made. It is in the Pairs tab.'); logLines(['Made pair ' + res.name + ' on ' + (res.plasmid_name || 'plasmid ' + res.plasmid_id)]);
    undo('Made pair ' + res.name, async function () { try { await api('DELETE', '/api/dna/pairs/' + res.id); say('Pair ' + res.name + ' removed.'); } catch (e) { say('Could not undo: ' + errText(e), true); } await load(); paint(); });
  };

  /* ---- Test complexity ---- */
  function badge(lv) { var c = LV[lv] || LV.ok; return '<span class="dpr-badge" style="background:' + c[0] + '">' + c[1] + '</span>'; }
  function foldHtml(label, r) {
    if (!r) return '';
    if (r.error) return '<div class="dpr-find"><b>' + label + '</b> <span class="dpr-dim">' + E(r.error) + '</span></div>';
    if (!r.found) return '<div class="dpr-find"><b>' + label + '</b> <span class="dpr-dim">no structure found</span></div>';
    return '<div class="dpr-find">' + badge(r.level || 'ok') + ' <b>' + label + '</b> <span class="dpr-dim">melts at ' + r.tm + ' \u00B0C, \u0394G ' + r.dg + ' kcal/mol at 25 \u00B0C' + (r.three_prime ? ', 3\u2032 end pairs over ' + r.three_prime + ' bases' : '') + '</span>' + ((r.lines || []).length ? '<details><summary class="dpr-dim" style="cursor:pointer">structure</summary><div class="dpr-pre">' + E(r.lines.join('\n')) + '</div></details>' : '') + '</div>';
  }
  function spark(it) {
    if (!it.profile || !it.profile.length || !it.length) return '';
    var W = 300, H = 46, pts = it.profile.map(function (v, i) { return (i / Math.max(1, it.profile.length - 1) * W).toFixed(1) + ',' + (H - 12 - v / 100 * (H - 16)).toFixed(1); }).join(' ');
    var s = '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" height="' + H + '" preserveAspectRatio="none" style="display:block;margin:.3rem 0"><rect x="0" y="' + (H - 12 - 0.75 * (H - 16)) + '" width="' + W + '" height="' + (0.5 * (H - 16)) + '" fill="#eef4ee"/><polyline fill="none" stroke="#4682B4" stroke-width="1.2" points="' + pts + '"/>';
    (it.findings || []).forEach(function (f) { if (f.start && f.end && (f.level === 'watch' || f.level === 'problem')) { var x1 = (f.start - 1) / it.length * W, w = Math.max(2, (f.end - f.start + 1) / it.length * W); s += '<rect x="' + x1.toFixed(1) + '" y="' + (H - 8) + '" width="' + w.toFixed(1) + '" height="6" fill="' + LV[f.level][0] + '"/>'; } });
    return s + '</svg><div class="dpr-dim" style="margin-top:-.2rem">GC in 50 bp windows (green band 25\u201375 %); marks below the line are the findings</div>';
  }
  function itemHtml(it) {
    var h = '<div class="dpr-card"><div class="dpr-head">' + badge(it.level) + ' <span class="dpr-name">' + E(it.name) + '</span><span class="dpr-dim">' + N(it.length) + (it.type === 'primer' ? ' nt' : ' bp') + (it.gc != null ? ' \u00B7 GC ' + it.gc + ' %' : '') + '</span></div>';
    if (it.type === 'primer') {
      h += '<div class="dpr-dim">Judged against ' + (it.ref_tm != null ? it.ref_tm + ' \u00B0C' : '?') + ' (' + E(it.ref_note || '') + '): a structure that melts more than 10 \u00B0C below that cannot compete.</div>';
      h += foldHtml('Hairpin', it.hairpin) + foldHtml('Self-dimer', it.self_dimer);
    }
    (it.findings || []).forEach(function (f) { if (it.type !== 'primer' || !(it.hairpin || it.self_dimer)) h += '<div class="dpr-find">' + badge(f.level) + ' ' + E(f.text) + '</div>'; });
    if (it.type !== 'primer' && !(it.findings || []).length) h += '<div class="dpr-find dpr-dim">Nothing found by these checks.</div>';
    if (it.type !== 'primer') h += spark(it);
    return h + '</div>';
  }
  function pairResultHtml(r) {
    var h = '<div class="dpr-card"><div class="dpr-head">' + badge(r.level) + ' <span class="dpr-name">' + E(r.name) + '</span><span class="dpr-dim">annealing temperature ' + r.ta + ' \u00B0C (' + E(r.ta_note) + ')</span></div>';
    var x = r.cross; if (x) h += foldHtml('Forward x reverse dimer', x);
    [['Forward', r.fwd], ['Reverse', r.rev]].forEach(function (p) { h += foldHtml(p[0] + ' hairpin', p[1].hairpin) + foldHtml(p[0] + ' self-dimer', p[1].self_dimer); });
    if (x && (x.three_prime_fwd >= 3 || x.three_prime_rev >= 3)) h += '<div class="dpr-find dpr-dim">3\u2032 ends: forward pairs with the reverse primer over ' + x.three_prime_fwd + ' bases, reverse with the forward over ' + x.three_prime_rev + '.</div>';
    if (!(r.findings || []).length) h += '<div class="dpr-find dpr-dim">Nothing here can compete at this annealing temperature.</div>';
    return h + '</div>';
  }
  var TABLE = { primers: 'primers', gblocks: 'gblocks', parts: 'parts' };
  window._dnaTestComplexity = async function (tab) {
    var ids = Object.keys(_dna.selected[tab] || {}).map(Number);
    if (!ids.length) { say('Tick some rows first (or use Select all shown).', true); return; }
    if (ids.length > 300) { say('Tick 300 or fewer at a time.', true); return; }
    modal('<div class="dpr-dim">Testing ' + ids.length + ' entr' + (ids.length === 1 ? 'y' : 'ies') + '\u2026</div>');
    var r, pair = null;
    try { r = await api('POST', '/api/dna/complexity', { table: TABLE[tab], ids: ids, polymerase: P.poly }); } catch (e) { modal('<div class="dpr-err">' + E(errText(e)) + '</div><div class="dpr-row"><button class="dpr-btn" onclick="_dprClose()">Close</button></div>'); return; }
    if (tab === 'primers' && ids.length === 2) { try { pair = await api('POST', '/api/dna/complexity/pair', { fwd_id: ids[0], rev_id: ids[1], polymerase: P.poly }); } catch (e) { /* the single checks still show */ } }
    var c = r.counts || {}, h = '<div style="display:flex;justify-content:space-between;align-items:baseline"><b style="font-size:1rem">Test complexity</b><button type="button" class="dpr-btn" onclick="_dprClose()">\u2715</button></div>';
    h += '<div class="dpr-dim" style="margin:.2rem 0 .5rem">' + (c.problem || 0) + ' problem, ' + (c.watch || 0) + ' watch, ' + ((c.ok || 0) + (c.info || 0)) + ' ok or note. ' + (tab === 'primers' ? 'Energies and melting temperatures: primer3, 50 mM monovalent, 1.5 mM Mg, 25 \u00B0C.' : 'An approximation: "problem" is only used for limits IDT publishes for gBlocks (125\u20133000 bp, GC 25\u201375 %, runs of 10+ A / T or 8+ G / C); "watch" is worth fixing (GC above 65 %, a 52-point GC swing, repeats of 20 bp+, hairpins, short tandem repeats). IDT\u2019s own screener is the final word.') + '</div>';
    if (pair) h += '<div class="dpr-lab" style="margin-top:0">These two together</div>' + pairResultHtml(pair);
    r.items.sort(function (a, b) { return ({ problem: 0, watch: 1, info: 2, ok: 3 }[a.level]) - ({ problem: 0, watch: 1, info: 2, ok: 3 }[b.level]); });
    h += r.items.map(itemHtml).join('');
    modal(h);
  };
  window._dprTestPair = async function (id) {
    modal('<div class="dpr-dim">Testing\u2026</div>'); var r;
    try { r = await api('POST', '/api/dna/complexity/pair', { pair_id: id, polymerase: P.poly }); } catch (e) { modal('<div class="dpr-err">' + E(errText(e)) + '</div><div class="dpr-row"><button class="dpr-btn" onclick="_dprClose()">Close</button></div>'); return; }
    modal('<div style="display:flex;justify-content:space-between;align-items:baseline"><b style="font-size:1rem">Test complexity: pair</b><button type="button" class="dpr-btn" onclick="_dprClose()">\u2715</button></div>' + pairResultHtml(r));
  };

  /* ---- options bar: Make pair (primers, exactly two) and Test complexity (primers, gBlocks, parts) ---- */
  var oBar = _dnaBulkBar;
  _dnaBulkBar = function (tab, endpoint) {
    var h = oBar.apply(this, arguments); if (!h || !TABLE[tab]) return h;
    try {
      var g = '<div class="dna-bulk-group">';
      if (tab === 'primers') g += '<button type="button" class="btn btn-sm dna-bulk-apply" title="Tick exactly two primers: a pair that amplifies a region of one plasmid" onclick="_dnaMakePair()">Make pair</button>';
      g += '<button type="button" class="btn btn-sm dna-bulk-apply" title="' + (tab === 'primers' ? 'Hairpin, self-dimer and (for two primers) forward x reverse dimer' : 'Synthesis screen: GC, runs, repeats, hairpins') + '" onclick="_dnaTestComplexity(\'' + tab + '\')">Test complexity</button></div>';
      var marker = '<button class="btn btn-sm" style="background:#c0392b', i = h.indexOf(marker);
      if (i >= 0) h = h.slice(0, i) + g + h.slice(i);
    } catch (e) { /* the bar without these buttons */ }
    return h;
  };

  var pending = false;
  function schedule() { if (pending) return; pending = true; requestAnimationFrame(function () { pending = false; try { decorate(); } catch (e) { if (window.console) console.warn('dna-pairs:', e && e.message ? e.message : e); } }); }
  function start() { var c = document.getElementById('content'); if (!c || !window.MutationObserver) return; new MutationObserver(schedule).observe(c, { childList: true, subtree: true }); schedule(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
/* END (dna-pairs) */

/* BEGIN (float-lists) */
(function () {
  /* Tabs for every DNA list in the Alt+P panel (float-lists). The panel (the primer-float block above) is left exactly as it was: its own code still runs the Primers tab.
     This block adds a tab strip to the panel's DOM (Primers, Plasmids, gBlocks, Kit parts, Parts, Pairs); on any tab but Primers it hides the primer list and shows its own,
     taking over the search box, Up / Down / Enter / Shift+Enter / Alt+Enter and the reload button while that tab is showing. The last tab used is remembered (lab_pf_tab).
     Plasmids and kit parts keep their sequence in a file, so Copy sequence fetches it first. "Open in Cloning" opens any of them there; a pair loads into Cloning the same way
     the DNA manager's Load into Cloning does (iPCR, Gibson Simulate, map). */
  var LS = 'lab_pf_tab', TTL = 30000;
  var TABS = [
    { key: 'primers', label: 'Primers' },
    { key: 'plasmids', label: 'Plasmids', url: '/api/plasmids', type: 'plasmid', table: 'plasmids', noun: 'plasmid' },
    { key: 'gblocks', label: 'gBlocks', url: '/api/gblocks', type: 'gblock', table: 'gblocks', noun: 'gBlock' },
    { key: 'kitparts', label: 'Kit parts', url: '/api/kit-parts', type: 'kitpart', table: 'kit_parts', noun: 'kit part' },
    { key: 'parts', label: 'Parts', url: '/api/parts', type: 'part', table: 'parts', noun: 'part' },
    { key: 'pairs', label: 'Pairs', url: '/api/dna/pairs', type: 'pair', noun: 'pair' }
  ];
  var S2 = { tab: 'primers', data: {}, stamp: {}, busy: {}, failed: {}, q: '', sel: 0, shown: [] };
  try { var t0 = localStorage.getItem(LS); if (t0 && TABS.some(function (t) { return t.key === t0; })) S2.tab = t0; } catch (e) { /* primers */ }
  var panel, qEl, listEl, tabsEl, countEl, built = false;
  function E(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function nat(a, b) { return typeof _dnaNaturalCmp === 'function' ? _dnaNaturalCmp(String(a), String(b)) : String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' }); }
  function clean(s) { return String(s || '').replace(/\s+/g, ''); }
  function say(m, bad) { if (typeof toast === 'function') toast(m, !!bad); }
  function tabOf(k) { return TABS.filter(function (t) { return t.key === k; })[0]; }
  function other() { return S2.tab !== 'primers'; }

  (function css() {
    if (document.getElementById('pf2-css')) return; var st = document.createElement('style'); st.id = 'pf2-css';
    st.textContent = '#pf2-tabs{display:flex;gap:.2rem;padding:.35rem .5rem 0;overflow-x:auto;white-space:nowrap;border-bottom:1px solid var(--border,#e2ddd6);flex:0 0 auto}' +
      '.pf2-t{flex:0 0 auto;padding:.28rem .6rem;font:inherit;font-size:.72rem;font-weight:600;border:1px solid transparent;border-bottom:none;border-radius:5px 5px 0 0;background:none;color:var(--muted,#7a7368);cursor:pointer}' +
      '.pf2-t:hover{background:var(--surface2,#f0ede8)}.pf2-t.on{background:#fff;color:var(--accent,#3d6b4f);border-color:var(--border,#e2ddd6);margin-bottom:-1px;padding-bottom:calc(.28rem + 1px)}' +
      '#pf2-list{display:none}#pf-panel.pf2-other #pf-list{display:none}#pf-panel.pf2-other #pf2-list{display:block}#pf-panel.pf2-other #pf-count{display:none}' +
      '.pf2-count{font-weight:400;color:var(--muted,#7a7368);font-size:.74rem}#pf-panel:not(.pf2-other) .pf2-count{display:none}' +
      '@media (max-width:640px){.pf2-t{min-height:34px}}';
    document.head.appendChild(st);
  })();

  function build() {
    if (built) return true; panel = document.getElementById('pf-panel'); if (!panel) return false;
    var q = panel.querySelector('#pf-q'), pl = panel.querySelector('#pf-list'), title = panel.querySelector('.pf-title'); if (!q || !pl) return false;
    qEl = q; built = true;
    tabsEl = document.createElement('div'); tabsEl.id = 'pf2-tabs'; tabsEl.setAttribute('role', 'tablist');
    tabsEl.innerHTML = TABS.map(function (t) { return '<button type="button" class="pf2-t" role="tab" data-k="' + t.key + '">' + E(t.label) + '</button>'; }).join('');
    q.parentNode.insertBefore(tabsEl, q);
    listEl = document.createElement('div'); listEl.className = 'pf-list'; listEl.id = 'pf2-list'; listEl.setAttribute('role', 'listbox'); pl.parentNode.insertBefore(listEl, pl.nextSibling);
    if (title) {
      if (title.firstChild && title.firstChild.nodeType === 3) title.firstChild.nodeValue = 'DNA lists ';
      countEl = document.createElement('span'); countEl.className = 'pf2-count'; countEl.id = 'pf2-count'; title.appendChild(countEl);
    }
    panel.setAttribute('aria-label', 'DNA lists');
    var edge = document.getElementById('pf-tab'); if (edge) { edge.textContent = 'DNA'; edge.setAttribute('aria-label', 'DNA lists'); }
    tabsEl.addEventListener('click', function (e) { var b = e.target.closest && e.target.closest('.pf2-t'); if (b) setTab(b.getAttribute('data-k'), true); });
    listEl.addEventListener('click', onListClick);
    /* while a list other than Primers is showing, these events are ours: the capture listener on the panel stops them before the primer code's own listeners see them */
    panel.addEventListener('keydown', function (e) {
      if (!other() || e.target !== qEl) return;
      if (e.key === 'ArrowDown') { e.preventDefault(); e.stopPropagation(); setSel(S2.sel + 1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); setSel(S2.sel - 1); }
      else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); act(S2.sel, e.altKey ? 'open' : (e.shiftKey ? 'both' : 'seq')); }
    }, true);
    panel.addEventListener('input', function (e) { if (!other() || e.target !== qEl) return; e.stopPropagation(); S2.q = qEl.value; S2.sel = 0; paint(); }, true);
    panel.addEventListener('click', function (e) { if (!other()) return; if (e.target.closest && e.target.closest('#pf-refresh')) { e.stopPropagation(); load(S2.tab, true); } }, true);
    if (window.MutationObserver) new MutationObserver(function () { if (panel.classList.contains('open') && other()) { load(S2.tab, false); } }).observe(panel, { attributes: true, attributeFilter: ['class'] });
    setTab(S2.tab, false);
    return true;
  }

  function setTab(k, userClick) {
    S2.tab = k; try { localStorage.setItem(LS, k); } catch (e) { /* this visit only */ }
    S2.sel = 0; S2.q = ''; if (qEl) { qEl.value = ''; if (k === 'primers') qEl.dispatchEvent(new Event('input', { bubbles: true })); }
    panel.classList.toggle('pf2-other', other());
    Array.prototype.forEach.call(tabsEl.querySelectorAll('.pf2-t'), function (b) { var on = b.getAttribute('data-k') === k; b.classList.toggle('on', on); b.setAttribute('aria-selected', on ? 'true' : 'false'); });
    var t = tabOf(k); if (qEl) qEl.placeholder = k === 'primers' ? 'Search name, sequence, use, project\u2026' : 'Search ' + t.label.toLowerCase() + ' by name, use, project\u2026'; if (qEl) qEl.setAttribute('aria-label', 'Search ' + t.label);
    if (other()) { load(k, false); if (userClick && qEl) qEl.focus(); } else if (countEl) countEl.textContent = '';
  }

  /* ---- data ---- */
  function load(k, force) {
    var t = tabOf(k); if (!t || !t.url) return;
    if (S2.busy[k]) return;
    if (!force && S2.data[k] && Date.now() - (S2.stamp[k] || 0) < TTL) { paint(); return; }
    S2.busy[k] = true; S2.failed[k] = false; if (!S2.data[k]) paint();
    api('GET', t.url).then(function (r) {
      S2.data[k] = ((r && r.items) || []).slice().sort(function (a, b) { return nat(a.name || '', b.name || '') || ((a.id || 0) - (b.id || 0)); });
      S2.stamp[k] = Date.now(); S2.busy[k] = false; paint();
    }, function () { S2.busy[k] = false; S2.failed[k] = true; paint(); });
  }
  function hay(k, it) {
    var f = [it.name, it.use, it.project, it.description, it.subcategory, it.kit_name, it.part_type, it.box_number, it.box_location, it.supplier, it.notes];
    if (k === 'pairs') f = [it.name, it.fwd_name, it.rev_name, it.plasmid_name, it.use, it.project, it.notes];
    return f.filter(function (v) { return v != null && v !== 'None'; }).join(' ').toLowerCase();
  }
  function filtered() {
    var d = S2.data[S2.tab]; if (!d) return []; var q = S2.q.trim().toLowerCase(); if (!q) return d;
    var qs = q.replace(/\s+/g, '');
    return d.filter(function (it) { return hay(S2.tab, it).indexOf(q) >= 0 || (it.sequence && clean(it.sequence).toLowerCase().indexOf(qs) >= 0); });
  }
  function meta(k, it) {
    var m = [];
    if (k === 'pairs') { var a = it.analysis || {}; if (it.plasmid_name) m.push('on ' + E(it.plasmid_name)); if (a.ok) { m.push(Number(a.region_bp).toLocaleString() + ' bp region'); if (a.ta != null) m.push('anneal ' + a.ta + ' \u00B0C'); } else if (a.error) m.push('<span style="color:#c0392b">not checked</span>'); }
    else {
      var seq = clean(it.sequence), len = seq ? seq.length : it.length; if (len) m.push(Number(len).toLocaleString() + ' bp');
      if (k === 'kitparts') { if (it.kit_name) m.push(E(it.kit_name)); if (it.part_type) m.push(E(it.part_type)); }
      if (it.project) m.push(E(it.project)); var box = it.box_number || it.box_location; if (box && box !== 'None') m.push('box ' + E(box)); if (it.use && it.use !== 'None') m.push(E(it.use)); else if (it.description && k !== 'plasmids') m.push(E(String(it.description).slice(0, 60)));
    }
    return m.join(' \u00B7 ');
  }
  function paint() {
    if (!listEl || !other()) return; var k = S2.tab, t = tabOf(k), d = S2.data[k], items = filtered(); S2.shown = items; if (S2.sel >= items.length) S2.sel = Math.max(0, items.length - 1);
    if (countEl) countEl.textContent = d ? '(' + (S2.q.trim() ? items.length + ' of ' + d.length : d.length) + ')' : '';
    if (!d) { listEl.innerHTML = '<div class="pf-empty">' + (S2.failed[k] ? 'Could not load the list. <a href="#" id="pf2-retry">Try again</a>' : 'Loading\u2026') + '</div>'; var r = listEl.querySelector('#pf2-retry'); if (r) r.addEventListener('click', function (e) { e.preventDefault(); load(k, true); }); return; }
    if (!items.length) { listEl.innerHTML = '<div class="pf-empty">' + (S2.q.trim() ? 'No ' + t.noun + ' matches \u201C' + E(S2.q.trim()) + '\u201D.' : 'Nothing in this list yet.') + '</div>'; return; }
    listEl.innerHTML = items.map(function (it, i) {
      var seq = clean(it.sequence), h = '<div class="pf-row' + (i === S2.sel ? ' sel' : '') + '" role="option" data-i="' + i + '" data-id="' + (it.id == null ? '' : it.id) + '"><div class="pf-r1"><span class="pf-name">' + E(it.name) + '</span><span class="pf-meta">' + meta(k, it) + '</span></div>';
      if (k === 'pairs') h += '<div class="pf-seq">F ' + E(it.fwd_name || '(deleted)') + ' \u00B7 R ' + E(it.rev_name || '(deleted)') + '</div>';
      else if (seq) h += '<div class="pf-seq">' + E(seq.length > 160 ? seq.slice(0, 160) + '\u2026 (' + seq.length + ' bp)' : seq) + '</div>';
      h += '<div class="pf-btns">';
      if (k === 'pairs') h += '<button type="button" class="pf-b" data-act="seq" title="Copy both primers, name then sequence, one per line">Copy primers</button><button type="button" class="pf-b" data-act="cloning">Load into Cloning</button><button type="button" class="pf-b" data-act="open">Open in DNA manager</button>';
      else h += '<button type="button" class="pf-b" data-act="seq">Copy sequence</button><button type="button" class="pf-b" data-act="both">Copy name + sequence</button><button type="button" class="pf-b" data-act="cloning">Open in Cloning</button><button type="button" class="pf-b" data-act="open">Open in DNA manager</button>';
      return h + '</div></div>';
    }).join('');
    var cur = listEl.querySelector('.pf-row.sel'); if (cur && cur.scrollIntoView) cur.scrollIntoView({ block: 'nearest' });
  }
  function setSel(i) {
    if (!S2.shown.length) return; S2.sel = Math.max(0, Math.min(i, S2.shown.length - 1));
    Array.prototype.forEach.call(listEl.querySelectorAll('.pf-row'), function (r) { r.classList.toggle('sel', +r.getAttribute('data-i') === S2.sel); });
    var cur = listEl.querySelector('.pf-row.sel'); if (cur && cur.scrollIntoView) cur.scrollIntoView({ block: 'nearest' });
  }

  /* ---- actions ---- */
  function fallbackCopy(t) {
    var ta = document.createElement('textarea'); ta.value = t; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
    document.body.appendChild(ta); ta.select(); try { ta.setSelectionRange(0, t.length); } catch (e) { /* select() is enough */ }
    var ok = false; try { ok = document.execCommand('copy'); } catch (e) { ok = false; } ta.remove(); return ok;
  }
  function copyText(t) {
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(t).then(function () { return true; }, function () { return fallbackCopy(t); });
    return Promise.resolve(fallbackCopy(t));
  }
  async function sequenceOf(k, it) {
    var s = clean(it.sequence); if (s) return s;
    var t = tabOf(k); try { var d = await api('GET', '/api/cloning/sequences/' + t.type + '/' + it.id + '/parse'); return clean(d.seq || d.sequence); } catch (e) { return ''; }
  }
  function closePanel() { if (panel && panel.classList.contains('open') && typeof window._pfToggle === 'function') window._pfToggle(); }   // the original panel closes itself the same way before it navigates
  function openManager(k, it) {
    var t = tabOf(k); if (typeof navigateWith !== 'function') { say('Cannot open the DNA manager from here', true); return; }
    closePanel();
    if (k === 'pairs') { if (typeof _dna !== 'undefined') _dna.tab = 'pairs'; navigateWith('import_data', {}); return; }
    navigateWith('import_data', { dnaTable: t.table, dnaId: it.id, dnaName: it.name });
  }
  async function act(i, how) {
    var it = S2.shown[i], k = S2.tab; if (!it) return;
    if (how === 'open') { openManager(k, it); return; }
    if (how === 'cloning') {
      if (typeof navigateWith !== 'function') return;
      closePanel();
      if (k === 'pairs') { window._pairPending = { id: it.id, name: it.name, plasmid_id: it.plasmid_id, fwd: { id: it.fwd_id, name: it.fwd_name, sequence: it.fwd_sequence }, rev: { id: it.rev_id, name: it.rev_name, sequence: it.rev_sequence }, at: Date.now() }; navigateWith('cloning', { type: 'plasmid', id: it.plasmid_id }); }
      else navigateWith('cloning', { type: tabOf(k).type, id: it.id });
      return;
    }
    var text, what;
    if (k === 'pairs') {
      if (!it.fwd_sequence || !it.rev_sequence) { say('A primer of this pair has been deleted', true); return; }
      text = (it.fwd_name || 'forward') + '\t' + clean(it.fwd_sequence) + '\n' + (it.rev_name || 'reverse') + '\t' + clean(it.rev_sequence); what = 'both primers of ' + it.name;
    } else {
      var seq = await sequenceOf(k, it); if (!seq) { say(it.name + ' has no sequence to copy', true); return; }
      text = how === 'both' ? it.name + '\t' + seq : seq; what = (how === 'both' ? 'name + sequence of ' : 'the sequence of ') + it.name + ' (' + seq.length + ' bp)';
    }
    copyText(text).then(function (ok) { say(ok ? 'Copied ' + what : 'Could not copy. Select the sequence and copy it by hand.', !ok); if (panel.classList.contains('open') && qEl && document.activeElement !== qEl && !window.matchMedia('(max-width:640px)').matches) qEl.focus(); });
  }
  function onListClick(e) {
    var row = e.target.closest ? e.target.closest('.pf-row') : null; if (!row) return;
    var i = +row.getAttribute('data-i'); setSel(i);
    var b = e.target.closest ? e.target.closest('button[data-act]') : null; if (b) act(i, b.getAttribute('data-act'));
  }

  function boot() { if (!build()) { var n = 0, iv = setInterval(function () { if (build() || ++n > 40) clearInterval(iv); }, 250); } }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
  window._pfLists = { tab: function (k) { if (build() && tabOf(k)) setTab(k, false); }, current: function () { return S2.tab; } };
})();
/* END (float-lists) */

/* BEGIN (dna-dock) */
(function () {
  if (typeof api !== 'function' || typeof toast !== 'function') { if (window.console) console.warn('dna-dock: not installed, missing api/toast'); return; }
  /* The DNA panel (Alt+P, the DNA tab on the right edge) as Cloning's sequence list, with a layout setting (dna-dock).
     * Cloning's own "Sequences" list is retired: the \u00BB button at the top of the viewer opens this panel instead (cloning.js: _clToggleSidebar).
     * LAYOUT (a button in the panel's title bar, and "DNA list" in Cloning's Layout menu; localStorage lab_pf_dock): free floating (as it always was) or DOCKED TO THE LEFT: stuck to the left of the page, from under the
       header to the bottom, with the page making room for it (html.pf-dock-open pads #content; Cloning's tab bar and docked tool windows move over too). Drag its right edge for the width (lab_pf_dockw).
       A phone always keeps the bottom sheet. While docked the panel's floating place and size (lab_primer_float) are left alone.
     * ON CLONING, clicking a row (or Enter, or its "Open in Cloning" button) opens that entry in the viewer AND LEAVES THE PANEL OPEN, so the list works like the old sidebar; Shift+Enter copies name + sequence, Alt+Enter opens the
       entry in the DNA manager. Primers open too. Elsewhere the panel works exactly as before (rows carry data-id for this). */
  var LS = 'lab_pf_dock', LW = 'lab_pf_dockw', panel = null, W = 340, built = false;
  function ls(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function put(k, v) { try { localStorage.setItem(k, String(v)); } catch (e) { /* this visit only */ } }
  function clamp(n, a, b) { return Math.max(a, Math.min(b, n)); }
  function narrow() { return !!(window.matchMedia && window.matchMedia('(max-width:640px)').matches); }
  function mode() { return ls(LS) === 'left' ? 'left' : 'float'; }
  var w0 = parseInt(ls(LW), 10); if (w0 >= 240) W = w0;
  function maxW() { return Math.max(260, Math.min(640, Math.round(window.innerWidth * 0.6))); }
  window._pfDockMode = mode;

  (function css() {
    if (document.getElementById('pfd-css')) return; var st = document.createElement('style'); st.id = 'pfd-css';
    st.textContent = '#pf-panel.pf-docked{left:var(--pfd-l,0)!important;top:var(--pfd-t,60px)!important;right:auto!important;bottom:0!important;width:var(--pfd-w,340px)!important;height:auto!important;max-height:none!important;max-width:none!important;resize:none!important;border-radius:0 8px 0 0}' +
      '#pf-panel.pf-docked .pf-head{cursor:default}.pf-dh{display:none}#pf-panel.pf-docked .pf-dh{display:block;position:absolute;top:0;bottom:0;right:0;width:9px;cursor:ew-resize;touch-action:none;z-index:6}#pf-panel.pf-docked .pf-dh::after{content:"";position:absolute;top:50%;right:2px;width:4px;height:60px;margin-top:-30px;border-radius:2px;background:#3d6b4f;opacity:.5}' +
      'html.pf-dock-open body.cl-hdr-auto header{left:calc(var(--pfd-w,340px) + 14px)!important;width:auto!important;right:0!important}' +
      'html.pf-dock-open #content{padding-left:calc(var(--pfd-w,340px) + 14px)}#pf-dock{font-size:.95rem}@media (max-width:640px){#pf-dock{display:none}}';
    document.head.appendChild(st);
  })();

  var SIG = '', INAPPLY = false;
  function apply() {
    if (!panel || INAPPLY) return; INAPPLY = true; try { apply2(); } finally { INAPPLY = false; }
  }
  function apply2() {
    var root = document.documentElement, dk = mode() === 'left' && !narrow(), open = panel.classList.contains('open'), was = !!window.__pfDocked;
    window.__pfDocked = dk; if (panel.classList.contains('pf-docked') !== dk) panel.classList.toggle('pf-docked', dk);
    var main = document.getElementById('main') || document.querySelector('.main'), hd = document.querySelector('header'), left = main ? Math.round(main.getBoundingClientRect().left) : 0, top = hd ? Math.round(hd.getBoundingClientRect().bottom) : 60;
    W = clamp(W, 260, maxW()); root.style.setProperty('--pfd-l', left + 'px'); root.style.setProperty('--pfd-t', Math.max(0, top) + 'px'); root.style.setProperty('--pfd-w', W + 'px');
    var want = dk && open; if (root.classList.contains('pf-dock-open') !== want) root.classList.toggle('pf-dock-open', want);
    var b = document.getElementById('pf-dock'); if (b) { var g = dk ? '\u2922' : '\u21E4', t = dk ? 'Float this panel (move and resize it anywhere)' : 'Dock this panel to the left of the page'; if (b.textContent !== g) b.textContent = g; b.title = t; b.setAttribute('aria-label', t); }
    var sg = [dk, open, left, top, W].join('|'); if (sg !== SIG) { SIG = sg; try { window.dispatchEvent(new Event('resize')); } catch (e) { /* next render */ } }          /* only when something moved: the resize listener below calls apply again */
  }
  window._pfSetDock = function (m) {
    if (m !== 'left' && m !== 'float') return; put(LS, m); apply(); try { window.dispatchEvent(new Event('resize')); } catch (e) { /* next render */ }
    var mm = document.getElementById('cldw-menu'); if (mm) mm.remove(); if (typeof toast === 'function') toast(m === 'left' ? 'The DNA list is docked to the left' : 'The DNA list floats again');
  };

  function build() {
    if (built) return true; panel = document.getElementById('pf-panel'); if (!panel) return false; var head = panel.querySelector('.pf-head'); if (!head) return false; built = true;
    var b = document.createElement('button'); b.type = 'button'; b.className = 'pf-ib'; b.id = 'pf-dock'; head.insertBefore(b, head.querySelector('#pf-refresh') || head.lastChild);
    b.addEventListener('click', function () { window._pfSetDock(mode() === 'left' ? 'float' : 'left'); });
    var dh = document.createElement('div'); dh.className = 'pf-dh'; dh.title = 'Drag to change the width'; panel.appendChild(dh);
    dh.addEventListener('pointerdown', function (e) {
      e.preventDefault(); var sx = e.clientX, w0 = W, done = false; try { dh.setPointerCapture(e.pointerId); } catch (x) { /* the move still works over the handle */ }
      var mv = function (ev) { if (ev.pointerType === 'mouse' && ev.buttons === 0) { up(); return; } W = clamp(w0 + (ev.clientX - sx), 260, maxW()); document.documentElement.style.setProperty('--pfd-w', W + 'px'); };
      var up = function () { if (done) return; done = true; ['pointermove', 'pointerup', 'pointercancel', 'lostpointercapture'].forEach(function (n) { dh.removeEventListener(n, n === 'pointermove' ? mv : up); }); put(LW, W); try { window.dispatchEvent(new Event('resize')); } catch (x) { /* next render */ } };
      dh.addEventListener('pointermove', mv); dh.addEventListener('pointerup', up); dh.addEventListener('pointercancel', up); dh.addEventListener('lostpointercapture', up);
    });
    dh.addEventListener('dblclick', function () { W = 340; put(LW, W); apply(); });
    document.addEventListener('pointerdown', function (e) { if (window.__pfDocked && e.target.closest && e.target.closest('#pf-head') && !e.target.closest('button')) { e.stopImmediatePropagation(); } }, true);          // a docked panel is not dragged by its title bar
    if (window.MutationObserver) new MutationObserver(function () { apply(); hint(); }).observe(panel, { attributes: true, attributeFilter: ['class'] });
    window.addEventListener('resize', function () { apply(); }); apply(); return true;
  }

  /* ---- on Cloning: a row opens the entry in the viewer, and the panel stays ---- */
  var TYPES = { primers: 'primer', plasmids: 'plasmid', gblocks: 'gblock', kitparts: 'kitpart', parts: 'part' };
  function onCloning() { return typeof S !== 'undefined' && S.view === 'cloning' && typeof _clSelectSequence === 'function'; }
  function pickMode() { return typeof S !== 'undefined' && S.view === 'sanger' && !!(window._pfPick && typeof window._pfPick.onPick === 'function'); }      // a page (Sanger) that wants the row you click: window._pfPick = {onPick(entry), isPicked(type, id), hint, button}
  function pageMode() { return pickMode() || onCloning(); }
  function tabKey() { return (window._pfLists && window._pfLists.current && window._pfLists.current()) || 'primers'; }
  function openRow(row) {
    if (!row || !pageMode()) return false; var k = tabKey(), type = TYPES[k], id = row.getAttribute('data-id'); if (!id) return false;
    if (pickMode()) { var nm = (row.querySelector('.pf-name') || {}).textContent || ''; window._pfPick.onPick({ tab: k, type: type || '', id: parseInt(id, 10), name: nm.trim() }); return true; }
    if (!type) return false; _clSelectSequence(type, parseInt(id, 10)); return true;
  }
  function hint() {
    var f = panel && panel.querySelector('.pf-foot > span'); if (!f) return;
    var mode = pickMode() ? 'pick' : (onCloning() ? 'cl' : ''), want = mode === 'pick' ? '\u2191\u2193 choose \u00B7 ' + (window._pfPick.hint || 'click or Enter uses it') + ' \u00B7 Shift+Enter copies name + sequence \u00B7 Alt+Enter opens it in the DNA manager \u00B7 Esc closes' : '\u2191\u2193 choose \u00B7 click or Enter opens it in Cloning \u00B7 Shift+Enter copies name + sequence \u00B7 Alt+Enter opens it in the DNA manager \u00B7 Esc closes';
    if (mode) { if (f.getAttribute('data-c') !== mode + want) { if (!f.getAttribute('data-orig')) f.setAttribute('data-orig', f.textContent); f.setAttribute('data-c', mode + want); f.textContent = want; } }
    else if (f.getAttribute('data-c')) { f.removeAttribute('data-c'); f.textContent = f.getAttribute('data-orig') || f.textContent; }
  }
  document.addEventListener('click', function (e) {
    if (!panel || !e.target.closest || !e.target.closest('#pf-panel')) return; var row = e.target.closest('.pf-row'); if (!row || !pageMode()) return;
    var btn = e.target.closest('button[data-act]'), a = btn && btn.getAttribute('data-act');
    if (btn && a !== 'cloning') return;                                  // Copy / DNA manager keep doing what they say
    if (tabKey() === 'pairs') return;                                    // a pair loads through the panel's own button
    if (openRow(row)) { e.stopImmediatePropagation(); e.preventDefault(); Array.prototype.forEach.call(panel.querySelectorAll('.pf-row.sel'), function (r) { r.classList.remove('sel'); }); row.classList.add('sel'); }
  }, true);
  document.addEventListener('keydown', function (e) {
    if (!panel || !pageMode() || e.key !== 'Enter' || e.shiftKey || e.altKey || e.ctrlKey || e.metaKey || e.target.id !== 'pf-q') return; if (tabKey() === 'pairs') return;
    var row = panel.querySelector('.pf-row.sel'); if (openRow(row)) { e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);

  /* ---- the » button's tooltip, and the entry that is open in Cloning marked in the list ---- */
  function retitle() { Array.prototype.forEach.call(document.querySelectorAll('button[onclick*="_clToggleSidebar"]'), function (b) { var t = 'DNA lists (' + (window._sc && _sc.label ? _sc.label('primers') : 'Alt + P') + ')'; if (b.title !== t) b.title = t; }); }
  function markCur() {
    if (!panel) return; var cur = (typeof _cl !== 'undefined' && _cl && _cl.selected) ? _cl.selected : null, type = TYPES[tabKey()], pm = pickMode();
    Array.prototype.forEach.call(panel.querySelectorAll('.pf-row'), function (r) {
      var id = r.getAttribute('data-id'), on = pm ? !!(type && typeof window._pfPick.isPicked === 'function' && window._pfPick.isPicked(type, id)) : !!(cur && onCloning() && type && cur.type === type && String(cur.id) === id);
      if (r.classList.contains('pf-cur') !== on) r.classList.toggle('pf-cur', on);
      var b = r.querySelector('button[data-act="cloning"]'); if (b) { var want = pm ? (window._pfPick.button || 'Use') : (b.getAttribute('data-orig') || ''); if (pm && !b.getAttribute('data-orig')) b.setAttribute('data-orig', b.textContent); if (want && b.textContent !== want) b.textContent = want; }
    });
  }
  (function () { var st = document.createElement('style'); st.textContent = '.pf-row.pf-cur{border-left:3px solid #5b7a5e;background:rgba(91,122,94,.1)}.pf-row.pf-cur .pf-name::after{content:" \u00B7 open";font-weight:400;font-size:.68rem;color:#5b7a5e}'; document.head.appendChild(st); })();
  if (typeof _clSelectSequence === 'function') { var oSel = _clSelectSequence; window._clSelectSequence = _clSelectSequence = function () { var r = oSel.apply(this, arguments); setTimeout(markCur, 500); setTimeout(markCur, 1500); return r; }; }
  var RT = null; new MutationObserver(function () { clearTimeout(RT); RT = setTimeout(function () { retitle(); markCur(); }, 60); }).observe(document.body, { childList: true, subtree: true });
  /* one picker for choosing DNA everywhere: window._dlPick (the "Choose the vector" dialog of the Assembly designer). This adds the helper for fields that hold typed DNA NAMES (a comma list), and puts the dialog above the DNA panel. */
  window._dnaPickInto = function (input, opts) {
    opts = opts || {}; if (!input || typeof window._dlPick !== 'function') { toast('The DNA list is not available here', true); return; }
    window._dlPick({ title: opts.title || 'Choose DNA from your lists', types: opts.types || ['plasmid', 'gblock', 'part', 'kitpart', 'primer'], multi: true, okLabel: 'Add', onPick: function (items) {
      var cur = String(input.value || '').split(/[,;\n]+/).map(function (x) { return x.trim(); }).filter(Boolean), low = cur.map(function (x) { return x.toLowerCase(); });
      items.forEach(function (it) { if (low.indexOf(String(it.name).toLowerCase()) < 0) cur.push(it.name); }); input.value = cur.join(', ');
      input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new Event('change', { bubbles: true })); input.focus();
    } });
  };
  (function () { var st = document.createElement('style'); st.textContent = '.dl-ov{z-index:9500!important}'; document.head.appendChild(st); })();
  window._pfMark = function () { try { markCur(); hint(); } catch (e) { /* the list repaints on the next change */ } };
  function boot() { if (!build()) { var n = 0, iv = setInterval(function () { if (build() || ++n > 40) clearInterval(iv); }, 250); } }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
/* END (dna-dock) */

/* BEGIN (pairs-dna-pick) */
(function () {
  /* The pair editor's Plasmid field: the shared DNA picker (window._dlPick). The drop-down stays in the editor, hidden (_dprSaveEdit reads it); choosing sets it and the name shown beside the button. */
  window._dprPickPlasmid = function () {
    var sel = document.getElementById('dpr-e-pl'), lab = document.getElementById('dpr-e-pln'); if (!sel) return;
    if (typeof window._dlPick !== 'function') { toast('The DNA list is not available here', true); return; }
    window._dlPick({ title: 'Choose the plasmid for this pair', types: ['plasmid'], multi: false, okLabel: 'Use', onPick: function (items) {
      var p = items[0]; if (!p) return; var v = String(p.id); if (!Array.prototype.some.call(sel.options, function (o) { return o.value === v; })) sel.add(new Option(p.name, v)); sel.value = v; if (lab) lab.textContent = p.name;
    } });
  };
})();
/* END (pairs-dna-pick) */

/* BEGIN (dna-hover) */
(function () {
  if (typeof _dna === 'undefined' || typeof navigateWith !== 'function') { if (window.console) console.warn('dna-hover: not installed, the DNA link engine was not found'); return; }
  /* A floater for the blue-underlined DNA names (a.dna-link, made by the auto-linking engine above): hover a name and, after a moment, a card appears ABOVE it (below it when there is no room) with the entry's name, kind, USE, project and length, and three buttons:
     DNA manager (opens that entry), Cloning (loads its sequence), Sanger (starts a new alignment with it as the reference). Cloning needs a sequence or file, Sanger a reference sequence (a plasmid or kit part with a .gb, or a gBlock / part with a sequence; never a primer),
     so a button that cannot work is greyed. The card stays while the pointer is over the name or the card, goes when it leaves, on Escape, on scroll, or on a click. A click on the name still opens the detailed popover (which now also has Sanger). Not shown on a touch screen. */
  /* Two things the click popover needed in any view (it only worked after the DNA manager page had been opened once): its container element, and its styles (they ship inside the DNA manager's own page and are gone when you leave it, so the names
     also fell back to the browser's default link look). The popover's rules are loaded once into the page head (the green dashed link rule is NOT: the names are blue and underlined, set explicitly here). */
  function ensureUi() {
    if (!document.getElementById('dna-styles-global') && typeof _dnaStyles === 'function') {
      var t = document.createElement('div'); t.innerHTML = _dnaStyles(); var st = t.querySelector('style');
      if (st) { st.id = 'dna-styles-global'; st.textContent = st.textContent.replace(/a\.dna-link[^{]*\{[^}]*\}/g, ''); document.head.appendChild(st); }
      var bl = document.createElement('style'); bl.id = 'dna-link-blue'; bl.textContent = 'a.dna-link{color:#1d5fae;text-decoration:underline;text-underline-offset:2px;cursor:pointer}a.dna-link:hover{color:#134a8c}'; document.head.appendChild(bl);
    }
    if (!document.getElementById('dna-popover')) { var pop = document.createElement('div'); pop.id = 'dna-popover'; pop.className = 'dna-popover'; pop.style.display = 'none'; document.body.appendChild(pop); }
  }
  if (typeof _dnaShowPopover === 'function') { var oShow = _dnaShowPopover; _dnaShowPopover = function () { ensureUi(); return oShow.apply(this, arguments); }; }
  if (document.body) ensureUi(); else document.addEventListener('DOMContentLoaded', ensureUi);
  var TYPE = { primer: 'Primer', plasmid: 'Plasmid', gblock: 'gBlock', kit_part: 'Kit part', part: 'Part' }, TABLE = { primer: 'primers', plasmid: 'plasmids', gblock: 'gblocks', kit_part: 'kit_parts', part: 'parts' };
  var el = null, showT = null, hideT = null, cur = null, DELAY = 260, GRACE = 240;
  function E(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function CL(t) { return t === 'kit_part' ? 'kitpart' : t; }
  function lookup(name) { var l = (_dna.nameLookup || {})[String(name || '').toLowerCase()]; return l ? { type: l.type, item: l.item } : null; }
  function canClone(type, it) { return !!(it.gb_file || it.sequence); }
  function canSanger(type, it) { return type !== 'primer' && !!(it.gb_file || ((type === 'gblock' || type === 'part') && it.sequence)); }
  window._dnaGoSanger = function (type, id) { if (typeof _dnaClosePopover === 'function') _dnaClosePopover(); hide(); navigateWith('sanger', { type: type, id: id }); };
  (function css() {
    if (document.getElementById('dh-css')) return; var st = document.createElement('style'); st.id = 'dh-css';
    st.textContent = '#dna-hover{position:fixed;z-index:9300;width:300px;max-width:calc(100vw - 16px);background:#fffdf9;border:1px solid #d5cec0;border-radius:10px;box-shadow:0 10px 30px rgba(60,52,42,.28);font-size:.84rem;color:#4a4139;padding:10px 12px;display:none}' +
      '#dna-hover .dh-h{display:flex;gap:8px;align-items:baseline;flex-wrap:wrap}#dna-hover .dh-name{font-weight:700;font-size:.95rem;word-break:break-all}#dna-hover .dh-t{font-size:.64rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72}' +
      '#dna-hover .dh-lab{font-size:.62rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;margin-top:7px}#dna-hover .dh-use{line-height:1.4;display:-webkit-box;-webkit-line-clamp:4;-webkit-box-orient:vertical;overflow:hidden}#dna-hover .dh-use.none{color:#a39a8c;font-style:italic}#dna-hover .dh-m{font-size:.74rem;color:#8a7f72;margin-top:5px}' +
      '#dna-hover .dh-b{display:flex;gap:6px;margin-top:10px}#dna-hover .dh-b button{flex:1;padding:5px 6px;border:1px solid #d5cec0;border-radius:6px;background:#faf8f4;color:#3d5a3f;cursor:pointer;font:inherit;font-size:.78rem;font-weight:600;white-space:nowrap}' +
      '#dna-hover .dh-b button:hover:not(:disabled){background:#eef2ee;border-color:#5b7a5e}#dna-hover .dh-b button:disabled{opacity:.38;cursor:default}' +
      '#dna-hover .dh-ar{position:absolute;width:12px;height:12px;background:#fffdf9;border:1px solid #d5cec0;transform:rotate(45deg)}#dna-hover.up .dh-ar{bottom:-7px;border-top:none;border-left:none}#dna-hover.down .dh-ar{top:-7px;border-bottom:none;border-right:none}';
    document.head.appendChild(st);
  })();
  function hide() { clearTimeout(showT); clearTimeout(hideT); if (el) el.style.display = 'none'; cur = null; }
  function show(link) {
    var l = lookup(link.getAttribute('data-dna-name')); if (!l) return; var it = l.item, type = l.type;
    if (!el) { el = document.createElement('div'); el.id = 'dna-hover'; el.setAttribute('role', 'tooltip'); document.body.appendChild(el); el.addEventListener('click', onBtn); }
    var use = String(it.use || it.description || '').trim(), meta = [];
    if (it.project) meta.push(E(it.project) + (it.subcategory ? ' \u203A ' + E(it.subcategory) : '')); var n = it.sequence ? String(it.sequence).length : it.length; if (n) meta.push(n + (type === 'primer' ? ' nt' : ' bp')); if (it.antibiotic_resistance || it.resistance) meta.push(E(it.antibiotic_resistance || it.resistance));
    var cl = canClone(type, it), sg = canSanger(type, it);
    el.innerHTML = '<div class="dh-h"><span class="dh-name">' + E(it.name) + '</span><span class="dh-t">' + (TYPE[type] || E(type)) + '</span></div><div class="dh-lab">Use</div><div class="dh-use' + (use ? '' : ' none') + '">' + (use ? E(use) : 'No use recorded') + '</div>' + (meta.length ? '<div class="dh-m">' + meta.join(' \u00B7 ') + '</div>' : '') +
      '<div class="dh-b"><button type="button" data-a="dna" title="Open this entry in the DNA manager">DNA manager</button><button type="button" data-a="cloning"' + (cl ? '' : ' disabled') + ' title="' + (cl ? 'Open its sequence in Cloning' : 'It has no sequence or file to open') + '">Cloning</button><button type="button" data-a="sanger"' + (sg ? '' : ' disabled') + ' title="' + (sg ? 'Start a Sanger alignment against it' : (type === 'primer' ? 'A primer cannot be a Sanger reference' : 'It has no reference sequence (.gb) yet')) + '">Sanger</button></div><div class="dh-ar"></div>';
    el.setAttribute('data-type', type); el.setAttribute('data-id', it.id); el.setAttribute('data-name', it.name); el.style.display = 'block'; cur = link;
    var r = link.getBoundingClientRect(), w = el.offsetWidth, h = el.offsetHeight, up = r.top - h - 12 >= 8, top = up ? r.top - h - 12 : r.bottom + 12, left = Math.max(8, Math.min(r.left + r.width / 2 - w / 2, window.innerWidth - w - 8));
    el.className = up ? 'up' : 'down'; el.style.top = top + 'px'; el.style.left = left + 'px'; el.querySelector('.dh-ar').style.left = Math.max(14, Math.min(r.left + r.width / 2 - left - 6, w - 26)) + 'px';
  }
  function onBtn(e) {
    var b = e.target.closest && e.target.closest('button[data-a]'); if (!b || b.disabled) return; var a = b.getAttribute('data-a'), type = el.getAttribute('data-type'), id = parseInt(el.getAttribute('data-id'), 10), name = el.getAttribute('data-name'); hide();
    if (a === 'dna') navigateWith('import_data', { dnaTable: TABLE[type], dnaId: id, dnaName: name });
    else if (a === 'cloning') { if (typeof _dnaGoCloning === 'function') _dnaGoCloning(CL(type), id); else navigateWith('cloning', { type: CL(type), id: id }); }
    else if (a === 'sanger') navigateWith('sanger', { type: CL(type), id: id });
  }
  var noHover = !!(window.matchMedia && window.matchMedia('(hover: none)').matches);
  document.addEventListener('mouseover', function (e) {
    if (noHover) return; var a = e.target.closest && e.target.closest('a.dna-link'), h = e.target.closest && e.target.closest('#dna-hover');
    if (h) { clearTimeout(hideT); return; } if (!a) return; clearTimeout(hideT);
    if (cur === a && el && el.style.display === 'block') return; clearTimeout(showT); showT = setTimeout(function () { if (a.isConnected) show(a); }, DELAY);
  });
  document.addEventListener('mouseout', function (e) {
    var a = e.target.closest && e.target.closest('a.dna-link'), h = e.target.closest && e.target.closest('#dna-hover'); if (!a && !h) return; clearTimeout(showT); clearTimeout(hideT); hideT = setTimeout(hide, GRACE);
  });
  document.addEventListener('click', function (e) { if (e.target.closest && e.target.closest('#dna-hover')) return; hide(); }, true);
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') hide(); });
  window.addEventListener('scroll', hide, true); window.addEventListener('resize', hide);
})();
/* END (dna-hover) */

/* BEGIN (dna-card-key) */
(function () {
  if (typeof _dna === 'undefined') { if (window.console) console.warn('dna-card-key: not installed, the DNA link engine was not found'); return; }
  /* A keyboard way to the hover card (dna-hover) of a DNA name in the Workflow text, for when hovering does not do it. With the caret in or just after a DNA name, press Alt+I (the binding "dnacard" in
     Settings > Shortcuts; Alt+I when that list is not there): the same card appears at the name. Names you have just typed are found too (the page only links names when it is drawn): the name is looked up in
     the DNA list from the text around the caret. With the card open: 1 = DNA manager, 2 = Cloning, 3 = Sanger, Esc = close; any other key closes it and is typed as usual. It reuses the card by sending
     it a mouseover on the name, so the card itself (dna-hover) is unchanged. Only works with the caret inside the Workflow editor. */
  var kbOpen = false, temp = null;
  function cardEl() { return document.getElementById('dna-hover'); }
  function cardShown() { var c = cardEl(); return !!c && c.style.display === 'block'; }
  function inEditor() { var s = window.getSelection(); if (!s || !s.rangeCount || !s.anchorNode) return null; var n = s.anchorNode.nodeType === 1 ? s.anchorNode : s.anchorNode.parentElement; return n && n.closest ? n.closest('.wf-editor-area, #wf-doc') : null; }
  function dropTemp() { if (temp && temp.parentNode) temp.parentNode.removeChild(temp); temp = null; }
  function T(m, bad) { if (typeof toast === 'function') toast(m, !!bad); }
  function find() {
    var s = window.getSelection(), n = s.anchorNode, off = s.anchorOffset, el = n.nodeType === 1 ? n : n.parentElement, a = el.closest && el.closest('a.dna-link');
    if (a) return { link: a };
    if (n.nodeType === 3 && _dna.linkRegex && _dna.nameLookup) {                                  // a name typed in the text, not linked yet
      var re = new RegExp(_dna.linkRegex.source, 'g'), t = n.textContent, m, best = null, bd = 1e9;
      while ((m = re.exec(t))) { var st = m.index, en = st + m[0].length, d = off >= st && off <= en ? 0 : (off > en ? off - en : st - off); if (d < bd) { bd = d; best = { name: m[0], st: st, en: en }; } if (re.lastIndex === m.index) re.lastIndex++; }
      if (best && bd <= 40 && _dna.nameLookup[best.name.toLowerCase()]) { var r = document.createRange(); r.setStart(n, best.st); r.setEnd(n, best.en); return { name: best.name, rect: r.getBoundingClientRect() }; }
    }
    var blk = el.closest ? el.closest('p, div, li, td, th, h3, h4') : null, links = blk ? [].slice.call(blk.querySelectorAll('a.dna-link')) : [];   // a linked name elsewhere in this block
    if (links.length) { var before = links.filter(function (l) { return (l.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING) || l.contains(n); }); return { link: (before.length ? before[before.length - 1] : links[0]) }; }
    return null;
  }
  function open() {
    var f = find(); if (!f) { T('No DNA name at the cursor. Put the cursor in or just after one.', true); return; }
    var a = f.link;
    if (!a) {                                                                                      // an invisible stand-in the card can be placed against
      dropTemp(); a = temp = document.createElement('a'); a.className = 'dna-link'; a.setAttribute('data-dna-name', f.name);
      a.style.cssText = 'position:fixed;left:' + f.rect.left + 'px;top:' + f.rect.top + 'px;width:' + Math.max(1, f.rect.width) + 'px;height:' + Math.max(1, f.rect.height) + 'px;opacity:0;pointer-events:none;';
      document.body.appendChild(a);
    }
    a.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    setTimeout(function () {
      var c = cardEl(); if (!c || c.style.display !== 'block') { dropTemp(); T('That name is not in the DNA list', true); return; }
      kbOpen = true;
      if (!c.querySelector('.dh-key')) c.insertAdjacentHTML('beforeend', '<div class="dh-key" style="font-size:.68rem;color:#8a7f72;margin-top:6px">Press 1 DNA manager \u00b7 2 Cloning \u00b7 3 Sanger \u00b7 Esc closes</div>');
    }, 380);
  }
  function match(e) {
    if (window._sc && typeof _sc.match === 'function') { try { return _sc.match(e, 'dnacard'); } catch (x) { /* fall back */ } }
    return e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && (e.key === 'i' || e.key === 'I' || e.code === 'KeyI');
  }
  document.addEventListener('keydown', function (e) {
    if (kbOpen) {
      if (!cardShown()) { kbOpen = false; dropTemp(); }
      else if (e.key === 'Escape') { kbOpen = false; return; }                                       // the card's own handler closes it
      else if (!e.ctrlKey && !e.metaKey && !e.altKey && /^[123]$/.test(e.key)) {
        var b = cardEl().querySelector('button[data-a="' + ['dna', 'cloning', 'sanger'][+e.key - 1] + '"]');
        e.preventDefault(); e.stopPropagation(); kbOpen = false; if (b && !b.disabled) b.click(); else T('That button is not available for this entry', true); return;
      }
      else if (!/^(Shift|Control|Alt|Meta)$/.test(e.key) && !match(e)) { kbOpen = false; var c0 = cardEl(); if (c0) c0.style.display = 'none'; dropTemp(); }
    }
    if (!match(e) || !inEditor()) return;
    e.preventDefault(); e.stopPropagation();
    if (cardShown()) { var c = cardEl(); c.style.display = 'none'; kbOpen = false; dropTemp(); return; }                  // the same key again closes it
    open();
  }, true);
})();
/* END (dna-card-key) */
