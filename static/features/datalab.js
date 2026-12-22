/* BEGIN (datalab) */
/* Data Lab UI (datalab v1): tables you type or paste into, graphs drawn from them, export, and a post to Workflow. Maths and drawing are in datalab_core.js (window.DL); storage is features/datalab.
     * Left: your tables. Data tab: a spreadsheet-style grid (click, arrows, type to edit, Enter / Tab, shift-click or drag to select, copy, paste from Excel, Delete, Ctrl+Z).
     * New table (XY / Column / Grouped) or Import (paste, .csv, .tsv, .xlsx): header row = group names; columns with the same header are replicates of one group.
     * Graph tab: several graphs per table; settings on the left, live preview, Export SVG / PNG / copy, and "Add to Workflow" (a PNG block, tagged with the table's project). */
(function () {
  if (typeof DL === 'undefined' || typeof registerView !== 'function') { if (window.console) console.warn('datalab: not installed, the core or the app shell was not found'); return; }
  var HOOK = {};   /* the plate module (datalab_plate.js) plugs in here: list(q) -> html under the tables, main() -> true when it drew the main area, load() -> true when it opened a plate */
  var U = { mode: 'sheet', sheets: [], cur: null, graphs: [], gi: 0, tab: 'data', q: '', sel: null, drag: false, ed: null, undo: [], saveT: null, gsaveT: null, status: '', engine: null, loaded: false };
  var E = DL.esc;
  function T(m, bad) { if (typeof toast === 'function') toast(m, !!bad); }
  function $(id) { return document.getElementById(id); }
  function ls(k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { /* this visit only */ } return null; }
  function errText(e) { return (e && (e.message || e.detail)) || String(e); }
  function today() { var d = new Date(); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
  var KIND_LABEL = { xy: 'XY', column: 'Column', grouped: 'Grouped' };

  /* ---------- styles ---------- */
  function css() {
    if ($('dlu-css')) return;
    var s = document.createElement('style'); s.id = 'dlu-css';
    s.textContent = [
      '.dlu{display:flex;gap:14px;height:calc(100vh - 110px);min-height:420px;color:#4a4139}',
      '.dlu-side{width:250px;flex:none;display:flex;flex-direction:column;border:1px solid #e1dacb;border-radius:8px;background:#fdfcf9;overflow:hidden}',
      '.dlu-side h3{margin:0;padding:10px 12px 6px;font-size:14px}.dlu-sbtn{display:flex;gap:6px;padding:0 12px 8px}',
      '.dlu-side input[type=search]{margin:0 12px 8px;padding:5px 8px;border:1px solid #d5cec0;border-radius:4px;font-size:12.5px;background:#faf8f4}',
      '.dlu-list{flex:1;overflow:auto;padding:0 6px 6px}.dlu-item{padding:6px 8px;border-radius:5px;cursor:pointer;font-size:13px;margin-bottom:2px}.dlu-item:hover{background:#f0ebe3}.dlu-item.on{background:#e3eee4}',
      '.dlu-item small{display:block;color:#8a7f72;font-size:11px}.dlu-foot{padding:6px 12px;border-top:1px solid #e8e2d8;font-size:11px;color:#8a7f72}',
      '.dlu-main{flex:1;min-width:0;display:flex;flex-direction:column;border:1px solid #e1dacb;border-radius:8px;background:#fff;overflow:hidden}',
      '.dlu-head{display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:8px 12px;border-bottom:1px solid #e8e2d8}',
      '.dlu-head input{padding:4px 8px;border:1px solid #d5cec0;border-radius:4px;font-size:13px;background:#faf8f4;color:#4a4139}.dlu-name{font-weight:600;min-width:200px}',
      '.dlu-tabs{display:flex;gap:2px;margin-left:auto}.dlu-tab{padding:5px 14px;border:1px solid #d5cec0;background:#faf8f4;cursor:pointer;font-size:13px;border-radius:4px 4px 0 0}.dlu-tab.on{background:#5b7a5e;color:#fff;border-color:#5b7a5e}',
      '.dlu-btn{padding:4px 10px;border:1px solid #d5cec0;border-radius:4px;background:#faf8f4;color:#4a4139;font-size:12px;cursor:pointer;white-space:nowrap}.dlu-btn:hover{background:#efe9de}.dlu-btn.pri{background:#5b7a5e;border-color:#5b7a5e;color:#fff}.dlu-btn[disabled]{opacity:.5;cursor:default}',
      '.dlu-btn:focus-visible,.dlu-grid:focus-visible,.dlu-item:focus-visible{outline:2px solid #5b7aa0;outline-offset:1px}',
      '.dlu-body{flex:1;min-height:0;display:flex;flex-direction:column}.dlu-tools{display:flex;gap:6px;flex-wrap:wrap;align-items:center;padding:8px 12px;border-bottom:1px solid #f0ebe3}.dlu-tools .sep{width:1px;height:18px;background:#e1dacb;margin:0 4px}',
      '.dlu-gridwrap{position:relative;flex:1;overflow:auto;background:#fff}.dlu-grid{border-collapse:separate;border-spacing:0;font-size:13px;outline:none}',
      '.dlu-grid th,.dlu-grid td{border-right:1px solid #e8e2d8;border-bottom:1px solid #e8e2d8;padding:2px 6px;min-width:64px;height:24px;text-align:right;white-space:nowrap;background:#fff}',
      '.dlu-grid th{background:#f4efe6;font-weight:600;color:#6a5f52;position:sticky;top:0;z-index:2;text-align:center;cursor:pointer}.dlu-grid th.h2{top:25px;font-weight:400;font-size:11.5px;cursor:default;z-index:2}',
      '.dlu-grid th.rn{left:0;z-index:3;min-width:34px;width:34px;cursor:default;color:#8a7f72;font-weight:400;text-align:right}.dlu-grid thead th.rn{z-index:4}',
      '.dlu-grid td.lab{text-align:left}.dlu-grid td.bad{color:#b0412f;background:#fbeeea}.dlu-grid td.sel{background:#dce8f5}.dlu-grid td.cur{outline:2px solid #5b7aa0;outline-offset:-2px;background:#fff}',
      '#dlu-ed{position:absolute;z-index:6;box-sizing:border-box;border:2px solid #5b7aa0;padding:1px 5px;font:inherit;font-size:13px;outline:none;background:#fff}',
      '.dlu-status{padding:4px 12px;font-size:11.5px;color:#8a7f72;border-top:1px solid #f0ebe3}',
      '.dlu-gwrap{flex:1;min-height:0;display:flex}.dlu-ctl{width:290px;flex:none;overflow:auto;padding:10px 12px;border-right:1px solid #e8e2d8;font-size:12.5px}',
      '.dlu-ctl h4{margin:12px 0 5px;font-size:12px;color:#6a5f52;text-transform:uppercase;letter-spacing:.04em}.dlu-ctl h4:first-child{margin-top:0}',
      '.dlu-row{display:flex;gap:6px;align-items:center;margin:4px 0;flex-wrap:wrap}.dlu-row label{display:flex;gap:4px;align-items:center}',
      '.dlu-ctl input[type=text],.dlu-ctl input[type=number],.dlu-ctl select{padding:3px 6px;border:1px solid #d5cec0;border-radius:4px;font-size:12.5px;background:#faf8f4;color:#4a4139;max-width:100%}',
      '.dlu-ctl input[type=number]{width:70px}.dlu-ctl input[type=color]{width:30px;height:24px;padding:0;border:1px solid #d5cec0;border-radius:4px;background:none}',
      '.dlu-prevwrap{flex:1;min-width:0;display:flex;flex-direction:column;overflow:auto}.dlu-gtabs{display:flex;gap:4px;padding:8px 12px 0;flex-wrap:wrap;align-items:center}',
      '.dlu-prev{padding:12px;overflow:auto}.dlu-prev svg{max-width:100%;height:auto;border:1px solid #e8e2d8;background:#fff}.dlu-exp{display:flex;gap:6px;padding:0 12px 12px;flex-wrap:wrap;align-items:center}',
      '.dlu-ov{position:fixed;inset:0;background:rgba(40,34,28,.45);z-index:4000;display:flex;align-items:center;justify-content:center;padding:12px}',
      '.dlu-box{background:#fff;border:1px solid #d5cec0;border-radius:8px;width:min(620px,100%);max-height:92vh;overflow:auto;padding:14px 16px;box-shadow:0 12px 40px rgba(0,0,0,.25);color:#4a4139}',
      '.dlu-box h3{margin:0 0 8px;font-size:15px}.dlu-box .f{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin:7px 0;font-size:13px}.dlu-box .f label{display:flex;gap:5px;align-items:center}',
      '.dlu-box input[type=text],.dlu-box input[type=number],.dlu-box input[type=date],.dlu-box select,.dlu-box textarea{padding:4px 7px;border:1px solid #d5cec0;border-radius:4px;font-size:13px;background:#faf8f4;color:#4a4139;font-family:inherit}',
      '.dlu-box textarea{width:100%;height:150px;font-family:monospace;font-size:12px;box-sizing:border-box}.dlu-box .acts{display:flex;gap:8px;justify-content:flex-end;margin-top:12px}.dlu-box .hint{font-size:11.5px;color:#8a7f72}',
      '.dlu-empty{margin:auto;text-align:center;color:#8a7f72;padding:40px}',
      '@media (max-width:760px){.dlu{flex-direction:column;height:auto}.dlu-side{width:auto;max-height:220px}.dlu-gwrap{flex-direction:column}.dlu-ctl{width:auto;border-right:0;border-bottom:1px solid #e8e2d8;max-height:340px}.dlu-main{min-height:70vh}}'
    ].join('\n');
    document.head.appendChild(s);
  }

  /* ---------- the view ---------- */
  async function renderDatalab(el) {
    css(); el.innerHTML = '<div class="dlu"><aside class="dlu-side"><h3>Data Lab</h3><div class="dlu-sbtn"><button type="button" class="dlu-btn pri" onclick="_dlu.newTable()">+ New table</button><button type="button" class="dlu-btn" onclick="_dlu.importOpen()">Import\u2026</button><button type="button" class="dlu-btn" onclick="_dlp.importOpen()" title="Import a BMG plate reader file">Plate\u2026</button></div>' +
      '<input type="search" id="dlu-q" placeholder="Search tables" aria-label="Search tables" oninput="_dlu.search(this.value)"><div class="dlu-list" id="dlu-list"></div><div class="dlu-foot" id="dlu-engine">Checking the numeric engine\u2026</div></aside><section class="dlu-main" id="dlu-main"></section></div>';
    try { var d = await api('GET', '/api/datalab/sheets'); U.sheets = d.items || []; } catch (e) { U.sheets = []; T('Could not load the tables: ' + errText(e), true); }
    U.loaded = true; var handled = HOOK.load ? await HOOK.load() : false; drawList(); if (handled) { drawMain(); engineCheck(); return; }
    var last = parseInt(ls('dlu_last') || '', 10), pick = U.cur && U.sheets.some(function (s) { return s.id === U.cur.id; }) ? U.cur.id : (U.sheets.some(function (s) { return s.id === last; }) ? last : (U.sheets[0] && U.sheets[0].id));
    if (pick) await openSheet(pick); else drawMain();
    engineCheck();
  }
  function engineCheck() {
    if (!U.engine) api('GET', '/api/datalab/selftest').then(function (r) { U.engine = r; engineLine(); }).catch(function () { U.engine = { ok: false, error: 'no answer' }; engineLine(); }); else engineLine();
  }
  function engineLine() {
    var e = $('dlu-engine'); if (!e) return; var r = U.engine || {};
    e.innerHTML = r.ok ? 'Engine: numpy ' + E(r.numpy) + ' \u00b7 scipy ' + E(r.scipy) + ' \u2713' : '<span style="color:#b0412f">Engine: ' + E(r.error || 'self-test failed') + '</span>';
  }
  function drawList() {
    var l = $('dlu-list'); if (!l) return; var q = U.q.toLowerCase();
    var items = U.sheets.filter(function (s) { return !q || (s.name + ' ' + (s.project || '')).toLowerCase().indexOf(q) >= 0; });
    l.innerHTML = items.length ? items.map(function (s) { return '<div class="dlu-item' + (U.cur && U.cur.id === s.id ? ' on' : '') + '" tabindex="0" role="button" data-id="' + s.id + '" onclick="_dlu.open(' + s.id + ')" onkeydown="if(event.key===\'Enter\')_dlu.open(' + s.id + ')">' + E(s.name) + '<small>' + KIND_LABEL[s.kind] + (s.project ? ' \u00b7 ' + E(s.project) : '') + ' \u00b7 ' + (s.updated || '').slice(0, 10) + (s.graphs ? ' \u00b7 ' + s.graphs + ' graph' + (s.graphs === 1 ? '' : 's') : '') + '</small></div>'; }).join('') : '<div style="padding:10px;color:#8a7f72;font-size:12.5px">' + (U.sheets.length ? 'No table matches.' : 'No tables yet. Make one, or import a file.') + '</div>';
    if (HOOK.list) l.innerHTML += HOOK.list(U.q);
  }
  async function openSheet(id) {
    flush(); U.mode = 'sheet';
    try { U.cur = await api('GET', '/api/datalab/sheets/' + id); var g = await api('GET', '/api/datalab/sheets/' + id + '/graphs'); U.graphs = g.items || []; } catch (e) { T('Could not open that table: ' + errText(e), true); return; }
    U.gi = 0; U.sel = { r0: 0, c0: 0, r1: 0, c1: 0, ar: 0, ac: 0 }; U.undo = []; U.ed = null; ls('dlu_last', String(id)); normalise(U.cur.data); drawList(); drawMain();
  }
  function normalise(d) { var n = d.cols.length; d.rows = (d.rows || []).map(function (r) { r = r.slice(0, n); while (r.length < n) r.push(null); return r; }); }

  function drawMain() {
    var m = $('dlu-main'); if (!m) return;
    if (U.mode === 'plate' && HOOK.main && HOOK.main()) return;
    if (!U.cur) { m.innerHTML = '<div class="dlu-empty"><div style="font-size:15px;margin-bottom:6px">No table open</div>Make a table or import a file to start. A table holds your data; graphs and (soon) analyses hang off it.</div>'; return; }
    var s = U.cur;
    m.innerHTML = '<div class="dlu-head"><input class="dlu-name" id="dlu-nm" value="' + E(s.name) + '" aria-label="Table name" onchange="_dlu.rename(this.value)"><input id="dlu-pj" list="global-projects" placeholder="Project" value="' + E(s.project || '') + '" aria-label="Project" style="width:150px" onchange="_dlu.setProject(this.value)">' +
      '<span class="hint" style="font-size:11.5px;color:#8a7f72">' + KIND_LABEL[s.kind] + ' table</span><button type="button" class="dlu-btn" onclick="_dlu.duplicate()">Duplicate</button><button type="button" class="dlu-btn" onclick="_dlu.remove()">Delete</button>' +
      '<span id="dlu-saved" style="font-size:11.5px;color:#8a7f72" aria-live="polite"></span><div class="dlu-tabs" role="tablist"><button type="button" class="dlu-tab' + (U.tab === 'data' ? ' on' : '') + '" role="tab" onclick="_dlu.tab(\'data\')">Data</button><button type="button" class="dlu-tab' + (U.tab === 'graph' ? ' on' : '') + '" role="tab" onclick="_dlu.tab(\'graph\')">Graph</button></div></div><div class="dlu-body" id="dlu-body"></div>';
    if (U.tab === 'graph') drawGraphPane(); else drawDataPane();
  }

  /* ---------- saving ---------- */
  function stat(msg) { U.status = msg; var s = $('dlu-saved'); if (s) s.textContent = msg; }
  function dirty() { stat('Unsaved\u2026'); clearTimeout(U.saveT); U.saveT = setTimeout(saveNow, 700); }
  async function saveNow() {
    clearTimeout(U.saveT); U.saveT = null; if (!U.cur) return; var id = U.cur.id, data = U.cur.data;
    stat('Saving\u2026');
    try { var r = await api('PUT', '/api/datalab/sheets/' + id, { data: data }); var it = U.sheets.filter(function (x) { return x.id === id; })[0]; if (it) it.updated = r.updated; stat('Saved \u2713'); }
    catch (e) { stat('Not saved'); T('Could not save the table: ' + errText(e), true); }
  }
  function flush() { if (U.saveT) saveNow(); if (U.gsaveT) saveGraphNow(); }
  function gdirty() { clearTimeout(U.gsaveT); U.gp = U.graphs[U.gi]; U.gsaveT = setTimeout(saveGraphNow, 700); stat('Unsaved\u2026'); }
  async function saveGraphNow() {
    clearTimeout(U.gsaveT); U.gsaveT = null; var g = U.gp || U.graphs[U.gi]; U.gp = null; if (!g) return;   // the graph that was edited, even if another one is open by now
    try { await api('PUT', '/api/datalab/graphs/' + g.id, { spec: g.spec, name: g.name }); stat('Saved \u2713'); } catch (e) { stat('Not saved'); T('Could not save the graph: ' + errText(e), true); }
  }
  function pushUndo() { U.undo.push(JSON.stringify(U.cur.data)); if (U.undo.length > 30) U.undo.shift(); }
  function undo() { if (!U.undo.length) { T('Nothing to undo'); return; } U.cur.data = JSON.parse(U.undo.pop()); U.sel = { r0: 0, c0: 0, r1: 0, c1: 0, ar: 0, ac: 0 }; drawGrid(); dirty(); }

  /* ---------- the grid ---------- */
  function drawDataPane() {
    var b = $('dlu-body'); if (!b) return; var k = U.cur.data.kind;
    b.innerHTML = '<div class="dlu-tools"><button type="button" class="dlu-btn" onclick="_dlu.addRows(10)">+ 10 rows</button><button type="button" class="dlu-btn" onclick="_dlu.insertRow()" title="Insert a row above the selected one">Insert row</button><button type="button" class="dlu-btn" onclick="_dlu.delRows()">Delete rows</button><span class="sep"></span>' +
      '<button type="button" class="dlu-btn" onclick="_dlu.addGroup()">+ ' + (k === 'column' ? 'Column' : 'Group') + '</button>' + (k !== 'column' ? '<button type="button" class="dlu-btn" onclick="_dlu.addRep(1)" title="Add a replicate column to the selected group">+ Replicate</button><button type="button" class="dlu-btn" onclick="_dlu.addRep(-1)" title="Remove the last replicate column of the selected group">\u2212 Replicate</button>' : '') +
      '<button type="button" class="dlu-btn" onclick="_dlu.delGroup()">Delete ' + (k === 'column' ? 'column' : 'group') + '</button><span class="sep"></span><button type="button" class="dlu-btn" onclick="_dlu.pasteOpen()">Paste / replace data\u2026</button><button type="button" class="dlu-btn" onclick="_dlu.undo()">Undo</button></div>' +
      '<div class="dlu-gridwrap" id="dlu-gw"><table class="dlu-grid" id="dlu-grid" tabindex="0" aria-label="Data table"></table></div><div class="dlu-status" id="dlu-gs"></div>';
    drawGrid(); var g = $('dlu-grid'); wireGrid(g);
  }
  function segments(d) {   /* header segments: consecutive columns that share a group */
    var seg = [], i, c;
    for (i = 0; i < d.cols.length; i++) { c = d.cols[i]; if (c.role !== 'y') seg.push({ role: c.role, c0: i, c1: i }); else { var last = seg[seg.length - 1]; if (last && last.role === 'y' && last.group === (c.group == null ? '' : String(c.group)) && d.kind !== 'column') last.c1 = i; else seg.push({ role: 'y', group: c.group == null ? '' : String(c.group), c0: i, c1: i }); } }
    return seg;
  }
  function drawGrid() {
    var t = $('dlu-grid'); if (!t) return; var d = U.cur.data, h1 = '<tr><th class="rn" rowspan="2"></th>', h2 = '<tr>', seg = segments(d), body = '', r, c;
    seg.forEach(function (s, si) {
      if (s.role === 'x') h1 += '<th rowspan="2" data-h="x" title="Click to name the X column">' + E(d.xTitle || 'X') + '</th>';
      else if (s.role === 'label') h1 += '<th rowspan="2" data-h="label" title="Click to rename">' + E(d.labelTitle || 'Row labels') + '</th>';
      else if (d.kind === 'column') h1 += '<th rowspan="2" data-h="g" data-s="' + si + '" title="Click to rename this column">' + E(s.group) + '</th>';
      else { h1 += '<th colspan="' + (s.c1 - s.c0 + 1) + '" data-h="g" data-s="' + si + '" title="Click to rename this group">' + E(s.group) + '</th>'; for (c = s.c0; c <= s.c1; c++) h2 += '<th class="h2">Y' + (c - s.c0 + 1) + '</th>'; }
    });
    for (r = 0; r < d.rows.length; r++) {
      body += '<tr><th class="rn">' + (r + 1) + '</th>';
      for (c = 0; c < d.cols.length; c++) { var v = d.rows[r][c], role = d.cols[c].role, bad = role !== 'label' && typeof v === 'string' && v.trim() !== ''; body += '<td id="c_' + r + '_' + c + '" data-r="' + r + '" data-c="' + c + '" class="' + (role === 'label' ? 'lab' : '') + (bad ? ' bad' : '') + '"' + (bad ? ' title="Not a number: ignored by the graph"' : '') + '>' + (v == null ? '' : E(v)) + '</td>'; }
      body += '</tr>';
    }
    t.innerHTML = '<thead>' + h1 + '</tr>' + h2 + '</tr></thead><tbody>' + body + '</tbody>'; paintSel(); gridStatus();
  }
  function gridStatus() { var g = $('dlu-gs'); if (!g || !U.cur) return; var d = U.cur.data, n = 0; d.rows.forEach(function (r) { r.forEach(function (v) { if (DL.isNum(v)) n++; }); }); g.textContent = d.rows.length + ' rows \u00b7 ' + d.cols.length + ' columns \u00b7 ' + n + ' numbers' + (U.sel ? ' \u00b7 selected ' + (Math.abs(U.sel.r1 - U.sel.r0) + 1) + '\u00d7' + (Math.abs(U.sel.c1 - U.sel.c0) + 1) : ''); }
  document.addEventListener('mouseup', function () { U.drag = false; });
  var shown = [];
  function paintSel() {
    shown.forEach(function (e) { e.classList.remove('sel'); e.classList.remove('cur'); }); shown = []; if (!U.sel) return;
    var s = U.sel, r0 = Math.min(s.r0, s.r1), r1 = Math.max(s.r0, s.r1), c0 = Math.min(s.c0, s.c1), c1 = Math.max(s.c0, s.c1), r, c, e;
    for (r = r0; r <= r1; r++) for (c = c0; c <= c1; c++) { e = $('c_' + r + '_' + c); if (e) { e.classList.add(r === s.ar && c === s.ac ? 'cur' : 'sel'); shown.push(e); } }
    var a = $('c_' + s.ar + '_' + s.ac); if (a && !shown.length) { a.classList.add('cur'); shown.push(a); } gridStatus();
  }
  function setSel(r, c, extend) {
    var d = U.cur.data; r = Math.max(0, Math.min(d.rows.length - 1, r)); c = Math.max(0, Math.min(d.cols.length - 1, c));
    if (extend && U.sel) { U.sel.r1 = r; U.sel.c1 = c; } else U.sel = { r0: r, c0: c, r1: r, c1: c, ar: r, ac: c };
    paintSel(); var e = $('c_' + (extend ? U.sel.r1 : r) + '_' + (extend ? U.sel.c1 : c)), w = $('dlu-gw');
    if (e && w) { var er = e.getBoundingClientRect(), wr = w.getBoundingClientRect(); if (er.bottom > wr.bottom) w.scrollTop += er.bottom - wr.bottom + 4; if (er.top < wr.top + 50) w.scrollTop -= wr.top + 50 - er.top; if (er.right > wr.right) w.scrollLeft += er.right - wr.right + 4; if (er.left < wr.left + 40) w.scrollLeft -= wr.left + 40 - er.left; }
  }
  function range() { var s = U.sel; return { r0: Math.min(s.r0, s.r1), r1: Math.max(s.r0, s.r1), c0: Math.min(s.c0, s.c1), c1: Math.max(s.c0, s.c1) }; }
  function parseCell(text, col) { var t = String(text); if (t.trim() === '') return null; if (col.role === 'label') return t; var n = DL.parseNum(t, false); return n === null ? t.trim() : n; }
  function setCell(r, c, v) { U.cur.data.rows[r][c] = v; var e = $('c_' + r + '_' + c); if (e) { var role = U.cur.data.cols[c].role, bad = role !== 'label' && typeof v === 'string' && v.trim() !== ''; e.textContent = v == null ? '' : v; e.classList.toggle('bad', bad); } }

  function startEdit(r, c, initial) {
    var cell = $('c_' + r + '_' + c), w = $('dlu-gw'); if (!cell || !w) return; endEdit(true);
    var wr = w.getBoundingClientRect(), cr = cell.getBoundingClientRect(), inp = document.createElement('input'); inp.id = 'dlu-ed'; inp.type = 'text'; inp.setAttribute('aria-label', 'Edit cell');
    inp.style.left = (cr.left - wr.left + w.scrollLeft) + 'px'; inp.style.top = (cr.top - wr.top + w.scrollTop) + 'px'; inp.style.width = Math.max(cr.width, 90) + 'px'; inp.style.height = cr.height + 'px';
    var cur = U.cur.data.rows[r][c]; inp.value = initial != null ? initial : (cur == null ? '' : String(cur)); w.appendChild(inp); inp.focus(); if (initial == null) inp.select();
    U.ed = { r: r, c: c, input: inp, orig: cur };
    inp.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); commit(); setSel(r + 1, c, false); focusGrid(); }
      else if (e.key === 'Tab') { e.preventDefault(); commit(); setSel(r, c + (e.shiftKey ? -1 : 1), false); focusGrid(); }
      else if (e.key === 'Escape') { e.preventDefault(); endEdit(true); focusGrid(); }
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); commit(); setSel(r + (e.key === 'ArrowDown' ? 1 : -1), c, false); focusGrid(); }
      e.stopPropagation();
    });
    inp.addEventListener('blur', function () { if (U.ed && U.ed.input === inp) commit(); });
  }
  function commit() {
    var ed = U.ed; if (!ed) return; U.ed = null; var v = parseCell(ed.input.value, U.cur.data.cols[ed.c]); ed.input.remove();
    if (v !== ed.orig && !(v == null && ed.orig == null)) { pushUndo(); setCell(ed.r, ed.c, v); dirty(); gridStatus(); }
  }
  function endEdit(discard) { var ed = U.ed; if (!ed) return; if (discard) { U.ed = null; ed.input.remove(); } else commit(); }
  function focusGrid() { var g = $('dlu-grid'); if (g) g.focus({ preventScroll: true }); }

  function toTsv(r0, r1, c0, c1) { var d = U.cur.data, out = [], r, c; for (r = r0; r <= r1; r++) { var row = []; for (c = c0; c <= c1; c++) row.push(d.rows[r][c] == null ? '' : String(d.rows[r][c])); out.push(row.join('\t')); } return out.join('\n'); }
  /* tab / comma / semicolon separated text with "quoted, cells" (Excel quotes cells that hold tabs or line breaks). A quote only opens a quoted cell at the start of a cell. */
  function parseDelimited(text, forced) {
    text = String(text).replace(/\r\n?/g, '\n'); var first = text.split('\n')[0] || '', delim = forced || (first.indexOf('\t') >= 0 ? '\t' : (first.split(';').length > first.split(',').length ? ';' : (first.indexOf(',') >= 0 ? ',' : '\t')));
    var rows = [], row = [], cell = '', q = false, i, ch;
    for (i = 0; i < text.length; i++) {
      ch = text.charAt(i);
      if (q) { if (ch === '"') { if (text.charAt(i + 1) === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
      else if (ch === '"' && cell === '') q = true;
      else if (ch === delim) { row.push(cell); cell = ''; }
      else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
      else cell += ch;
    }
    row.push(cell); rows.push(row);
    while (rows.length && rows[rows.length - 1].every(function (c) { return c === ''; })) rows.pop();
    return rows;
  }
  function parseTsv(text) { return parseDelimited(text, '\t'); }
  function pasteGrid(text) {
    var g = parseTsv(text); if (!g.length) return; var d = U.cur.data, s = range(), r = s.r0, c = s.c0, skippedCols = 0; pushUndo();
    var need = r + g.length - d.rows.length; if (need > 0) { if (d.rows.length + need > 20000) { T('That is more than 20 000 rows', true); return; } for (var i = 0; i < need; i++) d.rows.push(d.cols.map(function () { return null; })); }
    g.forEach(function (row, ri) { row.forEach(function (cell, ci) { if (c + ci >= d.cols.length) { skippedCols = Math.max(skippedCols, ci - (d.cols.length - c) + 1); return; } d.rows[r + ri][c + ci] = parseCell(cell, d.cols[c + ci]); }); });
    drawGrid(); U.sel = { r0: r, c0: c, r1: Math.min(d.rows.length - 1, r + g.length - 1), c1: Math.min(d.cols.length - 1, c + (g[0].length - 1)), ar: r, ac: c }; paintSel(); dirty();
    if (skippedCols) T(skippedCols + ' pasted column' + (skippedCols === 1 ? '' : 's') + ' did not fit. Add columns, or use Paste / replace data\u2026 to set the table up from the clipboard', true);
  }
  function wireGrid(g) {
    g.addEventListener('mousedown', function (e) {
      var th = e.target.closest('th[data-h]'); if (th) { e.preventDefault(); headerEdit(th); return; }
      var td = e.target.closest('td[data-r]'); if (!td) return; endEdit(false); U.drag = true; setSel(+td.dataset.r, +td.dataset.c, e.shiftKey); focusGrid(); e.preventDefault();
    });
    g.addEventListener('mouseover', function (e) { if (!U.drag) return; var td = e.target.closest('td[data-r]'); if (td) { U.sel.r1 = +td.dataset.r; U.sel.c1 = +td.dataset.c; paintSel(); } });
    g.addEventListener('dblclick', function (e) { var td = e.target.closest('td[data-r]'); if (td) startEdit(+td.dataset.r, +td.dataset.c, null); });
    g.addEventListener('keydown', function (e) {
      if (U.ed) return; var s = U.sel; if (!s) return;
      var mod = e.ctrlKey || e.metaKey, k = e.key;
      if (mod && (k === 'z' || k === 'Z')) { e.preventDefault(); undo(); return; }
      if (mod) return;
      var ex = e.shiftKey;
      if (k === 'ArrowDown') { e.preventDefault(); setSel((ex ? s.r1 : s.ar) + 1, ex ? s.c1 : s.ac, ex); }
      else if (k === 'ArrowUp') { e.preventDefault(); setSel((ex ? s.r1 : s.ar) - 1, ex ? s.c1 : s.ac, ex); }
      else if (k === 'ArrowLeft') { e.preventDefault(); setSel(ex ? s.r1 : s.ar, (ex ? s.c1 : s.ac) - 1, ex); }
      else if (k === 'ArrowRight') { e.preventDefault(); setSel(ex ? s.r1 : s.ar, (ex ? s.c1 : s.ac) + 1, ex); }
      else if (k === 'Tab') { e.preventDefault(); setSel(s.ar, s.ac + (ex ? -1 : 1), false); }
      else if (k === 'Enter' || k === 'F2') { e.preventDefault(); startEdit(s.ar, s.ac, null); }
      else if (k === 'Delete' || k === 'Backspace') { e.preventDefault(); clearRange(); }
      else if (k.length === 1) { e.preventDefault(); startEdit(s.ar, s.ac, k); }
    });
    function copyEv(e, cut) { if (U.ed || !U.sel) return; var q = range(); e.clipboardData.setData('text/plain', toTsv(q.r0, q.r1, q.c0, q.c1)); e.preventDefault(); if (cut) clearRange(); }
    g.addEventListener('copy', function (e) { copyEv(e, false); }); g.addEventListener('cut', function (e) { copyEv(e, true); });
    g.addEventListener('paste', function (e) { if (U.ed) return; e.preventDefault(); var t = (e.clipboardData || window.clipboardData).getData('text'); if (t) pasteGrid(t); });
  }
  function clearRange() { var q = range(), d = U.cur.data, r, c; pushUndo(); for (r = q.r0; r <= q.r1; r++) for (c = q.c0; c <= q.c1; c++) setCell(r, c, null); dirty(); gridStatus(); }
  function headerEdit(th) {
    var d = U.cur.data, h = th.dataset.h, cur = h === 'x' ? (d.xTitle || '') : h === 'label' ? (d.labelTitle || '') : segments(d)[+th.dataset.s].group, w = $('dlu-gw'); if (!w) return; endEdit(false);
    var wr = w.getBoundingClientRect(), r = th.getBoundingClientRect(), inp = document.createElement('input'); inp.id = 'dlu-ed'; inp.type = 'text'; inp.value = cur; inp.setAttribute('aria-label', 'Name');
    inp.style.left = (r.left - wr.left + w.scrollLeft) + 'px'; inp.style.top = (r.top - wr.top + w.scrollTop) + 'px'; inp.style.width = Math.max(r.width, 110) + 'px'; inp.style.height = '26px'; w.appendChild(inp); inp.focus(); inp.select();
    var done = false;
    function fin(save) { if (done) return; done = true; var v = inp.value.trim(); inp.remove(); if (!save || v === cur) return; renameHeader(h, h === 'g' ? +th.dataset.s : null, v); }
    inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); fin(true); } else if (e.key === 'Escape') fin(false); e.stopPropagation(); }); inp.addEventListener('blur', function () { fin(true); });
  }
  function renameHeader(h, si, v) {
    var d = U.cur.data; pushUndo();
    if (h === 'x') d.xTitle = v; else if (h === 'label') d.labelTitle = v;
    else {
      if (!v) { T('A group needs a name', true); U.undo.pop(); return; }
      var s = segments(d)[si], old = s.group; if (v !== old && DL.groupsOf(d).some(function (g) { return g.name === v; })) { T('There is already a group called ' + v, true); U.undo.pop(); return; }
      for (var c = s.c0; c <= s.c1; c++) d.cols[c].group = v;
      U.graphs.forEach(function (g) { if (g.spec && g.spec.series && g.spec.series[old]) { g.spec.series[v] = g.spec.series[old]; delete g.spec.series[old]; api('PUT', '/api/datalab/graphs/' + g.id, { spec: g.spec }).catch(function () { /* the next save repeats it */ }); } });
    }
    drawGrid(); dirty();
  }

  /* structure */
  function blankRow() { return U.cur.data.cols.map(function () { return null; }); }
  function groupAt(c) { var d = U.cur.data, col = d.cols[c]; if (!col || col.role !== 'y') return null; var segs = segments(d); for (var i = 0; i < segs.length; i++) if (c >= segs[i].c0 && c <= segs[i].c1) return segs[i]; return null; }
  function uniqueName(base) { var names = DL.groupsOf(U.cur.data).map(function (g) { return g.name; }), n = names.length + 1, nm = base + ' ' + n; while (names.indexOf(nm) >= 0) nm = base + ' ' + (++n); return nm; }
  function insertCols(at, cols) { var d = U.cur.data; d.cols.splice.apply(d.cols, [at, 0].concat(cols)); d.rows.forEach(function (r) { r.splice.apply(r, [at, 0].concat(cols.map(function () { return null; }))); }); }

  /* ---------- new table / import ---------- */
  function overlay(html) { closeOv(); var ov = document.createElement('div'); ov.id = 'dlu-ov'; ov.className = 'dlu-ov'; ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true'); ov.innerHTML = '<div class="dlu-box">' + html + '</div>'; document.body.appendChild(ov); ov.addEventListener('mousedown', function (e) { if (e.target === ov) closeOv(); }); document.addEventListener('keydown', ovKey); return ov; }
  function ovKey(e) { if (e.key === 'Escape' && $('dlu-ov') && !$('dl-ov')) closeOv(); }
  function closeOv() { var o = $('dlu-ov'); if (o) o.remove(); document.removeEventListener('keydown', ovKey); }
  function newTable() {
    overlay('<h3>New table</h3><div class="f"><label>Name <input type="text" id="nt-name" value="Table ' + (U.sheets.length + 1) + '" style="width:220px"></label><label>Project <input type="text" id="nt-pj" list="global-projects" style="width:150px"></label></div>' +
      '<div class="f" style="align-items:flex-start;flex-direction:column;gap:4px"><label><input type="radio" name="nt-kind" value="xy" checked> <b>XY</b> <span class="hint">X and Y with replicates: time courses, growth curves, standard curves</span></label><label><input type="radio" name="nt-kind" value="column"> <b>Column</b> <span class="hint">one column per group: bar and dot plots, t-tests, ANOVA</span></label><label><input type="radio" name="nt-kind" value="grouped"> <b>Grouped</b> <span class="hint">rows (strains, conditions) \u00d7 groups, with replicates</span></label></div>' +
      '<div class="f"><label>Groups <input type="number" id="nt-g" min="1" max="30" value="3" style="width:60px"></label><label>Replicates per group <input type="number" id="nt-n" min="1" max="12" value="3" style="width:60px"></label><label>Rows <input type="number" id="nt-r" min="1" max="2000" value="20" style="width:70px"></label></div><div class="hint">Replicates apply to XY and Grouped tables. Then type or paste into the grid.</div>' +
      '<div class="acts"><button type="button" class="dlu-btn" onclick="_dlu.closeOv()">Cancel</button><button type="button" class="dlu-btn pri" onclick="_dlu.createTable()">Create</button></div>'); $('nt-name').select();
  }
  async function createTable() {
    var kind = (document.querySelector('input[name=nt-kind]:checked') || {}).value || 'xy', g = Math.max(1, Math.min(30, +$('nt-g').value || 1)), n = kind === 'column' ? 1 : Math.max(1, Math.min(12, +$('nt-n').value || 1)), rows = Math.max(1, Math.min(2000, +$('nt-r').value || 20)), cols = [], i, k;
    if (kind === 'xy') cols.push({ role: 'x' }); else if (kind === 'grouped') cols.push({ role: 'label' });
    for (i = 0; i < g; i++) for (k = 0; k < n; k++) cols.push({ role: 'y', group: kind === 'column' ? 'Column ' + (i + 1) : 'Group ' + (i + 1) });
    var data = { kind: kind, xTitle: kind === 'xy' ? 'X' : '', cols: cols, rows: [] }; for (i = 0; i < rows; i++) data.rows.push(cols.map(function () { return null; }));
    await saveNew(($('nt-name').value || '').trim() || 'Table', ($('nt-pj').value || '').trim(), kind, data);
  }
  async function saveNew(name, project, kind, data) {
    try { var s = await api('POST', '/api/datalab/sheets', { name: name, project: project, kind: kind, data: data }); closeOv(); U.sheets.unshift({ id: s.id, name: s.name, project: s.project, kind: s.kind, updated: s.updated, graphs: 0 }); U.tab = 'data'; await openSheet(s.id); }
    catch (e) { T('Could not make the table: ' + errText(e), true); }
  }

  var IMP = null;
  function importOpen() {
    overlay('<h3>Import data</h3><div class="f"><label>File <input type="file" id="im-file" accept=".csv,.tsv,.txt,.xlsx,.xlsm"></label></div><div class="hint">Or paste a block copied from Excel, a plate reader export or a CSV:</div><textarea id="im-text" placeholder="Paste here" aria-label="Pasted data"></textarea><div class="acts"><button type="button" class="dlu-btn" onclick="_dlu.closeOv()">Cancel</button><button type="button" class="dlu-btn pri" onclick="_dlu.importText()">Next</button></div>');
    $('im-file').addEventListener('change', function () { var f = this.files[0]; if (f) importFile(f, null); });
  }
  async function importFile(f, sheet) {
    var fd = new FormData(); fd.append('file', f); if (sheet) fd.append('sheet', sheet);
    try { var r = await fetch('/api/datalab/parse', { method: 'POST', body: fd }); var j = await r.json(); if (!r.ok) throw new Error(j.detail || r.status); IMP = { rows: j.rows, sheets: j.sheets, sheet: sheet || (j.sheets && j.sheets[0]) || '', file: f, name: f.name.replace(/\.[^.]+$/, ''), truncated: j.truncated }; importWizard(); }
    catch (e) { T('Could not read that file: ' + errText(e), true); }
  }
  function importText() { var t = ($('im-text') || {}).value || ''; if (!t.trim()) { T('Paste some data first, or choose a file', true); return; } var rows = parseDelimited(t); IMP = { rows: rows, sheets: [], sheet: '', name: 'Pasted data', truncated: false }; importWizard(); }
  function pasteOpen() { importOpen(); var h = document.querySelector('#dlu-ov h3'); if (h) h.textContent = 'Paste / replace data in \u201c' + U.cur.name + '\u201d'; IMP = null; var ov = $('dlu-ov'); if (ov) ov.dataset.replace = '1'; }

  function buildFromGrid(rows, o) {
    var width = 0; rows.forEach(function (r) { width = Math.max(width, r.length); }); var r = rows.map(function (x) { var y = x.slice(); while (y.length < width) y.push(''); return y; }), header = null, kind = o.kind, dc = !!o.decComma;
    if (o.headers && r.length) header = r.shift().map(function (h) { return String(h == null ? '' : h).trim(); });
    var start = kind === 'column' ? 0 : 1, cols = [], names = {}, j;
    if (kind === 'xy') cols.push({ role: 'x' }); else if (kind === 'grouped') cols.push({ role: 'label' });
    function uniq(n) { var base = n || 'Group', k = 1, nm = base; while (names[nm]) nm = base + ' (' + (++k) + ')'; names[nm] = true; return nm; }
    var lastName = null;
    for (j = start; j < width; j++) {
      var h = header ? header[j] : '', name;
      if (kind === 'column') name = uniq(h || 'Column ' + (j + 1));
      else if (o.reps && header) { name = h || lastName || 'Group 1'; names[name] = true; }
      else name = uniq(h || String.fromCharCode(65 + ((j - 1) % 26)) + (j > 26 ? Math.floor((j - 1) / 26) : ''));
      lastName = name; cols.push({ role: 'y', group: name });
    }
    var data = { kind: kind, xTitle: kind === 'xy' ? ((header && header[0]) || 'X') : '', cols: cols, rows: [] };
    if (kind === 'grouped' && header && header[0]) data.labelTitle = header[0];
    r.forEach(function (row) { var out = []; cols.forEach(function (c, ci) { var v = row[ci]; if (v == null || String(v).trim() === '') out.push(null); else if (c.role === 'label') out.push(String(v)); else { var n = DL.parseNum(v, dc); out.push(n === null ? String(v).trim() : n); } }); data.rows.push(out); });
    while (data.rows.length && data.rows[data.rows.length - 1].every(function (v) { return v == null; })) data.rows.pop();
    return data;
  }
  function importWizard() {
    var replace = !!($('dlu-ov') && $('dlu-ov').dataset.replace) && !!U.cur, rows = IMP.rows, first = (rows[0] || []).map(function (x) { return String(x == null ? '' : x).trim(); });
    var anyHeaderText = first.some(function (x) { return x !== '' && DL.parseNum(x, false) === null; }), dupHeader = first.slice(1).some(function (x, i, a) { return x !== '' && a.indexOf(x) !== i; });
    var kindDef = U.cur && replace ? U.cur.data.kind : 'xy';
    var ov = overlay('<h3>' + (replace ? 'Replace the data in \u201c' + E(U.cur.name) + '\u201d' : 'Import data') + '</h3>' + (IMP.sheets && IMP.sheets.length > 1 ? '<div class="f"><label>Sheet <select id="iw-sheet">' + IMP.sheets.map(function (s) { return '<option' + (s === IMP.sheet ? ' selected' : '') + '>' + E(s) + '</option>'; }).join('') + '</select></label></div>' : '') +
      (replace ? '' : '<div class="f"><label>Name <input type="text" id="iw-name" value="' + E(IMP.name) + '" style="width:210px"></label><label>Project <input type="text" id="iw-pj" list="global-projects" style="width:140px"></label></div>') +
      '<div class="f"><label>Table type <select id="iw-kind"' + (replace ? ' disabled' : '') + '><option value="xy"' + (kindDef === 'xy' ? ' selected' : '') + '>XY (first column = X)</option><option value="column"' + (kindDef === 'column' ? ' selected' : '') + '>Column (each column = a group)</option><option value="grouped"' + (kindDef === 'grouped' ? ' selected' : '') + '>Grouped (first column = row labels)</option></select></label></div>' +
      '<div class="f"><label><input type="checkbox" id="iw-head"' + (anyHeaderText ? ' checked' : '') + '> First row has headers (group names)</label></div><div class="f"><label><input type="checkbox" id="iw-reps"' + (dupHeader ? ' checked' : '') + '> Columns with the same header are replicates of one group</label></div><div class="f"><label><input type="checkbox" id="iw-dc"> Numbers use a decimal comma (1,5)</label></div>' +
      '<div class="hint" id="iw-sum"></div>' + (IMP.truncated ? '<div class="hint" style="color:#b0412f">Only the first 5000 rows were read.</div>' : '') + '<div style="overflow:auto;max-height:150px;margin-top:8px;border:1px solid #e8e2d8"><table id="iw-prev" style="font-size:11.5px;border-collapse:collapse"></table></div>' +
      '<div class="acts"><button type="button" class="dlu-btn" onclick="_dlu.closeOv()">Cancel</button><button type="button" class="dlu-btn pri" onclick="_dlu.importGo()">' + (replace ? 'Replace data' : 'Create table') + '</button></div>');
    if (replace) ov.dataset.replace = '1';
    ['iw-kind', 'iw-head', 'iw-reps', 'iw-dc'].forEach(function (id) { var e = $(id); if (e) e.addEventListener('change', wizSummary); }); var sh = $('iw-sheet'); if (sh) sh.addEventListener('change', function () { importFile(IMP.file, this.value); });
    wizSummary();
  }
  function wizOpts() { return { kind: $('iw-kind').value, headers: $('iw-head').checked, reps: $('iw-reps').checked, decComma: $('iw-dc').checked }; }
  function wizSummary() {
    var d = buildFromGrid(IMP.rows, wizOpts()), g = DL.groupsOf(d), bad = 0, n = 0; d.rows.forEach(function (r, ri) { r.forEach(function (v, ci) { if (d.cols[ci].role !== 'label') { if (DL.isNum(v)) n++; else if (v != null) bad++; } }); });
    $('iw-sum').innerHTML = d.rows.length + ' rows \u00b7 ' + g.length + ' group' + (g.length === 1 ? '' : 's') + (g.length ? ' (' + g.slice(0, 6).map(function (x) { return E(x.name) + (x.cols.length > 1 ? ' \u00d7' + x.cols.length : ''); }).join(', ') + (g.length > 6 ? ', \u2026' : '') + ')' : '') + ' \u00b7 ' + n + ' numbers' + (bad ? ' \u00b7 <span style="color:#b0412f">' + bad + ' cell' + (bad === 1 ? '' : 's') + ' are not numbers (kept, marked red, ignored by graphs)</span>' : '');
    $('iw-prev').innerHTML = IMP.rows.slice(0, 6).map(function (r) { return '<tr>' + r.slice(0, 8).map(function (c) { return '<td style="border:1px solid #eee;padding:1px 5px">' + E(c) + '</td>'; }).join('') + '</tr>'; }).join('');
  }
  async function importGo() {
    var o = wizOpts(), data = buildFromGrid(IMP.rows, o), replace = !!($('dlu-ov') && $('dlu-ov').dataset.replace) && !!U.cur;
    if (!data.cols.length || (o.kind !== 'column' && data.cols.length < 2)) { T('The data needs at least ' + (o.kind === 'column' ? 'one column' : 'two columns') + '. Check the table type', true); return; }
    if (!data.rows.length) { T('There are no data rows', true); return; }
    if (replace) {
      pushUndo(); var old = U.cur.data; data.kind = old.kind; closeOv(); U.cur.data = data; normalise(U.cur.data); drawGrid(); dirty(); T('Data replaced. Undo (Ctrl+Z) restores the old table.');
    } else await saveNew(($('iw-name').value || '').trim() || 'Imported data', ($('iw-pj').value || '').trim(), o.kind, data);
  }

  /* ---------- graphs ---------- */
  async function drawGraphPane() {
    var b = $('dlu-body'); if (!b) return;
    if (!U.graphs.length) { try { var g = await api('POST', '/api/datalab/graphs', { sheet_id: U.cur.id, name: 'Graph 1', spec: DL.defaultSpec(U.cur.data) }); U.graphs.push(g); U.gi = 0; var it = U.sheets.filter(function (x) { return x.id === U.cur.id; })[0]; if (it) it.graphs = 1; drawList(); } catch (e) { T('Could not start a graph: ' + errText(e), true); return; } }
    if (U.gi >= U.graphs.length) U.gi = 0;
    var gr = U.graphs[U.gi], sp = gr.spec, k = U.cur.data.kind, groups = DL.groupsOf(U.cur.data);
    function num(path, v, w) { return '<input type="number" step="any" data-k="' + path + '" value="' + (v == null ? '' : E(v)) + '" placeholder="auto" onchange="_dlu.setSpec(this)"' + (w ? ' style="width:' + w + 'px"' : '') + '>'; }
    function sel(path, val, opts) { return '<select data-k="' + path + '" onchange="_dlu.setSpec(this)">' + opts.map(function (o) { return '<option value="' + o[0] + '"' + (val === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select>'; }
    function chk(path, val, lab) { return '<label><input type="checkbox" data-k="' + path + '"' + (val ? ' checked' : '') + ' onchange="_dlu.setSpec(this)"> ' + lab + '</label>'; }
    var sx = sp.x || {}, sy = sp.y || {}, ctl = '<h4>Graph</h4><div class="dlu-row"><label>Title <input type="text" data-k="title" value="' + E(sp.title || '') + '" onchange="_dlu.setSpec(this)" style="width:190px"></label></div><div class="dlu-row"><label>Width ' + num('width', sp.width, 62) + '</label><label>Height ' + num('height', sp.height, 62) + '</label><label>Font ' + num('fontSize', sp.fontSize, 50) + '</label></div>' +
      '<h4>' + (k === 'xy' ? 'X axis' : 'Category axis') + '</h4>' + (k === 'xy' ? '<div class="dlu-row"><label>Title <input type="text" data-k="x.title" value="' + E(sx.title || '') + '" onchange="_dlu.setSpec(this)" style="width:190px"></label></div><div class="dlu-row"><label>Min ' + num('x.min', sx.min, 62) + '</label><label>Max ' + num('x.max', sx.max, 62) + '</label>' + sel('x.scale', sx.scale || 'linear', [['linear', 'Linear'], ['log10', 'Log10']]) + '</div>' : '<div class="hint" style="color:#8a7f72">Groups and rows are labelled from the table.</div>') +
      '<h4>Y axis</h4><div class="dlu-row"><label>Title <input type="text" data-k="y.title" value="' + E(sy.title || '') + '" onchange="_dlu.setSpec(this)" style="width:190px"></label></div><div class="dlu-row"><label>Min ' + num('y.min', sy.min, 62) + '</label><label>Max ' + num('y.max', sy.max, 62) + '</label>' + sel('y.scale', sy.scale || 'linear', [['linear', 'Linear'], ['log10', 'Log10']]) + '</div>' +
      '<h4>Data</h4><div class="dlu-row"><label>Error bars ' + sel('errorBars', sp.errorBars || 'sd', [['sd', 'SD'], ['sem', 'SEM'], ['ci95', '95% CI'], ['range', 'Range'], ['none', 'None']]) + '</label></div><div class="dlu-row">' + chk('showReplicates', sp.showReplicates, 'Show individual values') + '</div>' +
      (k === 'xy' ? '<div class="dlu-row">' + chk('showLine', sp.showLine !== false, 'Connect points') + chk('showSymbols', sp.showSymbols !== false, 'Symbols') + '</div>' : '') + (k === 'column' ? '<div class="dlu-row"><label>Style ' + sel('columnStyle', sp.columnStyle || 'bar', [['bar', 'Bars'], ['dots', 'Dots + mean']]) + '</label></div>' : '') +
      (k !== 'column' ? '<div class="dlu-row"><label>Legend ' + sel('legend', sp.legend || 'right', [['right', 'Right'], ['topright', 'Inside, top right'], ['none', 'None']]) + '</label></div>' : '') + '<h4>Groups</h4>';
    groups.forEach(function (g, i) {
      var st = DL.styleFor(sp, g.name, i), nm = E(g.name);
      ctl += '<div class="dlu-row"><input type="color" value="' + st.color + '" data-k="series.' + nm + '.color" onchange="_dlu.setSpec(this)" aria-label="Colour of ' + nm + '">' + (k === 'xy' ? sel('series.' + nm + '.symbol', st.symbol, DL.symbols.map(function (s) { return [s, s]; })) : '') + '<input type="text" data-k="series.' + nm + '.label" value="' + E(st.label) + '" onchange="_dlu.setSpec(this)" style="width:' + (k === 'xy' ? 90 : 150) + 'px" aria-label="Label of ' + nm + '">' + (k === 'xy' ? '<label title="Connect this group"><input type="checkbox" data-k="series.' + nm + '.line"' + (st.line ? ' checked' : '') + ' onchange="_dlu.setSpec(this)">line</label><label title="Filled symbols"><input type="checkbox" data-k="series.' + nm + '.filled"' + (st.filled ? ' checked' : '') + ' onchange="_dlu.setSpec(this)">fill</label>' : '') + '</div>';
    });
    b.innerHTML = '<div class="dlu-gwrap"><div class="dlu-ctl" id="dlu-ctl">' + ctl + '</div><div class="dlu-prevwrap"><div class="dlu-gtabs" id="dlu-gt"></div><div class="dlu-prev" id="dlu-prev"></div><div class="hint" id="dlu-notes" style="padding:0 14px;font-size:11.5px;color:#b0412f"></div><div class="dlu-exp" id="dlu-exp"></div></div></div>';
    drawGraphTabs(); drawPreview();
  }
  function drawGraphTabs() {
    var t = $('dlu-gt'), e = $('dlu-exp'); if (!t) return;
    t.innerHTML = U.graphs.map(function (g, i) { return '<button type="button" class="dlu-tab' + (i === U.gi ? ' on' : '') + '" onclick="_dlu.graph(' + i + ')" ondblclick="_dlu.renameGraph(' + i + ')" title="Double-click to rename">' + E(g.name) + '</button>'; }).join('') + '<button type="button" class="dlu-btn" onclick="_dlu.newGraph()">+ Graph</button><button type="button" class="dlu-btn" onclick="_dlu.delGraph()">Delete graph</button>';
    e.innerHTML = '<button type="button" class="dlu-btn" onclick="_dlu.exportSvg()">Export SVG</button><label style="font-size:12px;display:flex;gap:4px;align-items:center">PNG <select id="dlu-scale"><option value="2">2\u00d7</option><option value="3" selected>3\u00d7</option><option value="4">4\u00d7</option></select></label><button type="button" class="dlu-btn" onclick="_dlu.exportPng()">Export PNG</button><button type="button" class="dlu-btn" onclick="_dlu.copyPng()">Copy image</button><button type="button" class="dlu-btn pri" onclick="_dlu.toWorkflow()">Add to Workflow\u2026</button>';
  }
  function curSvg() { var g = U.graphs[U.gi]; return DL.render(U.cur.data, g.spec); }
  function drawPreview() { var p = $('dlu-prev'); if (!p || !U.graphs[U.gi]) return; var r = curSvg(); p.innerHTML = r.svg; var n = $('dlu-notes'); if (n) n.textContent = (r.notes || []).join(' \u00b7 '); }
  function setSpec(el) {
    var g = U.graphs[U.gi]; if (!g) return; var path = el.dataset.k, v;
    if (el.type === 'checkbox') v = el.checked; else if (el.type === 'number') v = el.value === '' ? null : parseFloat(el.value); else v = el.value;
    if (el.type === 'number' && v !== null && !isFinite(v)) v = null;
    if ((path === 'width' || path === 'height' || path === 'fontSize') && v === null) { T('That needs a number', true); return; }
    var parts = path.split('.'), o = g.spec; if (parts[0] === 'series') { var nm = parts.slice(1, -1).join('.'), key = parts[parts.length - 1]; o.series = o.series || {}; o.series[nm] = o.series[nm] || {}; o.series[nm][key] = v; }
    else { for (var i = 0; i < parts.length - 1; i++) { o[parts[i]] = o[parts[i]] || {}; o = o[parts[i]]; } o[parts[parts.length - 1]] = v; }
    drawPreview(); gdirty();
  }
  function fileName(ext) { var g = U.graphs[U.gi]; return (U.cur.name + ' - ' + g.name).replace(/[^\w\-. ]+/g, '_') + '.' + ext; }
  function download(blob, name) { var a = document.createElement('a'), url = URL.createObjectURL(blob); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(url); }, 4000); }
  function svgToPng(svg, w, h, scale) {
    return new Promise(function (res, rej) {
      var img = new Image(); img.onload = function () { var c = document.createElement('canvas'); c.width = Math.round(w * scale); c.height = Math.round(h * scale); var x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height); c.toBlob(function (b) { b ? res(b) : rej(new Error('The browser could not make the image')); }, 'image/png'); };
      img.onerror = function () { rej(new Error('The browser could not draw the graph')); }; img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    });
  }
  var WF = null;
  function postDialog(o) {   /* o: {name, project, caption, render: () => {svg, width, height}} */
    WF = o;
    overlay('<h3>Add to Workflow</h3><div class="f"><label>Day <input type="date" id="wf-day" value="' + today() + '"></label></div><div class="f"><label>Caption <input type="text" id="wf-cap" value="' + E(o.caption) + '" style="width:340px"></label></div>' + (o.project ? '<div class="f"><label><input type="checkbox" id="wf-tag" checked> Tag with the project \u201c' + E(o.project) + '\u201d (it then appears in that project\u2019s notebook)</label></div>' : '') +
      '<div class="hint">A picture of the graph as it is now is added to the end of that day\u2019s Workflow page.</div><div class="acts"><button type="button" class="dlu-btn" onclick="_dlu.closeOv()">Cancel</button><button type="button" class="dlu-btn pri" id="wf-go" onclick="_dlu.wfGo()">Add</button></div>');
  }
  function toWorkflow() { var g = U.graphs[U.gi]; if (!g) return; postDialog({ name: U.cur.name, project: U.cur.project, caption: g.name === 'Graph 1' ? U.cur.name : U.cur.name + ' \u2013 ' + g.name, render: curSvg }); }
  async function wfGo() {
    var o = WF, btn = $('wf-go'), day = $('wf-day').value, cap = $('wf-cap').value.trim() || o.caption, tag = $('wf-tag') && $('wf-tag').checked; if (!o) return; if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) { T('Choose a day', true); return; }
    btn.disabled = true;
    try {
      var r = o.render(), blob = await svgToPng(r.svg, r.width, r.height, 3), fd = new FormData(); fd.append('image', blob, 'datalab-graph.png');
      var up = await fetch('/api/workflow/image', { method: 'POST', body: fd }); var uj = await up.json(); if (!up.ok) throw new Error(uj.detail || up.status);
      var html = '<div class="wf-block wf-datalab"' + (tag ? ' data-groups="' + E(o.project) + '"' : '') + '><p><strong>' + E(cap) + '</strong> <span>(Data Lab: \u201c' + E(o.name) + '\u201d)</span></p><p><img src="' + uj.url + '" alt="' + E(cap) + '" width="' + Math.min(r.width, 560) + '"></p></div>';
      await api('POST', '/api/workflow/document/append', { date: day, html: html, tab: 'workflow' }); closeOv(); T('Added to the Workflow page of ' + day);
    } catch (e) { btn.disabled = false; T('Could not add it: ' + errText(e), true); }
  }

  /* ---------- the handlers ---------- */
  var G = window._dlu = {
    closeOv: closeOv, newTable: newTable, createTable: createTable, importOpen: importOpen, importText: importText, pasteOpen: pasteOpen, importGo: importGo, undo: undo, setSpec: setSpec, wfGo: wfGo,
    open: function (id) { U.tab = U.tab || 'data'; openSheet(id); },
    search: function (v) { U.q = v; drawList(); },
    tab: function (t) { flush(); U.tab = t; drawMain(); },
    rename: async function (v) { v = v.trim(); if (!v) { $('dlu-nm').value = U.cur.name; return; } try { var r = await api('PUT', '/api/datalab/sheets/' + U.cur.id, { name: v }); U.cur.name = r.name; var it = U.sheets.filter(function (x) { return x.id === U.cur.id; })[0]; if (it) it.name = r.name; drawList(); stat('Saved \u2713'); } catch (e) { T(errText(e), true); } },
    setProject: async function (v) { try { var r = await api('PUT', '/api/datalab/sheets/' + U.cur.id, { project: v.trim() }); U.cur.project = r.project; var it = U.sheets.filter(function (x) { return x.id === U.cur.id; })[0]; if (it) it.project = r.project; drawList(); stat('Saved \u2713'); } catch (e) { T(errText(e), true); } },
    duplicate: async function () { flush(); try { var s = await api('POST', '/api/datalab/sheets/' + U.cur.id + '/duplicate'); U.sheets.unshift({ id: s.id, name: s.name, project: s.project, kind: s.kind, updated: s.updated, graphs: 0 }); await openSheet(s.id); T('Duplicated'); } catch (e) { T(errText(e), true); } },
    remove: async function () { if (!confirm('Delete the table \u201c' + U.cur.name + '\u201d and its graphs? This cannot be undone.')) return; try { await api('DELETE', '/api/datalab/sheets/' + U.cur.id); U.sheets = U.sheets.filter(function (x) { return x.id !== U.cur.id; }); U.cur = null; U.graphs = []; drawList(); if (U.sheets.length) await openSheet(U.sheets[0].id); else drawMain(); } catch (e) { T(errText(e), true); } },
    addRows: function (n) { pushUndo(); var d = U.cur.data; if (d.rows.length + n > 20000) { T('That is more than 20 000 rows', true); return; } for (var i = 0; i < n; i++) d.rows.push(blankRow()); drawGrid(); dirty(); },
    insertRow: function () { var q = range(), d = U.cur.data; pushUndo(); d.rows.splice(q.r0, 0, blankRow()); drawGrid(); dirty(); },
    delRows: function () { var q = range(), d = U.cur.data; if (d.rows.length - (q.r1 - q.r0 + 1) < 1) { T('A table needs at least one row', true); return; } pushUndo(); d.rows.splice(q.r0, q.r1 - q.r0 + 1); U.sel = { r0: Math.min(q.r0, d.rows.length - 1), c0: q.c0, r1: Math.min(q.r0, d.rows.length - 1), c1: q.c0, ar: Math.min(q.r0, d.rows.length - 1), ac: q.c0 }; drawGrid(); dirty(); },
    addGroup: function () { var d = U.cur.data, k = d.kind, seg = groupAt(U.sel.ac), n = k === 'column' ? 1 : (seg ? seg.c1 - seg.c0 + 1 : 3), nm = uniqueName(k === 'column' ? 'Column' : 'Group'), cols = []; pushUndo(); for (var i = 0; i < n; i++) cols.push({ role: 'y', group: nm }); insertCols(d.cols.length, cols); drawGrid(); dirty(); },
    addRep: function (dir) { var d = U.cur.data, seg = groupAt(U.sel.ac); if (!seg) { T('Select a cell in the group first', true); return; } if (dir > 0) { pushUndo(); insertCols(seg.c1 + 1, [{ role: 'y', group: seg.group }]); } else { if (seg.c1 === seg.c0) { T('A group needs at least one column', true); return; } pushUndo(); d.cols.splice(seg.c1, 1); d.rows.forEach(function (r) { r.splice(seg.c1, 1); }); } U.sel = { r0: U.sel.ar, c0: Math.min(seg.c0, d.cols.length - 1), r1: U.sel.ar, c1: Math.min(seg.c0, d.cols.length - 1), ar: U.sel.ar, ac: Math.min(seg.c0, d.cols.length - 1) }; drawGrid(); dirty(); },
    delGroup: function () { var d = U.cur.data, seg = groupAt(U.sel.ac); if (!seg) { T('Select a cell in the group first', true); return; } if (DL.groupsOf(d).length < 2) { T('A table needs at least one group', true); return; } if (!confirm('Delete ' + (d.kind === 'column' ? 'the column' : 'the group') + ' \u201c' + seg.group + '\u201d and its data?')) return; pushUndo(); var n = seg.c1 - seg.c0 + 1; d.cols.splice(seg.c0, n); d.rows.forEach(function (r) { r.splice(seg.c0, n); }); var c = Math.min(seg.c0, d.cols.length - 1); U.sel = { r0: 0, c0: c, r1: 0, c1: c, ar: 0, ac: c }; drawGrid(); dirty(); },
    graph: function (i) { flush(); U.gi = i; drawGraphPane(); },
    newGraph: async function () { flush(); try { var g = await api('POST', '/api/datalab/graphs', { sheet_id: U.cur.id, name: 'Graph ' + (U.graphs.length + 1), spec: JSON.parse(JSON.stringify(U.graphs[U.gi] ? U.graphs[U.gi].spec : DL.defaultSpec(U.cur.data))) }); U.graphs.push(g); U.gi = U.graphs.length - 1; var it = U.sheets.filter(function (x) { return x.id === U.cur.id; })[0]; if (it) it.graphs = U.graphs.length; drawList(); drawGraphPane(); } catch (e) { T(errText(e), true); } },
    renameGraph: async function (i) { var n = prompt('Graph name', U.graphs[i].name); if (!n || !n.trim()) return; try { var g = await api('PUT', '/api/datalab/graphs/' + U.graphs[i].id, { name: n.trim() }); U.graphs[i].name = g.name; drawGraphTabs(); } catch (e) { T(errText(e), true); } },
    delGraph: async function () { var g = U.graphs[U.gi]; U.gp = null; clearTimeout(U.gsaveT); U.gsaveT = null; if (!g || !confirm('Delete the graph \u201c' + g.name + '\u201d?')) return; try { await api('DELETE', '/api/datalab/graphs/' + g.id); U.graphs.splice(U.gi, 1); U.gi = 0; var it = U.sheets.filter(function (x) { return x.id === U.cur.id; })[0]; if (it) it.graphs = U.graphs.length; drawList(); drawGraphPane(); } catch (e) { T(errText(e), true); } },
    exportSvg: function () { download(new Blob([curSvg().svg], { type: 'image/svg+xml' }), fileName('svg')); },
    exportPng: async function () { var r = curSvg(); try { download(await svgToPng(r.svg, r.width, r.height, +($('dlu-scale') || {}).value || 3), fileName('png')); } catch (e) { T(errText(e), true); } },
    copyPng: async function () { var r = curSvg(); try { var b = await svgToPng(r.svg, r.width, r.height, 3); if (!(navigator.clipboard && window.ClipboardItem)) { T('This browser cannot copy images. Use Export PNG', true); return; } await navigator.clipboard.write([new ClipboardItem({ 'image/png': b })]); T('Image copied'); } catch (e) { T('Could not copy: ' + errText(e), true); } },
    toWorkflow: toWorkflow
  };
  window._dluApi = { U: U, HOOK: HOOK, T: T, E: E, $: $, errText: errText, today: today, drawList: drawList, drawMain: drawMain, overlay: overlay, closeOv: closeOv, download: download, svgToPng: svgToPng, postDialog: postDialog, ls: ls, stat: stat };
  registerView('datalab', renderDatalab, { wide: true });
})();
/* END (datalab) */
