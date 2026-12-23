/* BEGIN (datalab-export) */
/* Data Lab journal-size export, UI (datalab-export v1): "Journal size..." beside Export SVG / PNG on table graphs, plate curves and figures. Choose a width in mm and a resolution in dpi; the
   dialog shows the printed size, the PNG size in pixels and the size of the smallest text in points (journals usually want at least 6 to 8 pt), and exports a PNG whose pixel size is exact and
   which carries its dpi (so Word / Illustrator place it at that width), or an SVG whose width and height are in mm. Sizing and file maths: datalab_export_core.js (tests/dl_export.js, tests/t_png.py).
   The widths offered are common ones, not any journal's rules: check the author guide. */
(function () {
  if (typeof DL === 'undefined' || !DL.export || typeof _dluApi === 'undefined') { if (window.console) console.warn('datalab-export: not installed, Data Lab was not found'); return; }
  var A = _dluApi, E = A.E, $ = A.$, T = A.T, X = DL.export, CUR = null, MAXPX = 100e6;

  function open(getter) {
    var c = getter(); if (!c || !c.svg) { T('There is nothing to export here yet', true); return; } CUR = c;
    var mm = parseFloat(A.ls('dlx_mm')) || 85, dpi = parseInt(A.ls('dlx_dpi'), 10) || 600, pt = parseInt(A.ls('dlx_pt'), 10) || 8;
    A.overlay('<h3>Journal size</h3><div class="f"><label>Width <input type="number" id="jx-mm" list="jx-w" min="10" max="500" step="1" value="' + E(mm) + '" style="width:80px" oninput="_dlx.update()"> mm</label><datalist id="jx-w">' + X.WIDTHS.map(function (w) { return '<option value="' + w + '">'; }).join('') + '</datalist></div>' +
      '<div class="f"><label>Resolution <select id="jx-dpi" onchange="_dlx.update()">' + [300, 600, 1200].map(function (d) { return '<option value="' + d + '"' + (d === dpi ? ' selected' : '') + '>' + d + ' dpi</option>'; }).join('') + '</select></label></div>' +
      '<div class="f"><label>Text should be at least <select id="jx-pt" onchange="_dlx.update()">' + [6, 7, 8, 9].map(function (d) { return '<option value="' + d + '"' + (d === pt ? ' selected' : '') + '>' + d + ' pt</option>'; }).join('') + '</select></label></div>' +
      '<div id="jx-info" style="margin:8px 0;font-size:12.5px;line-height:1.5" aria-live="polite"></div><div class="hint" style="font-size:11.5px;color:#8a7f72">Common widths are offered as suggestions (about 85\u201390 mm for one column, 170\u2013190 mm for two): check your journal\u2019s author guide for its exact sizes.</div>' +
      '<div class="acts"><button type="button" class="dlu-btn" onclick="_dlu.closeOv()">Close</button><button type="button" class="dlu-btn" id="jx-svg" onclick="_dlx.svg()">Export SVG (mm)</button><button type="button" class="dlu-btn pri" id="jx-png" onclick="_dlx.png()">Export PNG</button></div>');
    update();
  }
  function plan() { var mm = parseFloat(($('jx-mm') || {}).value), dpi = parseInt(($('jx-dpi') || {}).value, 10); return X.planSvg(CUR.svg, mm, dpi); }
  function update() {
    var info = $('jx-info'); if (!info || !CUR) return; var p = plan(), want = parseInt($('jx-pt').value, 10);
    if (!p) { info.innerHTML = '<span style="color:#b0412f">Enter a width in mm.</span>'; $('jx-png').disabled = true; $('jx-svg').disabled = true; return; }
    var minPx = X.minFontPx(CUR.svg), pt = minPx ? X.fontPt(minPx, p) : null, big = p.pngW * p.pngH > MAXPX, h = '';
    h += 'Printed size: <b>' + parseFloat(p.mm.toFixed(2)) + ' \u00d7 ' + parseFloat(p.heightMm.toFixed(1)) + ' mm</b><br>PNG: <b>' + p.pngW + ' \u00d7 ' + p.pngH + ' px</b> at ' + p.dpi + ' dpi' + (big ? ' <span style="color:#b0412f">\u2013 too large for the browser; choose a lower resolution</span>' : '') + '<br>';
    if (pt != null) {
      var ok = pt >= want - 0.05; h += 'Smallest text: <b style="color:' + (ok ? '#2f6b3a' : '#b0412f') + '">' + pt.toFixed(1) + ' pt</b>' + (ok ? ' (at least ' + want + ' pt)' : ' (below ' + want + ' pt)');
      if (!ok) { var f = want / pt; h += '<br><span style="color:#8a5a12">To reach ' + want + ' pt make all the text about ' + f.toFixed(2).replace(/0+$/, '').replace(/\.$/, '') + '\u00d7 larger (raise the font size in the graph settings) or export wider.</span>'; }
    }
    info.innerHTML = h; $('jx-png').disabled = big; $('jx-svg').disabled = false; remember();
  }
  function remember() { if (!(parseFloat($('jx-mm').value) > 0)) return; A.ls('dlx_mm', String(parseFloat($('jx-mm').value))); A.ls('dlx_dpi', $('jx-dpi').value); A.ls('dlx_pt', $('jx-pt').value); }
  function base(p) { return CUR.name + ' - ' + parseFloat(p.mm.toFixed(2)) + ' mm'; }

  window._dlx = {
    openGraph: function () { open(function () { var r = A.curSvg(); return r ? { svg: r.svg, name: A.fileName('x').replace(/\.x$/, '') } : null; }); },
    openPlate: function () { open(function () { var r = window._dlp && _dlp.curSvg ? _dlp.curSvg() : null; return r ? { svg: r.svg, name: _dlp.fileBase() } : null; }); },
    openFigure: function () { open(function () { return window._dlg && _dlg.current ? _dlg.current() : null; }); },
    update: update,
    svg: function () { var p = plan(); if (!p) return; remember(); A.download(new Blob([X.physicalSvg(CUR.svg, p.mm)], { type: 'image/svg+xml' }), base(p) + '.svg'); },
    png: async function () {
      var p = plan(); if (!p || p.pngW * p.pngH > MAXPX) return; remember(); var btn = $('jx-png'); btn.disabled = true; btn.textContent = 'Making\u2026';
      try { var blob = await A.svgToPng(CUR.svg, p.outerW, p.outerH, p.pxScale), bytes = new Uint8Array(await blob.arrayBuffer()); A.download(new Blob([X.pngWithDpi(bytes, p.dpi)], { type: 'image/png' }), base(p) + ' ' + p.dpi + ' dpi.png'); }
      catch (e) { T('Could not make the PNG: ' + A.errText(e), true); }
      var b2 = $('jx-png'); if (b2) { b2.disabled = false; b2.textContent = 'Export PNG'; }
    }
  };
})();
/* END (datalab-export) */
