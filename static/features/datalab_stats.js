/* BEGIN (datalab-stats) */
/* Data Lab statistics, UI (datalab-stats v1): the Analyze tab of a table. Choose what to compare (columns, the rows of one group, or the groups in one row), choose a test, run it.
   The numbers come from features/datalab_stats (scipy / statsmodels, each test checked against an independent calculation, see tests/t_stats.py). Every run is saved with its settings and
   the numbers it used, so it can be re-run when the table changes (the tab says when the table has changed since the run). Significance brackets from a post hoc table go onto a graph
   (spec.brackets, drawn by DL.render). Plugs in through window._dluApi.HOOK.tabs. */
(function () {
  if (typeof DL === 'undefined' || typeof _dluApi === 'undefined' || !_dluApi.HOOK) { if (window.console) console.warn('datalab-stats: not installed, Data Lab was not found'); return; }
  var A = _dluApi, U = A.U, E = A.E, $ = A.$, T = A.T, HOOK = A.HOOK;
  var S = { sheetId: null, list: [], ai: -1, spec: null, result: null, busy: false, err: '' };

  var TESTS = [
    { key: 'describe', group: 'Describe and check', label: 'Descriptive statistics', hint: 'n, mean, SD, SEM, confidence interval, median and quartiles of each sample.' },
    { key: 'normality', group: 'Describe and check', label: 'Normality tests', hint: 'Could each sample come from a normal distribution? With fewer than about 8 values these tests say little, and a non-significant result does not prove normality.' },
    { key: 't_unpaired', group: 'Two samples', label: 'Unpaired t test', n: 2, alt: true, hint: 'Compares the means of two independent samples. Assumes roughly normal data and equal variances (the result shows an F test of that).' },
    { key: 't_welch', group: 'Two samples', label: "Welch's t test", n: 2, alt: true, hint: 'Like the unpaired t test but without assuming equal variances. A safe default for two independent samples.' },
    { key: 't_paired', group: 'Two samples', label: 'Paired t test', n: 2, alt: true, colOnly: true, hint: 'Two measurements on the same subjects. Row 1 of one column is paired with row 1 of the other, so the rows must line up.' },
    { key: 't_one', group: 'Two samples', label: 'One-sample t test', n: 1, alt: true, mu0: true, hint: 'Compares the mean of one sample with a value you choose.' },
    { key: 'mannwhitney', group: 'Two samples', label: 'Mann-Whitney test', n: 2, alt: true, hint: 'Rank-based comparison of two independent samples; no normality assumption.' },
    { key: 'wilcoxon', group: 'Two samples', label: 'Wilcoxon matched-pairs test', n: 2, alt: true, colOnly: true, hint: 'Rank-based version of the paired t test. Rows must line up.' },
    { key: 'anova', group: 'Three or more samples', label: 'One-way ANOVA', post: [['none', 'No post hoc test'], ['tukey', "Tukey (every pair)"], ['dunnett', 'Dunnett (each vs a control)'], ['sidak', 'Sidak (pairs, or vs a control)'], ['bonferroni', 'Bonferroni (pairs, or vs a control)']], hint: 'Compares the means of three or more independent samples. A post hoc test then says which pairs differ, adjusted for the number of comparisons.' },
    { key: 'welch_anova', group: 'Three or more samples', label: "Welch's ANOVA", hint: 'ANOVA without assuming equal variances. No post hoc test is available for it yet.' },
    { key: 'kruskal', group: 'Three or more samples', label: 'Kruskal-Wallis test', post: [['none', 'No post hoc test'], ['dunn', "Dunn (pairs, or vs a control)"]], hint: 'Rank-based version of one-way ANOVA; no normality assumption.' }
  ];
  function testOf(k) { return TESTS.filter(function (t) { return t.key === k; })[0] || TESTS[0]; }

  function css() {
    if ($('dls-css')) return;
    var s = document.createElement('style'); s.id = 'dls-css';
    s.textContent = ['.dls-res{flex:1;overflow:auto;padding:10px 16px 16px;color:#4a4139;font-size:13px}.dls-res h3{margin:0 0 2px;font-size:15px}.dls-res h5{margin:14px 0 4px;font-size:12px;color:#6a5f52;text-transform:uppercase;letter-spacing:.04em}',
      '.dls-meta{font-size:11.5px;color:#8a7f72;margin:2px 0 8px}.dls-tw{overflow-x:auto;max-width:100%}.dls-t{border-collapse:collapse;font-size:12.5px;margin:4px 0 6px}.dls-t th,.dls-t td{border:1px solid #e8e2d8;padding:3px 7px;text-align:left;white-space:nowrap}',
      '.dls-t th{background:#f4efe6;font-weight:600;color:#6a5f52}.dls-t td.n{text-align:right;font-variant-numeric:tabular-nums}.dls-t tr.sig td{font-weight:700}',
      '.dls-t tr:nth-child(even) td{background:#fcfaf6}.dls-t tr:hover td{background:#f4efe6}.dls-t td:first-child,.dls-t th:first-child{position:sticky;left:0;z-index:1;background:#fff}.dls-t th:first-child{background:#f4efe6}.dls-t tr:nth-child(even) td:first-child{background:#fcfaf6}.dls-t tr:hover td:first-child{background:#f4efe6}.dls-t tr.sig td{background:#f1f6f1}.dls-t tr.sig td:first-child{background:#f1f6f1}',
      '.dls-warn{background:#fbeeea;border:1px solid #e8c9c0;color:#8a3a2b;padding:6px 10px;border-radius:5px;font-size:12.5px;margin:0 0 8px;display:flex;gap:8px;align-items:center;flex-wrap:wrap}',
      '.dls-note{font-size:12px;color:#6a5f52;margin:2px 0}.dls-pick{max-height:190px;overflow:auto;border:1px solid #e8e2d8;border-radius:4px;padding:4px 6px;background:#fff}.dls-pick label{display:flex;gap:5px;align-items:center;margin:1px 0;font-size:12.5px}',
      '.dls-box{border:1px solid #e1dacb;border-radius:6px;padding:8px 10px;margin:12px 0;background:#fdfcf9}.dls-box h5{margin-top:0}.dls-empty{color:#8a7f72;padding:30px 10px;text-align:center}.dls-hint{font-size:11.5px;color:#8a7f72;margin:3px 0 6px;line-height:1.35}'].join('\n');
    document.head.appendChild(s);
  }

  /* ---------- from the table to samples ---------- */
  function uniq(names) { var seen = {}; return names.map(function (n) { var b = n, k = 1; while (seen[n]) n = b + ' (' + (++k) + ')'; seen[n] = true; return n; }); }
  function modesOf(d) { return d.kind === 'column' ? [['columns', 'Columns: each column is a sample']] : d.kind === 'grouped' ? [['rows', 'Rows: compare the rows of one group'], ['groups', 'Groups: compare the groups in one row']] : [['groups', 'Groups: compare the groups at one X value']]; }
  function build(d, sp) {
    var groups = DL.groupsOf(d), kind = d.kind, lc = -1, xc = -1, rows = [], samples = [], bracketable = false, mode = modesOf(d).some(function (m) { return m[0] === sp.mode; }) ? sp.mode : modesOf(d)[0][0];
    d.cols.forEach(function (c, i) { if (c.role === 'label' && lc < 0) lc = i; if (c.role === 'x' && xc < 0) xc = i; });
    function nums(r, cols) { return cols.map(function (c) { return DL.parseNum(r[c]); }); }
    (d.rows || []).forEach(function (r, ri) {
      var lab, ys = []; if (kind === 'grouped') { lab = r[lc] == null ? '' : String(r[lc]); if (lab.trim() === '') return; } else if (kind === 'xy') { var x = DL.parseNum(r[xc]); if (x === null) return; lab = 'X = ' + String(r[xc]); } else return;
      var any = groups.some(function (g) { return nums(r, g.cols).some(function (v) { return v !== null; }); }); rows.push({ i: ri, label: lab, any: any });
    });
    var gname = groups.some(function (g) { return g.name === sp.group; }) ? sp.group : (groups[0] && groups[0].name), rowi = rows.some(function (r) { return r.i === sp.row; }) ? sp.row : (rows.filter(function (r) { return r.any; })[0] || rows[0] || {}).i;
    if (kind === 'column') {
      var nm = groups.map(function (g) { return g.name || 'Column'; }), un = uniq(nm); bracketable = nm.every(function (n, i) { return n === groups[i].name && n !== ''; }) && un.every(function (n, i) { return n === nm[i]; });
      groups.forEach(function (g, i) { var v = []; d.rows.forEach(function (r) { g.cols.forEach(function (c) { v.push(DL.parseNum(r[c])); }); }); samples.push({ name: un[i], values: v }); });
    } else if (mode === 'rows') {
      var g = groups.filter(function (x) { return x.name === gname; })[0], use = rows.filter(function (r) { return g && nums(d.rows[r.i], g.cols).some(function (v) { return v !== null; }); }), labs = use.map(function (r) { return r.label; }), un2 = uniq(labs);
      bracketable = kind === 'grouped' && labs.every(function (n, i) { return n === un2[i]; });
      use.forEach(function (r, i) { samples.push({ name: un2[i], values: nums(d.rows[r.i], g.cols) }); });
    } else {
      var r0 = d.rows[rowi], gs = groups.filter(function (g) { return r0 && nums(r0, g.cols).some(function (v) { return v !== null; }); }), gn = uniq(gs.map(function (g) { return g.name || 'Group'; }));
      bracketable = kind === 'grouped' && gn.every(function (n, i) { return n === gs[i].name; }) && !rows.some(function (r, i) { return r.i !== rowi && r.label === (rows.filter(function (q) { return q.i === rowi; })[0] || {}).label; });
      gs.forEach(function (g, i) { samples.push({ name: gn[i], values: nums(r0, g.cols) }); });
    }
    var rowLabel = (rows.filter(function (r) { return r.i === rowi; })[0] || {}).label;
    return { samples: samples, rows: rows, groups: groups.map(function (g) { return g.name; }), mode: mode, group: gname, row: rowi, rowLabel: rowLabel, bracketable: bracketable };
  }
  function picked(b, sp) {
    var all = b.samples.filter(function (s) { return s.values.some(function (v) { return v !== null; }); });
    if (!sp.picked) return all;
    return all.filter(function (s) { return sp.picked.indexOf(s.name) >= 0; });
  }
  function defaults(d) { return { test: 'anova', mode: modesOf(d)[0][0], group: null, row: null, picked: null, alpha: 0.05, alt: 'two-sided', mu0: 0, posthoc: 'tukey', control: '', comparisons: 'all', adjust: 'bonferroni' }; }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  /* ---------- numbers ---------- */
  function fmt(v) { if (v == null) return '\u2014'; if (typeof v === 'string') return E(v); if (v === 0) return '0'; var a = Math.abs(v); if (a >= 1e6 || a < 1e-3) return v.toExponential(3).replace('e+', 'e'); return String(parseFloat(v.toPrecision(4))); }
  function fmtP(p) { if (p == null) return '\u2014'; return p < 0.0001 ? '<0.0001' : p.toFixed(4); }
  function pct(a) { return String(parseFloat((100 * (1 - a)).toFixed(2))); }

  /* ---------- loading and saving ---------- */
  async function load() {
    var id = U.cur.id; S.sheetId = id; S.list = []; S.ai = -1; S.result = null; S.err = '';
    try { var r = await api('GET', '/api/datalab/analyses?sheet_id=' + id); if (!U.cur || U.cur.id !== id) return; S.list = r.items || []; } catch (e) { S.err = 'Could not load the saved analyses: ' + A.errText(e); }
    if (S.list.length) { S.ai = S.list.length - 1; S.spec = clone(S.list[S.ai].spec); S.result = S.list[S.ai].result; } else S.spec = defaults(U.cur.data);
  }
  async function analyze() {
    css(); var b = $('dlu-body'); if (!b || !U.cur) return; var id = U.cur.id;
    if (S.sheetId !== id) { b.innerHTML = '<div class="dls-empty">Loading\u2026</div>'; await load(); if (!U.cur || U.cur.id !== id || U.tab !== 'analyze' || !$('dlu-body')) return; }
    $('dlu-body').innerHTML = '<div class="dlu-gwrap"><div class="dlu-ctl" id="dls-ctl"></div><div class="dlu-prevwrap"><div class="dlu-gtabs" id="dls-tabs"></div><div class="dls-res" id="dls-res"></div></div></div>';
    drawTabs(); drawCtl(); drawResult();
  }
  function autoName(sp, r) { var t = testOf(sp.test), n = t.label; if (sp.posthoc && sp.posthoc !== 'none' && (sp.test === 'anova' || sp.test === 'kruskal')) n += ' + ' + sp.posthoc.charAt(0).toUpperCase() + sp.posthoc.slice(1); return n + ' (' + (r.groups || []).length + ' sample' + ((r.groups || []).length === 1 ? '' : 's') + ')'; }
  async function run() {
    if (S.busy || !U.cur) return; var d = U.cur.data, sp = S.spec, b = build(d, sp), samples = picked(b, sp), t = testOf(sp.test);
    if (!samples.length) { S.err = 'No samples are selected (or the selected ones have no numbers). Tick at least one on the left.'; drawResult(); return; }
    var ctrl = samples.some(function (s) { return s.name === sp.control; }) ? sp.control : samples[0].name;
    var req = { test: sp.test, samples: samples, alpha: sp.alpha, alternative: t.alt ? sp.alt : 'two-sided', posthoc: t.post ? sp.posthoc : 'none', control: ctrl, comparisons: sp.comparisons, mu0: sp.mu0 || 0, adjust: sp.adjust };
    S.busy = true; S.err = ''; var btn = $('dls-run'); if (btn) { btn.disabled = true; btn.textContent = 'Running\u2026'; }
    var id = U.cur.id;
    try {
      var res = await api('POST', '/api/datalab/stats/run', req);
      res.inputs = samples; res.source = { kind: d.kind, mode: b.mode, group: b.group, row: b.row, rowLabel: b.rowLabel, bracketable: b.bracketable, control: ctrl };
      var spec = clone(sp); spec.mode = b.mode; spec.group = b.group; spec.row = b.row; spec.control = ctrl; if (U.cur.id !== id) return;
      if (S.ai >= 0) { var cur = S.list[S.ai], r = await api('PUT', '/api/datalab/analyses/' + cur.id, { spec: spec, result: res }); S.list[S.ai] = r; }
      else { var r2 = await api('POST', '/api/datalab/analyses', { sheet_id: id, name: autoName(sp, res), spec: spec, result: res }); S.list.push(r2); S.ai = S.list.length - 1; }
      S.spec = clone(spec); S.result = res;
    } catch (e) { S.err = A.errText(e); }
    S.busy = false; if (U.tab === 'analyze' && U.cur && U.cur.id === id && $('dls-res')) { drawTabs(); drawCtl(); drawResult(); }
  }

  /* ---------- the controls ---------- */
  function sel(k, val, opts) { return '<select data-k="' + k + '" onchange="_dls.set(this)">' + opts.map(function (o) { return '<option value="' + E(o[0]) + '"' + (String(val) === String(o[0]) ? ' selected' : '') + '>' + E(o[1]) + '</option>'; }).join('') + '</select>'; }
  function drawCtl() {
    var c = $('dls-ctl'); if (!c) return; var d = U.cur.data, sp = S.spec, b = build(d, sp), t = testOf(sp.test), samples = picked(b, sp), h = '', modes = modesOf(d);
    h += '<h4>Compare</h4>';
    if (modes.length > 1) h += '<div class="dlu-row">' + sel('mode', b.mode, modes) + '</div>';
    else if (d.kind === 'xy' || d.kind === 'column') h += '<div class="dls-hint">' + E(modes[0][1]) + '</div>';
    if (d.kind !== 'column' && b.mode === 'rows') h += '<div class="dlu-row"><label>Group ' + sel('group', b.group, b.groups.map(function (g) { return [g, g || '(unnamed)']; })) + '</label></div>';
    if (d.kind !== 'column' && b.mode === 'groups') h += '<div class="dlu-row"><label>' + (d.kind === 'xy' ? 'At' : 'Row') + ' ' + sel('row', b.row, b.rows.map(function (r) { return [r.i, r.label]; })) + '</label></div>';
    var chosen = {}; samples.forEach(function (s) { chosen[s.name] = true; });
    var all = b.samples.filter(function (s) { return s.values.some(function (v) { return v !== null; }); });
    h += '<div class="dlu-row" style="justify-content:space-between"><b>Samples (' + samples.length + ')</b><span><button type="button" class="dlu-btn" onclick="_dls.pickAll(true)">All</button> <button type="button" class="dlu-btn" onclick="_dls.pickAll(false)">None</button></span></div>';
    h += '<div class="dls-pick" id="dls-pick">' + (all.length ? all.map(function (s, i) { var n = s.values.filter(function (v) { return v !== null; }).length; return '<label><input type="checkbox" data-i="' + i + '"' + (chosen[s.name] ? ' checked' : '') + ' onchange="_dls.pick()"> ' + E(s.name || '(unnamed)') + ' <span style="color:#8a7f72">n=' + n + '</span></label>'; }).join('') : '<span style="color:#8a7f72">No numbers here yet.</span>') + '</div>';
    h += '<h4>Test</h4><div class="dlu-row"><select data-k="test" onchange="_dls.set(this)">';
    var lastG = ''; TESTS.forEach(function (x) { if (x.colOnly && d.kind !== 'column') return; if (x.group !== lastG) { if (lastG) h += '</optgroup>'; h += '<optgroup label="' + E(x.group) + '">'; lastG = x.group; } h += '<option value="' + x.key + '"' + (x.key === sp.test ? ' selected' : '') + '>' + E(x.label) + '</option>'; });
    h += '</optgroup></select></div><div class="dls-hint">' + E(t.hint) + '</div>';
    if (d.kind !== 'column' && (t.colOnly)) h += '<div class="dls-hint" style="color:#b0412f">Paired tests need a Column table (rows that line up).</div>';
    var opts = '';
    if (t.alt) opts += '<div class="dlu-row"><label>Alternative ' + sel('alt', sp.alt, [['two-sided', 'Two-sided'], ['less', 'First < second'], ['greater', 'First > second']]) + '</label></div>';
    if (t.mu0) opts += '<div class="dlu-row"><label>Hypothetical mean <input type="number" step="any" data-k="mu0" value="' + E(sp.mu0 || 0) + '" onchange="_dls.set(this)"></label></div>';
    if (t.post) {
      var ph = sp.posthoc;
      opts += '<div class="dlu-row"><label>Post hoc ' + sel('posthoc', ph, t.post) + '</label></div>';
      var needCtrl = ph === 'dunnett' || ((ph === 'sidak' || ph === 'bonferroni' || ph === 'dunn') && sp.comparisons === 'control');
      if (ph === 'sidak' || ph === 'bonferroni' || ph === 'dunn') opts += '<div class="dlu-row"><label>Compare ' + sel('comparisons', sp.comparisons, [['all', 'Every pair'], ['control', 'Each vs a control']]) + '</label></div>';
      if (ph === 'dunn') opts += '<div class="dlu-row"><label>Adjustment ' + sel('adjust', sp.adjust, [['bonferroni', 'Bonferroni'], ['holm', 'Holm']]) + '</label></div>';
      if (needCtrl) opts += '<div class="dlu-row"><label>Control ' + sel('control', samples.some(function (s) { return s.name === sp.control; }) ? sp.control : (samples[0] || {}).name, samples.map(function (s) { return [s.name, s.name]; })) + '</label></div>';
    }
    opts += '<div class="dlu-row"><label>Significance level \u03b1 ' + sel('alpha', sp.alpha, [[0.05, '0.05'], [0.01, '0.01'], [0.001, '0.001'], [0.1, '0.10']]) + '</label></div>';
    h += '<h4>Options</h4>' + opts;
    var dirty = S.ai >= 0 && S.list[S.ai] && JSON.stringify(S.spec) !== JSON.stringify(S.list[S.ai].spec);
    h += '<div class="dlu-row runbar"><button type="button" class="dlu-btn pri" id="dls-run" onclick="_dls.run()">' + (S.ai >= 0 ? 'Update this analysis' : 'Run analysis') + '</button></div>' + (dirty ? '<div class="dls-hint" style="color:#b0412f">The settings changed; press the button to update the result.</div>' : '');
    c.innerHTML = h;
  }
  function drawTabs() {
    var t = $('dls-tabs'); if (!t) return;
    t.innerHTML = S.list.map(function (a, i) { return '<button type="button" class="dlu-tab' + (i === S.ai ? ' on' : '') + '" onclick="_dls.open(' + i + ')" ondblclick="_dls.rename(' + i + ')" title="Double-click to rename">' + E(a.name) + '</button>'; }).join('') + '<button type="button" class="dlu-btn" onclick="_dls.fresh()">+ New analysis</button>' + (S.ai >= 0 ? '<button type="button" class="dlu-btn danger" onclick="_dls.del()">Delete analysis</button>' : '');
  }

  /* ---------- the result ---------- */
  function tbl(head, rows, cls) { return '<div class="dls-tw"><table class="dls-t"><tr>' + head.map(function (x) { return '<th>' + x + '</th>'; }).join('') + '</tr>' + rows.join('') + '</table></div>'; }
  function tr(cells, sig) { return '<tr' + (sig ? ' class="sig"' : '') + '>' + cells.map(function (c) { return '<td' + (c && c.n ? ' class="n"' : '') + '>' + (c && c.n ? c.v : c) + '</td>'; }).join('') + '</tr>'; }
  function N(v) { return { n: 1, v: v }; }
  function resultHtml(r) {
    var h = '<h3>' + E(r.title) + '</h3><div class="dls-meta">\u03b1 = ' + E(r.alpha) + ' \u00b7 scipy ' + E((r.versions || {}).scipy) + ' \u00b7 run ' + E((r.run || '').replace('T', ' ')) + '<br>Checked in tests against: ' + E(r.checked_against) + '. <b>Not yet compared with Prism output.</b></div>';
    if (r.headline && r.headline.length) h += tbl(r.headline.map(function (x) { return E(x[0]); }), [tr(r.headline.map(function (x) { return N(x[0] === 'P value' ? fmtP(x[1]) : fmt(x[1])); }))]);
    if (r.anova_table) h += '<h5>ANOVA table</h5>' + tbl(['Source', 'SS', 'df', 'MS', 'F', 'P value'], r.anova_table.map(function (x) { return tr([E(x.source), N(fmt(x.ss)), N(fmt(x.df)), N(fmt(x.ms)), N(fmt(x.F)), N(x.p == null ? '' : fmtP(x.p))]); }));
    if (r.variance_test) { var v = r.variance_test; h += '<div class="dls-note">' + E(v.name) + ': F = ' + fmt(v.F) + ' (' + v.df_num + ', ' + v.df_den + '), P ' + (v.p != null && v.p < 0.0001 ? '' : '= ') + fmtP(v.p) + '</div>'; }
    if (r.extra) h += '<div class="dls-note">' + Object.keys(r.extra).map(function (k) { return E(k) + ': ' + fmt(r.extra[k]); }).join(' \u00b7 ') + '</div>';
    if (r.pairs && r.pairs.length) {
      var hasCI = r.pairs.some(function (p) { return p.ci_lo != null; }), dl = r.pairs[0].diff_label, adj = !!r.posthoc_name, sn = r.pairs[0].stat_name;
      h += '<h5>' + E(r.posthoc_name || 'Comparison') + '</h5>' + tbl(['Comparison', E(dl || 'Difference (first \u2212 second)'), adj ? 'Adjusted P' : 'P value', 'Summary'].concat(hasCI ? [pct(r.alpha) + '% CI of the difference'] : []).concat([E(sn)]),
        r.pairs.map(function (p) { return tr([E(p.a) + ' vs. ' + E(p.b), N(fmt(p.diff)), N(fmtP(p.p)), '<b>' + E(p.stars) + '</b>'].concat(hasCI ? [N(p.ci_lo == null ? '\u2014' : fmt(p.ci_lo) + ' to ' + fmt(p.ci_hi))] : []).concat([N(fmt(p.stat))]), p.sig); }));
    }
    if (r.normality) h += '<h5>Normality</h5>' + tbl(['Sample', 'n', 'Test', 'Statistic', 'P value', 'Result'], [].concat.apply([], r.normality.map(function (x) {
      if (!x.tests.length) return [tr([E(x.name), N(x.n), '', '', '', E(x.note || '')])];
      return x.tests.map(function (t, i) { return tr([i ? '' : E(x.name), N(i ? '' : x.n), E(t.test), N(E(t.stat_name) + ' = ' + fmt(t.stat)), N(fmtP(t.p)), t.passes ? 'not rejected' : '<b>not normal</b>']); });
    })));
    if (r.groups) h += '<h5>Samples</h5>' + tbl(['Sample', 'n', 'Mean', 'SD', 'SEM', pct(r.alpha) + '% CI of the mean', 'Median', 'Q1', 'Q3', 'Min', 'Max'], r.groups.map(function (g) { return tr([E(g.name), N(g.n), N(fmt(g.mean)), N(fmt(g.sd)), N(fmt(g.sem)), N(g.ci_lo == null ? '\u2014' : fmt(g.ci_lo) + ' to ' + fmt(g.ci_hi)), N(fmt(g.median)), N(fmt(g.q1)), N(fmt(g.q3)), N(fmt(g.min)), N(fmt(g.max))]); }));
    if (r.notes && r.notes.length) h += '<h5>Notes</h5>' + r.notes.map(function (n) { return '<div class="dls-note">\u2022 ' + E(n) + '</div>'; }).join('');
    return h;
  }
  function stale() {
    if (S.ai < 0 || !S.result || !S.result.inputs || !U.cur) return false;
    try { var sp = S.list[S.ai].spec, now = picked(build(U.cur.data, sp), sp); return JSON.stringify(now) !== JSON.stringify(S.result.inputs); } catch (e) { return false; }
  }
  function bracketBox(r) {
    var src = r.source || {}; if (!r.pairs || !r.pairs.length || !src.bracketable || U.cur.data.kind === 'xy') return '';
    if (!U.graphs.length) return '<div class="dls-box"><h5>Significance brackets</h5><div class="dls-hint">Make a graph first (Graph tab); brackets are added to a graph.</div></div>';
    return '<div class="dls-box"><h5>Significance brackets</h5><div class="dlu-row"><label>Graph <select id="dls-bg">' + U.graphs.map(function (g, i) { return '<option value="' + i + '"' + (i === U.gi ? ' selected' : '') + '>' + E(g.name) + '</option>'; }).join('') + '</select></label>' +
      '<label>Show <select id="dls-bs"><option value="sig">Significant pairs only</option><option value="all">Every comparison</option></select></label><label>Label <select id="dls-bl"><option value="stars">Stars</option><option value="p">P values</option></select></label>' +
      '<label><input type="checkbox" id="dls-br" checked> Replace the graph\u2019s brackets</label><button type="button" class="dlu-btn" onclick="_dls.brackets()">Add to graph</button></div><div class="dls-hint">Stars: * P&lt;0.05, ** P&lt;0.01, *** P&lt;0.001, **** P&lt;0.0001 (using the adjusted P value). The graph shows the brackets from the Graph tab.</div></div>';
  }
  function drawResult() {
    var el = $('dls-res'); if (!el) return; var h = '';
    if (S.err) h += '<div class="dls-warn">' + E(S.err) + '</div>';
    if (!S.result) { el.innerHTML = h + '<div class="dls-empty">Choose the samples and a test on the left, then press <b>Run analysis</b>.<br>Every run is saved with its settings, so it can be updated when the data change.</div>'; return; }
    if (stale()) h += '<div class="dls-warn">The table has changed since this was run. <button type="button" class="dlu-btn" onclick="_dls.rerun()">Re-run with the current data</button></div>';
    el.innerHTML = h + resultHtml(S.result) + bracketBox(S.result) + '<div class="dlu-row" style="margin-top:10px"><button type="button" class="dlu-btn" onclick="_dls.copy()">Copy results</button><button type="button" class="dlu-btn" onclick="_dls.csv()">Download CSV</button></div>';
  }

  /* ---------- export ---------- */
  function rowsOf(r) {
    var o = [[r.title], ['alpha', r.alpha], ['checked against', r.checked_against], ['compared with Prism output', 'not yet']];
    if (r.headline) r.headline.forEach(function (x) { o.push([x[0], x[1]]); });
    if (r.anova_table) { o.push([]); o.push(['Source', 'SS', 'df', 'MS', 'F', 'P value']); r.anova_table.forEach(function (x) { o.push([x.source, x.ss, x.df, x.ms, x.F, x.p]); }); }
    if (r.pairs && r.pairs.length) { o.push([]); o.push([r.posthoc_name || 'Comparison']); o.push(['A', 'B', r.pairs[0].diff_label || 'A - B', 'CI low', 'CI high', r.pairs[0].stat_name, r.posthoc_name ? 'adjusted P' : 'P', 'summary']); r.pairs.forEach(function (p) { o.push([p.a, p.b, p.diff, p.ci_lo, p.ci_hi, p.stat, p.p, p.stars]); }); }
    if (r.normality) { o.push([]); o.push(['Sample', 'n', 'Test', 'Statistic', 'P', 'Not rejected']); r.normality.forEach(function (x) { x.tests.forEach(function (t) { o.push([x.name, x.n, t.test, t.stat, t.p, t.passes]); }); }); }
    if (r.groups) { o.push([]); o.push(['Sample', 'n', 'Mean', 'SD', 'SEM', 'CI low', 'CI high', 'Median', 'Q1', 'Q3', 'Min', 'Max']); r.groups.forEach(function (g) { o.push([g.name, g.n, g.mean, g.sd, g.sem, g.ci_lo, g.ci_hi, g.median, g.q1, g.q3, g.min, g.max]); }); }
    (r.notes || []).forEach(function (n) { o.push(['Note', n]); });
    return o;
  }
  function toText(rows, sep, q) { return rows.map(function (r) { return r.map(function (v) { v = v == null ? '' : String(v); return q && /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join(sep); }).join('\n'); }

  /* ---------- actions ---------- */
  window._dls = {
    rowsOf: rowsOf,   /* the result as rows of cells (CSV / clipboard); also used by the Report tab */
    run: run,
    set: function (el) {
      var k = el.dataset.k, v = el.type === 'number' ? parseFloat(el.value) : el.value; if (el.type === 'number' && !isFinite(v)) v = 0;
      if (k === 'alpha') v = parseFloat(v); if (k === 'row') v = parseInt(v, 10);
      S.spec[k] = v; if (k === 'test') { var tt = testOf(v); if (tt.post && !tt.post.some(function (o) { return o[0] === S.spec.posthoc; })) S.spec.posthoc = tt.post[1][0]; }
      if (k === 'mode' || k === 'group' || k === 'row') { S.spec.picked = null; S.spec.control = ''; }
      drawCtl(); drawResult();
    },
    pick: function () {
      var b = build(U.cur.data, S.spec), all = b.samples.filter(function (s) { return s.values.some(function (v) { return v !== null; }); }), on = [];
      Array.prototype.forEach.call(document.querySelectorAll('#dls-pick input'), function (c) { if (c.checked) on.push(all[parseInt(c.dataset.i, 10)].name); });
      S.spec.picked = on; drawCtl(); drawResult();
    },
    pickAll: function (yes) { S.spec.picked = yes ? null : []; drawCtl(); drawResult(); },
    open: function (i) { S.ai = i; S.spec = clone(S.list[i].spec); S.result = S.list[i].result; S.err = ''; drawTabs(); drawCtl(); drawResult(); },
    fresh: function () { S.ai = -1; S.spec = defaults(U.cur.data); S.result = null; S.err = ''; drawTabs(); drawCtl(); drawResult(); },
    rerun: function () { S.spec = clone(S.list[S.ai].spec); run(); },
    rename: async function (i) { var n = prompt('Analysis name', S.list[i].name); if (!n || !n.trim()) return; try { var r = await api('PUT', '/api/datalab/analyses/' + S.list[i].id, { name: n.trim() }); S.list[i] = r; drawTabs(); } catch (e) { T(A.errText(e), true); } },
    del: async function () { var a = S.list[S.ai]; if (!a || !confirm('Delete the analysis \u201c' + a.name + '\u201d?')) return; try { await api('DELETE', '/api/datalab/analyses/' + a.id); S.list.splice(S.ai, 1); S.ai = S.list.length - 1; if (S.ai >= 0) { S.spec = clone(S.list[S.ai].spec); S.result = S.list[S.ai].result; } else { S.spec = defaults(U.cur.data); S.result = null; } drawTabs(); drawCtl(); drawResult(); } catch (e) { T(A.errText(e), true); } },
    copy: function () {
      var txt = toText(rowsOf(S.result), '\t', false);
      function fallback() { var ta = document.createElement('textarea'); ta.value = txt; ta.style.position = 'fixed'; ta.style.opacity = '0'; document.body.appendChild(ta); ta.select(); var ok = false; try { ok = document.execCommand('copy'); } catch (e) { /* not allowed */ } ta.remove(); T(ok ? 'Results copied' : 'Could not copy here; use Download CSV', !ok); }
      if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(txt).then(function () { T('Results copied'); }, fallback); else fallback();
    },
    csv: function () { A.download(new Blob([toText(rowsOf(S.result), ',', true)], { type: 'text/csv;charset=utf-8' }), (U.cur.name + ' - ' + (S.list[S.ai] ? S.list[S.ai].name : 'analysis')).replace(/[\\/:*?"<>|]/g, '_') + '.csv'); },
    brackets: async function () {
      var r = S.result, src = r.source, gi = parseInt($('dls-bg').value, 10), g = U.graphs[gi], only = $('dls-bs').value === 'sig', lab = $('dls-bl').value, repl = $('dls-br').checked; if (!g) return;
      function ep(name) { return src.mode === 'columns' ? { group: name } : src.mode === 'rows' ? { cat: name, group: src.group } : { cat: src.rowLabel, group: name }; }
      var add = r.pairs.filter(function (p) { return !only || p.sig; }).map(function (p) { return { a: ep(p.a), b: ep(p.b), text: lab === 'p' ? (p.p != null && p.p < 0.0001 ? 'P<0.0001' : 'P = ' + (p.p == null ? '' : p.p.toFixed(4))) : p.stars }; });
      if (!add.length) { T('No comparison is significant at \u03b1 = ' + r.alpha + '; choose \u201cEvery comparison\u201d to show them all'); return; }
      var spec = g.spec; spec.brackets = (repl ? [] : (spec.brackets || [])).concat(add);
      try { await api('PUT', '/api/datalab/graphs/' + g.id, { spec: spec, name: g.name }); T(add.length + ' bracket' + (add.length === 1 ? '' : 's') + ' added to \u201c' + g.name + '\u201d. Open the Graph tab to see it.'); } catch (e) { T('Could not save the graph: ' + A.errText(e), true); }
    }
  };
  HOOK.tabs.push({ key: 'analyze', label: 'Analyze', draw: analyze });
})();
/* END (datalab-stats) */
