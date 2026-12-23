/* ribbon-ui.js: the protein viewer panel for lab-notes. Needs ribbon.js.
     const ui = RibbonUI.mount(div, { url: '/api/…/model.cif', name: 'TfR mimetic 113', kind: 'plddt' });
     ui.load({ text, format, name, kind });   ui.select('A:12-18, 40');   ui.selection();   ui.png();   ui.dispose();
   kind is 'plddt' or 'bfactor'. Leave it out and the file is inspected to decide.
   Every class starts rb- and every colour is a variable on .rb, so it can't leak into the page. */
(function (root) {
'use strict';
const CSS = `
.rb{--ink:#4a3f35;--soft:#7d6f60;--line:#d5cec0;--paper:#fffdf9;--tint:#f3eee4;--red:#c0392b;--stage:#efe9dd;color-scheme:light;position:relative;display:flex;flex-direction:column;height:100%;min-height:620px;color:var(--ink);background:var(--paper);border:1px solid var(--line);border-radius:8px;overflow:hidden;font-size:14px;line-height:1.35;text-align:left}
.rb *{box-sizing:border-box}
.rb button,.rb select,.rb input{font:inherit;color:inherit;margin:0}
.rb button{background:var(--paper);border:1px solid var(--line);border-radius:5px;padding:.3rem .6rem;cursor:pointer;width:auto;white-space:nowrap}
.rb button:hover{border-color:var(--ink)}
.rb button[aria-pressed=true]{background:var(--ink);border-color:var(--ink);color:#fff}
.rb :focus-visible{outline:2px solid var(--red);outline-offset:1px}
.rb-bar{display:flex;flex-wrap:wrap;gap:.45rem 1.1rem;align-items:center;padding:.55rem .75rem;border-bottom:1px solid var(--line)}
.rb-set{display:flex;align-items:center;gap:.45rem}
.rb-set>span{color:var(--soft)}
.rb-set{max-width:100%;overflow-x:auto}.rb-join{display:flex}.rb-join button{border-radius:0;margin-left:-1px}.rb-join button:first-child{border-radius:5px 0 0 5px;margin-left:0}.rb-join button:last-child{border-radius:0 5px 5px 0}
.rb-end{margin-left:auto}
.rb-stage{position:relative;flex:1;min-height:230px;background:var(--stage)}
.rb-gl{position:absolute;inset:0}
.rb-key,.rb-info,.rb-name{position:absolute;z-index:3;background:rgba(255,253,249,.94);border:1px solid var(--line);border-radius:6px;padding:.45rem .65rem}
.rb-name{left:.7rem;top:.7rem;max-width:min(20rem,55%);overflow-wrap:anywhere;pointer-events:none}.rb-name b{display:block;font-size:1.1em}
.rb-key{right:.7rem;top:.7rem;pointer-events:none;max-width:15rem}
.rb-key i{display:inline-block;width:.8rem;height:.8rem;border-radius:2px;margin-right:.4rem;vertical-align:-1px}
.rb-ramp{height:.7rem;width:12rem;max-width:100%;border-radius:2px;margin:.2rem 0 .1rem}.rb-ends{display:flex;justify-content:space-between}
.rb-info{left:.7rem;bottom:.7rem;max-width:min(23rem,calc(100% - 1.4rem));max-height:60%;overflow:auto}
.rb-info p{margin:.2rem 0}.rb-info b{font-size:1.05em}.rb-info .rb-x{float:right;border:0;background:none;padding:0 .2rem;margin-left:.6rem}
.rb-link{color:var(--red);background:none!important;border:0!important;padding:0!important;text-decoration:underline}
.rb-ligs{display:flex;flex-wrap:wrap;gap:.35rem;align-items:center;padding:.45rem .75rem;border-top:1px solid var(--line);max-height:5.6rem;overflow:auto}
.rb-ligs>span{color:var(--soft);margin-right:.2rem}
.rb-plot{border-top:1px solid var(--line);padding:.4rem .75rem .5rem;background:var(--paper)}
.rb-cap{display:flex;flex-wrap:wrap;gap:.2rem .9rem;align-items:center;margin-bottom:.25rem}.rb-cap span{color:var(--soft)}.rb-cap select{padding:.1rem .3rem;border:1px solid var(--line);border-radius:4px;background:var(--paper);width:auto}
.rb-plot canvas{display:block;width:100%;height:74px;cursor:crosshair;touch-action:pan-y}
.rb-seq{border-top:1px solid var(--line);padding:.5rem .75rem .6rem}
.rb-tools{display:flex;flex-wrap:wrap;gap:.4rem;align-items:center;min-height:2rem}.rb-tools b{margin-right:.3rem}.rb-tools .rb-say{color:var(--soft);flex:1 1 12rem}.rb-tools input{width:9rem;border:1px solid var(--line);border-radius:5px;padding:.28rem .5rem;background:#fff}
.rb-aas{text-align:center;margin-top:.4rem;padding:.5rem .65rem;background:#fff;border:1px solid var(--line);border-radius:6px;max-height:8.6rem;overflow:auto;position:relative;font:14px/1.75 "SF Mono",Consolas,Menlo,monospace;user-select:none;-webkit-user-select:none;touch-action:pan-y;cursor:pointer;-webkit-tap-highlight-color:transparent}
.rb-aas h4{font:600 12px/1.4 inherit;font-family:inherit;margin:.2rem 0;color:var(--soft)}.rb-aas h4:first-child{margin-top:0}
.rb-ten{display:inline-block;white-space:nowrap;margin:0 .375rem}.rb-ten small{color:var(--soft);font-size:11px;display:inline-block;min-width:1.9rem;text-align:right;margin-right:.35rem}
.rb-aas u{text-decoration:none;display:inline-block;width:1.16em;text-align:center;border-bottom:3px solid transparent;line-height:1.35}
.rb-aas u.h{background:#ffd666}.rb-aas u.s{background:#e0118a;color:#fff}.rb-aas u.s.h{background:#a50a64}.rb-aas u.k{outline:2px solid var(--ink);outline-offset:-1px}.rb-aas em{color:var(--soft);font-style:normal;margin:0 .375rem;font-size:11px}
.rb-empty{position:absolute;inset:0;display:grid;place-content:center;text-align:center;padding:1rem;z-index:2;pointer-events:none}.rb-drop .rb-stage{outline:3px dashed var(--red);outline-offset:-8px}
.rb [hidden]{display:none!important}
.rb-full{position:fixed!important;inset:0;z-index:99999;height:100%!important;min-height:0;overflow:auto;border:0;border-radius:0}
@media(max-width:700px){.rb{height:auto;min-height:0}.rb-stage{flex:none;height:360px}.rb-full .rb-stage{flex:1;height:auto}.rb-name{font-size:12px;max-width:45%}.rb-bar{gap:.4rem;padding:.45rem}.rb-set>span{display:none}.rb-join button{padding:.3rem .42rem}.rb-end{margin-left:0}.rb-key{max-width:10rem;font-size:12px}.rb-plot canvas{height:60px}.rb-aas{max-height:7rem}.rb-tools input{width:7rem}}
`;
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const css = n => '#' + (n >>> 0).toString(16).padStart(6, '0');
/* names worth spelling out; anything else shows its code */
const LIG = { FE: 'Iron', FE2: 'Iron(II)', ZN: 'Zinc', CA: 'Calcium', MG: 'Magnesium', MN: 'Manganese', CU: 'Copper', NI: 'Nickel', NA: 'Sodium', K: 'Potassium', CL: 'Chloride', CO3: 'Carbonate', BCT: 'Bicarbonate', SO4: 'Sulfate', PO4: 'Phosphate', GOL: 'Glycerol', EDO: 'Ethylene glycol', HEM: 'Haem', ATP: 'ATP', ADP: 'ADP', GTP: 'GTP', GDP: 'GDP', NAG: 'GlcNAc', CIT: 'Citrate', FLC: 'Citrate', EDT: 'EDTA', NAD: 'NAD', NAP: 'NADP', FAD: 'FAD', FMN: 'FMN', ACT: 'Acetate', TRS: 'Tris', PEG: 'PEG' };
const DULL = /^(SO4|PO4|GOL|EDO|CL|NA|K|ACT|PEG|PG4|DMS|TRS|IOD|BR|MPD|FMT)$/;
const ligName = r => LIG[r.resn] ? LIG[r.resn] + ' (' + r.resn + ')' : r.resn;
const COLOURS = [['chain', 'Chain'], ['value', ''], ['hydrophobicity', 'Hydrophobicity'], ['ss', 'Helix and sheet'], ['spectrum', 'N to C']];
const ONE = { ALA: 'A', ARG: 'R', ASN: 'N', ASP: 'D', CYS: 'C', GLN: 'Q', GLU: 'E', GLY: 'G', HIS: 'H', ILE: 'I', LEU: 'L', LYS: 'K', MET: 'M', MSE: 'M', PHE: 'F', PRO: 'P', SER: 'S', THR: 'T', TRP: 'W', TYR: 'Y', VAL: 'V', SEC: 'U', PYL: 'O', SEP: 'S', TPO: 'T', PTR: 'Y', DA: 'A', DC: 'C', DG: 'G', DT: 'T', A: 'A', C: 'C', G: 'G', U: 'U' };
const one = r => ONE[r.resn] || 'X';
/* the clipboard API is missing on plain http, which is how a home server is usually opened */
function copy(t) { if (navigator.clipboard && root.isSecureContext) return navigator.clipboard.writeText(t).then(() => true, () => oldCopy(t)); return Promise.resolve(oldCopy(t)); }
function oldCopy(t) { const a = document.createElement('textarea'); a.value = t; a.style.cssText = 'position:fixed;opacity:0'; document.body.append(a); a.select(); let ok = false; try { ok = document.execCommand('copy'); } catch (e) {} a.remove(); return ok; }
function mount(host, opt) {
  if (!document.getElementById('rb-css')) { const s = document.createElement('style'); s.id = 'rb-css'; s.textContent = CSS; document.head.append(s); }
  const el = document.createElement('div'); el.className = 'rb';
  el.innerHTML = `<div class="rb-bar"><div class="rb-set"><span>Colour</span><div class="rb-join" data-r="colour">${COLOURS.map(([k, l]) => `<button data-c="${k}">${l}</button>`).join('')}</div></div>
<div class="rb-set"><span>Show</span><div class="rb-join"><button data-t="ribbon">Ribbon</button><button data-t="side">Side chains</button><button data-t="all">All atoms</button><button data-t="surface">Surface</button><button data-t="ligands">Ligands</button><button data-t="water">Water</button></div><input type="range" data-r="op" min=".2" max="1" step=".05" value="1" aria-label="Surface opacity" style="width:5.5rem" hidden></div>
<div class="rb-set rb-end"><button data-a="fit">Reset view</button><button data-a="spin" aria-pressed="false">Spin</button><button data-a="png">Save picture</button><button data-a="full">Full screen</button></div></div>
<div class="rb-stage"><div class="rb-gl"></div><div class="rb-name" hidden></div><div class="rb-key" hidden></div><div class="rb-info" role="status" hidden></div><div class="rb-empty"></div></div>
<div class="rb-ligs" hidden></div><div class="rb-plot" hidden><div class="rb-cap"></div><canvas aria-label="Value for each residue. Drag to select residues"></canvas></div><div class="rb-seq" hidden><div class="rb-tools"></div><div class="rb-aas" tabindex="0" role="group" aria-label="Sequence. Arrow keys move, Shift extends the selection, Escape clears it"></div></div>`;
  host.append(el);
  const $ = q => el.querySelector(q), all = q => [...el.querySelectorAll(q)], cv = $('canvas'), empty = t => { $('.rb-empty').hidden = !t; $('.rb-empty').textContent = t || ''; };
  let v = null, kind = 'bfactor', colour = 'chain', chosen = !!(opt && opt.colour), name = '', picked = [], card = null, cardBy = null, side = true, hover = -1, cells = [], order = new Map(), anchor = -1, cursor = -1, held = null, finding = '', spinning = false, job = 0, dead = false;
  const show = { ribbon: true, sticks: 'none', surface: false, opacity: 1, ligands: true, water: false };
  try { v = root.Ribbon.create($('.rb-gl'), { background: opt && opt.background || '#efe9dd' }); } catch (e) { empty('This browser can’t show 3D: ' + e.message + '.'); all('button').forEach(b => b.disabled = true); }
  const mode = () => colour === 'value' ? kind : colour, val = r => kind === 'plddt' ? r.b * scale() : r.b, scale = () => v.polymer().every(r => r.b <= 1) ? 100 : 1, vname = () => kind === 'plddt' ? 'pLDDT' : 'B-factor';
  function buttons() {
    $('[data-c=value]').textContent = vname(); all('[data-c]').forEach(b => b.setAttribute('aria-pressed', b.dataset.c === colour)); const on = { ribbon: show.ribbon, side: show.sticks === 'side', all: show.sticks === 'all', surface: show.surface, ligands: show.ligands, water: show.water };
    all('[data-t]').forEach(b => b.setAttribute('aria-pressed', on[b.dataset.t])); $('[data-r=op]').hidden = !show.surface; const res = v ? v.residues() : []; $('[data-t=water]').hidden = !res.some(r => r.kind === 'water'); $('[data-t=ligands]').hidden = !res.some(r => r.kind === 'lig');
  }
  function key() {
    const k = $('.rb-key'), m = mode(), dot = (c, t) => `<div><i style="background:${c}"></i>${esc(t)}</div>`, ramp = (g, a, b) => `<div class="rb-ramp" style="background:linear-gradient(90deg,${g})"></div><div class="rb-ends"><span>${a}</span><span>${b}</span></div>`; let h = '';
    if (m === 'plddt') h = '<b>pLDDT confidence</b>' + dot('#0053d6', 'Over 90, very high') + dot('#65cbf3', '70 to 90, good') + dot('#ffdb13', '50 to 70, low') + dot('#ff7d45', 'Under 50, very low');
    else if (m === 'bfactor') { const [a, b] = v.range(); h = '<b>B-factor (Å²)</b>' + ramp('#2f6db5,#f5f3ee,#c0392b', a.toFixed(0) + ', ordered', b.toFixed(0) + ', mobile'); }
    else if (m === 'hydrophobicity') h = '<b>Hydrophobicity</b>' + ramp('#2b7bb9,#f5f3ee,#d2691e', 'Likes water', 'Avoids water');
    else if (m === 'ss') h = dot('#d2557a', 'Helix') + dot('#e5b93a', 'Sheet') + dot('#9aa7b4', 'Loop');
    else if (m === 'spectrum') h = ramp('hsl(240,84%,50%),hsl(180,84%,50%),hsl(120,84%,50%),hsl(60,84%,50%),hsl(0,84%,50%)', 'N-terminus', 'C-terminus');
    else { const f = v.colours('chain'), seen = new Map(); v.polymer().forEach(r => { if (!seen.has(r.chain)) seen.set(r.chain, r); }); h = [...seen].slice(0, 8).map(([c, r]) => dot(css(f(r)), 'Chain ' + c)).join('') + (seen.size > 8 ? 'and ' + (seen.size - 8) + ' more' : ''); }
    k.innerHTML = h; k.hidden = !h;
  }
  function plot() {
    const P = v.polymer(), w = cv.clientWidth, h = cv.clientHeight, dpr = Math.min(2, root.devicePixelRatio || 1); if (!P.length || !w) return; cv.width = w * dpr; cv.height = h * dpr; const x = cv.getContext('2d'); x.scale(dpr, dpr);
    const H = h - 20, top = kind === 'plddt' ? 100 : Math.max(1, v.range()[1] * 1.25), f = v.colours(kind), bw = w / P.length, y = b => H - Math.min(1, Math.max(0, b / top)) * (H - 2); x.font = '11px sans-serif';
    P.forEach((r, i) => { x.fillStyle = css(f(r)); const t = y(val(r)); x.fillRect(i * bw, t, Math.max(bw + .3, 1), H - t); });
    if (kind === 'plddt') { x.strokeStyle = 'rgba(74,63,53,.28)'; x.lineWidth = 1; for (const b of [50, 70, 90]) { const t = Math.round(y(b)) + .5; x.beginPath(); x.moveTo(0, t); x.lineTo(w, t); x.stroke(); } }
    for (let i = 0; i < P.length;) { let j = i; while (j < P.length && P[j].ss === P[i].ss && P[j].chain === P[i].chain) j++; x.fillStyle = P[i].ss === 'H' ? '#d2557a' : P[i].ss === 'E' ? '#e5b93a' : '#d5cec0'; x.fillRect(i * bw, H + (P[i].ss === 'C' ? 4 : 2), (j - i) * bw, P[i].ss === 'C' ? 1 : 5); i = j; }
    let last = -99; P.forEach((r, i) => { if (i && P[i - 1].chain === r.chain) return; x.fillStyle = '#4a3f35'; if (i) x.fillRect(i * bw - .5, 0, 1, H + 8); if (i * bw - last > 16) { x.fillText(r.chain, i * bw + 2, h - 1); last = i * bw; } });
    const mark = (i, c) => { if (i < 0) return; x.strokeStyle = c; x.lineWidth = Math.max(1.5, Math.min(bw, 4)); x.beginPath(); x.moveTo((i + .5) * bw, 0); x.lineTo((i + .5) * bw, H + 8); x.stroke(); }; mark(hover, 'rgba(74,63,53,.6)'); x.fillStyle = 'rgba(224,17,138,.3)'; const one = Math.max(bw, 1.5); picked.forEach(r => x.fillRect(order.get(r) * bw, 0, one, H + 8));
  }
  function caption() {
    const aa = v.polymer(), b = aa.map(val), mean = b.reduce((a, c) => a + c, 0) / Math.max(1, b.length); $('.rb-cap').innerHTML = `<label>This file’s values are <select aria-label="What the B column holds"><option value="plddt">pLDDT</option><option value="bfactor">B-factors</option></select></label><span>Mean ${mean.toFixed(1)}</span>` + (kind === 'plddt' ? `<span>${Math.round(100 * b.filter(q => q > 70).length / Math.max(1, b.length))}% above 70</span>` : '') + '<span class="rb-at"></span>';
    const s = $('.rb-cap select'); s.value = kind; s.onchange = () => { kind = s.value; paint(); caption(); plot(); info(card, cardBy); bar(); };
  }
  function paint() { tint(); v.color(mode()); buttons(); key(); }
  /* ── the sequence list ── */
  function letters() {
    const P = v.polymer(), many = new Set(P.map(r => r.chain)).size > 1; order = new Map(P.map((r, i) => [r, i])); let h = '', open = false;
    P.forEach((r, i) => { const q = P[i - 1], fresh = !q || q.chain !== r.chain, gap = !fresh && r.resi - q.resi > 1; if (open && (fresh || gap || r.resi % 10 === 1 && r.resi !== q.resi)) { h += '</span>'; open = false; } if (fresh && many) h += '<h4>Chain ' + esc(r.chain) + '</h4>'; if (gap) h += '<em>' + (r.resi - q.resi - 1) + ' missing</em>'; if (!open) { h += '<span class="rb-ten"><small>' + r.resi + '</small>'; open = true; } h += '<u data-i="' + i + '">' + one(r) + '</u>'; });
    $('.rb-aas').innerHTML = h + (open ? '</span>' : ''); cells = all('.rb-aas u'); $('.rb-seq').hidden = !P.length || opt && opt.sequence === false; tint();
  }
  function tint() { if (!cells.length) return; const f = v.colours(mode()), P = v.polymer(); if (cells.length === P.length) cells.forEach((c, i) => { c.style.borderBottomColor = css(f(P[i])); }); }
  function point(i) { if (i === hover) return; if (cells[hover]) cells[hover].classList.remove('h'); hover = i; if (cells[i]) cells[i].classList.add('h'); const r = v.polymer()[i]; v.select(r || null); const at = $('.rb-at'); if (at) at.textContent = r ? r.resn + ' ' + r.resi + ' in chain ' + r.chain + ': ' + val(r).toFixed(1) : ''; plot(); }
  function reveal(i) { const c = cells[i], b = $('.rb-aas'); if (!c) return; const a = c.getBoundingClientRect(), o = b.getBoundingClientRect(); if (a.top < o.top + 4 || a.bottom > o.bottom - 4) b.scrollTop += a.top - o.top - o.height / 2; }
  const runs = l => { const out = []; for (const r of l) { const a = out[out.length - 1]; if (a && a.b.chain === r.chain && order.get(r) === order.get(a.b) + 1) a.b = r; else out.push({ a: r, b: r }); } return out; };
  const spell = l => { const many = new Set(v.polymer().map(r => r.chain)).size > 1; return runs(l).map(q => (many ? q.a.chain + ':' : '') + q.a.resi + (q.a === q.b ? '' : '-' + q.b.resi)); };
  /* every way of selecting ends here, so the list, chart, model and page always agree */
  function choose(list, o) {
    o = o || {}; const was = picked; picked = [...new Set(list)].filter(r => order.has(r)).sort((a, b) => order.get(a) - order.get(b)); const now = new Set(picked); was.forEach(r => { const c = cells[order.get(r)]; if (c && !now.has(r)) c.classList.remove('s'); }); picked.forEach(r => cells[order.get(r)].classList.add('s'));
    v.mark(picked, side && picked.length <= 400); info(picked.length === 1 ? picked[0] : null); bar(); if (o.reveal && picked.length) reveal(order.get(picked[0]));
    if (!o.quiet) { const d = picked.map(r => ({ chain: r.chain, resi: r.resi, ins: r.ins, resn: r.resn, one: one(r), value: val(r) })); el.dispatchEvent(new CustomEvent('rb-select', { bubbles: true, detail: d })); if (opt && opt.onSelect) opt.onSelect(d); }
  }
  function bar(msg) {
    const n = picked.length, t = $('.rb-tools'), sp = n ? spell(picked) : [], b = picked.map(val), text = msg || (n ? sp.slice(0, 6).join(', ') + (sp.length > 6 ? ' and ' + (sp.length - 6) + ' more' : '') + ' (' + n + ' residue' + (n === 1 ? '' : 's') + '), mean ' + vname() + ' ' + (b.reduce((a, c) => a + c, 0) / n).toFixed(1) : 'Drag across letters to highlight them in 3D. Ctrl adds, Shift extends.');
    const typing = document.activeElement && t.contains(document.activeElement) && document.activeElement.tagName === 'INPUT'; if (!t.firstChild) { t.innerHTML = '<b>Sequence</b><span class="rb-say" role="status"></span><button data-s="zoom">Zoom in</button><button data-s="side">Side chains</button><button data-s="copy"></button><button data-s="clear">Clear</button><input type="search" placeholder="Find, e.g. DxxG" aria-label="Find a sequence. x matches anything">'; const f = t.querySelector('input'); f.oninput = () => find(f.value); }
    if (!typing) t.querySelector('input').value = finding; t.querySelector('.rb-say').textContent = text; for (const k of ['zoom', 'side', 'clear']) t.querySelector('[data-s=' + k + ']').hidden = !n; t.querySelector('[data-s=side]').setAttribute('aria-pressed', side); t.querySelector('[data-s=copy]').textContent = n ? 'Copy selected' : 'Copy all';
  }
  function find(q) {
    finding = q; const k = q.toUpperCase().replace(/[^A-Z.*]/g, '').replace(/[X.*]/g, '.'); if (k.length < 2) { choose([]); if (k) bar('Type at least two letters.'); return; } const P = v.polymer(), hit = []; let n = 0;
    for (let a = 0; a < P.length;) { let b = a; while (b < P.length && P[b].chain === P[a].chain) b++; const t = P.slice(a, b).map(one).join(''), re = new RegExp('(?=(' + k + '))', 'g'); let m; while ((m = re.exec(t))) { n++; for (let i = 0; i < k.length; i++) hit.push(P[a + m.index + i]); re.lastIndex = m.index + 1; } a = b; }
    choose(hit, { reveal: true }); if (!n) bar('No match for ' + q + '.'); else bar(n + ' match' + (n === 1 ? '' : 'es') + ': ' + spell(picked).slice(0, 6).join(', ') + (runs(picked).length > 6 ? ' and more' : ''));
  }
  const span = (a, b) => v.polymer().slice(Math.min(a, b), Math.max(a, b) + 1);
  function begin(i, e) { const P = v.polymer(); if (!P[i]) return; finding = ''; const add = e.ctrlKey || e.metaKey, r = P[i]; if (e.shiftKey && anchor >= 0) { held = { base: [] }; choose(span(anchor, i)); } else { anchor = i; if (add && picked.includes(r)) { held = null; choose(picked.filter(q => q !== r)); } else { const lone = !add && picked.length === 1 && picked[0] === r; held = { base: add ? picked.slice() : [], lone }; if (!lone) choose(held.base.concat(r)); } } cursor = i; }
  function extend(i) { if (!held || i < 0 || i === cursor) return; cursor = i; held.lone = false; choose(held.base.concat(span(anchor, i)), { quiet: true }); }
  function finish() { if (!held) return; const h = held; held = null; choose(h.lone ? [] : picked); }
  const letterAt = e => { const u = document.elementFromPoint(e.clientX, e.clientY), c = u && u.closest && u.closest('.rb-aas u'); return c && el.contains(c) ? +c.dataset.i : -1; };
  function info(r, by) {
    card = r || null; cardBy = by || null; const n = $('.rb-info'); if (!r) { n.hidden = true; plot(); return; } const k = root.Ribbon.hydrophobicity[r.resn], S = { H: 'helix', E: 'sheet', C: 'loop' }, lig = r.kind === 'lig', site = v.sites().filter(s => s.metal.res === r);
    n.innerHTML = `<button class="rb-x" aria-label="Close">✕</button><b>${esc(lig ? ligName(r) : r.resn)} ${r.resi}${esc(r.ins)}</b> <span>chain ${esc(r.chain)}${r.kind === 'aa' ? ', ' + S[r.ss] : ''}</span><p>${vname()} ${val(r).toFixed(1)}${lig && r.atoms.length > 1 ? ' on average' : ''}${k != null ? ', hydrophobicity ' + (k > 0 ? '+' : '') + k : ''}</p>` + (site.length ? '<p>Held by ' + site.map(s => esc(s.atom.resn + ' ' + s.atom.res.resi + ' ' + s.atom.atom) + ' at ' + s.d.toFixed(2) + ' Å').join(', ') + '</p>' : '') + (by && (!site.length || r.atoms.length > 1) && by.length ? '<p>Within 4 Å: ' + by.slice(0, 24).map(q => esc(q.resn + ' ' + q.resi)).join(', ') + (by.length > 24 ? ' and ' + (by.length - 24) + ' more' : '') + '</p>' : '') + (by ? '' : '<p><button class="rb-link">Zoom in and show what touches it</button></p>');
    n.hidden = false; n.querySelector('.rb-x').onclick = () => picked.includes(r) ? choose([]) : info(null); const z = n.querySelector('.rb-link'); if (z) z.onclick = () => zoom(r); plot();
  }
  function zoom(r) { if (r.kind === 'lig' && picked.length) choose([]); info(r, v.focus(r)); }
  function ligands() {
    const box = $('.rb-ligs'), size = r => r.atoms.length, l = v.residues().filter(r => r.kind === 'lig').sort((a, b) => DULL.test(a.resn) - DULL.test(b.resn) || v.sites().some(s => s.metal.res === b) - v.sites().some(s => s.metal.res === a) || size(b) - size(a)); box.hidden = !l.length; if (!l.length) return;
    const many = new Set(l.map(r => r.chain)).size > 1; box.innerHTML = '<span>Ligands</span>' + l.slice(0, 40).map((r, i) => `<button data-l="${i}">${esc(ligName(r))} ${many ? esc(r.chain) + ':' : ''}${r.resi}</button>`).join('') + (l.length > 40 ? '<span>and ' + (l.length - 40) + ' more</span>' : ''); box.querySelectorAll('[data-l]').forEach(b => b.onclick = () => { if (!show.ligands) { show.ligands = true; apply(); } zoom(l[+b.dataset.l]); });
  }
  async function apply() { buttons(); const s = $('[data-t=surface]'), wait = show.surface && !v.hasSurface(); if (wait) s.textContent = 'Building'; try { await v.show(Object.assign({}, show)); } catch (e) { show.surface = false; empty(''); buttons(); s.title = 'Couldn’t build the surface: ' + e.message; } s.textContent = 'Surface'; }
  /* load({url} or {text}, format, name, kind) */
  async function load(o) {
    if (!v) return false; const me = ++job; empty('Loading ' + (o.name || 'structure')); if (!v.polymer().length) $('.rb-name').hidden = true;
    try {
      let t = o.text; if (t == null) { const r = await fetch(o.url, { credentials: 'same-origin' }); if (!r.ok) throw new Error('the server answered ' + r.status); t = await r.text(); } if (me !== job || dead) return false;
      const f = o.format || (/\.(cif|mmcif)(\?|$)/i.test(o.name || o.url || '') ? 'cif' : ''), s = v.load(t, f); name = o.name || ''; kind = o.kind || v.kind(); if (!chosen) colour = kind === 'plddt' ? 'value' : 'chain'; else if (opt && opt.colour && !name) colour = opt.colour;
      empty(''); picked = []; card = null; hover = anchor = cursor = -1; held = null; finding = ''; $('.rb-info').hidden = true; const n = $('.rb-name'), ch = new Set(v.polymer().map(r => r.chain)).size; n.innerHTML = `<b>${esc(name || 'Structure')}</b>${s.residues} residues, ${ch} chain${ch === 1 ? '' : 's'}`; n.hidden = false; $('.rb-plot').hidden = !s.residues; letters(); bar(); paint(); apply(); ligands(); caption(); plot(); if (o.onload) o.onload(api); return true;
    } catch (e) { if (me !== job || dead) return false; v.clear(); ['.rb-name', '.rb-key', '.rb-info', '.rb-ligs', '.rb-plot', '.rb-seq'].forEach(q => $(q).hidden = true); empty('Couldn’t open ' + (o.name || 'that structure') + ': ' + e.message + '.'); return false; }
  }
  const ACT = { fit() { v.fit(); info(null); }, spin() { spinning = !spinning; v.spin(spinning); $('[data-a=spin]').setAttribute('aria-pressed', spinning); }, png() { const a = document.createElement('a'); a.href = v.png(); a.download = (name || 'structure').replace(/\.[a-z]+$/i, '').replace(/[^\w.-]+/g, '_') + '.png'; a.click(); },
    full() { const on = el.classList.toggle('rb-full'), b = $('[data-a=full]'); b.textContent = on ? 'Exit full screen' : 'Full screen'; if (on && el.requestFullscreen) el.requestFullscreen().catch(() => {}); else if (!on && document.fullscreenElement === el) document.exitFullscreen(); } };
  const PICK = { zoom() { const by = v.focus(picked); if (picked.length === 1) info(picked[0], by); }, side() { side = !side; v.mark(picked, side); bar(); }, clear() { finding = ''; choose([]); },
    copy() { const l = picked.length ? runs(picked).map(q => span(order.get(q.a), order.get(q.b)).map(one).join('')).join('\n') : [...new Set(v.polymer().map(r => r.chain))].map(c => v.polymer().filter(r => r.chain === c).map(one).join('')).join('\n'); copy(l).then(ok => bar(ok ? 'Copied ' + l.replace(/\n/g, '').length + ' letters.' : 'The browser blocked copying.')); } };
  el.addEventListener('click', e => { const b = e.target.closest('button'); if (!b || !v) return; const { c, t, a, s } = b.dataset; if (s) return PICK[s](); if (a) return ACT[a](); if (!v.residues().length) return; if (c) { colour = c; chosen = true; paint(); } if (t) { if (t === 'side' || t === 'all') show.sticks = show.sticks === t ? 'none' : t; else show[t] = !show[t]; if (t === 'surface' && show.surface && v.closeUp()) ACT.fit(); apply(); } });
  $('[data-r=op]').oninput = e => { show.opacity = +e.target.value; v.show({ opacity: show.opacity }); };
  const fs = () => { if (!document.fullscreenElement && el.classList.contains('rb-full')) { el.classList.remove('rb-full'); $('[data-a=full]').textContent = 'Full screen'; } }, esck = e => { if (e.key === 'Escape' && el.classList.contains('rb-full') && !document.fullscreenElement) fs(); }; document.addEventListener('fullscreenchange', fs); document.addEventListener('keydown', esck);
  const spot = e => { const b = cv.getBoundingClientRect(), P = v.polymer(); return P.length ? Math.max(0, Math.min(P.length - 1, Math.floor((e.clientX - b.left) / b.width * P.length))) : -1; };
  /* the chart and the letters select in the same way */
  const aas = $('.rb-aas'), strip = (node, at) => { node.addEventListener('pointerdown', e => { if (e.button || !v) return; const i = at(e); if (i < 0) return; begin(i, e); try { node.setPointerCapture(e.pointerId); } catch (x) {} if (e.pointerType === 'mouse' && node === cv) e.preventDefault(); }); node.addEventListener('pointermove', e => { if (!v) return; const i = at(e); if (i >= 0 || !held) point(i); if (held) extend(i); }); node.addEventListener('pointerup', finish); node.addEventListener('pointercancel', finish); node.addEventListener('pointerleave', () => { if (v && !held) point(-1); }); };
  strip(cv, spot); strip(aas, letterAt);
  aas.addEventListener('keydown', e => { const P = v ? v.polymer() : []; if (!P.length) return; const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -10, ArrowDown: 10, Home: -P.length, End: P.length }[e.key]; if (e.key === 'Escape' && picked.length) { e.stopPropagation(); return PICK.clear(); } if (step == null) return; e.preventDefault(); const i = Math.max(0, Math.min(P.length - 1, (cursor < 0 ? (step > 0 ? -1 : 0) : cursor) + step)); cursor = i; if (!e.shiftKey || anchor < 0) anchor = i; choose(span(anchor, i)); reveal(i); });
  if (v) { v.onHover(r => point(r && order.has(r) ? order.get(r) : -1)); v.onPick((r, e) => { finding = ''; if (r && order.has(r)) { const add = e.ctrlKey || e.metaKey, i = order.get(r); if (e.shiftKey && anchor >= 0) choose(span(anchor, i)); else { anchor = cursor = i; choose(!add ? [r] : picked.includes(r) ? picked.filter(q => q !== r) : picked.concat(r), { reveal: true }); } } else { choose([]); if (r && r.kind === 'lig') info(r); } }); } const ro = new ResizeObserver(() => { if (v && v.polymer().length) plot(); }); ro.observe(cv);
  const api = { el, viewer: v, load, selection: () => picked.map(r => ({ chain: r.chain, resi: r.resi, resn: r.resn, one: one(r) })),
    /* select('12-18'), select('A:12-18, B:40') or select([{chain, resi}]); an empty value clears */
    select(q, o) { if (!v) return 0; const P = v.polymer(); let l = []; if (typeof q === 'string') q.split(',').forEach(t => { const m = /^\s*(?:([^:\s]+):)?(-?\d+)(?:\s*-\s*(-?\d+))?\s*$/.exec(t); if (m) l = l.concat(P.filter(r => (!m[1] || r.chain === m[1]) && r.resi >= +m[2] && r.resi <= +(m[3] || m[2]))); }); else if (Array.isArray(q)) l = P.filter(r => q.some(x => x.resi === r.resi && (x.chain == null || x.chain === r.chain))); choose(l, { reveal: true }); if (o && o.zoom && l.length) PICK.zoom(); return picked.length; }, png: (w, h) => v && v.png(w, h), dispose() { dead = true; ro.disconnect(); document.removeEventListener('fullscreenchange', fs); document.removeEventListener('keydown', esck); if (v) v.dispose(); el.remove(); } };
  if (v) { buttons(); empty(opt && opt.hint || 'No structure loaded.'); if (opt && (opt.url || opt.text)) load(opt); } return api;
}
root.RibbonUI = { mount };
})(window);
