// Protein feature — proteins linked to DNA components, translation from
// the first start codon, structure files, and protein calculators.
// Boltz submission itself lives in features/boltz (api /api/boltz/*);
// this page only sends it a sequence / protein id and lists its jobs.

var _pr = { proteins: [], structures: [], calculations: [], boltzJobs: [],
            selectedId: null, detail: null, editingId: null, runner: null };

async function renderProtein(el) {
  await _prLoadAll();
  var html = '<div class="pr-page">';
  html += '<h2 style="margin:0 0 1.2rem;font-weight:600">Protein</h2>';

  // ── add / edit ──
  html += '<div class="card" style="padding:1rem;margin-bottom:1rem">';
  html += '<div class="pr-hdr">' + (_pr.editingId ? 'EDIT PROTEIN' : 'NEW PROTEIN') + '</div>';
  html += '<input id="pr-name" class="dna-input" placeholder="Name" style="width:100%;margin-bottom:.5rem">';
  html += '<input id="pr-desc" class="dna-input" placeholder="Description" style="width:100%;margin-bottom:.5rem">';
  html += '<div style="display:flex;gap:.6rem;flex-wrap:wrap;align-items:end">';
  html += '<div><label class="pr-label">DNA kind</label><select id="pr-kind" class="pr-select">';
  ['part', 'gblock', 'plasmid', 'kitpart'].forEach(function(k) {
    html += '<option value="' + k + '">' + k + '</option>';
  });
  html += '</select></div>';
  html += '<div style="flex:1;min-width:12rem"><label class="pr-label">Search DNA components</label>';
  html += '<input id="pr-dna-search" class="dna-input" placeholder="Type to search…" oninput="_prDnaSearch()" style="width:100%"></div>';
  html += '<div><label class="pr-label">Coding start (1-based)</label>';
  html += '<input id="pr-cstart" class="dna-input" type="number" min="1" style="width:7rem"></div>';
  html += '<div><label class="pr-label">Coding end</label>';
  html += '<input id="pr-cend" class="dna-input" type="number" min="1" style="width:7rem"></div>';
  html += '</div>';
  html += '<div id="pr-dna-results" style="margin-top:.5rem"></div>';
  html += '<div id="pr-dna-chosen" class="muted" style="margin-top:.3rem"></div>';
  html += '<div style="display:flex;gap:.6rem;margin-top:.8rem;flex-wrap:wrap">';
  html += '<button class="btn primary" onclick="_prSave()">' + (_pr.editingId ? 'Save changes' : 'Add protein') + '</button>';
  if (_pr.editingId) html += '<button class="btn" onclick="_prCancelEdit()">Cancel</button>';
  html += '<span class="muted" style="font-size:.8rem">Leave coding start/end blank to use a CDS feature, or the first start codon in the sequence.</span>';
  html += '</div></div>';

  // ── list ──
  html += '<div class="card" style="padding:1rem;margin-bottom:1rem">';
  html += '<div class="pr-hdr">PROTEINS</div>' + _prRenderTable() + '</div>';

  // ── detail ──
  html += '<div id="pr-detail"></div>';

  // ── structure files ──
  html += '<div class="card" style="padding:1rem;margin-bottom:1rem">';
  html += '<div class="pr-hdr">STRUCTURE FILES</div>';
  html += '<div style="display:flex;gap:.6rem;flex-wrap:wrap;align-items:end">';
  html += '<div><label class="pr-label">Link to protein</label><select id="pr-struct-protein" class="pr-select">';
  html += '<option value="">Unlinked</option>';
  _pr.proteins.forEach(function(p) {
    html += '<option value="' + p.id + '"' + (p.id === _pr.selectedId ? ' selected' : '') + '>' + esc(p.name) + '</option>';
  });
  html += '</select></div>';
  html += '<div><label class="pr-label">File (.pdb, .cif, .mmcif, .fasta)</label>';
  html += '<input id="pr-struct-file" type="file" accept=".pdb,.cif,.mmcif,.fasta,.fa"></div>';
  html += '<div><label class="pr-label">Source</label><input id="pr-struct-source" class="dna-input" placeholder="e.g. Boltz job 3" style="width:10rem"></div>';
  html += '<button class="btn" onclick="_prUploadStructure()">Upload</button></div>';
  html += '<div style="margin-top:.8rem">' + _prRenderStructures() + '</div>';
  html += '</div>';

  // ── calculators ──
  html += '<div class="card" style="padding:1rem;margin-bottom:1rem">';
  html += '<div class="pr-hdr">PROTEIN CALCULATORS</div>';
  html += '<div style="display:flex;gap:.6rem;flex-wrap:wrap;align-items:end">';
  html += '<div><label class="pr-label">Input</label><select id="pr-calc-kind" class="pr-select">';
  html += '<option value="">Auto-detect</option><option value="protein">Protein sequence</option><option value="dna">DNA (translate from first start codon)</option>';
  html += '</select></div>';
  html += '<button class="btn primary" onclick="_prCalculate()">Calculate MW, pI &amp; more</button></div>';
  html += '<textarea id="pr-calc-seq" class="dna-input" rows="4" placeholder="Paste a protein sequence (e.g. MKTA…) or a DNA sequence" style="width:100%;margin-top:.5rem"></textarea>';
  html += '<div id="pr-calc-result" style="margin-top:.8rem"></div>';
  html += '<div class="pr-hdr">RECENT CALCULATIONS</div>' + _prRenderHistory();
  html += '</div>';

  // ── Boltz jobs (owned by the boltz feature) ──
  html += '<div class="card" style="padding:1rem">';
  html += '<div class="pr-hdr">BOLTZ JOBS</div>';
  html += '<div class="muted" style="font-size:.82rem;margin-bottom:.6rem">' +
    (_pr.runner && _pr.runner.configured
      ? 'Runner configured — new jobs dispatch to the 3090 automatically. Finished jobs list their results below.'
      : 'Jobs queue locally as <em>pending</em> — no Boltz runner is configured yet, so download the YAML to run one. You can also submit from a highlighted region in the Cloning tab.') +
    '</div>';
  html += _prRenderJobs() + '</div>';
  html += '</div>';
  el.innerHTML = html + _prStyles();
  if (_pr.selectedId) _prShowDetail(_pr.selectedId);
}

async function _prLoadAll() {
  try { _pr.proteins = (await api('GET', '/api/protein/proteins')).items || []; } catch (e) { _pr.proteins = []; }
  try { _pr.structures = (await api('GET', '/api/protein/structures')).items || []; } catch (e) { _pr.structures = []; }
  try { _pr.calculations = (await api('GET', '/api/protein/calculations')).items || []; } catch (e) { _pr.calculations = []; }
  try { _pr.boltzJobs = (await api('GET', '/api/boltz/jobs')).items || []; } catch (e) { _pr.boltzJobs = []; }
  try { _pr.runner = await api('GET', '/api/boltz/runner'); } catch (e) { _pr.runner = null; }
}

function _prRenderTable() {
  if (!_pr.proteins.length) return '<div class="muted">No proteins yet — add one above and link it to a DNA component.</div>';
  var html = '<div class="pr-table-wrap"><table class="dna-table"><thead><tr><th>Name</th><th>DNA component</th><th>Structures</th><th></th></tr></thead><tbody>';
  _pr.proteins.forEach(function(p) {
    html += '<tr><td class="dna-cell-name"><a href="#" onclick="_prSelect(' + p.id + ');return false;">' + esc(p.name) + '</a></td>';
    html += '<td>' + (p.dna_kind ? esc(p.dna_kind) + ' #' + esc(String(p.dna_id)) : '<span class="muted">—</span>') + '</td>';
    html += '<td>' + (p.structure_count || 0) + '</td>';
    html += '<td><button class="btn" style="padding:.2rem .5rem" onclick="_prEdit(' + p.id + ')">Edit</button> ';
    html += '<span class="dna-del" onclick="_prDelete(' + p.id + ')" title="Delete">×</span></td></tr>';
  });
  return html + '</tbody></table></div>';
}

function _prDnaSearch() {
  var q = (document.getElementById('pr-dna-search') || {}).value || '';
  var kind = (document.getElementById('pr-kind') || {}).value || '';
  var el = document.getElementById('pr-dna-results');
  if (!el) return;
  api('GET', '/api/protein/dna-options?kind=' + encodeURIComponent(kind) + '&q=' + encodeURIComponent(q)).then(function(d) {
    var items = d.items || [];
    if (!items.length) { el.innerHTML = '<div class="muted" style="font-size:.85rem">No matches.</div>'; return; }
    var html = '<div class="pr-table-wrap"><table class="dna-table"><tbody>';
    items.forEach(function(it) {
      html += '<tr><td class="dna-cell-name">' + esc(it.name) + '</td><td>' + esc(it.kind) + ' #' + it.id + '</td>';
      html += '<td>' + (it.has_sequence ? 'sequence' : '') + (it.has_sequence && it.has_gb ? ' + ' : '') + (it.has_gb ? 'gb file' : '') + (it.has_sequence || it.has_gb ? '' : '<span class="muted">no sequence</span>') + '</td>';
      html += '<td><button class="btn" style="padding:.2rem .5rem" onclick="_prPickDna(\'' + it.kind + '\',' + it.id + ',\'' + esc(it.name).replace(/'/g, '&#39;') + '\')">Use</button></td></tr>';
    });
    el.innerHTML = html + '</tbody></table></div>';
  }).catch(function() { el.innerHTML = '<div class="muted">Could not load DNA components.</div>'; });
}

var _prPicked = null;
function _prPickDna(kind, id, name) {
  _prPicked = { dna_kind: kind, dna_id: id };
  var el = document.getElementById('pr-dna-chosen');
  if (el) el.textContent = 'Linked: ' + kind + ' #' + id + ' — ' + name;
}

async function _prSave() {
  var body = {
    name: (document.getElementById('pr-name') || {}).value || '',
    description: (document.getElementById('pr-desc') || {}).value || '',
    project: '', notes: ''
  };
  var cs = parseInt((document.getElementById('pr-cstart') || {}).value, 10);
  var ce = parseInt((document.getElementById('pr-cend') || {}).value, 10);
  if (!isNaN(cs)) body.coding_start = cs;
  if (!isNaN(ce)) body.coding_end = ce;
  if (_prPicked) { body.dna_kind = _prPicked.dna_kind; body.dna_id = _prPicked.dna_id; }
  try {
    if (_pr.editingId) {
      await api('PUT', '/api/protein/proteins/' + _pr.editingId, body);
    } else {
      var created = await api('POST', '/api/protein/proteins', body);
      _pr.selectedId = created.id;
    }
    _pr.editingId = null; _prPicked = null;
    await _prLoadAll(); renderProtein(document.getElementById('content'));
  } catch (e) { toast('Error: ' + (e.message || 'Save failed')); }
}

function _prEdit(id) {
  var p = null;
  _pr.proteins.forEach(function(x) { if (x.id === id) p = x; });
  if (!p) return;
  _pr.editingId = id;
  _prPicked = p.dna_kind ? { dna_kind: p.dna_kind, dna_id: p.dna_id } : null;
  renderProtein(document.getElementById('content')).then(function() {
    document.getElementById('pr-name').value = p.name || '';
    document.getElementById('pr-desc').value = p.description || '';
    if (p.dna_kind) document.getElementById('pr-kind').value = p.dna_kind;
    if (p.coding_start) document.getElementById('pr-cstart').value = p.coding_start;
    if (p.coding_end) document.getElementById('pr-cend').value = p.coding_end;
    var el = document.getElementById('pr-dna-chosen');
    if (el && _prPicked) el.textContent = 'Linked: ' + _prPicked.dna_kind + ' #' + _prPicked.dna_id;
  });
}

function _prCancelEdit() { _pr.editingId = null; _prPicked = null; renderProtein(document.getElementById('content')); }

async function _prDelete(id) {
  if (!confirm('Delete this protein? Structure files are kept.')) return;
  try { await api('DELETE', '/api/protein/proteins/' + id); if (_pr.selectedId === id) _pr.selectedId = null; await _prLoadAll(); renderProtein(document.getElementById('content')); }
  catch (e) { toast('Error: ' + e.message); }
}

async function _prSelect(id) { _pr.selectedId = id; await _prShowDetail(id); }

async function _prShowDetail(id) {
  var el = document.getElementById('pr-detail');
  if (!el) return;
  try {
    _pr.detail = await api('GET', '/api/protein/proteins/' + id);
  } catch (e) { el.innerHTML = '<div class="card" style="padding:1rem">Could not load protein.</div>'; return; }
  var d = _pr.detail, html = '<div class="card" style="padding:1rem;margin-bottom:1rem">';
  html += '<div class="pr-hdr">' + esc(d.name.toUpperCase()) + '</div>';
  if (d.description) html += '<div style="margin-bottom:.5rem">' + esc(d.description) + '</div>';
  if (d.dna) {
    html += '<div style="font-size:.9rem;margin-bottom:.5rem">DNA: <strong>' + esc(d.dna.name || 'unknown') + '</strong> (' + esc(d.dna.kind) + ' #' + d.dna.id + ', source: ' + esc(d.dna.source) + ') ';
    html += '<button class="btn" style="padding:.2rem .5rem" onclick="setView(\'import_data\')">Open DNA manager</button></div>';
  } else {
    html += '<div class="muted" style="margin-bottom:.5rem">No DNA component linked.</div>';
  }
  if (d.translation) {
    if (d.translation.ok) {
      html += '<div style="font-size:.9rem">Start codon <strong>' + esc(d.translation.start_codon) + '</strong> at position ' + d.translation.start_pos + ' (frame ' + d.translation.frame + ')' + (d.translation.stop_pos ? ', stop at ' + d.translation.stop_pos : '') + '</div>';
      if (d.translation.source) html += '<div class="muted" style="font-size:.8rem">' + esc(d.translation.source) + '</div>';
      html += '<pre class="pr-seq">' + esc(d.translation.protein) + '</pre>';
      if (d.stats) html += _prRenderStats(d.stats);
      html += '<button class="btn primary" onclick="_prSubmitBoltz()">Submit this protein to Boltz</button>';
    } else {
      html += '<div class="muted">Translation failed: ' + esc((d.translation.warnings || []).join(' ')) + '</div>';
    }
  }
  html += '</div>';
  el.innerHTML = html;
}

function _prRenderStats(s) {
  var html = '<div class="pr-stats">';
  html += '<div><span class="pr-stat-k">Length</span><span class="pr-stat-v">' + s.length + ' aa</span></div>';
  if (s.mw_da != null) html += '<div><span class="pr-stat-k">Mass</span><span class="pr-stat-v">' + s.mw_da + ' Da (' + s.kda + ' kDa)</span></div>';
  if (s.pi != null) html += '<div><span class="pr-stat-k">pI</span><span class="pr-stat-v">' + s.pi + '</span></div>';
  html += '<div><span class="pr-stat-k">Aromaticity</span><span class="pr-stat-v">' + s.aromaticity_percent + '%</span></div>';
  html += '<div><span class="pr-stat-k">Extinction coeff.</span><span class="pr-stat-v">' + s.extinction_coefficient + '</span></div>';
  html += '<div><span class="pr-stat-k">Charged</span><span class="pr-stat-v">+' + s.charged_positive + ' / −' + s.charged_negative + '</span></div>';
  html += '</div>';
  if (s.warnings && s.warnings.length) html += '<div class="muted" style="font-size:.8rem">' + esc(s.warnings.join(' ')) + '</div>';
  if (s.pka_set) html += '<div class="muted" style="font-size:.75rem">pI pKa set: ' + esc(s.pka_set) + '</div>';
  return html;
}

async function _prSubmitBoltz() {
  if (!_pr.detail || !_pr.detail.translation || !_pr.detail.translation.ok) { toast('Nothing to submit — no translation.'); return; }
  try {
    var job = await api('POST', '/api/boltz/submit', {
      protein_id: _pr.detail.id, protein_sequence: _pr.detail.translation.protein,
      source: 'protein', source_ref: _pr.detail.name,
      parameters: { recycle: 3, diffusion_samples: 1, seed: 42, use_msa: true }
    });
    toast(job.dispatched
      ? 'Boltz job #' + job.id + ' dispatched to runner'
      : 'Boltz job #' + job.id + ' queued (pending) — ' + (job.note || ''));
    _pr.boltzJobs = (await api('GET', '/api/boltz/jobs')).items || [];
    renderProtein(document.getElementById('content'));
  } catch (e) { toast('Error: ' + (e.message || 'Submit failed')); }
}

function _prRenderStructures() {
  if (!_pr.structures.length) return '<div class="muted">No structure files yet.</div>';
  var names = {};
  _pr.proteins.forEach(function(p) { names[p.id] = p.name; });
  var html = '<div class="pr-table-wrap"><table class="dna-table"><thead><tr><th>Name</th><th>Protein</th><th>Kind</th><th>Source</th><th>Size</th><th></th></tr></thead><tbody>';
  _pr.structures.forEach(function(s) {
    html += '<tr><td class="dna-cell-name">' + esc(s.name) + '</td><td>' + (names[s.protein_id] ? esc(names[s.protein_id]) : '<span class="muted">—</span>') + '</td>';
    html += '<td>' + esc(s.file_kind) + '</td><td>' + esc(s.source || '—') + '</td><td>' + (s.size || 0) + ' B</td>';
    html += '<td><a href="/api/protein/structures/' + s.id + '/download">Download</a> ';
    html += '<span class="dna-del" onclick="_prDeleteStructure(' + s.id + ')" title="Delete">×</span></td></tr>';
  });
  return html + '</tbody></table></div>';
}

async function _prUploadStructure() {
  var fileEl = document.getElementById('pr-struct-file');
  if (!fileEl || !fileEl.files || !fileEl.files[0]) { toast('Choose a file first.'); return; }
  var fd = new FormData();
  var pid = (document.getElementById('pr-struct-protein') || {}).value;
  if (pid) fd.append('protein_id', pid);
  fd.append('source', (document.getElementById('pr-struct-source') || {}).value || '');
  fd.append('file', fileEl.files[0]);
  try {
    var r = await fetch('/api/protein/structures', { method: 'POST', body: fd });
    if (!r.ok) throw new Error(await r.text());
    toast('Structure uploaded.');
    await _prLoadAll(); renderProtein(document.getElementById('content'));
  } catch (e) { toast('Error: ' + (e.message || 'Upload failed')); }
}

async function _prDeleteStructure(id) {
  if (!confirm('Delete this structure file?')) return;
  try { await api('DELETE', '/api/protein/structures/' + id); await _prLoadAll(); renderProtein(document.getElementById('content')); }
  catch (e) { toast('Error: ' + e.message); }
}

async function _prCalculate() {
  var seq = (document.getElementById('pr-calc-seq') || {}).value || '';
  var kind = (document.getElementById('pr-calc-kind') || {}).value || null;
  if (!seq.trim()) { toast('Paste a sequence first.'); return; }
  try {
    var data = await api('POST', '/api/protein/calculate', { sequence: seq, kind: kind || null });
    var html = '<div style="font-size:.9rem;margin-bottom:.4rem">Input: ' + esc(data.input_kind) + ' (' + data.input_length + ' chars)' + (data.translation ? ' → translated from ' + esc(data.translation.start_codon) + ' at ' + data.translation.start_pos : '') + '</div>';
    html += '<pre class="pr-seq">' + esc(data.protein) + '</pre>' + _prRenderStats(data.stats);
    document.getElementById('pr-calc-result').innerHTML = html;
    _pr.calculations = (await api('GET', '/api/protein/calculations')).items || [];
    var h = document.querySelector('.pr-page'); if (h) { /* history re-renders on next view load */ }
  } catch (e) { toast('Error: ' + (e.message || 'Calculation failed')); }
}

function _prRenderHistory() {
  if (!_pr.calculations.length) return '<div class="muted">No calculations yet.</div>';
  var html = '<div class="pr-table-wrap"><table class="dna-table"><thead><tr><th>Input</th><th>Length</th><th>Mass</th><th>pI</th><th>Date</th><th></th></tr></thead><tbody>';
  _pr.calculations.forEach(function(c) {
    html += '<tr><td>' + esc(c.input_kind) + '</td><td>' + c.protein_length + ' aa</td>';
    html += '<td>' + (c.kda != null ? c.kda + ' kDa' : '—') + '</td><td>' + (c.pi != null ? c.pi : '—') + '</td>';
    html += '<td class="muted">' + esc((c.created || '').slice(0, 10)) + '</td>';
    html += '<td><span class="dna-del" onclick="_prDeleteCalc(' + c.id + ')" title="Delete">×</span></td></tr>';
  });
  return html + '</tbody></table></div>';
}

async function _prDeleteCalc(id) {
  try { await api('DELETE', '/api/protein/calculations/' + id); _pr.calculations = _pr.calculations.filter(function(c) { return c.id !== id; }); renderProtein(document.getElementById('content')); }
  catch (e) { toast('Error: ' + e.message); }
}

function _prRenderJobs() {
  if (!_pr.boltzJobs.length) return '<div class="muted">No Boltz jobs yet.</div>';
  var html = '<div class="pr-table-wrap"><table class="dna-table"><thead><tr><th>#</th><th>Name</th><th>Source</th><th>Length</th><th>Status</th><th></th></tr></thead><tbody>';
  _pr.boltzJobs.forEach(function(j) {
    html += '<tr><td>' + j.id + '</td><td class="dna-cell-name">' + esc(j.name) + '</td>';
    html += '<td>' + esc(j.source) + (j.source_ref ? ' — ' + esc(j.source_ref) : '') + '</td>';
    html += '<td>' + (j.protein_sequence || '').length + ' aa</td><td>' + esc(j.status) + '</td>';
    html += '<td><a href="/api/boltz/jobs/' + j.id + '/yaml">YAML</a> <a href="/api/boltz/jobs/' + j.id + '/fasta">FASTA</a> ';
    if (j.status === 'done') html += '<a href="#" onclick="_prShowResults(' + j.id + ');return false;">Results</a> ';
    html += '<select class="pr-select" onchange="_prJobStatus(' + j.id + ', this.value)">' + ['pending', 'waking', 'dispatched', 'running', 'done', 'error', 'cancelled'].map(function(s) { return '<option value="' + s + '"' + (s === j.status ? ' selected' : '') + '>' + s + '</option>'; }).join('') + '</select> ';
    html += '<span class="dna-del" onclick="_prDeleteJob(' + j.id + ')" title="Delete">×</span></td></tr>';
  });
  return html + '</tbody></table></div><div id="pr-boltz-results" style="margin-top:.8rem"></div>';
}

async function _prShowResults(id) {
  var el = document.getElementById('pr-boltz-results');
  if (!el) return;
  try {
    var d = await api('GET', '/api/boltz/jobs/' + id + '/results');
    var items = d.items || [];
    var html = '<div class="pr-hdr">RESULTS — JOB #' + id + ' (' + esc(d.location || '') + ')</div>';
    if (!items.length) html += '<div class="muted">No result files yet.</div>';
    else {
      html += '<ul style="margin:.2rem 0;padding-left:1.2rem">';
      items.forEach(function(f) {
        html += '<li><a href="/api/boltz/jobs/' + id + '/results/' + encodeURI(f.path) + '">' + esc(f.path) + '</a> <span class="muted">(' + (f.size || 0) + ' B)</span></li>';
      });
      html += '</ul>';
    }
    el.innerHTML = html;
  } catch (e) { el.innerHTML = '<div class="muted">Could not load results: ' + esc(e.message || '') + '</div>'; }
}

async function _prJobStatus(id, status) {
  try { await api('POST', '/api/boltz/jobs/' + id + '/status', { status: status }); _pr.boltzJobs = (await api('GET', '/api/boltz/jobs')).items || []; renderProtein(document.getElementById('content')); }
  catch (e) { toast('Error: ' + e.message); }
}

async function _prDeleteJob(id) {
  if (!confirm('Delete Boltz job #' + id + '?')) return;
  try { await api('DELETE', '/api/boltz/jobs/' + id); _pr.boltzJobs = _pr.boltzJobs.filter(function(j) { return j.id !== id; }); renderProtein(document.getElementById('content')); }
  catch (e) { toast('Error: ' + e.message); }
}

function _prStyles() {
  return '<style>' +
    '.pr-page { max-width: 1100px; }' +
    '.pr-hdr { font-size:.72rem; letter-spacing:.12em; color:#8a7f72; text-transform:uppercase; padding:.5rem 0; border-bottom:1px solid #d5cec0; margin-bottom:.6rem; }' +
    '.pr-label { display:block; font-size:.82rem; color:#8a7f72; margin-bottom:.2rem; }' +
    '.pr-select { padding:.4rem .5rem; border:1px solid #d5cec0; border-radius:4px; font-size:.85rem; background:#fff; color:#4a4139; }' +
    '.pr-seq { font-family:"SF Mono",Monaco,Consolas,monospace; font-size:.8rem; background:#f5f1eb; padding:.6rem; border-radius:6px; word-break:break-all; white-space:pre-wrap; }' +
    '.pr-stats { display:grid; grid-template-columns:repeat(auto-fit,minmax(10rem,1fr)); gap:.6rem; margin:.6rem 0; }' +
    '.pr-stats > div { background:#f5f1eb; border-radius:6px; padding:.5rem .7rem; }' +
    '.pr-stat-k { display:block; font-size:.72rem; text-transform:uppercase; letter-spacing:.08em; color:#8a7f72; }' +
    '.pr-stat-v { font-size:1rem; color:#4a4139; }' +
    '.pr-table-wrap { overflow-x:auto; }' +
  '</style>';
}

registerView('protein', renderProtein);
