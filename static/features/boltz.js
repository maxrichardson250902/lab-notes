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

var _bz = { jobs: [], runner: null, timer: null };

async function renderBoltz(el) {
  if (_bz.timer) { clearTimeout(_bz.timer); _bz.timer = null; }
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
  h += '<span class="muted fl-hint" id="bz-go-hint"></span>';
  h += '<button class="fl-btn" data-bz="clear">Clear</button>';
  h += '<button class="fl-go" id="fl-inline-go" data-act="fl-submit" disabled>Continue and submit</button>';
  h += '</div></div>';

  // ── jobs
  h += '<div class="bz-card"><div id="bz-jobs">' + _bzJobsHTML() + '</div><div id="bz-detail"></div></div>';

  h += '</div>';
  el.innerHTML = h + _bzStyles();

  if (typeof _flRenderInline === 'function') _flRenderInline();

  // Bind to the page root THIS render just made. `el` is the long-lived content
  // area: a listener added there on every render piled up, so one click ran
  // the action once per render (16 log requests, 17 confirm dialogs).
  var root = el.querySelector('.bz-page');
  if (root) {
    root.addEventListener('click', _bzOnClick);
  }
  // The builder (fold_launcher.js) enables and disables the submit button whenever it
  // redraws, including after a lookup that finishes later; watch the button so the hint
  // beside it always agrees with it.
  var go = document.getElementById('fl-inline-go');
  if (go && window.MutationObserver) new MutationObserver(_bzGoHint).observe(go, { attributes: true, attributeFilter: ['disabled'] });
  _bzGoHint();
  _bzSchedule();
}

function _bzOnClick(ev) {
  var b = ev.target.closest('[data-bz]');
  if (!b) return;
  var a = b.getAttribute('data-bz');
  var id = Number(b.getAttribute('data-id'));
  if (a === 'refresh') renderBoltz(document.getElementById('content'));
  else if (a === 'pop') { if (typeof openFoldLauncher === 'function') openFoldLauncher(); }
  else if (a === 'clear') { _fl.entities = []; _flRenderInline(); }
  else if (a === 'log') _bzShowLog(id);
  else if (a === 'results') _bzShowResults(id);
  else if (a === 'rerun') _bzRerun(id);
  else if (a === 'cancel') _bzCancel(id);
  else if (a === 'del') _bzDelete(id);
  else if (a === 'clear-finished') _bzClearFinished();
}

// Say why the submit button is disabled, instead of leaving it grey and silent.
function _bzGoHint() {
  var go = document.getElementById('fl-inline-go'), hint = document.getElementById('bz-go-hint');
  if (!go || !hint || typeof _fl === 'undefined') return;
  var why = !_fl.entities.length ? 'Add a protein, DNA, ligand or ion above to submit.' : (_fl.busy ? 'Submitting\u2026' : '');
  hint.textContent = why;
  go.title = why;
}

/* ── jobs table ─────────────────────────────────────────────────────────── */
function _bzRunnerOn() { return !!(_bz.runner && _bz.runner.configured); }

// Queued or running. A pending job counts only when a runner exists to pick it up;
// with none it is just a saved YAML and nothing will change.
function _bzActive(j) {
  return j.status === 'waking' || j.status === 'waiting-gpu' || j.status === 'running' ||
         (j.status === 'pending' && _bzRunnerOn());
}

// Re-read the jobs while any is active, so a status changes by itself. Only the jobs
// table is redrawn, never the page, so a half-built job in the builder is not wiped.
function _bzSchedule() {
  if (_bz.timer) { clearTimeout(_bz.timer); _bz.timer = null; }
  if (_bz.jobs.some(_bzActive)) _bz.timer = setTimeout(_bzPoll, 10000);
}

async function _bzPoll() {
  _bz.timer = null;
  if (!document.getElementById('bz-jobs')) return;      // the page was left: stop
  await _bzRefreshJobs();
}

async function _bzRefreshJobs() {
  try { _bz.jobs = (await api('GET', '/api/boltz/jobs')).items || []; } catch (e) { _bzSchedule(); return; }
  var box = document.getElementById('bz-jobs');
  if (box) box.innerHTML = _bzJobsHTML();
  _bzSchedule();
}

function _bzIsFinished(j) { return j.status === 'done' || j.status === 'error' || j.status === 'cancelled'; }

function _bzJobsHTML() {
  var finished = _bz.jobs.filter(_bzIsFinished).length;
  var h = '<div class="bz-card-h">Jobs<span class="muted fl-hint">' + _bz.jobs.length + ' total</span><span class="bz-sp"></span>';
  if (finished) h += '<button class="fl-btn" data-bz="clear-finished" title="Remove finished jobs from this list. Result files are kept.">Clear finished (' + finished + ')</button>';
  return h + '</div>' + _bzRenderJobs();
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

// created / updated are UTC without a zone marker.
function _bzTime(ts) {
  if (!ts) return null;
  var t = Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(ts) ? ts : ts + 'Z');
  return isNaN(t) ? null : t;
}

function _bzDur(ms) {
  var s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return s + 's';
  var m = Math.floor(s / 60);
  return m < 60 ? m + 'm ' + (s % 60) + 's' : Math.floor(m / 60) + 'h ' + (m % 60) + 'm';
}

// Active jobs: how long since they were submitted. Done jobs: how long they took.
function _bzElapsed(j) {
  var a = _bzTime(j.created);
  if (a === null) return '';
  if (_bzActive(j)) return _bzDur(Date.now() - a);
  var b = _bzTime(j.updated);
  return (j.status === 'done' && b !== null) ? 'took ' + _bzDur(b - a) : '';
}

// The informative end of an error: for "Boltz failed: <stderr tail>" that is the last line.
function _bzErrLine(err) {
  var lines = String(err || '').split('\n').filter(function(l) { return l.trim(); });
  var last = (lines[lines.length - 1] || '').trim();
  return last.length > 160 ? last.slice(0, 159) + '\u2026' : last;
}

function _bzRenderJobs() {
  if (!_bz.jobs.length) return '<div class="muted fl-hint" style="padding:.6rem 0">No jobs yet.</div>';
  var h = '<div class="bz-table-wrap"><table class="bz-table"><thead><tr>' +
          '<th>#</th><th>Name</th><th>Run</th><th>Source</th><th>Size</th><th>Status</th><th></th>' +
          '</tr></thead><tbody>';
  var runner = _bzRunnerOn();
  _bz.jobs.forEach(function(j) {
    var active = _bzActive(j);
    var cls = jobStatusClass(j.status) || (j.status === 'cancelled' ? 'off' : 'wait');
    var label = j.status === 'waiting-gpu' ? 'queued' : (j.status || '');
    var el = _bzElapsed(j);
    h += '<tr><td class="bz-id">' + j.id + '</td>';
    h += '<td class="bz-name">' + esc(j.name || '') +
         (j.error ? '<div class="bz-err" title="' + esc(String(j.error).slice(0, 500)) + '">' + esc(_bzErrLine(j.error)) + '</div>' : '') + '</td>';
    h += '<td>' + esc(_bzRunType(j)) + '</td>';
    h += '<td class="muted">' + esc(j.source || '') + (j.source_ref ? ' \u00b7 ' + esc(j.source_ref) : '') + '</td>';
    h += '<td>' + ((j.protein_sequence || '').length || '\u2014') + (j.protein_sequence ? ' aa' : '') + '</td>';
    h += '<td><span class="bz-pill ' + cls + '"' + (j.status === 'waiting-gpu' ? ' title="Waiting for another fold or the LLM to release the GPU"' : '') + '>' + esc(label) + '</span>' +
         (el ? '<span class="bz-el">' + esc(el) + '</span>' : '') + '</td>';
    h += '<td class="bz-acts"><a class="fl-btn" href="/api/boltz/jobs/' + j.id + '/yaml">YAML</a>';
    if (j.protein_sequence) h += '<a class="fl-btn" href="/api/boltz/jobs/' + j.id + '/fasta">FASTA</a>';
    h += '<button class="fl-btn" data-bz="log" data-id="' + j.id + '">Log</button>';
    if (j.status === 'done') h += '<button class="fl-btn" data-bz="results" data-id="' + j.id + '">Results</button>';
    if (runner && (j.status === 'pending' || j.status === 'error' || j.status === 'cancelled')) h += '<button class="fl-btn" data-bz="rerun" data-id="' + j.id + '">Re-run</button>';
    if (active) h += '<button class="fl-btn bz-cancel" data-bz="cancel" data-id="' + j.id + '" title="Stop this job. A running one is stopped on the workstation.">Cancel</button>';
    else h += '<button class="fl-btn bz-del" data-bz="del" data-id="' + j.id + '" title="Delete this job" aria-label="Delete job ' + j.id + '">\u00d7</button>';
    h += '</td></tr>';
  });
  return h + '</tbody></table></div>';
}

// Fill the details box under the jobs table: a loading line, then the rows the loader
// returns, an "empty" line when it returns nothing, or an error line if it throws.
// Shared by the log and results panels.
async function _bzFillBox(loadingText, emptyText, errorText, loader) {
  var box = document.getElementById('bz-detail');
  if (!box) return;
  box.innerHTML = '<div class="muted fl-hint">' + loadingText + '</div>';
  try {
    var html = await loader();
    box.innerHTML = html || '<div class="muted fl-hint">' + emptyText + '</div>';
  } catch (e) { box.innerHTML = '<div class="muted fl-hint">' + errorText + '</div>'; }
}

function _bzShowLog(id) {
  return _bzFillBox('Loading log\u2026', 'No log entries for job ' + id + '.', 'Could not load the log.', async function() {
    var d = await api('GET', '/api/boltz/jobs/' + id + '/log');
    var items = d.items || [];
    if (!items.length) return '';
    var h = '<div class="bz-log"><div class="bz-card-h">Job ' + id + ' log</div>';
    items.forEach(function(e) {
      h += '<div class="bz-log-l ' + esc(e.level || 'info') + '"><span class="bz-ts">' +
           esc((e.ts || '').slice(11, 19)) + '</span>' + esc(e.message || '') + '</div>';
    });
    return h + '</div>';
  });
}

function _bzShowResults(id) {
  return _bzFillBox('Loading results\u2026', 'No result files for job ' + id + '.', 'Could not load results.', async function() {
    var d = await api('GET', '/api/boltz/jobs/' + id + '/results');
    var items = d.items || d.files || [];
    if (!items.length) return '';
    var h = '<div class="bz-log"><div class="bz-card-h">Job ' + id + ' results <span class="muted fl-hint">' +
            esc(d.location || '') + '</span></div><div class="bz-files">';
    items.forEach(function(f) {
      var rel = (typeof f === 'string') ? f : (f.path || f.name || '');
      if (rel) h += '<a class="fl-btn" href="/api/boltz/jobs/' + id + '/results/' + encodeURI(rel) + '">' + esc(rel) + '</a>';
    });
    return h + '</div></div>';
  });
}

async function _bzRerun(id) {
  try {
    await api('POST', '/api/boltz/jobs/' + id + '/rerun');
    toast('Job ' + id + ' re-dispatched');
    await _bzRefreshJobs();
  } catch (e) { toast('Re-run failed: ' + apiErr(e).message, true); }
}

async function _bzCancel(id) {
  if (!(await uiConfirm('Cancel job ' + id + '?\n\nA queued job will not start. A running job is stopped on the workstation.', 'Cancel job'))) return;
  try {
    await api('POST', '/api/boltz/jobs/' + id + '/cancel');
    toast('Job ' + id + ' cancelled');
    await _bzRefreshJobs();
  } catch (e) { toast('Cancel failed: ' + apiErr(e).message, true); }
}

async function _bzDelete(id) {
  if (!(await uiConfirm('Delete job ' + id + '?\n\nThe job and its log are removed from this list. Result files are kept.', 'Delete'))) return;
  try {
    await api('DELETE', '/api/boltz/jobs/' + id);
    await _bzRefreshJobs();
  } catch (e) { toast('Delete failed: ' + apiErr(e).message, true); }
}

async function _bzClearFinished() {
  var list = _bz.jobs.filter(_bzIsFinished);
  if (!list.length) return;
  var n = function(st) { return list.filter(function(j) { return j.status === st; }).length; };
  if (!(await uiConfirm('Remove ' + list.length + ' finished job' + (list.length === 1 ? '' : 's') + ' from this list?\n\n' +
        n('done') + ' done, ' + n('error') + ' failed, ' + n('cancelled') + ' cancelled. Queued and running jobs are not touched, and result files are kept.', 'Remove them'))) return;
  var failed = 0;
  for (var i = 0; i < list.length; i++) {
    try { await api('DELETE', '/api/boltz/jobs/' + list[i].id); } catch (e) { failed++; }
  }
  toast('Removed ' + (list.length - failed) + ' job' + (list.length - failed === 1 ? '' : 's') + (failed ? ' \u00b7 ' + failed + ' could not be removed' : ''), failed > 0);
  await _bzRefreshJobs();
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
  '.bz-pill.wait{background:#f6f0df;color:#7a6a3a;border-color:#e6dcb8}' +
  '.bz-pill.off{background:#efede8;color:#9a9186;border-color:#e0dbd1;text-decoration:line-through}' +
  '.bz-err{font-weight:400;font-size:.72rem;color:#8a5b4a;margin-top:.15rem;max-width:34rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
  '.bz-el{color:#9a9186;font-size:.7rem;margin-left:.3rem;white-space:nowrap}' +
  '.bz-cancel:hover{color:#c0392b;border-color:#c0392b}' +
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
