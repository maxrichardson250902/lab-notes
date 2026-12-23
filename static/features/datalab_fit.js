/* BEGIN (datalab-fit) */
/* Data Lab curve fitting, UI (datalab-fit v1): the Fit tab of an XY table. Choose the groups, a model (built in, or your own equation), weights, a transform, initial values / bounds /
   fixed values, then fit: every group is fitted with the same model. Results: parameters with SE and confidence intervals, goodness of fit, derived quantities (growth models: mu_max, lag,
   doubling time), the curve with a confidence band over your data, residuals, a comparison with a second model (AICc, F test). Each fit is saved with its settings and the numbers it used, and
   the table-changed warning works as in Analyze. Fitted curves go onto a graph (spec.curves, drawn by DL.render). The maths is in features/datalab_fit (scipy; tests/t_fit.py).
   Plugs in through window._dluApi.HOOK.tabs. */
(function () {
  if (typeof DL === 'undefined' || typeof _dluApi === 'undefined' || !_dluApi.HOOK || !_dluApi.HOOK.tabs) { if (window.console) console.warn('datalab-fit: not installed, Data Lab was not found'); return; }
  var A = _dluApi, U = A.U, E = A.E, $ = A.$, T = A.T, HOOK = A.HOOK;
  var F = { sheetId: null, list: [], ai: -1, spec: null, result: null, busy: false, err: '', models: null, names: [], exprErr: '', showRes: false };

  function css() {
    if ($('dlf-css')) return;
    var s = document.createElement('style'); s.id = 'dlf-css';
    s.textContent = ['.dlf-res{flex:1;overflow:auto;padding:10px 16px 16px;color:#4a4139;font-size:13px}.dlf-res h3{margin:0 0 2px;font-size:15px}.dlf-res h5{margin:14px 0 4px;font-size:12px;color:#6a5f52;text-transform:uppercase;letter-spacing:.04em}',
      '.dlf-meta{font-size:11.5px;color:#8a7f72;margin:2px 0 8px}.dlf-tw{overflow-x:auto;max-width:100%}.dlf-t{border-collapse:collapse;font-size:12.5px;margin:4px 0 6px}.dlf-t th,.dlf-t td{border:1px solid #e8e2d8;padding:3px 7px;text-align:left;white-space:nowrap}',
      '.dlf-t th{background:#f4efe6;font-weight:600;color:#6a5f52}.dlf-t td.n{text-align:right;font-variant-numeric:tabular-nums}',
      '.dlf-t tr:nth-child(even) td{background:#fcfaf6}.dlf-t tr:hover td{background:#f4efe6}.dlf-t td:first-child,.dlf-t th:first-child{position:sticky;left:0;z-index:1;background:#fff}.dlf-t th:first-child{background:#f4efe6}.dlf-t tr:nth-child(even) td:first-child{background:#fcfaf6}.dlf-t tr:hover td:first-child{background:#f4efe6}',
      '.dlf-warn{background:#fbeeea;border:1px solid #e8c9c0;color:#8a3a2b;padding:6px 10px;border-radius:5px;font-size:12.5px;margin:0 0 8px;display:flex;gap:8px;align-items:center;flex-wrap:wrap}',
      '.dlf-amber{background:#fdf6e3;border:1px solid #ecd9a0;color:#7a5d12;padding:5px 9px;border-radius:5px;font-size:12px;margin:3px 0}',
      '.dlf-note{font-size:12px;color:#6a5f52;margin:2px 0}.dlf-pick{max-height:150px;overflow:auto;border:1px solid #e8e2d8;border-radius:4px;padding:4px 6px;background:#fff}.dlf-pick label{display:flex;gap:5px;align-items:center;margin:1px 0;font-size:12.5px}',
      '.dlf-box{border:1px solid #e1dacb;border-radius:6px;padding:8px 10px;margin:12px 0;background:#fdfcf9}.dlf-box h5{margin-top:0}.dlf-empty{color:#8a7f72;padding:30px 10px;text-align:center}.dlf-hint{font-size:11.5px;color:#8a7f72;margin:3px 0 6px;line-height:1.35}',
      '.dlf-ptab{border-collapse:collapse;font-size:12px}.dlf-ptab td,.dlf-ptab th{padding:1px 3px;text-align:left;font-weight:400}.dlf-ptab input{width:46px!important;padding:2px 3px!important;font-size:11.5px!important}.dlf-svg svg{max-width:100%;height:auto;border:1px solid #e8e2d8;background:#fff}',
      '.dlf-res details{margin:6px 0;border:1px solid #e8e2d8;border-radius:5px;padding:4px 8px}.dlf-res summary{cursor:pointer;font-weight:600;font-size:12.5px}'].join('\n');
    document.head.appendChild(s);
  }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function defaults() { return { model: 'exp_plateau', expr: '', groups: null, data: 'replicates', weights: 'none', transform: 'none', params: {}, alpha: 0.05, band: true, cmp: { on: false, model: 'mm', expr: '', nested: false }, gt: { on: false, test: null, all: true } }; }

  /* ---------- numbers ---------- */
  function fmt(v) { if (v == null) return '\u2014'; if (typeof v === 'string') return E(v); if (v === 0) return '0'; var a = Math.abs(v); if (a >= 1e6 || a < 1e-3) return v.toExponential(3).replace('e+', 'e'); return String(parseFloat(v.toPrecision(4))); }
  function fmtP(p) { if (p == null) return '\u2014'; return p < 0.0001 ? '<0.0001' : p.toFixed(4); }
  function pct(a) { return String(parseFloat((100 * (1 - a)).toFixed(2))); }

  /* ---------- the table as groups of points ---------- */
  function groupsFrom(d, sp, all) {
    var gs = DL.groupsOf(d), xc = -1, out = [];
    d.cols.forEach(function (c, i) { if (c.role === 'x' && xc < 0) xc = i; });
    gs.forEach(function (g) {
      var xs = [], ys = [];
      (d.rows || []).forEach(function (r) {
        var x = DL.parseNum(r[xc]); if (x === null) return; var v = g.cols.map(function (c) { return DL.parseNum(r[c]); }).filter(function (q) { return q !== null; });
        if (!v.length) return;
        if (sp.data === 'means') { xs.push(x); ys.push(v.reduce(function (a, b) { return a + b; }, 0) / v.length); } else v.forEach(function (q) { xs.push(x); ys.push(q); });
      });
      if (xs.length) out.push({ name: g.name || 'Group', x: xs, y: ys });
    });
    if (all || !sp.groups) return out;
    return out.filter(function (g) { return sp.groups.indexOf(g.name) >= 0; });
  }
  function subSheet(d, names) {   /* the same table with only these groups (for the preview graph) */
    var keep = [], xc = -1; d.cols.forEach(function (c, i) { if (c.role === 'x' && xc < 0) xc = i; });
    d.cols.forEach(function (c, i) { if (i === xc || (c.role === 'y' && names.indexOf(c.group == null ? '' : String(c.group)) >= 0)) keep.push(i); });
    return { kind: 'xy', xTitle: d.xTitle, yTitle: d.yTitle, cols: keep.map(function (i) { return d.cols[i]; }), rows: d.rows.map(function (r) { return keep.map(function (i) { return r[i]; }); }) };
  }

  /* ---------- loading and saving ---------- */
  function minfo(k) { return (F.models || []).filter(function (m) { return m.key === k; })[0]; }
  function names(sp) { var m = minfo(sp.model); return sp.model === 'custom' ? F.names : (m ? m.params : []); }
  async function readExpr(sp) {
    F.exprErr = ''; F.names = []; if (!sp.expr || !sp.expr.trim()) return;
    try { var r = await api('POST', '/api/datalab/fit/expr', { expr: sp.expr }); F.names = r.params || []; } catch (e) { F.exprErr = A.errText(e); }
  }
  async function load() {
    var id = U.cur.id; F.sheetId = id; F.list = []; F.ai = -1; F.result = null; F.err = '';
    try {
      if (!F.models) F.models = (await api('GET', '/api/datalab/fit/models')).models || [];
      var r = await api('GET', '/api/datalab/fits?sheet_id=' + id); if (!U.cur || U.cur.id !== id) return; F.list = r.items || [];
    } catch (e) { F.err = 'Could not load the saved fits: ' + A.errText(e); }
    if (F.list.length) { F.ai = F.list.length - 1; F.spec = clone(F.list[F.ai].spec); F.result = F.list[F.ai].result; } else F.spec = defaults();
    await readExpr(F.spec);
  }
  async function fitTab() {
    css(); var b = $('dlu-body'); if (!b || !U.cur) return; var id = U.cur.id;
    if (F.sheetId !== id) { b.innerHTML = '<div class="dlf-empty">Loading\u2026</div>'; await load(); if (!U.cur || U.cur.id !== id || U.tab !== 'fit' || !$('dlu-body')) return; }
    $('dlu-body').innerHTML = '<div class="dlu-gwrap"><div class="dlu-ctl" id="dlf-ctl"></div><div class="dlu-prevwrap"><div class="dlu-gtabs" id="dlf-tabs"></div><div class="dlf-res" id="dlf-res"></div></div></div>';
    drawTabs(); drawCtl(); drawResult();
  }

  /* ---------- the controls ---------- */
  function sel(k, val, opts) { return '<select data-k="' + k + '" onchange="_dlf.set(this)">' + opts.map(function (o) { return '<option value="' + E(o[0]) + '"' + (String(val) === String(o[0]) ? ' selected' : '') + '>' + E(o[1]) + '</option>'; }).join('') + '</select>'; }
  function modelOptions(cur, prefix) {
    var ms = F.models || [], gen = ms.filter(function (m) { return !m.growth && m.key !== 'custom'; }), gro = ms.filter(function (m) { return m.growth; }), cu = ms.filter(function (m) { return m.key === 'custom'; });
    function og(l, a) { return a.length ? '<optgroup label="' + l + '">' + a.map(function (m) { return '<option value="' + m.key + '"' + (m.key === cur ? ' selected' : '') + '>' + E(m.label) + '</option>'; }).join('') + '</optgroup>' : ''; }
    return og('Models', gen) + og('Growth curves', gro) + og('Your own', cu);
  }
  function drawCtl() {
    var c = $('dlf-ctl'); if (!c) return; var d = U.cur.data, sp = F.spec, m = minfo(sp.model) || {}, gs = groupsFrom(d, sp, true), chosen = {}, h = '';
    groupsFrom(d, sp).forEach(function (g) { chosen[g.name] = true; });
    h += '<h4>Fit these groups (' + groupsFrom(d, sp).length + ')</h4><div class="dlu-row" style="justify-content:flex-end"><button type="button" class="dlu-btn" onclick="_dlf.pickAll(true)">All</button><button type="button" class="dlu-btn" onclick="_dlf.pickAll(false)">None</button></div>';
    h += '<div class="dlf-pick" id="dlf-pick">' + (gs.length ? gs.map(function (g, i) { return '<label><input type="checkbox" data-i="' + i + '"' + (chosen[g.name] ? ' checked' : '') + ' onchange="_dlf.pick()"> ' + E(g.name) + ' <span style="color:#8a7f72">n=' + g.x.length + '</span></label>'; }).join('') : '<span style="color:#8a7f72">No numbers in this table yet.</span>') + '</div>';
    h += '<div class="dlu-row"><label>Points ' + sel('data', sp.data, [['replicates', 'Every replicate'], ['means', 'Means of replicates']]) + '</label></div>';
    h += '<h4>Model</h4><div class="dlu-row"><select data-k="model" onchange="_dlf.set(this)">' + modelOptions(sp.model) + '</select></div>';
    if (sp.model === 'custom') {
      h += '<div class="dlu-row"><input type="text" data-k="expr" value="' + E(sp.expr) + '" placeholder="a*exp(-b*x) + c" style="width:100%" onchange="_dlf.set(this)" aria-label="Equation"></div>';
      h += F.exprErr ? '<div class="dlf-hint" style="color:#b0412f">' + E(F.exprErr) + '</div>' : '<div class="dlf-hint">Use x, your own parameter names, numbers, + - * / ^ ( ) and exp, log, ln, log10, sqrt, sin, cos, tan, tanh, abs, arctan. Give every parameter a starting value below.</div>';
    } else h += '<div class="dlf-hint"><b>' + E(m.eq || '') + '</b>' + ((m.notes || []).length ? '<br>' + E(m.notes.join(' ')) : '') + '</div>';
    var nm = names(sp);
    if (nm.length) {
      h += '<h4>Parameters</h4><table class="dlf-ptab"><tr><th></th><th>start</th><th>min</th><th>max</th><th>fix at</th></tr>' + nm.map(function (n) {
        var o = sp.params[n] || {};
        function inp(f) { return '<td><input type="number" step="any" data-p="' + E(n) + '" data-f="' + f + '" value="' + (o[f] == null ? '' : E(o[f])) + '" placeholder="' + (f === 'init' ? 'auto' : f === 'fixed' ? '' : f === 'lo' ? '\u2212\u221e' : '\u221e') + '" onchange="_dlf.param(this)"></td>'; }
        return '<tr><td>' + E(n) + '</td>' + inp('init') + inp('lo') + inp('hi') + inp('fixed') + '</tr>';
      }).join('') + '</table><div class="dlf-hint">Leave blank for automatic starting values and no limits. A value under \u201cfix at\u201d holds that parameter constant.</div>';
    }
    h += '<h4>Fitting</h4><div class="dlu-row"><label>Weights ' + sel('weights', sp.weights, [['none', 'None (equal)'], ['1/y', '1 / Y'], ['1/y2', '1 / Y\u00b2 (relative)']]) + '</label></div>';
    h += '<div class="dlu-row"><label>Fit ' + sel('transform', sp.transform, [['none', 'Y as it is'], ['ln', 'ln(Y)']]) + '</label></div>' + (m.growth ? '<div class="dlf-hint">' + (m.needs_ln ? 'This model needs ln(Y). ' : '') + 'With ln(Y) the growth rate mu is a specific growth rate and a doubling time is given; points with Y \u2264 0 are left out.</div>' : '');
    h += '<div class="dlu-row"><label>Confidence level ' + sel('alpha', sp.alpha, [[0.05, '95%'], [0.01, '99%'], [0.1, '90%']]) + '</label></div><div class="dlu-row"><label><input type="checkbox" data-k="band"' + (sp.band ? ' checked' : '') + ' onchange="_dlf.set(this)"> Confidence band of the curve</label></div>';
    h += '<h4>Compare models</h4><div class="dlu-row"><label><input type="checkbox" data-k="cmp.on"' + (sp.cmp.on ? ' checked' : '') + ' onchange="_dlf.set(this)"> Also fit a second model</label></div>';
    if (sp.cmp.on) {
      h += '<div class="dlu-row"><select data-k="cmp.model" onchange="_dlf.set(this)">' + modelOptions(sp.cmp.model) + '</select></div>';
      if (sp.cmp.model === 'custom') h += '<div class="dlu-row"><input type="text" data-k="cmp.expr" value="' + E(sp.cmp.expr) + '" placeholder="equation in x" style="width:100%" onchange="_dlf.set(this)"></div>';
      h += '<div class="dlu-row"><label><input type="checkbox" data-k="cmp.nested"' + (sp.cmp.nested ? ' checked' : '') + ' onchange="_dlf.set(this)"> The simpler one is a special case of the other (allows the F test)</label></div>';
    }
    sp.gt = sp.gt || { on: false, test: null, all: true };
    h += '<h4>Do the groups differ?</h4><div class="dlu-row"><label><input type="checkbox" data-k="gt.on"' + (sp.gt.on ? ' checked' : '') + ' onchange="_dlf.set(this)"> Test whether parameters differ between the groups</label></div>';
    if (sp.gt.on) {
      var tn = nm.filter(function (n) { return !((sp.params[n] || {}).fixed != null); }), tsel = sp.gt.test || tn;
      h += '<div class="dlf-hint">Each parameter is tested on its own: one shared value for every group against a value per group (global fit, F test, AICc). Needs two or more groups ticked.</div>' + tn.map(function (n) { return '<div class="dlu-row"><label><input type="checkbox" data-gt="' + E(n) + '"' + (tsel.indexOf(n) >= 0 ? ' checked' : '') + ' onchange="_dlf.gtPick()"> ' + E(n) + '</label></div>'; }).join('') + '<div class="dlu-row"><label><input type="checkbox" data-k="gt.all"' + (sp.gt.all ? ' checked' : '') + ' onchange="_dlf.set(this)"> Also: one curve fits every group</label></div>';
    }
    var dirty = F.ai >= 0 && F.list[F.ai] && JSON.stringify(F.spec) !== JSON.stringify(F.list[F.ai].spec);
    h += '<div class="dlu-row runbar"><button type="button" class="dlu-btn pri" id="dlf-run" onclick="_dlf.run()">' + (F.ai >= 0 ? 'Update this fit' : 'Fit') + '</button></div>' + (dirty ? '<div class="dlf-hint" style="color:#b0412f">The settings changed; press the button to update the result.</div>' : '');
    c.innerHTML = h;
  }
  function drawTabs() {
    var t = $('dlf-tabs'); if (!t) return;
    t.innerHTML = F.list.map(function (a, i) { return '<button type="button" class="dlu-tab' + (i === F.ai ? ' on' : '') + '" onclick="_dlf.open(' + i + ')" ondblclick="_dlf.rename(' + i + ')" title="Double-click to rename">' + E(a.name) + '</button>'; }).join('') + '<button type="button" class="dlu-btn" onclick="_dlf.fresh()">+ New fit</button>' + (F.ai >= 0 ? '<button type="button" class="dlu-btn danger" onclick="_dlf.del()">Delete fit</button>' : '');
  }

  /* ---------- running ---------- */
  function cleanParams(sp) { var o = {}, nm = names(sp); nm.forEach(function (n) { var p = sp.params[n]; if (p && Object.keys(p).length) o[n] = p; }); return o; }
  function autoName(sp, r) { var m = minfo(sp.model); return (m ? m.label : sp.model) + ' (' + r.fits.length + ' group' + (r.fits.length === 1 ? '' : 's') + ')'; }
  async function run() {
    if (F.busy || !U.cur) return; var d = U.cur.data, sp = F.spec, groups = groupsFrom(d, sp);
    if (!groups.length) { F.err = 'No groups are ticked (or the ticked ones have no numbers).'; drawResult(); return; }
    if (sp.model === 'custom' && (F.exprErr || !F.names.length)) { F.err = F.exprErr || 'Type an equation first.'; drawResult(); return; }
    var base = { weights: sp.weights, transform: sp.transform, alpha: sp.alpha }, id = U.cur.id;
    F.busy = true; F.err = ''; var btn = $('dlf-run'); if (btn) { btn.disabled = true; btn.textContent = 'Fitting\u2026'; }
    try {
      var res;
      if (sp.cmp.on) {
        var out = await api('POST', '/api/datalab/fit/compare', Object.assign({ a: { model: sp.model, expr: sp.expr, params: cleanParams(sp) }, b: { model: sp.cmp.model, expr: sp.cmp.expr, params: {} }, groups: groups, nested: !!sp.cmp.nested }, base));
        res = out.a; res.compare = { rows: out.rows, notes: out.notes, b_label: out.b.label, b_model: sp.cmp.model, b_names: out.b.param_names };
      } else res = await api('POST', '/api/datalab/fit/run', Object.assign({ model: sp.model, expr: sp.expr, groups: groups, params: cleanParams(sp), band: sp.band }, base));
      if (sp.gt && sp.gt.on) {
        if (groups.length < 2) throw new Error('To test whether the groups differ, tick at least two groups.');
        res.group_test = await api('POST', '/api/datalab/fit/groups', Object.assign({ model: sp.model, expr: sp.expr, groups: groups, params: cleanParams(sp), test: sp.gt.test || [], all_shared: !!sp.gt.all }, base));
      }
      res.inputs = groups; res.ui = { band: !!sp.band };
      if (U.cur.id !== id) return;
      var spec = clone(sp);
      if (F.ai >= 0) { var r = await api('PUT', '/api/datalab/fits/' + F.list[F.ai].id, { spec: spec, result: res }); F.list[F.ai] = r; }
      else { var r2 = await api('POST', '/api/datalab/fits', { sheet_id: id, name: autoName(sp, res), spec: spec, result: res }); F.list.push(r2); F.ai = F.list.length - 1; }
      F.spec = clone(spec); F.result = res;
    } catch (e) { F.err = A.errText(e); }
    F.busy = false; if (U.tab === 'fit' && U.cur && U.cur.id === id && $('dlf-res')) { drawTabs(); drawCtl(); drawResult(); }
  }

  /* ---------- the result ---------- */
  function tbl(head, rows) { return '<div class="dlf-tw"><table class="dlf-t"><tr>' + head.map(function (x) { return '<th>' + x + '</th>'; }).join('') + '</tr>' + rows.join('') + '</table></div>'; }
  function tr(cells) { return '<tr>' + cells.map(function (c) { return '<td' + (c && c.n ? ' class="n"' : '') + '>' + (c && c.n ? c.v : c) + '</td>'; }).join('') + '</tr>'; }
  function N(v) { return { n: 1, v: v }; }
  function curves(r, band) { return r.fits.map(function (f) { return { group: f.name, x: f.curve.x, y: f.curve.y, lo: f.curve.lo, hi: f.curve.hi, band: band !== false }; }); }
  function previewSvg(r) {
    var d = U.cur.data, sheet = subSheet(d, r.fits.map(function (f) { return f.name; })), sp = DL.defaultSpec(sheet);
    sp.width = 560; sp.height = 380; sp.errorBars = 'none'; sp.showReplicates = true; sp.showLine = false; sp.curves = curves(r, r.ui && r.ui.band);
    return DL.render(sheet, sp).svg;
  }
  function residualSvg(r) {
    var gs = r.fits, cols = [{ role: 'x' }].concat(gs.map(function (f) { return { role: 'y', group: f.name }; })), rows = [];
    gs.forEach(function (f, gi) { f.residuals.forEach(function (q) { var row = [q.x]; gs.forEach(function (_, j) { row.push(j === gi ? q.res : null); }); rows.push(row); }); });
    var sheet = { kind: 'xy', xTitle: U.cur.data.xTitle, yTitle: 'Weighted residual', cols: cols, rows: rows }, sp = DL.defaultSpec(sheet);
    sp.width = 560; sp.height = 240; sp.errorBars = 'none'; sp.showLine = false; sp.hlines = [{ y: 0 }];
    return DL.render(sheet, sp).svg;
  }
  function groupHtml(f, r) {
    var h = '<details' + (r.fits.length === 1 ? ' open' : '') + '><summary>' + E(f.name) + ' \u00b7 n = ' + f.n + ', df = ' + f.df + ', R\u00b2 = ' + fmt(f.rsq) + '</summary>';
    h += tbl(['Parameter', 'Value', 'SE', pct(r.alpha) + '% CI', 'Dependency'], f.params.map(function (p) { return tr([E(p.name) + (p.fixed ? ' (fixed)' : ''), N(fmt(p.value)), N(p.fixed ? '' : fmt(p.se)), N(p.lo == null ? (p.fixed ? '' : '\u2014') : fmt(p.lo) + ' to ' + fmt(p.hi)), N(p.dependency == null ? '' : fmt(p.dependency))]); }));
    if (f.derived && f.derived.length) h += tbl(['Derived', 'Value', 'SE', 'Unit'], f.derived.map(function (x) { return tr([E(x.name), N(fmt(x.value)), N(fmt(x.se)), E(x.unit || '')]); }));
    h += '<div class="dlf-note">Sum of squares ' + fmt(f.ss) + ' \u00b7 Sy.x ' + fmt(f.sy_x) + ' \u00b7 R\u00b2 ' + fmt(f.rsq) + ' (adjusted ' + fmt(f.adj_rsq) + ') \u00b7 AICc ' + fmt(f.aicc) + ' \u00b7 area under the curve ' + fmt(f.auc) + '</div>';
    (f.messages || []).forEach(function (m) { h += '<div class="dlf-amber">' + E(f.name) + ': ' + E(m) + '</div>'; });
    return h + '</details>';
  }
  function resultHtml(r) {
    var nm = r.param_names, h = '<h3>' + E(r.title) + '</h3><div class="dlf-meta">' + E(r.eq) + '<br>Weights: ' + E(r.weights) + ' \u00b7 fitted on ' + (r.transform === 'ln' ? 'ln(Y)' : 'Y') + ' \u00b7 scipy ' + E((r.versions || {}).scipy) + ' \u00b7 run ' + E((r.run || '').replace('T', ' ')) + '<br>Checked in tests against: ' + E(r.checked_against) + '. <b>Not yet compared with Prism output.</b></div>';
    (r.notes || []).forEach(function (n) { h += '<div class="dlf-amber">' + E(n) + '</div>'; });
    h += '<div class="dlf-svg" id="dlf-prev"></div><div class="dlu-row"><label><input type="checkbox" id="dlf-showres"' + (F.showRes ? ' checked' : '') + ' onchange="_dlf.toggleRes(this.checked)"> Show residuals</label></div><div class="dlf-svg" id="dlf-resid"></div>';
    h += '<h5>Best-fit values</h5>' + tbl(['Group', 'n'].concat(nm.map(E)).concat(['R\u00b2', 'Sy.x', 'AICc']), r.fits.map(function (f) { return tr([E(f.name), N(f.n)].concat(f.params.map(function (p) { return N(fmt(p.value) + (p.se != null ? ' \u00b1 ' + fmt(p.se) : p.fixed ? ' (fixed)' : '')); })).concat([N(fmt(f.rsq)), N(fmt(f.sy_x)), N(fmt(f.aicc))])); }));
    var dn = []; r.fits.forEach(function (f) { (f.derived || []).forEach(function (x) { if (dn.indexOf(x.name) < 0) dn.push(x.name); }); });
    if (dn.length) h += '<h5>Derived quantities (\u00b1 SE by the delta method)</h5>' + tbl(['Group'].concat(dn.map(E)), r.fits.map(function (f) { return tr([E(f.name)].concat(dn.map(function (n) { var x = (f.derived || []).filter(function (q) { return q.name === n; })[0]; return N(x ? fmt(x.value) + (x.se != null ? ' \u00b1 ' + fmt(x.se) : '') : '\u2014'); }))); }));
    h += '<h5>Details per group</h5>' + r.fits.map(function (f) { return groupHtml(f, r); }).join('');
    if (r.compare) {
      var c = r.compare, hasF = c.rows.some(function (x) { return x.F != null; });
      h += '<h5>Model comparison: ' + E(r.label) + ' (A) vs ' + E(c.b_label) + ' (B)</h5>' + tbl(['Group', 'SS A', 'df A', 'AICc A', 'SS B', 'df B', 'AICc B', '\u0394AICc (A \u2212 B)', 'Probability B is correct', 'Preferred'].concat(hasF ? ['F (df)', 'P (F test)'] : []),
        c.rows.map(function (x) { return tr([E(x.name), N(fmt(x.ss_a)), N(x.df_a), N(fmt(x.aicc_a)), N(fmt(x.ss_b)), N(x.df_b), N(fmt(x.aicc_b)), N(fmt(x.delta_aicc)), N(x.prob_b == null ? '\u2014' : (100 * x.prob_b).toFixed(1) + '%'), x.preferred_aicc === r.model ? 'A' : 'B'].concat(hasF ? [N(x.F == null ? '\u2014' : fmt(x.F) + ' (' + x.F_df.join(', ') + ')'), N(x.F_p == null ? '\u2014' : fmtP(x.F_p))] : [])); }));
      (c.notes || []).forEach(function (n) { h += '<div class="dlf-note">\u2022 ' + E(n) + '</div>'; });
    }
    if (r.group_test) {
      var gt = r.group_test, a = r.alpha;
      h += '<h5>Do the groups differ? ' + E(gt.groups.join(', ')) + '</h5>' + tbl(['Parameter', 'Conclusion', 'P value', 'F (df)', 'Shared value \u00b1 SE', 'Bonferroni P', '\u0394AICc (shared \u2212 separate)', 'Probability shared is correct'],
        gt.rows.map(function (x) {
          if (x.error) return tr([E(x.all ? 'every parameter' : x.param), E(x.error), '', '', '', '', '', '']);
          var sv = x.all ? '\u2014' : (fmt(x.values[x.param]) + (x.se[x.param] != null ? ' \u00b1 ' + fmt(x.se[x.param]) : '')), sig = x.p != null && x.p < a;
          return tr([E(x.all ? 'every parameter (one curve for all)' : x.param), '<b>' + (x.p == null ? '\u2014' : sig ? (x.all ? 'one curve is not enough' : 'differs between groups') : (x.all ? 'one curve fits all' : 'no evidence of a difference')) + '</b>', N(fmtP(x.p)), N(x.F == null ? '\u2014' : fmt(x.F) + ' (' + x.df1 + ', ' + x.df2 + ')'), N(sv), N(x.p_bonferroni == null ? '' : fmtP(x.p_bonferroni)), N(fmt(x.delta_aicc)), N(x.prob_shared == null ? '\u2014' : (100 * x.prob_shared).toFixed(1) + '%')]);
        }));
      var bnd = {}; gt.rows.forEach(function (x) { if (x.on_bound && x.on_bound.length) { var k = x.on_bound.join(', '); (bnd[k] = bnd[k] || []).push(x.all ? 'one curve for all' : x.param); } });
      Object.keys(bnd).forEach(function (k) { h += '<div class="dlf-amber">' + E(k) + ' ended on a bound in the global fit (' + E(bnd[k].join(', ')) + '), so the shared value\u2019s SE is not reliable.</div>'; });
      (gt.notes || []).forEach(function (n) { h += '<div class="dlf-note">\u2022 ' + E(n) + '</div>'; });
    }
    h += '<div class="dlf-box"><h5>Put the curves on a graph</h5>' + (U.graphs.length ? '<div class="dlu-row"><label>Graph <select id="dlf-bg">' + U.graphs.map(function (g, i) { return '<option value="' + i + '"' + (i === U.gi ? ' selected' : '') + '>' + E(g.name) + '</option>'; }).join('') + '</select></label><label><input type="checkbox" id="dlf-bb"' + (r.ui && r.ui.band ? ' checked' : '') + '> with the confidence band</label><label><input type="checkbox" id="dlf-br" checked> replace the graph\u2019s fitted curves</label><button type="button" class="dlu-btn" onclick="_dlf.toGraph()">Add to graph</button></div>' : '<div class="dlf-hint">Make a graph first (Graph tab); the curves are added to a graph.</div>') + '</div>';
    return h + '<div class="dlu-row" style="margin-top:10px"><button type="button" class="dlu-btn" onclick="_dlf.copy()">Copy results</button><button type="button" class="dlu-btn" onclick="_dlf.csv(\'params\')">Download CSV</button><button type="button" class="dlu-btn" onclick="_dlf.csv(\'resid\')">Residuals CSV</button></div>';
  }
  function stale() {
    if (F.ai < 0 || !F.result || !F.result.inputs || !U.cur) return false;
    try { return JSON.stringify(groupsFrom(U.cur.data, F.list[F.ai].spec)) !== JSON.stringify(F.result.inputs); } catch (e) { return false; }
  }
  function drawResult() {
    var el = $('dlf-res'); if (!el) return; var h = '';
    if (F.err) h += '<div class="dlf-warn">' + E(F.err) + '</div>';
    if (!F.result) { el.innerHTML = h + '<div class="dlf-empty">Tick the groups, choose a model and press <b>Fit</b>.<br>Every fit is saved with its settings, so it can be updated when the data change.</div>'; return; }
    if (stale()) h += '<div class="dlf-warn">The table has changed since this was fitted. <button type="button" class="dlu-btn" onclick="_dlf.rerun()">Re-fit with the current data</button></div>';
    el.innerHTML = h + resultHtml(F.result);
    try { $('dlf-prev').innerHTML = previewSvg(F.result); if (F.showRes) $('dlf-resid').innerHTML = residualSvg(F.result); } catch (e) { $('dlf-prev').textContent = 'Could not draw the preview: ' + e.message; }
  }

  /* ---------- export ---------- */
  function rowsOf(r) {
    var o = [[r.title], ['equation', r.eq], ['weights', r.weights], ['fitted on', r.transform === 'ln' ? 'ln(Y)' : 'Y'], ['alpha', r.alpha], ['checked against', r.checked_against], ['compared with Prism output', 'not yet'], []];
    o.push(['Group', 'n', 'df', 'Parameter', 'Value', 'SE', 'CI low', 'CI high', 'Fixed', 'Dependency', 'R2', 'Adj R2', 'Sy.x', 'SS', 'AICc']);
    r.fits.forEach(function (f) { f.params.forEach(function (p) { o.push([f.name, f.n, f.df, p.name, p.value, p.se, p.lo, p.hi, p.fixed ? 'yes' : '', p.dependency, f.rsq, f.adj_rsq, f.sy_x, f.ss, f.aicc]); }); });
    o.push([]); o.push(['Group', 'Derived quantity', 'Value', 'SE', 'Unit']);
    r.fits.forEach(function (f) { (f.derived || []).forEach(function (x) { o.push([f.name, x.name, x.value, x.se, x.unit]); }); });
    if (r.group_test) { o.push([]); o.push(['Do the groups differ? parameter', 'shared value', 'shared SE', 'SS separate', 'df separate', 'SS shared', 'df shared', 'F', 'df1', 'df2', 'P', 'Bonferroni P', 'AICc separate', 'AICc shared', 'probability shared']); r.group_test.rows.forEach(function (x) { if (!x.error) o.push([x.all ? 'every parameter' : x.param, x.all ? '' : x.values[x.param], x.all ? '' : x.se[x.param], x.ss_sep, x.df_sep, x.ss_shared, x.df_shared, x.F, x.df1, x.df2, x.p, x.p_bonferroni, x.aicc_sep, x.aicc_shared, x.prob_shared]); }); }
    (r.notes || []).forEach(function (n) { o.push(['Note', n]); }); r.fits.forEach(function (f) { (f.messages || []).forEach(function (m) { o.push(['Message', f.name, m]); }); });
    return o;
  }
  function residRows(r) { var o = [['Group', 'X', r.transform === 'ln' ? 'ln(Y)' : 'Y', 'Fitted', 'Weighted residual']]; r.fits.forEach(function (f) { f.residuals.forEach(function (q) { o.push([f.name, q.x, q.y, q.fit, q.res]); }); }); return o; }
  function toText(rows, sep, q) { return rows.map(function (r) { return r.map(function (v) { v = v == null ? '' : String(v); return q && /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join(sep); }).join('\n'); }

  /* ---------- actions ---------- */
  window._dlf = {
    rowsOf: rowsOf, residRows: residRows,   /* the result and its residuals as rows of cells; also used by the Report tab */
    run: run,
    set: async function (el) {
      var k = el.dataset.k, v = el.type === 'checkbox' ? el.checked : (el.type === 'number' ? parseFloat(el.value) : el.value), sp = F.spec;
      if (k === 'alpha') v = parseFloat(v);
      if (k.indexOf('cmp.') === 0) sp.cmp[k.slice(4)] = v; else if (k.indexOf('gt.') === 0) { sp.gt = sp.gt || { on: false, test: null, all: true }; sp.gt[k.slice(3)] = v; } else sp[k] = v;
      if (k === 'model') { sp.params = {}; var mi = minfo(v) || {}; if (mi.needs_ln) sp.transform = 'ln'; if (v === 'custom') await readExpr(sp); }
      if (k === 'expr') { sp.params = {}; await readExpr(sp); }
      if (k === 'data' || k === 'model' || k === 'expr') { /* the numbers or the model changed */ }
      drawCtl(); drawResult();
    },
    gtPick: function () { var on = []; Array.prototype.forEach.call(document.querySelectorAll('#dlf-ctl input[data-gt]'), function (c) { if (c.checked) on.push(c.dataset.gt); }); F.spec.gt.test = on; drawCtl(); },
    param: function (el) { var n = el.dataset.p, f = el.dataset.f, sp = F.spec; sp.params[n] = sp.params[n] || {}; var v = parseFloat(el.value); if (el.value === '' || !isFinite(v)) delete sp.params[n][f]; else sp.params[n][f] = v; if (!Object.keys(sp.params[n]).length) delete sp.params[n]; drawCtl(); },
    pick: function () { var gs = groupsFrom(U.cur.data, F.spec, true), on = []; Array.prototype.forEach.call(document.querySelectorAll('#dlf-pick input'), function (c) { if (c.checked) on.push(gs[parseInt(c.dataset.i, 10)].name); }); F.spec.groups = on; drawCtl(); },
    pickAll: function (yes) { F.spec.groups = yes ? null : []; drawCtl(); },
    toggleRes: function (on) { F.showRes = on; drawResult(); },
    open: async function (i) { F.ai = i; F.spec = clone(F.list[i].spec); F.result = F.list[i].result; F.err = ''; await readExpr(F.spec); drawTabs(); drawCtl(); drawResult(); },
    fresh: function () { F.ai = -1; F.spec = defaults(); F.result = null; F.err = ''; F.names = []; F.exprErr = ''; drawTabs(); drawCtl(); drawResult(); },
    rerun: function () { F.spec = clone(F.list[F.ai].spec); run(); },
    rename: async function (i) { var n = prompt('Fit name', F.list[i].name); if (!n || !n.trim()) return; try { var r = await api('PUT', '/api/datalab/fits/' + F.list[i].id, { name: n.trim() }); F.list[i] = r; drawTabs(); } catch (e) { T(A.errText(e), true); } },
    del: async function () { var a = F.list[F.ai]; if (!a || !confirm('Delete the fit \u201c' + a.name + '\u201d?')) return; try { await api('DELETE', '/api/datalab/fits/' + a.id); F.list.splice(F.ai, 1); F.ai = F.list.length - 1; if (F.ai >= 0) { F.spec = clone(F.list[F.ai].spec); F.result = F.list[F.ai].result; await readExpr(F.spec); } else { F.spec = defaults(); F.result = null; } drawTabs(); drawCtl(); drawResult(); } catch (e) { T(A.errText(e), true); } },
    copy: function () {
      var txt = toText(rowsOf(F.result), '\t', false);
      function fallback() { var ta = document.createElement('textarea'); ta.value = txt; ta.style.position = 'fixed'; ta.style.opacity = '0'; document.body.appendChild(ta); ta.select(); var ok = false; try { ok = document.execCommand('copy'); } catch (e) { /* not allowed */ } ta.remove(); T(ok ? 'Results copied' : 'Could not copy here; use Download CSV', !ok); }
      if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(txt).then(function () { T('Results copied'); }, fallback); else fallback();
    },
    csv: function (what) { var r = F.result, rows = what === 'resid' ? residRows(r) : rowsOf(r); A.download(new Blob([toText(rows, ',', true)], { type: 'text/csv;charset=utf-8' }), (U.cur.name + ' - ' + (F.list[F.ai] ? F.list[F.ai].name : 'fit') + (what === 'resid' ? ' - residuals' : '')).replace(/[\\/:*?"<>|]/g, '_') + '.csv'); },
    toGraph: async function () {
      var r = F.result, g = U.graphs[parseInt($('dlf-bg').value, 10)], band = $('dlf-bb').checked, repl = $('dlf-br').checked; if (!g) return;
      var add = curves(r, band), have = (g.spec.curves || []).filter(function (c) { return !repl && !add.some(function (a) { return a.group === c.group; }); });
      g.spec.curves = have.concat(add);
      try { await api('PUT', '/api/datalab/graphs/' + g.id, { spec: g.spec, name: g.name }); T(add.length + ' fitted curve' + (add.length === 1 ? '' : 's') + ' added to \u201c' + g.name + '\u201d. Open the Graph tab to see it (untick \u201cConnect points\u201d there to see the curve alone).'); } catch (e) { T('Could not save the graph: ' + A.errText(e), true); }
    }
  };
  HOOK.tabs.push({ key: 'fit', label: 'Fit', show: function (d) { return d.kind === 'xy'; }, draw: fitTab });
})();
/* END (datalab-fit) */
