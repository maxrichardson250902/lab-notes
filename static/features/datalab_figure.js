/* BEGIN (datalab-figure) */
/* Data Lab figures (datalab-figure v1): a multi-panel figure made from graphs of any of your tables, with panel letters, exported as SVG / PNG, copied, printed (save as PDF from the print
   dialog) or posted to Workflow. A figure stores only its layout (features/datalab_figure); the picture is drawn from the current data and graph settings every time, so it never goes stale.
   Layout and nesting are in datalab_figure_core.js (checked in tests/dl_figure.js). Plugs in through window._dluApi.HOOK (list, load, modes). A panel is a graph of a table or the Curves graph
   of a plate run (drawn with DL.plate.render and that run's saved settings). */
(function () {
  if (typeof DL === 'undefined' || !DL.figure || typeof _dluApi === 'undefined' || !_dluApi.HOOK || !_dluApi.HOOK.modes) { if (window.console) console.warn('datalab-figure: not installed, Data Lab was not found'); return; }
  var A = _dluApi, U = A.U, E = A.E, $ = A.$, T = A.T, HOOK = A.HOOK, F = DL.figure;
  var FG = { list: [], cur: null, cache: { sheets: {}, graphs: {}, plates: {} }, plateList: null, saveT: null, tok: 0, render: null, ps: null, src: 'graph' };

  function css() {
    if ($('dlg-css')) return;
    var s = document.createElement('style'); s.id = 'dlg-css';
    s.textContent = '.dlg-prev{flex:1;overflow:auto;padding:12px 16px}.dlg-prev svg{max-width:100%;height:auto;border:1px solid #e8e2d8;background:#fff}.dlg-pl{list-style:none;margin:4px 0 8px;padding:0}.dlg-pl li{display:flex;align-items:center;gap:4px;margin:3px 0;font-size:12.5px}.dlg-pl .n{font-weight:700;width:18px}.dlg-pl .t{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
      '.dlg-hint{font-size:11.5px;color:#8a7f72;margin:3px 0 6px;line-height:1.35}.dlg-act{padding:0 16px 14px;display:flex;gap:6px;flex-wrap:wrap;align-items:center}';
    document.head.appendChild(s);
  }
  function stat(t) { A.stat && A.stat(t); }

  /* ---------- sidebar and restore ---------- */
  function listHtml(q) {
    q = (q || '').toLowerCase(); var items = FG.list.filter(function (f) { return !q || (f.name + ' ' + (f.project || '')).toLowerCase().indexOf(q) >= 0; });
    return '<div class="dlu-sec">Figures <button type="button" class="dlu-btn" style="float:right;padding:0 7px" onclick="_dlg.create()" aria-label="New figure">+ New</button></div>' +
      (items.length ? items.map(function (f) { return '<div class="dlu-item' + (U.mode === 'figure' && FG.cur && FG.cur.id === f.id ? ' on' : '') + '" tabindex="0" role="button" onclick="_dlg.open(' + f.id + ')" onkeydown="if(event.key===\'Enter\')_dlg.open(' + f.id + ')">' + E(f.name) + '<small>Figure \u00b7 ' + f.panels + ' panel' + (f.panels === 1 ? '' : 's') + (f.project ? ' \u00b7 ' + E(f.project) : '') + '</small></div>'; }).join('') : '<div style="padding:4px 10px 8px;color:#8a7f72;font-size:12px">No figures yet.</div>');
  }
  var prevList = HOOK.list, prevLoad = HOOK.load;
  HOOK.list = function (q) { return (prevList ? prevList(q) : '') + listHtml(q); };
  HOOK.load = async function () {
    var h = prevLoad ? await prevLoad() : false;
    try { FG.list = (await api('GET', '/api/datalab/figures')).items || []; } catch (e) { FG.list = []; }
    if (h) return true;
    var last = parseInt(A.ls('dlu_figure') || '', 10);
    if (A.ls('dlu_mode') === 'figure' && FG.list.some(function (f) { return f.id === last; })) { await open(last, true); return true; }
    return false;
  };
  async function open(id, quiet) {
    if (FG.saveT) await saveNow();
    try { FG.cur = await api('GET', '/api/datalab/figures/' + id); } catch (e) { T('Could not open that figure: ' + A.errText(e), true); return; }
    FG.cache = { sheets: {}, graphs: {}, plates: {} }; FG.plateList = null; U.mode = 'figure'; U.cur = null; A.ls('dlu_mode', 'figure'); A.ls('dlu_figure', String(id));
    if (!quiet) { A.drawList(); A.drawMain(); A.autoCollapse && A.autoCollapse(); }
  }
  function sync() { var it = FG.list.filter(function (f) { return f.id === FG.cur.id; })[0]; if (it) { it.name = FG.cur.name; it.project = FG.cur.project; it.panels = FG.cur.spec.panels.length; } A.drawList(); }
  function dirty() { stat('Unsaved\u2026'); clearTimeout(FG.saveT); FG.saveT = setTimeout(saveNow, 600); }
  async function saveNow() {
    clearTimeout(FG.saveT); FG.saveT = null; if (!FG.cur) return;
    try { var r = await api('PUT', '/api/datalab/figures/' + FG.cur.id, { name: FG.cur.name, project: FG.cur.project, spec: FG.cur.spec }); FG.cur.updated = r.updated; sync(); stat('Saved \u2713'); } catch (e) { stat(''); T('Could not save the figure: ' + A.errText(e), true); }
  }

  /* ---------- data for the panels ---------- */
  async function getSheet(id) { if (!(id in FG.cache.sheets)) { try { FG.cache.sheets[id] = await api('GET', '/api/datalab/sheets/' + id); } catch (e) { FG.cache.sheets[id] = null; } } return FG.cache.sheets[id]; }
  async function getGraphs(id) { if (!(id in FG.cache.graphs)) { try { FG.cache.graphs[id] = (await api('GET', '/api/datalab/sheets/' + id + '/graphs')).items || []; } catch (e) { FG.cache.graphs[id] = []; } } return FG.cache.graphs[id]; }
  async function getPlate(id) { if (!(id in FG.cache.plates)) { try { FG.cache.plates[id] = await api('GET', '/api/datalab/plates/' + id); } catch (e) { FG.cache.plates[id] = null; } } return FG.cache.plates[id]; }
  function panelName(p) { if (p.plate_id != null) { var pl = FG.cache.plates[p.plate_id]; return pl ? 'Plate \u2013 ' + pl.name + ' (curves)' : 'Missing plate run'; } var sh = FG.cache.sheets[p.sheet_id], gs = FG.cache.graphs[p.sheet_id], g = gs && gs.filter(function (x) { return x.id === p.graph_id; })[0]; return sh && g ? sh.name + ' \u2013 ' + g.name : 'Missing graph'; }

  /* ---------- main area ---------- */
  function main() {
    if (!FG.cur) return false; css(); var m = $('dlu-main'), f = FG.cur;
    m.innerHTML = '<div class="dlu-head"><input class="dlu-name" id="fg-nm" value="' + E(f.name) + '" aria-label="Figure name" onchange="_dlg.rename(this.value)"><input id="fg-pj" list="global-projects" placeholder="Project" value="' + E(f.project || '') + '" aria-label="Project" style="width:150px" onchange="_dlg.project(this.value)">' +
      '<span class="hint" style="font-size:11.5px;color:#8a7f72">Figure</span><button type="button" class="dlu-btn danger" onclick="_dlg.remove()">Delete</button><span id="dlu-saved" style="font-size:11.5px;color:#8a7f72" aria-live="polite"></span></div>' +
      '<div class="dlu-body" id="dlu-body"><div class="dlu-gwrap"><div class="dlu-ctl" id="fg-ctl"></div><div class="dlu-prevwrap"><div class="dlg-prev" id="fg-prev"></div><div class="dlg-act" id="fg-act"></div></div></div></div>';
    drawCtl(); drawPrev(); return true;
  }
  function sel(k, val, opts) { return '<select data-k="' + k + '" onchange="_dlg.set(this)">' + opts.map(function (o) { return '<option value="' + E(o[0]) + '"' + (String(val) === String(o[0]) ? ' selected' : '') + '>' + E(o[1]) + '</option>'; }).join('') + '</select>'; }
  function drawCtl() {
    var c = $('fg-ctl'); if (!c || !FG.cur) return; var sp = Object.assign(F.defaults(), FG.cur.spec), h = '';
    h += '<h4>Layout</h4><div class="dlu-row"><label>Columns ' + sel('cols', sp.cols, [1, 2, 3, 4, 5, 6].map(function (n) { return [n, n]; })) + '</label><label>Gap <input type="number" min="0" max="200" step="2" data-k="gap" value="' + E(sp.gap) + '" style="width:60px" onchange="_dlg.set(this)"></label></div>';
    h += '<div class="dlu-row"><label>Margin <input type="number" min="0" max="200" step="2" data-k="margin" value="' + E(sp.margin) + '" style="width:60px" onchange="_dlg.set(this)"></label><label>Align ' + sel('align', sp.align, [['top', 'Top'], ['center', 'Centre']]) + '</label></div>';
    h += '<div class="dlu-row"><label>Panel letters ' + sel('labels', sp.labels, [['upper', 'A B C'], ['lower', 'a b c'], ['none', 'None']]) + '</label><label>Size <input type="number" min="6" max="72" step="1" data-k="labelSize" value="' + E(sp.labelSize) + '" style="width:56px" onchange="_dlg.set(this)"></label></div>';
    h += '<div class="dlu-row"><label>Output size \u00d7 <input type="number" min="0.25" max="8" step="0.25" data-k="scale" value="' + E(sp.scale) + '" style="width:64px" onchange="_dlg.set(this)"></label></div><div class="dlg-hint">Each panel keeps the size of its graph; change a graph\u2019s width and height in its own Graph tab.</div>';
    var ps = sp.panels || [];
    h += '<h4>Panels (' + ps.length + ')</h4>' + (ps.length ? '<ul class="dlg-pl">' + ps.map(function (p, i) { return '<li><span class="n">' + E(F.letter(i, sp.labels === 'none' ? 'upper' : sp.labels)) + '</span><span class="t" title="' + E(panelName(p)) + '">' + E(panelName(p)) + '</span><button type="button" class="dlu-btn" onclick="_dlg.move(' + i + ',-1)" aria-label="Move up"' + (i === 0 ? ' disabled' : '') + '>\u2191</button><button type="button" class="dlu-btn" onclick="_dlg.move(' + i + ',1)" aria-label="Move down"' + (i === ps.length - 1 ? ' disabled' : '') + '>\u2193</button><button type="button" class="dlu-btn" onclick="_dlg.drop(' + i + ')" aria-label="Remove panel">\u00d7</button></li>'; }).join('') + '</ul>' : '<div class="dlg-hint">No panels yet. Add a graph below.</div>');
    var plates = DL.plate;
    h += '<h4>Add a panel</h4>' + (plates ? '<div class="dlu-row"><label>From <select data-k="_src" onchange="_dlg.src(this.value)"><option value="graph"' + (FG.src === 'graph' ? ' selected' : '') + '>A graph of a table</option><option value="plate"' + (FG.src === 'plate' ? ' selected' : '') + '>The curves of a plate run</option></select></label></div>' : '');
    if (plates && FG.src === 'plate') h += '<div class="dlu-row"><label>Plate run <select id="fg-pl"><option value="">Loading\u2026</option></select></label><button type="button" class="dlu-btn pri" id="fg-addp" onclick="_dlg.addPlate()" disabled>Add</button></div><div class="dlg-hint">Drawn with the plate run\u2019s own settings (blank, normalisation, groups shown, appearance); change them in the plate\u2019s Curves tab, then Refresh.</div>';
    else h += '<div class="dlu-row"><label>Table <select id="fg-st" onchange="_dlg.pickTable(this.value)"><option value="">Choose\u2026</option>' + U.sheets.map(function (s) { return '<option value="' + s.id + '"' + (s.id === FG.ps ? ' selected' : '') + '>' + E(s.name) + (s.graphs ? '' : ' (no graph)') + '</option>'; }).join('') + '</select></label></div><div class="dlu-row"><label>Graph <select id="fg-gs" disabled><option value="">\u2014</option></select></label><button type="button" class="dlu-btn pri" id="fg-add" onclick="_dlg.add()" disabled>Add</button></div><div class="dlg-hint">Panels come from the Graph tab of any table. A table without a graph has nothing to add.</div>';
    c.innerHTML = h; if (FG.src === 'plate' && DL.plate) window._dlg.fillPlates(); else if (FG.ps) window._dlg.pickTable(String(FG.ps));
  }
  async function drawPrev() {
    var el = $('fg-prev'); if (!el || !FG.cur) return; var tok = ++FG.tok, sp = FG.cur.spec, rs = [];
    if (!(sp.panels || []).length) { el.innerHTML = '<div style="color:#8a7f72;padding:30px 10px;text-align:center">Add graphs from the left to build the figure.</div>'; FG.render = null; drawAct(); return; }
    for (var i = 0; i < sp.panels.length; i++) {
      var p = sp.panels[i]; if (p.plate_id != null) { try { var pl = await getPlate(p.plate_id); rs.push(pl && DL.plate ? DL.plate.render(pl, DL.plate.merge(pl, pl.settings)) : { missing: true }); } catch (e) { rs.push({ missing: true }); } if (tok !== FG.tok) return; continue; }
      try { var sh = await getSheet(p.sheet_id), gs = await getGraphs(p.sheet_id), g = gs.filter(function (x) { return x.id === p.graph_id; })[0]; rs.push(sh && g ? DL.render(sh.data, g.spec) : { missing: true }); } catch (e) { rs.push({ missing: true }); }
      if (tok !== FG.tok) return;
    }
    FG.render = F.compose(sp, rs); el.innerHTML = FG.render.svg; drawCtl(); drawAct();
  }
  function drawAct() {
    var a = $('fg-act'); if (!a) return; var has = !!FG.render;
    var dis = has ? '' : ' disabled';
    a.innerHTML = '<span class="grp"><button type="button" class="dlu-btn" onclick="_dlg.svg()"' + dis + '>Export SVG</button><label style="font-size:12px;display:flex;gap:4px;align-items:center">PNG <select id="fg-png"><option>1</option><option>2</option><option selected>3</option><option>4</option></select></label><button type="button" class="dlu-btn" onclick="_dlg.png()"' + dis + '>Export PNG</button>' + (window._dlx ? '<button type="button" class="dlu-btn" onclick="_dlx.openFigure()"' + dis + ' title="Export at a journal\'s width in mm and resolution in dpi">Journal size\u2026</button>' : '') + '<button type="button" class="dlu-btn" onclick="_dlg.print()"' + dis + '>Print / save as PDF</button></span>' +
      '<span class="grp"><button type="button" class="dlu-btn" onclick="_dlg.copy()"' + dis + '>Copy image</button><button type="button" class="dlu-btn pri" onclick="_dlg.workflow()"' + dis + '>Add to Workflow\u2026</button><button type="button" class="dlu-btn" onclick="_dlg.refresh()">Refresh</button></span>' +
      '<span class="dlg-hint" style="flex-basis:100%">Print: choose \u201cSave as PDF\u201d as the printer in the dialog; the figure stays vector. Panels follow the current data and graph settings; Refresh re-reads them.</span>';
  }
  function fileBase() { return String(FG.cur.name).replace(/[\\/:*?"<>|]/g, '_').trim() || 'figure'; }

  /* ---------- actions ---------- */
  window._dlg = {
    current: function () { return FG.render ? { svg: FG.render.svg, name: fileBase() } : null; },   /* used by the journal-size dialog */
    open: function (id) { open(id); },
    create: async function () {
      try { var r = await api('POST', '/api/datalab/figures', { name: 'Figure ' + (FG.list.length + 1), spec: F.defaults() }); FG.list.unshift({ id: r.id, name: r.name, project: r.project, panels: 0, updated: r.updated }); await open(r.id); } catch (e) { T('Could not make a figure: ' + A.errText(e), true); }
    },
    rename: function (v) { v = v.trim(); if (!v) { $('fg-nm').value = FG.cur.name; return; } FG.cur.name = v; sync(); dirty(); },
    project: function (v) { FG.cur.project = v.trim(); sync(); dirty(); },
    remove: async function () {
      if (!confirm('Delete the figure \u201c' + FG.cur.name + '\u201d? The tables and graphs it is made from are not touched.')) return;
      try { await api('DELETE', '/api/datalab/figures/' + FG.cur.id); FG.list = FG.list.filter(function (x) { return x.id !== FG.cur.id; }); FG.cur = null; U.mode = 'sheet'; A.ls('dlu_mode', 'sheet'); A.drawList(); if (U.sheets.length) _dlu.open(U.sheets[0].id); else A.drawMain(); } catch (e) { T(A.errText(e), true); }
    },
    set: function (el) {
      var k = el.dataset.k, v = el.type === 'number' ? parseFloat(el.value) : el.value; if (el.type === 'number' && !isFinite(v)) { drawCtl(); return; } if (k === 'cols') v = parseInt(v, 10);
      FG.cur.spec[k] = v; dirty(); drawPrev();
    },
    src: function (v) { FG.src = v; drawCtl(); },
    fillPlates: async function () {
      var sel = $('fg-pl'), add = $('fg-addp'); if (!sel) return; if (!FG.plateList) { try { FG.plateList = (await api('GET', '/api/datalab/plates')).items || []; } catch (e) { FG.plateList = []; } }
      sel = $('fg-pl'); add = $('fg-addp'); if (!sel) return; sel.innerHTML = FG.plateList.length ? FG.plateList.map(function (p) { return '<option value="' + p.id + '">' + E(p.name) + '</option>'; }).join('') : '<option value="">(no plate runs yet)</option>'; add.disabled = !FG.plateList.length;
    },
    addPlate: function () { var id = parseInt(($('fg-pl') || {}).value, 10); if (!(id > 0)) return; FG.cur.spec.panels = (FG.cur.spec.panels || []).concat([{ plate_id: id }]); if (FG.cur.spec.panels.length > 24) { T('A figure holds at most 24 panels', true); FG.cur.spec.panels.pop(); return; } dirty(); sync(); drawCtl(); drawPrev(); },
    pickTable: async function (id) {
      FG.ps = id ? parseInt(id, 10) : null; var gs = $('fg-gs'), add = $('fg-add'); if (!gs || !add) return; if (!id) { gs.innerHTML = '<option value="">\u2014</option>'; gs.disabled = true; add.disabled = true; return; }
      var list = await getGraphs(parseInt(id, 10));
      gs.innerHTML = list.length ? list.map(function (g) { return '<option value="' + g.id + '">' + E(g.name) + '</option>'; }).join('') : '<option value="">(no graph in this table)</option>'; gs.disabled = !list.length; add.disabled = !list.length;
    },
    add: function () {
      var sid = parseInt($('fg-st').value, 10), gid = parseInt($('fg-gs').value, 10); if (!(sid > 0) || !(gid > 0)) return;
      FG.cur.spec.panels = (FG.cur.spec.panels || []).concat([{ sheet_id: sid, graph_id: gid }]); if (FG.cur.spec.panels.length > 24) { T('A figure holds at most 24 panels', true); FG.cur.spec.panels.pop(); return; } dirty(); sync(); drawCtl(); drawPrev();
    },
    drop: function (i) { FG.cur.spec.panels.splice(i, 1); dirty(); sync(); drawCtl(); drawPrev(); },
    move: function (i, d) { var a = FG.cur.spec.panels, j = i + d; if (j < 0 || j >= a.length) return; var t = a[i]; a[i] = a[j]; a[j] = t; dirty(); drawCtl(); drawPrev(); },
    refresh: function () { FG.cache = { sheets: {}, graphs: {}, plates: {} }; FG.plateList = null; drawPrev(); },
    svg: function () { if (FG.render) A.download(new Blob([FG.render.svg], { type: 'image/svg+xml' }), fileBase() + '.svg'); },
    png: async function () { var r = FG.render; if (!r) return; try { A.download(await A.svgToPng(r.svg, r.width, r.height, +($('fg-png') || {}).value || 3), fileBase() + '.png'); } catch (e) { T(A.errText(e), true); } },
    copy: async function () { var r = FG.render; if (!r) return; try { var b = await A.svgToPng(r.svg, r.width, r.height, 3); if (!(navigator.clipboard && window.ClipboardItem)) { T('This browser cannot copy images. Use Export PNG', true); return; } await navigator.clipboard.write([new ClipboardItem({ 'image/png': b })]); T('Image copied'); } catch (e) { T('Could not copy: ' + A.errText(e), true); } },
    print: function () {
      var r = FG.render; if (!r) return; var w = window.open('', '_blank');
      if (!w) { T('The browser blocked the print window. Allow pop-ups for this site, or use Export SVG', true); return; }
      w.document.write('<!doctype html><html><head><meta charset="utf-8"><title>' + E(FG.cur.name) + '</title><style>@page{margin:10mm}html,body{margin:0;background:#fff}svg{max-width:100%;height:auto;display:block}</style></head><body>' + r.svg + '</body></html>'); w.document.close(); w.focus(); setTimeout(function () { try { w.print(); } catch (e) { /* the user can print from the window */ } }, 300);
    },
    workflow: function () { if (FG.render) A.postDialog({ name: FG.cur.name, project: FG.cur.project, caption: FG.cur.name, render: function () { return { svg: FG.render.svg, width: FG.render.width, height: FG.render.height }; } }); }
  };
  HOOK.modes.figure = { main: main };
})();
/* END (datalab-figure) */
