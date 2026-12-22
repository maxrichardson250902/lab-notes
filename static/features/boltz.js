// Boltz hook for the Cloning tab — lives here, NOT in cloning.js.
//
// When the Cloning view is showing a sequence, a small bar is prepended to
// #content showing the last drag-highlight (_cl.lastSelection, 0-based,
// end-exclusive) and a button that POSTs that DNA slice to
// /api/boltz/submit. The server finds the first start codon and translates
// from it; the job is queued as 'pending' (see features/boltz/router.py).
//
// Pattern copied from the tm-dna-pick augmentation at the bottom of
// tm_calc.js: a MutationObserver plus a poll, both defensive about
// _cl / S not being ready yet.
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
      if (out) out.textContent = 'Queued as job #' + job.id + ' (pending, ' + job.protein_sequence.length + ' aa).';
      toast('Boltz job #' + job.id + ' queued (pending)');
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
