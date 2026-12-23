/* BEGIN (datalab-template) */
/* Data Lab templates, UI (datalab-template v1): save how a graph looks (a style) or how a plate run was processed and drawn (a plate template), and apply it to another graph or plate run.
   You choose which parts to apply; afterwards a report lists what was applied and what could not be matched. Titles, axis ranges, brackets and curves of a graph are never touched; plate
   groups are matched by name. Capture / apply logic: datalab_template_core.js (tests/dl_template.js); storage: features/datalab_template.
   Plugs in through window._dluApi.HOOK.graphCtl (graph controls) and HOOK.plateCtl (plate Curves tab). */
(function () {
  if (typeof DL === 'undefined' || !DL.template || typeof _dluApi === 'undefined' || !_dluApi.HOOK) { if (window.console) console.warn('datalab-template: not installed, Data Lab was not found'); return; }
  var A = _dluApi, U = A.U, E = A.E, $ = A.$, T = A.T, HOOK = A.HOOK, TC = DL.template;
  var S = { kind: null, items: [], rep: null };
  var KIND = {
    graph: { noun: 'style', title: 'graph style', parts: [['layout', 'Size and font', true], ['appearance', 'Error bars, symbols, lines and legend', true], ['axes', 'Axis scales (linear / log); ranges and titles are never changed', true]] },
    plate: { noun: 'template', title: 'plate template', parts: [['processing', 'Processing: blank, normalisation, time axis, metrics', true], ['groups', 'Group roles, labels and concentrations (matched by group name)', true], ['appearance', 'Appearance: colour scheme, size, error bars, symbols, legend', true], ['show', 'Which groups are shown', true], ['excluded', 'Excluded wells (only if the layout is the same)', false]] }
  };

  HOOK.graphCtl = function (sp, k) {
    return '<h4>Style</h4><div class="dlu-row"><button type="button" class="dlu-btn" onclick="_dltp.saveOpen(\'graph\')">Save as style\u2026</button><button type="button" class="dlu-btn" onclick="_dltp.applyOpen(\'graph\')">Apply a style\u2026</button></div>';
  };
  HOOK.plateCtl = function () {
    return '<h4>Template</h4><div class="dlu-row"><button type="button" class="dlu-btn" onclick="_dltp.saveOpen(\'plate\')">Save as template\u2026</button><button type="button" class="dlu-btn" onclick="_dltp.applyOpen(\'plate\')">Apply a template\u2026</button></div><div class="hint" style="color:#8a7f72;font-size:11.5px">Re-use this plate\u2019s processing and graph on the next plate.</div>';
  };

  async function list(kind) { var r = await api('GET', '/api/datalab/templates?kind=' + kind); S.items = r.items || []; return S.items; }
  function current(kind) {
    if (kind === 'graph') { var g = U.graphs && U.graphs[U.gi]; return g ? { cap: TC.captureGraph(g.spec), name: (U.cur ? U.cur.name : 'Graph') + ' style' } : null; }
    var p = window._dlp && _dlp.tpl && _dlp.tpl.get(); return p && p.plate ? { cap: TC.capturePlate(p.st), name: p.plate.name + ' template' } : null;
  }
  function partsHtml(kind, withSeries) {
    return KIND[kind].parts.map(function (p) { return '<div class="dlu-row"><label><input type="checkbox" data-p="' + p[0] + '"' + (p[2] ? ' checked' : '') + '> ' + E(p[1]) + '</label></div>'; }).join('') +
      (kind === 'graph' ? '<div class="dlu-row"><label>Group colours and symbols <select id="tp-series"><option value="none">Do not change</option><option value="name" selected>Match groups by name</option><option value="position">By position (1st group gets the 1st colour, \u2026)</option></select></label></div>' : '');
  }

  window._dltp = {
    saveOpen: function (kind) {
      var c = current(kind); if (!c) { T('Nothing to save a ' + KIND[kind].noun + ' from here', true); return; } S.kind = kind;
      A.overlay('<h3>Save as ' + KIND[kind].title + '</h3><div class="f"><label>Name <input type="text" id="tp-name" value="' + E(c.name) + '" style="width:260px"></label></div><div class="hint">' + TC.describe(kind, c.cap).map(E).join('<br>') + '</div><div id="tp-msg" style="min-height:18px;margin-top:8px;font-size:12.5px" aria-live="polite"></div><div class="acts"><button type="button" class="dlu-btn" onclick="_dlu.closeOv()">Cancel</button><button type="button" class="dlu-btn pri" onclick="_dltp.save()">Save</button></div>');
      var n = $('tp-name'); if (n) n.select();
    },
    save: async function () {
      var kind = S.kind, name = ($('tp-name').value || '').trim(), msg = $('tp-msg'), c = current(kind); if (!name) { msg.style.color = '#b0412f'; msg.textContent = 'Give it a name.'; return; }
      var spec = { version: 1, source: { name: (kind === 'graph' ? (U.cur && U.cur.name) : (_dlp.tpl.get().plate || {}).name) || '', saved: A.today() }, captured: c.cap };
      try {
        try { await api('POST', '/api/datalab/templates', { kind: kind, name: name, spec: spec }); T('Saved the ' + KIND[kind].title + ' \u201c' + name + '\u201d'); }
        catch (e) {
          if (!/already exists/.test(A.errText(e))) throw e;
          if (!confirm('A ' + KIND[kind].title + ' called \u201c' + name + '\u201d already exists. Replace it with this one?')) return;
          var cur = (await list(kind)).filter(function (x) { return x.name.toLowerCase() === name.toLowerCase(); })[0]; await api('PUT', '/api/datalab/templates/' + cur.id, { spec: spec }); T('Replaced the ' + KIND[kind].title + ' \u201c' + cur.name + '\u201d');
        }
        A.closeOv();
      } catch (e) { msg.style.color = '#b0412f'; msg.textContent = A.errText(e); }
    },
    applyOpen: async function (kind) {
      S.kind = kind; S.rep = null; var items; try { items = await list(kind); } catch (e) { T('Could not load the ' + KIND[kind].noun + 's: ' + A.errText(e), true); return; }
      if (!items.length) { A.overlay('<h3>Apply a ' + KIND[kind].title + '</h3><div class="hint">None saved yet. Open a ' + (kind === 'graph' ? 'graph' : 'plate run') + ' set up the way you like, then choose \u201cSave as ' + KIND[kind].noun + '\u2026\u201d.</div><div class="acts"><button type="button" class="dlu-btn" onclick="_dlu.closeOv()">Close</button></div>'); return; }
      A.overlay('<h3>Apply a ' + KIND[kind].title + '</h3><div class="f"><label>' + (kind === 'graph' ? 'Style' : 'Template') + ' <select id="tp-sel" onchange="_dltp.describe()">' + items.map(function (x) { return '<option value="' + x.id + '">' + E(x.name) + '</option>'; }).join('') + '</select></label></div><div class="hint" id="tp-desc"></div>' +
        '<div style="margin-top:6px"><b style="font-size:12.5px">Apply</b>' + partsHtml(kind) + '</div><div id="tp-msg" style="margin-top:8px;font-size:12.5px;line-height:1.45" aria-live="polite"></div><div class="acts"><button type="button" class="dlu-btn danger" onclick="_dltp.del()">Delete this ' + KIND[kind].noun + '</button><button type="button" class="dlu-btn" onclick="_dlu.closeOv()">Close</button><button type="button" class="dlu-btn pri" id="tp-go" onclick="_dltp.apply()">Apply</button></div>');
      window._dltp.describe();
    },
    describe: function () { var it = S.items.filter(function (x) { return String(x.id) === $('tp-sel').value; })[0], d = $('tp-desc'); if (!it || !d) return; d.innerHTML = '<div style="color:#8a7f72">From \u201c' + E((it.spec.source || {}).name || '') + '\u201d' + ((it.spec.source || {}).saved ? ', ' + E(it.spec.source.saved) : '') + '</div>' + TC.describe(S.kind, it.spec.captured).map(E).join('<br>'); },
    parts: function () { var o = {}; Array.prototype.forEach.call(document.querySelectorAll('#dlu-ov input[data-p]'), function (c) { o[c.dataset.p] = c.checked; }); if (S.kind === 'graph') o.series = $('tp-series').value; return o; },
    apply: function () {
      var it = S.items.filter(function (x) { return String(x.id) === $('tp-sel').value; })[0]; if (!it) return; var parts = window._dltp.parts(), rep;
      if (S.kind === 'graph') {
        var g = U.graphs[U.gi]; if (!g) return; var names = DL.groupsOf(U.cur.data).map(function (x) { return x.name; }), r = TC.applyGraph(g.spec, it.spec.captured, parts, names);
        g.spec = r.spec; rep = r.report; A.gdirty(); A.drawGraphPane();
      } else {
        var p = _dlp.tpl.get(), r2 = TC.applyPlate(p.plate, p.st, it.spec.captured, parts); rep = r2.report; _dlp.tpl.set(r2.st);
      }
      var m = $('tp-msg'); if (!m) return;
      m.innerHTML = (rep.applied.length ? '<div style="color:#2f6b3a"><b>Applied</b><br>' + rep.applied.map(E).join('<br>') + '</div>' : '<div style="color:#8a7f72">Nothing was applied (no part was ticked, or the ' + KIND[S.kind].noun + ' has nothing for it).</div>') + (rep.warnings.length ? '<div style="color:#8a5a12;margin-top:6px"><b>Not applied / check</b><br>' + rep.warnings.map(E).join('<br>') + '</div>' : '');
      var go = $('tp-go'); if (go) go.textContent = 'Apply again';
    },
    del: async function () {
      var it = S.items.filter(function (x) { return String(x.id) === $('tp-sel').value; })[0]; if (!it || !confirm('Delete the ' + KIND[S.kind].title + ' \u201c' + it.name + '\u201d?')) return;
      try { await api('DELETE', '/api/datalab/templates/' + it.id); T('Deleted \u201c' + it.name + '\u201d'); window._dltp.applyOpen(S.kind); } catch (e) { T(A.errText(e), true); }
    }
  };
})();
/* END (datalab-template) */
