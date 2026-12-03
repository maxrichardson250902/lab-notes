// Codon Tools — usage viewer, optimisation, CAI scoring, harmonisation.
// Matches the lab-notes design system (tokens in style.css). The signature
// element is the per-codon rarity heat-map strip in the Analyse tab.

var _cod = window._cod || {
  tab: 'analyse',          // analyse | optimise | viewer | organisms
  tables: [],
  avoidPresets: {},
  tableId: 'ecoli_w3110',
  analyse: { seq: '', result: null, busy: false },
  optimise: { seq: '', strategy: 'sampled', sourceId: '', avoid: [], enforce: true,
              gcLo: 30, gcHi: 70, addStop: true, seed: 0, result: null, busy: false },
  batch: { text: '', result: null, busy: false },
  viewer: { table: null, busy: false },
  organisms: { name: '', id: '', text: '', busy: false },
};
window._cod = _cod;

async function renderCodon(el) {
  await _codLoadTables();

  // If arriving from the gBlock Bin's "re-optimise at lower GC" link, preload
  // the handed-off insert and lower the GC ceiling, then land on Optimise.
  if (window._codReoptimiseSeed) {
    var s = window._codReoptimiseSeed;
    window._codReoptimiseSeed = null;
    _cod.tab = 'optimise';
    _cod.batch.text = (s.name || '') + '\t' + s.sequence;
    _cod.batch.result = null;
    if (typeof s.gcHi === 'number') { _cod.optimise.gcHi = s.gcHi; _cod.optimise.enforce = true; }
  }

  var h = '<div style="max-width:1100px;">';
  h += '<h2 style="font-family:var(--serif);font-weight:600;margin:0 0 .3rem;">Codon Tools</h2>';
  h += '<p style="color:var(--muted);font-size:13px;margin:0 0 1.2rem;">Optimise, score, and harmonise coding sequences against a host\x27s codon usage.</p>';

  // table selector (shared across tabs)
  h += '<div style="display:flex;align-items:center;gap:.6rem;margin-bottom:1rem;">';
  h += '<span style="font-size:12px;color:var(--muted);font-family:var(--mono);text-transform:uppercase;letter-spacing:1px;">Host</span>';
  h += '<select onchange="_cod.tableId=this.value;_codRerender();" class="tm-select" style="max-width:280px;">';
  _cod.tables.forEach(function(t) {
    h += '<option value="' + t.id + '"' + (t.id === _cod.tableId ? ' selected' : '') + '>' + esc(t.name) + '</option>';
  });
  h += '</select>';
  var cur = _cod.tables.find(function(t){return t.id===_cod.tableId;});
  if (cur && cur.source) h += '<span style="font-size:11px;color:var(--dim);">' + esc(cur.source) + '</span>';
  h += '</div>';

  // tabs
  var tabs = [['analyse','Analyse / score'],['optimise','Optimise'],['viewer','Usage table'],['organisms','Add organism']];
  h += '<div style="display:flex;border-bottom:1px solid var(--border);margin-bottom:1.1rem;">';
  tabs.forEach(function(t) {
    var on = _cod.tab === t[0];
    h += '<div onclick="_cod.tab=\x27' + t[0] + '\x27;_codRerender();" style="padding:.5rem .9rem;cursor:pointer;font-size:13px;border-bottom:2px solid ' + (on ? 'var(--accent)' : 'transparent') + ';color:' + (on ? 'var(--accent)' : 'var(--muted)') + ';font-weight:' + (on ? '600' : '400') + ';">' + t[1] + '</div>';
  });
  h += '</div>';

  h += '<div id="cod-body">';
  if (_cod.tab === 'analyse') h += _codAnalyseTab();
  else if (_cod.tab === 'optimise') h += _codOptimiseTab();
  else if (_cod.tab === 'viewer') h += _codViewerTab();
  else if (_cod.tab === 'organisms') h += _codOrganismsTab();
  h += '</div></div>';

  el.innerHTML = h;
  if (_cod.tab === 'viewer' && !_cod.viewer.table) _codLoadViewer();
}

function _codRerender() { var el = document.getElementById('content'); if (el) renderCodon(el); }

async function _codLoadTables() {
  try {
    var d = await api('GET', '/api/codon/tables');
    _cod.tables = d.tables || [];
    _cod.avoidPresets = d.avoid_presets || {};
    if (!_cod.tables.find(function(t){return t.id===_cod.tableId;}) && _cod.tables[0]) _cod.tableId = _cod.tables[0].id;
  } catch (e) { _cod.tables = []; }
}

// ── Analyse tab ──────────────────────────────────────────────────────────────
function _codAnalyseTab() {
  var a = _cod.analyse;
  var h = '<div class="card" style="padding:1rem;margin-bottom:1rem;">';
  h += '<div style="font-size:11px;letter-spacing:1px;text-transform:uppercase;color:var(--muted);font-family:var(--mono);margin-bottom:.5rem;">Coding sequence (DNA)</div>';
  h += '<textarea id="cod-an-seq" rows="4" placeholder="Paste a CDS (ATG\u2026). Length should be a multiple of 3." style="width:100%;box-sizing:border-box;padding:.5rem;border:1px solid var(--border2);border-radius:4px;font-family:var(--mono);font-size:12px;">' + esc(a.seq) + '</textarea>';
  h += '<div style="margin-top:.6rem;"><button class="btn primary" onclick="_codAnalyse()">' + (a.busy ? 'Scoring\u2026' : 'Score against host') + '</button></div>';
  h += '</div>';

  if (a.result) {
    var r = a.result;
    h += '<div class="card" style="padding:1rem;">';
    // metric row
    h += '<div style="display:flex;gap:1.5rem;flex-wrap:wrap;margin-bottom:1rem;">';
    h += _codMetric('CAI', r.cai != null ? r.cai.toFixed(3) : '\u2014', _codCaiColor(r.cai));
    h += _codMetric('GC %', r.gc, (r.gc < 30 || r.gc > 70) ? 'var(--red)' : 'var(--accent)');
    h += _codMetric('Codons', r.n_codons, 'var(--text)');
    h += _codMetric('Rare', r.rare_codons + ' (' + (r.n_codons ? Math.round(100*r.rare_codons/r.n_codons) : 0) + '%)', r.rare_codons ? 'var(--amber)' : 'var(--accent)');
    h += '</div>';
    // heat-map strip (signature element)
    h += '<div style="font-size:11px;letter-spacing:1px;text-transform:uppercase;color:var(--muted);font-family:var(--mono);margin-bottom:.4rem;">Per-codon adaptation <span style="text-transform:none;letter-spacing:0;color:var(--dim);">(green = host-preferred, red = rare \u2014 hover for detail)</span></div>';
    h += '<div style="display:flex;flex-wrap:wrap;gap:2px;line-height:1;">';
    r.per_codon.forEach(function(pc) {
      var col = _codWColor(pc.w);
      var title = (pc.i+1) + ': ' + pc.codon + ' (' + pc.aa + ')  w=' + pc.w + '  frac=' + pc.fraction + '  ' + pc.per_thousand + '/1000';
      h += '<span title="' + esc(title) + '" style="width:11px;height:18px;background:' + col + ';border-radius:1px;display:inline-block;"></span>';
    });
    h += '</div>';
    h += '<div style="margin-top:.8rem;font-family:var(--mono);font-size:11px;color:var(--muted);word-break:break-all;">Protein: ' + esc(r.protein) + '</div>';
    h += '</div>';
  }
  return h;
}

// ── Optimise tab (unified single-or-many) ────────────────────────────────────
function _codOptimiseTab() {
  var o = _cod.optimise;
  var b = _cod.batch;
  var h = '<div class="card" style="padding:1rem;margin-bottom:1rem;">';
  h += '<div style="font-size:11px;letter-spacing:1px;text-transform:uppercase;color:var(--muted);font-family:var(--mono);margin-bottom:.4rem;">Sequences to optimise</div>';
  h += '<div style="font-size:12px;color:var(--muted);margin-bottom:.5rem;">One protein or CDS per line. Add a name with <code>name,sequence</code> (or just paste a bare sequence). Output is ready to paste into the gBlock Bin (BsaI avoided by default) and can be saved as parts.</div>';
  h += '<textarea id="cod-input" rows="6" placeholder="MKAILV\u2026                          (single, auto-named)\n01_design_name   MKAILVRRGSGS\u2026     (name then sequence \u2014 space, tab, or comma)\n02_design,ATGAAA\u2026                 (named CDS to re-optimise)" style="width:100%;box-sizing:border-box;padding:.5rem;border:1px solid var(--border2);border-radius:4px;font-family:var(--mono);font-size:12px;">' + esc(b.text || '') + '</textarea>';
  h += '<div style="display:flex;gap:.6rem;align-items:center;margin-top:.5rem;flex-wrap:wrap;">';
  h += '<button class="btn primary" onclick="_codRunOptimise()">' + (b.busy?'Optimising\u2026':'Optimise') + '</button>';
  h += '<label style="font-size:12px;color:var(--muted);cursor:pointer;">or load from Excel/CSV <input type="file" accept=".xlsx,.xls,.csv,.tsv" onchange="_codUploadOptimise(this)" style="font-size:11px;"></label>';
  h += '<span style="font-size:11px;color:var(--dim);">columns matched by header: name, sequence</span>';
  h += '</div>';

  // strategy
  h += '<div style="margin-top:.9rem;border-top:1px solid var(--border);padding-top:.8rem;">';
  h += '<div style="font-size:11px;letter-spacing:1px;text-transform:uppercase;color:var(--muted);font-family:var(--mono);margin-bottom:.3rem;">Strategy</div>';
  [['sampled','Frequency-matched','codons sampled by host usage \u2014 natural, good default'],
   ['max','Highest-frequency','always the top codon \u2014 simple, can be repetitive'],
   ['harmonise','Harmonise','preserve source codon rarity \u2014 needs source organism + input CDS']].forEach(function(s){
    var on = o.strategy === s[0];
    h += '<label style="display:block;font-size:12px;margin-bottom:.25rem;cursor:pointer;color:' + (on?'var(--text)':'var(--muted)') + ';">';
    h += '<input type="radio" name="cod-strat" ' + (on?'checked':'') + ' onchange="_cod.optimise.strategy=\x27' + s[0] + '\x27;_codPreserveInput();_codRerender();"> <b>' + s[1] + '</b> <span style="color:var(--dim);">\u2014 ' + s[2] + '</span></label>';
  });
  if (o.strategy === 'harmonise') {
    h += '<div style="margin-top:.4rem;"><span style="font-size:12px;color:var(--muted);">Source organism: </span>';
    h += '<select class="tm-select" onchange="_cod.optimise.sourceId=this.value;" style="max-width:240px;">';
    h += '<option value="">-- select --</option>';
    _cod.tables.forEach(function(t){ h += '<option value="' + t.id + '"' + (o.sourceId===t.id?' selected':'') + '>' + esc(t.name) + '</option>'; });
    h += '</select></div>';
  }
  h += '</div>';

  // constraints
  h += '<div style="margin-top:.8rem;border-top:1px solid var(--border);padding-top:.8rem;">';
  h += '<label style="font-size:13px;cursor:pointer;"><input type="checkbox" ' + (o.enforce?'checked':'') + ' onchange="_cod.optimise.enforce=this.checked;_codPreserveInput();_codRerender();"> Apply sequence constraints</label>';
  if (o.enforce) {
    h += '<div style="margin-top:.6rem;display:flex;gap:1.2rem;flex-wrap:wrap;align-items:center;">';
    h += '<span style="font-size:12px;color:var(--muted);">Avoid sites:</span>';
    Object.keys(_cod.avoidPresets).forEach(function(name){
      var on = o.avoid.indexOf(name) >= 0;
      h += '<label style="font-size:12px;cursor:pointer;color:' + (on?'var(--accent)':'var(--muted)') + ';"><input type="checkbox" ' + (on?'checked':'') + ' onchange="_codToggleAvoid(\x27' + name + '\x27)"> ' + name + '</label>';
    });
    h += '</div>';
    // GC bounds: use oninput (not onchange) so typing then clicking Optimise applies immediately
    h += '<div style="margin-top:.6rem;display:flex;gap:1rem;align-items:center;font-size:12px;color:var(--muted);">';
    h += 'GC window <input type="number" value="' + o.gcLo + '" oninput="_cod.optimise.gcLo=parseFloat(this.value)" style="width:54px;padding:.2rem;border:1px solid var(--border2);border-radius:3px;"> to <input type="number" value="' + o.gcHi + '" oninput="_cod.optimise.gcHi=parseFloat(this.value)" style="width:54px;padding:.2rem;border:1px solid var(--border2);border-radius:3px;"> % <span style="color:var(--dim);">(soft \u2014 flags but doesn\x27t block)</span>';
    h += '</div>';
  }
  h += '<label style="display:block;margin-top:.6rem;font-size:13px;cursor:pointer;"><input type="checkbox" id="cod-addstop" ' + (o.addStop?'checked':'') + ' onchange="_cod.optimise.addStop=this.checked;_codPreserveInput();"> Append stop codon</label>';
  h += '</div>';
  h += '</div>';

  // ── unified results table ────────────────────────────────────────────────
  if (b.result) {
    var br = b.result;
    h += '<div class="card" style="padding:1rem;">';
    h += '<div style="display:flex;align-items:center;gap:.8rem;margin-bottom:.6rem;font-size:13px;">';
    h += '<span style="color:var(--accent);font-weight:600;">' + br.n_ok + ' OK</span>';
    if (br.n_flagged) h += '<span style="color:var(--red);font-weight:600;">' + br.n_flagged + ' need attention</span>';
    h += '<span style="color:var(--dim);font-family:var(--mono);font-size:11px;margin-left:auto;">' + esc(br.table?br.table.name:'') + ' \u00b7 ' + esc(br.strategy) + ' \u00b7 avoided: ' + (br.avoided||[]).join(', ') + '</span>';
    h += '</div>';
    h += '<div style="overflow-x:auto;"><table style="width:100%;border-collapse:collapse;font-size:12px;">';
    h += '<tr style="text-align:left;color:var(--muted);font-family:var(--mono);font-size:10px;text-transform:uppercase;letter-spacing:1px;"><th style="padding:.3rem;">Name</th><th>CAI</th><th>GC</th><th>bp</th><th>Sequence</th><th></th></tr>';
    br.results.forEach(function(r, i) {
      // OK = green text; blocked = red; soft-warning-only = normal text with amber note
      var blocked = r.blocking;
      var col = blocked ? 'var(--red)' : 'var(--text)';
      var icon = blocked ? '\ud83d\udd34 ' : (r.warnings && r.warnings.length ? '\ud83d\udfe1 ' : '\ud83d\udfe2 ');
      h += '<tr style="border-top:1px solid var(--border);color:' + col + ';">';
      h += '<td style="padding:.3rem;">' + icon + esc(r.name) + '</td>';
      h += '<td>' + (r.cai!=null?r.cai.toFixed(2):'\u2014') + '</td>';
      h += '<td>' + (r.gc!=null?r.gc:'\u2014') + '</td>';
      h += '<td>' + (r.length||'') + '</td>';
      h += '<td style="font-family:var(--mono);font-size:11px;max-width:280px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + esc(r.dna||'') + '</td>';
      h += '<td>' + (r.dna?'<button class="btn" style="padding:2px 7px;font-size:11px;" onclick="_codBatchCopyOne(' + i + ')">copy</button>':'') + '</td>';
      h += '</tr>';
      if (r.warnings && r.warnings.length) {
        var wcol = blocked ? 'var(--red)' : 'var(--amber)';
        h += '<tr style="color:' + wcol + ';"><td></td><td colspan="5" style="font-size:11px;padding-bottom:.3rem;">' + esc(r.warnings.join('; ')) + '</td></tr>';
      }
    });
    h += '</table></div>';
    h += '<div style="margin-top:.8rem;display:flex;gap:.5rem;flex-wrap:wrap;">';
    h += '<button class="btn primary" onclick="_codBatchCopyList()">Copy list for gBlock Bin (TSV)</button>';
    h += '<button class="btn" onclick="_codBatchSaveParts()">Save all as parts</button>';
    h += '<span id="cod-batch-tsv" style="display:none;">' + esc(br.tsv) + '</span>';
    h += '</div>';
    h += '</div>';
  }
  return h;
}

// preserve the textarea contents across re-renders triggered by option toggles
function _codPreserveInput() {
  var ta = document.getElementById('cod-input');
  if (ta) _cod.batch.text = ta.value;
}

// ── Usage table viewer ───────────────────────────────────────────────────────
function _codViewerTab() {
  if (_cod.viewer.busy || !_cod.viewer.table) return '<div style="color:var(--muted);font-size:13px;">Loading usage table\u2026</div>';
  var t = _cod.viewer.table;
  var w = t.weights || {};
  var order = ['F','L','I','M','V','S','P','T','A','Y','*','H','Q','N','K','D','E','C','W','R','G'];
  var aaName = {F:'Phe',L:'Leu',I:'Ile',M:'Met',V:'Val',S:'Ser',P:'Pro',T:'Thr',A:'Ala',Y:'Tyr','*':'Stop',H:'His',Q:'Gln',N:'Asn',K:'Lys',D:'Asp',E:'Glu',C:'Cys',W:'Trp',R:'Arg',G:'Gly'};
  var byAa = {};
  Object.keys(t.codons).forEach(function(c){ var aa=t.codons[c].aa; (byAa[aa]=byAa[aa]||[]).push(c); });
  var h = '<div class="card" style="padding:1rem;">';
  h += '<div style="font-size:13px;color:var(--muted);margin-bottom:.8rem;">' + esc(t.name) + (t.coding_gc?(' \u00b7 coding GC ' + t.coding_gc + '%'):'') + '</div>';
  h += '<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:.7rem;">';
  order.forEach(function(aa){
    var cods = (byAa[aa]||[]).sort(function(a,b){return t.codons[b].fraction-t.codons[a].fraction;});
    h += '<div style="border:1px solid var(--border);border-radius:5px;padding:.5rem .6rem;">';
    h += '<div style="font-family:var(--mono);font-size:11px;color:var(--muted);margin-bottom:.3rem;">' + (aaName[aa]||aa) + ' <span style="color:var(--dim);">' + aa + '</span></div>';
    cods.forEach(function(c){
      var frac = t.codons[c].fraction;
      var col = _codWColor(w[c] != null ? w[c] : frac);
      h += '<div style="display:flex;align-items:center;gap:.4rem;margin-bottom:2px;">';
      h += '<span style="font-family:var(--mono);font-size:12px;width:34px;">' + c + '</span>';
      h += '<div style="flex:1;height:9px;background:var(--surface2);border-radius:2px;overflow:hidden;"><div style="width:' + Math.round(frac*100) + '%;height:100%;background:' + col + ';"></div></div>';
      h += '<span style="font-family:var(--mono);font-size:10px;color:var(--muted);width:30px;text-align:right;">' + Math.round(frac*100) + '%</span>';
      h += '</div>';
    });
    h += '</div>';
  });
  h += '</div></div>';
  return h;
}

// ── Add organism ─────────────────────────────────────────────────────────────
function _codOrganismsTab() {
  var o = _cod.organisms;
  var h = '<div class="card" style="padding:1rem;margin-bottom:1rem;">';
  h += '<div style="font-size:13px;color:var(--muted);margin-bottom:.8rem;">Add a host by pasting a Kazusa / CUTG codon usage table. Both the <code>UUU 19.7( 101)</code> and <code>UUU F 0.57 22.2 ( 30462)</code> layouts work.</div>';
  h += '<div style="display:flex;gap:.6rem;margin-bottom:.6rem;">';
  h += '<input id="cod-org-name" placeholder="Display name (e.g. S. cerevisiae)" value="' + esc(o.name) + '" style="flex:1;padding:.4rem;border:1px solid var(--border2);border-radius:4px;font-size:13px;">';
  h += '<input id="cod-org-id" placeholder="short_id" value="' + esc(o.id) + '" style="width:160px;padding:.4rem;border:1px solid var(--border2);border-radius:4px;font-size:13px;font-family:var(--mono);">';
  h += '</div>';
  h += '<textarea id="cod-org-text" rows="8" placeholder="Paste the codon usage block here\u2026" style="width:100%;box-sizing:border-box;padding:.5rem;border:1px solid var(--border2);border-radius:4px;font-family:var(--mono);font-size:11px;">' + esc(o.text) + '</textarea>';
  h += '<div style="margin-top:.6rem;"><button class="btn primary" onclick="_codAddOrganism()">' + (o.busy?'Adding\u2026':'Add organism') + '</button> <span style="font-size:11px;color:var(--dim);margin-left:.6rem;">Source: kazusa.or.jp/codon</span></div>';
  h += '</div>';

  // existing tables, deletable
  h += '<div class="card" style="padding:1rem;"><div style="font-size:11px;letter-spacing:1px;text-transform:uppercase;color:var(--muted);font-family:var(--mono);margin-bottom:.5rem;">Installed hosts</div>';
  _cod.tables.forEach(function(t){
    h += '<div style="display:flex;align-items:center;gap:.5rem;padding:.3rem 0;border-bottom:1px solid var(--border);">';
    h += '<span style="font-size:13px;flex:1;">' + esc(t.name) + ' <span style="color:var(--dim);font-family:var(--mono);font-size:11px;">' + esc(t.id) + '</span></span>';
    if (t.id !== 'ecoli_w3110') h += '<button class="btn" onclick="_codDeleteOrg(\x27' + t.id + '\x27)" style="color:var(--red);border-color:#e6c4c4;">Remove</button>';
    else h += '<span style="font-size:11px;color:var(--dim);">built-in</span>';
    h += '</div>';
  });
  h += '</div>';
  return h;
}

// ── helpers ──────────────────────────────────────────────────────────────────
function _codMetric(label, val, col) {
  return '<div><div style="font-size:11px;letter-spacing:1px;text-transform:uppercase;color:var(--muted);font-family:var(--mono);">' + label + '</div><div style="font-size:22px;font-family:var(--serif);font-weight:600;color:' + (col||'var(--text)') + ';">' + val + '</div></div>';
}
function _codCaiColor(cai) { if (cai==null) return 'var(--text)'; if (cai>=0.8) return 'var(--accent)'; if (cai>=0.6) return 'var(--amber)'; return 'var(--red)'; }
function _codWColor(w) {
  // green (high) -> amber -> red (low). w in 0..1
  if (w == null) return 'var(--surface2)';
  if (w >= 0.7) return '#3d6b4f';
  if (w >= 0.4) return '#7a9a5f';
  if (w >= 0.2) return '#a0622a';
  return '#b84040';
}
function _codToggleAvoid(name) {
  var i = _cod.optimise.avoid.indexOf(name);
  if (i>=0) _cod.optimise.avoid.splice(i,1); else _cod.optimise.avoid.push(name);
}
function _codCopy(spanId) {
  var s = document.getElementById(spanId); if (!s) return;
  navigator.clipboard.writeText(s.textContent).then(function(){ toast('Copied'); });
}

async function _codAnalyse() {
  var seq = document.getElementById('cod-an-seq').value;
  _cod.analyse.seq = seq; _cod.analyse.busy = true; _codRerender();
  try {
    _cod.analyse.result = await api('POST', '/api/codon/analyse', { sequence: seq, table_id: _cod.tableId });
  } catch (e) { toast('Analyse failed: ' + (e.message||e), true); }
  _cod.analyse.busy = false; _codRerender();
}

async function _codLoadViewer() {
  _cod.viewer.busy = true;
  try { _cod.viewer.table = await api('GET', '/api/codon/tables/' + _cod.tableId); }
  catch (e) { toast('Could not load table', true); }
  _cod.viewer.busy = false; _codRerender();
}

async function _codAddOrganism() {
  var o = _cod.organisms;
  o.name = document.getElementById('cod-org-name').value;
  o.id = document.getElementById('cod-org-id').value;
  o.text = document.getElementById('cod-org-text').value;
  if (!o.name || !o.id || !o.text.trim()) { toast('Name, id, and a pasted table are all required', true); return; }
  o.busy = true; _codRerender();
  try {
    var d = await api('POST', '/api/codon/add-table', { name: o.name, table_id: o.id, text: o.text });
    toast('Added ' + d.name + ' (' + d.n_codons + ' codons)');
    o.name=''; o.id=''; o.text='';
    await _codLoadTables();
  } catch (e) { toast('Add failed: ' + (e.message||e), true); }
  o.busy = false; _codRerender();
}

async function _codDeleteOrg(id) {
  if (!confirm('Remove host ' + id + '?')) return;
  try { await api('DELETE', '/api/codon/tables/' + id); toast('Removed'); await _codLoadTables(); _codRerender(); }
  catch (e) { toast('Remove failed: ' + (e.message||e), true); }
}

function _codBatchOptions() {
  var o = _cod.optimise;
  // The stop checkbox is the source of truth: read it from the DOM here so the
  // payload can never use a stale/default addStop value. Fall back to state only
  // if the element isn't present.
  var cb = document.getElementById('cod-addstop');
  var addStop = cb ? cb.checked : o.addStop;
  o.addStop = addStop;
  return {
    table_id: _cod.tableId, strategy: o.strategy,
    source_table_id: o.sourceId || null,
    avoid_sites: o.enforce ? (o.avoid.length ? o.avoid : ['BsaI']) : [],
    enforce_constraints: o.enforce, gc_lo: o.gcLo, gc_hi: o.gcHi,
    add_stop: addStop, seed: o.seed,
  };
}
async function _codRunOptimise() {
  var b = _cod.batch;
  // Read the checkbox's live DOM state at click time — the _cod.optimise.addStop
  // variable can drift from the DOM across re-renders, so the DOM is the source
  // of truth for what the user actually has selected.
  var cb = document.getElementById('cod-addstop');
  if (cb) _cod.optimise.addStop = cb.checked;
  b.text = document.getElementById('cod-input').value;
  if (!b.text.trim()) { toast('Paste at least one sequence first', true); return; }
  if (_cod.optimise.strategy === 'harmonise' && !_cod.optimise.sourceId) { toast('Pick a source organism for harmonise', true); return; }
  b.busy = true; _codRerender();
  try {
    var parsed = await api('POST', '/api/codon/parse-paste', { text: b.text, delimiter: ',', has_header: false });
    b.result = await api('POST', '/api/codon/optimise-batch', Object.assign({ items: parsed.items }, _codBatchOptions()));
  } catch (e) { toast('Optimise failed: ' + (e.message||e), true); }
  b.busy = false; _codRerender();
}
function _codUploadOptimise(input) {
  if (!input.files || !input.files[0]) return;
  var fname = input.files[0].name;
  var fd = new FormData(); fd.append('file', input.files[0]);
  toast('Loading ' + fname + '\u2026');
  fetch('/api/codon/parse-upload', { method: 'POST', body: fd })
    .then(function(r){ if (!r.ok) return r.text().then(function(t){ throw new Error(t); }); return r.json(); })
    .then(function(d){
      if (!d.ok) { toast(d.reason || 'Could not parse', true); return; }
      if (!d.items || !d.items.length) { toast('No sequences found in file', true); return; }
      // Load into the input area as name<TAB>sequence lines — do NOT optimise yet.
      // The user sets strategy/constraints/stop, then clicks Optimise (same as paste).
      var lines = d.items.map(function(it){ return (it.name || '') + '\t' + it.sequence; });
      _cod.batch.text = lines.join('\n');
      var ta = document.getElementById('cod-input');
      if (ta) ta.value = _cod.batch.text;
      toast('Loaded ' + d.items.length + ' sequence' + (d.items.length===1?'':'s') + ' \u2014 set your options, then Optimise');
    })
    .catch(function(e){ toast('Upload failed: ' + (e.message||e), true); })
    .finally(function(){ input.value=''; });
}
function _codBatchCopyOne(i) {
  var r = _cod.batch.result.results[i]; if (!r || !r.dna) return;
  navigator.clipboard.writeText(r.dna).then(function(){ toast('Copied ' + r.name); });
}
function _codBatchCopyList() { _codCopy('cod-batch-tsv'); }
async function _codBatchSaveParts() {
  var br = _cod.batch.result; if (!br) return;
  var oks = br.results.filter(function(r){ return r.dna; });
  if (!confirm('Save ' + oks.length + ' optimised sequences as parts?')) return;
  var done = 0, fail = 0;
  for (var i = 0; i < oks.length; i++) {
    var r = oks[i];
    try {
      await api('POST', '/api/parts', {
        name: r.name, sequence: r.dna,
        description: 'Codon-optimised (' + br.strategy + ', ' + (br.table?br.table.name:'') + ', CAI ' + (r.cai!=null?r.cai.toFixed(3):'?') + ')',
        notes: 'Optimised for ' + (br.table?br.table.name:'host') + '; avoided ' + (br.avoided||[]).join(', '),
        part_type: 'optimised_cds',
      });
      done++;
    } catch (e) { fail++; }
  }
  toast('Saved ' + done + ' parts' + (fail?(', ' + fail + ' failed'):''));
}

registerView('codon', renderCodon);
// Nav item is registered statically in the DNA section of index.dev.html.

window.renderCodon = renderCodon;
window._codRerender = _codRerender;
window._codAnalyse = _codAnalyse;
window._codToggleAvoid = _codToggleAvoid;
window._codCopy = _codCopy;
window._codPreserveInput = _codPreserveInput;
window._codAddOrganism = _codAddOrganism;
window._codDeleteOrg = _codDeleteOrg;
window._codRunOptimise = _codRunOptimise;
window._codUploadOptimise = _codUploadOptimise;
window._codBatchCopyOne = _codBatchCopyOne;
window._codBatchCopyList = _codBatchCopyList;
window._codBatchSaveParts = _codBatchSaveParts;
