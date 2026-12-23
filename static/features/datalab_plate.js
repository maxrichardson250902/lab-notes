/* BEGIN (datalab-plate) */
/* Data Lab plate runs, UI (datalab-plate v1). Import a BMG LABTECH plate reader workbook, then work from three tabs:
     Plate    the plate map from the file's layout: click a well to leave it out; groups with role (sample / control / blank), label, concentration + unit.
     Curves   blank subtraction, normalisation, time axis, which groups to show, error bars; a live graph with the injection marked; export / Workflow / "Save as table".
     Results  per-group and per-well numbers (first reading, pre-injection level, fold change, time to half-recovery, initial rate), quality checks, CSV, "Make a table" from any metric.
   The maths is in datalab_plate_core.js (DL.plate, checked against numpy / scipy); storage in features/datalab_plate. Plugs into the Data Lab list and main area through window._dluApi.HOOK. */
(function () {
  if (typeof DL === 'undefined' || !DL.plate || typeof _dluApi === 'undefined') { if (window.console) console.warn('datalab-plate: not installed, Data Lab was not found'); return; }
  var A = _dluApi, U = A.U, E = A.E, $ = A.$, T = A.T, P = DL.plate;
  var PL = { list: [], cur: null, st: null, tab: 'plate', saveT: null, pr: null };

  function css() {
    if ($('dlp-css')) return;
    var s = document.createElement('style'); s.id = 'dlp-css';
    s.textContent = [
      '.dlu-sec{margin:10px 8px 4px;font-size:11px;color:#8a7f72;text-transform:uppercase;letter-spacing:.05em}',
      '.pl-info{padding:7px 12px;font-size:12px;color:#6a5f52;border-bottom:1px solid #f0ebe3}.pl-warn{color:#b0412f}',
      '.pl-wrap{display:flex;gap:14px;padding:12px;overflow:auto;flex:1;min-height:0;align-items:flex-start;flex-wrap:wrap}',
      '.pl-map{border-collapse:separate;border-spacing:3px;font-size:11px}.pl-map th{font-weight:600;color:#8a7f72;font-size:11px;padding:0 2px}',
      '.pl-w{width:58px;height:46px;border-radius:7px;border:2px solid transparent;cursor:pointer;font-size:10.5px;line-height:1.1;padding:2px;color:#fff;text-shadow:0 0 2px rgba(0,0,0,.55);position:relative;overflow:hidden;word-break:break-all}',
      '.pl-w.e{background:#f4f1ea;border:1px dashed #d9d2c3;cursor:default;color:#c9c0ae;text-shadow:none}.pl-w.bl{border:2px dashed #222}',
      '.pl-w.x{filter:grayscale(1) brightness(1.5);opacity:.55}.pl-w.x::after{content:"\\u00d7";position:absolute;inset:0;font-size:26px;line-height:44px;color:#b0412f;text-shadow:none}',
      '.pl-w .inj{position:absolute;right:3px;top:0;font-size:10px;color:#fff;text-shadow:0 0 2px #000}.pl-w:focus-visible{outline:2px solid #5b7aa0;outline-offset:1px}',
      '.pl-gt{border-collapse:collapse;font-size:12.5px}.pl-gt th{text-align:left;font-size:11px;color:#8a7f72;font-weight:600;padding:2px 6px}.pl-gt td{padding:2px 5px;border-top:1px solid #f0ebe3}',
      '.pl-gt input[type=text],.pl-gt select{padding:2px 5px;border:1px solid #d5cec0;border-radius:4px;font-size:12px;background:#faf8f4;color:#4a4139}.pl-chip{display:inline-block;width:14px;height:14px;border-radius:4px;vertical-align:middle}',
      '.pl-res{border-collapse:collapse;font-size:12.5px;margin:6px 12px}.pl-res th{background:#f4efe6;font-weight:600;color:#6a5f52;padding:4px 8px;text-align:right;position:sticky;top:0}.pl-res th:first-child,.pl-res td:first-child{text-align:left}',
      '.pl-res td{padding:3px 8px;text-align:right;border-top:1px solid #f0ebe3;white-space:nowrap}.pl-res td.na{color:#b5ab9b}.pl-res small{color:#8a7f72}',
      '.pl-res tr:nth-child(even) td{background:#fcfaf6}.pl-res tbody tr:hover td{background:#f4efe6}',
      '.pl-box{border:1px solid #e1dacb;border-radius:6px;padding:8px 12px;margin:8px 12px;font-size:12.5px;background:#fdfcf9}.pl-box h4{margin:0 0 6px;font-size:12.5px}',
      '.pl-list{max-height:170px;overflow:auto;border:1px solid #e8e2d8;border-radius:4px;padding:3px 6px;margin:4px 0}.pl-list label{display:flex;gap:5px;align-items:center;font-size:12px;margin:1px 0}'
    ].join('\n');
    document.head.appendChild(s);
  }
  function stat(m) { A.stat(m); }
  function fnum(v) { if (v == null || !isFinite(v)) return '\u2014'; var a = Math.abs(v); if (a >= 1e5) return v.toExponential(3).replace('e+', 'e'); if (a >= 100) return v.toFixed(0); if (a >= 10) return v.toFixed(1); if (a >= 1) return v.toFixed(2); if (a === 0) return '0'; return v.toPrecision(3); }
  function pm(m) { if (!m || !m.n) return null; return fnum(m.mean) + (m.sd != null ? ' <small>\u00b1 ' + fnum(m.sd) + '</small>' : ''); }

  /* ---------- storage ---------- */
  async function load() {
    try { var d = await api('GET', '/api/datalab/plates'); PL.list = d.items || []; } catch (e) { PL.list = []; }
    if (U.mode === 'plate' && PL.cur) return true;
    var last = parseInt(A.ls('dlu_plate') || '', 10), mode = A.ls('dlu_mode');
    if (mode === 'plate' && PL.list.some(function (p) { return p.id === last; })) { await open(last, true); return true; }
    return false;
  }
  async function open(id, quiet) {
    if (PL.saveT) await saveNow();
    try { var p = await api('GET', '/api/datalab/plates/' + id); PL.cur = p; PL.st = P.merge(p, p.settings); } catch (e) { T('Could not open that plate run: ' + A.errText(e), true); return; }
    U.mode = 'plate'; U.cur = null; PL.pr = null; A.ls('dlu_mode', 'plate'); A.ls('dlu_plate', String(id)); if (!quiet) { A.drawList(); A.drawMain(); A.autoCollapse && A.autoCollapse(); }
  }
  function dirty() { PL.pr = null; stat('Unsaved\u2026'); clearTimeout(PL.saveT); PL.saveT = setTimeout(saveNow, 700); }
  async function saveNow() {
    clearTimeout(PL.saveT); PL.saveT = null; if (!PL.cur) return; var id = PL.cur.id;
    stat('Saving\u2026'); try { await api('PUT', '/api/datalab/plates/' + id, { settings: PL.st }); stat('Saved \u2713'); } catch (e) { stat('Not saved'); T('Could not save: ' + A.errText(e), true); }
  }
  function proc() { if (!PL.pr) PL.pr = P.process(PL.cur, PL.st); return PL.pr; }

  /* ---------- the sidebar list and the main area ---------- */
  function listHtml(q) {
    q = (q || '').toLowerCase(); var items = PL.list.filter(function (p) { return !q || (p.name + ' ' + (p.project || '')).toLowerCase().indexOf(q) >= 0; });
    if (!items.length) return '';
    return '<div class="dlu-sec">Plate runs</div>' + items.map(function (p) { return '<div class="dlu-item' + (U.mode === 'plate' && PL.cur && PL.cur.id === p.id ? ' on' : '') + '" tabindex="0" role="button" onclick="_dlp.open(' + p.id + ')" onkeydown="if(event.key===\'Enter\')_dlp.open(' + p.id + ')">' + E(p.name) + '<small>Plate \u00b7 ' + p.n_wells + ' wells \u00b7 ' + p.n_times + ' readings' + (p.project ? ' \u00b7 ' + E(p.project) : '') + '</small></div>'; }).join('');
  }
  function main() {
    if (!PL.cur) return false; css(); var m = $('dlu-main'), p = PL.cur, d = p.data, mt = p.meta, inj = mt.injection;
    m.innerHTML = '<div class="dlu-head"><input class="dlu-name" id="pl-nm" value="' + E(p.name) + '" aria-label="Name" onchange="_dlp.rename(this.value)"><input id="pl-pj" list="global-projects" placeholder="Project" value="' + E(p.project || '') + '" aria-label="Project" style="width:150px" onchange="_dlp.project(this.value)">' +
      '<span class="hint" style="font-size:11.5px;color:#8a7f72">Plate run</span><button type="button" class="dlu-btn danger" onclick="_dlp.remove()">Delete</button><span id="dlu-saved" style="font-size:11.5px;color:#8a7f72" aria-live="polite"></span>' +
      '<div class="dlu-tabs" role="tablist">' + [['plate', 'Plate'], ['curves', 'Curves'], ['results', 'Results']].map(function (t) { return '<button type="button" class="dlu-tab' + (PL.tab === t[0] ? ' on' : '') + '" role="tab" onclick="_dlp.tab(\'' + t[0] + '\')">' + t[1] + '</button>'; }).join('') + '</div></div>' +
      '<div class="pl-info">' + E(mt.measurement || 'Plate read') + (mt.wavelength ? ' \u00b7 ' + E(mt.wavelength) : '') + ' \u00b7 ' + d.times.length + ' readings (' + d.times[0] + '\u2013' + d.times[d.times.length - 1] + ' min) \u00b7 ' + mt.n_wells + ' wells in ' + mt.n_groups + ' groups' + (inj ? ' \u00b7 injection at ' + inj.time_min.toFixed(1) + ' min (data point ' + inj.data_point + ', ' + inj.wells + ' wells)' + (inj.time_source === 'label' ? ' <span class="pl-warn">time taken from the reading, not the file</span>' : '') : ' \u00b7 no injection') +
      (mt.test_name ? ' \u00b7 ' + E(mt.test_name) : '') + (mt.date ? ' \u00b7 ' + E(mt.date) : '') + (mt.warnings && mt.warnings.length ? '<br><span class="pl-warn">' + mt.warnings.map(E).join(' \u00b7 ') + '</span>' : '') + '</div><div class="dlu-body" id="dlu-body"></div>';
    if (PL.tab === 'curves') drawCurves(); else if (PL.tab === 'results') drawResults(); else drawPlate();
    return true;
  }

  /* ---------- Plate tab ---------- */
  function groupColor(i) { return DL.palette[i % DL.palette.length]; }
  function drawPlate() {
    var b = $('dlu-body'); if (!b) return; var d = PL.cur.data, st = PL.st, groups = P.groupList(PL.cur, st), gi = {}, ex = {}, i = 0;
    groups.forEach(function (g) { gi[g.name] = g.role === 'blank' ? -1 : i++; }); (st.excluded || []).forEach(function (w) { ex[w] = true; });
    var h = '<div class="pl-wrap"><div><table class="pl-map" aria-label="Plate map"><tr><th></th>';
    for (var c = 1; c <= d.cols; c++) h += '<th>' + c + '</th>'; h += '</tr>';
    d.rows.forEach(function (r) {
      h += '<tr><th>' + r + '</th>';
      for (var c = 1; c <= d.cols; c++) {
        var w = r + c, g = d.layout[w], has = !!d.wells[w], grp = groups.filter(function (x) { return x.name === g; })[0];
        if (!has) { h += '<td><button type="button" class="pl-w e" disabled aria-label="' + w + ' empty"></button></td>'; continue; }
        var blank = grp && grp.role === 'blank', col = !grp ? '#9a9283' : blank ? '#6f6a60' : groupColor(gi[g]);
        h += '<td><button type="button" class="pl-w' + (ex[w] ? ' x' : '') + (blank ? ' bl' : '') + '" style="background:' + col + '" data-w="' + w + '" onclick="_dlp.toggle(\'' + w + '\')" title="' + w + ' \u00b7 ' + E(g || 'no group') + (d.volume[w] > 0 ? ' \u00b7 injected ' + d.volume[w] + ' \u00b5L' : '') + (ex[w] ? ' \u00b7 EXCLUDED (click to include)' : ' (click to exclude)') + '" aria-pressed="' + (ex[w] ? 'true' : 'false') + '">' + E(g || '') + (d.volume[w] > 0 ? '<span class="inj">\u25BE</span>' : '') + '</button></td>';
      }
      h += '</tr>';
    });
    h += '</table><div class="hint" style="font-size:11.5px;color:#8a7f72;max-width:620px">Click a well to leave it out of everything (curves, averages, the blank). \u25BE = injected. Dashed black outline = blank. Colours follow the group order.</div><div id="pl-count" style="font-size:12px;margin-top:4px;color:#6a5f52">' + (st.excluded || []).length + ' well' + ((st.excluded || []).length === 1 ? '' : 's') + ' excluded' + ((st.excluded || []).length ? ' <button type="button" class="dlu-btn" onclick="_dlp.clearEx()">Include all</button>' : '') + '</div></div>';
    h += '<div><table class="pl-gt"><thead><tr><th></th><th>Group</th><th>Role</th><th>Label</th><th>Conc.</th><th>Unit</th><th>Wells</th></tr></thead><tbody>' + groups.map(function (g) {
      return '<tr><td><span class="pl-chip" style="background:' + (g.role === 'blank' ? '#6f6a60' : groupColor(gi[g.name])) + '"></span></td><td><b>' + E(g.name) + '</b>' + (g.injected !== 'none' ? ' <span title="injected" style="color:#8a7f72">\u25BE</span>' : '') + '</td><td><select data-g="' + E(g.name) + '" data-f="role" onchange="_dlp.group(this)" aria-label="Role of ' + E(g.name) + '">' + ['sample', 'control', 'blank'].map(function (r) { return '<option' + (g.role === r ? ' selected' : '') + '>' + r + '</option>'; }).join('') + '</select></td>' +
        '<td><input type="text" data-g="' + E(g.name) + '" data-f="label" value="' + E(g.label) + '" placeholder="" style="width:110px" onchange="_dlp.group(this)" aria-label="Label of ' + E(g.name) + '"></td><td><input type="text" data-g="' + E(g.name) + '" data-f="conc" value="' + E(g.conc) + '" style="width:62px" onchange="_dlp.group(this)" aria-label="Concentration of ' + E(g.name) + '"></td><td><input type="text" data-g="' + E(g.name) + '" data-f="unit" value="' + E(g.unit) + '" style="width:48px" onchange="_dlp.group(this)" aria-label="Unit of ' + E(g.name) + '"></td><td>' + g.active.length + '/' + g.wells.length + '</td></tr>';
    }).join('') + '</tbody></table><div class="hint" style="font-size:11.5px;color:#8a7f72;margin-top:6px;max-width:430px">The group names come from the Layout in the file; the concentration is not in the file, so type it here if you want it in the legend (the label overrides everything). Wells of groups with role \u201cblank\u201d are the blank.</div></div></div>';
    b.innerHTML = h;
  }

  /* ---------- Curves tab ---------- */
  function drawCurves() {
    var b = $('dlu-body'); if (!b) return; var st = PL.st, sp = st.spec, pr = proc(), groups = pr.groups.filter(function (g) { return g.role !== 'blank' && g.active.length; }), show = st.show;
    function sel(path, val, opts) { return '<select data-k="' + path + '" onchange="_dlp.spec(this)">' + opts.map(function (o) { return '<option value="' + o[0] + '"' + (String(val) === String(o[0]) ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select>'; }
    function num(path, v, w) { return '<input type="number" step="any" data-k="' + path + '" value="' + (v == null ? '' : E(v)) + '" placeholder="auto" onchange="_dlp.spec(this)" style="width:' + (w || 62) + 'px">'; }
    function chk(path, val, lab) { return '<label><input type="checkbox" data-k="' + path + '"' + (val ? ' checked' : '') + ' onchange="_dlp.spec(this)"> ' + lab + '</label>'; }
    var fam = {}; groups.forEach(function (g) { var m = /^[A-Za-z]+/.exec(g.name), f = m ? m[0] : g.name; fam[f] = (fam[f] || 0) + 1; });
    var quick = '<button type="button" class="dlu-btn" onclick="_dlp.showSet(\'all\')">All</button><button type="button" class="dlu-btn" onclick="_dlp.showSet(\'none\')">None</button><button type="button" class="dlu-btn" onclick="_dlp.showSet(\'inj\')">Injected</button><button type="button" class="dlu-btn" onclick="_dlp.showSet(\'noinj\')">Not injected</button>' + Object.keys(fam).filter(function (f) { return Object.keys(fam).length > 1; }).map(function (f) { return '<button type="button" class="dlu-btn" onclick="_dlp.showSet(\'fam:' + E(f) + '\')">' + E(f) + ' (' + fam[f] + ')</button>'; }).join('');
    var ctl = (A.HOOK.plateCtl ? A.HOOK.plateCtl() : '') + '<h4>Blank</h4><div class="dlu-row">' + sel('blank.mode', st.blank.mode, [['pertime', 'Subtract the blank at each time point'], ['mean', 'Subtract the mean blank over time'], ['none', 'Do not subtract']]) + '</div><div class="hint" style="color:#8a7f72">' + (pr.blankUsed ? 'Blank wells: ' + P.groupList(PL.cur, st).filter(function (g) { return g.role === 'blank'; }).reduce(function (n, g) { return n + g.active.length; }, 0) : 'No blank wells in use') + '</div>' +
      '<h4>Normalise</h4><div class="dlu-row">' + sel('norm.mode', st.norm.mode, [['none', 'No normalisation'], ['first', '% of the first reading'], ['pre', 'Fold of the pre-injection level'], ['control', '% of a control group']]) + '</div>' +
      (st.norm.mode === 'pre' ? '<div class="dlu-row"><label>Points before injection ' + num('norm.k', st.norm.k, 50) + '</label></div>' : '') + (st.norm.mode === 'control' ? '<div class="dlu-row"><label>Control ' + sel('norm.control', st.norm.control, [['', 'choose\u2026']].concat(pr.groups.filter(function (g) { return g.role !== 'blank'; }).map(function (g) { return [g.name, g.name]; }))) + '</label></div>' : '') +
      '<h4>Time axis</h4><div class="dlu-row">' + sel('time', st.time, [['labels', 'From the file\u2019s time labels'], ['regular', 'Regular steps (median interval)']]) + '</div>' +
      '<h4>Groups shown (' + P.shownGroups(pr.groups, st).length + ' of ' + groups.length + ')</h4><div class="dlu-row" style="gap:4px">' + quick + '</div><div class="pl-list" role="group" aria-label="Groups shown">' + groups.map(function (g) { return '<label><input type="checkbox" data-g="' + E(g.name) + '"' + (!show || show.indexOf(g.name) >= 0 ? ' checked' : '') + ' onchange="_dlp.showOne(this)"> ' + E(g.display) + (g.injected !== 'none' ? ' <span title="injected">\u25BE</span>' : '') + '</label>'; }).join('') + '</div>' +
      '<h4>Display</h4><div class="dlu-row"><label>Error bars ' + sel('errorBars', sp.errorBars == null ? 'sd' : sp.errorBars, [['sd', 'SD'], ['sem', 'SEM'], ['ci95', '95% CI'], ['range', 'Range'], ['none', 'None']]) + '</label></div><div class="dlu-row">' + chk('showReplicates', sp.showReplicates, 'Individual wells') + chk('showSymbols', sp.showSymbols === true, 'Symbols') + chk('showLine', sp.showLine !== false, 'Lines') + chk('showInjection', sp.showInjection !== false, 'Injection line') + '</div>' +
      '<div class="dlu-row"><label>Colours ' + sel('scheme', st.scheme, [['palette', 'Palette'], ['gradient', 'Gradient (by order)']]) + '</label></div><div class="dlu-row"><label>Legend ' + sel('legend', sp.legend || 'right', [['right', 'Right'], ['topright', 'Inside'], ['none', 'None']]) + '</label></div>' +
      '<h4>Axes and size</h4><div class="dlu-row"><label>Title <input type="text" data-k="title" value="' + E(sp.title || '') + '" onchange="_dlp.spec(this)" style="width:190px"></label></div><div class="dlu-row"><label>X title <input type="text" data-k="x.title" value="' + E((sp.x && sp.x.title) || '') + '" placeholder="Time (min)" onchange="_dlp.spec(this)" style="width:150px"></label></div><div class="dlu-row"><label>X min ' + num('x.min', sp.x && sp.x.min, 56) + '</label><label>max ' + num('x.max', sp.x && sp.x.max, 56) + '</label></div>' +
      '<div class="dlu-row"><label>Y title <input type="text" data-k="y.title" value="' + E((sp.y && sp.y.title) || '') + '" placeholder="' + E(pr.yTitle) + '" onchange="_dlp.spec(this)" style="width:150px"></label></div><div class="dlu-row"><label>Y min ' + num('y.min', sp.y && sp.y.min, 56) + '</label><label>max ' + num('y.max', sp.y && sp.y.max, 56) + '</label>' + sel('y.scale', (sp.y && sp.y.scale) || 'linear', [['linear', 'Linear'], ['log10', 'Log10']]) + '</div><div class="dlu-row"><label>Width ' + num('width', sp.width || 640, 58) + '</label><label>Height ' + num('height', sp.height || 400, 58) + '</label></div>';
    b.innerHTML = '<div class="dlu-gwrap"><div class="dlu-ctl" id="dlu-ctl">' + ctl + '</div><div class="dlu-prevwrap"><div class="dlu-prev" id="dlu-prev"></div><div class="hint" id="dlu-notes" style="padding:0 14px;font-size:11.5px;color:#b0412f"></div><div class="dlu-exp"><span class="grp"><button type="button" class="dlu-btn" onclick="_dlp.exportSvg()">Export SVG</button><label style="font-size:12px;display:flex;gap:4px;align-items:center">PNG <select id="dlp-scale"><option value="2">2\u00d7</option><option value="3" selected>3\u00d7</option><option value="4">4\u00d7</option></select></label><button type="button" class="dlu-btn" onclick="_dlp.exportPng()">Export PNG</button>' + (window._dlx ? '<button type="button" class="dlu-btn" onclick="_dlx.openPlate()" title="Export at a journal\'s width in mm and resolution in dpi">Journal size\u2026</button>' : '') + '</span><span class="grp"><button type="button" class="dlu-btn" onclick="_dlp.copyPng()">Copy image</button><button type="button" class="dlu-btn pri" onclick="_dlp.toWorkflow()">Add to Workflow\u2026</button></span><span class="grp"><button type="button" class="dlu-btn" onclick="_dlp.saveTable()" title="Save what is shown as a Data Lab table, to graph it further">Save as table</button><button type="button" class="dlu-btn" onclick="_dlp.csv(\'wide\')">Download CSV</button></span></div></div></div>';
    drawPreview();
  }
  function curSvg() { return P.render(PL.cur, PL.st, proc()); }
  function drawPreview() { var p = $('dlu-prev'); if (!p) return; var r = curSvg(); p.innerHTML = r.svg; var n = $('dlu-notes'); if (n) n.textContent = r.notes.join(' \u00b7 '); }

  /* ---------- Results tab ---------- */
  function drawResults() {
    var b = $('dlu-body'); if (!b) return; var st = PL.st, pr = proc(), mt = P.metrics(PL.cur, st, pr), q = P.qc(PL.cur, st), inj = PL.cur.meta.injection, mm = st.metrics, rows = mt.perGroup;
    var tt = PL.cur.data.times, dif = []; for (var ti = 1; ti < tt.length; ti++) dif.push(tt[ti] - tt[ti - 1]); dif.sort(function (a, b) { return a - b; }); var stepTxt = dif.length ? String(Math.round(dif[Math.floor(dif.length / 2)])) : '?';
    var h = '<div style="overflow:auto;flex:1">' + '<div class="pl-box"><h4>How the numbers are worked out</h4>Values are those of the Curves tab (' + E(pr.yTitle) + (pr.blankUsed ? '' : ', no blank subtracted') + '). ' + (inj ? 'Pre-injection level = mean of the <input type="number" min="1" value="' + mm.kPre + '" data-m="kPre" onchange="_dlp.metric(this)" style="width:48px"> readings before the injection; final level = mean of the last <input type="number" min="1" value="' + mm.kPlateau + '" data-m="kPlateau" onchange="_dlp.metric(this)" style="width:48px"> readings; initial rate = slope over the first <input type="number" min="2" value="' + mm.mRate + '" data-m="mRate" onchange="_dlp.metric(this)" style="width:48px"> readings from the injection. Time to half-recovery is counted from the injection (' + mt.injX.toFixed(1) + ' min) and is interpolated between readings ' + stepTxt + ' min apart: a time shorter than that only shows the recovery is faster than the reader can resolve. Injection metrics are for wells that received an injection.' : 'There is no injection in this run, so only the first and last readings are given.') + '</div>';
    h += '<table class="pl-res"><thead><tr><th>Group</th><th>n</th><th>First reading</th><th>Last reading</th><th>Last / first</th>' + (inj ? '<th>Pre-injection</th><th>Final level</th><th>Fold change</th><th>Half-recovery (min)</th><th>Initial rate (/min)</th>' : '') + '</tr></thead><tbody>' + rows.map(function (g) {
      var m = g.m, injd = g.injected !== 'none';
      var th = !injd ? null : (m.t_half.n ? ((g.halfFirst ? '\u2264 ' : '') + fnum(m.t_half.mean) + (g.halfFirst ? ' <small title="already past half-recovery at the first reading after the injection, so this is an upper bound">(first reading)</small>' : '')) : null);
      function cell(x) { return x ? '<td>' + x + '</td>' : '<td class="na">\u2014</td>'; }
      return '<tr><td><b>' + E(g.display) + '</b>' + (injd ? ' <span title="injected" style="color:#8a7f72">\u25BE</span>' : '') + '</td><td>' + g.n + '</td>' + cell(pm(m.t0)) + cell(pm(m.final)) + cell(pm(m.final_over_t0)) + (inj ? cell(injd ? pm(m.pre) : null) + cell(injd ? pm(m.plateau) : null) + cell(injd ? pm(m.fold) : null) + cell(th) + cell(injd ? pm(m.rate0) : null) : '') + '</tr>';
    }).join('') + '</tbody></table><div class="hint" style="margin:0 12px;font-size:11.5px;color:#8a7f72">Mean \u00b1 SD of the wells in each group (n = wells included). \u2014 = not applicable (not injected, or no wells left).</div>';
    h += '<div class="pl-box"><h4>Use the numbers</h4><div class="dlu-row"><label>Make a table of <select id="pl-metric">' + P.metricDefs.filter(function (d) { return inj || !d.inj; }).map(function (d) { return '<option value="' + d.key + '"' + (d.key === 'fold' && inj ? ' selected' : '') + '>' + E(d.label) + '</option>'; }).join('') + '</select></label><button type="button" class="dlu-btn pri" onclick="_dlp.metricTable()">Make table</button><span class="hint" style="color:#8a7f72">one row per group, one column per well: graph it, and (soon) test it, in Data Lab</span></div><div class="dlu-row"><button type="button" class="dlu-btn" onclick="_dlp.csv(\'wells\')">Download per-well numbers (CSV)</button><button type="button" class="dlu-btn" onclick="_dlp.csv(\'wide\')">Download processed time series (CSV)</button></div></div>';
    var flagged = q.groups.filter(function (g) { return g.cv != null && g.cv > 15; }), bl = q.blank;
    h += '<div class="pl-box"><h4>Methods text</h4><div class="hint" style="color:#8a7f72;margin-bottom:4px">How this run was processed, written from its settings (edit freely; edits are not saved).</div><textarea id="pl-meth" spellcheck="false" style="width:100%;box-sizing:border-box;min-height:150px;font:12.5px/1.5 Georgia,serif;padding:8px 10px;border:1px solid #e1dacb;border-radius:5px" aria-label="Methods text">' + E(P.methods(PL.cur, st, pr).text) + '</textarea><div class="dlu-row" style="margin-top:6px"><button type="button" class="dlu-btn" onclick="_dlp.copyMethods()">Copy text</button><button type="button" class="dlu-btn" onclick="_dlp.methodsTxt()">Download .txt</button></div></div>';
    h += '<div class="pl-box"><h4>Quality checks</h4>' + (bl.n ? 'Blank: ' + bl.n + ' wells, mean ' + fnum(bl.mean) + ', CV ' + (bl.cv == null ? '\u2014' : bl.cv.toFixed(1) + '%') + ', drifts ' + (bl.drift == null ? '\u2014' : bl.drift.toFixed(1) + '%') + ' over the run' + (bl.fileBlank != null ? (Math.abs(bl.fileBlank - bl.mean) <= 0.005 * Math.abs(bl.fileBlank) ? '; matches the file\u2019s own blank value (' + fnum(bl.fileBlank) + ') \u2713' : '; <span class="pl-warn">the file\u2019s own blank value is ' + fnum(bl.fileBlank) + ' (wells may have been excluded or re-assigned)</span>') : '') + '.' : '<span class="pl-warn">No blank wells are in use.</span>') +
      '<br>Highest reading in the run: ' + fnum(q.maxReading) + ' (compare with your reader\u2019s detector limit).' +
      '<div style="margin-top:6px"><b>Replicate spread at the first reading</b> (CV above 15%):' + (flagged.length ? '<table class="pl-res" style="margin:4px 0"><thead><tr><th>Group</th><th>CV %</th><th>Most different well</th><th></th></tr></thead><tbody>' + flagged.map(function (g) { return '<tr><td>' + E(g.display) + '</td><td>' + g.cv.toFixed(1) + '</td><td>' + g.suspect + '</td><td><button type="button" class="dlu-btn" onclick="_dlp.toggle(\'' + g.suspect + '\',true)">Exclude ' + g.suspect + '</button></td></tr>'; }).join('') + '</tbody></table><div class="hint" style="font-size:11.5px;color:#8a7f72">A high CV at the first reading can be a pipetting error or a real difference. Look at the curves before excluding anything.</div>' : ' none \u2713') + '</div></div></div>';
    b.innerHTML = h;
  }

  /* ---------- actions ---------- */
  function setPath(o, path, v) { var p = path.split('.'), i; for (i = 0; i < p.length - 1; i++) { o[p[i]] = o[p[i]] || {}; o = o[p[i]]; } o[p[p.length - 1]] = v; }
  function csvDownload(name, text) { A.download(new Blob([text], { type: 'text/csv;charset=utf-8' }), name); }
  function fileBase() { return (PL.cur.name || 'plate').replace(/[^\w\-. ]+/g, '_'); }
  async function createSheet(name, kind, data) {
    try { var s = await api('POST', '/api/datalab/sheets', { name: name, project: PL.cur.project || '', kind: kind, data: data }); U.sheets.unshift({ id: s.id, name: s.name, project: s.project, kind: s.kind, updated: s.updated, graphs: 0 }); A.drawList(); T('Made the table \u201c' + s.name + '\u201d. Open it from the list on the left.'); }
    catch (e) { T('Could not make the table: ' + A.errText(e), true); }
  }
  var G = window._dlp = {
    tpl: { get: function () { return { plate: PL.cur, st: PL.st }; }, set: function (st) { PL.st = st; PL.pr = null; dirty(); drawCurves(); } },   /* used by templates (datalab_template.js) */
    open: function (id) { open(id); },
    tab: function (t) { PL.tab = t; main(); },
    rename: async function (v) { v = v.trim(); if (!v) { $('pl-nm').value = PL.cur.name; return; } try { var r = await api('PUT', '/api/datalab/plates/' + PL.cur.id, { name: v }); PL.cur.name = r.name; var it = PL.list.filter(function (x) { return x.id === PL.cur.id; })[0]; if (it) it.name = r.name; A.drawList(); stat('Saved \u2713'); } catch (e) { T(A.errText(e), true); } },
    project: async function (v) { try { var r = await api('PUT', '/api/datalab/plates/' + PL.cur.id, { project: v.trim() }); PL.cur.project = r.project; var it = PL.list.filter(function (x) { return x.id === PL.cur.id; })[0]; if (it) it.project = r.project; A.drawList(); stat('Saved \u2713'); } catch (e) { T(A.errText(e), true); } },
    remove: async function () { if (!confirm('Delete the plate run \u201c' + PL.cur.name + '\u201d, its settings and exclusions? The Excel file you imported is not touched.')) return; try { await api('DELETE', '/api/datalab/plates/' + PL.cur.id); PL.list = PL.list.filter(function (x) { return x.id !== PL.cur.id; }); PL.cur = null; U.mode = 'sheet'; A.ls('dlu_mode', 'sheet'); A.drawList(); if (U.sheets.length) _dlu.open(U.sheets[0].id); else A.drawMain(); } catch (e) { T(A.errText(e), true); } },
    toggle: function (w, fromResults) { var ex = PL.st.excluded, i = ex.indexOf(w); if (i >= 0) ex.splice(i, 1); else ex.push(w); dirty(); if (fromResults) { drawResults(); T('Well ' + w + ' ' + (i >= 0 ? 'included' : 'excluded')); } else drawPlate(); },
    clearEx: function () { PL.st.excluded = []; dirty(); drawPlate(); },
    group: function (el) { var g = el.dataset.g, f = el.dataset.f, o = PL.st.groups[g] = PL.st.groups[g] || {}; o[f] = el.value; dirty(); drawPlate(); },
    spec: function (el) {
      var path = el.dataset.k, v; if (el.type === 'checkbox') v = el.checked; else if (el.type === 'number') v = el.value === '' ? null : parseFloat(el.value); else v = el.value; if (el.type === 'number' && v !== null && !isFinite(v)) v = null;
      if ((path === 'width' || path === 'height') && !v) { T('That needs a number', true); return; }
      if (path === 'blank.mode' || path === 'norm.mode' || path === 'norm.control' || path === 'norm.k' || path === 'time' || path === 'scheme') { setPath(PL.st, path, path === 'norm.k' ? Math.max(1, v || 3) : v); dirty(); drawCurves(); return; }
      setPath(PL.st.spec, path, v); dirty(); drawPreview();
    },
    showSet: function (k) {
      var pr = proc(), gs = pr.groups.filter(function (g) { return g.role !== 'blank' && g.active.length; }), names;
      if (k === 'all') names = null; else if (k === 'none') names = []; else if (k === 'inj') names = gs.filter(function (g) { return g.injected !== 'none'; }).map(function (g) { return g.name; }); else if (k === 'noinj') names = gs.filter(function (g) { return g.injected === 'none'; }).map(function (g) { return g.name; }); else { var f = k.slice(4); names = gs.filter(function (g) { return g.name.indexOf(f) === 0; }).map(function (g) { return g.name; }); }
      PL.st.show = names; dirty(); drawCurves();
    },
    showOne: function (el) { var pr = proc(), all = pr.groups.filter(function (g) { return g.role !== 'blank' && g.active.length; }).map(function (g) { return g.name; }), cur = PL.st.show ? PL.st.show.slice() : all.slice(), i = cur.indexOf(el.dataset.g); if (el.checked && i < 0) cur.push(el.dataset.g); if (!el.checked && i >= 0) cur.splice(i, 1); PL.st.show = cur.length === all.length ? null : cur; dirty(); drawCurves(); },
    metric: function (el) { var v = parseInt(el.value, 10); if (!(v >= 1)) { T('That needs a whole number of 1 or more', true); drawResults(); return; } PL.st.metrics[el.dataset.m] = v; dirty(); drawResults(); },
    curSvg: curSvg, fileBase: fileBase,   /* used by the journal-size dialog (datalab_export.js) */
    copyMethods: function () { var ta = $('pl-meth'), t = ta ? ta.value : P.methods(PL.cur, PL.st, proc()).text; if (ta) { ta.focus(); ta.select(); } if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(t).then(function () { T('Text copied'); }, function () { T('Could not copy here; select the text and copy', true); }); else { var ok = false; try { ok = document.execCommand('copy'); } catch (e) { /* not allowed */ } T(ok ? 'Text copied' : 'Could not copy here; select the text and copy', !ok); } },
    methodsTxt: function () { var ta = $('pl-meth'); A.download(new Blob([(ta ? ta.value : P.methods(PL.cur, PL.st, proc()).text) + '\n'], { type: 'text/plain;charset=utf-8' }), fileBase() + ' - methods.txt'); },
    exportSvg: function () { A.download(new Blob([curSvg().svg], { type: 'image/svg+xml' }), fileBase() + '.svg'); },
    exportPng: async function () { var r = curSvg(); try { A.download(await A.svgToPng(r.svg, r.width, r.height, +($('dlp-scale') || {}).value || 3), fileBase() + '.png'); } catch (e) { T(A.errText(e), true); } },
    copyPng: async function () { var r = curSvg(); try { var b = await A.svgToPng(r.svg, r.width, r.height, 3); if (!(navigator.clipboard && window.ClipboardItem)) { T('This browser cannot copy images. Use Export PNG', true); return; } await navigator.clipboard.write([new ClipboardItem({ 'image/png': b })]); T('Image copied'); } catch (e) { T('Could not copy: ' + A.errText(e), true); } },
    toWorkflow: function () { A.postDialog({ name: PL.cur.name, project: PL.cur.project, caption: PL.cur.name, render: curSvg }); },
    saveTable: function () { var sh = curSvg().sheet; if (!sh.rows.length) { T('Nothing is shown to save', true); return; } var d = { kind: 'xy', xTitle: sh.xTitle, yTitle: sh.yTitle, cols: sh.cols, rows: sh.rows }; createSheet(PL.cur.name + ' \u2013 curves', 'xy', d); },
    metricTable: function () { var key = $('pl-metric').value, sh = P.metricSheet(PL.cur, PL.st, key); if (!sh.rows.length) { T('No group has a value for that', true); return; } createSheet(PL.cur.name + ' \u2013 ' + P.metricDefs.filter(function (d) { return d.key === key; })[0].label, 'grouped', { kind: 'grouped', labelTitle: sh.labelTitle, yTitle: sh.yTitle, cols: sh.cols, rows: sh.rows }); },
    csv: function (what) { csvDownload(fileBase() + (what === 'wells' ? ' - per well.csv' : ' - processed.csv'), what === 'wells' ? P.wellCsv(PL.cur, PL.st) : P.wideCsv(PL.cur, PL.st)); },
    importOpen: function () {
      css(); A.overlay('<h3>Import a plate reader file</h3><div class="f"><label>BMG LABTECH .xlsx <input type="file" id="pi-file" accept=".xlsx,.xlsm"></label></div><div class="f"><label>Name <input type="text" id="pi-name" placeholder="(from the file)" style="width:220px"></label><label>Project <input type="text" id="pi-pj" list="global-projects" style="width:140px"></label></div>' +
        '<div class="hint">The workbook the BMG software exports with one block per reading (\u201cTime 1 (0 h)\u201d, \u201cTime 2 (0 h 10 min)\u201d, \u2026) holding Raw Data, Layout and so on. Only the raw readings are kept; blank correction, averages and normalisation are done here.</div><div id="pi-msg" style="min-height:18px;margin-top:8px;font-size:12.5px" aria-live="polite"></div><div class="acts"><button type="button" class="dlu-btn" onclick="_dluApi.closeOv()">Cancel</button><button type="button" class="dlu-btn pri" id="pi-go" onclick="_dlp.importGo()">Read file</button></div>');
    },
    importGo: async function () {
      var f = ($('pi-file') || {}).files && $('pi-file').files[0], msg = $('pi-msg'); if (!f) { msg.style.color = '#b0412f'; msg.textContent = 'Choose the .xlsx file first.'; return; }
      var fd = new FormData(); fd.append('file', f); if ($('pi-name').value.trim()) fd.append('name', $('pi-name').value.trim()); if ($('pi-pj').value.trim()) fd.append('project', $('pi-pj').value.trim()); $('pi-go').disabled = true; msg.style.color = '#6a5f52'; msg.textContent = 'Reading the file\u2026';
      try { var r = await fetch('/api/datalab/plates', { method: 'POST', body: fd }), j = await r.json(); if (!r.ok) throw new Error(j.detail || r.status); A.closeOv(); PL.list.unshift({ id: j.id, name: j.name, project: j.project, n_wells: j.meta.n_wells, n_times: j.meta.n_times, n_groups: j.meta.n_groups, updated: j.updated }); PL.cur = j; PL.st = P.merge(j, j.settings); U.mode = 'plate'; U.cur = null; PL.pr = null; PL.tab = 'plate'; A.ls('dlu_mode', 'plate'); A.ls('dlu_plate', String(j.id)); A.drawList(); A.drawMain(); T('Read ' + j.meta.n_times + ' readings of ' + j.meta.n_wells + ' wells'); }
      catch (e) { $('pi-go').disabled = false; msg.style.color = '#b0412f'; msg.textContent = A.errText(e); }
    }
  };
  A.HOOK.list = listHtml; A.HOOK.main = main; A.HOOK.load = load;
})();
/* END (datalab-plate) */
