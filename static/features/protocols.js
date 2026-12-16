// ── PROTOCOLS ─────────────────────────────────────────────────────────────────

(function injectProtoStyles() {
  if (document.getElementById('proto-styles')) return;
  var s = document.createElement('style');
  s.id = 'proto-styles';
  s.textContent = [
    '.proto-import-box{background:#f0ebe3;border:1px solid #d5cec0;border-radius:8px;padding:16px;margin-bottom:20px}',
    '.proto-import-tabs{display:flex;gap:6px;margin-bottom:14px;flex-wrap:wrap}',
    '.proto-tab{background:none;border:1px solid #d5cec0;border-radius:5px;padding:5px 14px;font-size:12px;cursor:pointer;color:#8a7f72;font-family:inherit}',
    '.proto-tab.active{background:#faf8f4;color:#4a4139;border-color:#b0a898;font-weight:600}',
    '.proto-import-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}',
    '.proto-import-row input[type=text]{flex:1;min-width:160px}',
    '.proto-import-col{display:flex;flex-direction:column;gap:8px}',
    '.proto-import-col input[type=text]{width:100%}',
    '.proto-import-col textarea{width:100%;min-height:100px;font-family:"SF Mono",Monaco,Consolas,monospace;font-size:12px;resize:vertical}',
    '.proto-search-bar{margin-bottom:10px}',
    '.proto-search-bar input{width:100%}',
    '.steps-list{margin:12px 0 0;padding-left:22px;color:#4a4139;font-size:13px;line-height:1.7}',
    '.steps-list li{margin-bottom:2px}',
    '.steps-text{font-family:"SF Mono",Monaco,Consolas,monospace;font-size:12px;background:#f0ebe3;border-radius:5px;padding:10px 12px;white-space:pre-wrap;color:#4a4139;margin-top:12px}',
    '.recipe-section{margin-top:18px}',
    '.recipe-section-head{font-size:.72rem;letter-spacing:.12em;text-transform:uppercase;font-weight:600;color:#8a7f72;margin-bottom:8px;display:flex;align-items:center;justify-content:space-between}',
    '.recipe-wrap{overflow-x:auto}',
    '.recipe-table{border-collapse:collapse;font-size:13px;color:#4a4139;min-width:100%}',
    '.recipe-table th{background:#f0ebe3;border:1px solid #d5cec0;padding:6px 10px;text-align:left;font-weight:600;font-size:12px;white-space:nowrap;position:relative}',
    '.recipe-table td{border:1px solid #e8e2d8;padding:0}',
    '.recipe-table td input{width:100%;border:none;background:transparent;padding:6px 10px;font-size:13px;font-family:inherit;color:#4a4139;outline:none;min-width:80px}',
    '.recipe-table td input:focus{background:#fff8f0}',
    '.recipe-table th .del-col{position:absolute;top:2px;right:3px;background:none;border:none;cursor:pointer;font-size:10px;color:#c0b8b0;padding:0;line-height:1}',
    '.recipe-table th .del-col:hover{color:#c0392b}',
    '.recipe-table .del-row{background:none;border:none;cursor:pointer;font-size:13px;color:#c0b8b0;padding:4px 8px;width:100%;height:100%}',
    '.recipe-table .del-row:hover{color:#c0392b;background:#fff0f0}',
    '.recipe-table th input.col-rename{border:none;background:transparent;font-size:12px;font-weight:600;font-family:inherit;color:#4a4139;outline:none;width:100%;padding:0}',
    '.recipe-table th input.col-rename:focus{background:#fff8f0;border-radius:2px}',
    '.recipe-add-row{display:flex;gap:8px;margin-top:8px;align-items:center;flex-wrap:wrap}',
    '.row-mv{background:none;border:none;cursor:pointer;font-size:10px;color:#c0b8b0;padding:1px 3px;line-height:1}',
    '.row-mv:hover{color:#4a4139}',
    '.row-mv:disabled{color:#e8e2d8;cursor:default}',
    '.col-mv{background:none;border:none;cursor:pointer;font-size:8px;color:#c0b8b0;padding:0 1px;line-height:1;flex-shrink:0}',
    '.col-mv:hover{color:#4a4139}',
    '.col-mv:disabled{color:#e8e2d8;cursor:default}',
    '.recipe-edit-actions{display:flex;gap:6px;align-items:center}',
    '.recipe-table-wrap{margin-bottom:14px;border:1px solid #d5cec0;border-radius:6px;overflow:hidden}',
    '.recipe-table-header{display:flex;align-items:center;background:#f0ebe3;padding:6px 10px;gap:8px}',
    '.recipe-table-header input{flex:1;font-size:12px;font-weight:600;border:none;background:transparent;color:#4a4139;outline:none}',
    '.recipe-table-header input:focus{background:#faf8f4;border-radius:2px}',
    '.recipe-table-body{padding:8px 10px}',
    '.recipe-totals-row td{font-weight:600;font-size:12px;color:#5b7a5e;background:#f0f6f0;padding:4px 10px;border:1px solid #e8e2d8}',
    '.manual-step-row{display:flex;gap:6px;align-items:center;margin-bottom:6px}',
    '.manual-step-row input{flex:1;font-size:13px}',
    '.manual-step-num{font-size:12px;color:#8a7f72;min-width:20px;text-align:right;flex-shrink:0}',
    '.manual-del-step{background:none;border:none;cursor:pointer;color:#c0b8b0;font-size:16px;padding:0 4px;flex-shrink:0;line-height:1}',
    '.manual-del-step:hover{color:#c0392b}',
    '.manual-recipe-section{margin-top:14px;border-top:1px solid #d5cec0;padding-top:14px}',
    '.manual-recipe-label{font-size:.72rem;letter-spacing:.12em;text-transform:uppercase;font-weight:600;color:#8a7f72;margin-bottom:8px}',
    '.active-run-card{background:#fff8e8;border:1px solid #e8d8a0;border-radius:8px;padding:12px 16px;margin-bottom:8px;display:flex;align-items:center;gap:12px;flex-wrap:wrap}',
    '.active-run-info{flex:1;min-width:180px}',
    '.active-run-title{font-weight:600;font-size:13px;color:#4a4139}',
    '.active-run-meta{font-size:12px;color:#8a7f72;margin-top:2px}',
    '.active-run-bar{height:4px;background:#e8e2d8;border-radius:2px;margin-top:6px}',
    '.active-run-fill{height:100%;background:#5b7a5e;border-radius:2px}',
    '.proto-link-badge{display:inline-flex;align-items:center;gap:4px;background:#e8f0e8;color:#5b7a5e;border:1px solid #c8d8c8;border-radius:3px;padding:1px 7px;font-size:11px;cursor:pointer;font-weight:600;vertical-align:middle;margin:0 2px}',
    '.proto-link-badge:hover{background:#d0e4d0}',
    '.proto-edit-step{display:flex;gap:6px;align-items:center;margin-bottom:6px;padding:4px;border-radius:4px;border:1px solid transparent}',
    '.proto-edit-step input{flex:1;font-size:13px}',
    '.proto-edit-step .link-btn{font-size:11px;color:#5b7a5e;background:none;border:1px solid #c8d8c8;border-radius:3px;padding:2px 7px;cursor:pointer;white-space:nowrap}',
    '.proto-edit-step .link-btn:hover{background:#e8f0e8}',
    '.proto-edit-step .move-btn{background:none;border:none;cursor:pointer;color:#b0a898;font-size:14px;padding:0 2px;line-height:1}',
    '.proto-edit-step .move-btn:hover{color:#4a4139}',
    '.proto-edit-step .move-btn:disabled{color:#e0dcd6;cursor:default}',
    '.proto-edit-mode-banner{background:#e8f0e8;border:1px solid #c8d8c8;border-radius:6px;padding:8px 14px;margin-bottom:12px;font-size:12px;color:#3d5e3f;display:flex;align-items:center;gap:8px}',
    '.run-history-section{margin-top:18px;border-top:1px solid #e8e2d8;padding-top:14px}',
    '.run-history-head{font-size:.72rem;letter-spacing:.12em;text-transform:uppercase;font-weight:600;color:#8a7f72;margin-bottom:8px}',
    '.run-history-row{border:1px solid #e8e2d8;border-radius:6px;margin-bottom:6px;overflow:hidden;background:#fff}',
    '.run-history-summary{display:flex;align-items:center;gap:10px;padding:8px 12px;cursor:pointer;user-select:none}',
    '.run-history-summary:hover{background:#f8f6f2}',
    '.run-history-date{font-size:12px;font-weight:600;color:#4a4139;min-width:80px}',
    '.run-history-pct{font-size:12px;color:#5b7a5e;min-width:60px}',
    '.run-history-devs{font-size:12px;color:#c97b3c}',
    '.run-history-group{font-size:11px;color:#8a7f72;flex:1}',
    '.run-history-detail{display:none;padding:10px 14px 12px;border-top:1px solid #e8e2d8;background:#faf8f4}',
    '.run-history-row.open .run-history-detail{display:block}',
    '.run-detail-steps{margin:0;padding-left:18px;font-size:12px;color:#4a4139;line-height:1.7}',
    '.run-detail-steps li{margin-bottom:2px}',
    '.run-detail-steps li.done{color:#8a7f72}',
    '.run-detail-steps li.done::marker{content:"\\2713  "}',
    '.run-detail-deviation{font-size:11px;color:#c97b3c;margin-left:4px}',
    '.copy-tbl-btn{background:none;border:1px solid #d5cec0;border-radius:4px;padding:2px 8px;font-size:11px;color:#8a7f72;cursor:pointer;white-space:nowrap}',
    '.copy-tbl-btn:hover{background:#f0ebe3;color:#4a4139}',
    '.proto-spinner{display:inline-block;width:14px;height:14px;border:2px solid #c8d8c8;border-top-color:#5b7a5e;border-radius:50%;animation:proto-spin .8s linear infinite;flex-shrink:0}',
    '@keyframes proto-spin{to{transform:rotate(360deg)}}',
    '.proto-layout{display:flex;gap:0;min-height:500px;border:1px solid #d5cec0;border-radius:8px;overflow:hidden;background:#faf8f4}',
    '.proto-sidebar{width:280px;min-width:220px;max-width:340px;border-right:1px solid #d5cec0;background:#f0ebe3;display:flex;flex-direction:column;overflow:hidden;flex-shrink:0;resize:horizontal}',
    '.proto-sidebar-inner{flex:1;overflow-y:auto;padding:10px}',
    '.proto-panels{flex:1;display:flex;flex-direction:column;min-width:0;overflow:hidden}',
    '.proto-panel-tabs{display:flex;gap:0;background:#e8e2d8;border-bottom:1px solid #d5cec0;overflow-x:auto;flex-shrink:0;min-height:34px}',
    '.proto-ptab{display:flex;align-items:center;gap:6px;padding:7px 14px;font-size:12px;color:#8a7f72;cursor:pointer;border-right:1px solid #d5cec0;white-space:nowrap;max-width:200px;user-select:none}',
    '.proto-ptab:hover{background:#f0ebe3}',
    '.proto-ptab.active{background:#faf8f4;color:#4a4139;font-weight:600;border-bottom:2px solid #5b7a5e}',
    '.proto-ptab .ptab-close{background:none;border:none;cursor:pointer;color:#c0b8b0;font-size:14px;padding:0;line-height:1;flex-shrink:0}',
    '.proto-ptab .ptab-close:hover{color:#c0392b}',
    '.proto-ptab-title{overflow:hidden;text-overflow:ellipsis}',
    '.proto-panel-content{flex:1;overflow-y:auto;padding:18px 20px}',
    '.proto-panel-empty{display:flex;align-items:center;justify-content:center;height:100%;color:#b0a898;font-size:14px;font-style:italic}',
    '.proto-panel{display:none}',
    '.proto-panel.active{display:block}',
    '.pli{padding:8px 10px;border-radius:6px;cursor:pointer;margin-bottom:4px;border:1px solid transparent;transition:background .1s}',
    '.pli:hover{background:#faf8f4;border-color:#d5cec0}',
    '.pli.selected{background:#faf8f4;border-color:#5b7a5e}',
    '.pli-title{font-weight:600;font-size:13px;color:#4a4139;margin-bottom:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.pli-meta{font-size:11px;color:#8a7f72;display:flex;gap:6px;align-items:center;flex-wrap:wrap}',
    '.pli-badge{display:inline-block;padding:1px 6px;border-radius:3px;font-size:10px;font-weight:600}',
    '.pli-badge.extracting{background:#fff3cd;color:#856404;animation:proto-pulse 1.5s ease-in-out infinite}',
    '.pli-badge.no-steps{background:#f8d7da;color:#721c24}',
    '@keyframes proto-pulse{0%,100%{opacity:1}50%{opacity:.5}}',
    '.tag-input-wrap{display:flex;flex-wrap:wrap;gap:4px;align-items:center;border:1px solid #d5cec0;border-radius:5px;padding:4px 8px;background:#faf8f4;min-height:30px}',
    '.tag-chip{display:inline-flex;align-items:center;gap:3px;background:#e8f0e8;color:#3d5e3f;border-radius:3px;padding:2px 6px;font-size:11px;font-weight:600}',
    '.tag-chip button{background:none;border:none;cursor:pointer;color:#5b7a5e;font-size:12px;padding:0;line-height:1}',
    '.tag-chip button:hover{color:#c0392b}',
    '.tag-input-wrap input{border:none;outline:none;background:transparent;font-size:12px;font-family:inherit;flex:1;min-width:80px;padding:2px 0}',
    '.proto-edit-step.dragging{opacity:.4}',
    '.proto-edit-step.drag-over{border-top:2px solid #5b7a5e}',
    '.proto-edit-step .drag-handle{cursor:grab;color:#c0b8b0;font-size:14px;padding:0 4px;user-select:none;flex-shrink:0}',
    '.proto-edit-step .drag-handle:active{cursor:grabbing}',
    '.proto-timer-btn{display:inline-flex;align-items:center;gap:3px;background:#e8f0e8;color:#5b7a5e;border:1px solid #c8d8c8;border-radius:3px;padding:1px 7px;font-size:11px;cursor:pointer;font-weight:600;vertical-align:middle;margin-left:4px;font-family:inherit}',
    '.proto-timer-btn:hover{background:#d0e4d0}',
    /* review modal */
    '.prv-overlay{position:fixed;inset:0;background:rgba(60,52,42,.45);display:flex;align-items:center;justify-content:center;z-index:2000;padding:20px}',
    '.prv-modal{background:#faf8f4;border:1px solid #d5cec0;border-radius:10px;width:100%;max-width:700px;max-height:90vh;display:flex;flex-direction:column;overflow:hidden}',
    '.prv-header{display:flex;align-items:center;justify-content:space-between;padding:14px 18px;background:#f0ebe3;border-bottom:1px solid #d5cec0}',
    '.prv-header h3{margin:0;font-size:15px;color:#4a4139}',
    '.prv-body{flex:1;overflow-y:auto;padding:16px 18px}',
    '.prv-item{border:1px solid #e8e2d8;border-radius:8px;margin-bottom:12px;overflow:hidden;background:#fff}',
    '.prv-item.accepted{border-color:#c8d8c8;background:#f0f8f0}',
    '.prv-item.rejected{opacity:.5}',
    '.prv-item-head{display:flex;align-items:center;gap:8px;padding:10px 14px;background:#faf8f4;border-bottom:1px solid #e8e2d8}',
    '.prv-badge{padding:2px 8px;border-radius:3px;font-size:10px;font-weight:700;text-transform:uppercase}',
    '.prv-badge.step{background:#e8f0e8;color:#3d5e3f}',
    '.prv-badge.table{background:#e8e0f0;color:#5e3d7a}',
    '.prv-badge.general{background:#f0ebe3;color:#8a7f72}',
    '.prv-reason{font-size:12px;color:#8a7f72;flex:1}',
    '.prv-diff{padding:12px 14px;display:flex;gap:12px}',
    '.prv-diff-col{flex:1;min-width:0}',
    '.prv-diff-label{font-size:10px;font-weight:700;text-transform:uppercase;color:#8a7f72;margin-bottom:4px}',
    '.prv-diff-text{font-size:13px;color:#4a4139;background:#f0ebe3;border-radius:4px;padding:8px 10px;white-space:pre-wrap;word-break:break-word;font-family:"SF Mono",Monaco,Consolas,monospace;min-height:36px}',
    '.prv-diff-col.new .prv-diff-text{background:#e8f0e8;border:1px solid #c8d8c8}',
    '.prv-item-actions{padding:8px 14px;display:flex;gap:6px;justify-content:flex-end;border-top:1px solid #e8e2d8}',
    '@media(max-width:700px){.proto-layout{flex-direction:column;min-height:auto}.proto-sidebar{width:100%!important;max-width:none;border-right:none;border-bottom:1px solid #d5cec0;max-height:220px;resize:none}}'
  ].join('');
  document.head.appendChild(s);
})();

// ── state ─────────────────────────────────────────────────────────────────────
var DEFAULT_RECIPE = { columns: ['Component', 'Stock conc.', 'Volume (uL)', 'Final conc.'], rows: [] };
var _recipeState = {};
var _manualSteps = [''];
var _manualRecipes = [];
var _UNITS = ['uL', 'mL', 'L', 'ng', 'ug', 'mg', 'g', 'nM', 'uM', 'mM', 'M', 'U', 'x', '%', 'units'];
var _editState = {};
var _openPanels = [];
var _activePanel = null;
var _tagState = {};

async function _reloadProtocol(pid) {
  try {
    var data = await api('GET', '/api/protocols/' + pid);
    var idx = (S.protocols || []).findIndex(function(p) { return p.id === pid; });
    if (idx >= 0) S.protocols[idx] = data;
    var li = document.getElementById('pli-' + pid);
    if (li) { var w = document.createElement('div'); w.innerHTML = _compactCard(data); li.replaceWith(w.firstChild); }
    if (_openPanels.indexOf(pid) >= 0) {
      var panel = document.getElementById('pp-' + pid);
      if (panel) { panel.innerHTML = _panelBody(data); _recipeState[pid] = JSON.parse(JSON.stringify(_parseRecipeArray(data.recipe))); protoLoadRunHistory(pid); }
      _refreshPanelTab(pid);
    }
  } catch(e) {}
}

// ── recipe parsing ────────────────────────────────────────────────────────────
function _parseRecipeArray(raw) {
  if (!raw) return [{ name: 'Recipe', columns: DEFAULT_RECIPE.columns.slice(), rows: [] }];
  try {
    var r = JSON.parse(raw);
    if (Array.isArray(r) && r.length && r[0] && r[0].columns) return r.map(function(t) { return { name: t.name || 'Recipe', columns: (t.columns || []).map(String), rows: (t.rows || []).map(function(row) { return Array.isArray(row) ? row.map(String) : []; }) }; });
    if (r && Array.isArray(r.columns) && Array.isArray(r.rows)) return [{ name: r.name || 'Recipe', columns: r.columns.map(String), rows: r.rows.map(function(row) { return Array.isArray(row) ? row.map(String) : []; }) }];
  } catch(e) {}
  return [{ name: 'Recipe', columns: DEFAULT_RECIPE.columns.slice(), rows: [] }];
}
function _parseRecipe(raw) { return _parseRecipeArray(raw)[0] || JSON.parse(JSON.stringify(DEFAULT_RECIPE)); }
function _isUnitCol(n) { return /vol|amount|conc|stock|final|mass|weight/i.test(n); }
function _parseAmountUnit(val) { val = (val || '').trim(); var m = val.match(/^([\d.,]*)\s*(.*)$/); return { num: m ? m[1] : '', unit: m ? m[2].trim() : '' }; }

// Detect fill-to-volume phrasing in a cell value.
// Matches "up to N", "to N", "q.s. N", "q.s. to N", "fill to N",
// "bring to N", "adjust to N" — case-insensitive, leading whitespace ok.
// Returns the numeric target as a Number, or null if the cell isn't a
// fill-to-volume declaration. The number is treated by the totals row as
// the final volume for that column (rather than being summed with the
// other rows), and by scaling as the value to scale.
function _parseFillToVolume(val) {
  var s = (val || '').trim();
  if (!s) return null;
  var m = s.match(/^(?:up\s+to|q\.?s\.?(?:\s+to)?|(?:fill|bring|adjust)\s+to|to)\s+([\d.,]+)/i);
  if (!m) return null;
  var n = parseFloat(m[1].replace(/,/g, ''));
  return isNaN(n) ? null : n;
}
function _serializeRecipeState(tables) { if (!tables || !tables.length) return JSON.stringify(DEFAULT_RECIPE); return tables.length === 1 ? JSON.stringify(tables[0]) : JSON.stringify(tables); }

// ── recipe display ────────────────────────────────────────────────────────────
function _recipeDisplayHTML(raw) {
  var tables = _parseRecipeArray(raw);
  if (!tables.length) return '<div style="color:#8a7f72;font-size:13px;font-style:italic">No tables.</div>';
  return tables.map(function(t, ti) {
    var hasData = t.rows && t.rows.length > 0;
    var btns = (hasData ? '<button class="copy-tbl-btn" onclick="protoCopyTable(event,' + ti + ')">&#128203; Copy</button>' : '') +
      '<button class="copy-tbl-btn" onclick="protoPasteTable(event,' + ti + ')">&#128203; Paste</button>';
    var nameHtml = tables.length > 1 || (t.name && t.name !== 'Recipe')
      ? '<div style="font-size:11px;font-weight:600;color:#8a7f72;text-transform:uppercase;letter-spacing:.08em;margin-bottom:4px;display:flex;align-items:center;gap:8px">' + esc(t.name || 'Table ' + (ti + 1)) + btns + '</div>'
      : '<div style="margin-bottom:4px">' + btns + '</div>';
    return '<div style="margin-bottom:10px">' + nameHtml + _recipeReadHTML(t) + '</div>';
  }).join('');
}

function _recipeReadHTML(recipe) {
  if (!recipe.rows || !recipe.rows.length) return '<div style="color:#8a7f72;font-size:13px;font-style:italic">No components yet.</div>';
  var html = '<div class="recipe-wrap"><table class="recipe-table"><thead><tr>';
  recipe.columns.forEach(function(c) { html += '<th>' + esc(c) + '</th>'; });
  html += '</tr></thead><tbody>';
  recipe.rows.forEach(function(row) { html += '<tr>'; recipe.columns.forEach(function(_, ci) { html += '<td style="padding:6px 10px">' + esc(row[ci] || '') + '</td>'; }); html += '</tr>'; });
  var hasTotals = false;
  var totals = recipe.columns.map(function(col, ci) {
    if (!_isUnitCol(col) || recipe.rows.length < 2) return '';
    var sum = 0, found = false, fillTo = null;
    recipe.rows.forEach(function(row) {
      var raw = row[ci] || '';
      var f = _parseFillToVolume(raw);
      if (f !== null) { fillTo = f; return; }   // skip from sum; use as final total
      var n = parseFloat(_parseAmountUnit(raw).num);
      if (!isNaN(n)) { sum += n; found = true; }
    });
    if (fillTo !== null) {
      hasTotals = true;
      // Show the fill-to target as the total. This is the whole point — a
      // "up to 100 mL" row means the final volume IS 100 mL, not 100 + sum.
      return fillTo % 1 === 0 ? String(fillTo) : fillTo.toFixed(2);
    }
    if (found) { hasTotals = true; return sum % 1 === 0 ? String(sum) : sum.toFixed(2); }
    return '';
  });
  if (hasTotals) {
    html += '<tr class="recipe-totals-row">' + totals.map(function(v, ci) { return '<td style="padding:4px 10px;font-weight:600;font-size:12px;color:#5b7a5e;background:#f0f6f0;border:1px solid #e8e2d8">' + (ci === 0 && !v ? 'Total' : esc(v)) + '</td>'; }).join('') + '</tr>';
  }
  return html + '</tbody></table></div>';
}

function protoCopyTable(evt, tableIdx) {
  evt.stopPropagation();
  var panel = evt.target.closest('.proto-panel');
  var pid = panel ? parseInt((panel.id || '').replace('pp-', '')) : null;
  var tables = pid && _recipeState[pid] ? _recipeState[pid] : [];
  if (!tables.length && pid) { var p = (S.protocols || []).find(function(x) { return x.id === pid; }); tables = p ? _parseRecipeArray(p.recipe) : []; }
  var t = tables[tableIdx]; if (!t) { toast('Table not found', true); return; }
  var lines = []; if (t.name) lines.push(t.name);
  lines.push(t.columns.join('\t'));
  t.rows.forEach(function(row) { lines.push(t.columns.map(function(_, ci) { return row[ci] || ''; }).join('\t')); });
  navigator.clipboard.writeText(lines.join('\n')).then(function() { toast('Table copied'); }).catch(function() { toast('Copy failed', true); });
}

// ── paste table helpers ───────────────────────────────────────────────────────
function _parseClipboardTable(text) {
  // Parses tab-separated text from copy button or spreadsheet paste
  // Format: optional name line, then header row, then data rows
  // Also handles comma-separated if no tabs found
  if (!text || !text.trim()) return null;
  var lines = text.trim().split('\n').map(function(l) { return l.replace(/\r$/, ''); });
  if (lines.length < 1) return null;

  var sep = '\t';
  // detect separator: if first data-looking line has tabs use tabs, else try comma
  var testLine = lines.length > 1 ? lines[1] : lines[0];
  if (testLine.indexOf('\t') < 0 && testLine.indexOf(',') >= 0) sep = ',';

  var splitLine = function(l) {
    if (sep === ',') {
      // basic CSV: split on comma but respect quoted fields
      var fields = [], field = '', inQ = false;
      for (var i = 0; i < l.length; i++) {
        var c = l[i];
        if (c === '"') { inQ = !inQ; }
        else if (c === ',' && !inQ) { fields.push(field.trim()); field = ''; }
        else { field += c; }
      }
      fields.push(field.trim());
      return fields;
    }
    return l.split('\t');
  };

  // heuristic: if first line has fewer columns than second line, it's a table name
  var name = '';
  var headerIdx = 0;
  if (lines.length >= 2) {
    var firstCols = splitLine(lines[0]).length;
    var secondCols = splitLine(lines[1]).length;
    if (firstCols === 1 && secondCols > 1) {
      name = lines[0].trim();
      headerIdx = 1;
    }
  }

  var columns = splitLine(lines[headerIdx]);
  if (columns.length < 1) return null;

  var rows = [];
  for (var i = headerIdx + 1; i < lines.length; i++) {
    if (!lines[i].trim()) continue;
    var cells = splitLine(lines[i]);
    // pad or trim to match column count
    while (cells.length < columns.length) cells.push('');
    if (cells.length > columns.length) cells = cells.slice(0, columns.length);
    rows.push(cells);
  }

  return { name: name || 'Pasted table', columns: columns, rows: rows };
}

async function _readClipboard() {
  try {
    return await navigator.clipboard.readText();
  } catch(e) {
    // fallback: prompt
    var text = prompt('Paste table data (tab or comma separated):');
    return text || '';
  }
}

async function protoPasteTable(evt, tableIdx) {
  // Paste over an existing table in view mode (saves immediately)
  evt.stopPropagation();
  var panel = evt.target.closest('.proto-panel');
  var pid = panel ? parseInt((panel.id || '').replace('pp-', '')) : null;
  if (!pid) return;

  var text = await _readClipboard();
  var parsed = _parseClipboardTable(text);
  if (!parsed) { toast('Could not parse clipboard — copy a table or paste tab/comma-separated data', true); return; }

  // init recipe state if needed
  var p = (S.protocols || []).find(function(x) { return x.id === pid; });
  if (!_recipeState[pid] && p) _recipeState[pid] = JSON.parse(JSON.stringify(_parseRecipeArray(p.recipe)));

  var tables = _recipeState[pid];
  if (!tables) return;

  if (tableIdx >= 0 && tableIdx < tables.length) {
    // replace existing table, keep name if parsed name is generic
    var oldName = tables[tableIdx].name;
    tables[tableIdx] = parsed;
    if (parsed.name === 'Pasted table' && oldName) tables[tableIdx].name = oldName;
  } else {
    tables.push(parsed);
  }

  // save
  var recipeJson = _serializeRecipeState(tables);
  await api('PUT', '/api/protocols/' + pid, { recipe: recipeJson });
  if (p) p.recipe = recipeJson;
  // refresh panel
  if (p) {
    var panelEl = document.getElementById('pp-' + pid);
    if (panelEl) { panelEl.innerHTML = _panelBody(p); protoLoadRunHistory(pid); }
  }
  toast('Table pasted (' + parsed.rows.length + ' rows)');
}

async function protoTblPasteInto(pid, ti) {
  // Paste into a table in edit mode — replaces the table content
  var text = await _readClipboard();
  var parsed = _parseClipboardTable(text);
  if (!parsed) { toast('Could not parse clipboard', true); return; }

  var tables = _recipeState[pid];
  if (!tables || !tables[ti]) return;

  var oldName = tables[ti].name;
  tables[ti].columns = parsed.columns;
  tables[ti].rows = parsed.rows;
  if (parsed.name !== 'Pasted table') tables[ti].name = parsed.name;

  _refreshRecipeEdit(pid);
  toast('Pasted ' + parsed.rows.length + ' rows into table');
}

async function protoPasteNewTable(pid) {
  // Paste clipboard as a brand new table in edit mode
  var text = await _readClipboard();
  var parsed = _parseClipboardTable(text);
  if (!parsed) { toast('Could not parse clipboard', true); return; }

  var tables = _recipeState[pid];
  if (!tables) return;
  tables.push(parsed);
  _refreshRecipeEdit(pid);
  toast('New table pasted (' + parsed.rows.length + ' rows)');
}

// ── recipe editing ────────────────────────────────────────────────────────────
function _recipeEditAllHTML(pid, tables) {
  var html = '';
  tables.forEach(function(t, ti) {
    html += '<div class="recipe-table-wrap" id="rtw-' + pid + '-' + ti + '"><div class="recipe-table-header">' +
      '<input type="text" value="' + esc(t.name || '') + '" placeholder="Table name" spellcheck="false" oninput="protoRenameTable(' + pid + ',' + ti + ',this.value)"/>';
    if (tables.length > 1) html += '<button class="btn" style="font-size:11px" onclick="protoMoveTable(' + pid + ',' + ti + ',-1)"' + (ti===0?' disabled':'') + '>&#9650;</button><button class="btn" style="font-size:11px" onclick="protoMoveTable(' + pid + ',' + ti + ',1)"' + (ti===tables.length-1?' disabled':'') + '>&#9660;</button>';
    html += '<button class="btn" style="font-size:11px" onclick="protoSplitTable(' + pid + ',' + ti + ')" title="Split table at a row">&#9986; Split</button>';
    html += '<button class="btn" style="font-size:11px;color:#c0392b" onclick="protoDelTable(' + pid + ',' + ti + ')">&#215; Remove</button></div><div class="recipe-table-body">' + _singleTableEditHTML(pid, ti, t) + '</div></div>';
  });
  return html + '<div style="margin-top:8px;display:flex;gap:6px"><button class="btn" onclick="protoAddTable(' + pid + ')">+ Add table</button><button class="btn" style="color:#5b7a5e" onclick="protoPasteNewTable(' + pid + ')">&#128203; Paste as new table</button></div>';
}

function _singleTableEditHTML(pid, ti, t) {
  if (!t.rows.length) return '<div style="color:#8a7f72;font-size:13px;font-style:italic;margin-bottom:6px">No components yet</div><div class="recipe-add-row"><button class="btn" onclick="protoTblAddRow(' + pid + ',' + ti + ',-1)">+ Row</button><button class="btn" onclick="protoTblAddCol(' + pid + ',' + ti + ',-1)">+ Column</button></div>';
  var nc = t.columns.length;
  var html = '<div class="recipe-wrap"><table class="recipe-table"><thead><tr>';
  // column headers with move left/right
  t.columns.forEach(function(c, ci) {
    html += '<th><div style="display:flex;align-items:center;gap:2px">';
    html += '<button class="col-mv" onclick="protoTblMoveCol(' + pid + ',' + ti + ',' + ci + ',-1)" title="Move left"' + (ci===0?' disabled':'') + '>&#9664;</button>';
    html += '<input class="col-rename" type="text" value="' + esc(c) + '" oninput="protoTblRenameCol(' + pid + ',' + ti + ',' + ci + ',this.value)"/>';
    html += '<button class="col-mv" onclick="protoTblMoveCol(' + pid + ',' + ti + ',' + ci + ',1)" title="Move right"' + (ci===nc-1?' disabled':'') + '>&#9654;</button>';
    html += '<button class="del-col" onclick="protoTblDelCol(' + pid + ',' + ti + ',' + ci + ')">&#215;</button>';
    html += '</div></th>';
  });
  html += '<th style="width:80px"></th></tr></thead><tbody>';
  // rows with move up/down + insert above
  t.rows.forEach(function(row, ri) {
    html += '<tr>';
    t.columns.forEach(function(_, ci) {
      html += '<td><input type="text" value="' + esc(row[ci] || '') + '" oninput="protoTblCell(' + pid + ',' + ti + ',' + ri + ',' + ci + ',this.value)"/></td>';
    });
    html += '<td style="padding:0;white-space:nowrap"><div style="display:flex;gap:1px;align-items:center;justify-content:center">';
    html += '<button class="row-mv" onclick="protoTblMoveRow(' + pid + ',' + ti + ',' + ri + ',-1)" title="Move up"' + (ri===0?' disabled':'') + '>&#9650;</button>';
    html += '<button class="row-mv" onclick="protoTblMoveRow(' + pid + ',' + ti + ',' + ri + ',1)" title="Move down"' + (ri===t.rows.length-1?' disabled':'') + '>&#9660;</button>';
    html += '<button class="row-mv" onclick="protoTblAddRow(' + pid + ',' + ti + ',' + ri + ')" title="Insert row below">&#10010;</button>';
    html += '<button class="del-row" style="width:auto;height:auto;padding:2px 4px" onclick="protoTblDelRow(' + pid + ',' + ti + ',' + ri + ')">&#215;</button>';
    html += '</div></td></tr>';
  });
  html += '</tbody></table></div>';
  html += '<div class="recipe-add-row">';
  html += '<button class="btn" onclick="protoTblAddRow(' + pid + ',' + ti + ',-1)">+ Row at end</button>';
  html += '<button class="btn" onclick="protoTblAddCol(' + pid + ',' + ti + ',-1)">+ Column at end</button>';
  html += '<button class="btn" onclick="protoTblInsertColAt(' + pid + ',' + ti + ')">+ Column at position...</button>';
  html += '<button class="btn" style="color:#5b7a5e" onclick="protoTblPasteInto(' + pid + ',' + ti + ')">&#128203; Paste into table</button>';
  html += '</div>';
  return html;
}

function protoTblCell(pid, ti, ri, ci, v) { if (_recipeState[pid]&&_recipeState[pid][ti]&&_recipeState[pid][ti].rows[ri]) _recipeState[pid][ti].rows[ri][ci]=v; }
function protoTblRenameCol(pid, ti, ci, v) { if (_recipeState[pid]&&_recipeState[pid][ti]) _recipeState[pid][ti].columns[ci]=v; }
function protoRenameTable(pid, ti, v) { if (_recipeState[pid]&&_recipeState[pid][ti]) _recipeState[pid][ti].name=v; }

function protoTblAddRow(pid, ti, afterRi) {
  var t=(_recipeState[pid]||[])[ti]; if(!t)return;
  var newRow = t.columns.map(function(){return '';});
  if (afterRi < 0) t.rows.push(newRow);
  else t.rows.splice(afterRi + 1, 0, newRow);
  _refreshRecipeEdit(pid);
}
function protoTblDelRow(pid, ti, ri) { var t=(_recipeState[pid]||[])[ti]; if(!t)return; t.rows.splice(ri,1); _refreshRecipeEdit(pid); }
function protoTblMoveRow(pid, ti, ri, dir) {
  var t=(_recipeState[pid]||[])[ti]; if(!t)return;
  var ni = ri + dir; if(ni<0||ni>=t.rows.length) return;
  var tmp = t.rows[ri]; t.rows[ri] = t.rows[ni]; t.rows[ni] = tmp;
  _refreshRecipeEdit(pid);
}

function protoTblAddCol(pid, ti, afterCi) {
  var n=prompt('Column name:'); if(!n)return;
  var t=(_recipeState[pid]||[])[ti]; if(!t)return;
  if (afterCi < 0) {
    t.columns.push(n); t.rows.forEach(function(r){r.push('');});
  } else {
    t.columns.splice(afterCi + 1, 0, n);
    t.rows.forEach(function(r){r.splice(afterCi + 1, 0, '');});
  }
  _refreshRecipeEdit(pid);
}
function protoTblInsertColAt(pid, ti) {
  var t=(_recipeState[pid]||[])[ti]; if(!t)return;
  var pos = prompt('Insert before column number (1-' + (t.columns.length + 1) + '):');
  if (!pos) return;
  var idx = parseInt(pos) - 1;
  if (isNaN(idx) || idx < 0) idx = 0;
  if (idx > t.columns.length) idx = t.columns.length;
  var n = prompt('Column name:'); if(!n)return;
  t.columns.splice(idx, 0, n);
  t.rows.forEach(function(r){r.splice(idx, 0, '');});
  _refreshRecipeEdit(pid);
}
function protoTblDelCol(pid, ti, ci) { var t=(_recipeState[pid]||[])[ti]; if(!t||t.columns.length<=1){toast('Need at least one column',true);return;} t.columns.splice(ci,1); t.rows.forEach(function(r){r.splice(ci,1);}); _refreshRecipeEdit(pid); }
function protoTblMoveCol(pid, ti, ci, dir) {
  var t=(_recipeState[pid]||[])[ti]; if(!t)return;
  var ni = ci + dir; if(ni<0||ni>=t.columns.length) return;
  // swap column headers
  var tmpC = t.columns[ci]; t.columns[ci] = t.columns[ni]; t.columns[ni] = tmpC;
  // swap data in every row
  t.rows.forEach(function(r) { var tmpV = r[ci]; r[ci] = r[ni]; r[ni] = tmpV; });
  _refreshRecipeEdit(pid);
}

function protoSplitTable(pid, ti) {
  var t=(_recipeState[pid]||[])[ti]; if(!t||t.rows.length<2){toast('Need at least 2 rows to split',true);return;}
  var pos = prompt('Split after row number (1-' + (t.rows.length - 1) + '):');
  if (!pos) return;
  var splitAt = parseInt(pos);
  if (isNaN(splitAt) || splitAt < 1 || splitAt >= t.rows.length) { toast('Invalid row number', true); return; }
  var topRows = t.rows.slice(0, splitAt);
  var bottomRows = t.rows.slice(splitAt);
  // update existing table
  t.rows = topRows;
  // insert new table after this one
  var newTable = {
    name: (t.name || 'Table') + ' (cont.)',
    columns: t.columns.slice(),
    rows: bottomRows.map(function(r) { return r.slice(); })
  };
  _recipeState[pid].splice(ti + 1, 0, newTable);
  _refreshRecipeEdit(pid);
  toast('Table split into two');
}

function protoAddTable(pid) { var t=_recipeState[pid]; if(!t)return; t.push({name:'Table '+(t.length+1),columns:DEFAULT_RECIPE.columns.slice(),rows:[]}); _refreshRecipeEdit(pid); }
function protoDelTable(pid, ti) { var t=_recipeState[pid]; if(!t||t.length<=1){toast('Need at least one table',true);return;} t.splice(ti,1); _refreshRecipeEdit(pid); }
function protoMoveTable(pid, ti, dir) { var t=_recipeState[pid]; if(!t)return; var ni=ti+dir; if(ni<0||ni>=t.length)return; var tmp=t[ti]; t[ti]=t[ni]; t[ni]=tmp; _refreshRecipeEdit(pid); }
function _refreshRecipeEdit(pid) { var b=document.getElementById('recipe-body-'+pid); if(b&&_recipeState[pid]) b.innerHTML=_recipeEditAllHTML(pid,_recipeState[pid]); }

// ── active runs ───────────────────────────────────────────────────────────────
function _getActiveRuns() { try { return JSON.parse(localStorage.getItem('lab_proto_runs')||'[]'); } catch(e) { return []; } }
async function _loadAndRenderActiveRuns() {
  var c=document.getElementById('active-runs-container'); if(!c)return;
  try { var runs=typeof spGetActiveRuns==='function'?await spGetActiveRuns():_getActiveRuns(); c.innerHTML=runs.length?_buildActiveRunsHTML(runs):''; } catch(e){c.innerHTML='';}
}
function _buildActiveRunsHTML(runs) {
  if(!runs.length)return '';
  var h='<div style="margin-bottom:20px"><div style="font-size:.72rem;letter-spacing:.12em;text-transform:uppercase;font-weight:600;color:#8a7f72;margin-bottom:10px">Active Runs</div>';
  runs.forEach(function(run){
    var done=run.steps.filter(function(s){return s.done;}).length, pct=Math.round((done/run.steps.length)*100);
    h+='<div class="active-run-card"><div class="active-run-info"><div class="active-run-title">&#9654; '+esc(run.protocol.title)+'</div><div class="active-run-meta">'+done+'/'+run.steps.length+' steps &nbsp;&#183;&nbsp; &#128193; '+esc(run.group_name)+'</div><div class="active-run-bar"><div class="active-run-fill" style="width:'+pct+'%"></div></div></div><div style="display:flex;gap:6px;flex-shrink:0"><button class="btn primary" style="font-size:12px" data-runid="'+esc(run.runId)+'" onclick="spResumeRunById(this.dataset.runid)">&#9654; Resume</button><button class="btn" style="font-size:12px;color:#c0392b" data-runid="'+esc(run.runId)+'" onclick="spDiscardRunById(this.dataset.runid)">Discard</button></div></div>';
  });
  return h+'</div>';
}

// ── run history ───────────────────────────────────────────────────────────────
function _runHistoryRowHTML(run) {
  var pct=run.steps_total?Math.round((run.steps_done/run.steps_total)*100):0, date=run.date||run.created.split('T')[0];
  var steps=[]; try{steps=JSON.parse(run.steps_json||'[]');}catch(e){}
  var sh=''; if(steps.length){sh='<ol class="run-detail-steps">'; steps.forEach(function(s){sh+='<li class="'+(s.done?'done':'')+'">'+esc(s.text);if(s.deviation&&s.deviation.trim())sh+=' <span class="run-detail-deviation">&#8594; '+esc(s.deviation)+'</span>';sh+='</li>';}); sh+='</ol>';}
  var rh=''; try{_parseRecipeArray(run.recipe_json).forEach(function(rec){if(rec&&rec.rows&&rec.rows.length){rh+='<div style="font-size:.72rem;letter-spacing:.12em;text-transform:uppercase;color:#8a7f72;margin:10px 0 6px">'+esc(rec.name||'Recipe')+'</div><div style="overflow-x:auto"><table class="recipe-table"><thead><tr>';rec.columns.forEach(function(c){rh+='<th>'+esc(c)+'</th>';});rh+='</tr></thead><tbody>';rec.rows.forEach(function(row){rh+='<tr>';rec.columns.forEach(function(_,ci){rh+='<td style="padding:5px 10px;font-size:12px">'+esc(row[ci]||'')+'</td>';});rh+='</tr>';});rh+='</tbody></table></div>';}});}catch(e){}
  return '<div class="run-history-row" id="rhr-'+run.id+'"><div class="run-history-summary" onclick="protoToggleRunDetail('+run.id+')"><div class="run-history-date">'+esc(date)+'</div><div class="run-history-pct">'+pct+'% done</div>'+(run.deviations?'<div class="run-history-devs">'+run.deviations+' dev</div>':'')+'<div class="run-history-group">&#128193; '+esc(run.group_name)+'</div><div style="font-size:11px;color:#b0a898">&#9660;</div></div><div class="run-history-detail">'+sh+rh+
    /* Action row: view-entry link + delete button. Delete is destructive so
       it sits at the right with red styling and asks for confirmation. */
    '<div style="margin-top:10px;display:flex;gap:6px;align-items:center">' +
      (run.entry_id?'<button class="btn" style="font-size:12px" onclick="protoViewEntry('+run.entry_id+')">&#128196; View entry</button>':'') +
      '<div style="flex:1"></div>' +
      '<button class="btn" style="font-size:11px;color:#c0392b" onclick="protoDeleteRun('+run.id+','+run.protocol_id+')">Delete run record</button>' +
    '</div>' +
  '</div></div>';
}
function protoToggleRunDetail(id) { document.getElementById('rhr-'+id)?.classList.toggle('open'); }
function protoViewEntry(id) { if(typeof setView==='function'){S._jumpToEntry=id;setView('notebook');} }

async function protoDeleteRun(runId, protocolId) {
  if (!confirm('Delete this run record? The linked notebook entry will not be touched.')) return;
  try {
    await api('DELETE', '/api/protocol-runs/' + runId);
    toast('Run record deleted');
    /* Re-fetch the history list for this protocol */
    if (typeof protoLoadRunHistory === 'function') await protoLoadRunHistory(protocolId);
  } catch (e) {
    toast('Delete failed: ' + e.message, true);
  }
}

// ── tag input ─────────────────────────────────────────────────────────────────
function _tagInputHTML(key, initial) {
  _tagState[key]=initial||[];
  return '<div class="tag-input-wrap" id="tags-'+key+'">'+_tagChipsHTML(key)+'<input type="text" placeholder="Add tag, press Enter" spellcheck="false" onkeydown="_tagKeydown(event,\''+key+'\')"/></div>';
}
function _tagChipsHTML(key) { return (_tagState[key]||[]).map(function(t,i){return '<span class="tag-chip">'+esc(t)+'<button onclick="_removeTag(\''+key+'\','+i+')">&#215;</button></span>';}).join(''); }
function _tagKeydown(e, key) { if(e.key!=='Enter'&&e.key!==',')return; e.preventDefault(); var v=e.target.value.trim().replace(/,/g,''); if(!v)return; if(_tagState[key].indexOf(v)<0)_tagState[key].push(v); _refreshTags(key); }
function _removeTag(key, idx) { _tagState[key].splice(idx,1); _refreshTags(key); }
function _refreshTags(key) { var w=document.getElementById('tags-'+key); if(!w)return; w.innerHTML=_tagChipsHTML(key)+'<input type="text" placeholder="Add tag, press Enter" spellcheck="false" onkeydown="_tagKeydown(event,\''+key+'\')"/>'; w.querySelector('input')?.focus(); }
function _getTags(key) { return _tagState[key]||[]; }

// ═══════════════════════════════════════════════════════════════════════════════
//  PANEL MANAGEMENT
// ═══════════════════════════════════════════════════════════════════════════════
function protoOpenPanel(pid) {
  if (_openPanels.indexOf(pid) < 0) {
    _openPanels.push(pid);
    var p = (S.protocols||[]).find(function(x){return x.id===pid;});
    if (p) {
      _recipeState[pid] = JSON.parse(JSON.stringify(_parseRecipeArray(p.recipe)));
      var content = document.getElementById('proto-panel-content');
      if (content) {
        var empty = content.querySelector('.proto-panel-empty'); if (empty) empty.remove();
        var div = document.createElement('div'); div.id = 'pp-'+pid; div.className = 'proto-panel';
        div.innerHTML = _panelBody(p); content.appendChild(div);
      }
    }
  }
  _activePanel = pid;
  _refreshPanelTabs(); _showActivePanel();
  document.querySelectorAll('.pli').forEach(function(el){el.classList.toggle('selected',el.id==='pli-'+pid);});
  protoLoadRunHistory(pid);
}

function protoClosePanel(pid) {
  var idx = _openPanels.indexOf(pid); if (idx<0) return;
  _openPanels.splice(idx, 1); delete _editState[pid];
  var panel = document.getElementById('pp-'+pid); if (panel) panel.remove();
  if (_activePanel===pid) _activePanel = _openPanels.length ? _openPanels[_openPanels.length-1] : null;
  _refreshPanelTabs(); _showActivePanel();
  document.querySelectorAll('.pli').forEach(function(el){el.classList.toggle('selected',_activePanel&&el.id==='pli-'+_activePanel);});
}

function protoSwitchPanel(pid) {
  _activePanel = pid; _refreshPanelTabs(); _showActivePanel();
  document.querySelectorAll('.pli').forEach(function(el){el.classList.toggle('selected',el.id==='pli-'+pid);});
}

function _refreshPanelTabs() {
  var tabs = document.getElementById('proto-panel-tabs'); if (!tabs) return;
  if (!_openPanels.length) { tabs.innerHTML = ''; return; }
  tabs.innerHTML = _openPanels.map(function(pid) {
    var p = (S.protocols||[]).find(function(x){return x.id===pid;});
    var title = p ? p.title : '#'+pid; if (title.length>28) title = title.substring(0,26)+'...';
    return '<div class="proto-ptab'+(pid===_activePanel?' active':'')+'" onclick="protoSwitchPanel('+pid+')" data-pid="'+pid+'"><span class="proto-ptab-title">'+esc(title)+'</span><button class="ptab-close" onclick="event.stopPropagation();protoClosePanel('+pid+')">&#215;</button></div>';
  }).join('');
}

function _refreshPanelTab(pid) {
  var tab = document.querySelector('.proto-ptab[data-pid="'+pid+'"] .proto-ptab-title');
  if (tab) { var p=(S.protocols||[]).find(function(x){return x.id===pid;}); if(p){var t=p.title;tab.textContent=t.length>28?t.substring(0,26)+'...':t;} }
}

function _showActivePanel() {
  document.querySelectorAll('.proto-panel').forEach(function(el){el.classList.remove('active');});
  if (_activePanel) { var p=document.getElementById('pp-'+_activePanel); if(p) p.classList.add('active'); }
  var content = document.getElementById('proto-panel-content');
  if (content && !_openPanels.length && !content.querySelector('.proto-panel-empty')) {
    content.innerHTML = '<div class="proto-panel-empty">Select a protocol to view it</div>';
  }
}

// ═══════════════════════════════════════════════════════════════════════════════
//  MAIN VIEW
// ═══════════════════════════════════════════════════════════════════════════════
async function renderProtocols(el) {
  var data = await api('GET', '/api/protocols');
  S.protocols = data.protocols || [];
  var html = '<div id="active-runs-container"></div>';
  // Add-new toggle. The entry UI starts collapsed so the list view isn't
  // cluttered by a big empty form every time the page loads. Click the button
  // to reveal the tabs; click again (or "× Cancel") to hide.
  html += '<div style="margin-bottom:12px">' +
            '<button class="btn primary" id="proto-add-toggle" onclick="protoToggleImport()">+ Add new protocol</button>' +
          '</div>';
  html += '<div class="proto-import-box" id="proto-import-box" style="display:none">' + _buildImportUI() + '</div>';
  html += '<div class="proto-layout"><div class="proto-sidebar"><div class="proto-sidebar-inner">';
  html += '<div class="proto-search-bar"><input type="text" id="proto-search" placeholder="Search..." oninput="protoFilter()" spellcheck="false"/></div>';
  html += S.protocols.length ? '<div id="proto-list">'+S.protocols.map(_compactCard).join('')+'</div>' : '<div style="color:#8a7f72;font-size:13px;text-align:center;padding:20px">No protocols yet</div>';
  html += '</div></div><div class="proto-panels"><div class="proto-panel-tabs" id="proto-panel-tabs"></div>';
  html += '<div class="proto-panel-content" id="proto-panel-content"><div class="proto-panel-empty">Select a protocol to view it</div></div></div></div>';
  el.innerHTML = html;
  // restore panels
  var prev = _openPanels.slice(), prevA = _activePanel;
  _openPanels = []; _activePanel = null;
  prev.forEach(function(pid){ if((S.protocols||[]).some(function(p){return p.id===pid;})) protoOpenPanel(pid); });
  if (prevA && _openPanels.indexOf(prevA)>=0) protoSwitchPanel(prevA);
  _loadAndRenderActiveRuns();
}

function _compactCard(p) {
  var tags = JSON.parse(p.tags||'[]');
  var hasSteps = p.steps && p.steps !== '[]' && p.steps !== 'null';
  var icon = {manual:'&#9998;',file:'&#128196;',paste:'&#128203;',claude:'&#10024;'}[p.source_type] || '&#127760;';
  return '<div class="pli'+(_activePanel===p.id?' selected':'')+'" id="pli-'+p.id+'" onclick="protoOpenPanel('+p.id+')">' +
    '<div class="pli-title">'+esc(p.title)+'</div><div class="pli-meta"><span>'+icon+'</span>'+
    (!hasSteps?'<span class="pli-badge no-steps">no steps</span>':'')+
    tags.map(function(t){return '<span class="tag" style="font-size:10px">'+esc(t)+'</span>';}).join('')+
    '</div></div>';
}

function _panelBody(p) {
  var steps=[], isStructured=false;
  try{var parsed=JSON.parse(p.steps||'[]');if(Array.isArray(parsed)&&parsed.length&&typeof parsed[0].text!=='undefined'){steps=parsed;isStructured=true;}}catch(e){}
  var hasSteps=p.steps&&p.steps!=='[]'&&p.steps!=='null';
  var tags=JSON.parse(p.tags||'[]');
  var estTime = _estimateTime(steps);
  var ac = p.auto_complete || 'manual';
  var h='';
  // header
  h+='<div style="display:flex;align-items:flex-start;gap:12px;margin-bottom:16px;flex-wrap:wrap"><div style="flex:1;min-width:200px">';
  h+='<div style="font-weight:700;font-size:16px;color:#4a4139;margin-bottom:4px">'+esc(p.title)+'</div>';
  if(p.url) h+='<div style="font-size:11px;color:#8a7f72;word-break:break-all"><a href="'+esc(p.url)+'" target="_blank">'+esc(p.url)+'</a></div>';
  // meta row: tags, est time, auto-complete
  h+='<div style="margin-top:6px;display:flex;gap:8px;align-items:center;flex-wrap:wrap;font-size:11px">';
  if(tags.length) h+=tags.map(function(t){return '<span class="tag">'+esc(t)+'</span>';}).join('');
  if(estTime>0) h+='<span style="color:#5b7a5e;font-weight:600">&#9202; ~'+_fmtDurShort(estTime)+'</span>';
  if(ac!=='manual') h+='<span style="color:#856404;font-weight:600;background:#fff3cd;padding:1px 6px;border-radius:3px">&#10003; '+_acLabel(ac)+'</span>';
  h+='</div>';
  h+='</div><div style="display:flex;gap:6px;flex-wrap:wrap;flex-shrink:0">';
  h+='<button class="btn" style="color:#5b7a5e" onclick="protoOpenRun('+p.id+')">&#9654; Run</button>';
  h+='<button class="btn" onclick="protoEdit('+p.id+')">&#9998; Edit</button>';
  h+='<button class="btn" onclick="protoImportFromClaude('+p.id+')" title="Paste Claude&#39;s formatted output to overwrite steps + tables">&#128228; Import from Claude</button>';
  h+='<button class="btn" onclick="protoClone('+p.id+')">&#128464; Clone</button>';
  h+='<button class="btn" onclick="protoDownloadPdf('+p.id+')" title="Download this protocol as a printable PDF">&#128196; PDF</button>';
  h+='<button class="btn" style="color:#c0392b" onclick="protoDelete('+p.id+')">&#128465; Delete</button>';
  h+='</div></div>';
  // steps
  if(!hasSteps) h+='<div style="color:#8a7f72;font-size:13px;font-style:italic;margin-bottom:16px">No steps yet — import from Claude or add manually.</div>';
  else if(isStructured) h+='<ol class="steps-list">'+steps.map(function(s, i){return '<li>'+_renderStepText(s.text, p.title, i+1)+(s.note?'<div style="font-size:11px;color:#8a7f72;margin:2px 0 4px;padding-left:4px;border-left:2px solid #e8e2d8">'+esc(s.note)+'</div>':'')+'</li>';}).join('')+'</ol>';
  else h+='<div class="steps-text">'+esc(p.steps)+'</div>';
  // recipe
  h+='<div class="recipe-section"><div class="recipe-section-head"><span>Reaction Tables</span><div class="recipe-edit-actions" id="recipe-actions-'+p.id+'"><button class="btn" onclick="protoRecipeEdit('+p.id+')">Edit tables</button></div></div>';
  h+='<div id="recipe-body-'+p.id+'">'+_recipeDisplayHTML(p.recipe)+'</div></div>';
  // history
  h+='<div class="run-history-section"><div class="run-history-head">Run History</div><div id="run-history-'+p.id+'"><div style="color:#8a7f72;font-size:13px;font-style:italic">Loading...</div></div></div>';
  // notes
  h+='<div class="field" style="margin-top:14px"><label>Notes / modifications</label><textarea id="pn-'+p.id+'" placeholder="Your modifications, tips, observations...">'+esc(p.notes)+'</textarea></div>';
  h+='<div class="save-row"><button class="btn primary" onclick="protoSave('+p.id+')">Save notes</button></div>';
  // Papers references panel. Self-wired via setTimeout after the returned
  // HTML gets set into the DOM — _panelBody is called from 7 sites (open,
  // save-refresh, clone, run-history reload, etc.) and rather than modify
  // each one we schedule the wiring here. Guarded on window.papersRender-
  // ReferencesInto so protocols still work without the papers feature.
  h+='<div id="pt-refs-'+p.id+'" class="proto-refs-panel" style="margin-top:16px"></div>';
  setTimeout(function() {
    if (typeof window.papersRenderReferencesInto === 'function') {
      var box = document.getElementById('pt-refs-'+p.id);
      if (box) window.papersRenderReferencesInto(box, 'protocol', String(p.id), {compact: true});
    }
  }, 0);
  return h;
}

// ── import UI ─────────────────────────────────────────────────────────────────
function _buildImportUI() {
  return '<div class="proto-import-tabs">' +
    '<button class="proto-tab active" onclick="protoTab(\'claude\',this)">From Claude</button>' +
    '<button class="proto-tab" onclick="protoTab(\'manual\',this)">Write manually</button></div>' +
  '<div id="pt-claude"><div class="proto-import-col">' +
    '<input type="text" id="proto-title-claude" placeholder="Protocol name" spellcheck="false"/>' +
    '<textarea id="proto-claude-text" placeholder="Paste Claude&#39;s formatted output here.&#10;&#10;=== STEPS ===&#10;1. First step&#10;2. Second step&#10;&#10;=== RECIPES ===&#10;## Table name&#10;| col | col |&#10;| --- | --- |&#10;| val | val |&#10;&#10;=== NOTES ===&#10;Optional notes" style="min-height:260px;font-family:\'SF Mono\',Monaco,Consolas,monospace;font-size:12px"></textarea>' +
    '<div style="font-size:11px;color:#8a7f72">Tags</div>'+_tagInputHTML('import-claude',[]) +
    // Action row: prompt-template copy on the left, save on the right.
    // Copy button clipboards the ready-to-paste prompt so users can paste it
    // into any Claude chat with their raw protocol text below.
    '<div style="display:flex;justify-content:space-between;align-items:center;margin-top:6px">' +
      '<button class="btn" onclick="protoCopyPromptTemplate()" title="Copy a prompt to paste into a Claude chat along with your protocol text">&#128203; Copy prompt template</button>' +
      '<button class="btn primary" onclick="protoAddFromClaude()">Save Protocol</button>' +
    '</div>' +
  '</div></div>' +
  '<div id="pt-manual" style="display:none"><div class="proto-import-col"><input type="text" id="proto-title-manual" placeholder="Protocol name" spellcheck="false"/><div id="manual-steps-list"></div>' +
    '<div style="display:flex;gap:6px"><button class="btn" onclick="manualAddStep()">+ Step</button><button class="btn" style="color:#5b7a5e" onclick="manualLinkProtocol()">&#8599; Link protocol</button></div>' +
    '<div class="manual-recipe-section"><div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px"><div class="manual-recipe-label">Reaction Tables <span style="font-weight:400;text-transform:none;font-size:11px">(optional)</span></div><button class="btn" onclick="manualAddTable()">+ Add table</button></div><div id="manual-recipe-body"></div></div>' +
    '<div style="font-size:11px;color:#8a7f72;margin-top:8px">Tags</div>'+_tagInputHTML('import-manual',[])+'<div style="text-align:right;margin-top:10px"><button class="btn primary" onclick="protoAddManual()">Save Protocol</button></div></div></div>';
}

// The template Claude gets, matching the parser's expectations exactly.
// Kept as a JS string (rather than a backend endpoint) because it's static
// and this way it works even if the backend is briefly down.
var PROTO_CLAUDE_PROMPT_TEMPLATE = [
  "Format the lab protocol I'm about to give you using these exact delimiters,",
  "and output NOTHING else — no preamble, no commentary, no explanation.",
  "",
  "=== STEPS ===",
  "Numbered list, one step per line. Keep steps atomic and imperative.",
  "Include volumes, temperatures, times, and speeds where specified.",
  "",
  "=== RECIPES ===",
  "For each reagent/reaction table in the protocol (master mix, buffer,",
  "thermocycler program, etc.), output a level-2 markdown header with the",
  "table name, then a standard markdown table. Example:",
  "",
  "## Master Mix",
  "| Component | Stock | Volume (uL) | Final |",
  "|-----------|-------|-------------|-------|",
  "| Buffer    | 5x    | 5           | 1x    |",
  "",
  "=== METADATA ===",
  "Metadata is the per-run data the user will fill in each time they run",
  "this protocol — primer names, sample IDs, observed values. Different",
  "from recipes (fixed reagents) and steps (procedure).",
  "",
  "The app has these preset schemas. If the protocol closely matches one,",
  "output the preset slug alone. If not, output \"Preset: custom\" then a",
  "JSON schema. Preset match is preferred — it's more robust than custom",
  "JSON and links the protocol to app features (e.g. gel loaders read",
  "the wells table from dna_gel / sds_page presets).",
  "",
  "  colony_pcr         Colony screening PCR — primers, anneal temp, cycles,",
  "                     polymerase, table of colonies with result column.",
  "  standard_pcr       Regular PCR — primers, template, template ng, anneal",
  "                     temp, cycles, polymerase, expected product size.",
  "  dna_gel            Agarose gel — agarose %, buffer, voltage, run time,",
  "                     ladder, wells table (lane/sample/volume/expected size).",
  "  sds_page           Protein gel — gel %, running buffer, voltage, time,",
  "                     ladder, stain, wells table (lane/sample/volume/notes).",
  "  transformation     Bacterial transformation — competent strain, plasmid,",
  "                     DNA ng, selection antibiotic, recovery, plated volume,",
  "                     colonies observed.",
  "  miniprep           Plasmid miniprep — kit, culture volume, samples table",
  "                     (ID, yield ng/uL, A260/A280, A260/A230).",
  "  restriction_digest Restriction digest — enzymes, buffer, template, template",
  "                     ng, incubation temp, time, final volume.",
  "",
  "Format 1 (matches a preset — preferred):",
  "  Preset: colony_pcr",
  "",
  "Format 2 (custom — only when no preset fits):",
  "  Preset: custom",
  "  {",
  "    \"fields\": [",
  "      {\"id\": \"primer_fwd\", \"label\": \"Forward primer\", \"type\": \"text\"},",
  "      {\"id\": \"anneal_c\",   \"label\": \"Annealing (°C)\", \"type\": \"number\", \"default\": 55},",
  "      {\"id\": \"samples\",    \"label\": \"Samples\",       \"type\": \"table\",",
  "        \"columns\": [",
  "          {\"id\": \"lane\",   \"label\": \"Lane\",   \"type\": \"number\"},",
  "          {\"id\": \"sample\", \"label\": \"Sample\", \"type\": \"text\"}",
  "        ]}",
  "    ]",
  "  }",
  "",
  "Field types: text, number, table (with columns of type text or number).",
  "IDs are lowercase snake_case keys the app uses internally; labels are",
  "what the user sees. Only include fields the user needs to fill in per",
  "run — fixed reagents go in RECIPES, procedure in STEPS.",
  "",
  "=== NOTES ===",
  "Warnings, tips, or context worth preserving. Free text.",
  "",
  "RULES:",
  "- Do not invent volumes, concentrations, temperatures, or times not",
  "  present in the source. If a value is missing, leave the cell blank",
  "  or write \"?\".",
  "- For fill-to-volume rows (e.g. water bringing the reaction to final",
  "  volume), write \"up to N units\" in the volume column — e.g. \"up to",
  "  25 uL\". The totals row treats this as the final volume rather than",
  "  adding it to the running sum, and scaling multiplies through it.",
  "- If a section has no content, still include the delimiter with nothing",
  "  under it. METADATA can be empty if the protocol has no per-run inputs.",
  "- Output ONLY the delimited block — no other text.",
  "",
  "--- PROTOCOL TO FORMAT ---",
  "[paste your protocol text here, replacing this line]",
  ""
].join("\n");

async function protoCopyPromptTemplate() {
  try {
    await navigator.clipboard.writeText(PROTO_CLAUDE_PROMPT_TEMPLATE);
    toast('Prompt copied — paste into a Claude chat with your protocol text');
  } catch (e) {
    toast('Copy failed: ' + (e && e.message ? e.message : 'clipboard unavailable'), true);
  }
}

function protoToggleImport() {
  var box = document.getElementById('proto-import-box');
  var btn = document.getElementById('proto-add-toggle');
  if (!box || !btn) return;
  var isOpen = box.style.display !== 'none';
  if (isOpen) {
    box.style.display = 'none';
    btn.textContent = '+ Add new protocol';
    btn.classList.add('primary');
  } else {
    box.style.display = '';
    btn.textContent = '× Cancel';
    btn.classList.remove('primary');
    // Focus the currently-active tab's title field so the user can start typing.
    setTimeout(function() {
      var tabName = document.querySelector('.proto-import-tabs .proto-tab.active');
      var which = tabName && tabName.textContent.indexOf('Claude') >= 0 ? 'claude' : 'manual';
      var titleField = document.getElementById('proto-title-' + which);
      if (titleField) titleField.focus();
    }, 0);
  }
}

function protoTab(name, btn) {
  document.querySelectorAll('.proto-import-tabs .proto-tab').forEach(function(t){t.classList.remove('active');});
  btn.classList.add('active');
  ['claude','manual'].forEach(function(t){var el=document.getElementById('pt-'+t);if(el)el.style.display=(t===name)?'':'none';});
  if(name==='manual'){_manualSteps=[''];_manualRecipes=[];_refreshManualSteps();_refreshManualRecipe();}
}

function protoFilter() {
  var q=(document.getElementById('proto-search')?.value||'').toLowerCase();
  document.querySelectorAll('.pli').forEach(function(c){c.style.display=(!q||c.textContent.toLowerCase().includes(q))?'':'none';});
}

async function protoLoadRunHistory(pid) {
  var c=document.getElementById('run-history-'+pid); if(!c)return;
  try{var d=await api('GET','/api/protocols/'+pid+'/runs'); c.innerHTML=(d.runs||[]).length?(d.runs||[]).map(_runHistoryRowHTML).join(''):'<div style="color:#8a7f72;font-size:13px;font-style:italic">No runs yet.</div>';}
  catch(e){c.innerHTML='<div style="color:#8a7f72;font-size:13px;font-style:italic">Could not load history.</div>';}
}

// ── recipe edit/save/cancel ───────────────────────────────────────────────────
function protoRecipeEdit(pid) {
  var p=(S.protocols||[]).find(function(x){return x.id===pid;});
  _recipeState[pid]=JSON.parse(JSON.stringify(p?_parseRecipeArray(p.recipe):_recipeState[pid]||[{name:'Recipe',columns:DEFAULT_RECIPE.columns.slice(),rows:[]}]));
  document.getElementById('recipe-body-'+pid).innerHTML=_recipeEditAllHTML(pid,_recipeState[pid]);
  document.getElementById('recipe-actions-'+pid).innerHTML='<button class="btn primary" onclick="protoRecipeSave('+pid+')">Save tables</button><button class="btn" onclick="protoRecipeCancel('+pid+')">Cancel</button>';
}
function protoRecipeCancel(pid) {
  var p=(S.protocols||[]).find(function(x){return x.id===pid;}); if(!p)return;
  _recipeState[pid]=JSON.parse(JSON.stringify(_parseRecipeArray(p.recipe)));
  document.getElementById('recipe-body-'+pid).innerHTML=_recipeDisplayHTML(p.recipe);
  document.getElementById('recipe-actions-'+pid).innerHTML='<button class="btn" onclick="protoRecipeEdit('+pid+')">Edit tables</button>';
}
async function protoRecipeSave(pid) {
  var rj=_serializeRecipeState(_recipeState[pid]);
  await api('PUT','/api/protocols/'+pid,{recipe:rj});
  var p=(S.protocols||[]).find(function(x){return x.id===pid;}); if(p) p.recipe=rj;
  document.getElementById('recipe-body-'+pid).innerHTML=_recipeDisplayHTML(rj);
  document.getElementById('recipe-actions-'+pid).innerHTML='<button class="btn" onclick="protoRecipeEdit('+pid+')">Edit tables</button>';
  toast('Tables saved');
}

// ── manual entry ──────────────────────────────────────────────────────────────
function _manualTableHTML(ti) {
  var t=_manualRecipes[ti];
  var h='<div class="recipe-table-wrap"><div class="recipe-table-header"><input type="text" value="'+esc(t.name)+'" placeholder="Table name" spellcheck="false" oninput="manualTableRename('+ti+',this.value)"/><button class="btn" style="font-size:11px;color:#c0392b" onclick="manualDelTable('+ti+')">&#215; Remove</button></div><div class="recipe-table-body">';
  if(!t.rows.length) h+='<div style="color:#8a7f72;font-size:13px;font-style:italic;margin-bottom:6px">No components yet</div>';
  else{h+='<div style="overflow-x:auto"><table class="recipe-table" style="margin-bottom:6px"><thead><tr>';t.columns.forEach(function(c,ci){h+='<th>'+esc(c)+'<button class="del-col" onclick="manualTableDelCol('+ti+','+ci+')">&#215;</button></th>';});h+='<th style="width:28px"></th></tr></thead><tbody>';t.rows.forEach(function(row,ri){h+='<tr>';t.columns.forEach(function(col,ci){if(_isUnitCol(col)){var p=_parseAmountUnit(row[ci]||'');var uo=_UNITS.map(function(u){return '<option value="'+u+'"'+(p.unit===u?' selected':'')+'>'+u+'</option>';}).join('');h+='<td style="padding:0"><div style="display:flex;align-items:center"><input type="number" value="'+esc(p.num)+'" min="0" step="any" placeholder="0" style="width:68px;border:none;background:transparent;padding:6px 4px 6px 8px;font-size:13px;font-family:inherit;color:#4a4139;outline:none" oninput="manualTableCellUnit('+ti+','+ri+','+ci+',this.value,this.nextElementSibling.value)"/><select style="border:none;background:transparent;font-size:12px;color:#8a7f72;font-family:inherit;cursor:pointer;outline:none" onchange="manualTableCellUnit('+ti+','+ri+','+ci+',this.previousElementSibling.value,this.value)"><option value="">-</option>'+uo+'</select></div></td>';}else{h+='<td><input type="text" value="'+esc(row[ci]||'')+'" oninput="manualTableCell('+ti+','+ri+','+ci+',this.value)"/></td>';}});h+='<td><button class="del-row" onclick="manualTableDelRow('+ti+','+ri+')">&#215;</button></td></tr>';});h+='</tbody></table></div>';}
  return h+'<div class="recipe-add-row"><button class="btn" onclick="manualTableAddRow('+ti+')">+ Row</button><button class="btn" onclick="manualTableAddCol('+ti+')">+ Column</button></div></div></div>';
}
function _refreshManualRecipe(){var el=document.getElementById('manual-recipe-body');if(!el)return;el.innerHTML=_manualRecipes.length?_manualRecipes.map(function(_,ti){return _manualTableHTML(ti);}).join(''):'<div style="color:#8a7f72;font-size:13px;font-style:italic">No tables yet.</div>';}
function manualAddTable(){_manualRecipes.push({name:'Table '+(_manualRecipes.length+1),columns:['Component','Stock conc.','Volume (uL)','Final conc.'],rows:[]});_refreshManualRecipe();}
function manualDelTable(ti){_manualRecipes.splice(ti,1);_refreshManualRecipe();}
function manualTableRename(ti,n){if(_manualRecipes[ti])_manualRecipes[ti].name=n;}
function manualTableCell(ti,ri,ci,v){if(_manualRecipes[ti]&&_manualRecipes[ti].rows[ri])_manualRecipes[ti].rows[ri][ci]=v;}
function manualTableCellUnit(ti,ri,ci,num,unit){var v=(num||'').trim()+(unit?' '+unit:'');if(_manualRecipes[ti]&&_manualRecipes[ti].rows[ri])_manualRecipes[ti].rows[ri][ci]=v.trim();}
function manualTableAddRow(ti){var t=_manualRecipes[ti];if(!t)return;t.rows.push(t.columns.map(function(){return'';}));_refreshManualRecipe();}
function manualTableDelRow(ti,ri){var t=_manualRecipes[ti];if(!t)return;t.rows.splice(ri,1);_refreshManualRecipe();}
function manualTableAddCol(ti){var n=prompt('Column name:');if(!n)return;var t=_manualRecipes[ti];if(!t)return;t.columns.push(n);t.rows.forEach(function(r){r.push('');});_refreshManualRecipe();}
function manualTableDelCol(ti,ci){var t=_manualRecipes[ti];if(!t||t.columns.length<=1){toast('Need at least one column',true);return;}t.columns.splice(ci,1);t.rows.forEach(function(r){r.splice(ci,1);});_refreshManualRecipe();}

function _manualStepRowHTML(idx,value){return '<div class="manual-step-row" id="msr-'+idx+'"><span class="manual-step-num">'+(idx+1)+'.</span><input type="text" value="'+esc(value||'')+'" placeholder="Describe this step..." spellcheck="false" data-stepidx="'+idx+'" oninput="manualStepUpdate('+idx+',this.value)"/><button class="manual-del-step" onclick="manualDelStep('+idx+')">&#215;</button></div>';}
function _attachManualStepListeners(){var l=document.getElementById('manual-steps-list');if(!l)return;l.querySelectorAll('input[data-stepidx]').forEach(function(inp){inp.addEventListener('keydown',function(e){if(e.key==='Enter'){e.preventDefault();manualAddStep();}});});}
function _refreshManualSteps(){var l=document.getElementById('manual-steps-list');if(!l)return;l.innerHTML=_manualSteps.map(function(v,i){return _manualStepRowHTML(i,v);}).join('');_attachManualStepListeners();var last=document.querySelector('#msr-'+(_manualSteps.length-1)+' input');if(last)last.focus();}
function manualStepUpdate(idx,value){_manualSteps[idx]=value;}
function manualAddStep(){_manualSteps.push('');var l=document.getElementById('manual-steps-list');if(!l)return;var idx=_manualSteps.length-1;var w=document.createElement('div');w.innerHTML=_manualStepRowHTML(idx,'');l.appendChild(w.firstChild);var inp=document.querySelector('#msr-'+idx+' input');if(inp){inp.addEventListener('keydown',function(e){if(e.key==='Enter'){e.preventDefault();manualAddStep();}});inp.focus();}}
function manualDelStep(idx){if(_manualSteps.length<=1){_manualSteps[0]='';_refreshManualSteps();return;}_manualSteps.splice(idx,1);_refreshManualSteps();}

// ── import actions ────────────────────────────────────────────────────────────
async function protoAddFromClaude() {
  var title=document.getElementById('proto-title-claude')?.value.trim(),
      formatted=document.getElementById('proto-claude-text')?.value;
  if(!title){toast('Add a title',true);return;}
  if(!formatted||!formatted.trim()){toast('Paste Claude\'s formatted output first',true);return;}
  var btn=document.querySelector('#pt-claude .btn.primary');
  if(btn){btn.textContent='Saving...';btn.disabled=true;}
  try{
    var data=await api('POST','/api/protocols/from-claude',{title:title,formatted:formatted,tags:_getTags('import-claude')});
    document.getElementById('proto-title-claude').value='';
    document.getElementById('proto-claude-text').value='';
    _tagState['import-claude']=[];
    await loadView();
    var msg='Saved: '+(data.steps_parsed||0)+' step(s), '+(data.tables_parsed||0)+' table(s)';
    if (data.metadata_fields_parsed) msg += ', '+data.metadata_fields_parsed+' metadata field(s)';
    toast(msg);
  }catch(e){toast('Failed: '+(e.message||e),true);}
  finally{if(btn){btn.textContent='Save Protocol';btn.disabled=false;}}
}

async function protoAddManual() {
  var title=(document.getElementById('proto-title-manual')?.value||'').trim();
  if(!title){toast('Add a title',true);return;}
  var steps=_manualSteps.filter(function(s){return s.trim();});
  if(!steps.length){toast('Add at least one step',true);return;}
  var recipe=_manualRecipes.length?JSON.stringify(_manualRecipes):null;
  var btn=document.querySelector('#pt-manual .btn.primary'); if(btn){btn.textContent='Saving...';btn.disabled=true;}
  try{await api('POST','/api/protocols/from-manual',{title:title,steps:steps,recipe:recipe,tags:_getTags('import-manual')});_manualSteps=[''];_manualRecipes=[];_tagState['import-manual']=[];await loadView();toast('Protocol saved');}
  catch(e){toast('Failed: '+e.message,true);} finally{if(btn){btn.textContent='Save Protocol';btn.disabled=false;}}
}

// ── protocol actions ──────────────────────────────────────────────────────────
async function protoSave(pid) { await api('PUT','/api/protocols/'+pid,{notes:document.getElementById('pn-'+pid)?.value||''}); toast('Saved'); }

async function protoDelete(pid) {
  if(!confirm('Delete this protocol?'))return;
  await api('DELETE','/api/protocols/'+pid); protoClosePanel(pid); await loadView(); toast('Deleted');
}

async function protoClone(pid) {
  try{var d=await api('POST','/api/protocols/'+pid+'/clone');await loadView();protoOpenPanel(d.id);toast('Cloned — editing copy');}
  catch(e){toast('Clone failed: '+e.message,true);}
}

// Trigger a browser download of the protocol PDF. The endpoint sets
// Content-Disposition: attachment so the browser will save rather than
// open. Using a hidden anchor + click keeps the current view intact —
// no navigation, no new tab. window.location=... would work too but
// some browsers show a "download started" confirmation which is noisy.
function protoDownloadPdf(pid) {
  var a = document.createElement('a');
  a.href = '/api/protocols/' + pid + '/pdf';
  a.download = '';   // let the server-provided filename win
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

// ── Import formatted Claude output into an existing protocol ─────────────────
function protoImportFromClaude(pid) {
  var div = document.createElement('div');
  div.className = 'prv-overlay';
  div.id = 'prv-overlay';
  div.innerHTML = '<div class="prv-modal">' +
    '<div class="prv-header"><h3>&#128228; Import from Claude</h3>' +
    '<div style="display:flex;gap:6px">' +
      '<button class="btn primary" onclick="protoSubmitClaudeImport('+pid+')">Import</button>' +
      '<button class="btn" onclick="document.getElementById(\'prv-overlay\').remove()">Cancel</button>' +
    '</div></div>' +
    '<div class="prv-body">' +
      '<div style="font-size:12px;color:#8a7f72;margin-bottom:8px">Paste the entire block Claude returned. Overwrites steps + tables; appends to notes.</div>' +
      '<textarea id="claude-import-text-'+pid+'" style="width:100%;height:340px;font-family:\'SF Mono\',Monaco,Consolas,monospace;font-size:12px;padding:10px;border:1px solid #d5cec0;border-radius:6px;background:#faf8f4;color:#4a4139;resize:vertical" placeholder="=== STEPS ===&#10;1. ...&#10;&#10;=== RECIPES ===&#10;## Table name&#10;| col | col |&#10;| --- | --- |&#10;&#10;=== NOTES ===&#10;..."></textarea>' +
    '</div></div>';
  document.body.appendChild(div);
  setTimeout(function() { var t = document.getElementById('claude-import-text-'+pid); if (t) t.focus(); }, 0);
}

async function protoSubmitClaudeImport(pid) {
  var textarea = document.getElementById('claude-import-text-'+pid);
  if (!textarea) return;
  var formatted = textarea.value || '';
  if (!formatted.trim()) { toast('Paste the Claude output first', true); return; }
  try {
    var data = await api('POST', '/api/protocols/'+pid+'/import-from-claude', { formatted: formatted });
    document.getElementById('prv-overlay')?.remove();
    // refresh the row + panel from server response
    var p = data.protocol;
    var idx = (S.protocols||[]).findIndex(function(x){return x.id===pid;});
    if (idx >= 0) S.protocols[idx] = p;
    _recipeState[pid] = JSON.parse(JSON.stringify(_parseRecipeArray(p.recipe)));
    var panel = document.getElementById('pp-'+pid);
    if (panel) { panel.innerHTML = _panelBody(p); protoLoadRunHistory(pid); }
    var li = document.getElementById('pli-'+pid);
    if (li) { var w = document.createElement('div'); w.innerHTML = _compactCard(p); li.replaceWith(w.firstChild); }
    var msg = 'Imported: ' + data.steps_parsed + ' step(s), ' + data.tables_parsed + ' table(s)';
    if (data.metadata_fields_parsed) msg += ', ' + data.metadata_fields_parsed + ' metadata field(s)';
    if (data.notes_appended) msg += ', notes appended';
    toast(msg);
  } catch(e) {
    toast('Import failed: ' + (e.message || e), true);
  }
}

function protoOpenRun(pid) {
  var p=(S.protocols||[]).find(function(x){return x.id===pid;}); if(!p)return;
  var steps=[]; try{var parsed=JSON.parse(p.steps||'[]');if(Array.isArray(parsed)&&parsed.length&&typeof parsed[0].text!=='undefined')steps=parsed;}catch(e){}
  if(!steps.length){toast('No structured steps yet — import from Claude or add manually',true);return;}
  if(typeof spLaunchRunDirect==='function') spLaunchRunDirect(p,null);
  else toast('Open the Scratch pad to run protocols',true);
}

// ── protocol link rendering + timer detection ─────────────────────────────────
// stepNum (1-indexed) and protoTitle are optional; when supplied they get
// embedded into the label / subtitle of the floating timer so the user can
// tell at a glance which step of which protocol each running timer belongs to.
// These timers are NOT tagged with a runId — they're started from the protocol
// *definition* view (browsing, not running), so they aren't scoped to any run
// and won't be removed by Abandon.
function _renderStepText(text, protoTitle, stepNum) {
  var rendered = text.split(/(\[@[^\]]+\]\(proto:\d+\))/g).map(function(part){
    var m=part.match(/^\[@([^\]]+)\]\(proto:(\d+)\)$/);
    if(m) return '<span class="proto-link-badge" onclick="protoOpenPanel('+m[2]+')" title="Open '+esc(m[1])+'">&#8599; '+esc(m[1])+'</span>';
    return esc(part);
  }).join('');
  if (typeof protoTimerParseDuration === 'function') {
    var dur = protoTimerParseDuration(text);
    if (dur > 0) {
      var shortText = text.length > 60 ? text.substring(0, 57) + '...' : text;
      var label = (stepNum ? 'Step ' + stepNum + ': ' : '') + shortText;
      var jsSafeLabel = esc(label).replace(/'/g, "\\'");
      var jsSafeProto = esc(protoTitle || '').replace(/'/g, "\\'");
      rendered += ' <button class="proto-timer-btn" onclick="event.stopPropagation();protoTimerAdd(\'' + jsSafeLabel + '\',' + dur + ',\'' + jsSafeProto + '\')" title="Start ' + _fmtDurShort(dur) + ' timer">&#9202; ' + _fmtDurShort(dur) + '</button>';
    }
  }
  return rendered;
}

function _fmtDurShort(sec) {
  if (sec >= 3600) { var h = Math.floor(sec/3600), m = Math.floor((sec%3600)/60); return h + 'h' + (m ? m + 'm' : ''); }
  if (sec >= 60) { var m = Math.floor(sec/60), s = sec % 60; return m + 'm' + (s ? s + 's' : ''); }
  return sec + 's';
}

function _estimateTime(steps) {
  if (!steps || !steps.length || typeof protoTimerParseDuration !== 'function') return 0;
  var total = 0;
  steps.forEach(function(s) { total += protoTimerParseDuration(s.text || ''); });
  return total;
}

var _AC_OPTIONS = [
  ['manual', 'Manual (never)'],
  ['end_of_day', 'End of day'],
  ['1d', 'After 1 day'],
  ['2d', 'After 2 days'],
  ['3d', 'After 3 days'],
  ['5d', 'After 5 days'],
  ['7d', 'After 7 days'],
  ['14d', 'After 14 days']
];

function _acLabel(val) {
  var opt = _AC_OPTIONS.find(function(o) { return o[0] === val; });
  return opt ? opt[1] : val;
}

function _acDropdownHTML(id, current) {
  return '<select id="'+id+'" style="font-size:12px;border:1px solid #d5cec0;border-radius:4px;padding:3px 8px;background:#faf8f4;font-family:inherit;color:#4a4139">' +
    _AC_OPTIONS.map(function(o) { return '<option value="'+o[0]+'"'+(current===o[0]?' selected':'')+'>'+o[1]+'</option>'; }).join('') + '</select>';
}

// ── link picker ───────────────────────────────────────────────────────────────
function _showLinkPicker(callback, excludePid) {
  var protos=(S.protocols||[]).filter(function(x){return x.id!==excludePid;});
  if(!protos.length){toast('No other protocols',true);return;}
  var opts=protos.map(function(p){return '<option value="'+p.id+'">'+esc(p.title)+'</option>';}).join('');
  var div=document.createElement('div'); div.id='proto-link-picker';
  div.style.cssText='position:fixed;inset:0;background:rgba(60,52,42,.35);display:flex;align-items:center;justify-content:center;z-index:2000';
  div.innerHTML='<div style="background:#faf8f4;border:1px solid #d5cec0;border-radius:8px;padding:20px;min-width:320px;max-width:440px;width:100%"><div style="font-weight:600;font-size:14px;margin-bottom:10px">Link to protocol</div><input type="text" id="plp-q" placeholder="Search..." spellcheck="false" style="width:100%;margin-bottom:8px" oninput="plpFilter()"/><select id="plp-sel" size="6" style="width:100%;border:1px solid #d5cec0;border-radius:4px;background:#f0ebe3;font-family:inherit;font-size:13px">'+opts+'</select><div style="display:flex;gap:8px;margin-top:12px;justify-content:flex-end"><button class="btn" onclick="document.getElementById(\'proto-link-picker\').remove()">Cancel</button><button class="btn primary" id="plp-confirm">Insert link</button></div></div>';
  document.body.appendChild(div);
  document.getElementById('plp-confirm').onclick=function(){var sel=document.getElementById('plp-sel');if(!sel||!sel.value){toast('Select a protocol',true);return;}var p=protos.find(function(x){return x.id===parseInt(sel.value);});if(!p)return;div.remove();callback(p.id,p.title);};
  document.getElementById('plp-q')?.focus();
}
function plpFilter(){var q=(document.getElementById('plp-q')?.value||'').toLowerCase();document.querySelectorAll('#plp-sel option').forEach(function(o){o.style.display=(!q||o.textContent.toLowerCase().includes(q))?'':'none';});}
function manualLinkProtocol(){
  var protos=(S.protocols||[]);if(!protos.length){toast('No protocols to link yet',true);return;}
  var focused=document.querySelector('#manual-steps-list input:focus');
  var targetInput=focused||document.querySelector('#manual-steps-list input:last-of-type');
  var targetIdx=targetInput?parseInt((targetInput.closest('[id^=msr-]')||{}).id?.replace('msr-','')||'0'):0;
  _showLinkPicker(function(pid,title){
    var link='[@'+title+'](proto:'+pid+')';
    var inp=document.querySelector('#msr-'+targetIdx+' input');
    if(inp){inp.value=inp.value?inp.value+' '+link:link;manualStepUpdate(targetIdx,inp.value);}
    else{_manualSteps.push(link);_refreshManualSteps();}
  });
}

// ═══════════════════════════════════════════════════════════════════════════════
//  INLINE EDIT MODE (with drag-and-drop)
// ═══════════════════════════════════════════════════════════════════════════════
var _dragPid = null, _dragIdx = null;

function protoEdit(pid) {
  var p=(S.protocols||[]).find(function(x){return x.id===pid;}); if(!p)return;
  var panel=document.getElementById('pp-'+pid); if(!panel)return;
  var steps=[]; try{var parsed=JSON.parse(p.steps||'[]');if(Array.isArray(parsed)&&parsed.length&&typeof parsed[0].text!=='undefined')steps=parsed;}catch(e){}
  // Seed schema too. Falls back to {fields:[]} for a blank protocol.
  var mschema = {fields: []};
  try { if (p.metadata_schema) { var parsed_s = JSON.parse(p.metadata_schema); if (parsed_s && Array.isArray(parsed_s.fields)) mschema = parsed_s; } } catch(e) {}
  // Warnings — JSON array of strings shown as banner on every run.
  // Seed as a plain array so the editor doesn't have to re-parse.
  var warnings = [];
  try { if (p.warnings) { var w = JSON.parse(p.warnings); if (Array.isArray(w)) warnings = w.filter(function(s){return typeof s==='string';}); } } catch(e) {}
  _editState[pid]={
    title:p.title,
    steps:steps.map(function(s){return{text:s.text,note:s.note||''};}),
    metadata_schema: mschema,
    warnings: warnings
  };
  if(!_editState[pid].steps.length) _editState[pid].steps=[{text:'',note:''}];
  var h='<div class="proto-edit-mode-banner">&#9998; <strong>Editing mode</strong> — drag steps to reorder, edit inline</div>';
  h+='<div style="margin-bottom:12px"><input id="pe-title-'+pid+'" type="text" value="'+esc(p.title)+'" style="font-weight:700;font-size:16px;color:#4a4139;border:none;border-bottom:2px solid #5b7a5e;background:transparent;outline:none;width:100%" oninput="_editState['+pid+'].title=this.value"/></div>';
  h+='<div id="pe-steps-'+pid+'">'+_buildEditStepsHTML(pid)+'</div>';
  h+='<div class="recipe-section" style="margin-top:16px"><div class="recipe-section-head"><span>Reaction Tables</span><div class="recipe-edit-actions" id="recipe-actions-'+pid+'"><button class="btn" onclick="protoRecipeEdit('+pid+')">Edit tables</button></div></div><div id="recipe-body-'+pid+'">'+_recipeDisplayHTML(p.recipe)+'</div></div>';
  // ── Metadata schema editor ──────────────────────────────────────────
  // Custom fields the user fills in per run (primers/temps for PCR,
  // sample list for gels, etc). Loaded into the scratch side panel.
  // Presets seed the schema — user then edits.
  h+='<div class="recipe-section" style="margin-top:16px" id="ms-section-'+pid+'">' +
     '<div class="recipe-section-head"><span>Run metadata schema</span>' +
     '<div style="display:flex;gap:6px;align-items:center">' +
       '<select id="ms-preset-'+pid+'" style="font-size:12px;padding:4px 8px;border:1px solid #d5cec0;border-radius:3px;background:#fff">' +
         '<option value="">Load from preset…</option>' +
       '</select>' +
       '<button class="btn" onclick="_msAddField('+pid+',\'text\')">+ Text</button>' +
       '<button class="btn" onclick="_msAddField('+pid+',\'number\')">+ Number</button>' +
       '<button class="btn" onclick="_msAddField('+pid+',\'table\')">+ Table</button>' +
     '</div></div>' +
     '<div id="ms-body-'+pid+'">'+_msRenderBody(pid)+'</div>' +
     '</div>';
  // ── Pre-flight warnings ──────────────────────────────────────────────
  // Short reminder strings shown as a persistent banner at the top of
  // a run in the scratch view. One-liner things you catch yourself
  // forgetting every time ("check primers don't add overhang", etc).
  h+='<div class="recipe-section" style="margin-top:16px" id="pw-section-'+pid+'">' +
     '<div class="recipe-section-head"><span>Pre-flight warnings</span>' +
     '<div style="display:flex;gap:6px;align-items:center">' +
       '<span style="font-size:11px;color:#8a7f72">banner on every run</span>' +
       '<button class="btn" onclick="_pwAddWarning('+pid+')">+ Warning</button>' +
     '</div></div>' +
     '<div id="pw-body-'+pid+'">'+_pwRenderBody(pid)+'</div>' +
     '</div>';
  // auto-complete setting
  h+='<div style="margin-top:16px;display:flex;align-items:center;gap:10px"><span style="font-size:12px;font-weight:600;color:#8a7f72">Auto-complete runs:</span>'+_acDropdownHTML('pe-ac-'+pid, p.auto_complete||'manual')+'</div>';
  h+='<div style="display:flex;gap:8px;margin-top:16px;border-top:1px solid #e8e2d8;padding-top:12px"><button class="btn primary" onclick="protoSaveEdit('+pid+')">&#10003; Save all</button><button class="btn" onclick="protoCancelEdit('+pid+')">Cancel</button></div>';
  panel.innerHTML=h;
  _attachEditStepListeners(pid); _attachDragHandlers(pid);
  _msLoadPresets(pid);
}

// ── Metadata schema editor helpers ────────────────────────────────────────
// _editState[pid].metadata_schema = {fields: [...]}. Each field: {id, label,
// type, default?, columns?}. Table fields have columns [{id, label, type}].
// IDs are auto-slugged from labels; users only see labels in the UI.

async function _msLoadPresets(pid) {
  try {
    var r = await api('GET', '/api/protocol-metadata-presets');
    var sel = document.getElementById('ms-preset-'+pid);
    if (!sel) return;
    var keys = Object.keys(r.presets || {}).sort();
    keys.forEach(function(k) {
      var opt = document.createElement('option');
      opt.value = k;
      opt.textContent = r.presets[k].label || k;
      sel.appendChild(opt);
    });
    sel.onchange = function() {
      if (!this.value) return;
      if (_editState[pid].metadata_schema && _editState[pid].metadata_schema.fields.length) {
        if (!confirm('Replace current metadata fields with the ' + r.presets[this.value].label + ' preset?')) {
          this.value = '';
          return;
        }
      }
      _editState[pid].metadata_schema = JSON.parse(JSON.stringify(r.presets[this.value].schema));
      _msRefresh(pid);
      this.value = '';
    };
  } catch (e) { /* silent — dropdown just won't populate */ }
}

function _msRefresh(pid) {
  var body = document.getElementById('ms-body-'+pid);
  if (body) body.innerHTML = _msRenderBody(pid);
}

function _msRenderBody(pid) {
  var es = _editState[pid]; if (!es || !es.metadata_schema) return '';
  var fields = es.metadata_schema.fields || [];
  if (!fields.length) {
    return '<div style="color:#8a7f72;font-size:12px;padding:8px 0">No metadata fields defined. Pick a preset above, or add a Text/Number/Table field.</div>';
  }
  return '<div class="ms-fields">' + fields.map(function(f, i) {
    return _msRenderField(pid, f, i);
  }).join('') + '</div>';
}

function _msRenderField(pid, f, i) {
  var h = '<div class="ms-field" style="border:1px solid #e8e2d8;border-radius:4px;padding:8px 10px;margin-bottom:6px;background:#faf8f4">' +
    '<div style="display:flex;gap:6px;align-items:center;margin-bottom:4px">' +
      '<span style="font-size:10px;text-transform:uppercase;color:#8a7f72;font-weight:600;letter-spacing:.05em">' + esc(f.type) + '</span>' +
      '<input type="text" value="' + esc(f.label || '') + '" placeholder="Field label" oninput="_msFieldSet(' + pid + ',' + i + ',\'label\',this.value)" style="flex:1;padding:3px 8px;border:1px solid #d5cec0;border-radius:3px;font-size:12px"/>' +
      (f.type === 'number' ? '<input type="number" value="' + (f.default == null ? '' : esc(String(f.default))) + '" placeholder="default" oninput="_msFieldSet(' + pid + ',' + i + ',\'default\',this.value,\'number\')" style="width:80px;padding:3px 8px;border:1px solid #d5cec0;border-radius:3px;font-size:12px"/>' : '') +
      (f.type === 'text'   ? '<input type="text" value="' + esc(f.default == null ? '' : String(f.default)) + '" placeholder="default" oninput="_msFieldSet(' + pid + ',' + i + ',\'default\',this.value)" style="width:120px;padding:3px 8px;border:1px solid #d5cec0;border-radius:3px;font-size:12px"/>' : '') +
      '<button class="btn" onclick="_msMoveField(' + pid + ',' + i + ',-1)" title="Move up">&#9650;</button>' +
      '<button class="btn" onclick="_msMoveField(' + pid + ',' + i + ',1)" title="Move down">&#9660;</button>' +
      '<button class="btn" style="color:#c0392b" onclick="_msRemoveField(' + pid + ',' + i + ')" title="Remove">&times;</button>' +
    '</div>';
  if (f.type === 'table') {
    var cols = f.columns || [];
    h += '<div style="margin-top:6px;padding-left:12px;border-left:2px solid #d5cec0">' +
      '<div style="font-size:11px;color:#8a7f72;margin-bottom:4px">Columns:</div>';
    cols.forEach(function(c, ci) {
      h += '<div style="display:flex;gap:4px;align-items:center;margin-bottom:3px">' +
        '<input type="text" value="' + esc(c.label || '') + '" placeholder="Column" oninput="_msColSet(' + pid + ',' + i + ',' + ci + ',\'label\',this.value)" style="flex:1;padding:2px 6px;border:1px solid #d5cec0;border-radius:3px;font-size:11px"/>' +
        '<select onchange="_msColSet(' + pid + ',' + i + ',' + ci + ',\'type\',this.value)" style="padding:2px 6px;border:1px solid #d5cec0;border-radius:3px;font-size:11px">' +
          '<option value="text"' +   (c.type === 'text' ? ' selected' : '')   + '>text</option>' +
          '<option value="number"' + (c.type === 'number' ? ' selected' : '') + '>number</option>' +
        '</select>' +
        '<button class="btn" style="color:#c0392b" onclick="_msRemoveCol(' + pid + ',' + i + ',' + ci + ')">&times;</button>' +
      '</div>';
    });
    h += '<button class="btn" onclick="_msAddCol(' + pid + ',' + i + ')" style="font-size:11px;padding:2px 8px;margin-top:3px">+ Column</button>' +
    '</div>';
  }
  h += '</div>';
  return h;
}

function _msSlug(label, existingIds) {
  var base = String(label || 'field').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'field';
  var id = base, n = 1;
  while (existingIds.indexOf(id) !== -1) { n++; id = base + '_' + n; }
  return id;
}

function _msAddField(pid, type) {
  var es = _editState[pid]; if (!es) return;
  if (!es.metadata_schema) es.metadata_schema = {fields: []};
  var existingIds = es.metadata_schema.fields.map(function(f) { return f.id; });
  var f = {id: _msSlug('field', existingIds), label: '', type: type};
  if (type === 'table') f.columns = [{id: 'col1', label: '', type: 'text'}];
  es.metadata_schema.fields.push(f);
  _msRefresh(pid);
}

function _msRemoveField(pid, i) {
  var es = _editState[pid]; if (!es || !es.metadata_schema) return;
  es.metadata_schema.fields.splice(i, 1);
  _msRefresh(pid);
}

function _msMoveField(pid, i, dir) {
  var es = _editState[pid]; if (!es || !es.metadata_schema) return;
  var arr = es.metadata_schema.fields;
  var j = i + dir;
  if (j < 0 || j >= arr.length) return;
  var tmp = arr[i]; arr[i] = arr[j]; arr[j] = tmp;
  _msRefresh(pid);
}

function _msFieldSet(pid, i, key, value, coerceType) {
  var es = _editState[pid]; if (!es || !es.metadata_schema) return;
  var f = es.metadata_schema.fields[i]; if (!f) return;
  if (key === 'label') {
    f.label = value;
    // Re-slug id from label if id looks auto-generated (matches label pattern).
    var existingIds = es.metadata_schema.fields.filter(function(_, k) { return k !== i; }).map(function(g) { return g.id; });
    f.id = _msSlug(value, existingIds);
  } else if (key === 'default') {
    if (coerceType === 'number' && value !== '') {
      var n = parseFloat(value); f.default = isNaN(n) ? value : n;
    } else f.default = value;
  } else {
    f[key] = value;
  }
}

function _msAddCol(pid, fi) {
  var es = _editState[pid]; if (!es || !es.metadata_schema) return;
  var f = es.metadata_schema.fields[fi]; if (!f || f.type !== 'table') return;
  if (!f.columns) f.columns = [];
  var existingIds = f.columns.map(function(c) { return c.id; });
  f.columns.push({id: _msSlug('col', existingIds), label: '', type: 'text'});
  _msRefresh(pid);
}

function _msRemoveCol(pid, fi, ci) {
  var es = _editState[pid]; if (!es || !es.metadata_schema) return;
  var f = es.metadata_schema.fields[fi]; if (!f || !f.columns) return;
  f.columns.splice(ci, 1);
  _msRefresh(pid);
}

function _msColSet(pid, fi, ci, key, value) {
  var es = _editState[pid]; if (!es || !es.metadata_schema) return;
  var f = es.metadata_schema.fields[fi]; if (!f || !f.columns) return;
  var c = f.columns[ci]; if (!c) return;
  if (key === 'label') {
    c.label = value;
    var existingIds = f.columns.filter(function(_, k) { return k !== ci; }).map(function(x) { return x.id; });
    c.id = _msSlug(value, existingIds);
  } else {
    c[key] = value;
  }
}

function _buildEditStepsHTML(pid) {
  var es=_editState[pid]; if(!es)return '';
  var arr=es.steps, h='';
  arr.forEach(function(step,i){
    h+='<div class="proto-edit-step" id="pes-'+pid+'-'+i+'" draggable="true" data-idx="'+i+'">'+
      '<span class="drag-handle" title="Drag to reorder">&#9776;</span>'+
      '<span style="font-size:12px;color:#8a7f72;min-width:20px;text-align:right">'+(i+1)+'.</span>'+
      '<div style="flex:1;display:flex;flex-direction:column;gap:2px">'+
        '<input type="text" value="'+esc(step.text)+'" spellcheck="false" placeholder="Step description..." data-editpid="'+pid+'" data-editidx="'+i+'" oninput="_editState['+pid+'].steps['+i+'].text=this.value"/>'+
        '<input type="text" value="'+esc(step.note||'')+'" spellcheck="false" placeholder="Note (optional)" style="font-size:11px;color:#8a7f72;border:1px dashed #d5cec0;background:transparent;padding:3px 8px;border-radius:3px" oninput="_editState['+pid+'].steps['+i+'].note=this.value"/>'+
      '</div>'+
      '<button class="move-btn" onclick="protoEditMoveStep('+pid+','+i+',-1)" title="Move up"'+(i===0?' disabled':'')+'>&#9650;</button>'+
      '<button class="move-btn" onclick="protoEditMoveStep('+pid+','+i+',1)" title="Move down"'+(i===arr.length-1?' disabled':'')+'>&#9660;</button>'+
      '<button class="link-btn" onclick="protoEditLinkStep('+pid+','+i+')">&#8599; Link</button>'+
      '<button style="background:none;border:none;cursor:pointer;color:#c0b8b0;font-size:16px;padding:0 4px" onclick="protoEditDelStep('+pid+','+i+')">&#215;</button>'+
    '</div>';
  });
  h+='<div style="margin-top:6px;display:flex;gap:6px"><button class="btn" onclick="protoEditAddStep('+pid+',-1)">+ Step</button><button class="btn" style="color:#5b7a5e" onclick="protoEditLinkStep('+pid+',-1)">&#8599; Link protocol</button></div>';
  return h;
}

function _attachDragHandlers(pid) {
  var c=document.getElementById('pe-steps-'+pid); if(!c)return;
  c.querySelectorAll('.proto-edit-step[draggable]').forEach(function(el){
    el.addEventListener('dragstart',function(e){_dragPid=pid;_dragIdx=parseInt(el.dataset.idx);el.classList.add('dragging');e.dataTransfer.effectAllowed='move';});
    el.addEventListener('dragend',function(){el.classList.remove('dragging');_dragPid=null;_dragIdx=null;c.querySelectorAll('.drag-over').forEach(function(x){x.classList.remove('drag-over');});});
    el.addEventListener('dragover',function(e){e.preventDefault();e.dataTransfer.dropEffect='move';c.querySelectorAll('.drag-over').forEach(function(x){x.classList.remove('drag-over');});el.classList.add('drag-over');});
    el.addEventListener('dragleave',function(){el.classList.remove('drag-over');});
    el.addEventListener('drop',function(e){e.preventDefault();c.querySelectorAll('.drag-over').forEach(function(x){x.classList.remove('drag-over');});if(_dragPid!==pid)return;var toIdx=parseInt(el.dataset.idx);if(_dragIdx===toIdx)return;var es=_editState[pid];if(!es)return;var item=es.steps.splice(_dragIdx,1)[0];es.steps.splice(toIdx,0,item);_refreshEditSteps(pid);_attachDragHandlers(pid);});
  });
}

function protoEditMoveStep(pid,idx,dir){var es=_editState[pid];if(!es)return;var ni=idx+dir;if(ni<0||ni>=es.steps.length)return;var tmp=es.steps[idx];es.steps[idx]=es.steps[ni];es.steps[ni]=tmp;_refreshEditSteps(pid);_attachDragHandlers(pid);}
function protoEditAddStep(pid,afterIdx){var es=_editState[pid];if(!es)return;if(afterIdx<0)es.steps.push({text:'',note:''});else es.steps.splice(afterIdx+1,0,{text:'',note:''});_refreshEditSteps(pid);_attachDragHandlers(pid);setTimeout(function(){var idx=afterIdx<0?es.steps.length-1:afterIdx+1;document.querySelector('#pes-'+pid+'-'+idx+' input')?.focus();},50);}
function protoEditDelStep(pid,idx){var es=_editState[pid];if(!es)return;if(es.steps.length<=1){es.steps[0]={text:'',note:''};_refreshEditSteps(pid);_attachDragHandlers(pid);return;}es.steps.splice(idx,1);_refreshEditSteps(pid);_attachDragHandlers(pid);}
function protoEditLinkStep(pid,afterIdx){_showLinkPicker(function(linkPid,title){var link='[@'+title+'](proto:'+linkPid+')';var es=_editState[pid];if(!es)return;if(afterIdx<0)es.steps.push({text:link,note:''});else es.steps.splice(afterIdx+1,0,{text:link,note:''});_refreshEditSteps(pid);_attachDragHandlers(pid);},pid);}

function _attachEditStepListeners(pid){var c=document.getElementById('pe-steps-'+pid);if(!c)return;c.querySelectorAll('input[data-editpid]').forEach(function(inp){inp.addEventListener('keydown',function(e){if(e.key==='Enter'){e.preventDefault();protoEditAddStep(parseInt(inp.dataset.editpid),parseInt(inp.dataset.editidx));}});});}
function _refreshEditSteps(pid){var c=document.getElementById('pe-steps-'+pid);if(!c)return;c.innerHTML=_buildEditStepsHTML(pid);_attachEditStepListeners(pid);}

// ── Pre-flight warnings editor helpers ────────────────────────────────
// State lives on _editState[pid].warnings as a plain string[]. The
// section body renders one input per warning + a remove button. Adding
// / removing rebuilds only the body div. On save, protoSaveEdit sends
// the array in the PUT body.
function _pwRenderBody(pid) {
  var es = _editState[pid];
  if (!es) return '';
  var warnings = es.warnings || [];
  if (!warnings.length) {
    return '<div style="font-size:12px;color:#8a7f72;padding:8px 0">No warnings. Add one for things you want to double-check every time you run this protocol.</div>';
  }
  var h = '';
  warnings.forEach(function(w, i) {
    h += '<div style="display:flex;gap:6px;align-items:center;margin-bottom:6px">' +
         '<span style="color:#e8a735;font-size:14px;line-height:1">&#9888;</span>' +
         '<input type="text" value="' + esc(w) +
         '" oninput="_pwSetWarning(' + pid + ',' + i + ',this.value)"' +
         ' style="flex:1;padding:6px 8px;font-size:13px;border:1px solid #d5cec0;border-radius:3px;background:#fff;color:#4a4139"/>' +
         '<button class="btn" onclick="_pwRemoveWarning(' + pid + ',' + i + ')" title="Remove">&times;</button>' +
         '</div>';
  });
  return h;
}
function _pwAddWarning(pid) {
  var es = _editState[pid]; if (!es) return;
  if (!es.warnings) es.warnings = [];
  es.warnings.push('');
  _pwRefresh(pid);
  // Focus the new input so the user can just type.
  setTimeout(function() {
    var body = document.getElementById('pw-body-' + pid);
    if (!body) return;
    var inputs = body.querySelectorAll('input[type="text"]');
    if (inputs.length) inputs[inputs.length - 1].focus();
  }, 20);
}
function _pwSetWarning(pid, i, val) {
  var es = _editState[pid]; if (!es || !es.warnings) return;
  es.warnings[i] = val;
  // No re-render — the input already shows the value. Blank rows are
  // stripped server-side in the PUT handler.
}
function _pwRemoveWarning(pid, i) {
  var es = _editState[pid]; if (!es || !es.warnings) return;
  es.warnings.splice(i, 1);
  _pwRefresh(pid);
}
function _pwRefresh(pid) {
  var body = document.getElementById('pw-body-' + pid);
  if (body) body.innerHTML = _pwRenderBody(pid);
}

async function protoSaveEdit(pid) {
  var es=_editState[pid]; if(!es)return;
  var steps=es.steps.filter(function(s){return s.text.trim();});
  var sj=JSON.stringify(steps.map(function(s){var o={text:s.text};if(s.note&&s.note.trim())o.note=s.note.trim();return o;}));
  var ti=document.getElementById('pe-title-'+pid);
  var title=ti?ti.value.trim():es.title; if(!title){toast('Title cannot be empty',true);return;}
  var rj=_serializeRecipeState(_recipeState[pid]);
  var acSel=document.getElementById('pe-ac-'+pid);
  var ac=acSel?acSel.value:'manual';
  // Serialize metadata schema. Send null when empty (no fields) so
  // the run panel treats the protocol as "no schema" cleanly.
  var msObj = es.metadata_schema && es.metadata_schema.fields && es.metadata_schema.fields.length
              ? es.metadata_schema
              : null;
  var msj = msObj ? JSON.stringify(msObj) : null;
  // Strip blank warnings client-side (server also strips, but this keeps
  // the local cache honest so the banner doesn't briefly render empties).
  var warnings = (es.warnings || []).map(function(s){ return (s || '').trim(); }).filter(Boolean);
  await api('PUT','/api/protocols/'+pid,{title:title,steps:sj,recipe:rj,auto_complete:ac,metadata_schema:msj,warnings:warnings});
  var p=(S.protocols||[]).find(function(x){return x.id===pid;});
  if(p){p.title=title;p.steps=sj;p.recipe=rj;p.auto_complete=ac;p.metadata_schema=msj;p.warnings=JSON.stringify(warnings);}
  delete _editState[pid];
  if(p){var panel=document.getElementById('pp-'+pid);if(panel){panel.innerHTML=_panelBody(p);protoLoadRunHistory(pid);}}
  _reloadProtocol(pid); _refreshPanelTab(pid); toast('Protocol updated');
}

async function protoCancelEdit(pid) {
  delete _editState[pid];
  var p=(S.protocols||[]).find(function(x){return x.id===pid;});
  if(p){var panel=document.getElementById('pp-'+pid);if(panel){panel.innerHTML=_panelBody(p);protoLoadRunHistory(pid);}}
}

registerView('protocols', renderProtocols);

// Exposed alias used by the scratch metadata side-panel's empty-state link
// so users can jump straight to editing a protocol's schema when their
// current run has no fields defined.
window._openProtocolEdit = function(pid) {
  // Best-effort — the panel needs to be expanded for protoEdit to have a
  // container. Try to expand first, then edit.
  if (typeof protoTogglePanel === 'function') protoTogglePanel(pid);
  setTimeout(function() { if (typeof protoEdit === 'function') protoEdit(pid); }, 120);
};

/* BEGIN (protocol-dna-field-setup) */
(function () {
  var need = ['_msRenderField', '_msAddField', '_msLoadPresets', '_msRefresh', '_msSlug'];
  var missing = need.filter(function (n) { return typeof window[n] !== 'function'; });
  if (missing.length || typeof _editState === 'undefined') { if (window.console) console.warn('protocol-dna-field-setup: not installed, missing ' + (missing.join(', ') || '_editState')); return; }
  /* A new kind of metadata field, "DNA manager": in a run it is a drop-down of your DNA manager entries that links back to the entry.
     Here you pick which kinds of DNA it offers. Stored as {type:"dna", dna_types:["primer",...]} (the schema is saved as sent). */
  var TYPES = [['primer', 'Primers'], ['plasmid', 'Plasmids'], ['gblock', 'gBlocks'], ['part', 'Parts'], ['kitpart', 'Kit parts']];
  var ALL = TYPES.map(function (t) { return t[0]; });
  function E(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function chosen(f) { var t = Array.isArray(f.dna_types) ? f.dna_types.filter(function (x) { return ALL.indexOf(x) >= 0; }) : []; return t.length ? t : ALL.slice(); }

  var oRender = _msRenderField;
  _msRenderField = function (pid, f, i) {
    var h = oRender.apply(this, arguments);
    if (!f || f.type !== 'dna') return h;
    try {
      var sel = chosen(f);
      h = h.replace('>dna</span>', '>DNA manager</span>');
      var row = '<div style="margin-top:6px;padding-left:12px;border-left:2px solid #8E44AD">' +
        '<div style="font-size:11px;color:#8a7f72;margin-bottom:4px">Offer these from the DNA manager (a run shows them as a drop-down, each linking to its DNA manager entry):</div>' +
        '<div style="display:flex;flex-wrap:wrap;gap:4px 14px">' + TYPES.map(function (t) {
          return '<label style="font-size:12px;display:flex;align-items:center;gap:5px;cursor:pointer;min-height:28px"><input type="checkbox" ' + (sel.indexOf(t[0]) >= 0 ? 'checked ' : '') +
            'onchange="_msDnaType(' + pid + ',' + i + ',\'' + t[0] + '\',this.checked)">' + E(t[1]) + '</label>';
        }).join('') + '</div></div>';
      var k = h.lastIndexOf('</div>');
      if (k >= 0) h = h.slice(0, k) + row + h.slice(k);
    } catch (e) { /* the plain field row stays */ }
    return h;
  };

  window._msDnaType = function (pid, i, type, on) {
    var es = _editState[pid], f = es && es.metadata_schema && es.metadata_schema.fields && es.metadata_schema.fields[i]; if (!f) return;
    var cur = chosen(f), ix = cur.indexOf(type);
    if (on && ix < 0) cur.push(type); else if (!on && ix >= 0) cur.splice(ix, 1);
    if (!cur.length) { if (typeof toast === 'function') toast('Keep at least one kind of DNA ticked', true); _msRefresh(pid); return; }
    f.dna_types = ALL.filter(function (x) { return cur.indexOf(x) >= 0; });
  };

  var oAdd = _msAddField;
  _msAddField = function (pid, type) {
    if (type !== 'dna') return oAdd.apply(this, arguments);
    var es = _editState[pid]; if (!es) return;
    if (!es.metadata_schema) es.metadata_schema = { fields: [] };
    var ids = es.metadata_schema.fields.map(function (f) { return f.id; });
    es.metadata_schema.fields.push({ id: _msSlug('field', ids), label: '', type: 'dna', dna_types: ALL.slice() });
    _msRefresh(pid);
  };

  /* the add buttons are drawn inside the editor's big render function; _msLoadPresets runs at the end of every render, so the new button is added there */
  var oLoad = _msLoadPresets;
  _msLoadPresets = function (pid) {
    var r = oLoad.apply(this, arguments);
    try {
      var tb = document.querySelector('button[onclick="_msAddField(' + pid + ',\'table\')"]');
      if (tb && !document.getElementById('ms-add-dna-' + pid)) {
        tb.insertAdjacentHTML('afterend', '<button class="btn" id="ms-add-dna-' + pid + '" onclick="_msAddField(' + pid + ',\'dna\')" title="A drop-down of your DNA manager entries that links back to the DNA manager">+ DNA manager</button>');
      }
    } catch (e) { /* the editor works without the extra button */ }
    return r;
  };
})();
/* END (protocol-dna-field-setup) */

/* BEGIN (protocol-organise) */
(function () {
  if (typeof renderProtocols !== 'function' || typeof _compactCard !== 'function' || typeof _panelBody !== 'function' || typeof _buildImportUI !== 'function' || typeof _tagInputHTML !== 'function' || typeof api !== 'function' || typeof registerView !== 'function') { if (window.console) console.warn('protocol-organise: not installed, a protocols function is missing'); return; }
  /* Protocol organisation (protocol-organise). Every protocol can now be General, Project-specific (one project) or a One-off (written up for a specific day: a copy of another
     protocol, or a brand-new quick one that is not based on anything). Stored in four columns added by features/protocol_org (scope, project, day, parent_id); protocols made before
     this stay "unsorted" until you set them.
     Library: filter chips (All / General / Unsorted / One-off / one per project), grouped headings, search over title + tags + project + day. In the All view One-offs are TUCKED: a
     write-up sits under the protocol it was copied from ("N one-off write-ups", closed), and brand-new one-offs are in a closed "One-off" group; filtering by One-off or by a project
     (or searching) shows them all, flat. Each protocol has an Organise box (type, project, day, tags) and a "Write up for a day" button that copies EVERYTHING (steps, tables, metadata
     form, pre-flight checks) into a new one-off. The add-protocol form has a "Where does it belong?" row and a "+ Quick one-off" button. window._protoOrg is used by the run / plan pickers. */
  var FKEY = 'lab_proto_filter', _qEl = function () { return document.getElementById('proto-search'); };
  var ORG = { filter: 'all', collapsed: { orph: true }, open: {} };
  try { ORG.filter = localStorage.getItem(FKEY) || 'all'; } catch (e) { /* all */ }
  function E(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function cmp(a, b) { return typeof _dnaNaturalCmp === 'function' ? _dnaNaturalCmp(String(a), String(b)) : String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' }); }
  function say(m, bad) { if (typeof toast === 'function') toast(m, !!bad); }
  function errText(e) { var m = (e && e.message) ? e.message : String(e); try { var j = JSON.parse(m); if (j && j.detail) return typeof j.detail === 'string' ? j.detail : JSON.stringify(j.detail); } catch (x) { /* plain */ } return m; }
  function today() { return typeof todayLocal === 'function' ? todayLocal() : new Date().toISOString().slice(0, 10); }
  function scopeOf(p) { var s = p && p.scope; return (s === 'general' || s === 'project' || s === 'oneoff') ? s : ''; }
  function tagsOf(p) { try { return JSON.parse(p.tags || '[]') || []; } catch (e) { return []; } }
  function dayLabel(iso) { if (!iso) return ''; var d = new Date(iso + 'T00:00:00'); if (isNaN(d.getTime())) return iso; var o = { day: 'numeric', month: 'short' }; if (d.getFullYear() !== new Date().getFullYear()) o.year = 'numeric'; return d.toLocaleDateString('en-GB', o); }
  function newest(a, b) { return (b.day || '').localeCompare(a.day || '') || (b.created || '').localeCompare(a.created || ''); }
  function blob(p, byId) { var par = byId[p.parent_id]; return [p.title, tagsOf(p).join(' '), p.project, p.day, dayLabel(p.day), scopeOf(p) === 'oneoff' ? 'one-off oneoff' : scopeOf(p), par ? par.title : ''].join(' ').toLowerCase(); }

  /* ---- the grouping every list (library, run picker, plan picker) uses ---- */
  function model(list) {
    var byId = {}, m = { general: [], unsorted: [], projects: {}, oneoffs: [], kids: {}, orphans: [], byId: byId };
    list.forEach(function (p) { byId[p.id] = p; });
    list.forEach(function (p) {
      var s = scopeOf(p);
      if (s === 'general') m.general.push(p);
      else if (s === 'project') (m.projects[p.project || '(no project)'] = m.projects[p.project || '(no project)'] || []).push(p);
      else if (s === 'oneoff') { m.oneoffs.push(p); var par = byId[p.parent_id]; if (par && scopeOf(par) !== 'oneoff') (m.kids[par.id] = m.kids[par.id] || []).push(p); else m.orphans.push(p); }
      else m.unsorted.push(p);
    });
    var byTitle = function (a, b) { return cmp(a.title, b.title); };
    m.general.sort(byTitle); m.unsorted.sort(byTitle); Object.keys(m.projects).forEach(function (k) { m.projects[k].sort(byTitle); });
    m.oneoffs.sort(newest); m.orphans.sort(newest); Object.keys(m.kids).forEach(function (k) { m.kids[k].sort(newest); });
    var pn = {}; Object.keys(m.projects).forEach(function (k) { pn[k] = 1; }); m.oneoffs.forEach(function (p) { if (p.project) pn[p.project] = 1; }); (window._protoGroupsExtra || []).forEach(function (k) { pn[k] = 1; });
    m.projectNames = Object.keys(pn).sort(cmp);
    return m;
  }
  function sections(list, scope, q) {                              // flat, ordered sections: the library's filtered views and both pickers
    var m = model(list), out = [], s = scope || 'all';
    var ok = function (p) { return !q || blob(p, m.byId).indexOf(q) >= 0; };
    var add = function (key, title, arr) { arr = arr.filter(ok); if (arr.length) out.push({ key: key, title: title, items: arr }); };
    if (s.indexOf('project:') === 0) {
      var k = s.slice(8); add('p:' + k, 'Project: ' + k, m.projects[k] || []); add('o:' + k, 'One-off write-ups \u00b7 ' + k, m.oneoffs.filter(function (p) { return p.project === k; })); return out;
    }
    if (s === 'all' || s === 'general') add('general', 'General', m.general);
    if (s === 'all') Object.keys(m.projects).sort(cmp).forEach(function (k) { add('p:' + k, 'Project: ' + k, m.projects[k]); });
    if (s === 'all' || s === 'unsorted') add('unsorted', 'Unsorted', m.unsorted);
    if (s === 'all' || s === 'oneoff') add('oneoff', 'One-off write-ups (newest first)', m.oneoffs);
    return out;
  }
  window._protoOrg = { model: model, sections: sections, scopeOf: scopeOf, dayLabel: dayLabel, blob: blob, scopeOptions: function (list) {
    var m = model(list), o = [['all', 'All protocols'], ['general', 'General']]; m.projectNames.forEach(function (k) { o.push(['project:' + k, 'Project: ' + k]); }); o.push(['oneoff', 'One-off write-ups']); if (m.unsorted.length) o.push(['unsorted', 'Unsorted']); return o; } };

  /* ---- the library list ---- */
  function badge(p, hideScope) {
    var s = scopeOf(p), h = '';
    if (s === 'general' && !hideScope) h += '<span class="po-b po-gen">General</span>';
    if (s === 'project' && !hideScope) h += '<span class="po-b po-proj">' + E(p.project) + '</span>';
    if (s === 'oneoff') { h += '<span class="po-b po-one">One-off' + (p.day ? ' \u00b7 ' + E(dayLabel(p.day)) : '') + '</span>'; if (p.project && !hideScope) h += '<span class="po-b po-proj">' + E(p.project) + '</span>'; }
    return h;
  }
  function card(p, byId, hideScope) {
    var h = _compactCard(p), par = byId[p.parent_id], based = (scopeOf(p) === 'oneoff' && par) ? '<div class="po-based">based on ' + E(par.title) + '</div>' : '';
    return h.replace(/<\/div><\/div>$/, badge(p, hideScope) + '</div>' + based + '</div>');
  }
  function groupHead(key, title, n, collapsible) {
    var closed = collapsible && ORG.collapsed[key];
    return '<div class="po-gh' + (collapsible ? ' po-gh-c' : '') + '"' + (collapsible ? ' data-k="' + E(key) + '" onclick="_poToggleGroup(this.getAttribute(\'data-k\'))"' : '') + '><span>' + (collapsible ? (closed ? '\u25B8 ' : '\u25BE ') : '') + E(title) + '</span><span class="po-n">' + n + '</span></div>';
  }
  function itemWithKids(p, m, forceOpen) {
    var kids = m.kids[p.id] || [], h = '<div class="po-item">' + card(p, m.byId, true);
    if (kids.length) {
      var open = forceOpen || ORG.open[p.id] || kids.some(function (k) { return typeof _activePanel !== 'undefined' && _activePanel === k.id; });
      h += '<div class="po-kidsbar" onclick="_poToggleKids(' + p.id + ')">' + (open ? '\u25BE ' : '\u25B8 ') + kids.length + ' one-off write-up' + (kids.length === 1 ? '' : 's') + '</div>';
      if (open) h += '<div class="po-kids">' + kids.map(function (k) { return card(k, m.byId, true); }).join('') + '</div>';
    }
    return h + '</div>';
  }
  function listHtml(list, q) {
    var f = ORG.filter;
    if (q || f !== 'all') {                                        // filtered or searched: everything that matches is shown, flat (nothing tucked)
      var secs = sections(list, f, q), by = model(list).byId;
      if (!secs.length) return '<div class="po-empty">' + (q ? 'No protocol matches \u201c' + E(q) + '\u201d here.' : 'Nothing in this view yet.') + '</div>';
      return secs.map(function (sc) { return groupHead(sc.key, sc.title, sc.items.length, false) + sc.items.map(function (p) { return card(p, by, sc.key !== 'oneoff'); }).join(''); }).join('');
    }
    var m = model(list), h = '';
    if (m.general.length) h += groupHead('general', 'General', m.general.length, true) + (ORG.collapsed.general ? '' : m.general.map(function (p) { return itemWithKids(p, m); }).join(''));
    Object.keys(m.projects).sort(cmp).forEach(function (k) { var key = 'p:' + k; h += groupHead(key, 'Project: ' + k, m.projects[k].length, true) + (ORG.collapsed[key] ? '' : m.projects[k].map(function (p) { return itemWithKids(p, m); }).join('')); });
    if (m.unsorted.length) h += groupHead('unsorted', 'Unsorted', m.unsorted.length, true) + (ORG.collapsed.unsorted ? '' : m.unsorted.map(function (p) { return itemWithKids(p, m); }).join(''));
    if (m.orphans.length) h += groupHead('orph', 'One-off (not based on another protocol)', m.orphans.length, true) + (ORG.collapsed.orph ? '' : m.orphans.map(function (p) { return card(p, m.byId, false); }).join(''));
    return h || '<div class="po-empty">No protocols yet</div>';
  }
  function chips(list) {
    var m = model(list), f = ORG.filter, c = function (key, label, n) { return '<button type="button" class="po-chip' + (f === key ? ' on' : '') + '" data-k="' + E(key) + '" onclick="_poFilter(this.getAttribute(\'data-k\'))">' + E(label) + ' <span class="po-n">' + n + '</span></button>'; };
    var h = c('all', 'All', list.length) + c('general', 'General', m.general.length);
    m.projectNames.forEach(function (k) { h += c('project:' + k, k, (m.projects[k] || []).length + m.oneoffs.filter(function (p) { return p.project === k; }).length); });
    h += c('oneoff', 'One-off', m.oneoffs.length);
    if (m.unsorted.length || f === 'unsorted') h += c('unsorted', 'Unsorted', m.unsorted.length);
    return h;
  }
  function paint() {
    var list = document.getElementById('proto-list'), fb = document.getElementById('po-filter'); if (!list || !fb) return;
    var all = S.protocols || [], m = model(all);
    if (ORG.filter.indexOf('project:') === 0 && m.projectNames.indexOf(ORG.filter.slice(8)) < 0) ORG.filter = 'all';      // that project has nothing left
    var q = ((_qEl() && _qEl().value) || '').trim().toLowerCase();
    fb.innerHTML = chips(all); list.innerHTML = listHtml(all, q);
  }
  function enhance() {
    var bar = document.querySelector('.proto-search-bar'); if (!bar) return;
    var fb = document.getElementById('po-filter');
    if (!fb) { fb = document.createElement('div'); fb.id = 'po-filter'; fb.className = 'po-chips'; bar.parentNode.insertBefore(fb, bar.nextSibling); }
    var tg = document.getElementById('proto-add-toggle');
    if (tg && !document.getElementById('po-quick-btn')) { var b = document.createElement('button'); b.id = 'po-quick-btn'; b.className = 'btn'; b.style.marginLeft = '6px'; b.textContent = '+ Quick one-off'; b.title = 'A brand-new protocol for a specific day (for example a first, quick-and-dirty try)'; b.onclick = window._poQuick; tg.parentNode.appendChild(b); }
    paint();
  }
  var oRender = renderProtocols;
  registerView('protocols', async function (el) { var r = await oRender.apply(this, arguments); try { enhance(); } catch (e) { if (window.console) console.warn('protocol-organise:', e && e.message ? e.message : e); } return r; });
  protoFilter = function () { paint(); };
  window._poFilter = function (k) { ORG.filter = k; try { localStorage.setItem(FKEY, k); } catch (e) { /* this visit only */ } paint(); };
  window._poToggleGroup = function (k) { ORG.collapsed[k] = !ORG.collapsed[k]; paint(); };
  window._poToggleKids = function (id) { ORG.open[id] = !ORG.open[id]; paint(); };

  /* ---- the Organise box on a protocol ---- */
  var SC = [['', 'Unsorted (decide later)'], ['general', 'General'], ['project', 'Project-specific'], ['oneoff', 'One-off (a specific day)']];
  function organiseBox(p) {
    var s = scopeOf(p), by = {}; (S.protocols || []).forEach(function (x) { by[x.id] = x; }); var par = by[p.parent_id];
    var sum = (s === '' ? '<span class="po-b">Unsorted</span>' : badge(p, false) || '<span class="po-b">' + E(s) + '</span>') + (par ? ' <span class="po-dim">based on ' + E(par.title) + '</span>' : '');
    var id = p.id, opts = SC.map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === s ? ' selected' : '') + '>' + E(o[1]) + '</option>'; }).join('');
    return '<details class="po-box" id="po-box-' + id + '"><summary>Organise <span class="po-sum">' + sum + '</span></summary><div class="po-body">' +
      '<div class="po-row"><label>Type</label><select id="po-scope-' + id + '" onchange="_poScopeChanged(' + id + ')">' + opts + '</select>' +
      '<span id="po-pw-' + id + '"><label>Project</label><input id="po-proj-' + id + '" list="global-projects" value="' + E(p.project || '') + '" placeholder="project" spellcheck="false"></span>' +
      '<span id="po-dw-' + id + '"><label>Day</label><input type="date" id="po-day-' + id + '" value="' + E(p.day || '') + '"></span></div>' +
      '<div class="po-row"><label>Tags</label>' + _tagInputHTML('po-' + id, tagsOf(p)) + '</div>' +
      '<div class="po-row"><button class="btn primary" onclick="_poSave(' + id + ')">Save</button><button class="btn" onclick="_poWriteUp(' + id + ')" title="Make a copy of this protocol for a specific day: a one-off you can edit and run without touching this one">&#9998; Write up for a day\u2026</button></div></div></details>';
  }
  var oPanel = _panelBody;
  _panelBody = function (p) {
    var h = oPanel.apply(this, arguments);
    try {
      var i = h.indexOf('protoDelete(' + p.id + ')'), j = i < 0 ? -1 : h.indexOf('</div></div>', i), box = organiseBox(p);
      if (j >= 0) { j += '</div></div>'.length; setTimeout(function () { _poScopeChanged(p.id); }, 0); return h.slice(0, j) + box + h.slice(j); }
      var k = h.indexOf('<ol class="steps-list">'); if (k >= 0) { setTimeout(function () { _poScopeChanged(p.id); }, 0); return h.slice(0, k) + box + h.slice(k); }
    } catch (e) { if (window.console) console.warn('protocol-organise:', e && e.message ? e.message : e); }
    return h;
  };
  window._poScopeChanged = function (id) {
    var s = document.getElementById('po-scope-' + id); if (!s) return;
    var pw = document.getElementById('po-pw-' + id), dw = document.getElementById('po-dw-' + id), d = document.getElementById('po-day-' + id);
    if (pw) pw.style.display = (s.value === 'project' || s.value === 'oneoff') ? '' : 'none';
    if (dw) dw.style.display = s.value === 'oneoff' ? '' : 'none';
    if (s.value === 'oneoff' && d && !d.value) d.value = today();
  };
  window._poSave = async function (id) {
    var s = document.getElementById('po-scope-' + id).value, proj = (document.getElementById('po-proj-' + id).value || '').trim(), day = document.getElementById('po-day-' + id).value || '';
    if (s === 'project' && !proj) { say('Choose a project for a project-specific protocol', true); return; }
    try {
      await api('PUT', '/api/protocols/' + id + '/organise', { scope: s, project: proj, day: s === 'oneoff' ? day : '', keep_parent: true });
      await api('PUT', '/api/protocols/' + id, { tags: _getTags('po-' + id) });
      await loadView(); say('Saved');
    } catch (e) { say('Could not save: ' + errText(e), true); }
  };

  /* ---- Write up for a day ---- */
  window._poWriteUp = function (id) {
    var p = (S.protocols || []).filter(function (x) { return x.id === id; })[0]; if (!p) return;
    var old = document.getElementById('po-wu'); if (old) old.remove();
    var d = today(), div = document.createElement('div'); div.className = 'prv-overlay'; div.id = 'po-wu';
    div.innerHTML = '<div class="prv-modal" style="max-width:460px"><div class="prv-header"><h3>&#9998; Write up for a day</h3><div style="display:flex;gap:6px"><button class="btn primary" onclick="_poWriteUpGo(' + id + ')">Create</button><button class="btn" onclick="document.getElementById(\'po-wu\').remove()">Cancel</button></div></div>' +
      '<div class="prv-body"><div style="font-size:12px;color:#8a7f72;margin-bottom:10px">A copy of <b>' + E(p.title) + '</b> (steps, tables, metadata form and checks) as a one-off for the day. Edit it freely; this protocol is not touched.</div>' +
      '<div class="po-row" style="flex-direction:column;align-items:stretch;gap:4px"><label>Name</label><input id="po-wu-title" value="' + E(p.title + ' \u2014 ' + dayLabel(d)) + '" spellcheck="false">' +
      '<label>Day</label><input type="date" id="po-wu-day" value="' + d + '" oninput="_poWuName(' + id + ')"><label>Project <span class="po-dim">(optional)</span></label><input id="po-wu-proj" list="global-projects" value="' + E(p.project || '') + '" spellcheck="false"></div></div></div>';
    document.body.appendChild(div); setTimeout(function () { var t = document.getElementById('po-wu-title'); if (t) { t.focus(); t.select(); } }, 0);
  };
  window._poWuName = function (id) {                                // keep the suggested name in step with the day unless it was typed over
    var p = (S.protocols || []).filter(function (x) { return x.id === id; })[0], t = document.getElementById('po-wu-title'), d = document.getElementById('po-wu-day'); if (!p || !t || !d || !d.value) return;
    if (/\u2014 [^\u2014]*$/.test(t.value) && t.value.indexOf(p.title) === 0) t.value = p.title + ' \u2014 ' + dayLabel(d.value);
  };
  window._poWriteUpGo = async function (id) {
    var t = (document.getElementById('po-wu-title').value || '').trim(), day = document.getElementById('po-wu-day').value || today(), proj = (document.getElementById('po-wu-proj').value || '').trim();
    try {
      var r = await api('POST', '/api/protocols/' + id + '/write-up', { title: t, day: day, project: proj });
      var w = document.getElementById('po-wu'); if (w) w.remove();
      if (r.parent_id) ORG.open[r.parent_id] = true; await loadView(); if (typeof protoOpenPanel === 'function') protoOpenPanel(r.id); say('Written up as a one-off: ' + r.title);
    } catch (e) { say('Could not write it up: ' + errText(e), true); }
  };

  /* ---- adding a protocol: where does it belong? ---- */
  var oBuild = _buildImportUI;
  _buildImportUI = function () {
    var h = oBuild.apply(this, arguments);
    return h + '<div class="po-add" id="po-add"><span class="po-h">Where does it belong?</span><select id="po-add-scope" onchange="_poAddScope()">' + SC.map(function (o) { return '<option value="' + o[0] + '">' + E(o[1]) + '</option>'; }).join('') +
      '</select><input id="po-add-project" list="global-projects" placeholder="project" spellcheck="false" style="display:none"><input type="date" id="po-add-day" style="display:none"></div>';
  };
  window._poAddScope = function () {
    var s = document.getElementById('po-add-scope').value, p = document.getElementById('po-add-project'), d = document.getElementById('po-add-day');
    p.style.display = (s === 'project' || s === 'oneoff') ? '' : 'none'; d.style.display = s === 'oneoff' ? '' : 'none'; if (s === 'oneoff' && !d.value) d.value = today();
  };
  window._poQuick = function () {
    var box = document.getElementById('proto-import-box'); if (box && box.style.display === 'none' && typeof protoToggleImport === 'function') protoToggleImport();
    var s = document.getElementById('po-add-scope'); if (s) { s.value = 'oneoff'; _poAddScope(); }
    if (typeof protoTab === 'function') { var b = document.querySelectorAll('.proto-import-tabs .proto-tab')[1]; if (b) protoTab('manual', b); }
    setTimeout(function () { var t = document.getElementById('proto-title-manual'); if (t) t.focus(); }, 0);
  };
  var oApi = api;
  api = async function (method, path, body) {
    var create = method === 'POST' && (path === '/api/protocols/from-manual' || path === '/api/protocols/from-claude'), sc = '', proj = '', day = '';
    if (create) {
      var se = document.getElementById('po-add-scope'); sc = se ? se.value : ''; proj = ((document.getElementById('po-add-project') || {}).value || '').trim(); day = (document.getElementById('po-add-day') || {}).value || '';
      if (sc === 'project' && !proj) throw new Error('Choose a project for a project-specific protocol');          // before anything is created
    }
    var r = await oApi.apply(this, arguments);
    if (create && sc && r && r.id) {
      try { await oApi('PUT', '/api/protocols/' + r.id + '/organise', { scope: sc, project: proj, day: sc === 'oneoff' ? (day || today()) : '', keep_parent: false }); }
      catch (e) { say('Saved, but it could not be filed: ' + errText(e), true); }
    }
    return r;
  };

  (function css() {
    if (document.getElementById('po-css')) return; var st = document.createElement('style'); st.id = 'po-css';
    st.textContent = '.po-chips{display:flex;flex-wrap:wrap;gap:4px;padding:6px 8px 4px}.po-chip{border:1px solid #d5cec0;background:#fff;color:#4a4139;border-radius:12px;padding:2px 9px;font:inherit;font-size:11.5px;cursor:pointer}.po-chip.on{background:#5b7a5e;border-color:#5b7a5e;color:#fff}.po-chip .po-n{opacity:.7;margin-left:2px}' +
      '.po-gh{display:flex;justify-content:space-between;align-items:center;padding:6px 10px 3px;margin-top:6px;font-size:10.5px;letter-spacing:.09em;text-transform:uppercase;color:#8a7f72;font-weight:700}.po-gh-c{cursor:pointer;user-select:none}.po-gh .po-n{font-weight:400;opacity:.8}' +
      '.po-b{display:inline-block;font-size:10px;padding:0 6px;border-radius:8px;background:#ece7dd;color:#6f655a;margin-left:2px}.po-gen{background:#e3ecde;color:#3a5a3d}.po-proj{background:#dde8f2;color:#2e5b86}.po-one{background:#f1e6f6;color:#7a3a96}' +
      '.po-based{font-size:10.5px;color:#8a7f72;padding:0 10px 4px}.po-item{margin-bottom:1px}.po-kidsbar{font-size:11px;color:#7a3a96;padding:2px 10px 3px 18px;cursor:pointer;user-select:none}.po-kids{margin-left:12px;border-left:2px solid #e3d3ec}.po-empty{padding:14px;color:#8a7f72;font-size:13px;text-align:center}' +
      '.po-box{margin:8px 0 10px;border:1px solid #e2ddd6;border-radius:6px;background:#faf8f4}.po-box>summary{cursor:pointer;padding:6px 10px;font-size:12px;font-weight:600;color:#6f655a}.po-sum{font-weight:400;margin-left:6px}.po-dim{color:#8a7f72;font-weight:400}.po-body{padding:4px 10px 10px}' +
      '.po-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:6px 0}.po-row label{font-size:10.5px;letter-spacing:.08em;text-transform:uppercase;color:#8a7f72;font-weight:600}.po-row select,.po-row input{padding:4px 6px;border:1px solid #d5cec0;border-radius:4px;font:inherit;font-size:12.5px;background:#fff}' +
      '.po-add{display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin:10px 0 2px;padding-top:8px;border-top:1px dashed #d5cec0}.po-add .po-h{font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:#8a7f72;font-weight:600}.po-add select,.po-add input{padding:4px 6px;border:1px solid #d5cec0;border-radius:4px;font:inherit;font-size:12.5px;background:#fff}' +
      '@media (max-width:640px){.po-chip{padding:5px 11px;font-size:12.5px;min-height:32px}.po-row select,.po-row input,.po-add select,.po-add input{min-height:36px;font-size:16px}}';
    document.head.appendChild(st);
  })();
})();
/* END (protocol-organise) */

/* BEGIN (protocol-groups) */
(function () {
  var need = ['_msRenderField', '_msAddField', '_msLoadPresets', '_msRefresh', '_msSlug'], missing = need.filter(function (n) { return typeof window[n] !== 'function'; });
  if (missing.length || typeof _editState === 'undefined' || typeof api !== 'function') { if (window.console) console.warn('protocol-groups: not installed, missing ' + (missing.join(', ') || '_editState / api')); return; }
  /* Repeating groups of fields (protocol-groups). A metadata field of type "group" is like a Table, but each repeat is a small FORM instead of a row, so a repeat can hold a DNA manager choice, a temperature, a
     number, some text: {id, label, type:"group", item_label:"Reaction", fields:[{id,label,type:"text"|"number"|"dna", default?, dna_types?}]}. A run (or a plan) holds one entry per repeat:
     metadata[group.id] = [{<sub-field id>: value, __dna: {<sub-field id>: {type,id,name,seq,length}}, __tm: {...}}, ...]  (the DNA manager choice is kept as its name too, so every log and view reads it like any field).
     This block is the shared implementation: window._grp has the row model, the DNA manager lists, the per-repeat Tm hint (POST /api/protocol-dna/tm, read-only) and the HTML for a run's side panel, the Planning form
     and the written log. The run panel (scratch.js) and the Planning form (wf_plan.js) plug in with small adapters (G.ctx.run / G.ctx.plan). The protocol editor part (below) adds a "+ Group" button and the sub-field editor. */
  var DNA = ['primer', 'plasmid', 'gblock', 'part', 'kitpart'];
  var NAME = { primer: 'Primers', plasmid: 'Plasmids', gblock: 'gBlocks', part: 'Parts', kitpart: 'Kit parts' };
  var ONE = { primer: 'primer', plasmid: 'plasmid', gblock: 'gBlock', part: 'part', kitpart: 'kit part' };
  var SRC = { primer: '/api/primers', plasmid: '/api/plasmids', gblock: '/api/gblocks', part: '/api/parts', kitpart: '/api/kit-parts' };
  var TABLE = { primer: 'primers', plasmid: 'plasmids', gblock: 'gblocks', part: 'parts', kitpart: 'kit_parts' };
  var TTL = 120000, FILTER_OVER = 25;
  function E(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function fmt(n) { return Number(n).toLocaleString(); }
  function nat(a, b) { return typeof _dnaNaturalCmp === 'function' ? _dnaNaturalCmp(String(a), String(b)) : (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0); }
  var G = window._grp = { ctx: {} };

  /* ---- the row model ---- */
  function subsOf(f) { return (f && Array.isArray(f.fields) ? f.fields : []).filter(function (s) { return s && s.id && (s.type === 'text' || s.type === 'number' || s.type === 'dna'); }); }
  function typesOf(sf) { var t = Array.isArray(sf.dna_types) ? sf.dna_types.filter(function (x) { return DNA.indexOf(x) >= 0; }) : []; return t.length ? t : DNA.slice(); }
  function itemLabel(f) { return (f && f.item_label && String(f.item_label).trim()) || 'Item'; }
  function blank(f) { var r = {}; subsOf(f).forEach(function (sf) { r[sf.id] = (sf.type !== 'dna' && sf.default !== undefined && sf.default !== null && sf.default !== '') ? sf.default : ''; }); return r; }
  function rowEmpty(f, row) { return !subsOf(f).some(function (sf) { var v = row[sf.id]; return v !== undefined && v !== null && String(v).trim() !== ''; }); }
  G.subsOf = subsOf; G.blank = blank; G.itemLabel = itemLabel; G.rowEmpty = rowEmpty;
  G.seed = function (f) { return [blank(f)]; };
  function rowsOf(kind, f) { var c = G.ctx[kind], rows = c ? c.get(f.id) : null; if (!Array.isArray(rows) || !rows.length) { rows = [blank(f)]; if (c) c.put(f.id, rows); } return rows; }
  function dnaOf(row) { if (!row.__dna) row.__dna = {}; return row.__dna; }

  /* ---- the DNA manager lists, fetched when a field needs them and refreshed when older than two minutes ---- */
  var CACHE = {}, STAMP = {}, BUSY = {}, FAILED = {};
  function sig(list) { return (list || []).map(function (x) { return x.id + ':' + x.name; }).join('|'); }
  function ensure(types) {
    types.forEach(function (t) {
      if (BUSY[t] || (CACHE[t] && Date.now() - (STAMP[t] || 0) < TTL)) return;
      BUSY[t] = 1;
      api('GET', SRC[t]).then(function (r) {
        var list = ((r && r.items) || []).map(function (x) { x.type = t; return x; }).sort(function (a, b) { return nat(a.name || '', b.name || '') || (a.id - b.id); });
        var changed = !CACHE[t] || sig(CACHE[t]) !== sig(list); CACHE[t] = list; STAMP[t] = Date.now(); delete BUSY[t]; delete FAILED[t]; if (changed) refreshDna();
      }, function () { delete BUSY[t]; FAILED[t] = 1; STAMP[t] = Date.now(); if (!CACHE[t]) CACHE[t] = []; refreshDna(); });
    });
  }
  function itemsFor(types) { var out = []; types.forEach(function (t) { (CACHE[t] || []).forEach(function (x) { out.push(x); }); }); return out; }
  function keyOf(x) { return x.type + ':' + x.id; }
  function findByKey(types, key) { var hit = null; itemsFor(types).forEach(function (x) { if (!hit && keyOf(x) === key) hit = x; }); return hit; }
  function entryOf(it) { return { type: it.type, id: it.id, name: it.name, seq: it.type === 'primer' ? String(it.sequence || '') : '', length: it.sequence ? String(it.sequence).length : (it.length || null) }; }
  function selectedKey(row, sf, types) {
    var v = row[sf.id], name = v == null ? '' : String(v).trim(), e = row.__dna && row.__dna[sf.id];
    if (e && findByKey(types, e.type + ':' + e.id)) return e.type + ':' + e.id;
    if (name) { var hit = null; itemsFor(types).forEach(function (x) { if (!hit && String(x.name).toLowerCase() === name.toLowerCase()) hit = x; }); if (hit) return keyOf(hit); }
    return '';
  }
  function optionsHtml(types, selKey, orphan, q) {
    var items = itemsFor(types), lq = String(q || '').toLowerCase().trim(), grouped = types.length > 1, h = '<option value="">Choose from the DNA manager\u2026</option>';
    if (orphan) h += '<option value="__keep" selected>' + E(orphan) + ' (not in the DNA manager)</option>';
    types.forEach(function (t) {
      var rows = items.filter(function (x) { return x.type === t && (!lq || String(x.name).toLowerCase().indexOf(lq) >= 0 || keyOf(x) === selKey); }); if (!rows.length) return;
      var o = rows.map(function (x) { return '<option value="' + E(keyOf(x)) + '"' + (keyOf(x) === selKey ? ' selected' : '') + '>' + E(x.name) + '</option>'; }).join('');
      h += grouped ? '<optgroup label="' + E(NAME[t]) + '">' + o + '</optgroup>' : o;
    });
    return h;
  }
  function statusHtml(types, selKey, orphan) {
    var it = selKey ? findByKey(types, selKey) : null, loading = types.some(function (t) { return BUSY[t] && !CACHE[t]; });
    if (it) { var bits = ['<b>' + E(it.name) + '</b>', E(ONE[it.type])], n = it.sequence ? String(it.sequence).length : it.length; if (n) bits.push(fmt(n) + (it.type === 'primer' ? ' nt' : ' bp')); if (it.project) bits.push(E(it.project)); return bits.join(' \u00b7 '); }
    if (loading) return '<span class="grp-dim">Loading your DNA manager\u2026</span>';
    if (types.some(function (t) { return FAILED[t]; }) && !itemsFor(types).length) return '<span style="color:#a85a0c">Could not load the DNA manager just now.</span>';
    if (orphan) return '<span class="grp-dim">That name is not in your DNA manager any more (the name is kept).</span>';
    if (!itemsFor(types).length) return '<span class="grp-dim">Your DNA manager has no ' + types.map(function (t) { return NAME[t].toLowerCase(); }).join(' or ') + ' yet.</span>';
    return '';
  }

  /* ---- the Tm hint of a repeat that has a primer (the same engine as the Tm calculator, read-only) ---- */
  function primerSubs(f) { return subsOf(f).filter(function (sf) { return sf.type === 'dna' && typesOf(sf).indexOf('primer') >= 0; }); }
  function slots(f) {
    var fwd = null, rev = null, rest = [];
    primerSubs(f).forEach(function (sf) { var t = ((sf.id || '') + ' ' + (sf.label || '')).toLowerCase(); if (!rev && /\brev\b|_rev|reverse/.test(t) && !/fwd|forward/.test(t)) rev = sf; else if (!fwd && /fwd|forward/.test(t)) fwd = sf; else rest.push(sf); });
    rest.forEach(function (sf) { if (!fwd) fwd = sf; else if (!rev) rev = sf; });
    return { fwd: fwd, rev: rev };
  }
  function annealSub(f) { return subsOf(f).filter(function (sf) { return sf.type === 'number' && /anneal|\bta\b|_ta\b/.test(((sf.id || '') + ' ' + (sf.label || '')).toLowerCase()); })[0] || null; }
  function seqOf(row, sf) { var d = sf && row.__dna && row.__dna[sf.id]; return d && d.seq ? d.seq : ''; }
  function polyOf(kind) { var c = G.ctx[kind]; try { return (c && c.poly && c.poly()) || ''; } catch (e) { return ''; } }
  function tmKey(kind, f, row) { var s = slots(f); return JSON.stringify([seqOf(row, s.fwd), seqOf(row, s.rev), polyOf(kind)]); }
  var TMC = {}, TMBUSY = {};
  function tmHtml(kind, f, row, idx) {
    var s = slots(f), fs = seqOf(row, s.fwd), rs = seqOf(row, s.rev); if (!fs && !rs) return '';
    var r = TMC[tmKey(kind, f, row)]; if (!r) return '<span class="grp-dim">working out Tm\u2026</span>';
    if (r.error) return '<span style="color:#c0392b">' + E(r.error) + '</span>';
    var bits = []; if (r.fwd && r.fwd.tm != null) bits.push('fwd <b>' + r.fwd.tm + '</b> \u00b0C'); if (r.rev && r.rev.tm != null) bits.push('rev <b>' + r.rev.tm + '</b> \u00b0C');
    var h = 'Tm ' + bits.join(' \u00b7 ') + (r.polymerase && r.polymerase.name ? ' <span class="grp-dim">(' + E(r.polymerase.name) + ')</span>' : '');
    if (r.ta != null) {
      h += ' \u00b7 suggested annealing <b>' + r.ta + ' \u00b0C</b>'; var a = annealSub(f);
      if (a && Number(row[a.id]) !== Number(r.ta)) h += ' <button type="button" class="grp-lnk" data-k="' + kind + '" data-g="' + E(f.id) + '" data-i="' + idx + '" onclick="_grpAct(this,\'tmuse\')">Use as ' + E(a.label || a.id) + '</button>';
    }
    (r.warnings || []).forEach(function (w) { h += '<div style="color:#8a6d3b">\u26a0\ufe0f ' + E(w) + '</div>'; });
    return h;
  }
  function storeTm(kind, f, row, r) {
    if (!r || r.error) { if (row.__tm) { delete row.__tm; return true; } return false; }
    var tm = { poly: r.polymerase && r.polymerase.name, fwd: r.fwd && r.fwd.tm, rev: r.rev && r.rev.tm, ta: r.ta };
    if (JSON.stringify(tm) !== JSON.stringify(row.__tm || null)) { row.__tm = tm; return true; } return false;
  }
  function paintTm(kind, gid, idx) {
    var c = G.ctx[kind], f = c && c.field(gid), rows = c && c.get(gid), row = rows && rows[idx]; if (!f || !row) return;
    Array.prototype.forEach.call(document.querySelectorAll('.grp-tm'), function (el) { var d = el.dataset; if (d.k === kind && d.g === gid && +d.i === idx) el.innerHTML = tmHtml(kind, f, row, idx); });
  }
  function ensureTm(kind, gid, idx) {
    var c = G.ctx[kind], f = c && c.field(gid), rows = c && c.get(gid), row = rows && rows[idx]; if (!f || !row) return;
    var s = slots(f), fs = seqOf(row, s.fwd), rs = seqOf(row, s.rev); if (!fs && !rs) { if (row.__tm) { delete row.__tm; c.changed(); } paintTm(kind, gid, idx); return; }
    var key = tmKey(kind, f, row); if (TMC[key]) { if (storeTm(kind, f, row, TMC[key])) c.changed(); paintTm(kind, gid, idx); return; } if (TMBUSY[key]) return; TMBUSY[key] = 1;
    api('POST', '/api/protocol-dna/tm', { fwd: fs, rev: rs, polymerase: polyOf(kind) }).then(function (r) { TMC[key] = r; delete TMBUSY[key]; var rr = c.get(gid); if (rr && rr[idx] === row) { if (storeTm(kind, f, row, r)) c.changed(); paintTm(kind, gid, idx); } },
      function (e) { TMC[key] = { error: 'Tm unavailable' }; delete TMBUSY[key]; paintTm(kind, gid, idx); });
  }

  /* ---- drawing a group ---- */
  function at(kind, f, idx, sf) { return 'data-k="' + kind + '" data-g="' + E(f.id) + '" data-i="' + idx + '"' + (sf ? ' data-s="' + E(sf.id) + '"' : ''); }
  function dnaField(kind, f, row, idx, sf) {
    var types = typesOf(sf); ensure(types);
    var v = row[sf.id], name = v == null ? '' : String(v).trim(), selKey = selectedKey(row, sf, types), orphan = (!selKey && name) ? name : '', many = itemsFor(types).length > FILTER_OVER, a = at(kind, f, idx, sf);
    return '<div class="grp-f grp-dna"><label>' + E(sf.label || sf.id) + '</label>' +
      (many ? '<input type="text" class="grp-flt" placeholder="Type to narrow the list\u2026" aria-label="Filter the list" ' + a + ' oninput="_grpFilter(this)">' : '') +
      '<select class="grp-dnasel" aria-label="' + E(sf.label || sf.id) + '" ' + a + ' onchange="_grpDna(this)">' + optionsHtml(types, selKey, orphan, '') + '</select>' +
      '<div class="grp-row2">' + (selKey ? '<button type="button" class="grp-lnk" ' + a + ' onclick="_grpOpen(this)" title="Open this entry in the DNA manager">\u2197 Open in DNA manager</button>' : '') + '<div class="grp-st" ' + a + '>' + statusHtml(types, selKey, orphan) + '</div></div></div>';
  }
  function simpleField(kind, f, row, idx, sf) {
    var v = row[sf.id], num = sf.type === 'number';
    return '<div class="grp-f' + (num ? ' grp-half' : '') + '"><label>' + E(sf.label || sf.id) + '</label><input type="' + (num ? 'number' : 'text') + '"' + (num ? ' step="any"' : '') + ' value="' + E(v == null ? '' : v) + '" ' + at(kind, f, idx, sf) + ' oninput="_grpSet(this)"></div>';
  }
  function card(kind, f, row, idx) {
    var a = at(kind, f, idx), h = '<div class="grp-card"><div class="grp-ch"><b>' + E(itemLabel(f)) + ' ' + (idx + 1) + '</b><span><button type="button" class="grp-ib" ' + a + ' onclick="_grpAct(this,\'dup\')" title="Duplicate (copies everything, then change what differs)" aria-label="Duplicate">\u29c9</button>' +
      '<button type="button" class="grp-ib grp-del" ' + a + ' onclick="_grpAct(this,\'del\')" title="Remove" aria-label="Remove">\u00d7</button></span></div><div class="grp-body">';
    subsOf(f).forEach(function (sf) { h += sf.type === 'dna' ? dnaField(kind, f, row, idx, sf) : simpleField(kind, f, row, idx, sf); });
    if (primerSubs(f).length) { h += '<div class="grp-tm" ' + a + '>' + tmHtml(kind, f, row, idx) + '</div>'; setTimeout(function () { ensureTm(kind, f.id, idx); }, 0); }
    return h + '</div></div>';
  }
  G.render = function (kind, f) {
    var rows = rowsOf(kind, f), a = 'data-k="' + kind + '" data-g="' + E(f.id) + '"';
    var h = '<div class="sp-meta-field grp" ' + a + '><label class="grp-title">' + E(f.label || f.id) + ' <span class="grp-dim">(' + rows.length + ')</span></label>';
    rows.forEach(function (row, i) { h += card(kind, f, row, i); });
    return h + '<button type="button" class="grp-add" ' + a + ' onclick="_grpAct(this,\'add\')">+ Add another ' + E(itemLabel(f).toLowerCase()) + '</button></div>';
  };
  function refreshDna() {
    Array.prototype.forEach.call(document.querySelectorAll('select.grp-dnasel'), function (sel) {
      var d = sel.dataset, c = G.ctx[d.k], f = c && c.field(d.g), rows = c && c.get(d.g), row = rows && rows[+d.i], sf = f && subsOf(f).filter(function (x) { return x.id === d.s; })[0]; if (!row || !sf) return;
      var types = typesOf(sf), selKey = selectedKey(row, sf, types), v = row[sf.id], name = v == null ? '' : String(v).trim(), orphan = (!selKey && name) ? name : '';
      sel.innerHTML = optionsHtml(types, selKey, orphan, '');
      Array.prototype.forEach.call(document.querySelectorAll('.grp-st'), function (st) { var e = st.dataset; if (e.k === d.k && e.g === d.g && e.i === d.i && e.s === d.s) st.innerHTML = statusHtml(types, selKey, orphan); });
    });
  }

  /* ---- actions (inline handlers pass the element; its data-* say which repeat) ---- */
  function who(el) { var d = el.dataset, c = G.ctx[d.k]; if (!c) return null; var f = c.field(d.g); if (!f) return null; var rows = rowsOf(d.k, f); return { d: d, c: c, f: f, rows: rows, i: +d.i, row: rows[+d.i], kind: d.k }; }
  window._grpAct = function (el, op) {
    var w = who(el); if (!w) return;
    if (op === 'add') w.rows.push(blank(w.f));
    else if (op === 'dup') { if (!w.row) return; w.rows.splice(w.i + 1, 0, JSON.parse(JSON.stringify(w.row))); }
    else if (op === 'del') { if (w.rows.length > 1) w.rows.splice(w.i, 1); else w.rows[0] = blank(w.f); }
    else if (op === 'tmuse') { var a = annealSub(w.f), r = w.row && TMC[tmKey(w.kind, w.f, w.row)]; if (!a || !r || r.ta == null) return; w.row[a.id] = r.ta; }
    else return;
    w.c.changed(); w.c.repaint();
  };
  window._grpSet = function (el) {
    var w = who(el); if (!w || !w.row) return; var s = el.dataset.s, v = el.value;
    w.row[s] = (el.type === 'number' && v !== '' && !isNaN(Number(v))) ? Number(v) : v; w.c.changed();
    var a = annealSub(w.f); if (a && a.id === s) paintTm(w.kind, w.d.g, w.i);                 // the "Use as" button depends on the current annealing value
  };
  window._grpDna = function (el) {
    var w = who(el); if (!w || !w.row) return; var s = el.dataset.s, key = el.value, sf = subsOf(w.f).filter(function (x) { return x.id === s; })[0]; if (!sf || key === '__keep') return;
    if (!key) { w.row[s] = ''; delete dnaOf(w.row)[s]; } else { var it = findByKey(typesOf(sf), key); if (!it) return; w.row[s] = it.name; dnaOf(w.row)[s] = entryOf(it); }
    w.c.changed(); w.c.repaint(); setTimeout(function () { ensureTm(w.kind, w.d.g, w.i); }, 0);
  };
  window._grpFilter = function (el) {
    var w = who(el); if (!w || !w.row) return; var s = el.dataset.s, sf = subsOf(w.f).filter(function (x) { return x.id === s; })[0], sel = el.parentNode.querySelector('select.grp-dnasel'); if (!sf || !sel) return;
    var types = typesOf(sf), selKey = selectedKey(w.row, sf, types), v = w.row[s], name = v == null ? '' : String(v).trim();
    sel.innerHTML = optionsHtml(types, selKey, (!selKey && name) ? name : '', el.value);
  };
  window._grpOpen = function (el) {
    var w = who(el); if (!w || !w.row) return; var s = el.dataset.s, sf = subsOf(w.f).filter(function (x) { return x.id === s; })[0]; if (!sf) return;
    var it = findByKey(typesOf(sf), selectedKey(w.row, sf, typesOf(sf))); if (!it) return;
    if (typeof navigateWith !== 'function') { if (typeof toast === 'function') toast('Cannot open the DNA manager from here', true); return; }
    navigateWith('import_data', { dnaTable: TABLE[it.type], dnaId: it.id, dnaName: it.name });
  };

  /* ---- what a group looks like in a written log (lines, not a table: gel annotation reads tables that have a Sample / Name column as gel wells) and in a plan ---- */
  G.logHtml = function (f, rows) {
    var subs = subsOf(f), shown = (rows || []).filter(function (r) { return r && !rowEmpty(f, r); }); if (!shown.length) return '';
    var h = '<div style="margin-top:6px"><strong style="font-size:12px;color:#6a5f52">' + E(f.label || f.id) + '</strong>';
    shown.forEach(function (row, i) {
      var bits = []; subs.forEach(function (sf) { var v = row[sf.id]; if (v === undefined || v === null || String(v).trim() === '') return; bits.push('<span style="margin-right:12px"><strong style="color:#6a5f52">' + E(sf.label || sf.id) + ':</strong> ' + E(v) + '</span>'); });
      var tm = row.__tm; if (tm && (tm.fwd != null || tm.rev != null)) bits.push('<span style="margin-right:12px;color:#8a7f72">Tm ' + [tm.fwd != null ? 'fwd ' + tm.fwd : '', tm.rev != null ? 'rev ' + tm.rev : ''].filter(Boolean).join(' \u00b7 ') + ' \u00b0C' + (tm.poly ? ' (' + E(tm.poly) + ')' : '') + '</span>');
      h += '<div style="font-size:12px;line-height:1.7;padding-left:10px"><span style="color:#8a7f72">' + E(itemLabel(f)) + ' ' + (i + 1) + '</span> \u2014 ' + bits.join('') + '</div>';
    });
    return h + '</div>';
  };
  G.planHtml = function (f, rows) {
    var subs = subsOf(f), shown = (rows || []).filter(function (r) { return r && !rowEmpty(f, r); }); if (!shown.length) return '';
    var h = '<div style="margin-top:6px"><div style="font-size:12px;color:#8a7f72;font-weight:600;margin-bottom:2px">' + E(f.label || f.id) + '</div><table class="wf-plan-tbl"><thead><tr><th>' + E(itemLabel(f)) + '</th>';
    subs.forEach(function (sf) { h += '<th>' + E(sf.label || sf.id) + '</th>'; }); h += '</tr></thead><tbody>';
    shown.forEach(function (row, i) { h += '<tr><td>' + (i + 1) + '</td>'; subs.forEach(function (sf) { var v = row[sf.id]; h += '<td>' + E(v === undefined || v === null ? '' : v) + '</td>'; }); h += '</tr>'; });
    return h + '</tbody></table></div>';
  };
  G.clean = function (rows) { return (rows || []).map(function (r) { var o = {}; Object.keys(r || {}).forEach(function (k) { o[k] = r[k]; }); return o; }); };

  (function css() {
    if (document.getElementById('grp-css')) return; var st = document.createElement('style'); st.id = 'grp-css';
    st.textContent = '.grp-title{display:block}.grp-dim{color:#8a7f72;font-weight:400}.grp-card{border:1px solid #d5cec0;border-left:3px solid #5b7aa0;border-radius:5px;background:#fff;margin:6px 0}.grp-ch{display:flex;justify-content:space-between;align-items:center;padding:4px 8px;background:#f3f0ea;border-bottom:1px solid #e8e2d8;font-size:12px;color:#4a4139}' +
      '.grp-ib{border:1px solid #d5cec0;background:#fff;border-radius:3px;font-size:12px;line-height:1;padding:2px 7px;margin-left:3px;cursor:pointer;color:#6a5f52}.grp-ib:hover{background:#f0ebe3}.grp-del{color:#c0392b}.grp-body{padding:6px 8px 8px;display:flex;flex-wrap:wrap;gap:6px}' +
      '.grp-f{flex:1 1 100%;min-width:0}.grp-f.grp-half{flex:1 1 46%}.grp-f label{display:block;font-size:11px;color:#8a7f72;margin-bottom:2px}.grp-f input,.grp-f select{width:100%;box-sizing:border-box;padding:4px 7px;border:1px solid #d5cec0;border-radius:4px;font-family:inherit;font-size:13px;background:#fff}.grp-f .grp-flt{margin-bottom:3px}' +
      '.grp-row2{display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin-top:3px}.grp-st{font-size:11px;color:#4a4139;line-height:1.5;flex:1 1 120px;min-width:0;overflow-wrap:anywhere}.grp-lnk{padding:2px 8px;font-size:11px;border:1px solid #8E44AD;color:#8E44AD;background:#fff;border-radius:4px;cursor:pointer;font-family:inherit}.grp-lnk:hover{background:#f6eefa}' +
      '.grp-tm{flex:1 1 100%;border-top:1px dashed #d5cec0;padding-top:5px;font-size:11px;color:#4a4139;line-height:1.6;min-height:0}.grp-tm:empty{display:none}.grp-add{margin-top:4px;padding:5px 10px;font:inherit;font-size:12px;border:1px dashed #5b7aa0;color:#3d5f86;background:#fff;border-radius:5px;cursor:pointer}.grp-add:hover{background:#eef3f8}' +
      '@media (max-width:640px){.grp-f input,.grp-f select{font-size:16px;min-height:36px}.grp-ib,.grp-add,.grp-lnk{min-height:34px}.grp-f.grp-half{flex:1 1 100%}}';
    document.head.appendChild(st);
  })();

  /* ================= the protocol editor: "+ Group" and its sub-fields ================= */
  var TYPES = [['primer', 'Primers'], ['plasmid', 'Plasmids'], ['gblock', 'gBlocks'], ['part', 'Parts'], ['kitpart', 'Kit parts']];
  function fieldAt(pid, i) { var es = _editState[pid]; return es && es.metadata_schema && es.metadata_schema.fields && es.metadata_schema.fields[i]; }
  var oRender = _msRenderField;
  _msRenderField = function (pid, f, i) {
    var h = oRender.apply(this, arguments); if (!f || f.type !== 'group') return h;
    try {
      var subs = Array.isArray(f.fields) ? f.fields : [], btn = 'style="font-size:11px;padding:2px 8px;margin-top:3px"';
      var cfg = '<div style="margin-top:6px;padding-left:12px;border-left:2px solid #5b7aa0"><div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:6px;font-size:11px;color:#8a7f72">Each repeat is called ' +
        '<input type="text" value="' + E(f.item_label || '') + '" placeholder="e.g. Reaction" oninput="_msGrpItem(' + pid + ',' + i + ',this.value)" style="width:130px;padding:2px 6px;border:1px solid #d5cec0;border-radius:3px;font-size:12px"> a run lets you add as many as it needs, each with its own boxes.</div>' +
        '<div style="font-size:11px;color:#8a7f72;margin-bottom:4px">Boxes in each repeat:</div>';
      subs.forEach(function (sf, j) {
        var t = sf.type === 'number' || sf.type === 'dna' ? sf.type : 'text';
        cfg += '<div style="margin-bottom:5px"><div style="display:flex;gap:4px;align-items:center;flex-wrap:wrap">' +
          '<input type="text" value="' + E(sf.label || '') + '" placeholder="Label" oninput="_msGrpSub(' + pid + ',' + i + ',' + j + ',\'label\',this.value)" style="flex:1 1 120px;min-width:90px;padding:2px 6px;border:1px solid #d5cec0;border-radius:3px;font-size:12px">' +
          '<select onchange="_msGrpSub(' + pid + ',' + i + ',' + j + ',\'type\',this.value);_msRefresh(' + pid + ')" style="padding:2px 6px;border:1px solid #d5cec0;border-radius:3px;font-size:11px"><option value="text"' + (t === 'text' ? ' selected' : '') + '>text</option><option value="number"' + (t === 'number' ? ' selected' : '') + '>number</option><option value="dna"' + (t === 'dna' ? ' selected' : '') + '>DNA manager</option></select>' +
          (t !== 'dna' ? '<input type="' + (t === 'number' ? 'number' : 'text') + '" step="any" value="' + E(sf.default == null ? '' : sf.default) + '" placeholder="default" oninput="_msGrpSub(' + pid + ',' + i + ',' + j + ',\'default\',this.value' + (t === 'number' ? ',\'number\'' : '') + ')" style="width:80px;padding:2px 6px;border:1px solid #d5cec0;border-radius:3px;font-size:12px">' : '') +
          '<button class="btn" onclick="_msGrpMove(' + pid + ',' + i + ',' + j + ',-1)" title="Move up">&#9650;</button><button class="btn" onclick="_msGrpMove(' + pid + ',' + i + ',' + j + ',1)" title="Move down">&#9660;</button><button class="btn" style="color:#c0392b" onclick="_msGrpRm(' + pid + ',' + i + ',' + j + ')" title="Remove">&times;</button></div>';
        if (t === 'dna') {
          var sel = Array.isArray(sf.dna_types) && sf.dna_types.length ? sf.dna_types : DNA.slice();
          cfg += '<div style="display:flex;flex-wrap:wrap;gap:2px 12px;margin:3px 0 0 6px;padding-left:8px;border-left:2px solid #8E44AD">' + TYPES.map(function (x) {
            return '<label style="font-size:11px;display:flex;align-items:center;gap:4px;cursor:pointer;min-height:24px"><input type="checkbox" ' + (sel.indexOf(x[0]) >= 0 ? 'checked ' : '') + 'onchange="_msGrpDnaType(' + pid + ',' + i + ',' + j + ',\'' + x[0] + '\',this.checked)">' + E(x[1]) + '</label>'; }).join('') + '</div>';
        }
        cfg += '</div>';
      });
      cfg += '<button class="btn" ' + btn + ' onclick="_msGrpAdd(' + pid + ',' + i + ',\'text\')">+ Text</button> <button class="btn" ' + btn + ' onclick="_msGrpAdd(' + pid + ',' + i + ',\'number\')">+ Number</button> <button class="btn" ' + btn + ' onclick="_msGrpAdd(' + pid + ',' + i + ',\'dna\')">+ DNA manager</button></div>';
      var k = h.lastIndexOf('</div>'); if (k >= 0) h = h.slice(0, k) + cfg + h.slice(k);
    } catch (e) { /* the plain field row stays */ }
    return h;
  };
  window._msGrpItem = function (pid, i, v) { var f = fieldAt(pid, i); if (f) f.item_label = v; };
  window._msGrpAdd = function (pid, i, type) {
    var f = fieldAt(pid, i); if (!f) return; if (!Array.isArray(f.fields)) f.fields = []; var ids = f.fields.map(function (s) { return s.id; });
    var sf = { id: _msSlug('field', ids), label: '', type: type }; if (type === 'dna') sf.dna_types = DNA.slice(); f.fields.push(sf); _msRefresh(pid);
  };
  window._msGrpRm = function (pid, i, j) { var f = fieldAt(pid, i); if (!f || !f.fields) return; f.fields.splice(j, 1); _msRefresh(pid); };
  window._msGrpMove = function (pid, i, j, d) { var f = fieldAt(pid, i); if (!f || !f.fields) return; var k = j + d; if (k < 0 || k >= f.fields.length) return; var t = f.fields[j]; f.fields[j] = f.fields[k]; f.fields[k] = t; _msRefresh(pid); };
  window._msGrpSub = function (pid, i, j, key, val, coerce) {
    var f = fieldAt(pid, i), sf = f && f.fields && f.fields[j]; if (!sf) return;
    if (key === 'label') { sf.label = val; var others = f.fields.filter(function (_, k) { return k !== j; }).map(function (s) { return s.id; }); sf.id = _msSlug(val, others); }
    else if (key === 'default') { if (coerce === 'number' && val !== '') { var n = parseFloat(val); sf.default = isNaN(n) ? val : n; } else sf.default = val; }
    else if (key === 'type') { sf.type = val; if (val === 'dna') { if (!Array.isArray(sf.dna_types) || !sf.dna_types.length) sf.dna_types = DNA.slice(); delete sf.default; } else delete sf.dna_types; }
    else sf[key] = val;
  };
  window._msGrpDnaType = function (pid, i, j, type, on) {
    var f = fieldAt(pid, i), sf = f && f.fields && f.fields[j]; if (!sf) return; var cur = Array.isArray(sf.dna_types) && sf.dna_types.length ? sf.dna_types.slice() : DNA.slice(), ix = cur.indexOf(type);
    if (on && ix < 0) cur.push(type); else if (!on && ix >= 0) cur.splice(ix, 1);
    if (!cur.length) { if (typeof toast === 'function') toast('Keep at least one kind of DNA ticked', true); _msRefresh(pid); return; }
    sf.dna_types = DNA.filter(function (x) { return cur.indexOf(x) >= 0; });
  };
  var oAdd = _msAddField;
  _msAddField = function (pid, type) {
    if (type !== 'group') return oAdd.apply(this, arguments);
    var es = _editState[pid]; if (!es) return; if (!es.metadata_schema) es.metadata_schema = { fields: [] };
    var ids = es.metadata_schema.fields.map(function (f) { return f.id; });
    es.metadata_schema.fields.push({ id: _msSlug('group', ids), label: '', type: 'group', item_label: '', fields: [{ id: 'field', label: '', type: 'text' }] }); _msRefresh(pid);
  };
  var oLoad = _msLoadPresets;
  _msLoadPresets = function (pid) {                                  // the add buttons are drawn inside the editor's big render function, and _msLoadPresets runs at the end of every render
    var r = oLoad.apply(this, arguments);
    try {
      var tb = document.querySelector('button[onclick="_msAddField(' + pid + ',\'table\')"]'), dn = document.getElementById('ms-add-dna-' + pid);
      if (tb && !document.getElementById('ms-add-group-' + pid)) (dn || tb).insertAdjacentHTML('afterend', '<button class="btn" id="ms-add-group-' + pid + '" onclick="_msAddField(' + pid + ',\'group\')" title="A set of boxes (DNA manager choices, temperatures, numbers, text) that a run can repeat, for example two PCRs with different primers">+ Group</button>');
    } catch (e) { /* the editor works without the extra button */ }
    return r;
  };
})();
/* END (protocol-groups) */

/* BEGIN (protocol-presets-ui) */
(function () {
  var need = ['_msLoadPresets', '_msRefresh'], missing = need.filter(function (n) { return typeof window[n] !== 'function'; });
  if (missing.length || typeof _editState === 'undefined' || typeof api !== 'function') { if (window.console) console.warn('protocol-presets-ui: not installed, missing ' + (missing.join(', ') || '_editState / api')); return; }
  /* Metadata presets you can change (protocol-presets-ui). The "Load from preset" list used to be a Python dictionary; it is now a table (features/protocol_presets), so here you can
       * "Save as preset": store the fields you have set up in this protocol as a preset (a new one, or replace one that has the same name),
       * "Presets...": a list of every preset with Use here / Rename / Delete, Reset (a built-in you changed goes back to what shipped) and "Restore missing built-ins" (brings back built-ins you deleted).
     Presets you made are starred in the drop-down. */
  var BASE = '/api/protocol-metadata-presets';
  function E(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function say(m, bad) { if (typeof toast === 'function') toast(m, !!bad); }
  function errText(e) { var m = (e && e.message) ? e.message : String(e); try { var j = JSON.parse(m); if (j && j.detail) return typeof j.detail === 'string' ? j.detail : JSON.stringify(j.detail); } catch (x) { /* plain text */ } return m; }
  async function fetchPresets() { var r = await api('GET', BASE); return (r && r.presets) || {}; }
  function nFields(p) { return ((p.schema && p.schema.fields) || []).length; }
  function schemaOf(pid) { var es = _editState[pid]; return es && es.metadata_schema ? es.metadata_schema : null; }
  function titleOf(pid) { var t = document.getElementById('pe-title-' + pid); return (t && t.value) || (_editState[pid] && _editState[pid].title) || ''; }

  function fill(pid, presets) {
    var sel = document.getElementById('ms-preset-' + pid); if (!sel) return;
    while (sel.options.length > 1) sel.remove(1);
    Object.keys(presets).forEach(function (k) { var o = document.createElement('option'); o.value = k; o.textContent = (presets[k].label || k) + (presets[k].builtin ? '' : ' \u2605'); sel.appendChild(o); });
    sel.onchange = function () {
      var key = this.value; if (!key || !presets[key]) { this.value = ''; return; }
      var s = schemaOf(pid);
      if (s && (s.fields || []).length && !confirm('Replace the current metadata fields with the \u201c' + presets[key].label + '\u201d preset?')) { this.value = ''; return; }
      _editState[pid].metadata_schema = JSON.parse(JSON.stringify(presets[key].schema)); _msRefresh(pid); this.value = '';
    };
  }
  async function refill(pid) { try { fill(pid, await fetchPresets()); } catch (e) { /* the old list stays */ } }

  var oLoad = _msLoadPresets;
  _msLoadPresets = function (pid) {
    var r = oLoad.apply(this, arguments);
    Promise.resolve(r).then(function () {
      var sel = document.getElementById('ms-preset-' + pid); if (!sel) return;
      if (sel.parentNode) sel.parentNode.style.flexWrap = 'wrap';
      if (!document.getElementById('mp-save-' + pid)) sel.insertAdjacentHTML('afterend', '<button class="btn" id="mp-save-' + pid + '" onclick="_mpSave(' + pid + ')" title="Keep the fields below as a preset you can load into any protocol">\ud83d\udcbe Save as preset\u2026</button><button class="btn" id="mp-manage-' + pid + '" onclick="_mpManage(' + pid + ')" title="Rename, delete or reset presets">\u2699 Presets\u2026</button>');
      return refill(pid);
    }, function () { /* the plain list stays */ });
    return r;
  };

  function modal(id, title, body, foot) {
    var old = document.getElementById(id); if (old) old.remove();
    var d = document.createElement('div'); d.className = 'prv-overlay'; d.id = id;
    d.innerHTML = '<div class="prv-modal" style="max-width:600px"><div class="prv-header"><h3>' + title + '</h3><div style="display:flex;gap:6px;flex-wrap:wrap">' + foot + '</div></div><div class="prv-body">' + body + '</div></div>';
    d.addEventListener('mousedown', function (e) { if (e.target === d) d.remove(); }); document.body.appendChild(d); return d;
  }
  (function css() {
    if (document.getElementById('mp-css')) return; var st = document.createElement('style'); st.id = 'mp-css';
    st.textContent = '.mp-row{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:7px 4px;border-bottom:1px solid #ece7dd;flex-wrap:wrap}.mp-main{display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0;flex:1 1 220px}.mp-name{font-weight:600;color:#4a4139}.mp-b{font-size:10px;padding:1px 7px;border-radius:9px;background:#ece7dd;color:#6f655a}' +
      '.mp-b.yours{background:#f6eefa;color:#7a3a96}.mp-b.edited{background:#fdf1dd;color:#8a5a0c}.mp-act{display:flex;gap:4px;flex-wrap:wrap}.mp-act button{padding:2px 9px;font:inherit;font-size:12px;border:1px solid #d5cec0;background:#fff;border-radius:4px;cursor:pointer}.mp-act .mp-danger{color:#c0392b}.mp-in{padding:4px 8px;border:1px solid #d5cec0;border-radius:4px;font:inherit;font-size:13px;min-width:180px}' +
      '@media (max-width:640px){.mp-act button{min-height:34px}.mp-in{font-size:16px;min-height:36px}}';
    document.head.appendChild(st);
  })();

  /* ---- Save as preset ---- */
  window._mpSave = async function (pid) {
    var s = schemaOf(pid); if (!s || !(s.fields || []).length) { say('Add some metadata fields first', true); return; }
    var presets; try { presets = await fetchPresets(); } catch (e) { say('Could not read the presets: ' + errText(e), true); return; }
    var m = modal('mp-save-modal', 'Save as preset', '<div style="font-size:12px;color:#8a7f72;margin-bottom:8px">The ' + s.fields.length + ' field' + (s.fields.length === 1 ? '' : 's') + ' of this protocol become a preset you can load into any protocol.</div>' +
      '<input id="mp-save-name" class="mp-in" style="width:100%;box-sizing:border-box" spellcheck="false" placeholder="Preset name" value="' + E(titleOf(pid)) + '"><div id="mp-save-note" style="font-size:12px;margin-top:6px;min-height:18px"></div>',
      '<button class="btn primary" id="mp-save-go">Save</button><button class="btn" onclick="document.getElementById(\'mp-save-modal\').remove()">Cancel</button>');
    var inp = document.getElementById('mp-save-name'), note = document.getElementById('mp-save-note');
    function slugFor(name) { var hit = null; Object.keys(presets).forEach(function (k) { if (!hit && String(presets[k].label).toLowerCase() === name.trim().toLowerCase()) hit = k; }); return hit; }
    function upd() { var hit = slugFor(inp.value); note.innerHTML = !inp.value.trim() ? '' : (hit ? '<span style="color:#8a5a0c">A preset with this name exists: saving <b>replaces its fields</b>.</span>' : '<span style="color:#3d6b4f">A new preset.</span>'); }
    inp.addEventListener('input', upd); upd(); setTimeout(function () { inp.focus(); inp.select(); }, 0);
    inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') document.getElementById('mp-save-go').click(); });
    document.getElementById('mp-save-go').onclick = async function () {
      var name = inp.value.trim(); if (!name) { note.innerHTML = '<span style="color:#c0392b">Give the preset a name.</span>'; return; }
      var hit = slugFor(name), schema = JSON.parse(JSON.stringify(schemaOf(pid)));
      try {
        if (hit) await api('PUT', BASE + '/' + hit, { schema: schema }); else await api('POST', BASE, { label: name, schema: schema });
        m.remove(); say(hit ? 'Preset \u201c' + presets[hit].label + '\u201d updated' : 'Saved as preset \u201c' + name + '\u201d'); refill(pid);
      } catch (e) { note.innerHTML = '<span style="color:#c0392b">' + E(errText(e)) + '</span>'; }
    };
  };

  /* ---- the presets list ---- */
  function listHtml(presets) {
    var keys = Object.keys(presets); if (!keys.length) return '<div style="color:#8a7f72;padding:10px 4px">No presets. \u201cRestore missing built-ins\u201d brings the standard ones back.</div>';
    return keys.map(function (k) {
      var p = presets[k], kind = p.builtin ? (p.modified ? 'edited' : 'built-in') : 'yours', cls = p.builtin ? (p.modified ? 'edited' : '') : 'yours';
      return '<div class="mp-row" data-slug="' + E(k) + '"><div class="mp-main"><span class="mp-name">' + E(p.label) + '</span><span class="mp-b ' + cls + '">' + kind + '</span><span style="font-size:11px;color:#8a7f72">' + nFields(p) + ' field' + (nFields(p) === 1 ? '' : 's') + '</span></div>' +
        '<div class="mp-act"><button type="button" onclick="_mpAct(this,\'use\')" title="Load it into the protocol you are editing">Use here</button><button type="button" onclick="_mpAct(this,\'rename\')">Rename</button>' + (p.builtin && p.modified ? '<button type="button" onclick="_mpAct(this,\'reset\')" title="Back to the version that shipped">Reset</button>' : '') + '<button type="button" class="mp-danger" onclick="_mpAct(this,\'delete\')">Delete</button></div></div>';
    }).join('');
  }
  async function paintManage(pid) { var box = document.getElementById('mp-list'); if (!box) return; try { box.innerHTML = listHtml(await fetchPresets()); } catch (e) { box.innerHTML = '<div style="color:#c0392b">' + E(errText(e)) + '</div>'; } }
  window._mpManage = function (pid) {
    var m = modal('mp-manage-modal', 'Metadata presets', '<div style="font-size:12px;color:#8a7f72;margin-bottom:6px">To change what a preset contains: load it into a protocol (Use here), edit the fields, then Save as preset with the same name.</div><div id="mp-list"><div style="color:#8a7f72">Loading\u2026</div></div>',
      '<button class="btn" onclick="_mpRestore()" title="Bring back standard presets you deleted">Restore missing built-ins</button><button class="btn primary" onclick="document.getElementById(\'mp-manage-modal\').remove()">Close</button>');
    m.dataset.pid = pid; paintManage(pid);
  };
  window._mpRestore = async function () {
    var m = document.getElementById('mp-manage-modal'), pid = m && +m.dataset.pid;
    try { await api('POST', BASE + '/restore-defaults'); say('Built-in presets restored'); await paintManage(pid); refill(pid); } catch (e) { say('Could not restore: ' + errText(e), true); }
  };
  window._mpAct = async function (btn, op) {
    var row = btn.closest('.mp-row'), m = document.getElementById('mp-manage-modal'), pid = m && +m.dataset.pid, slug = row && row.dataset.slug; if (!slug) return;
    try {
      if (op === 'use') {
        var all = await fetchPresets(), p = all[slug], s = schemaOf(pid); if (!p) return;
        if (s && (s.fields || []).length && !confirm('Replace the current metadata fields with the \u201c' + p.label + '\u201d preset?')) return;
        _editState[pid].metadata_schema = JSON.parse(JSON.stringify(p.schema)); _msRefresh(pid); m.remove(); say('Loaded \u201c' + p.label + '\u201d into this protocol');
      } else if (op === 'delete') {
        var nm = row.querySelector('.mp-name').textContent; if (!confirm('Delete the preset \u201c' + nm + '\u201d? Protocols that already use its fields are not changed.')) return;
        await api('DELETE', BASE + '/' + slug); say('Deleted \u201c' + nm + '\u201d'); await paintManage(pid); refill(pid);
      } else if (op === 'reset') {
        await api('POST', BASE + '/' + slug + '/reset'); say('Reset to the built-in version'); await paintManage(pid); refill(pid);
      } else if (op === 'rename') {
        var span = row.querySelector('.mp-name'), old = span.textContent, inp = document.createElement('input'); inp.className = 'mp-in'; inp.value = old; inp.spellcheck = false; span.replaceWith(inp); inp.focus(); inp.select();
        var done = false, go = async function (save) {
          if (done) return; done = true;
          if (!save || !inp.value.trim() || inp.value.trim() === old) { paintManage(pid); return; }
          try { await api('PUT', BASE + '/' + slug, { label: inp.value.trim() }); say('Renamed'); refill(pid); } catch (e) { say(errText(e), true); }
          paintManage(pid);
        };
        inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') go(true); else if (e.key === 'Escape') go(false); }); inp.addEventListener('blur', function () { go(true); });
      }
    } catch (e) { say(errText(e), true); }
  };
})();
/* END (protocol-presets-ui) */

/* BEGIN (protocol-bulk) */
(function () {
  if (typeof registerView !== 'function' || typeof api !== 'function' || typeof window._poFilter !== 'function') { if (window.console) console.warn('protocol-bulk: not installed, the protocol library was not found'); return; }
  /* Bulk edits and group titles for protocols (protocol-bulk), like the DNA manager's options bar.
     * "Select" on the library turns the cards into tick boxes (click a card to tick it, Shift-click for a range). A bar appears: add the ticked protocols to a group / project, make them General, move them to
       Unsorted, or delete them (asked first). A one-off write-up stays a one-off: adding it to a group gives it the project; General / Unsorted leave it alone (the message says how many).
     * "Groups" opens the list of group titles: add one (it can be empty), rename one (on every protocol in it; renaming onto an existing group offers to merge), delete one. DELETING A GROUP NEVER DELETES
       PROTOCOLS: project-specific ones move to Unsorted and one-off write-ups just lose the project.
     * An empty group shows as a chip (window._protoGroupsExtra feeds the library's model). Server: features/protocol_bulk. */
  var FK = 'lab_proto_filter', BK = { on: false, sel: {}, last: null, groups: [], fetched: false };
  function E(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function say(m, bad) { if (typeof toast === 'function') toast(m, !!bad); }
  function errText(e) { var m = (e && e.message) ? e.message : String(e); try { var j = JSON.parse(m); if (j && j.detail) return typeof j.detail === 'string' ? j.detail : JSON.stringify(j.detail); } catch (x) { /* plain */ } return m; }
  function ids() { return Object.keys(BK.sel).filter(function (k) { return BK.sel[k]; }).map(Number); }
  function idOf(li) { return parseInt(String(li.id).replace('pli-', ''), 10); }
  function titleOf(id) { var p = (S.protocols || []).filter(function (x) { return x.id === id; })[0]; return p ? p.title : ('#' + id); }
  window._protoGroupsExtra = [];

  async function loadGroups() { try { var d = await api('GET', '/api/protocol-groups'); BK.groups = d.groups || []; window._protoGroupsExtra = BK.groups.map(function (g) { return g.name; }); } catch (e) { /* the library works without it */ } }
  function repaint() { var f = 'all'; try { f = localStorage.getItem(FK) || 'all'; } catch (e) { /* all */ } window._poFilter(f); schedule(); }
  async function reload() { try { var d = await api('GET', '/api/protocols'); if (d && d.protocols) S.protocols = d.protocols; } catch (e) { /* keep what is there */ } await loadGroups(); repaint(); }

  (function css() {
    if (document.getElementById('pb-css')) return; var st = document.createElement('style'); st.id = 'pb-css';
    st.textContent = '#pb-tools{display:flex;gap:6px;align-items:center;margin:4px 0 8px;flex-wrap:wrap}#pb-tools .on{background:#5b7a5e;color:#fff;border-color:#5b7a5e}' +
      '#pb-bar{position:sticky;top:0;z-index:5;display:flex;gap:8px;align-items:center;flex-wrap:wrap;background:#eef5ee;border:1px solid #b9d3bb;border-radius:6px;padding:7px 10px;margin:0 0 8px;font-size:12.5px;color:#3d6b4f}#pb-bar input{padding:4px 8px;border:1px solid #cfd8cf;border-radius:4px;font:inherit;font-size:12.5px;min-width:150px;flex:1 1 150px}' +
      '#pb-bar .btn{padding:3px 9px;font-size:12px}#pb-bar .danger{color:#c0392b}#pb-bar a{color:#3d6b4f;cursor:pointer;text-decoration:underline}.pb-cb{margin:0 8px 0 0;vertical-align:middle;accent-color:#5b7a5e;width:16px;height:16px;flex:0 0 auto}.pli.pb-sel{background:#eef5ee;outline:2px solid #8fb394;outline-offset:-2px}' +
      '#pb-gm{position:fixed;inset:0;background:rgba(40,36,30,.45);z-index:9000;display:flex;align-items:center;justify-content:center;padding:14px}#pb-gm .box{background:#fffdf9;border-radius:10px;width:min(560px,100%);max-height:90vh;overflow:auto;padding:16px 18px;box-shadow:0 12px 40px rgba(0,0,0,.35);font-size:13px;color:#4a4139}' +
      '#pb-gm h3{margin:0 0 4px;font-size:16px}#pb-gm .row{display:flex;gap:6px;align-items:center;padding:5px 0;border-top:1px solid #f0ebe3}#pb-gm .row input{flex:1;min-width:0;padding:4px 7px;border:1px solid #d5cec0;border-radius:4px;font:inherit}#pb-gm .n{color:#8a7f72;font-size:11.5px;white-space:nowrap}' +
      '#pb-gm .add{display:flex;gap:6px;margin:10px 0}#pb-gm .add input{flex:1;padding:6px 8px;border:1px solid #d5cec0;border-radius:5px;font:inherit}#pb-gm .note{background:#f4f9f4;border:1px solid #cfe0cf;border-radius:6px;padding:6px 9px;font-size:12px;color:#3d6b4f;margin:8px 0}@media (max-width:640px){#pb-bar{position:static}}';
    document.head.appendChild(st);
  })();

  /* ---- the tools row, the tick boxes and the bar ---- */
  function decorate() {
    var chips = document.getElementById('po-filter'), list = document.getElementById('proto-list'); if (!chips || !list) return;
    var tools = document.getElementById('pb-tools');
    if (!tools) {
      tools = document.createElement('div'); tools.id = 'pb-tools';
      tools.innerHTML = '<button type="button" class="btn" id="pb-sel" title="Tick protocols to add them to a group, move them or delete them together">\u2611 Select</button><button type="button" class="btn" id="pb-grp" title="Add, rename or delete group titles">\u2699 Groups</button>';
      chips.parentNode.insertBefore(tools, chips.nextSibling);
      tools.querySelector('#pb-sel').onclick = function () { BK.on = !BK.on; if (!BK.on) BK.sel = {}; decorate(); };
      tools.querySelector('#pb-grp').onclick = openGroups;
      if (!BK.fetched) { BK.fetched = true; loadGroups().then(function () { var f = 'all'; try { f = localStorage.getItem(FK) || 'all'; } catch (e) { /* all */ } window._poFilter(f); }); }
    }
    var sb = tools.querySelector('#pb-sel'); if (sb.classList.contains('on') !== BK.on) sb.classList.toggle('on', BK.on); var lab = BK.on ? '\u2611 Selecting\u2026' : '\u2611 Select'; if (sb.textContent !== lab) sb.textContent = lab;
    var bar = document.getElementById('pb-bar');
    if (!BK.on) { if (bar) bar.remove(); Array.prototype.forEach.call(list.querySelectorAll('.pb-cb'), function (c) { c.remove(); }); Array.prototype.forEach.call(list.querySelectorAll('.pli.pb-sel'), function (l) { l.classList.remove('pb-sel'); }); return; }
    if (!bar) {
      bar = document.createElement('div'); bar.id = 'pb-bar';
      bar.innerHTML = '<b id="pb-count"></b><input id="pb-proj" list="pb-dl" placeholder="Group / project name\u2026" spellcheck="false" autocomplete="off"><datalist id="pb-dl"></datalist><button type="button" class="btn primary" data-a="project">Add to group</button><button type="button" class="btn" data-a="general">General</button><button type="button" class="btn" data-a="unset" title="Back to Unsorted">Unsorted</button><button type="button" class="btn danger" data-a="delete">Delete\u2026</button><a data-a="all">Select all in view</a><a data-a="none">Clear</a><button type="button" class="btn" data-a="done">Done</button>';
      list.parentNode.insertBefore(bar, list); bar.onclick = barClick;
    }
    var dl = bar.querySelector('#pb-dl'), opts = (BK.groups || []).map(function (g) { return '<option value="' + E(g.name) + '">'; }).join(''); if (dl.innerHTML !== opts) dl.innerHTML = opts;
    var n = ids().length, ct = bar.querySelector('#pb-count'), txt = n ? n + ' selected' : 'Tick protocols below'; if (ct.textContent !== txt) ct.textContent = txt;
    Array.prototype.forEach.call(list.querySelectorAll('.pli'), function (li) {
      var id = idOf(li), on = !!BK.sel[id];
      if (!li.querySelector('.pb-cb')) { var cb = document.createElement('input'); cb.type = 'checkbox'; cb.className = 'pb-cb'; cb.tabIndex = -1; li.insertBefore(cb, li.firstChild); }
      var c = li.querySelector('.pb-cb'); if (c.checked !== on) c.checked = on; if (li.classList.contains('pb-sel') !== on) li.classList.toggle('pb-sel', on);
    });
  }
  var T = null; function schedule() { clearTimeout(T); T = setTimeout(function () { try { decorate(); } catch (e) { if (window.console) console.warn('protocol-bulk:', e && e.message ? e.message : e); } }, 30); }
  function visible() { return Array.prototype.map.call(document.querySelectorAll('#proto-list .pli'), idOf); }
  function toggle(id, range) {
    if (range && BK.last != null) { var v = visible(), a = v.indexOf(BK.last), b = v.indexOf(id); if (a >= 0 && b >= 0) { var on = !BK.sel[id]; v.slice(Math.min(a, b), Math.max(a, b) + 1).forEach(function (x) { BK.sel[x] = on; }); BK.last = id; decorate(); return; } }
    BK.sel[id] = !BK.sel[id]; BK.last = id; decorate();
  }
  document.addEventListener('click', function (e) {                    // in Select mode a click on a card ticks it instead of opening it
    if (!BK.on) return; var li = e.target.closest && e.target.closest('#proto-list .pli'); if (!li) return;
    e.preventDefault(); e.stopPropagation(); toggle(idOf(li), e.shiftKey);
  }, true);
  new MutationObserver(function () { schedule(); }).observe(document.getElementById('content') || document.body, { childList: true, subtree: true });

  async function barClick(e) {
    var a = e.target.closest && e.target.closest('[data-a]'); if (!a) return; var act = a.getAttribute('data-a'), sel = ids();
    if (act === 'done') { BK.on = false; BK.sel = {}; decorate(); return; }
    if (act === 'none') { BK.sel = {}; decorate(); return; }
    if (act === 'all') { visible().forEach(function (x) { BK.sel[x] = true; }); decorate(); return; }
    if (!sel.length) { say('Tick some protocols first', true); return; }
    try {
      if (act === 'delete') {
        var names = sel.slice(0, 6).map(titleOf).join('\n\u2022 '); if (!confirm('Delete ' + sel.length + ' protocol' + (sel.length === 1 ? '' : 's') + '? This cannot be undone.\n\n\u2022 ' + names + (sel.length > 6 ? '\n\u2022 \u2026and ' + (sel.length - 6) + ' more' : ''))) return;
        var r = await api('POST', '/api/protocols/bulk-delete', { ids: sel }); say(r.deleted + ' protocol' + (r.deleted === 1 ? '' : 's') + ' deleted');
      } else if (act === 'project') {
        var nm = (document.getElementById('pb-proj').value || '').trim(); if (!nm) { say('Type or pick a group name first', true); document.getElementById('pb-proj').focus(); return; }
        var r2 = await api('POST', '/api/protocols/bulk-organise', { ids: sel, action: 'project', project: nm }); say(r2.changed + ' protocol' + (r2.changed === 1 ? '' : 's') + ' added to \u201C' + r2.project + '\u201D');
      } else {
        var r3 = await api('POST', '/api/protocols/bulk-organise', { ids: sel, action: act }); say(r3.changed + ' moved to ' + (act === 'general' ? 'General' : 'Unsorted') + (r3.skipped_one_offs ? ' (' + r3.skipped_one_offs + ' one-off write-up' + (r3.skipped_one_offs === 1 ? ' was' : 's were') + ' left as ' + (r3.skipped_one_offs === 1 ? 'it is' : 'they are') + ')' : ''));
      }
    } catch (err) { say('Could not do that: ' + errText(err), true); return; }
    BK.sel = {}; await reload();
  }

  /* ---- the group titles ---- */
  async function openGroups() {
    await loadGroups(); var old = document.getElementById('pb-gm'); if (old) old.remove();
    var ov = document.createElement('div'); ov.id = 'pb-gm'; ov.onclick = function (e) { if (e.target === ov) ov.remove(); }; document.body.appendChild(ov); drawGroups();
  }
  function drawGroups() {
    var ov = document.getElementById('pb-gm'); if (!ov) return;
    var h = '<div class="box"><div style="display:flex;justify-content:space-between;align-items:baseline"><h3>Protocol groups</h3><button class="btn" data-g="close">Close</button></div><div class="note">Deleting a group never deletes protocols. Its protocols move to <b>Unsorted</b> (a one-off write-up just loses the project).</div>';
    h += '<div class="add"><input id="pb-new" placeholder="New group title\u2026" spellcheck="false"><button class="btn primary" data-g="add">+ Add group</button></div>';
    if (!BK.groups.length) h += '<div style="color:#a39a8c;padding:8px 0">No groups yet.</div>';
    BK.groups.forEach(function (g, i) {
      h += '<div class="row" data-i="' + i + '"><input value="' + E(g.name) + '" data-old="' + E(g.name) + '" spellcheck="false"><span class="n">' + g.count + ' protocol' + (g.count === 1 ? '' : 's') + (g.one_offs ? ' + ' + g.one_offs + ' one-off' + (g.one_offs === 1 ? '' : 's') : '') + '</span><button class="btn" data-g="rename" title="Save the new title">Rename</button><button class="btn" data-g="del" title="Delete this group (its protocols move to Unsorted)" style="color:#c0392b">\u2715</button></div>';
    });
    ov.innerHTML = h + '</div>'; ov.onclick = groupClick; var nw = ov.querySelector('#pb-new'); if (nw) nw.onkeydown = function (e) { if (e.key === 'Enter') { e.preventDefault(); groupAct('add', null); } };
  }
  function groupClick(e) {
    if (e.target === this) { this.remove(); return; } var b = e.target.closest && e.target.closest('[data-g]'); if (!b) return; var act = b.getAttribute('data-g');
    if (act === 'close') { this.remove(); return; } var row = b.closest('.row'); groupAct(act, row);
  }
  async function groupAct(act, row) {
    try {
      if (act === 'add') { var v = (document.getElementById('pb-new').value || '').trim(); if (!v) { say('Give the group a title', true); return; } var r = await api('POST', '/api/protocol-groups', { name: v }); say(r.created ? 'Group \u201C' + r.name + '\u201D added' : '\u201C' + r.name + '\u201D already exists'); }
      else {
        var inp = row.querySelector('input'), old = inp.getAttribute('data-old'), g = BK.groups.filter(function (x) { return x.name === old; })[0] || { count: 0, one_offs: 0 };
        if (act === 'rename') {
          var nw = (inp.value || '').trim(); if (!nw || nw === old) { say('Type the new title first'); return; }
          try { var rr = await api('PUT', '/api/protocol-groups/rename', { old: old, new: nw }); say('Renamed to \u201C' + rr.new + '\u201D (' + rr.moved + ' protocol' + (rr.moved === 1 ? '' : 's') + ')'); }
          catch (er) { if (/already a group/i.test(errText(er))) { if (!confirm('There is already a group with that title. Merge \u201C' + old + '\u201D into it?')) return; var m = await api('PUT', '/api/protocol-groups/rename', { old: old, new: nw, merge: true }); say('Merged into \u201C' + m.new + '\u201D'); } else throw er; }
        } else if (act === 'del') {
          if (!confirm('Delete the group \u201C' + old + '\u201D?\n\nNo protocol is deleted: its ' + g.count + ' protocol' + (g.count === 1 ? '' : 's') + (g.one_offs ? ' (and ' + g.one_offs + ' one-off write-up' + (g.one_offs === 1 ? '' : 's') + ')' : '') + ' move to Unsorted.')) return;
          var d = await api('DELETE', '/api/protocol-groups?name=' + encodeURIComponent(old)); say('Group deleted: ' + d.to_unsorted + ' protocol' + (d.to_unsorted === 1 ? '' : 's') + ' moved to Unsorted, none deleted');
        }
      }
    } catch (err) { say('Could not do that: ' + errText(err), true); return; }
    await reload(); drawGroups();
  }
  window._pbSelectMode = function (on) { BK.on = !!on; if (!BK.on) BK.sel = {}; decorate(); };
  schedule();
})();
/* END (protocol-bulk) */

/* BEGIN (protocol-next) */
(function () {
  if (typeof api !== 'function' || typeof window._poFilter !== 'function') { if (window.console) console.warn('protocol-next: not installed, the protocol library was not found'); return; }
  /* Next protocol, by hand (protocol-next). On a protocol's Organise box: "Then offer" and a list of the protocols to suggest when a run of THIS protocol is saved (stored as protocols.next_ids by
     features/protocol_bulk). The finish prompt (next-protocol, in Workflow) shows them with the reason "you set this"; you still decide each time. */
  function E(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function ids(p) { try { var a = JSON.parse(p.next_ids || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } }
  function byId(id) { return (S.protocols || []).filter(function (x) { return x.id === id; })[0]; }
  (function css() { if (document.getElementById('pn-css')) return; var st = document.createElement('style'); st.id = 'pn-css'; st.textContent = '.pn-row{flex-wrap:wrap;gap:6px;align-items:center}.pn-chip{display:inline-flex;gap:5px;align-items:center;background:#eef5ee;border:1px solid #b9d3bb;color:#3d6b4f;border-radius:12px;padding:1px 4px 1px 9px;font-size:12px}.pn-chip a{cursor:pointer;color:#c0392b;padding:0 4px;text-decoration:none}.pn-row select{max-width:260px;font-size:12px}.pn-hint{font-size:11px;color:#8a7f72;flex-basis:100%}'; document.head.appendChild(st); })();
  function rowHtml(p) {
    var cur = ids(p), chips = cur.map(function (i) { var q = byId(i); return q ? '<span class="pn-chip">' + E(q.title) + '<a data-rm="' + i + '" title="Stop offering this">\u2715</a></span>' : ''; }).join('');
    var opts = (S.protocols || []).filter(function (q) { return q.id !== p.id && cur.indexOf(q.id) < 0; }).sort(function (a, b) { return String(a.title).localeCompare(String(b.title)); }).map(function (q) { return '<option value="' + q.id + '">' + E(q.title) + '</option>'; }).join('');
    return '<label>Then offer</label>' + (chips || '<span style="color:#a39a8c;font-size:12px">nothing</span>') + '<select class="pn-add" aria-label="Offer a next protocol"><option value="">+ add a next protocol\u2026</option>' + opts + '</select><span class="pn-hint">When a run of this protocol is saved you are asked whether to start these (and any the last step points at). Nothing starts by itself.</span>';
  }
  async function save(p, list) {
    try { var r = await api('PUT', '/api/protocols/' + p.id + '/next', { ids: list }); p.next_ids = JSON.stringify(r.next_ids); if (typeof toast === 'function') toast(r.next_ids.length ? 'Saved: ' + r.next_ids.length + ' next protocol' + (r.next_ids.length === 1 ? '' : 's') : 'No next protocol is offered now'); }
    catch (e) { if (typeof toast === 'function') toast('Could not save: ' + (e.message || e), true); }
  }
  function decorate() {
    Array.prototype.forEach.call(document.querySelectorAll('details.po-box[id^="po-box-"]'), function (box) {
      var id = parseInt(box.id.replace('po-box-', ''), 10), p = byId(id), body = box.querySelector('.po-body'); if (!p || !body) return;
      var row = body.querySelector('.pn-row'); if (!row) { row = document.createElement('div'); row.className = 'po-row pn-row'; body.insertBefore(row, body.lastElementChild); }
      var h = rowHtml(p); if (row.getAttribute('data-h') !== h) { row.setAttribute('data-h', h); row.innerHTML = h; }
    });
  }
  document.addEventListener('change', function (e) { var s = e.target.closest && e.target.closest('.pn-add'); if (!s || !s.value) return; var row = s.closest('.pn-row'), box = s.closest('details.po-box'), p = byId(parseInt(box.id.replace('po-box-', ''), 10)); if (!p) return; var l = ids(p); l.push(parseInt(s.value, 10)); save(p, l).then(decorate); });
  document.addEventListener('click', function (e) { var a = e.target.closest && e.target.closest('.pn-chip a[data-rm]'); if (!a) return; var box = a.closest('details.po-box'), p = byId(parseInt(box.id.replace('po-box-', ''), 10)); if (!p) return; e.preventDefault(); save(p, ids(p).filter(function (x) { return x !== parseInt(a.getAttribute('data-rm'), 10); })).then(decorate); });
  var T = null; new MutationObserver(function () { clearTimeout(T); T = setTimeout(function () { try { decorate(); } catch (e) { if (window.console) console.warn('protocol-next:', e && e.message ? e.message : e); } }, 40); }).observe(document.getElementById('content') || document.body, { childList: true, subtree: true });
})();
/* END (protocol-next) */
