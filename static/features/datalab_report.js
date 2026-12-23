/* BEGIN (datalab-report) */
/* Data Lab Report tab (datalab-report v1): for any table, a methods and statistics text written from the saved analyses (Analyze tab) and fits (Fit tab), and a project bundle (.zip)
   with the data, the settings and results, the graphs and the text. The wording and the zip writer are in datalab_report_core.js (checked in tests/dl_report.js, tests/t_zip.py).
   Nothing is invented: a method is described only if it was run, and the numbers are those stored in the results. Plugs in through window._dluApi.HOOK.tabs. */
(function () {
  if (typeof DL === 'undefined' || !DL.report || typeof _dluApi === 'undefined' || !_dluApi.HOOK || !_dluApi.HOOK.tabs) { if (window.console) console.warn('datalab-report: not installed, Data Lab was not found'); return; }
  var A = _dluApi, U = A.U, E = A.E, $ = A.$, T = A.T, HOOK = A.HOOK, R = DL.report;
  var S = { analyses: [], fits: [], opts: { results: true, references: true, records: true }, err: '' };

  function css() {
    if ($('dlr-css')) return;
    var s = document.createElement('style'); s.id = 'dlr-css';
    s.textContent = '.dlr-main{flex:1;display:flex;flex-direction:column;padding:10px 16px 16px;min-width:0;color:#4a4139;font-size:13px}.dlr-text{flex:1;min-height:340px;width:100%;box-sizing:border-box;font:12.5px/1.5 Georgia,serif;padding:10px 12px;border:1px solid #e1dacb;border-radius:6px;background:#fff;color:#2f2923;resize:vertical}' +
      '.dlr-hint{font-size:11.5px;color:#8a7f72;margin:3px 0 8px;line-height:1.4}.dlr-empty{color:#8a7f72;padding:30px 10px;text-align:center}.dlr-list{font-size:12.5px;margin:4px 0 8px;padding-left:16px}.dlr-list li{margin:2px 0}';
    document.head.appendChild(s);
  }
  async function getList(path) { try { var r = await api('GET', path); return r.items || []; } catch (e) { return []; } }   /* a missing feature (404) just means nothing saved */
  async function reportTab() {
    css(); var b = $('dlu-body'); if (!b || !U.cur) return; var id = U.cur.id;
    b.innerHTML = '<div class="dlr-empty">Loading\u2026</div>';
    var an = await getList('/api/datalab/analyses?sheet_id=' + id), fi = await getList('/api/datalab/fits?sheet_id=' + id);
    if (!U.cur || U.cur.id !== id || U.tab !== 'report' || !$('dlu-body')) return;
    S.analyses = an; S.fits = fi; draw();
  }
  function current() { return R.build(U.cur, S.analyses, S.fits); }
  function draw() {
    var b = $('dlu-body'); if (!b) return; var rep = current(), n = S.analyses.length + S.fits.length;
    var ctl = '<h4>This table</h4><div class="dlr-hint">The text is written from what is saved on this table: ' + S.analyses.length + ' analys' + (S.analyses.length === 1 ? 'is' : 'es') + ' (Analyze tab) and ' + S.fits.length + ' fit' + (S.fits.length === 1 ? '' : 's') + ' (Fit tab).</div>' +
      (n ? '<ul class="dlr-list">' + S.analyses.map(function (a) { return '<li>' + E(a.name) + '</li>'; }).concat(S.fits.map(function (f) { return '<li>' + E(f.name) + ' (fit)</li>'; })).join('') + '</ul>' : '') +
      '<h4>Include</h4>' + [['results', 'The results (numbers as stored)'], ['references', 'References'], ['records', 'Notes for your records']].map(function (o) { return '<div class="dlu-row"><label><input type="checkbox" data-k="' + o[0] + '"' + (S.opts[o[0]] ? ' checked' : '') + ' onchange="_dlr.opt(this)"> ' + o[1] + '</label></div>'; }).join('') +
      '<h4>Project bundle</h4><div class="dlr-hint">One .zip with the data (CSV and JSON), every graph (SVG and settings), every saved analysis and fit (settings, the numbers they used, results, CSV), and this text.</div><div class="dlu-row"><button type="button" class="dlu-btn pri" onclick="_dlr.bundle()">Download project bundle</button></div>';
    b.innerHTML = '<div class="dlu-gwrap"><div class="dlu-ctl" id="dlr-ctl">' + ctl + '</div><div class="dlr-main" id="dlr-main"></div></div>';
    var m = $('dlr-main');
    if (!n) { m.innerHTML = '<div class="dlr-empty">Nothing to write about yet.<br>Run an analysis (Analyze tab) or a curve fit (Fit tab). Each one is saved and appears here as methods text with its numbers.</div>'; return; }
    m.innerHTML = '<div class="dlr-hint">Edit freely; edits are not saved, so copy or download the text when you are happy with it. The results are the saved ones: if the table has changed since, update the analysis or fit first.</div>' +
      '<textarea class="dlr-text" id="dlr-text" spellcheck="false" aria-label="Methods and statistics text"></textarea><div class="dlu-row" style="margin-top:8px"><button type="button" class="dlu-btn" onclick="_dlr.copy()">Copy text</button><button type="button" class="dlu-btn" onclick="_dlr.txt()">Download .txt</button></div>';
    $('dlr-text').value = R.text(rep, S.opts);
  }
  function safe(s) { return String(s).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 80) || 'untitled'; }
  function names(items, prefix) { var seen = {}; return items.map(function (it, i) { var base = (prefix + String(i + 1).padStart(2, '0') + ' ' + safe(it.name)), k = base, n = 1; while (seen[k]) k = base + ' (' + (++n) + ')'; seen[k] = 1; return k; }); }
  function readme(rep) {
    var sh = U.cur, ver = ''; S.analyses.concat(S.fits).forEach(function (x) { if (x.result && x.result.versions && x.result.versions.scipy) ver = 'SciPy ' + x.result.versions.scipy + ', NumPy ' + x.result.versions.numpy; });
    return ['Lab Notes Data Lab: project bundle', 'Table: ' + sh.name + (sh.project ? ' (project: ' + sh.project + ')' : ''), 'Kind: ' + sh.kind + ' table', 'Made: ' + A.today(), ver ? 'Calculated with ' + ver : null, '',
      'Files', '  data.csv                       the table; can be imported back into the Data Lab (header row = group names, replicates repeat the name)', '  table.json                     the table with its column roles and titles', '  methods_and_results.txt        the methods and statistics text with the numbers',
      '  graphs/                        each graph as SVG, with its settings (.json)', '  analyses/                      each saved analysis: settings, the numbers it used and the result (.json), and the result as rows (.csv)', '  fits/                          each saved curve fit: the same, plus the residuals (.csv)', '',
      'Reproducing a result: the .json of an analysis or fit holds its settings (spec) and the samples or points it used (result.inputs); the Data Lab re-runs it from the table.',
      'Checks: the statistical routines and fits are compared in tests with independent calculations (named in each result as checked_against). They have not yet been compared with the output of commercial programs such as Prism.'].filter(function (l) { return l !== null; }).join('\n') + '\n';
  }
  window._dlr = {
    opt: function (el) { S.opts[el.dataset.k] = el.checked; draw(); },
    copy: function () {
      var ta = $('dlr-text'); if (!ta) return; ta.focus(); ta.select();
      if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(ta.value).then(function () { T('Text copied'); }, function () { T('Could not copy here; select the text and copy', true); });
      else { var ok = false; try { ok = document.execCommand('copy'); } catch (e) { /* not allowed */ } T(ok ? 'Text copied' : 'Could not copy here; select the text and copy', !ok); }
    },
    txt: function () { var ta = $('dlr-text'); if (!ta) return; A.download(new Blob([ta.value], { type: 'text/plain;charset=utf-8' }), safe(U.cur.name) + ' - methods.txt'); },
    bundle: function () {
      try {
        var sh = U.cur, rep = current(), files = [], an = names(S.analyses, ''), fn = names(S.fits, '');
        files.push({ name: 'README.txt', data: readme(rep) });
        files.push({ name: 'data.csv', data: R.sheetCsv(sh) });
        files.push({ name: 'table.json', data: JSON.stringify({ name: sh.name, project: sh.project, kind: sh.kind, data: sh.data }, null, 1) });
        files.push({ name: 'methods_and_results.txt', data: R.text(rep) });
        var gn = names(U.graphs, '');
        U.graphs.forEach(function (g, i) { var r = DL.render(sh.data, g.spec); files.push({ name: 'graphs/' + gn[i] + '.svg', data: r.svg }); files.push({ name: 'graphs/' + gn[i] + '.json', data: JSON.stringify({ name: g.name, spec: g.spec }, null, 1) }); });
        S.analyses.forEach(function (a, i) { files.push({ name: 'analyses/' + an[i] + '.json', data: JSON.stringify({ name: a.name, spec: a.spec, result: a.result }, null, 1) }); if (window._dls && _dls.rowsOf && a.result && a.result.test) files.push({ name: 'analyses/' + an[i] + '.csv', data: R.csv(_dls.rowsOf(a.result)) }); });
        S.fits.forEach(function (f, i) { files.push({ name: 'fits/' + fn[i] + '.json', data: JSON.stringify({ name: f.name, spec: f.spec, result: f.result }, null, 1) }); if (window._dlf && _dlf.rowsOf && f.result && f.result.fits) { files.push({ name: 'fits/' + fn[i] + '.csv', data: R.csv(_dlf.rowsOf(f.result)) }); files.push({ name: 'fits/' + fn[i] + ' - residuals.csv', data: R.csv(_dlf.residRows(f.result)) }); } });
        A.download(new Blob([DL.zip.make(files)], { type: 'application/zip' }), safe(sh.name) + ' - project.zip'); T('Bundle downloaded (' + files.length + ' files)');
      } catch (e) { T('Could not make the bundle: ' + A.errText(e), true); }
    }
  };
  HOOK.tabs.push({ key: 'report', label: 'Report', draw: reportTab });
})();
/* END (datalab-report) */
