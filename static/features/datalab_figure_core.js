/* BEGIN (datalab-figure-core) */
/* Data Lab multi-panel figures (datalab-figure v1). No DOM; runs in the browser and in node (tests).
   DL.figure.compose(spec, panels) -> {svg, width, height, layout: [{x, y, w, h, label}]}
     spec:   {cols, gap, margin, labels: 'upper'|'lower'|'none', labelSize, align: 'top'|'center', scale}
     panels: [{svg, width, height} | {missing: true}]  each svg as made by DL.render (a whole <svg> element)
   Panels sit in a grid, left to right then down; a column is as wide as its widest panel and a row as high as its tallest. Every panel keeps its own size and coordinates (it is nested as an
   <svg x y>), so a figure is exactly the graphs it is made of. Ids inside a panel are prefixed so two panels never share one. */
(function (root) {
  'use strict';
  var DL = root.DL = root.DL || {}, F = DL.figure = {};
  function num(v, d, lo, hi) { v = typeof v === 'number' && isFinite(v) ? v : d; return Math.min(hi, Math.max(lo, v)); }
  function f2(v) { return String(Math.round(v * 100) / 100); }
  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  F.letter = function (i, style) { if (style === 'none') return ''; var c = String.fromCharCode((style === 'lower' ? 97 : 65) + (i % 26)); return i >= 26 ? c + c : c; };
  F.defaults = function () { return { cols: 2, gap: 24, margin: 12, labels: 'upper', labelSize: 20, align: 'top', scale: 1, panels: [] }; };
  F.compose = function (specIn, panels) {
    var sp = specIn || {}, cols = Math.round(num(sp.cols, 2, 1, 6)), gap = num(sp.gap, 24, 0, 200), margin = num(sp.margin, 12, 0, 200), ls = num(sp.labelSize, 20, 6, 72), scale = num(sp.scale, 1, 0.25, 8), labels = sp.labels || 'upper', center = sp.align === 'center';
    var n = panels.length, items = panels.map(function (p) { return p && !p.missing && p.svg ? { svg: p.svg, w: p.width, h: p.height, missing: false } : { svg: null, w: 300, h: 200, missing: true }; });
    var nc = Math.max(1, Math.min(cols, n || 1)), rows = Math.max(1, Math.ceil(n / nc)), colW = [], rowH = [], c, r, i;
    for (c = 0; c < nc; c++) colW[c] = 0; for (r = 0; r < rows; r++) rowH[r] = 0;
    items.forEach(function (it, k) { c = k % nc; r = Math.floor(k / nc); colW[c] = Math.max(colW[c], it.w); rowH[r] = Math.max(rowH[r], it.h); });
    var x0 = [], y0 = [], x = margin, y = margin;
    for (c = 0; c < nc; c++) { x0[c] = x; x += colW[c] + gap; } for (r = 0; r < rows; r++) { y0[r] = y; y += rowH[r] + gap; }
    var W = n ? x - gap + margin : 2 * margin + 100, H = n ? y - gap + margin : 2 * margin + 60, body = [], layout = [];
    items.forEach(function (it, k) {
      c = k % nc; r = Math.floor(k / nc); var px = x0[c] + (center ? (colW[c] - it.w) / 2 : 0), py = y0[r] + (center ? (rowH[r] - it.h) / 2 : 0);
      if (it.missing) body.push('<g class="fig-missing"><rect x="' + f2(px) + '" y="' + f2(py) + '" width="' + it.w + '" height="' + it.h + '" fill="#f6f2ea" stroke="#c9bfae" stroke-dasharray="6 4"/><text x="' + f2(px + it.w / 2) + '" y="' + f2(py + it.h / 2) + '" text-anchor="middle" fill="#8a7f72" font-size="14">This graph is missing (deleted?)</text></g>');
      else body.push(it.svg.replace(/^\s*<svg /, '<svg x="' + f2(px) + '" y="' + f2(py) + '" ').replace(/dl-clip-/g, 'p' + k + '-dl-clip-'));
      var lab = F.letter(k, labels); if (lab) body.push('<text class="fig-label" x="' + f2(px + 2) + '" y="' + f2(py + ls) + '" font-size="' + ls + '" font-weight="bold" font-family="Arial, Helvetica, sans-serif">' + esc(lab) + '</text>');
      layout.push({ x: px, y: py, w: it.w, h: it.h, label: lab, missing: it.missing });
    });
    var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + f2(W * scale) + '" height="' + f2(H * scale) + '" viewBox="0 0 ' + f2(W) + ' ' + f2(H) + '" font-family="Arial, Helvetica, sans-serif"><rect width="' + f2(W) + '" height="' + f2(H) + '" fill="#fff"/>' + body.join('') + '</svg>';
    return { svg: svg, width: Math.round(W * scale), height: Math.round(H * scale), layout: layout, cols: nc, rows: rows };
  };
})(typeof window !== 'undefined' ? window : globalThis);
/* END (datalab-figure-core) */
