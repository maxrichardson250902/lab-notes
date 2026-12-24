// Global fold launcher — a floating window, callable from anywhere.
//
//   window.openFoldLauncher()                                  empty
//   window.openFoldLauncher({sequence:'MKT...', label:'x'})     prefilled
//   window.openFoldLauncher({dnaKind:'plasmid', dnaId:12,
//                            start:401, end:883, strand:1})     region
//
// Alt+F toggles it.
//
// The body is an ENTITY LIST, the same shape as the AlphaFold server: each
// row is a type, a copy count and a payload. Boltz 2 takes polymers as
// `sequence` blocks and small molecules as a `ligand` block carrying either
// a CCD code or SMILES, so ions and cofactors are ligands — there is no
// separate ion type, which is why "Ion" here is just a CCD row with a
// shortlist of common codes.
//
// What the run IS follows from the list rather than a mode switch:
// one protein x1 is a monomer, x2 a self-dock, xN an oligomer, and two or
// more distinct entities a cofold.

var _fl = {
  open: false, busy: false, note: '',
  entities: [],
  tab: 'library',          // library | dna | paste
  q: '', targets: null, dna: null,
  x: null, y: null, w: 860, h: 620,
  _qt: null
};

// Live mode: while the window is open on the Cloning page, each new
// highlight replaces the live chain rather than piling up new ones. Off
// by default — a launcher that silently rewrites a tray you have built up
// would be worse than one you have to click.
var _flLive = { on: false, index: -1, last: '' };

var _FL_TYPES = [
  ['protein', 'Protein'],
  ['dna',     'DNA'],
  ['rna',     'RNA'],
  ['ion',     'Ion'],
  ['ccd',     'CCD code'],
  ['smiles',  'SMILES']
];

// CCD codes for the ions and cofactors that come up most; anything else can
// be typed into a CCD row directly.
var _FL_IONS = [
  ['FE2', 'Fe(II)'], ['FE', 'Fe(III)'], ['ZN', 'Zn(II)'], ['MG', 'Mg(II)'],
  ['CA', 'Ca(II)'], ['MN', 'Mn(II)'], ['CU', 'Cu(II)'], ['NI', 'Ni(II)'],
  ['K', 'K(I)'], ['NA', 'Na(I)'], ['CO', 'Co(II)'], ['CL', 'Chloride']
];

var _FL_COFACTORS = [
  ['AKG', '2-oxoglutarate'], ['SAH', 'S-adenosyl-homocysteine'],
  ['SAM', 'S-adenosyl-methionine'], ['ATP', 'ATP'], ['ADP', 'ADP'],
  ['NAD', 'NAD'], ['NAP', 'NADP'], ['FAD', 'FAD'], ['HEM', 'Heme B'],
  ['GTP', 'GTP'], ['PLP', 'Pyridoxal phosphate']
];

function openFoldLauncher(opts) {
  opts = opts || {};
  _fl.open = true;
  _fl.busy = false;
  _fl.note = '';
  _flRender();
  _flLoadTargets();
  if (opts.sequence) {
    _flAdd({ type: 'protein', sequence: opts.sequence, label: opts.label || 'pasted' });
  } else if (opts.dnaKind && opts.dnaId) {
    _fl.tab = 'dna';
    _flPickDna(opts.dnaKind, opts.dnaId).then(function() {
      if (opts.start && opts.end) _flTranslateRegion(opts.start, opts.end, opts.strand || 1, true);
    });
  }
}
window.openFoldLauncher = openFoldLauncher;

function _flClose() {
  _fl.open = false;
  var el = document.getElementById('fl-win');
  if (el) el.remove();
  document.removeEventListener('keydown', _flKey);
}

function _flKey(e) { if (e.key === 'Escape') _flClose(); }

/* ── entities ─────────────────────────────────────────────────────────── */
function _flAdd(ent) {
  ent = ent || {};
  _fl.entities.push({
    type: ent.type || 'protein',
    sequence: ent.sequence || '',
    ccd: ent.ccd || '',
    smiles: ent.smiles || '',
    copies: Math.max(1, Math.min(8, Number(ent.copies) || 1)),
    label: ent.label || '',
    protein_id: ent.protein_id || null
  });
  _fl.note = '';
  _flRender();
}

function _flTotal() {
  return _fl.entities.reduce(function(n, e) { return n + (Number(e.copies) || 1); }, 0);
}

// The run type is derived, never chosen.
function _flRunKind() {
  var ents = _fl.entities;
  if (!ents.length) return 'nothing yet';
  var polymers = ents.filter(function(e) { return e.type !== 'ion' && e.type !== 'ccd' && e.type !== 'smiles'; });
  var ligands = ents.length - polymers.length;
  var total = _flTotal();
  var kind;
  if (polymers.length === 0) kind = 'ligands only';
  else if (polymers.length === 1) {
    var c = Number(polymers[0].copies) || 1;
    kind = c === 1 ? 'monomer' : (c === 2 ? 'self-dock (\u00d72)' : c + '\u00d7 homo-oligomer');
  } else kind = 'cofold, ' + polymers.length + ' distinct chains';
  if (ligands) kind += ' + ' + ligands + ' ligand' + (ligands === 1 ? '' : 's');
  return kind + ' \u00b7 ' + total + ' of 8';
}

/* ── render ───────────────────────────────────────────────────────────── */
function _flRender() {
  // The Boltz page hosts the same builder inline; keep it in step whether
  // or not the floating window is open.
  _flRenderInline();
  if (!_fl.open) return;
  var el = document.getElementById('fl-win');
  if (!el) {
    el = document.createElement('div');
    el.id = 'fl-win';
    document.body.appendChild(el);
    el.addEventListener('click', _flClick);
    el.addEventListener('input', _flInput);
    el.addEventListener('change', _flChange);
    document.addEventListener('keydown', _flKey);
    if (_fl.x === null) {
      _fl.w = Math.min(880, Math.round(window.innerWidth * 0.92));
      _fl.h = Math.min(640, Math.round(window.innerHeight * 0.86));
      _fl.x = Math.round((window.innerWidth - _fl.w) / 2);
      _fl.y = Math.round((window.innerHeight - _fl.h) / 2);
    }
  }
  el.style.left = _fl.x + 'px';
  el.style.top = _fl.y + 'px';
  el.style.width = _fl.w + 'px';
  el.style.height = _fl.h + 'px';

  var h = '<div class="fl-h" data-act="fl-drag"><span class="fl-t">\u2698 Fold with Boltz</span>' +
          '<span class="fl-kind">' + esc(_flRunKind()) + '</span>' +
          '<span class="fl-sp"></span>' +
          '<button class="fl-x" data-act="fl-close">\u00d7</button></div>';
  h += '<div class="fl-b">' + _flBodyHTML();

  h += '</div>';


  h += '<div class="fl-f">';
  h += '<span class="muted fl-hint">' + esc(_flRunKind()) + '</span><span class="fl-sp"></span>';
  h += '<button class="fl-btn" data-act="fl-close">Cancel</button>';
  h += '<button class="fl-go" data-act="fl-submit"' +
       (_fl.entities.length && !_fl.busy ? '' : ' disabled') + '>' +
       (_fl.busy ? 'Submitting\u2026' : 'Continue and submit') + '</button>';
  h += '</div><div class="fl-rz" data-act="fl-resize"></div>';

  el.innerHTML = h + _flStyles();
  _flBindDrag(el);
}


/* The entity builder, shared by the floating window and the Boltz page so
   there is one implementation of the AlphaFold-style list. */
function _flBodyHTML() {
  var h = '';
  h += '<div class="fl-ents">';
  if (!_fl.entities.length) {
    h += '<div class="fl-empty">Nothing to fold yet. Add an entity below, or pick a sequence from the library.</div>';
  }
  _fl.entities.forEach(function(e, i) { h += _flEntityHTML(e, i); });
  h += '</div>';

  h += '<div class="fl-addrow">';
  h += '<button class="fl-add" data-act="fl-add" data-type="protein">+ Add entity</button>';
  if (typeof _cl !== 'undefined' && _cl && _cl.parsed) {
    h += '<label class="fl-check fl-livebox"><input type="checkbox" id="fl-live"' +
         (_flLive.on ? ' checked' : '') + '> Follow the Cloning highlight</label>';
    if (_flLive.on) h += '<span class="muted fl-hint">Each new selection replaces the live chain.</span>';
  }
  h += '<span class="muted fl-hint">Ions and cofactors are ligands \u2014 Boltz has no separate ion type.</span>';
  h += '</div>';

  h += _flPickerHTML();

  h += '<div class="fl-params">';
  h += '<label class="fl-mini">Recycles<input id="fl-recycle" class="fl-in fl-num" type="number" min="0" max="10" value="3"></label>';
  h += '<label class="fl-mini">Samples<input id="fl-samples" class="fl-in fl-num" type="number" min="1" max="20" value="1"></label>';
  h += '<label class="fl-mini">Seed<input id="fl-seed" class="fl-in fl-num" type="number" min="0" value="42"></label>';
  h += '<label class="fl-check"><input type="checkbox" id="fl-msa" checked> Use MSA</label>';
  h += '<label class="fl-mini fl-grow">Job name<input id="fl-name" class="fl-in" placeholder="auto"></label>';
  h += '</div>';

  if (_fl.note) h += '<div class="fl-note">' + esc(_fl.note) + '</div>';
  return h;
}

// Render the builder into an inline host (the Boltz page). Same state and
// the same handlers as the window.
function _flRenderInline() {
  var host = document.getElementById('fl-inline');
  if (!host) return;
  host.innerHTML = _flBodyHTML() + _flStyles();
  if (!host._flBound) {
    host.addEventListener('click', _flClick);
    host.addEventListener('input', _flInput);
    host.addEventListener('change', _flChange);
    host._flBound = true;
  }
  var kind = document.getElementById('fl-inline-kind');
  if (kind) kind.textContent = _flRunKind();
  var go = document.getElementById('fl-inline-go');
  if (go) go.disabled = !_fl.entities.length || _fl.busy;
}

function _flEntityHTML(e, i) {
  var h = '<div class="fl-ent" data-i="' + i + '">';
  h += '<span class="fl-grip">\u283f</span>';
  h += '<select class="fl-in fl-type" data-fl="type" data-i="' + i + '">';
  _FL_TYPES.forEach(function(t) {
    h += '<option value="' + t[0] + '"' + (e.type === t[0] ? ' selected' : '') + '>' + t[1] + '</option>';
  });
  h += '</select>';
  h += '<label class="fl-copies">Copies<input class="fl-in fl-num" type="number" min="1" max="8" value="' +
       (e.copies || 1) + '" data-fl="copies" data-i="' + i + '"></label>';

  h += '<div class="fl-payload">';
  if (e.type === 'ion' || e.type === 'ccd') {
    var list = e.type === 'ion' ? _FL_IONS : _FL_COFACTORS;
    h += '<div class="fl-row">';
    h += '<input class="fl-in fl-code" placeholder="CCD code" value="' + esc(e.ccd || '') +
         '" data-fl="ccd" data-i="' + i + '" maxlength="5">';
    h += '<select class="fl-in" data-fl="ccdpick" data-i="' + i + '"><option value="">common\u2026</option>';
    list.forEach(function(c) {
      h += '<option value="' + c[0] + '"' + (e.ccd === c[0] ? ' selected' : '') + '>' + c[0] + ' \u2014 ' + c[1] + '</option>';
    });
    h += '</select></div>';
    h += '<div class="muted fl-hint">A Chemical Component Dictionary code, as on the PDB.</div>';
  } else if (e.type === 'smiles') {
    h += '<input class="fl-in fl-wide" placeholder="SMILES, e.g. N[C@@H](Cc1ccc(O)cc1)C(=O)O" value="' +
         esc(e.smiles || '') + '" data-fl="smiles" data-i="' + i + '">';
  } else {
    var ph = e.type === 'protein' ? 'Amino acid sequence' :
             (e.type === 'dna' ? 'DNA sequence (ACGTN)' : 'RNA sequence (ACGUN)');
    h += '<textarea class="fl-in fl-seq" rows="3" placeholder="' + ph + '" data-fl="sequence" data-i="' + i + '" spellcheck="false">' +
         esc(e.sequence || '') + '</textarea>';
    var n = (e.sequence || '').replace(/\s/g, '').length;
    h += '<div class="muted fl-hint">' + (e.label ? esc(e.label) + ' \u00b7 ' : '') + n +
         (e.type === 'protein' ? ' aa' : ' nt') +
         (e.protein_id ? ' \u00b7 linked to the library, the model will attach automatically' : '') + '</div>';
  }
  h += '</div>';
  h += '<button class="fl-x" data-act="fl-del" data-i="' + i + '" title="Remove">\u00d7</button>';
  h += '</div>';
  return h;
}

/* ── pickers ──────────────────────────────────────────────────────────── */
function _flPickerHTML() {
  var h = '<div class="fl-pick"><div class="fl-tabs">';
  [['library', 'Protein library'], ['dna', 'DNA manager'], ['paste', 'Paste']].forEach(function(t) {
    h += '<button class="fl-tab' + (_fl.tab === t[0] ? ' on' : '') + '" data-act="fl-tab" data-val="' + t[0] + '">' + t[1] + '</button>';
  });
  h += '<span class="fl-sp"></span>';
  if (_fl.tab !== 'paste') h += '<input id="fl-q" class="fl-in fl-q" placeholder="Search\u2026" value="' + esc(_fl.q) + '">';
  h += '</div><div class="fl-pick-b">';

  if (_fl.tab === 'paste') {
    h += '<textarea id="fl-paste" class="fl-in fl-seq" rows="4" placeholder="Paste a protein or DNA sequence. DNA is detected and translated." spellcheck="false"></textarea>';
    h += '<div class="fl-row" style="margin-top:.4rem">';
    h += '<button class="fl-btn" data-act="fl-paste-add" data-as="auto">Add (detect)</button>';
    h += '<button class="fl-btn" data-act="fl-paste-add" data-as="protein">Add as protein</button>';
    h += '<button class="fl-btn" data-act="fl-paste-add" data-as="dna">Add as DNA (translate)</button>';
    h += '<button class="fl-btn" data-act="fl-paste-add" data-as="dnaraw">Add as DNA chain (no translation)</button>';
    h += '</div>';
  } else if (_fl.tab === 'library') {
    var ps = (_fl.targets && _fl.targets.proteins) || [];
    if (!ps.length) h += '<div class="muted fl-hint">No proteins match.</div>';
    ps.slice(0, 40).forEach(function(p) {
      h += '<button class="fl-item" data-act="fl-pick-protein" data-id="' + p.id + '"' +
           (p.has_sequence ? '' : ' disabled title="No translated sequence"') + '>' +
           '<i style="background:' + (p.colour || '#8a7f72') + '"></i>' +
           '<span class="fl-item-n">' + esc(p.name || ('#' + p.id)) + '</span>' +
           '<span class="muted">' + (p.aa_len ? p.aa_len + ' aa' : 'no sequence') +
           (p.project ? ' \u00b7 ' + esc(p.project) : '') + '</span></button>';
    });
  } else {
    if (_fl.dna) h += _flDnaDetailHTML();
    else h += _flDnaListHTML();
  }
  h += '</div></div>';
  return h;
}

// Grouped by record kind with counts, the same shape as the Cloning
// library picker, so picking DNA looks the same wherever you do it.
var _FL_DNA_GROUPS = [
  ['plasmid', 'Plasmids', '#8a7f72'],
  ['kitpart', 'Kit parts', '#8E44AD'],
  ['gblock',  'gBlocks',  '#5b7a5e'],
  ['part',    'Parts',    '#2f7fb8']
];

function _flDnaListHTML() {
  var all = (_fl.targets && _fl.targets.dna) || [];
  if (!all.length) return '<div class="muted fl-hint">No DNA records match.</div>';
  var h = '';
  _FL_DNA_GROUPS.forEach(function(g) {
    var rows = all.filter(function(d) { return (d.kind || '') === g[0]; });
    if (!rows.length) return;
    h += '<div class="fl-grp" style="--gc:' + g[2] + '">' + g[1] + ' (' + rows.length + ')</div>';
    rows.slice(0, 60).forEach(function(d) {
      h += '<button class="fl-item" data-act="fl-pick-dna" data-kind="' + esc(d.kind) + '" data-id="' + d.id + '">' +
           '<span class="fl-item-n">' + esc(d.name || ('#' + d.id)) + '</span>';
      var meta = [];
      if (d.project) meta.push(d.project);
      meta.push('#' + d.id);
      h += '<span class="muted">' + esc(meta.join(' \u00b7 ')) + '</span></button>';
    });
  });
  // Anything whose kind is not one of the four above still needs showing.
  var other = all.filter(function(d) {
    return !_FL_DNA_GROUPS.some(function(g) { return g[0] === (d.kind || ''); });
  });
  if (other.length) {
    h += '<div class="fl-grp" style="--gc:#8a7f72">Other (' + other.length + ')</div>';
    other.slice(0, 40).forEach(function(d) {
      h += '<button class="fl-item" data-act="fl-pick-dna" data-kind="' + esc(d.kind) + '" data-id="' + d.id + '">' +
           '<span class="fl-item-n">' + esc(d.name || ('#' + d.id)) + '</span>' +
           '<span class="muted">' + esc(d.kind || '') + ' #' + d.id + '</span></button>';
    });
  }
  return h || '<div class="muted fl-hint">No DNA records match.</div>';
}

function _flDnaDetailHTML() {
  var d = _fl.dna;
  var h = '<div class="fl-row"><button class="fl-btn" data-act="fl-dna-back">\u2190 All records</button>';
  h += '<strong>' + esc(d.name || '') + '</strong><span class="muted">' + d.length + ' bp' +
       (d.circular ? ' \u00b7 circular' : '') + '</span></div>';
  if ((d.cds || []).length) {
    h += '<div class="fl-sub">Annotated coding sequences</div>';
    d.cds.forEach(function(f, i) {
      h += '<button class="fl-item" data-act="fl-cds" data-i="' + i + '">' +
           '<span class="fl-item-n">' + esc(f.name || 'CDS') + '</span>' +
           '<span class="muted">' + f.start + '\u2013' + f.end + ' (' + (f.strand === -1 ? '\u2212' : '+') + ') \u00b7 ' + f.aa_len + ' aa</span></button>';
    });
  } else {
    h += '<div class="muted fl-hint">No annotated CDS features.</div>';
  }
  h += '<div class="fl-sub">Region</div><div class="fl-row">';
  h += '<input id="fl-rs" class="fl-in fl-num" type="number" min="1" placeholder="start" value="1">';
  h += '<input id="fl-re" class="fl-in fl-num" type="number" min="1" placeholder="end" value="' + d.length + '">';
  h += '<select id="fl-rstrand" class="fl-in"><option value="1">+ strand</option><option value="-1">\u2212 strand</option></select>';
  h += '<button class="fl-btn" data-act="fl-region">Translate &amp; add</button>';
  h += '<button class="fl-btn" data-act="fl-dnachain">Add as DNA chain</button>';
  h += '</div>';
  return h;
}

/* ── data ─────────────────────────────────────────────────────────────── */
async function _flLoadTargets() {
  try {
    _fl.targets = await api('GET', '/api/protein/fold-targets?q=' + encodeURIComponent(_fl.q || ''));
  } catch (e) {
    _fl.targets = { proteins: [], dna: [] };
    _fl.note = 'Could not load the library: ' + apiErr(e).message;
  }
  _flRender();
}

async function _flPickDna(kind, id) {
  try {
    _fl.dna = await api('GET', '/api/protein/dna/' + encodeURIComponent(kind) + '/' + id + '/sequence');
    _fl.tab = 'dna';
  } catch (e) {
    _fl.dna = null;
    _fl.note = 'Could not load that record: ' + apiErr(e).message;
  }
  _flRender();
}

async function _flTranslateRegion(start, end, strand, quiet) {
  var d = _fl.dna;
  if (!d) return;
  try {
    var r = await api('GET', '/api/protein/dna/' + encodeURIComponent(d.kind) + '/' + d.id +
      '/translate?coding_start=' + start + '&coding_end=' + end + '&strand=' + strand);
    var tr = r.translation || {};
    if (!tr.ok) { _fl.note = (tr.warnings || ['Could not translate'])[0]; _flRender(); return; }
    _flAdd({ type: 'protein', sequence: tr.protein,
             label: (d.name || d.kind) + ' ' + start + '-' + end + (Number(strand) === -1 ? ' (\u2212)' : '') });
    if ((tr.warnings || []).length && !quiet) _fl.note = tr.warnings[0];
  } catch (e) { _fl.note = 'Translate failed: ' + apiErr(e).message; _flRender(); }
}

async function _flSubmit() {
  if (!_fl.entities.length) return;
  _fl.busy = true; _flRender();
  var params = {
    recycle: Number((document.getElementById('fl-recycle') || {}).value) || 3,
    diffusion_samples: Number((document.getElementById('fl-samples') || {}).value) || 1,
    seed: Number((document.getElementById('fl-seed') || {}).value) || 42,
    use_msa: !!(document.getElementById('fl-msa') || {}).checked,
    copies: _flTotal(),
    intent: _flRunKind()
  };
  var chains = _fl.entities.map(function(e) {
    // ion and ccd are UI conveniences; both are ligands to Boltz.
    var t = (e.type === 'ion' || e.type === 'ccd') ? 'ligand' : (e.type === 'smiles' ? 'ligand' : e.type);
    return { type: t, sequence: e.sequence, ccd: e.ccd, smiles: e.smiles,
             copies: e.copies, label: e.label };
  });
  var name = ((document.getElementById('fl-name') || {}).value || '').trim();
  var body = { chains: chains, parameters: params, source: 'protein', name: name || undefined };
  var polymers = _fl.entities.filter(function(e) { return e.protein_id; });
  // A single library protein keeps its link so the model auto-attaches.
  if (polymers.length === 1 && _fl.entities.length === 1) body.protein_id = polymers[0].protein_id;
  try {
    var job = await api('POST', '/api/boltz/submit', body);
    toast(job.dispatched ? 'Submitted and dispatched to the 3090' : 'Queued locally');
    _fl.entities = [];
    if (_fl.open) _flClose(); else _flRenderInline();
    if (typeof renderBoltz === 'function' && document.querySelector('.bz-page')) {
      renderBoltz(document.getElementById('content'));
    }
    if (typeof renderProtein === 'function' && document.getElementById('pr-root')) {
      try { _pr.boltzJobs = (await api('GET', '/api/boltz/jobs')).items || []; } catch (e) {}
      renderProtein(document.getElementById('content'));
    }
  } catch (e) {
    _fl.busy = false;
    _fl.note = 'Submit failed: ' + apiErr(e).message;
    _flRender();
  }
}

/* ── events ───────────────────────────────────────────────────────────── */
function _flInput(ev) {
  var t = ev.target, i = Number(t.getAttribute('data-i'));
  var k = t.getAttribute('data-fl');
  if (t.id === 'fl-q') {
    _fl.q = t.value;
    clearTimeout(_fl._qt);
    _fl._qt = setTimeout(_flLoadTargets, 220);
    return;
  }
  if (!k || !_fl.entities[i]) return;
  // Mutate state without re-rendering, or the field would lose focus on
  // every keystroke.
  if (k === 'copies') {
    _fl.entities[i].copies = Math.max(1, Math.min(8, Number(t.value) || 1));
    var kd = document.querySelector('.fl-kind');
    if (kd) kd.textContent = _flRunKind();
  } else if (k === 'sequence') {
    _fl.entities[i].sequence = t.value;
  } else if (k === 'ccd') {
    _fl.entities[i].ccd = t.value.toUpperCase();
  } else if (k === 'smiles') {
    _fl.entities[i].smiles = t.value;
  }
}

function _flChange(ev) {
  var t = ev.target, i = Number(t.getAttribute('data-i'));
  var k = t.getAttribute('data-fl');
  if (t.id === 'fl-live') {
    _flLive.on = !!t.checked;
    _flLive.index = -1;
    _flLive.last = '';
    if (_flLive.on) _flSyncFromCloning(true);
    else _flRender();
    return;
  }
  if (k === 'type' && _fl.entities[i]) { _fl.entities[i].type = t.value; _flRender(); }
  else if (k === 'ccdpick' && _fl.entities[i] && t.value) { _fl.entities[i].ccd = t.value; _flRender(); }
}

function _flClick(ev) {
  var btn = ev.target.closest('[data-act]');
  if (!btn) return;
  var act = btn.getAttribute('data-act');
  var i = Number(btn.getAttribute('data-i'));
  if (act === 'fl-close') _flClose();
  else if (act === 'fl-add') _flAdd({ type: 'protein' });
  else if (act === 'fl-del') { _fl.entities.splice(i, 1); _flRender(); }
  else if (act === 'fl-tab') { _fl.tab = btn.getAttribute('data-val'); _fl.dna = null; _flRender(); }
  else if (act === 'fl-dna-back') { _fl.dna = null; _flRender(); }
  else if (act === 'fl-pick-dna') _flPickDna(btn.getAttribute('data-kind'), btn.getAttribute('data-id'));
  else if (act === 'fl-pick-protein') {
    var id = Number(btn.getAttribute('data-id'));
    api('POST', '/api/protein/fold-resolve', { type: 'protein', id: id })
      .catch(function() { return api('GET', '/api/protein/proteins'); })
      .then(function(r) {
        if (r && r.protein) _flAdd({ type: 'protein', sequence: r.protein, label: r.label, protein_id: id });
        else {
          var p = ((_fl.targets && _fl.targets.proteins) || []).filter(function(x) { return x.id === id; })[0];
          _fl.note = 'Could not resolve ' + ((p && p.name) || id);
          _flRender();
        }
      });
  }
  else if (act === 'fl-cds') {
    var f = (_fl.dna.cds || [])[i];
    if (f) _flAdd({ type: 'protein', sequence: f.protein,
                    label: (_fl.dna.name || '') + ' ' + (f.name || 'CDS') });
  }
  else if (act === 'fl-region') {
    _flTranslateRegion(Number((document.getElementById('fl-rs') || {}).value) || 1,
                       Number((document.getElementById('fl-re') || {}).value) || _fl.dna.length,
                       Number((document.getElementById('fl-rstrand') || {}).value) || 1);
  }
  else if (act === 'fl-dnachain') {
    var s = Number((document.getElementById('fl-rs') || {}).value) || 1;
    var e2 = Number((document.getElementById('fl-re') || {}).value) || _fl.dna.length;
    _flAdd({ type: 'dna', sequence: (_fl.dna.sequence || '').slice(s - 1, e2),
             label: (_fl.dna.name || '') + ' ' + s + '-' + e2 });
  }
  else if (act === 'fl-paste-add') {
    var raw = ((document.getElementById('fl-paste') || {}).value || '').replace(/\s/g, '');
    if (!raw) { _fl.note = 'Nothing pasted'; _flRender(); return; }
    var as = btn.getAttribute('data-as');
    if (as === 'auto') {
      var letters = raw.toUpperCase().replace(/[^A-Z]/g, '');
      var acgt = (letters.match(/[ACGTUN]/g) || []).length;
      as = (letters.length && acgt / letters.length > 0.9) ? 'dna' : 'protein';
    }
    if (as === 'protein') _flAdd({ type: 'protein', sequence: raw.toUpperCase(), label: 'pasted' });
    else if (as === 'dnaraw') _flAdd({ type: 'dna', sequence: raw.toUpperCase(), label: 'pasted DNA' });
    else {
      api('POST', '/api/boltz/translate', { dna_sequence: raw })
        .then(function(r) { _flAdd({ type: 'protein', sequence: r.protein, label: 'pasted DNA, translated' }); })
        .catch(function() {
          _fl.note = 'Could not translate that DNA. Add it as a DNA chain instead, or paste the protein.';
          _flRender();
        });
    }
  }
  else if (act === 'fl-submit') _flSubmit();
}

function _flBindDrag(el) {
  var head = el.querySelector('[data-act="fl-drag"]');
  if (head) head.addEventListener('mousedown', function(ev) {
    if (ev.target.closest('button')) return;
    var ox = ev.clientX - _fl.x, oy = ev.clientY - _fl.y;
    function move(e) {
      _fl.x = Math.max(0, Math.min(window.innerWidth - 160, e.clientX - ox));
      _fl.y = Math.max(0, Math.min(window.innerHeight - 40, e.clientY - oy));
      el.style.left = _fl.x + 'px'; el.style.top = _fl.y + 'px';
    }
    function up() { document.removeEventListener('mousemove', move); document.removeEventListener('mouseup', up); }
    document.addEventListener('mousemove', move);
    document.addEventListener('mouseup', up);
    ev.preventDefault();
  });
  var rz = el.querySelector('[data-act="fl-resize"]');
  if (rz) rz.addEventListener('mousedown', function(ev) {
    var x0 = ev.clientX, y0 = ev.clientY, w0 = _fl.w, h0 = _fl.h;
    function move(e) {
      _fl.w = Math.max(520, w0 + (e.clientX - x0));
      _fl.h = Math.max(360, h0 + (e.clientY - y0));
      el.style.width = _fl.w + 'px'; el.style.height = _fl.h + 'px';
    }
    function up() { document.removeEventListener('mousemove', move); document.removeEventListener('mouseup', up); }
    document.addEventListener('mousemove', move);
    document.addEventListener('mouseup', up);
    ev.preventDefault();
  });
}

/* Alt+F from anywhere. Alt+P is the primer panel and Alt+B the Boltz dock,
   so F is free. */
document.addEventListener('keydown', function(e) {
  if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  if (String(e.key || '').toLowerCase() !== 'f') return;
  var t = e.target;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
  e.preventDefault();
  if (_fl.open) _flClose(); else openFoldLauncher();
});

function _flStyles() {
  return '<style>' +
  '#fl-win{position:fixed;z-index:7000;display:flex;flex-direction:column;background:#fffdf9;border:1px solid #2f7fb8;border-top:3px solid #2f7fb8;border-radius:8px;box-shadow:0 14px 48px rgba(0,0,0,.34);overflow:hidden;box-sizing:border-box}' +
  '.fl-h{display:flex;align-items:center;gap:.6rem;padding:.5rem .7rem;background:color-mix(in srgb,#2f7fb8 13%,#fff);border-bottom:1px solid color-mix(in srgb,#2f7fb8 35%,#fff);cursor:move;user-select:none;flex:0 0 auto}' +
  '.fl-t{font:700 .88rem var(--sans,sans-serif);color:#2f7fb8}' +
  '.fl-kind{font-size:.72rem;color:#6b6054;background:#fff;border:1px solid #e0d8cb;border-radius:9px;padding:.1rem .5rem}' +
  '.fl-sp{flex:1}' +
  '.fl-x{border:none;background:none;font-size:1.3rem;line-height:1;color:#8a7f72;cursor:pointer;padding:0 .4rem}.fl-x:hover{color:#c0392b}' +
  '.fl-b{flex:1;overflow:auto;padding:.8rem;min-height:0}' +
  '.fl-f{flex:0 0 auto;display:flex;align-items:center;gap:.5rem;padding:.6rem .8rem;border-top:1px solid #e7e0d4;background:#faf8f4}' +
  '.fl-rz{position:absolute;right:0;bottom:0;width:16px;height:16px;cursor:nwse-resize;background:linear-gradient(135deg,transparent 52%,#2f7fb8 52%,#2f7fb8 60%,transparent 60%,transparent 74%,#2f7fb8 74%,#2f7fb8 82%,transparent 82%)}' +
  // entity rows, AlphaFold-server style
  '.fl-ents{display:flex;flex-direction:column;gap:.5rem}' +
  '.fl-ent{display:flex;align-items:flex-start;gap:.5rem;background:#f4f6f8;border:1px solid #e2e7ec;border-radius:8px;padding:.55rem .6rem}' +
  '.fl-grip{color:#b3a695;font-size:.9rem;padding-top:.35rem;cursor:grab}' +
  '.fl-type{width:7.5rem;flex:none}' +
  '.fl-copies{display:flex;flex-direction:column;gap:.1rem;font-size:.58rem;letter-spacing:.08em;text-transform:uppercase;color:#8a7f72;flex:none}' +
  '.fl-payload{flex:1;min-width:0}' +
  '.fl-seq{width:100%;font-family:"SF Mono",Monaco,Consolas,monospace;font-size:.74rem;resize:vertical;line-height:1.5}' +
  '.fl-wide{width:100%}.fl-code{width:7rem;text-transform:uppercase}' +
  '.fl-in{background:#fff;border:1px solid #d5cec0;border-radius:4px;padding:.32rem .45rem;color:#4a3f35;font-size:.82rem;font-family:inherit;box-sizing:border-box}' +
  '.fl-num{width:4.2rem}' +
  '.fl-empty{padding:1.4rem;text-align:center;color:#8a7f72;border:1px dashed #d5cec0;border-radius:8px;background:#fdfcfa}' +
  '.fl-addrow{display:flex;align-items:center;gap:.6rem;margin:.6rem 0}' +
  '.fl-add{background:#fff;border:1px dashed #2f7fb8;color:#2f7fb8;border-radius:20px;padding:.35rem .9rem;font-size:.8rem;cursor:pointer;font-family:inherit}' +
  '.fl-add:hover{background:#eaf2f8}' +
  '.fl-hint{font-size:.72rem}' +
  // picker
  '.fl-pick{border:1px solid #e7e0d4;border-radius:8px;overflow:hidden;margin-top:.5rem}' +
  '.fl-tabs{display:flex;align-items:center;gap:.3rem;padding:.35rem .5rem;background:#f0ebe3;border-bottom:1px solid #e7e0d4}' +
  '.fl-tab{background:none;border:none;border-radius:4px;padding:.25rem .6rem;font-size:.76rem;color:#6b6054;cursor:pointer;font-family:inherit}' +
  '.fl-tab.on{background:#2f7fb8;color:#fff}' +
  '.fl-q{width:12rem}' +
  '.fl-pick-b{max-height:200px;overflow:auto;padding:.5rem;background:#fff}' +
  '.fl-item{display:flex;align-items:center;gap:.5rem;width:100%;text-align:left;background:#fff;border:1px solid #eee7dc;border-radius:4px;padding:.3rem .5rem;margin-bottom:.2rem;font-size:.8rem;cursor:pointer;font-family:inherit;color:#4a3f35}' +
  '.fl-item:hover:not(:disabled){background:#f0ebe3}.fl-item:disabled{opacity:.45;cursor:default}' +
  '.fl-item i{width:9px;height:9px;border-radius:50%;flex:none}' +
  '.fl-item-n{flex:1;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
  '.fl-sub{font-size:.6rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;margin:.5rem 0 .25rem}' +
  '.fl-grp{font-size:.62rem;letter-spacing:.1em;text-transform:uppercase;color:var(--gc,#8a7f72);font-weight:600;background:#f6f3ee;border-bottom:1px solid #eee7dc;padding:.25rem .5rem;margin:.35rem -.5rem .25rem;position:sticky;top:0}' +
  '.fl-row{display:flex;gap:.35rem;align-items:center;flex-wrap:wrap}' +
  '.fl-params{display:flex;gap:.6rem;align-items:flex-end;flex-wrap:wrap;margin-top:.7rem}' +
  '.fl-mini{display:flex;flex-direction:column;gap:.12rem;font-size:.58rem;letter-spacing:.08em;text-transform:uppercase;color:#8a7f72}' +
  '.fl-grow{flex:1;min-width:10rem}.fl-grow .fl-in{width:100%}' +
  '.fl-check{display:flex;align-items:center;gap:.3rem;font-size:.78rem;color:#6b6054;padding-bottom:.3rem}' +
  '.fl-livebox{padding:0;background:#eaf2f8;border:1px solid #cfe0ef;border-radius:20px;padding:.25rem .7rem;color:#2f7fb8}' +
  '.fl-note{background:#f6ece7;border:1px solid #e6d2c7;color:#8a5b4a;border-radius:4px;padding:.4rem .5rem;font-size:.78rem;margin-top:.6rem}' +
  '.fl-btn{background:#faf8f4;border:1px solid #d5cec0;border-radius:4px;padding:.32rem .7rem;font-size:.78rem;color:#5a5047;cursor:pointer;font-family:inherit}' +
  '.fl-btn:hover{background:#f0ebe3}' +
  '.fl-go{background:#2f7fb8;color:#fff;border:none;border-radius:20px;padding:.42rem 1.2rem;font-size:.84rem;cursor:pointer;font-family:inherit}' +
  '.fl-go:hover:not(:disabled){background:#2a6f9f}.fl-go:disabled{opacity:.5;cursor:default}' +
  '@media(max-width:700px){#fl-win{left:2vw!important;top:2vh!important;width:96vw!important;height:94vh!important}}' +
  '</style>';
}


/* ── live follow of the Cloning selection ─────────────────────────────────
   Polled rather than hooked: cloning.js has no selection event to listen
   to, and _clOnSeqVizSelection is called for a lot of things that are not
   a finished drag. A 400 ms poll on a signature is cheap and cannot wedge
   the editor. Only runs while the window is open with the box ticked. */
async function _flSyncFromCloning(force) {
  if (!_fl.open || !_flLive.on) return;
  if (typeof _cl === 'undefined' || !_cl || !_cl.parsed) return;
  var sel = _cl.lastSelection, rec = _cl.selected;
  if (!sel || !rec || !rec.id || !(sel.end > sel.start)) return;
  var start = Number(sel.start) + 1, end = Number(sel.end);   // 0-based excl -> 1-based incl
  var sig = rec.type + ':' + rec.id + ':' + start + '-' + end;
  if (!force && sig === _flLive.last) return;
  _flLive.last = sig;
  if ((end - start + 1) < 6) return;
  var kind = String(rec.type).replace('kit-part', 'kitpart');
  try {
    var r = await api('GET', '/api/protein/dna/' + encodeURIComponent(kind) + '/' + rec.id +
                      '/translate?coding_start=' + start + '&coding_end=' + end + '&strand=1');
    var tr = r.translation || {};
    if (!tr.ok || !tr.protein) {
      _fl.note = 'Live: ' + ((tr.warnings || ['could not translate that region'])[0]);
      _flRender();
      return;
    }
    var label = (_cl.parsed.name || kind) + ' ' + start + '-' + end;
    if (_flLive.index >= 0 && _fl.entities[_flLive.index]) {
      var e = _fl.entities[_flLive.index];
      e.sequence = tr.protein; e.label = label; e.type = 'protein'; e.protein_id = null;
    } else {
      _fl.entities.push({ type: 'protein', sequence: tr.protein, ccd: '', smiles: '',
                          copies: 1, label: label, protein_id: null });
      _flLive.index = _fl.entities.length - 1;
    }
    _fl.note = '';
    _flRender();
  } catch (err) {
    _fl.note = 'Live: ' + (err.message || err);
    _flRender();
  }
}

setInterval(function() { try { _flSyncFromCloning(false); } catch (e) { /* cloning not ready */ } }, 400);
