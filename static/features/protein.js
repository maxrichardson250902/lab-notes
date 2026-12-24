// Protein feature.
//
// Three views, switched by state rather than by routing:
//   library  — full-width card grid, each card a "top trumps" tile with a
//              structure thumbnail once one exists
//   detail   — one protein, full screen: the 3D viewer panel, a wide table of
//              values, and a BOTTOM DOCK of tool panels (Analyze, Boltz,
//              Structures, Informatics). This mirrors the Cloning page's
//              dock mode: one panel at a time, full width, pinned to the
//              bottom, opened from coloured tabs. Nothing floats.
//   cds      — scan DNA records for coding sequences and match them across
//              the library at the amino acid level.
//
// The viewer is ribbon.js + ribbon-ui.js (plain scripts, no dependencies),
// loaded from /static/features/ the first time a structure is opened.
//
// Thumbnails: the browser renders the structure (Ribbon.snapshot) and posts a
// PNG back to the server. That avoids needing a headless GL renderer in the
// container and costs one small write per structure instead of one per card.
//
// Event handling is delegation-based throughout: controls carry data-act and
// a single listener dispatches, so no handler attributes are built out of JS
// strings (the \x27 quoting trap in CLAUDE_CONTEXT).

var _pr = {
  proteins: [], filtered: [], structures: [], calculations: [], boltzJobs: [],
  runner: null, loaded: false,
  search: '', project: '', sort: 'name',
  openId: null,            // non-null => the full-screen detail view
  activeId: null, editingId: null, dnaPick: null
};

var _pv = {
  loading: null,       // promise while ribbon.js / ribbon-ui.js are loading
  cur: null,           // the ONE live viewer: { id, host, ui, sid }
  structureFor: {},    // protein id -> chosen structure id
  text: {},            // structure id -> file text, so switching back is instant
  shot: {}             // protein id -> a card picture was already attempted
};

var _prMode = 'library';
var _prSearchTimer = null;

// Which dock panel is showing, and how tall the dock is.
// Analyze and Structures are part of the page now — they are reference
// content you read while looking at the structure, not tools you summon.
// Only the two action panels stay as windows.
var _PR_DOCK_TABS = [
  ['boltz',       'Boltz',       '#2f7fb8'],
  ['informatics', 'Informatics', '#d35400']
];

// Residue selection in the sequence box, mirrored into the 3D viewer.

var _prCds = { running: false, result: null, error: null, seqFor: null,
               doneOpen: false, doneExpand: {},   // the "already in your library" section
               segByKey: {},   // key -> aa_start of the segment on the map, or 'whole', or 'aa:scar'
               opts: { sources: ['plasmid'], targets: ['plasmid', 'gblock'],
                       min_aa: 50, include_unannotated: true,
                       only_with_matches: false, hide_common: true, hide_other_frame: true,
                       hide_short_unsupported: true, short_aa: 100,
                       common_threshold: 4, hide_standard_parts: false,
                       suppress_overlapping: true, min_identity: 70,
                       ignore_tags: true, group_by_core: true, auto_link: true } };
var _prPdbHits = null, _prPdbTotal = null;
var _prModules = { items: null, open: false };
var _prLlm = { busy: false, byKey: {}, note: '' };
// The engineering tree: homologs at the top, mutants under them, fusions under each.
var _prTree = { nodes: null, q: '', open: {}, all: false };
var _prAnno = { lastRev: null, lastLabel: '', history: null, forKey: null };

var _prCols = 6;
try {
  // Not `_sc`: every feature is one script, so a var here is a global, and `_sc` is the keyboard-shortcut registry (window._sc).
  var _prColsSaved = localStorage.getItem('pr-cols');
  if (_prColsSaved) _prCols = Math.max(1, Math.min(10, parseInt(_prColsSaved, 10) || 6));
} catch (e) {}

/* ── the structure viewer: ribbon.js + ribbon-ui.js ───────────────────────
   Plain scripts, no dependencies. build.py inlines them ahead of this file
   (FEATURE_ORDER: "ribbon", "ribbon-ui"), so window.Ribbon and window.RibbonUI
   exist at boot and nothing is fetched. If they are somehow missing (an entry
   dropped from FEATURE_ORDER), they are loaded from /static/features/ instead
   of leaving the page without a 3D view. */
var _PV_SCRIPTS = ['/static/features/ribbon.js?v=4', '/static/features/ribbon-ui.js?v=5'];

function _pvLoadScript(src) {
  return new Promise(function(resolve, reject) {
    var el = document.createElement('script');
    el.src = src;
    el.onload = resolve;
    el.onerror = function() { reject(new Error('could not load ' + src)); };
    document.head.appendChild(el);
  });
}

function _pvEnsureLib() {
  if (window.Ribbon && window.RibbonUI) return Promise.resolve();
  if (_pv.loading) return _pv.loading;
  _pv.loading = _pvLoadScript(_PV_SCRIPTS[0]).then(function() { return _pvLoadScript(_PV_SCRIPTS[1]); })
    .then(function() {
      if (!(window.Ribbon && window.RibbonUI)) throw new Error('the viewer scripts did not register');
    }).catch(function(err) { _pv.loading = null; throw err; });
  return _pv.loading;
}

/* ── data ─────────────────────────────────────────────────────────────── */
async function _prLoadAll() {
  try { _pr.proteins = (await api('GET', '/api/protein/proteins')).items || []; } catch (e) { _pr.proteins = []; }
  try { _pr.structures = (await api('GET', '/api/protein/structures')).items || []; } catch (e) { _pr.structures = []; }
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
  return _pr.structures.filter(function(s) { return Number(s.protein_id) === id; });
}
function _prColour(p) { return (p && p.colour) || '#8a7f72'; }
function _prJobsFor(id) {
  return _pr.boltzJobs.filter(function(j) { return Number(j.protein_id) === id; });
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

/* ── top-level render ─────────────────────────────────────────────────── */
async function renderProtein(el) {
  if (!_pr.loaded) await _prLoadAll();

  if (_pr.openId) { await _prRenderDetail(el); return; }
  _prClearDock();
  _prApplyFilters();

  var h = '<div class="pr-page" id="pr-root" style="--pr-cols:' + _prCols + '">';
  h += '<div class="pr-top">';
  h += '<h2 class="pr-title">Protein</h2>';
  h += '<span class="pr-modes">';
  [['library', 'Library'], ['tree', 'Tree'], ['cds', 'CDS scan']].forEach(function(m) {
    h += '<button class="pr-tog' + (_prMode === m[0] ? ' on' : '') + '" data-act="mode" data-val="' + m[0] + '">' + m[1] + '</button>';
  });
  h += '</span>';
  if (_prMode === 'library') h += '<div class="pr-count">' + _pr.filtered.length + ' of ' + _pr.proteins.length + '</div>';
  h += '</div>';

  if (_prMode === 'tree') {
    h += _prTreeViewHTML() + '</div>';
    el.innerHTML = h + _prStyles();
    _prBindRoot();
    _prTreeBind();
    return;
  }

  if (_prMode === 'cds') {
    h += _prCdsViewHTML() + '</div>';
    el.innerHTML = h + _prStyles();
    _prBindRoot();
    _prCdsMountSeqViz();
    return;
  }

  h += '<div class="pr-toolbar">';
  h += '<input id="pr-search" class="pr-input pr-search" placeholder="Search name, description, project\u2026" value="' + esc(_pr.search) + '">';
  h += '<select id="pr-project" class="pr-select"><option value="">All projects</option>';
  _prProjects().forEach(function(pj) {
    h += '<option value="' + esc(pj) + '"' + (_pr.project === pj ? ' selected' : '') + '>' + esc(pj) + '</option>';
  });
  h += '</select>';
  h += '<select id="pr-sort" class="pr-select">';
  [['name', 'Name A\u2013Z'], ['kda-desc', 'Largest first'], ['kda', 'Smallest first'],
   ['pi', 'Lowest pI'], ['len-desc', 'Longest first'], ['recent', 'Recently added']].forEach(function(o) {
    h += '<option value="' + o[0] + '"' + (_pr.sort === o[0] ? ' selected' : '') + '>' + o[1] + '</option>';
  });
  h += '</select>';
  h += '<label class="pr-mini pr-dens">Across<select id="pr-cols" class="pr-select">';
  [2, 3, 4, 5, 6, 8].forEach(function(n) {
    h += '<option value="' + n + '"' + (_prCols === n ? ' selected' : '') + '>' + n + '</option>';
  });
  h += '</select></label>';
  h += '<span class="pr-spacer"></span>';
  h += '<button class="btn" data-act="fold-launcher">Fold something\u2026</button>';
  h += '<button class="btn" data-act="fold-all-wt" title="Fold the WT of every protein that has no model yet">Fold all WT\u2026</button>';
  h += '<button class="btn" data-act="find-dups" title="List proteins that look like the same protein. Read-only.">Find duplicates</button>';
  h += '<button class="btn" data-act="refresh-stats">Refresh stats</button>';
  h += '<button class="btn primary" data-act="new-protein">+ New protein</button>';
  h += '</div>';

  if (_pr.editingId !== null) h += _prFormHTML();
  h += '<div class="pr-grid' + (_prCols >= 5 ? ' dense' : '') + '" id="pr-grid">' + _prGridHTML() + '</div>';
  h += _prJobsSectionHTML();
  h += '</div>';

  el.innerHTML = h + _prStyles();
  _prBindRoot();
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
  var colour = _prColour(p);
  var structs = _prStructuresFor(p.id);
  var h = '<div class="pr-card" data-card="' + p.id + '" style="border-top:3px solid ' + colour + '">';

  // Thumbnail, or a tinted placeholder so the grid keeps an even rhythm.
  h += '<button class="pr-thumb" data-act="open" data-id="' + p.id + '" title="Open">';
  if (p.has_thumbnail) {
    h += '<img src="/api/protein/proteins/' + p.id + '/thumbnail?v=' + encodeURIComponent(p.updated || '') + '" alt="">';
  } else {
    h += '<span class="pr-thumb-none" style="--c:' + colour + '">' +
         (structs.length ? 'open to render' : 'no structure') + '</span>';
  }
  h += '</button>';

  h += '<div class="pr-card-head">';
  h += '<div class="pr-dot" style="background:' + colour + '"></div>';
  h += '<div class="pr-card-titles">';
  h += '<button class="pr-card-name" data-act="open" data-id="' + p.id + '">' + esc(p.name || 'Untitled') + '</button>';
  var sub = [];
  if (p.project) sub.push(esc(p.project));
  if (p.dna_kind) sub.push(esc(p.dna_kind) + ' #' + esc(String(p.dna_id)));
  h += '<div class="pr-card-sub">' + (sub.join(' \u00b7 ') || '<span class="muted">no DNA linked</span>') + '</div>';
  if (p.parent_id) {
    var par = _pr.proteins.filter(function(x) { return x.id === p.parent_id; })[0];
    h += '<div class="pr-card-sub" title="Its place in the engineering tree">\u21b3 ' + esc(p.relation || 'derived') + ' of ' + esc(par ? par.name : '#' + p.parent_id) +
         (p.mutations ? ' \u00b7 ' + esc(p.mutations.length > 30 ? p.mutations.slice(0, 29) + '\u2026' : p.mutations) : '') + '</div>';
  }
  h += '</div>';
  h += '<button class="pr-x" data-act="delete" data-id="' + p.id + '" title="Delete">\u00d7</button>';
  h += '</div>';

  h += '<div class="pr-stats">';
  h += _prStat('Mass', (p.kda === null || p.kda === undefined) ? null : Number(p.kda).toFixed(1), ' kDa', 'Average mass of the translated chain');
  h += _prStat('pI', (p.pi === null || p.pi === undefined) ? null : Number(p.pi).toFixed(2), '', 'Isoelectric point, Expasy ProtParam pKa set');
  h += _prStat('Length', p.seq_len, ' aa', 'Residues from start codon to first stop');
  h += _prStat('GRAVY', (p.gravy === null || p.gravy === undefined) ? null : Number(p.gravy).toFixed(2), '', 'Kyte-Doolittle hydropathy');
  var instab = (p.instability === null || p.instability === undefined) ? null : Number(p.instability).toFixed(1);
  h += _prStat('Instability', instab, '', 'Guruprasad index; above 40 predicts a short in-vivo half-life');
  h += _prStat('\u03b5 280', p.ext_coeff, '', 'Extinction coefficient, M\u207b\u00b9cm\u207b\u00b9');
  h += '</div>';

  h += '<div class="pr-chips">';
  if (instab !== null) {
    var unstable = Number(p.instability) > 40;
    h += '<span class="pr-chip ' + (unstable ? 'warn' : 'ok') + '">' + (unstable ? 'unstable' : 'stable') + '</span>';
  }
  if (p.charge_pos !== null && p.charge_pos !== undefined) {
    var net = Number(p.charge_pos) - Number(p.charge_neg || 0);
    h += '<span class="pr-chip">net ' + (net > 0 ? '+' : '') + net + '</span>';
  }
  h += '<span class="pr-chip' + (structs.length ? ' ok' : '') + '">' + structs.length + ' struct</span>';
  if (p.variant_count) h += '<span class="pr-chip" title="DNA records carrying a variant of this protein">' + p.variant_count + ' variant' + (p.variant_count === 1 ? '' : 's') + '</span>';
  h += '</div>';
  h += _prCardTreeHTML(p);
  h += '</div>';
  return h;
}

// One protein's own family, under its card: the line of ancestors above it,
// then everything derived from it (mutants, homologs, derivatives).
function _prCtRow(x, depth, self) {
  var rel = x.parent_id ? _prRelLabel(x) : '';
  var mut = x.mutations ? (x.mutations.length > 26 ? x.mutations.slice(0, 25) + '\u2026' : x.mutations) : '';
  return '<div class="pr-ct' + (self ? ' self' : '') + '" style="padding-left:' + (depth * 0.85) + 'rem">' +
    (depth ? '<span class="pr-ct-a">\u21b3</span>' : '') +
    (self ? '<span class="pr-ct-n">' + esc(x.name || 'Untitled') + '</span>'
          : '<button class="pr-ct-n" data-act="open-protein" data-id="' + x.id + '" title="Open ' + esc(x.name || '') + '">' + esc(x.name || 'Untitled') + '</button>') +
    (rel ? '<span class="pr-ct-r">' + esc(rel) + (mut ? ' \u00b7 ' + esc(mut) : '') + '</span>' : '') + '</div>';
}

function _prCardTreeHTML(p) {
  var by = {}, kids = {};
  _pr.proteins.forEach(function(x) { by[x.id] = x; if (x.parent_id) (kids[x.parent_id] = kids[x.parent_id] || []).push(x); });
  var up = [], seen = {}, cur = p;
  seen[p.id] = 1;
  while (cur.parent_id && by[cur.parent_id] && !seen[cur.parent_id] && up.length < 6) { cur = by[cur.parent_id]; seen[cur.id] = 1; up.unshift(cur); }
  if (!up.length && !(kids[p.id] || []).length) return '';
  var byName = function(a, b) { return (a.name || '').localeCompare(b.name || ''); };
  var h = '<div class="pr-ctree" title="Where this protein sits in the engineering tree">', depth = 0;
  up.forEach(function(a) { h += _prCtRow(a, depth++, false); });
  h += _prCtRow(p, depth, true);
  var budget = 10, total = 0, trail = {};
  trail[p.id] = 1;
  function count(id, guard) { var n = 0; (kids[id] || []).forEach(function(c) { if (guard[c.id]) return; guard[c.id] = 1; n += 1 + count(c.id, guard); }); return n; }
  total = count(p.id, { [p.id]: 1 });
  function walk(id, d) {
    (kids[id] || []).slice().sort(byName).forEach(function(c) {
      if (trail[c.id] || budget <= 0) return;
      trail[c.id] = 1; budget--;
      h += _prCtRow(c, d, false);
      walk(c.id, d + 1);
    });
  }
  walk(p.id, depth + 1);
  var shown = 10 - budget;
  if (total > shown) h += '<div class="pr-ct muted" style="padding-left:' + ((depth + 1) * 0.85) + 'rem">+' + (total - shown) + ' more</div>';
  return h + '</div>';
}

/* ── detail view ──────────────────────────────────────────────────────── */
async function _prRenderDetail(el) {
  var p = _prById(_pr.openId);
  if (!p) { _pr.openId = null; return renderProtein(el); }
  _pr.activeId = p.id;
  var structs = _prStructuresFor(p.id);
  var colour = _prColour(p);

  var h = '<div class="pr-page pr-detail" id="pr-root">';
  h += '<div class="pr-dhead" style="border-left:4px solid ' + colour + '">';
  h += '<button class="pr-btn" data-act="back">\u2190 Library</button>';
  h += '<div class="pr-dtitles"><div class="pr-dname">' + esc(p.name || 'Untitled') + '</div>';
  var sub = [];
  if (p.project) sub.push(esc(p.project));
  if (p.dna_kind) sub.push(esc(p.dna_kind) + ' #' + esc(String(p.dna_id)));
  if (p.strand === -1) sub.push('\u2212 strand');
  h += '<div class="pr-card-sub">' + (sub.join(' \u00b7 ') || '<span class="muted">no DNA linked</span>') + '</div></div>';
  h += '<span class="pr-spacer"></span>';
  h += '<button class="pr-btn" data-act="edit" data-id="' + p.id + '">Edit</button>';
  h += '<button class="pr-btn" data-act="refresh-one" data-id="' + p.id + '">Recompute</button>';
  h += '<button class="pr-btn" data-act="as-module" data-id="' + p.id + '" title="Copy this protein\u2019s translated sequence into the fusion modules, so future CDS scans recognise it">Add as fusion module</button>';
  h += '</div>';

  if (p.description) h += '<div class="pr-ddesc">' + esc(p.description) + '</div>';

  // ── viewer. The panel (ribbon-ui.js) brings its own toolbar, colour
  // modes, legend, selection and sequence list; this bar only holds what the
  // panel does not: which structure to show, the card picture, copying.
  if (structs.length) {
    var chosen = _pv.structureFor[p.id] || structs[0].id;
    h += '<div class="pr-viewer-bar">';
    h += '<select class="pr-select pr-vsel" data-act="pick-structure" data-id="' + p.id + '">';
    structs.forEach(function(s) {
      h += '<option value="' + s.id + '"' + (Number(chosen) === Number(s.id) ? ' selected' : '') + '>' +
           esc(s.name || s.filename) + '</option>';
    });
    h += '</select>';
    h += '<button class="pr-btn" data-act="vshot" data-id="' + p.id + '" title="Use the current view as this protein\u2019s card picture">Set card image</button>';
    h += '<button class="pr-btn" data-act="copy-seq" data-id="' + p.id + '" title="Copy this protein\u2019s sequence">Copy sequence</button>';
    h += '</div>';
    h += '<div class="pr-viewer pr-viewer-big" id="pr-viewer-' + p.id + '"><div class="pr-viewer-msg">Loading viewer\u2026</div></div>';
  } else {
    h += '<div class="pr-viewer-bar"><span class="muted pr-hint">No structure yet \u2014 upload one or pull a PDB entry from the Structures tab, or run Boltz.</span></div>';
  }

  if (!structs.length) h += _prNoStructurePrompt(p);

  h += '<div class="pr-vtable">' + _prValuesRow(p) + '</div>';

  // ── sequence. With a structure the viewer's own list shows it (and links
  // to the 3D view). Without one there is no panel, so show it plainly.
  if (!structs.length && p.protein_seq) {
    h += '<div class="pr-sect"><div class="pr-sect-h">Sequence<span class="pr-spacer"></span>' +
         '<button class="pr-btn" data-act="copy-seq" data-id="' + p.id + '">Copy</button></div>' +
         '<div class="pr-seqplain">' + esc(p.protein_seq.replace(/(.{10})/g, '$1 ').trim()) + '</div></div>';
  }

  // ── analysis, inline
  h += '<div class="pr-sect pr-two"><div><div class="pr-sect-h">Composition</div>' + _prCompositionHTML(p) + '</div>';
  h += '<div><div class="pr-sect-h">Notes</div>';
  if (p.stats_note) h += '<div class="pr-warn">' + esc(p.stats_note) + '</div>';
  else h += '<div class="muted pr-hint">No warnings from the last translation.</div>';
  h += '<div class="pr-panel-note">Stats are cached on the row; if the linked DNA changes, hit Recompute.</div>';
  h += '</div></div>';

  // ── structures, inline
  h += '<div class="pr-sect"><div class="pr-sect-h">Structures' +
       '<span class="pr-spacer"></span>' +
       '<button class="pr-btn" data-act="pdb-suggest" data-id="' + p.id + '">Suggest PDB</button>' +
       '</div>' + _prStructuresInline(p) + '</div>';

  // ── prediction log
  h += _prVariantsSectionHTML(p);
  h += '<div class="pr-sect"><div class="pr-sect-h">Prediction log</div>' + _prJobLogHTML(p) + '</div>';

  h += '</div>';
  el.innerHTML = h + _prStyles();
  _prBindRoot();
  _prVar.cands = null; _prVar.busy = false;
  _prLoadVariants(p.id);
  _prRenderDock();
  if (structs.length) _prMountViewer(p.id);
}

function _prValuesRow(p) {
  function cell(label, value, hint) {
    return '<div class="pr-vcell"' + (hint ? ' title="' + esc(hint) + '"' : '') + '>' +
      '<div class="pr-vlabel">' + label + '</div>' +
      '<div class="pr-vval">' + (value === null || value === undefined || value === '' ? '\u2014' : esc(String(value))) + '</div></div>';
  }
  var h = '';
  h += cell('Mass', p.kda ? Number(p.kda).toFixed(3) + ' kDa' : null);
  h += cell('Residues', p.seq_len ? p.seq_len + ' aa' : null);
  h += cell('pI', p.pi ? Number(p.pi).toFixed(2) : null, 'Expasy ProtParam pKa set');
  h += cell('GRAVY', (p.gravy === null || p.gravy === undefined) ? null : Number(p.gravy).toFixed(3), 'Kyte-Doolittle; positive = hydrophobic');
  h += cell('Instability', (p.instability === null || p.instability === undefined) ? null :
            Number(p.instability).toFixed(2) + (p.instability > 40 ? ' (unstable)' : ' (stable)'), 'Guruprasad index');
  h += cell('Aromaticity', p.aromaticity ? Number(p.aromaticity).toFixed(1) + ' %' : null);
  h += cell('\u03b5 at 280 nm', p.ext_coeff, 'M\u207b\u00b9cm\u207b\u00b9, all Cys reduced');
  if (p.ext_coeff && p.kda) h += cell('A280, 1 mg/mL', (Number(p.ext_coeff) / (Number(p.kda) * 1000)).toFixed(3));
  h += cell('Charged', '+' + (p.charge_pos || 0) + ' / \u2212' + (p.charge_neg || 0));
  h += cell('Structures', _prStructuresFor(p.id).length);
  h += cell('Boltz jobs', _prJobsFor(p.id).length);
  return h;
}

function _prNoStructurePrompt(p) {
  var h = '<div class="pr-prompt">';
  h += '<div><strong>No structure for this protein yet.</strong>';
  h += '<div class="pr-panel-note" style="margin:.2rem 0 0">Fold it on the 3090, upload a file, or pull an experimental entry from RCSB.</div></div>';
  h += '<div class="pr-row">';
  h += '<button class="pr-big" style="width:auto;margin:0" data-act="quick-fold" data-id="' + p.id + '">Fold with Boltz</button>';
  h += '<button class="pr-btn" data-act="open-boltz">Boltz options\u2026</button>';
  h += '<button class="pr-btn" data-act="fold-launcher" data-id="' + p.id + '">Cofold\u2026</button>';
  h += '<button class="pr-btn" data-act="pdb-suggest" data-id="' + p.id + '">Find in PDB</button>';
  h += '</div></div>';
  return h;
}

function _prStructuresInline(p) {
  var structs = _prStructuresFor(p.id);
  var h = '<div class="pr-two">';
  h += '<div>';
  if (!structs.length) h += '<div class="muted pr-hint">None yet.</div>';
  structs.forEach(function(s) {
    var cur = Number(_pv.structureFor[p.id] || (structs[0] && structs[0].id)) === Number(s.id);
    h += '<div class="pr-file' + (cur ? ' cur' : '') + '"><div><strong>' + esc(s.name || s.filename) + '</strong>' +
         '<div class="muted pr-hint">' + esc(s.file_kind) + ' \u00b7 ' + Math.round((s.size || 0) / 1024) + ' kB' +
         (s.source ? ' \u00b7 ' + esc(s.source) : '') + '</div></div><div>' +
         '<button class="pr-btn" data-act="view-structure" data-id="' + p.id + '" data-sid="' + s.id + '">View</button> ' +
         '<a class="pr-link" href="/api/protein/structures/' + s.id + '/download">Download</a> ' +
         '<span class="dna-del" data-act="del-structure" data-sid="' + s.id + '">\u00d7</span></div></div>';
  });
  h += '</div><div>';
  h += '<div class="pr-row"><input id="pr-struct-file" type="file" accept=".pdb,.cif,.mmcif,.fasta,.fa"></div>';
  h += '<div class="pr-row pr-mt4"><input id="pr-struct-source" class="pr-input" placeholder="Source" style="flex:1;min-width:8rem">';
  h += '<button class="pr-btn" data-act="upload-structure" data-id="' + p.id + '">Upload</button></div>';
  h += '<div class="pr-row pr-mt4"><input id="pr-pdb-id" class="pr-input" placeholder="PDB id" maxlength="4" style="width:6.5rem">';
  h += '<button class="pr-btn" data-act="pdb-fetch" data-id="' + p.id + '">Fetch</button></div>';
  h += '<div id="pr-pdb-hits">' + _prPdbHitsHTML(p) + '</div>';
  h += '</div></div>';
  return h;
}

// Every Boltz run for this protein, newest first, so the page carries its
// own history rather than making you scan the global jobs table.
function _prJobLogHTML(p) {
  var jobs = _prJobsFor(p.id);
  if (!jobs.length) return '<div class="muted pr-hint">No predictions submitted for this protein yet.</div>';
  var h = '<table class="dna-table pr-log"><thead><tr><th>Job</th><th>Run</th><th>Status</th><th>When</th><th></th></tr></thead><tbody>';
  jobs.forEach(function(j) {
    var pm = {};
    try { pm = JSON.parse(j.parameters || '{}'); } catch (e) {}
    var copies = Number(pm.copies || 1);
    var kind = pm.intent === 'aggregation' ? 'self-dock \u00d72' : copies > 1 ? copies + '\u00d7 oligomer' : 'monomer';
    h += '<tr><td class="dna-cell-name">' + esc(j.name || ('job ' + j.id)) + '</td><td>' + kind + '</td>';
    h += '<td><span class="pr-chip ' + _prJobChip(j.status) + '">' + esc(j.status || '') + '</span></td>';
    h += '<td class="muted">' + esc((j.created || '').slice(0, 16).replace('T', ' ')) + '</td>';
    h += '<td><a class="pr-link" href="/api/boltz/jobs/' + j.id + '/yaml" target="_blank">YAML</a>';
    if (j.status === 'done') h += '<button class="pr-btn" data-act="job-attach-here" data-id="' + j.id + '" data-pid="' + p.id + '">Attach model</button>';
    if (j.error) h += '<span class="pr-chip warn" title="' + esc(j.error.slice(0, 300)) + '">error</span>';
    h += '</td></tr>';
  });
  return h + '</tbody></table>';
}

/* ── tool windows: float or dock ──────────────────────────────────────────
   Same model as the Cloning page: coloured edge tabs open windows that
   either FLOAT (movable, resizable, several at once) or DOCK (one at a
   time, full width, pinned above the bottom). The mode is a setting, not
   a hard-coded layout — that was the thing missing from the first pass. */

var _prw = { mode: 'dock', open: {}, front: '', geom: {}, h: 320, built: false };
try {
  _prw.mode = localStorage.getItem('pr-win-mode') || 'dock';
  _prw.h = Math.max(160, Math.min(900, parseInt(localStorage.getItem('pr-dock-h'), 10) || 320));
  _prw.geom = JSON.parse(localStorage.getItem('pr-win-geom') || '{}') || {};
} catch (e) {}

function _prwSave() {
  try {
    localStorage.setItem('pr-win-mode', _prw.mode);
    localStorage.setItem('pr-dock-h', String(_prw.h));
    localStorage.setItem('pr-win-geom', JSON.stringify(_prw.geom));
  } catch (e) {}
}

function _prwDocked() { return _prw.mode !== 'float' || window.innerWidth <= 900; }
function _prwSide() { return _prw.mode === 'side' && window.innerWidth > 900; }

function _prClearDock() {
  var r = document.getElementById('prw-root');
  if (r) r.remove();
  _prw.built = false;
  document.documentElement.classList.remove('pr-dock-open');
  document.documentElement.style.removeProperty('--pr-dock-h');
}

function _prAnyOpen() {
  return _PR_DOCK_TABS.some(function(t) { return _prw.open[t[0]]; });
}

function _prRenderDock() {
  var p = _prById(_pr.openId);
  if (!p) { _prClearDock(); return; }

  var root = document.getElementById('prw-root');
  if (!root) {
    root = document.createElement('div');
    root.id = 'prw-root';
    document.body.appendChild(root);
    root.addEventListener('click', _prDockClick);
  }

  var tabs = _PR_DOCK_TABS;
  var docked = _prwDocked();

  var h = '<div id="prw-tabs" class="pos-bottom">';
  tabs.forEach(function(t) {
    var on = !!_prw.open[t[0]];
    var bg = (docked && on && _prw.front && _prw.front !== t[0]) ? ' bg' : '';
    h += '<button class="prw-tab' + (on ? ' on' : '') + bg + '" data-act="prw-tab" data-k="' + t[0] +
         '" style="--c:' + t[2] + '"><span>' + t[1] + '</span></button>';
  });
  var modeLabel = _prw.mode === 'dock' ? '\u2913 Bottom' : (_prw.mode === 'side' ? '\u21e5 Side' : '\u2922 Float');
  h += '<button class="prw-tab prw-layout" data-act="prw-mode" title="Bottom \u2192 side \u2192 float" style="--c:#8a7f72"><span>' +
       modeLabel + '</span></button>';
  h += '</div>';

  tabs.forEach(function(t) {
    var key = t[0];
    var on = !!_prw.open[key];
    if (!on) return;
    // In dock mode only the front window is visible; the rest wait with a
    // dimmed tab, exactly as the Cloning dock does.
    var hidden = docked && _prw.front && _prw.front !== key;
    var g = _prw.geom[key] || {};
    var style = '--c:' + t[2] + (hidden ? ';display:none' : '');
    if (!docked) {
      style += ';left:' + (g.x || 120) + 'px;top:' + (g.y || 140) + 'px' +
               ';width:' + (g.w || 560) + 'px;height:' + (g.h || 340) + 'px';
    }
    var cls = _prwSide() ? ' prw-side' : (docked ? ' prw-dock' : '');
    h += '<section class="prw' + cls + '" data-k="' + key + '" style="' + style + '">';
    h += '<div class="prw-dh" data-act="prw-grip"></div>';
    h += '<div class="prw-h" data-act="prw-head" data-k="' + key + '">';
    h += '<span class="prw-t">' + t[1] + '</span>';
    h += '<button class="prw-md" data-act="prw-mode" title="' + (docked ? 'Float this window' : 'Dock at the bottom') + '">' +
         (docked ? '\u2922' : '\u2913') + '</button>';
    h += '<button class="prw-x" data-act="prw-close" data-k="' + key + '">\u00d7</button>';
    h += '</div><div class="prw-b">';
    if (key === 'boltz') h += _prBoltzPanel(_prProteinTarget(p));
    else if (key === 'informatics') h += _prInformaticsPanel(p);
    h += '</div><div class="prw-r" data-act="prw-resize" data-k="' + key + '"></div></section>';
  });

  root.innerHTML = h;
  root.className = docked ? 'docked' : 'floating';
  var any = _prAnyOpen();
  var bottomDocked = docked && !_prwSide();
  document.documentElement.classList.toggle('pr-dock-open', bottomDocked && any);
  document.documentElement.classList.toggle('pr-side-open', _prwSide() && any);
  document.documentElement.style.setProperty('--pr-dock-h',
    (bottomDocked && any ? (_prw.h + 44) : 44) + 'px');
  root.querySelectorAll('.prw').forEach(function(el) {
    if (bottomDocked) el.style.height = _prw.h + 'px';
    else if (_prwSide()) el.style.height = '';
  });
  _prwBindDrag(root);
}

function _prwBindDrag(root) {
  // Dock height: drag the window's top edge.
  root.querySelectorAll('[data-act="prw-grip"]').forEach(function(grip) {
    grip.addEventListener('mousedown', function(ev) {
      if (!_prwDocked()) return;
      var y0 = ev.clientY, h0 = _prw.h;
      function move(e) {
        _prw.h = Math.max(160, Math.min(Math.round(window.innerHeight * 0.8), h0 + (y0 - e.clientY)));
        root.querySelectorAll('.prw').forEach(function(el) { el.style.height = _prw.h + 'px'; });
        document.documentElement.style.setProperty('--pr-dock-h', (_prw.h + 44) + 'px');
      }
      function up() {
        document.removeEventListener('mousemove', move);
        document.removeEventListener('mouseup', up);
        _prwSave();
      }
      document.addEventListener('mousemove', move);
      document.addEventListener('mouseup', up);
      ev.preventDefault();
    });
  });
  // Floating: drag by the header, resize from the corner.
  root.querySelectorAll('[data-act="prw-head"]').forEach(function(head) {
    head.addEventListener('mousedown', function(ev) {
      if (_prwDocked() || ev.target.closest('button')) return;
      var key = head.getAttribute('data-k'), el = head.closest('.prw');
      var g = _prw.geom[key] || { x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight };
      var ox = ev.clientX - g.x, oy = ev.clientY - g.y;
      function move(e) {
        g.x = Math.max(0, Math.min(window.innerWidth - 140, e.clientX - ox));
        g.y = Math.max(0, Math.min(window.innerHeight - 40, e.clientY - oy));
        el.style.left = g.x + 'px'; el.style.top = g.y + 'px';
      }
      function up() {
        document.removeEventListener('mousemove', move);
        document.removeEventListener('mouseup', up);
        _prw.geom[key] = g; _prwSave();
      }
      document.addEventListener('mousemove', move);
      document.addEventListener('mouseup', up);
      ev.preventDefault();
    });
  });
  root.querySelectorAll('[data-act="prw-resize"]').forEach(function(grip) {
    grip.addEventListener('mousedown', function(ev) {
      if (_prwDocked()) return;
      var key = grip.getAttribute('data-k'), el = grip.closest('.prw');
      var g = _prw.geom[key] || { x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight };
      var x0 = ev.clientX, y0 = ev.clientY, w0 = el.offsetWidth, h0 = el.offsetHeight;
      function move(e) {
        g.w = Math.max(300, w0 + (e.clientX - x0));
        g.h = Math.max(160, h0 + (e.clientY - y0));
        el.style.width = g.w + 'px'; el.style.height = g.h + 'px';
      }
      function up() {
        document.removeEventListener('mousemove', move);
        document.removeEventListener('mouseup', up);
        _prw.geom[key] = g; _prwSave();
      }
      document.addEventListener('mousemove', move);
      document.addEventListener('mouseup', up);
      ev.preventDefault(); ev.stopPropagation();
    });
  });
}

function _prDockClick(ev) {
  var btn = ev.target.closest('[data-act]');
  if (!btn) return;
  var act = btn.getAttribute('data-act');
  if (act === 'prw-tab') {
    var k = btn.getAttribute('data-k');
    if (_prw.open[k] && (!_prwDocked() || _prw.front === k)) { _prw.open[k] = false; }
    else { _prw.open[k] = true; _prw.front = k; }
    if (!_prw.open[_prw.front]) {
      _prw.front = (_PR_DOCK_TABS.filter(function(t) { return _prw.open[t[0]]; })[0] || ['', ''])[0];
    }
    _prRenderDock();
    return;
  }
  if (act === 'prw-close') {
    var ck = btn.getAttribute('data-k');
    _prw.open[ck] = false;
    if (_prw.front === ck) _prw.front = (_PR_DOCK_TABS.filter(function(t) { return _prw.open[t[0]]; })[0] || ['', ''])[0];
    _prRenderDock();
    return;
  }
  if (act === 'prw-mode') {
    // Cycle bottom -> side -> float, so one control covers all three.
    _prw.mode = _prw.mode === 'dock' ? 'side' : (_prw.mode === 'side' ? 'float' : 'dock');
    _prwSave();
    _prRenderDock();
    return;
  }
  if (act === 'prw-grip' || act === 'prw-resize' || act === 'prw-head') return;
  _prPanelAction(btn, act);
}

/* ── dock panels ──────────────────────────────────────────────────────── */
function _prProteinTarget(p) {
  return { id: p.id, name: p.name, seq_len: p.seq_len,
           kda: p.kda, protein_seq: p.protein_seq, colour: _prColour(p) };
}

// A quick residue-class breakdown from the sequence we already hold, so the
// panel shows something useful without another request.
function _prCompositionHTML(p) {
  var seq = p.protein_seq || '';
  if (!seq) return '<div class="muted pr-hint">No sequence.</div>';
  var classes = [
    ['Hydrophobic', 'AVLIMFWC', '#8a6a4f'],
    ['Polar',       'STNQGY',   '#4f6d8a'],
    ['Positive',    'KRH',      '#5b7a5e'],
    ['Negative',    'DE',       '#8a5b5b'],
    ['Special',     'PX',       '#7a5b6e']
  ];
  var h = '<div class="pr-bars">';
  classes.forEach(function(c) {
    var n = 0;
    for (var i = 0; i < seq.length; i++) if (c[1].indexOf(seq[i]) >= 0) n++;
    var pct = (100 * n / seq.length);
    h += '<div class="pr-bar-row"><span class="pr-bar-l">' + c[0] + '</span>';
    h += '<span class="pr-bar"><i style="width:' + pct.toFixed(1) + '%;background:' + c[2] + '"></i></span>';
    h += '<span class="pr-bar-v">' + pct.toFixed(1) + '%</span></div>';
  });
  return h + '</div>';
}

function _prInformaticsPanel(p) {
  return '<div class="pr-placeholder">' +
    '<div class="pr-ph-title">Informatics</div>' +
    '<div class="pr-panel-note">Placeholder \u2014 nothing wired up here yet.</div>' +
    '</div>';
}

function _prBoltzPanel(t) {
  if (!t.seq_len) {
    return '<div class="pr-warn">No translated sequence, so there is nothing to submit. Link a DNA component, or set coding start/end, then Recompute.</div>';
  }
  var h = '';
  var bad = (t.protein_seq || '').replace(/[ACDEFGHIKLMNPQRSTVWY]/g, '');
  if (bad) {
    return h + '<div class="pr-warn">This sequence contains ' +
      esc(Array.from(new Set(bad.split(''))).join(', ')) +
      ', which Boltz will not accept \u2014 usually an ambiguous base (N) in the DNA.</div>';
  }
  h += '<div class="pr-dock-cols">';

  h += '<div class="pr-dcol"><div class="pr-sec">Predict</div>';
  h += '<div class="pr-panel-note">' + t.seq_len + ' residues' + (t.kda ? ' \u00b7 ' + Number(t.kda).toFixed(1) + ' kDa' : '') + '</div>';
  h += '<button class="pr-big" data-act="boltz-submit" data-copies="1" data-intent="monomer">Predict monomer</button>';
  h += '<div class="pr-sec">Self-association</div>';
  h += '<div class="pr-panel-note">Docks the chain against itself. Read the <strong>interchain ipTM</strong> in the confidence JSON: high means a confident self-interface. Not an aggregation prediction \u2014 Boltz has no such output, and a confident dimer may simply be a real dimer.</div>';
  h += '<button class="pr-big warn" data-act="boltz-submit" data-copies="2" data-intent="aggregation">Run self-dock (\u00d72)</button>';
  h += '</div>';

  h += '<div class="pr-dcol"><div class="pr-sec">Multimerisation</div><div class="pr-row">';
  [['2', 'Dimer'], ['3', 'Trimer'], ['4', 'Tetramer']].forEach(function(o) {
    h += '<button class="pr-btn" data-act="boltz-submit" data-copies="' + o[0] + '" data-intent="multimer">' + o[1] + '</button>';
  });
  h += '</div><div class="pr-row pr-mt4">';
  h += '<input id="pr-copies" class="pr-input pr-num" type="number" min="2" max="8" value="5">';
  h += '<button class="pr-btn" data-act="boltz-submit-custom" data-intent="multimer">Submit custom N</button>';
  h += '</div><div class="pr-panel-note">Capped at 8 chains. Cost scales with total residues \u2014 a tetramer of a ' + (t.seq_len * 4) + '-residue complex.</div>';
  h += '<div class="pr-sec">Parameters</div><div class="pr-row">';
  h += '<label class="pr-mini">Recycles<input id="pr-recycle" class="pr-input pr-num" type="number" min="0" max="10" value="3"></label>';
  h += '<label class="pr-mini">Samples<input id="pr-samples" class="pr-input pr-num" type="number" min="1" max="20" value="1"></label>';
  h += '<label class="pr-mini">Seed<input id="pr-seed" class="pr-input pr-num" type="number" min="0" value="42"></label>';
  h += '</div>';
  h += '<label class="pr-check"><input type="checkbox" id="pr-msa" checked> Use MSA (needs the MSA server; untick for single-sequence)</label>';
  h += '</div>';

  h += '<div class="pr-dcol"><div class="pr-sec">Jobs for this protein</div>';
  var jobs = _prJobsFor(t.id);
  if (!jobs.length) h += '<div class="muted pr-hint">None yet.</div>';
  jobs.slice(0, 10).forEach(function(j) {
    h += '<div class="pr-jobline"><span class="pr-chip ' + _prJobChip(j.status) + '">' + esc(j.status) + '</span> ' +
         esc(j.name || ('job ' + j.id)) +
         ' <a class="pr-link" href="/api/boltz/jobs/' + j.id + '/yaml" target="_blank">YAML</a></div>';
  });
  h += '</div></div>';
  return h;
}

// The protein page's chip CSS calls the error colour 'warn'.
function _prJobChip(status) {
  var c = jobStatusClass(status);
  return c === 'bad' ? 'warn' : c;
}

function _prPdbHitsHTML(p) {
  if (_prPdbHits === null) return '';
  if (_prPdbHits === 'loading') return '<div class="muted pr-hint">Searching RCSB\u2026</div>';
  if (!_prPdbHits.length) return '<div class="muted pr-hint">No hits above the identity cutoff.</div>';
  var h = '<div class="pr-hits">';
  _prPdbHits.forEach(function(hit) {
    var pct = hit.identity_percent, cov = hit.coverage_percent;
    h += '<div class="pr-hit"><div><strong>' + esc(hit.pdb_id) + '</strong> ';
    h += '<span class="pr-chip ' + (pct >= 90 ? 'ok' : (pct >= 50 ? '' : 'warn')) + '">' + (pct == null ? '?' : pct + '%') + ' id</span> ';
    h += '<span class="pr-chip ' + (cov >= 80 ? 'ok' : 'warn') + '">' + (cov == null ? '?' : cov + '%') + ' cov</span>';
    h += '<div class="muted pr-hint">' + esc(hit.title || '') + '</div></div>';
    h += '<button class="pr-btn" data-act="pdb-fetch" data-id="' + p.id + '" data-pdb="' + esc(hit.pdb_id) + '">Add</button></div>';
  });
  h += '</div><div class="pr-panel-note">Judge both. High identity over low coverage is a shared motif, not this protein\u2019s structure.' +
       (_prPdbTotal ? ' ' + _prPdbTotal + ' matched; showing the top ' + _prPdbHits.length + '.' : '') + '</div>';
  return h;
}

/* ── clipboard ────────────────────────────────────────────────────────── */
// navigator.clipboard only exists on https and localhost, so on a lab server
// reached over plain http the old copy buttons silently did nothing. Fall
// back to a hidden textarea and execCommand, which works there.
function _prCopy(text) {
  if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
  return new Promise(function(resolve, reject) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
    document.body.appendChild(ta);
    ta.select();
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    ta.remove();
    if (ok) resolve(); else reject(new Error('the browser blocked copying'));
  });
}

/* ── viewer ───────────────────────────────────────────────────────────── */
// Browsers allow only about 16 live WebGL views, so the viewer is disposed
// before every re-mount, when its host is replaced or detached, and on
// unload. There is only ever one.
function _pvDispose() {
  var c = _pv.cur;
  _pv.cur = null;
  if (c && c.ui) { try { c.ui.dispose(); } catch (e) { /* already gone */ } }
}

// Another view rendering over the page removes the host without telling us,
// and the panel would keep its graphics memory. Watch for that.
var _pvWatching = false;
function _pvWatchHost() {
  if (_pvWatching || typeof MutationObserver === 'undefined') return;
  _pvWatching = true;
  new MutationObserver(function() {
    if (_pv.cur && !document.body.contains(_pv.cur.host)) _pvDispose();
  }).observe(document.body, { childList: true, subtree: true });
  window.addEventListener('pagehide', _pvDispose);
}

// 'plddt' for predictions, 'bfactor' for crystal structures. Said outright
// whenever the page knows where the file came from; left out otherwise, so
// the viewer inspects the file and decides.
function _pvKind(struct) {
  var src = struct.source || '';
  if (/rcsb/i.test(src)) return 'bfactor';
  if (/boltz|alphafold|colabfold/i.test(src + ' ' + (struct.name || ''))) return 'plddt';
  return undefined;
}

async function _prMountViewer(id) {
  // Callers read the id from an attribute, so it can arrive as a string, and
  // the lookups below compare strictly. (The structure picker passed a string,
  // so choosing another structure showed "Nothing to show" even before this
  // viewer replaced the old one.)
  id = Number(id);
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
    host.innerHTML = '<div class="pr-viewer-msg">That file is a sequence, not a structure.</div>';
    return;
  }
  try { await _pvEnsureLib(); }
  catch (e) {
    host.innerHTML = '<div class="pr-viewer-msg">Could not load the structure viewer (' + esc(apiErr(e).message) +
                     '). Check that /static/features/ribbon.js and ribbon-ui.js are being served.</div>';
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
      host.innerHTML = '<div class="pr-viewer-msg">Could not fetch the structure: ' + esc(apiErr(e).message) + '</div>';
      return;
    }
  }
  // The page may have re-rendered while the file was downloading.
  if (document.getElementById('pr-viewer-' + id) !== host || !document.body.contains(host)) return;

  var fmt = (struct.file_kind === 'cif') ? 'cif' : 'pdb';
  var kind = _pvKind(struct);
  var opt = { text: text, format: fmt, name: struct.name || struct.filename || p.name };
  if (kind) opt.kind = kind;

  _pvWatchHost();
  var cur = _pv.cur, ok;
  if (cur && cur.host === host && document.body.contains(host)) {
    // Same panel, another structure: load into it rather than mounting again.
    ok = await cur.ui.load(opt);
    cur.sid = sid;
  } else {
    _pvDispose();
    host.innerHTML = '';
    var ui = RibbonUI.mount(host, opt);
    _pv.cur = { id: id, host: host, ui: ui, sid: sid };
    ok = true;
  }
  if (ok === false) {
    host.innerHTML = '<div class="pr-viewer-msg">The viewer could not read this ' + esc(fmt) + ' file.</div>';
    return;
  }
  // First time this structure is shown and there is no card picture yet.
  if (!p.has_thumbnail && !_pv.shot[id]) {
    _pv.shot[id] = true;
    setTimeout(function() { _prAutoThumb(id, text, fmt, kind); }, 400);
  }
}

// Card pictures are stills, never live viewers. Made once and stored.
async function _prAutoThumb(id, text, fmt, kind) {
  id = Number(id);
  var p = _prById(id);
  if (!p || p.has_thumbnail || !window.Ribbon) return;
  var uri;
  try { uri = Ribbon.snapshot(text, fmt, { width: 480, height: 360, color: kind === 'plddt' ? 'plddt' : 'chain' }); }
  catch (e) { uri = null; }
  if (!uri) return;
  try {
    await api('POST', '/api/protein/proteins/' + id + '/thumbnail', { png: uri });
    p.has_thumbnail = true;
  } catch (e) { /* the card just keeps its placeholder */ }
}

// "Set card image": whatever the live view shows right now.
async function _prCaptureThumb(id, quiet) {
  id = Number(id);
  var cur = _pv.cur;
  if (!cur || cur.id !== id) { if (!quiet) toast('Open the viewer first', true); return; }
  var uri;
  try { uri = cur.ui.png(480, 360); } catch (e) { uri = null; }
  if (!uri) { if (!quiet) toast('Could not capture the view', true); return; }
  try {
    await api('POST', '/api/protein/proteins/' + id + '/thumbnail', { png: uri });
    var p = _prById(id);
    if (p) p.has_thumbnail = true;
    if (!quiet) toast('Card image set');
  } catch (e) { if (!quiet) toast('Could not save the image: ' + apiErr(e).message, true); }
}

/* ── CDS scan ─────────────────────────────────────────────────────────── */
var _PR_RELATIONS = {
  identical:       { label: 'Identical',       cls: 'ok',   note: 'Same protein and same DNA.' },
  codon_optimised: { label: 'Codon-optimised', cls: 'opt',  note: 'Same protein, different codons.' },
  alanine_scan:    { label: 'Alanine scan',    cls: 'ala',  note: 'Every difference is a substitution to alanine.' },
  alanine_revert:  { label: 'Ala reverted',    cls: 'ala',  note: 'Every difference is away from alanine.' },
  point_mutant:    { label: 'Point mutant',    cls: 'mut',  note: 'A few substitutions, same length.' },
  truncation:      { label: 'Truncation',      cls: 'cut',  note: 'A clean prefix or suffix of this CDS.' },
  extension:       { label: 'Extension',       cls: 'cut',  note: 'This CDS is a clean prefix or suffix of it.' },
  fragment:        { label: 'Fragment',        cls: 'cut',  note: 'Sits wholly inside this CDS.' }
};
var _PR_SCAN_KINDS = [['plasmid', 'Plasmids'], ['kitpart', 'Kit parts'],
                      ['gblock', 'gBlocks'], ['part', 'Parts']];

function _prCdsViewHTML() {
  var o = _prCds.opts;
  var hasResult = _prCds.result && _prCds.result.items && _prCds.result.items.length;
  // The everyday controls: where to look, how short a protein to ignore,
  // and the three actions. Everything else is a sensible default behind
  // "More options" rather than a wall of checkboxes.
  var h = '<div class="pr-scanbox pr-scanbar">';
  h += '<span class="pr-scan-lbl">Scan</span>';
  _PR_SCAN_KINDS.forEach(function(k) {
    h += '<button class="pr-tog' + (o.sources.indexOf(k[0]) >= 0 ? ' on' : '') + '" data-act="scan-src" data-val="' + k[0] + '">' + k[1] + '</button>';
  });
  h += '<label class="pr-mini">Min length (aa)<input id="pr-scan-minaa" class="pr-input pr-num" type="number" min="10" max="5000" value="' + o.min_aa + '"></label>';
  h += '<label class="pr-check pr-auto" title="A record that carries a protein already in your library is linked to it, unless it already is. Nothing new is created and your maps are not touched."><input type="checkbox" id="pr-scan-auto"' + (o.auto_link ? ' checked' : '') + '> Link records of proteins already in the library</label>';
  h += '<span class="pr-spacer"></span>';
  h += '<button class="pr-btn" data-act="modules">' + (_prModules.open ? 'Hide' : '\u2699') + ' Tags &amp; fusion parts</button>';
  if (hasResult) {
    h += '<button class="pr-btn" data-act="llm-annotate"' + (_prLlm.busy ? ' disabled' : '') + '>' +
         (_prLlm.busy ? 'Asking the model\u2026' : '\u2728 Suggest names') + '</button>';
  }
  h += '<button class="pr-btn" data-act="families" title="Group the parts of every plasmid and gBlock into families: the WT from the earliest record, and what hangs off it">Related parts\u2026</button>';
  h += '<button class="btn primary" data-act="run-scan"' + (_prCds.running ? ' disabled' : '') + '>' +
       (_prCds.running ? 'Scanning\u2026' : 'Find proteins') + '</button>';
  h += '</div>';

  h += '<details class="pr-adv"><summary>More options</summary><div class="pr-scan-grid">';
  h += '<div><div class="pr-sec">Match against</div><div class="pr-scan-row">';
  _PR_SCAN_KINDS.forEach(function(k) {
    h += '<button class="pr-tog' + (o.targets.indexOf(k[0]) >= 0 ? ' on' : '') + '" data-act="scan-tgt" data-val="' + k[0] + '">' + k[1] + '</button>';
  });
  h += '</div></div>';
  h += '<div><div class="pr-sec">Thresholds</div><div class="pr-scan-row">';
  h += '<label class="pr-mini">Min identity %<input id="pr-scan-ident" class="pr-input pr-num" type="number" min="0" max="100" value="' + o.min_identity + '"></label>';
  h += '<label class="pr-mini">Backbone if in \u2265<input id="pr-scan-thresh" class="pr-input pr-num" type="number" min="2" max="99" value="' + o.common_threshold + '"></label>';
  h += '<label class="pr-mini" title="Used by the short-ORF filter below">Short means under (aa)<input id="pr-scan-shortaa" class="pr-input pr-num" type="number" min="20" max="2000" value="' + o.short_aa + '"></label>';
  h += '</div></div>';
  h += '<div><div class="pr-sec">Filters</div>';
  [['pr-scan-unann', 'include_unannotated', 'Include unannotated ORFs'],
   ['pr-scan-overlap', 'suppress_overlapping', 'Drop ORFs overlapping an annotated CDS'],
   ['pr-scan-common', 'hide_common', 'Hide backbone parts'],
   ['pr-scan-frame', 'hide_other_frame', 'Hide ORFs that are probably another frame'],
   ['pr-scan-short', 'hide_short_unsupported', 'Hide short ORFs with no tag, fusion part, annotation or gBlock behind them'],
   ['pr-scan-std', 'hide_standard_parts', 'Hide recognised standard parts'],
   ['pr-scan-tags', 'ignore_tags', 'Ignore tags when matching'],
   ['pr-scan-core', 'group_by_core', 'One row per protein, however it is tagged'],
   ['pr-scan-onlym', 'only_with_matches', 'Only proteins with related sequences']].forEach(function(c) {
    h += '<label class="pr-check"><input type="checkbox" id="' + c[0] + '"' + (o[c[1]] ? ' checked' : '') + '> ' + c[2] + '</label>';
  });
  h += '</div></div></details>';

  if (_prModules.open) h += _prModulesHTML();
  if (_prCds.error) h += '<div class="pr-warn">' + esc(_prCds.error) + '</div>';
  if (_prCds.running) h += '<div class="pr-empty">Scanning \u2014 reading every record and translating six frames.</div>';
  else if (_prCds.result) h += _prCdsResultsHTML(_prCds.result);
  else if (!_prCds.error) h += '<div class="pr-empty">Nothing scanned yet.</div>';
  return h;
}

// The library of pieces a construct can be built from. Short motifs ship
// built in; carriers like MBP and SUMO have to be pasted once, because a
// 370-residue domain written from memory would mis-split every construct
// that uses it.
function _prModulesHTML() {
  var h = '<div class="pr-scanbox"><div class="pr-sec">Fusion modules</div>';
  h += '<div class="pr-panel-note">Recognised pieces are stripped from a CDS so the protein of interest can be matched and folded on its own. ' +
       'His / Strep / FLAG / TEV and friends are built in. <strong>Carriers (MBP, SUMO, GST, Trx\u2026) are not</strong> \u2014 ' +
       'paste the sequence from the vector map you actually use and it will be recognised everywhere. ' +
       'Or open a saved protein in the library and use <strong>Add as fusion module</strong> to copy its sequence in.</div>';
  var items = _prModules.items;
  if (items === null) { h += '<div class="muted pr-hint">Loading\u2026</div>'; return h + '</div>'; }
  var byCat = {};
  items.forEach(function(m) { (byCat[m.category] = byCat[m.category] || []).push(m); });
  ['carrier', 'tag', 'protease', 'linker', 'vector'].forEach(function(cat) {
    var list = byCat[cat] || [];
    h += '<div class="pr-sec pr-mt5">' + cat + ' (' + list.length + ')</div>';
    if (!list.length) h += '<div class="muted pr-hint">None yet.</div>';
    h += '<div class="pr-modlist">';
    list.forEach(function(m) {
      h += '<span class="pr-mod ' + esc(cat) + '" title="' + esc(m.sequence.slice(0, 60)) +
           (m.sequence.length > 60 ? '\u2026' : '') + '">' + esc(m.name) +
           '<span class="pr-mod-n">' + m.sequence.length + '</span>' +
           (m.foldable ? '<span class="pr-mod-f" title="Long enough to fold on its own">\u2698</span>' : '') +
           (m.builtin ? '' : '<button class="pr-mod-x" data-act="mod-del" data-id="' + m.id + '">\u00d7</button>') +
           '</span>';
    });
    h += '</div>';
  });
  h += '<div class="pr-sec pr-mt6">Add a module</div><div class="pr-row">';
  h += '<input id="pr-mod-name" class="pr-input" placeholder="Name, e.g. MBP" style="width:9rem">';
  h += '<select id="pr-mod-cat" class="pr-select">';
  ['carrier', 'tag', 'protease', 'linker', 'vector'].forEach(function(c) { h += '<option value="' + c + '">' + (c === 'vector' ? 'vector (never a POI)' : c) + '</option>'; });
  h += '</select>';
  h += '<button class="pr-btn" data-act="mod-add">Add</button></div>';
  h += '<textarea id="pr-mod-seq" class="pr-seq" rows="3" placeholder="Amino acid sequence" style="margin-top:.35rem"></textarea>';
  h += '<div class="pr-panel-note">Under 25 residues is matched exactly; longer is matched at 90 % identity, so a vector\u2019s own copy still counts.</div>';
  return h + '</div>';
}

// Ask the model to tidy up names and notes. Everything comes back as a
// suggestion with a confidence; nothing is written until it is accepted.
// The model shares the 3090 with Boltz, so this will wait if a fold is
// mid-run.
// Write a scan hit onto its record's map. Every write snapshots the whole
// .gb first, so the revision number in the toast is an exact undo point.
async function _prAnnotateCds(key) {
  var it = _prCdsFind(key);
  if (!it) return;
  var suggested = it.suggested_name || it.cds_name || 'ORF';
  var name = await uiAsk('Feature name to write onto the map:', suggested);
  if (!name) return;
  try {
    var r = await api('POST', '/api/protein/gb/annotate-cds', {
      kind: it.source.kind, dna_id: it.source.id,
      start: it.start, end: it.end, strand: it.strand,
      name: name, colour: '#2f7fb8', type: 'CDS',
      note: 'Added from the CDS scan' + (it.architecture ? ' \u2014 ' + it.architecture : '')
    });
    _prAnno.lastRev = r.revision;
    _prAnno.lastLabel = name;
    toast('Annotated. Revision ' + r.revision + ' holds the previous map \u2014 use History to revert.');
    _prAnno.forKey = key;
    await _prLoadGbHistory(it);
  } catch (e) {
    toast(e.message && e.message.indexOf('already covers') >= 0
          ? 'That region is already annotated on this map'
          : 'Could not annotate: ' + apiErr(e).message, true);
  }
}

async function _prLoadGbHistory(it) {
  try {
    var d = await api('GET', '/api/protein/gb/' + encodeURIComponent(it.source.kind) + '/' + it.source.id + '/features');
    _prAnno.history = d.revisions || [];
  } catch (e) {
    _prAnno.history = [];
    toast('Could not load history: ' + apiErr(e).message, true);
  }
  await renderProtein(document.getElementById('content'));
}

async function _prShowGbHistory(key) {
  var it = _prCdsFind(key);
  if (!it) return;
  if (_prAnno.forKey === key && _prAnno.history) {
    _prAnno.forKey = null; _prAnno.history = null;
    await renderProtein(document.getElementById('content'));
    return;
  }
  _prAnno.forKey = key;
  await _prLoadGbHistory(it);
}

async function _prGbRevert(rev, key) {
  var it = _prCdsFind(key);
  if (!(await uiConfirm('Restore the map to revision ' + rev + '? The current version is saved first, so this is undoable too.', 'Restore'))) return;
  try {
    await api('POST', '/api/protein/gb/history/' + rev + '/revert');
    toast('Map restored from revision ' + rev);
    if (it) await _prLoadGbHistory(it);
  } catch (e) { toast('Revert failed: ' + apiErr(e).message, true); }
}

async function _prLlmAnnotate() {
  var res = _prCds.result;
  if (!res || !res.items || !res.items.length) return;
  _prLlm.busy = true;
  await renderProtein(document.getElementById('content'));
  var payload = res.items.slice(0, 40).map(function(it) {
    return { key: it.key, aa_len: it.aa_len, cds_name: it.cds_name,
             architecture: it.architecture, source: it.source, record_use: it.record_use, gblock_use: it.gblock_use,
             named_modules: it.named_modules, matches: (it.matches || []).slice(0, 4) };
  });
  try {
    var d = await api('POST', '/api/protein/llm-annotate', { items: payload });
    (d.items || []).forEach(function(sgg) { _prLlm.byKey[sgg.key] = sgg; });
    toast((d.items || []).length + ' suggestion' + ((d.items || []).length === 1 ? '' : 's'));
  } catch (e) {
    toast('LLM: ' + apiErr(e).message, true);
  }
  _prLlm.busy = false;
  await renderProtein(document.getElementById('content'));
}

async function _prLlmApply(key) {
  var sg = _prLlm.byKey[key];
  var it = _prCdsFind(key);
  if (!sg || !it) return;
  try {
    await api('POST', '/api/protein/apply-annotation', {
      kind: it.source.kind, dna_id: it.source.id, use: sg.use
    });
    toast('Note saved to ' + it.source.kind + ' #' + it.source.id);
    delete _prLlm.byKey[key];
    await renderProtein(document.getElementById('content'));
  } catch (e) { toast('Could not save: ' + apiErr(e).message, true); }
}

async function _prLoadModules() {
  try { _prModules.items = (await api('GET', '/api/protein/modules')).items || []; }
  catch (e) { _prModules.items = []; toast('Could not load modules: ' + apiErr(e).message, true); }
  await renderProtein(document.getElementById('content'));
}

async function _prAddModule() {
  var name = ((document.getElementById('pr-mod-name') || {}).value || '').trim();
  var seq = ((document.getElementById('pr-mod-seq') || {}).value || '').trim();
  if (!name || !seq) { toast('Name and sequence are both needed', true); return; }
  try {
    await api('POST', '/api/protein/modules', {
      name: name, category: (document.getElementById('pr-mod-cat') || {}).value || 'carrier',
      sequence: seq
    });
    toast('Module added \u2014 re-run the scan to use it');
    _prModules.items = null;
    await _prLoadModules();
  } catch (e) { toast('Could not add: ' + apiErr(e).message, true); }
}

function _prCdsResultsHTML(res) {
  var h = '<div class="pr-scan-summary">';
  h += '<span class="pr-sum-n">' + res.total_cds + '</span><span class="pr-sum-l">shown</span>';
  h += '<span class="pr-sum-n">' + (res.unique_proteins || res.total_cds) + '</span><span class="pr-sum-l">unique</span>';
  h += '<span class="pr-sum-n">' + res.records_scanned + '</span><span class="pr-sum-l">records</span>';
  if (res.hidden_common) h += '<span class="pr-chip">' + res.hidden_common + ' backbone hidden</span>';
  if (res.hidden_short) h += '<span class="pr-chip" title="ORFs under ' + res.short_aa + ' aa with no annotation, tag or fusion part, gBlock (with a restriction site) or saved protein behind them. Untick the short-ORF filter under More options to see them.">' + res.hidden_short + ' short unsupported hidden</span>';
  if (res.hidden_other_frame) h += '<span class="pr-chip" title="Mostly covered by a longer ORF in the same record, so the same DNA read in another frame. Untick \u201cHide ORFs that are probably another frame\u201d under More options to see them.">' + res.hidden_other_frame + ' other-frame hidden</span>';
  var fresh = _prNewCandidates(), freshReal = fresh.filter(function(r) { return !r.junk; }).length;
  if (freshReal) {
    h += '<button class="btn primary" data-act="bulk-add" title="One list: records, use notes and an editable name for each">Add ' + freshReal + ' new protein' + (freshReal === 1 ? '' : 's') + '\u2026</button>';
  }
  var known = _prLinkableKnown();
  if (known.length) {
    var nrec = 0; known.forEach(function(x) { nrec += (x.it.occurrences || []).length; });
    h += '<button class="pr-btn primaryish" data-act="link-known" title="These proteins are already in your library; their records just are not linked yet">Link ' + nrec + ' record' + (nrec === 1 ? '' : 's') + ' to proteins you already have</button>';
  }
  Object.keys(res.relation_counts || {}).forEach(function(r) {
    var m = _PR_RELATIONS[r] || { label: r, cls: '' };
    h += '<span class="pr-rel ' + m.cls + '">' + res.relation_counts[r] + ' ' + m.label.toLowerCase() + '</span>';
  });
  h += '</div>';
  var au = res.auto || {};
  if ((au.linked || []).length || (au.skipped || []).length) {
    h += '<div class="pr-known pr-autorep">';
    if ((au.linked || []).length) h += '<div><strong>Linked to proteins already in the library:</strong> ' + au.linked.map(function(x) { return esc(x.name) + ' (' + x.records + ' record' + (x.records === 1 ? '' : 's') + ')'; }).join(', ') + '</div>';
    (au.skipped || []).forEach(function(x) { h += '<div class="muted">Could not link ' + esc(x.name) + ': ' + esc(x.reason) + '</div>'; });
    h += '</div>';
  }
  if (!res.items.length) return h + '<div class="pr-empty">Nothing matched those settings. Try lowering the minimum length.</div>';
  // Proteins already in the library and fully linked are finished business.
  // They go to the bottom, collapsed, one compact row each, so the cards you
  // still have to decide on are not buried under them.
  var todo = res.items.filter(function(it) { return !_prCardDone(it); });
  var done = res.items.filter(_prCardDone);
  if (todo.length) h += '<div class="pr-cds-list">' + todo.map(_prCdsItemHTML).join('') + '</div>';
  else h += '<div class="pr-empty">Everything found is already in your library.</div>';
  if (done.length) h += _prDoneSectionHTML(done);
  return h;
}

// One protein found in the DNA manager. The card answers three questions in
// order: what is it and how is it built, which records carry it, and what
// can I do with it. The one action that matters — Add to library — creates
// the protein, links every record carrying it and annotates their maps, so
// it is the only prominent button. The rest is under "More".
// The proteins in this scan that are already in the library with every record
// linked. Maps being annotated or not is NOT a reason to keep a card up top:
// auto-link links without annotating, so that would leave most of them there.
function _prCardPoi(it) {
  var segs = it.segments || [];
  return segs.filter(function(x) { return x.role === 'poi' && x.is_core; })[0] ||
         segs.filter(function(x) { return x.role === 'poi'; })[0] || null;
}

function _prCardDone(it) {
  var seg = _prCardPoi(it);
  return !!(seg && seg.library && seg.library.all_linked);
}

function _prDoneSectionHTML(done) {
  var open = _prCds.doneOpen, unmarked = 0;
  done.forEach(function(it) { if (!_prCardPoi(it).library.all_annotated) unmarked++; });
  var h = '<div class="pr-done"><button class="pr-done-h" data-act="done-toggle">' +
          '<span class="pr-done-c">' + (open ? '\u25be' : '\u25b8') + '</span> Already in your library <strong>(' + done.length + ')</strong>' +
          (unmarked ? '<span class="muted pr-hint"> \u00b7 ' + unmarked + ' with maps not annotated yet</span>' : '') + '</button>';
  if (!open) return h + '</div>';
  h += '<div class="pr-done-b">';
  done.forEach(function(it) {
    var seg = _prCardPoi(it), lib = seg.library, occ = it.occurrences || [];
    var recs = occ.slice(0, 3).map(function(o) { return o.name || (o.kind + ' #' + o.id); }).join(', ') + (occ.length > 3 ? ' +' + (occ.length - 3) : '');
    var ex = !!_prCds.doneExpand[it.key];
    h += '<div class="pr-done-r"><i style="background:' + (lib.colour || '#8a7f72') + '"></i>' +
         '<strong>' + esc(lib.name) + '</strong><span class="muted pr-hint">' + seg.length + ' aa \u00b7 ' + esc(recs) + '</span>' +
         '<span class="pr-spacer"></span>' +
         (lib.all_annotated ? '<span class="pr-chip ok">maps annotated</span>'
                            : '<button class="pr-btn" data-act="cds-adopt" data-key="' + esc(it.key) + '" data-aa="' + seg.aa_start + '" title="Write the POI, tags and scar onto these records\u2019 maps">Annotate maps</button>') +
         '<button class="pr-btn" data-act="open-protein" data-id="' + lib.id + '">Open</button>' +
         '<button class="pr-btn" data-act="done-expand" data-key="' + esc(it.key) + '">' + (ex ? 'Hide card' : 'Card') + '</button></div>';
    if (ex) h += '<div class="pr-done-card">' + _prCdsItemHTML(it) + '</div>';
  });
  return h + '</div></div>';
}

function _prCdsItemHTML(it) {
  var open = _prCds.seqFor === it.key;
  var pieces = it.segments || [];
  var h = '<div class="pr-cds' + (open ? ' open' : '') + '">';

  h += '<div class="pr-cds-head"><div>';
  h += '<div class="pr-cds-name">' + esc(it.suggested_name || it.cds_name || 'unnamed protein') +
       (it.standard_part ? '<span class="pr-rel ok">' + esc(it.standard_part) + '</span>' : '') + '</div>';
  var gbn = (it.gblocks || []).filter(function(g) { return g.use; })[0];
  if (gbn) h += '<div class="pr-card-sub" title="From the gBlock\u2019s use note">gBlock <strong>' + esc(gbn.name) + '</strong> \u2014 ' + esc(gbn.use) + '</div>';
  h += '<div class="pr-card-sub">' + esc(it.source.kind) + ' #' + it.source.id + ' \u00b7 ' + esc(it.source.name || '') +
       ((it.occurrence_count || 1) > 1 ? ' \u00b7 +' + ((it.occurrence_count || 1) - 1) + ' more' : '') + '</div>';
  h += '</div><div class="pr-cds-nums">';
  h += '<span class="pr-chip">' + it.aa_len + ' aa</span>';
  if (it.kda) h += '<span class="pr-chip">' + Number(it.kda).toFixed(1) + ' kDa</span>';
  if (it.probable_other_frame) h += '<span class="pr-chip warn" title="Mostly covered by a longer ORF in the same record, so probably the same DNA read in another frame rather than a protein">probably another frame</span>';
  if (it.wraps) h += '<span class="pr-chip" title="This CDS crosses position 1 of the circular map. It is handled as one coding sequence.">crosses origin</span>';
  h += '</div></div>';

  // How it is built.
  if ((it.modules || []).length || pieces.length) {
    var parts = [];
    (it.modules || []).forEach(function(m) { parts.push({ s: m.start, kind: m.category, name: m.name }); });
    pieces.forEach(function(sg) {
      if (sg.role === 'carrier') return;           // already drawn as a module
      parts.push({ s: sg.aa_start - 1, kind: sg.is_core ? 'poi' : 'segment',
                   name: (sg.is_core ? 'POI' : 'protein') + ' \u00b7 ' + sg.length + ' aa' });
      if (sg.scar) parts.push({ s: sg.aa_end, kind: 'scar', name: sg.scar + ' scar' });
    });
    parts.sort(function(a, b) { return a.s - b.s; });
    h += '<div class="pr-arch">';
    parts.forEach(function(p, i) {
      if (i) h += '<span class="pr-arch-j">\u2013</span>';
      h += '<span class="pr-arch-p ' + esc(p.kind) + '">' + esc(p.name) + '</span>';
    });
    h += '</div>';
  }

  // Which records carry it, and how each one is tagged.
  var occ = it.occurrences || [];
  if (occ.length > 1 || (occ[0] && occ[0].architecture && occ[0].architecture.indexOf('\u2013') >= 0)) {
    h += '<div class="pr-vars"><span class="pr-vars-h">' + occ.length + ' record' + (occ.length === 1 ? '' : 's') + ' carry this protein</span>';
    occ.forEach(function(o) {
      h += '<div class="pr-var"><span class="pr-var-n">' + esc(o.name || (o.kind + ' #' + o.id)) + '</span>' +
           '<span class="pr-var-a">' + esc((o.architecture || '').replace(/ - /g, ' \u2013 ')) + '</span>' +
           '<span class="muted pr-hint">' + esc(o.kind) + ' #' + o.id + '</span></div>';
    });
    h += '</div>';
  }

  // A part the annotation names but the library cannot recognise yet.
  (it.needs_sequence_for || []).forEach(function(nm) {
    h += '<div class="pr-warn pr-warn-act"><span>The annotation mentions <strong>' + esc(nm) +
         '</strong> but its sequence is not in the library, so it cannot be split off.</span>' +
         '<button class="pr-btn" data-act="modules-for" data-name="' + esc(nm) + '">Add ' + esc(nm) + ' sequence</button></div>';
  });
  (it.issues || []).forEach(function(m) { h += '<div class="pr-warn">' + esc(m) + '</div>'; });

  var sg = _prLlm.byKey[it.key];
  if (sg) {
    h += '<div class="pr-llm"><span class="pr-llm-tag">LLM</span>';
    if (sg.name) h += '<strong>' + esc(sg.name) + '</strong>';
    if (sg.confidence) h += '<span class="pr-chip ' + (sg.confidence === 'high' ? 'ok' : (sg.confidence === 'low' ? 'warn' : '')) + '">' + esc(sg.confidence) + '</span>';
    if (sg.use) h += '<div class="pr-llm-use">' + esc(sg.use) + '</div>';
    if (sg.reason) h += '<div class="muted pr-hint">' + esc(sg.reason) + '</div>';
    (sg.links || []).forEach(function(l) { h += '<div class="muted pr-hint">\u2194 ' + esc(l.key) + ' \u2014 ' + esc(l.note) + '</div>'; });
    h += '<div class="pr-row" style="margin-top:.35rem">';
    if (sg.use) h += '<button class="pr-btn" data-act="llm-apply" data-key="' + esc(it.key) + '">Save note to ' + esc(it.source.kind) + ' #' + it.source.id + '</button>';
    h += '<button class="pr-btn" data-act="llm-drop" data-key="' + esc(it.key) + '">Dismiss</button></div></div>';
  }

  // The proteins in this construct, each with the one action that matters.
  var anyLib = false;
  if (pieces.length) {
    h += '<div class="pr-segs">';
    pieces.forEach(function(sp) {
      var lib = sp.library;
      if (lib) anyLib = true;
      var label = sp.role === 'carrier' ? (sp.carrier_name + ' (carrier)') : (sp.is_core ? 'POI' : 'protein');
      h += '<div class="pr-seg"><span class="pr-chip ' + (sp.role === 'carrier' ? 'tag' : 'ok') + '">' + esc(label) + '</span>';
      h += '<span class="pr-chip">' + sp.length + ' aa</span>';
      if (sp.met_removed) h += '<span class="pr-chip" title="The start codon\u2019s Met is cleaved by methionine aminopeptidase (next residue is small), so the POI starts at residue 2">\u2212 Met</span>';
      if (sp.scar) h += '<span class="pr-chip warn" title="Trimmed from the POI and annotated separately">+ ' + esc(sp.scar) + ' scar</span>';
      if (sp.downstream_of_protease) h += '<span class="pr-chip">after ' + esc(sp.preceded_by || 'protease') + '</span>';
      h += '<span class="pr-spacer"></span>';
      if (lib) {
        h += '<span class="pr-known-inline"><i style="background:' + (lib.colour || '#8a7f72') + '"></i>' + esc(lib.name) + '</span>';
        if (!lib.all_linked) {
          h += '<button class="pr-btn primaryish" data-act="cds-adopt" data-key="' + esc(it.key) + '" data-aa="' + sp.aa_start + '">Link ' + occ.length + ' record' + (occ.length === 1 ? '' : 's') + '</button>';
        } else if (!lib.all_annotated) {
          h += '<span class="pr-chip ok">\u2713 linked</span>' +
               '<button class="pr-btn primaryish" data-act="cds-adopt" data-key="' + esc(it.key) + '" data-aa="' + sp.aa_start + '" title="Write the POI, tags and scar onto these records\u2019 maps">Annotate maps</button>';
        } else {
          h += '<span class="pr-chip ok">\u2713 linked + annotated</span>';
        }
        h += '<button class="pr-btn" data-act="open-protein" data-id="' + lib.id + '">Open</button>';
      } else {
        h += '<button class="pr-btn primaryish" data-act="cds-adopt" data-key="' + esc(it.key) + '" data-aa="' + sp.aa_start + '">Add to library</button>';
      }
      h += '<button class="pr-btn" data-act="cds-fold-seg" data-key="' + esc(it.key) + '" data-aa="' + sp.aa_start + '">Fold</button>';
      h += '<button class="pr-btn" data-act="cds-seg-show" data-key="' + esc(it.key) + '" data-aa="' + sp.aa_start + '">Map</button>';
      h += '</div>';
    });
    h += '</div>';
  } else {
    h += '<div class="pr-cds-actions"><button class="pr-btn primaryish" data-act="cds-fold" data-key="' + esc(it.key) + '" data-what="full">Fold</button>' +
         '<button class="pr-btn" data-act="cds-seq" data-key="' + esc(it.key) + '">' + (open ? 'Hide map' : 'Map') + '</button></div>';
  }
  // Only worth a banner when it is a near miss, not an exact piece match.
  var nl = it.near_library, nearShown = false;
  if (nl && !anyLib && nl.kind !== 'unrelated') {
    nearShown = true;
    var poiSeg = _prCardPoi(it);
    h += '<div class="pr-known pr-near"><i style="background:' + (nl.colour || '#8a7f72') + '"></i>' +
         '<span>Not the same protein as <strong>' + esc(nl.name) + '</strong>, but <span class="pr-chip pr-rel-' + (nl.kind === 'point_mutant' ? 'mutant' : (nl.kind === 'homolog' ? 'homolog' : 'derivative')) + '">' + esc((nl.kind || '').replace('_', ' ')) + '</span> ' +
         '<span class="pr-tn-mut" title="Numbered from the first residue after the start Met">' + esc(nl.summary) + '</span> <span class="muted pr-hint">' + nl.identity + '% identical</span></span>' +
         '<span class="pr-spacer"></span>' +
         (poiSeg ? '<button class="pr-btn primaryish" data-act="cds-adopt" data-key="' + esc(it.key) + '" data-aa="' + poiSeg.aa_start + '" title="Add it as its own protein, related to ' + esc(nl.name) + '">Add as related to ' + esc(nl.name) + '</button>' : '') +
         '<button class="pr-btn" data-act="open-protein" data-id="' + nl.id + '">Open ' + esc(nl.name) + '</button></div>';
  }
  var lm = it.library_match;
  if (lm && !anyLib && !nearShown) {
    h += '<div class="pr-known"><i style="background:' + (lm.colour || '#8a7f72') + '"></i>Similar to <strong>' + esc(lm.name) + '</strong> in your library' +
         '<span class="pr-chip">' + esc(lm.relation) + (lm.identity_percent ? ' \u00b7 ' + lm.identity_percent + '%' : '') + '</span>' +
         '<span class="pr-spacer"></span><button class="pr-btn" data-act="open-protein" data-id="' + lm.id + '">Open it</button></div>';
  }

  // Everything else, out of the way.
  h += '<details class="pr-more"><summary>More</summary><div class="pr-cds-actions">';
  h += '<button class="pr-btn" data-act="cds-seq" data-key="' + esc(it.key) + '">' + (open ? 'Hide map' : 'Whole CDS on map') + '</button>';
  if (pieces.length) h += '<button class="pr-btn" data-act="cds-fold" data-key="' + esc(it.key) + '" data-what="full">Fold whole construct</button>';
  pieces.forEach(function(sp) {
    if (sp.scar) h += '<button class="pr-btn" data-act="cds-fold-seg" data-key="' + esc(it.key) + '" data-aa="' + sp.aa_start + ':scar">Fold POI + ' + esc(sp.scar) + ' scar</button>';
  });
  if (!it.wraps) h += '<button class="pr-btn" data-act="cds-make" data-key="' + esc(it.key) + '" data-what="full">Save whole construct as a protein</button>';
  h += '<button class="pr-btn" data-act="cds-copy" data-key="' + esc(it.key) + '">Copy sequence</button>';
  if (!it.wraps && it.start && it.end) h += '<button class="pr-btn" data-act="cds-annotate" data-key="' + esc(it.key) + '">Annotate whole CDS</button>';
  h += '<button class="pr-btn" data-act="cds-history" data-key="' + esc(it.key) + '">Map history</button>';
  h += '</div>';
  if ((it.matches || []).length) {
    h += '<div class="pr-sec">Related sequences</div><div class="pr-matches">';
    it.matches.forEach(function(m) {
      var meta = _PR_RELATIONS[m.relation] || { label: m.relation, cls: '', note: '' };
      var recs = m.records || [];
      var subs = (m.substitutions || []).map(function(x) { return x.from + x.position + x.to; });
      h += '<div class="pr-match"><span class="pr-rel ' + meta.cls + '" title="' + esc(meta.note) + '">' + meta.label + '</span>' +
           '<span class="pr-match-name">' + esc(m.name || '') +
           ((m.record_count || recs.length) > 1 ? '<span class="muted"> + ' + ((m.record_count || recs.length) - 1) + ' more</span>' : '') + '</span>' +
           '<span class="pr-chip">' + m.identity_percent + '%</span>' +
           (subs.length ? '<span class="pr-subs" title="' + esc(subs.join(' ')) + '">' + esc(subs.slice(0, 8).join(' ')) + (subs.length > 8 ? ' +' + (subs.length - 8) : '') + '</span>' : '') +
           '</div>';
    });
    h += '</div>';
  }
  h += '</details>';

  if (_prAnno.forKey === it.key && _prAnno.history) {
    h += '<div class="pr-hist"><div class="pr-sec" style="margin-top:0">Map revisions for ' + esc(it.source.kind) + ' #' + it.source.id + '</div>';
    if (!_prAnno.history.length) h += '<div class="muted pr-hint">No stored revisions yet \u2014 one is taken before each change.</div>';
    _prAnno.history.forEach(function(rv) {
      h += '<div class="pr-hist-r"><span class="pr-chip' + (rv.is_revert ? ' warn' : '') + '">#' + rv.id + '</span>' +
           '<span class="pr-hist-s">' + esc(rv.summary || '') + '</span>' +
           '<span class="muted pr-hint">' + esc((rv.created || '').slice(0, 16).replace('T', ' ')) + ' \u00b7 ' + rv.feature_count + ' features \u00b7 ' + esc(rv.source) + '</span>' +
           '<span class="pr-spacer"></span><a class="pr-link" href="/api/protein/gb/history/' + rv.id + '">Download</a>' +
           '<button class="pr-btn" data-act="gb-revert" data-rev="' + rv.id + '" data-key="' + esc(it.key) + '">Revert to this</button></div>';
    });
    h += '</div>';
  }
  if (open) h += '<div class="pr-seqviz" id="pr-seqviz-mount"></div>';
  return h + '</div>';
}

function _prCdsFind(key) {
  var res = _prCds.result;
  if (!res) return null;
  for (var i = 0; i < res.items.length; i++) if (res.items[i].key === key) return res.items[i];
  return null;
}

// Draw the CDS in SeqViz. By default a single segment (the core, or the one
// picked from the segment list) is shown on its own, with no tag
// annotations; "whole" shows the full CDS with its tags, as before.
// A segment picked with ':scar' keeps its trailing RS scar: the codons are
// sliced from the full CDS nt right after the trimmed segment, mirroring
// nt_for_aa on the server.
async function _prCdsMountSeqViz() {
  if (!_prCds.seqFor) return;
  var it = _prCdsFind(_prCds.seqFor);
  var mount = document.getElementById('pr-seqviz-mount');
  if (!it || !mount) return;
  if (typeof _loadSeqVizDeps !== 'function') {
    mount.innerHTML = '<div class="muted pr-hint">Sequence viewer unavailable.</div>';
    return;
  }
  mount.innerHTML = '<div class="muted pr-hint">Loading map\u2026</div>';
  try { await _loadSeqVizDeps(); } catch (e) {}
  if (typeof window.seqviz === 'undefined') {
    mount.innerHTML = '<div class="muted pr-hint">Could not load SeqViz.</div>';
    return;
  }
  var sel = _prCds.segByKey[it.key];
  var wantScar = !!(sel && String(sel).indexOf(':scar') >= 0);
  var selAa = wantScar ? String(sel).split(':')[0] : sel;
  var seg = null;
  if (selAa && selAa !== 'whole') {
    seg = (it.segments || []).filter(function(s) { return String(s.aa_start) === String(selAa); })[0] || null;
  }
  if (!seg && selAa !== 'whole') {
    seg = (it.segments || []).filter(function(s) { return s.is_core; })[0] || null;
  }
  var nt, label, anns;
  if (seg && seg.nt) {
    nt = String(seg.nt).toUpperCase();
    label = (seg.is_core ? 'POI' : 'Segment') + ' \u00b7 ' + seg.length + ' aa (aa ' + seg.aa_start + '\u2013' + seg.aa_end + ')';
    anns = [{ name: label, start: 0, end: nt.length, direction: 1, color: '#5b7a5e' }];
    if (wantScar && seg.scar) {
      var fullNt = (it.nt || '').toUpperCase();
      var scarNt = fullNt.slice(seg.aa_end * 3, (seg.aa_end + (seg.scar_len || 2)) * 3);
      if (scarNt) {
        nt += scarNt;
        label = (seg.is_core ? 'POI' : 'Segment') + ' \u00b7 ' + (seg.length + (seg.scar_len || 2)) +
                ' aa (aa ' + seg.aa_start + '\u2013' + (seg.raw_end || seg.aa_end) + ', with RS scar)';
        anns = [{ name: label, start: 0, end: nt.length, direction: 1, color: '#5b7a5e' }];
      }
    }
  } else {
    nt = (it.nt || '').toUpperCase();
    if (!nt) {
      mount.innerHTML = '<div class="muted pr-hint">No nucleotide sequence came back for this CDS.</div>';
      return;
    }
    label = it.cds_name || 'CDS';
    anns = [{ name: label, start: 0, end: nt.length, direction: 1, color: '#5b7a5e' }];
    (it.tags || []).forEach(function(t) {
      anns.push({ name: t.name, start: (t.position - 1) * 3,
                  end: (t.position - 1 + t.length) * 3, direction: 1, color: '#2f7fb8' });
    });
  }
  mount.innerHTML = '';
  try {
    window.seqviz.Viewer(mount, {
      name: label,
      seq: nt,
      annotations: anns,
      // Show the reading frame as amino acids alongside the bases.
      translations: [{ start: 0, end: nt.length - (nt.length % 3), direction: 1 }],
      viewer: 'linear',
      showComplement: true,
      showIndex: true,
      style: { height: Math.min(520, 180 + Math.round(nt.length / 12)), width: '100%' }
    }).render();
  } catch (e) {
    mount.innerHTML = '<div class="muted pr-hint">Map failed to render: ' + esc(apiErr(e).message) + '</div>';
  }
}

async function _prRunCdsScan() {
  var o = _prCds.opts;
  o.min_aa = Number((document.getElementById('pr-scan-minaa') || {}).value) || 50;
  var mi = (document.getElementById('pr-scan-ident') || {}).value;
  o.min_identity = (mi === '' || mi === undefined) ? 70 : Number(mi);
  o.common_threshold = Number((document.getElementById('pr-scan-thresh') || {}).value) || 4;
  o.short_aa = Number((document.getElementById('pr-scan-shortaa') || {}).value) || 100;
  [['pr-scan-unann', 'include_unannotated'], ['pr-scan-overlap', 'suppress_overlapping'],
   ['pr-scan-common', 'hide_common'], ['pr-scan-frame', 'hide_other_frame'], ['pr-scan-short', 'hide_short_unsupported'], ['pr-scan-std', 'hide_standard_parts'],
   ['pr-scan-tags', 'ignore_tags'], ['pr-scan-core', 'group_by_core'],
   ['pr-scan-onlym', 'only_with_matches']].forEach(function(c) {
    o[c[1]] = !!(document.getElementById(c[0]) || {}).checked;
  });
  if (!o.sources.length) { toast('Pick at least one kind to scan', true); return; }
  _prCds.running = true; _prCds.error = null; _prCds.seqFor = null; _prCds.segByKey = {};
  await renderProtein(document.getElementById('content'));
  try {
    _prCds.result = await api('POST', '/api/protein/cds-scan', o);
  } catch (e) {
    _prCds.result = null;
    _prCds.error = 'Scan failed: ' + apiErr(e).message;
  }
  _prCds.running = false;
  var au = _prCds.result && _prCds.result.auto;
  if (au && (au.linked || []).length) {
    var nrec = 0; au.linked.forEach(function(x) { nrec += x.records || 0; });
    toast('Linked ' + nrec + ' record' + (nrec === 1 ? '' : 's') + ' to ' + au.linked.length + ' protein' + (au.linked.length === 1 ? '' : 's') + ' already in the library');
    _pr.loaded = false;
    await _prLoadAll();
  }
  await renderProtein(document.getElementById('content'));
}

// Add a protein found in the scan to the library, link every record that
// carries it, and write the POI, tags and scar onto their maps. The server
// re-derives all of it from the DNA, so this only says WHICH protein and
// asks for confirmation, because it edits .gb files (each is snapshotted
// first, so Map history can undo it).
// The "Add to library" dialog. Everything it is about to do is on screen,
// because this is the confirmation: which name, which records get linked,
// and that .gb maps will be written (each snapshotted first).
// The shell the three dialogs below share: a backdrop, Escape to cancel (finish(null)), and
// finish(v), which removes the backdrop and the key listener and hands the answer to `done`.
// `onKey(e)` sees every other key. Each dialog keeps its own markup and click handling.
function _prModal(html, done, onKey) {
  var bg = document.createElement('div');
  bg.className = 'pr-modal-bg';
  bg.innerHTML = html;
  document.body.appendChild(bg);
  function key(e) {
    if (e.key === 'Escape') finish(null);
    else if (onKey) onKey(e);
  }
  function finish(v) { document.removeEventListener('keydown', key); bg.remove(); if (done) done(v); }
  document.addEventListener('keydown', key);
  return { bg: bg, finish: finish };
}

function _prAddDialog(o) {
  return new Promise(function(resolve) {
    var linking = !!o.libraryName;
    var h = '<div class="pr-modal" role="dialog"><div class="pr-modal-h">' +
            (linking ? 'Link records to <strong>' + esc(o.libraryName) + '</strong>' : 'Add to library') + '</div>';
    if (!linking) {
      h += '<label class="pr-label">Protein name</label>' +
           '<input id="pr-dlg-name" class="pr-input pr-dlg-wide" value="' + esc((o.options[0] || {}).name || '') + '" placeholder="Name this protein">';
      if (o.options.length) {
        h += '<div class="pr-label pr-mt6">Suggestions from your records</div><div class="pr-dlg-opts">';
        o.options.forEach(function(op) {
          h += '<button type="button" class="pr-dlg-opt" data-name="' + esc(op.name) + '"><span>' + esc(op.name) +
               '</span><em>' + esc(op.source) + '</em></button>';
        });
        h += '</div>';
      } else {
        h += '<div class="muted pr-hint pr-mt4">No annotation or use note to suggest from.</div>';
      }
      h += '<label class="pr-label pr-mt6">Project</label>' +
           '<input id="pr-dlg-proj" class="pr-input pr-dlg-wide" list="global-projects" value="' + esc(o.project || '') + '">';
      if ((o.parents || []).length) {
        h += '<label class="pr-label pr-mt6">Related to <span class="muted pr-hint">(its parent in the engineering tree)</span></label>' +
             '<select id="pr-dlg-parent" class="pr-input pr-dlg-wide"><option value="">None \u2014 a new root protein</option>';
        o.parents.forEach(function(pp) { h += '<option value="' + pp.id + '"' + (o.parentId === pp.id ? ' selected' : '') + '>' + esc(pp.name) + '</option>'; });
        h += '</select>' + (o.parentNote ? '<div class="muted pr-hint" style="margin-top:.25rem">' + esc(o.parentNote) + '</div>' : '');
      }
    }
    h += '<div class="pr-label" style="margin-top:.7rem">' + o.records.length + ' record' + (o.records.length === 1 ? '' : 's') + ' will be linked</div><div class="pr-dlg-recs">';
    o.records.forEach(function(r) {
      h += '<div><strong>' + esc(r.label) + '</strong><span>' + esc((r.arch || '').replace(/ - /g, ' \u2013 ')) + '</span></div>';
    });
    h += '</div><div class="muted pr-hint pr-mt5">The protein, its tags and any cloning scar are written onto each record\u2019s map. A restore point is saved first for every file (Map history).</div>';
    h += '<div class="pr-modal-f"><button type="button" class="pr-btn" data-d="cancel">Cancel</button>' +
         '<button type="button" class="btn primary" data-d="ok">' + (linking ? 'Link records' : 'Add to library') + '</button></div></div>';
    var m = _prModal(h, resolve, function(e) {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); accept(); }
    });
    var bg = m.bg, finish = m.finish;
    var nameBox = bg.querySelector('#pr-dlg-name');
    if (nameBox) { nameBox.focus(); nameBox.select(); }
    function accept() {
      var nm = nameBox ? nameBox.value.trim() : '';
      if (!linking && !nm) { nameBox.focus(); nameBox.classList.add('bad'); return; }
      finish({ name: nm, project: (bg.querySelector('#pr-dlg-proj') || {}).value || '',
               parent_id: Number((bg.querySelector('#pr-dlg-parent') || {}).value) || null });
    }
    bg.addEventListener('click', function(e) {
      var opt = e.target.closest('.pr-dlg-opt');
      if (opt && nameBox) { nameBox.value = opt.getAttribute('data-name'); nameBox.classList.remove('bad'); nameBox.focus(); return; }
      var d = e.target.closest('[data-d]');
      if (d) { if (d.getAttribute('data-d') === 'ok') accept(); else finish(null); return; }
      if (e.target === bg) finish(null);
    });
  });
}

// ── Bulk add ─────────────────────────────────────────────────────────────
// Every protein in the scan that is not in the library yet, as one compact
// list: which records carry it, what their "use" notes say, and a name box
// already filled with the best suggestion. Edit what is wrong, untick what
// you do not want, add the rest in one go.
function _prNewCandidates() {
  var out = [];
  ((_prCds.result && _prCds.result.items) || []).forEach(function(it) {
    var seg = (it.segments || []).filter(function(x) { return x.role === 'poi' && x.is_core; })[0] ||
              (it.segments || []).filter(function(x) { return x.role === 'poi'; })[0];
    if (!seg || seg.library) return;
    // Differs only at an end from a protein already saved, or from another row
    // in this same list: probably the same protein again, not a new one.
    var nl = it.near_library, bd = it.batch_dup_of, dup = null;
    if (nl && nl.ends_only) dup = { kind: 'library', id: nl.id, name: nl.name, summary: nl.summary };
    else if (bd) dup = { kind: 'batch', key: bd.key, name: bd.name, summary: bd.summary };
    out.push({ it: it, seg: seg, junk: !!it.probable_other_frame, dup: dup });
  });
  // Real proteins first, then near-duplicates, then probable other-frame ORFs.
  var rank = function(r) { return r.junk ? 2 : (r.dup ? 1 : 0); };
  out.sort(function(a, b) { return rank(a) - rank(b); });
  return out;
}

function _prBulkAddDialog(rows) {
  var real = rows.filter(function(r) { return !r.junk && !r.dup; }).length;
  var nDup = rows.filter(function(r) { return !r.junk && r.dup; }).length;
  var parentOpts = _prParentChoices();
  return new Promise(function(resolve) {
    var h = '<div class="pr-modal pr-modal-wide" role="dialog"><div class="pr-modal-h">Add <span id="pr-bulk-n">' + real + '</span> proteins to the library</div>';
    // An empty gBlock column should say WHY, not just show dashes.
    var scanned = (_prCds.result && _prCds.result.gblocks_scanned) || 0;
    var withGb = rows.filter(function(r) { return !r.junk && (r.it.gblocks || []).some(function(g) { return g.use; }); }).length;
    if (!scanned) h += '<div class="pr-warn pr-hint-up">No gBlocks were scanned, so there are no gBlock notes to suggest from. Tick <strong>gBlocks</strong> under More options \u2192 Match against, then scan again.</div>';
    else if (!withGb) h += '<div class="pr-warn pr-hint-up">' + scanned + ' gBlocks were scanned, but none encodes these proteins, or the ones that do have no use note.</div>';
    else h += '<div class="muted pr-hint pr-hint-up">' + withGb + ' of ' + real + ' have a gBlock note (a Golden Gate gBlock matches even though its overhang adds a residue or two).</div>';
    if (nDup) h += '<div class="pr-warn pr-hint-up">' + nDup + ' row' + (nDup === 1 ? ' is' : 's are') + ' nearly identical to a protein that is already saved or to another row here (they differ only at an end), so ' + (nDup === 1 ? 'it is' : 'they are') + ' unticked. Tick one to add it as a derived protein of that one.</div>';
    if (rows.length - real - nDup > 0) h += '<div class="muted pr-hint pr-hint-up">' + (rows.length - real - nDup) + ' more at the bottom look like the same DNA read in another frame, so they are unticked.</div>';
    h += '<div class="pr-row" style="margin-bottom:.4rem"><button type="button" class="pr-linkbtn" data-b="all">Select all</button>' +
         '<button type="button" class="pr-linkbtn" data-b="none">None</button>' +
         '<span class="muted pr-hint">Enter moves to the next name. Click a name box for other suggestions.</span></div>';
    h += '<div class="pr-bulk"><table class="pr-bulk-t"><thead><tr><th></th><th>Records</th><th>gBlock use</th><th>Plasmid use</th><th>aa</th><th>Name</th><th>Related to</th></tr></thead><tbody>';
    rows.forEach(function(r, i) {
      var it = r.it, occ = it.occurrences || [];
      var recs = occ.slice(0, 2).map(function(o) { return o.name || (o.kind + ' #' + o.id); }).join(', ') + (occ.length > 2 ? ' +' + (occ.length - 2) : '');
      var tip = occ.map(function(o) { return (o.name || o.kind) + ': ' + (o.architecture || ''); }).join('\n');
      var opts = (it.name_options || []).map(function(o) { return o.name; });
      var first = it.suggested_name || opts[0] || it.cds_name || '';
      var use = it.record_use || '';
      // The gBlock's note usually names the PROTEIN, where the plasmid's
      // describes the construct, so it gets its own column.
      var gbs = (it.gblocks || []).filter(function(g) { return g.use; });
      var gbCell = gbs.length
        ? gbs.slice(0, 2).map(function(g) { return '<div><strong>' + esc(g.name) + '</strong> ' + esc(g.use) + '</div>'; }).join('') +
          (gbs.length > 2 ? '<div class="muted">+' + (gbs.length - 2) + ' more</div>' : '')
        : '<span class="muted">\u2014</span>';
      var gbTip = gbs.map(function(g) { return g.name + ': ' + g.use; }).join('\n');
      var nr = it.near_library, nrOk = nr && nr.kind !== 'unrelated' && nr.identity >= 50;
      var parentCell = '<select class="pr-input pr-bulk-parent" title="' + esc(nr ? 'Closest in the library: ' + nr.name + ' \u2014 ' + nr.summary + ' (' + nr.identity + '%)' : 'Nothing close in the library') + '">' +
        '<option value="">\u2014</option>' + parentOpts.map(function(pp) { return '<option value="' + pp.id + '"' + (nrOk && nr.id === pp.id ? ' selected' : '') + '>' + esc(pp.name) + '</option>'; }).join('') + '</select>';
      var dupNote = '';
      if (r.dup) {
        var repRow = r.dup.kind === 'batch' ? rows.filter(function(x) { return x.it.key === r.dup.key; })[0] : null;
        var repName = r.dup.kind === 'library' ? r.dup.name
          : (repRow ? (repRow.it.suggested_name || (repRow.it.name_options || [{}])[0].name || repRow.it.cds_name || 'another row') : 'another row');
        dupNote = '<div class="pr-bulk-dupnote">\u2248 near-duplicate of <strong>' + esc(repName) + '</strong>' + (r.dup.kind === 'batch' ? ' (in this list)' : '') + ': ' + esc(r.dup.summary || '') + '</div>';
      }
      h += '<tr data-i="' + i + '"' + (r.junk ? ' class="pr-bulk-junk"' : (r.dup ? ' class="pr-bulk-dup"' : '')) + '><td><input type="checkbox" class="pr-bulk-on"' + (r.junk || r.dup ? '' : ' checked') + '></td>' +
           '<td title="' + esc(tip) + '">' + esc(recs) + '</td>' +
           '<td class="pr-bulk-gb" title="' + esc(gbTip) + '">' + gbCell + '</td>' +
           '<td class="pr-bulk-use" title="' + esc(use) + '">' + esc(use) + '</td>' +
           '<td class="muted">' + r.seg.length + '</td>' +
           '<td><input class="pr-input pr-bulk-name" list="pr-bulk-dl-' + i + '" value="' + esc(first) + '" placeholder="name">' +
           '<datalist id="pr-bulk-dl-' + i + '">' + opts.map(function(n) { return '<option value="' + esc(n) + '">'; }).join('') + '</datalist>' + dupNote + '</td>' +
           '<td>' + parentCell + '</td></tr>';
    });
    h += '</tbody></table></div>';
    h += '<label class="pr-check pr-mt6"><input type="checkbox" id="pr-bulk-annot"> Also write each protein\u2019s tags and scar onto its records\u2019 maps <span class="muted pr-hint">(a restore point is saved first for every file)</span></label>';
    h += '<div class="pr-modal-f"><button type="button" class="pr-btn" data-b="cancel">Cancel</button>' +
         '<button type="button" class="btn primary" data-b="ok">Add <span id="pr-bulk-n2">' + real + '</span></button></div></div>';
    var m = _prModal(h, resolve);
    var bg = m.bg, finish = m.finish;
    function ticked() { return [].slice.call(bg.querySelectorAll('tbody tr')).filter(function(tr) { return tr.querySelector('.pr-bulk-on').checked; }); }
    function refresh() {
      var n = ticked().length;
      bg.querySelector('#pr-bulk-n').textContent = n; bg.querySelector('#pr-bulk-n2').textContent = n;
    }
    var first = bg.querySelector('.pr-bulk-name'); if (first) { first.focus(); first.select(); }
    function accept() {
      var picks = [], bad = null;
      ticked().forEach(function(tr) {
        var inp = tr.querySelector('.pr-bulk-name'), nm = inp.value.trim();
        inp.classList.toggle('bad', !nm);
        if (!nm) { bad = bad || inp; return; }
        var rw = rows[Number(tr.getAttribute('data-i'))], pid0 = Number((tr.querySelector('.pr-bulk-parent') || {}).value) || null;
        // A near-duplicate of a row in this same list hangs off that row once it exists.
        var pkey = (!pid0 && rw.dup && rw.dup.kind === 'batch') ? rw.dup.key : null;
        picks.push({ row: rw, name: nm, parent_id: pid0, parent_key: pkey });
      });
      if (bad) { bad.focus(); return; }
      if (!picks.length) { finish(null); return; }
      finish({ picks: picks, annotate: !!bg.querySelector('#pr-bulk-annot').checked });
    }
    bg.addEventListener('keydown', function(e) {
      if (e.key !== 'Enter' || !e.target.classList.contains('pr-bulk-name')) return;
      e.preventDefault();
      var inputs = [].slice.call(bg.querySelectorAll('.pr-bulk-name')), at = inputs.indexOf(e.target);
      if (at >= 0 && at < inputs.length - 1) { inputs[at + 1].focus(); inputs[at + 1].select(); } else accept();
    });
    bg.addEventListener('change', function(e) { if (e.target.classList.contains('pr-bulk-on')) refresh(); });
    bg.addEventListener('click', function(e) {
      var b = e.target.closest('[data-b]');
      if (b) {
        var v = b.getAttribute('data-b');
        if (v === 'ok') accept(); else if (v === 'cancel') finish(null);
        else { bg.querySelectorAll('tbody tr').forEach(function(tr) { tr.querySelector('.pr-bulk-on').checked = v === 'all' && !tr.classList.contains('pr-bulk-junk') && !tr.classList.contains('pr-bulk-dup'); }); refresh(); }
        return;
      }
      if (e.target === bg) finish(null);
    });
  });
}

async function _prBulkAdd() {
  var rows = _prNewCandidates();
  if (!rows.length) return;
  var choice = await _prBulkAddDialog(rows);
  if (!choice) return;
  var added = 0, nrec = 0, feats = 0, failed = [], madeByKey = {};
  // Rows that hang off another row in this list go after it.
  var ordered = choice.picks.slice().sort(function(a, b) { return (a.parent_key ? 1 : 0) - (b.parent_key ? 1 : 0); });
  for (var i = 0; i < ordered.length; i++) {
    var pk = ordered[i], it = pk.row.it;
    try {
      var r = await api('POST', '/api/protein/adopt', {
        poi_sequence: pk.row.seg.protein, name: pk.name, project: it.source.project || '',
        annotate: choice.annotate, parent_id: pk.parent_id || (pk.parent_key && madeByKey[pk.parent_key]) || null,
        occurrences: (it.occurrences || []).map(function(o) { return { kind: o.kind, id: o.id, start: o.start, end: o.end, strand: o.strand }; })
      });
      pk.row.seg.library = { id: r.protein_id, name: r.name, colour: '', all_linked: true, all_annotated: !!choice.annotate };
      madeByKey[it.key] = r.protein_id;
      added++; nrec += (r.linked || []).length; feats += r.features_added || 0;
    } catch (e) { failed.push(pk.name + ' (' + apiErr(e).message + ')'); }
  }
  toast('Added ' + added + ' protein' + (added === 1 ? '' : 's') + ' \u00b7 ' + nrec + ' record' + (nrec === 1 ? '' : 's') + ' linked' +
        (choice.annotate ? ' \u00b7 ' + feats + ' features written' : '') +
        (failed.length ? ' \u00b7 ' + failed.length + ' failed: ' + failed.slice(0, 2).join('; ') : ''), failed.length > 0);
  _pr.loaded = false;
  await _prLoadAll();
  await renderProtein(document.getElementById('content'));
}

// ── The tree ─────────────────────────────────────────────────────────────
async function _prLoadTree() {
  try { _prTree.nodes = (await api('GET', '/api/protein/tree')).nodes || []; }
  catch (e) { _prTree.nodes = []; toast('Could not load the tree: ' + apiErr(e).message, true); }
  await renderProtein(document.getElementById('content'));
}

function _prHl(text, q) {
  text = String(text == null ? '' : text);
  if (!q) return esc(text);
  var at = text.toLowerCase().indexOf(q);
  if (at < 0) return esc(text);
  return esc(text.slice(0, at)) + '<mark>' + esc(text.slice(at, at + q.length)) + '</mark>' + esc(text.slice(at + q.length));
}

// How a protein relates to its parent, as text: "homolog 62%", "mutant", or "derived".
function _prRelLabel(n) {
  return n.relation === 'homolog' && n.identity ? 'homolog ' + Math.round(n.identity) + '%' : (n.relation || 'derived');
}

function _prRelChip(n) {
  if (!n.parent_id && !n.relation) return '';
  var label = _prRelLabel(n);
  return '<span class="pr-chip pr-rel-' + esc(n.relation || 'x') + '">' + esc(label) + '</span>';
}

function _prFoldChip(state) {
  return state === 'done' ? '<span class="pr-chip ok">folded</span>'
       : state === 'busy' ? '<span class="pr-chip run">folding\u2026</span>'
       : '<span class="pr-chip">not folded</span>';
}

function _prTreeBodyHTML() {
  var nodes = _prTree.nodes || [];
  if (!nodes.length) return '<div class="pr-empty">No proteins yet. Add some from the CDS scan.</div>';
  var q = (_prTree.q || '').trim().toLowerCase();
  var by = {}, kids = {};
  nodes.forEach(function(n) { by[n.id] = n; });
  nodes.forEach(function(n) {
    var up = (n.parent_id && by[n.parent_id]) ? n.parent_id : 0;
    (kids[up] = kids[up] || []).push(n);
  });
  function selfHit(n) { return !!q && [n.name, n.relation, n.mutations].join(' ').toLowerCase().indexOf(q) >= 0; }
  function fusHit(f) { return !!q && [f.label, f.name, f.mutations, f.kind].join(' ').toLowerCase().indexOf(q) >= 0; }
  var vis = {};
  function calc(n) {
    var v = selfHit(n) || (n.fusions || []).some(fusHit);
    (kids[n.id] || []).forEach(function(c) { if (calc(c)) v = true; });
    vis[n.id] = v; return v;
  }
  (kids[0] || []).forEach(calc);

  var shown = 0;
  function row(n, depth) {
    if (q && !vis[n.id]) return '';
    shown++;
    var kc = kids[n.id] || [], fus = n.fusions || [];
    var open = q ? true : (_prTree.all || !!_prTree.open[n.id]);
    var h = '<div class="pr-tn' + (q && !selfHit(n) ? ' dim' : '') + '" style="margin-left:' + (depth * 1.5) + 'rem">';
    h += (kc.length || fus.length)
      ? '<button class="pr-tn-c" data-act="tree-toggle" data-id="' + n.id + '">' + (open ? '\u25be' : '\u25b8') + '</button>'
      : '<span class="pr-tn-c"></span>';
    h += '<i class="pr-tn-dot" style="background:' + (n.colour || '#8a7f72') + '"></i>';
    h += '<button class="pr-tn-name" data-act="open-protein" data-id="' + n.id + '">' + _prHl(n.name, q) + '</button>';
    h += _prRelChip(n);
    if (n.mutations) h += '<span class="pr-tn-mut" title="' + esc(n.mutations) + '">' + _prHl(n.mutations.length > 44 ? n.mutations.slice(0, 43) + '\u2026' : n.mutations, q) + '</span>';
    h += '<span class="muted pr-hint">' + (n.seq_len || '?') + ' aa</span>';
    h += _prFoldChip(n.fold);
    if (fus.length) h += '<span class="pr-chip" title="DNA records carrying this protein">' + fus.length + ' record' + (fus.length === 1 ? '' : 's') + '</span>';
    if (kc.length) h += '<span class="pr-chip">' + kc.length + ' derived</span>';
    h += '</div>';
    if (open) {
      fus.forEach(function(f) {
        if (q && !selfHit(n) && !fusHit(f)) return;
        h += '<div class="pr-tf" style="margin-left:' + ((depth + 1) * 1.5) + 'rem"><span class="pr-var-ind">\u21b3</span>' +
             '<span>' + _prHl(f.label, q) + '</span><span class="muted pr-hint">' + _prHl(f.name || (f.kind + ' #' + f.id), q) + '</span>' +
             (f.mutations ? '<span class="pr-tn-mut">' + _prHl(f.mutations, q) + '</span>' : '') + _prFoldChip(f.fold) + '</div>';
      });
      kc.forEach(function(c) { h += row(c, depth + 1); });
    }
    return h;
  }
  var out = (kids[0] || []).map(function(n) { return row(n, 0); }).join('');
  if (q && !shown) return '<div class="pr-empty">Nothing matches \u201c' + esc(_prTree.q) + '\u201d. Searches names, mutations, fusions and record names.</div>';
  return out;
}

function _prTreeViewHTML() {
  var nodes = _prTree.nodes, roots = 0, recs = 0;
  (nodes || []).forEach(function(n) { if (!n.parent_id) roots++; recs += (n.fusions || []).length; });
  var h = '<div class="pr-scanbox pr-scanbar">';
  h += '<input id="pr-tree-q" class="pr-input" style="min-width:20rem;flex:1" placeholder="Search names, mutations (G31W), fusions (His6), records\u2026" value="' + esc(_prTree.q) + '">';
  h += '<button class="pr-btn" data-act="tree-all">Expand all</button><button class="pr-btn" data-act="tree-none">Collapse all</button>';
  h += '<span class="muted pr-hint">' + (nodes ? nodes.length + ' proteins \u00b7 ' + roots + ' root' + (roots === 1 ? '' : 's') + ' \u00b7 ' + recs + ' DNA records' : 'loading\u2026') + '</span></div>';
  h += '<div class="pr-treehelp muted pr-hint">Homologs at the top, mutants and other derivatives under them, and under each the DNA records that carry it (fusions). ' +
       'Mutation numbers count from the first residue after the start Met.</div>';
  h += '<div id="pr-tree-body" class="pr-tree">' + (nodes ? _prTreeBodyHTML() : '<div class="muted pr-hint">Loading\u2026</div>') + '</div>';
  return h;
}

// Typing filters in place: re-rendering the page would drop focus.
function _prTreeBind() {
  var q = document.getElementById('pr-tree-q');
  if (!q || q._bound) return;
  q._bound = true;
  q.addEventListener('input', function() {
    _prTree.q = q.value;
    var b = document.getElementById('pr-tree-body');
    if (b) b.innerHTML = _prTreeBodyHTML();
  });
}

// Cards whose protein is already in the library but whose records are not
// all linked yet. One click links them all, no naming needed.
function _prLinkableKnown() {
  var out = [];
  ((_prCds.result && _prCds.result.items) || []).forEach(function(it) {
    (it.segments || []).forEach(function(sg) {
      if (sg.library && (!sg.library.all_linked || !sg.library.all_annotated)) out.push({ it: it, seg: sg });
    });
  });
  return out;
}

async function _prLinkAllKnown() {
  var list = _prLinkableKnown();
  if (!list.length) return;
  var records = 0;
  list.forEach(function(x) { records += (x.it.occurrences || []).length; });
  if (!(await uiConfirm('Link ' + records + ' record' + (records === 1 ? '' : 's') + ' to ' + list.length + ' protein' +
               (list.length === 1 ? '' : 's') + ' already in your library?\n\nTheir tags and scars are written onto each map; a restore point is saved first for every file.', 'Link records'))) return;
  var linked = 0, features = 0, skipped = 0, failed = 0;
  for (var i = 0; i < list.length; i++) {
    var x = list[i];
    try {
      var r = await api('POST', '/api/protein/adopt', {
        poi_sequence: x.seg.protein, protein_id: x.seg.library.id, annotate: true,
        occurrences: (x.it.occurrences || []).map(function(o) { return { kind: o.kind, id: o.id, start: o.start, end: o.end, strand: o.strand }; })
      });
      linked += (r.linked || []).length; features += r.features_added || 0; skipped += (r.skipped || []).length;
      x.seg.library.all_linked = true; x.seg.library.all_annotated = true;
    } catch (e) { failed++; }
  }
  toast('Linked ' + linked + ' record' + (linked === 1 ? '' : 's') + ' \u00b7 ' + features + ' features written' +
        (skipped ? ' \u00b7 ' + skipped + ' skipped' : '') + (failed ? ' \u00b7 ' + failed + ' failed' : ''), failed > 0);
  _pr.loaded = false;
  await _prLoadAll();
  await renderProtein(document.getElementById('content'));
}

async function _prAdopt(key, aaStart) {
  var it = _prCdsFind(key);
  if (!it) return;
  var seg = (it.segments || []).filter(function(x) { return String(x.aa_start) === String(aaStart); })[0];
  if (!seg) return;
  var occs = (it.occurrences || []).map(function(o) {
    return { kind: o.kind, id: o.id, start: o.start, end: o.end, strand: o.strand };
  });
  if (!occs.length) { toast('No records to link', true); return; }
  // Candidate names, best first: the LLM's (if you asked), then what the
  // records and their maps already say. Shown in a dialog instead of a
  // bare prompt(), which had nowhere to put them.
  var options = (it.name_options || []).slice();
  var sgl = _prLlm.byKey[it.key];
  if (sgl && sgl.name) options.unshift({ name: sgl.name, source: 'LLM suggestion' });
  if (seg.role === 'carrier' && seg.carrier_name) options.unshift({ name: seg.carrier_name, source: 'carrier name' });
  // The closest protein already in the library, and how this one differs. A
  // mutant, extension or homolog should hang off it rather than start a
  // separate, unrelated root.
  var near = !seg.library ? it.near_library : null;
  var nearOk = near && near.kind !== 'unrelated' && near.identity >= 50;
  var choice = await _prAddDialog({
    libraryName: seg.library ? seg.library.name : '',
    options: options,
    parents: seg.library ? [] : _prParentChoices(),
    parentId: nearOk ? near.id : null,
    parentNote: near ? 'Differs from ' + near.name + ': ' + near.summary + ' (' + near.identity + '% identical). The relation and differences are worked out for you.' : '',
    project: it.source.project || '',
    records: (it.occurrences || []).map(function(o) {
      return { label: (o.name || (o.kind + ' #' + o.id)), arch: o.architecture || '' };
    })
  });
  if (!choice) return;
  var name = choice.name;
  try {
    var send = function(parentId) {
      return api('POST', '/api/protein/adopt', {
        poi_sequence: seg.protein, occurrences: occs, name: name,
        project: choice.project || '', protein_id: seg.library ? seg.library.id : null, annotate: true,
        parent_id: seg.library ? null : (parentId || null)
      });
    };
    var r;
    try { r = await send(choice.parent_id); }
    catch (e0) {
      var inf = apiErr(e0);
      if (inf.code === 'duplicate' && inf.existing_id) {
        if (!(await uiConfirm(inf.message + '\n\nAdd it as a derived protein of ' + inf.existing_name + ' instead? It goes under ' + inf.existing_name + ' in the tree.', 'Add as derived'))) { toast('Nothing added'); return; }
        r = await send(inf.existing_id);
      } else throw e0;
    }
    seg.library = { id: r.protein_id, name: r.name, colour: (seg.library && seg.library.colour) || '', all_linked: true, all_annotated: true };
    var msg = (r.created ? 'Added ' : 'Linked ') + r.name + ' \u00b7 ' + r.linked.length + ' record' + (r.linked.length === 1 ? '' : 's') +
              ' \u00b7 ' + r.features_added + ' feature' + (r.features_added === 1 ? '' : 's') + ' written';
    if ((r.skipped || []).length) msg += ' \u00b7 ' + r.skipped.length + ' skipped (' + r.skipped[0].reason + ')';
    toast(msg);
    if ((r.notes || []).length) toast(r.notes[0]);
    _pr.loaded = false;
    await _prLoadAll();
    await renderProtein(document.getElementById('content'));
  } catch (e) { toast('Could not add: ' + apiErr(e).message, true); }
}

// ── DNA records for one protein (the protein page) ───────────────────────
var _prVar = { cands: null, busy: false, timer: null };

// The protein is the WT. Underneath it, one row per DNA record carrying a
// variant of it (His fusion, Strep fusion, MBP fusion ...), each with the
// record that holds it and whether it has been folded.
function _prVariantsSectionHTML(p) {
  return '<div class="pr-sect"><div class="pr-sect-h">WT and variants<span class="pr-spacer"></span>' +
         '<label class="pr-check" style="margin:0" title="Off = single-sequence fold (fast, no internet)"><input type="checkbox" id="pr-var-msa"> use MSA</label>' +
         '<button class="pr-btn primaryish" id="pr-fold-all" data-act="var-fold-all" data-id="' + p.id + '" title="Fold the WT and every variant that has not been folded yet">Fold all</button>' +
         '<button class="pr-btn" data-act="var-find" data-id="' + p.id + '">Find more records</button></div>' +
         '<div id="pr-variants"><div class="muted pr-hint">Loading\u2026</div></div></div>';
}

function _prFoldCell(f, id, linkId, ok) {
  var lk = linkId === null || linkId === undefined ? '' : linkId;
  if (!ok) return '<span class="muted pr-hint">no sequence</span>';
  if (f.state === 'done')
    return '<button class="pr-btn primaryish" data-act="var-open" data-id="' + id + '" data-job="' + f.job_id + '" data-sid="' + (f.structure_id || '') + '">Yes \u2014 Open</button>';
  if (f.state === 'busy') return '<span class="pr-chip run">Folding\u2026</span>';
  return '<button class="pr-btn" data-act="var-fold" data-id="' + id + '" data-link="' + lk + '">No \u2014 Fold</button>';
}

function _prDnaCell(d) {
  if (!d) return '<span class="muted pr-hint">no plain record yet</span>';
  return '<button class="pr-linkbtn" data-act="var-dna" data-kind="' + esc(d.kind) + '" data-dnaid="' + d.id + '" title="Open this record in Cloning">' +
         esc(d.name || (d.kind + ' #' + d.id)) + '</button><span class="muted pr-hint"> ' + esc(d.kind) + ' #' + d.id + '</span>';
}

async function _prLoadVariants(id) {
  var box = document.getElementById('pr-variants');
  if (!box) return;
  if (_prVar.timer) { clearTimeout(_prVar.timer); _prVar.timer = null; }
  try {
    var d = await api('GET', '/api/protein/proteins/' + id + '/variants');
    var wt = d.wt, items = d.items || [], anyBusy = wt.fold.state === 'busy';
    var unfolded = (wt.fold.state === 'none' && wt.length > 0 ? 1 : 0) +
                   items.filter(function(v) { return v.fold.state === 'none' && v.has_sequence; }).length;
    var foldAll = document.getElementById('pr-fold-all');
    if (foldAll) { foldAll.disabled = !unfolded; foldAll.textContent = unfolded ? 'Fold all (' + unfolded + ')' : 'All folded'; }
    var h = _prTreeLineHTML(id, d.parent);
    h += '<table class="dna-table pr-log pr-vartable"><thead><tr><th>Variant</th><th>Built as</th><th>DNA file</th><th>Folded</th><th></th></tr></thead><tbody>';
    h += '<tr class="pr-wt"><td><strong>WT</strong> <span class="pr-chip ok">base</span><div class="muted pr-hint">' + esc(wt.name || '') + ' \u00b7 ' + wt.length + ' aa</div></td>' +
         '<td>' + wt.length + ' aa, no tags</td><td>' + _prDnaCell(wt.dna) + '</td><td>' + _prFoldCell(wt.fold, id, null, wt.length > 0) + '</td><td></td></tr>';
    items.forEach(function(v) {
      if (v.fold.state === 'busy') anyBusy = true;
      h += '<tr' + (v.is_mutant ? ' class="pr-mutrow"' : '') + '><td><span class="pr-var-ind">\u21b3</span> ' + esc(v.label) +
           '<div class="muted pr-hint">' + (v.length ? v.length + ' aa' : '') + '</div></td>' +
           '<td>' + esc((v.architecture || '').replace(/ - /g, ' \u2013 ') || '\u2014') + '</td>' +
           '<td>' + _prDnaCell({ kind: v.kind, id: v.id, name: v.name }) + (v.annotated ? ' <span class="pr-chip ok" title="Tags and scar are annotated on this map">annotated</span>' : '') + '</td>' +
           '<td>' + _prFoldCell(v.fold, id, v.link_id, v.has_sequence) + '</td>' +
           '<td>' + (v.is_mutant ? '<button class="pr-btn primaryish" data-act="var-promote" data-id="' + id + '" data-link="' + v.link_id + '" title="Give this mutant its own card, structure and variants. It stays under this protein in the tree.">Make its own protein</button> ' : '') +
           '<button class="pr-btn" data-act="var-unlink" data-id="' + id + '" data-link="' + v.link_id + '">Unlink</button></td></tr>';
    });
    if (!items.length) h += '<tr><td colspan="5" class="muted pr-hint">No variants yet. Scan for this protein, or use Find more records.</td></tr>';
    h += '</tbody></table>';
    h += _prChildrenHTML(d.children || []);
    h += '<div id="pr-var-cands">' + _prCandidatesHTML(id) + '</div>';
    (d.children || []).forEach(function(c) { if (c.fold && c.fold.state === 'busy') anyBusy = true; });
    box.innerHTML = h;
    // Poll while something is folding, so Fold turns into Open by itself.
    if (anyBusy) _prVar.timer = setTimeout(function() {
      if (document.getElementById('pr-variants')) _prLoadVariants(id);
    }, 15000);
  } catch (e) { box.innerHTML = '<div class="muted pr-hint">Could not load variants: ' + esc(apiErr(e).message) + '</div>'; }
}

// Where this protein sits in the tree, and the controls to change it.
function _prTreeLineHTML(id, parent) {
  var others = _pr.proteins.filter(function(x) { return x.id !== id; })
    .sort(function(a, b) { return (a.name || '').localeCompare(b.name || ''); });
  var h = '<div class="pr-treeline">';
  if (parent) {
    h += '<span class="pr-chip pr-rel-' + esc(parent.relation || 'x') + '">' + esc(parent.relation || 'derived') + '</span> of ' +
         '<button class="pr-linkbtn" data-act="open-protein" data-id="' + parent.id + '">' + esc(parent.name) + '</button>' +
         (parent.mutations ? ' <span class="pr-tn-mut" title="Numbered from the first residue after the start Met">' + esc(parent.mutations) + '</span>' : '') +
         (parent.identity ? ' <span class="muted pr-hint">' + Number(parent.identity).toFixed(1) + '% identical</span>' : '');
  } else {
    h += '<span class="muted">Root protein (no parent)</span>';
  }
  h += '<span class="pr-spacer"></span><select id="pr-parent-sel" class="pr-select" title="The protein this one is a mutant, homolog or derivative of"><option value="">\u2014 no parent (root) \u2014</option>';
  others.forEach(function(o) { h += '<option value="' + o.id + '"' + (parent && parent.id === o.id ? ' selected' : '') + '>' + esc(o.name) + '</option>'; });
  h += '</select><button class="pr-btn" data-act="parent-save" data-id="' + id + '">Set parent</button></div>';
  return h;
}

function _prChildrenHTML(children) {
  if (!children.length) return '';
  var h = '<div class="pr-sec" style="margin-top:.8rem">Derived from this protein</div>' +
          '<table class="dna-table pr-log"><thead><tr><th>Protein</th><th>Relation</th><th>Differences</th><th>Folded</th><th>Records</th><th></th></tr></thead><tbody>';
  children.forEach(function(c) {
    h += '<tr><td><button class="pr-linkbtn" data-act="open-protein" data-id="' + c.id + '">' + esc(c.name) + '</button><div class="muted pr-hint">' + (c.seq_len || '?') + ' aa</div></td>' +
         '<td><span class="pr-chip pr-rel-' + esc(c.relation || 'x') + '">' + esc(_prRelLabel(c)) + '</span></td>' +
         '<td>' + (c.mutations ? '<span class="pr-tn-mut">' + esc(c.mutations) + '</span>' : '<span class="muted">\u2014</span>') + '</td>' +
         '<td>' + _prFoldChip(c.fold && c.fold.state) + '</td><td>' + c.variant_count + '</td>' +
         '<td><button class="pr-btn" data-act="open-protein" data-id="' + c.id + '">Open</button></td></tr>';
  });
  return h + '</tbody></table>';
}

async function _prSetParent(id) {
  var sel = document.getElementById('pr-parent-sel');
  try {
    var r = await api('PUT', '/api/protein/proteins/' + id + '/parent', { parent_id: sel && sel.value ? Number(sel.value) : null });
    toast(r.parent_id ? 'Parent set \u00b7 ' + (r.relation || '') + (r.mutations ? ' \u00b7 ' + r.mutations : '') : 'Now a root protein');
    _pr.loaded = false; await _prLoadAll();
    await renderProtein(document.getElementById('content'));
  } catch (e) { toast('Could not set the parent: ' + apiErr(e).message, true); }
}

async function _prPromote(id, linkId) {
  var p = _prById(id);
  if (!(await uiConfirm('Give this mutant its own protein card?\n\nIt keeps its DNA record, gets its own structure and variants table, and stays under "' + (p ? p.name : 'this protein') + '" in the tree.', 'Give it its own card'))) return;
  try {
    var r = await api('POST', '/api/protein/proteins/' + id + '/promote', { link_id: Number(linkId) });
    toast('Created ' + r.name + ' \u2014 opening it');
    _pr.loaded = false; await _prLoadAll();
    _pr.openId = r.protein_id;
    await renderProtein(document.getElementById('content'));
  } catch (e) { toast('Could not move it out: ' + apiErr(e).message, true); }
}

// A mutant found by Find more records, added as its OWN protein straight away.
async function _prCandidateOwn(id, idx) {
  var p = _prById(id), c = (_prVar.cands || [])[idx];
  if (!p || !c) return;
  var choice = await _prAddDialog({
    libraryName: '', project: p.project || '',
    options: [{ name: (p.name + ' ' + (c.mutations || '')).trim(), source: 'parent name + mutations' }],
    records: [{ label: c.name, arch: c.architecture }],
    parents: _prParentChoices(), parentId: id,
    parentNote: 'A mutant of ' + p.name + (c.mutations ? ' (' + c.mutations + ')' : '') + '. The relation and differences are worked out for you.'
  });
  if (!choice) return;
  try {
    var r = await api('POST', '/api/protein/adopt', {
      poi_sequence: c.poi_protein, name: choice.name, project: choice.project || '', annotate: true,
      parent_id: choice.parent_id || null,
      occurrences: [{ kind: c.kind, id: c.id, start: c.start, end: c.end, strand: c.strand }]
    });
    toast('Added ' + r.name + ' as its own protein');
    c.linked = true;
    _pr.loaded = false; await _prLoadAll();
    await _prLoadVariants(id);
  } catch (e) { toast('Could not add: ' + apiErr(e).message, true); }
}

function _prParentChoices() {
  return _pr.proteins.slice().sort(function(a, b) { return (a.name || '').localeCompare(b.name || ''); })
    .map(function(x) { return { id: x.id, name: x.name }; });
}

// Fold the WT and every variant of this protein that has no model yet.
async function _prFoldAll(id) {
  var d;
  try { d = await api('GET', '/api/protein/proteins/' + id + '/variants'); }
  catch (e) { toast('Could not read the variants: ' + apiErr(e).message, true); return; }
  var jobs = [];
  if (d.wt.fold.state === 'none' && d.wt.length > 0) jobs.push({ label: 'WT', link: null });
  (d.items || []).forEach(function(v) { if (v.fold.state === 'none' && v.has_sequence) jobs.push({ label: v.label, link: v.link_id }); });
  if (!jobs.length) { toast('Everything here is already folded or folding'); return; }
  var msa = !!(document.getElementById('pr-var-msa') || {}).checked;
  if (!(await uiConfirm('Fold ' + jobs.length + ' sequence' + (jobs.length === 1 ? '' : 's') + ' with Boltz (' + (msa ? 'with MSA' : 'single-sequence, no MSA') + ')?\n\n' +
               jobs.map(function(j) { return j.label; }).join(', ') + '\n\nThey queue on the GPU and run one after another.', 'Fold'))) return;
  await _prFoldMany(jobs.map(function(j) { return { id: id, link: j.link, label: j.label }; }), msa);
  await _prLoadVariants(id);
}

// Post one fold-variant request per job ({id, link, label}) and show ONE toast:
// how many were queued, how many were already running, which failed.
// Shared by "Fold all" (one protein's variants) and "Fold all WT" (the library).
async function _prFoldMany(jobs, msa) {
  var ok = 0, already = 0, failed = [];
  for (var i = 0; i < jobs.length; i++) {
    try { await api('POST', '/api/protein/proteins/' + jobs[i].id + '/fold-variant', { link_id: jobs[i].link, use_msa: msa }); ok++; }
    catch (e) {
      var m = apiErr(e).message;
      if (/already folding/i.test(m)) already++; else failed.push(jobs[i].label + ': ' + m);
    }
  }
  toast('Queued ' + ok + ' fold' + (ok === 1 ? '' : 's') + (already ? ' \u00b7 ' + already + ' already running' : '') +
        (failed.length ? ' \u00b7 ' + failed.length + ' failed: ' + failed.slice(0, 2).join('; ') : ''), failed.length > 0);
}

// Library-wide: fold the WT of every protein that has not been folded.
async function _prFoldAllWT() {
  var nodes;
  try { nodes = (await api('GET', '/api/protein/tree')).nodes || []; }
  catch (e) { toast('Could not read the library: ' + apiErr(e).message, true); return; }
  var todo = nodes.filter(function(n) { return n.fold === 'none' && n.seq_len; });
  if (!todo.length) { toast('Every WT with a sequence is already folded or folding'); return; }
  var names = todo.slice(0, 8).map(function(n) { return n.name; }).join(', ') + (todo.length > 8 ? ' and ' + (todo.length - 8) + ' more' : '');
  if (!(await uiConfirm('Fold the WT of ' + todo.length + ' protein' + (todo.length === 1 ? '' : 's') + ' that ' + (todo.length === 1 ? 'has' : 'have') + ' no model yet?\n\n' + names +
               '\n\nSingle-sequence (no MSA), one chain each. They queue on the GPU and run one after another.', 'Fold'))) return;
  await _prFoldMany(todo.map(function(n) { return { id: n.id, link: null, label: n.name }; }), false);
  _pr.loaded = false;
  await _prLoadAll();
  await renderProtein(document.getElementById('content'));
}

/* ── Related parts ──────────────────────────────────────────────────────────
   Every plasmid and gBlock is split into its parts (the stretches no tag, protease site or
   linker claims), the same part in different records is grouped into a family, and the WT is
   the part from the earliest record (a gBlock counts as earlier than a plasmid). The server only
   reports (POST /protein/families). Nothing is saved until the person presses Add. */
async function _prFamilies() {
  toast('Looking for related parts\u2026');
  var d;
  try { d = await api('POST', '/api/protein/families', {}); }
  catch (e) { toast('Could not search: ' + apiErr(e).message, true); return; }
  if (!d.families.length) {
    toast('No related parts found' + (d.hidden_common ? ' (' + d.hidden_common + ' backbone part' + (d.hidden_common === 1 ? '' : 's') + ' hidden)' : ''));
    return;
  }
  var choice = await _prFamiliesDialog(d);
  if (choice) await _prFamiliesAdd(d, choice);
}

function _prFamOccs(m) {
  var n = m.occurrences.length, shown = m.occurrences.slice(0, 4).map(function(o) {
    return '<span class="pr-chip' + (o.kind === 'gblock' ? ' pr-rel-homolog' : '') + '" title="' + esc((o.kind === 'gblock' ? 'gBlock' : 'plasmid') + (o.architecture ? ' \u00b7 ' + o.architecture : '')) + '">' +
           esc(o.name || (o.kind + ' #' + o.id)) + '</span>';
  }).join(' ');
  var unplaced = m.occurrences.filter(function(o) { return !o.placed; }).length;
  return shown + (n > 4 ? ' <span class="muted pr-hint">+' + (n - 4) + ' more</span>' : '') +
         (unplaced ? ' <span class="pr-chip warn" title="Could not cut these to the protein, so they will not be linked">' + unplaced + ' not placed</span>' : '');
}

function _prFamiliesDialog(d) {
  return new Promise(function(resolve) {
    var h = '<div class="pr-modal pr-modal-wide" role="dialog"><div class="pr-modal-h">Related parts <span class="muted pr-hint">' +
            d.families.length + ' famil' + (d.families.length === 1 ? 'y' : 'ies') + ' from ' + d.records_scanned + ' records</span></div>';
    h += '<div class="muted pr-hint" style="margin-bottom:.5rem">The WT of each family is the part from the earliest record: a gBlock counts as earlier than any plasmid. ' +
         'Tags are ignored when matching (they show when you hover a record). A mutant is added under its WT. Nothing is saved until you press Add.' +
         (d.hidden_common ? ' ' + d.hidden_common + ' backbone part' + (d.hidden_common === 1 ? ' is' : 's are') + ' hidden: in ' + d.common_threshold + ' or more plasmids and in no gBlock.' : '') +
         (d.left_out ? ' ' + d.left_out + ' part' + (d.left_out === 1 ? ' appears' : 's appear') + ' in only one record, so there is nothing to relate.' : '') + '</div>';
    h += '<div class="pr-bulk"><table class="pr-bulk-t"><thead><tr><th></th><th>Name</th><th>Role</th><th>aa</th><th>Records</th><th>Status</th></tr></thead><tbody>';
    d.families.forEach(function(f, fi) {
      [f.wt].concat(f.mutants).forEach(function(m, mi) {
        var isWt = mi === 0, opts = m.name_options || [];
        h += '<tr data-f="' + fi + '" data-m="' + (isWt ? -1 : mi - 1) + '"' + (isWt ? '' : ' class="pr-fam-mut"') + '>' +
             '<td><input type="checkbox" class="pr-fam-on" checked></td>' +
             '<td' + (isWt ? '' : ' style="padding-left:1.4rem"') + '><input class="pr-input pr-fam-name" list="pr-fam-dl-' + fi + '-' + mi + '" value="' + esc(m.suggested_name || '') + '" placeholder="Name this protein">' +
             '<datalist id="pr-fam-dl-' + fi + '-' + mi + '">' + opts.map(function(n) { return '<option value="' + esc(n) + '">'; }).join('') + '</datalist></td>' +
             '<td>' + (isWt ? '<strong>WT</strong>' + (f.wt_from_gblock ? ' <span class="muted pr-hint">from gBlock ' + esc(f.wt.first.name) + '</span>' : ' <span class="muted pr-hint">from ' + esc(f.wt.first.name) + '</span>')
                            : 'mutant <span class="pr-tn-mut">' + esc(m.mutations || '') + '</span>') + '</td>' +
             '<td>' + m.aa_len + '</td><td>' + _prFamOccs(m) + '</td>' +
             '<td>' + (m.library ? '<span class="pr-chip ok" title="Already saved: its records will be linked to it">in library: ' + esc(m.library.name) + '</span>' : '<span class="pr-chip">new</span>') + '</td></tr>';
      });
    });
    h += '</tbody></table></div>';
    h += '<div class="pr-modal-f"><button type="button" class="pr-btn" data-fam="cancel">Cancel</button>' +
         '<button type="button" class="btn primary" data-fam="ok">Add <span id="pr-fam-n">0</span></button></div></div>';
    var m_ = _prModal(h, resolve), bg = m_.bg, finish = m_.finish;
    function ticked() { return [].slice.call(bg.querySelectorAll('tbody tr')).filter(function(tr) { return tr.querySelector('.pr-fam-on').checked; }); }
    function refresh() { bg.querySelector('#pr-fam-n').textContent = ticked().length; }
    refresh();
    bg.addEventListener('change', function(e) {
      if (!e.target.classList.contains('pr-fam-on')) return;
      var tr = e.target.closest('tr'), fi = tr.getAttribute('data-f');
      var rows = [].slice.call(bg.querySelectorAll('tr[data-f="' + fi + '"]'));
      // a mutant needs its WT, and a WT that is left out takes its mutants with it
      if (tr.getAttribute('data-m') === '-1') { if (!e.target.checked) rows.forEach(function(r) { r.querySelector('.pr-fam-on').checked = false; }); }
      else if (e.target.checked && !d.families[fi].wt.library) rows[0].querySelector('.pr-fam-on').checked = true;
      refresh();
    });
    bg.addEventListener('click', function(e) {
      var b = e.target.closest('[data-fam]');
      if (!b) { if (e.target === bg) finish(null); return; }
      if (b.getAttribute('data-fam') === 'cancel') { finish(null); return; }
      var picks = [], bad = null;
      ticked().forEach(function(tr) {
        var inp = tr.querySelector('.pr-fam-name'), nm = inp.value.trim();
        inp.classList.toggle('bad', !nm);
        if (!nm && !bad) bad = inp;
        picks.push({ f: Number(tr.getAttribute('data-f')), m: Number(tr.getAttribute('data-m')), name: nm });
      });
      if (bad) { bad.focus(); return; }
      finish(picks.length ? picks : null);
    });
  });
}

async function _prFamiliesAdd(d, picks) {
  var made = 0, linked = 0, failed = [], byFam = {};
  picks.forEach(function(p) { (byFam[p.f] = byFam[p.f] || []).push(p); });
  var placed = function(m) {
    return m.occurrences.filter(function(o) { return o.placed; }).map(function(o) { return { kind: o.kind, id: o.id, start: o.start, end: o.end, strand: o.strand }; });
  };
  async function adopt(m, name, parentId, existingId) {
    var body = { poi_sequence: m.protein, name: name, occurrences: placed(m), annotate: false, protein_id: existingId || null, parent_id: parentId || null };
    try { return await api('POST', '/api/protein/adopt', body); }
    catch (e) {
      var inf = apiErr(e);       // nearly identical to a saved protein: link to that one instead of making a copy
      if (inf.code === 'duplicate' && inf.existing_id && !existingId && !parentId) { body.protein_id = inf.existing_id; return await api('POST', '/api/protein/adopt', body); }
      throw e;
    }
  }
  for (var fi in byFam) {
    var f = d.families[fi], wtId = f.wt.library ? f.wt.library.id : null;
    var list = byFam[fi].slice().sort(function(a, b) { return a.m - b.m; });     // the WT first
    for (var i = 0; i < list.length; i++) {
      var p = list[i], m = p.m === -1 ? f.wt : f.mutants[p.m];
      try {
        var r = await adopt(m, p.name, p.m === -1 ? null : wtId, m.library ? m.library.id : null);
        if (p.m === -1) wtId = r.protein_id;
        if (r.created) made++;
        linked += (r.linked || []).length;
      } catch (e) { failed.push(p.name + ' (' + apiErr(e).message + ')'); if (p.m === -1) break; }
    }
  }
  toast('Added ' + made + ' protein' + (made === 1 ? '' : 's') + ' \u00b7 linked ' + linked + ' record' + (linked === 1 ? '' : 's') +
        (failed.length ? ' \u00b7 ' + failed.length + ' failed: ' + failed.slice(0, 2).join('; ') : ''), failed.length > 0);
  _pr.loaded = false;
  await _prLoadAll();
  await renderProtein(document.getElementById('content'));
}

// Read-only: which proteins in the library look like the same protein.
async function _prFindDuplicates() {
  var d;
  try { d = await api('GET', '/api/protein/duplicates'); }
  catch (e) { toast('Could not check: ' + apiErr(e).message, true); return; }
  var h = '<div class="pr-modal pr-modal-wide" role="dialog"><div class="pr-modal-h">Possible duplicates</div>';
  if (!d.groups.length) {
    h += '<div class="muted">None found among ' + d.checked + ' proteins with a sequence.</div>';
  } else {
    h += '<div class="muted pr-hint" style="margin-bottom:.6rem">' + d.proteins + ' proteins in ' + d.groups.length + ' group' + (d.groups.length === 1 ? '' : 's') +
         ' look like the same protein: identical, differing only within 10 residues of an end, or the same protein under different tags. ' +
         'Point mutants are not listed, and a parent and child you linked yourself are not compared with each other. The first row of each group has the most records and structures attached. Nothing is changed here.</div>';
    h += '<div class="pr-bulk"><table class="pr-bulk-t"><thead><tr><th>Protein</th><th>aa</th><th>Records</th><th>Structures</th><th>Project</th><th>Compared with the first</th></tr></thead><tbody>';
    d.groups.forEach(function(g, gi) {
      g.members.forEach(function(m, mi) {
        h += '<tr' + (mi === 0 ? ' style="border-top:2px solid #d5cec0"' : '') + '><td>' +
             '<button class="pr-linkbtn" data-open="' + m.id + '">' + esc(m.name || 'Untitled') + '</button>' +
             (m.keeper ? ' <span class="pr-chip ok">most attached</span>' : '') + '</td>' +
             '<td>' + (m.seq_len || '') + '</td><td>' + m.links + '</td><td>' + m.structures + '</td>' +
             '<td class="muted">' + esc(m.project || '') + '</td><td class="muted">' + esc(m.note || '') + '</td></tr>';
      });
    });
    h += '</tbody></table></div>';
  }
  h += '<div class="pr-modal-f"><button type="button" class="pr-btn" data-d="close">Close</button></div></div>';
  var m = _prModal(h, null);
  var bg = m.bg, finish = m.finish;
  bg.addEventListener('click', function(e) {
    var o = e.target.closest('[data-open]');
    if (o) { finish(); _prMode = 'library'; _pr.openId = Number(o.getAttribute('data-open')); renderProtein(document.getElementById('content')); return; }
    if (e.target === bg || e.target.closest('[data-d]')) finish();
  });
}

async function _prFoldVariant(id, linkId) {
  try {
    var r = await api('POST', '/api/protein/proteins/' + id + '/fold-variant', {
      link_id: linkId ? Number(linkId) : null,
      use_msa: !!(document.getElementById('pr-var-msa') || {}).checked
    });
    toast(r.dispatched ? 'Folding on the 3090' : 'Queued (no runner dispatch)');
    await _prLoadVariants(id);
  } catch (e) { toast('Could not fold: ' + apiErr(e).message, true); }
}

// Show a variant's model in the viewer above. A finished job that was never
// attached (it finished before this existed) is attached first.
async function _prOpenVariantModel(id, jobId, sid) {
  try {
    if (!sid) await api('POST', '/api/boltz/jobs/' + jobId + '/attach', { protein_id: Number(id) });
    _pr.structures = (await api('GET', '/api/protein/structures')).items || [];
    var st = _pr.structures.filter(function(x) { return Number(x.protein_id) === Number(id) && x.source === 'Boltz job ' + jobId; })[0];
    if (!st) { toast('Could not find the model for that job', true); return; }
    _pv.structureFor[id] = st.id;
    await renderProtein(document.getElementById('content'));
    var v = document.getElementById('pr-viewer-' + id);
    if (v && v.scrollIntoView) v.scrollIntoView({ block: 'start' });
  } catch (e) { toast('Could not open the model: ' + apiErr(e).message, true); }
}

function _prCandidatesHTML(id) {
  var c = _prVar.cands;
  if (_prVar.busy) return '<div class="muted pr-hint pr-mt5">Searching the DNA manager\u2026</div>';
  if (c === null) return '';
  var fresh = c.map(function(x, i) { return { x: x, i: i }; }).filter(function(r) { return !r.x.linked; });
  var h = '<div class="pr-sec" style="margin-top:.7rem">Found in the DNA manager</div>';
  if (!fresh.length) return h + '<div class="muted pr-hint">Nothing new \u2014 every record carrying this protein is already linked.</div>';
  var exact = fresh.filter(function(r) { return !r.x.mutant; });
  fresh.forEach(function(r) {
    var m = r.x.mutant;
    h += '<div class="pr-var"><span class="pr-var-n">' + esc(r.x.name || (r.x.kind + ' #' + r.x.id)) + '</span>' +
         (m ? '<span class="pr-tn-mut" title="Differences from this protein, numbered from the first residue after the start Met">' + esc(r.x.mutations) + '</span>' : '') +
         '<span class="pr-var-a">' + esc((r.x.architecture || '').replace(/ - /g, ' \u2013 ')) + '</span>' +
         '<span class="muted pr-hint">' + esc(r.x.use || '') + '</span><span class="pr-spacer"></span>' +
         '<button class="pr-btn" data-act="var-link" data-id="' + id + '" data-i="' + r.i + '">' + (m ? 'Add to table as mutant' : 'Link') + '</button>' +
         (m ? '<button class="pr-btn primaryish" data-act="var-own" data-id="' + id + '" data-i="' + r.i + '" title="Its own card from the start; stays under this protein in the tree">Own protein</button>' : '') + '</div>';
  });
  return h + (exact.length > 1 ? '<div class="pr-row pr-mt4"><button class="pr-btn primaryish" data-act="var-link-all" data-id="' + id + '">Link all ' + exact.length + ' exact</button></div>' : '');
}

async function _prFindVariants(id) {
  _prVar.busy = true; _prVar.cands = null;
  var box = document.getElementById('pr-var-cands');
  if (box) box.innerHTML = _prCandidatesHTML(id);
  try {
    var d = await api('POST', '/api/protein/proteins/' + id + '/find-variants', { kinds: ['plasmid', 'gblock'] });
    _prVar.cands = d.items || [];
    toast('Looked through ' + d.scanned + ' records');
  } catch (e) { _prVar.cands = []; toast('Search failed: ' + apiErr(e).message, true); }
  _prVar.busy = false;
  box = document.getElementById('pr-var-cands');
  if (box) box.innerHTML = _prCandidatesHTML(id);
}

async function _prLinkCandidates(id, indexes) {
  var p = _prById(id);
  var list = (_prVar.cands || []).filter(function(x, i) { return !x.linked && (indexes === null ? !x.mutant : indexes.indexOf(i) >= 0); });
  if (!p || !list.length) return;
  if (!(await uiConfirm('Link ' + list.length + ' record' + (list.length === 1 ? '' : 's') + ' to "' + p.name + '"?\n\nThis writes the protein, its tags and any cloning scar onto each map. A restore point is saved first for every file.', 'Link'))) return;
  try {
    var r = await api('POST', '/api/protein/adopt', {
      poi_sequence: p.protein_seq, protein_id: id, annotate: true, allow_mutants: true,
      occurrences: list.map(function(x) { return { kind: x.kind, id: x.id, start: x.start, end: x.end, strand: x.strand }; })
    });
    toast('Linked ' + r.linked.length + ' \u00b7 ' + r.features_added + ' features written' + ((r.skipped || []).length ? ' \u00b7 ' + r.skipped.length + ' skipped' : ''));
    list.forEach(function(x) { x.linked = true; });
    await _prLoadVariants(id);
  } catch (e) { toast('Could not link: ' + apiErr(e).message, true); }
}

async function _prUnlink(id, linkId) {
  if (!(await uiConfirm('Unlink this record? The protein and the record are kept; only the link is removed (map features stay).', 'Unlink'))) return;
  try {
    await api('DELETE', '/api/protein/proteins/' + id + '/links/' + linkId);
    await _prLoadVariants(id);
  } catch (e) { toast('Could not unlink: ' + apiErr(e).message, true); }
}

// Save the WHOLE construct as a protein. Saving just the POI is "Add to
// library" (_prAdopt), which also links the records and annotates the maps.
async function _prCreateFromCds(key) {
  var it = _prCdsFind(key);
  if (!it) return;
  var start = it.start, end = it.end;
  if (!start || !end) { toast('No genomic span for that region', true); return; }
  var name = await uiAsk('Name for the new protein (whole construct):',
                    it.suggested_name || it.cds_name || (it.source.name + ' ORF'));
  if (!name) return;
  var body = {
    kind: it.source.kind, dna_id: it.source.id, start: start, end: end,
    strand: it.strand, name: name, project: it.source.project || '',
    description: it.cds_name ? ('CDS ' + it.cds_name + ' from ' + it.source.name)
                             : ('ORF from ' + it.source.name)
  };
  try {
    try { await api('POST', '/api/protein/from-cds', body); }
    catch (e0) {
      var inf = apiErr(e0);
      if (inf.code !== 'duplicate') throw e0;
      if (!(await uiConfirm(inf.message + '\n\nTo link this record to it instead, use Add to library on the card.\n\nSave the whole construct as a separate protein anyway?', 'Save anyway'))) { toast('Not saved'); return; }
      body.force = true;
      await api('POST', '/api/protein/from-cds', body);
    }
    toast('Protein created');
    _pr.loaded = false;
    await _prLoadAll();
  } catch (e) { toast('Could not create protein: ' + apiErr(e).message, true); }
}

async function _prAddAsModule(id) {
  var p = _prById(id);
  if (!p) return;
  var name = await uiAsk('Fusion module name:', p.name || '');
  if (!name) return;
  var defCat = (p.seq_len && p.seq_len >= 25) ? 'carrier' : 'tag';
  var cat = await uiAsk('Category (carrier, tag, protease, linker):', defCat);
  if (!cat) return;
  cat = cat.trim().toLowerCase();
  if (['carrier', 'tag', 'protease', 'linker'].indexOf(cat) < 0) {
    toast('Category must be carrier, tag, protease or linker', true); return;
  }
  try {
    await api('POST', '/api/protein/proteins/' + id + '/as-module', { name: name.trim(), category: cat });
    toast('Added ' + name.trim() + ' to fusion modules \u2014 re-run the CDS scan to use it');
  } catch (e) { toast('Could not add: ' + apiErr(e).message, true); }
}

/* ── form ─────────────────────────────────────────────────────────────── */
function _prFormHTML() {
  var p = _pr.editingId && _pr.editingId !== 'new' ? _prById(_pr.editingId) : {};
  var editing = _pr.editingId && _pr.editingId !== 'new';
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
  h += '<div class="pr-grow"><label class="pr-label">Search DNA components</label><input id="pr-dna-search" class="pr-input" placeholder="Type to search\u2026"></div>';
  h += '<div><label class="pr-label">Coding start</label><input id="pr-cstart" class="pr-input pr-num" type="number" min="1" value="' + (p.coding_start || '') + '"></div>';
  h += '<div><label class="pr-label">Coding end</label><input id="pr-cend" class="pr-input pr-num" type="number" min="1" value="' + (p.coding_end || '') + '"></div>';
  h += '</div><div id="pr-dna-results"></div>';
  h += '<div id="pr-dna-chosen" class="muted pr-chosen">' + (p.dna_kind ? 'Linked: ' + esc(p.dna_kind) + ' #' + esc(String(p.dna_id)) : '') + '</div>';
  h += '<div class="pr-form-actions"><button class="btn primary" data-act="save-protein">' + (editing ? 'Save changes' : 'Add protein') + '</button>';
  h += '<button class="btn" data-act="cancel-form">Cancel</button>';
  h += '<span class="muted pr-hint">Leave coding start/end blank to use a CDS feature, or the first start codon.</span></div></div>';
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
    }).catch(function() { el.innerHTML = '<div class="muted pr-hint">Could not load DNA components.</div>'; });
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
    var saved;
    if (editing) saved = await api('PUT', '/api/protein/proteins/' + _pr.editingId, body);
    else {
      try { saved = await api('POST', '/api/protein/proteins', body); }
      catch (e0) {
        var inf = apiErr(e0);
        if (inf.code !== 'duplicate') throw e0;
        if (!(await uiConfirm(inf.message + '\n\nSave it as a separate protein anyway?', 'Save anyway'))) { toast('Not saved'); return; }
        body.force = true;
        saved = await api('POST', '/api/protein/proteins', body);
      }
    }
    toast(editing ? 'Protein updated' : 'Protein added');
    var id = editing ? Number(_pr.editingId) : (saved && saved.id);
    _pr.editingId = null; _pr.dnaPick = null;
    if (id) { try { await api('POST', '/api/protein/stats/refresh', { protein_id: id }); } catch (e) {} }
    await _prReload();
  } catch (e) { toast('Save failed: ' + apiErr(e).message, true); }
}

async function _prReload() {
  await _prLoadAll();
  await renderProtein(document.getElementById('content'));
}

/* ── jobs footer (library view) ───────────────────────────────────────── */
function _prJobsSectionHTML() {
  var h = '<div class="card pr-jobs"><div class="pr-hdr">BOLTZ JOBS</div>';
  h += '<div class="muted pr-hint" style="margin-bottom:.6rem">' +
    (_pr.runner && _pr.runner.configured
      ? 'Runner configured \u2014 new jobs dispatch to the 3090 automatically.'
      : 'No runner configured, so jobs queue locally as <em>pending</em>.') + '</div>';
  if (!_pr.boltzJobs.length) return h + '<div class="muted">No jobs yet.</div></div>';
  h += '<div class="pr-table-wrap"><table class="dna-table"><thead><tr><th>Job</th><th>Run type</th><th>Status</th><th>Created</th><th></th></tr></thead><tbody>';
  _pr.boltzJobs.slice(0, 25).forEach(function(j) {
    var params = {};
    try { params = JSON.parse(j.parameters || '{}'); } catch (e) {}
    var copies = Number(params.copies || 1);
    var kind = params.intent === 'aggregation' ? 'self-dock \u00d72'
             : copies > 1 ? copies + '\u00d7 homo-oligomer' : 'monomer';
    h += '<tr><td class="dna-cell-name">' + esc(j.name || ('job ' + j.id)) + '</td><td>' + kind + '</td>';
    h += '<td><span class="pr-chip ' + _prJobChip(j.status) + '">' + esc(j.status || '') + '</span></td>';
    h += '<td class="muted">' + esc((j.created || '').slice(0, 16).replace('T', ' ')) + '</td>';
    h += '<td><a class="pr-link" href="/api/boltz/jobs/' + j.id + '/yaml" target="_blank">YAML</a>';
    h += '<button class="pr-btn" data-act="job-results" data-id="' + j.id + '">Results</button> ';
    if (j.status === 'done')
      h += '<button class="pr-btn" data-act="job-attach" data-id="' + j.id + '">Attach</button> ';
    h += '<span class="dna-del" data-act="job-delete" data-id="' + j.id + '">\u00d7</span></td></tr>';
    h += '<tr class="pr-job-detail" id="pr-job-' + j.id + '"><td colspan="5"></td></tr>';
  });
  return h + '</tbody></table></div></div>';
}

function _prJobAttachUI(id) {
  var row = document.getElementById('pr-job-' + id);
  if (!row) return;
  var cell = row.querySelector('td');
  row.classList.add('open');
  if (!_pr.proteins.length) { cell.innerHTML = '<span class="muted pr-hint">No proteins to attach to.</span>'; return; }
  var h = '<div class="pr-row"><span class="muted pr-hint">Attach the best model to:</span><select id="pr-attach-' + id + '" class="pr-select">';
  _pr.proteins.forEach(function(p) { h += '<option value="' + p.id + '">' + esc(p.name || ('#' + p.id)) + '</option>'; });
  h += '</select><button class="pr-btn" data-act="job-attach-go" data-id="' + id + '">Attach</button></div>';
  cell.innerHTML = h;
}

// Attach a finished job's best model to a protein. (This used to be a second
// copy of _prJobAttachUI and never sent anything, so the Attach buttons did nothing.)
async function _prJobAttach(jobId, proteinId) {
  if (!proteinId) { toast('Choose a protein to attach the model to', true); return; }
  try {
    var r = await api('POST', '/api/boltz/jobs/' + jobId + '/attach', { protein_id: Number(proteinId) });
    var p = _prById(Number(proteinId));
    toast('Model attached' + (p ? ' to ' + p.name : '') + ' (structure #' + r.structure_id + ')');
    await _prReload();
  } catch (e) { toast('Attach failed: ' + apiErr(e).message, true); }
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
    if (!files.length) { cell.innerHTML = '<div class="muted pr-hint">No result files yet.</div>'; return; }
    var h = '<div class="pr-files">';
    files.forEach(function(f) {
      var rel = (typeof f === 'string') ? f : (f.path || f.name || '');
      if (rel) h += '<a class="pr-link" href="/api/boltz/jobs/' + id + '/results/' + encodeURI(rel) + '" target="_blank">' + esc(rel) + '</a>';
    });
    cell.innerHTML = h + '</div>';
  } catch (e) { cell.innerHTML = '<div class="muted pr-hint">Could not load results: ' + esc(apiErr(e).message) + '</div>'; }
}

/* ── actions ──────────────────────────────────────────────────────────── */
async function _prBoltzSubmit(copies, intent) {
  var p = _prById(_pr.activeId);
  if (!p) return;
  copies = Math.max(1, Math.min(8, Number(copies) || 1));
  var params = {
    copies: copies, intent: intent,
    recycle: Number((document.getElementById('pr-recycle') || {}).value) || 3,
    diffusion_samples: Number((document.getElementById('pr-samples') || {}).value) || 1,
    seed: Number((document.getElementById('pr-seed') || {}).value) || 42,
    use_msa: !!(document.getElementById('pr-msa') || {}).checked
  };
  var suffix = intent === 'aggregation' ? ' \u2014 self-dock x2'
             : copies > 1 ? ' \u2014 ' + copies + 'x homo-oligomer' : ' \u2014 monomer';
  var body = { source: 'protein', parameters: params, protein_id: p.id, name: (p.name || 'protein') + suffix };
  try {
    var job = await api('POST', '/api/boltz/submit', body);
    toast(job.dispatched ? 'Submitted and dispatched to the 3090' : 'Queued locally');
    try { _pr.boltzJobs = (await api('GET', '/api/boltz/jobs')).items || []; } catch (e) {}
    _prRenderDock();
  } catch (e) { toast('Submit failed: ' + apiErr(e).message, true); }
}

async function _prUploadStructure(id) {
  var input = document.getElementById('pr-struct-file');
  if (!input || !input.files || !input.files[0]) { toast('Choose a file first', true); return; }
  var fd = new FormData();
  fd.append('file', input.files[0]);
  fd.append('name', input.files[0].name);
  fd.append('source', (document.getElementById('pr-struct-source') || {}).value || '');
  try {
    // Multipart, so raw fetch rather than api().
    var resp = await fetch('/api/protein/proteins/' + id + '/structures', { method: 'POST', body: fd });
    if (!resp.ok) throw new Error('HTTP ' + resp.status);
    toast('Structure uploaded');
    _pr.structures = (await api('GET', '/api/protein/structures')).items || [];
    _prRenderDock();
    _prMountViewer(id);
  } catch (e) { toast('Upload failed: ' + apiErr(e).message, true); }
}

async function _prPdbSuggest(id) {
  _prPdbHits = 'loading'; _prRenderDock();
  try {
    var d = await api('GET', '/api/protein/proteins/' + id + '/pdb-suggest');
    _prPdbHits = d.items || []; _prPdbTotal = d.total_hits || null;
    if (d.note) toast(d.note);
  } catch (e) { _prPdbHits = []; toast('RCSB search failed: ' + apiErr(e).message, true); }
  _prRenderDock();
}

async function _prPdbFetch(id, pdbId) {
  if (!pdbId) pdbId = ((document.getElementById('pr-pdb-id') || {}).value || '').trim();
  if (!pdbId) { toast('Enter a PDB id', true); return; }
  try {
    await api('POST', '/api/protein/proteins/' + id + '/pdb-fetch', { pdb_id: pdbId });
    toast('Pulled ' + pdbId.toUpperCase() + ' from RCSB');
    _pr.structures = (await api('GET', '/api/protein/structures')).items || [];
    _prRenderDock();
    _prMountViewer(id);
  } catch (e) { toast('Fetch failed: ' + apiErr(e).message, true); }
}

async function _prRefreshStats(id) {
  try {
    var d = await api('POST', '/api/protein/stats/refresh', id ? { protein_id: Number(id) } : {});
    toast('Recomputed ' + d.updated + ' protein' + (d.updated === 1 ? '' : 's'));
    await _prReload();
  } catch (e) { toast('Refresh failed: ' + apiErr(e).message, true); }
}

async function _prDeleteProtein(id) {
  var p = _prById(id);
  if (!(await uiConfirm('Delete "' + (p ? p.name : id) + '"?\n\nIts record links, structure files and thumbnail are removed with it. Boltz jobs are kept.', 'Delete'))) return;
  try {
    await api('DELETE', '/api/protein/proteins/' + id);
    if (Number(_pr.openId) === Number(id)) _pr.openId = null;
    toast('Deleted');
    await _prReload();
  } catch (e) { toast('Delete failed: ' + apiErr(e).message, true); }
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
      var page = document.getElementById('pr-root'), grid = document.getElementById('pr-grid');
      if (page) page.style.setProperty('--pr-cols', _prCols);
      if (grid) grid.classList.toggle('dense', _prCols >= 5);
    }
    else if (t.id === 'pr-project') { _pr.project = t.value; _prRefreshGrid(); }
    else if (t.id === 'pr-sort') { _pr.sort = t.value; _prRefreshGrid(); }
    else if (t.id === 'pr-kind') _prDnaSearch();
    else if (t.getAttribute('data-act') === 'pick-structure') {
      var pid = t.getAttribute('data-id');
      _pv.structureFor[pid] = t.value;
      _prMountViewer(pid);
    }
  });
  var searchBox = document.getElementById('pr-search');
  if (searchBox) searchBox.addEventListener('input', function() {
    _pr.search = searchBox.value;
    if (_prSearchTimer) clearTimeout(_prSearchTimer);
    _prSearchTimer = setTimeout(_prRefreshGrid, 220);
  });
  var dnaBox = document.getElementById('pr-dna-search');
  if (dnaBox) dnaBox.addEventListener('input', _prDnaSearch);
}

function _prRefreshGrid() {
  _prApplyFilters();
  var grid = document.getElementById('pr-grid');
  if (grid) grid.innerHTML = _prGridHTML();
  var count = document.querySelector('.pr-count');
  if (count) count.textContent = _pr.filtered.length + ' of ' + _pr.proteins.length;
}

function _prRootClick(ev) {
  var btn = ev.target.closest('[data-act]');
  if (!btn) return;
  var act = btn.getAttribute('data-act');
  var id = btn.getAttribute('data-id');
  var content = document.getElementById('content');

  if (act === 'mode') {
    _prMode = btn.getAttribute('data-val'); _pr.openId = null;
    if (_prMode === 'tree') _prLoadTree(); else renderProtein(content);
  }
  else if (act === 'open') { _pr.openId = Number(id); renderProtein(content); }
  else if (act === 'back') { _pr.openId = null; _prClearDock(); renderProtein(content); }
  else if (act === 'new-protein') { _pr.editingId = 'new'; _pr.dnaPick = null; _pr.openId = null; renderProtein(content); }
  else if (act === 'edit') { _pr.editingId = Number(id); _pr.dnaPick = null; _pr.openId = null; renderProtein(content); }
  else if (act === 'cancel-form') { _pr.editingId = null; _pr.dnaPick = null; renderProtein(content); }
  else if (act === 'save-protein') _prSaveProtein();
  else if (act === 'delete') _prDeleteProtein(id);
  else if (act === 'refresh-stats') _prRefreshStats(null);
  else if (act === 'as-module') _prAddAsModule(id);
  else if (act === 'pick-dna') {
    _pr.dnaPick = { kind: btn.getAttribute('data-kind'), id: Number(btn.getAttribute('data-id')) };
    var chosen = document.getElementById('pr-dna-chosen');
    if (chosen) chosen.textContent = 'Linked: ' + _pr.dnaPick.kind + ' #' + _pr.dnaPick.id + ' \u2014 ' + (btn.getAttribute('data-name') || '');
    var res = document.getElementById('pr-dna-results');
    if (res) res.innerHTML = '';
  }
  else if (act === 'scan-src' || act === 'scan-tgt') {
    var list = act === 'scan-src' ? _prCds.opts.sources : _prCds.opts.targets;
    var k = btn.getAttribute('data-val'), at = list.indexOf(k);
    if (at >= 0) list.splice(at, 1); else list.push(k);
    renderProtein(content);
  }
  else if (act === 'modules') {
    _prModules.open = !_prModules.open;
    if (_prModules.open && _prModules.items === null) _prLoadModules();
    else renderProtein(content);
  }
  else if (act === 'open-protein') {
    _prMode = 'library';
    _pr.openId = Number(btn.getAttribute('data-id'));
    renderProtein(content);
  }
  else if (act === 'cds-annotate') _prAnnotateCds(btn.getAttribute('data-key'));
  else if (act === 'cds-history') _prShowGbHistory(btn.getAttribute('data-key'));
  else if (act === 'gb-revert') _prGbRevert(btn.getAttribute('data-rev'), btn.getAttribute('data-key'));
  else if (act === 'llm-annotate') _prLlmAnnotate();
  else if (act === 'llm-apply') _prLlmApply(btn.getAttribute('data-key'));
  else if (act === 'llm-drop') { delete _prLlm.byKey[btn.getAttribute('data-key')]; renderProtein(content); }
  else if (act === 'mod-add') _prAddModule();
  else if (act === 'mod-del') {
    api('DELETE', '/api/protein/modules/' + btn.getAttribute('data-id')).then(function() {
      _prModules.items = null; return _prLoadModules();
    }).catch(function(e) { toast('Delete failed: ' + apiErr(e).message, true); });
  }
  else if (act === 'run-scan') _prRunCdsScan();
  else if (act === 'families') _prFamilies();
  else if (act === 'cds-seq') {
    var key = btn.getAttribute('data-key');
    _prCds.seqFor = (_prCds.seqFor === key) ? null : key;
    renderProtein(content);
  }
  else if (act === 'cds-seg-show') {
    _prCds.seqFor = btn.getAttribute('data-key');
    _prCds.segByKey[btn.getAttribute('data-key')] = btn.getAttribute('data-aa');
    renderProtein(content);
  }
  else if (act === 'cds-make') _prCreateFromCds(btn.getAttribute('data-key'));
  else if (act === 'tree-toggle') {
    var tid = btn.getAttribute('data-id'); _prTree.open[tid] = !_prTree.open[tid];
    var tb = document.getElementById('pr-tree-body'); if (tb) tb.innerHTML = _prTreeBodyHTML();
  }
  else if (act === 'tree-all') { _prTree.all = true; _prTree.open = {}; var tb2 = document.getElementById('pr-tree-body'); if (tb2) tb2.innerHTML = _prTreeBodyHTML(); }
  else if (act === 'tree-none') { _prTree.all = false; _prTree.open = {}; var tb3 = document.getElementById('pr-tree-body'); if (tb3) tb3.innerHTML = _prTreeBodyHTML(); }
  else if (act === 'done-toggle') { _prCds.doneOpen = !_prCds.doneOpen; renderProtein(content); }
  else if (act === 'done-expand') {
    var dk = btn.getAttribute('data-key');
    _prCds.doneExpand[dk] = !_prCds.doneExpand[dk];
    renderProtein(content);
  }
  else if (act === 'link-known') _prLinkAllKnown();
  else if (act === 'var-fold-all') _prFoldAll(Number(id));
  else if (act === 'fold-all-wt') _prFoldAllWT();
  else if (act === 'find-dups') _prFindDuplicates();
  else if (act === 'bulk-add') _prBulkAdd();
  else if (act === 'cds-adopt') _prAdopt(btn.getAttribute('data-key'), btn.getAttribute('data-aa'));
  else if (act === 'modules-for') {
    // Jump to the editor with the name filled in, instead of telling you
    // to go and find it.
    var mname = btn.getAttribute('data-name') || '';
    _prModules.open = true;
    var focusEditor = function() {
      var nm = document.getElementById('pr-mod-name'), ct = document.getElementById('pr-mod-cat'), sq = document.getElementById('pr-mod-seq');
      if (nm) { nm.value = mname; nm.scrollIntoView({ block: 'center' }); }
      // lacZ and resistance markers are never a POI; everything else here is a carrier.
      if (ct) ct.value = /^(lacz|ampr|kanr|cmr|tetr|laci|arac|ccdb|sacb)$/i.test(mname) ? 'vector' : 'carrier';
      if (sq) sq.focus();
    };
    if (_prModules.items === null) _prLoadModules().then(function() { setTimeout(focusEditor, 30); });
    else { renderProtein(content); setTimeout(focusEditor, 60); }
  }
  else if (act === 'var-find') _prFindVariants(Number(id));
  else if (act === 'parent-save') _prSetParent(Number(id));
  else if (act === 'var-promote') _prPromote(Number(id), btn.getAttribute('data-link'));
  else if (act === 'var-own') _prCandidateOwn(Number(id), Number(btn.getAttribute('data-i')));
  else if (act === 'var-fold') _prFoldVariant(Number(id), btn.getAttribute('data-link'));
  else if (act === 'var-open') _prOpenVariantModel(Number(id), Number(btn.getAttribute('data-job')), btn.getAttribute('data-sid'));
  else if (act === 'var-dna') {
    var dk = btn.getAttribute('data-kind');
    if (typeof navigateWith === 'function') {
      _prClearDock();
      // Cloning calls kit parts "kit-part".
      navigateWith('cloning', { type: dk === 'kitpart' ? 'kit-part' : dk, id: Number(btn.getAttribute('data-dnaid')) });
    }
  }
  else if (act === 'var-link') _prLinkCandidates(Number(id), [Number(btn.getAttribute('data-i'))]);
  else if (act === 'var-link-all') _prLinkCandidates(Number(id), null);
  else if (act === 'var-unlink') _prUnlink(Number(id), Number(btn.getAttribute('data-link')));
  else if (act === 'cds-fold-seg') {
    var fsit = _prCdsFind(btn.getAttribute('data-key'));
    if (fsit && typeof openFoldLauncher === 'function') {
      var fseg = (fsit.segments || []).filter(function(s) { return String(s.aa_start) === String(btn.getAttribute('data-aa')).split(':')[0]; })[0];
      if (fseg) {
        var withScar = String(btn.getAttribute('data-aa')).indexOf(':scar') >= 0;
        openFoldLauncher({ sequence: withScar ? (fseg.protein + (fseg.scar || '')) : fseg.protein,
          label: (fsit.suggested_name || fsit.cds_name || 'CDS') + ' (aa ' + fseg.aa_start + '\u2013' +
                 (withScar ? (fseg.raw_end || fseg.aa_end) : fseg.aa_end) + (withScar ? ', with RS scar' : ', clean') + ')' });
      }
    }
  }
  else if (act === 'cds-fold') {
    var cf = _prCdsFind(btn.getAttribute('data-key'));
    if (cf && typeof openFoldLauncher === 'function') {
      var whole = btn.getAttribute('data-what') === 'full';
      openFoldLauncher({
        sequence: whole ? cf.protein : (cf.core || cf.protein),
        label: (cf.suggested_name || cf.cds_name || 'CDS') + (whole ? ' (construct)' : ' (POI)')
      });
    }
  }
  else if (act === 'cds-copy') {
    var cit = _prCdsFind(btn.getAttribute('data-key'));
    if (cit) _prCopy(cit.protein).then(function() { toast('Sequence copied'); }, function(e) { toast('Could not copy: ' + e.message, true); });
  }
  else if (act === 'job-results') _prJobResults(id);
  else if (act === 'job-attach') _prJobAttachUI(id);
  else if (act === 'job-attach-go') _prJobAttach(id, (document.getElementById('pr-attach-' + id) || {}).value);
  else if (act === 'job-delete') {
    api('DELETE', '/api/boltz/jobs/' + id).then(function() { toast('Job deleted'); return _prReload(); })
      .catch(function(e) { toast('Delete failed: ' + apiErr(e).message, true); });
  }
  else if (act === 'fold-launcher') {
    // Prefill with this protein when opened from a detail page, so a
    // cofold starts from the thing you were looking at.
    var pp = id ? _prById(id) : null;
    if (typeof openFoldLauncher === 'function') {
      openFoldLauncher(pp && pp.protein_seq ? { sequence: pp.protein_seq, label: pp.name } : {});
    } else toast('Fold launcher not loaded', true);
  }
  else if (act === 'open-boltz') { _prw.open.boltz = true; _prw.front = 'boltz'; _prRenderDock(); }
  else if (act === 'quick-fold') {
    // One click from "no structure" to a monomer run with sane defaults.
    _prw.open.boltz = true; _prw.front = 'boltz';
    _pr.activeId = Number(id);
    _prRenderDock();
    _prBoltzSubmit(1, 'monomer');
  }
  else if (act === 'job-attach-here') _prJobAttach(id, btn.getAttribute('data-pid'));
  else _prPanelAction(btn, act);
}

function _prPanelAction(btn, act) {
  var id = btn.getAttribute('data-id');
  if (act === 'boltz-submit') _prBoltzSubmit(btn.getAttribute('data-copies'), btn.getAttribute('data-intent'));
  else if (act === 'boltz-submit-custom') _prBoltzSubmit(Number((document.getElementById('pr-copies') || {}).value) || 2, 'multimer');
  else if (act === 'upload-structure') _prUploadStructure(id);
  else if (act === 'pdb-suggest') _prPdbSuggest(id);
  else if (act === 'pdb-fetch') _prPdbFetch(id, btn.getAttribute('data-pdb'));
  else if (act === 'refresh-one') _prRefreshStats(id);
  else if (act === 'vshot') _prCaptureThumb(id, false);
  else if (act === 'copy-seq') {
    var p = _prById(id);
    if (p && p.protein_seq) _prCopy(p.protein_seq).then(function() { toast('Sequence copied'); }, function(e) { toast('Could not copy: ' + e.message, true); });
  }
  else if (act === 'view-structure') {
    _pv.structureFor[id] = btn.getAttribute('data-sid');
    _prMountViewer(id);
  }
  else if (act === 'del-structure') {
    var sid = btn.getAttribute('data-sid');
    delete _pv.text[sid];
    api('DELETE', '/api/protein/structures/' + sid).then(async function() {
      toast('Structure deleted');
      _pr.structures = (await api('GET', '/api/protein/structures')).items || [];
      _prRenderDock();
      if (_pr.openId) _prMountViewer(_pr.openId);
    }).catch(function(e) { toast('Could not delete: ' + apiErr(e).message, true); });
  }
}

/* ── styles ───────────────────────────────────────────────────────────── */
function _prStyles() {
  return '<style>' +
  // Full width: the page used to cap at 1400px and waste most of a wide screen.
  '.pr-page{max-width:none;width:100%;padding-bottom:calc(var(--pr-dock-h,0px) + 1rem)}' +
  // The page itself spans the screen: the settings cap for wide views does not apply here.
  '.content:has(>.pr-page){max-width:none}' +
  '.pr-top{display:flex;align-items:baseline;gap:.8rem;margin-bottom:.9rem}' +
  '.pr-title{margin:0;font-weight:600}' +
  '.pr-count{font-size:.72rem;color:#8a7f72;letter-spacing:.1em;text-transform:uppercase}' +
  '.pr-modes{display:inline-flex;border:1px solid #d5cec0;border-radius:4px;overflow:hidden}' +
  '.pr-toolbar{display:flex;gap:.5rem;align-items:center;flex-wrap:wrap;margin-bottom:1rem}' +
  '.pr-spacer{flex:1}' +
  '.pr-input{background:#fff;border:1px solid #d5cec0;border-radius:4px;padding:.38rem .5rem;color:#4a3f35;font-size:.85rem;font-family:inherit}' +
  '.pr-search{min-width:16rem;flex:0 1 24rem}.pr-num{width:5.5rem}' +
  '.pr-select{background:#fff;border:1px solid #d5cec0;border-radius:4px;padding:.38rem .4rem;color:#4a3f35;font-size:.85rem;font-family:inherit}' +
  '.pr-label{display:block;font-size:.66rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;margin-bottom:.18rem}' +
  '.pr-hdr{font-size:.72rem;letter-spacing:.12em;text-transform:uppercase;color:#8a7f72;margin-bottom:.6rem}' +
  '.pr-hint{font-size:.76rem}' +
  '.pr-dens{flex-direction:row;align-items:center;gap:.3rem}' +
  '.pr-empty{grid-column:1/-1;padding:2.5rem;text-align:center;color:#8a7f72;border:1px dashed #d5cec0;border-radius:8px;background:#fdfcfa}' +
  // grid + cards
  '.pr-grid{display:grid;grid-template-columns:repeat(var(--pr-cols,4),minmax(0,1fr));gap:.9rem;margin-bottom:1.2rem}' +
  '.pr-card{background:#fdfcfa;border:1px solid #d5cec0;border-radius:8px;overflow:hidden;display:flex;flex-direction:column;transition:box-shadow .15s,transform .1s}' +
  '.pr-card:hover{box-shadow:0 4px 18px rgba(60,52,42,.13);transform:translateY(-1px)}' +
  '.pr-thumb{display:block;width:100%;aspect-ratio:4/3;border:none;padding:0;cursor:pointer;background:linear-gradient(160deg,#f7f4ee,#efeae1);overflow:hidden}' +
  '.pr-thumb img{width:100%;height:100%;object-fit:cover;display:block}' +
  '.pr-thumb-none{display:flex;align-items:center;justify-content:center;width:100%;height:100%;font-size:.68rem;letter-spacing:.08em;text-transform:uppercase;color:#a99e8e;border-bottom:3px solid var(--c)}' +
  '.pr-card-head{display:flex;align-items:flex-start;gap:.5rem;padding:.55rem .6rem 0}' +
  '.pr-dot{width:9px;height:9px;border-radius:50%;margin-top:.35rem;flex:none}' +
  '.pr-card-titles{flex:1;min-width:0}' +
  '.pr-card-name{display:block;width:100%;text-align:left;background:none;border:none;padding:0;font-family:inherit;font-weight:600;color:#4a3f35;font-size:.92rem;cursor:pointer;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
  '.pr-card-name:hover{color:#5b7a5e;text-decoration:underline}' +
  '.pr-card-sub{font-size:.71rem;color:#8a7f72;margin-top:.1rem}' +
  // Spacing that was repeated inline. !important keeps the precedence an inline style had.
  '.pr-mt4{margin-top:.4rem!important}.pr-mt5{margin-top:.5rem!important}.pr-mt6{margin-top:.6rem!important}.pr-hint-up{margin:-.3rem 0 .5rem!important}' +
  '.pr-ctree{border-top:1px solid #eee6d9;padding:.4rem .6rem .5rem;font-size:.72rem;display:flex;flex-direction:column;gap:.12rem;margin-top:auto}' +
  '.pr-ct{display:flex;align-items:baseline;gap:.35rem;min-width:0;color:#4a3f35}.pr-ct-a{color:#a89e8e;flex:none}' +
  '.pr-ct-n{background:none;border:none;padding:0;font:inherit;color:#4a3f35;cursor:pointer;text-align:left;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0;flex:0 1 auto}' +
  'button.pr-ct-n:hover{color:#5b7a5e;text-decoration:underline}.pr-ct.self .pr-ct-n{font-weight:600;cursor:default}' +
  '.pr-ct-r{color:#8a7f72;font-size:.66rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0;flex:0 100 auto}' +
  '.pr-x{background:none;border:none;color:#b3a695;cursor:pointer;font-size:.95rem;padding:.1rem .25rem;line-height:1;font-family:inherit}' +
  '.pr-x:hover{color:#8a5b5b}' +
  '.pr-stats{display:grid;grid-template-columns:repeat(3,1fr);gap:1px;background:#e7e0d4;border-top:1px solid #e7e0d4;border-bottom:1px solid #e7e0d4;margin:.5rem 0 .4rem}' +
  '.pr-stat{background:#fff;padding:.35rem .2rem;text-align:center}' +
  '.pr-stat-v{font-family:"SF Mono",Monaco,Consolas,monospace;font-size:.85rem;color:#4a3f35;font-weight:600}' +
  '.pr-stat-u{font-size:.58rem;font-weight:400;color:#8a7f72;margin-left:.1rem}' +
  '.pr-stat-l{font-size:.55rem;letter-spacing:.06em;text-transform:uppercase;color:#8a7f72;margin-top:.1rem}' +
  '.pr-chips{display:flex;gap:.25rem;flex-wrap:wrap;padding:0 .6rem .55rem}' +
  '.pr-chip{font-size:.63rem;padding:.1rem .4rem;border-radius:9px;background:#f0ebe3;color:#6b6054;border:1px solid #e0d8cb;white-space:nowrap}' +
  '.pr-chip.ok{background:#e9f0e8;color:#4a6b4d;border-color:#cfe0cd}' +
  '.pr-chip.warn{background:#f6ece7;color:#8a5b4a;border-color:#e6d2c7}' +
  '.pr-chip.run{background:#e8eef5;color:#41607f;border-color:#ccdae8}' +
  '.pr-chip.tag{background:#eef0fa;color:#4a4f8a;border-color:#d6daf0}' +
  '.pr-grid.dense .pr-stat-v{font-size:.78rem}.pr-grid.dense .pr-stat-l{font-size:.5rem}' +
  '.pr-grid.dense .pr-card-name{font-size:.84rem}' +
  // detail
  '.pr-detail .pr-dhead{display:flex;align-items:center;gap:.7rem;background:#fdfcfa;border:1px solid #d5cec0;border-radius:8px;padding:.6rem .8rem;margin-bottom:.6rem}' +
  '.pr-dname{font-size:1.15rem;font-weight:600;color:#4a3f35}' +
  '.pr-ddesc{color:#6b6054;font-size:.85rem;margin:0 0 .6rem;line-height:1.4}' +
  '.pr-viewer-bar{display:flex;gap:.4rem;align-items:center;flex-wrap:wrap;margin-bottom:.5rem}' +
  '.pr-vsel{max-width:18rem}' +
  '.pr-tog{background:#faf8f4;border:none;border-right:1px solid #e7e0d4;padding:.26rem .55rem;font-size:.73rem;color:#6b6054;cursor:pointer;font-family:inherit}' +
  '.pr-tog:last-child{border-right:none}.pr-tog.on{background:#5b7a5e;color:#fff}' +
  '.pr-viewer{position:relative;width:100%;border:1px solid #d5cec0;border-radius:6px;background:#f7f4ee;overflow:hidden}' +
  // Sized off the viewport so the viewer fills the screen, minus the dock.
  '.pr-viewer-big{height:min(900px,calc(100vh - var(--pr-dock-h,46px) - 120px));min-height:640px}' +
  '.pr-seqplain{font-family:"SF Mono",Monaco,Consolas,monospace;font-size:.82rem;line-height:1.7;background:#fff;border:1px solid #d5cec0;border-radius:6px;padding:.6rem;max-height:220px;overflow:auto;word-break:break-all;user-select:text}' +
  '.pr-viewer-msg{position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);color:#8a7f72;font-size:.84rem;text-align:center;padding:1rem;max-width:80%}' +
  '.pr-vtable{display:grid;grid-template-columns:repeat(auto-fit,minmax(110px,1fr));gap:1px;background:#e7e0d4;border:1px solid #e7e0d4;border-radius:6px;overflow:hidden}' +
  '.pr-vcell{background:#fff;padding:.5rem .55rem}' +
  '.pr-vlabel{font-size:.58rem;letter-spacing:.08em;text-transform:uppercase;color:#8a7f72}' +
  '.pr-vval{font-family:"SF Mono",Monaco,Consolas,monospace;font-size:.86rem;color:#4a3f35;margin-top:.15rem}' +
  // inline page sections
  '.pr-sect{background:#fdfcfa;border:1px solid #d5cec0;border-radius:8px;padding:.8rem .9rem;margin-top:.8rem}' +
  '.pr-sect-h{display:flex;align-items:center;gap:.5rem;font-size:.66rem;letter-spacing:.11em;text-transform:uppercase;color:#8a7f72;margin-bottom:.6rem}' +
  '.pr-two{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:1.2rem;align-items:start}' +
  '.pr-prompt{display:flex;align-items:center;gap:1rem;flex-wrap:wrap;justify-content:space-between;background:#f3f6f2;border:1px solid #cfe0cd;border-radius:8px;padding:.7rem .9rem;margin:.2rem 0 .6rem}' +
  '.pr-file.cur{background:#f3f6f2;border-radius:4px;padding-left:.4rem}' +
  '.pr-log{width:100%;font-size:.8rem}' +
  // tool windows (float or dock), modelled on the Cloning page's
  '#prw-tabs{position:fixed;z-index:6800;display:flex;gap:3px;left:50%;transform:translateX(-50%);bottom:0;align-items:flex-end}' +
  '.prw-tab{writing-mode:horizontal-tb;padding:.42rem .9rem;font:600 .68rem var(--sans,sans-serif);letter-spacing:.07em;text-transform:uppercase;color:#fff;background:var(--c);border:none;border-radius:7px 7px 0 0;cursor:pointer;opacity:.82;box-shadow:0 -1px 4px rgba(60,52,42,.16);transition:opacity .12s,transform .12s}' +
  '.prw-tab:hover{opacity:1}.prw-tab.on{opacity:1;transform:translateY(-3px);box-shadow:0 -3px 8px rgba(60,52,42,.28)}' +
  '.prw-tab.bg{opacity:.55;border-left:3px solid rgba(255,255,255,.7)}' +
  '.prw-tab span{display:block}.prw-layout{opacity:.7}' +
  '.prw{position:fixed;z-index:430;display:flex;flex-direction:column;background:#fffdf9;border:1px solid var(--c);border-top:3px solid var(--c);border-radius:6px;box-shadow:0 8px 30px rgba(60,52,42,.28);min-width:300px;min-height:160px;box-sizing:border-box}' +
  '.prw-h{display:flex;justify-content:space-between;align-items:center;gap:.4rem;padding:6px 6px 6px 12px;background:color-mix(in srgb,var(--c) 14%,#fff);cursor:move;user-select:none;flex:0 0 auto;border-bottom:1px solid color-mix(in srgb,var(--c) 35%,#fff)}' +
  '.prw-t{font:700 .82rem var(--sans,sans-serif);color:var(--c)}' +
  '.prw-md{margin-left:auto;border:none;background:none;cursor:pointer;font-size:1rem;line-height:1;color:#8a7f72;padding:2px 7px;border-radius:4px}.prw-md:hover{background:rgba(60,52,42,.07);color:#4a4139}' +
  '.prw-x{border:none;background:none;font-size:1.3rem;line-height:1;color:#8a7f72;cursor:pointer;padding:0 6px}.prw-x:hover{color:#c0392b}' +
  '.prw-b{flex:1;overflow:auto;padding:.8rem 1rem;min-height:0}' +
  '.prw-r{position:absolute;right:0;bottom:0;width:18px;height:18px;cursor:nwse-resize;background:linear-gradient(135deg,transparent 52%,var(--c) 52%,var(--c) 60%,transparent 60%,transparent 74%,var(--c) 74%,var(--c) 82%,transparent 82%)}' +
  '.prw-dh{display:none}' +
  // Docked: full width above the tab bar, right edge clear of the page rail.
  '.prw.prw-dock{left:0!important;right:34px!important;top:auto!important;bottom:34px!important;width:auto!important;border-radius:8px 8px 0 0;z-index:431}' +
  // Side mode: against the right edge like the DNA panel, full height.
  '.prw.prw-side{right:34px!important;left:auto!important;top:49px!important;bottom:34px!important;width:min(460px,46vw)!important;height:auto!important;border-radius:8px 0 0 8px;z-index:431}' +
  '.prw.prw-side .prw-h{cursor:default}.prw.prw-side .prw-r{display:none}.prw.prw-side .prw-dh{display:none}' +
  'html.pr-side-open .main{margin-right:min(460px,46vw)}' +
  '.prw.prw-dock .prw-h{cursor:default}.prw.prw-dock .prw-r{display:none}' +
  '.prw.prw-dock .prw-dh{display:block;position:absolute;left:0;right:0;top:-8px;height:14px;cursor:ns-resize;z-index:4}' +
  '.prw.prw-dock .prw-dh::after{content:"";position:absolute;left:50%;top:5px;width:60px;height:4px;margin-left:-30px;border-radius:2px;background:var(--c);opacity:.6}' +
  'html.pr-dock-open #content{padding-bottom:calc(var(--pr-dock-h,0px) + 20px)}' +
  '.pr-dock-cols{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:1.2rem;align-items:start}' +
  '.pr-dcol{min-width:0}' +
  '.pr-placeholder{display:flex;flex-direction:column;align-items:center;justify-content:center;height:100%;color:#8a7f72;text-align:center;padding:2rem}' +
  '.pr-ph-title{font-size:1rem;letter-spacing:.1em;text-transform:uppercase;margin-bottom:.3rem}' +
  '.pr-bars{display:flex;flex-direction:column;gap:.3rem}' +
  '.pr-bar-row{display:flex;align-items:center;gap:.5rem;font-size:.75rem;color:#6b6054}' +
  '.pr-bar-l{width:6.5rem;flex:none}' +
  '.pr-bar{flex:1;height:9px;background:#f0ebe3;border-radius:5px;overflow:hidden}' +
  '.pr-bar i{display:block;height:100%;border-radius:5px}' +
  '.pr-bar-v{width:3rem;text-align:right;font-family:"SF Mono",Monaco,Consolas,monospace;font-size:.7rem}' +
  '.pr-jobline{font-size:.78rem;color:#6b6054;padding:.2rem 0;border-bottom:1px dotted #e7e0d4}' +
  // scan
  '.pr-scanbox{background:#fdfcfa;border:1px solid #d5cec0;border-radius:8px;padding:.9rem;margin-bottom:.9rem}' +
  '.pr-scanbar{display:flex;align-items:flex-end;gap:.5rem;flex-wrap:wrap;margin-bottom:.4rem}' +
  '.pr-adv{margin-bottom:.9rem;font-size:.8rem}.pr-adv summary,.pr-more summary{cursor:pointer;color:#8a7f72;font-size:.72rem;letter-spacing:.06em;text-transform:uppercase;padding:.2rem 0}' +
  '.pr-adv[open]{background:#fdfcfa;border:1px solid #d5cec0;border-radius:8px;padding:.5rem .9rem}' +
  '.pr-more{margin-top:.5rem;border-top:1px dotted #e0d8cb}' +
  '.pr-known-inline{display:inline-flex;align-items:center;gap:.3rem;font-size:.78rem;color:#3f6b45}.pr-known-inline i{width:8px;height:8px;border-radius:50%}' +
  '.pr-var-n{font-weight:600;color:#4a3f35;min-width:7rem}' +
  '.pr-vartable td{vertical-align:middle}.pr-wt td{background:#f6faf5;border-bottom:2px solid #cfe0cd}' +
  '.pr-var-ind{color:#b3a695;margin-right:.2rem}' +
  '.pr-modal.pr-modal-wide{width:min(1500px,98vw);max-height:94vh}' +
  '.pr-treeline{display:flex;align-items:center;gap:.5rem;flex-wrap:wrap;margin-bottom:.6rem;font-size:.84rem}' +
  '.pr-mutrow td{background:#fcf7f4}.pr-near{background:#f6f3fb;border-color:#ddd2e8;color:#4a3f35}.pr-bulk-parent{min-width:11rem;max-width:15rem}' +
  '.pr-tree{margin-top:.6rem}.pr-tn{display:flex;align-items:center;gap:.45rem;padding:.28rem .4rem;border-bottom:1px dotted #e7e0d4;font-size:.84rem}' +
  '.pr-tn.dim{opacity:.55}.pr-tn:hover{background:#faf8f4}.pr-tn-c{width:1.1rem;background:none;border:none;color:#8a7f72;cursor:pointer;padding:0;font-size:.8rem}' +
  '.pr-tn-dot{width:9px;height:9px;border-radius:50%;flex:none}' +
  '.pr-tn-name{background:none;border:none;padding:0;font:600 .86rem inherit;font-family:inherit;color:#2f6f9f;cursor:pointer;text-decoration:underline}' +
  '.pr-tn-mut{font-family:"SF Mono",Monaco,Consolas,monospace;font-size:.7rem;color:#8a5b4a;background:#f6ece7;border-radius:3px;padding:.05rem .35rem}' +
  '.pr-tf{display:flex;align-items:center;gap:.5rem;padding:.18rem .4rem;font-size:.78rem;color:#6b6054}' +
  '.pr-tree mark{background:#fff0a8;padding:0}.pr-treehelp{margin:.2rem 0 .3rem}' +
  '.pr-rel-mutant{background:#f6ece7;color:#8a5b4a;border-color:#e6d2c7}.pr-rel-homolog{background:#eef0fa;color:#4a4f8a;border-color:#d6daf0}' +
  '.pr-rel-derivative{background:#f3eef7;color:#64497e;border-color:#ddd2e8}' +
  '.pr-bulk{max-height:72vh;overflow:auto;border:1px solid #e7e0d4;border-radius:6px;background:#fff}' +
  '.pr-bulk-t{width:100%;border-collapse:collapse;font-size:.78rem}' +
  '.pr-bulk-t th{position:sticky;top:0;background:#f6f3ee;text-align:left;font-size:.6rem;letter-spacing:.09em;text-transform:uppercase;color:#8a7f72;padding:.3rem .5rem;border-bottom:1px solid #e7e0d4}' +
  '.pr-bulk-t td{padding:.3rem .55rem;border-bottom:1px solid #f0ebe3;vertical-align:top;font-size:.82rem}' +
  '.pr-bulk-t td:nth-child(2){white-space:nowrap}' +
  '.pr-bulk-gb{min-width:22rem;max-width:34rem;color:#3f6b45;line-height:1.35}.pr-bulk-gb div{padding:.05rem 0}' +
  '.pr-bulk-dup td{background:#fbf8f1}.pr-bulk-dupnote{font-size:.72rem;color:#8a6a4f;margin-top:.2rem}' +
  '.pr-bulk-junk td{opacity:.5}.pr-bulk-t tr:hover td{background:#faf8f4}.pr-bulk-use{color:#6b6054;min-width:16rem;max-width:26rem;line-height:1.35}' +
  '.pr-bulk-name{width:100%;min-width:20rem;padding:.3rem .45rem;font-size:.86rem}.pr-bulk-name.bad{border-color:#c0392b;background:#fdf1ef}' +
  '.pr-auto{margin:0;padding:.25rem .6rem;border:1px solid #cfe0cd;background:#f3f8f2;border-radius:14px;color:#3f6b45}.pr-autorep div{padding:.1rem 0}' +
  '.pr-linkbtn{background:none;border:none;padding:0;color:#2f6f9f;cursor:pointer;font-family:inherit;font-size:inherit;text-decoration:underline}.pr-linkbtn:hover{color:#1d4d70}' +
  '.pr-modal-bg{position:fixed;inset:0;background:rgba(40,34,28,.45);z-index:9000;display:flex;align-items:center;justify-content:center}' +
  '.pr-modal{background:#fffdf9;border:1px solid #d5cec0;border-radius:10px;box-shadow:0 18px 60px rgba(0,0,0,.35);width:min(560px,94vw);max-height:90vh;overflow:auto;padding:1rem 1.1rem}' +
  '.pr-modal-h{font-size:1rem;color:#4a3f35;margin-bottom:.7rem}' +
  '.pr-modal-f{display:flex;justify-content:flex-end;gap:.5rem;margin-top:.9rem}' +
  '.pr-dlg-wide{width:100%;box-sizing:border-box}.pr-dlg-wide.bad{border-color:#c0392b;background:#fdf1ef}' +
  '.pr-dlg-opts{display:flex;flex-direction:column;gap:.25rem;max-height:11rem;overflow:auto}' +
  '.pr-dlg-opt{display:flex;justify-content:space-between;gap:.8rem;align-items:baseline;text-align:left;background:#fff;border:1px solid #e7e0d4;border-radius:5px;padding:.3rem .55rem;cursor:pointer;font-family:inherit;font-size:.84rem;color:#4a3f35}' +
  '.pr-dlg-opt:hover{background:#f0f5ee;border-color:#b9d1bb}.pr-dlg-opt em{font-style:normal;font-size:.68rem;color:#8a7f72;white-space:nowrap}' +
  '.pr-dlg-recs{border:1px solid #e7e0d4;border-radius:6px;background:#fff;max-height:9rem;overflow:auto}' +
  '.pr-dlg-recs div{display:flex;justify-content:space-between;gap:.8rem;padding:.25rem .55rem;border-bottom:1px dotted #eee7dc;font-size:.8rem}.pr-dlg-recs span{color:#6b6054}' +
  '.pr-scan-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:1.2rem;align-items:start}' +
  '.pr-scan-row{display:flex;gap:.35rem;align-items:center;flex-wrap:wrap}' +
  '.pr-scan-summary{display:flex;gap:.5rem;flex-wrap:wrap;align-items:center;margin:0 0 .8rem;font-size:.8rem;color:#6b6054}' +
  '.pr-sum-n{font-family:"SF Mono",Monaco,Consolas,monospace;font-size:1.05rem;color:#4a3f35;font-weight:600}' +
  '.pr-sum-l{font-size:.62rem;letter-spacing:.08em;text-transform:uppercase;color:#8a7f72;margin-right:.6rem}' +
  '.pr-cds-list{display:flex;flex-direction:column;gap:.7rem;margin-bottom:1.2rem}' +
  '.pr-done{margin:.4rem 0 1.4rem;border:1px solid #d5cec0;border-radius:8px;background:#faf8f4}' +
  '.pr-done-h{display:flex;align-items:center;gap:.4rem;width:100%;text-align:left;background:none;border:none;padding:.55rem .8rem;cursor:pointer;font-family:inherit;font-size:.86rem;color:#4a3f35}' +
  '.pr-done-h:hover{background:#f0ebe3}.pr-done-c{color:#8a7f72;width:1rem}' +
  '.pr-done-b{border-top:1px solid #e7e0d4;padding:.3rem .5rem}' +
  '.pr-done-r{display:flex;align-items:center;gap:.5rem;padding:.3rem .4rem;border-bottom:1px dotted #e7e0d4;font-size:.82rem}' +
  '.pr-done-r i{width:9px;height:9px;border-radius:50%;flex:none}' +
  '.pr-done-card{padding:.3rem 0 .6rem}' +
  '.pr-cds{background:#fdfcfa;border:1px solid #d5cec0;border-left:4px solid #8a7f72;border-radius:8px;padding:.75rem .85rem}' +
  '.pr-cds.open{border-left-color:#5b7a5e}' +
  '.pr-cds-head{display:flex;justify-content:space-between;gap:.8rem;align-items:flex-start;flex-wrap:wrap}' +
  '.pr-cds-name{font-weight:600;color:#4a3f35;font-size:.95rem;display:flex;align-items:center;gap:.4rem;flex-wrap:wrap}' +
  '.pr-cds-nums{display:flex;gap:.25rem;flex-wrap:wrap}' +
  '.pr-matches{display:flex;flex-direction:column;gap:.25rem;margin:.55rem 0 .1rem}' +
  '.pr-match{display:flex;align-items:center;gap:.45rem;flex-wrap:wrap;padding:.28rem .4rem;background:#fff;border:1px solid #e7e0d4;border-radius:4px;font-size:.78rem}' +
  '.pr-match-name{flex:1;min-width:8rem;color:#4a3f35}' +
  '.pr-rel{font-size:.65rem;padding:.14rem .45rem;border-radius:3px;background:#f0ebe3;color:#5a5047;border:1px solid #e0d8cb;white-space:nowrap}' +
  '.pr-rel.ok{background:#e9f0e8;color:#3f6b45;border-color:#cfe0cd}' +
  '.pr-rel.opt{background:#e4f1ee;color:#2c6b60;border-color:#c6e2dc}' +
  '.pr-rel.ala{background:#e8eef5;color:#41607f;border-color:#ccdae8}' +
  '.pr-rel.mut{background:#f6ece7;color:#8a5b4a;border-color:#e6d2c7}' +
  '.pr-rel.cut{background:#f3eef7;color:#64497e;border-color:#ddd2e8}' +
  '.pr-subs{font-family:"SF Mono",Monaco,Consolas,monospace;font-size:.7rem;color:#8a5b4a}' +
  '.pr-cds-actions{display:flex;gap:.35rem;margin-top:.55rem;flex-wrap:wrap}' +
  '.pr-btn.primaryish{background:#eaf2f8;border-color:#2f7fb8;color:#2f7fb8;font-weight:600}' +
  '.pr-arch{display:flex;align-items:center;gap:.2rem;flex-wrap:wrap;margin:.5rem 0 .2rem;padding:.35rem .45rem;background:#fff;border:1px solid #e7e0d4;border-radius:5px}' +
  '.pr-arch-p{font-size:.68rem;padding:.14rem .45rem;border-radius:3px;border:1px solid}' +
  '.pr-arch-p.tag{background:#eef0fa;color:#4a4f8a;border-color:#d6daf0}' +
  '.pr-arch-p.carrier{background:#f3eef7;color:#64497e;border-color:#ddd2e8}' +
  '.pr-arch-p.protease{background:#f6ece7;color:#8a5b4a;border-color:#e6d2c7}' +
  '.pr-arch-p.linker{background:#f0ebe3;color:#8a7f72;border-color:#e0d8cb}' +
  '.pr-arch-p.poi{background:#e9f0e8;color:#3f6b45;border-color:#cfe0cd;font-weight:600}' +
  '.pr-arch-p.segment{background:#fff;color:#6b6054;border-color:#e0d8cb}' +
  '.pr-arch-p.scar{background:#f6ece7;color:#8a5b4a;border-color:#e6d2c7}' +
  '.pr-arch-j{color:#b3a695;font-size:.7rem}' +
  '.pr-segs{margin:.55rem 0 .1rem;border:1px solid #e7e0d4;border-radius:6px;background:#fff;padding:.45rem .55rem}' +
  '.pr-seg{display:flex;align-items:center;gap:.35rem;flex-wrap:wrap;padding:.22rem 0;border-bottom:1px dotted #e7e0d4;font-size:.78rem}' +
  '.pr-seg:last-of-type{border-bottom:none}' +
  '.pr-modlist{display:flex;gap:.3rem;flex-wrap:wrap}' +
  '.pr-mod{display:inline-flex;align-items:center;gap:.3rem;font-size:.72rem;padding:.16rem .5rem;border-radius:4px;border:1px solid}' +
  '.pr-mod.tag{background:#eef0fa;color:#4a4f8a;border-color:#d6daf0}' +
  '.pr-mod.carrier{background:#f3eef7;color:#64497e;border-color:#ddd2e8}' +
  '.pr-mod.protease{background:#f6ece7;color:#8a5b4a;border-color:#e6d2c7}' +
  '.pr-mod.linker{background:#f0ebe3;color:#8a7f72;border-color:#e0d8cb}' +
  '.pr-mod-n{font-family:"SF Mono",Monaco,Consolas,monospace;font-size:.62rem;opacity:.75}' +
  '.pr-mod-f{opacity:.8}' +
  '.pr-mod-x{border:none;background:none;cursor:pointer;color:inherit;opacity:.5;padding:0 0 0 .1rem;font-size:.8rem}' +
  '.pr-mod-x:hover{opacity:1;color:#c0392b}' +
  '.pr-llm{background:#f6f3fb;border:1px solid #ddd2e8;border-radius:6px;padding:.5rem .6rem;margin:.5rem 0;font-size:.82rem;color:#4a3f35}' +
  '.pr-llm-tag{display:inline-block;font-size:.6rem;letter-spacing:.1em;text-transform:uppercase;background:#64497e;color:#fff;border-radius:3px;padding:.1rem .35rem;margin-right:.4rem}' +
  '.pr-llm-use{margin-top:.2rem;color:#5a5047}' +
  '.pr-hist{margin-top:.6rem;border-top:1px solid #e7e0d4;padding-top:.5rem}' +
  '.pr-hist-r{display:flex;align-items:center;gap:.5rem;flex-wrap:wrap;padding:.28rem .35rem;border-bottom:1px dotted #e7e0d4;font-size:.78rem}' +
  '.pr-hist-s{color:#4a3f35}' +
  '.pr-known{display:flex;align-items:center;gap:.5rem;background:#eef4ee;border:1px solid #cfe0cd;border-radius:6px;padding:.4rem .55rem;margin:.5rem 0;font-size:.82rem;color:#3f6b45}' +
  '.pr-known i{width:9px;height:9px;border-radius:50%;flex:none}' +
  '.pr-vars{margin:.45rem 0;border:1px solid #e7e0d4;border-radius:6px;background:#fff;padding:.4rem .5rem}' +
  '.pr-vars-h{font-size:.6rem;letter-spacing:.09em;text-transform:uppercase;color:#8a7f72}' +
  '.pr-var{display:flex;align-items:center;gap:.5rem;padding:.2rem 0;font-size:.78rem}' +
  '.pr-var-a{color:#4a3f35}' +
  '.pr-seqviz{margin-top:.7rem;border:1px solid #e7e0d4;border-radius:6px;background:#fff;padding:.4rem;overflow:auto}' +
  // shared
  '.pr-btn{background:#faf8f4;border:1px solid #d5cec0;border-radius:4px;padding:.28rem .6rem;font-size:.76rem;color:#5a5047;cursor:pointer;font-family:inherit}' +
  '.pr-btn:hover:not(:disabled){background:#f0ebe3;border-color:#c4bba9}' +
  '.pr-btn:disabled{opacity:.5;cursor:default}' +
  '.pr-big{display:block;width:100%;background:#5b7a5e;color:#fff;border:none;border-radius:5px;padding:.5rem;font-size:.85rem;cursor:pointer;margin-bottom:.3rem;font-family:inherit}' +
  '.pr-big:hover{background:#4e6a51}.pr-big.warn{background:#8a6a4f}.pr-big.warn:hover{background:#775b43}' +
  '.pr-link{font-size:.75rem;color:#5b7a5e;text-decoration:none;margin-right:.45rem}' +
  '.pr-link:hover{text-decoration:underline}' +
  '.pr-sec{font-size:.64rem;letter-spacing:.11em;text-transform:uppercase;color:#8a7f72;margin:.6rem 0 .35rem}' +
  '.pr-sec:first-child{margin-top:0}' +
  '.pr-panel-note{font-size:.72rem;color:#8a7f72;line-height:1.45;margin:.3rem 0 .5rem}' +
  '.pr-row{display:flex;gap:.35rem;flex-wrap:wrap;align-items:center}' +
  '.pr-mini{font-size:.63rem;letter-spacing:.07em;text-transform:uppercase;color:#8a7f72;display:flex;flex-direction:column;gap:.15rem}' +
  '.pr-check{display:flex;align-items:center;gap:.35rem;font-size:.77rem;color:#6b6054;margin:.2rem 0}' +
  '.pr-warn{background:#f6ece7;border:1px solid #e6d2c7;color:#8a5b4a;border-radius:4px;padding:.4rem .5rem;font-size:.76rem;margin:.4rem 0;line-height:1.4}' +
  '.pr-seq{width:100%;font-family:"SF Mono",Monaco,Consolas,monospace;font-size:.67rem;background:#f0ebe3;border:1px solid #d5cec0;border-radius:4px;padding:.4rem;color:#4a3f35;resize:vertical;word-break:break-all}' +
  '.pr-file{display:flex;justify-content:space-between;align-items:center;gap:.5rem;padding:.35rem 0;border-bottom:1px solid #e7e0d4;font-size:.79rem}' +
  '.pr-hits{display:flex;flex-direction:column;gap:.3rem;margin-top:.4rem}' +
  '.pr-hit{display:flex;justify-content:space-between;align-items:center;gap:.5rem;padding:.35rem .45rem;background:#fff;border:1px solid #e7e0d4;border-radius:4px;font-size:.78rem}' +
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
  '.pr-jobs{padding:1rem}.pr-table-wrap{overflow-x:auto}' +
  '.pr-job-detail{display:none}.pr-job-detail.open{display:table-row}' +
  '.pr-files{display:flex;flex-direction:column;gap:.15rem;padding:.4rem 0}' +
  // narrow screens override the chosen column count
  '@media(max-width:1200px){.pr-grid{grid-template-columns:repeat(min(var(--pr-cols,4),4),minmax(0,1fr))}}' +
  '@media(max-width:900px){.pr-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.prw.prw-dock{right:0!important}}' +
  '@media(max-width:600px){.pr-grid{grid-template-columns:1fr}}' +
  '</style>';
}

registerView('protein', renderProtein, {wide:true});

/* Alt+B opens the Boltz window, matching the DNA panel's Alt+P. Only on
   this page, and never while typing in a field. */
document.addEventListener('keydown', function(e) {
  if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  if (String(e.key || '').toLowerCase() !== 'b') return;
  var t = e.target;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
  if (!document.getElementById('pr-root')) return;
  e.preventDefault();
  _prw.open.boltz = !_prw.open.boltz;
  if (_prw.open.boltz) _prw.front = 'boltz';
  _prRenderDock();
});
