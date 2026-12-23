/* BEGIN (datalab-core) */
/* Data Lab core (datalab v1): numbers, statistics and the SVG graph renderer. No DOM and no app globals, so it runs in the browser and in node (tests).
   A sheet is { kind: 'xy' | 'column' | 'grouped', xTitle, cols: [{role: 'x' | 'label' | 'y', group, title}], rows: [[...]] }.
     xy      one X column, then groups of replicate Y columns; every row is a point (X, replicates).
     column  no X; every Y column is a group; the replicates are the rows.
     grouped a label column (row names), then groups of replicate Y columns; every row is a category.
   DL.describe(values)  n, mean, sd (n-1), sem, ci95 (t), median, min, max.
   DL.series(sheet)     the sheet cut into groups, points and their statistics.
   DL.render(sheet, spec) -> { svg, width, height, notes }   the same SVG is shown, exported (SVG / PNG) and posted to Workflow. */
(function (root) {
  'use strict';
  var DL = root.DL = root.DL || {};

  /* ---------- numbers ---------- */
  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function parseNum(s, decComma) {
    if (isNum(s)) return s;
    if (s == null) return null;
    var t = String(s).trim().replace(/\u2212/g, '-');
    if (t === '') return null;
    if (decComma) { if (/^[+-]?\d{1,3}(\.\d{3})+(,\d+)?$/.test(t)) t = t.replace(/\./g, ''); t = t.replace(',', '.'); } else t = t.replace(/,(?=\d{3}(\D|$))/g, '');
    if (!/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(t)) return null;
    var n = parseFloat(t); return isFinite(n) ? n : null;
  }
  function clean(a) { var o = []; for (var i = 0; i < a.length; i++) if (isNum(a[i])) o.push(a[i]); return o; }

  /* Student t quantile (regularised incomplete beta, Lentz continued fraction; the quantile by bisection) */
  function lgamma(x) { var c = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5], y = x, t = x + 5.5, s = 1.000000000190015; t -= (x + 0.5) * Math.log(t); for (var j = 0; j < 6; j++) s += c[j] / ++y; return -t + Math.log(2.5066282746310005 * s / x); }
  function betacf(a, b, x) {
    var m, m2, aa, c = 1, d = 1 - (a + b) * x / (a + 1), h; if (Math.abs(d) < 1e-300) d = 1e-300; d = 1 / d; h = d;
    for (m = 1; m <= 300; m++) {
      m2 = 2 * m; aa = m * (b - m) * x / ((a + m2 - 1) * (a + m2)); d = 1 + aa * d; if (Math.abs(d) < 1e-300) d = 1e-300; c = 1 + aa / c; if (Math.abs(c) < 1e-300) c = 1e-300; d = 1 / d; h *= d * c;
      aa = -(a + m) * (a + b + m) * x / ((a + m2) * (a + m2 + 1)); d = 1 + aa * d; if (Math.abs(d) < 1e-300) d = 1e-300; c = 1 + aa / c; if (Math.abs(c) < 1e-300) c = 1e-300; d = 1 / d; var del = d * c; h *= del; if (Math.abs(del - 1) < 1e-15) break;
    }
    return h;
  }
  function ibeta(a, b, x) { if (x <= 0) return 0; if (x >= 1) return 1; var bt = Math.exp(lgamma(a + b) - lgamma(a) - lgamma(b) + a * Math.log(x) + b * Math.log(1 - x)); return x < (a + 1) / (a + b + 2) ? bt * betacf(a, b, x) / a : 1 - bt * betacf(b, a, 1 - x) / b; }
  function tcdf(t, df) { var x = df / (df + t * t), p = 0.5 * ibeta(df / 2, 0.5, x); return t > 0 ? 1 - p : p; }
  function tinv(p, df) { if (!(df > 0) || p <= 0 || p >= 1) return NaN; var lo = -1e3, hi = 1e3, mid, i; for (i = 0; i < 200; i++) { mid = (lo + hi) / 2; if (tcdf(mid, df) < p) lo = mid; else hi = mid; if (hi - lo < 1e-13) break; } return (lo + hi) / 2; }

  function describe(values) {
    var a = clean(values || []), n = a.length, o = { n: n, mean: null, sd: null, sem: null, ci95: null, median: null, min: null, max: null };
    if (!n) return o;
    var s = 0, i; for (i = 0; i < n; i++) s += a[i];
    o.mean = s / n; var srt = a.slice().sort(function (x, y) { return x - y; });
    o.min = srt[0]; o.max = srt[n - 1]; o.median = n % 2 ? srt[(n - 1) / 2] : (srt[n / 2 - 1] + srt[n / 2]) / 2;
    if (n > 1) { var ss = 0; for (i = 0; i < n; i++) ss += (a[i] - o.mean) * (a[i] - o.mean); o.sd = Math.sqrt(ss / (n - 1)); o.sem = o.sd / Math.sqrt(n); o.ci95 = tinv(0.975, n - 1) * o.sem; }
    return o;
  }

  /* ---------- sheet -> series ---------- */
  function groupsOf(sheet) {
    var names = [], idx = {};
    (sheet.cols || []).forEach(function (c, i) { if (c.role !== 'y') return; var g = c.group == null ? '' : String(c.group); if (!(g in idx)) { idx[g] = []; names.push(g); } idx[g].push(i); });
    return names.map(function (n) { return { name: n, cols: idx[n] }; });
  }
  function colOf(sheet, role) { for (var i = 0; i < (sheet.cols || []).length; i++) if (sheet.cols[i].role === role) return i; return -1; }

  function series(sheet) {
    var kind = sheet.kind || 'xy', groups = groupsOf(sheet), rows = sheet.rows || [], out = { kind: kind, groups: [], categories: [] };
    if (kind === 'xy') {
      var xc = colOf(sheet, 'x');
      groups.forEach(function (g) {
        var pts = [];
        rows.forEach(function (r) { var x = parseNum(r[xc]); if (x === null) return; var ys = clean(g.cols.map(function (c) { return parseNum(r[c]); })); if (ys.length) pts.push({ x: x, ys: ys, st: describe(ys) }); });
        pts.sort(function (p, q) { return p.x - q.x; });
        out.groups.push({ name: g.name, points: pts });
      });
    } else if (kind === 'column') {
      groups.forEach(function (g) { var vals = []; rows.forEach(function (r) { g.cols.forEach(function (c) { var v = parseNum(r[c]); if (v !== null) vals.push(v); }); }); out.groups.push({ name: g.name, values: vals, st: describe(vals) }); });
    } else {
      var lc = colOf(sheet, 'label'), keep = [];
      rows.forEach(function (r, i) { var lab = r[lc]; if (lab != null && String(lab).trim() !== '') { out.categories.push(String(lab)); keep.push(i); } });
      groups.forEach(function (g) { out.groups.push({ name: g.name, cells: keep.map(function (ri) { var ys = clean(g.cols.map(function (c) { return parseNum(rows[ri][c]); })); return { ys: ys, st: describe(ys) }; }) }); });
    }
    return out;
  }

  /* ---------- axes ---------- */
  function niceNum(x) { var e = Math.floor(Math.log10(x)), f = x / Math.pow(10, e), n = f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10; return n * Math.pow(10, e); }
  function r12(v) { return Number(v.toPrecision(12)); }
  function niceTicks(min, max, count) {
    if (!(max > min)) { var d = Math.abs(min) > 0 ? Math.abs(min) * 0.5 : 1; min -= d; max += d; }
    var step = niceNum((max - min) / ((count || 6) - 1)), lo = Math.floor(min / step + 1e-9) * step, hi = Math.ceil(max / step - 1e-9) * step, t = [];
    for (var v = lo; v <= hi + step * 1e-6; v += step) t.push(r12(v));
    return { ticks: t, min: r12(lo), max: r12(hi), step: step };
  }
  function logTicks(min, max) {
    var lo = Math.floor(Math.log10(min) + 1e-9), hi = Math.ceil(Math.log10(max) - 1e-9); if (hi <= lo) hi = lo + 1;
    var t = [], minor = [], k, m; for (k = lo; k <= hi; k++) { t.push(Math.pow(10, k)); if (k < hi) for (m = 2; m <= 9; m++) minor.push(m * Math.pow(10, k)); }
    return { ticks: t, minor: minor, min: Math.pow(10, lo), max: Math.pow(10, hi), log: true };
  }
  function fmtTick(v, step) {
    if (v === 0) return '0';
    var a = Math.abs(v); if (a >= 1e5 || a < 1e-3) return v.toExponential(0).replace('e+', 'e');
    var dec = step >= 1 ? 0 : Math.min(8, Math.max(0, Math.ceil(-Math.log10(step) - 1e-9)));
    return v.toFixed(dec);
  }
  /* tick labels for a whole axis: exact values, one number of digits for all of them (3.5e6 must never read 4e6) */
  function tickLabels(ticks, step) {
    var big = ticks.some(function (v) { var a = Math.abs(v); return a >= 1e5 || (a > 0 && a < 1e-3); });
    if (!big) return ticks.map(function (v) { return fmtTick(v, step); });
    var d = 0; ticks.forEach(function (v) { if (v === 0) return; var k; for (k = 0; k <= 10; k++) if (Math.abs(Number(v.toExponential(k)) - v) <= 1e-9 * Math.abs(v)) break; d = Math.max(d, Math.min(k, 10)); });
    return ticks.map(function (v) { return v === 0 ? '0' : v.toExponential(d).replace('e+', 'e'); });
  }
  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function tw(s, fs) { return String(s).length * fs * 0.56; }
  function f2(v) { return (Math.round(v * 100) / 100).toString(); }

  var PALETTE = ['#000000', '#d62728', '#1f77b4', '#2ca02c', '#ff7f0e', '#9467bd', '#8c564b', '#e377c2', '#7f7f7f', '#17becf'];
  var SYMBOLS = ['circle', 'square', 'triangle', 'diamond', 'cross'];

  function defaultSpec(sheet) {
    var s = { version: 1, title: '', width: 520, height: 380, fontSize: 13, x: { title: '', min: null, max: null, scale: 'linear' }, y: { title: '', min: null, max: null, scale: 'linear' },
      errorBars: 'sd', showReplicates: false, showLine: true, showSymbols: true, columnStyle: 'bar', legend: 'right', series: {} };
    s.x.title = (sheet && sheet.xTitle) || ''; s.y.title = (sheet && sheet.yTitle) || '';
    return s;
  }
  function styleFor(spec, name, i) {
    var o = (spec.series && spec.series[name]) || {};
    return { color: o.color || PALETTE[i % PALETTE.length], symbol: o.symbol || SYMBOLS[i % SYMBOLS.length], size: o.size || 5, filled: o.filled !== false, line: o.line !== false, lineWidth: o.lineWidth || 1.5, label: o.label || name };
  }
  function symbolEl(shape, cx, cy, r, color, filled, extra) {
    var fill = filled ? color : '#fff', st = 'fill="' + fill + '" stroke="' + color + '" stroke-width="1.4"' + (extra || '');
    if (shape === 'square') return '<rect x="' + f2(cx - r) + '" y="' + f2(cy - r) + '" width="' + f2(2 * r) + '" height="' + f2(2 * r) + '" ' + st + '/>';
    if (shape === 'triangle') return '<polygon points="' + f2(cx) + ',' + f2(cy - r * 1.15) + ' ' + f2(cx + r * 1.1) + ',' + f2(cy + r * 0.85) + ' ' + f2(cx - r * 1.1) + ',' + f2(cy + r * 0.85) + '" ' + st + '/>';
    if (shape === 'diamond') return '<polygon points="' + f2(cx) + ',' + f2(cy - r * 1.3) + ' ' + f2(cx + r * 1.3) + ',' + f2(cy) + ' ' + f2(cx) + ',' + f2(cy + r * 1.3) + ' ' + f2(cx - r * 1.3) + ',' + f2(cy) + '" ' + st + '/>';
    if (shape === 'cross') return '<path d="M' + f2(cx - r) + ' ' + f2(cy - r) + 'L' + f2(cx + r) + ' ' + f2(cy + r) + 'M' + f2(cx - r) + ' ' + f2(cy + r) + 'L' + f2(cx + r) + ' ' + f2(cy - r) + '" fill="none" stroke="' + color + '" stroke-width="1.6"' + (extra || '') + '/>';
    return '<circle cx="' + f2(cx) + '" cy="' + f2(cy) + '" r="' + f2(r) + '" ' + st + '/>';
  }
  function errOf(st, mode) {
    if (!st || mode === 'none') return null;
    if (mode === 'range') return st.n ? [st.mean - st.min, st.max - st.mean] : null;
    var e = mode === 'sem' ? st.sem : mode === 'ci95' ? st.ci95 : st.sd;
    return e == null ? null : [e, e];
  }

  /* ---------- significance brackets (column and grouped graphs) ----------
     spec.brackets = [{a: {group, cat?}, b: {group, cat?}, text}]: a column graph names the two groups; a grouped graph names a category (row) and a group. */
  function bracketPlan(S, kind, spec) {
    var ng = S.groups.length, items = [];
    function ordOf(e) {
      if (!e) return null; var gi = -1, cj = 0, want = e.group == null ? (S.groups[0] && S.groups[0].name) : e.group;
      S.groups.forEach(function (g, i) { if (g.name === want) gi = i; }); if (gi < 0) return null;
      if (kind === 'column') return gi;
      cj = S.categories.indexOf(e.cat); return cj < 0 ? null : cj * ng + gi;
    }
    (spec.brackets || []).forEach(function (b) { var oa = ordOf(b && b.a), ob = ordOf(b && b.b); if (oa == null || ob == null || oa === ob) return; items.push({ b: b, lo: Math.min(oa, ob), hi: Math.max(oa, ob) }); });
    items.sort(function (p, q) { return (p.hi - p.lo) - (q.hi - q.lo) || p.lo - q.lo; });
    var placed = [], levels = 0;
    items.forEach(function (it) { var lvl = 1; placed.forEach(function (p) { if (p.lo <= it.hi && it.lo <= p.hi) lvl = Math.max(lvl, p.level + 1); }); it.level = lvl; levels = Math.max(levels, lvl); placed.push(it); });
    return { items: items, levels: levels, wanted: (spec.brackets || []).length };
  }

  /* ---------- the renderer ---------- */
  function render(sheet, specIn, hb, tries) {
    var spec = Object.assign(defaultSpec(sheet), specIn || {}); spec.x = Object.assign({ title: '', min: null, max: null, scale: 'linear' }, spec.x || {}); spec.y = Object.assign({ title: '', min: null, max: null, scale: 'linear' }, spec.y || {});
    var fs = spec.fontSize || 13, W = Math.max(200, spec.width || 520), H = Math.max(160, spec.height || 380), notes = [], S = series(sheet), kind = S.kind, ylog = spec.y.scale === 'log10', xlog = kind === 'xy' && spec.x.scale === 'log10';
    var hasData = S.groups.some(function (g) { return kind === 'xy' ? g.points.length : kind === 'column' ? g.values.length : g.cells.some(function (c) { return c.ys.length; }); });
    function wrapSvg(body) { return '<svg xmlns="http://www.w3.org/2000/svg" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '" font-family="Arial, Helvetica, sans-serif" font-size="' + fs + '"><rect width="' + W + '" height="' + H + '" fill="#fff"/>' + body + '</svg>'; }
    if (!hasData) return { svg: wrapSvg('<text x="' + W / 2 + '" y="' + H / 2 + '" text-anchor="middle" fill="#8a7f72">No numeric data yet</text>'), width: W, height: H, notes: ['No numeric data'] };

    /* collect the values that decide the ranges */
    var xs = [], ys = [], bars = kind !== 'xy';
    S.groups.forEach(function (g) {
      if (kind === 'xy') g.points.forEach(function (p) { xs.push(p.x); var e = errOf(p.st, spec.errorBars); ys.push(p.st.mean); if (e) { ys.push(p.st.mean - e[0]); ys.push(p.st.mean + e[1]); } if (spec.showReplicates) p.ys.forEach(function (v) { ys.push(v); }); });
      else if (kind === 'column') { if (g.st.n) { ys.push(g.st.mean); var e = errOf(g.st, spec.errorBars); if (e) { ys.push(g.st.mean - e[0]); ys.push(g.st.mean + e[1]); } if (spec.showReplicates || spec.columnStyle === 'dots') g.values.forEach(function (v) { ys.push(v); }); } }
      else g.cells.forEach(function (c) { if (c.st.n) { ys.push(c.st.mean); var e = errOf(c.st, spec.errorBars); if (e) { ys.push(c.st.mean - e[0]); ys.push(c.st.mean + e[1]); } if (spec.showReplicates) c.ys.forEach(function (v) { ys.push(v); }); } });
    });
    if (kind === 'xy') (spec.curves || []).forEach(function (c) { if (c && c.x && c.y) c.y.forEach(function (v, i) { if (isNum(v) && isNum(c.x[i])) { ys.push(v); xs.push(c.x[i]); } }); });
    if (ylog) { var before = ys.length; ys = ys.filter(function (v) { return v > 0; }); if (ys.length < before) notes.push('Values <= 0 are not shown on a log axis'); }
    if (xlog) { var bx = xs.length; xs = xs.filter(function (v) { return v > 0; }); if (xs.length < bx) notes.push('X values <= 0 are not shown on a log axis'); }
    if (!ys.length) return { svg: wrapSvg('<text x="' + W / 2 + '" y="' + H / 2 + '" text-anchor="middle" fill="#8a7f72">Nothing to show on this axis</text>'), width: W, height: H, notes: notes };

    var ymin = Math.min.apply(null, ys), ymax = Math.max.apply(null, ys), ya;
    if (spec.y.min != null && isNum(spec.y.min)) ymin = spec.y.min; else if (!ylog && (bars || (ymin >= 0 && ymin < 0.6 * ymax))) ymin = Math.min(0, ymin);
    if (spec.y.max != null && isNum(spec.y.max)) ymax = spec.y.max;
    var BR = bars ? bracketPlan(S, kind, spec) : { items: [], levels: 0, wanted: (spec.brackets || []).length }, hbpx = hb != null ? hb : BR.levels * (fs + 14);
    if (BR.levels && !(spec.y.max != null && isNum(spec.y.max))) {   /* leave room above the bars for the brackets */
      var Hp = Math.max(60, H - 70 - (spec.title ? fs + 14 : 0) - (spec.x.title ? fs + 8 : 0)), frac = hbpx / Math.max(20, Hp - hbpx);
      if (ylog) { if (ymin > 0) ymax = Math.pow(10, Math.log10(ymax) + (Math.log10(ymax) - Math.log10(ymin)) * frac); } else ymax = ymax + (ymax - ymin) * frac;
    }
    if (ylog) ya = logTicks(spec.y.min > 0 ? spec.y.min : ymin, spec.y.max > 0 ? spec.y.max : ymax);
    else { ya = niceTicks(ymin, ymax, 6); if (spec.y.min != null && isNum(spec.y.min)) ya.min = spec.y.min; if (spec.y.max != null && isNum(spec.y.max)) ya.max = spec.y.max; ya.ticks = ya.ticks.filter(function (t) { return t >= ya.min - 1e-9 && t <= ya.max + 1e-9; }); }
    var xa = null;
    if (kind === 'xy') {
      var xmin = Math.min.apply(null, xs), xmax = Math.max.apply(null, xs);
      if (spec.x.min != null && isNum(spec.x.min)) xmin = spec.x.min; if (spec.x.max != null && isNum(spec.x.max)) xmax = spec.x.max;
      if (xlog) xa = logTicks(spec.x.min > 0 ? spec.x.min : xmin, spec.x.max > 0 ? spec.x.max : xmax);
      else { xa = niceTicks(xmin, xmax, 7); if (spec.x.min != null && isNum(spec.x.min)) xa.min = spec.x.min; if (spec.x.max != null && isNum(spec.x.max)) xa.max = spec.x.max; xa.ticks = xa.ticks.filter(function (t) { return t >= xa.min - 1e-9 && t <= xa.max + 1e-9; }); }
    }

    /* layout */
    var ylabs = ylog ? null : tickLabels(ya.ticks, ya.step), xlabs = (kind === 'xy' && !xlog) ? tickLabels(xa.ticks, xa.step) : null;
    var ylabW = Math.max.apply(null, ya.ticks.map(function (t, i) { return ylog ? tw('10', fs) + tw(String(Math.round(Math.log10(t))), fs * 0.7) : tw(ylabs[i], fs); }));
    var catLabs = kind === 'grouped' ? S.categories : kind === 'column' ? S.groups.map(function (g) { return g.name; }) : [];
    var rotate = catLabs.length && (catLabs.some(function (l) { return tw(l, fs) > (W * 0.7) / Math.max(1, catLabs.length) - 6; })), catH = catLabs.length ? (rotate ? Math.max.apply(null, catLabs.map(function (l) { return tw(l, fs); })) * 0.72 + 12 : fs + 8) : 0;
    var legendItems = S.groups.map(function (g, i) { return styleFor(spec, g.name, i); }), legW = 0, showLegend = spec.legend !== 'none' && kind !== 'column' && S.groups.length > 1;   // a column graph labels its groups on the axis
    if (showLegend && spec.legend === 'right') legW = Math.max.apply(null, legendItems.map(function (s) { return tw(s.label, fs); })) + 46;
    var left = 14 + (spec.y.title ? fs + 8 : 0) + ylabW + 14, right = 16 + legW, top = 14 + (spec.title ? fs + 14 : 0) + (kind === 'xy' && (spec.vlines || []).some(function (v) { return v && v.label; }) ? fs + 6 : 0), bottom = 12 + (spec.x.title ? fs + 8 : 0) + (kind === 'xy' ? fs + 10 : catH + 6);
    var px0 = left, px1 = W - right, py0 = top, py1 = H - bottom;
    if (px1 - px0 < 40 || py1 - py0 < 40) notes.push('The graph is too small for its labels');
    function sy(v) { if (ylog) { var l = Math.log10(Math.max(v, 1e-300)); return py1 - (l - Math.log10(ya.min)) / (Math.log10(ya.max) - Math.log10(ya.min)) * (py1 - py0); } return py1 - (v - ya.min) / (ya.max - ya.min) * (py1 - py0); }
    function sx(v) { if (xlog) return px0 + (Math.log10(Math.max(v, 1e-300)) - Math.log10(xa.min)) / (Math.log10(xa.max) - Math.log10(xa.min)) * (px1 - px0); return px0 + (v - xa.min) / (xa.max - xa.min) * (px1 - px0); }
    var o = [], slots = [];
    if (spec.title) o.push('<text x="' + f2((px0 + px1) / 2) + '" y="' + (14 + fs) + '" text-anchor="middle" font-weight="bold" font-size="' + (fs + 2) + '" class="dl-title">' + esc(spec.title) + '</text>');

    /* axes */
    o.push('<g class="dl-axis" stroke="#000" stroke-width="1.5" fill="none" stroke-linecap="square"><path d="M' + f2(px0) + ' ' + f2(py0) + 'V' + f2(py1) + 'H' + f2(px1) + '"/>');
    ya.ticks.forEach(function (t) { o.push('<path d="M' + f2(px0 - 6) + ' ' + f2(sy(t)) + 'H' + f2(px0) + '"/>'); });
    if (ylog) ya.minor.forEach(function (t) { if (t > ya.min && t < ya.max) o.push('<path d="M' + f2(px0 - 3) + ' ' + f2(sy(t)) + 'H' + f2(px0) + '" stroke-width="1"/>'); });
    if (kind === 'xy') {
      xa.ticks.forEach(function (t) { o.push('<path d="M' + f2(sx(t)) + ' ' + f2(py1) + 'V' + f2(py1 + 6) + '"/>'); });
      if (xlog) xa.minor.forEach(function (t) { if (t > xa.min && t < xa.max) o.push('<path d="M' + f2(sx(t)) + ' ' + f2(py1) + 'V' + f2(py1 + 3) + '" stroke-width="1"/>'); });
    }
    o.push('</g><g class="dl-ticklabels" fill="#000">');
    ya.ticks.forEach(function (t, i) {
      if (ylog) { var k = Math.round(Math.log10(t)); o.push('<text x="' + f2(px0 - 9) + '" y="' + f2(sy(t) + fs * 0.35) + '" text-anchor="end">10<tspan dy="' + f2(-fs * 0.45) + '" font-size="' + f2(fs * 0.7) + '">' + k + '</tspan></text>'); }
      else o.push('<text x="' + f2(px0 - 9) + '" y="' + f2(sy(t) + fs * 0.35) + '" text-anchor="end">' + ylabs[i] + '</text>');
    });
    if (kind === 'xy') xa.ticks.forEach(function (t, i) {
      if (xlog) { var k = Math.round(Math.log10(t)); o.push('<text x="' + f2(sx(t)) + '" y="' + f2(py1 + 8 + fs) + '" text-anchor="middle">10<tspan dy="' + f2(-fs * 0.45) + '" font-size="' + f2(fs * 0.7) + '">' + k + '</tspan></text>'); }
      else o.push('<text x="' + f2(sx(t)) + '" y="' + f2(py1 + 8 + fs) + '" text-anchor="middle">' + xlabs[i] + '</text>');
    });
    o.push('</g>');
    if (spec.y.title) o.push('<text class="dl-ytitle" transform="translate(' + (14 + fs * 0.8) + ',' + f2((py0 + py1) / 2) + ') rotate(-90)" text-anchor="middle">' + esc(spec.y.title) + '</text>');
    if (spec.x.title) o.push('<text class="dl-xtitle" x="' + f2((px0 + px1) / 2) + '" y="' + (H - 10) + '" text-anchor="middle">' + esc(spec.x.title) + '</text>');

    /* data */
    function errBar(x, mean, e, color, cap) {
      var a = sy(mean - e[0]), b = sy(mean + e[1]); if (ylog && mean - e[0] <= 0) a = py1;
      return '<path class="dl-err" d="M' + f2(x) + ' ' + f2(a) + 'V' + f2(b) + 'M' + f2(x - cap) + ' ' + f2(a) + 'H' + f2(x + cap) + 'M' + f2(x - cap) + ' ' + f2(b) + 'H' + f2(x + cap) + '" stroke="' + color + '" stroke-width="1.4" fill="none"/>';
    }
    if (kind === 'xy') (spec.vlines || []).forEach(function (v) {   /* a vertical reference line, e.g. the injection */
      if (!v || !isNum(v.x) || v.x < xa.min || v.x > xa.max || (xlog && v.x <= 0)) return;
      var vx = sx(v.x); o.push('<g class="dl-vline"><path d="M' + f2(vx) + ' ' + f2(py0) + 'V' + f2(py1) + '" stroke="' + (v.color || '#555') + '" stroke-width="1.2" stroke-dasharray="' + (v.dash || '5 4') + '" fill="none"/>' + (v.label ? '<text x="' + f2(vx) + '" y="' + f2(py0 - 5) + '" text-anchor="middle" font-size="' + f2(fs * 0.85) + '" fill="' + (v.color || '#555') + '">' + esc(v.label) + '</text>' : '') + '</g>');
    });
    if (kind === 'xy') (spec.hlines || []).forEach(function (h) {   /* a horizontal reference line, e.g. zero on a residual plot */
      if (!h || !isNum(h.y) || h.y < ya.min || h.y > ya.max || (ylog && h.y <= 0)) return;
      o.push('<g class="dl-hline"><path d="M' + f2(px0) + ' ' + f2(sy(h.y)) + 'H' + f2(px1) + '" stroke="' + (h.color || '#555') + '" stroke-width="1.2" stroke-dasharray="' + (h.dash || '5 4') + '" fill="none"/></g>');
    });
    if (kind === 'xy' && (spec.curves || []).length) {   /* fitted curves {group, x[], y[], lo[], hi[]}: a band and a line, clipped to the plot */
      var cid = 'dl-clip-' + W + 'x' + H; o.push('<clipPath id="' + cid + '"><rect x="' + f2(px0) + '" y="' + f2(py0) + '" width="' + f2(px1 - px0) + '" height="' + f2(py1 - py0) + '"/></clipPath><g class="dl-fits" clip-path="url(#' + cid + ')">');
      spec.curves.forEach(function (c) {
        if (!c || !c.x || !c.y) return; var gi = -1; S.groups.forEach(function (g, i) { if (g.name === c.group) gi = i; });
        var color = c.color || styleFor(spec, c.group, Math.max(gi, 0)).color;
        function okp(i, a) { var X = c.x[i], Y = (a || c.y)[i]; return isNum(X) && isNum(Y) && (!xlog || X > 0) && (!ylog || Y > 0); }
        if (c.band !== false && c.lo && c.hi) {
          var up = [], dn = []; c.x.forEach(function (X, i) { if (okp(i, c.lo) && okp(i, c.hi)) { up.push(f2(sx(X)) + ' ' + f2(sy(c.hi[i]))); dn.push(f2(sx(X)) + ' ' + f2(sy(c.lo[i]))); } });
          if (up.length > 1) o.push('<path class="dl-band" d="M' + up.join('L') + 'L' + dn.reverse().join('L') + 'Z" fill="' + color + '" fill-opacity="0.15" stroke="none"/>');
        }
        var d = '', pen = false; c.x.forEach(function (X, i) { if (okp(i)) { d += (pen ? 'L' : 'M') + f2(sx(X)) + ' ' + f2(sy(c.y[i])); pen = true; } else pen = false; });
        if (d) o.push('<path class="dl-fit" data-group="' + esc(c.group) + '" d="' + d + '" stroke="' + color + '" stroke-width="' + (c.width || 2) + '" fill="none" stroke-linejoin="round"' + (c.dash ? ' stroke-dasharray="' + esc(c.dash) + '"' : '') + '/>');
      });
      o.push('</g>');
    }
    o.push('<g class="dl-data">');
    if (kind === 'xy') {
      S.groups.forEach(function (g, i) {
        var st = styleFor(spec, g.name, i), pts = g.points.filter(function (p) { return (!xlog || p.x > 0) && (!ylog || p.st.mean > 0); }); if (!pts.length) return;
        o.push('<g class="dl-series" data-group="' + esc(g.name) + '">');
        if (spec.showLine && st.line && pts.length > 1) o.push('<path class="dl-line" d="' + pts.map(function (p, k) { return (k ? 'L' : 'M') + f2(sx(p.x)) + ' ' + f2(sy(p.st.mean)); }).join('') + '" stroke="' + st.color + '" stroke-width="' + st.lineWidth + '" fill="none" stroke-linejoin="round"/>');
        if (spec.showReplicates) pts.forEach(function (p) { p.ys.forEach(function (v) { if (!ylog || v > 0) o.push(symbolEl(st.symbol, sx(p.x), sy(v), Math.max(2, st.size * 0.55), st.color, false, ' class="dl-rep" opacity="0.55"')); }); });
        pts.forEach(function (p) { var e = errOf(p.st, spec.errorBars); if (e) o.push(errBar(sx(p.x), p.st.mean, e, st.color, Math.max(3, st.size * 0.8))); });
        if (spec.showSymbols || !(spec.showLine && st.line)) pts.forEach(function (p) { o.push(symbolEl(st.symbol, sx(p.x), sy(p.st.mean), st.size, st.color, st.filled, ' class="dl-sym"')); });
        o.push('</g>');
      });
    } else {
      var ng = S.groups.length, ncat = kind === 'column' ? ng : S.categories.length, slot = (px1 - px0) / Math.max(1, ncat), inner = kind === 'column' ? slot * 0.62 : slot * 0.78, bw = kind === 'column' ? inner : inner / Math.max(1, ng), base = ylog ? py1 : sy(Math.max(ya.min, Math.min(0, ya.max)));
      var catLab = [];
      function oneBar(cx, bwid, st, stats, vals, gname, catName) {
        var slot = { cx: cx, top: base, cat: catName, group: gname }; slots.push(slot);
        if (!stats || !stats.n) return;
        var top = sy(stats.mean), e = errOf(stats, spec.errorBars), dots = (kind === 'column' && spec.columnStyle === 'dots');
        if (ylog && stats.mean <= 0) return;
        var tp = top; if (e) tp = Math.min(tp, sy(stats.mean + e[1])); if (spec.showReplicates || dots) vals.forEach(function (v) { if (!ylog || v > 0) tp = Math.min(tp, sy(v)); }); slot.top = tp;
        if (!dots) o.push('<rect class="dl-bar" x="' + f2(cx - bwid / 2) + '" y="' + f2(Math.min(top, base)) + '" width="' + f2(bwid) + '" height="' + f2(Math.abs(base - top)) + '" fill="' + st.color + '" fill-opacity="' + (st.filled ? 0.25 : 0) + '" stroke="' + st.color + '" stroke-width="1.5"/>');
        else o.push('<path class="dl-mean" d="M' + f2(cx - bwid * 0.35) + ' ' + f2(top) + 'H' + f2(cx + bwid * 0.35) + '" stroke="' + st.color + '" stroke-width="2"/>');
        if (spec.showReplicates || dots) vals.forEach(function (v, k) { if (ylog && v <= 0) return; var jit = vals.length > 1 ? ((k / (vals.length - 1)) - 0.5) * bwid * 0.5 : 0; o.push(symbolEl('circle', cx + jit, sy(v), Math.max(2.5, st.size * 0.6), st.color, true, ' class="dl-rep" fill-opacity="0.75"')); });
        if (e) o.push(errBar(cx, stats.mean, e, st.color, Math.max(3, bwid * 0.18)));
      }
      if (kind === 'column') {
        S.groups.forEach(function (g, i) { var st = styleFor(spec, g.name, i), cx = px0 + slot * (i + 0.5); o.push('<g class="dl-series" data-group="' + esc(g.name) + '">'); oneBar(cx, bw, st, g.st, g.values, g.name, null); o.push('</g>'); catLab.push({ x: cx, t: g.name }); });
      } else {
        S.categories.forEach(function (c, ci) { catLab.push({ x: px0 + slot * (ci + 0.5), t: c }); });
        S.groups.forEach(function (g, gi) {
          var st = styleFor(spec, g.name, gi); o.push('<g class="dl-series" data-group="' + esc(g.name) + '">');
          g.cells.forEach(function (cell, ci) { var cx = px0 + slot * (ci + 0.5) - inner / 2 + bw * (gi + 0.5); oneBar(cx, bw * 0.92, st, cell.st, cell.ys, g.name, S.categories[ci]); });
          o.push('</g>');
        });
      }
      o.push('</g><g class="dl-catlabels" fill="#000">'); catLab.forEach(function (c) { o.push(rotate ? '<text transform="translate(' + f2(c.x) + ',' + f2(py1 + 12) + ') rotate(-45)" text-anchor="end">' + esc(c.t) + '</text>' : '<text x="' + f2(c.x) + '" y="' + f2(py1 + 10 + fs) + '" text-anchor="middle">' + esc(c.t) + '</text>'); });
      o.push('</g><g>'); o.push('<path class="dl-xtick" d="' + catLab.map(function (c) { return 'M' + f2(c.x) + ' ' + f2(py1) + 'V' + f2(py1 + 5); }).join('') + '" stroke="#000" stroke-width="1.5"/>');
    }
    o.push('</g>');

    /* significance brackets */
    if (BR.wanted && !bars) notes.push('Significance brackets are drawn on column and grouped graphs only');
    if (BR.items.length) {
      var placedB = [], minY = Infinity, fsB = fs;
      function slotOf(e) { var want = e.group == null ? S.groups[0].name : e.group, r = null; slots.forEach(function (sl) { if (sl.group === want && (kind === 'column' || sl.cat === e.cat)) r = sl; }); return r; }
      BR.items.forEach(function (it) {
        var sa = slotOf(it.b.a), sb = slotOf(it.b.b); if (!sa || !sb) return;
        var xa = Math.min(sa.cx, sb.cx), xb = Math.max(sa.cx, sb.cx), yb = Infinity;
        slots.forEach(function (sl) { if (sl.cx >= xa - 0.5 && sl.cx <= xb + 0.5) yb = Math.min(yb, sl.top); }); yb -= 9;
        placedB.forEach(function (q) { if (q.xa <= xb && xa <= q.xb) yb = Math.min(yb, q.y - (fsB + 10)); });
        var txt = it.b.text == null ? '' : String(it.b.text), star = /^\*+$/.test(txt), tsz = star ? fsB * 1.25 : fsB * 0.9;
        placedB.push({ xa: xa, xb: xb, y: yb }); minY = Math.min(minY, yb - (star ? tsz * 0.7 : tsz + 3));
        o.push('<g class="dl-bracket"><path d="M' + f2(xa) + ' ' + f2(yb + 5) + 'V' + f2(yb) + 'H' + f2(xb) + 'V' + f2(yb + 5) + '" stroke="#000" stroke-width="1.3" fill="none"/>' + (txt ? '<text x="' + f2((xa + xb) / 2) + '" y="' + f2(star ? yb + tsz * 0.12 : yb - 3) + '" text-anchor="middle" font-size="' + f2(tsz) + '"' + (star ? ' font-weight="bold"' : '') + '>' + esc(txt) + '</text>' : '') + '</g>');
      });
      if (minY < 2 && (tries || 0) < 3) return render(sheet, specIn, hbpx + (2 - minY) * 1.15 + 2, (tries || 0) + 1);   /* not enough headroom: try again with more */
    }
    if (bars && BR.wanted && slots.length && o.join('').split('class="dl-bracket"').length - 1 < BR.wanted) notes.push('A bracket refers to a group or row that is no longer in the table and was left out');

    /* legend */
    if (showLegend) {
      var lx = spec.legend === 'right' ? px1 + 14 : px1 - Math.max.apply(null, legendItems.map(function (s) { return tw(s.label, fs); })) - 36, ly = py0 + 6, lh = fs + 6;
      if (spec.legend !== 'right') o.push('<rect x="' + f2(lx - 6) + '" y="' + f2(ly - 6) + '" width="' + f2(px1 - lx + 2) + '" height="' + f2(legendItems.length * lh + 6) + '" fill="#fff" fill-opacity="0.85"/>');
      o.push('<g class="dl-legend">'); legendItems.forEach(function (s, i) {
        var y = ly + i * lh + fs * 0.5;
        if (kind === 'xy') { if (spec.showLine && s.line) o.push('<path d="M' + f2(lx) + ' ' + f2(y) + 'h20" stroke="' + s.color + '" stroke-width="' + s.lineWidth + '"/>'); o.push(symbolEl(s.symbol, lx + 10, y, Math.min(5, s.size), s.color, s.filled)); }
        else o.push('<rect x="' + f2(lx + 3) + '" y="' + f2(y - 5) + '" width="14" height="10" fill="' + s.color + '" fill-opacity="0.25" stroke="' + s.color + '" stroke-width="1.5"/>');
        o.push('<text x="' + f2(lx + 26) + '" y="' + f2(y + fs * 0.35) + '">' + esc(s.label) + '</text>');
      }); o.push('</g>');
    }
    return { svg: wrapSvg(o.join('')), width: W, height: H, notes: notes };
  }

  DL.isNum = isNum; DL.parseNum = parseNum; DL.describe = describe; DL.tinv = tinv; DL.tcdf = tcdf; DL.groupsOf = groupsOf; DL.series = series; DL.render = render;
  DL.defaultSpec = defaultSpec; DL.niceTicks = niceTicks; DL.tickLabels = tickLabels; DL.logTicks = logTicks; DL.palette = PALETTE; DL.symbols = SYMBOLS; DL.styleFor = styleFor; DL.esc = esc;
})(typeof window !== 'undefined' ? window : globalThis);
/* END (datalab-core) */
