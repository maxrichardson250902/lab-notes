// Protein feature — a library of proteins as expandable cards.
//
// Each card is a "top trumps" tile: a colour stripe, the name, and a grid of
// computed properties (kDa, pI, length, GRAVY, instability, extinction
// coefficient) that the backend caches on the row so the whole library can
// render without re-translating every linked .gb file.
//
// Expanding a card opens a 3Dmol viewer in place (ribbons / sticks / spheres,
// per-entry colour or pLDDT confidence colouring). Three draggable tool
// panels — Boltz, Analyze, Structures — float above the page and act on
// whichever protein is active, mirroring the Cloning tab's feature-editor
// panel.
//
// Boltz submission itself still lives in features/boltz (/api/boltz/*);
// this page only sends it a protein id plus parameters and lists its jobs.
//
// Event handling is delegation-based: controls carry data-act / data-id and
// a single listener on the page root dispatches. That avoids building
// onclick="" attributes out of JS strings, which is where the \x27 quoting
// trap in CLAUDE_CONTEXT lives.

var _pr = {
  proteins: [], filtered: [], structures: [], calculations: [], boltzJobs: [],
  runner: null, loaded: false,
  search: '', project: '', sort: 'name',
  expandedId: null, activeId: null, editingId: null,
  dnaPick: null
};

// Viewer state, kept separate so a grid re-render never clobbers a live
// 3Dmol instance mid-load.
var _pv = {
  lib: null, loading: null, viewers: {}, mode: {}, style: {},
  structureFor: {}, meta: {},
  // Fetched structure files, keyed by structure id. A grid re-render
  // destroys the canvas and forces a remount, so without this cache a
  // search keystroke would re-download the file every time.
  text: {}
};
var _prSearchTimer = null;

var _prPanels = {};          // kind -> { x, y, open }

// Library vs CDS scan. Kept as a mode on this page rather than a new nav
// item, so nothing in core.js or index.dev.html has to change.
var _prMode = 'library';
var _prCds = { running: false, result: null, error: null,
               opts: { sources: ['plasmid'], min_aa: 50,
                       include_unannotated: true, only_with_matches: false,
                       hide_common: true, common_threshold: 4,
                       hide_standard_parts: false, suppress_overlapping: true,
                       targets: ['plasmid', 'gblock'], min_identity: 70 } };

// Cards across the grid. Persisted per browser; the media queries in
// _prStyles still override it on narrow screens so it can't force a
// 6-column layout onto a phone.
var _prCols = 6;
try {
  var _savedCols = localStorage.getItem('pr-cols');
  if (_savedCols) _prCols = Math.max(1, Math.min(10, parseInt(_savedCols, 10) || 6));
} catch (e) {}
var _prPdbHits = null;
var _prPdbTotal = null;

// When set, the Boltz panel acts on a CDS straight out of the scan rather
// than a saved protein row. /api/boltz/submit takes a raw protein_sequence,
// so a scan hit can go to the GPU without being saved first.
var _prBoltzCds = null;

// AlphaFold's published confidence bands. Boltz writes pLDDT*100 into the
// same B-factor column, so the scale carries over.
var _PLDDT_BANDS = [
  { min: 90, colour: '#0053d6', label: 'Very high (>90)' },
  { min: 70, colour: '#65cbf3', label: 'Confident (70-90)' },
  { min: 50, colour: '#ffdb13', label: 'Low (50-70)' },
  { min: 0,  colour: '#ff7d45', label: 'Very low (<50)' }
];

/* ── 3Dmol loading ────────────────────────────────────────────────────────
   Loaded on demand rather than at boot: it is ~1 MB and most visits to this
   page never expand a card. Same lazy pattern as SeqViz in cloning.js. */
var _PV_SOURCES = [
  'https://unpkg.com/3dmol@2.4.2/build/3Dmol-min.js',
  'https://cdn.jsdelivr.net/npm/3dmol@2.4.2/build/3Dmol-min.js',
  'https://3Dmol.org/build/3Dmol-min.js'
];

function _pvLoadScript(src) {
  return new Promise(function(resolve, reject) {
    var s = document.createElement('script');
    s.src = src;
    s.onload = resolve;
    s.onerror = function() { reject(new Error('failed ' + src)); };
    document.head.appendChild(s);
  });
}

function _pvEnsureLib() {
  if (window.$3Dmol) { _pv.lib = window.$3Dmol; return Promise.resolve(window.$3Dmol); }
  if (_pv.loading) return _pv.loading;
  var chain = Promise.reject();
  _PV_SOURCES.forEach(function(src) {
    chain = chain.catch(function() { return _pvLoadScript(src); });
  });
  _pv.loading = chain.then(function() {
    if (!window.$3Dmol) throw new Error('3Dmol did not register');
    _pv.lib = window.$3Dmol;
    return window.$3Dmol;
  }).catch(function(err) {
    _pv.loading = null;
    throw err;
  });
  return _pv.loading;
}

/* ── data ─────────────────────────────────────────────────────────────── */
async function _prLoadAll() {
  try { _pr.proteins = (await api('GET', '/api/protein/proteins')).items || []; } catch (e) { _pr.proteins = []; }
  try { _pr.structures = (await api('GET', '/api/protein/structures')).items || []; } catch (e) { _pr.structures = []; }
  try { _pr.calculations = (await api('GET', '/api/protein/calculations')).items || []; } catch (e) { _pr.calculations = []; }
  try { _pr.boltzJobs = (await api('GET', '/api/boltz/jobs')).items || []; } catch (e) { _pr.boltzJobs = []; }
  try { _pr.runner = await api('GET', '/api/boltz/runner'); } catch (e) { _pr.runner = null; }
  _pr.loaded = true;
}

function _prById(id) {
  id = Number(id);
  for (var i = 0; i < _pr.proteins.length; i++) if (_pr.proteins[i].id === id) return _pr.proteins[i];
  return null;
}

function _prStructuresFor(id) {
  id = Number(id);
  return _pr.structures.filter(function(s) { return Number(s.protein_id) === id; });
}

function _prColour(p) {
  return (p && p.colour) || '#8a7f72';
}

function _prProjects() {
  var seen = {};
  _pr.proteins.forEach(function(p) { if (p.project) seen[p.project] = 1; });
  return Object.keys(seen).sort();
}

function _prApplyFilters() {
  var q = (_pr.search || '').toLowerCase();
  var list = _pr.proteins.filter(function(p) {
    if (_pr.project && (p.project || '') !== _pr.project) return false;
    if (!q) return true;
    return ((p.name || '') + ' ' + (p.description || '') + ' ' + (p.project || '')).toLowerCase().indexOf(q) >= 0;
  });
  var dir = 1, key = _pr.sort;
  if (key === 'kda-desc') { key = 'kda'; dir = -1; }
  if (key === 'len-desc') { key = 'seq_len'; dir = -1; }
  list.sort(function(a, b) {
    if (key === 'name') return (a.name || '').localeCompare(b.name || '');
    if (key === 'recent') return (b.created || '').localeCompare(a.created || '');
    var av = a[key], bv = b[key];
    if (av === null || av === undefined) return 1;
    if (bv === null || bv === undefined) return -1;
    return (av - bv) * dir;
  });
  _pr.filtered = list;
  return list;
}

/* ── main render ──────────────────────────────────────────────────────── */
async function renderProtein(el) {
  if (!_pr.loaded) await _prLoadAll();
  _prApplyFilters();

  var h = '<div class="pr-page" id="pr-root" style="--pr-cols:' + _prCols + '">';
  h += '<div class="pr-top">';
  h += '<h2 class="pr-title">Protein</h2>';
  h += '<span class="pr-modes">';
  [['library', 'Library'], ['cds', 'CDS scan']].forEach(function(m) {
    h += '<button class="pr-tog' + (_prMode === m[0] ? ' on' : '') + '" data-act="mode" data-val="' + m[0] + '">' + m[1] + '</button>';
  });
  h += '</span>';
  if (_prMode === 'library') h += '<div class="pr-count">' + _pr.filtered.length + ' of ' + _pr.proteins.length + '</div>';
  h += '</div>';

  if (_prMode === 'cds') {
    h += _prCdsViewHTML() + '</div>';
    el.innerHTML = h + _prStyles();
    _prBindRoot();
    _prRenderPanels();
    return;
  }

  // ── toolbar
  h += '<div class="pr-toolbar">';
  h += '<input id="pr-search" class="pr-input pr-search" placeholder="Search name, description, project\u2026" value="' + esc(_pr.search) + '">';
  h += '<select id="pr-project" class="pr-select"><option value="">All projects</option>';
  _prProjects().forEach(function(pj) {
    h += '<option value="' + esc(pj) + '"' + (pj === _pr.project ? ' selected' : '') + '>' + esc(pj) + '</option>';
  });
  h += '</select>';
  h += '<select id="pr-sort" class="pr-select">';
  [['name', 'Name A\u2013Z'], ['kda-desc', 'Largest first'], ['kda', 'Smallest first'],
   ['pi', 'Lowest pI'], ['len-desc', 'Longest first'], ['recent', 'Recently added']].forEach(function(o) {
    h += '<option value="' + o[0] + '"' + (_pr.sort === o[0] ? ' selected' : '') + '>' + o[1] + '</option>';
  });
  h += '</select>';
  h += '<label class="pr-mini pr-dens">Across'
     + '<select id="pr-cols" class="pr-select">';
  [2, 3, 4, 5, 6, 8].forEach(function(n) {
    h += '<option value="' + n + '"' + (_prCols === n ? ' selected' : '') + '>' + n + '</option>';
  });
  h += '</select></label>';
  h += '<span class="pr-spacer"></span>';
  h += '<button class="btn" data-act="refresh-stats" title="Recompute kDa / pI / GRAVY from the linked DNA">Refresh stats</button>';
  h += '<button class="btn primary" data-act="new-protein">+ New protein</button>';
  h += '</div>';

  // ── new / edit form (hidden unless in use)
  if (_pr.editingId !== null) h += _prFormHTML();

  // ── the library grid
  h += '<div class="pr-grid' + (_prCols >= 5 ? ' dense' : '') + '" id="pr-grid">' + _prGridHTML() + '</div>';

  // ── Boltz jobs, kept as a footer table
  h += _prJobsSectionHTML();
  h += '</div>';

  el.innerHTML = h + _prStyles();
  _prBindRoot();
  if (_pr.expandedId) _prMountViewer(_pr.expandedId);
  _prRenderPanels();
}

function _prGridHTML() {
  if (!_pr.proteins.length) {
    return '<div class="pr-empty">No proteins yet. <strong>+ New protein</strong> links one to a part, gBlock, plasmid or kit part and translates it.</div>';
  }
  if (!_pr.filtered.length) return '<div class="pr-empty">Nothing matches that filter.</div>';
  return _pr.filtered.map(_prCardHTML).join('');
}

/* ── card ─────────────────────────────────────────────────────────────── */
function _prStat(label, value, unit, hint) {
  var shown = (value === null || value === undefined || value === '') ? '\u2014' : value;
  return '<div class="pr-stat"' + (hint ? ' title="' + esc(hint) + '"' : '') + '>' +
    '<div class="pr-stat-v">' + esc(String(shown)) + (unit && shown !== '\u2014' ? '<span class="pr-stat-u">' + unit + '</span>' : '') + '</div>' +
    '<div class="pr-stat-l">' + label + '</div></div>';
}

function _prCardHTML(p) {
  var expanded = Number(_pr.expandedId) === Number(p.id);
  var colour = _prColour(p);
  var structs = _prStructuresFor(p.id);
  var h = '<div class="pr-card' + (expanded ? ' expanded' : '') + '" data-card="' + p.id + '" style="border-top:3px solid ' + colour + '">';

  h += '<div class="pr-card-head">';
  h += '<div class="pr-dot" style="background:' + colour + '"></div>';
  h += '<div class="pr-card-titles">';
  h += '<div class="pr-card-name">' + esc(p.name || 'Untitled') + '</div>';
  var sub = [];
  if (p.project) sub.push(esc(p.project));
  if (p.dna_kind) sub.push(esc(p.dna_kind) + ' #' + esc(String(p.dna_id)));
  h += '<div class="pr-card-sub">' + (sub.join(' \u00b7 ') || '<span class="muted">no DNA linked</span>') + '</div>';
  h += '</div>';
  h += '<button class="pr-x" data-act="edit" data-id="' + p.id + '" title="Edit">\u270e</button>';
  h += '<button class="pr-x" data-act="delete" data-id="' + p.id + '" title="Delete">\u00d7</button>';
  h += '</div>';

  if (p.description) h += '<div class="pr-card-desc">' + esc(p.description) + '</div>';

  // ── top-trumps stat grid
  h += '<div class="pr-stats">';
  h += _prStat('Mass', (p.kda === null || p.kda === undefined) ? null : Number(p.kda).toFixed(1), ' kDa',
               'Average mass of the translated chain');
  h += _prStat('pI', (p.pi === null || p.pi === undefined) ? null : Number(p.pi).toFixed(2), '',
               'Isoelectric point, Expasy ProtParam pKa set');
  h += _prStat('Length', p.seq_len, ' aa', 'Residues from start codon to first stop');
  h += _prStat('GRAVY', (p.gravy === null || p.gravy === undefined) ? null : Number(p.gravy).toFixed(2), '',
               'Kyte-Doolittle hydropathy. Positive means overall hydrophobic.');
  var instab = (p.instability === null || p.instability === undefined) ? null : Number(p.instability).toFixed(1);
  h += _prStat('Instability', instab, '',
               'Guruprasad index. Above 40 predicts a short in-vivo half-life.');
  h += _prStat('\u03b5 280', p.ext_coeff, '',
               'Extinction coefficient, M\u207b\u00b9cm\u207b\u00b9, all Cys reduced');
  h += '</div>';

  // ── chips
  h += '<div class="pr-chips">';
  if (instab !== null) {
    var unstable = Number(p.instability) > 40;
    h += '<span class="pr-chip ' + (unstable ? 'warn' : 'ok') + '">' + (unstable ? 'unstable' : 'stable') + '</span>';
  }
  if (p.charge_pos !== null && p.charge_pos !== undefined) {
    var net = Number(p.charge_pos) - Number(p.charge_neg || 0);
    h += '<span class="pr-chip">net ' + (net > 0 ? '+' : '') + net + '</span>';
  }
  h += '<span class="pr-chip' + (structs.length ? ' ok' : '') + '">' + structs.length + ' structure' + (structs.length === 1 ? '' : 's') + '</span>';
  if (p.stats_note) h += '<span class="pr-chip warn" title="' + esc(p.stats_note) + '">note</span>';
  h += '</div>';

  // ── actions
  h += '<div class="pr-actions">';
  h += '<button class="pr-btn" data-act="expand" data-id="' + p.id + '">' + (expanded ? 'Close viewer' : 'Open viewer') + '</button>';
  h += '<button class="pr-btn" data-act="panel-boltz" data-id="' + p.id + '">Boltz</button>';
  h += '<button class="pr-btn" data-act="panel-analyze" data-id="' + p.id + '">Analyze</button>';
  h += '<button class="pr-btn" data-act="panel-structures" data-id="' + p.id + '">Structures</button>';
  h += '</div>';

  if (expanded) h += _prViewerHTML(p);
  h += '</div>';
  return h;
}

/* ── viewer ───────────────────────────────────────────────────────────── */
function _prViewerHTML(p) {
  var structs = _prStructuresFor(p.id);
  var chosen = _pv.structureFor[p.id] || (structs[0] && structs[0].id) || null;
  var h = '<div class="pr-viewer-wrap">';

  h += '<div class="pr-viewer-bar">';
  if (structs.length) {
    h += '<select class="pr-select pr-vsel" data-act="pick-structure" data-id="' + p.id + '">';
    structs.forEach(function(s) {
      h += '<option value="' + s.id + '"' + (Number(chosen) === Number(s.id) ? ' selected' : '') + '>' +
           esc(s.name || s.filename) + ' (' + esc(s.file_kind) + ')</option>';
    });
    h += '</select>';
    h += '<span class="pr-vgroup">';
    [['cartoon', 'Ribbon'], ['stick', 'Sticks'], ['sphere', 'Spheres'], ['line', 'Wire']].forEach(function(o) {
      var on = (_pv.style[p.id] || 'cartoon') === o[0];
      h += '<button class="pr-tog' + (on ? ' on' : '') + '" data-act="vstyle" data-id="' + p.id + '" data-val="' + o[0] + '">' + o[1] + '</button>';
    });
    h += '</span>';
    h += '<span class="pr-vgroup">';
    [['entry', 'Entry colour'], ['plddt', 'pLDDT'], ['bfactor', 'B-factor'], ['chain', 'Chain'], ['spectrum', 'N\u2192C']].forEach(function(o) {
      var on = (_pv.mode[p.id] || 'entry') === o[0];
      h += '<button class="pr-tog' + (on ? ' on' : '') + '" data-act="vmode" data-id="' + p.id + '" data-val="' + o[0] + '">' + o[1] + '</button>';
    });
    h += '</span>';
    h += '<button class="pr-btn" data-act="vreset" data-id="' + p.id + '">Recentre</button>';
  } else {
    h += '<span class="muted pr-hint">No structure files yet \u2014 upload one, or pull a PDB entry from the Structures panel.</span>';
    h += '<button class="pr-btn" data-act="panel-structures" data-id="' + p.id + '">Open Structures</button>';
  }
  h += '</div>';

  h += '<div class="pr-viewer" id="pr-viewer-' + p.id + '"><div class="pr-viewer-msg">Loading viewer\u2026</div></div>';
  h += '<div class="pr-legend" id="pr-legend-' + p.id + '"></div>';
  h += '</div>';
  return h;
}

async function _prMountViewer(id) {
  var p = _prById(id);
  if (!p) return;
  var host = document.getElementById('pr-viewer-' + id);
  if (!host) return;
  var structs = _prStructuresFor(id);
  if (!structs.length) { host.innerHTML = '<div class="pr-viewer-msg">Nothing to show.</div>'; return; }

  var sid = _pv.structureFor[id] || structs[0].id;
  _pv.structureFor[id] = sid;
  var struct = structs.filter(function(s) { return Number(s.id) === Number(sid); })[0] || structs[0];

  if (struct.file_kind === 'fasta') {
    host.innerHTML = '<div class="pr-viewer-msg">That file is a FASTA sequence, not a structure. Pick a .pdb or .cif file.</div>';
    return;
  }

  try {
    await _pvEnsureLib();
  } catch (e) {
    host.innerHTML = '<div class="pr-viewer-msg">Could not load the 3D viewer library. The browser needs to reach a CDN for this.</div>';
    return;
  }

  var text = _pv.text[sid];
  if (text === undefined) {
    try {
      var resp = await fetch('/api/protein/structures/' + sid + '/download');
      if (!resp.ok) throw new Error('HTTP ' + resp.status);
      text = await resp.text();
      _pv.text[sid] = text;
    } catch (e) {
      host.innerHTML = '<div class="pr-viewer-msg">Could not fetch the structure file: ' + esc(e.message || '') + '</div>';
      return;
    }
  }

  // Free the previous WebGL context before making another. Browsers cap
  // live contexts (commonly 16) and silently drop the oldest past that,
  // which would blank an earlier viewer.
  if (_pv.viewers[id]) {
    try { _pv.viewers[id].clear(); } catch (e) {}
    delete _pv.viewers[id];
  }
  host.innerHTML = '';
  var viewer = _pv.lib.createViewer(host, { backgroundColor: '#f7f4ee' });
  _pv.viewers[id] = viewer;
  var fmt = (struct.file_kind === 'cif') ? 'cif' : 'pdb';
  try {
    viewer.addModel(text, fmt);
  } catch (e) {
    host.innerHTML = '<div class="pr-viewer-msg">3Dmol could not parse this ' + esc(fmt) + ' file.</div>';
    return;
  }

  _pv.meta[id] = _pvInspect(viewer, struct);
  // An RCSB download carries crystallographic B-factors, where the pLDDT
  // palette would be actively misleading, so predicted models default to
  // pLDDT colouring and experimental ones do not.
  if (!_pv.mode[id]) _pv.mode[id] = _pv.meta[id].looksPredicted ? 'plddt' : 'entry';
  _pvApply(id);
  viewer.zoomTo();
  viewer.render();
  _prRefreshViewerBar(id);
}

function _pvInspect(viewer, struct) {
  var atoms = [];
  try { atoms = viewer.getModel().selectedAtoms({}); } catch (e) { atoms = []; }
  var bs = [], chains = {};
  atoms.forEach(function(a) {
    if (typeof a.b === 'number') bs.push(a.b);
    if (a.chain) chains[a.chain] = 1;
  });
  var max = bs.length ? Math.max.apply(null, bs) : 0;
  var min = bs.length ? Math.min.apply(null, bs) : 0;
  var mean = bs.length ? bs.reduce(function(x, y) { return x + y; }, 0) / bs.length : 0;
  var fromRcsb = /rcsb/i.test(struct.source || '');
  // pLDDT lives in 0-100 and is usually high; crystallographic B-factors
  // routinely exceed 100. Neither test is conclusive, hence the legend note.
  var looksPredicted = !fromRcsb && bs.length > 0 && max <= 100 && mean > 25;
  return { atoms: atoms.length, chains: Object.keys(chains).sort(),
           bMin: min, bMax: max, bMean: mean,
           looksPredicted: looksPredicted, fromRcsb: fromRcsb };
}

function _pvStyleSpec(id) {
  var p = _prById(id) || {};
  var style = _pv.style[id] || 'cartoon';
  var mode = _pv.mode[id] || 'entry';
  var spec = {};
  var colourOpts = {};

  if (mode === 'entry') colourOpts = { color: _prColour(p) };
  else if (mode === 'chain') colourOpts = { colorscheme: 'chainHetatm' };
  else if (mode === 'spectrum') colourOpts = { color: 'spectrum' };
  else if (mode === 'plddt') {
    colourOpts = { colorfunc: function(atom) {
      var b = atom.b;
      for (var i = 0; i < _PLDDT_BANDS.length; i++) {
        if (b >= _PLDDT_BANDS[i].min) return _PLDDT_BANDS[i].colour;
      }
      return _PLDDT_BANDS[_PLDDT_BANDS.length - 1].colour;
    } };
  } else if (mode === 'bfactor') {
    var meta = _pv.meta[id] || { bMin: 0, bMax: 100 };
    var lo = meta.bMin, hi = meta.bMax || 1;
    colourOpts = { colorfunc: function(atom) {
      var t = hi > lo ? (atom.b - lo) / (hi - lo) : 0;
      // Low B (well ordered) blue -> high B (mobile) red.
      var r = Math.round(255 * t), bl = Math.round(255 * (1 - t));
      return 'rgb(' + r + ',80,' + bl + ')';
    } };
  }

  if (style === 'cartoon') spec.cartoon = Object.assign({}, colourOpts);
  else if (style === 'stick') spec.stick = Object.assign({ radius: 0.15 }, colourOpts);
  else if (style === 'sphere') spec.sphere = Object.assign({ scale: 0.3 }, colourOpts);
  else spec.line = Object.assign({}, colourOpts);
  return spec;
}

function _pvApply(id) {
  var viewer = _pv.viewers[id];
  if (!viewer) return;
  viewer.setStyle({}, _pvStyleSpec(id));
  // Keep ligands and metals visible whatever the backbone style is — an
  // Fe site vanishes entirely under a pure cartoon representation.
  viewer.setStyle({ hetflag: true }, { sphere: { scale: 0.32, colorscheme: 'Jmol' } });
  viewer.render();
  _pvLegend(id);
}

function _pvLegend(id) {
  var el = document.getElementById('pr-legend-' + id);
  if (!el) return;
  var mode = _pv.mode[id] || 'entry';
  var meta = _pv.meta[id] || {};
  var h = '';
  if (mode === 'plddt') {
    h += '<span class="pr-leg-title">pLDDT confidence</span>';
    _PLDDT_BANDS.forEach(function(b) {
      h += '<span class="pr-leg"><i style="background:' + b.colour + '"></i>' + b.label + '</span>';
    });
    if (meta.fromRcsb) {
      h += '<span class="pr-leg-warn">This file came from RCSB. Its B-factor column holds crystallographic B-factors, not pLDDT, so this colouring means nothing here.</span>';
    } else if (!meta.looksPredicted) {
      h += '<span class="pr-leg-warn">These B-factors do not look like pLDDT (range ' +
           Number(meta.bMin || 0).toFixed(1) + '\u2013' + Number(meta.bMax || 0).toFixed(1) +
           '). Check the file\u2019s source before trusting this.</span>';
    }
  } else if (mode === 'bfactor') {
    h += '<span class="pr-leg-title">B-factor</span>';
    h += '<span class="pr-leg"><i style="background:rgb(0,80,255)"></i>low / ordered</span>';
    h += '<span class="pr-leg"><i style="background:rgb(255,80,0)"></i>high / mobile</span>';
    h += '<span class="pr-leg-note">range ' + Number(meta.bMin || 0).toFixed(1) + '\u2013' + Number(meta.bMax || 0).toFixed(1) + '</span>';
  } else if (mode === 'chain') {
    h += '<span class="pr-leg-title">Chains</span><span class="pr-leg-note">' +
         esc((meta.chains || []).join(', ') || '\u2014') + '</span>';
  }
  if (meta.atoms) h += '<span class="pr-leg-note">' + meta.atoms + ' atoms</span>';
  el.innerHTML = h;
}

// Toggle buttons live in HTML built before the model loaded, so after a
// mount the active-state classes need syncing without a full grid rebuild
// (a rebuild would destroy the canvas we just populated).
function _prRefreshViewerBar(id) {
  var card = document.querySelector('[data-card="' + id + '"]');
  if (!card) return;
  card.querySelectorAll('[data-act="vmode"]').forEach(function(b) {
    b.classList.toggle('on', b.getAttribute('data-val') === (_pv.mode[id] || 'entry'));
  });
  card.querySelectorAll('[data-act="vstyle"]').forEach(function(b) {
    b.classList.toggle('on', b.getAttribute('data-val') === (_pv.style[id] || 'cartoon'));
  });
}

/* ── new / edit form ──────────────────────────────────────────────────── */
function _prFormHTML() {
  var editing = _pr.editingId && _pr.editingId !== 'new';
  var p = editing ? (_prById(_pr.editingId) || {}) : {};
  var h = '<div class="card pr-form">';
  h += '<div class="pr-hdr">' + (editing ? 'EDIT PROTEIN' : 'NEW PROTEIN') + '</div>';
  h += '<input id="pr-name" class="pr-input" placeholder="Name" value="' + esc(p.name || '') + '">';
  h += '<input id="pr-desc" class="pr-input" placeholder="Description" value="' + esc(p.description || '') + '">';
  h += '<input id="pr-proj" class="pr-input" placeholder="Project" list="global-projects" value="' + esc(p.project || '') + '">';
  h += '<div class="pr-form-row">';
  h += '<div><label class="pr-label">DNA kind</label><select id="pr-kind" class="pr-select">';
  ['part', 'gblock', 'plasmid', 'kitpart'].forEach(function(k) {
    h += '<option value="' + k + '"' + ((p.dna_kind || 'part') === k ? ' selected' : '') + '>' + k + '</option>';
  });
  h += '</select></div>';
  h += '<div class="pr-grow"><label class="pr-label">Search DNA components</label>' +
       '<input id="pr-dna-search" class="pr-input" placeholder="Type to search\u2026"></div>';
  h += '<div><label class="pr-label">Coding start</label><input id="pr-cstart" class="pr-input pr-num" type="number" min="1" value="' + (p.coding_start || '') + '"></div>';
  h += '<div><label class="pr-label">Coding end</label><input id="pr-cend" class="pr-input pr-num" type="number" min="1" value="' + (p.coding_end || '') + '"></div>';
  h += '</div>';
  h += '<div id="pr-dna-results"></div>';
  h += '<div id="pr-dna-chosen" class="muted pr-chosen">' +
       (p.dna_kind ? 'Linked: ' + esc(p.dna_kind) + ' #' + esc(String(p.dna_id)) : '') + '</div>';
  h += '<div class="pr-form-actions">';
  h += '<button class="btn primary" data-act="save-protein">' + (editing ? 'Save changes' : 'Add protein') + '</button>';
  h += '<button class="btn" data-act="cancel-form">Cancel</button>';
  h += '<span class="muted pr-hint">Leave coding start/end blank to use a CDS feature, or the first start codon.</span>';
  h += '</div></div>';
  return h;
}

function _prDnaSearch() {
  var q = (document.getElementById('pr-dna-search') || {}).value || '';
  var kind = (document.getElementById('pr-kind') || {}).value || '';
  var el = document.getElementById('pr-dna-results');
  if (!el) return;
  api('GET', '/api/protein/dna-options?kind=' + encodeURIComponent(kind) + '&q=' + encodeURIComponent(q))
    .then(function(d) {
      var items = d.items || [];
      if (!items.length) { el.innerHTML = '<div class="muted pr-hint">No matches.</div>'; return; }
      var h = '<div class="pr-dna-list">';
      items.slice(0, 12).forEach(function(it) {
        h += '<button class="pr-dna-opt" data-act="pick-dna" data-kind="' + esc(it.kind) + '" data-id="' + it.id +
             '" data-name="' + esc(it.name || '') + '">' + esc(it.name || ('#' + it.id)) +
             '<span class="muted"> \u00b7 ' + esc(it.kind) + ' #' + it.id + '</span></button>';
      });
      el.innerHTML = h + '</div>';
    })
    .catch(function() { el.innerHTML = '<div class="muted pr-hint">Could not load DNA components.</div>'; });
}

async function _prSaveProtein() {
  var name = (document.getElementById('pr-name') || {}).value || '';
  if (!name.trim()) { toast('A name is required', true); return; }
  var body = {
    name: name.trim(),
    description: ((document.getElementById('pr-desc') || {}).value || '').trim(),
    project: ((document.getElementById('pr-proj') || {}).value || '').trim(),
    coding_start: Number((document.getElementById('pr-cstart') || {}).value) || null,
    coding_end: Number((document.getElementById('pr-cend') || {}).value) || null
  };
  var editing = _pr.editingId && _pr.editingId !== 'new';
  if (_pr.dnaPick) { body.dna_kind = _pr.dnaPick.kind; body.dna_id = _pr.dnaPick.id; }
  else if (editing) {
    var cur = _prById(_pr.editingId) || {};
    body.dna_kind = cur.dna_kind || null;
    body.dna_id = cur.dna_id || null;
  }
  try {
    if (editing) await api('PUT', '/api/protein/proteins/' + _pr.editingId, body);
    else await api('POST', '/api/protein/proteins', body);
    toast(editing ? 'Protein updated' : 'Protein added');
    var wasEditing = editing ? Number(_pr.editingId) : null;
    _pr.editingId = null;
    _pr.dnaPick = null;
    // A new or re-linked protein needs its cached stats computed before the
    // card can show kDa / pI, so refresh rather than just reloading.
    if (wasEditing) { try { await api('POST', '/api/protein/stats/refresh', { protein_id: wasEditing }); } catch (e) {} }
    await _prReload();
  } catch (e) { toast('Save failed: ' + (e.message || e), true); }
}

async function _prReload() {
  await _prLoadAll();
  await renderProtein(document.getElementById('content'));
}

/* ── Boltz jobs footer ────────────────────────────────────────────────── */
function _prJobsSectionHTML() {
  var h = '<div class="card pr-jobs">';
  h += '<div class="pr-hdr">BOLTZ JOBS</div>';
  h += '<div class="muted pr-hint" style="margin-bottom:.6rem">' +
    (_pr.runner && _pr.runner.configured
      ? 'Runner configured \u2014 new jobs dispatch to the 3090 automatically.'
      : 'No runner configured, so jobs queue locally as <em>pending</em>. Download the YAML to run one by hand.') +
    '</div>';
  if (!_pr.boltzJobs.length) return h + '<div class="muted">No jobs yet.</div></div>';
  h += '<div class="pr-table-wrap"><table class="dna-table"><thead><tr><th>Job</th><th>Run type</th><th>Status</th><th>Created</th><th></th></tr></thead><tbody>';
  _pr.boltzJobs.slice(0, 25).forEach(function(j) {
    var params = {};
    try { params = JSON.parse(j.parameters || '{}'); } catch (e) { params = {}; }
    var copies = Number(params.copies || 1);
    var kind = params.intent === 'aggregation' ? 'self-dock \u00d72'
             : copies > 1 ? copies + '\u00d7 homo-oligomer' : 'monomer';
    h += '<tr><td class="dna-cell-name">' + esc(j.name || ('job ' + j.id)) + '</td>';
    h += '<td>' + kind + '</td>';
    h += '<td><span class="pr-chip ' + (j.status === 'done' ? 'ok' : (j.status === 'error' ? 'warn' : '')) + '">' + esc(j.status || '') + '</span></td>';
    h += '<td class="muted">' + esc((j.created || '').slice(0, 16).replace('T', ' ')) + '</td>';
    h += '<td><a class="pr-link" href="/api/boltz/jobs/' + j.id + '/yaml" target="_blank">YAML</a>';
    h += '<button class="pr-btn" data-act="job-results" data-id="' + j.id + '">Results</button> ';
    h += '<span class="dna-del" data-act="job-delete" data-id="' + j.id + '">\u00d7</span></td></tr>';
    h += '<tr class="pr-job-detail" id="pr-job-' + j.id + '"><td colspan="5"></td></tr>';
  });
  return h + '</tbody></table></div></div>';
}

async function _prJobResults(id) {
  var row = document.getElementById('pr-job-' + id);
  if (!row) return;
  var cell = row.querySelector('td');
  if (row.classList.contains('open')) { row.classList.remove('open'); cell.innerHTML = ''; return; }
  row.classList.add('open');
  cell.innerHTML = '<span class="muted pr-hint">Loading\u2026</span>';
  try {
    var d = await api('GET', '/api/boltz/jobs/' + id + '/results');
    var files = d.files || d.items || [];
    if (!files.length) { cell.innerHTML = '<span class="muted pr-hint">No result files yet.</span>'; return; }
    var h = '<div class="pr-files">';
    files.forEach(function(f) {
      var rel = (typeof f === 'string') ? f : (f.path || f.name || '');
      if (!rel) return;
      h += '<a class="pr-link" href="/api/boltz/jobs/' + id + '/results/' + encodeURI(rel) + '" target="_blank">' + esc(rel) + '</a>';
    });
    cell.innerHTML = h + '</div>';
  } catch (e) {
    cell.innerHTML = '<span class="muted pr-hint">Could not load results: ' + esc(e.message || '') + '</span>';
  }
}

/* ── floating panels ──────────────────────────────────────────────────── */
function _prPanelState(kind) {
  if (!_prPanels[kind]) {
    var n = Object.keys(_prPanels).length;
    _prPanels[kind] = { x: Math.max(8, window.innerWidth - 400), y: 110 + n * 34, open: false };
  }
  return _prPanels[kind];
}

function _prOpenPanel(kind, id) {
  _pr.activeId = Number(id);
  if (kind === 'boltz') _prBoltzCds = null;   // rebind to the saved row
  _prPanelState(kind).open = true;
  if (kind === 'structures') _prPdbHits = null;
  _prRenderPanels();
}

function _prClosePanel(kind) {
  if (kind === 'boltz') _prBoltzCds = null;
  _prPanelState(kind).open = false;
  _prRenderPanels();
}

function _prRenderPanels() {
  var host = document.getElementById('pr-panel-host');
  if (!host) {
    host = document.createElement('div');
    host.id = 'pr-panel-host';
    document.body.appendChild(host);
    host.addEventListener('click', _prPanelClick);
  }
  var p = _prById(_pr.activeId);
  var cdsT = _prBoltzCds ? _prCdsTarget(_prBoltzCds) : null;
  var h = '';
  ['boltz', 'analyze', 'structures'].forEach(function(kind) {
    var st = _prPanelState(kind);
    if (!st.open) return;
    // Analyze and Structures need a saved row; Boltz can run off a scan hit.
    var t = (kind === 'boltz' && cdsT) ? cdsT : (p ? _prProteinTarget(p) : null);
    if (!t) return;
    h += '<div class="pr-panel" data-panel="' + kind + '" style="left:' + st.x + 'px;top:' + st.y + 'px">';
    h += '<div class="pr-panel-bar" data-drag="' + kind + '">';
    h += '<span class="pr-panel-title"><i style="background:' + t.colour + '"></i>' +
         kind.charAt(0).toUpperCase() + kind.slice(1) + ' \u00b7 ' + esc(t.name || '') + '</span>';
    h += '<button class="pr-x" data-act="close-panel" data-kind="' + kind + '">\u00d7</button>';
    h += '</div><div class="pr-panel-body">';
    if (kind === 'boltz') h += _prBoltzPanel(t);
    if (kind === 'analyze') h += _prAnalyzePanel(p);
    if (kind === 'structures') h += _prStructuresPanel(p);
    h += '</div></div>';
  });
  host.innerHTML = h;
  _prBindDrag(host);
}

function _prCdsTarget(it) {
  var src = it.source || {};
  return {
    isCds: true,
    name: it.cds_name || (src.name + ' ORF'),
    seq_len: it.aa_len,
    kda: it.kda,
    protein_seq: it.protein,
    colour: '#7a5b6e',
    // Carried into the job so a result can be traced back to where it came
    // from, since there is no protein row to point at.
    ref: src.kind + ' #' + src.id + ' ' + (src.name || '') +
         ' \u00b7 ' + (it.cds_name || 'ORF') + ' ' + it.start + '-' + it.end +
         ' (' + (it.strand === -1 ? '-' : '+') + ')'
  };
}

function _prProteinTarget(p) {
  return { isCds: false, id: p.id, name: p.name, seq_len: p.seq_len,
           kda: p.kda, protein_seq: p.protein_seq, colour: _prColour(p) };
}

function _prBoltzPanel(p) {
  if (!p.seq_len) {
    return '<div class="pr-warn">No translated sequence for this protein, so there is nothing to submit. ' +
           'Link a DNA component, or set coding start/end, then hit Recompute in the Analyze panel.</div>';
  }
  var h = '';
  if (p.isCds) {
    h += '<div class="pr-panel-note" style="margin-top:0">Submitting straight from the CDS scan \u2014 ' +
         'nothing is saved to the library. <strong>' + esc(p.ref || '') + '</strong></div>';
  }
  // Boltz accepts the standard 20 residues only. Our translator writes X for
  // an ambiguous codon, so flag it here rather than letting the submit fail.
  var bad = (p.protein_seq || '').replace(/[ACDEFGHIKLMNPQRSTVWY]/g, '');
  if (bad) {
    return h + '<div class="pr-warn">This sequence contains ' +
           esc(Array.from(new Set(bad.split(''))).join(', ')) +
           ', which Boltz will not accept. That usually means an ambiguous base (N) in the DNA. ' +
           'Fix the underlying sequence first.</div>';
  }
  h += '<div class="pr-panel-note">' + p.seq_len + ' residues' +
       (p.kda ? ' \u00b7 ' + Number(p.kda).toFixed(1) + ' kDa' : '') + '</div>';

  h += '<div class="pr-sec">Structure prediction</div>';
  h += '<button class="pr-big" data-act="boltz-submit" data-copies="1" data-intent="monomer">Predict monomer</button>';

  h += '<div class="pr-sec">Self-association test</div>';
  h += '<div class="pr-panel-note">Submits the chain twice and lets Boltz dock it against itself. ' +
       'Read the <strong>interchain ipTM</strong> in the result\u2019s confidence JSON: a high value means the model ' +
       'is confident about a self-interface, which flags self-association risk. ' +
       'This is <em>not</em> an aggregation prediction \u2014 Boltz has no aggregation output, and a confident ' +
       'dimer interface is just as likely to be a real functional dimer.</div>';
  h += '<button class="pr-big warn" data-act="boltz-submit" data-copies="2" data-intent="aggregation">Run self-dock (\u00d72)</button>';

  h += '<div class="pr-sec">Multimerisation</div>';
  h += '<div class="pr-row">';
  [['2', 'Dimer'], ['3', 'Trimer'], ['4', 'Tetramer']].forEach(function(o) {
    h += '<button class="pr-btn" data-act="boltz-submit" data-copies="' + o[0] + '" data-intent="multimer">' + o[1] + '</button>';
  });
  h += '</div>';
  h += '<div class="pr-row" style="margin-top:.4rem">';
  h += '<input id="pr-copies" class="pr-input pr-num" type="number" min="2" max="8" value="5">';
  h += '<button class="pr-btn" data-act="boltz-submit-custom" data-intent="multimer">Submit custom N</button>';
  h += '</div>';
  h += '<div class="pr-panel-note">Capped at 8 chains. Cost scales with total residue count, not chain count \u2014 ' +
       'a tetramer of a ' + p.seq_len + '-mer is a ' + (p.seq_len * 4) + '-residue complex.</div>';

  h += '<div class="pr-sec">Parameters</div>';
  h += '<div class="pr-row">';
  h += '<label class="pr-mini">Recycles<input id="pr-recycle" class="pr-input pr-num" type="number" min="0" max="10" value="3"></label>';
  h += '<label class="pr-mini">Samples<input id="pr-samples" class="pr-input pr-num" type="number" min="1" max="20" value="1"></label>';
  h += '<label class="pr-mini">Seed<input id="pr-seed" class="pr-input pr-num" type="number" min="0" value="42"></label>';
  h += '</div>';
  h += '<label class="pr-check"><input type="checkbox" id="pr-msa" checked> Use MSA (uncheck for single-sequence mode)</label>';
  return h;
}

function _prAnalyzePanel(p) {
  var h = '';
  h += '<div class="pr-kv"><span>Mass</span><strong>' + (p.kda ? Number(p.kda).toFixed(3) + ' kDa' : '\u2014') + '</strong></div>';
  h += '<div class="pr-kv"><span>Isoelectric point</span><strong>' + (p.pi ? Number(p.pi).toFixed(2) : '\u2014') + '</strong></div>';
  h += '<div class="pr-kv"><span>Length</span><strong>' + (p.seq_len || '\u2014') + ' aa</strong></div>';
  h += '<div class="pr-kv"><span>GRAVY</span><strong>' + ((p.gravy === null || p.gravy === undefined) ? '\u2014' : Number(p.gravy).toFixed(3)) + '</strong></div>';
  var inst = (p.instability === null || p.instability === undefined) ? null : Number(p.instability);
  h += '<div class="pr-kv"><span>Instability index</span><strong>' +
       (inst === null ? '\u2014' : inst.toFixed(2) + (inst > 40 ? ' unstable' : ' stable')) + '</strong></div>';
  h += '<div class="pr-kv"><span>Aromaticity</span><strong>' + ((p.aromaticity === null || p.aromaticity === undefined) ? '\u2014' : Number(p.aromaticity).toFixed(1) + ' %') + '</strong></div>';
  h += '<div class="pr-kv"><span>\u03b5 at 280 nm</span><strong>' + (p.ext_coeff || '\u2014') + '</strong></div>';
  h += '<div class="pr-kv"><span>Charged residues</span><strong>+' + (p.charge_pos || 0) + ' / \u2212' + (p.charge_neg || 0) + '</strong></div>';
  if (p.ext_coeff && p.kda) {
    var a280 = Number(p.ext_coeff) / (Number(p.kda) * 1000);
    h += '<div class="pr-kv"><span>A280 of 1 mg/mL</span><strong>' + a280.toFixed(3) + '</strong></div>';
  }
  if (p.stats_note) h += '<div class="pr-warn">' + esc(p.stats_note) + '</div>';

  h += '<div class="pr-sec">Sequence</div>';
  h += '<textarea class="pr-seq" readonly rows="4">' + esc(p.protein_seq || '') + '</textarea>';
  h += '<div class="pr-row" style="margin-top:.4rem">';
  h += '<button class="pr-btn" data-act="copy-seq" data-id="' + p.id + '">Copy</button>';
  h += '<button class="pr-btn" data-act="refresh-one" data-id="' + p.id + '">Recompute</button>';
  h += '</div>';
  h += '<div class="pr-panel-note">Stats are cached on the row. If you edit the linked DNA, hit Recompute \u2014 ' +
       'the library deliberately does not re-translate every .gb file on each page load.</div>';
  return h;
}

function _prStructuresPanel(p) {
  var structs = _prStructuresFor(p.id);
  var h = '<div class="pr-sec">Files</div>';
  if (!structs.length) h += '<div class="muted pr-hint">None yet.</div>';
  structs.forEach(function(s) {
    h += '<div class="pr-file">';
    h += '<div><strong>' + esc(s.name || s.filename) + '</strong><div class="muted pr-hint">' +
         esc(s.file_kind) + ' \u00b7 ' + Math.round((s.size || 0) / 1024) + ' kB' +
         (s.source ? ' \u00b7 ' + esc(s.source) : '') + '</div></div>';
    h += '<div><button class="pr-btn" data-act="view-structure" data-id="' + p.id + '" data-sid="' + s.id + '">View</button> ';
    h += '<span class="dna-del" data-act="del-structure" data-sid="' + s.id + '">\u00d7</span></div>';
    h += '</div>';
  });

  h += '<div class="pr-sec">Upload</div>';
  h += '<input id="pr-struct-file" type="file" accept=".pdb,.cif,.mmcif,.fasta,.fa">';
  h += '<div class="pr-row" style="margin-top:.4rem">';
  h += '<input id="pr-struct-source" class="pr-input" placeholder="Source, e.g. Boltz job 12" style="flex:1;min-width:9rem">';
  h += '<button class="pr-btn" data-act="upload-structure" data-id="' + p.id + '">Upload</button>';
  h += '</div>';

  h += '<div class="pr-sec">Pull from RCSB PDB</div>';
  h += '<div class="pr-row">';
  h += '<input id="pr-pdb-id" class="pr-input" placeholder="e.g. 1TFD" maxlength="4" style="width:7rem">';
  h += '<button class="pr-btn" data-act="pdb-fetch" data-id="' + p.id + '">Fetch</button>';
  h += '<button class="pr-btn" data-act="pdb-suggest" data-id="' + p.id + '">Suggest by sequence</button>';
  h += '</div>';
  h += '<div id="pr-pdb-hits">' + _prPdbHitsHTML(p) + '</div>';
  return h;
}

function _prPdbHitsHTML(p) {
  if (_prPdbHits === null) return '';
  if (_prPdbHits === 'loading') return '<div class="muted pr-hint">Searching RCSB\u2026</div>';
  if (!_prPdbHits.length) return '<div class="muted pr-hint">No hits above the identity cutoff.</div>';
  var h = '<div class="pr-hits">';
  _prPdbHits.forEach(function(hit) {
    var pct = hit.identity_percent, cov = hit.coverage_percent;
    var cls = (pct === null || pct === undefined) ? '' : (pct >= 90 ? 'ok' : (pct >= 50 ? '' : 'warn'));
    // A high identity over a short alignment is a motif match, not this
    // protein, so coverage is shown with equal weight.
    var covCls = (cov === null || cov === undefined) ? '' : (cov >= 80 ? 'ok' : 'warn');
    h += '<div class="pr-hit">';
    h += '<div><strong>' + esc(hit.pdb_id) + '</strong> ';
    h += '<span class="pr-chip ' + cls + '">' + ((pct === null || pct === undefined) ? '?' : pct + '%') + ' id</span> ';
    h += '<span class="pr-chip ' + covCls + '">' + ((cov === null || cov === undefined) ? '?' : cov + '%') + ' cov</span>';
    h += '<div class="muted pr-hint">' + esc(hit.title || '') + '</div></div>';
    h += '<button class="pr-btn" data-act="pdb-fetch" data-id="' + p.id + '" data-pdb="' + esc(hit.pdb_id) + '">Add</button>';
    h += '</div>';
  });
  h += '</div><div class="pr-panel-note">Judge both numbers. High identity over low coverage is a shared motif, ' +
       'not this protein\u2019s structure; ' + (_prPdbTotal ? _prPdbTotal + ' entries matched, showing the top ' + _prPdbHits.length + '.' : '');
  h += '</div>';
  return h;
}

/* ── panel drag ───────────────────────────────────────────────────────── */
function _prBindDrag(host) {
  host.querySelectorAll('[data-drag]').forEach(function(bar) {
    bar.addEventListener('mousedown', function(ev) {
      if (ev.target.closest('[data-act]')) return;
      var kind = bar.getAttribute('data-drag');
      var st = _prPanelState(kind);
      var panel = bar.parentElement;
      var ox = ev.clientX - st.x, oy = ev.clientY - st.y;
      function move(e) {
        st.x = Math.max(4, Math.min(window.innerWidth - 120, e.clientX - ox));
        st.y = Math.max(4, Math.min(window.innerHeight - 60, e.clientY - oy));
        panel.style.left = st.x + 'px';
        panel.style.top = st.y + 'px';
      }
      function up() {
        document.removeEventListener('mousemove', move);
        document.removeEventListener('mouseup', up);
      }
      document.addEventListener('mousemove', move);
      document.addEventListener('mouseup', up);
      ev.preventDefault();
    });
  });
}

/* ── actions ──────────────────────────────────────────────────────────── */
async function _prBoltzSubmit(copies, intent) {
  var cds = _prBoltzCds;
  var p = cds ? null : _prById(_pr.activeId);
  if (!cds && !p) return;
  copies = Math.max(1, Math.min(8, Number(copies) || 1));
  var params = {
    copies: copies,
    intent: intent,
    recycle: Number((document.getElementById('pr-recycle') || {}).value) || 3,
    diffusion_samples: Number((document.getElementById('pr-samples') || {}).value) || 1,
    seed: Number((document.getElementById('pr-seed') || {}).value) || 42,
    use_msa: !!(document.getElementById('pr-msa') || {}).checked
  };
  var suffix = intent === 'aggregation' ? ' \u2014 self-dock x2'
             : copies > 1 ? ' \u2014 ' + copies + 'x homo-oligomer' : ' \u2014 monomer';
  var body = { source: 'protein', parameters: params };
  if (cds) {
    // No saved row to point at, so the sequence goes over directly and the
    // provenance is written into source_ref.
    var t = _prCdsTarget(cds);
    body.protein_sequence = t.protein_seq;
    body.name = (t.name || 'CDS') + suffix;
    body.source_ref = t.ref;
  } else {
    body.protein_id = p.id;
    body.name = (p.name || 'protein') + suffix;
  }
  try {
    var job = await api('POST', '/api/boltz/submit', body);
    toast(job.dispatched ? 'Submitted and dispatched to the 3090' : 'Queued locally (no runner configured)');
    // Refresh the jobs table without dropping the scan results.
    try { _pr.boltzJobs = (await api('GET', '/api/boltz/jobs')).items || []; } catch (e2) {}
    if (!cds) await _prReload();
  } catch (e) {
    toast('Submit failed: ' + (e.message || e), true);
  }
}

async function _prUploadStructure(id) {
  var input = document.getElementById('pr-struct-file');
  if (!input || !input.files || !input.files[0]) { toast('Choose a file first', true); return; }
  var fd = new FormData();
  fd.append('file', input.files[0]);
  fd.append('name', input.files[0].name);
  fd.append('source', (document.getElementById('pr-struct-source') || {}).value || '');
  try {
    // Multipart upload, so raw fetch rather than api() — the same exception
    // the cloning importer makes for file uploads.
    var resp = await fetch('/api/protein/proteins/' + id + '/structures', { method: 'POST', body: fd });
    if (!resp.ok) throw new Error('HTTP ' + resp.status);
    toast('Structure uploaded');
    _pr.structures = (await api('GET', '/api/protein/structures')).items || [];
    _prRenderPanels();
    _prRefreshGrid();
  } catch (e) { toast('Upload failed: ' + (e.message || e), true); }
}

async function _prPdbSuggest(id) {
  _prPdbHits = 'loading';
  _prRenderPanels();
  try {
    var d = await api('GET', '/api/protein/proteins/' + id + '/pdb-suggest');
    _prPdbHits = d.items || [];
    _prPdbTotal = d.total_hits || null;
    if (d.note) toast(d.note);
  } catch (e) {
    _prPdbHits = [];
    toast('RCSB search failed: ' + (e.message || e), true);
  }
  _prRenderPanels();
}

async function _prPdbFetch(id, pdbId) {
  if (!pdbId) pdbId = ((document.getElementById('pr-pdb-id') || {}).value || '').trim();
  if (!pdbId) { toast('Enter a PDB id, or use Suggest', true); return; }
  try {
    await api('POST', '/api/protein/proteins/' + id + '/pdb-fetch', { pdb_id: pdbId });
    toast('Pulled ' + pdbId.toUpperCase() + ' from RCSB');
    _pr.structures = (await api('GET', '/api/protein/structures')).items || [];
    _prRenderPanels();
    _prRefreshGrid();
  } catch (e) { toast('Fetch failed: ' + (e.message || e), true); }
}

async function _prRefreshStats(id) {
  try {
    var d = await api('POST', '/api/protein/stats/refresh', id ? { protein_id: Number(id) } : {});
    toast('Recomputed ' + d.updated + ' protein' + (d.updated === 1 ? '' : 's'));
    await _prReload();
  } catch (e) { toast('Refresh failed: ' + (e.message || e), true); }
}

async function _prDeleteProtein(id) {
  var p = _prById(id);
  if (!confirm('Delete "' + (p ? p.name : id) + '"?')) return;
  try {
    await api('DELETE', '/api/protein/proteins/' + id);
    if (Number(_pr.expandedId) === Number(id)) _pr.expandedId = null;
    toast('Deleted');
    await _prReload();
  } catch (e) { toast('Delete failed: ' + (e.message || e), true); }
}

/* ── delegation ───────────────────────────────────────────────────────── */
function _prBindRoot() {
  var root = document.getElementById('pr-root');
  if (!root) return;
  root.addEventListener('click', _prRootClick);
  root.addEventListener('change', function(ev) {
    var t = ev.target;
    if (t.id === 'pr-cols') {
      _prCols = Math.max(1, Math.min(10, parseInt(t.value, 10) || 6));
      try { localStorage.setItem('pr-cols', String(_prCols)); } catch (e) {}
      var page = document.getElementById('pr-root');
      var grid = document.getElementById('pr-grid');
      if (page) page.style.setProperty('--pr-cols', _prCols);
      if (grid) grid.classList.toggle('dense', _prCols >= 5);
    }
    else if (t.id === 'pr-project') { _pr.project = t.value; _prRefreshGrid(); }
    else if (t.id === 'pr-sort') { _pr.sort = t.value; _prRefreshGrid(); }
    else if (t.id === 'pr-kind') _prDnaSearch();
    else if (t.getAttribute('data-act') === 'pick-structure') {
      var pid = t.getAttribute('data-id');
      _pv.structureFor[pid] = t.value;
      delete _pv.mode[pid];          // let the new file pick its own default
      _prMountViewer(pid);
    }
  });
  var searchBox = document.getElementById('pr-search');
  if (searchBox) {
    searchBox.addEventListener('input', function() {
      _pr.search = searchBox.value;
      // Debounced: a remount per keystroke would rebuild the 3D viewer
      // each time an expanded card survives the filter.
      if (_prSearchTimer) clearTimeout(_prSearchTimer);
      _prSearchTimer = setTimeout(_prRefreshGrid, 220);
    });
  }
  var dnaBox = document.getElementById('pr-dna-search');
  if (dnaBox) dnaBox.addEventListener('input', _prDnaSearch);
}

// Re-render only the grid, so typing in the search box doesn't rebuild the
// toolbar and steal focus from the input mid-keystroke.
function _prRefreshGrid() {
  _prApplyFilters();
  var grid = document.getElementById('pr-grid');
  if (grid) grid.innerHTML = _prGridHTML();
  var count = document.querySelector('.pr-count');
  if (count) count.textContent = _pr.filtered.length + ' of ' + _pr.proteins.length;
  if (_pr.expandedId) _prMountViewer(_pr.expandedId);
}

function _prRootClick(ev) {
  var btn = ev.target.closest('[data-act]');
  if (!btn) return;
  var act = btn.getAttribute('data-act');
  var id = btn.getAttribute('data-id');
  var content = document.getElementById('content');

  if (act === 'mode') {
    _prMode = btn.getAttribute('data-val');
    renderProtein(content);
  }
  else if (act === 'scan-src') {
    var k = btn.getAttribute('data-val');
    var at = _prCds.opts.sources.indexOf(k);
    if (at >= 0) _prCds.opts.sources.splice(at, 1); else _prCds.opts.sources.push(k);
    renderProtein(content);
  }
  else if (act === 'scan-tgt') {
    var tk = btn.getAttribute('data-val');
    var ti = _prCds.opts.targets.indexOf(tk);
    if (ti >= 0) _prCds.opts.targets.splice(ti, 1); else _prCds.opts.targets.push(tk);
    renderProtein(content);
  }
  else if (act === 'run-scan') _prRunCdsScan();
  else if (act === 'cds-boltz') {
    _prBoltzCds = _prCdsFind(btn.getAttribute('data-key'));
    _prPanelState('boltz').open = true;
    _prRenderPanels();
  }
  else if (act === 'cds-make') _prCreateFromCds(btn.getAttribute('data-key'));
  else if (act === 'cds-copy') {
    var cit = _prCdsFind(btn.getAttribute('data-key'));
    if (cit && navigator.clipboard) navigator.clipboard.writeText(cit.protein).then(function() { toast('Sequence copied'); });
  }
  else if (act === 'new-protein') { _pr.editingId = 'new'; _pr.dnaPick = null; renderProtein(content); }
  else if (act === 'edit') { _pr.editingId = Number(id); _pr.dnaPick = null; renderProtein(content); }
  else if (act === 'cancel-form') { _pr.editingId = null; _pr.dnaPick = null; renderProtein(content); }
  else if (act === 'save-protein') _prSaveProtein();
  else if (act === 'delete') _prDeleteProtein(id);
  else if (act === 'refresh-stats') _prRefreshStats(null);
  else if (act === 'pick-dna') {
    _pr.dnaPick = { kind: btn.getAttribute('data-kind'), id: Number(btn.getAttribute('data-id')) };
    var chosen = document.getElementById('pr-dna-chosen');
    if (chosen) chosen.textContent = 'Linked: ' + _pr.dnaPick.kind + ' #' + _pr.dnaPick.id +
                                     ' \u2014 ' + (btn.getAttribute('data-name') || '');
    var res = document.getElementById('pr-dna-results');
    if (res) res.innerHTML = '';
  }
  else if (act === 'expand') {
    _pr.expandedId = (Number(_pr.expandedId) === Number(id)) ? null : Number(id);
    _pr.activeId = Number(id);
    _prRefreshGrid();
  }
  else if (act === 'panel-boltz') _prOpenPanel('boltz', id);
  else if (act === 'panel-analyze') _prOpenPanel('analyze', id);
  else if (act === 'panel-structures') _prOpenPanel('structures', id);
  else if (act === 'vstyle') { _pv.style[id] = btn.getAttribute('data-val'); _pvApply(id); _prRefreshViewerBar(id); }
  else if (act === 'vmode') { _pv.mode[id] = btn.getAttribute('data-val'); _pvApply(id); _prRefreshViewerBar(id); }
  else if (act === 'vreset') { var v = _pv.viewers[id]; if (v) { v.zoomTo(); v.render(); } }
  else if (act === 'job-results') _prJobResults(id);
  else if (act === 'job-delete') {
    api('DELETE', '/api/boltz/jobs/' + id)
      .then(function() { toast('Job deleted'); return _prReload(); })
      .catch(function(e) { toast('Delete failed: ' + (e.message || e), true); });
  }
}

function _prPanelClick(ev) {
  var btn = ev.target.closest('[data-act]');
  if (!btn) return;
  var act = btn.getAttribute('data-act');
  var id = btn.getAttribute('data-id');

  if (act === 'close-panel') _prClosePanel(btn.getAttribute('data-kind'));
  else if (act === 'boltz-submit') _prBoltzSubmit(btn.getAttribute('data-copies'), btn.getAttribute('data-intent'));
  else if (act === 'boltz-submit-custom') {
    var n = Number((document.getElementById('pr-copies') || {}).value) || 2;
    _prBoltzSubmit(n, 'multimer');
  }
  else if (act === 'upload-structure') _prUploadStructure(id);
  else if (act === 'pdb-suggest') _prPdbSuggest(id);
  else if (act === 'pdb-fetch') _prPdbFetch(id, btn.getAttribute('data-pdb'));
  else if (act === 'refresh-one') _prRefreshStats(id);
  else if (act === 'copy-seq') {
    var p = _prById(id);
    if (p && p.protein_seq && navigator.clipboard) {
      navigator.clipboard.writeText(p.protein_seq).then(function() { toast('Sequence copied'); });
    }
  }
  else if (act === 'view-structure') {
    var pid = id;
    _pv.structureFor[pid] = btn.getAttribute('data-sid');
    delete _pv.mode[pid];
    _pr.expandedId = Number(pid);
    _prRefreshGrid();
  }
  else if (act === 'del-structure') {
    var sid = btn.getAttribute('data-sid');
    delete _pv.text[sid];
    api('DELETE', '/api/protein/structures/' + sid).then(async function() {
      toast('Structure deleted');
      _pr.structures = (await api('GET', '/api/protein/structures')).items || [];
      _prRenderPanels();
      _prRefreshGrid();
    }).catch(function(e) { toast('Delete failed: ' + (e.message || e), true); });
  }
}


/* ── CDS scan ─────────────────────────────────────────────────────────────
   Scans DNA records for coding sequences and matches them against the rest
   of the library at the amino acid level. Matching on protein rather than
   nucleotides is what makes a codon-optimised copy land as an exact hit. */

var _PR_RELATIONS = {
  identical:       { label: 'Identical',        cls: 'ok',   note: 'Same protein and same DNA.' },
  codon_optimised: { label: 'Codon-optimised',  cls: 'ok',   note: 'Same protein, different codons.' },
  alanine_scan:    { label: 'Alanine scan',     cls: 'ala',  note: 'Every difference is a substitution to alanine.' },
  alanine_revert:  { label: 'Ala reverted',     cls: 'ala',  note: 'Every difference is a substitution away from alanine.' },
  point_mutant:    { label: 'Point mutant',     cls: 'mut',  note: 'A handful of substitutions, same length.' },
  truncation:      { label: 'Truncation',       cls: '',     note: 'A clean prefix or suffix of this CDS.' },
  extension:       { label: 'Extension',        cls: '',     note: 'This CDS is a clean prefix or suffix of it.' },
  fragment:        { label: 'Fragment',         cls: '',     note: 'Sits wholly inside this CDS.' }
};

var _PR_SCAN_KINDS = [['plasmid', 'Plasmids'], ['kitpart', 'Kit parts'],
                      ['gblock', 'gBlocks'], ['part', 'Parts']];

function _prCdsViewHTML() {
  var o = _prCds.opts;
  var h = '<div class="card pr-scanbox">';
  h += '<div class="pr-hdr">SCAN FOR CODING SEQUENCES</div>';
  h += '<div class="pr-panel-note" style="margin-top:0">Reads each source record two ways \u2014 the CDS features annotated in its .gb file, and a de novo ATG\u2192stop scan in all six frames \u2014 then matches every result against the coding sequences in the rest of the DNA manager. Matching is on the <strong>protein</strong>, so a codon-optimised copy is an exact hit. Identical proteins are collapsed into one row, however many records they sit in.</div>';

  h += '<div class="pr-scan-row"><span class="pr-scan-lbl">Scan</span>';
  _PR_SCAN_KINDS.forEach(function(k) {
    var on = o.sources.indexOf(k[0]) >= 0;
    h += '<button class="pr-tog' + (on ? ' on' : '') + '" data-act="scan-src" data-val="' + k[0] + '">' + k[1] + '</button>';
  });
  h += '</div>';

  h += '<div class="pr-scan-row"><span class="pr-scan-lbl">Match against</span>';
  _PR_SCAN_KINDS.forEach(function(k) {
    var on = o.targets.indexOf(k[0]) >= 0;
    h += '<button class="pr-tog' + (on ? ' on' : '') + '" data-act="scan-tgt" data-val="' + k[0] + '">' + k[1] + '</button>';
  });
  h += '<span class="muted pr-hint">kit parts are shared backbone, so they match weakly against almost anything</span>';
  h += '</div>';

  h += '<div class="pr-scan-row">';
  h += '<label class="pr-mini">Min length (aa)<input id="pr-scan-minaa" class="pr-input pr-num" type="number" min="10" max="5000" value="' + o.min_aa + '"></label>';
  h += '<label class="pr-mini">Min identity %<input id="pr-scan-ident" class="pr-input pr-num" type="number" min="0" max="100" value="' + o.min_identity + '"></label>';
  h += '<label class="pr-check"><input type="checkbox" id="pr-scan-unann"' + (o.include_unannotated ? ' checked' : '') + '> Include unannotated ORFs</label>';
  h += '<label class="pr-check"><input type="checkbox" id="pr-scan-onlym"' + (o.only_with_matches ? ' checked' : '') + '> Only show CDSs with matches</label>';
  h += '<label class="pr-check"><input type="checkbox" id="pr-scan-overlap"' + (o.suppress_overlapping ? ' checked' : '') + '> Drop ORFs overlapping an annotated CDS</label>';
  h += '<span class="pr-spacer"></span>';
  h += '</div><div class="pr-scan-row">';
  h += '<label class="pr-check"><input type="checkbox" id="pr-scan-common"' + (o.hide_common ? ' checked' : '') + '> Hide backbone parts present in</label>';
  h += '<input id="pr-scan-thresh" class="pr-input pr-num" type="number" min="2" max="99" value="' + o.common_threshold + '" style="width:4rem">';
  h += '<span class="muted pr-hint">or more records</span>';
  h += '<label class="pr-check"><input type="checkbox" id="pr-scan-std"' + (o.hide_standard_parts ? ' checked' : '') + '> Hide recognised standard parts</label>';
  h += '<span class="pr-spacer"></span>';
  h += '<button class="btn primary" data-act="run-scan"' + (_prCds.running ? ' disabled' : '') + '>' + (_prCds.running ? 'Scanning\u2026' : 'Run scan') + '</button>';
  h += '</div>';
  h += '</div>';

  if (_prCds.error) h += '<div class="card pr-scanbox"><div class="pr-warn">' + esc(_prCds.error) + '</div></div>';
  if (_prCds.running) h += '<div class="pr-empty">Scanning \u2014 this reads every record and translates six frames, so it can take a moment on a big library.</div>';
  else if (_prCds.result) h += _prCdsResultsHTML(_prCds.result);
  else if (!_prCds.error) h += '<div class="pr-empty">Nothing scanned yet.</div>';
  return h;
}

function _prCdsResultsHTML(res) {
  var h = '<div class="pr-scan-summary">';
  h += '<span><strong>' + res.total_cds + '</strong> shown</span>';
  h += '<span><strong>' + (res.unique_proteins || res.total_cds) + '</strong> unique proteins</span>';
  h += '<span><strong>' + res.records_scanned + '</strong> records read</span>';
  if (res.hidden_common) h += '<span class="pr-chip">' + res.hidden_common + ' backbone hidden (in ' + res.common_threshold + '+ records)</span>';
  if (res.hidden_standard) h += '<span class="pr-chip">' + res.hidden_standard + ' standard parts hidden</span>';
  Object.keys(res.relation_counts || {}).forEach(function(r) {
    var meta = _PR_RELATIONS[r] || { label: r, cls: '' };
    h += '<span class="pr-chip ' + meta.cls + '">' + res.relation_counts[r] + ' ' + meta.label.toLowerCase() + '</span>';
  });
  h += '</div>';

  if (res.skipped && res.skipped.length) {
    h += '<div class="card pr-scanbox"><div class="pr-hdr">SKIPPED (' + res.skipped.length + ')</div>';
    h += '<div class="muted pr-hint">' + res.skipped.map(function(s) {
      return esc(s.kind + ' #' + s.id + ' ' + (s.name || '')) + ' \u2014 ' + esc(s.reason);
    }).join('<br>') + '</div></div>';
  }

  if (!res.items.length) return h + '<div class="pr-empty">No coding sequences matched those settings. Try lowering the minimum length.</div>';
  h += '<div class="pr-cds-list">' + res.items.map(_prCdsItemHTML).join('') + '</div>';
  return h;
}

function _prCdsItemHTML(it) {
  var h = '<div class="pr-cds">';
  h += '<div class="pr-cds-head">';
  h += '<div>';
  h += '<div class="pr-cds-name">' + esc(it.cds_name || 'unnamed ORF') +
       (it.standard_part ? '<span class="pr-rel ok" style="margin-left:.4rem">' + esc(it.standard_part) + '</span>' : '') + '</div>';
  var occ = it.occurrences || [];
  var n = it.occurrence_count || occ.length || 1;
  if (n > 1) {
    // One row for the protein, with every record it sits in listed once.
    var names = occ.map(function(o) { return esc(o.name || (o.kind + ' #' + o.id)); });
    var shown = names.slice(0, 4).join(', ') + (names.length > 4 ? ' +' + (names.length - 4) + ' more' : '');
    h += '<div class="pr-card-sub" title="' + esc(names.join(', ')) + '">in ' + n + ' records \u00b7 ' + shown + '</div>';
  } else {
    h += '<div class="pr-card-sub">' + esc(it.source.kind) + ' #' + it.source.id + ' \u00b7 ' + esc(it.source.name || '') +
         (it.source.project ? ' \u00b7 ' + esc(it.source.project) : '') + '</div>';
  }
  h += '</div>';
  h += '<div class="pr-cds-nums">';
  h += '<span class="pr-chip">' + it.aa_len + ' aa</span>';
  if (it.kda) h += '<span class="pr-chip">' + Number(it.kda).toFixed(1) + ' kDa</span>';
  h += '<span class="pr-chip">' + (it.strand === -1 ? '\u2212 strand' : '+ strand') + '</span>';
  if (it.wraps) h += '<span class="pr-chip warn" title="Crosses position 1 of the circular sequence">spans origin</span>';
  if ((it.occurrence_count || 1) > 1)
    h += '<span class="pr-chip' + (it.is_common ? ' warn' : '') + '" title="Number of records this exact protein appears in">\u00d7' + it.occurrence_count + ' records</span>';
  // Annotation vs ORF scan is the informative bit: an ORF nobody has
  // labelled, versus an annotation the scan agrees with.
  if (it.sources.indexOf('annotation') >= 0 && it.sources.indexOf('orf_scan') >= 0)
    h += '<span class="pr-chip ok">annotated + confirmed</span>';
  else if (it.sources.indexOf('annotation') >= 0)
    h += '<span class="pr-chip warn" title="Annotated, but the ORF scan did not independently find it">annotation only</span>';
  else
    h += '<span class="pr-chip" title="Found by the ATG\u2192stop scan, not annotated in the .gb file">unannotated ORF</span>';
  h += '</div></div>';

  (it.issues || []).forEach(function(msg) { h += '<div class="pr-warn">' + esc(msg) + '</div>'; });

  if (!it.matches.length) {
    h += '<div class="muted pr-hint">No related sequence found elsewhere in the DNA manager.</div>';
  } else {
    h += '<div class="pr-matches">';
    it.matches.forEach(function(m) {
      var meta = _PR_RELATIONS[m.relation] || { label: m.relation, cls: '', note: '' };
      h += '<div class="pr-match">';
      h += '<span class="pr-rel ' + meta.cls + '" title="' + esc(meta.note) + '">' + meta.label + '</span>';
      var recs = m.records || [];
      var label = esc(m.name || (recs[0] ? (recs[0].kind + ' #' + recs[0].id) : ''));
      var extra = (m.record_count || recs.length) > 1
        ? '<span class="muted"> + ' + ((m.record_count || recs.length) - 1) + ' more</span>'
        : (recs[0] ? '<span class="muted"> \u00b7 ' + esc(recs[0].kind) + ' #' + recs[0].id + '</span>' : '');
      h += '<span class="pr-match-name" title="' + esc(recs.map(function(r) { return (r.name || '') + ' (' + r.kind + ' #' + r.id + ')'; }).join(', ')) + '">' + label + extra + '</span>';
      h += '<span class="pr-chip">' + m.identity_percent + '%</span>';
      if (m.substitution_count) {
        var subs = m.substitutions.map(function(sx) { return sx.from + sx.position + sx.to; });
        var shown = subs.slice(0, 6).join(' ');
        if (subs.length > 6) shown += ' +' + (subs.length - 6) + ' more';
        h += '<span class="pr-subs" title="' + esc(subs.join(' ')) + '">' + esc(shown) + '</span>';
      }
      h += '</div>';
    });
    h += '</div>';
  }

  h += '<div class="pr-cds-actions">';
  h += '<button class="pr-btn" data-act="cds-boltz" data-key="' + esc(it.key) + '">Boltz</button>';
  if (it.wraps) {
    // A protein row stores one linear coding span, and this ORF occupies
    // two. Boltz still works, because that takes the sequence itself.
    h += '<button class="pr-btn" disabled title="Spans the origin of the circular sequence, so it has no single linear coding span to store. Boltz still works.">Create protein \u2014 n/a</button>';
  } else {
    h += '<button class="pr-btn" data-act="cds-make" data-key="' + esc(it.key) + '">Create protein</button>';
  }
  h += '<button class="pr-btn" data-act="cds-copy" data-key="' + esc(it.key) + '">Copy sequence</button>';
  h += '</div></div>';
  return h;
}

function _prCdsFind(key) {
  var res = _prCds.result;
  if (!res) return null;
  for (var i = 0; i < res.items.length; i++) if (res.items[i].key === key) return res.items[i];
  return null;
}

async function _prRunCdsScan() {
  var o = _prCds.opts;
  o.min_aa = Number((document.getElementById('pr-scan-minaa') || {}).value) || 50;
  o.include_unannotated = !!(document.getElementById('pr-scan-unann') || {}).checked;
  o.only_with_matches = !!(document.getElementById('pr-scan-onlym') || {}).checked;
  o.suppress_overlapping = !!(document.getElementById('pr-scan-overlap') || {}).checked;
  o.hide_common = !!(document.getElementById('pr-scan-common') || {}).checked;
  o.hide_standard_parts = !!(document.getElementById('pr-scan-std') || {}).checked;
  o.common_threshold = Number((document.getElementById('pr-scan-thresh') || {}).value) || 4;
  var mi = (document.getElementById('pr-scan-ident') || {}).value;
  o.min_identity = (mi === '' || mi === undefined) ? 70 : Number(mi);
  if (!o.targets.length) { toast('Pick at least one kind to match against', true); }
  if (!o.sources.length) { toast('Pick at least one kind to scan', true); return; }
  _prCds.running = true; _prCds.error = null;
  await renderProtein(document.getElementById('content'));
  try {
    _prCds.result = await api('POST', '/api/protein/cds-scan', {
      sources: o.sources, min_aa: o.min_aa,
      include_unannotated: o.include_unannotated,
      only_with_matches: o.only_with_matches,
      suppress_overlapping: o.suppress_overlapping,
      hide_common: o.hide_common,
      hide_standard_parts: o.hide_standard_parts,
      common_threshold: o.common_threshold,
      targets: o.targets,
      min_identity: o.min_identity
    });
  } catch (e) {
    _prCds.result = null;
    _prCds.error = 'Scan failed: ' + (e.message || e);
  }
  _prCds.running = false;
  await renderProtein(document.getElementById('content'));
}

async function _prCreateFromCds(key) {
  var it = _prCdsFind(key);
  if (!it) return;
  var suggested = it.cds_name || (it.source.name + ' ORF');
  var name = prompt('Name for the new protein:', suggested);
  if (!name) return;
  try {
    await api('POST', '/api/protein/from-cds', {
      kind: it.source.kind, dna_id: it.source.id,
      start: it.start, end: it.end, strand: it.strand,
      name: name, project: it.source.project || '',
      description: it.cds_name ? ('CDS ' + it.cds_name + ' from ' + it.source.name) : ('ORF from ' + it.source.name)
    });
    toast('Protein created');
    _pr.loaded = false;
    await _prLoadAll();
  } catch (e) { toast('Could not create protein: ' + (e.message || e), true); }
}

/* ── styles ───────────────────────────────────────────────────────────── */
function _prStyles() {
  return '<style>' +
  '.pr-page{max-width:1400px}' +
  '.pr-top{display:flex;align-items:baseline;gap:.8rem;margin-bottom:.9rem}' +
  '.pr-title{margin:0;font-weight:600}' +
  '.pr-count{font-size:.72rem;color:#8a7f72;letter-spacing:.1em;text-transform:uppercase}' +
  '.pr-toolbar{display:flex;gap:.5rem;align-items:center;flex-wrap:wrap;margin-bottom:1rem}' +
  '.pr-spacer{flex:1}' +
  '.pr-input{background:#fff;border:1px solid #d5cec0;border-radius:4px;padding:.38rem .5rem;color:#4a3f35;font-size:.85rem;font-family:inherit}' +
  '.pr-search{min-width:16rem;flex:0 1 22rem}' +
  '.pr-num{width:5.5rem}' +
  '.pr-select{background:#fff;border:1px solid #d5cec0;border-radius:4px;padding:.38rem .4rem;color:#4a3f35;font-size:.85rem;font-family:inherit}' +
  '.pr-label{display:block;font-size:.66rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;margin-bottom:.18rem}' +
  '.pr-hdr{font-size:.72rem;letter-spacing:.12em;text-transform:uppercase;color:#8a7f72;margin-bottom:.6rem}' +
  '.pr-hint{font-size:.76rem}' +
  '.pr-empty{grid-column:1/-1;padding:2.5rem;text-align:center;color:#8a7f72;border:1px dashed #d5cec0;border-radius:8px;background:#fdfcfa}' +
  '.pr-grid{display:grid;grid-template-columns:repeat(var(--pr-cols,4),minmax(0,1fr));gap:.9rem;margin-bottom:1.2rem}' +
  // Dense mode trims the padding and type so six cards across stay legible.
  '.pr-grid.dense .pr-card{padding:.55rem .6rem}' +
  '.pr-grid.dense .pr-card-name{font-size:.86rem}' +
  '.pr-grid.dense .pr-stat-v{font-size:.8rem}' +
  '.pr-grid.dense .pr-stat{padding:.3rem .15rem}' +
  '.pr-grid.dense .pr-stat-l{font-size:.52rem;letter-spacing:.04em}' +
  '.pr-grid.dense .pr-card-desc{display:none}' +
  '.pr-grid.dense .pr-btn{padding:.22rem .4rem;font-size:.7rem}' +
  '.pr-dens{flex-direction:row;align-items:center;gap:.3rem}' +
  '.pr-modes{display:inline-flex;border:1px solid #d5cec0;border-radius:4px;overflow:hidden;margin-left:.4rem}' +
  // Scan view
  '.pr-scanbox{padding:.9rem;margin-bottom:.9rem}' +
  '.pr-scan-row{display:flex;gap:.5rem;align-items:center;flex-wrap:wrap;margin-top:.5rem}' +
  '.pr-scan-lbl{font-size:.64rem;letter-spacing:.11em;text-transform:uppercase;color:#8a7f72}' +
  '.pr-scan-summary{display:flex;gap:.7rem;flex-wrap:wrap;align-items:center;margin:0 0 .8rem;font-size:.8rem;color:#6b6054}' +
  '.pr-cds-list{display:flex;flex-direction:column;gap:.7rem;margin-bottom:1.2rem}' +
  '.pr-cds{background:#fdfcfa;border:1px solid #d5cec0;border-radius:8px;padding:.75rem .85rem}' +
  '.pr-cds-head{display:flex;justify-content:space-between;gap:.8rem;align-items:flex-start;flex-wrap:wrap}' +
  '.pr-cds-name{font-weight:600;color:#4a3f35;font-size:.95rem}' +
  '.pr-cds-nums{display:flex;gap:.3rem;flex-wrap:wrap}' +
  '.pr-matches{display:flex;flex-direction:column;gap:.25rem;margin:.55rem 0 .1rem}' +
  '.pr-match{display:flex;align-items:center;gap:.45rem;flex-wrap:wrap;padding:.28rem .4rem;background:#fff;border:1px solid #e7e0d4;border-radius:4px;font-size:.78rem}' +
  '.pr-match-name{flex:1;min-width:8rem;color:#4a3f35}' +
  '.pr-rel{font-size:.65rem;padding:.14rem .45rem;border-radius:3px;background:#f0ebe3;color:#5a5047;border:1px solid #e0d8cb;white-space:nowrap}' +
  '.pr-rel.ok{background:#e9f0e8;color:#4a6b4d;border-color:#cfe0cd}' +
  '.pr-rel.ala{background:#e8eef5;color:#41607f;border-color:#ccdae8}' +
  '.pr-rel.mut{background:#f6ece7;color:#8a5b4a;border-color:#e6d2c7}' +
  '.pr-chip.ala{background:#e8eef5;color:#41607f;border-color:#ccdae8}' +
  '.pr-chip.mut{background:#f6ece7;color:#8a5b4a;border-color:#e6d2c7}' +
  '.pr-subs{font-family:"SF Mono",Monaco,Consolas,monospace;font-size:.7rem;color:#8a5b4a}' +
  '.pr-cds-actions{display:flex;gap:.35rem;margin-top:.55rem}' +
  '.pr-card{background:#fdfcfa;border:1px solid #d5cec0;border-radius:8px;padding:.8rem .85rem;display:flex;flex-direction:column;transition:box-shadow .15s}' +
  '.pr-card:hover{box-shadow:0 3px 14px rgba(60,52,42,.1)}' +
  '.pr-card.expanded{grid-column:1/-1;box-shadow:0 6px 24px rgba(60,52,42,.14)}' +
  '.pr-card-head{display:flex;align-items:flex-start;gap:.5rem}' +
  '.pr-dot{width:10px;height:10px;border-radius:50%;margin-top:.3rem;flex:none}' +
  '.pr-card-titles{flex:1;min-width:0}' +
  '.pr-card-name{font-weight:600;color:#4a3f35;font-size:.98rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
  '.pr-card-sub{font-size:.72rem;color:#8a7f72;margin-top:.1rem}' +
  '.pr-card-desc{font-size:.8rem;color:#6b6054;margin:.45rem 0 .1rem;line-height:1.35}' +
  '.pr-x{background:none;border:none;color:#b3a695;cursor:pointer;font-size:.95rem;padding:.1rem .25rem;line-height:1;font-family:inherit}' +
  '.pr-x:hover{color:#8a5b5b}' +
  '.pr-stats{display:grid;grid-template-columns:repeat(3,1fr);gap:1px;background:#e7e0d4;border:1px solid #e7e0d4;border-radius:5px;overflow:hidden;margin:.6rem 0 .5rem}' +
  '.pr-stat{background:#fff;padding:.4rem .3rem;text-align:center}' +
  '.pr-stat-v{font-family:"SF Mono",Monaco,Consolas,monospace;font-size:.92rem;color:#4a3f35;font-weight:600}' +
  '.pr-stat-u{font-size:.6rem;font-weight:400;color:#8a7f72;margin-left:.1rem}' +
  '.pr-stat-l{font-size:.58rem;letter-spacing:.07em;text-transform:uppercase;color:#8a7f72;margin-top:.12rem}' +
  '.pr-chips{display:flex;gap:.3rem;flex-wrap:wrap;margin-bottom:.55rem}' +
  '.pr-chip{font-size:.65rem;padding:.12rem .42rem;border-radius:9px;background:#f0ebe3;color:#6b6054;border:1px solid #e0d8cb}' +
  '.pr-chip.ok{background:#e9f0e8;color:#4a6b4d;border-color:#cfe0cd}' +
  '.pr-chip.warn{background:#f6ece7;color:#8a5b4a;border-color:#e6d2c7}' +
  '.pr-actions{display:flex;gap:.35rem;flex-wrap:wrap;margin-top:auto}' +
  '.pr-btn{background:#faf8f4;border:1px solid #d5cec0;border-radius:4px;padding:.28rem .55rem;font-size:.75rem;color:#5a5047;cursor:pointer;font-family:inherit}' +
  '.pr-btn:hover{background:#f0ebe3;border-color:#c4bba9}' +
  '.pr-big{display:block;width:100%;background:#5b7a5e;color:#fff;border:none;border-radius:5px;padding:.5rem;font-size:.85rem;cursor:pointer;margin-bottom:.3rem;font-family:inherit}' +
  '.pr-big:hover{background:#4e6a51}' +
  '.pr-big.warn{background:#8a6a4f}.pr-big.warn:hover{background:#775b43}' +
  '.pr-link{font-size:.75rem;color:#5b7a5e;text-decoration:none;margin-right:.45rem}' +
  '.pr-link:hover{text-decoration:underline}' +
  '.pr-viewer-wrap{margin-top:.7rem;border-top:1px solid #e7e0d4;padding-top:.7rem}' +
  '.pr-viewer-bar{display:flex;gap:.4rem;align-items:center;flex-wrap:wrap;margin-bottom:.5rem}' +
  '.pr-vsel{max-width:16rem}' +
  '.pr-vgroup{display:inline-flex;border:1px solid #d5cec0;border-radius:4px;overflow:hidden}' +
  '.pr-tog{background:#faf8f4;border:none;border-right:1px solid #e7e0d4;padding:.26rem .5rem;font-size:.72rem;color:#6b6054;cursor:pointer;font-family:inherit}' +
  '.pr-tog:last-child{border-right:none}' +
  '.pr-tog.on{background:#5b7a5e;color:#fff}' +
  '.pr-viewer{position:relative;width:100%;height:460px;border:1px solid #d5cec0;border-radius:6px;background:#f7f4ee;overflow:hidden}' +
  '.pr-viewer-msg{position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);color:#8a7f72;font-size:.84rem;text-align:center;padding:1rem;max-width:80%}' +
  '.pr-legend{display:flex;gap:.7rem;flex-wrap:wrap;align-items:center;margin-top:.4rem;font-size:.71rem;color:#6b6054}' +
  '.pr-leg{display:inline-flex;align-items:center;gap:.25rem}' +
  '.pr-leg i{width:11px;height:11px;border-radius:2px;display:inline-block}' +
  '.pr-leg-title{font-size:.63rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72}' +
  '.pr-leg-note{color:#8a7f72}' +
  '.pr-leg-warn{color:#8a5b4a;background:#f6ece7;border:1px solid #e6d2c7;border-radius:4px;padding:.15rem .4rem}' +
  '.pr-form{padding:1rem;margin-bottom:1rem}' +
  '.pr-form .pr-input{width:100%;margin-bottom:.45rem}' +
  '.pr-form-row{display:flex;gap:.6rem;flex-wrap:wrap;align-items:flex-end}' +
  '.pr-form-row .pr-input{width:auto;margin-bottom:0}' +
  '.pr-grow{flex:1;min-width:12rem}.pr-grow .pr-input{width:100%}' +
  '.pr-form-actions{display:flex;gap:.6rem;margin-top:.8rem;align-items:center;flex-wrap:wrap}' +
  '.pr-chosen{margin-top:.3rem;font-size:.78rem}' +
  '.pr-dna-list{display:flex;flex-direction:column;gap:.2rem;margin-top:.4rem;max-height:13rem;overflow:auto}' +
  '.pr-dna-opt{text-align:left;background:#fff;border:1px solid #e7e0d4;border-radius:4px;padding:.3rem .5rem;font-size:.8rem;cursor:pointer;color:#4a3f35;font-family:inherit}' +
  '.pr-dna-opt:hover{background:#f0ebe3}' +
  '.pr-panel{position:fixed;width:360px;max-width:92vw;background:#faf8f4;border:1px solid #d5cec0;border-radius:8px;box-shadow:0 8px 30px rgba(0,0,0,.2);z-index:1200}' +
  '.pr-panel-bar{display:flex;align-items:center;justify-content:space-between;padding:.45rem .7rem;background:#f0ebe3;border-bottom:1px solid #d5cec0;border-radius:8px 8px 0 0;cursor:move;user-select:none}' +
  '.pr-panel-title{font-size:.8rem;color:#4a3f35;display:flex;align-items:center;gap:.4rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
  '.pr-panel-title i{width:9px;height:9px;border-radius:50%;flex:none}' +
  '.pr-panel-body{padding:.7rem;max-height:70vh;overflow:auto}' +
  '.pr-panel-note{font-size:.72rem;color:#8a7f72;line-height:1.45;margin:.3rem 0 .5rem}' +
  '.pr-sec{font-size:.64rem;letter-spacing:.11em;text-transform:uppercase;color:#8a7f72;margin:.8rem 0 .35rem;border-top:1px solid #e7e0d4;padding-top:.5rem}' +
  '.pr-sec:first-child{border-top:none;margin-top:0;padding-top:0}' +
  '.pr-row{display:flex;gap:.35rem;flex-wrap:wrap;align-items:center}' +
  '.pr-mini{font-size:.64rem;letter-spacing:.07em;text-transform:uppercase;color:#8a7f72;display:flex;flex-direction:column;gap:.15rem}' +
  '.pr-check{display:flex;align-items:center;gap:.35rem;font-size:.76rem;color:#6b6054;margin-top:.5rem}' +
  '.pr-kv{display:flex;justify-content:space-between;gap:.6rem;padding:.25rem 0;border-bottom:1px dotted #e7e0d4;font-size:.79rem;color:#6b6054}' +
  '.pr-kv strong{color:#4a3f35;font-family:"SF Mono",Monaco,Consolas,monospace;font-size:.77rem}' +
  '.pr-warn{background:#f6ece7;border:1px solid #e6d2c7;color:#8a5b4a;border-radius:4px;padding:.4rem .5rem;font-size:.76rem;margin:.4rem 0;line-height:1.4}' +
  '.pr-seq{width:100%;font-family:"SF Mono",Monaco,Consolas,monospace;font-size:.67rem;background:#f0ebe3;border:1px solid #d5cec0;border-radius:4px;padding:.4rem;color:#4a3f35;resize:vertical;word-break:break-all}' +
  '.pr-file{display:flex;justify-content:space-between;align-items:center;gap:.5rem;padding:.35rem 0;border-bottom:1px solid #e7e0d4;font-size:.79rem}' +
  '.pr-hits{display:flex;flex-direction:column;gap:.3rem;margin-top:.4rem}' +
  '.pr-hit{display:flex;justify-content:space-between;align-items:center;gap:.5rem;padding:.35rem .45rem;background:#fff;border:1px solid #e7e0d4;border-radius:4px;font-size:.78rem}' +
  '.pr-jobs{padding:1rem}' +
  '.pr-table-wrap{overflow-x:auto}' +
  '.pr-job-detail{display:none}.pr-job-detail.open{display:table-row}' +
  '.pr-files{display:flex;flex-direction:column;gap:.15rem;padding:.4rem 0}' +
  // Declared last so they override the --pr-cols count on small screens.
  '@media(max-width:1200px){.pr-grid{grid-template-columns:repeat(min(var(--pr-cols,4),4),minmax(0,1fr))}}' +
  '@media(max-width:900px){.pr-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}' +
  '@media(max-width:600px){.pr-grid{grid-template-columns:1fr}}' +
  '</style>';
}

registerView('protein', renderProtein);
