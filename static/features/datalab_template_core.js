/* BEGIN (datalab-template-core) */
/* Data Lab templates (datalab-template v1). No DOM; runs in the browser and in node (tests).
   Graph style:    DL.template.captureGraph(spec) -> style;  applyGraph(spec, style, parts, groupNames) -> {spec, report}
     parts: {layout, appearance, axes, series: 'none'|'name'|'position'}
     A style never carries or changes titles, axis ranges, brackets, fitted curves, reference lines or group display names; only how the graph looks.
   Plate template: DL.template.capturePlate(st) -> tpl;  applyPlate(plate, st, tpl, parts) -> {st, report}
     parts: {processing, groups, appearance, show, excluded}  (booleans)
     Groups are matched by name; wells by id. Whatever cannot be matched is skipped and said so in report.warnings.
   Inputs are never changed (a new object is returned). report = {applied: [text], warnings: [text]}.
   DL.template.describe(kind, captured) -> [text] for the dialog. */
(function (root) {
  'use strict';
  var DL = root.DL = root.DL || {}, T = DL.template = {};
  function clone(o) { return o === undefined ? undefined : JSON.parse(JSON.stringify(o)); }
  function def(v) { return v !== undefined && v !== null; }
  var LAYOUT = ['width', 'height', 'fontSize'], APPEAR = ['errorBars', 'showReplicates', 'showLine', 'showSymbols', 'columnStyle', 'legend', 'showInjection'], SERIES = ['color', 'symbol', 'size', 'filled', 'line', 'lineWidth'];
  var LABEL = { layout: 'size and font', appearance: 'error bars, symbols, lines and legend', axes: 'axis scales (linear / log)' };

  /* ---------- graph style ---------- */
  T.captureGraph = function (spec) {
    var sp = spec || {}, st = { version: 1, layout: {}, appearance: {}, axes: {}, series: [] };
    LAYOUT.forEach(function (k) { if (def(sp[k])) st.layout[k] = sp[k]; });
    APPEAR.forEach(function (k) { if (def(sp[k])) st.appearance[k] = sp[k]; });
    ['x', 'y'].forEach(function (a) { if (sp[a] && def(sp[a].scale)) st.axes[a] = sp[a].scale; });
    Object.keys(sp.series || {}).forEach(function (name) { var o = sp.series[name] || {}, e = { name: name }; SERIES.forEach(function (k) { if (def(o[k])) e[k] = o[k]; }); st.series.push(e); });
    return st;
  };
  T.applyGraph = function (specIn, style, parts, groupNames) {
    var sp = clone(specIn) || {}, rep = { applied: [], warnings: [] }, p = parts || {}, names = groupNames || [], s = style || {};
    if (p.layout && s.layout) { var n = 0; LAYOUT.forEach(function (k) { if (def(s.layout[k])) { sp[k] = s.layout[k]; n++; } }); if (n) rep.applied.push('Size and font'); }
    if (p.appearance && s.appearance) { var m = 0; APPEAR.forEach(function (k) { if (def(s.appearance[k])) { sp[k] = s.appearance[k]; m++; } }); if (m) rep.applied.push('Error bars, symbols, lines and legend'); }
    if (p.axes && s.axes) {
      ['x', 'y'].forEach(function (a) {
        if (!def(s.axes[a])) return; sp[a] = sp[a] || {};
        if (s.axes[a] === 'log10' && ((def(sp[a].min) && sp[a].min <= 0) || (def(sp[a].max) && sp[a].max <= 0))) { rep.warnings.push('The ' + a.toUpperCase() + ' axis was not switched to log: its minimum or maximum is zero or negative. Clear it first.'); return; }
        sp[a].scale = s.axes[a]; rep.applied.push(a.toUpperCase() + ' axis scale: ' + s.axes[a]);
      });
    }
    var mode = p.series || 'none', src = s.series || [];
    if (mode !== 'none' && src.length) {
      sp.series = sp.series || {}; var hit = 0, miss = [];
      src.forEach(function (e, i) {
        var target = mode === 'name' ? (names.indexOf(e.name) >= 0 ? e.name : null) : (i < names.length ? names[i] : null);
        if (target == null) { miss.push(e.name); return; }
        var o = Object.assign({}, sp.series[target] || {}); SERIES.forEach(function (k) { if (def(e[k])) o[k] = e[k]; }); sp.series[target] = o; hit++;
      });
      if (hit) rep.applied.push('Group colours and symbols for ' + hit + ' group' + (hit === 1 ? '' : 's') + (mode === 'position' ? ' (by position)' : ' (by name)'));
      if (miss.length) rep.warnings.push((mode === 'name' ? 'No group of that name here for: ' : 'No group at that position for: ') + miss.join(', ') + '.');
      if (!hit) rep.warnings.push('None of the style\u2019s groups matched, so no group colours were applied' + (mode === 'name' ? '; try applying them by position.' : '.'));
    }
    return { spec: sp, report: rep };
  };

  /* ---------- plate template ---------- */
  T.capturePlate = function (st) {
    var s = st || {}, tpl = { version: 1, processing: { blank: clone(s.blank) || {}, norm: clone(s.norm) || {}, time: s.time, metrics: clone(s.metrics) || {} }, groups: {}, appearance: { scheme: s.scheme, style: T.captureGraph(s.spec) }, show: s.show == null ? null : (s.show || []).slice(), excluded: (s.excluded || []).slice() };
    Object.keys(s.groups || {}).forEach(function (g) { var o = s.groups[g] || {}, e = {}; ['role', 'label', 'conc', 'unit'].forEach(function (k) { if (def(o[k]) && o[k] !== '') e[k] = o[k]; }); if (Object.keys(e).length) tpl.groups[g] = e; });
    return tpl;
  };
  function plateGroups(plate) { var seen = {}, out = []; Object.keys(((plate || {}).data || {}).layout || {}).forEach(function (w) { var g = plate.data.layout[w]; if (!seen[g]) { seen[g] = 1; out.push(g); } }); return out; }
  T.applyPlate = function (plate, stIn, tpl, parts) {
    var st = clone(stIn) || {}, rep = { applied: [], warnings: [] }, p = parts || {}, names = plateGroups(plate), t = tpl || {};
    if (p.processing && t.processing) {
      var pr = t.processing; st.blank = Object.assign({}, st.blank || {}, pr.blank || {}); st.norm = Object.assign({}, st.norm || {}, pr.norm || {}); if (def(pr.time)) st.time = pr.time; st.metrics = Object.assign({}, st.metrics || {}, pr.metrics || {});
      rep.applied.push('Processing: blank ' + (st.blank.mode || 'n/a') + ', normalisation ' + (st.norm.mode || 'none') + ', time axis ' + (st.time || 'labels'));
      if (st.norm.mode === 'control' && names.indexOf(st.norm.control) < 0) { rep.warnings.push('The template normalises to the control group \u201c' + st.norm.control + '\u201d, which this plate does not have, so normalisation was set to none. Choose a control in the Curves tab.'); st.norm.mode = 'none'; st.norm.control = ''; }
    }
    if (p.groups && t.groups) {
      st.groups = st.groups || {}; var hit = 0, miss = [];
      Object.keys(t.groups).forEach(function (g) { if (names.indexOf(g) >= 0) { st.groups[g] = Object.assign({}, st.groups[g] || {}, t.groups[g]); hit++; } else miss.push(g); });
      if (hit) rep.applied.push('Group roles, labels and concentrations for ' + hit + ' group' + (hit === 1 ? '' : 's'));
      if (miss.length) rep.warnings.push(miss.length + ' group' + (miss.length === 1 ? '' : 's') + ' in the template ' + (miss.length === 1 ? 'is' : 'are') + ' not in this plate and ' + (miss.length === 1 ? 'was' : 'were') + ' skipped (' + miss.slice(0, 6).join(', ') + (miss.length > 6 ? ', \u2026' : '') + ').');
      var unnamed = names.filter(function (g) { return !t.groups[g]; }), meaningful = Object.keys(t.groups).some(function (g) { var o = t.groups[g]; return o.label || o.conc || o.unit || (o.role && o.role !== 'blank'); }); if (meaningful && unnamed.length) rep.warnings.push(unnamed.length + ' group' + (unnamed.length === 1 ? '' : 's') + ' of this plate ' + (unnamed.length === 1 ? 'is' : 'are') + ' not in the template and kept ' + (unnamed.length === 1 ? 'its' : 'their') + ' own settings.');
    }
    if (p.appearance && t.appearance) {
      if (def(t.appearance.scheme)) st.scheme = t.appearance.scheme;
      var ag = T.applyGraph(st.spec || {}, t.appearance.style, { layout: true, appearance: true, axes: true, series: 'none' }, []); st.spec = ag.spec; rep.applied.push('Appearance (colour scheme, size, error bars, symbols, legend, axis scales)'); ag.report.warnings.forEach(function (w) { rep.warnings.push(w); });
    }
    if (p.show && 'show' in t) {
      if (t.show == null) { st.show = null; rep.applied.push('Groups shown: all'); }
      else { var keep = t.show.filter(function (g) { return names.indexOf(g) >= 0; }); if (keep.length) { st.show = keep; rep.applied.push('Groups shown: ' + keep.length + ' of ' + t.show.length + ' from the template'); if (keep.length < t.show.length) rep.warnings.push((t.show.length - keep.length) + ' shown group(s) of the template are not in this plate.'); } else rep.warnings.push('None of the template\u2019s shown groups are in this plate, so the selection was left alone.'); }
    }
    if (p.excluded && t.excluded) {
      var wells = (plate && plate.data && plate.data.wells) || {}, ok = t.excluded.filter(function (w) { return w in wells; }), have = (st.excluded || []).slice();
      ok.forEach(function (w) { if (have.indexOf(w) < 0) have.push(w); }); st.excluded = have; if (t.excluded.length) rep.applied.push('Excluded wells: ' + ok.length + ' of ' + t.excluded.length);
      if (ok.length < t.excluded.length) rep.warnings.push((t.excluded.length - ok.length) + ' excluded well(s) of the template do not exist on this plate.');
      if (ok.length) rep.warnings.push('Excluded wells belong to one plate\u2019s layout: check that the same wells should be excluded here.');
    }
    return { st: st, report: rep };
  };

  /* ---------- a short description for the dialog ---------- */
  T.describe = function (kind, c) {
    var o = [], x = c || {};
    if (kind === 'graph') {
      var l = x.layout || {}; if (def(l.width)) o.push('Size ' + l.width + ' \u00d7 ' + l.height + ' px, font ' + l.fontSize);
      var a = x.appearance || {}; if (Object.keys(a).length) o.push('Error bars ' + (a.errorBars || '\u2014') + (a.columnStyle ? ', columns as ' + a.columnStyle : '') + (def(a.legend) ? ', legend ' + a.legend : ''));
      var ax = x.axes || {}; if (def(ax.x) || def(ax.y)) o.push('Axis scales: X ' + (ax.x || '\u2014') + ', Y ' + (ax.y || '\u2014'));
      if ((x.series || []).length) o.push('Colours and symbols for ' + x.series.length + ' group' + (x.series.length === 1 ? '' : 's') + ': ' + x.series.slice(0, 4).map(function (e) { return e.name; }).join(', ') + (x.series.length > 4 ? ', \u2026' : ''));
    } else {
      var p = x.processing || {}, b = p.blank || {}, nm = p.norm || {};
      o.push('Processing: blank ' + (b.mode || 'n/a') + '; normalisation ' + (nm.mode || 'none') + (nm.mode === 'pre' ? ' (k = ' + nm.k + ')' : nm.mode === 'control' ? ' (control ' + nm.control + ')' : '') + '; time ' + (p.time || 'labels'));
      var gk = Object.keys(x.groups || {}); o.push(gk.length + ' group setting' + (gk.length === 1 ? '' : 's') + ' (roles, labels, concentrations)');
      o.push('Appearance: colour scheme ' + ((x.appearance || {}).scheme || 'palette') + ', error bars ' + (((x.appearance || {}).style || {}).appearance || {}).errorBars);
      o.push(x.show == null ? 'All groups shown' : (x.show.length + ' group' + (x.show.length === 1 ? '' : 's') + ' shown'));
      o.push((x.excluded || []).length + ' excluded well' + ((x.excluded || []).length === 1 ? '' : 's'));
    }
    return o;
  };
  T.LABEL = LABEL;
})(typeof window !== 'undefined' ? window : globalThis);
/* END (datalab-template-core) */
