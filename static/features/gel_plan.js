/* BEGIN (gel-plan) */
/* Gel planner (gel-plan v1).
   A protocol field of type "gel" replaces the plain "wells" table of the DNA gel preset. The planner is one dialog (window._gp) used in two places:
     * a protocol run: the field "Wells" in Run details opens it; the plan is saved with the run like every other field;
     * a Workflow page: the "Gel plan" button next to "Gel" in the editor toolbar opens it empty and inserts the plan as a block.
   What it adds over the table: a comb (any number of wells), ladder wells (ends / first / none, or any well by hand), empty wells kept in place, a layout strip, a virtual gel
   to see how the bands will sit, and expected sizes worked out from DNA manager entries (as is, restriction digest, or PCR product) by POST /api/gel-plan/expected.
   Compatibility: the value of the field is a list of rows (one per well) that still has the columns lane, sample, vol_ul, expected, so Gel Annotation's "Load from run",
   the data-wells attribute of ported blocks and the log table keep working. A field of type "table" is untouched; the protocol editor can convert a "wells" table
   (the plan then reads the old rows). Wraps (each only if the function exists): _spRenderMetaField, _spSeedMetadataFromSchema, _spRenderMetaForWorkflow,
   _spExtractWellsForPort, _gelExtractWellsFromRun, _msRenderField, _msAddField, _msLoadPresets. */
(function () {
  var COLS = [{ id: 'lane', label: 'Lane', type: 'number' }, { id: 'sample', label: 'Sample', type: 'text' }, { id: 'vol_ul', label: 'Volume (\u00b5L)', type: 'number' }, { id: 'expected', label: 'Expected size (bp)', type: 'text' }];
  var LADDER_RE = /ladder|marker|kb\s*plus|1\s*kb/i;
  var FALLBACK_LADDER = [15000, 10000, 8000, 6000, 5000, 4000, 3000, 2000, 1500, 1000, 850, 650, 500, 400, 300, 200, 100];
  var COMMON_ENZ = ['EcoRI', 'BamHI', 'HindIII', 'XhoI', 'NdeI', 'NcoI', 'NotI', 'XbaI', 'SpeI', 'PstI', 'SalI', 'KpnI', 'SacI', 'SmaI', 'BglII', 'ClaI', 'EcoRV', 'NheI', 'AgeI', 'ApaI', 'BsaI', 'BsmBI', 'BbsI', 'DpnI', 'MluI', 'PvuI', 'PvuII', 'ScaI', 'SphI', 'AflII'];
  var ST = null, TIMER = null, LADDERS = null;

  function E(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function T(m, bad) { if (typeof toast === 'function') toast(m, !!bad); }
  function num(v) { var n = parseFloat(v); return isNaN(n) ? '' : n; }
  function ls(k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { /* storage may be off */ } return null; }

  /* ---------- the rows ---------- */
  function emptyRow(n) { return { lane: n, kind: 'empty', sample: '', vol_ul: '', expected: '', mode: 'asis', enzymes: '', dna_kind: '', dna_id: '', dna_name: '', fwd_id: '', fwd_name: '', rev_id: '', rev_name: '', exp_auto: false, note: '' }; }
  /* make any stored value (a gel plan, or an old wells table) into one row per well, numbered 1..n, with a kind */
  function norm(rows) {
    var out = [];
    (Array.isArray(rows) ? rows : []).forEach(function (r, i) {
      var o = emptyRow(i + 1), k; r = r || {};
      for (k in r) if (Object.prototype.hasOwnProperty.call(r, k) && k.charAt(0) !== '_') o[k] = r[k];
      o.lane = i + 1;
      if (o.kind !== 'ladder' && o.kind !== 'sample' && o.kind !== 'empty') o.kind = !String(o.sample || '').trim() && o.expected === '' && o.vol_ul === '' ? 'empty' : (LADDER_RE.test(String(o.sample || '')) ? 'ladder' : 'sample');
      out.push(o);
    });
    return out;
  }
  function ladderName(rows) { var l = (rows || []).filter(function (r) { return r.kind === 'ladder' && String(r.sample || '').trim(); })[0]; return l ? String(l.sample).replace(/\s*ladder\s*$/i, '') : ''; }
  function blank(comb, ladder, pos) {
    var n = Math.max(1, Math.min(48, parseInt(comb, 10) || 12)), rows = [], i;
    for (i = 1; i <= n; i++) rows.push(emptyRow(i));
    return setLadder(rows, ladder || '1 kb Plus', pos || 'ends');
  }
  /* put the ladder in the chosen wells (clears the ladder from the others); a well holding a sample is left alone */
  function setLadder(rows, name, pos) {
    var n = rows.length, want = pos === 'none' ? [] : pos === 'first' ? [0] : (n > 1 ? [0, n - 1] : [0]);
    rows.forEach(function (r, i) {
      if (r.kind === 'ladder' && want.indexOf(i) < 0) { var e = emptyRow(r.lane); for (var k in e) r[k] = e[k]; }
    });
    want.forEach(function (i) {
      var r = rows[i]; if (r.kind === 'sample') return;
      r.kind = 'ladder'; r.sample = (name || '1 kb Plus') + ' ladder'; r.vol_ul = r.vol_ul === '' ? 5 : r.vol_ul; r.expected = '';
    });
    return rows;
  }
  /* the table rows older code reads: trailing empty wells dropped, the four columns present */
  function compat(rows) {
    var r = norm(rows), end = r.length;
    while (end > 0 && r[end - 1].kind === 'empty') end--;
    return r.slice(0, end).map(function (x) { var o = {}; for (var k in x) o[k] = x[k]; o.sample = x.kind === 'empty' ? '' : x.sample; return o; });
  }
  function usedCount(rows) { var s = 0, l = 0; norm(rows).forEach(function (r) { if (r.kind === 'sample') s++; else if (r.kind === 'ladder') l++; }); return { samples: s, ladders: l, wells: norm(rows).length }; }
  function treatment(r) {
    if (r.kind !== 'sample' || !r.dna_id) return '';
    if (r.mode === 'digest') return String(r.enzymes || '').split(/[,;+ ]+/).filter(Boolean).join(' + ') + ' digest';
    if (r.mode === 'pcr') return 'PCR ' + (r.fwd_name || '?') + ' / ' + (r.rev_name || '?');
    return 'uncut';
  }
  function sizesOf(text) {
    var out = [], re = /(\d+(?:\.\d+)?)\s*(kb|bp)?/gi, m;
    while ((m = re.exec(String(text || '')))) { var v = parseFloat(m[1]); if (m[2] && m[2].toLowerCase() === 'kb') v *= 1000; if (v > 0) out.push(v); }
    return out;
  }

  /* ---------- ladders (sizes for the virtual gel) ---------- */
  function loadLadders() {
    if (LADDERS) return Promise.resolve(LADDERS);
    return api('GET', '/api/ladders').then(function (d) { LADDERS = (d && d.items || []).filter(function (l) { return (l.kind || 'dna') === 'dna' && l.sizes && l.sizes.length; }); return LADDERS; }).catch(function () { LADDERS = []; return LADDERS; });
  }
  function ladderSizes(name) {
    var n = String(name || '').toLowerCase().replace(/\s*(dna\s*)?ladder\s*$/, '').trim(), hit = null;
    function bare(l) { return String(l.name || '').toLowerCase().replace(/\s*(dna\s*)?ladder\s*$/, '').trim(); }
    if (n) {
      hit = (LADDERS || []).filter(function (l) { return bare(l) === n; })[0];                                          // "1 kb Plus" is not "1 kb"
      if (!hit) hit = (LADDERS || []).filter(function (l) { return bare(l).indexOf(n) === 0; })[0];
    }
    return hit ? hit.sizes : FALLBACK_LADDER;
  }

  /* ---------- styles ---------- */
  function styles() {
    if (document.getElementById('gp-css')) return;
    var s = document.createElement('style'); s.id = 'gp-css';
    s.textContent = [
      '.gp-ov{position:fixed;inset:0;background:rgba(40,34,28,.45);z-index:4000;display:flex;align-items:center;justify-content:center;padding:12px}',
      '.gp-box{background:#fff;border:1px solid #d5cec0;border-radius:8px;width:min(1040px,100%);max-height:94vh;display:flex;flex-direction:column;box-shadow:0 12px 40px rgba(0,0,0,.25)}',
      '.gp-head{display:flex;align-items:center;gap:10px;padding:10px 14px;border-bottom:1px solid #e8e2d8}.gp-head h3{margin:0;font-size:15px;color:#4a4139;flex:1}',
      '.gp-body{padding:12px 14px;overflow:auto;flex:1}.gp-foot{display:flex;gap:8px;align-items:center;justify-content:flex-end;padding:10px 14px;border-top:1px solid #e8e2d8}',
      '.gp-row{display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end;margin-bottom:10px}.gp-f{display:flex;flex-direction:column;gap:2px;font-size:11px;color:#6a5f52}',
      '.gp-f input,.gp-f select,.gp-f textarea{padding:4px 7px;border:1px solid #d5cec0;border-radius:4px;font-size:12.5px;background:#faf8f4;color:#4a4139;font-family:inherit}',
      '.gp-btn{padding:5px 11px;border:1px solid #d5cec0;border-radius:4px;background:#faf8f4;color:#4a4139;font-size:12px;cursor:pointer}.gp-btn:hover{background:#efe9de}',
      '.gp-btn.pri{background:#5b7a5e;border-color:#5b7a5e;color:#fff}.gp-btn.pri:hover{background:#4d6a50}.gp-btn[disabled]{opacity:.5;cursor:default}',
      '.gp-btn:focus-visible,.gp-w:focus-visible{outline:2px solid #5b7aa0;outline-offset:1px}',
      '.gp-scroll{overflow-x:auto}.gp-strip{display:flex;gap:3px;padding-bottom:4px}',
      '.gp-w{flex:1 0 40px;min-width:40px;max-width:84px;border:1px solid #cfc7b8;border-radius:3px 3px 8px 8px;background:#faf8f4;padding:3px 2px 4px;text-align:center;cursor:pointer;display:flex;flex-direction:column;align-items:center;gap:2px;font-family:inherit;color:#4a4139}',
      '.gp-w .n{font-size:10px;color:#8a7f72}.gp-w .t{writing-mode:vertical-rl;transform:rotate(180deg);font-size:11.5px;height:78px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.gp-w .x{font-size:9.5px;color:#6a5f52;line-height:1.15;min-height:22px;overflow:hidden;word-break:break-word}',
      '.gp-w.empty{border-style:dashed;background:#fff;color:#b5ab9b}.gp-w.ladder{background:#e6eef7;border-color:#9fb6d0}.gp-w.sample{background:#f1f6f1;border-color:#a9c3ab}',
      '.gp-w.sel{box-shadow:0 0 0 2px #5b7aa0;border-color:#5b7aa0}',
      '.gp-mini{display:flex;gap:2px;flex-wrap:wrap;margin-top:4px}.gp-mini .gp-w{flex:0 0 auto;min-width:0;width:28px;padding:2px 1px;cursor:default}.gp-mini .gp-w .t{height:44px;font-size:10px}.gp-mini .gp-w .x{display:none}',
      '.gp-gel{display:flex;gap:3px;background:#2d2a26;border-radius:4px;padding:6px 4px;margin:8px 0}.gp-col{flex:1 0 40px;min-width:40px;max-width:84px;position:relative;height:190px;background:#3a3631;border-radius:2px}',
      '.gp-band{position:absolute;left:12%;right:12%;height:3px;background:#f2efe9;border-radius:1px;opacity:.95}.gp-col.lad .gp-band{background:#9fb6d0;opacity:.8}',
      '.gp-bl{position:absolute;left:0;right:0;font-size:7.5px;color:#b8c9de;text-align:center;line-height:1;transform:translateY(-110%);pointer-events:none}',
      '.gp-card{border:1px solid #e1dacb;border-radius:6px;padding:10px 12px;background:#fdfcf9}.gp-card h4{margin:0 0 8px;font-size:12.5px;color:#4a4139}',
      '.gp-st{font-size:11.5px;margin-top:4px;color:#5b7a5e}.gp-st.bad{color:#b0412f}.gp-st .nt{color:#8a7f72;display:block}',
      '.gp-seg{display:inline-flex;border:1px solid #d5cec0;border-radius:4px;overflow:hidden}.gp-seg button{padding:4px 10px;border:none;background:#faf8f4;font-size:12px;cursor:pointer;color:#4a4139}.gp-seg button.on{background:#5b7a5e;color:#fff}',
      '.sp-meta-gel .gp-sum{font-size:11.5px;color:#8a7f72}',
      '@media (max-width:640px){.gp-ov{padding:0}.gp-box{width:100%;height:100%;max-height:100%;border-radius:0;border:0}}'
    ].join('\n');
    document.head.appendChild(s);
  }

  /* ---------- the dialog ---------- */
  function open(opts) {
    styles(); close(true);
    var rows = norm(opts.rows); if (!rows.length) rows = blank(ls('gp_comb') || 12, ls('gp_ladder') || '1 kb Plus', 'ends');
    ST = { opts: opts, rows: rows, sel: Math.max(0, rows.findIndex(function (r) { return r.kind === 'sample'; })), status: {}, busy: 0, title: opts.docTitle || '' };
    var ov = document.createElement('div'); ov.id = 'gp-ov'; ov.className = 'gp-ov'; ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true'); ov.setAttribute('aria-label', 'Gel planner');
    ov.innerHTML = '<div class="gp-box"><div class="gp-head"><h3>' + E(opts.title || 'Gel planner') + '</h3><button type="button" class="gp-btn" onclick="_gp.close()">' + (opts.mode === 'doc' ? 'Cancel' : 'Close') + '</button></div>' +
      '<div class="gp-body" id="gp-body"></div><div class="gp-foot" id="gp-foot"></div></div>';
    document.body.appendChild(ov);
    ov.addEventListener('mousedown', function (e) { if (e.target === ov) close(); });
    document.addEventListener('keydown', keyHandler);
    paint(); loadLadders().then(function () { if (ST) drawGel(); });
  }
  function keyHandler(e) { if (e.key === 'Escape' && document.getElementById('gp-ov') && !document.getElementById('dl-ov')) close(); }
  function close(quiet) {
    var ov = document.getElementById('gp-ov'); if (ov) ov.remove();
    document.removeEventListener('keydown', keyHandler);
    var o = ST && ST.opts; ST = null;
    if (!quiet && o && o.onClose) { try { o.onClose(); } catch (e) { /* the page keeps working */ } }
  }
  function changed() { if (ST && ST.opts.onChange) { try { ST.opts.onChange(ST.rows); } catch (e) { if (window.console) console.warn('gel-plan:', e); } } }

  function paint() { if (!ST) return; var b = document.getElementById('gp-body'); if (!b) return; b.innerHTML = headHtml() + '<div class="gp-scroll"><div style="min-width:' + (ST.rows.length * 43) + 'px"><div id="gp-strip"></div><div id="gp-gel"></div></div></div><div id="gp-editor"></div>'; drawStrip(); drawGel(); drawEditor(); drawFoot(); }
  function headHtml() {
    var u = usedCount(ST.rows), lad = ladderName(ST.rows) || ls('gp_ladder') || '1 kb Plus', h = '';
    if (ST.opts.mode === 'doc') h += '<div class="gp-row"><label class="gp-f" style="flex:1;min-width:200px">What is this gel for?<input id="gp-title" type="text" value="' + E(ST.title) + '" placeholder="e.g. Colony PCR of MR84 clones" oninput="_gp.setTitle(this.value)"></label></div>';
    h += '<div class="gp-row">' +
      '<label class="gp-f">Wells in the comb<input type="number" min="1" max="48" id="gp-comb" value="' + u.wells + '" style="width:70px" onchange="_gp.setComb(this.value)"></label>' +
      '<label class="gp-f">Ladder<input type="text" id="gp-lad" list="gp-lads" value="' + E(lad) + '" style="width:150px" onchange="_gp.setLadderName(this.value)"></label><datalist id="gp-lads">' + ((LADDERS || []).map(function (l) { return '<option value="' + E(String(l.name).replace(/\s*DNA\s*ladder\s*$/i, '')) + '">'; }).join('')) + '</datalist>' +
      '<div class="gp-f">Ladder in<span class="gp-seg" id="gp-pos">' + [['ends', 'both ends'], ['first', 'first well'], ['none', 'none']].map(function (p) { return '<button type="button" onclick="_gp.ladderPos(\'' + p[0] + '\')">' + p[1] + '</button>'; }).join('') + '</span></div>' +
      '<label class="gp-f">Volume (\u00b5L), all samples<input type="number" id="gp-vol" min="0" step="0.5" style="width:90px" placeholder="e.g. 10" onchange="_gp.volAll(this.value)"></label>' +
      '<button type="button" class="gp-btn" onclick="_gp.calcAll()" title="Work out the expected sizes of every well that has DNA and a treatment">Calculate all expected sizes</button>' +
      '</div>' +
      '<div class="gp-sum" style="font-size:11.5px;color:#8a7f72;margin:-4px 0 8px" id="gp-sum">' + sumText(u) + '</div>';
    return h;
  }
  function sumText(u) { return u.wells + ' wells: ' + u.samples + ' sample' + (u.samples === 1 ? '' : 's') + ', ' + u.ladders + ' ladder' + (u.ladders === 1 ? '' : 's') + ', ' + (u.wells - u.samples - u.ladders) + ' empty'; }

  function wellHtml(r, i, sel, mini) {
    var lab = r.kind === 'ladder' ? 'Ladder' : (r.kind === 'sample' ? (r.sample || 'unnamed') : 'empty');
    var sub = r.kind === 'sample' ? (r.expected ? String(r.expected).replace(/\s*bp\s*$/, '') : treatment(r)) : '';
    var tag = mini ? 'div' : 'button type="button"';
    return '<' + tag + ' class="gp-w ' + r.kind + (sel ? ' sel' : '') + '"' + (mini ? '' : ' data-i="' + i + '" onclick="_gp.select(' + i + ')" aria-pressed="' + (sel ? 'true' : 'false') + '"') + ' title="Well ' + r.lane + ': ' + E(lab) + (sub ? ' \u2013 ' + E(sub) : '') + '">' +
      '<span class="n">' + r.lane + '</span><span class="t">' + E(lab) + '</span><span class="x">' + E(sub) + '</span></' + (mini ? 'div' : 'button') + '>';
  }
  function drawStrip() { var el = document.getElementById('gp-strip'); if (!el || !ST) return; el.innerHTML = '<div class="gp-strip">' + ST.rows.map(function (r, i) { return wellHtml(r, i, i === ST.sel, false); }).join('') + '</div>'; var s = document.getElementById('gp-sum'); if (s) s.textContent = sumText(usedCount(ST.rows)); }
  function miniHtml(rows) { return '<div class="gp-mini">' + norm(rows).map(function (r, i) { return wellHtml(r, i, false, true); }).join('') + '</div>'; }

  /* virtual gel: the same columns as the strip, bands placed by log size between the smallest and largest band shown */
  function drawGel() {
    var el = document.getElementById('gp-gel'); if (!el || !ST) return;
    var lad = ladderSizes(ladderName(ST.rows) || 'x'), all = lad.slice(), cols = ST.rows.map(function (r) {
      if (r.kind === 'ladder') return { lad: true, sizes: lad };
      var s = r.kind === 'sample' ? sizesOf(r.expected) : []; all = all.concat(s); return { lad: false, sizes: s };
    });
    var hasLad = ST.rows.some(function (r) { return r.kind === 'ladder'; });
    var lo = Math.min.apply(null, all) * 0.85, hi = Math.max.apply(null, all) * 1.1, L = Math.log;
    function y(sz) { return Math.max(1, Math.min(99, (1 - (L(sz) - L(lo)) / (L(hi) - L(lo))) * 98 + 1)); }
    var h = '<div class="gp-gel" aria-label="Virtual gel: where the expected bands will run">' + cols.map(function (c) {
      var b = c.sizes.map(function (s, k) {
        var lab = c.lad ? '<span class="gp-bl" style="top:' + y(s) + '%">' + (s >= 1000 ? (s / 1000) + 'k' : s) + '</span>' : '';
        return '<i class="gp-band" style="top:' + y(s) + '%" title="' + s + ' bp"></i>' + (c.lad && (k % 2 === 0) ? lab : '');
      }).join('');
      return '<div class="gp-col' + (c.lad ? ' lad' : '') + '">' + b + '</div>';
    }).join('') + '</div>';
    if (!hasLad) h += '<div style="font-size:11px;color:#8a7f72;margin:-4px 0 6px">No ladder well: put one in so the sizes can be read off.</div>';
    el.innerHTML = h;
  }

  function drawEditor() {
    var el = document.getElementById('gp-editor'); if (!el || !ST) return;
    var r = ST.rows[ST.sel]; if (!r) { el.innerHTML = ''; return; }
    var i = ST.sel, st = ST.status[i], h = '<div class="gp-card"><h4>Well ' + r.lane + '</h4>';
    h += '<div class="gp-row"><div class="gp-f">What is in it<span class="gp-seg">' + [['sample', 'Sample'], ['ladder', 'Ladder'], ['empty', 'Empty']].map(function (k) { return '<button type="button" class="' + (r.kind === k[0] ? 'on' : '') + '" onclick="_gp.kind(\'' + k[0] + '\')">' + k[1] + '</button>'; }).join('') + '</span></div>';
    if (r.kind === 'ladder') h += '<label class="gp-f">Ladder name<input type="text" value="' + E(r.sample) + '" oninput="_gp.set(\'sample\',this.value)" style="width:200px"></label><label class="gp-f">Volume (\u00b5L)<input type="number" min="0" step="0.5" value="' + E(r.vol_ul) + '" style="width:80px" oninput="_gp.set(\'vol_ul\',this.value,true)"></label>';
    if (r.kind === 'sample') {
      h += '<label class="gp-f" style="flex:1;min-width:160px">Label<input type="text" value="' + E(r.sample) + '" oninput="_gp.set(\'sample\',this.value)" placeholder="e.g. clone 3"></label>' +
        '<label class="gp-f">Volume (\u00b5L)<input type="number" min="0" step="0.5" value="' + E(r.vol_ul) + '" style="width:80px" oninput="_gp.set(\'vol_ul\',this.value,true)"></label></div>';
      h += '<div class="gp-row"><div class="gp-f">DNA<span><button type="button" class="gp-btn" onclick="_gp.pickDna()">' + (r.dna_id ? E(r.dna_name || 'DNA') + ' \u2013 change' : 'Pick DNA\u2026') + '</button>' + (r.dna_id ? ' <button type="button" class="gp-btn" onclick="_gp.clearDna()" aria-label="Clear DNA">\u00d7</button>' : '') + '</span></div>' +
        '<div class="gp-f">Treatment<span class="gp-seg">' + [['asis', 'Uncut'], ['digest', 'Digest'], ['pcr', 'PCR product']].map(function (k) { return '<button type="button" class="' + (r.mode === k[0] ? 'on' : '') + '" onclick="_gp.mode(\'' + k[0] + '\')">' + k[1] + '</button>'; }).join('') + '</span></div>';
      if (r.mode === 'digest') h += '<label class="gp-f" style="flex:1;min-width:200px">Enzymes (up to 3, comma separated)<input type="text" list="gp-enz" value="' + E(r.enzymes) + '" placeholder="EcoRI, BamHI" onchange="_gp.set(\'enzymes\',this.value);_gp.calc()"></label><datalist id="gp-enz">' + COMMON_ENZ.map(function (e) { return '<option value="' + e + '">'; }).join('') + '</datalist>';
      if (r.mode === 'pcr') h += '<div class="gp-f">Primers<span><button type="button" class="gp-btn" onclick="_gp.pickPrimer(\'fwd\')">' + (r.fwd_id ? 'F: ' + E(r.fwd_name) : 'Forward\u2026') + '</button> <button type="button" class="gp-btn" onclick="_gp.pickPrimer(\'rev\')">' + (r.rev_id ? 'R: ' + E(r.rev_name) : 'Reverse\u2026') + '</button></span></div>';
      h += '</div><div class="gp-row"><label class="gp-f" style="flex:1;min-width:200px">Expected size (bp)<input type="text" id="gp-exp" value="' + E(r.expected) + '" placeholder="worked out from the DNA, or type it" oninput="_gp.set(\'expected\',this.value);_gp.manual()"></label>' +
        '<button type="button" class="gp-btn" onclick="_gp.calc()"' + (r.dna_id ? '' : ' disabled') + '>Calculate</button></div>';
      h += '<div class="gp-st' + (st && !st.ok ? ' bad' : '') + '" id="gp-st" aria-live="polite">' + statusHtml(i) + '</div>';
      h += '<div class="gp-row" style="margin-top:8px"><label class="gp-f" style="flex:1;min-width:200px">Note<input type="text" value="' + E(r.note) + '" oninput="_gp.set(\'note\',this.value)"></label></div>';
    } else h += '</div>';
    h += '<div class="gp-row" style="margin:6px 0 0"><button type="button" class="gp-btn" onclick="_gp.move(-1)"' + (i === 0 ? ' disabled' : '') + '>\u25c0 Move left</button><button type="button" class="gp-btn" onclick="_gp.move(1)"' + (i === ST.rows.length - 1 ? ' disabled' : '') + '>Move right \u25b6</button>' +
      (r.kind === 'sample' ? '<button type="button" class="gp-btn" onclick="_gp.copyNext()" title="Copy the DNA, treatment and volume to the next well">Copy to next well</button>' : '') + '</div></div>';
    el.innerHTML = h;
  }
  function statusHtml(i) {
    var s = ST.status[i]; if (!s) return '';
    if (s.busy) return 'Working it out\u2026';
    if (!s.ok) return E(s.error || 'Could not work it out');
    return '= ' + E(s.text) + ' <span style="color:#8a7f72">(' + E(s.name) + ', ' + s.length + ' bp' + (s.circular ? ', circular' : '') + ')</span>' + (s.note && s.note.length ? '<span class="nt">' + s.note.map(E).join('<br>') + '</span>' : '');
  }
  function drawFoot() {
    var f = document.getElementById('gp-foot'); if (!f || !ST) return;
    f.innerHTML = ST.opts.mode === 'doc'
      ? '<span style="flex:1;font-size:11.5px;color:#8a7f72">Inserts a table into the page where the cursor was. Gel Annotation can load its lanes.</span><button type="button" class="gp-btn" onclick="_gp.close()">Cancel</button><button type="button" class="gp-btn pri" onclick="_gp.insert()">Insert into page</button>'
      : '<span style="flex:1;font-size:11.5px;color:#8a7f72">Changes are saved with the run as you make them.</span><button type="button" class="gp-btn pri" onclick="_gp.close()">Done</button>';
  }

  /* ---------- actions ---------- */
  function cur() { return ST && ST.rows[ST.sel]; }
  function refreshLight() { drawStrip(); drawGel(); changed(); }
  var G = window._gp = {
    close: function () { close(); },
    select: function (i) { if (!ST) return; ST.sel = i; drawStrip(); drawEditor(); },
    setTitle: function (v) { if (ST) ST.title = v; },
    set: function (k, v, isNum) { var r = cur(); if (!r) return; r[k] = isNum ? num(v) : v; if (k === 'sample' || k === 'expected') refreshLight(); else changed(); },
    manual: function () { var r = cur(); if (r) r.exp_auto = false; },
    kind: function (k) { var r = cur(); if (!r) return; r.kind = k; if (k === 'ladder' && !r.sample) { r.sample = (ladderName(ST.rows) || ls('gp_ladder') || '1 kb Plus') + ' ladder'; r.vol_ul = r.vol_ul === '' ? 5 : r.vol_ul; } if (k === 'empty') { var e = emptyRow(r.lane); for (var x in e) r[x] = e[x]; } refreshLight(); drawEditor(); },
    mode: function (m) { var r = cur(); if (!r) return; r.mode = m; drawEditor(); refreshLight(); if (r.dna_id) G.calc(); },
    move: function (d) { var i = ST.sel, j = i + d; if (j < 0 || j >= ST.rows.length) return; var a = ST.rows[i], b = ST.rows[j]; ST.rows[i] = b; ST.rows[j] = a; ST.rows.forEach(function (r, k) { r.lane = k + 1; }); var sa = ST.status[i]; ST.status[i] = ST.status[j]; ST.status[j] = sa; ST.sel = j; drawStrip(); drawGel(); drawEditor(); changed(); },
    copyNext: function () {
      var i = ST.sel, r = ST.rows[i], n = ST.rows[i + 1]; if (!n) { T('That is the last well', true); return; }
      if (n.kind === 'sample' && (n.sample || n.dna_id) && !confirm('Well ' + n.lane + ' already holds something. Replace it?')) return;
      ['kind', 'vol_ul', 'mode', 'enzymes', 'dna_kind', 'dna_id', 'dna_name', 'fwd_id', 'fwd_name', 'rev_id', 'rev_name', 'expected', 'exp_auto'].forEach(function (k) { n[k] = r[k]; });
      n.sample = r.sample ? r.sample.replace(/(\d+)\s*$/, function (m) { return String(parseInt(m, 10) + 1); }) : ''; ST.status[i + 1] = ST.status[i]; ST.sel = i + 1; refreshLight(); drawEditor();
    },
    setComb: function (v) {
      var n = Math.max(1, Math.min(48, parseInt(v, 10) || ST.rows.length)), cur0 = ST.rows.length;
      var ends = cur0 > 1 && ST.rows[0].kind === 'ladder' && ST.rows[cur0 - 1].kind === 'ladder', lname = ladderName(ST.rows);   // a ladder at both ends moves with the end
      if (n < cur0) { var lost = ST.rows.slice(n).filter(function (r, k) { return r.kind !== 'empty' && !(ends && k + n === cur0 - 1); }); if (lost.length && !confirm('Wells ' + (n + 1) + '\u2013' + cur0 + ' hold ' + lost.length + ' sample/ladder entr' + (lost.length === 1 ? 'y' : 'ies') + '. Remove them?')) { var c = document.getElementById('gp-comb'); if (c) c.value = cur0; return; } ST.rows = ST.rows.slice(0, n); }
      else for (var k = cur0 + 1; k <= n; k++) ST.rows.push(emptyRow(k));
      if (ends && n > 1 && n !== cur0) { setLadder(ST.rows, lname || '1 kb Plus', 'ends'); if (ST.rows[n - 1].kind !== 'ladder') T('Well ' + n + ' holds a sample, so the end ladder was not placed there', true); }
      ST.rows.forEach(function (r, k) { r.lane = k + 1; });
      ST.sel = Math.min(ST.sel, ST.rows.length - 1); ls('gp_comb', String(n)); paint(); changed();
    },
    setLadderName: function (v) { v = String(v || '').trim().replace(/\s*ladder\s*$/i, ''); if (!v) return; ls('gp_ladder', v); ST.rows.forEach(function (r) { if (r.kind === 'ladder') r.sample = v + ' ladder'; }); paint(); changed(); },
    ladderPos: function (p) {
      var name = ladderName(ST.rows) || ls('gp_ladder') || '1 kb Plus', n = ST.rows.length, want = p === 'none' ? [] : p === 'first' ? [0] : [0, n - 1];
      var clash = want.filter(function (i) { return ST.rows[i] && ST.rows[i].kind === 'sample'; });
      if (clash.length && !confirm('Well ' + clash.map(function (i) { return ST.rows[i].lane; }).join(' and ') + ' holds a sample, so no ladder goes there. Put the ladder in the other well(s) only?')) return;
      setLadder(ST.rows, name, p); paint(); changed();
    },
    volAll: function (v) { var n = num(v); if (n === '') return; ST.rows.forEach(function (r) { if (r.kind === 'sample') r.vol_ul = n; }); drawEditor(); changed(); },
    pickDna: function () {
      if (typeof window._dlPick !== 'function') { T('The DNA list is not available here', true); return; }
      var i = ST.sel;
      window._dlPick({ title: 'Choose the DNA in well ' + ST.rows[i].lane, types: ['plasmid', 'gblock', 'part', 'kitpart'], multi: false, okLabel: 'Use', onPick: function (items) {
        var it = items && items[0], r = ST && ST.rows[i]; if (!it || !r) return;
        r.dna_kind = it.type === 'kit_part' ? 'kitpart' : it.type; r.dna_id = it.id; r.dna_name = it.name; if (!String(r.sample || '').trim()) r.sample = it.name;
        drawStrip(); drawEditor(); changed(); G.calc(i);
      } });
    },
    clearDna: function () { var r = cur(); if (!r) return; r.dna_kind = ''; r.dna_id = ''; r.dna_name = ''; delete ST.status[ST.sel]; drawEditor(); changed(); },
    pickPrimer: function (which) {
      if (typeof window._dlPick !== 'function') { T('The DNA list is not available here', true); return; }
      var i = ST.sel;
      window._dlPick({ title: 'Choose the ' + (which === 'fwd' ? 'forward' : 'reverse') + ' primer', types: ['primer'], multi: false, okLabel: 'Use', onPick: function (items) {
        var it = items && items[0], r = ST && ST.rows[i]; if (!it || !r) return;
        r[which + '_id'] = it.id; r[which + '_name'] = it.name; drawEditor(); drawStrip(); changed(); if (r.fwd_id && r.rev_id) G.calc(i);
      } });
    },
    /* work out one well (the selected one unless an index is given); resolves when done */
    calc: function (idx) {
      if (!ST) return Promise.resolve();
      var i = idx == null ? ST.sel : idx, r = ST.rows[i]; if (!r || r.kind !== 'sample' || !r.dna_id) return Promise.resolve();
      if (r.mode === 'digest' && !String(r.enzymes || '').trim()) { ST.status[i] = { ok: false, error: 'Name at least one enzyme' }; if (i === ST.sel) drawEditor(); return Promise.resolve(); }
      if (r.mode === 'pcr' && !(r.fwd_id && r.rev_id)) { ST.status[i] = { ok: false, error: 'Pick the forward and the reverse primer' }; if (i === ST.sel) drawEditor(); return Promise.resolve(); }
      ST.status[i] = { busy: true }; if (i === ST.sel) { var s = document.getElementById('gp-st'); if (s) s.textContent = 'Working it out\u2026'; }
      var token = ST, body = { dna_kind: r.dna_kind, dna_id: r.dna_id, mode: r.mode || 'asis', enzymes: String(r.enzymes || '').split(/[,;+\s]+/).filter(Boolean), fwd_id: r.fwd_id || null, rev_id: r.rev_id || null };
      return api('POST', '/api/gel-plan/expected', body).then(function (d) {
        if (ST !== token) return;                                                  // the dialog was closed or reopened meanwhile
        ST.status[i] = d || { ok: false, error: 'No answer' };
        if (d && d.ok && ST.rows[i]) { if (ST.rows[i].exp_auto || !String(ST.rows[i].expected || '').trim() || idx == null) { ST.rows[i].expected = d.text; ST.rows[i].exp_auto = true; } }
        drawStrip(); drawGel(); if (i === ST.sel) drawEditor(); changed();
      }).catch(function (e) { if (ST !== token) return; ST.status[i] = { ok: false, error: (e && e.message) || 'The server did not answer' }; if (i === ST.sel) drawEditor(); });
    },
    calcAll: function () {
      if (!ST) return; var todo = [];
      ST.rows.forEach(function (r, i) { if (r.kind === 'sample' && r.dna_id) todo.push(i); });
      if (!todo.length) { T('No well has DNA picked yet', true); return; }
      var token = ST; Promise.all(todo.map(function (i) { return G.calc(i); })).then(function () { if (ST === token) { var bad = todo.filter(function (i) { return ST.status[i] && !ST.status[i].ok; }).length; T('Worked out ' + (todo.length - bad) + ' of ' + todo.length + ' wells' + (bad ? ' (' + bad + ' need attention)' : ''), !!bad); } });
    },
    insert: function () { if (!ST || !ST.opts.onInsert) return; var o = ST.opts, rows = ST.rows, title = ST.title; if (!usedCount(rows).samples) { T('Put at least one sample in the gel first', true); return; } close(true); o.onInsert(rows, title); },
    open: open, blank: blank, norm: norm, compat: compat, mini: miniHtml, count: usedCount, treatment: treatment, COLS: COLS, ensure: function (rows, f) { var n = norm(rows); return n.length ? n : blank(f && f.comb, f && f.ladder, f && f.ladder_pos); }
  };

  /* ---------- the table for a log / a page ---------- */
  function tableHtml(rows, label) {
    var r = compat(rows);
    var h = '<div style="margin-top:6px"><strong style="font-size:12px;color:#6a5f52">' + E(label || 'Wells') + '</strong><table><thead><tr><th>Lane</th><th>Sample</th><th>Volume (\u00b5L)</th><th>Expected size (bp)</th><th>Treatment</th></tr></thead><tbody>';
    r.forEach(function (x) { h += '<tr><td>' + x.lane + '</td><td>' + E(x.kind === 'ladder' ? x.sample : (x.kind === 'empty' ? '' : x.sample)) + '</td><td>' + E(x.vol_ul) + '</td><td>' + E(x.expected) + '</td><td>' + E(treatment(x)) + '</td></tr>'; });
    return h + '</tbody></table></div>';
  }
  function payload(rows, label) { return { label: label || 'Wells', columns: COLS, rows: compat(rows).map(function (x) { return { lane: x.lane, sample: x.sample, vol_ul: x.vol_ul, expected: x.expected, kind: x.kind, treatment: treatment(x) }; }), comb: norm(rows).length }; }

  /* ---------- a Workflow page: the "Gel plan" button ---------- */
  window._gpInsertInDoc = function () {
    var el = document.getElementById('wf-doc'); if (!el) { T('Open a Workflow page first', true); return; }
    var sel = window.getSelection(), range = sel && sel.rangeCount && el.contains(sel.anchorNode) ? sel.getRangeAt(0).cloneRange() : null;
    G.open({ mode: 'doc', title: 'Gel planner', rows: null, onInsert: function (rows, title) {
      var label = 'Gel plan' + (title ? ': ' + title : '');
      var html = '<div class="wf-block wf-gelplan" data-wells="' + encodeURIComponent(JSON.stringify(payload(rows, label))) + '"><p><strong>' + E(label) + '</strong> (' + usedCount(rows).wells + '-well comb)</p>' + tableHtml(rows, 'Wells') + '</div><p><br></p>';
      el.focus(); if (range) { var s = window.getSelection(); s.removeAllRanges(); s.addRange(range); }
      if (typeof _wfInsertHtmlAtCaret === 'function') _wfInsertHtmlAtCaret(html); else document.execCommand('insertHTML', false, html);
      el.dispatchEvent(new Event('input', { bubbles: true })); T('Gel plan inserted');
    } });
  };

  /* ---------- a protocol run ---------- */
  function run() { return typeof _scratchProtoRun !== 'undefined' ? _scratchProtoRun : null; }
  window._gpOpenRun = function (fid) {
    var rs = run(); if (!rs) return;
    var s = _spParseSchema(rs.protocol && rs.protocol.metadata_schema), f = ((s && s.fields) || []).filter(function (x) { return x.id === fid; })[0]; if (!f) return;
    if (!rs.metadata) rs.metadata = {};
    var rows = G.ensure(rs.metadata[fid], f); rs.metadata[fid] = rows;
    G.open({ mode: 'run', title: (f.label || 'Gel') + ' \u2013 ' + (rs.protocol && rs.protocol.title || 'run'), rows: rows,
      onChange: function (r) { rs.metadata[fid] = r; _saveRun(rs); },
      onClose: function () { var p = document.getElementById('sp-meta-panel'); if (p && typeof _spRenderMetaPanel === 'function') p.innerHTML = _spRenderMetaPanel(rs); } });
  };
  function gelFields(rs) { try { var s = _spParseSchema(rs && rs.protocol && rs.protocol.metadata_schema); return ((s && s.fields) || []).filter(function (f) { return f.type === 'gel'; }); } catch (e) { return []; } }

  function wrap(name, make) { if (typeof window[name] !== 'function') { if (window.console) console.warn('gel-plan: ' + name + ' not found, that part is not installed'); return; } var o = window[name]; window[name] = make(o); }

  wrap('_spRenderMetaField', function (o) { return function (f, values) {
    if (!f || f.type !== 'gel') return o.apply(this, arguments);
    try {
      styles(); var rows = norm(values[f.id]), u = usedCount(rows);
      return '<div class="sp-meta-field sp-meta-gel"><label style="display:flex;align-items:baseline;gap:10px"><span>' + E(f.label || f.id) + ' <span class="gp-sum" style="color:#8a7f72;font-weight:normal">' + (rows.length ? '(' + sumText(u) + ')' : '(not planned yet)') + '</span></span><span style="flex:1"></span>' +
        '<button type="button" class="sp-meta-tblbtn" onclick="_gpOpenRun(\'' + E(f.id) + '\')" title="Lay out the wells, put in a ladder, and work out the expected sizes from your DNA">\uD83E\uDDEB Plan gel\u2026</button></label>' + (rows.length ? miniHtml(rows) : '') + '</div>';
    } catch (e) { if (window.console) console.warn('gel-plan:', e); return o.apply(this, arguments); }
  }; });
  wrap('_spSeedMetadataFromSchema', function (o) { return function (raw) {
    var out = o.apply(this, arguments);
    try { var s = _spParseSchema(raw); ((s && s.fields) || []).forEach(function (f) { if (f.type === 'gel') out[f.id] = blank(f.comb, f.ladder, f.ladder_pos); }); } catch (e) { /* the other defaults stay */ }
    return out;
  }; });
  wrap('_spRenderMetaForWorkflow', function (o) { return function (rs) {
    var gs = gelFields(rs); if (!gs.length) return o.apply(this, arguments);
    var h = '';
    try {
      var s = _spParseSchema(rs.protocol.metadata_schema), rs2 = {}, k; for (k in rs) rs2[k] = rs[k];
      rs2.protocol = {}; for (k in rs.protocol) rs2.protocol[k] = rs.protocol[k]; rs2.protocol.metadata_schema = JSON.stringify({ fields: s.fields.filter(function (f) { return f.type !== 'gel'; }) });
      h = (s.fields.length > gs.length ? o.call(this, rs2) : '') || '';
    } catch (e) { h = ''; }
    var extra = ''; gs.forEach(function (f) { var rows = (rs.metadata || {})[f.id]; if (rows && usedCount(rows).samples) extra += tableHtml(rows, f.label || f.id); });
    if (!extra) return h;
    if (!h) return '<div class="wf-block wf-proto-meta" style="margin:6px 0 8px;padding:8px 12px;background:#faf8f4;border-left:3px solid #5b7aa0;border-radius:0 4px 4px 0;font-family:inherit">' + extra + '</div>';
    var i = h.lastIndexOf('</div>'); return i >= 0 ? h.slice(0, i) + extra + h.slice(i) : h + extra;
  }; });
  wrap('_spExtractWellsForPort', function (o) { return function (rs) {
    var gs = gelFields(rs).filter(function (f) { var r = (rs.metadata || {})[f.id]; return r && usedCount(r).samples; });
    if (!gs.length) return o.apply(this, arguments);
    var f = gs.filter(function (x) { return x.id === 'wells'; })[0] || gs[0]; return payload(rs.metadata[f.id], f.label || f.id);
  }; });
  wrap('_gelExtractWellsFromRun', function (o) { return function (activeRun) {
    try {
      var proto = JSON.parse(activeRun.protocol_json || 'null'), sch = proto && (typeof proto.metadata_schema === 'string' ? JSON.parse(proto.metadata_schema) : proto.metadata_schema), meta = JSON.parse(activeRun.metadata_values || '{}');
      var f = ((sch && sch.fields) || []).filter(function (x) { return x.type === 'gel' && Array.isArray(meta[x.id]) && usedCount(meta[x.id]).samples; })[0];
      if (f) { var rows = compat(meta[f.id]); rows._cols = COLS; rows._fieldLabel = f.label || f.id; return rows; }
    } catch (e) { /* fall through to the table reader */ }
    return o.apply(this, arguments);
  }; });

  /* ---------- the protocol editor ---------- */
  function es(pid) { return typeof _editState !== 'undefined' ? _editState[pid] : null; }
  window._gpEdSet = function (pid, i, key, v) { var s = es(pid), f = s && s.metadata_schema && s.metadata_schema.fields[i]; if (!f) return; f[key] = key === 'comb' ? Math.max(1, Math.min(48, parseInt(v, 10) || 12)) : v; };
  window._gpEdConvert = function (pid, i) {
    var s = es(pid), f = s && s.metadata_schema && s.metadata_schema.fields[i]; if (!f || f.type !== 'table') return;
    f.type = 'gel'; f.columns = COLS.slice(); f.comb = f.comb || 12; f.ladder = f.ladder || '1 kb Plus'; f.ladder_pos = f.ladder_pos || 'ends'; if (typeof _msRefresh === 'function') _msRefresh(pid);
  };
  wrap('_msRenderField', function (o) { return function (pid, f, i) {
    var h = o.apply(this, arguments);
    try {
      var tail = h.lastIndexOf('</div>'); if (tail < 0) return h;
      if (f && f.type === 'gel') {
        var x = '<div style="margin-top:6px;padding-left:12px;border-left:2px solid #d5cec0;display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end;font-size:11px;color:#8a7f72">' +
          '<label>Wells in the comb<br><input type="number" min="1" max="48" value="' + E(f.comb || 12) + '" oninput="_gpEdSet(' + pid + ',' + i + ',\'comb\',this.value)" style="width:70px;padding:2px 6px;border:1px solid #d5cec0;border-radius:3px;font-size:12px"/></label>' +
          '<label>Ladder<br><input type="text" value="' + E(f.ladder || '1 kb Plus') + '" oninput="_gpEdSet(' + pid + ',' + i + ',\'ladder\',this.value)" style="width:130px;padding:2px 6px;border:1px solid #d5cec0;border-radius:3px;font-size:12px"/></label>' +
          '<label>Ladder in<br><select onchange="_gpEdSet(' + pid + ',' + i + ',\'ladder_pos\',this.value)" style="padding:2px 6px;border:1px solid #d5cec0;border-radius:3px;font-size:12px">' + [['ends', 'both ends'], ['first', 'first well'], ['none', 'none']].map(function (p) { return '<option value="' + p[0] + '"' + ((f.ladder_pos || 'ends') === p[0] ? ' selected' : '') + '>' + p[1] + '</option>'; }).join('') + '</select></label>' +
          '<span>A run opens with these; the planner is used inside the run (Plan gel\u2026).</span></div>';
        return h.slice(0, tail) + x + h.slice(tail);
      }
      if (f && f.type === 'table' && (f.columns || []).some(function (c) { return String(c.id) === 'sample'; }) && !/protein|sds/i.test(String(f.label || ''))) {
        var b = '<div style="margin-top:6px;padding-left:12px"><button class="btn" style="font-size:11px;padding:2px 8px" onclick="_gpEdConvert(' + pid + ',' + i + ')" title="Use the gel planner for this field. Runs already saved keep their rows.">Convert to gel planner</button></div>';
        return h.slice(0, tail) + b + h.slice(tail);
      }
    } catch (e) { /* the editor works without the extras */ }
    return h;
  }; });
  wrap('_msAddField', function (o) { return function (pid, type) {
    if (type !== 'gel') return o.apply(this, arguments);
    var s = es(pid); if (!s) return; if (!s.metadata_schema) s.metadata_schema = { fields: [] };
    var ids = s.metadata_schema.fields.map(function (f) { return f.id; });
    s.metadata_schema.fields.push({ id: ids.indexOf('wells') < 0 ? 'wells' : _msSlug('gel', ids), label: 'Wells', type: 'gel', columns: COLS.slice(), comb: 12, ladder: '1 kb Plus', ladder_pos: 'ends' }); _msRefresh(pid);
  }; });
  wrap('_msLoadPresets', function (o) { return function (pid) {
    var r = o.apply(this, arguments);
    try {
      var tb = document.querySelector('button[onclick="_msAddField(' + pid + ',\'table\')"]');
      if (tb && !document.getElementById('ms-add-gel-' + pid)) {
        var anchor = document.getElementById('ms-add-group-' + pid) || document.getElementById('ms-add-dna-' + pid) || tb;
        anchor.insertAdjacentHTML('afterend', '<button class="btn" id="ms-add-gel-' + pid + '" onclick="_msAddField(' + pid + ',\'gel\')" title="A gel with a comb, a ladder and expected sizes worked out from your DNA">+ Gel planner</button>');
      }
    } catch (e) { /* the editor works without the extra button */ }
    return r;
  }; });
})();
/* END (gel-plan) */
