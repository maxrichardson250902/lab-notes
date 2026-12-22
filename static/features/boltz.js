// Boltz feature — plain-run view + Cloning-tab highlight hook.
// The runner itself lives in features/boltz/router.py (WoL -> SSH/scp ->
// boltz predict -> SMB/local results). This file is UI only.
(function () {
  if (window.__boltzCloneHook) return;
  window.__boltzCloneHook = true;

  var BAR_ID = 'boltz-clone-bar';
  var _lastSig = null;

  function _currentSelection() {
    if (typeof _cl === 'undefined' || !_cl || !_cl.parsed || !_cl.parsed.seq) return null;
    var seq = _cl.parsed.seq;
    var sel = _cl.lastSelection || {};
    var start = parseInt(sel.start, 10), end = parseInt(sel.end, 10);
    if (!isNaN(start) && !isNaN(end) && end > start && start >= 0 && end <= seq.length) {
      return { start: start, end: end, seq: seq.slice(start, end), how: 'highlight' };
    }
    // Fallback: first forward-strand CDS annotation.
    var anns = _cl.parsed.annotations || [];
    for (var i = 0; i < anns.length; i++) {
      var a = anns[i];
      if (a && a.type === 'CDS' && (a.direction || 1) === 1 && typeof a.start === 'number' && typeof a.end === 'number' && a.end > a.start) {
        return { start: a.start, end: a.end, seq: seq.slice(a.start, a.end), how: 'CDS: ' + (a.name || '') };
      }
    }
    return null;
  }

  function _updateBar() {
    var content = document.getElementById('content');
    if (!content) return;
    var inCloning = (typeof S !== 'undefined' && S && S.view === 'cloning');
    var bar = document.getElementById(BAR_ID);
    if (!inCloning) { if (bar) bar.remove(); _lastSig = null; return; }
    if (!bar) {
      bar = document.createElement('div');
      bar.id = BAR_ID;
      content.insertBefore(bar, content.firstChild);
      _lastSig = null;
    }
    var sel = _currentSelection();
    var name = (typeof _cl !== 'undefined' && _cl && _cl.parsed && _cl.parsed.name) || 'sequence';
    var sig = name + '|' + (sel ? sel.start + '-' + sel.end + '|' + sel.how : 'none');
    if (sig === _lastSig) return;  // selection unchanged — leave result text alone
    _lastSig = sig;
    if (!sel) {
      bar.style.cssText = 'padding:.6rem .8rem;margin-bottom:.8rem;background:#f5f1eb;border-radius:6px;font-size:.85rem;color:#8a7f72';
      bar.textContent = 'Boltz: no highlighted region yet in ' + name + ' — drag on the map to select DNA, or annotate a CDS.';
      return;
    }
    bar.style.cssText = 'padding:.6rem .8rem;margin-bottom:.8rem;background:#eef4ee;border-radius:6px;font-size:.85rem;display:flex;gap:.8rem;align-items:center;flex-wrap:wrap';
    bar.innerHTML = '<span><strong>Boltz:</strong> ' + esc(name) + ' — ' + sel.start + '–' + sel.end + ' (' + sel.seq.length + ' bp, ' + esc(sel.how) + '). Server translates from the first start codon.</span>' +
      '<button type="button" class="btn primary" style="padding:.3rem .7rem">Submit highlighted region to Boltz</button>' +
      '<span class="boltz-clone-result muted"></span>';
    bar.querySelector('button').onclick = function () { _submitSelection(sel); };
  }

  function _submitSelection(sel) {
    var out = document.querySelector('#' + BAR_ID + ' .boltz-clone-result');
    if (out) out.textContent = 'Submitting…';
    api('POST', '/api/boltz/submit', {
      dna_sequence: sel.seq, source: 'cloning',
      source_ref: ((typeof _cl !== 'undefined' && _cl && _cl.parsed && _cl.parsed.name) || 'sequence') + ' ' + sel.start + '-' + sel.end,
      parameters: { recycle: 3, diffusion_samples: 1, seed: 42, use_msa: true }
    }).then(function (job) {
      if (job.dispatched) {
        if (out) out.textContent = 'Dispatched to the 3090 runner — job #' + job.id + ' (' + job.protein_sequence.length + ' aa).';
        toast('Boltz job #' + job.id + ' dispatched to runner');
      } else {
        if (out) out.textContent = 'Queued as job #' + job.id + ' (pending, ' + job.protein_sequence.length + ' aa).';
        toast('Boltz job #' + job.id + ' queued (pending)');
      }
    }).catch(function (e) {
      if (out) out.textContent = 'Error: ' + (e.message || 'submit failed');
      toast('Boltz submit failed: ' + (e.message || ''), true);
    });
  }

  window._boltzSubmitFromCloning = function () {
    var sel = _currentSelection();
    if (!sel) { toast('No highlighted region to submit.'); return; }
    _submitSelection(sel);
  };

  var T = null;
  new MutationObserver(function () {
    clearTimeout(T);
    T = setTimeout(function () { try { _updateBar(); } catch (e) { /* cloning not ready */ } }, 40);
  }).observe(document.getElementById('content') || document.body, { childList: true, subtree: false });
  setInterval(function () { try { _updateBar(); } catch (e) { /* ignore */ } }, 1000);
})();

// ── Boltz plain-run view ──────────────────────────────────────────────────────
// Single-protein runs: paste a sequence, set the prediction parameters,
// submit. The server dispatches to the 3090 runner when configured and
// serves results from the SMB share (or the local results dir).

var _bz = { jobs: [], runner: null };

async function renderBoltz(el) {
  _bz.runner = null; _bz.jobs = [];
  try { _bz.runner = await api('GET', '/api/boltz/runner'); } catch (e) { _bz.runner = null; }
  try { _bz.jobs = (await api('GET', '/api/boltz/jobs')).items || []; } catch (e) { _bz.jobs = []; }

  var banner;
  if (_bz.runner && _bz.runner.configured) {
    banner = '<div style="padding:.6rem .8rem;margin-bottom:.8rem;background:#eef4ee;border-radius:6px;font-size:.85rem">Runner configured' +
      (_bz.runner.pc_ip ? ' (' + esc(_bz.runner.pc_ip) + ')' : '') +
      ' — new jobs dispatch automatically. Results: ' + esc(_bz.runner.results_location) + '.</div>';
  } else {
    banner = '<div style="padding:.6rem .8rem;margin-bottom:.8rem;background:#f5f1eb;border-radius:6px;font-size:.85rem;color:#8a7f72">No runner configured — jobs queue as <em>pending</em> with downloadable YAML. Set BOLTZ_PC_MAC, BOLTZ_PC_IP and BOLTZ_PC_USER to dispatch to the 3090.</div>';
  }

  var html = '<div class="bz-page"><h2 style="margin:0 0 1.2rem;font-weight:600">Boltz</h2>' + banner;

  html += '<div class="card" style="padding:1rem;margin-bottom:1rem">';
  html += '<div class="pr-hdr">NEW PLAIN RUN</div>';
  html += '<input id="bz-name" class="dna-input" placeholder="Job name (optional)" style="width:100%;margin-bottom:.5rem">';
  html += '<label class="pr-label">Protein sequence</label>';
  html += '<textarea id="bz-seq" class="dna-input" rows="5" placeholder="Paste a protein sequence (e.g. MKTA…)" style="width:100%"></textarea>';
  html += '<div style="display:flex;gap:.8rem;flex-wrap:wrap;align-items:end;margin-top:.6rem">';
  html += '<div><label class="pr-label">Recycle</label><input id="bz-recycle" class="dna-input" type="number" min="0" max="10" value="3" style="width:6rem"></div>';
  html += '<div><label class="pr-label">Diffusion samples</label><input id="bz-samples" class="dna-input" type="number" min="1" max="20" value="1" style="width:6rem"></div>';
  html += '<div><label class="pr-label">Seed</label><input id="bz-seed" class="dna-input" type="number" min="0" max="999999" value="42" style="width:7rem"></div>';
  html += '<div><label class="pr-label">&nbsp;</label><label style="display:block;padding:.4rem 0"><input type="checkbox" id="bz-msa" checked> Use MSA (auto)</label></div>';
  html += '<button class="btn primary" onclick="_bzSubmit()">Submit run</button></div>';
  html += '<div id="bz-result" class="muted" style="margin-top:.5rem;font-size:.85rem"></div></div>';

  html += '<div class="card" style="padding:1rem">';
  html += '<div class="pr-hdr">JOBS</div><div style="margin-bottom:.6rem"><button class="btn" onclick="renderBoltz(document.getElementById(\'content\'))">Refresh</button></div>';
  html += _bzRenderJobs() + '</div></div>';
  el.innerHTML = html + _prStyles();
}

function _bzRenderJobs() {
  if (!_bz.jobs.length) return '<div class="muted">No Boltz jobs yet.</div>';
  var html = '<div class="pr-table-wrap"><table class="dna-table"><thead><tr><th>#</th><th>Name</th><th>Source</th><th>Length</th><th>Status</th><th></th></tr></thead><tbody>';
  _bz.jobs.forEach(function (j) {
    html += '<tr><td>' + j.id + '</td><td class="dna-cell-name">' + esc(j.name) + '</td>';
    html += '<td>' + esc(j.source) + (j.source_ref ? ' — ' + esc(j.source_ref) : '') + '</td>';
    html += '<td>' + (j.protein_sequence || '').length + ' aa</td><td>' + esc(j.status) + (j.error ? ' <span class="muted" title="' + esc(j.error.slice(0, 120)) + '">!</span>' : '') + '</td>';
    html += '<td><a href="/api/boltz/jobs/' + j.id + '/yaml">YAML</a> <a href="/api/boltz/jobs/' + j.id + '/fasta">FASTA</a> ';
    html += '<a href="#" onclick="_bzShowLog(' + j.id + ');return false;">Log</a> ';
    if (j.status === 'done') html += '<a href="#" onclick="_bzShowResults(' + j.id + ');return false;">Results</a> ';
    if (j.status === 'pending' || j.status === 'error') html += '<a href="#" onclick="_bzRerun(' + j.id + ');return false;">Re-run</a> ';
    html += '<span class="dna-del" onclick="_bzDelete(' + j.id + ')" title="Delete">×</span></td></tr>';
  });
  return html + '</tbody></table></div><div id="bz-detail" style="margin-top:.8rem"></div>';
}

async function _bzSubmit() {
  var seq = (document.getElementById('bz-seq') || {}).value || '';
  if (!seq.trim()) { toast('Paste a protein sequence first.'); return; }
  var out = document.getElementById('bz-result');
  if (out) out.textContent = 'Submitting…';
  try {
    var job = await api('POST', '/api/boltz/submit', {
      name: (document.getElementById('bz-name') || {}).value || null,
      protein_sequence: seq, source: 'boltz',
      parameters: {
        recycle: parseInt((document.getElementById('bz-recycle') || {}).value, 10) || 3,
        diffusion_samples: parseInt((document.getElementById('bz-samples') || {}).value, 10) || 1,
        seed: parseInt((document.getElementById('bz-seed') || {}).value, 10) || 42,
        use_msa: !!(document.getElementById('bz-msa') || {}).checked
      }
    });
    if (out) out.textContent = job.dispatched
      ? 'Dispatched to the 3090 runner — job #' + job.id + '.'
      : 'Queued as job #' + job.id + ' (pending) — ' + (job.note || '');
    toast(job.dispatched ? 'Boltz job #' + job.id + ' dispatched' : 'Boltz job #' + job.id + ' queued (pending)');
    renderBoltz(document.getElementById('content'));
  } catch (e) { toast('Error: ' + (e.message || 'Submit failed'), true); if (out) out.textContent = 'Error: ' + (e.message || 'Submit failed'); }
}

async function _bzShowLog(id) {
  var el = document.getElementById('bz-detail');
  if (!el) return;
  try {
    var d = await api('GET', '/api/boltz/jobs/' + id + '/log');
    var items = d.items || [];
    el.innerHTML = '<div class="pr-hdr">LOG — JOB #' + id + '</div>' +
      (items.length ? '<pre class="pr-seq">' + esc(items.map(function (e) { return e.ts + ' [' + e.level + '] ' + e.message; }).join('\n')) + '</pre>'
                    : '<div class="muted">No log events yet.</div>');
  } catch (e) { el.innerHTML = '<div class="muted">Could not load log: ' + esc(e.message || '') + '</div>'; }
}

async function _bzShowResults(id) {
  var el = document.getElementById('bz-detail');
  if (!el) return;
  try {
    var d = await api('GET', '/api/boltz/jobs/' + id + '/results');
    var items = d.items || [];
    var html = '<div class="pr-hdr">RESULTS — JOB #' + id + ' (' + esc(d.location || '') + ')</div>';
    if (!items.length) html += '<div class="muted">No result files yet.</div>';
    else {
      html += '<ul style="margin:.2rem 0;padding-left:1.2rem">';
      items.forEach(function (f) {
        html += '<li><a href="/api/boltz/jobs/' + id + '/results/' + encodeURI(f.path) + '">' + esc(f.path) + '</a> <span class="muted">(' + (f.size || 0) + ' B)</span></li>';
      });
      html += '</ul>';
    }
    el.innerHTML = html;
  } catch (e) { el.innerHTML = '<div class="muted">Could not load results: ' + esc(e.message || '') + '</div>'; }
}

async function _bzRerun(id) {
  try {
    var job = await api('POST', '/api/boltz/jobs/' + id + '/rerun');
    toast('Job #' + job.id + ' re-dispatched');
    renderBoltz(document.getElementById('content'));
  } catch (e) { toast('Error: ' + (e.message || 'Re-run failed'), true); }
}

async function _bzDelete(id) {
  if (!confirm('Delete Boltz job #' + id + '? Result files are kept.')) return;
  try {
    await api('DELETE', '/api/boltz/jobs/' + id);
    _bz.jobs = _bz.jobs.filter(function (j) { return j.id !== id; });
    renderBoltz(document.getElementById('content'));
  } catch (e) { toast('Error: ' + e.message); }
}

registerView('boltz', renderBoltz);
