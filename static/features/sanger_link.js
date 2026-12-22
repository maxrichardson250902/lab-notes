/* BEGIN (sanger-link) */
/* Sanger runs <-> DNA entries (sanger-link v1). A run is linked to the DNA listing it was aligned against (sanger_batches.ref_table / ref_id); this file shows and edits that link.
     * DNA manager: a "\u2713 Sanger" badge on rows that have a run marked worked ("+ Sanger" on hover for the others) that opens the link window; a "Sanger verified" filter chip.
     * The link window (_sl.openDna): pick a run (and the clone / pair that worked), "Link & mark worked", "Link only", "Unlink", "Open as sequenced", start a new run, batch link.
     * The batch linker (_sl.openBatch): link many older runs to a DNA entry at once (names change, so nothing is matched by name). Reached from the link window and from a bar on the Sanger page.
     * Cloning: a strip under the tabs for a sequence that has linked runs: the tick and "Open as sequenced" = the listing with the counted differences of the worked clone applied, saved as a NEW
       listing "<name> (sequenced <date>)" (asked first; asking again opens the same one) so every Cloning feature (primers, digests) works on what came back.
     * Marking a run worked on the Sanger page offers to link it when it is not linked yet.
   Wraps (each only if the function exists): _dnaChipTest, _clRender, renderSanger, sgToggleWorked; the DNA manager badge is added by a DOM observer. Backend: features/sanger_link. */
(function () {
  var TAB2T = { plasmids: 'plasmids', gblocks: 'gblocks', kitParts: 'kit_parts', parts: 'parts' };
  var TYPE2T = { plasmid: 'plasmids', gblock: 'gblocks', kitpart: 'kit_parts', kit_part: 'kit_parts', part: 'parts' };
  var T2TYPE = { plasmids: 'plasmid', gblocks: 'gblock', kit_parts: 'kitpart', parts: 'part' };
  var ST = null, UNLINKED = 0, STAT_AT = 0, VIEW = null;
  function E(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function T(m, bad) { if (typeof toast === 'function') toast(m, !!bad); }
  function day(iso) { var d = String(iso || '').slice(0, 10); return d || '\u2014'; }
  function errText(e) { return (e && (e.message || e.detail)) || String(e); }

  /* ---------- status ---------- */
  function load() {
    STAT_AT = Date.now();
    return api('GET', '/api/sanger-link/status').then(function (d) { ST = d.items || {}; UNLINKED = d.unlinked || 0; return ST; }).catch(function () { if (!ST) ST = {}; return ST; });
  }
  function info(table, id) { return ST && ST[table + ':' + id] || null; }
  function verified(table, id) { var i = info(table, id); return !!(i && i.worked > 0); }

  /* ---------- styles ---------- */
  function css() {
    if (document.getElementById('sl-css')) return;
    var s = document.createElement('style'); s.id = 'sl-css';
    s.textContent = [
      '.sl-b{display:inline-block;margin-left:7px;font-size:.68rem;font-weight:600;border-radius:10px;padding:0 7px;cursor:pointer;vertical-align:middle;line-height:1.5;white-space:nowrap}',
      '.sl-b.on{background:#5b7a5e;color:#fff}.sl-b.add{background:#f0ebe3;color:#8a7f72;border:1px solid #d5cec0;opacity:0}',
      'tr:hover .sl-b.add,.sl-b.add:focus-visible{opacity:1}.sl-b:focus-visible{outline:2px solid #5b7aa0;outline-offset:1px}',
      '.sl-ov{position:fixed;inset:0;background:rgba(40,34,28,.45);z-index:4000;display:flex;align-items:center;justify-content:center;padding:12px}',
      '.sl-box{background:#fff;border:1px solid #d5cec0;border-radius:8px;width:min(760px,100%);max-height:92vh;display:flex;flex-direction:column;box-shadow:0 12px 40px rgba(0,0,0,.25);color:#4a4139}',
      '.sl-h{display:flex;align-items:center;gap:10px;padding:10px 14px;border-bottom:1px solid #e8e2d8}.sl-h h3{margin:0;font-size:15px;flex:1}.sl-h small{display:block;font-size:11.5px;color:#8a7f72;font-weight:normal}',
      '.sl-body{padding:10px 14px;overflow:auto;flex:1}.sl-f{display:flex;gap:8px;align-items:center;justify-content:flex-end;flex-wrap:wrap;padding:10px 14px;border-top:1px solid #e8e2d8}',
      '.sl-btn{padding:5px 11px;border:1px solid #d5cec0;border-radius:4px;background:#faf8f4;color:#4a4139;font-size:12px;cursor:pointer}.sl-btn:hover{background:#efe9de}.sl-btn.pri{background:#5b7a5e;border-color:#5b7a5e;color:#fff}.sl-btn[disabled]{opacity:.5;cursor:default}',
      '.sl-btn:focus-visible{outline:2px solid #5b7aa0;outline-offset:1px}',
      '.sl-tools{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:8px}.sl-tools input[type=text],.sl-tools select{padding:4px 7px;border:1px solid #d5cec0;border-radius:4px;font-size:12.5px;background:#faf8f4}',
      '.sl-run{border:1px solid #e1dacb;border-radius:6px;padding:7px 10px;margin-bottom:6px;background:#fdfcf9}.sl-run.sel{border-color:#5b7aa0;box-shadow:0 0 0 1px #5b7aa0}',
      '.sl-run label{display:flex;gap:8px;align-items:baseline;cursor:pointer;font-size:12.5px;flex-wrap:wrap}.sl-run .m{color:#8a7f72;font-size:11.5px}',
      '.sl-tag{font-size:.68rem;border-radius:10px;padding:0 7px;background:#f0ebe3;color:#6a5f52}.sl-tag.ok{background:#e3eee4;color:#3d5a3f}.sl-tag.here{background:#e6eef7;color:#2f5278}.sl-tag.other{background:#f6ead9;color:#7a5a1f}',
      '.sl-cl{margin:6px 0 2px 24px;font-size:12px}.sl-cl label{margin:2px 0}',
      '#sl-strip{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin:0 0 .7rem;padding:.45rem .8rem;border:1px solid #cfdccf;background:#f2f7f2;border-radius:6px;font-size:.8rem;color:#3d5a3f}',
      '#sl-strip.none{border-color:#e1dacb;background:#faf8f4;color:#6a5f52}#sl-strip b{font-weight:600}',
      '.sl-sgbar{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin:0 0 10px;padding:6px 10px;border:1px solid #e1dacb;background:#faf8f4;border-radius:6px;font-size:12.5px;color:#6a5f52}',
      '@media (max-width:640px){.sl-ov{padding:0}.sl-box{width:100%;height:100%;max-height:100%;border-radius:0;border:0}}'
    ].join('\n');
    document.head.appendChild(s);
  }

  /* ---------- the windows ---------- */
  function overlay(title, sub) {
    css(); closeWin();
    var ov = document.createElement('div'); ov.id = 'sl-ov'; ov.className = 'sl-ov'; ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true'); ov.setAttribute('aria-label', title);
    ov.innerHTML = '<div class="sl-box"><div class="sl-h"><h3>' + E(title) + (sub ? '<small>' + E(sub) + '</small>' : '') + '</h3><button type="button" class="sl-btn" onclick="_sl.close()">Close</button></div><div class="sl-body" id="sl-body"></div><div class="sl-f" id="sl-foot"></div></div>';
    document.body.appendChild(ov); ov.addEventListener('mousedown', function (e) { if (e.target === ov) closeWin(); }); document.addEventListener('keydown', onKey);
    return ov;
  }
  function onKey(e) { if (e.key === 'Escape' && document.getElementById('sl-ov') && !document.getElementById('dl-ov')) closeWin(); }
  function closeWin() { var o = document.getElementById('sl-ov'); if (o) o.remove(); document.removeEventListener('keydown', onKey); VIEW = null; }
  function refreshUi() {
    return load().then(function () { redecorate(); strip(); });
  }

  function runLine(r, here) {
    var tag = r.linked ? (here && r.linked.table === here.table && r.linked.id === here.id ? '<span class="sl-tag here">linked to this entry</span>' : '<span class="sl-tag other">linked to ' + E(r.linked.name) + '</span>') : '<span class="sl-tag">not linked</span>';
    if (r.worked) tag += ' <span class="sl-tag ok">\u2713 worked' + (r.worked_clone ? ': ' + E(r.worked_clone) : '') + '</span>';
    return '<b>' + E(day(r.created)) + '</b> \u00b7 ' + E(r.ref_name || '(no name)') + ' <span class="m">' + r.reads + ' read' + (r.reads === 1 ? '' : 's') + ', ' + r.clones.length + ' clone' + (r.clones.length === 1 ? '' : 's') + ', best ' + (r.best_identity || 0) + '%</span> ' + tag;
  }

  /* the link window for one DNA entry */
  function openDna(table, id, name) {
    overlay('Sanger runs for ' + name, 'Pick the run that was aligned against this entry, and the clone (pair) that worked');
    VIEW = { mode: 'dna', table: table, id: id, name: name, runs: null, sel: null, clone: '', filter: 'mine', q: '' };
    document.getElementById('sl-body').innerHTML = '<div style="color:#8a7f72;font-size:13px">Loading the runs\u2026</div>';
    api('GET', '/api/sanger-link/runs').then(function (d) { if (!VIEW || VIEW.mode !== 'dna') return; VIEW.runs = d.items || []; var here = VIEW.runs.filter(function (r) { return r.linked && r.linked.table === table && r.linked.id === id; });
      if (here.length) { VIEW.sel = (here.filter(function (r) { return r.worked; })[0] || here[0]).batch_id; var r0 = byId(VIEW.sel); VIEW.clone = r0.worked_clone || (r0.clones.length === 1 ? r0.clones[0].name : ''); }
      else if (!VIEW.runs.some(function (r) { return !r.linked; })) VIEW.filter = 'all';
      drawDna(); }).catch(function (e) { document.getElementById('sl-body').innerHTML = '<div style="color:#b0412f">Could not load the runs: ' + E(errText(e)) + '</div>'; });
  }
  function byId(b) { return (VIEW && VIEW.runs || []).filter(function (r) { return r.batch_id === b; })[0]; }
  function shown() {
    var v = VIEW, q = v.q.toLowerCase();
    return v.runs.filter(function (r) {
      var here = r.linked && r.linked.table === v.table && r.linked.id === v.id;
      if (v.filter === 'mine' && !(here || !r.linked)) return false;
      if (v.filter === 'unlinked' && r.linked) return false;
      if (q && (String(r.ref_name) + ' ' + r.clones.map(function (c) { return c.name; }).join(' ') + ' ' + day(r.created)).toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
  }
  function drawDna() {
    var v = VIEW; if (!v || v.mode !== 'dna') return;
    var list = shown(), here = { table: v.table, id: v.id }, body = document.getElementById('sl-body'), sel = byId(v.sel);
    var h = '<div class="sl-tools"><input type="text" id="sl-q" placeholder="Search runs" value="' + E(v.q) + '" oninput="_sl.q(this.value)" aria-label="Search runs"><select onchange="_sl.filt(this.value)" aria-label="Which runs"><option value="mine"' + (v.filter === 'mine' ? ' selected' : '') + '>This entry\u2019s and unlinked runs</option><option value="unlinked"' + (v.filter === 'unlinked' ? ' selected' : '') + '>Unlinked runs</option><option value="all"' + (v.filter === 'all' ? ' selected' : '') + '>All runs</option></select><span class="m" style="color:#8a7f72;font-size:11.5px">' + list.length + ' shown</span></div>';
    if (!list.length) h += '<div style="color:#8a7f72;font-size:13px;margin:10px 0">No run matches. Use \u201cNew sequencing run\u2026\u201d below to align reads against this entry.</div>';
    list.forEach(function (r) {
      var on = r.batch_id === v.sel;
      h += '<div class="sl-run' + (on ? ' sel' : '') + '"><label><input type="radio" name="sl-run" ' + (on ? 'checked ' : '') + 'onchange="_sl.pick(\'' + r.batch_id + '\')"><span>' + runLine(r, here) + '</span></label>';
      if (on) {
        h += '<div class="sl-cl" role="group" aria-label="Which clone worked">' + r.clones.map(function (c) {
          return '<label><input type="radio" name="sl-clone" value="' + E(c.name) + '"' + (v.clone === c.name ? ' checked' : '') + ' onchange="_sl.cl(this.value)"> ' + E(c.name) + ' <span class="m">' + (c.paired ? 'pair' : 'single read') + ', ' + c.best_identity + '%, ' + c.counted + ' difference' + (c.counted === 1 ? '' : 's') + ' counted</span></label>';
        }).join('') + '</div>';
      }
      h += '</div>';
    });
    body.innerHTML = h;
    var linkedHere = sel && sel.linked && sel.linked.table === v.table && sel.linked.id === v.id;
    var needClone = sel && sel.clones.length > 1 && !v.clone;
    document.getElementById('sl-foot').innerHTML =
      '<button type="button" class="sl-btn" style="margin-right:auto" onclick="_sl.openBatch()" title="Link many older runs to a DNA entry in one go">Batch link older runs\u2026</button>' +
      '<button type="button" class="sl-btn" onclick="_sl.newRun()" title="Go to Sanger with this entry as the reference">New sequencing run\u2026</button>' +
      (linkedHere ? '<button type="button" class="sl-btn" onclick="_sl.unlink()">Unlink</button>' : '') +
      (sel && sel.linked ? '<button type="button" class="sl-btn" onclick="_sl.openSeq(\'' + sel.batch_id + '\')" title="Open this entry with the differences of the worked clone applied"' + (needClone || !sel.worked && !v.clone ? ' disabled' : '') + '>Open as sequenced</button>' : '') +
      '<button type="button" class="sl-btn" onclick="_sl.link(false)"' + (sel ? '' : ' disabled') + '>' + (linkedHere ? 'Linked' : 'Link only') + '</button>' +
      '<button type="button" class="sl-btn pri" onclick="_sl.link(true)"' + (sel && !needClone ? '' : ' disabled') + ' title="' + (needClone ? 'Pick which clone worked' : 'Link it to this entry and mark it worked') + '">Link &amp; mark worked</button>';
  }

  /* the batch linker */
  function openBatch() {
    overlay('Link runs to DNA', 'For runs that have no recorded DNA entry (or the wrong one). Tick runs, then choose the entry they were aligned against');
    VIEW = { mode: 'batch', runs: null, ticked: {}, filter: 'unlinked', q: '' };
    document.getElementById('sl-body').innerHTML = '<div style="color:#8a7f72;font-size:13px">Loading the runs\u2026</div>';
    api('GET', '/api/sanger-link/runs').then(function (d) { if (!VIEW || VIEW.mode !== 'batch') return; VIEW.runs = d.items || []; if (!VIEW.runs.some(function (r) { return !r.linked; })) VIEW.filter = 'all'; drawBatch(); })
      .catch(function (e) { document.getElementById('sl-body').innerHTML = '<div style="color:#b0412f">Could not load the runs: ' + E(errText(e)) + '</div>'; });
  }
  function batchShown() {
    var v = VIEW, q = v.q.toLowerCase();
    return v.runs.filter(function (r) { if (v.filter === 'unlinked' && r.linked) return false; return !q || (String(r.ref_name) + ' ' + day(r.created) + ' ' + (r.linked ? r.linked.name : '')).toLowerCase().indexOf(q) >= 0; });
  }
  function drawBatch() {
    var v = VIEW; if (!v || v.mode !== 'batch') return;
    var list = batchShown(), n = Object.keys(v.ticked).filter(function (k) { return v.ticked[k]; }).length;
    var h = '<div class="sl-tools"><input type="text" placeholder="Search runs" value="' + E(v.q) + '" oninput="_sl.bq(this.value)" aria-label="Search runs"><select onchange="_sl.bfilt(this.value)" aria-label="Which runs"><option value="unlinked"' + (v.filter === 'unlinked' ? ' selected' : '') + '>Unlinked runs</option><option value="all"' + (v.filter === 'all' ? ' selected' : '') + '>All runs</option></select>' +
      '<button type="button" class="sl-btn" onclick="_sl.tickAll(true)">Tick all shown</button><button type="button" class="sl-btn" onclick="_sl.tickAll(false)">Clear</button></div>';
    if (!list.length) h += '<div style="color:#8a7f72;font-size:13px;margin:10px 0">Nothing to show. Every run is linked, or the search matched nothing.</div>';
    list.forEach(function (r) {
      h += '<div class="sl-run' + (v.ticked[r.batch_id] ? ' sel' : '') + '"><label><input type="checkbox" ' + (v.ticked[r.batch_id] ? 'checked ' : '') + 'onchange="_sl.tick(\'' + r.batch_id + '\',this.checked)"><span>' + runLine(r, null) + '</span></label></div>';
    });
    document.getElementById('sl-body').innerHTML = h;
    document.getElementById('sl-foot').innerHTML = '<span style="margin-right:auto;font-size:12px;color:#8a7f72">' + n + ' ticked</span><button type="button" class="sl-btn pri" onclick="_sl.batchGo()"' + (n ? '' : ' disabled') + '>Link ticked runs to\u2026</button>';
  }

  /* ---------- actions ---------- */
  function refreshRuns() { return api('GET', '/api/sanger-link/runs').then(function (d) { if (VIEW) { VIEW.runs = d.items || []; } }); }
  var G = window._sl = {
    close: closeWin, openDna: openDna, openBatch: openBatch, load: load, info: info, verified: verified,
    q: function (v) { VIEW.q = v; drawDna(); var i = document.getElementById('sl-q'); if (i) { i.focus(); i.setSelectionRange(v.length, v.length); } },
    filt: function (v) { VIEW.filter = v; drawDna(); },
    pick: function (b) { VIEW.sel = b; var r = byId(b); VIEW.clone = r.worked_clone || (r.clones.length === 1 ? r.clones[0].name : ''); drawDna(); },
    cl: function (c) { VIEW.clone = c; drawDna(); },
    link: async function (worked) {
      var v = VIEW, r = byId(v.sel); if (!r) return;
      if (r.linked && !(r.linked.table === v.table && r.linked.id === v.id) && !confirm('This run is linked to ' + r.linked.name + '. Move it to ' + v.name + '?')) return;
      try {
        await api('PUT', '/api/sanger-link/batch/' + r.batch_id, { table: v.table, id: v.id, worked: worked ? true : null, clone: v.clone || '' });
        T(worked ? 'Linked to ' + v.name + ' and marked worked' : 'Linked to ' + v.name);
        await refreshRuns(); drawDna(); refreshUi();
      } catch (e) { T('Could not link: ' + errText(e), true); }
    },
    unlink: async function () {
      var v = VIEW, r = byId(v.sel); if (!r) return;
      try { await api('PUT', '/api/sanger-link/batch/' + r.batch_id, { table: '' }); T('Unlinked'); await refreshRuns(); drawDna(); refreshUi(); } catch (e) { T('Could not unlink: ' + errText(e), true); }
    },
    newRun: function () { var v = VIEW; closeWin(); if (typeof navigateWith === 'function') navigateWith('sanger', { type: T2TYPE[v.table], id: v.id }); },
    openSeq: function (b) { var v = VIEW; closeWin(); openAsSequenced(b, v && v.clone); },
    bq: function (v) { VIEW.q = v; drawBatch(); },
    bfilt: function (v) { VIEW.filter = v; drawBatch(); },
    tick: function (b, on) { VIEW.ticked[b] = !!on; drawBatch(); },
    tickAll: function (on) { batchShown().forEach(function (r) { VIEW.ticked[r.batch_id] = !!on; }); drawBatch(); },
    batchGo: function () {
      var ids = Object.keys(VIEW.ticked).filter(function (k) { return VIEW.ticked[k]; }); if (!ids.length) return;
      if (typeof window._dlPick !== 'function') { T('The DNA list is not available here', true); return; }
      window._dlPick({ title: 'Which DNA entry were these ' + ids.length + ' run' + (ids.length === 1 ? '' : 's') + ' aligned against?', types: ['plasmid', 'gblock', 'kitpart', 'part'], multi: false, okLabel: 'Link', onPick: async function (items) {
        var it = items && items[0]; if (!it) return;
        var moved = (VIEW && VIEW.runs || []).filter(function (r) { return ids.indexOf(r.batch_id) >= 0 && r.linked; }).length;
        if (moved && !confirm(moved + ' of the ticked runs are already linked elsewhere. Move them to ' + it.name + '?')) return;
        try {
          var r = await api('POST', '/api/sanger-link/batches', { links: ids.map(function (b) { return { batch_id: b, table: TYPE2T[it.type] || it.type, id: it.id }; }) });
          T('Linked ' + r.linked + ' run' + (r.linked === 1 ? '' : 's') + ' to ' + it.name + (r.failed.length ? ' (' + r.failed.length + ' failed)' : ''), !!r.failed.length);
          VIEW.ticked = {}; await refreshRuns(); drawBatch(); refreshUi();
        } catch (e) { T('Could not link: ' + errText(e), true); }
      } });
    }
  };

  /* open "the sequence as it came back" in Cloning */
  async function openAsSequenced(bid, clone) {
    try {
      var p = await api('POST', '/api/sanger-link/as-sequenced/' + bid, { clone: clone || '', dry_run: true });
      if (p.identical) { T('No counted differences: the sequence came back as the reference'); goCloning(p.type, p.id); return; }
      if (p.exists) { T('Opened the sequenced version made earlier'); goCloning(p.type, p.id); return; }
      var list = (p.changes || []).slice(0, 6).map(function (c) { return (c.kind === 'sub' ? c.ref + String(c.pos) + c.alt : c.kind + ' at ' + c.pos); }).join(', ') + ((p.changes || []).length > 6 ? ', \u2026' : '');
      if (!confirm('Make \u201c' + p.name + '\u201d from clone ' + p.clone + ' (' + p.changes.length + ' difference' + (p.changes.length === 1 ? '' : 's') + ': ' + list + ') and open it in Cloning?\n\nThe original entry is not changed. The new entry marks each difference on the map.')) return;
      var r = await api('POST', '/api/sanger-link/as-sequenced/' + bid, { clone: clone || '' });
      T('Made ' + r.name); if (typeof _clLoadSequences === 'function') { try { await _clLoadSequences(); } catch (e) { /* the list refreshes next visit */ } }
      goCloning(r.type, r.id);
    } catch (e) { T(errText(e), true); }
  }
  function goCloning(type, id) {
    if (typeof S !== 'undefined' && S.view === 'cloning' && typeof _clSelectSequence === 'function') _clSelectSequence(type, id);
    else if (typeof navigateWith === 'function') navigateWith('cloning', { type: type, id: id });
  }

  /* ---------- the DNA manager: badge, chip ---------- */
  function decorate() {
    if (!ST) return;
    css();
    [].forEach.call(document.querySelectorAll('#dna-table-area tbody tr'), function (tr) {
      var cb = tr.querySelector('input[type=checkbox][onchange*="_dnaToggleSel"]'); if (!cb) return;
      var m = /_dnaToggleSel\('(\w+)',(\d+)\)/.exec(cb.getAttribute('onchange') || ''); if (!m || !TAB2T[m[1]]) return;
      var table = TAB2T[m[1]], id = +m[2], cell = tr.querySelector('.dna-cell-name'); if (!cell || cell.querySelector('.sl-b')) return;
      var name = cell.textContent.trim(), i = info(table, id), b = document.createElement('span');
      b.className = 'sl-b ' + (i && i.worked ? 'on' : 'add'); b.setAttribute('role', 'button'); b.tabIndex = 0;
      b.textContent = i && i.worked ? '\u2713 Sanger' : '+ Sanger';
      b.title = i && i.worked ? 'A Sanger run worked (' + day(i.last_worked) + '). Click to see or change the runs linked to this entry' : 'Link a sequencing run to this entry';
      var go = function (e) { e.stopPropagation(); e.preventDefault(); openDna(table, id, name); };
      b.addEventListener('click', go); b.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') go(e); });
      cell.appendChild(b);
    });
  }
  function redecorate() { [].forEach.call(document.querySelectorAll('#dna-table-area .sl-b'), function (b) { b.remove(); }); decorate(); if (typeof _dnaRenderTable === 'function' && document.getElementById('dna-table-area') && typeof _dna !== 'undefined' && _dna.chips && _dna.chips[_dna.tab] && _dna.chips[_dna.tab].sgVerified) _dnaRenderTable(); }
  function wrap(name, make) { if (typeof window[name] !== 'function') { if (window.console) console.warn('sanger-link: ' + name + ' not found, that part is not installed'); return false; } window[name] = make(window[name]); return true; }

  if (typeof _DNA_CHIPS !== 'undefined' && Array.isArray(_DNA_CHIPS) && !_DNA_CHIPS.some(function (c) { return c.key === 'sgVerified'; })) _DNA_CHIPS.push({ key: 'sgVerified', label: 'Sanger verified', skip: 'primers' });
  wrap('_dnaChipTest', function (o) { return function (tab, key, item, boxed) { if (key === 'sgVerified') return verified(TAB2T[tab] || tab, item.id); return o.apply(this, arguments); }; });
  /* The DNA manager draws its tables in several ways (the first draw does not go through _dnaRenderTable), so watch for the table area instead of wrapping one function. decorate() is idempotent. */
  var obsT = null, loading = false;
  function onDom() {
    obsT = null;
    if (!document.getElementById('dna-table-area')) return;
    if (!ST) { if (!loading) { loading = true; load().then(function () { loading = false; decorate(); }); } return; }
    decorate();
    if (Date.now() - STAT_AT > 30000 && !loading) { loading = true; load().then(function () { loading = false; redecorate(); }); }
  }
  try { new MutationObserver(function () { if (!obsT) obsT = setTimeout(onDom, 60); }).observe(document.body, { childList: true, subtree: true }); } catch (e) { if (window.console) console.warn('sanger-link: no DOM observer', e); }

  /* ---------- Cloning: the strip ---------- */
  function strip() {
    try {
      var old = document.getElementById('sl-strip'); if (old) old.remove();
      if (typeof _clTabs === 'undefined' || typeof _clActiveTab === 'undefined' || _clActiveTab < 0 || !_clTabs[_clActiveTab] || typeof S === 'undefined' || S.view !== 'cloning') return;
      var tab = _clTabs[_clActiveTab], table = TYPE2T[tab.type]; if (!table) return;
      if (!ST) { load().then(strip); return; }
      var i = info(table, tab.id), host = document.querySelector('.cl-tab-strip'); if (!i || !host) return;
      css();
      var d = document.createElement('div'); d.id = 'sl-strip'; var last = i.worked_batches[0];
      if (i.worked) {
        d.innerHTML = '<span><b>\u2713 Sanger verified</b> ' + E(day(i.last_worked)) + (last && last.clone ? ' (clone ' + E(last.clone) + ')' : '') + (i.worked > 1 ? ' \u00b7 ' + i.worked + ' runs worked' : '') + '</span>' +
          '<button type="button" class="sl-btn" id="sl-open-seq" title="Open this entry with the differences the worked clone showed, as a new entry">Open as sequenced</button><button type="button" class="sl-btn" id="sl-runs">Runs\u2026</button>';
      } else {
        d.className = 'none'; d.innerHTML = '<span>Sanger: ' + i.batches + ' run' + (i.batches === 1 ? '' : 's') + ' linked, none marked worked</span><button type="button" class="sl-btn" id="sl-runs">Runs\u2026</button>';
      }
      host.insertAdjacentElement('afterend', d);
      var ob = document.getElementById('sl-open-seq'); if (ob) ob.onclick = function () { openAsSequenced(last.batch_id, last.clone); };
      document.getElementById('sl-runs').onclick = function () { openDna(table, tab.id, tab.name); };
    } catch (e) { if (window.console) console.warn('sanger-link strip:', e); }
  }
  wrap('_clRender', function (o) { return function () { var r = o.apply(this, arguments); strip(); return r; }; });

  /* ---------- the Sanger page: a bar, and linking when a run is marked worked ---------- */
  wrap('renderSanger', function (o) { return async function (el) {
    var r = await o.apply(this, arguments);
    try {
      if (typeof SG !== 'undefined' && SG.view && SG.view !== 'list') return r;
      await load(); css();
      var old = el.querySelector('.sl-sgbar'); if (old) old.remove();
      if (UNLINKED > 0) {
        var d = document.createElement('div'); d.className = 'sl-sgbar'; d.innerHTML = '<span>' + UNLINKED + ' run' + (UNLINKED === 1 ? ' is' : 's are') + ' not linked to a DNA entry.</span><button type="button" class="sl-btn" onclick="_sl.openBatch()">Link runs to DNA\u2026</button>';
        el.insertBefore(d, el.firstChild);
      }
    } catch (e) { if (window.console) console.warn('sanger-link bar:', e); }
    return r;
  }; });
  if (typeof registerView === 'function' && typeof renderSanger === 'function') registerView('sanger', renderSanger, { wide: true });     // the view table holds the function it was given, so give it the wrapped one
  wrap('sgToggleWorked', function (o) { return async function (bid, clone) {
    var r = await o.apply(this, arguments);
    try {
      var l = await api('GET', '/api/sanger-link/batch/' + bid), s = await api('GET', '/api/sanger/batch/' + bid + '/summary');
      if (s.worked && !l.linked && typeof window._dlPick === 'function' && confirm('Marked as worked. Link this run to the DNA entry you aligned it against?')) {
        window._dlPick({ title: 'Which DNA entry was this run aligned against?', types: ['plasmid', 'gblock', 'kitpart', 'part'], multi: false, okLabel: 'Link', onPick: async function (items) {
          var it = items && items[0]; if (!it) return;
          try { await api('PUT', '/api/sanger-link/batch/' + bid, { table: TYPE2T[it.type] || it.type, id: it.id }); T('Linked to ' + it.name); refreshUi(); } catch (e) { T('Could not link: ' + errText(e), true); }
        } });
      } else if (l.linked) { refreshUi(); }
    } catch (e) { /* the run is marked worked either way */ }
    return r;
  }; });

  load();
})();
/* END (sanger-link) */
