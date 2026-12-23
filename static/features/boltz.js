// Boltz page — UI only. The runner lives in features/boltz/router.py
// (wake service -> SSH/scp -> boltz predict -> results back).
//
// The job builder is the SAME entity list as the floating fold launcher
// (features/fold_launcher.js), rendered inline here. One implementation,
// two surfaces: protein / DNA / RNA / ion / CCD / SMILES rows with copy
// counts, which is how Boltz's YAML actually describes a job.
//
// The old auto-injected "Boltz: no highlighted region yet…" bar on the
// Cloning page is gone. It polled every second, inserted itself above the
// page content, and only ever did one thing. Cloning now has a ⚘ Fold
// button in its selection bar that opens the launcher with the region
// already loaded, which is the same job with the selection made explicit.

var _bz = { jobs: [], runner: null, detail: null };

// Kept because other code may still call it; it now opens the launcher
// rather than submitting blind.
window._boltzSubmitFromCloning = function () {
  if (typeof _clFoldSelection === 'function') { _clFoldSelection(); return; }
  if (typeof openFoldLauncher === 'function') { openFoldLauncher(); return; }
  toast('Fold launcher is not loaded', true);
};

async function renderBoltz(el) {
  try { _bz.runner = await api('GET', '/api/boltz/runner'); } catch (e) { _bz.runner = null; }
  try { _bz.jobs = (await api('GET', '/api/boltz/jobs')).items || []; } catch (e) { _bz.jobs = []; }

  var h = '<div class="bz-page">';
  h += '<div class="bz-top"><h2 class="bz-title">Boltz</h2>';
  h += '<span class="bz-sp"></span>';
  h += '<button class="fl-btn" data-bz="pop">Open in a window (Alt+F)</button>';
  h += '<button class="fl-btn" data-bz="refresh">Refresh</button></div>';

  var r = _bz.runner;
  if (r && r.configured) {
    h += '<div class="bz-status ok"><span class="bz-dot ok"></span>Runner configured' +
         (r.pc_ip ? ' \u00b7 ' + esc(r.pc_ip) : '') +
         ' \u00b7 jobs dispatch automatically \u00b7 results: ' + esc(r.results_location) + '</div>';
  } else {
    h += '<div class="bz-status warn"><span class="bz-dot warn"></span>No runner configured \u2014 ' +
         'jobs queue as <em>pending</em> with downloadable YAML. Set BOLTZ_PC_IP and BOLTZ_PC_USER to dispatch to the 3090.</div>';
  }

  // ── job builder (shared with the floating launcher)
  h += '<div class="bz-card"><div class="bz-card-h">New job' +
       '<span class="fl-kind" id="fl-inline-kind"></span></div>';
  h += '<div id="fl-inline"></div>';
  h += '<div class="bz-actions">';
  h += '<span class="muted fl-hint">Ions and cofactors are ligands with a CCD code \u2014 Boltz has no separate ion type.</span>';
  h += '<span class="bz-sp"></span>';
  h += '<button class="fl-btn" data-bz="clear">Clear</button>';
  h += '<button class="fl-go" id="fl-inline-go" data-act="fl-submit" disabled>Continue and submit</button>';
  h += '</div></div>';

  // ── jobs
  h += '<div class="bz-card"><div class="bz-card-h">Jobs<span class="muted fl-hint">' +
       _bz.jobs.length + ' total</span></div>';
  h += _bzRenderJobs();
  h += '<div id="bz-detail"></div></div>';

  h += '</div>';
  el.innerHTML = h + _bzStyles();

  if (typeof _flRenderInline === 'function') _flRenderInline();

  el.addEventListener('click', function(ev) {
    var b = ev.target.closest('[data-bz]');
    if (!b) return;
    var a = b.getAttribute('data-bz');
    if (a === 'refresh') renderBoltz(document.getElementById('content'));
    else if (a === 'pop') { if (typeof openFoldLauncher === 'function') openFoldLauncher(); }
    else if (a === 'clear') { _fl.entities = []; _flRenderInline(); }
    else if (a === 'log') _bzShowLog(Number(b.getAttribute('data-id')));
    else if (a === 'results') _bzShowResults(Number(b.getAttribute('data-id')));
    else if (a === 'rerun') _bzRerun(Number(b.getAttribute('data-id')));
    else if (a === 'del') _bzDelete(Number(b.getAttribute('data-id')));
  });
}

function _bzChip(status) {
  if (status === 'done') return 'ok';
  if (status === 'error') return 'bad';
  if (status === 'running' || status === 'waiting-gpu' || status === 'waking') return 'run';
  return '';
}

function _bzRunType(j) {
  var p = {};
  try { p = JSON.parse(j.parameters || '{}'); } catch (e) {}
  if (p.intent && String(p.intent).indexOf(' ') >= 0) return p.intent;  // launcher writes a phrase
  var c = Number(p.copies || 1);
  if (p.intent === 'aggregation') return 'self-dock \u00d72';
  if (p.intent === 'cofold') return 'cofold';
  return c > 1 ? c + '\u00d7 homo-oligomer' : 'monomer';
}

function _bzRenderJobs() {
  if (!_bz.jobs.length) return '<div class="muted fl-hint" style="padding:.6rem 0">No jobs yet.</div>';
  var h = '<div class="bz-table-wrap"><table class="bz-table"><thead><tr>' +
          '<th>#</th><th>Name</th><th>Run</th><th>Source</th><th>Size</th><th>Status</th><th></th>' +
          '</tr></thead><tbody>';
  _bz.jobs.forEach(function(j) {
    h += '<tr><td class="bz-id">' + j.id + '</td>';
    h += '<td class="bz-name">' + esc(j.name || '') + '</td>';
    h += '<td>' + esc(_bzRunType(j)) + '</td>';
    h += '<td class="muted">' + esc(j.source || '') + (j.source_ref ? ' \u00b7 ' + esc(j.source_ref) : '') + '</td>';
    h += '<td>' + ((j.protein_sequence || '').length || '\u2014') + (j.protein_sequence ? ' aa' : '') + '</td>';
    h += '<td><span class="bz-pill ' + _bzChip(j.status) + '">' + esc(j.status || '') + '</span>';
    if (j.error) h += '<span class="bz-pill bad" title="' + esc(j.error.slice(0, 300)) + '">!</span>';
    h += '</td>';
    h += '<td class="bz-acts"><a class="fl-btn" href="/api/boltz/jobs/' + j.id + '/yaml">YAML</a>';
    if (j.protein_sequence) h += '<a class="fl-btn" href="/api/boltz/jobs/' + j.id + '/fasta">FASTA</a>';
    h += '<button class="fl-btn" data-bz="log" data-id="' + j.id + '">Log</button>';
    if (j.status === 'done') h += '<button class="fl-btn" data-bz="results" data-id="' + j.id + '">Results</button>';
    if (j.status === 'pending' || j.status === 'error') h += '<button class="fl-btn" data-bz="rerun" data-id="' + j.id + '">Re-run</button>';
    h += '<button class="fl-btn bz-del" data-bz="del" data-id="' + j.id + '">\u00d7</button></td></tr>';
  });
  return h + '</tbody></table></div>';
}

async function _bzShowLog(id) {
  var box = document.getElementById('bz-detail');
  if (!box) return;
  box.innerHTML = '<div class="muted fl-hint">Loading log\u2026</div>';
  try {
    var d = await api('GET', '/api/boltz/jobs/' + id + '/log');
    var items = d.items || [];
    if (!items.length) { box.innerHTML = '<div class="muted fl-hint">No log entries for job ' + id + '.</div>'; return; }
    var h = '<div class="bz-log"><div class="bz-card-h">Job ' + id + ' log</div>';
    items.forEach(function(e) {
      h += '<div class="bz-log-l ' + esc(e.level || 'info') + '"><span class="bz-ts">' +
           esc((e.ts || '').slice(11, 19)) + '</span>' + esc(e.message || '') + '</div>';
    });
    box.innerHTML = h + '</div>';
  } catch (e) { box.innerHTML = '<div class="muted fl-hint">Could not load the log.</div>'; }
}

async function _bzShowResults(id) {
  var box = document.getElementById('bz-detail');
  if (!box) return;
  box.innerHTML = '<div class="muted fl-hint">Loading results\u2026</div>';
  try {
    var d = await api('GET', '/api/boltz/jobs/' + id + '/results');
    var items = d.items || d.files || [];
    if (!items.length) { box.innerHTML = '<div class="muted fl-hint">No result files for job ' + id + '.</div>'; return; }
    var h = '<div class="bz-log"><div class="bz-card-h">Job ' + id + ' results <span class="muted fl-hint">' +
            esc(d.location || '') + '</span></div><div class="bz-files">';
    items.forEach(function(f) {
      var rel = (typeof f === 'string') ? f : (f.path || f.name || '');
      if (rel) h += '<a class="fl-btn" href="/api/boltz/jobs/' + id + '/results/' + encodeURI(rel) + '">' + esc(rel) + '</a>';
    });
    box.innerHTML = h + '</div></div>';
  } catch (e) { box.innerHTML = '<div class="muted fl-hint">Could not load results.</div>'; }
}

async function _bzRerun(id) {
  try {
    await api('POST', '/api/boltz/jobs/' + id + '/rerun');
    toast('Job ' + id + ' re-dispatched');
    renderBoltz(document.getElementById('content'));
  } catch (e) { toast('Re-run failed: ' + (e.message || e), true); }
}

async function _bzDelete(id) {
  if (!confirm('Delete job ' + id + '?')) return;
  try {
    await api('DELETE', '/api/boltz/jobs/' + id);
    renderBoltz(document.getElementById('content'));
  } catch (e) { toast('Delete failed: ' + (e.message || e), true); }
}

function _bzStyles() {
  return '<style>' +
  '.bz-page{max-width:none;width:100%}' +
  '.bz-top{display:flex;align-items:center;gap:.6rem;margin-bottom:.8rem}' +
  '.bz-title{margin:0;font-weight:600}' +
  '.bz-sp{flex:1}' +
  '.bz-status{display:flex;align-items:center;gap:.5rem;padding:.55rem .8rem;border-radius:6px;font-size:.83rem;margin-bottom:.9rem}' +
  '.bz-status.ok{background:#eef4ee;color:#4a6b4d;border:1px solid #cfe0cd}' +
  '.bz-status.warn{background:#f6ece7;color:#8a5b4a;border:1px solid #e6d2c7}' +
  '.bz-dot{width:8px;height:8px;border-radius:50%;flex:none}' +
  '.bz-dot.ok{background:#5b7a5e}.bz-dot.warn{background:#c0761f}' +
  '.bz-card{background:#fdfcfa;border:1px solid #d5cec0;border-radius:8px;padding:.9rem;margin-bottom:.9rem}' +
  '.bz-card-h{display:flex;align-items:center;gap:.6rem;font-size:.66rem;letter-spacing:.11em;text-transform:uppercase;color:#8a7f72;margin-bottom:.7rem}' +
  '.bz-actions{display:flex;align-items:center;gap:.5rem;margin-top:.8rem;flex-wrap:wrap}' +
  '.bz-table-wrap{overflow-x:auto}' +
  '.bz-table{width:100%;border-collapse:collapse;font-size:.82rem}' +
  '.bz-table th{text-align:left;font-size:.6rem;letter-spacing:.09em;text-transform:uppercase;color:#8a7f72;font-weight:600;padding:.4rem .5rem;border-bottom:1px solid #e7e0d4}' +
  '.bz-table td{padding:.4rem .5rem;border-bottom:1px solid #f0ebe3;vertical-align:middle}' +
  '.bz-table tr:hover td{background:#faf8f4}' +
  '.bz-id{color:#b3a695;font-family:"SF Mono",Monaco,Consolas,monospace}' +
  '.bz-name{font-weight:600;color:#4a3f35}' +
  '.bz-pill{display:inline-block;font-size:.65rem;padding:.12rem .5rem;border-radius:9px;background:#f0ebe3;color:#6b6054;border:1px solid #e0d8cb;margin-right:.2rem}' +
  '.bz-pill.ok{background:#e9f0e8;color:#4a6b4d;border-color:#cfe0cd}' +
  '.bz-pill.bad{background:#f6ece7;color:#8a5b4a;border-color:#e6d2c7}' +
  '.bz-pill.run{background:#e8eef5;color:#41607f;border-color:#ccdae8}' +
  '.bz-acts{display:flex;gap:.25rem;flex-wrap:wrap;align-items:center}' +
  '.bz-acts .fl-btn{text-decoration:none;display:inline-block}' +
  '.bz-del{color:#b3a695}.bz-del:hover{color:#c0392b}' +
  '.bz-log{margin-top:.8rem;border-top:1px solid #e7e0d4;padding-top:.7rem}' +
  '.bz-log-l{font-family:"SF Mono",Monaco,Consolas,monospace;font-size:.74rem;color:#5a5047;padding:.12rem 0}' +
  '.bz-log-l.error{color:#8a5b4a}.bz-log-l.warn,.bz-log-l.warning{color:#8a6a4f}' +
  '.bz-ts{color:#b3a695;margin-right:.6rem}' +
  '.bz-files{display:flex;gap:.3rem;flex-wrap:wrap}' +
  '</style>';
}

registerView('boltz', renderBoltz);
