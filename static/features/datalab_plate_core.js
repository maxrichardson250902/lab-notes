/* BEGIN (datalab-plate-core) */
/* Data Lab plate maths (datalab-plate v1). No DOM; runs in the browser and in node (tests). Works on a plate run {meta, data} as stored by features/datalab_plate and on its settings.
   data: {labels, times (minutes, from the labels), rows, cols, layout {well: group}, volume {well: uL injected}, wells {well: [raw reading per time]}, blank_file}
   settings: {blank:{mode:'pertime'|'mean'|'none'}, norm:{mode:'none'|'first'|'pre'|'control', k, control}, time:'labels'|'regular', groups:{name:{role,label,conc,unit}},
              excluded:[wells], show:[group names]|null, metrics:{kPre, kPlateau, mRate}, scheme:'palette'|'gradient', spec:{graph settings}}
   Order of work: raw -> minus the blank (wells of groups with role "blank") -> normalisation -> averages / metrics. Excluded wells are left out of everything (blank wells too).
   DL.plate.process, groupList, toSheet, metrics, metricSheet, qc, defaults, timeAxis, injectionX, colors, wideCsv, wellCsv. */
(function (root) {
  'use strict';
  var DL = root.DL = root.DL || {}, P = DL.plate = {};
  var BLANK_NAMES = ['b', 'blank', 'blanks', 'blk'];
  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function mean(a) { var s = 0, n = 0, i; for (i = 0; i < a.length; i++) if (isNum(a[i])) { s += a[i]; n++; } return n ? s / n : null; }
  function median(a) { var b = a.filter(isNum).sort(function (x, y) { return x - y; }), n = b.length; return !n ? null : n % 2 ? b[(n - 1) / 2] : (b[n / 2 - 1] + b[n / 2]) / 2; }
  function wellOrder(d) { var o = {}, rows = d.rows || []; rows.forEach(function (r, i) { o[r] = i; }); return function (w) { var m = /^([A-P])(\d+)$/.exec(w); return m ? (o[m[1]] || 0) * 100 + parseInt(m[2], 10) : 1e9; }; }

  /* ---------- the defaults and the groups ---------- */
  P.defaults = function (plate) {
    var d = plate.data, st = { blank: { mode: 'pertime' }, norm: { mode: 'none', k: 3, control: '' }, time: 'labels', groups: {}, excluded: [], show: null, metrics: { kPre: 3, kPlateau: 3, mRate: 4 }, scheme: 'palette', spec: {} };
    var seen = {}; (plate.meta.blank_groups || []).forEach(function (g) { seen[g] = true; });
    Object.keys(seen).forEach(function (g) { st.groups[g] = { role: 'blank' }; });
    return st;
  };
  P.merge = function (plate, st) { var def = P.defaults(plate), o = Object.assign({}, def, st || {}); ['blank', 'norm', 'metrics'].forEach(function (k) { o[k] = Object.assign({}, def[k], (st || {})[k] || {}); }); o.groups = Object.assign({}, def.groups, (st || {}).groups || {}); o.excluded = ((st || {}).excluded || []).slice(); o.spec = Object.assign({}, (st || {}).spec || {}); return o; };
  P.groupList = function (plate, st) {
    var d = plate.data, ord = wellOrder(d), wells = Object.keys(d.layout || {}).sort(function (a, b) { return ord(a) - ord(b); }), names = [], by = {}, ex = {};
    (st.excluded || []).forEach(function (w) { ex[w] = true; });
    wells.forEach(function (w) { var g = d.layout[w]; if (!(g in by)) { by[g] = []; names.push(g); } by[g].push(w); });
    return names.map(function (g) {
      var o = (st.groups && st.groups[g]) || {}, role = o.role || (BLANK_NAMES.indexOf(g.toLowerCase()) >= 0 ? 'blank' : 'sample'), conc = o.conc == null ? '' : String(o.conc), unit = o.unit || '', label = (o.label || '').trim();
      var inj = by[g].filter(function (w) { return (d.volume || {})[w] > 0; }).length, display = label || (conc !== '' ? g + ' \u00b7 ' + conc + (unit ? ' ' + unit : '') : g);
      return { name: g, role: role, label: label, conc: conc, unit: unit, display: display, wells: by[g], active: by[g].filter(function (w) { return !ex[w] && d.wells[w]; }), injected: inj === 0 ? 'none' : inj === by[g].length ? 'all' : 'some' };
    });
  };

  /* ---------- time ---------- */
  P.timeAxis = function (plate, st) {
    var t = plate.data.times.slice();
    if (st.time === 'regular' && t.length > 1) { var diffs = []; for (var i = 1; i < t.length; i++) diffs.push(t[i] - t[i - 1]); var step = median(diffs); t = t.map(function (_, i) { return t[0] + i * step; }); }
    return t;
  };
  P.injectionX = function (plate, st) {
    var inj = plate.meta.injection; if (!inj) return null; var t = P.timeAxis(plate, st);
    return st.time === 'regular' ? t[inj.index] - (plate.data.times[inj.index] - inj.time_min) : inj.time_min;
  };

  /* ---------- processing ---------- */
  function blankSeries(plate, st, groups) {
    var n = plate.data.times.length, bw = [], i;
    groups.forEach(function (g) { if (g.role === 'blank') g.active.forEach(function (w) { bw.push(w); }); });
    var out = []; for (i = 0; i < n; i++) out.push(bw.length ? mean(bw.map(function (w) { return plate.data.wells[w][i]; })) : null);
    if (!bw.length || (st.blank && st.blank.mode === 'none')) return { series: out.map(function () { return 0; }), wells: bw.length, used: false };
    if (st.blank && st.blank.mode === 'mean') { var m = mean(out); return { series: out.map(function () { return m; }), wells: bw.length, used: true }; }
    return { series: out.map(function (v) { return v == null ? 0 : v; }), wells: bw.length, used: true };
  }
  P.process = function (plate, st) {
    var d = plate.data, groups = P.groupList(plate, st), bl = blankSeries(plate, st, groups), t = P.timeAxis(plate, st), inj = plate.meta.injection, notes = [], w, i;
    var corr = {}; Object.keys(d.wells).forEach(function (id) { corr[id] = d.wells[id].map(function (v, k) { return isNum(v) ? v - bl.series[k] : null; }); });
    var mode = (st.norm && st.norm.mode) || 'none', y = {}, yTitle = 'Fluorescence (a.u.)', k = Math.max(1, (st.norm && st.norm.k) || 3);
    if (mode === 'pre' && !inj) { notes.push('There is no injection in this run, so values are normalised to the first reading instead.'); mode = 'first'; }
    var ctl = null;
    if (mode === 'control') {
      var cg = groups.filter(function (g) { return g.name === st.norm.control; })[0];
      if (!cg || !cg.active.length) { notes.push('The control group for normalisation is not set (or has no wells left); values are not normalised.'); mode = 'none'; }
      else { ctl = []; for (i = 0; i < t.length; i++) ctl.push(mean(cg.active.map(function (x) { return corr[x][i]; }))); }
    }
    Object.keys(corr).forEach(function (id) {
      var s = corr[id], ref;
      if (mode === 'first') { ref = s.filter(isNum)[0]; y[id] = isNum(ref) && ref !== 0 ? s.map(function (v) { return isNum(v) ? v / ref * 100 : null; }) : s.map(function () { return null; }); }
      else if (mode === 'pre') { ref = mean(s.slice(Math.max(0, inj.index - k), inj.index)); y[id] = isNum(ref) && ref !== 0 ? s.map(function (v) { return isNum(v) ? v / ref : null; }) : s.map(function () { return null; }); }
      else if (mode === 'control') y[id] = s.map(function (v, i) { return isNum(v) && isNum(ctl[i]) && ctl[i] !== 0 ? v / ctl[i] * 100 : null; });
      else y[id] = s;
    });
    if (mode === 'first') yTitle = '% of first reading'; else if (mode === 'pre') yTitle = 'Fold of pre-injection level'; else if (mode === 'control') yTitle = '% of ' + st.norm.control; else if (bl.used) yTitle = 'Fluorescence, blank-subtracted (a.u.)';
    if (!bl.used && groups.some(function (g) { return g.role === 'blank'; }) && st.blank && st.blank.mode !== 'none') notes.push('The blank wells have all been excluded: no blank was subtracted.');
    return { t: t, wells: y, raw: d.wells, blank: bl.series, blankUsed: bl.used, yTitle: yTitle, notes: notes, groups: groups, normMode: mode };
  };

  /* ---------- tables ---------- */
  P.shownGroups = function (groups, st) { var show = st.show; return groups.filter(function (g) { return g.role !== 'blank' && g.active.length && (!show || show.indexOf(g.name) >= 0); }); };
  P.toSheet = function (plate, st, pr) {
    pr = pr || P.process(plate, st); var shown = P.shownGroups(pr.groups, st), cols = [{ role: 'x' }], used = {}, order = [];
    shown.forEach(function (g) { var nm = g.display; if (used[nm]) nm = nm + ' (' + g.name + ')'; used[nm] = true; order.push({ g: g, nm: nm }); g.active.forEach(function () { cols.push({ role: 'y', group: nm }); }); });
    var rows = [], i; for (i = 0; i < pr.t.length; i++) { var row = [pr.t[i]], any = false; order.forEach(function (o) { o.g.active.forEach(function (w) { var v = pr.wells[w][i]; row.push(isNum(v) ? v : null); if (isNum(v)) any = true; }); }); if (any) rows.push(row); }
    return { kind: 'xy', xTitle: 'Time (min)', yTitle: pr.yTitle, cols: cols, rows: rows, names: order.map(function (o) { return o.nm; }) };
  };
  P.colors = function (n, scheme) {
    if (scheme !== 'gradient') return DL.palette.slice(0, n).concat(Array.apply(null, Array(Math.max(0, n - DL.palette.length))).map(function (_, i) { return DL.palette[i % DL.palette.length]; }));
    var stops = [[68, 1, 84], [59, 82, 139], [33, 145, 140], [94, 201, 98], [253, 231, 37]], out = [], i;
    for (i = 0; i < n; i++) { var f = n === 1 ? 0 : i / (n - 1) * (stops.length - 1), a = Math.min(stops.length - 2, Math.floor(f)), u = f - a, c = stops[a].map(function (v, k) { return Math.round(v + (stops[a + 1][k] - v) * u); }); out.push('#' + c.map(function (v) { return ('0' + v.toString(16)).slice(-2); }).join('')); }
    return out;
  };
  /* the graph spec the plate view draws with: the user's settings + one colour per group + the injection line */
  P.graphSpec = function (plate, st, sheet) {
    var sp = JSON.parse(JSON.stringify(st.spec || {})), cols = P.colors(sheet.names.length, st.scheme), ix = P.injectionX(plate, st);
    sp.series = sp.series || {}; sheet.names.forEach(function (nm, i) { sp.series[nm] = Object.assign({}, sp.series[nm] || {}); if (st.scheme === 'gradient' || !sp.series[nm].color) sp.series[nm].color = cols[i]; if (sp.series[nm].symbol == null) sp.series[nm].symbol = 'circle'; if (sp.series[nm].size == null) sp.series[nm].size = 3.2; });
    sp.x = Object.assign({ title: 'Time (min)' }, sp.x || {}); if (!sp.x.title) sp.x.title = 'Time (min)';
    sp.y = Object.assign({}, sp.y || {}); if (!sp.y.title) sp.y.title = sheet.yTitle;
    if (sp.errorBars == null) sp.errorBars = 'sd'; if (sp.showSymbols == null) sp.showSymbols = false;
    sp.vlines = (ix != null && sp.showInjection !== false) ? [{ x: ix, label: 'Injection (' + Math.round(ix) + ' min)' }] : [];
    return sp;
  };

  /* ---------- metrics ---------- */
  P.linreg = function (x, y) {
    var n = 0, sx = 0, sy = 0, i; for (i = 0; i < x.length; i++) if (isNum(x[i]) && isNum(y[i])) { n++; sx += x[i]; sy += y[i]; }
    if (n < 2) return null; var mx = sx / n, my = sy / n, sxx = 0, sxy = 0, syy = 0;
    for (i = 0; i < x.length; i++) if (isNum(x[i]) && isNum(y[i])) { sxx += (x[i] - mx) * (x[i] - mx); sxy += (x[i] - mx) * (y[i] - my); syy += (y[i] - my) * (y[i] - my); }
    if (sxx === 0) return null; var slope = sxy / sxx; return { slope: slope, intercept: my - slope * mx, r2: syy === 0 ? 1 : (sxy * sxy) / (sxx * syy), n: n };
  };
  function wellMetrics(t, y, inj, injX, injected, m) {
    var o = { t0: null, final: null, final_over_t0: null, pre: null, plateau: null, fold: null, amplitude: null, t_half: null, rate0: null, max_after: null, t_half_first: null }, i, v = y.filter(isNum);
    if (!v.length) return o; o.t0 = v[0]; o.final = v[v.length - 1]; o.final_over_t0 = o.t0 !== 0 ? o.final / o.t0 : null;
    if (!inj || !injected) return o;
    var idx = inj.index, kp = Math.max(1, m.kPre), kl = Math.max(1, m.kPlateau), mr = Math.max(2, m.mRate);
    o.pre = mean(y.slice(Math.max(0, idx - kp), idx)); o.plateau = mean(y.slice(Math.max(0, y.length - kl)));
    if (!isNum(o.pre) || !isNum(o.plateau)) return o;
    o.fold = o.pre !== 0 ? o.plateau / o.pre : null; o.amplitude = o.plateau - o.pre;
    var thr = o.pre + o.amplitude / 2, up = o.amplitude > 0;
    if (o.amplitude !== 0) {
      if (isNum(y[idx]) && (up ? y[idx] >= thr : y[idx] <= thr)) { o.t_half = t[idx] - injX; o.t_half_first = true; }   /* already past half at the first reading: the time is an upper bound */
      else for (i = idx; i < y.length - 1; i++) { if (isNum(y[i]) && isNum(y[i + 1]) && (up ? (y[i] < thr && y[i + 1] >= thr) : (y[i] > thr && y[i + 1] <= thr))) { o.t_half = t[i] + (thr - y[i]) / (y[i + 1] - y[i]) * (t[i + 1] - t[i]) - injX; break; } }
    }
    var lr = P.linreg(t.slice(idx, idx + mr), y.slice(idx, idx + mr)); o.rate0 = lr ? lr.slope : null;
    var after = y.slice(idx).filter(isNum); o.max_after = after.length ? Math.max.apply(null, after) : null;
    return o;
  };
  P.metricDefs = [
    { key: 't0', label: 'First reading', unit: '' }, { key: 'final', label: 'Last reading', unit: '' }, { key: 'final_over_t0', label: 'Last / first', unit: 'ratio' },
    { key: 'pre', label: 'Pre-injection level', unit: '', inj: true }, { key: 'plateau', label: 'Final level', unit: '', inj: true }, { key: 'fold', label: 'Fold change (final / pre-injection)', unit: 'fold', inj: true },
    { key: 'amplitude', label: 'Change (final \u2212 pre-injection)', unit: '', inj: true }, { key: 't_half', label: 'Time to half-recovery after injection', unit: 'min', inj: true }, { key: 'rate0', label: 'Initial rate after injection', unit: '/min', inj: true }, { key: 'max_after', label: 'Maximum after injection', unit: '', inj: true }
  ];
  P.metrics = function (plate, st, pr) {
    pr = pr || P.process(plate, st); var inj = plate.meta.injection, injX = P.injectionX(plate, st), per = {}, rows = [], vol = plate.data.volume || {};
    pr.groups.forEach(function (g) {
      if (g.role === 'blank') return;
      g.active.forEach(function (w) { per[w] = wellMetrics(pr.t, pr.wells[w], inj, injX, vol[w] > 0, st.metrics); });
      var out = { name: g.name, display: g.display, n: g.active.length, injected: g.injected, m: {}, halfFirst: g.active.filter(function (w) { return per[w].t_half_first; }).length };
      P.metricDefs.forEach(function (d) { var vals = g.active.map(function (w) { return per[w][d.key]; }); out.m[d.key] = DL.describe(vals); });
      rows.push(out);
    });
    return { perWell: per, perGroup: rows, groups: pr.groups, injection: inj, injX: injX };
  };
  P.metricSheet = function (plate, st, key, mt) {
    mt = mt || P.metrics(plate, st); var def = P.metricDefs.filter(function (d) { return d.key === key; })[0], g = mt.groups.filter(function (x) { return x.role !== 'blank' && x.active.some(function (w) { return isNum(mt.perWell[w][key]); }); }), maxn = 0;
    g.forEach(function (x) { maxn = Math.max(maxn, x.active.length); }); var cols = [{ role: 'label' }], i; for (i = 0; i < maxn; i++) cols.push({ role: 'y', group: def.label });
    return { kind: 'grouped', labelTitle: 'Group', yTitle: def.label + (def.unit ? ' (' + def.unit + ')' : ''), cols: cols, rows: g.map(function (x) { var r = [x.display]; for (var k = 0; k < maxn; k++) { var w = x.active[k], v = w ? mt.perWell[w][key] : null; r.push(isNum(v) ? v : null); } return r; }) };
  };

  /* ---------- quality checks ---------- */
  P.qc = function (plate, st) {
    var groups = P.groupList(plate, st), d = plate.data, out = [], blank = [];
    groups.forEach(function (g) {
      var vals = g.active.map(function (w) { return d.wells[w][0]; }).filter(isNum), ds = DL.describe(vals);
      if (g.role === 'blank') { blank = vals; return; }
      if (vals.length < 2) { out.push({ name: g.name, display: g.display, n: vals.length, cv: null, suspect: null }); return; }
      var med = median(vals), sus = null, dev = -1; g.active.forEach(function (w) { var v = d.wells[w][0]; if (isNum(v) && Math.abs(v - med) > dev) { dev = Math.abs(v - med); sus = w; } });
      out.push({ name: g.name, display: g.display, n: vals.length, cv: ds.mean ? ds.sd / ds.mean * 100 : null, suspect: sus });
    });
    var bd = DL.describe(blank), btime = []; var bw = []; groups.forEach(function (g) { if (g.role === 'blank') g.active.forEach(function (w) { bw.push(w); }); });
    for (var i = 0; i < d.times.length; i++) btime.push(mean(bw.map(function (w) { return d.wells[w][i]; })));
    var allmax = 0; Object.keys(d.wells).forEach(function (w) { d.wells[w].forEach(function (v) { if (isNum(v) && v > allmax) allmax = v; }); });
    return { groups: out, blank: { n: bw.length, mean: bd.mean, cv: bd.mean ? bd.sd / bd.mean * 100 : null, drift: btime.some(isNum) ? (Math.max.apply(null, btime.filter(isNum)) - Math.min.apply(null, btime.filter(isNum))) / mean(btime) * 100 : null, fileBlank: d.blank_file && d.blank_file[0] }, maxReading: allmax };
  };

  /* ---------- csv ---------- */
  function csvCell(v) { if (v == null) return ''; var s = typeof v === 'number' ? String(v) : String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }
  P.csv = function (rows) { return rows.map(function (r) { return r.map(csvCell).join(','); }).join('\n') + '\n'; };
  P.wideCsv = function (plate, st) { var pr = P.process(plate, st), ids = []; pr.groups.forEach(function (g) { g.active.forEach(function (w) { ids.push([w, g]); }); }); var rows = [['Time (min)'].concat(ids.map(function (x) { return x[0] + ' (' + x[1].name + ')'; }))], i; for (i = 0; i < pr.t.length; i++) rows.push([pr.t[i]].concat(ids.map(function (x) { return pr.wells[x[0]][i]; }))); return P.csv(rows); };
  P.wellCsv = function (plate, st) { var mt = P.metrics(plate, st), rows = [['Well', 'Group', 'Injected'].concat(P.metricDefs.map(function (d) { return d.label + (d.unit ? ' (' + d.unit + ')' : ''); }))]; mt.groups.forEach(function (g) { if (g.role === 'blank') return; g.active.forEach(function (w) { rows.push([w, g.name, (plate.data.volume || {})[w] > 0 ? 'yes' : 'no'].concat(P.metricDefs.map(function (d) { return mt.perWell[w][d.key]; }))); }); }); return P.csv(rows); };
})(typeof window !== 'undefined' ? window : globalThis);
/* END (datalab-plate-core) */
