/* BEGIN (datalab-export-core) */
/* Data Lab journal-size export (datalab-export v1). No DOM; runs in the browser and in node (tests).
   DL.export.plan(widthPx, heightPx, mm, dpi) -> {mm, heightMm, pngW, pngH, pxScale, textScale}
       a drawing of widthPx x heightPx CSS pixels (96 per inch) placed at `mm` wide, rasterised at `dpi`.
       textScale is the size of the printed drawing relative to its on-screen size: a 13 px font prints at 13 * textScale * 0.75 pt.
   DL.export.planSvg(svg, mm, dpi) -> the same for a real svg: text is sized in viewBox units, the PNG canvas in the outer width (they differ when a figure has an output scale); also pxScale, outerW, outerH
   DL.export.minFontPx(svg)      -> the smallest font-size (px) written in the svg (the root's default counts), or null
   DL.export.fontPt(px, plan)    -> printed size in points of a font of `px` pixels
   DL.export.physicalSvg(svg, mm) -> the same svg with its outer width and height in millimetres (viewBox unchanged), so a vector editor opens it at that size
   DL.export.pngWithDpi(bytes, dpi) -> Uint8Array: the PNG with a pHYs chunk (pixels per metre) so software places it at its physical size
   DL.export.WIDTHS: widths in mm that journals commonly ask for. These are typical values, not any one journal's rules: check the author guide. */
(function (root) {
  'use strict';
  var DL = root.DL = root.DL || {}, X = DL.export = {};
  X.WIDTHS = [55, 85, 90, 114, 120, 140, 175, 180, 183, 190];
  X.MIN_PT = 6;
  function num(v, d) { v = parseFloat(v); return isFinite(v) ? v : d; }
  X.plan = function (widthPx, heightPx, mm, dpi) {
    widthPx = num(widthPx, 0); heightPx = num(heightPx, 0); mm = num(mm, 0); dpi = num(dpi, 300);
    if (!(widthPx > 0) || !(heightPx > 0) || !(mm > 0) || !(dpi > 0)) return null;
    var pngW = Math.max(1, Math.round(mm / 25.4 * dpi)), s = mm * 96 / (25.4 * widthPx);
    return { mm: mm, heightMm: mm * heightPx / widthPx, dpi: dpi, pngW: pngW, pngH: Math.max(1, Math.round(pngW * heightPx / widthPx)), pxScale: pngW / widthPx, textScale: s };
  };
  /* the plan for an actual svg: text sizes live in the viewBox units, the canvas for PNG is the outer width, and the two differ when a figure has an output scale */
  X.planSvg = function (svg, mm, dpi) {
    var m = /^\s*<svg\b[^>]*>/.exec(svg || ''); if (!m) return null; var tag = m[0], w = /\bwidth="([\d.]+)"/.exec(tag), h = /\bheight="([\d.]+)"/.exec(tag), vb = /\bviewBox="([\d.\- ]+)"/.exec(tag);
    if (!w || !h) return null; var ow = parseFloat(w[1]), oh = parseFloat(h[1]), v = vb ? vb[1].trim().split(/\s+/).map(parseFloat) : [0, 0, ow, oh]; if (v.length !== 4 || !(v[2] > 0) || !(v[3] > 0)) return null;
    var p = X.plan(v[2], v[3], mm, dpi); if (!p) return null; p.pxScale = p.pngW / ow; p.outerW = ow; p.outerH = oh; return p;
  };
  X.fontPt = function (px, plan) { return plan ? px * plan.textScale * 0.75 : null; };
  X.minFontPx = function (svg) {
    var re = /font-size="([\d.]+)"/g, m, min = null; while ((m = re.exec(svg || ''))) { var v = parseFloat(m[1]); if (v > 0 && (min === null || v < min)) min = v; } return min;
  };
  X.physicalSvg = function (svg, mm) {
    var m = /^\s*<svg\b[^>]*>/.exec(svg); if (!m) return svg;
    var tag = m[0], w = /\bwidth="([\d.]+)"/.exec(tag), h = /\bheight="([\d.]+)"/.exec(tag); if (!w || !h) return svg;
    var hmm = mm * parseFloat(h[1]) / parseFloat(w[1]), f = function (v) { return String(Math.round(v * 1000) / 1000); };
    var out = tag.replace(/\bwidth="[\d.]+"/, 'width="' + f(mm) + 'mm"').replace(/\bheight="[\d.]+"/, 'height="' + f(hmm) + 'mm"');
    if (!/\bviewBox=/.test(out)) out = out.replace(/>$/, ' viewBox="0 0 ' + w[1] + ' ' + h[1] + '">');
    return out + svg.slice(m.index + tag.length);
  };
  var CRC = (function () { var t = [], c, n, k; for (n = 0; n < 256; n++) { c = n; for (k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  function crc32(b) { var c = 0xFFFFFFFF; for (var i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
  X.crc32 = crc32;
  X.pngWithDpi = function (bytes, dpi) {
    var sig = [137, 80, 78, 71, 13, 10, 26, 10], i; for (i = 0; i < 8; i++) if (bytes[i] !== sig[i]) throw new Error('This is not a PNG file');
    var ppm = Math.round(dpi / 0.0254), chunks = [], pos = 8, out = [];
    while (pos + 8 <= bytes.length) {
      var len = ((bytes[pos] << 24) | (bytes[pos + 1] << 16) | (bytes[pos + 2] << 8) | bytes[pos + 3]) >>> 0, type = String.fromCharCode(bytes[pos + 4], bytes[pos + 5], bytes[pos + 6], bytes[pos + 7]), total = 12 + len;
      chunks.push({ type: type, bytes: bytes.subarray(pos, pos + total) }); pos += total; if (type === 'IEND') break;
    }
    var ph = new Uint8Array(21), v = new DataView(ph.buffer); v.setUint32(0, 9); ph.set([112, 72, 89, 115], 4); v.setUint32(8, ppm); v.setUint32(12, ppm); ph[16] = 1; v.setUint32(17, crc32(ph.subarray(4, 17)));
    var parts = [bytes.subarray(0, 8)], placed = false;
    chunks.forEach(function (c) { if (c.type === 'pHYs') return; parts.push(c.bytes); if (c.type === 'IHDR' && !placed) { parts.push(ph); placed = true; } });
    var n = 0; parts.forEach(function (p) { n += p.length; }); var res = new Uint8Array(n), p0 = 0; parts.forEach(function (p) { res.set(p, p0); p0 += p.length; }); return res;
  };
})(typeof window !== 'undefined' ? window : globalThis);
/* END (datalab-export-core) */
