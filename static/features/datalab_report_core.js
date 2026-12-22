/* BEGIN (datalab-report-core) */
/* Data Lab reproducibility helpers (datalab-report v1). No DOM; runs in the browser and in node (tests).
   DL.report.build(sheet, analyses, fits) -> {software, methods[], results[{title, lines[]}], references[], records[]}   (from saved analyses and fits only: nothing is said that the stored result does not contain)
   DL.report.text(report, opts)            -> one plain-text document
   DL.report.sheetCsv(sheet) / csv(rows)   -> CSV text (a table can be imported back: header row = group names, replicates repeat the name)
   DL.zip.make(files)                      -> Uint8Array of a .zip (stored, UTF-8 names): files = [{name, data: string | Uint8Array}]
   Wording rules: a method is described only if it was run; numbers are those stored in the result (4 significant digits); P values are written P < 0.0001 or P = 0.0123; no claim of agreement with any other program. */
(function (root) {
  'use strict';
  var DL = root.DL = root.DL || {}, R = DL.report = {}, Z = DL.zip = {};
  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function fmt(v) { if (v == null) return 'n/a'; if (typeof v === 'string') return v; if (!isFinite(v)) return 'n/a'; if (v === 0) return '0'; var a = Math.abs(v); if (a >= 1e6 || a < 1e-3) return v.toExponential(3).replace('e+', 'e'); return String(parseFloat(v.toPrecision(4))); }
  function fmtP(p) { if (p == null) return 'P = n/a'; return p < 0.0001 ? 'P < 0.0001' : 'P = ' + p.toFixed(4); }
  function pct(a) { return String(parseFloat((100 * (1 - a)).toFixed(2))); }
  function uniq(a) { var o = []; a.forEach(function (x) { if (o.indexOf(x) < 0) o.push(x); }); return o; }
  function head(r, k) { var h = (r.headline || []).filter(function (x) { return x[0] === k; })[0]; return h ? h[1] : null; }
  R.fmt = fmt; R.fmtP = fmtP;

  /* ---------- statistics ---------- */
  var TEST_METHOD = {
    describe: function () { return 'Descriptive statistics (n, mean, SD, SEM, confidence interval of the mean, median and quartiles) were calculated for each sample.'; },
    normality: function () { return 'Normality of each sample was assessed with the Shapiro-Wilk test, the D\u2019Agostino-Pearson omnibus test (n \u2265 8) and the Kolmogorov-Smirnov test with Lilliefors\u2019 correction (n \u2265 5).'; },
    t_unpaired: function (r) { return 'Two independent samples were compared with an unpaired ' + sided(r) + ' Student\u2019s t test (equal variances assumed; an F test of the variances is reported).'; },
    t_welch: function (r) { return 'Two independent samples were compared with Welch\u2019s ' + sided(r) + ' t test (unequal variances allowed; Welch-Satterthwaite degrees of freedom).'; },
    t_paired: function (r) { return 'Paired measurements were compared with a ' + sided(r) + ' paired t test.'; },
    t_one: function (r) { return 'A sample mean was compared with a hypothetical value with a ' + sided(r) + ' one-sample t test.'; },
    mannwhitney: function (r) { return 'Two independent samples were compared with the ' + sided(r) + ' Mann-Whitney U test (exact P values when one sample had 8 or fewer values and there were no ties, otherwise the normal approximation with tie correction).'; },
    wilcoxon: function (r) { return 'Paired measurements were compared with the ' + sided(r) + ' Wilcoxon matched-pairs signed-rank test (pairs with a difference of zero were dropped; exact or approximate P values as chosen automatically by SciPy).'; },
    anova: function (r) {
      var s = 'Three or more independent samples were compared by one-way ANOVA (equal variances assumed; Brown-Forsythe test of the variances reported)';
      var ph = { tukey: 'Tukey\u2019s honestly significant difference test (all pairs)', dunnett: 'Dunnett\u2019s test (each sample against the control)', sidak: 'Sidak\u2019s multiple comparisons test on the pooled variance', bonferroni: 'Bonferroni\u2019s multiple comparisons test on the pooled variance' }[phKey(r)];
      return s + (ph ? ', followed by ' + ph + '; P values and confidence intervals are adjusted for multiple comparisons.' : '.');
    },
    welch_anova: function () { return 'Three or more independent samples were compared with Welch\u2019s ANOVA, which does not assume equal variances.'; },
    kruskal: function (r) { return 'Three or more independent samples were compared with the Kruskal-Wallis test (tie-corrected H)' + (r.posthoc_name ? ', followed by Dunn\u2019s multiple comparisons test with ' + (/Holm/.test(r.posthoc_name) ? 'Holm' : 'Bonferroni') + ' adjustment.' : '.'); }
  };
  function sided(r) { return r.alternative === 'two-sided' || !r.alternative ? 'two-tailed' : 'one-tailed (' + r.alternative.replace('less', 'first sample lower').replace('greater', 'first sample higher') + ')'; }
  function phKey(r) { var n = r.posthoc_name || ''; return /Tukey/.test(n) ? 'tukey' : /Dunnett/.test(n) ? 'dunnett' : /Sidak/.test(n) ? 'sidak' : /Bonferroni/.test(n) ? 'bonferroni' : ''; }

  function pairLine(p, r) {
    var adj = !!r.posthoc_name, dl = p.diff_label || 'mean difference', s = p.a + ' vs. ' + p.b + ': ';
    if (p.stat_name === 't' && p.df != null && !adj) s += 't(' + fmt(p.df) + ') = ' + fmt(p.stat) + ', ';
    else if (p.stat_name && !adj && p.stat_name !== 'q') s += p.stat_name + ' = ' + fmt(p.stat) + ', ';
    s += dl + ' ' + fmt(p.diff);
    if (p.ci_lo != null) s += ' (' + pct(r.alpha) + '% CI ' + fmt(p.ci_lo) + ' to ' + fmt(p.ci_hi) + ')';
    return s + ', ' + (adj ? 'adjusted ' : '') + fmtP(p.p);
  }
  function describeLine(r) {
    if (!r.groups || !r.groups.length) return null;
    return r.groups.filter(function (g) { return g.n; }).map(function (g) { return g.name + ': ' + fmt(g.mean) + (g.sd != null ? ' \u00b1 ' + fmt(g.sd) : '') + ' (n = ' + g.n + ')'; }).join('; ') + ' (mean \u00b1 SD).';
  }
  function analysisResults(r) {
    var L = [], t = r.test, d = describeLine(r);
    if (t === 'describe') { if (d) L.push(d); return L; }
    if (t === 'normality') {
      var bad = [];
      (r.normality || []).forEach(function (x) { x.tests.forEach(function (q) { if (!q.passes) bad.push(x.name + ' (' + q.test + ', ' + fmtP(q.p) + ')'); }); });
      L.push(bad.length ? 'Normality was rejected at \u03b1 = ' + r.alpha + ' for: ' + bad.join('; ') + '.' : 'Normality was not rejected at \u03b1 = ' + r.alpha + ' in any sample by any test that could be run.');
      (r.normality || []).forEach(function (x) { if (!x.tests.length) L.push(x.name + ': too few values to test (n = ' + x.n + ').'); });
      return L;
    }
    if (d) L.push(d);
    if (t === 'anova') {
      L.push('One-way ANOVA: F(' + head(r, 'df') + ') = ' + fmt(head(r, 'F')) + ', ' + fmtP(head(r, 'P value')) + ', R\u00b2 = ' + fmt(head(r, 'R squared')) + '.');
      if (r.variance_test && r.variance_test.p != null && r.variance_test.p < r.alpha) L.push('The Brown-Forsythe test indicated unequal variances (' + fmtP(r.variance_test.p) + '); Welch\u2019s ANOVA does not assume equal variances.');
    } else if (t === 'welch_anova') L.push('Welch\u2019s ANOVA: F(' + head(r, 'df') + ') = ' + fmt(head(r, 'Welch F')) + ', ' + fmtP(head(r, 'P value')) + '.');
    else if (t === 'kruskal') L.push('Kruskal-Wallis test: H(' + head(r, 'df') + ') = ' + fmt(head(r, 'H (tie-corrected)')) + ', ' + fmtP(head(r, 'P value')) + '.');
    var pairs = r.pairs || [];
    if (pairs.length) {
      var all = pairs.length <= 12, show = all ? pairs : pairs.filter(function (p) { return p.sig; });
      if (r.posthoc_name) L.push(r.posthoc_name.replace(/ \(.*$/, '') + ':');
      show.forEach(function (p) { L.push((r.posthoc_name ? '  ' : '') + pairLine(p, r) + '.'); });
      if (!all) L.push('(' + (pairs.length - show.length) + ' further comparison' + (pairs.length - show.length === 1 ? '' : 's') + ' not significant and not listed.)');
    }
    if (r.extra && r.extra['pairs used'] != null) L.push(r.extra['pairs used'] + ' pairs were used.');
    return L;
  }

  /* ---------- curve fitting ---------- */
  function fitMethods(r, spec) {
    var ps0 = (spec && spec.params) || {}, userInit = Object.keys(ps0).some(function (n) { return ps0[n] && ps0[n].init != null; });
    var out = [], s = 'Curves were fitted by nonlinear least squares (scipy.optimize.curve_fit; Levenberg-Marquardt, or the trust-region reflective algorithm when parameters were bounded; ' + (userInit ? 'from the starting values supplied' : 'from automatic starting values, several starting points being tried and the solution with the lowest sum of squares kept') + ') to the ' + r.label + ' (' + r.eq + ').';
    out.push(s);
    var bits = [];
    if (r.weights === '1/y2') bits.push('Points were weighted by 1/Y\u00b2 (relative weighting).'); else if (r.weights === '1/y') bits.push('Points were weighted by 1/Y.'); else bits.push('Points were not weighted.');
    if (r.transform === 'ln') bits.push('The fit was made to ln(Y); curves are shown back-transformed.');
    var ps = (spec && spec.params) || {}, fixed = [], bound = [];
    Object.keys(ps).forEach(function (n) { var p = ps[n] || {}; if (p.fixed != null) fixed.push(n + ' was held constant at ' + fmt(p.fixed)); else if (p.lo != null || p.hi != null) bound.push(n + ' was constrained to ' + (p.lo != null ? '\u2265 ' + fmt(p.lo) : '') + (p.lo != null && p.hi != null ? ' and ' : '') + (p.hi != null ? '\u2264 ' + fmt(p.hi) : '')); });
    if (fixed.length) bits.push(fixed.join('; ') + '.'); if (bound.length) bits.push(bound.join('; ') + '.');
    bits.push('Parameter standard errors come from the covariance matrix scaled by the residual variance, and ' + pct(r.alpha) + '% confidence intervals use Student\u2019s t distribution with n \u2212 p degrees of freedom. Goodness of fit is given as R\u00b2 (about the weighted mean) and Sy.x.');
    if ((r.fits || []).some(function (f) { return (f.derived || []).length; })) bits.push('Derived quantities were calculated from the fitted parameters, with standard errors by the delta method' + (r.transform === 'ln' && (r.fits || []).some(function (f) { return (f.derived || []).some(function (x) { return /Doubling/.test(x.name); }); }) ? ' (doubling time = ln 2 / \u03bc, \u03bc being the specific growth rate of the ln-transformed data)' : '') + '.');
    out.push(bits.join(' '));
    if (r.compare) out.push('Two models were compared with the corrected Akaike information criterion (AICc; K = fitted parameters + 1)' + (r.compare.rows.some(function (x) { return x.F != null; }) ? ' and the extra-sum-of-squares F test (valid for nested models)' : '') + '.');
    if (r.group_test) out.push('Whether parameters differed between groups was tested by fitting all groups simultaneously with one parameter shared and the others free, and comparing this with separate fits of every group by the extra-sum-of-squares F test (and AICc); each parameter was tested on its own' + (r.group_test.rows.some(function (x) { return x.all; }) ? ', and a model with every parameter shared (one curve for all groups) was tested too' : '') + '. This F test assumes that the scatter of the data matches the weighting chosen.');
    return out;
  }
  function fitResults(r) {
    var L = [];
    (r.fits || []).forEach(function (f) {
      var ps = f.params.map(function (p) { return p.name + ' = ' + fmt(p.value) + (p.fixed ? ' (fixed)' : p.se != null ? ' \u00b1 ' + fmt(p.se) : ' (SE not determined)'); }).join(', ');
      var line = f.name + ': ' + ps + ' (best-fit \u00b1 SE); R\u00b2 = ' + fmt(f.rsq) + ', n = ' + f.n + '.';
      var der = (f.derived || []).map(function (x) { return x.name + ' = ' + fmt(x.value) + (x.se != null ? ' \u00b1 ' + fmt(x.se) : '') + (x.unit ? ' ' + x.unit : ''); });
      if (der.length) line += ' ' + der.join('; ') + '.';
      L.push(line);
      (f.messages || []).forEach(function (m) { L.push('  Note for ' + f.name + ': ' + m); });
    });
    if (r.compare) r.compare.rows.forEach(function (x) { L.push('Model comparison, ' + x.name + ': AICc ' + fmt(x.aicc_a) + ' (' + r.label + ') vs ' + fmt(x.aicc_b) + ' (' + r.compare.b_label + '), difference ' + fmt(x.delta_aicc) + (x.F != null ? '; F(' + x.F_df.join(', ') + ') = ' + fmt(x.F) + ', ' + fmtP(x.F_p) : '') + '.'); });
    if (r.group_test) r.group_test.rows.forEach(function (x) {
      if (x.error) { L.push((x.all ? 'One curve for all groups' : x.param) + ': ' + x.error); return; }
      var sig = x.p != null && x.p < r.alpha;
      L.push(x.all ? 'One curve for all groups: F(' + x.df1 + ', ' + x.df2 + ') = ' + fmt(x.F) + ', ' + fmtP(x.p) + (sig ? ' (one curve is not sufficient).' : ' (one curve is not rejected).') : x.param + ' shared across groups (' + fmt(x.values[x.param]) + (x.se[x.param] != null ? ' \u00b1 ' + fmt(x.se[x.param]) : '') + '): F(' + x.df1 + ', ' + x.df2 + ') = ' + fmt(x.F) + ', ' + fmtP(x.p) + (sig ? ' (differs between groups).' : ' (no evidence of a difference).'));
    });
    return L;
  }

  /* ---------- the whole report ---------- */
  R.build = function (sheet, analyses, fits) {
    analyses = analyses || []; fits = fits || [];
    var methods = [], results = [], used = {}, alphas = [], sci = '', recs = [], statsmodels = false;
    analyses.forEach(function (a) {
      var r = a.result || {}; if (!r.test) return; alphas.push(r.alpha);
      if (r.test === 'normality' || r.test === 'welch_anova') statsmodels = true;
      var m = TEST_METHOD[r.test]; if (m) { var s = m(r); if (!used[s]) { used[s] = 1; methods.push(s); } }
      results.push({ title: a.name, lines: analysisResults(r) });
      recs.push(a.name + ': ' + (r.checked_against || '') + (r.compared_with_prism === false ? ' Not compared with Prism output.' : ''));
      if (r.versions && r.versions.scipy) sci = r.versions;
    });
    fits.forEach(function (f) {
      var r = f.result || {}; if (!r.fits) return; alphas.push(r.alpha);
      fitMethods(r, f.spec).forEach(function (s) { if (!used[s]) { used[s] = 1; methods.push(s); } });
      results.push({ title: f.name, lines: fitResults(r) });
      recs.push(f.name + ': ' + (r.checked_against || '') + (r.compared_with_prism === false ? ' Not compared with Prism output.' : ''));
      if (r.versions && r.versions.scipy) sci = r.versions;
    });
    alphas = uniq(alphas);
    if (alphas.length) methods.push('Statistical significance was defined as P < ' + alphas.map(String).join(' / ') + (alphas.length > 1 ? ' (as set in each analysis)' : '') + '. Confidence intervals are ' + alphas.map(function (a) { return pct(a) + '%'; }).join(' / ') + '.');
    var sw = '';
    if (analyses.length || fits.length) sw = 'Calculations were done in the Data Lab of the in-house Lab Notes application using Python' + (sci ? ' with SciPy ' + sci.scipy + ' and NumPy ' + sci.numpy : ' with SciPy and NumPy') + (statsmodels ? ' and statsmodels' : '') + '.';
    var refs = [];
    if (sw) { refs.push('Virtanen P, et al. (2020) SciPy 1.0: fundamental algorithms for scientific computing in Python. Nature Methods 17:261-272.'); refs.push('Harris CR, et al. (2020) Array programming with NumPy. Nature 585:357-362.'); if (statsmodels) refs.push('Seabold S, Perktold J (2010) Statsmodels: econometric and statistical modeling with Python. Proceedings of the 9th Python in Science Conference.'); }
    return { table: sheet ? sheet.name : '', software: sw, methods: methods, results: results, references: refs, records: uniq(recs) };
  };
  R.text = function (rep, opts) {
    opts = opts || {}; var o = [];
    if (rep.methods.length || rep.software) { o.push('METHODS (statistics and curve fitting)'); o.push(''); o.push(rep.methods.concat(rep.software ? [rep.software] : []).join(' ')); o.push(''); }
    if (opts.results !== false && rep.results.length) { o.push('RESULTS (numbers exactly as stored in the saved analyses)'); rep.results.forEach(function (x) { o.push(''); o.push(x.title); x.lines.forEach(function (l) { o.push(l); }); }); o.push(''); }
    if (rep.references.length && opts.references !== false) { o.push('REFERENCES'); rep.references.forEach(function (x) { o.push(x); }); o.push(''); }
    if (opts.records !== false && rep.records.length) { o.push('FOR YOUR RECORDS (not part of the methods text)'); rep.records.forEach(function (x) { o.push('- ' + x); }); }
    return o.join('\n').replace(/\n+$/, '\n');
  };

  /* ---------- CSV ---------- */
  R.csv = function (rows) { return rows.map(function (r) { return r.map(function (v) { v = v == null ? '' : String(v); return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join(','); }).join('\r\n') + '\r\n'; };
  R.sheetCsv = function (sh) {
    var d = sh.data, hdr = d.cols.map(function (c) { return c.role === 'x' ? (d.xTitle || 'X') : c.role === 'label' ? (d.labelTitle || 'Group') : (c.group == null ? '' : c.group); });
    return R.csv([hdr].concat((d.rows || []).map(function (r) { return r.map(function (v) { return v == null ? '' : v; }); })));
  };

  /* ---------- ZIP (stored, no compression) ---------- */
  var CRC = (function () { var t = [], c, n, k; for (n = 0; n < 256; n++) { c = n; for (k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  function crc32(b) { var c = 0xFFFFFFFF; for (var i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
  function utf8(s) { if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(s); var e = unescape(encodeURIComponent(s)), b = new Uint8Array(e.length); for (var i = 0; i < e.length; i++) b[i] = e.charCodeAt(i); return b; }
  Z.crc32 = crc32;
  Z.make = function (files, when) {
    var d = when || new Date(), time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), date = ((Math.max(d.getFullYear(), 1980) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    var parts = [], central = [], offset = 0;
    files.forEach(function (f) {
      var name = utf8(f.name), data = typeof f.data === 'string' ? utf8(f.data) : f.data, crc = crc32(data);
      var lh = new Uint8Array(30 + name.length), v = new DataView(lh.buffer);
      v.setUint32(0, 0x04034b50, true); v.setUint16(4, 20, true); v.setUint16(6, 0x0800, true); v.setUint16(8, 0, true); v.setUint16(10, time, true); v.setUint16(12, date, true); v.setUint32(14, crc, true); v.setUint32(18, data.length, true); v.setUint32(22, data.length, true); v.setUint16(26, name.length, true); v.setUint16(28, 0, true); lh.set(name, 30);
      var ch = new Uint8Array(46 + name.length), w = new DataView(ch.buffer);
      w.setUint32(0, 0x02014b50, true); w.setUint16(4, 20, true); w.setUint16(6, 20, true); w.setUint16(8, 0x0800, true); w.setUint16(10, 0, true); w.setUint16(12, time, true); w.setUint16(14, date, true); w.setUint32(16, crc, true); w.setUint32(20, data.length, true); w.setUint32(24, data.length, true); w.setUint16(28, name.length, true); w.setUint32(42, offset, true); ch.set(name, 46);
      parts.push(lh, data); central.push(ch); offset += lh.length + data.length;
    });
    var csize = central.reduce(function (a, b) { return a + b.length; }, 0), end = new Uint8Array(22), e = new DataView(end.buffer);
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, csize, true); e.setUint32(16, offset, true);
    var all = parts.concat(central, [end]), total = all.reduce(function (a, b) { return a + b.length; }, 0), out = new Uint8Array(total), p = 0;
    all.forEach(function (b) { out.set(b, p); p += b.length; });
    return out;
  };
})(typeof window !== 'undefined' ? window : globalThis);
/* END (datalab-report-core) */
