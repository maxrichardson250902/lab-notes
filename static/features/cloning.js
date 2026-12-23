// Cloning feature — sequence viewer + OpenCloning bridge + primer design suite

/* ── state ─────────────────────────────────────────────────── */
var _cl = {
  sequences: [],
  selected: null,
  parsed: null,
  loading: false,
  tab: 'viewer',
  seqvizReady: false,
  ocUrl: '',
  viewerInstance: null,
  hiddenTypes: {},       // feature types hidden on the map (view-only)
  cds: { sig: '', loading: false, byIndex: {}, open: {} },   // CDS sanity-check results
  showCircular: true,
  showLinear: true,
  showTranslation: false,
  filter: '',
  ocFilter: '',
  sidebarOpen: false,
  ocSidebarOpen: true,
  featuresOpen: false,
  editFeature: null,   // index into parsed.annotations, or 'new' for adding
  featuresDirty: false, // true when annotations have unsaved edits
  // Sequence search
  search: { open: false, query: '', results: null, activeIdx: 0 },
  lastSelection: { start: 0, end: 0 }, // last SeqViz drag selection
  // Primer design
  pd: {
    expanded: false,
    mode: 'custom',  // 'custom' | 'pcr' | 'seq' | 'kld'
    saving: false,
    criteriaOpen: false,
    criteria: {
        dimerDgMax: -6,    // early exit when both primers above this
        dimerDgWarn: -6,   // amber threshold
        dimerDgFail: -9,   // red threshold
        tmDeviation: 3,    // max °C from target before warning
        gcMin: 40,         // %
        gcMax: 60,         // %
        penalizeHairpin: true,
        gcClampWeight: 6,  // penalty for no 3' G/C (0 = off)
        junctionGcWeight: 5 // KLD: penalty for AT-rich ligation junction
    },
    // Custom primer
    custom: { start: '', end: '', direction: 'forward', tail: '', tailOrientation: 'product', result: null, designing: false },
    // PCR primers
    pcr: { targetStart: '', targetEnd: '', tmTarget: 62, result: null, designing: false },
    // Sequencing primers
    seq: { regionStart: '', regionEnd: '', readLen: 900, tmTarget: 62, result: null, designing: false },
    // KLD
    kld: { 
        startPos: '', 
        endPos: '', 
        insertSeq: '', 
        tmTarget: 62, 
        maxLen: 60,
        mgConc: 1.5,
        optimize: false,
        exhaustive: false,
        lockedPrimer: null,
        result: null, 
        designing: false,
        selectedFwdIdx: 0,
        selectedRevIdx: 0
    },
  },
  // Sequence analysis
  sa: {
    expanded: false,
    mode: 'orfs',  // 'orfs' | 'restriction' | 'tools'
    // ORFs
    orfs: { minLen: 100, result: null, loading: false, showOnMap: true, expandedOrf: null, hiddenOrfs: {} },
    // Restriction enzymes
    re: { enzymes: '', result: null, loading: false, showOnMap: true, filterCuts: 'all', view: 'enzyme', selected: null, siteFilter: '' },
    // Seq tools
    tools: { input: '', result: null, lastOp: '' },
    // Digest simulator
    digest: { enzymes: '', result: null, loading: false },
    // BLAST
    blast: { seq: '', program: 'blastn', database: 'nt', maxHits: 10, result: null, loading: false, expandedHit: null },
    // Known features scan
    scan: { result: null, loading: false, showOnMap: true, filterCat: 'all' },
    auto: { result: null, loading: false, showOnMap: true, minIdentity: 0.9, includeShort: false, useBundled: true, useMine: true, selected: {}, error: null },

  },
  // In Silico PCR
  ipcr: { expanded: false, primer1: '', primer2: '', name1: 'Primer 1', name2: 'Primer 2', result: null, loading: false, maxMm: 2 },
  // Assembly designer
  ad: {
    expanded: false,
    mode: 'gibson',  // 'gibson' | 'goldengate' | 'digestligate'
    gibsonSub: 'design', // 'design' | 'run'
    ggSub: 'design',     // 'design' | 'run'
    gibson: { fragments: [], vector: null, overlapLen: 25, tmTarget: 62, result: null, designing: false,
      bins: [], useBins: false, comboResult: null, orderSheet: null },
    goldengate: { enzyme: 'BsaI', bins: [], vector: null, result: null, designing: false },
    digestligate: { enzyme1: '', enzyme2: '', vectorSeq: '', vectorName: '', insertSeq: '', insertName: '', result: null, designing: false },
    runGibson: { fragments: [], circular: true, minOverlap: 15, result: null, running: false },
    runGG: { fragments: [], vector: null, enzyme: 'BsaI', result: null, running: false },
    _libPicker: null,   // null or { target: 'gibson'|'goldengate'|'dl-vector'|'dl-insert', filter: '' }
    _libLoading: false,
    showPrimersOnMap: false,
  },
};

/* ── Multi-tab state ──────────────────────────────────────────────────────
   _clTabs is an array of "slot" objects, each holding the subset of _cl that
   belongs to a single open sequence. _clActiveTab is the index of the
   currently-displayed tab.

   Why a side-array rather than putting _cl.tabs inside _cl: leaves the bulk of
   cloning.js (which reads _cl.foo) untouched. The tab manager copies fields
   in and out of _cl on tab switch. Treat _cl as a "render slot" — it always
   reflects the active tab.

   _clTabFields lists exactly which _cl keys are per-tab. Anything not listed
   stays shared (e.g. `sequences` library, OC integration state). When adding
   new per-tab state, add the key here. */
var _clTabs = [];           // [{ id, type, name, savedSlot }]
var _clActiveTab = -1;      // -1 = no tabs open yet
var _clTabFields = [
  'selected', 'parsed', 'tab', 'editFeature', 'featuresDirty',
  'showCircular', 'showLinear', 'showTranslation',
  'search', 'lastSelection',
  'pd', 'sa', 'ipcr', 'ad',
];
var _CL_TABS_STORAGE_KEY = 'lab_cloning_tabs';

/* ── script loader ─────────────────────────────────────────── */
var _altExpanded = {};  // track which primer alt sections are expanded
window._altExpanded = _altExpanded;
window._adPrimerSel = window._adPrimerSel || {};

var _scriptsLoaded = false;
var _scriptsLoading = false;

function _loadScript(src) {
  return new Promise(function(resolve, reject) {
    var existing = document.querySelector('script[src="' + src + '"]');
    if (existing) { resolve(); return; }
    var s = document.createElement('script');
    s.src = src;
    s.onload = resolve;
    s.onerror = function() { reject(new Error('Failed to load: ' + src)); };
    document.head.appendChild(s);
  });
}

function _loadSeqVizDeps() {
  if (_scriptsLoaded) return Promise.resolve();
  if (_scriptsLoading) {
    return new Promise(function(resolve) {
      var iv = setInterval(function() { if (_scriptsLoaded) { clearInterval(iv); resolve(); } }, 100);
    });
  }
  _scriptsLoading = true;
  return _loadScript('https://unpkg.com/react@18/umd/react.production.min.js')
    .then(function() { return _loadScript('https://unpkg.com/react-dom@18/umd/react-dom.production.min.js'); })
    .then(function() { return _loadScript('https://unpkg.com/seqviz'); })
    .then(function() { _scriptsLoaded = true; _cl.seqvizReady = true; })
    .catch(function(err) {
      console.error('SeqViz loading failed:', err);
      toast('Could not load SeqViz viewer \u2014 check internet connection', true);
    });
}

/* ── data loading ──────────────────────────────────────────── */
function _clLoadSequences() {
  return api('GET', '/api/cloning/sequences').then(function(d) { _cl.sequences = d.items || []; });
}

function _clLoadConfig() {
  return api('GET', '/api/cloning/config').then(function(d) { _cl.ocUrl = d.opencloning_url || ''; _cl.config = d; });
}

function _clSelectSequence(type, id, skipHistory) {
  /* This used to load directly into the single _cl slot. Now it routes through
     _clTabOpen, which either focuses the existing tab for this sequence or
     opens a new one. The behaviour for users hasn't changed when they have at
     most one tab open. */
  _cl.sidebarOpen = false;
  if (!skipHistory) {
    history.pushState({ cl: 'seq', type: type, id: id }, '', '#' + type + '/' + id);
  }
  _clTabOpen(type, id).then(function() {
    /* After tab is open, render SeqViz for the active tab. _clRender already
       ran inside _clTabOpen, but SeqViz mount happens async. */
    setTimeout(function() { _clRenderSeqViz(); }, 50);
  });
}

/* ── SeqViz renderer ───────────────────────────────────────── */
/* The feature annotations drawn on the map: skips hidden types (view-only), draws each part of a
   joined feature (e.g. a gene across the origin), and carries `type` so "Show translation" can
   find the annotated CDSs (it looked for a.type but the old mapping never passed it on). */
function _clBaseAnnotations() {
  var out = [];
  (_cl.parsed.annotations || []).forEach(function(a) {
    var t = a.type || 'misc_feature';
    if (_cl.hiddenTypes && _cl.hiddenTypes[t]) return;
    var dir = a.direction || 1, col = a.color || '#95A5A6';
    if (a.parts && a.parts.length > 1) {
      a.parts.forEach(function(pt) { out.push({ name: a.name, start: pt[0], end: pt[1], direction: dir, color: col }); });
    } else {
      out.push({ name: a.name, type: t, start: a.start, end: a.end, direction: dir, color: col });
    }
  });
  return out;
}

function _clRenderSeqViz() {
  if (!_cl.parsed || !_cl.seqvizReady) return;
  if (typeof window.seqviz === 'undefined') return;

  var el = document.getElementById('cl-seqviz-mount');
  if (!el) return;
  if (typeof _clReTipHide === 'function') _clReTipHide();
  el.innerHTML = '';

  var annotations = _clBaseAnnotations();

  var seqLen = (_cl.parsed.seq || '').length;
  var pd = _cl.pd;

  // Add markers based on current primer design mode
  if (pd.mode === 'kld') {
    var kldStart = parseInt(pd.kld.startPos, 10);
    var kldEnd = parseInt(pd.kld.endPos, 10);
    if (isNaN(kldEnd)) kldEnd = kldStart;
    if (!isNaN(kldStart) && kldStart >= 0 && kldStart <= seqLen) {
      if (kldEnd > kldStart) {
        // Range deletion/replacement — highlight the region being removed
        annotations.push({ name: '\u2702 Delete region', start: kldStart, end: Math.min(kldEnd, seqLen), direction: 1, color: '#e74c3c' });
      } else {
        // Pure insertion point
        annotations.push({ name: '\u2702 Insert here', start: Math.max(0, kldStart - 1), end: Math.min(seqLen, kldStart + 1), direction: 1, color: '#e74c3c' });
      }
    }
    if (pd.kld.result) {
      var r = pd.kld.result;
      var rStart = parseInt(r.start_used, 10);
      var rEnd = parseInt(r.end_used, 10);
      // Use selected primer annealing length for map markers
      var selF = _pdKldGetSelected('fwd');
      var selR = _pdKldGetSelected('rev');
      var fwdAnnLen = selF ? selF.annealing.length : r.forward.annealing.length;
      var revAnnLen = selR ? selR.annealing.length : r.reverse.annealing.length;
      if (!isNaN(rEnd)) {
        var fAnnEnd = (rEnd + fwdAnnLen) % seqLen;
        annotations.push({ name: 'Fwd anneal', start: rEnd, end: fAnnEnd > rEnd ? fAnnEnd : fAnnEnd || seqLen, direction: 1, color: '#2980b9' });
      }
      if (!isNaN(rStart)) {
        var rAnnStart = ((rStart - revAnnLen) % seqLen + seqLen) % seqLen;
        annotations.push({ name: 'Rev anneal', start: rAnnStart, end: rStart, direction: -1, color: '#8e44ad' });
      }
    }
  } else if (pd.mode === 'custom' && pd.custom.result) {
    var cr = pd.custom.result;
    annotations.push({ name: 'Primer', start: cr.start, end: cr.end, direction: cr.direction === 'forward' ? 1 : -1, color: '#2980b9' });
  } else if (pd.mode === 'pcr' && pd.pcr.result) {
    var pr = pd.pcr.result;
    annotations.push({ name: 'Fwd primer', start: pr.forward.position, end: pr.forward.position + pr.forward.length, direction: 1, color: '#2980b9' });
    var revEnd = pr.reverse.position;
    var revStart = revEnd - pr.reverse.length;
    if (revStart < 0) revStart += seqLen;
    annotations.push({ name: 'Rev primer', start: revStart, end: revEnd, direction: -1, color: '#8e44ad' });
    annotations.push({ name: 'Amplicon', start: pr.forward.position, end: pr.reverse.position, direction: 1, color: 'rgba(46,204,113,0.25)' });
  } else if (pd.mode === 'seq' && pd.seq.result) {
    pd.seq.result.primers.forEach(function(p, i) {
      annotations.push({ name: 'Seq#' + (i + 1), start: p.position, end: Math.min(p.position + p.length, seqLen), direction: 1, color: '#e67e22' });
    });
  } else {
    // Native SeqViz drag highlight shows the selection — no need for annotation workaround
  }

  // ── Assembly primer annotations (show all primers whose annealing binds the loaded template)
  if (_cl.ad.showPrimersOnMap && _cl.parsed && _cl.parsed.seq) {
    var adResult = null;
    if (_cl.ad.mode === 'gibson') adResult = _cl.ad.gibson.result;
    else if (_cl.ad.mode === 'goldengate') adResult = _cl.ad.goldengate.result;
    else if (_cl.ad.mode === 'digestligate') adResult = _cl.ad.digestligate.result;
    if (adResult && adResult.junctions) {
      var tplSeq = _cl.parsed.seq.toUpperCase();
      var isCirc = (_cl.parsed.topology || '').toLowerCase() === 'circular';
      // For circular sequences, double the template to catch cross-origin matches
      var searchSeq = isCirc ? tplSeq + tplSeq : tplSeq;

      adResult.junctions.forEach(function(jn, ji) {
        var primersToShow = [];
        if (jn.fwd_primer) primersToShow.push(jn.fwd_primer);
        if (jn.rev_primer) primersToShow.push(jn.rev_primer);

        primersToShow.forEach(function(primer) {
          if (!primer || !primer.annealing) return;
          var ann = primer.annealing.toUpperCase();
          if (ann.length < 12) return;
          var isRev = primer.name && primer.name.indexOf('Rev') >= 0;
          var pColor = isRev ? '#8e44ad' : '#2980b9';
          var offColor = '#c0392b';

          // Forward primer: annealing = template forward strand → search for ann
          // Reverse primer: annealing = complement of template → search for complement(ann)
          var _rcAnn = _clCompSeq(ann).split('').reverse().join(''); var bindSeq = isRev ? _rcAnn : ann;   /* (gibson-region fix) reverse complement */
          var otherSeq = isRev ? ann : _rcAnn;
          var primaryDir = isRev ? -1 : 1;

          var primaryHits = [];
          var offHits = [];
          var seenPos = {};

          // Primary search: find intended binding site(s)
          var si = 0;
          while (true) {
            var fi = searchSeq.indexOf(bindSeq, si);
            if (fi < 0 || fi >= seqLen + bindSeq.length) break;
            var rs = fi % seqLen;
            if (!seenPos['p' + rs]) {
              seenPos['p' + rs] = true;
              var re = rs + bindSeq.length;
              if (re > seqLen) re = seqLen;
              primaryHits.push({ start: rs, end: re, direction: primaryDir });
            }
            si = fi + 1;
          }
          // Off-target search: same sequence on opposite strand
          si = 0;
          while (true) {
            var oi = searchSeq.indexOf(otherSeq, si);
            if (oi < 0 || oi >= seqLen + otherSeq.length) break;
            var rsO = oi % seqLen;
            if (!seenPos['o' + rsO]) {
              seenPos['o' + rsO] = true;
              var reO = rsO + otherSeq.length;
              if (reO > seqLen) reO = seqLen;
              offHits.push({ start: rsO, end: reO, direction: -primaryDir });
            }
            si = oi + 1;
          }

          if (primaryHits.length === 0 && offHits.length === 0) return;

          // First primary hit = intended (primer color), extras = off-target (red)
          primaryHits.forEach(function(hit, hi) {
            annotations.push({
              name: (primer.name || 'Primer') + (primaryHits.length > 1 ? ' [' + (hi + 1) + '/' + primaryHits.length + ']' : ''),
              start: hit.start,
              end: hit.end,
              direction: hit.direction,
              color: (hi === 0) ? pColor : offColor,
            });
          });
          offHits.forEach(function(hit) {
            annotations.push({
              name: '\u26a0 off-target: ' + (primer.name || 'Primer'),
              start: hit.start,
              end: hit.end,
              direction: hit.direction,
              color: offColor,
            });
          });
        });
      });
    }
  }

  // ── ORF annotations
  var sa = _cl.sa;
  if (sa.orfs.showOnMap && sa.orfs.result && sa.orfs.result.orfs) {
    var orfColors = ['#e74c3c', '#3498db', '#2ecc71', '#f39c12', '#9b59b6', '#1abc9c'];
    sa.orfs.result.orfs.forEach(function(o, idx) {
      if (sa.orfs.hiddenOrfs[idx]) return; // skip hidden ORFs
      annotations.push({
        name: 'ORF ' + o.length_aa + 'aa (' + (o.direction === 1 ? '+' : '-') + o.frame + ')',
        start: o.start,
        end: o.end,
        direction: o.direction,
        color: orfColors[idx % orfColors.length],
      });
    });
  }

  // ── RE site annotations
  if (sa.re.showOnMap && sa.re.result && sa.re.result.enzymes) {
    // Real recognition sites (not a fake +/-2 window around the cut). Blue = the site selected in the RE tab.
    var _reCuts = {};
    sa.re.result.enzymes.forEach(function(e) { _reCuts[e.name] = e.num_cuts; });
    (sa.re.result.sites || []).forEach(function(st, si) {
      var nc = _reCuts[st.enzyme] || 0;
      // same filters as the RE list, so the map and the list always agree
      if (sa.re.siteFilter && st.enzyme !== sa.re.siteFilter) return;
      if (sa.re.filterCuts === '1' && nc !== 1) return;
      if (sa.re.filterCuts === '2+' && nc < 2) return;
      var col = si === sa.re.selected ? '#2c7be5' : (nc === 1 ? '#e74c3c' : nc === 2 ? '#f39c12' : '#8a7f72');
      var dir = st.strand === '-' ? -1 : 1;
      var nm = st.enzyme + (st.strand === '-' ? ' (\u2190)' : '');
      if (st.end <= seqLen) {
        annotations.push({ name: nm, start: st.start, end: st.end, direction: dir, color: col, id: 're-site-' + si });
      } else {  // site wraps the origin of a circular sequence
        annotations.push({ name: nm, start: st.start, end: seqLen, direction: dir, color: col, id: 're-site-' + si });
        annotations.push({ name: nm, start: 0, end: st.end - seqLen, direction: dir, color: col, id: 're-site-' + si });
      }
    });
  }

  // ── Auto-annotate suggestions currently ticked (preview)
  if (sa.auto.showOnMap && sa.auto.result && sa.auto.result.features) {
    sa.auto.result.features.forEach(function(f, i) {
      if (!sa.auto.selected[i] || f._added) return;
      (f.parts && f.parts.length > 1 ? f.parts : [[f.start, f.end]]).forEach(function(pt) {
        annotations.push({ name: '\u2728 ' + f.name, start: pt[0], end: pt[1], direction: f.direction, color: '#9b59b6' });
      });
    });
  }

  // ── Known features scan annotations
  if (sa.scan.showOnMap && sa.scan.result && sa.scan.result.features) {
    sa.scan.result.features.forEach(function(f) {
      annotations.push({
        name: f.name,
        start: f.start,
        end: f.end,
        direction: f.direction,
        color: f.color,
      });
    });
  }

  // ── Search result annotations
  if (_cl.search.results && _cl.search.results.length > 0) {
    _cl.search.results.forEach(function(hit, idx) {
      var isActive = idx === _cl.search.activeIdx;
      var dirLabel = hit.strand === 'fwd' ? '\u2192' : '\u2190';
      var dirNum = hit.strand === 'fwd' ? 1 : -1;
      annotations.push({
        name: dirLabel + ' Match ' + (idx + 1) + (hit.strand === 'comp' ? ' (complement)' : hit.strand === 'rc' ? ' (RC)' : ''),
        start: hit.start,
        end: hit.end,
        direction: dirNum,
        color: isActive ? '#e74c3c' : '#f39c12',
      });
    });
  }

  try {
    var viewerProps = {
      name: _cl.parsed.name || 'Sequence',
      seq: _cl.parsed.seq,
      annotations: annotations,
      style: { height: '100%', width: '100%' },
      viewer: (function() {
        var isLin = _cl.parsed && (_cl.parsed.topology || '').toLowerCase() === 'linear';
        if (isLin) return 'linear';
        return (_cl.showCircular && _cl.showLinear) ? 'both' :
               _cl.showCircular ? 'circular' : 'linear';
      })(),
      showComplement: true,
      showIndex: true,
      zoom: { linear: 50 },
      onSelection: _clOnSeqVizSelection,
    };

    // Add translations from CDS annotations or ORFs. By default (aaAuto) the CDS are translated without being asked; the Aa button cycles auto -> off -> all
    // (all = the CDS plus the ORF-finder / three-frame fallbacks, which is what Aa used to do).
    var _aaAll = !!_cl.showTranslation, _aaOn = _aaAll || _cl.aaAuto !== false;
    if (_aaOn) {
      var translations = [];
      // From CDS/gene annotations
      (annotations || []).forEach(function(a) {
        var aType = (a.type || '').toLowerCase();
        var aName = (a.name || '').toLowerCase();
        if (aType === 'cds' || aType === 'gene' || aName.indexOf('orf') === 0) {
          var tkey = a.start + ':' + a.end + ':' + (a.direction || 1);   // a gene and its CDS usually share coordinates
          if (!translations.some(function(t0) { return t0._k === tkey; })) translations.push({ start: a.start, end: a.end, direction: a.direction || 1, _k: tkey });
        }
      });
      // AUTOSCAN (aa-autoscan): the ORFs found by scanning the sequence itself, so a plasmid with no CDS annotations still shows its proteins; one that lies in the same frame as an annotated CDS is not drawn twice
      if (_cl.aaScan !== false && typeof window._clAaScan === 'function') {
        try {
          window._clAaScan(_cl.parsed.seq || '', (_cl.parsed.topology || '').toLowerCase() === 'circular').orfs.forEach(function(o) {
            if (translations.some(function(t0) { return window._clAaCovered(t0, o); })) return;
            translations.push({ start: o.start, end: o.end, direction: o.direction, _k: o.start + ':' + o.end + ':' + o.direction });
          });
        } catch (e) { /* the CDS translations stay */ }
      }
      // If no CDS annotations found, show from ORF finder results
      if (_aaAll && translations.length === 0 && _cl.sa.orfs.result && _cl.sa.orfs.result.orfs) {
        _cl.sa.orfs.result.orfs.forEach(function(o, idx) {
          if (!_cl.sa.orfs.hiddenOrfs[idx]) {
            translations.push({ start: o.start, end: o.end, direction: o.direction });
          }
        });
      }
      // If still nothing, show all 3 forward reading frames for the full sequence
      if (_aaAll && translations.length === 0) {
        var slen = (_cl.parsed.seq || '').length;
        translations.push({ start: 0, end: slen, direction: 1 });
        translations.push({ start: 1, end: slen, direction: 1 });
        translations.push({ start: 2, end: slen, direction: 1 });
      }
      if (translations.length) viewerProps.translations = translations;
    }

    if (window.seqviz.Viewer && typeof window.seqviz.Viewer === 'function') {
      try { window.seqviz.Viewer(el, viewerProps).render(); return; } catch (e) { /* fall through */ }
    }
    if (window.React && window.ReactDOM) {
      var SeqVizComp = window.seqviz.SeqViz || window.seqviz.default || window.seqviz;
      if (SeqVizComp) {
        if (window.ReactDOM.createRoot) {
          window.ReactDOM.createRoot(el).render(window.React.createElement(SeqVizComp, viewerProps));
        } else {
          window.ReactDOM.render(window.React.createElement(SeqVizComp, viewerProps), el);
        }
      }
    }
  } catch (err) {
    console.error('SeqViz render error:', err);
    el.innerHTML = '<div style="padding:2rem;color:#8a7f72;">Viewer failed to render. Try refreshing.</div>';
  }
}

/* ── SeqViz selection → auto-fill primer design fields ──── */
function _clOnSeqVizSelection(sel) {
  // Ignore stale callbacks after programmatic selection changes (invert/nudge)
  if (window._selIgnoreUntil && Date.now() < window._selIgnoreUntil) return;

  var start, end;
  if (sel && typeof sel.start === 'number') {
    start = sel.start;
    end = sel.end;
  } else if (sel && sel.selection && typeof sel.selection.start === 'number') {
    start = sel.selection.start;
    end = sel.selection.end;
  } else {
    return;
  }

  if (start === end && start === 0) return;

  var isCircular = _cl.parsed && (_cl.parsed.topology || '').toLowerCase() === 'circular';
  var crossesOrigin = false;

  // Always normalize so start < end (forward selection)
  // Cross-origin selection is done via the Invert button, not drag direction
  if (start > end) {
    var tmp = start; start = end; end = tmp;
  }

  var selLen = _clSelLen(start, end);
  var isSingleClick = (start === end) || selLen <= 1;
  var selSeq = (_cl.parsed && !isSingleClick) ? _clGetSelSeq(start, end) : '';
  var filled = false;

  // Store last selection for feature editor auto-fill
  if (!isSingleClick) {
    _cl.lastSelection = { start: start, end: end, crossesOrigin: crossesOrigin };
    _clRenderSelBar();
    // Live-update feature editor panel if open
    if (_cl.editFeature !== null) {
      _clSetInputVal('cl-feat-start', start);
      _clSetInputVal('cl-feat-end', end);
    }
  }

  // Format selection text for toasts
  var selText = crossesOrigin
    ? start + '\u2192origin\u2192' + end + ' (' + selLen + ' bp, wraps origin)'
    : start + '\u2013' + end + ' (' + selLen + ' bp)';

  // ── Route to primer design panel if expanded
  if (_cl.pd.expanded) {
    var mode = _cl.pd.mode;
    if (mode === 'kld') {
      if (isSingleClick) {
        // Single click: set both start and end to same position (pure insertion)
        _cl.pd.kld.startPos = String(start);
        _cl.pd.kld.endPos = String(start);
        _clSetInputVal('cl-pd-kld-startPos', start);
        _clSetInputVal('cl-pd-kld-endPos', start);
        toast('Insertion point set to ' + start, false);
      } else {
        // Drag selection: set start/end range (deletion/replacement)
        _cl.pd.kld.startPos = String(start);
        _cl.pd.kld.endPos = String(end);
        _clSetInputVal('cl-pd-kld-startPos', start);
        _clSetInputVal('cl-pd-kld-endPos', end);
        toast('KLD range: ' + selText, false);
      }
      filled = true;
    } else if (mode === 'custom' && !isSingleClick) {
      _cl.pd.custom.start = String(start);
      _cl.pd.custom.end = String(end);
      _clSetInputVal('cl-pd-custom-start', start);
      _clSetInputVal('cl-pd-custom-end', end);
      toast('Primer region: ' + selText, false);
      filled = true;
    } else if (mode === 'pcr' && !isSingleClick) {
      _cl.pd.pcr.targetStart = String(start);
      _cl.pd.pcr.targetEnd = String(end);
      _clSetInputVal('cl-pd-pcr-targetStart', start);
      _clSetInputVal('cl-pd-pcr-targetEnd', end);
      toast('PCR target: ' + selText, false);
      filled = true;
    } else if (mode === 'seq' && !isSingleClick) {
      _cl.pd.seq.regionStart = String(start);
      _cl.pd.seq.regionEnd = String(end);
      _clSetInputVal('cl-pd-seq-regionStart', start);
      _clSetInputVal('cl-pd-seq-regionEnd', end);
      toast('Sequencing region: ' + selText, false);
      filled = true;
    }
  }

  // ── Route to analysis panel if expanded
  if (_cl.sa.expanded && _cl.parsed && !isSingleClick) {
    if (_cl.sa.mode === 'tools') {
      _cl.sa.tools.input = selSeq;
      _clSetInputVal('cl-sa-tools-input', selSeq);
      if (!filled) toast('Selection: ' + selLen + ' bp \u2192 Sequence Tools', false);
      filled = true;
    } else if (_cl.sa.mode === 'blast') {
      _cl.sa.blast.seq = selSeq;
      _clSetInputVal('cl-sa-blast-input', selSeq);
      if (!filled) toast('Selection: ' + selLen + ' bp \u2192 BLAST', false);
      filled = true;
    } else if (_cl.sa.mode === 'restriction') {
      if (!filled) toast('Selected ' + selText, false);
    } else if (_cl.sa.mode === 'orfs') {
      if (!filled) toast('Selected ' + selText, false);
    }
  }

  // ── Route to assembly panel if expanded
  if (_cl.ad.expanded && _cl.parsed && !isSingleClick && !filled) {
    toast('Selected ' + selText + ' \u2014 click \u201c+ From loaded\u201d to add as fragment', false);
    filled = true;
  }

  // ── Fallback: if neither panel is expanded, just show a toast with the selection
  if (!filled && !isSingleClick) {
    toast('Selected ' + selText + ' \u2014 open a panel to use it', false);
  }
  // Note: we intentionally do NOT re-render SeqViz here — that would destroy
  // the native drag highlight. Fields are updated via direct DOM manipulation.
}

// Directly set an input's value in the DOM without full re-render
function _clSetInputVal(id, val) {
  var el = document.getElementById(id);
  if (el) el.value = val;
}

/* ── helpers ────────────────────────────────────────────────── */
function _clGcPct(seq) {
  if (!seq) return 0;
  var s = seq.toUpperCase().replace(/[^ATGC]/g, '');
  if (!s.length) return 0;
  var gc = 0;
  for (var i = 0; i < s.length; i++) { if (s[i] === 'G' || s[i] === 'C') gc++; }
  return Math.round(gc / s.length * 100);
}
function _clCleanSeq(seq) { return (seq || '').toUpperCase().replace(/[^ATGCN]/g, ''); }

/** Get selected sequence, handling cross-origin wrapping for circular. */
function _clGetSelSeq(start, end) {
  if (!_cl.parsed || !_cl.parsed.seq) return '';
  var seq = _cl.parsed.seq;
  if (start <= end) {
    return seq.substring(start, end);
  }
  // Cross-origin: start > end → from start to end-of-seq + from 0 to end
  return seq.substring(start) + seq.substring(0, end);
}

/** Length of selection, handling cross-origin. */
function _clSelLen(start, end) {
  if (!_cl.parsed) return Math.abs(end - start);
  if (start <= end) return end - start;
  return (_cl.parsed.seq.length - start) + end;
}

/* ── Tab manager ───────────────────────────────────────────────────────────
   Public functions:
     _clTabOpen(type, id, name)  - open a new tab or switch to existing
     _clTabClose(idx)            - close a tab (with dirty-warn)
     _clTabSwitch(idx)           - switch active to idx
     _clTabsLoad()               - hydrate from localStorage (call on first entry)
     _clTabsPersist()            - write current tabs metadata to localStorage

   Tab slot shape: { type, id, name, savedSlot }
     savedSlot holds the snapshot of _clTabFields keys for that tab when it's
     NOT the active tab. The active tab's slot.savedSlot is stale by design —
     the live state is in _cl. */

function _clSnapshotActive() {
  /* Copy each per-tab field from _cl into a fresh object. We do shallow refs;
     since users don't mutate the nested structures in place from another tab,
     this is safe enough. If it becomes a problem, JSON.parse(JSON.stringify())
     would deep-clone. */
  var snap = {};
  for (var i = 0; i < _clTabFields.length; i++) {
    snap[_clTabFields[i]] = _cl[_clTabFields[i]];
  }
  return snap;
}

function _clRestoreInto(slot) {
  /* Apply a savedSlot back into _cl. Missing fields fall back to whatever
     _cl currently has (which is the previous tab's values — that's why we
     always call _clSnapshotActive first). */
  if (!slot) return;
  for (var i = 0; i < _clTabFields.length; i++) {
    var k = _clTabFields[i];
    if (k in slot) _cl[k] = slot[k];
  }
}

function _clTabsPersist() {
  /* Store only metadata: type, id, name, activeIdx. Sequence data refetches on
     reload. Skip tabs with no id (unsaved "new" tabs) — they can't be
     reconstructed without their data. */
  try {
    var meta = {
      activeIdx: _clActiveTab,
      tabs: _clTabs.map(function(t) {
        return { type: t.type, id: t.id, name: t.name };
      }).filter(function(t) { return t.type && t.id; }),
    };
    localStorage.setItem(_CL_TABS_STORAGE_KEY, JSON.stringify(meta));
  } catch (e) {
    /* localStorage full or disabled — non-fatal, just don't persist. */
  }
}

async function _clTabsLoad() {
  /* Hydrate _clTabs from localStorage on first entry. For each persisted tab,
     refetch its sequence so we have parsed data. Done in order so the user
     sees tabs filling in left-to-right.

     Returns true if anything was loaded, false if there was nothing to load. */
  var raw = null;
  try { raw = localStorage.getItem(_CL_TABS_STORAGE_KEY); } catch (e) {}
  if (!raw) return false;
  var meta;
  try { meta = JSON.parse(raw); } catch (e) { return false; }
  if (!meta || !meta.tabs || !meta.tabs.length) return false;

  for (var i = 0; i < meta.tabs.length; i++) {
    var t = meta.tabs[i];
    try {
      var parsed = await api('GET', '/api/cloning/sequences/' + t.type + '/' + t.id + '/parse');
      _clTabs.push({
        type: t.type, id: t.id, name: parsed.name || t.name,
        savedSlot: _clFreshSlot(t.type, t.id, parsed),
      });
    } catch (e) {
      /* Sequence might have been deleted while we were away — silently skip. */
    }
  }
  if (_clTabs.length) {
    _clActiveTab = Math.min(meta.activeIdx || 0, _clTabs.length - 1);
    /* Restore the active tab into _cl so the renderer has data. */
    _clRestoreInto(_clTabs[_clActiveTab].savedSlot);
  }
  return _clTabs.length > 0;
}

function _clFreshSlot(type, id, parsed) {
  /* Build a fresh per-tab slot — initialised state for an open sequence.
     Inherits the user's view-mode preferences from the currently-active tab
     so opening a new tab feels continuous. */
  return {
    selected: { type: type, id: id },
    parsed: parsed,
    tab: 'viewer',
    editFeature: null,
    featuresDirty: false,
    showCircular: _cl.showCircular,
    showLinear: _cl.showLinear,
    showTranslation: _cl.showTranslation,
    search: { open: false, query: '', results: null, activeIdx: 0 },
    lastSelection: { start: 0, end: 0 },
    /* For pd/sa/ipcr/ad, start with the default structure. Stealing initial
       values from _cl would carry over half-finished panels from the previous
       tab — wrong. Use the same defaults that _cl literal had. */
    pd: {
      expanded: false, mode: 'custom', saving: false, criteriaOpen: false,
      criteria: { dimerDgMax: -6, dimerDgWarn: -6, dimerDgFail: -9, tmDeviation: 3,
                  gcMin: 40, gcMax: 60, penalizeHairpin: true, gcClampWeight: 6, junctionGcWeight: 5 },
      custom: { start: '', end: '', direction: 'forward', tail: '', tailOrientation: 'product', result: null, designing: false },
      pcr: { targetStart: '', targetEnd: '', tmTarget: 62, result: null, designing: false },
      seq: { regionStart: '', regionEnd: '', readLen: 900, tmTarget: 62, result: null, designing: false },
      kld: { startPos: '', endPos: '', insertSeq: '', tmTarget: 62, maxLen: 60, mgConc: 1.5,
             optimize: false, exhaustive: false, lockedPrimer: null, result: null,
             designing: false, selectedFwdIdx: 0, selectedRevIdx: 0 },
    },
    sa: {
      expanded: false, mode: 'orfs',
      orfs: { minLen: 100, result: null, loading: false, showOnMap: true, expandedOrf: null, hiddenOrfs: {} },
      re: { enzymes: '', result: null, loading: false, showOnMap: true, filterCuts: 'all', view: 'enzyme', selected: null, siteFilter: '' },
      tools: { input: '', result: null, lastOp: '' },
      digest: { enzymes: '', result: null, loading: false },
      blast: { seq: '', program: 'blastn', database: 'nt', maxHits: 10, result: null, loading: false, expandedHit: null },
      scan: { result: null, loading: false, showOnMap: true, filterCat: 'all' },
    auto: { result: null, loading: false, showOnMap: true, minIdentity: 0.9, includeShort: false, useBundled: true, useMine: true, selected: {}, error: null },
    },
    ipcr: { expanded: false, primer1: '', primer2: '', name1: 'Primer 1', name2: 'Primer 2', result: null, loading: false, maxMm: 2 },
    ad: {
      expanded: false, mode: 'gibson', gibsonSub: 'design', ggSub: 'design',
      gibson: { fragments: [], vector: null, overlapLen: 25, tmTarget: 62, result: null, designing: false,
                bins: [], useBins: false, comboResult: null, orderSheet: null },
      goldengate: { enzyme: 'BsaI', bins: [], vector: null, result: null, designing: false },
      digestligate: { enzyme1: '', enzyme2: '', vectorSeq: '', vectorName: '', insertSeq: '', insertName: '', result: null, designing: false },
      runGibson: { fragments: [], circular: true, minOverlap: 15, result: null, running: false },
      runGG: { fragments: [], vector: null, enzyme: 'BsaI', result: null, running: false },
      _libPicker: null, _libLoading: false, showPrimersOnMap: false,
    },
  };
}

async function _clTabOpen(type, id, opts) {
  /* If a tab for this sequence already exists, switch to it. Otherwise add
     a new tab at the end and switch to it. Returns the new active index. */
  for (var i = 0; i < _clTabs.length; i++) {
    if (_clTabs[i].type === type && _clTabs[i].id === id) {
      return _clTabSwitch(i);
    }
  }
  /* Parse the sequence to get a name + annotations */
  var parsed;
  try {
    parsed = await api('GET', '/api/cloning/sequences/' + type + '/' + id + '/parse');
  } catch (e) {
    toast('Could not load sequence: ' + e.message, true);
    return _clActiveTab;
  }
  /* Snapshot the currently-active tab before pushing the new one */
  if (_clActiveTab >= 0 && _clTabs[_clActiveTab]) {
    _clTabs[_clActiveTab].savedSlot = _clSnapshotActive();
  }
  var slot = _clFreshSlot(type, id, parsed);
  _clTabs.push({ type: type, id: id, name: parsed.name || ('seq ' + id), savedSlot: slot });
  _clActiveTab = _clTabs.length - 1;
  _clRestoreInto(slot);
  _seqVizFingerprint = null;    // force SeqViz re-render for new content
  _clTabsPersist();
  _clRender();
  return _clActiveTab;
}

function _clTabSwitch(idx) {
  if (idx === _clActiveTab) return idx;
  if (idx < 0 || idx >= _clTabs.length) return _clActiveTab;
  /* Save active tab's live state back into its slot */
  if (_clActiveTab >= 0 && _clTabs[_clActiveTab]) {
    _clTabs[_clActiveTab].savedSlot = _clSnapshotActive();
  }
  _clActiveTab = idx;
  _clRestoreInto(_clTabs[idx].savedSlot);
  _seqVizFingerprint = null;
  _clTabsPersist();
  _clRender();
  return idx;
}

function _clTabClose(idx) {
  if (idx < 0 || idx >= _clTabs.length) return;
  /* Dirty-check: if the user has unsaved edits in this tab, warn before close.
     We check the slot's savedSlot.featuresDirty for inactive tabs and _cl's
     live featuresDirty for the active one. */
  var isActive = (idx === _clActiveTab);
  var dirty = isActive ? _cl.featuresDirty
                       : (_clTabs[idx].savedSlot && _clTabs[idx].savedSlot.featuresDirty);
  if (dirty) {
    if (!confirm('Close "' + _clTabs[idx].name + '"? Unsaved changes to features will be lost.')) {
      return;
    }
  }
  _clTabs.splice(idx, 1);
  if (_clTabs.length === 0) {
    /* No tabs left — clear active sequence so render shows the empty state */
    _clActiveTab = -1;
    _cl.selected = null;
    _cl.parsed = null;
    _cl.featuresDirty = false;
  } else {
    /* Pick a new active tab: same index if it exists, else previous */
    var newActive;
    if (isActive) {
      newActive = Math.min(idx, _clTabs.length - 1);
      _clActiveTab = newActive;
      _clRestoreInto(_clTabs[newActive].savedSlot);
      _seqVizFingerprint = null;
    } else if (idx < _clActiveTab) {
      /* A tab to our left closed — our index shifted */
      _clActiveTab--;
    }
  }
  _clTabsPersist();
  _clRender();
}

function _clRenderTabStrip() {
  /* The tab bar at the top of the cloning view. Returns HTML string. */
  if (!_clTabs.length) {
    return '<div class="cl-tab-strip"><div class="cl-tab-strip-empty">No sequences open \u2014 pick one from the sidebar to begin.</div></div>';
  }
  var h = '<div class="cl-tab-strip">';
  for (var i = 0; i < _clTabs.length; i++) {
    var t = _clTabs[i];
    var active = (i === _clActiveTab);
    var dirty = active ? _cl.featuresDirty
                       : (t.savedSlot && t.savedSlot.featuresDirty);
    h += '<div class="cl-tab' + (active ? ' active' : '') + '" onclick="_clTabSwitch(' + i + ')" title="' + esc(t.type) + ' #' + t.id + '">' +
         '<span class="cl-tab-name">' + esc(t.name) + (dirty ? ' <span class="cl-tab-dirty">\u2022</span>' : '') + '</span>' +
         '<span class="cl-tab-close" onclick="event.stopPropagation();_clTabClose(' + i + ')" title="Close tab">\u00d7</span>' +
         '</div>';
  }
  h += '</div>';
  return h;
}

window._clTabSwitch = _clTabSwitch;
window._clTabClose = _clTabClose;
window._clTabOpen = _clTabOpen;

/* ── main render ───────────────────────────────────────────── */
var _clEl = null;
var _seqVizFingerprint = null;  // cache to skip unnecessary re-renders
function _clRender() {
  if (!_clEl) return;
  window._featStash = []; // Reset feature stash each render
  var h = '';

  // Header
  h += '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:1.2rem;flex-wrap:wrap;gap:.6rem;">';
  h += '<div>';
  h += '<h2 style="margin:0;font-size:1.25rem;color:#4a4139;">Cloning Workbench</h2>';
  h += '<p style="margin:.2rem 0 0;font-size:.82rem;color:#8a7f72;">Browse sequences, view maps, design primers</p>';
  h += '</div>';
  h += '<div style="display:flex;gap:.5rem;align-items:center;">';
  h += '<div style="display:flex;border:1px solid #d5cec0;border-radius:4px;overflow:hidden;">';
  h += '<button onclick="_clSetTab(\x27viewer\x27)" style="padding:.35rem .8rem;font-size:.78rem;border:none;cursor:pointer;' +
       (_cl.tab === 'viewer' ? 'background:#5b7a5e;color:#fff;' : 'background:#faf8f4;color:#4a4139;') + '">Sequence Viewer</button>';
  h += '<button onclick="_clSetTab(\x27opencloning\x27)" style="padding:.35rem .8rem;font-size:.78rem;border:none;cursor:pointer;' +
       (_cl.tab === 'opencloning' ? 'background:#5b7a5e;color:#fff;' : 'background:#faf8f4;color:#4a4139;') + '">OpenCloning</button>';
  h += '</div></div></div>';

  /* Multi-sequence tab strip — sits between the workbench header and the
     viewer/OC body. Empty until the user opens a sequence; auto-renders when
     they pick something from the sidebar. */
  h += _clRenderTabStrip();

  if (_cl.tab === 'viewer') { h += _clRenderViewerTab(); }
  else { h += _clRenderOCTab(); }

  // Save focused input state before innerHTML replacement
  var _focusId = null, _focusStart = 0, _focusEnd = 0, _focusVal = '';
  var _activeEl = document.activeElement;
  if (_activeEl && (_activeEl.tagName === 'INPUT' || _activeEl.tagName === 'TEXTAREA') && _activeEl.id) {
    _focusId = _activeEl.id;
    _focusStart = _activeEl.selectionStart || 0;
    _focusEnd = _activeEl.selectionEnd || 0;
    _focusVal = _activeEl.value || '';
  }

  // Preserve entire SeqViz mount across innerHTML replacement
  // Must keep the same DOM node — React's event root is attached to it
  var _svMount = document.getElementById('cl-seqviz-mount');
  var _svDetached = null;
  if (_svMount && _svMount.childNodes.length > 0) {
    _svDetached = _svMount;
    _svMount.parentNode.removeChild(_svMount);  // detach from DOM before innerHTML destroys parent
  }

  _clEl.innerHTML = h;
  _clRenderSelBar();

  if (_cl.tab === 'viewer' && _cl.parsed) {
    var placeholder = document.getElementById('cl-seqviz-mount');
    var fp = _seqVizFP();
    if (fp === _seqVizFingerprint && _svDetached && placeholder) {
      // Props unchanged — swap placeholder with saved mount (same React root)
      placeholder.parentNode.replaceChild(_svDetached, placeholder);
    } else {
      _seqVizFingerprint = fp;
      setTimeout(function() { _clRenderSeqViz(); }, 30);
    }
  }

  // Restore focus to the input that was active before re-render
  if (_focusId) {
    var _restoreEl = document.getElementById(_focusId);
    if (_restoreEl) {
      _restoreEl.value = _focusVal;
      _restoreEl.focus();
      try { _restoreEl.setSelectionRange(_focusStart, _focusEnd); } catch(e) {}
    }
  }
}

function _seqVizForceRefresh() {
  _seqVizFingerprint = null;  // invalidate cache
}

/** Build a fingerprint of state that affects SeqViz rendering */
function _seqVizFP() {
  if (!_cl.parsed) return '';
  var parts = [
    _cl.parsed.seq.length,
    _cl.parsed.name,
    _cl.parsed.topology,
    (_cl.parsed.annotations || []).length,
    _cl.showCircular ? 'C' : '',
    _cl.showLinear ? 'L' : '',
    _cl.pd.mode,
  ];
  // Include primer design result state that adds annotations to the map
  if (_cl.pd.mode === 'kld' && _cl.pd.kld.result) {
    parts.push('kld:' + _cl.pd.kld.result.start_used + ':' + _cl.pd.kld.result.end_used);
    parts.push(_cl.pd.kld.selectedFwdIdx + ':' + _cl.pd.kld.selectedRevIdx);
  } else if (_cl.pd.mode === 'custom' && _cl.pd.custom.result) {
    parts.push('cust:' + _cl.pd.custom.result.start + ':' + _cl.pd.custom.result.end);
  } else if (_cl.pd.mode === 'pcr' && _cl.pd.pcr.result) {
    parts.push('pcr:' + _cl.pd.pcr.result.forward.position);
  } else if (_cl.pd.mode === 'seq' && _cl.pd.seq.result) {
    parts.push('seq:' + _cl.pd.seq.result.primers.length);
  }
  // ORFs / RE sites on map
  if (_cl.sa.orfs.showOnMap && _cl.sa.orfs.result) parts.push('orfs');
  if (_cl.sa.re.showOnMap && _cl.sa.re.result) parts.push('re:' + _cl.sa.re.selected + ':' + _cl.sa.re.siteFilter + ':' + _cl.sa.re.filterCuts + ':' + (_cl.sa.re.result.sites || []).length);
  if (_cl.sa.scan.showOnMap && _cl.sa.scan.result) parts.push('scan');
  parts.push('ht:' + Object.keys(_cl.hiddenTypes || {}).filter(function(k) { return _cl.hiddenTypes[k]; }).sort().join(','));
  if (_cl.sa.auto.showOnMap && _cl.sa.auto.result) parts.push('auto:' + Object.keys(_cl.sa.auto.selected).filter(function(k) { return _cl.sa.auto.selected[k]; }).join(','));
  // Search highlights
  if (_cl.search.results && _cl.search.results.length > 0) parts.push('srch:' + _cl.search.activeIdx);
  // Product preview
  if (_cl.pd._viewingProduct) parts.push('product');
  parts.push('aa:' + (_cl.showTranslation ? 'all' : (_cl.aaAuto !== false ? 'auto' : 'off')));
  if (_cl.ipcr.expanded) parts.push('ipcr:' + (_cl.ipcr.result ? 'y' : 'n'));
  return parts.join('|');
}

/* ── Viewer tab ────────────────────────────────────────────── */
function _clRenderViewerTab() {
  var sb = _cl.sidebarOpen;
  var h = '<div style="display:grid;grid-template-columns:' + (sb ? '280px ' : '') + '1fr;gap:1rem;min-height:750px;">';

  // Left panel (collapsible)
  if (sb) {
    h += '<div style="border:1px solid #d5cec0;border-radius:6px;background:#fff;overflow:hidden;display:flex;flex-direction:column;">';
    // Header with collapse button
    h += '<div style="display:flex;align-items:center;justify-content:space-between;padding:.45rem .6rem;border-bottom:1px solid #e8e2d8;background:#faf8f4;">';
    h += '<span style="font-size:.68rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;">Sequences</span>';
    h += '<button onclick="_clToggleSidebar()" style="padding:.15rem .35rem;font-size:.72rem;border:1px solid #d5cec0;border-radius:3px;background:#fff;color:#8a7f72;cursor:pointer;" title="Hide sidebar">\u00ab</button>';
    h += '</div>';
    h += '<div style="padding:.4rem .6rem;border-bottom:1px solid #e8e2d8;">';
    h += '<input id="cl-sidebar-filter" type="text" placeholder="Filter\u2026" value="' + esc(_cl.filter) + '" oninput="_clFilterChange(this.value)" style="width:100%;box-sizing:border-box;padding:.35rem .5rem;border:1px solid #d5cec0;border-radius:4px;background:#faf8f4;font-size:.78rem;color:#4a4139;" />';
    h += '</div>';

    var plasmids = _cl.sequences.filter(function(s) { return s.type === 'plasmid' && s.has_file; });
    var kitparts = _cl.sequences.filter(function(s) { return s.type === 'kitpart' && s.has_file; });
    var gblocks = _cl.sequences.filter(function(s) { return s.type === 'gblock' && (s.has_file || s.has_seq); });
    var parts = _cl.sequences.filter(function(s) { return s.type === 'part' && (s.has_file || s.has_seq); });
    var primers = _cl.sequences.filter(function(s) { return s.type === 'primer' && s.has_file; });
    if (_cl.filter) {
      var f = _cl.filter.toLowerCase();
      plasmids = plasmids.filter(function(s) { return s.name.toLowerCase().indexOf(f) !== -1; });
      kitparts = kitparts.filter(function(s) { return s.name.toLowerCase().indexOf(f) !== -1 || (s.kit_name && s.kit_name.toLowerCase().indexOf(f) !== -1); });
      gblocks = gblocks.filter(function(s) { return s.name.toLowerCase().indexOf(f) !== -1 || (s.project && s.project.toLowerCase().indexOf(f) !== -1); });
      parts = parts.filter(function(s) { return s.name.toLowerCase().indexOf(f) !== -1 || (s.project && s.project.toLowerCase().indexOf(f) !== -1) || (s.description && s.description.toLowerCase().indexOf(f) !== -1); });
      primers = primers.filter(function(s) { return s.name.toLowerCase().indexOf(f) !== -1; });
    }

    h += '<div style="flex:1;overflow-y:auto;padding:.4rem 0;">';
    if (plasmids.length > 0) {
      h += '<div style="padding:.3rem .7rem;font-size:.72rem;letter-spacing:.12em;text-transform:uppercase;color:#8a7f72;font-weight:600;border-bottom:1px solid #e8e2d8;">Plasmids</div>';
      plasmids.forEach(function(s) {
        var isA = _cl.selected && _cl.selected.type === s.type && _cl.selected.id === s.id;
        h += '<div onclick="_clSelectSequence(\x27' + s.type + '\x27,' + s.id + ')" style="padding:.5rem .7rem;cursor:pointer;border-bottom:1px solid #f0ebe3;' +
             (isA ? 'background:#eef4ee;border-left:3px solid #5b7a5e;' : 'border-left:3px solid transparent;') + 'transition:background .15s;" ' +
             'onmouseover="this.style.background=\x27' + (isA ? '#eef4ee' : '#f5f1eb') + '\x27" onmouseout="this.style.background=\x27' + (isA ? '#eef4ee' : 'transparent') + '\x27">';
        h += '<div style="font-size:.85rem;font-weight:500;color:#4a4139;">' + esc(s.name) + '</div>';
        if (s.use) h += '<div style="font-size:.72rem;color:#8a7f72;margin-top:.15rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + esc(s.use) + '</div>';
        h += '</div>';
      });
    }
    if (kitparts.length > 0) {
      h += '<div style="padding:.3rem .7rem;font-size:.72rem;letter-spacing:.12em;text-transform:uppercase;color:#8E44AD;font-weight:600;border-bottom:1px solid #e8e2d8;margin-top:.2rem;">\ud83e\uddf0 Kit Parts</div>';
      kitparts.forEach(function(s) {
        var isA = _cl.selected && _cl.selected.type === s.type && _cl.selected.id === s.id;
        h += '<div onclick="_clSelectSequence(\x27' + s.type + '\x27,' + s.id + ')" style="padding:.5rem .7rem;cursor:pointer;border-bottom:1px solid #f0ebe3;' +
             (isA ? 'background:#eef4ee;border-left:3px solid #5b7a5e;' : 'border-left:3px solid transparent;') + 'transition:background .15s;" ' +
             'onmouseover="this.style.background=\x27' + (isA ? '#eef4ee' : '#f5f1eb') + '\x27" onmouseout="this.style.background=\x27' + (isA ? '#eef4ee' : 'transparent') + '\x27">';
        h += '<div style="font-size:.85rem;font-weight:500;color:#4a4139;">' + esc(s.name) + '</div>';
        var meta = [];
        if (s.kit_name) meta.push(s.kit_name);
        if (s.part_type) meta.push(s.part_type);
        if (meta.length > 0) h += '<div style="font-size:.72rem;color:#8E44AD;margin-top:.15rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + esc(meta.join(' \u00b7 ')) + '</div>';
        h += '</div>';
      });
    }
    if (gblocks.length > 0) {
      h += '<div style="padding:.3rem .7rem;font-size:.72rem;letter-spacing:.12em;text-transform:uppercase;color:#e67e22;font-weight:600;border-bottom:1px solid #e8e2d8;margin-top:.2rem;">\ud83e\uddec gBlocks</div>';
      gblocks.forEach(function(s) {
        var isA = _cl.selected && _cl.selected.type === s.type && _cl.selected.id === s.id;
        h += '<div onclick="_clSelectSequence(\x27' + s.type + '\x27,' + s.id + ')" style="padding:.5rem .7rem;cursor:pointer;border-bottom:1px solid #f0ebe3;' +
             (isA ? 'background:#eef4ee;border-left:3px solid #5b7a5e;' : 'border-left:3px solid transparent;') + 'transition:background .15s;" ' +
             'onmouseover="this.style.background=\x27' + (isA ? '#eef4ee' : '#f5f1eb') + '\x27" onmouseout="this.style.background=\x27' + (isA ? '#eef4ee' : 'transparent') + '\x27">';
        h += '<div style="font-size:.85rem;font-weight:500;color:#4a4139;">' + esc(s.name) + '</div>';
        var meta = [];
        if (s.project) meta.push(s.project);
        if (s.length) meta.push(s.length + ' bp');
        if (s.use) meta.push(s.use);
        if (meta.length > 0) h += '<div style="font-size:.72rem;color:#e67e22;margin-top:.15rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + esc(meta.join(' \u00b7 ')) + '</div>';
        h += '</div>';
      });
    }
    if (parts.length > 0) {
      h += '<div style="padding:.3rem .7rem;font-size:.72rem;letter-spacing:.12em;text-transform:uppercase;color:#1abc9c;font-weight:600;border-bottom:1px solid #e8e2d8;margin-top:.2rem;">\ud83e\udde9 Parts</div>';
      parts.forEach(function(s) {
        var isA = _cl.selected && _cl.selected.type === s.type && _cl.selected.id === s.id;
        h += '<div onclick="_clSelectSequence(\x27' + s.type + '\x27,' + s.id + ')" style="padding:.5rem .7rem;cursor:pointer;border-bottom:1px solid #f0ebe3;' +
             (isA ? 'background:#eef4ee;border-left:3px solid #5b7a5e;' : 'border-left:3px solid transparent;') + 'transition:background .15s;" ' +
             'onmouseover="this.style.background=\x27' + (isA ? '#eef4ee' : '#f5f1eb') + '\x27" onmouseout="this.style.background=\x27' + (isA ? '#eef4ee' : 'transparent') + '\x27">';
        h += '<div style="font-size:.85rem;font-weight:500;color:#4a4139;">' + esc(s.name) + '</div>';
        var meta = [];
        if (s.project) meta.push(s.project);
        if (s.part_type) meta.push(s.part_type);
        if (s.length) meta.push(s.length + ' bp');
        if (meta.length > 0) h += '<div style="font-size:.72rem;color:#1abc9c;margin-top:.15rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + esc(meta.join(' \u00b7 ')) + '</div>';
        h += '</div>';
      });
    }
    if (primers.length > 0) {
      h += '<div style="padding:.3rem .7rem;font-size:.72rem;letter-spacing:.12em;text-transform:uppercase;color:#8a7f72;font-weight:600;border-bottom:1px solid #e8e2d8;margin-top:.2rem;">Primers</div>';
      primers.forEach(function(s) {
        var isA = _cl.selected && _cl.selected.type === s.type && _cl.selected.id === s.id;
        h += '<div onclick="_clSelectSequence(\x27' + s.type + '\x27,' + s.id + ')" style="padding:.5rem .7rem;cursor:pointer;border-bottom:1px solid #f0ebe3;' +
             (isA ? 'background:#eef4ee;border-left:3px solid #5b7a5e;' : 'border-left:3px solid transparent;') + 'transition:background .15s;" ' +
             'onmouseover="this.style.background=\x27' + (isA ? '#eef4ee' : '#f5f1eb') + '\x27" onmouseout="this.style.background=\x27' + (isA ? '#eef4ee' : 'transparent') + '\x27">';
        h += '<div style="font-size:.85rem;font-weight:500;color:#4a4139;">' + esc(s.name) + '</div>';
        if (s.sequence) h += '<div style="font-size:.7rem;color:#8a7f72;margin-top:.15rem;font-family:\'SF Mono\',Monaco,Consolas,monospace;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:220px;">' + esc(s.sequence.substring(0, 40)) + (s.sequence.length > 40 ? '\u2026' : '') + '</div>';
        h += '</div>';
      });
    }
    if (plasmids.length === 0 && kitparts.length === 0 && gblocks.length === 0 && parts.length === 0 && primers.length === 0) {
      h += '<div style="padding:1.5rem;text-align:center;color:#8a7f72;font-size:.82rem;">';
      h += _cl.filter ? 'No sequences match your filter.' : 'No sequences with GenBank files found.<br><br><span style="font-size:.75rem;">Import with .gb files in DNA Manager first.</span>';
      h += '</div>';
    }
    h += '</div></div>';
  }

  // Right column
  h += '<div style="display:flex;flex-direction:column;gap:1rem;">';

  // Viewer card
  h += '<div style="border:1px solid #d5cec0;border-radius:6px;background:#fff;display:flex;flex-direction:column;overflow:hidden;">';
  if (_cl.loading) {
    h += '<div style="min-height:500px;display:flex;align-items:center;justify-content:center;color:#8a7f72;">';
    h += '<div style="text-align:center;"><div style="font-size:1.6rem;margin-bottom:.5rem;">\u23f3</div><div style="font-size:.85rem;">Parsing GenBank file\u2026</div></div></div>';
  } else if (_cl.parsed) {
    // Toolbar
    h += '<div style="display:flex;align-items:center;justify-content:space-between;padding:.55rem .8rem;border-bottom:1px solid #e8e2d8;flex-wrap:wrap;gap:.4rem;">';
    h += '<div style="display:flex;align-items:center;gap:.4rem;">';
    
    if (!sb) {
      h += '<button onclick="_clToggleSidebar()" style="padding:.2rem .4rem;font-size:.72rem;border:1px solid #d5cec0;border-radius:3px;background:#faf8f4;color:#8a7f72;cursor:pointer;" title="Show sequence list">\u00bb</button>';
    }
    
    h += '<span style="font-weight:600;color:#4a4139;font-size:.9rem;">' + esc(_cl.parsed.name) + '</span>';
    h += '<span style="font-size:.75rem;color:#8a7f72;">' + _cl.parsed.length.toLocaleString() + ' bp</span>';
    h += '<span style="font-size:.72rem;color:#8a7f72;padding:.15rem .4rem;background:#f0ebe3;border-radius:3px;">' + esc(_cl.parsed.topology) + '</span>' + (typeof _clTopoBtn === 'function' ? _clTopoBtn() : '');
    h += '</div>';

    h += '<div style="display:flex;gap:.3rem;align-items:center;">';
    
    // View Toggles
    var _isLinear = (_cl.parsed.topology || '').toLowerCase() === 'linear';
    h += '<div style="display:flex;border:1px solid #d5cec0;border-radius:4px;overflow:hidden;margin-right:.4rem;">';
    if (!_isLinear) {
      h += '<button onclick="_clToggleView(\x27circular\x27)" style="padding:.25rem .5rem;font-size:.72rem;border:none;cursor:pointer;' +
            (_cl.showCircular ? 'background:#5b7a5e;color:#fff;' : 'background:#faf8f4;color:#8a7f72;text-decoration:line-through;') + '">\u2b55 Circular</button>';
    }
    h += '<button onclick="_clToggleView(\x27linear\x27)" style="padding:.25rem .5rem;font-size:.72rem;border:none;cursor:pointer;' +
          (_cl.showLinear || _isLinear ? 'background:#5b7a5e;color:#fff;' : 'background:#faf8f4;color:#8a7f72;text-decoration:line-through;') + '">\u2501 Linear</button>';
    h += '<button onclick="_clToggleView(\x27translation\x27)" style="padding:.25rem .5rem;font-size:.72rem;border:none;border-left:1px solid #d5cec0;cursor:pointer;' +
          (_cl.showTranslation ? 'background:#5b7a5e;color:#fff;' : (_cl.aaAuto !== false ? 'background:#e3ede4;color:#3d6b4f;font-weight:600;' : 'background:#faf8f4;color:#8a7f72;text-decoration:line-through;')) + '" title="Amino acids: ' + (_cl.showTranslation ? 'CDS, plus ORFs or all three frames when there is no CDS' : (_cl.aaAuto !== false ? 'CDS only (automatic)' : 'off')) + ' (click to change)">Aa</button>';
    h += '</div>';

    // Action Buttons
    if (!_cl.pd._viewingProduct) {
      // .gb Download
      h += '<a href="/api/cloning/sequences/' + esc(_cl.selected.type) + '/' + _cl.selected.id + '/download-gb" download style="padding:.25rem .5rem;font-size:.72rem;color:#5b7a5e;border:1px solid #5b7a5e;border-radius:4px;text-decoration:none;">\u2b07 .gb</a>';

      // Reindex (Show for Circular or Unknown, Grayed out for Linear)
      var isCirc = (_cl.parsed.topology || '').toLowerCase().includes('circular');
      var isLin = (_cl.parsed.topology || '').toLowerCase().includes('linear');
      
      if (isCirc || !isLin) {
          h += '<button onclick="_clReindex()" style="padding:.25rem .5rem;font-size:.72rem;color:#e67e22;border:1px solid #e67e22;border-radius:4px;background:#fff;cursor:pointer;margin:0 .2rem;" title="Set new origin">🔄 Reindex</button>';
      }

      // Send to OC
      h += '<button onclick="_clSendToOC()" style="padding:.25rem .5rem;font-size:.72rem;background:#5b7a5e;color:#fff;border:none;border-radius:4px;cursor:pointer;">\ud83d\udce4 Send to OC</button>';
      h += '<button onclick="_clSendToCircuit()" style="padding:.25rem .5rem;font-size:.72rem;background:#4682B4;color:#fff;border:none;border-radius:4px;cursor:pointer;" title="Add this sequence as a part in Circuit Designer">\u2795 Circuit</button>';
    }

    // Panel toggle buttons
    var _pdA = _cl.pd.expanded, _saA = _cl.sa.expanded, _adA = _cl.ad.expanded;
    h += '<div style="display:flex;border:1px solid #d5cec0;border-radius:4px;overflow:hidden;margin-right:.2rem;">';
    h += '<button onclick="_pdToggle()" style="padding:.25rem .5rem;font-size:.68rem;border:none;cursor:pointer;' + (_pdA ? 'background:#5b7a5e;color:#fff;' : 'background:#faf8f4;color:#8a7f72;') + '" title="Primer Design">\ud83e\uddec Primers</button>';
    h += '<button onclick="_saToggle()" style="padding:.25rem .5rem;font-size:.68rem;border:none;border-left:1px solid #d5cec0;cursor:pointer;' + (_saA ? 'background:#5b7a5e;color:#fff;' : 'background:#faf8f4;color:#8a7f72;') + '" title="Sequence Analysis">\ud83d\udd2c Analysis</button>';
    h += '<button onclick="_adToggle()" style="padding:.25rem .5rem;font-size:.68rem;border:none;border-left:1px solid #d5cec0;cursor:pointer;' + (_adA ? 'background:#5b7a5e;color:#fff;' : 'background:#faf8f4;color:#8a7f72;') + '" title="Assembly Designer">\ud83e\udde9 Assembly</button>';
    var _ipA = _cl.ipcr.expanded;
    h += '<button onclick="_ipcrToggle()" style="padding:.25rem .5rem;font-size:.68rem;border:none;border-left:1px solid #d5cec0;cursor:pointer;' + (_ipA ? 'background:#5b7a5e;color:#fff;' : 'background:#faf8f4;color:#8a7f72;') + '" title="In Silico PCR">\ud83e\uddea iPCR</button>';
    h += '</div>';

    // Search Toggle
    h += '<button onclick="_clSearchToggle()" style="padding:.25rem .5rem;font-size:.72rem;border:1px solid ' + (_cl.search.open ? '#5b7a5e' : '#d5cec0') + ';border-radius:4px;background:' + (_cl.search.open ? '#5b7a5e' : '#faf8f4') + ';color:' + (_cl.search.open ? '#fff' : '#8a7f72') + ';cursor:pointer;">\ud83d\udd0d</button>';
    h += '</div></div>';
    // ── Sequence search bar
    if (_cl.search.open) {
      h += '<div style="display:flex;align-items:center;gap:.5rem;padding:.4rem .8rem;border-bottom:1px solid #e8e2d8;background:#faf8f4;">';
      h += '<span style="font-size:.75rem;color:#8a7f72;">\ud83d\udd0d</span>';
      h += '<input id="cl-search-input" type="text" value="' + esc(_cl.search.query) + '" oninput="_clSearchRun(this.value)" onkeydown="if(event.key===\x27Enter\x27)_clSearchNext();if(event.key===\x27Escape\x27)_clSearchToggle();" placeholder="Search sequence (forward + reverse complement)\u2026" autofocus style="flex:1;padding:.3rem .5rem;border:1px solid #d5cec0;border-radius:4px;background:#fff;font-size:.8rem;color:#4a4139;font-family:\'SF Mono\',Monaco,Consolas,monospace;" />';
      if (_cl.search.results && _cl.search.results.length > 0) {
        h += '<span style="font-size:.72rem;color:#4a4139;font-weight:500;white-space:nowrap;">' + (_cl.search.activeIdx + 1) + '/' + _cl.search.results.length + '</span>';
        h += '<button onclick="_clSearchPrev()" style="padding:.15rem .4rem;font-size:.72rem;border:1px solid #d5cec0;border-radius:3px;background:#fff;color:#4a4139;cursor:pointer;">\u25b2</button>';
        h += '<button onclick="_clSearchNext()" style="padding:.15rem .4rem;font-size:.72rem;border:1px solid #d5cec0;border-radius:3px;background:#fff;color:#4a4139;cursor:pointer;">\u25bc</button>';
      } else if (_cl.search.query.length >= 3 && _cl.search.results) {
        h += '<span style="font-size:.72rem;color:#c0392b;">No matches</span>';
      }
      if (_cl.search.results && _cl.search.results.length > 0) {
        var hit = _cl.search.results[_cl.search.activeIdx];
        h += '<span style="font-size:.7rem;color:' + (hit.strand === 'fwd' ? '#2980b9' : '#8e44ad') + ';font-weight:500;white-space:nowrap;">' + (hit.strand === 'fwd' ? '\u2192 Forward' : '\u2190 Rev Comp') + ' at ' + hit.start + '</span>';
      }
      h += '<button onclick="_clSearchToggle()" style="padding:.15rem .35rem;font-size:.72rem;border:1px solid #d5cec0;border-radius:3px;background:#fff;color:#8a7f72;cursor:pointer;">\u2715</button>';
      h += '</div>';
    }
    

    // ── Selection info bar
    h += '<div id="cl-sel-bar"></div>';
    // Rendered separately by _clRenderSelBar() to avoid full re-renders

    // ── Product preview banner
    if (_cl.pd._viewingProduct) {
      h += '<div style="display:flex;align-items:center;justify-content:space-between;padding:.5rem .8rem;background:linear-gradient(90deg,#eef4ee,#e8f0f8);border-bottom:1px solid #b8d4b8;flex-wrap:wrap;gap:.4rem;">';
      h += '<div style="display:flex;align-items:center;gap:.5rem;">';
      h += '<span style="font-size:.9rem;">\ud83e\uddea</span>';
      h += '<span style="font-size:.8rem;font-weight:600;color:#4a4139;">Product Preview</span>';
      h += '<span style="font-size:.72rem;color:#5b7a5e;">Expected result with remapped features. Review before saving.</span>';
      h += '</div>';
      h += '<div style="display:flex;gap:.4rem;">';
      h += '<button onclick="_pdExitProductPreview()" style="padding:.3rem .7rem;font-size:.75rem;color:#8a7f72;border:1px solid #d5cec0;border-radius:4px;background:#fff;cursor:pointer;">\u2190 Back to Template</button>';
      h += '<div style="display:flex;border:1px solid #5b7a5e;border-radius:4px;overflow:hidden;">';
      h += '<button onclick="_pdSaveProduct(\'plasmid\')" style="padding:.3rem .6rem;font-size:.72rem;font-weight:600;background:#5b7a5e;color:#fff;border:none;cursor:pointer;">\ud83d\udcbe Plasmid</button>';
      h += '<button onclick="_pdSaveProduct(\'gblock\')" style="padding:.3rem .6rem;font-size:.72rem;background:#fff;color:#e67e22;border:none;border-left:1px solid #d5cec0;cursor:pointer;">gBlock</button>';
      h += '<button onclick="_pdSaveProduct(\'kitpart\')" style="padding:.3rem .6rem;font-size:.72rem;background:#fff;color:#8E44AD;border:none;border-left:1px solid #d5cec0;cursor:pointer;">Kit Part</button>';
      h += '<button onclick="_pdSaveProduct(\'part\')" style="padding:.3rem .6rem;font-size:.72rem;background:#fff;color:#1abc9c;border:none;border-left:1px solid #d5cec0;cursor:pointer;">Part</button>';
      h += '</div>';
      h += '</div>';
      h += '</div>';
    }
    // ── Features / Annotations editor (collapsible)
    var anns = _cl.parsed.annotations || [];
    _clCdsEnsure();
    h += '<div style="border-bottom:1px solid #e8e2d8;">';
    h += '<div onclick="_clToggleFeatures()" style="display:flex;align-items:center;justify-content:space-between;padding:.35rem .8rem;cursor:pointer;background:#faf8f4;user-select:none;" onmouseover="this.style.background=\x27#f0ebe3\x27" onmouseout="this.style.background=\x27#faf8f4\x27">';
    h += '<div style="display:flex;align-items:center;gap:.5rem;">';
    h += '<span style="font-size:.68rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;">Features (' + anns.length + ')</span>';
    if (_cl.featuresDirty) {
      h += '<span style="font-size:.62rem;color:#c0392b;font-weight:600;">\u2022 unsaved</span>';
    }
    h += _clCdsSummary();
    h += '</div>';
    h += '<span style="font-size:.7rem;color:#8a7f72;transition:transform .2s;display:inline-block;transform:rotate(' + (_cl.featuresOpen ? '180' : '0') + 'deg);">\u25bc</span>';
    h += '</div>';
    if (_cl.featuresOpen) {
      h += _clFeatTypeBar(anns);
      h += '<div style="max-height:280px;overflow-y:auto;">';
      h += '<table style="width:100%;border-collapse:collapse;font-size:.76rem;"><thead><tr style="background:#faf8f4;">';
      h += '<th style="text-align:left;padding:.25rem .5rem;font-size:.64rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;width:22px;"></th>';
      h += '<th style="text-align:left;padding:.25rem .5rem;font-size:.64rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;">Name</th>';
      h += '<th style="text-align:left;padding:.25rem .5rem;font-size:.64rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;">Type</th>';
      h += '<th style="text-align:left;padding:.25rem .5rem;font-size:.64rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;">Location</th>';
      h += '<th style="text-align:left;padding:.25rem .5rem;font-size:.64rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;">Dir</th>';
      h += '<th style="text-align:center;padding:.25rem .3rem;font-size:.64rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;width:50px;"></th>';
      h += '</tr></thead><tbody>';
      anns.forEach(function(a, i) {
        h += '<tr style="border-bottom:1px solid #f0ebe3;' + (_cl.hiddenTypes[a.type || 'misc_feature'] ? 'opacity:.45;' : '') + '" onmouseover="this.style.background=\x27#f5f1eb\x27" onmouseout="this.style.background=\x27transparent\x27">';
        h += '<td style="padding:.2rem .3rem;text-align:center;"><input type="color" value="' + esc(a.color || '#95A5A6') + '" onchange="_clFeatColor(' + i + ',this.value)" style="width:18px;height:18px;border:1px solid #d5cec0;border-radius:3px;padding:0;cursor:pointer;background:none;" title="Change color" /></td>';
        h += '<td style="padding:.2rem .5rem;color:#4a4139;">' + esc(a.name) + (a.type === 'CDS' ? _clCdsBadge(i) : '') + '</td>';
        h += '<td style="padding:.2rem .5rem;color:#8a7f72;font-family:\'SF Mono\',Monaco,Consolas,monospace;font-size:.7rem;">' + esc(a.type) + '</td>';
        h += '<td style="padding:.2rem .5rem;color:#8a7f72;font-family:\'SF Mono\',Monaco,Consolas,monospace;font-size:.7rem;">' + _clFeatLoc(a) + '</td>';
        h += '<td style="padding:.2rem .5rem;color:#8a7f72;cursor:pointer;" onclick="_clFeatDir(' + i + ')" title="Toggle direction">' + (a.direction === 1 ? '\u2192' : '\u2190') + '</td>';
        h += '<td style="padding:.2rem .3rem;text-align:center;">';
        h += '<button onclick="_clFeatEdit(' + i + ')" style="padding:0 .3rem;font-size:.68rem;color:#4a4139;border:none;background:none;cursor:pointer;" title="Edit">\u270f\ufe0f</button>';
        h += '<button onclick="_clFeatRemove(' + i + ')" style="padding:0 .3rem;font-size:.68rem;color:#c0392b;border:none;background:none;cursor:pointer;" title="Remove">\u2715</button>';
        h += '</td>';
        h += '</tr>';
        if (a.type === 'CDS') h += _clCdsDetailRow(i);
      });
      h += '</tbody></table></div>';
      // Action bar
      h += '<div style="display:flex;gap:.4rem;padding:.4rem .6rem;background:#faf8f4;border-top:1px solid #e8e2d8;">';
      h += '<button onclick="_clFeatAdd()" style="padding:.25rem .6rem;font-size:.72rem;color:#5b7a5e;border:1px solid #5b7a5e;border-radius:4px;background:#fff;cursor:pointer;">+ Add Feature</button>';
      if (_cl.featuresDirty && !_cl.pd._viewingProduct) {
        h += '<button onclick="_clFeatSave()" style="padding:.25rem .6rem;font-size:.72rem;font-weight:600;background:#5b7a5e;color:#fff;border:none;border-radius:4px;cursor:pointer;">\ud83d\udcbe Save to .gb</button>';
        h += '<button onclick="_clFeatRevert()" style="padding:.25rem .5rem;font-size:.72rem;color:#8a7f72;border:1px solid #d5cec0;border-radius:4px;background:#fff;cursor:pointer;">Revert</button>';
      }
      h += '</div>';
    }
    h += '</div>';

    // SeqViz mount
    h += '<div id="cl-seqviz-mount" style="flex:1;min-height:500px;background:#fff;"></div>';
  } else {
    // Show sidebar button in empty state too
    h += '<div style="min-height:500px;display:flex;align-items:center;justify-content:center;color:#8a7f72;position:relative;">';
    if (!sb) {
      h += '<button onclick="_clToggleSidebar()" style="position:absolute;top:.6rem;left:.6rem;padding:.2rem .4rem;font-size:.72rem;border:1px solid #d5cec0;border-radius:3px;background:#faf8f4;color:#8a7f72;cursor:pointer;" title="Show sequence list">\u00bb</button>';
    }
    h += '<div style="text-align:center;max-width:280px;">';
    h += '<div style="font-size:2.5rem;margin-bottom:.7rem;opacity:.5;">\ud83e\uddec</div>';
    h += '<div style="font-size:.95rem;font-weight:500;color:#4a4139;margin-bottom:.3rem;">Select a sequence</div>';
    h += '<div style="font-size:.8rem;">Choose a sequence from the DNA list: <button class="btn" onclick="_pfToggle()">Open the DNA list</button> (or press Alt+P).</div>';
    h += '</div></div>';
  }
  h += '</div>'; // viewer card

  // Primer design panel (hidden during product preview)
  if (_cl.parsed && !_cl.pd._viewingProduct) { h += _clRenderPDPanel(); }

  // Sequence analysis panel (hidden during product preview)
  if (_cl.parsed && !_cl.pd._viewingProduct) { h += _clRenderSAPanel(); }

  // Assembly designer panel (hidden during product preview)
  if (_cl.parsed && !_cl.pd._viewingProduct) { h += _clRenderAssemblyPanel(); }
  if (_cl.parsed && !_cl.pd._viewingProduct && _cl.ipcr.expanded) { h += _clRenderIPCRPanel(); }

  h += '</div>'; // right column
  h += '</div>'; // grid

  // ── Floating feature editor panel (outside grid, always on top)
  if (_cl.editFeature !== null) {
    h += _clRenderFeaturePanel();
  }

  return h;
}

/* ═══════════════════════════════════════════════════════════
   PRIMER DESIGN PANEL
   ═══════════════════════════════════════════════════════════ */
function _clRenderPDPanel() {
  var pd = _cl.pd;
  if (!pd.expanded) return '';
  var h = '';

  h += '<div style="border:1px solid #d5cec0;border-radius:6px;background:#fff;overflow:hidden;">';

  // Mode tabs
  h += '<div style="display:flex;border-bottom:1px solid #e8e2d8;background:#faf8f4;">';
  var modes = [
    { key: 'custom', label: 'Custom', icon: '\u270f\ufe0f' },
    { key: 'pcr', label: 'PCR', icon: '\ud83d\udd2c' },
    { key: 'seq', label: 'Sequencing', icon: '\ud83d\udcca' },
    { key: 'kld', label: 'KLD Insertion', icon: '\u2702\ufe0f' },
  ];
  modes.forEach(function(m) {
    var active = pd.mode === m.key;
    h += '<button onclick="_pdSetMode(\x27' + m.key + '\x27)" style="flex:1;padding:.5rem .3rem;font-size:.75rem;font-weight:' + (active ? '600' : '400') + ';border:none;border-bottom:2px solid ' + (active ? '#5b7a5e' : 'transparent') + ';cursor:pointer;background:' + (active ? '#fff' : 'transparent') + ';color:' + (active ? '#4a4139' : '#8a7f72') + ';transition:all .15s;">' + m.icon + ' ' + m.label + '</button>';
  });
  h += '</div>';

  // ── Shared Primer Criteria (collapsible, affects all modes) ──
  var cr = _cl.pd.criteria;
  h += '<div style="border-bottom:1px solid #e8e2d8;">';
  h += '<div onclick="_cl.pd.criteriaOpen=!_cl.pd.criteriaOpen;_clRender();" style="display:flex;align-items:center;justify-content:space-between;padding:.35rem .9rem;background:#f5f1eb;cursor:pointer;user-select:none;">';
  h += '<span style="font-size:.68rem;font-weight:600;color:#6b6157;letter-spacing:.05em;text-transform:uppercase;">\u2699 Primer Criteria</span>';
  h += '<span style="font-size:.66rem;color:#8a7f72;">' + (_cl.pd.criteriaOpen ? '\u25B2' : '\u25BC') + '</span>';
  h += '</div>';
  if (_cl.pd.criteriaOpen) {
    h += '<div style="padding:.5rem .9rem;background:#faf8f4;">';
    var _cLbl = 'display:block;font-size:.62rem;letter-spacing:.08em;text-transform:uppercase;color:#8a7f72;font-weight:600;margin-bottom:.2rem;';
    var _cInp = 'width:100%;box-sizing:border-box;padding:.3rem .4rem;border:1px solid #d5cec0;border-radius:4px;background:#fff;font-size:.78rem;color:#4a4139;';
    h += '<div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:.5rem;margin-bottom:.5rem;">';
    h += '<div><label style="' + _cLbl + '">Dimer \u0394G Exit</label>';
    h += '<input type="number" step="0.5" value="' + cr.dimerDgMax + '" id="cl-crit-dimerDgMax" oninput="_pdCriteria(\'dimerDgMax\',this.value)" title="Early exit threshold" style="' + _cInp + '" /></div>';
    h += '<div><label style="' + _cLbl + '">Dimer \u0394G Warn</label>';
    h += '<input type="number" step="0.5" value="' + cr.dimerDgWarn + '" id="cl-crit-dimerDgWarn" oninput="_pdCriteria(\'dimerDgWarn\',this.value)" title="Amber threshold" style="' + _cInp + '" /></div>';
    h += '<div><label style="' + _cLbl + '">Dimer \u0394G Fail</label>';
    h += '<input type="number" step="0.5" value="' + cr.dimerDgFail + '" id="cl-crit-dimerDgFail" oninput="_pdCriteria(\'dimerDgFail\',this.value)" title="Red threshold" style="' + _cInp + '" /></div>';
    h += '</div>';
    h += '<div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:.5rem;margin-bottom:.5rem;">';
    h += '<div><label style="' + _cLbl + '">Tm Deviation (\u00b0C)</label>';
    h += '<input type="number" step="0.5" min="0" value="' + cr.tmDeviation + '" id="cl-crit-tmDeviation" oninput="_pdCriteria(\'tmDeviation\',this.value)" style="' + _cInp + '" /></div>';
    h += '<div><label style="' + _cLbl + '">GC Min (%)</label>';
    h += '<input type="number" step="1" min="0" max="100" value="' + cr.gcMin + '" id="cl-crit-gcMin" oninput="_pdCriteria(\'gcMin\',this.value)" style="' + _cInp + '" /></div>';
    h += '<div><label style="' + _cLbl + '">GC Max (%)</label>';
    h += '<input type="number" step="1" min="0" max="100" value="' + cr.gcMax + '" id="cl-crit-gcMax" oninput="_pdCriteria(\'gcMax\',this.value)" style="' + _cInp + '" /></div>';
    h += '</div>';
    h += '<div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:.4rem;">';
    h += '<label style="display:flex;align-items:center;gap:6px;font-size:.74rem;color:#4a4139;cursor:pointer;">';
    h += '<input type="checkbox" ' + (cr.penalizeHairpin ? 'checked' : '') + ' onchange="_pdCriteria(\'penalizeHairpin\',this.checked)" style="margin:0;"> Penalize hairpins</label>';
    h += '<label style="display:flex;align-items:center;gap:5px;font-size:.72rem;color:#4a4139;">';
    h += '<span style="font-size:.62rem;letter-spacing:.06em;text-transform:uppercase;color:#8a7f72;font-weight:600;">3\u2032 Clamp</span>';
    h += '<input type="number" step="1" min="0" max="20" value="' + cr.gcClampWeight + '" id="cl-crit-gcClampWeight" oninput="_pdCriteria(\'gcClampWeight\',this.value)" title="Penalty for no G/C in last 2 bases (0 = off)" style="width:42px;padding:.2rem .3rem;border:1px solid #d5cec0;border-radius:3px;background:#fff;font-size:.74rem;color:#4a4139;text-align:center;" /></label>';
    h += '<label style="display:flex;align-items:center;gap:5px;font-size:.72rem;color:#4a4139;">';
    h += '<span style="font-size:.62rem;letter-spacing:.06em;text-transform:uppercase;color:#8a7f72;font-weight:600;">5\u2032 Junction</span>';
    h += '<input type="number" step="1" min="0" max="20" value="' + cr.junctionGcWeight + '" id="cl-crit-junctionGcWeight" oninput="_pdCriteria(\'junctionGcWeight\',this.value)" title="KLD: penalty for AT-rich ligation junction (0 = off)" style="width:42px;padding:.2rem .3rem;border:1px solid #d5cec0;border-radius:3px;background:#fff;font-size:.74rem;color:#4a4139;text-align:center;" /></label>';
    h += '<button onclick="_pdCriteriaReset()" style="font-size:.68rem;padding:.2rem .5rem;border:1px solid #d5cec0;border-radius:3px;background:#fff;color:#8a7f72;cursor:pointer;">Reset Defaults</button>';
    h += '</div>';
    h += '</div>';
  }
  h += '</div>';

  // Mode body
  h += '<div style="padding:.9rem;">';
  if (pd.mode === 'custom') { h += _clRenderCustomMode(); }
  else if (pd.mode === 'pcr') { h += _clRenderPCRMode(); }
  else if (pd.mode === 'seq') { h += _clRenderSeqMode(); }
  else if (pd.mode === 'kld') { h += _clRenderKLDMode(); }
  h += '</div>';

  h += '</div>';
  return h;
}

/* ── CUSTOM PRIMER MODE ────────────────────────────────────── */
function _clRenderCustomMode() {
  var c = _cl.pd.custom;
  var h = '';
  h += '<p style="font-size:.78rem;color:#8a7f72;margin:0 0 .7rem;">Select a region on the template to create a primer. <strong style="color:#5b7a5e;">Click or drag on the map above</strong> to set positions. Quality checks flag issues with Tm, GC, self-dimers, and more.</p>';

  h += '<div style="display:grid;grid-template-columns:1fr 1fr auto;gap:.6rem;margin-bottom:.7rem;align-items:end;">';
  // Start
  h += '<div><label style="display:block;font-size:.68rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;margin-bottom:.25rem;">Start (0-based)</label>';
  h += '<input id="cl-pd-custom-start" type="number" min="0" max="' + (_cl.parsed ? _cl.parsed.length - 1 : 99999) + '" value="' + esc(String(c.start)) + '" oninput="_pdCustomSet(\x27start\x27,this.value)" placeholder="e.g. 100" style="width:100%;box-sizing:border-box;padding:.4rem .5rem;border:1px solid #d5cec0;border-radius:4px;background:#faf8f4;font-size:.82rem;color:#4a4139;font-family:\'SF Mono\',Monaco,Consolas,monospace;" /></div>';
  // End
  h += '<div><label style="display:block;font-size:.68rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;margin-bottom:.25rem;">End</label>';
  h += '<input id="cl-pd-custom-end" type="number" min="0" max="' + (_cl.parsed ? _cl.parsed.length : 99999) + '" value="' + esc(String(c.end)) + '" oninput="_pdCustomSet(\x27end\x27,this.value)" placeholder="e.g. 122" style="width:100%;box-sizing:border-box;padding:.4rem .5rem;border:1px solid #d5cec0;border-radius:4px;background:#faf8f4;font-size:.82rem;color:#4a4139;font-family:\'SF Mono\',Monaco,Consolas,monospace;" /></div>';
  // Direction
  h += '<div><label style="display:block;font-size:.68rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;margin-bottom:.25rem;">Direction</label>';
  h += '<div style="display:flex;border:1px solid #d5cec0;border-radius:4px;overflow:hidden;">';
  h += '<button onclick="_pdCustomSet(\x27direction\x27,\x27forward\x27)" style="padding:.4rem .6rem;font-size:.78rem;border:none;cursor:pointer;' + (c.direction === 'forward' ? 'background:#2980b9;color:#fff;' : 'background:#faf8f4;color:#4a4139;') + '">Fwd \u2192</button>';
  h += '<button onclick="_pdCustomSet(\x27direction\x27,\x27reverse\x27)" style="padding:.4rem .6rem;font-size:.78rem;border:none;cursor:pointer;' + (c.direction === 'reverse' ? 'background:#8e44ad;color:#fff;' : 'background:#faf8f4;color:#4a4139;') + '">\u2190 Rev</button>';
  h += '</div></div>';
  h += '</div>';

  // 5' Tail / Overhang
  h += '<div style="margin-bottom:.7rem;">';
  h += '<label style="display:block;font-size:.68rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;margin-bottom:.25rem;">5\u2032 Tail / Overhang <span style="font-weight:400;text-transform:none;letter-spacing:0;">(optional \u2014 restriction site, Gibson overlap, etc.)</span></label>';
  h += '<div style="display:flex;gap:.4rem;align-items:center;">';
  h += '<input id="cl-pd-custom-tail" type="text" value="' + esc(c.tail) + '" oninput="_pdCustomSet(\x27tail\x27,this.value)" placeholder="e.g. GAATTC or overlap sequence" style="flex:1;padding:.4rem .5rem;border:1px solid #d5cec0;border-radius:4px;background:#faf8f4;font-size:.82rem;color:#4a4139;font-family:monospace;" />';
  h += '<div style="display:flex;border:1px solid #d5cec0;border-radius:4px;overflow:hidden;flex-shrink:0;">';
  h += '<button onclick="_pdCustomSet(\x27tailOrientation\x27,\x27product\x27)" style="padding:.35rem .5rem;font-size:.68rem;border:none;cursor:pointer;' + (c.tailOrientation === 'product' ? 'background:#5b7a5e;color:#fff;' : 'background:#faf8f4;color:#8a7f72;') + '" title="Enter tail as it appears in the product \u2014 auto-RC for reverse primers">Product</button>';
  h += '<button onclick="_pdCustomSet(\x27tailOrientation\x27,\x27oligo\x27)" style="padding:.35rem .5rem;font-size:.68rem;border:none;border-left:1px solid #d5cec0;cursor:pointer;' + (c.tailOrientation === 'oligo' ? 'background:#5b7a5e;color:#fff;' : 'background:#faf8f4;color:#8a7f72;') + '" title="Enter tail exactly as it appears on the ordered oligo">Oligo</button>';
  h += '</div></div>';
  if (c.tail && c.tailOrientation === 'product' && c.direction === 'reverse') {
    var rcTail = c.tail.split('').reverse().map(function(b) { return {A:'T',T:'A',G:'C',C:'G',a:'t',t:'a',g:'c',c:'g'}[b]||b; }).join('');
    h += '<div style="font-size:.68rem;color:#e67e22;margin-top:.2rem;">\u21c4 Reverse primer: tail will be RC\u2019d \u2192 <span style="font-family:monospace;font-weight:600;">' + esc(rcTail.toLowerCase()) + '</span> on the oligo</div>';
  }
  h += '</div>';

  // Region preview
  var s = parseInt(c.start, 10), e = parseInt(c.end, 10);
  if (_cl.parsed && !isNaN(s) && !isNaN(e) && s >= 0 && e > s && e <= _cl.parsed.length) {
    var region = _cl.parsed.seq.substring(s, e);
    var dispLen = Math.min(region.length, 50);
    h += '<div style="font-family:\'SF Mono\',Monaco,Consolas,monospace;font-size:.75rem;color:#8a7f72;margin-bottom:.5rem;background:#f0ebe3;padding:.3rem .5rem;border-radius:3px;word-break:break-all;">';
    h += '<span style="font-size:.65rem;color:#8a7f72;">Region (' + region.length + 'bp): </span>' + esc(region.substring(0, dispLen)) + (region.length > dispLen ? '\u2026' : '');
    h += '</div>';
  }

  h += '<button onclick="_pdCustomDesign()" style="padding:.45rem 1rem;font-size:.82rem;font-weight:600;background:#5b7a5e;color:#fff;border:none;border-radius:5px;cursor:pointer;' + (c.designing ? 'opacity:.6;pointer-events:none;' : '') + '">' + (c.designing ? '\u23f3 Evaluating\u2026' : '\ud83e\uddea Evaluate Primer') + '</button>';

  if (c.result) { h += _clRenderCustomResult(c.result); }
  return h;
}

function _clRenderCustomResult(r) {
  var h = '<div style="margin-top:.8rem;">';
  if (r.tail) {
    // Use tailed primer renderer for full analysis display
    var primerObj = {
      full_seq: r.full_seq, tail: r.tail, annealing: r.annealing,
      tm: r.tm, length: r.length, gc_percent: r.gc_percent,
      homodimer_dg: r.homodimer_dg, homodimer_tm: r.homodimer_tm,
      hairpin: r.hairpin, self_dimer: r.self_dimer, quality: r.quality,
      name: 'Custom ' + r.start + '-' + r.end
    };
    h += _clRenderTailedPrimer(
      r.direction === 'forward' ? 'Forward' : 'Reverse', primerObj,
      r.direction === 'forward' ? '#2980b9' : '#8e44ad', 'custom', null
    );
  } else {
    h += _clRenderSinglePrimer(r.direction === 'forward' ? 'Forward' : 'Reverse', {
      seq: r.primer_seq, tm: r.tm, length: r.length, gc_percent: r.gc_percent, quality: r.quality,
      homodimer_dg: r.homodimer_dg, homodimer_tm: r.homodimer_tm, hairpin: r.hairpin
    }, r.direction === 'forward' ? '#2980b9' : '#8e44ad', 'custom', {
      name: 'Primer ' + r.start + '-' + r.end, start: r.start, end: r.end,
      direction: r.direction === 'forward' ? 1 : -1, color: '#E67E22', type: 'primer_bind'
    });
  }
  h += _clRenderSaveBtn([{ seq: r.full_seq || r.primer_seq, label: (r.direction === 'forward' ? 'FWD' : 'REV') + ' custom primer at ' + r.start + '-' + r.end }]);
  h += '</div>';
  return h;
}

/* ── PCR PRIMER MODE ───────────────────────────────────────── */
function _clRenderPCRMode() {
  var p = _cl.pd.pcr;
  var h = '';
  h += '<p style="font-size:.78rem;color:#8a7f72;margin:0 0 .7rem;">Define the region you want to amplify. <strong style="color:#5b7a5e;">Drag on the map</strong> to select the target. Forward and reverse primers will be designed flanking it.</p>';

  h += '<div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:.6rem;margin-bottom:.7rem;">';
  h += '<div><label style="display:block;font-size:.68rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;margin-bottom:.25rem;">Target Start</label>';
  h += '<input id="cl-pd-pcr-targetStart" type="number" min="0" value="' + esc(String(p.targetStart)) + '" oninput="_pdPcrSet(\x27targetStart\x27,this.value)" placeholder="e.g. 500" style="width:100%;box-sizing:border-box;padding:.4rem .5rem;border:1px solid #d5cec0;border-radius:4px;background:#faf8f4;font-size:.82rem;color:#4a4139;font-family:\'SF Mono\',Monaco,Consolas,monospace;" /></div>';
  h += '<div><label style="display:block;font-size:.68rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;margin-bottom:.25rem;">Target End</label>';
  h += '<input id="cl-pd-pcr-targetEnd" type="number" min="0" value="' + esc(String(p.targetEnd)) + '" oninput="_pdPcrSet(\x27targetEnd\x27,this.value)" placeholder="e.g. 1500" style="width:100%;box-sizing:border-box;padding:.4rem .5rem;border:1px solid #d5cec0;border-radius:4px;background:#faf8f4;font-size:.82rem;color:#4a4139;font-family:\'SF Mono\',Monaco,Consolas,monospace;" /></div>';
  h += '<div><label style="display:block;font-size:.68rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;margin-bottom:.25rem;">Tm Target (\u00b0C)</label>';
  h += '<input type="number" min="50" max="75" value="' + p.tmTarget + '" oninput="_pdPcrSet(\x27tmTarget\x27,this.value)" style="width:100%;box-sizing:border-box;padding:.4rem .5rem;border:1px solid #d5cec0;border-radius:4px;background:#faf8f4;font-size:.82rem;color:#4a4139;" /></div>';
  h += '</div>';

  // Amplicon preview
  var ts = parseInt(p.targetStart, 10), te = parseInt(p.targetEnd, 10);
  if (!isNaN(ts) && !isNaN(te) && te > ts) {
    h += '<div style="font-size:.75rem;color:#8a7f72;margin-bottom:.5rem;">Amplicon: ~' + (te - ts).toLocaleString() + ' bp</div>';
  }

  h += '<button onclick="_pdPcrDesign()" style="padding:.45rem 1rem;font-size:.82rem;font-weight:600;background:#5b7a5e;color:#fff;border:none;border-radius:5px;cursor:pointer;' + (p.designing ? 'opacity:.6;pointer-events:none;' : '') + '">' + (p.designing ? '\u23f3 Designing\u2026' : '\ud83e\uddea Design PCR Primers') + '</button>';

  if (p.result) { h += _clRenderPCRResult(p.result); }
  return h;
}

function _clRenderPCRResult(r) {
  var h = '<div style="margin-top:.8rem;">';
  if (r.warnings && r.warnings.length > 0) {
    h += '<div style="background:#fdf2e9;border:1px solid #e8a838;border-radius:5px;padding:.5rem .7rem;margin-bottom:.6rem;">';
    r.warnings.forEach(function(w) { h += '<div style="font-size:.78rem;color:#8a6d3b;">\u26a0\ufe0f ' + esc(w) + '</div>'; });
    h += '</div>';
  }
  h += _clRenderSinglePrimer('Forward', r.forward, '#2980b9', 'pcr-fwd', {
    name: 'PCR Fwd', start: r.forward.position, end: r.forward.position + r.forward.length,
    direction: 1, color: '#2980b9', type: 'primer_bind'
  });
  h += _clRenderSinglePrimer('Reverse', r.reverse, '#8e44ad', 'pcr-rev', {
    name: 'PCR Rev', start: r.reverse.position - r.reverse.length, end: r.reverse.position,
    direction: -1, color: '#8e44ad', type: 'primer_bind'
  });

  // Summary
  h += '<div style="display:flex;gap:1rem;flex-wrap:wrap;align-items:center;padding:.5rem .7rem;background:#faf8f4;border:1px solid #e8e2d8;border-radius:5px;margin-top:.5rem;">';
  h += '<span style="font-size:.78rem;color:#8a7f72;">Amplicon: <strong style="color:#4a4139;">' + r.amplicon_length.toLocaleString() + ' bp</strong></span>';
  h += '<span style="font-size:.78rem;color:#8a7f72;">\u0394Tm: <strong style="color:#4a4139;">' + r.tm_diff + '\u00b0C</strong></span>';
  h += '<button onclick="_pdCopyBoth(\x27pcr\x27)" style="margin-left:auto;padding:.3rem .6rem;font-size:.72rem;color:#5b7a5e;border:1px solid #5b7a5e;border-radius:4px;background:transparent;cursor:pointer;">\ud83d\udccb Copy Both</button>';
  h += '<button onclick="_pdGenerateProduct(\x27pcr\x27)" style="padding:.3rem .6rem;font-size:.72rem;background:#4682B4;color:#fff;border:none;border-radius:4px;cursor:pointer;" title="Generate linear PCR product as new .gb file">\ud83e\uddec Generate Product</button>';
  h += '</div>';
  h += _clRenderSaveBtn([
    { seq: r.forward.seq, label: 'FWD PCR primer at ' + r.forward.position },
    { seq: r.reverse.seq, label: 'REV PCR primer at ' + r.reverse.position },
  ]);
  h += '</div>';
  return h;
}

/* ── SEQUENCING PRIMER MODE ────────────────────────────────── */
function _clRenderSeqMode() {
  var s = _cl.pd.seq;
  var h = '';
  h += '<p style="font-size:.78rem;color:#8a7f72;margin:0 0 .7rem;">Define the region to sequence. <strong style="color:#5b7a5e;">Drag on the map</strong> to select it. Primers will be spaced for ~900bp Sanger reads with overlap for full coverage.</p>';

  h += '<div style="display:grid;grid-template-columns:1fr 1fr 1fr 1fr;gap:.6rem;margin-bottom:.7rem;">';
  h += '<div><label style="display:block;font-size:.68rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;margin-bottom:.25rem;">Region Start</label>';
  h += '<input id="cl-pd-seq-regionStart" type="number" min="0" value="' + esc(String(s.regionStart)) + '" oninput="_pdSeqSet(\x27regionStart\x27,this.value)" placeholder="0" style="width:100%;box-sizing:border-box;padding:.4rem .5rem;border:1px solid #d5cec0;border-radius:4px;background:#faf8f4;font-size:.82rem;color:#4a4139;font-family:\'SF Mono\',Monaco,Consolas,monospace;" /></div>';
  h += '<div><label style="display:block;font-size:.68rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;margin-bottom:.25rem;">Region End</label>';
  h += '<input id="cl-pd-seq-regionEnd" type="number" min="0" value="' + esc(String(s.regionEnd)) + '" oninput="_pdSeqSet(\x27regionEnd\x27,this.value)" placeholder="e.g. 3000" style="width:100%;box-sizing:border-box;padding:.4rem .5rem;border:1px solid #d5cec0;border-radius:4px;background:#faf8f4;font-size:.82rem;color:#4a4139;font-family:\'SF Mono\',Monaco,Consolas,monospace;" /></div>';
  h += '<div><label style="display:block;font-size:.68rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;margin-bottom:.25rem;">Read Length</label>';
  h += '<input type="number" min="300" max="1200" value="' + s.readLen + '" oninput="_pdSeqSet(\x27readLen\x27,this.value)" style="width:100%;box-sizing:border-box;padding:.4rem .5rem;border:1px solid #d5cec0;border-radius:4px;background:#faf8f4;font-size:.82rem;color:#4a4139;" /></div>';
  h += '<div><label style="display:block;font-size:.68rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;margin-bottom:.25rem;">Tm Target</label>';
  h += '<input type="number" min="50" max="75" value="' + s.tmTarget + '" oninput="_pdSeqSet(\x27tmTarget\x27,this.value)" style="width:100%;box-sizing:border-box;padding:.4rem .5rem;border:1px solid #d5cec0;border-radius:4px;background:#faf8f4;font-size:.82rem;color:#4a4139;" /></div>';
  h += '</div>';

  var rs = parseInt(s.regionStart, 10), re = parseInt(s.regionEnd, 10);
  if (!isNaN(rs) && !isNaN(re) && re > rs) {
    var estPrimers = Math.ceil((re - rs) / (s.readLen - 150));
    h += '<div style="font-size:.75rem;color:#8a7f72;margin-bottom:.5rem;">Region: ' + (re - rs).toLocaleString() + ' bp \u2014 estimated ' + estPrimers + ' primer' + (estPrimers > 1 ? 's' : '') + ' needed</div>';
  }

  h += '<button onclick="_pdSeqDesign()" style="padding:.45rem 1rem;font-size:.82rem;font-weight:600;background:#5b7a5e;color:#fff;border:none;border-radius:5px;cursor:pointer;' + (s.designing ? 'opacity:.6;pointer-events:none;' : '') + '">' + (s.designing ? '\u23f3 Designing\u2026' : '\ud83e\uddea Design Sequencing Primers') + '</button>';

  if (s.result) { h += _clRenderSeqResult(s.result); }
  return h;
}

function _clRenderSeqResult(r) {
  var h = '<div style="margin-top:.8rem;">';
  h += '<div style="font-size:.78rem;color:#8a7f72;margin-bottom:.6rem;">' + r.num_primers + ' primer' + (r.num_primers > 1 ? 's' : '') + ' designed \u2014 step size ' + r.step_size + 'bp, read length ' + r.read_length + 'bp</div>';

  r.primers.forEach(function(p) {
    h += _clRenderSinglePrimer('Seq #' + p.index + ' (pos ' + p.position + ')', {
      seq: p.seq, tm: p.tm, length: p.length, gc_percent: p.gc_percent, quality: p.quality
    }, '#e67e22', 'seq-' + p.index, {
      name: 'Seq primer #' + p.index, start: p.position, end: Math.min(p.position + p.length, (_cl.parsed ? _cl.parsed.length : 99999)),
      direction: 1, color: '#e67e22', type: 'primer_bind'
    });
  });

  // Copy all
  h += '<div style="display:flex;gap:.5rem;margin-top:.5rem;">';
  h += '<button onclick="_pdCopyBoth(\x27seq\x27)" style="padding:.3rem .7rem;font-size:.75rem;color:#5b7a5e;border:1px solid #5b7a5e;border-radius:4px;background:transparent;cursor:pointer;">\ud83d\udccb Copy All Primers</button>';
  h += '</div>';

  var saveItems = r.primers.map(function(p) { return { seq: p.seq, label: 'Seq primer #' + p.index + ' at pos ' + p.position }; });
  h += _clRenderSaveBtn(saveItems);
  h += '</div>';
  return h;
}

/* ── KLD INSERTION MODE ────────────────────────────────────── */
function _clRenderKLDMode() {
  var k = _cl.pd.kld;
  var h = '';
h += '<p style="font-size:.78rem;color:#8a7f72;margin:0 0 .7rem;">KLD (Kinase-Ligation-DpnI) \u2014 design primers for insertion, deletion, or replacement via inverse PCR. <strong style="color:#5b7a5e;">Set range</strong> to chop out DNA.</p>';

  // Row 1: Start and End Positions
  h += '<div style="display:grid;grid-template-columns:1fr 1fr;gap:.6rem;margin-bottom:.7rem;">';
  h += '  <div><label style="display:block;font-size:.68rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;margin-bottom:.25rem;">Start Position</label>';
  h += '  <input id="cl-pd-kld-startPos" type="number" min="0" value="' + esc(String(_cl.pd.kld.startPos || '')) + '" oninput="_pdKldSet(\x27startPos\x27,this.value)" placeholder="e.g. 100" style="width:100%;box-sizing:border-box;padding:.4rem .5rem;border:1px solid #d5cec0;border-radius:4px;background:#faf8f4;font-size:.82rem;color:#4a4139;font-family:monospace;" /></div>';
  
  h += '  <div><label style="display:block;font-size:.68rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;margin-bottom:.25rem;">End Position</label>';
  h += '  <input id="cl-pd-kld-endPos" type="number" min="0" value="' + esc(String(_cl.pd.kld.endPos || '')) + '" oninput="_pdKldSet(\x27endPos\x27,this.value)" placeholder="Same as start for insertion" style="width:100%;box-sizing:border-box;padding:.4rem .5rem;border:1px solid #d5cec0;border-radius:4px;background:#faf8f4;font-size:.82rem;color:#4a4139;font-family:monospace;" /></div>';
  h += '</div>';

  // Row 2: Optimization toggle
  h += '<div style="margin-bottom:.7rem;">';
  h += '  <label style="display:flex; align-items:center; gap:8px; font-size:.78rem; color:#4a4139; cursor:pointer;">';
  h += '    <input type="checkbox" ' + (_cl.pd.kld.optimize ? 'checked' : '') + ' onchange="_pdKldSet(\x27optimize\x27,this.checked)" style="margin:0;">';
  h += '    Optimize junction (find best primers within range)';
  h += '  </label>';
  if (_cl.pd.kld.optimize) {
    h += '  <label style="display:flex; align-items:center; gap:8px; font-size:.74rem; color:#8a7f72; cursor:pointer; margin-top:.35rem; padding-left:1.5rem;">';
    h += '    <input type="checkbox" ' + (_cl.pd.kld.exhaustive ? 'checked' : '') + ' onchange="_pdKldSet(\x27exhaustive\x27,this.checked)" style="margin:0;">';
    h += '    Exhaustive \u2014 full \u0394G analysis at every position (slow but thorough)';
    h += '  </label>';
  }
  h += '</div>';

  // Row 3: Tm, Max Length, Mg2+
  h += '<div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:.6rem;margin-bottom:.7rem;">';
  h += '  <div><label style="display:block;font-size:.68rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;margin-bottom:.25rem;">Tm Target (\u00b0C)</label>';
  h += '  <input type="number" min="50" max="75" value="' + k.tmTarget + '" oninput="_pdKldSet(\x27tmTarget\x27,this.value)" style="width:100%;box-sizing:border-box;padding:.4rem .5rem;border:1px solid #d5cec0;border-radius:4px;background:#faf8f4;font-size:.82rem;color:#4a4139;" /></div>';
  
  h += '  <div><label style="display:block;font-size:.68rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;margin-bottom:.25rem;">Max Length (bp)</label>';
  h += '  <input type="number" min="30" max="100" value="' + k.maxLen + '" oninput="_pdKldSet(\x27maxLen\x27,this.value)" style="width:100%;box-sizing:border-box;padding:.4rem .5rem;border:1px solid #d5cec0;border-radius:4px;background:#faf8f4;font-size:.82rem;color:#4a4139;" /></div>';

  h += '  <div><label style="display:block;font-size:.68rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;margin-bottom:.25rem;">Mg\u00b2\u207a (mM)</label>';
  h += '  <input type="number" min="0" max="10" step="0.5" value="' + k.mgConc + '" oninput="_pdKldSet(\x27mgConc\x27,this.value)" style="width:100%;box-sizing:border-box;padding:.4rem .5rem;border:1px solid #d5cec0;border-radius:4px;background:#faf8f4;font-size:.82rem;color:#4a4139;" /></div>';
  h += '</div>';

  h += '<label style="display:block;font-size:.68rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;margin-bottom:.25rem;">Insert Sequence</label>';
  h += '<textarea id="cl-kld-insert-ta" oninput="_pdKldSet(\x27insertSeq\x27,this.value)" placeholder="Paste DNA to insert\u2026" style="width:100%;box-sizing:border-box;padding:.45rem .5rem;border:1px solid #d5cec0;border-radius:4px;background:#faf8f4;font-size:.78rem;color:#4a4139;font-family:\'SF Mono\',Monaco,Consolas,monospace;min-height:55px;resize:vertical;line-height:1.5;">' + esc(k.insertSeq) + '</textarea>';

  var clean = _clCleanSeq(k.insertSeq);
  if (clean.length > 0) {
    h += '<div style="font-size:.72rem;color:#8a7f72;margin-top:.2rem;display:flex;gap:.8rem;">';
    h += '<span>Length: <strong style="color:#4a4139;">' + clean.length + ' bp</strong></span>';
    h += '<span>GC: <strong style="color:#4a4139;">' + _clGcPct(clean) + '%</strong></span>';
    h += '</div>';
  }

  // Complexity estimate
  var kldS = parseInt(k.startPos, 10) || 0;
  var kldE = parseInt(k.endPos || k.startPos, 10) || 0;
  var kldRange = Math.max(1, Math.abs(kldE - kldS) + 1);
  var kldInsLen = _clCleanSeq(k.insertSeq || '').length;
  var kldSplits = kldInsLen > 0 ? kldInsLen + 1 : 1;
  if (k.optimize && kldRange > 1) {
    var kldPairs = kldRange * (kldRange + 1) / 2;
    h += '<div style="font-size:.72rem;color:#8a7f72;margin-top:.5rem;padding:.4rem .6rem;background:#eef4ee;border-radius:4px;border:1px solid #d5cec0;">';
    h += '\ud83d\udd0d Greedy 2-pass: <strong style="color:#4a4139;">' + kldRange + '</strong> positions \u00d7 <strong style="color:#4a4139;">' + kldSplits + '</strong> splits' + (k.exhaustive ? ' (full \u0394G)' : ' (lightweight + refine)') + ' \u2014 early exit when good enough';
    h += '</div>';
  }

  h += '<div style="margin-top:.6rem;">';
  h += '<button onclick="_pdKldDesign()" style="padding:.45rem 1rem;font-size:.82rem;font-weight:600;background:#5b7a5e;color:#fff;border:none;border-radius:5px;cursor:pointer;' + (k.designing ? 'opacity:.6;pointer-events:none;' : '') + '">' + (k.designing ? '\u23f3 Designing\u2026' : '\u2702\ufe0f Design KLD Primers') + '</button>';
  h += '</div>';

  // Progress bar during design
  if (k.designing) {
    h += '<div id="cl-kld-progress-wrap" style="margin-top:.5rem;">';
    h += '<div style="height:6px;background:#e8e2d8;border-radius:3px;overflow:hidden;">';
    h += '<div id="cl-kld-progress-bar" style="height:100%;width:0%;background:linear-gradient(90deg,#5b7a5e,#2980b9);border-radius:3px;transition:width 0.3s ease;"></div>';
    h += '</div>';
    h += '<div id="cl-kld-progress-text" style="font-size:.68rem;color:#8a7f72;margin-top:.2rem;">Running baseline analysis\u2026</div>';
    h += '</div>';
  }

  if (k._lastError) {
    h += '<div style="margin-top:.6rem;padding:.5rem .7rem;background:#fde8e8;border:1px solid #e74c3c;border-radius:5px;">';
    h += '<div style="font-size:.8rem;font-weight:600;color:#c0392b;margin-bottom:.2rem;">\u274c Design Failed</div>';
    h += '<div style="font-size:.75rem;color:#922;word-break:break-all;">' + esc(k._lastError) + '</div>';
    h += '<div style="font-size:.68rem;color:#8a7f72;margin-top:.3rem;">Check server terminal for full traceback</div>';
    h += '</div>';
  }

  if (k.result) { h += _clRenderKLDResult(k.result); }
  return h;
}

function _clRenderKLDResult(r) {
  var h = '<div style="margin-top:.8rem;">';
  if (r.warnings && r.warnings.length > 0) {
    h += '<div style="background:#fdf2e9;border:1px solid #e8a838;border-radius:5px;padding:.5rem .7rem;margin-bottom:.6rem;">';
    r.warnings.forEach(function(w) { h += '<div style="font-size:.78rem;color:#8a6d3b;">\u26a0\ufe0f ' + esc(w) + '</div>'; });
    h += '</div>';
  }

  // Use start_used/end_used from the API response (the actual positions the algorithm chose)
  var kldStart = parseInt(r.start_used, 10) || parseInt(_cl.pd.kld.startPos, 10) || 0;
  var kldEnd = parseInt(r.end_used, 10) || parseInt(_cl.pd.kld.endPos, 10) || 0;
  var kldSeqLen = _cl.parsed ? _cl.parsed.length : 99999;

  // Get selected primers (may differ from best if user clicked an alternative)
  var selFwd = _pdKldGetSelected('fwd');
  var selRev = _pdKldGetSelected('rev');
  
  h += _clRenderTailedPrimer('Forward', r.forward, '#2980b9', 'kld-fwd', {
    name: 'KLD Fwd anneal', 
    start: kldEnd, 
    end: Math.min(kldEnd + (selFwd ? selFwd.annealing.length : r.forward.annealing.length), kldSeqLen),
    direction: 1, color: '#2980b9', type: 'primer_bind'
  }, { direction: 'fwd', selectedIdx: _cl.pd.kld.selectedFwdIdx });
  
  // Reverse
  var revAnnLen = selRev ? selRev.annealing.length : r.reverse.annealing.length;
  var revAnnStart = ((kldStart - revAnnLen) % kldSeqLen + kldSeqLen) % kldSeqLen;
  h += _clRenderTailedPrimer('Reverse', r.reverse, '#8e44ad', 'kld-rev', {
    name: 'KLD Rev anneal', 
    start: revAnnStart, 
    end: kldStart,
    direction: -1, color: '#8e44ad', type: 'primer_bind'
  }, { direction: 'rev', selectedIdx: _cl.pd.kld.selectedRevIdx });

  // Lock primer buttons
  var locked = _cl.pd.kld.lockedPrimer;
  h += '<div style="display:flex;gap:.5rem;margin-bottom:.5rem;align-items:center;">';
  h += '<span style="font-size:.68rem;color:#8a7f72;text-transform:uppercase;letter-spacing:.1em;font-weight:600;">Lock & Re-optimize:</span>';
  if (locked === 'fwd') {
    h += '<button onclick="_pdKldLock(null)" style="padding:.25rem .6rem;font-size:.72rem;background:#2980b9;color:#fff;border:none;border-radius:4px;cursor:pointer;">\ud83d\udd12 Fwd Locked \u2014 click to unlock</button>';
  } else {
    h += '<button onclick="_pdKldLock(\x27fwd\x27)" style="padding:.25rem .6rem;font-size:.72rem;color:#2980b9;border:1px solid #2980b9;border-radius:4px;background:transparent;cursor:pointer;">\ud83d\udd13 Lock Fwd, vary Rev</button>';
  }
  if (locked === 'rev') {
    h += '<button onclick="_pdKldLock(null)" style="padding:.25rem .6rem;font-size:.72rem;background:#8e44ad;color:#fff;border:none;border-radius:4px;cursor:pointer;">\ud83d\udd12 Rev Locked \u2014 click to unlock</button>';
  } else {
    h += '<button onclick="_pdKldLock(\x27rev\x27)" style="padding:.25rem .6rem;font-size:.72rem;color:#8e44ad;border:1px solid #8e44ad;border-radius:4px;background:transparent;cursor:pointer;">\ud83d\udd13 Lock Rev, vary Fwd</button>';
  }
  h += '</div>';

  h += '<div style="display:flex;gap:1rem;flex-wrap:wrap;align-items:center;padding:.5rem .7rem;background:#faf8f4;border:1px solid #e8e2d8;border-radius:5px;margin-top:.5rem;">';
  if (r.insert_length > 0) {
    h += '<span style="font-size:.78rem;color:#8a7f72;">Split: <strong style="color:#4a4139;">pos ' + (r.split_position || r.insert_split || 0) + '/' + (r.insert_length || 0) + '</strong></span>';
    h += '<span style="font-size:.78rem;color:#8a7f72;">GC score: <strong style="color:#4a4139;">' + (r.split_gc_score != null ? r.split_gc_score.toFixed(2) : '—') + '</strong></span>';
  }
  if (kldEnd > kldStart) {
    h += '<span style="font-size:.78rem;color:#8a7f72;">Deleted: <strong style="color:#e74c3c;">' + (kldEnd - kldStart) + ' bp</strong></span>';
  }
  h += '<span style="font-size:.78rem;color:#8a7f72;">Product: <strong style="color:#4a4139;">' + r.product_length.toLocaleString() + ' bp</strong></span>';
  if (typeof r.heterodimer_dg === 'number') {
    var _hetC = r.heterodimer_dg < _cl.pd.criteria.dimerDgFail ? '#c0392b' : r.heterodimer_dg < _cl.pd.criteria.dimerDgWarn ? '#e67e22' : '#5b7a5e';
    var _hetBg = r.heterodimer_dg < _cl.pd.criteria.dimerDgFail ? '#fde8e8' : r.heterodimer_dg < _cl.pd.criteria.dimerDgWarn ? '#fdf2e9' : '#eef4ee';
    h += '<span style="font-size:.72rem;padding:.15rem .4rem;border-radius:3px;background:' + _hetBg + ';color:' + _hetC + ';">heterodimer \u0394G ' + r.heterodimer_dg + '</span>';
  }
  h += '<button onclick="_pdCopyBoth(\x27kld\x27)" style="margin-left:auto;padding:.3rem .6rem;font-size:.72rem;color:#5b7a5e;border:1px solid #5b7a5e;border-radius:4px;background:transparent;cursor:pointer;">\ud83d\udccb Copy Both</button>';
  h += '<button onclick="_pdGenerateProduct(\x27kld\x27)" style="padding:.3rem .6rem;font-size:.72rem;background:#8E44AD;color:#fff;border:none;border-radius:4px;cursor:pointer;" title="Generate circularised KLD product as new .gb plasmid">\ud83d\udd04 Generate Circular Product</button>';
  h += '</div>';

  // Search stats
  if (r.search_stats) {
    var ss = r.search_stats;
    h += '<div style="font-size:.66rem;color:#8a7f72;margin-top:.3rem;padding:.25rem .5rem;display:flex;gap:.8rem;flex-wrap:wrap;">';
    if (ss.algorithm === 'top_k_cross_join') {
      h += '\ud83d\udd0d <span>Top-K cross-join: <strong>' + (ss.top_m || '-') + '</strong> regions (' + (ss.lengths_per_pos || '-') + '/pos) \u00d7 <strong>' + ss.split_points + '</strong> splits</span>';
      h += '<span>\u2192 <strong>' + (ss.primer3_calls || 0).toLocaleString() + '</strong> primer3 calls</span>';
      h += '<span>\u2192 <strong>' + ss.pairs_scored.toLocaleString() + '</strong> pairs scored</span>';
      if (ss.pareto_size) h += '<span style="color:#8E44AD;font-weight:500;">' + ss.pareto_size + ' Pareto-optimal</span>';
    } else {
      h += '\ud83d\udd0d <span>Searched <strong>' + (ss.junction_pairs || 0).toLocaleString() + '</strong> junction pairs</span>';
      h += '<span>\u00d7 <strong>' + ss.split_points + '</strong> splits</span>';
      h += '<span>= <strong>' + ss.pairs_scored.toLocaleString() + '</strong> combos scored</span>';
      h += '<span>(<strong>' + ss.candidates_generated.toLocaleString() + '</strong> candidates)</span>';
    }
    if (ss.shortlist_refined) h += '<span>\u2192 top <strong>' + ss.shortlist_refined + '</strong> refined with full \u0394G</span>';
    if (ss.exhaustive) h += '<span style="color:#8E44AD;font-weight:600;">\u2714 Exhaustive</span>';
    if (ss.early_exit) h += '<span style="color:#27ae60;font-weight:600;">\u26a1 Early exit (both primers dimer \u0394G > ' + _cl.pd.criteria.dimerDgMax + ')</span>';
    h += '</div>';
  }

  // Pareto front display
  if (r.pareto_pairs && r.pareto_pairs.length > 1) {
    h += '<div style="margin-top:.5rem;border:1px solid #d5cec0;border-radius:5px;overflow:hidden;">';
    h += '<div onclick="this.nextElementSibling.style.display=this.nextElementSibling.style.display===\'none\'?\'block\':\'none\'" style="display:flex;align-items:center;justify-content:space-between;padding:.35rem .6rem;background:#f5f1eb;cursor:pointer;user-select:none;">';
    h += '<span style="font-size:.7rem;font-weight:600;color:#6b6157;letter-spacing:.04em;">\ud83c\udfaf Pareto Front \u2014 ' + r.pareto_pairs.length + ' trade-off pairs</span>';
    h += '<span style="font-size:.66rem;color:#8a7f72;">\u25BC</span></div>';
    h += '<div style="display:none;padding:.35rem .5rem;">';
    h += '<table style="width:100%;border-collapse:collapse;font-size:.68rem;color:#4a4139;">';
    h += '<thead><tr style="border-bottom:2px solid #d5cec0;">';
    h += '<th style="text-align:left;padding:.25rem .3rem;color:#8a7f72;">Label</th>';
    h += '<th style="text-align:center;padding:.25rem .3rem;">Fwd Tm</th>';
    h += '<th style="text-align:center;padding:.25rem .3rem;">Rev Tm</th>';
    h += '<th style="text-align:center;padding:.25rem .3rem;">\u0394Tm</th>';
    h += '<th style="text-align:center;padding:.25rem .3rem;">Fwd Dimer</th>';
    h += '<th style="text-align:center;padding:.25rem .3rem;">Rev Dimer</th>';
    h += '<th style="text-align:center;padding:.25rem .3rem;">Het Dimer</th>';
    h += '<th style="text-align:center;padding:.25rem .3rem;">Pos</th>';
    h += '<th style="text-align:center;padding:.25rem .3rem;">Split</th>';
    h += '<th></th>';
    h += '</tr></thead><tbody>';
    var _dW = _cl.pd.criteria.dimerDgWarn, _dF = _cl.pd.criteria.dimerDgFail;
    var labelNames = { best_overall: '\u2605 Best Overall', best_dimer: '\ud83e\uddea Best Dimer', best_heterodimer: '\ud83e\uddf2 Best Het-Dimer', best_tm_match: '\ud83c\udfaf Best Tm Match', pareto: '\u25c6 Pareto' };
    r.pareto_pairs.forEach(function(pp, pi) {
      var fDc = pp.fwd_dimer < _dF ? '#c0392b' : pp.fwd_dimer < _dW ? '#e67e22' : '#5b7a5e';
      var rDc = pp.rev_dimer < _dF ? '#c0392b' : pp.rev_dimer < _dW ? '#e67e22' : '#5b7a5e';
      var hDc = (pp.heterodimer_dg || 0) < _dF ? '#c0392b' : (pp.heterodimer_dg || 0) < _dW ? '#e67e22' : '#5b7a5e';
      var isBest = (pi === 0);
      h += '<tr style="border-bottom:1px solid #f0ebe3;' + (isBest ? 'background:#eef4ee;' : '') + '">';
      h += '<td style="padding:.25rem .3rem;font-weight:' + (isBest ? '600' : '400') + ';">' + (labelNames[pp.label] || pp.label) + '</td>';
      h += '<td style="text-align:center;padding:.25rem .3rem;">' + pp.fwd_tm + '\u00b0C</td>';
      h += '<td style="text-align:center;padding:.25rem .3rem;">' + pp.rev_tm + '\u00b0C</td>';
      h += '<td style="text-align:center;padding:.25rem .3rem;">' + pp.tm_match + '\u00b0C</td>';
      h += '<td style="text-align:center;padding:.25rem .3rem;color:' + fDc + ';font-weight:500;">' + pp.fwd_dimer + '</td>';
      h += '<td style="text-align:center;padding:.25rem .3rem;color:' + rDc + ';font-weight:500;">' + pp.rev_dimer + '</td>';
      h += '<td style="text-align:center;padding:.25rem .3rem;color:' + hDc + ';font-weight:500;">' + (typeof pp.heterodimer_dg === 'number' ? pp.heterodimer_dg : '-') + '</td>';
      h += '<td style="text-align:center;padding:.25rem .3rem;">' + pp.start + '-' + pp.end + '</td>';
      h += '<td style="text-align:center;padding:.25rem .3rem;">' + pp.split + '</td>';
      h += '<td style="text-align:right;padding:.25rem .3rem;">';
      if (!isBest) {
        h += '<button onclick="_pdKldApplyPareto(' + pi + ')" style="padding:.15rem .4rem;font-size:.62rem;color:#5b7a5e;border:1px solid #d5cec0;border-radius:3px;background:#fff;cursor:pointer;">Apply</button>';
      } else {
        h += '<span style="font-size:.6rem;color:#5b7a5e;">\u2713 active</span>';
      }
      h += '</td></tr>';
    });
    h += '</tbody></table>';
    h += '<div style="font-size:.6rem;color:#8a7f72;margin-top:.2rem;">Each row is Pareto-optimal — no other pair is better on all dimensions simultaneously.</div>';
    h += '</div></div>';
  }

  var posLabel = kldEnd > kldStart ? kldStart + '-' + kldEnd : String(kldStart);
  h += _clRenderSaveBtn([
    { seq: selFwd ? selFwd.full_seq : r.forward.full_seq, label: 'FWD KLD into ' + (_cl.parsed ? _cl.parsed.name : 'plasmid') + ' at ' + posLabel },
    { seq: selRev ? selRev.full_seq : r.reverse.full_seq, label: 'REV KLD into ' + (_cl.parsed ? _cl.parsed.name : 'plasmid') + ' at ' + posLabel },
  ]);
  h += '</div>';
  return h;
}

/* ═══════════════════════════════════════════════════════════
   SHARED PRIMER RENDERING
   ═══════════════════════════════════════════════════════════ */

// Standard primer card (no tail)
function _clRenderSinglePrimer(label, p, accentColor, copyKey, featureData) {
  var h = '';
  h += '<div style="border:1px solid #e8e2d8;border-radius:5px;overflow:hidden;margin-bottom:.5rem;border-left:3px solid ' + accentColor + ';">';
  // Header
  h += '<div style="display:flex;align-items:center;justify-content:space-between;padding:.4rem .65rem;background:#faf8f4;border-bottom:1px solid #e8e2d8;">';
  h += '<div><span style="font-weight:600;font-size:.8rem;color:#4a4139;">' + esc(label) + '</span>';
  h += '<span style="font-size:.72rem;color:#8a7f72;margin-left:.5rem;">' + p.length + 'bp \u00b7 Tm ' + p.tm + '\u00b0C \u00b7 GC ' + p.gc_percent + '%</span></div>';
  h += '<div style="display:flex;gap:.3rem;">';
  if (featureData) {
    var stashIdx = window._featStash.length;
    window._featStash.push(featureData);
    h += '<button onclick="_clAddAsFeature(' + stashIdx + ')" style="padding:.2rem .45rem;font-size:.68rem;color:#4682B4;border:1px solid #d5cec0;border-radius:3px;background:#fff;cursor:pointer;" title="Add as annotation">\u2795 Feature</button>';
  }
  h += '<button onclick="_pdCopy(\x27' + esc(copyKey) + '\x27)" style="padding:.2rem .45rem;font-size:.68rem;color:#5b7a5e;border:1px solid #d5cec0;border-radius:3px;background:#fff;cursor:pointer;">Copy</button>';
  h += '<button onclick="_pdShowAddPrimerModal(\x27' + esc(p.seq) + '\x27,\x27' + esc(p.name + ' ' + (_cl.parsed ? _cl.parsed.name : '')) + '\x27)" style="padding:.2rem .45rem;font-size:.68rem;color:#4682B4;border:1px solid #d5cec0;border-radius:3px;background:#fff;cursor:pointer;" title="Add to DNA Manager primers list">\u2795 List</button>';
  h += '</div></div>';
  // Sequence
  h += '<div style="padding:.4rem .65rem;font-family:\'SF Mono\',Monaco,Consolas,monospace;font-size:.78rem;color:#4a4139;word-break:break-all;line-height:1.6;">' + esc(p.seq) + '</div>';
  // Quality checks
  if (p.quality && p.quality.length > 0) {
    h += '<div style="padding:.35rem .65rem;border-top:1px solid #f0ebe3;display:flex;flex-wrap:wrap;gap:.3rem .8rem;">';
    p.quality.forEach(function(q) {
      var icon = q.level === 'pass' ? '\u2705' : q.level === 'warn' ? '\u26a0\ufe0f' : '\u274c';
      var color = q.level === 'pass' ? '#5b7a5e' : q.level === 'warn' ? '#b8860b' : '#c0392b';
      h += '<span style="font-size:.68rem;color:' + color + ';">' + icon + ' <strong>' + esc(q.rule) + '</strong> ' + esc(q.detail) + '</span>';
    });
    h += '</div>';
  }
  h += '</div>';
  return h;
}

// Tailed primer card (for KLD — shows tail + annealing split)
// selectInfo: optional { direction: 'fwd'|'rev', selectedIdx: N } for clickable row selection
function _clRenderTailedPrimer(label, p, accentColor, copyKey, featureData, selectInfo) {
  // Show selected primer (KLD uses explicit selectInfo, others use generic copyKey store)
  var displayPrimer = p;
  var _genSelIdx = selectInfo ? selectInfo.selectedIdx : ((window._adPrimerSel && window._adPrimerSel[copyKey]) || 0);
  if (_genSelIdx > 0 && p.alternatives) {
    var allOpts = [p].concat(p.alternatives);
    if (allOpts[_genSelIdx]) displayPrimer = allOpts[_genSelIdx];
  }

  var h = '';
  h += '<div style="border:1px solid #e8e2d8;border-radius:5px;overflow:hidden;margin-bottom:.5rem;border-left:3px solid ' + accentColor + ';">';
  h += '<div style="display:flex;align-items:center;justify-content:space-between;padding:.4rem .65rem;background:#faf8f4;border-bottom:1px solid #e8e2d8;">';
  h += '<div><span style="font-weight:600;font-size:.8rem;color:#4a4139;">' + esc(label) + '</span>';
  h += '<span style="font-size:.72rem;color:#8a7f72;margin-left:.5rem;">' + displayPrimer.length + 'bp \u00b7 Tm ' + displayPrimer.tm + '\u00b0C \u00b7 GC ' + displayPrimer.gc_percent + '%</span>';
  // Show dimer/hairpin badges if data is present
  if (typeof displayPrimer.homodimer_dg === 'number') {
    var _dWarn = _cl.pd.criteria.dimerDgWarn, _dFail = _cl.pd.criteria.dimerDgFail;
    var dimerColor = displayPrimer.homodimer_dg < _dFail ? '#c0392b' : displayPrimer.homodimer_dg < _dWarn ? '#e67e22' : '#5b7a5e';
    var _dimerTmStr = typeof displayPrimer.homodimer_tm === 'number' ? ' Tm ' + displayPrimer.homodimer_tm + '\u00b0' : '';
    h += '<span style="font-size:.66rem;margin-left:.4rem;padding:.1rem .35rem;border-radius:3px;background:' + (displayPrimer.homodimer_dg < _dFail ? '#fde8e8' : displayPrimer.homodimer_dg < _dWarn ? '#fdf2e9' : '#eef4ee') + ';color:' + dimerColor + ';">dimer \u0394G ' + displayPrimer.homodimer_dg + _dimerTmStr + '</span>';
  }
  if (displayPrimer.hairpin) {
    h += '<span style="font-size:.66rem;margin-left:.3rem;padding:.1rem .35rem;border-radius:3px;background:#fde8e8;color:#c0392b;">hairpin</span>';
  }
  // Off-target badge
  if (displayPrimer.off_target_count > 0) {
    h += '<span style="font-size:.66rem;margin-left:.3rem;padding:.1rem .35rem;border-radius:3px;background:#fde8e8;color:#c0392b;">\u26a0 ' + displayPrimer.off_target_count + ' off-target</span>';
  }
  // 3' GC clamp badge
  var _dpSeq = (displayPrimer.full_seq || displayPrimer.annealing || '').toUpperCase();
  if (_dpSeq.length >= 2) {
    var _dp2 = _dpSeq.slice(-2);
    var _dpGc = (_dp2.match(/[GC]/g) || []).length;
    if (_dpGc === 0) {
      h += '<span style="font-size:.66rem;margin-left:.3rem;padding:.1rem .35rem;border-radius:3px;background:#fde8e8;color:#c0392b;">no 3\u2032 clamp (' + _dp2 + ')</span>';
    } else {
      h += '<span style="font-size:.66rem;margin-left:.3rem;padding:.1rem .35rem;border-radius:3px;background:#eef4ee;color:#5b7a5e;">3\u2032 ' + _dp2 + '</span>';
    }
  }
  h += '</div>';
  h += '<div style="display:flex;gap:.3rem;">';
  if (featureData) {
    var stashIdx = window._featStash.length;
    window._featStash.push(featureData);
    h += '<button onclick="_clAddAsFeature(' + stashIdx + ')" style="padding:.2rem .45rem;font-size:.68rem;color:#4682B4;border:1px solid #d5cec0;border-radius:3px;background:#fff;cursor:pointer;" title="Add as annotation">\u2795 Feature</button>';
  }
  h += '<button onclick="_pdCopy(\x27' + esc(copyKey) + '\x27)" style="padding:.2rem .45rem;font-size:.68rem;color:#5b7a5e;border:1px solid #d5cec0;border-radius:3px;background:#fff;cursor:pointer;">Copy</button>';
  h += '<button onclick="_pdShowAddPrimerModal(\x27' + esc(displayPrimer.full_seq) + '\x27,\x27' + esc(p.name + ' KLD ' + (_cl.parsed ? _cl.parsed.name : '')) + '\x27)" style="padding:.2rem .45rem;font-size:.68rem;color:#4682B4;border:1px solid #d5cec0;border-radius:3px;background:#fff;cursor:pointer;" title="Add to DNA Manager primers list">\u2795 List</button>';
  h += '</div></div>';
  h += '<div style="padding:.45rem .65rem;font-family:\'SF Mono\',Monaco,Consolas,monospace;font-size:.78rem;line-height:1.7;">';
  h += '<div style="display:flex;align-items:baseline;gap:.4rem;"><span style="font-size:.62rem;color:#8a7f72;min-width:55px;text-align:right;">5\u2032 tail:</span><span style="color:' + accentColor + ';word-break:break-all;">' + esc(displayPrimer.tail) + '</span><span style="font-size:.62rem;color:#8a7f72;">(' + displayPrimer.tail.length + 'bp)</span></div>';
  h += '<div style="display:flex;align-items:baseline;gap:.4rem;"><span style="font-size:.62rem;color:#8a7f72;min-width:55px;text-align:right;">anneal:</span><span style="color:#4a4139;font-weight:500;word-break:break-all;">' + esc(displayPrimer.annealing) + '</span><span style="font-size:.62rem;color:#8a7f72;">(' + displayPrimer.annealing.length + 'bp)</span></div>';
  h += '<div style="display:flex;align-items:baseline;gap:.4rem;margin-top:.25rem;padding-top:.25rem;border-top:1px solid #f0ebe3;"><span style="font-size:.62rem;color:#8a7f72;min-width:55px;text-align:right;">full:</span><span style="word-break:break-all;"><span style="color:' + accentColor + ';">' + esc(displayPrimer.tail) + '</span><span style="color:#4a4139;font-weight:600;">' + esc(displayPrimer.annealing) + '</span></span></div>';
  h += '</div>';

  // Alternatives section
  if (p.alternatives && p.alternatives.length > 0) {
    var altKey = copyKey + '-alts';
    var isCollapsed = !!window._altExpanded[altKey];  // inverted: starts expanded, click to collapse
    var selIdx = selectInfo ? selectInfo.selectedIdx : ((window._adPrimerSel && window._adPrimerSel[copyKey]) || 0);
    h += '<div style="border-top:1px solid #e8e2d8;">';
    h += '<button onclick="_adToggleAlts(\x27' + esc(altKey) + '\x27)" style="display:flex;align-items:center;gap:.3rem;width:100%;padding:.35rem .65rem;font-size:.72rem;color:#5b7a5e;border:none;background:#eef4ee;cursor:pointer;text-align:left;font-weight:500;">';
    h += '<span style="font-size:.6rem;">' + (isCollapsed ? '\u25B6' : '\u25BC') + '</span>';
    h += (p.alternatives.length + 1) + ' primer options \u2014 click to select';
    h += '</button>';
    if (!isCollapsed) {
      h += '<div style="padding:.4rem .65rem .5rem;background:#faf8f4;">';
      h += '<table style="width:100%;border-collapse:collapse;font-size:.72rem;">';
      h += '<thead><tr style="border-bottom:2px solid #d5cec0;">';
      h += '<th style="text-align:left;padding:.3rem .3rem;color:#4a4139;font-weight:600;">Annealing</th>';
      h += '<th style="text-align:center;padding:.3rem .3rem;color:#4a4139;font-weight:600;">Len</th>';
      h += '<th style="text-align:center;padding:.3rem .3rem;color:#4a4139;font-weight:600;">Tm</th>';
      h += '<th style="text-align:center;padding:.3rem .3rem;color:#4a4139;font-weight:600;">GC%</th>';
      h += '<th style="text-align:center;padding:.3rem .3rem;color:#4a4139;font-weight:600;">Dimer \u0394G</th>';
      h += '<th style="text-align:center;padding:.3rem .3rem;color:#4a4139;font-weight:600;">Hairpin</th>';
      h += '<th style="text-align:center;padding:.3rem .3rem;color:#4a4139;font-weight:600;">Off-target</th>';
      h += '<th style="text-align:center;padding:.3rem .3rem;color:#4a4139;font-weight:600;">3\u2032 Clamp</th>';
      h += '<th style="text-align:center;padding:.3rem .3rem;color:#4a4139;font-weight:600;">Score</th>';
      h += '<th style="text-align:right;padding:.3rem .3rem;"></th>';
      h += '</tr></thead><tbody>';
      // Recommended (current) primer as first row
      var allOptions = [p].concat(p.alternatives);
      allOptions.forEach(function(opt, oi) {
        var isRec = (oi === 0);
        var isSel = (oi === selIdx);
        var dimerC = opt.homodimer_dg < _cl.pd.criteria.dimerDgFail ? '#c0392b' : opt.homodimer_dg < _cl.pd.criteria.dimerDgWarn ? '#e67e22' : '#5b7a5e';
        var rowBg = isSel ? 'background:#dbeafe;' : isRec ? 'background:#eef4ee;' : '';
        var rowCursor = (selectInfo || p.alternatives) ? 'cursor:pointer;' : '';
        var rowClick = selectInfo
          ? ' onclick="_pdKldSelectPrimer(\x27' + selectInfo.direction + '\x27,' + oi + ')"'
          : (p.alternatives ? ' onclick="_adSelectPrimer(\x27' + esc(copyKey) + '\x27,' + oi + ')"' : '');
        h += '<tr style="border-bottom:1px solid #f0ebe3;' + rowBg + rowCursor + '"' + rowClick + '>';
        h += '<td style="padding:.3rem .3rem;font-family:\'SF Mono\',Monaco,Consolas,monospace;word-break:break-all;max-width:180px;overflow:hidden;text-overflow:ellipsis;" title="' + esc(opt.annealing) + '">';
        if (isSel) h += '<span style="font-size:.6rem;background:#2563eb;color:#fff;padding:.1rem .25rem;border-radius:2px;margin-right:.3rem;">\u25C9</span>';
        else if (isRec) h += '<span style="font-size:.6rem;background:#5b7a5e;color:#fff;padding:.1rem .25rem;border-radius:2px;margin-right:.3rem;">\u2605</span>';
        h += esc(opt.annealing.length > 22 ? opt.annealing.slice(0, 22) + '\u2026' : opt.annealing) + '</td>';
        h += '<td style="text-align:center;padding:.3rem .3rem;">' + opt.length + '</td>';
        h += '<td style="text-align:center;padding:.3rem .3rem;font-weight:' + (isSel ? '600' : '400') + ';">' + opt.tm + '\u00b0C</td>';
        h += '<td style="text-align:center;padding:.3rem .3rem;">' + opt.gc_percent + '%</td>';
        h += '<td style="text-align:center;padding:.3rem .3rem;color:' + dimerC + ';font-weight:500;">' + (typeof opt.homodimer_dg === 'number' ? opt.homodimer_dg : '-') + (typeof opt.homodimer_tm === 'number' ? '<br><span style="font-size:.58rem;color:#8a7f72;font-weight:400;">Tm ' + opt.homodimer_tm + '\u00b0</span>' : '') + '</td>';
        h += '<td style="text-align:center;padding:.3rem .3rem;">' + (opt.hairpin ? '\u26a0\ufe0f' : '\u2705') + '</td>';
        // Off-target count
        var _otCount = opt.off_target_count || 0;
        var _otColor = _otCount > 0 ? '#c0392b' : '#5b7a5e';
        var _otBg = _otCount > 0 ? '#fde8e8' : '#eef4ee';
        h += '<td style="text-align:center;padding:.3rem .3rem;"><span style="font-size:.66rem;padding:.1rem .3rem;border-radius:3px;background:' + _otBg + ';color:' + _otColor + ';font-weight:600;">' + (_otCount > 0 ? '\u26a0 ' + _otCount : '\u2705') + '</span></td>';
        // 3' GC clamp: show last 2 bases with color
        var _clampSeq = (opt.full_seq || opt.annealing || '').toUpperCase();
        var _last2 = _clampSeq.length >= 2 ? _clampSeq.slice(-2) : '--';
        var _gcIn2 = (_last2.match(/[GC]/g) || []).length;
        var _clampColor = _gcIn2 === 0 ? '#c0392b' : '#5b7a5e';
        var _clampBg = _gcIn2 === 0 ? '#fde8e8' : '#eef4ee';
        h += '<td style="text-align:center;padding:.3rem .3rem;"><span style="font-family:\'SF Mono\',monospace;font-size:.66rem;padding:.1rem .3rem;border-radius:3px;background:' + _clampBg + ';color:' + _clampColor + ';font-weight:600;">' + _last2 + '</span></td>';
        h += '<td style="text-align:center;padding:.3rem .3rem;color:#8a7f72;">' + (typeof opt.score === 'number' ? opt.score : '-') + '</td>';
        h += '<td style="text-align:right;padding:.3rem .3rem;"><button onclick="event.stopPropagation();navigator.clipboard.writeText(\x27' + esc(opt.full_seq) + '\x27).then(function(){toast(\x27Primer copied\x27)})" style="padding:.15rem .4rem;font-size:.66rem;color:#5b7a5e;border:1px solid #d5cec0;border-radius:3px;background:#fff;cursor:pointer;">Copy</button></td>';
        h += '</tr>';
      });
      h += '</tbody></table>';
      h += '<div style="font-size:.64rem;color:#8a7f72;margin-top:.3rem;">\u25C9 = selected \u00b7 \u2605 = recommended (lowest score is best) \u00b7 Dimer \u0394G: green > ' + _cl.pd.criteria.dimerDgWarn + ', amber ' + _cl.pd.criteria.dimerDgWarn + ' to ' + _cl.pd.criteria.dimerDgFail + ', red < ' + _cl.pd.criteria.dimerDgFail + ' kcal/mol</div>';
      h += '</div>';
    }
    h += '</div>';
  }

  h += '</div>';
  return h;
}

// Save button
function _clRenderSaveBtn(items) {
  var h = '<div style="margin-top:.6rem;display:flex;justify-content:flex-end;">';
  h += '<button onclick="_pdSavePrimers()" style="padding:.4rem .8rem;font-size:.78rem;font-weight:500;background:#5b7a5e;color:#fff;border:none;border-radius:4px;cursor:pointer;' + (_cl.pd.saving ? 'opacity:.6;pointer-events:none;' : '') + '">' + (_cl.pd.saving ? 'Saving\u2026' : '\ud83d\udcbe Save to DNA Manager') + '</button>';
  h += '</div>';
  // Stash save items for the handler
  window._pdSaveItems = items;
  return h;
}

/* ═══════════════════════════════════════════════════════════
   ACTION HANDLERS
   ═══════════════════════════════════════════════════════════ */

function _pdToggle() { _cl.pd.expanded = !_cl.pd.expanded; _clRender(); }
function _pdSetMode(m) {
  _cl.pd.mode = m;
  _clRender();
  setTimeout(function() { _clRenderSeqViz(); }, 50);
}

// ── Custom
function _pdCustomSet(field, val) {
  // Discrete toggles (button clicks) need an immediate full re-render so the
  // selected state in the UI reflects the new value. Text inputs use a debounced
  // SeqViz-only refresh to avoid stealing focus mid-typing.
  if (field === 'direction' || field === 'tailOrientation') {
    _cl.pd.custom[field] = val;
    _clRender();
    setTimeout(function() { _clRenderSeqViz(); }, 50);
    return;
  }
  _cl.pd.custom[field] = val;
  clearTimeout(window._pdCustomTimer);
  window._pdCustomTimer = setTimeout(function() { _clRenderSeqViz(); }, 300);
}

function _pdCustomDesign() {
  var c = _cl.pd.custom;
  if (!_cl.parsed) { toast('Load a sequence first', true); return; }
  var s = parseInt(c.start, 10), e = parseInt(c.end, 10);
  if (isNaN(s) || isNaN(e) || s < 0 || e <= s) { toast('Enter valid start and end positions', true); return; }
  c.designing = true; c.result = null; _clRender();
  api('POST', '/api/cloning/evaluate-primer', {
    template_seq: _cl.parsed.seq, start: s, end: e, direction: c.direction, tail: c.tail || '', tail_orientation: c.tailOrientation || 'product'
  }).then(function(data) {
    c.designing = false; c.result = data; _clRender();
    setTimeout(function() { _clRenderSeqViz(); }, 50);
  }).catch(function(err) { c.designing = false; toast('Error: ' + (err.message || err), true); _clRender(); });
}

// ── PCR
function _pdPcrSet(field, val) {
  _cl.pd.pcr[field] = field === 'tmTarget' ? parseInt(val, 10) || 62 : val;
  clearTimeout(window._pdPcrTimer);
  window._pdPcrTimer = setTimeout(function() { _clRenderSeqViz(); }, 300);
}

function _pdPcrDesign() {
  var p = _cl.pd.pcr;
  if (!_cl.parsed) { toast('Load a sequence first', true); return; }
  var ts = parseInt(p.targetStart, 10), te = parseInt(p.targetEnd, 10);
  if (isNaN(ts) || isNaN(te) || ts < 0 || te <= ts) { toast('Enter valid target start and end', true); return; }
  p.designing = true; p.result = null; _clRender();
  api('POST', '/api/cloning/design-pcr-primers', {
    template_seq: _cl.parsed.seq, target_start: ts, target_end: te, tm_target: p.tmTarget, criteria: _pdCriteriaPayload()
  }).then(function(data) {
    p.designing = false; p.result = data; _clRender();
    setTimeout(function() { _clRenderSeqViz(); }, 50);
  }).catch(function(err) { p.designing = false; toast('Error: ' + (err.message || err), true); _clRender(); });
}

// ── Sequencing
function _pdSeqSet(field, val) {
  if (field === 'readLen' || field === 'tmTarget') { _cl.pd.seq[field] = parseInt(val, 10) || (field === 'readLen' ? 900 : 62); }
  else { _cl.pd.seq[field] = val; }
}

function _pdSeqDesign() {
  var s = _cl.pd.seq;
  if (!_cl.parsed) { toast('Load a sequence first', true); return; }
  var rs = parseInt(s.regionStart, 10), re = parseInt(s.regionEnd, 10);
  if (isNaN(rs) || isNaN(re) || rs < 0 || re <= rs) { toast('Enter valid region start and end', true); return; }
  s.designing = true; s.result = null; _clRender();
  api('POST', '/api/cloning/design-seq-primers', {
    template_seq: _cl.parsed.seq, region_start: rs, region_end: re, read_length: s.readLen, tm_target: s.tmTarget, criteria: _pdCriteriaPayload()
  }).then(function(data) {
    s.designing = false; s.result = data; _clRender();
    setTimeout(function() { _clRenderSeqViz(); }, 50);
  }).catch(function(err) { s.designing = false; toast('Error: ' + (err.message || err), true); _clRender(); });
}

  function _pdKldSet(field, val) {
  // 1. Update the value in state
  _cl.pd.kld[field] = val;

  // 2. Auto-sync: If user sets Start but hasn't touched End, keep them the same (insertion mode)
  if (field === 'startPos' && (!_cl.pd.kld.endPos || _cl.pd.kld.endPos === '')) {
    _cl.pd.kld.endPos = val;
  }

  // Clear exhaustive if optimize is turned off
  if (field === 'optimize' && !val) {
    _cl.pd.kld.exhaustive = false;
  }

  // Re-render UI when toggles change (so exhaustive checkbox appears/disappears)
  if (field === 'optimize' || field === 'exhaustive') {
    _clRender();
  }

  // 3. Map Refresh: If start or end positions change, update the SeqViz map highlights
  if (field === 'startPos' || field === 'endPos' || field === 'optimize' || field === 'exhaustive') {
    clearTimeout(window._pdKldTimer);
    window._pdKldTimer = setTimeout(function() { 
      _seqVizForceRefresh();
      _clRenderSeqViz(); 
    }, 300);
  }

  // 4. Input Refresh: If the insert sequence changes, re-render the UI 
  // (we keep focus on the textarea so typing isn't interrupted)
  if (field === 'insertSeq') {
    clearTimeout(window._pdKldInsTimer);
    window._pdKldInsTimer = setTimeout(function() { 
      _clRender(); 
      var ta = document.getElementById('cl-kld-insert-ta'); 
      if (ta) {
        ta.focus();
        ta.selectionStart = ta.selectionEnd = ta.value.length; // Move cursor to end
      }
    }, 400);
  }
}
  function _pdCriteria(field, val) {
    if (field === 'penalizeHairpin') {
      _cl.pd.criteria[field] = !!val;
    } else {
      _cl.pd.criteria[field] = parseFloat(val);
    }
  }
  function _pdCriteriaReset() {
    _cl.pd.criteria = {
      dimerDgMax: -6, dimerDgWarn: -6, dimerDgFail: -9,
      tmDeviation: 3, gcMin: 40, gcMax: 60, penalizeHairpin: true,
      gcClampWeight: 6, junctionGcWeight: 5
    };
    _clRender();
  }
  function _pdCriteriaPayload() {
    var c = _cl.pd.criteria;
    return {
      dimer_dg_max: parseFloat(c.dimerDgMax) || -6,
      dimer_dg_warn: parseFloat(c.dimerDgWarn) || -6,
      dimer_dg_fail: parseFloat(c.dimerDgFail) || -9,
      tm_deviation: parseFloat(c.tmDeviation) || 3,
      gc_min: parseFloat(c.gcMin) || 40,
      gc_max: parseFloat(c.gcMax) || 60,
      penalize_hairpin: !!c.penalizeHairpin,
      gc_clamp_weight: parseFloat(c.gcClampWeight) || 6,
      junction_gc_weight: parseFloat(c.junctionGcWeight) || 5
    };
  }
  function _pdKldDesign() {
  var k = _cl.pd.kld;
  if (!_cl.parsed) { toast('Load a plasmid first', true); return; }

  // 1. Get and Validate Start/End positions
  var s = parseInt(k.startPos, 10);
  var e = parseInt(k.endPos || k.startPos, 10);
  
  if (isNaN(s) || s < 0 || s >= _cl.parsed.length) { 
    toast('Enter a valid Start Position', true); return; 
  }
  if (isNaN(e) || e < 0 || e >= _cl.parsed.length) { 
    toast('Enter a valid End Position', true); return; 
  }

  var insert = _clCleanSeq(k.insertSeq || "");
  var isOpt = !!k.optimize;
  var isExhaustive = isOpt && !!k.exhaustive;

  // 2. Exhaustive confirmation popup
  if (isExhaustive) {
    var range = Math.abs(e - s) + 1;
    var splits = insert.length > 0 ? insert.length + 1 : 1;
    var totalScans = range * splits * 2;
    var estSec = Math.ceil(totalScans / 400);
    if (!confirm(
      'Exhaustive: full primer3 \u0394G at every position during scan.\n\n' +
      '\u2022 ' + range + ' positions \u00d7 ' + splits + ' splits \u00d7 2 passes = ' + totalScans.toLocaleString() + ' full analyses\n' +
      '\u2022 Estimated: ~' + (estSec < 60 ? estSec + 's' : Math.ceil(estSec/60) + ' min') + ' (will exit early if good primers found)\n\n' +
      'Standard optimize uses fast palindrome scoring instead \u2014 try that first.\n\n' +
      'Continue?'
    )) return;
  }

  // 3. UI State
  k.designing = true; 
  k.result = null;
  k._lastError = null;
  k.selectedFwdIdx = 0;
  k.selectedRevIdx = 0;
  clearInterval(window._kldPollIv);
  _clRender();

  // 4. Animate progress bar
  var range = Math.abs(e - s) + 1;
  var splits = insert.length > 0 ? insert.length + 1 : 1;
  var baselineCalls = splits * 2;
  var scanCalls = isOpt ? range * splits * 2 : 0;
  var refineCalls = isOpt ? 100 : 0;
  var estMs;
  if (isExhaustive) {
    // Full analysis everywhere — much slower
    estMs = Math.max(5000, Math.ceil((baselineCalls + scanCalls) / 400 * 1000));
  } else {
    estMs = Math.max(2000, Math.ceil((baselineCalls / 400 + scanCalls / 4000 + refineCalls / 400) * 1000));
  }
  var progressStart = Date.now();
  var progressMessages = isExhaustive
    ? ['Running baseline analysis\u2026', 'Pre-ranking annealing regions\u2026', 'Evaluating homodimer stability\u2026', 'Cross-joining top-K pairs\u2026', 'Building Pareto front\u2026', 'Finalising best primers\u2026']
    : ['Running baseline analysis\u2026', 'Pre-ranking annealing regions\u2026', 'Evaluating primer pairs\u2026', 'Cross-joining top candidates\u2026', 'Building Pareto front\u2026', 'Final selection\u2026'];

  window._kldProgressIv = setInterval(function() {
    var elapsed = Date.now() - progressStart;
    var pct = 95 * (1 - Math.exp(-elapsed / (estMs * 0.7)));
    var bar = document.getElementById('cl-kld-progress-bar');
    var txt = document.getElementById('cl-kld-progress-text');
    if (bar) bar.style.width = pct.toFixed(1) + '%';
    if (txt) {
      var msgIdx = Math.min(Math.floor(pct / 18), progressMessages.length - 1);
      var elapsedSec = Math.floor(elapsed / 1000);
      if (elapsed < estMs) {
        var secLeft = Math.max(1, Math.ceil((estMs - elapsed) / 1000));
        txt.textContent = progressMessages[msgIdx] + ' (~' + secLeft + 's remaining)';
      } else {
        txt.textContent = progressMessages[msgIdx] + ' (' + elapsedSec + 's elapsed, still working\u2026)';
      }
    }
  }, 200);

  // 5. API Call
  var apiBody = {
    template_seq: _cl.parsed.sequence || _cl.parsed.seq,
    insert_seq: insert,
    start_pos: s,
    end_pos: e,
    optimize: isOpt,
    exhaustive: isExhaustive,
    annealing_tm_target: parseInt(k.tmTarget, 10) || 62,
    max_primer_length: parseInt(k.maxLen, 10) || 60,
    mg_conc: parseFloat(k.mgConc) || 1.5,
    criteria: _pdCriteriaPayload()
  };

  function _kldDone(data) {
    clearInterval(window._kldProgressIv);
    clearInterval(window._kldPollIv);
    k.designing = false;
    k.result = data;
    _clRender();
    setTimeout(function() { _clRenderSeqViz(); }, 50);
  }

  function _kldFail(msg) {
    clearInterval(window._kldProgressIv);
    clearInterval(window._kldPollIv);
    k.designing = false;
    console.error('[KLD] Design failed:', msg);
    k._lastError = msg;
    _clRender();
    setTimeout(function() { toast('KLD Error: ' + msg, true); }, 100);
  }

  if (isOpt) {
    // ── Async: submit job, poll for result (avoids Cloudflare timeout)
    api('POST', '/api/cloning/design-kld-primers-async', apiBody).then(function(resp) {
      var jobId = resp.job_id;
      if (!jobId) { _kldFail('No job ID returned'); return; }

      // Stop the client-side progress animation, switch to server-driven
      clearInterval(window._kldProgressIv);

      window._kldPollIv = setInterval(function() {
        api('GET', '/api/cloning/job/' + jobId).then(function(job) {
          var bar = document.getElementById('cl-kld-progress-bar');
          var txt = document.getElementById('cl-kld-progress-text');
          if (bar) bar.style.width = job.progress + '%';
          if (txt) txt.textContent = (job.message || 'Working\u2026') + ' (' + job.elapsed + 's)';

          if (job.status === 'done') {
            _kldDone(job.result);
          } else if (job.status === 'error') {
            _kldFail(job.error || 'Background job failed');
          }
        }).catch(function(err) {
          // If 404, the job expired or server restarted — stop polling
          if (err && (err.status === 404 || (err.message && err.message.indexOf('404') !== -1) || (err.detail && err.detail.indexOf('not found') !== -1))) {
            _kldFail('Job expired or server restarted \u2014 please re-run');
          }
          // Otherwise network blip — keep trying
        });
      }, 2000);

    }).catch(function(err) {
      _kldFail(err.message || err.detail || JSON.stringify(err) || 'Failed to submit job');
    });

  } else {
    // ── Sync: direct request (no optimize = fast baseline only)
    api('POST', '/api/cloning/design-kld-primers', apiBody).then(function(data) {
      _kldDone(data);
    }).catch(function(err) {
      _kldFail(err.message || err.detail || JSON.stringify(err) || 'Unknown error');
    });
  }
}

// ── KLD apply Pareto-optimal pair
function _pdKldApplyPareto(idx) {
  var r = _cl.pd.kld.result;
  if (!r || !r.pareto_pairs || !r.pareto_pairs[idx]) return;
  var pp = r.pareto_pairs[idx];
  // Set positions to this Pareto pair and re-run baseline (no optimize)
  _cl.pd.kld.startPos = String(pp.start);
  _cl.pd.kld.endPos = String(pp.end);
  _cl.pd.kld.optimize = false;
  _cl.pd.kld.exhaustive = false;
  toast('Applying ' + (pp.label || 'Pareto') + ' pair at ' + pp.start + '-' + pp.end + ' — re-designing\u2026', false);
  _clRender();
  setTimeout(function() { _pdKldDesign(); }, 100);
}

// ── KLD lock primer (fix one, re-optimize the other)
function _pdKldLock(direction) {
  _cl.pd.kld.lockedPrimer = direction; // 'fwd', 'rev', or null
  if (direction && _cl.pd.kld.result) {
    // When locking, constrain the range to the current result's positions
    var r = _cl.pd.kld.result;
    if (direction === 'fwd') {
      // Lock fwd at end_used — user can now vary startPos to move rev
      _cl.pd.kld.endPos = String(r.end_used);
      toast('Forward primer locked at position ' + r.end_used + ' \u2014 adjust Start Position to move reverse primer', false);
    } else {
      // Lock rev at start_used — user can now vary endPos to move fwd
      _cl.pd.kld.startPos = String(r.start_used);
      toast('Reverse primer locked at position ' + r.start_used + ' \u2014 adjust End Position to move forward primer', false);
    }
  }
  _clRender();
}

// ── KLD primer selection (click alternative to show on map)
function _pdKldSelectPrimer(direction, idx) {
  if (direction === 'fwd') {
    _cl.pd.kld.selectedFwdIdx = idx;
  } else {
    _cl.pd.kld.selectedRevIdx = idx;
  }
  _clRender();
  setTimeout(function() { _clRenderSeqViz(); }, 50);
}

// Helper: get the currently selected KLD primer for a direction
function _pdKldGetSelected(direction) {
  var r = _cl.pd.kld.result;
  if (!r) return null;
  var primer = direction === 'fwd' ? r.forward : r.reverse;
  var idx = direction === 'fwd' ? _cl.pd.kld.selectedFwdIdx : _cl.pd.kld.selectedRevIdx;
  if (idx === 0) return primer; // best/recommended
  var allOptions = [primer].concat(primer.alternatives || []);
  return allOptions[idx] || primer;
}

// ── Copy
function _pdCopy(key) {
  var seq = '';
  if (key === 'custom' && _cl.pd.custom.result) seq = _cl.pd.custom.result.full_seq || _cl.pd.custom.result.primer_seq;
  else if (key === 'pcr-fwd' && _cl.pd.pcr.result) seq = _cl.pd.pcr.result.forward.seq;
  else if (key === 'pcr-rev' && _cl.pd.pcr.result) seq = _cl.pd.pcr.result.reverse.seq;
  else if (key === 'kld-fwd' && _cl.pd.kld.result) { var sp = _pdKldGetSelected('fwd'); seq = sp ? sp.full_seq : ''; }
  else if (key === 'kld-rev' && _cl.pd.kld.result) { var sp2 = _pdKldGetSelected('rev'); seq = sp2 ? sp2.full_seq : ''; }
  else if (key.indexOf('seq-') === 0 && _cl.pd.seq.result) {
    var idx = parseInt(key.replace('seq-', ''), 10) - 1;
    if (_cl.pd.seq.result.primers[idx]) seq = _cl.pd.seq.result.primers[idx].seq;
  }
  else if (key.indexOf('ad-') === 0) {
    _adCopyPrimer(key);
    return;
  }
  if (seq) { navigator.clipboard.writeText(seq).then(function() { toast('Primer copied'); }); }
}

function _pdCopyBoth(mode) {
  var text = '';
  if (mode === 'pcr' && _cl.pd.pcr.result) {
    var r = _cl.pd.pcr.result;
    text = 'Forward: ' + r.forward.seq + '\nReverse: ' + r.reverse.seq;
  } else if (mode === 'kld' && _cl.pd.kld.result) {
    var sf = _pdKldGetSelected('fwd');
    var sr = _pdKldGetSelected('rev');
    text = 'Forward: ' + (sf ? sf.full_seq : '') + '\nReverse: ' + (sr ? sr.full_seq : '');
  } else if (mode === 'seq' && _cl.pd.seq.result) {
    text = _cl.pd.seq.result.primers.map(function(p) { return 'Seq#' + p.index + ' (pos ' + p.position + '): ' + p.seq; }).join('\n');
  }
  if (text) { navigator.clipboard.writeText(text).then(function() { toast('Primers copied'); }); }
}

// ── Add Primer to List modal
function _pdShowAddPrimerModal(seq, useDesc) {
  // Remove existing modal if any
  var existing = document.getElementById('cl-add-primer-modal');
  if (existing) existing.remove();

  var overlay = document.createElement('div');
  overlay.id = 'cl-add-primer-modal';
  overlay.style.cssText = 'position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(60,52,42,.35);display:flex;align-items:center;justify-content:center;z-index:999;';
  overlay.onclick = function(e) { if (e.target === overlay) overlay.remove(); };

  var modal = document.createElement('div');
  modal.style.cssText = 'background:#faf8f4;border:1px solid #d5cec0;border-radius:8px;padding:1.2rem 1.5rem;max-width:480px;width:90vw;box-shadow:0 8px 30px rgba(60,52,42,.18);';

  var lbl = 'display:block;font-size:.68rem;letter-spacing:.08em;text-transform:uppercase;color:#8a7f72;font-weight:600;margin-bottom:.2rem;margin-top:.6rem;';
  var inp = 'width:100%;box-sizing:border-box;padding:.35rem .5rem;border:1px solid #d5cec0;border-radius:4px;font-size:.82rem;background:#fff;color:#4a4139;';

  var h = '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:.3rem;">';
  h += '<span style="font-size:.9rem;font-weight:600;color:#4a4139;">\u2795 Add Primer to List</span>';
  h += '<span onclick="document.getElementById(\'cl-add-primer-modal\').remove()" style="cursor:pointer;color:#8a7f72;font-size:1.2rem;line-height:1;">\u00d7</span>';
  h += '</div>';

  h += '<label style="' + lbl + '">Name</label>';
  h += '<input id="cl-apm-name" style="' + inp + '" placeholder="e.g. MR42" value="" />';

  h += '<label style="' + lbl + '">Sequence</label>';
  h += '<input id="cl-apm-seq" style="' + inp + 'font-family:\'SF Mono\',Monaco,Consolas,monospace;" value="' + (seq || '').replace(/"/g, '&quot;') + '" />';

  h += '<label style="' + lbl + '">Use / Description</label>';
  h += '<input id="cl-apm-use" style="' + inp + '" value="' + (useDesc || '').replace(/"/g, '&quot;') + '" />';

  h += '<div style="display:grid;grid-template-columns:1fr 1fr;gap:.5rem;">';
  h += '<div><label style="' + lbl + '">Project</label>';
  h += '<input id="cl-apm-project" list="global-projects" style="' + inp + '" placeholder="Optional" /></div>';
  h += '<div><label style="' + lbl + '">Box #</label>';
  h += '<input id="cl-apm-box" style="' + inp + '" placeholder="Optional" /></div>';
  h += '</div>';

  h += '<div style="display:flex;gap:.5rem;justify-content:flex-end;margin-top:1rem;">';
  h += '<button onclick="document.getElementById(\'cl-add-primer-modal\').remove()" style="padding:.4rem .8rem;font-size:.8rem;border:1px solid #d5cec0;border-radius:4px;background:#fff;color:#8a7f72;cursor:pointer;">Cancel</button>';
  h += '<button onclick="_pdAddPrimerToList()" style="padding:.4rem .8rem;font-size:.8rem;font-weight:600;border:none;border-radius:4px;background:#5b7a5e;color:#fff;cursor:pointer;">\u2795 Add Primer</button>';
  h += '</div>';

  modal.innerHTML = h;
  overlay.appendChild(modal);
  document.body.appendChild(overlay);

  // Focus name input
  setTimeout(function() { var el = document.getElementById('cl-apm-name'); if (el) el.focus(); }, 100);
}

function _pdAddPrimerToList() {
  var name = (document.getElementById('cl-apm-name') || {}).value || '';
  if (!name.trim()) { toast('Primer name is required', true); return; }
  var seq = (document.getElementById('cl-apm-seq') || {}).value || '';
  var use = (document.getElementById('cl-apm-use') || {}).value || '';
  var project = (document.getElementById('cl-apm-project') || {}).value || '';
  var box = (document.getElementById('cl-apm-box') || {}).value || '';

  api('POST', '/api/primers', {
    name: name.trim(),
    sequence: seq.trim(),
    use: use.trim(),
    project: project.trim(),
    box_number: box.trim()
  }).then(function(data) {
    document.getElementById('cl-add-primer-modal').remove();
    toast('Primer "' + (data.name || name) + '" added to list');
  }).catch(function(err) {
    toast('Error: ' + (err.message || err), true);
  });
}

// ── Save
function _pdSavePrimers() {
  var items = window._pdSaveItems;
  if (!items || !items.length) { toast('Nothing to save', true); return; }
  _cl.pd.saving = true; _clRender();
  var primerData = items.map(function(it) { return { seq: it.seq, use_desc: it.label }; });
  api('POST', '/api/cloning/save-primers', {
    primers: primerData,
    plasmid_name: _cl.parsed ? _cl.parsed.name : 'unknown',
  }).then(function(data) {
    _cl.pd.saving = false;
    var names = data.saved.map(function(s) { return s.name; }).join(', ');
    toast('Saved: ' + names);
    _clRender();
    _clLoadSequences().then(function() { _clRender(); });
  }).catch(function(err) {
    _cl.pd.saving = false;
    toast('Save failed: ' + (err.message || err), true);
    _clRender();
  });
}


/* ── OpenCloning tab ───────────────────────────────────────── */
function _clRenderOCTab() {
  var h = '';
  if (!_cl.ocUrl) {
    h += '<div style="text-align:center;padding:3rem 1rem;color:#8a7f72;border:1px solid #d5cec0;border-radius:6px;background:#fff;">';
    h += '<div style="font-size:2rem;margin-bottom:.5rem;opacity:.5;">\u26a0\ufe0f</div>';
    h += '<div style="font-size:.9rem;margin-bottom:.3rem;">OpenCloning URL not configured</div>';
    h += '<div style="font-size:.8rem;">Set <code>OPENCLONING_URL</code> in docker-compose.yml</div></div>';
    return h;
  }
  var osb = _cl.ocSidebarOpen;
  h += '<div style="display:flex;gap:0;height:750px;">';

  if (osb) {
    h += '<div style="width:240px;min-width:240px;border:1px solid #d5cec0;border-right:none;border-radius:6px 0 0 6px;background:#fff;display:flex;flex-direction:column;overflow:hidden;">';
    h += '<div style="display:flex;align-items:center;justify-content:space-between;padding:.4rem .6rem;border-bottom:1px solid #e8e2d8;background:#faf8f4;">';
    h += '<span style="font-size:.68rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;">Your Sequences</span>';
    h += '<button onclick="_clToggleOcSidebar()" style="padding:.15rem .35rem;font-size:.72rem;border:1px solid #d5cec0;border-radius:3px;background:#fff;color:#8a7f72;cursor:pointer;" title="Hide sidebar">\u00ab</button>';
    h += '</div>';
    h += '<div style="padding:.4rem .6rem;border-bottom:1px solid #e8e2d8;">';
    h += '<input type="text" placeholder="Search\u2026" value="' + esc(_cl.ocFilter || '') + '" id="cl-oc-filter" oninput="_clOcFilterChange(this.value)" style="width:100%;box-sizing:border-box;padding:.35rem .5rem;border:1px solid #d5cec0;border-radius:4px;background:#fff;font-size:.78rem;color:#4a4139;" />';
    h += '</div>';
    h += '<div style="flex:1;overflow-y:auto;">';

    var plasmids = _cl.sequences.filter(function(s) { return s.type === 'plasmid' && s.has_file; });
    var primers = _cl.sequences.filter(function(s) { return s.type === 'primer' && s.has_file; });
    if (_cl.ocFilter) {
      var f = _cl.ocFilter.toLowerCase();
      plasmids = plasmids.filter(function(s) { return s.name.toLowerCase().indexOf(f) !== -1 || (s.use && s.use.toLowerCase().indexOf(f) !== -1); });
      primers = primers.filter(function(s) { return s.name.toLowerCase().indexOf(f) !== -1 || (s.sequence && s.sequence.toLowerCase().indexOf(f) !== -1); });
    }
    if (plasmids.length > 0) {
      h += '<div style="padding:.3rem .6rem;font-size:.65rem;letter-spacing:.12em;text-transform:uppercase;color:#8a7f72;font-weight:600;border-bottom:1px solid #e8e2d8;background:#faf8f4;">Plasmids</div>';
      plasmids.forEach(function(s) {
        h += '<div style="display:flex;align-items:center;justify-content:space-between;padding:.4rem .6rem;border-bottom:1px solid #f0ebe3;transition:background .1s;" onmouseover="this.style.background=\x27#f5f1eb\x27" onmouseout="this.style.background=\x27transparent\x27">';
        h += '<div style="flex:1;min-width:0;"><div style="font-size:.8rem;font-weight:500;color:#4a4139;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + esc(s.name) + '</div>';
        if (s.use) h += '<div style="font-size:.65rem;color:#8a7f72;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + esc(s.use) + '</div>';
        h += '</div>';
        h += '<a href="/api/plasmids/' + s.id + '/gb" download style="flex-shrink:0;margin-left:.4rem;padding:.2rem .4rem;font-size:.68rem;color:#5b7a5e;border:1px solid #5b7a5e;border-radius:3px;text-decoration:none;white-space:nowrap;">\u2b07 .gb</a>';
        h += '</div>';
      });
    }
    if (primers.length > 0) {
      h += '<div style="padding:.3rem .6rem;font-size:.65rem;letter-spacing:.12em;text-transform:uppercase;color:#8a7f72;font-weight:600;border-bottom:1px solid #e8e2d8;background:#faf8f4;' + (plasmids.length > 0 ? 'margin-top:.2rem;' : '') + '">Primers</div>';
      primers.forEach(function(s) {
        h += '<div style="display:flex;align-items:center;justify-content:space-between;padding:.4rem .6rem;border-bottom:1px solid #f0ebe3;transition:background .1s;" onmouseover="this.style.background=\x27#f5f1eb\x27" onmouseout="this.style.background=\x27transparent\x27">';
        h += '<div style="flex:1;min-width:0;"><div style="font-size:.8rem;font-weight:500;color:#4a4139;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + esc(s.name) + '</div>';
        if (s.sequence) h += '<div style="font-size:.62rem;color:#8a7f72;font-family:\'SF Mono\',Monaco,Consolas,monospace;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + esc(s.sequence.substring(0, 30)) + '</div>';
        h += '</div>';
        h += '<a href="/api/primers/' + s.id + '/gb" download style="flex-shrink:0;margin-left:.4rem;padding:.2rem .4rem;font-size:.68rem;color:#5b7a5e;border:1px solid #5b7a5e;border-radius:3px;text-decoration:none;white-space:nowrap;">\u2b07 .gb</a>';
        h += '</div>';
      });
    }
    if (plasmids.length === 0 && primers.length === 0) {
      h += '<div style="padding:1.5rem .6rem;text-align:center;color:#8a7f72;font-size:.78rem;">' + (_cl.ocFilter ? 'No matches.' : 'No .gb files found.') + '</div>';
    }
    h += '</div></div>';
  }

  h += '<div style="flex:1;border:1px solid #d5cec0;border-radius:' + (osb ? '0 6px 6px 0' : '6px') + ';overflow:hidden;position:relative;">';
  if (!osb) {
    h += '<button onclick="_clToggleOcSidebar()" style="position:absolute;top:.5rem;left:.5rem;z-index:10;padding:.2rem .4rem;font-size:.72rem;border:1px solid #d5cec0;border-radius:3px;background:#faf8f4;color:#8a7f72;cursor:pointer;" title="Show sequence list">\u00bb</button>';
  }
  h += '<iframe src="' + esc(_cl.ocUrl) + '" style="width:100%;height:100%;border:none;display:block;" title="OpenCloning"></iframe>';
  h += '</div></div>';
  return h;
}

/* ═══════════════════════════════════════════════════════════
   SEQUENCE ANALYSIS PANEL
   ═══════════════════════════════════════════════════════════ */
function _clRenderSAPanel() {
  var sa = _cl.sa;
  if (!sa.expanded) return '';
  var h = '';
  h += '<div style="border:1px solid #d5cec0;border-radius:6px;background:#fff;overflow:hidden;">';

  // Mode tabs
  h += '<div style="display:flex;border-bottom:1px solid #e8e2d8;background:#faf8f4;">';
  var modes = [
    { key: 'orfs', label: 'ORFs', icon: '\ud83e\uddec' },
    { key: 'restriction', label: 'RE Sites', icon: '\u2702\ufe0f' },
    { key: 'digest', label: 'Digest', icon: '\ud83e\uddea' },
    { key: 'scan', label: 'Scan', icon: '\ud83d\udd2c' },
    { key: 'auto', label: 'Annotate', icon: '\u2728' },
    { key: 'blast', label: 'BLAST', icon: '\ud83c\udf10' },
    { key: 'tools', label: 'Tools', icon: '\ud83d\udd27' },
  ];
  modes.forEach(function(m) {
    var active = sa.mode === m.key;
    h += '<button onclick="_saSetMode(\x27' + m.key + '\x27)" style="flex:1;padding:.5rem .2rem;font-size:.72rem;font-weight:' + (active ? '600' : '400') + ';border:none;border-bottom:2px solid ' + (active ? '#5b7a5e' : 'transparent') + ';cursor:pointer;background:' + (active ? '#fff' : 'transparent') + ';color:' + (active ? '#4a4139' : '#8a7f72') + ';transition:all .15s;">' + m.icon + ' ' + m.label + '</button>';
  });
  h += '</div>';

  h += '<div style="padding:.9rem;">';
  if (sa.mode === 'orfs') { h += _clRenderOrfTab(); }
  else if (sa.mode === 'restriction') { h += _clRenderRETab(); }
  else if (sa.mode === 'digest') { h += _clRenderDigestTab(); }
  else if (sa.mode === 'scan') { h += _clRenderScanTab(); }
  else if (sa.mode === 'auto') { h += _clRenderAutoTab(); }
  else if (sa.mode === 'blast') { h += _clRenderBlastTab(); }
  else if (sa.mode === 'tools') { h += _clRenderToolsTab(); }
  h += '</div>';
  h += '</div>';
  return h;
}

/* ── ORF FINDER TAB ────────────────────────────────────────── */
function _clRenderOrfTab() {
  var o = _cl.sa.orfs;
  var h = '';
  h += '<div style="display:flex;gap:.8rem;align-items:end;margin-bottom:.7rem;flex-wrap:wrap;">';
  h += '<div><label style="display:block;font-size:.68rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;margin-bottom:.25rem;">Min ORF length (bp)</label>';
  h += '<input type="number" min="30" max="10000" step="10" value="' + o.minLen + '" oninput="_saOrfSetMin(this.value)" style="width:100px;padding:.4rem .5rem;border:1px solid #d5cec0;border-radius:4px;background:#faf8f4;font-size:.82rem;color:#4a4139;" /></div>';
  h += '<button onclick="_saOrfRun()" style="padding:.45rem 1rem;font-size:.82rem;font-weight:600;background:#5b7a5e;color:#fff;border:none;border-radius:5px;cursor:pointer;' + (o.loading ? 'opacity:.6;pointer-events:none;' : '') + '">' + (o.loading ? '\u23f3 Scanning\u2026' : '\ud83d\udd0d Find ORFs') + '</button>';
  if (o.result) {
    h += '<label style="display:flex;align-items:center;gap:.3rem;font-size:.75rem;color:#8a7f72;cursor:pointer;"><input type="checkbox" ' + (o.showOnMap ? 'checked' : '') + ' onchange="_saOrfToggleMap()" /> Map overlay</label>';
  }
  h += '</div>';

  if (o.result) {
    var orfs = o.result.orfs || [];
    h += '<div style="font-size:.78rem;color:#8a7f72;margin-bottom:.5rem;">' + orfs.length + ' ORF' + (orfs.length !== 1 ? 's' : '') + ' found (\u2265' + o.minLen + ' bp)</div>';

    if (orfs.length > 0) {
      h += '<div id="cl-orf-list" style="max-height:350px;overflow-y:auto;border:1px solid #e8e2d8;border-radius:5px;">';
      var orfColors = ['#e74c3c', '#3498db', '#2ecc71', '#f39c12', '#9b59b6', '#1abc9c'];
      orfs.forEach(function(orf, idx) {
        var expanded = o.expandedOrf === idx;
        var hidden = !!o.hiddenOrfs[idx];
        var color = orfColors[idx % orfColors.length];
        h += '<div style="border-bottom:1px solid #f0ebe3;' + (hidden ? 'opacity:.45;' : '') + '">';
        // Header row
        h += '<div style="display:flex;align-items:center;gap:.4rem;padding:.4rem .6rem;">';
        // Eye toggle
        h += '<button onclick="_saOrfToggleOne(' + idx + ')" style="padding:0;border:none;background:none;cursor:pointer;font-size:.78rem;flex-shrink:0;" title="' + (hidden ? 'Show' : 'Hide') + ' on map">' + (hidden ? '\ud83d\ude48' : '\ud83d\udc41\ufe0f') + '</button>';
        // Color dot
        h += '<span style="display:inline-block;width:10px;height:10px;border-radius:2px;background:' + color + ';flex-shrink:0;"></span>';
        // Clickable info area to expand
        h += '<div onclick="_saOrfExpand(' + idx + ')" style="display:flex;align-items:center;gap:.5rem;flex:1;cursor:pointer;">';
        h += '<span style="font-size:.8rem;font-weight:500;color:#4a4139;min-width:70px;">' + orf.length_aa + ' aa</span>';
        h += '<span style="font-size:.72rem;color:#8a7f72;">' + orf.length_bp + ' bp</span>';
        h += '<span style="font-size:.72rem;color:#8a7f72;">Frame ' + (orf.direction === 1 ? '+' : '') + orf.frame + '</span>';
        h += '<span style="font-size:.72rem;color:#8a7f72;font-family:\'SF Mono\',Monaco,Consolas,monospace;">' + orf.start + '..' + orf.end + '</span>';
        h += '<span style="font-size:.68rem;color:#8a7f72;margin-left:auto;">' + (expanded ? '\u25b2' : '\u25bc') + '</span>';
        h += '</div>';
        h += '</div>';
        // Expanded: protein + actions
        if (expanded) {
          h += '<div style="padding:.4rem .6rem .6rem 2rem;background:#faf8f4;">';
          h += '<div style="font-size:.68rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;margin-bottom:.3rem;">Protein sequence (' + orf.length_aa + ' aa)</div>';
          h += '<div style="font-family:\'SF Mono\',Monaco,Consolas,monospace;font-size:.72rem;color:#4a4139;word-break:break-all;line-height:1.6;max-height:120px;overflow-y:auto;background:#fff;padding:.4rem;border:1px solid #e8e2d8;border-radius:3px;">';
          var prot = orf.protein || '';
          for (var pi = 0; pi < prot.length; pi++) {
            if (pi > 0 && pi % 10 === 0) h += ' ';
            h += prot[pi];
          }
          h += '</div>';
          h += '<div style="display:flex;gap:.4rem;margin-top:.4rem;flex-wrap:wrap;">';
          h += '<button onclick="_saOrfCopyProt(' + idx + ')" style="padding:.2rem .5rem;font-size:.7rem;color:#5b7a5e;border:1px solid #d5cec0;border-radius:3px;background:#fff;cursor:pointer;">Copy protein</button>';
          h += '<button onclick="_saOrfCopyDna(' + idx + ')" style="padding:.2rem .5rem;font-size:.7rem;color:#5b7a5e;border:1px solid #d5cec0;border-radius:3px;background:#fff;cursor:pointer;">Copy DNA</button>';
          h += '<button onclick="_saOrfAddFeature(' + idx + ')" style="padding:.2rem .5rem;font-size:.7rem;color:#4682B4;border:1px solid #4682B4;border-radius:3px;background:#fff;cursor:pointer;">\u2795 Add as Feature</button>';
          h += '</div></div>';
        }
        h += '</div>';
      });
      h += '</div>';
    }
  }
  return h;
}

/* ── RESTRICTION ENZYME TAB ────────────────────────────────── */
function _clRenderRETab() {
  var re = _cl.sa.re;
  var h = '';
  h += '<div style="margin-bottom:.6rem;">';
  h += '<label style="display:block;font-size:.68rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;margin-bottom:.25rem;">Enzymes (comma-separated, or blank for common set)</label>';
  h += '<input type="text" value="' + esc(re.enzymes) + '" oninput="_saReSetEnz(this.value)" placeholder="EcoRI, BamHI, HindIII\u2026 (blank = 40 common)" style="width:100%;box-sizing:border-box;padding:.4rem .5rem;border:1px solid #d5cec0;border-radius:4px;background:#faf8f4;font-size:.8rem;color:#4a4139;" />';
  h += '</div>';

  h += '<div style="display:flex;gap:.5rem;align-items:center;margin-bottom:.7rem;flex-wrap:wrap;">';
  h += '<button onclick="_saReRun()" style="padding:.45rem 1rem;font-size:.82rem;font-weight:600;background:#5b7a5e;color:#fff;border:none;border-radius:5px;cursor:pointer;' + (re.loading ? 'opacity:.6;pointer-events:none;' : '') + '">' + (re.loading ? '\u23f3 Analyzing\u2026' : '\u2702\ufe0f Analyze') + '</button>';
  if (re.result) {
    h += '<label style="display:flex;align-items:center;gap:.3rem;font-size:.75rem;color:#8a7f72;cursor:pointer;"><input type="checkbox" ' + (re.showOnMap ? 'checked' : '') + ' onchange="_saReToggleMap()" /> Show on map <span style="color:#a89f8f">\u00b7 hover a site for its cut details</span></label>';
    // Filter
    h += '<div style="display:flex;border:1px solid #d5cec0;border-radius:4px;overflow:hidden;margin-left:auto;">';
    ['all', '1', '2+'].forEach(function(f) {
      var label = f === 'all' ? 'All' : f === '1' ? 'Single cutters' : '2+ cuts';
      var active = re.filterCuts === f;
      h += '<button onclick="_saReFilter(\x27' + f + '\x27)" style="padding:.25rem .5rem;font-size:.68rem;border:none;cursor:pointer;' + (active ? 'background:#5b7a5e;color:#fff;' : 'background:#faf8f4;color:#4a4139;') + '">' + label + '</button>';
    });
    h += '</div>';
  }
  h += '</div>';

  if (re.result) {
    var r = re.result;
    h += '<div style="font-size:.78rem;color:#8a7f72;margin-bottom:.5rem;">' + r.total_cutters + ' enzymes cut \u00b7 ' + r.single_cutters + ' single cutters \u00b7 ' + r.non_cutters + ' non-cutters</div>';

    if (r.unknown && r.unknown.length) {
      h += '<div style="font-size:.74rem;color:#7a4a10;background:#faf1de;border:1px solid #d5b070;border-radius:4px;padding:.3rem .5rem;margin-bottom:.5rem;">Not recognised (skipped): ' + r.unknown.map(esc).join(', ') + '</div>';
    }
    h += '<div style="display:flex;gap:.4rem;align-items:center;margin-bottom:.5rem;flex-wrap:wrap;">';
    h += '<div style="display:flex;border:1px solid #d5cec0;border-radius:4px;overflow:hidden;">';
    [['enzyme', 'By enzyme'], ['sites', 'All sites']].forEach(function(v) {
      var act = re.view === v[0];
      h += '<button onclick="_saReSetView(\x27' + v[0] + '\x27)" style="padding:.25rem .6rem;font-size:.7rem;border:none;cursor:pointer;' + (act ? 'background:#5b7a5e;color:#fff;' : 'background:#faf8f4;color:#4a4139;') + '">' + v[1] + '</button>';
    });
    h += '</div>';
    if (re.siteFilter) h += '<span style="font-size:.72rem;background:#eef3ee;border:1px solid #c9d6c9;border-radius:10px;padding:.1rem .5rem;color:#4a4139;">' + esc(re.siteFilter) + ' <a href="javascript:void(0)" onclick="_saReFocusEnzyme(\x27\x27)" style="color:#8a7f72;text-decoration:none;">\u00d7</a></span>';
    h += '</div>';
    var enzymes = r.enzymes || [];
    // Apply filter
    if (re.filterCuts === '1') enzymes = enzymes.filter(function(e) { return e.num_cuts === 1; });
    else if (re.filterCuts === '2+') enzymes = enzymes.filter(function(e) { return e.num_cuts >= 2; });

    if (re.view !== 'sites' && enzymes.length > 0) {
      h += '<div style="max-height:280px;overflow-y:auto;border:1px solid #e8e2d8;border-radius:5px;">';
      h += '<table style="width:100%;border-collapse:collapse;font-size:.76rem;">';
      h += '<thead><tr style="background:#faf8f4;position:sticky;top:0;">';
      h += '<th style="text-align:left;padding:.3rem .5rem;font-size:.64rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;">Enzyme</th>';
      h += '<th style="text-align:left;padding:.3rem .5rem;font-size:.64rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;">Site</th>';
      h += '<th style="text-align:center;padding:.3rem .5rem;font-size:.64rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;">Cuts</th>';
      h += '<th style="text-align:left;padding:.3rem .5rem;font-size:.64rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;">Positions</th>';
      h += '</tr></thead><tbody>';
      enzymes.forEach(function(e) {
        var cutColor = e.num_cuts === 1 ? '#e74c3c' : e.num_cuts === 2 ? '#f39c12' : '#8a7f72';
        h += '<tr style="border-bottom:1px solid #f0ebe3;cursor:pointer;" title="Show this enzyme\'s sites" onclick="_saReFocusEnzyme(\x27' + esc(e.name) + '\x27)">';
        h += '<td style="padding:.25rem .5rem;font-weight:500;color:#4a4139;">' + esc(e.name) + '</td>';
        h += '<td style="padding:.25rem .5rem;font-family:\'SF Mono\',Monaco,Consolas,monospace;font-size:.7rem;color:#8a7f72;">' + esc(e.site) + '</td>';
        h += '<td style="padding:.25rem .5rem;text-align:center;font-weight:600;color:' + cutColor + ';">' + e.num_cuts + '</td>';
        h += '<td style="padding:.25rem .5rem;font-family:\'SF Mono\',Monaco,Consolas,monospace;font-size:.68rem;color:#8a7f72;">' + e.cut_positions.join(', ') + '</td>';
        h += '</tr>';
      });
      h += '</tbody></table></div>';
    }
    if (re.view === 'sites') h += _clReSitesList(r, re);
  }
  return h;
}

/* All-sites list (sorted by position) + selected-site viewer. */
function _clReSitesList(r, re) {
  var enzByName = {}; (r.enzymes || []).forEach(function(e) { enzByName[e.name] = e; });
  var L = r.seq_length || 0, h = '';
  var rows = [];
  (r.sites || []).forEach(function(st, gi) {
    var e = enzByName[st.enzyme]; if (!e) return;
    if (re.siteFilter && st.enzyme !== re.siteFilter) return;
    if (re.filterCuts === '1' && e.num_cuts !== 1) return;
    if (re.filterCuts === '2+' && e.num_cuts < 2) return;
    rows.push({ st: st, e: e, gi: gi });
  });
  var th = 'text-align:left;padding:.3rem .5rem;font-size:.64rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;';
  var mono = 'font-family:\'SF Mono\',Monaco,Consolas,monospace;font-size:.7rem;';
  function wrapPos(p) { return L ? ((p - 1) % L) + 1 : p; }
  if (!rows.length) return '<div style="font-size:.78rem;color:#8a7f72;">No sites match.</div>';
  h += '<div style="max-height:300px;overflow-y:auto;border:1px solid #e8e2d8;border-radius:5px;">';
  h += '<table style="width:100%;border-collapse:collapse;font-size:.76rem;"><thead><tr style="background:#faf8f4;position:sticky;top:0;">';
  h += '<th style="' + th + '">Enzyme</th><th style="' + th + '">Recognition</th><th style="' + th + '">Position</th><th style="' + th + '">Cuts after (top / bottom)</th><th style="' + th + '">Ends</th></tr></thead><tbody>';
  rows.forEach(function(x) {
    var st = x.st, e = x.e, sel = re.selected === x.gi;
    var cc = e.num_cuts === 1 ? '#e74c3c' : e.num_cuts === 2 ? '#f39c12' : '#8a7f72';
    var recSeq = (_cl.parsed && _cl.parsed.seq) ? (function() {
      var s = _cl.parsed.seq.toUpperCase(), out = '';
      for (var i = st.start; i < st.end; i++) out += s[((i % s.length) + s.length) % s.length];
      return out; })() : e.site;
    var top = st.cut_top === null ? '\u2014' : (st.cut_top === 0 && L ? L : st.cut_top);
    var bot = st.cut_bottom === null ? '\u2014' : (st.cut_bottom === 0 && L ? L : st.cut_bottom);
    var ends = e.cuts_twice ? 'cuts twice' : (e.overhang === 'blunt' ? 'blunt' : e.overhang + ' ' + (e.overhang_seq || ''));
    h += '<tr onclick="_saReSelectSite(' + x.gi + ')" style="cursor:pointer;border-bottom:1px solid #f0ebe3;' + (sel ? 'background:#eaf2fd;' : '') + '">';
    h += '<td style="padding:.25rem .5rem;font-weight:600;color:' + cc + ';">' + esc(st.enzyme) + '</td>';
    h += '<td style="padding:.25rem .5rem;' + mono + 'color:#4a4139;">' + esc(recSeq) + ' <span style="color:#8a7f72;">' + (st.strand === '-' ? '\u2190' : '\u2192') + '</span></td>';
    h += '<td style="padding:.25rem .5rem;' + mono + 'color:#8a7f72;">' + (st.start + 1) + '\u2013' + wrapPos(st.end) + (st.wraps ? ' \u21bb' : '') + '</td>';
    h += '<td style="padding:.25rem .5rem;' + mono + 'color:#8a7f72;">' + top + ' / ' + bot + '</td>';
    h += '<td style="padding:.25rem .5rem;font-size:.7rem;color:#8a7f72;">' + esc(ends) + '</td></tr>';
  });
  h += '</tbody></table></div>';
  if (re.selected !== null && r.sites && r.sites[re.selected]) h += _clReSiteViewer(r.sites[re.selected], enzByName[r.sites[re.selected].enzyme]);
  return h;
}

/* Two-strand view of one site: recognition shaded, red bar = where each strand is cut.
   Shared by the click-to-select viewer in the RE tab and the hover tooltip on the map. */
function _clReStrandsHTML(st, pad) {
  if (!_cl.parsed || !_cl.parsed.seq) return '';
  var seq = _cl.parsed.seq.toUpperCase(), L = seq.length;
  var circ = (_cl.parsed.topology || '').toLowerCase() === 'circular';
  var from = st.start - pad, to = st.end + pad;
  var comp = { A: 'T', T: 'A', G: 'C', C: 'G' };
  function base(i) { if (circ) return seq[((i % L) + L) % L]; return (i >= 0 && i < L) ? seq[i] : ''; }
  function unwrap(c) {  // bring a 0..L boundary next to the window
    if (c === null || c === undefined) return null;
    if (!circ) return c;
    var mid = (from + to) / 2;
    return c + L * Math.round((mid - c) / L);
  }
  var ct = unwrap(st.cut_top), cb = unwrap(st.cut_bottom);
  var cell = 'display:inline-block;width:1.05ch;text-align:center;';
  var topH = '', botH = '';
  for (var i = from; i < to; i++) {
    var b = base(i); if (!b) continue;
    var bg = (i >= st.start && i < st.end) ? 'background:#fde9b8;' : '';
    topH += '<span style="' + cell + bg + (ct === i ? 'border-left:2px solid #e74c3c;margin-left:-2px;' : '') + '">' + b + '</span>';
    botH += '<span style="' + cell + bg + (cb === i ? 'border-left:2px solid #e74c3c;margin-left:-2px;' : '') + '">' + (comp[b] || 'N') + '</span>';
  }
  var lab = 'color:#8a7f72;font-size:.7rem;';
  return '<div style="overflow-x:auto;font-family:\'SF Mono\',Monaco,Consolas,monospace;font-size:.85rem;line-height:1.35;white-space:nowrap;">' +
    '<div><span style="' + lab + '">5\u2032 </span>' + topH + '<span style="' + lab + '"> 3\u2032</span></div>' +
    '<div><span style="' + lab + '">3\u2032 </span>' + botH + '<span style="' + lab + '"> 5\u2032</span></div></div>';
}

/* One-line summary: where the site is, where each strand is cut, what the ends look like. */
function _clReCaption(st, enz) {
  var L = (_cl.parsed && _cl.parsed.seq) ? _cl.parsed.seq.length : 0;
  var topAfter = st.cut_top === null ? null : (st.cut_top === 0 ? L : st.cut_top);
  var botAfter = st.cut_bottom === null ? null : (st.cut_bottom === 0 ? L : st.cut_bottom);
  var h = 'Recognition <b>' + (st.start + 1) + '\u2013' + (L ? ((st.end - 1) % L) + 1 : st.end) + '</b> (' + (st.strand === '-' ? 'reverse strand' : 'forward strand') + ')';
  if (topAfter !== null) h += ' \u00b7 cuts after <b>' + topAfter + '</b> (top) / <b>' + botAfter + '</b> (bottom)';
  else h += ' \u00b7 cuts twice \u2014 exact positions not computed';
  h += ' \u00b7 ' + (enz.overhang === 'blunt' ? 'blunt ends' : enz.overhang + ' overhang ' + esc(enz.overhang_seq || ''));
  if (enz.type2s) h += ' \u00b7 cuts outside its recognition site (Type IIS)';
  return h;
}

function _clReSiteViewer(st, enz) {
  if (!_cl.parsed || !_cl.parsed.seq || !enz) return '';
  var h = '<div style="margin-top:.7rem;border:1px solid #cfe0f7;background:#f7fafe;border-radius:6px;padding:.6rem .7rem;">';
  h += '<div style="font-size:.8rem;font-weight:600;color:#2c3e50;margin-bottom:.35rem;">' + esc(enz.name) + ' <span style="font-weight:400;color:#8a7f72;">' + esc(enz.elucidate || enz.site) + '</span></div>';
  h += _clReStrandsHTML(st, 14);
  h += '<div style="font-size:.72rem;color:#8a7f72;margin-top:.4rem;line-height:1.5;">' + _clReCaption(st, enz) + '</div></div>';
  return h;
}

/* ── Hover tooltip over an RE site on the map (Benchling-style) ────────────
   Map annotations carry id="re-site-<index into result.sites>", so the hovered
   SVG shape tells us exactly which site it is. One floating element, moved with
   the cursor, never intercepts the mouse. */
var _clReTipEl = null;
function _clReTipShow(idx, ev) {
  var r = _cl.sa.re.result;
  if (!r || !r.sites || !r.sites[idx]) return;
  var st = r.sites[idx], enz = null;
  (r.enzymes || []).forEach(function(e) { if (e.name === st.enzyme) enz = e; });
  if (!enz) return;
  if (!_clReTipEl) {
    _clReTipEl = document.createElement('div');
    _clReTipEl.id = 'cl-re-tip';
    _clReTipEl.style.cssText = 'position:fixed;z-index:3000;pointer-events:none;display:none;background:#fff;border:1px solid #cfd8e3;border-radius:7px;box-shadow:0 6px 22px rgba(40,50,60,.22);padding:.55rem .7rem;max-width:400px;';
    document.body.appendChild(_clReTipEl);
  }
  var cuts = enz.num_cuts === 1 ? 'unique cutter' : enz.num_cuts + ' sites in this sequence';
  _clReTipEl.innerHTML =
    '<div style="display:flex;justify-content:space-between;gap:1rem;align-items:baseline;margin-bottom:.2rem;"><b style="font-size:.88rem;color:#2c3e50;">' + esc(enz.name) + '</b><span style="font-size:.7rem;color:#8a7f72;">' + esc(cuts) + '</span></div>' +
    '<div style="font-size:.74rem;color:#4a4139;margin-bottom:.35rem;font-family:ui-monospace,Menlo,Consolas,monospace;">' + esc(enz.elucidate || enz.site) + '</div>' +
    _clReStrandsHTML(st, 7) +
    '<div style="font-size:.7rem;color:#8a7f72;margin-top:.35rem;line-height:1.5;">' + _clReCaption(st, enz) + '</div>';
  _clReTipEl.style.display = 'block';
  _clReTipMove(ev);
}
function _clReTipMove(ev) {
  var el = _clReTipEl;
  if (!el || el.style.display === 'none') return;
  var gap = 14, w = el.offsetWidth, h = el.offsetHeight;
  var x = ev.clientX + gap, y = ev.clientY + gap;
  if (x + w > window.innerWidth - 8) x = Math.max(8, ev.clientX - w - gap);   // flip left of the cursor
  if (y + h > window.innerHeight - 8) y = Math.max(8, ev.clientY - h - gap);  // flip above it
  el.style.left = x + 'px'; el.style.top = y + 'px';
}
function _clReTipHide() { if (_clReTipEl) _clReTipEl.style.display = 'none'; }

if (!window._clReTipWired) {
  window._clReTipWired = true;
  document.addEventListener('mouseover', function(e) {
    var t = e.target && e.target.closest ? e.target.closest('#cl-seqviz-mount [id^="re-site-"]') : null;
    if (!t) { _clReTipHide(); return; }
    // SeqViz adds a plain <title> (just the enzyme name) - drop it so the browser's own tooltip doesn't fight ours
    var mount = document.getElementById('cl-seqviz-mount');
    if (mount) mount.querySelectorAll('title').forEach(function(ti) { if (ti.parentNode && ti.parentNode.id === t.id || ti.parentNode === t.parentNode) ti.textContent = ''; });
    _clReTipShow(parseInt(t.id.slice(8), 10), e);
  });
  document.addEventListener('mousemove', function(e) { _clReTipMove(e); });
  document.addEventListener('mouseleave', _clReTipHide);
}
/* ══════════════════════════════════════════════════════════════════════════
   ANNOTATION TOOLS: hide/remove by type, CDS sanity checks, auto-annotate
   ══════════════════════════════════════════════════════════════════════════ */

function _clFeatLoc(a) {
  if (a.parts && a.parts.length > 1) return 'join(' + a.parts.map(function(pt) { return pt[0] + '..' + pt[1]; }).join(', ') + ')';
  return a.start + '..' + a.end;
}

/* ── hide (view-only) / remove (edit) by feature type ──────────────────── */
function _clTypeLabel(t) { return t === 'primer_bind' ? 'primers' : t; }

function _clFeatTypeBar(anns) {
  var counts = {};
  anns.forEach(function(a) { var t = a.type || 'misc_feature'; counts[t] = (counts[t] || 0) + 1; });
  var types = Object.keys(counts).sort(function(x, y) { return counts[y] - counts[x]; });
  _cl._typeList = types;
  var anyHidden = types.some(function(t) { return _cl.hiddenTypes[t]; });
  if (types.length < 2 && !anyHidden) return '';
  var h = '<div style="display:flex;gap:.3rem;flex-wrap:wrap;align-items:center;padding:.4rem .6rem;border-top:1px solid #f0ebe3;background:#fff;">';
  h += '<span style="font-size:.64rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;margin-right:.2rem;">Show</span>';
  types.forEach(function(t, i) {
    var hid = !!_cl.hiddenTypes[t];
    h += '<span onclick="_clToggleType(' + i + ')" title="' + esc(t) + (hid ? ' \u2014 hidden on the map, click to show' : ' \u2014 click to hide on the map') + '" ' +
         'style="font-size:.7rem;padding:.12rem .55rem;border-radius:999px;cursor:pointer;user-select:none;border:1px solid ' + (hid ? '#d5cec0' : '#5b7a5e') + ';background:' + (hid ? '#faf8f4' : '#eef3ee') + ';color:' + (hid ? '#a89f8f' : '#3f5a42') + ';' + (hid ? 'text-decoration:line-through;' : '') + '">' +
         esc(_clTypeLabel(t)) + ' <small style="opacity:.7">' + counts[t] + '</small></span>';
  });
  if (anyHidden) h += '<span onclick="_clShowAllTypes()" style="font-size:.68rem;color:#8a7f72;cursor:pointer;text-decoration:underline;">show all</span>';
  h += '<select onchange="_clRemoveType(this.value);this.selectedIndex=0" title="Removes the features from the list; nothing is written until you press Save, and Revert undoes it" style="margin-left:auto;font-size:.7rem;padding:.12rem .3rem;border:1px solid #d5cec0;border-radius:4px;color:#c0392b;background:#fff;">';
  h += '<option value="">Remove all of a type\u2026</option>';
  types.forEach(function(t, i) { h += '<option value="' + i + '">' + esc(_clTypeLabel(t)) + ' (' + counts[t] + ')</option>'; });
  h += '</select></div>';
  return h;
}

function _clToggleType(i) {
  var t = (_cl._typeList || [])[i];
  if (t === undefined) return;
  _cl.hiddenTypes[t] = !_cl.hiddenTypes[t];
  _clRender();
  setTimeout(function() { _clRenderSeqViz(); }, 50);
}
function _clShowAllTypes() { _cl.hiddenTypes = {}; _clRender(); setTimeout(function() { _clRenderSeqViz(); }, 50); }

function _clRemoveType(i) {
  if (i === '' || !_cl.parsed) return;
  var t = (_cl._typeList || [])[parseInt(i, 10)];
  if (t === undefined) return;
  var n = (_cl.parsed.annotations || []).filter(function(a) { return (a.type || 'misc_feature') === t; }).length;
  if (!n || !confirm('Remove all ' + n + ' "' + _clTypeLabel(t) + '" feature' + (n > 1 ? 's' : '') + ' from this sequence?\n\nNothing is written to the .gb file until you press Save, and Revert undoes this.')) return;
  _cl.parsed.annotations = _cl.parsed.annotations.filter(function(a) { return (a.type || 'misc_feature') !== t; });
  delete _cl.hiddenTypes[t];
  _cl.featuresDirty = true;
  toast('Removed ' + n + ' ' + _clTypeLabel(t) + ' feature' + (n > 1 ? 's' : '') + ' (unsaved)');
  _clRender();
  setTimeout(function() { _clRenderSeqViz(); }, 50);
}

/* ── CDS sanity checks (frame, start codon, internal stops) ─────────────── */
function _clCdsSig() {
  var a = (_cl.parsed && _cl.parsed.annotations) || [];
  var parts = [(_cl.parsed.seq || '').length, _cl.parsed.topology];
  a.forEach(function(x, i) {
    if (x.type !== 'CDS') return;
    var q = x.qualifiers || {};
    parts.push(i + ':' + x.start + '-' + x.end + ':' + x.direction + ':' + (x.parts ? JSON.stringify(x.parts) : '') + ':' + (q.codon_start || '') + ':' + (q.transl_table || ''));
  });
  return parts.join('|');
}

function _clCdsEnsure() {
  if (!_cl.parsed || !_cl.parsed.seq) return;
  var sig = _clCdsSig();
  if (_cl.cds.sig === sig || _cl.cds.loading) return;
  _cl.cds.sig = sig;   // set first, so a failing request can't retry on every render
  var cds = [];
  (_cl.parsed.annotations || []).forEach(function(a, i) {
    if (a.type !== 'CDS') return;
    var q = a.qualifiers || {};
    cds.push({ index: i, name: a.name, start: a.start, end: a.end, direction: a.direction, parts: a.parts || null,
               codon_start: q.codon_start ? parseInt(q.codon_start[0], 10) : null, transl_table: q.transl_table ? parseInt(q.transl_table[0], 10) : null });
  });
  if (!cds.length) { _cl.cds.byIndex = {}; return; }
  _cl.cds.loading = true;
  api('POST', '/api/cloning/check-cds', { seq: _cl.parsed.seq, circular: (_cl.parsed.topology || '').toLowerCase() === 'circular', annotations: cds })
    .then(function(d) {
      var by = {};
      (d.results || []).forEach(function(r) { by[r.index] = r; });
      _cl.cds.byIndex = by; _cl.cds.loading = false; _clRender();
    })
    .catch(function() { _cl.cds.loading = false; _cl.cds.byIndex = {}; });
}

var _CDS_SYM = { ok: '\u2713', info: '\u2139', warn: '\u26A0', error: '\u2716' };
var _CDS_COL = { ok: '#5b7a5e', info: '#8a7f72', warn: '#c58a00', error: '#c0392b' };

function _clCdsBadge(i) {
  var r = _cl.cds.byIndex[i];
  if (!r) return '';
  var tip = r.checks.map(function(c) { return c.message; }).join('\n') || ('In frame, ' + (r.protein_length || '?') + ' aa');
  return ' <span onclick="_clCdsToggle(' + i + ')" title="' + esc(tip) + '" style="cursor:pointer;color:' + _CDS_COL[r.status] + ';font-weight:700;font-size:.72rem;">' + _CDS_SYM[r.status] + '</span>';
}

function _clCdsToggle(i) { _cl.cds.open[i] = !_cl.cds.open[i]; _clRender(); }

function _clCdsDetailRow(i) {
  var r = _cl.cds.byIndex[i];
  if (!r || !_cl.cds.open[i]) return '';
  var h = '<tr style="background:#fbfaf7;"><td></td><td colspan="5" style="padding:.3rem .5rem .5rem;font-size:.72rem;line-height:1.55;">';
  h += '<div style="color:#8a7f72;">' + (r.protein_length ? r.protein_length + ' aa' + (r.status === 'error' ? ' in the annotated frame' : '') : 'not translated') + '</div>';
  r.checks.forEach(function(c) { h += '<div style="color:' + _CDS_COL[c.level] + ';">' + _CDS_SYM[c.level] + ' ' + esc(c.message) + '</div>'; });
  if (!r.checks.length) h += '<div style="color:' + _CDS_COL.ok + ';">' + _CDS_SYM.ok + ' In frame, starts with a start codon, no internal stops.</div>';
  if (r.hint) h += '<div style="color:#4a4139;margin-top:.2rem;"><b>Hint:</b> ' + esc(r.hint) + '</div>';
  return h + '</td></tr>';
}

function _clCdsSummary() {
  var ks = Object.keys(_cl.cds.byIndex || {});
  if (!ks.length) return '';
  var bad = 0, warn = 0;
  ks.forEach(function(k) { var st = _cl.cds.byIndex[k].status; if (st === 'error') bad++; else if (st === 'warn') warn++; });
  var txt = bad ? '\u2716 ' + bad + ' CDS problem' + (bad > 1 ? 's' : '') : warn ? '\u26A0 ' + warn + ' CDS warning' + (warn > 1 ? 's' : '') : '\u2713 ' + ks.length + ' CDS OK';
  return '<span title="Frame, start codon and internal-stop checks (expand Features to see which)" style="font-size:.62rem;font-weight:600;color:' + (bad ? '#c0392b' : warn ? '#b8860b' : '#5b7a5e') + ';">' + txt + '</span>';
}

/* ── AUTO-ANNOTATE TAB ───────────────────────────────────────────────────── */
function _saAutoOpt(key, val) { _cl.sa.auto[key] = val; }

function _saAutoRun() {
  if (!_cl.parsed) { toast('Load a sequence first', true); return; }
  var au = _cl.sa.auto;
  au.loading = true; au.result = null; au.error = null; au.selected = {};
  _clRender();
  api('POST', '/api/cloning/auto-annotate', {
    seq: _cl.parsed.seq,
    circular: (_cl.parsed.topology || '').toLowerCase() === 'circular',
    existing: (_cl.parsed.annotations || []).map(function(a) { return { name: a.name, type: a.type, start: a.start, end: a.end, direction: a.direction }; }),
    min_identity: au.minIdentity, include_short: au.includeShort, use_bundled: au.useBundled, use_mine: au.useMine,
    exclude_origin: _cl.selected ? (_cl.selected.type + '_' + _cl.selected.id) : null,
  }).then(function(data) {
    au.loading = false; au.result = data;
    // pre-tick what is safe to add: new, complete, not a broken CDS, and not a short exact motif (weak evidence - visible but opt-in)
    (data.features || []).forEach(function(f, i) { au.selected[i] = !f.overlaps_existing && !f.partial && f.cds_status !== 'error' && f.source !== 'motif'; });
    _clRender();
    setTimeout(function() { _clRenderSeqViz(); }, 80);
  }).catch(function(err) { au.loading = false; au.error = err.message || String(err); _clRender(); });
}

function _saAutoToggle(i) { _cl.sa.auto.selected[i] = !_cl.sa.auto.selected[i]; _clRender(); setTimeout(function() { _clRenderSeqViz(); }, 50); }
function _saAutoSelect(mode) {
  var au = _cl.sa.auto;
  ((au.result || {}).features || []).forEach(function(f, i) {
    if (f._added) { au.selected[i] = false; return; }
    au.selected[i] = mode === 'none' ? false : mode === 'all' ? true : !f.overlaps_existing;
  });
  _clRender(); setTimeout(function() { _clRenderSeqViz(); }, 50);
}
function _saAutoToggleMap() { _cl.sa.auto.showOnMap = !_cl.sa.auto.showOnMap; _clRender(); setTimeout(function() { _clRenderSeqViz(); }, 50); }

function _saAutoAdd() {
  var au = _cl.sa.auto, feats = (au.result || {}).features || [], n = 0;
  if (!_cl.parsed) return;
  if (!_cl.parsed.annotations) _cl.parsed.annotations = [];
  feats.forEach(function(f, i) {
    if (!au.selected[i] || f._added) return;
    var a = { name: f.name, type: f.type, color: f.color, start: f.start, end: f.end, direction: f.direction,
              qualifiers: { note: ['Auto-annotated: ' + (Math.round(f.identity * 1000) / 10) + '% identity' + (f.origin ? ' to ' + f.origin : '') + ' (' + f.source + ')'] } };
    if (f.parts) a.parts = f.parts;
    _cl.parsed.annotations.push(a);
    f._added = true; au.selected[i] = false; n++;
  });
  if (!n) { toast('Nothing ticked to add'); return; }
  _cl.featuresDirty = true; _cl.featuresOpen = true;
  toast('Added ' + n + ' feature' + (n > 1 ? 's' : '') + ' \u2014 press \u201CSave to .gb\u201D to keep them (Revert undoes it)');
  _clRender();
  setTimeout(function() { _clRenderSeqViz(); }, 80);
}

var _AUTO_SRC = { mine: ['\uD83E\uDDEC', 'learned from your past DNA files'], bundled: ['\uD83D\uDCDA', 'common feature'], motif: ['\uD83D\uDD0E', 'short motif'] };

function _clRenderAutoTab() {
  var au = _cl.sa.auto, h = '';
  var ck = function(key, label, on) { return '<label style="display:flex;align-items:center;gap:.3rem;font-size:.74rem;color:#4a4139;cursor:pointer;"><input type="checkbox" ' + (on ? 'checked ' : '') + 'onchange="_saAutoOpt(\x27' + key + '\x27,this.checked)" /> ' + label + '</label>'; };
  h += '<p style="font-size:.78rem;color:#8a7f72;margin:0 0 .6rem;">Finds known features in this sequence \u2014 <b>full-length</b> matches, mismatches allowed, on both strands and across the origin \u2014 using common features plus ones learned from your own annotated DNA files (plasmids, gBlocks, parts). Review the suggestions, then add the ones you want.</p>';
  h += '<div style="display:flex;gap:.8rem;align-items:center;flex-wrap:wrap;margin-bottom:.6rem;">';
  h += '<label style="font-size:.74rem;color:#4a4139;">Min. identity <select onchange="_saAutoOpt(\x27minIdentity\x27,parseFloat(this.value))" class="cl-input" style="font-size:.74rem;padding:.15rem .3rem;border:1px solid #d5cec0;border-radius:4px;">';
  [1, 0.95, 0.9, 0.85, 0.8].forEach(function(v) { h += '<option value="' + v + '"' + (au.minIdentity === v ? ' selected' : '') + '>' + Math.round(v * 100) + '%</option>'; });
  h += '</select></label>';
  h += ck('useBundled', 'Common features', au.useBundled) + ck('useMine', 'From my past DNA files', au.useMine) + ck('includeShort', 'Short motifs (&lt;20 bp)', au.includeShort);
  h += '</div>';
  h += '<div style="display:flex;gap:.5rem;align-items:center;margin-bottom:.7rem;flex-wrap:wrap;">';
  h += '<button onclick="_saAutoRun()" style="padding:.45rem 1rem;font-size:.82rem;font-weight:600;background:#5b7a5e;color:#fff;border:none;border-radius:5px;cursor:pointer;' + (au.loading ? 'opacity:.6;pointer-events:none;' : '') + '">' + (au.loading ? '\u23f3 Annotating\u2026' : '\u2728 Auto-annotate') + '</button>';
  if (au.result) h += '<label style="display:flex;align-items:center;gap:.3rem;font-size:.75rem;color:#8a7f72;cursor:pointer;"><input type="checkbox" ' + (au.showOnMap ? 'checked' : '') + ' onchange="_saAutoToggleMap()" /> Preview ticked on map</label>';
  h += '</div>';
  if (au.error) h += '<div style="font-size:.78rem;color:#c0392b;margin-bottom:.5rem;">' + esc(au.error) + '</div>';
  if (!au.result) return h;

  var r = au.result, feats = r.features || [], lib = r.library || {};
  var nNew = feats.filter(function(f) { return !f.overlaps_existing && !f._added; }).length;
  h += '<div style="font-size:.76rem;color:#8a7f72;margin-bottom:.5rem;"><strong style="color:#4a4139;">' + feats.length + '</strong> suggestion' + (feats.length !== 1 ? 's' : '') + ' (' + nNew + ' new) \u00b7 library: ' + (lib.bundled || 0) + ' common, ' + (lib.mine || 0) + ' from your past DNA files, ' + (lib.motif || 0) + ' motifs \u00b7 ' + r.elapsed + 's' + (r.truncated ? ' \u00b7 <span style="color:#c0392b;">stopped early (time limit)</span>' : '') + '</div>';
  if (!feats.length) { h += '<div style="font-size:.78rem;color:#8a7f72;">Nothing found at this identity. Try a lower threshold, or add more DNA files that have annotated .gb files.</div>'; return h; }

  var nSel = Object.keys(au.selected).filter(function(k) { return au.selected[k]; }).length;
  h += '<div style="display:flex;gap:.5rem;align-items:center;margin-bottom:.4rem;font-size:.72rem;color:#8a7f72;">Select: <a href="javascript:void(0)" onclick="_saAutoSelect(\x27new\x27)">new</a> \u00b7 <a href="javascript:void(0)" onclick="_saAutoSelect(\x27all\x27)">all</a> \u00b7 <a href="javascript:void(0)" onclick="_saAutoSelect(\x27none\x27)">none</a>';
  h += '<button onclick="_saAutoAdd()" style="margin-left:auto;padding:.3rem .8rem;font-size:.76rem;font-weight:600;background:' + (nSel ? '#5b7a5e' : '#b9c4b9') + ';color:#fff;border:none;border-radius:4px;cursor:pointer;">Add ' + nSel + ' selected</button></div>';

  var th = 'text-align:left;padding:.25rem .4rem;font-size:.62rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;';
  h += '<div style="max-height:360px;overflow-y:auto;border:1px solid #e8e2d8;border-radius:5px;"><table style="width:100%;border-collapse:collapse;font-size:.76rem;"><thead><tr style="background:#faf8f4;position:sticky;top:0;">';
  h += '<th style="' + th + 'width:20px;"></th><th style="' + th + '">Feature</th><th style="' + th + '">Position</th><th style="' + th + '">Match</th></tr></thead><tbody>';
  feats.forEach(function(f, i) {
    var src = _AUTO_SRC[f.source] || ['', f.source];
    var notes = [];
    if (f._added) notes.push('<span style="color:#5b7a5e;">\u2713 added</span>');
    if (f.overlaps_existing) notes.push('already annotated: ' + esc(f.overlaps_existing));
    if (f.partial) notes.push('partial (' + Math.round(f.coverage * 100) + '% of the feature)');
    if (f.wraps) notes.push('spans the origin');
    if (f.alternatives && f.alternatives.length) notes.push('also: ' + f.alternatives.map(esc).join(', '));
    if (f.source === 'mine' && f.seen_in > 1) notes.push('in ' + f.seen_in + ' of your DNA files');
    var cds = '';
    if (f.cds_status && f.cds_status !== 'ok') cds = ' <span title="' + esc((f.cds_messages || []).join('\n')) + '" style="color:' + _CDS_COL[f.cds_status] + ';font-weight:700;">' + _CDS_SYM[f.cds_status] + '</span>';
    h += '<tr style="border-bottom:1px solid #f0ebe3;' + (f._added ? 'opacity:.5;' : '') + '">';
    h += '<td style="padding:.25rem .4rem;"><input type="checkbox" ' + (au.selected[i] ? 'checked ' : '') + (f._added ? 'disabled ' : '') + 'onchange="_saAutoToggle(' + i + ')" /></td>';
    h += '<td style="padding:.25rem .4rem;color:#4a4139;"><span style="display:inline-block;width:.6rem;height:.6rem;border-radius:2px;background:' + esc(f.color) + ';margin-right:.35rem;"></span><b>' + esc(f.name) + '</b>' + cds + ' <span title="' + esc(src[1]) + '">' + src[0] + '</span>';
    h += '<div style="font-size:.66rem;color:#8a7f72;">' + esc(f.type) + (notes.length ? ' \u00b7 ' + notes.join(' \u00b7 ') : '') + '</div></td>';
    h += '<td style="padding:.25rem .4rem;color:#8a7f72;font-family:ui-monospace,Menlo,Consolas,monospace;font-size:.7rem;white-space:nowrap;">' + (f.wraps ? (f.wrap_start + 1) + '\u2192' + f.wrap_end : (f.start + 1) + '..' + f.end) + ' ' + (f.direction === 1 ? '\u2192' : '\u2190') + '</td>';
    h += '<td style="padding:.25rem .4rem;white-space:nowrap;color:' + (f.identity >= 0.999 ? '#5b7a5e' : '#8a7f72') + ';">' + (Math.round(f.identity * 1000) / 10) + '%' + (f.mismatches ? ' <span style="font-size:.66rem;">(' + f.mismatches + ' mm)</span>' : '') + '</td></tr>';
  });
  h += '</tbody></table></div>';
  return h;
}

function _saReSetView(v) { _cl.sa.re.view = v; _clRender(); }
function _saReFocusEnzyme(name) { var re = _cl.sa.re; re.siteFilter = name || ''; re.selected = null; if (name) re.view = 'sites'; _clRender(); setTimeout(function() { _clRenderSeqViz(); }, 50); }
function _saReSelectSite(idx) { var re = _cl.sa.re; re.selected = (re.selected === idx) ? null : idx; _clRender(); setTimeout(function() { _clRenderSeqViz(); }, 50); }

/* ── DIGEST SIMULATOR TAB ──────────────────────────────────── */
function _clRenderDigestTab() {
  var d = _cl.sa.digest;
  var h = '';
  h += '<p style="font-size:.78rem;color:#8a7f72;margin:0 0 .6rem;">Pick 1\u20133 restriction enzymes to simulate a digest. Shows expected fragment sizes and a virtual gel.</p>';

  h += '<div style="display:flex;gap:.5rem;align-items:end;margin-bottom:.7rem;flex-wrap:wrap;">';
  h += '<div style="flex:1;min-width:200px;"><label style="display:block;font-size:.68rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;margin-bottom:.25rem;">Enzymes (comma-separated)</label>';
  h += '<input type="text" value="' + esc(d.enzymes) + '" oninput="_saDigestSetEnz(this.value)" placeholder="e.g. EcoRI, BamHI" style="width:100%;box-sizing:border-box;padding:.4rem .5rem;border:1px solid #d5cec0;border-radius:4px;background:#faf8f4;font-size:.8rem;color:#4a4139;" /></div>';
  h += '<button onclick="_saDigestRun()" style="padding:.45rem 1rem;font-size:.82rem;font-weight:600;background:#5b7a5e;color:#fff;border:none;border-radius:5px;cursor:pointer;' + (d.loading ? 'opacity:.6;pointer-events:none;' : '') + '">' + (d.loading ? '\u23f3 Digesting\u2026' : '\u2702\ufe0f Run Digest') + '</button>';
  h += '</div>';

  // Quick-pick from RE analysis results if available
  if (_cl.sa.re.result && _cl.sa.re.result.enzymes) {
    var singles = _cl.sa.re.result.enzymes.filter(function(e) { return e.num_cuts === 1; }).slice(0, 8);
    if (singles.length > 0) {
      h += '<div style="margin-bottom:.6rem;"><span style="font-size:.68rem;color:#8a7f72;">Quick pick (single cutters): </span>';
      singles.forEach(function(e) {
        h += '<button onclick="_saDigestQuickAdd(\x27' + esc(e.name) + '\x27)" style="padding:.15rem .4rem;font-size:.68rem;color:#4a4139;border:1px solid #d5cec0;border-radius:3px;background:#fff;cursor:pointer;margin:.1rem .15rem;">' + esc(e.name) + '</button>';
      });
      h += '</div>';
    }
  }

  if (d.result) {
    var r = d.result;

    // Enzyme summary
    h += '<div style="font-size:.78rem;color:#8a7f72;margin-bottom:.5rem;">';
    r.enzymes.forEach(function(e) {
      h += esc(e.name) + ' (' + e.cuts + ' cut' + (e.cuts !== 1 ? 's' : '') + ': ' + esc(e.site) + ')  ';
    });
    h += ' \u2014 <strong style="color:#4a4139;">' + r.num_fragments + ' fragment' + (r.num_fragments !== 1 ? 's' : '') + '</strong></div>';

    // Layout: gel + fragment table side by side
    h += '<div style="display:flex;gap:1rem;flex-wrap:wrap;">';

    // Virtual gel
    h += '<div style="width:120px;flex-shrink:0;">';
    h += '<div style="font-size:.65rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;margin-bottom:.3rem;text-align:center;">Virtual Gel</div>';
    h += _clRenderGel(r.fragments);
    h += '</div>';

    // Fragment table
    h += '<div style="flex:1;min-width:200px;">';
    h += '<div style="border:1px solid #e8e2d8;border-radius:5px;overflow:hidden;">';
    h += '<table style="width:100%;border-collapse:collapse;font-size:.76rem;">';
    h += '<thead><tr style="background:#faf8f4;">';
    h += '<th style="text-align:center;padding:.3rem .5rem;font-size:.64rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;">#</th>';
    h += '<th style="text-align:right;padding:.3rem .5rem;font-size:.64rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;">Size (bp)</th>';
    h += '<th style="text-align:left;padding:.3rem .5rem;font-size:.64rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;">Range</th>';
    h += '</tr></thead><tbody>';
    r.fragments.forEach(function(f, i) {
      h += '<tr style="border-bottom:1px solid #f0ebe3;">';
      h += '<td style="padding:.25rem .5rem;text-align:center;color:#8a7f72;">' + (i + 1) + '</td>';
      h += '<td style="padding:.25rem .5rem;text-align:right;font-weight:500;color:#4a4139;font-family:\'SF Mono\',Monaco,Consolas,monospace;">' + f.size.toLocaleString() + '</td>';
      h += '<td style="padding:.25rem .5rem;color:#8a7f72;font-family:\'SF Mono\',Monaco,Consolas,monospace;font-size:.7rem;">' + f.start + '..' + f.end + '</td>';
      h += '</tr>';
    });
    h += '</tbody></table></div>';
    h += '</div>';

    h += '</div>'; // flex
  }
  return h;
}

function _clRenderGel(fragments) {
  // Simple SVG gel visualization
  var gelW = 120, gelH = 300;
  var laneW = 40, laneX = (gelW - laneW) / 2;
  // Log scale: position bands by log10(size)
  var sizes = fragments.map(function(f) { return f.size; });
  var maxLog = Math.log10(Math.max.apply(null, sizes) * 1.5);
  var minLog = Math.log10(Math.max(Math.min.apply(null, sizes) * 0.5, 10));
  var range = maxLog - minLog || 1;

  var h = '<svg width="' + gelW + '" height="' + gelH + '" style="background:#1a1a2e;border-radius:4px;display:block;">';
  // Lane background
  h += '<rect x="' + laneX + '" y="15" width="' + laneW + '" height="' + (gelH - 30) + '" fill="#1a1a3a" rx="2" />';
  // Well
  h += '<rect x="' + (laneX + 2) + '" y="12" width="' + (laneW - 4) + '" height="6" fill="#2a2a4a" rx="1" />';

  // Bands
  fragments.forEach(function(f) {
    var logSize = Math.log10(f.size);
    // Larger fragments migrate less (closer to top)
    var yFrac = 1 - (logSize - minLog) / range;
    var y = 25 + yFrac * (gelH - 55);
    // Band intensity roughly proportional to mass (size * copies, but copies = 1 each)
    var intensity = Math.min(1, f.size / (Math.max.apply(null, sizes) || 1));
    var opacity = 0.5 + intensity * 0.5;
    h += '<rect x="' + (laneX + 4) + '" y="' + Math.round(y) + '" width="' + (laneW - 8) + '" height="3" fill="rgba(0,255,100,' + opacity.toFixed(2) + ')" rx="1" />';
    // Size label
    var label = f.size >= 1000 ? (f.size / 1000).toFixed(1) + 'kb' : f.size + '';
    h += '<text x="' + (laneX + laneW + 4) + '" y="' + (Math.round(y) + 3) + '" fill="#8a9f8a" font-size="8" font-family="SF Mono,Monaco,monospace">' + label + '</text>';
  });

  // Ladder marks
  var ladder = [10000, 5000, 3000, 1500, 1000, 500, 250];
  ladder.forEach(function(sz) {
    var logSz = Math.log10(sz);
    if (logSz >= minLog && logSz <= maxLog) {
      var yFrac = 1 - (logSz - minLog) / range;
      var y = 25 + yFrac * (gelH - 55);
      h += '<line x1="' + (laneX - 2) + '" y1="' + Math.round(y) + '" x2="' + laneX + '" y2="' + Math.round(y) + '" stroke="#555" stroke-width="0.5" />';
    }
  });

  h += '</svg>';
  return h;
}

/* ── KNOWN FEATURES SCAN TAB ───────────────────────────────── */
function _clRenderScanTab() {
  var sc = _cl.sa.scan;
  var h = '';
  h += '<p style="font-size:.78rem;color:#8a7f72;margin:0 0 .6rem;">Scan for common molecular biology features: purification tags (His, FLAG, HA, Strep), protease sites (TEV, Thrombin), promoters (T7, CMV, lac), terminators, resistance markers, recombination sites (loxP, FRT, att), and more.</p>';

  h += '<div style="display:flex;gap:.5rem;align-items:center;margin-bottom:.7rem;flex-wrap:wrap;">';
  h += '<button onclick="_saScanRun()" style="padding:.45rem 1rem;font-size:.82rem;font-weight:600;background:#5b7a5e;color:#fff;border:none;border-radius:5px;cursor:pointer;' + (sc.loading ? 'opacity:.6;pointer-events:none;' : '') + '">' + (sc.loading ? '\u23f3 Scanning\u2026' : '\ud83d\udd2c Scan Sequence') + '</button>';
  if (sc.result) {
    h += '<label style="display:flex;align-items:center;gap:.3rem;font-size:.75rem;color:#8a7f72;cursor:pointer;"><input type="checkbox" ' + (sc.showOnMap ? 'checked' : '') + ' onchange="_saScanToggleMap()" /> Show on map</label>';
  }
  h += '</div>';

  if (sc.result) {
    var r = sc.result;
    var features = r.features || [];

    // Category summary
    h += '<div style="font-size:.78rem;color:#8a7f72;margin-bottom:.5rem;"><strong style="color:#4a4139;">' + r.count + '</strong> known feature' + (r.count !== 1 ? 's' : '') + ' found</div>';

    if (r.categories && Object.keys(r.categories).length > 0) {
      h += '<div style="display:flex;gap:.3rem;flex-wrap:wrap;margin-bottom:.6rem;">';
      var cats = Object.keys(r.categories);
      h += '<button onclick="_saScanFilter(\x27all\x27)" style="padding:.2rem .5rem;font-size:.68rem;border:1px solid #d5cec0;border-radius:3px;cursor:pointer;' + (sc.filterCat === 'all' ? 'background:#5b7a5e;color:#fff;border-color:#5b7a5e;' : 'background:#fff;color:#4a4139;') + '">All (' + r.count + ')</button>';
      cats.forEach(function(cat) {
        var active = sc.filterCat === cat;
        h += '<button onclick="_saScanFilter(\x27' + esc(cat).replace(/'/g, '\\x27') + '\x27)" style="padding:.2rem .5rem;font-size:.68rem;border:1px solid #d5cec0;border-radius:3px;cursor:pointer;' + (active ? 'background:#5b7a5e;color:#fff;border-color:#5b7a5e;' : 'background:#fff;color:#4a4139;') + '">' + esc(cat) + ' (' + r.categories[cat] + ')</button>';
      });
      h += '</div>';
    }

    // Filter
    var filtered = features;
    if (sc.filterCat !== 'all') {
      filtered = features.filter(function(f) { return f.category === sc.filterCat; });
    }

    if (filtered.length > 0) {
      h += '<div style="max-height:300px;overflow-y:auto;border:1px solid #e8e2d8;border-radius:5px;">';
      h += '<table style="width:100%;border-collapse:collapse;font-size:.76rem;">';
      h += '<thead><tr style="background:#faf8f4;position:sticky;top:0;">';
      h += '<th style="text-align:left;padding:.25rem .5rem;font-size:.64rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;width:22px;"></th>';
      h += '<th style="text-align:left;padding:.25rem .5rem;font-size:.64rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;">Feature</th>';
      h += '<th style="text-align:left;padding:.25rem .5rem;font-size:.64rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;">Category</th>';
      h += '<th style="text-align:left;padding:.25rem .5rem;font-size:.64rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;">Location</th>';
      h += '<th style="text-align:left;padding:.25rem .5rem;font-size:.64rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;">Strand</th>';
      h += '<th style="text-align:center;padding:.25rem .3rem;font-size:.64rem;width:40px;"></th>';
      h += '</tr></thead><tbody>';
      filtered.forEach(function(f, i) {
        // Find original index for add-as-feature
        var origIdx = features.indexOf(f);
        h += '<tr style="border-bottom:1px solid #f0ebe3;" onmouseover="this.style.background=\x27#f5f1eb\x27" onmouseout="this.style.background=\x27transparent\x27">';
        h += '<td style="padding:.2rem .3rem;text-align:center;"><span style="display:inline-block;width:10px;height:10px;border-radius:2px;background:' + esc(f.color) + ';"></span></td>';
        h += '<td style="padding:.2rem .5rem;font-weight:500;color:#4a4139;">' + esc(f.name) + '</td>';
        h += '<td style="padding:.2rem .5rem;font-size:.7rem;color:#8a7f72;">' + esc(f.category) + '</td>';
        h += '<td style="padding:.2rem .5rem;font-family:\'SF Mono\',Monaco,Consolas,monospace;font-size:.7rem;color:#8a7f72;">' + f.start + '..' + f.end + '</td>';
        h += '<td style="padding:.2rem .5rem;color:#8a7f72;">' + (f.direction === 1 ? '\u2192 fwd' : '\u2190 rc') + '</td>';
        h += '<td style="padding:.2rem .3rem;text-align:center;">';
        h += '<button onclick="_saScanAddFeature(' + origIdx + ')" style="padding:.1rem .35rem;font-size:.66rem;color:#4682B4;border:1px solid #d5cec0;border-radius:3px;background:#fff;cursor:pointer;" title="Add as annotation">\u2795</button>';
        h += '</td>';
        h += '</tr>';
      });
      h += '</tbody></table></div>';
    } else {
      h += '<div style="padding:1rem;text-align:center;color:#8a7f72;font-size:.82rem;">No features in this category.</div>';
    }
  }
  return h;
}

/* ── BLAST TAB ─────────────────────────────────────────────── */
function _clRenderBlastTab() {
  var b = _cl.sa.blast;
  var h = '';
  h += '<p style="font-size:.78rem;color:#8a7f72;margin:0 0 .6rem;">Search NCBI databases. <strong style="color:#5b7a5e;">Drag on the map</strong> to auto-fill, or paste a sequence. BLAST queries typically take 30\u2013120 seconds.</p>';

  h += '<textarea id="cl-sa-blast-input" oninput="_saBlastSetSeq(this.value)" placeholder="Paste or select a DNA/protein sequence\u2026" style="width:100%;box-sizing:border-box;padding:.45rem .5rem;border:1px solid #d5cec0;border-radius:4px;background:#faf8f4;font-size:.78rem;color:#4a4139;font-family:\'SF Mono\',Monaco,Consolas,monospace;min-height:50px;resize:vertical;line-height:1.5;">' + esc(b.seq) + '</textarea>';

  var cleanLen = _clCleanSeq(b.seq).length;
  if (cleanLen > 0) {
    h += '<div style="font-size:.72rem;color:#8a7f72;margin-top:.2rem;">' + cleanLen + ' bp</div>';
  }

  h += '<div style="display:flex;gap:.5rem;align-items:end;margin-top:.5rem;margin-bottom:.3rem;flex-wrap:wrap;">';
  // Program
  h += '<div><label style="display:block;font-size:.65rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;margin-bottom:.2rem;">Program</label>';
  h += '<select onchange="_saBlastSet(\x27program\x27,this.value)" style="padding:.35rem .4rem;border:1px solid #d5cec0;border-radius:4px;background:#faf8f4;font-size:.78rem;color:#4a4139;">';
  ['blastn', 'blastp', 'blastx', 'tblastn', 'tblastx'].forEach(function(p) {
    h += '<option value="' + p + '"' + (b.program === p ? ' selected' : '') + '>' + p + '</option>';
  });
  h += '</select></div>';
  // Database
  h += '<div><label style="display:block;font-size:.65rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;margin-bottom:.2rem;">Database</label>';
  h += '<select onchange="_saBlastSet(\x27database\x27,this.value)" style="padding:.35rem .4rem;border:1px solid #d5cec0;border-radius:4px;background:#faf8f4;font-size:.78rem;color:#4a4139;">';
  var dbs = [
    { v: 'nt', l: 'nt (nucleotide)' }, { v: 'nr', l: 'nr (protein)' },
    { v: 'swissprot', l: 'SwissProt' }, { v: 'refseq_rna', l: 'RefSeq RNA' },
    { v: 'refseq_protein', l: 'RefSeq Protein' }, { v: 'pdb', l: 'PDB' },
  ];
  dbs.forEach(function(db) {
    h += '<option value="' + db.v + '"' + (b.database === db.v ? ' selected' : '') + '>' + db.l + '</option>';
  });
  h += '</select></div>';
  // Max hits
  h += '<div><label style="display:block;font-size:.65rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;margin-bottom:.2rem;">Max Hits</label>';
  h += '<input type="number" min="1" max="50" value="' + b.maxHits + '" onchange="_saBlastSet(\x27maxHits\x27,this.value)" style="width:60px;padding:.35rem .4rem;border:1px solid #d5cec0;border-radius:4px;background:#faf8f4;font-size:.78rem;color:#4a4139;" /></div>';

  h += '<button onclick="_saBlastRun()" style="padding:.45rem 1rem;font-size:.82rem;font-weight:600;background:#5b7a5e;color:#fff;border:none;border-radius:5px;cursor:pointer;' + (b.loading ? 'opacity:.6;pointer-events:none;' : '') + '">' + (b.loading ? '\u23f3 Searching NCBI\u2026' : '\ud83c\udf10 Run BLAST') + '</button>';
  h += '</div>';

  if (b.loading) {
    h += '<div style="padding:1.5rem;text-align:center;color:#8a7f72;font-size:.82rem;">';
    h += '<div style="font-size:1.5rem;margin-bottom:.4rem;">\u23f3</div>';
    h += 'Querying NCBI BLAST\u2026 this usually takes 30\u2013120 seconds.<br>';
    h += '<span style="font-size:.72rem;">Do not close or navigate away.</span>';
    h += '</div>';
  }

  if (b.result) {
    var r = b.result;
    h += '<div style="font-size:.78rem;color:#8a7f72;margin-top:.6rem;margin-bottom:.5rem;"><strong style="color:#4a4139;">' + r.num_hits + ' hit' + (r.num_hits !== 1 ? 's' : '') + '</strong> found \u2014 ' + r.program + ' vs ' + r.database + ' (' + r.query_length + ' bp query)</div>';

    if (r.hits.length > 0) {
      h += '<div style="max-height:350px;overflow-y:auto;border:1px solid #e8e2d8;border-radius:5px;">';
      r.hits.forEach(function(hit, idx) {
        var expanded = b.expandedHit === idx;
        var pctColor = hit.identity_pct >= 95 ? '#27ae60' : hit.identity_pct >= 80 ? '#f39c12' : '#e74c3c';
        h += '<div style="border-bottom:1px solid #f0ebe3;">';
        // Header
        h += '<div onclick="_saBlastExpand(' + idx + ')" style="display:flex;align-items:center;gap:.5rem;padding:.4rem .6rem;cursor:pointer;" onmouseover="this.style.background=\x27#f5f1eb\x27" onmouseout="this.style.background=\x27transparent\x27">';
        h += '<span style="font-size:.75rem;font-weight:600;color:' + pctColor + ';min-width:42px;">' + hit.identity_pct + '%</span>';
        h += '<span style="font-size:.72rem;color:#4a4139;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + esc(hit.title.substring(0, 100)) + '</span>';
        h += '<span style="font-size:.68rem;color:#8a7f72;white-space:nowrap;">E=' + hit.evalue + '</span>';
        h += '<span style="font-size:.68rem;color:#8a7f72;">' + (expanded ? '\u25b2' : '\u25bc') + '</span>';
        h += '</div>';
        // Expanded: alignment
        if (expanded) {
          h += '<div style="padding:.4rem .6rem .6rem 1rem;background:#faf8f4;font-size:.72rem;">';
          h += '<div style="display:flex;gap:1rem;flex-wrap:wrap;margin-bottom:.4rem;color:#8a7f72;">';
          h += '<span>Accession: <strong style="color:#4a4139;">' + esc(hit.accession) + '</strong></span>';
          h += '<span>Score: ' + hit.bits + ' bits</span>';
          h += '<span>Identity: ' + hit.identity + '</span>';
          h += '<span>Gaps: ' + hit.gaps + '</span>';
          h += '<span>Strand: ' + esc(hit.strand) + '</span>';
          h += '<span>Subject len: ' + hit.length.toLocaleString() + '</span>';
          h += '</div>';
          h += '<div style="font-size:.65rem;color:#8a7f72;margin-bottom:.2rem;">Query ' + hit.query_start + '-' + hit.query_end + ' \u21c4 Subject ' + hit.subject_start + '-' + hit.subject_end + '</div>';
          // Alignment
          h += '<div style="font-family:\'SF Mono\',Monaco,Consolas,monospace;font-size:.68rem;line-height:1.5;background:#fff;padding:.4rem;border:1px solid #e8e2d8;border-radius:3px;overflow-x:auto;white-space:pre;">';
          h += 'Query  ' + esc(hit.query_seq.substring(0, 80)) + '\n';
          h += '       ' + esc(hit.match_seq.substring(0, 80)) + '\n';
          h += 'Sbjct  ' + esc(hit.subject_seq.substring(0, 80));
          if (hit.query_seq.length > 80) h += '\n       \u2026';
          h += '</div>';
          h += '<div style="margin-top:.3rem;"><a href="https://www.ncbi.nlm.nih.gov/nucleotide/' + esc(hit.accession) + '" target="_blank" style="font-size:.7rem;color:#5b7a5e;">View on NCBI \u2197</a></div>';
          h += '</div>';
        }
        h += '</div>';
      });
      h += '</div>';
    }
  }
  return h;
}

/* ── SEQUENCE TOOLS TAB ────────────────────────────────────── */
function _clRenderToolsTab() {
  var t = _cl.sa.tools;
  var h = '';
  h += '<p style="font-size:.78rem;color:#8a7f72;margin:0 0 .6rem;">Paste or type a sequence, then apply an operation. Or select a region in the viewer above — it will auto-fill here.</p>';

  h += '<textarea id="cl-sa-tools-input" oninput="_saToolsInput(this.value)" placeholder="Paste DNA sequence\u2026" style="width:100%;box-sizing:border-box;padding:.45rem .5rem;border:1px solid #d5cec0;border-radius:4px;background:#faf8f4;font-size:.78rem;color:#4a4139;font-family:\'SF Mono\',Monaco,Consolas,monospace;min-height:50px;resize:vertical;line-height:1.5;">' + esc(t.input) + '</textarea>';

  var cleanLen = _clCleanSeq(t.input).length;
  if (cleanLen > 0) {
    h += '<div style="font-size:.72rem;color:#8a7f72;margin-top:.2rem;">' + cleanLen + ' bp</div>';
  }

  h += '<div style="display:flex;gap:.4rem;margin-top:.5rem;flex-wrap:wrap;">';
  h += '<button onclick="_saToolsRun(\x27rc\x27)" style="padding:.4rem .7rem;font-size:.78rem;background:#4682B4;color:#fff;border:none;border-radius:4px;cursor:pointer;">Reverse Complement</button>';
  h += '<button onclick="_saToolsRun(\x27complement\x27)" style="padding:.4rem .7rem;font-size:.78rem;background:#8E44AD;color:#fff;border:none;border-radius:4px;cursor:pointer;">Complement</button>';
  h += '<button onclick="_saToolsRun(\x27reverse\x27)" style="padding:.4rem .7rem;font-size:.78rem;background:#e67e22;color:#fff;border:none;border-radius:4px;cursor:pointer;">Reverse</button>';
  h += '<button onclick="_saToolsRun(\x27translate\x27)" style="padding:.4rem .7rem;font-size:.78rem;background:#2ecc71;color:#fff;border:none;border-radius:4px;cursor:pointer;">Translate</button>';
  h += '<button onclick="_saToolsProteinAnalysis()" style="padding:.4rem .7rem;font-size:.78rem;background:#16a085;color:#fff;border:none;border-radius:4px;cursor:pointer;" title="Molecular weight, pI, instability index and more">Protein analysis</button>';
  h += '<button onclick="_saToolsTm()" style="padding:.4rem .7rem;font-size:.78rem;color:#5b7a5e;border:1px solid #5b7a5e;border-radius:4px;background:#fff;cursor:pointer;">\ud83c\udf21 Tm</button>';
  h += '</div>';

  if (t.result) {
    h += '<div style="margin-top:.7rem;border:1px solid #e8e2d8;border-radius:5px;overflow:hidden;">';
    h += '<div style="display:flex;align-items:center;justify-content:space-between;padding:.35rem .6rem;background:#faf8f4;border-bottom:1px solid #e8e2d8;">';
    h += '<span style="font-size:.72rem;font-weight:600;color:#4a4139;">' + esc(t.lastOp) + '</span>';
    h += '<button onclick="_saToolsCopy()" style="padding:.2rem .45rem;font-size:.68rem;color:#5b7a5e;border:1px solid #d5cec0;border-radius:3px;background:#fff;cursor:pointer;">Copy</button>';
    h += '</div>';
    h += '<div style="padding:.5rem .6rem;font-family:\'SF Mono\',Monaco,Consolas,monospace;font-size:.76rem;color:#4a4139;word-break:break-all;line-height:1.6;max-height:150px;overflow-y:auto;">' + esc(t.result) + '</div>';
    h += '</div>';
  }
  return h;
}

/* ── Analysis action handlers ──────────────────────────────── */

/* ── IN SILICO PCR PANEL ───────────────────────────────────── */
function _clRenderIPCRPanel() {
  var ip = _cl.ipcr;
  var h = '<div style="border:1px solid #d5cec0;border-radius:6px;background:#fff;overflow:hidden;padding:.9rem;">';
  h += '<p style="font-size:.78rem;color:#8a7f72;margin:0 0 .7rem;">Simulate PCR with two primers on the loaded template. Finds binding sites, generates product with overhangs, checks for off-target products.</p>';

  // Primer 1
  h += '<div style="margin-bottom:.6rem;">';
  h += '<div style="display:flex;gap:.4rem;align-items:center;margin-bottom:.25rem;">';
  h += '<input id="cl-ipcr-n1" type="text" value="' + esc(ip.name1) + '" oninput="_cl.ipcr.name1=this.value" style="width:120px;padding:.2rem .4rem;border:1px solid #2980b9;border-radius:3px;font-size:.72rem;font-weight:600;color:#2980b9;" />';
  h += '<button onclick="_ipcrPickPrimer(1)" style="padding:.2rem .5rem;font-size:.68rem;color:#4682B4;border:1px solid #4682B4;border-radius:3px;background:#fff;cursor:pointer;">Pick</button>';
  h += '</div>';
  h += '<input id="cl-ipcr-p1" type="text" value="' + esc(ip.primer1) + '" oninput="_cl.ipcr.primer1=this.value" placeholder="Paste sequence (lowercase=tail, UPPERCASE=annealing)" style="width:100%;box-sizing:border-box;padding:.35rem .5rem;border:1px solid #d5cec0;border-radius:4px;background:#faf8f4;font-size:.78rem;color:#4a4139;font-family:monospace;" />';
  h += '</div>';

  // Primer 2
  h += '<div style="margin-bottom:.6rem;">';
  h += '<div style="display:flex;gap:.4rem;align-items:center;margin-bottom:.25rem;">';
  h += '<input id="cl-ipcr-n2" type="text" value="' + esc(ip.name2) + '" oninput="_cl.ipcr.name2=this.value" style="width:120px;padding:.2rem .4rem;border:1px solid #8e44ad;border-radius:3px;font-size:.72rem;font-weight:600;color:#8e44ad;" />';
  h += '<button onclick="_ipcrPickPrimer(2)" style="padding:.2rem .5rem;font-size:.68rem;color:#4682B4;border:1px solid #4682B4;border-radius:3px;background:#fff;cursor:pointer;">Pick</button>';
  h += '</div>';
  h += '<input id="cl-ipcr-p2" type="text" value="' + esc(ip.primer2) + '" oninput="_cl.ipcr.primer2=this.value" placeholder="Paste sequence (lowercase=tail, UPPERCASE=annealing)" style="width:100%;box-sizing:border-box;padding:.35rem .5rem;border:1px solid #d5cec0;border-radius:4px;background:#faf8f4;font-size:.78rem;color:#4a4139;font-family:monospace;" />';
  h += '</div>';

  // Options + Run
  h += '<div style="display:flex;gap:.8rem;align-items:end;margin-bottom:.7rem;">';
  h += '<div><label style="display:block;font-size:.68rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;margin-bottom:.25rem;">Max Mismatches</label>';
  h += '<input type="number" min="0" max="5" value="' + ip.maxMm + '" oninput="_cl.ipcr.maxMm=parseInt(this.value)||0" style="width:55px;padding:.35rem .5rem;border:1px solid #d5cec0;border-radius:4px;background:#faf8f4;font-size:.82rem;color:#4a4139;text-align:center;" /></div>';
  h += '<button onclick="_ipcrRun()" style="padding:.45rem 1rem;font-size:.82rem;font-weight:600;background:#5b7a5e;color:#fff;border:none;border-radius:5px;cursor:pointer;' + (ip.loading ? 'opacity:.6;pointer-events:none;' : '') + '">' + (ip.loading ? '\u23f3 Simulating\u2026' : '\ud83e\uddea Run In Silico PCR') + '</button>';
  h += '</div>';

  // Primer picker modal
  if (ip._picking) {
    h += '<div style="border:1px solid #4682B4;border-radius:5px;padding:.5rem;margin-bottom:.7rem;background:#f0f7ff;">';
    h += '<div style="font-size:.72rem;font-weight:600;color:#4682B4;margin-bottom:.3rem;">Pick Primer ' + ip._picking + ' from DNA Manager</div>';
    h += '<input id="cl-ipcr-pick-filter" type="text" placeholder="Filter primers\u2026" oninput="_cl.ipcr._pickFilter=this.value;_clRender();" value="' + esc(ip._pickFilter || '') + '" style="width:100%;box-sizing:border-box;padding:.3rem .5rem;border:1px solid #d5cec0;border-radius:3px;font-size:.78rem;margin-bottom:.3rem;" />';
    h += '<div style="max-height:150px;overflow-y:auto;">';
    var allPrimers = (_cl.sequences || []).filter(function(s) { return s.type === 'primer' && s.sequence; });
    var pf = (ip._pickFilter || '').toLowerCase();
    if (pf) allPrimers = allPrimers.filter(function(s) { return s.name.toLowerCase().indexOf(pf) !== -1 || s.sequence.toLowerCase().indexOf(pf) !== -1; });
    allPrimers.forEach(function(p) {
      h += '<div onclick="_ipcrSetPrimer(' + ip._picking + ',\x27' + esc(p.sequence) + '\x27,\x27' + esc(p.name) + '\x27)" style="padding:.3rem .4rem;cursor:pointer;border-bottom:1px solid #e8e2d8;font-size:.78rem;transition:background .1s;" onmouseover="this.style.background=\'#dbeafe\'" onmouseout="this.style.background=\'transparent\'">';
      h += '<span style="font-weight:500;color:#4a4139;">' + esc(p.name) + '</span> ';
      h += '<span style="font-family:monospace;font-size:.7rem;color:#8a7f72;">' + esc(p.sequence.substring(0, 30)) + (p.sequence.length > 30 ? '\u2026' : '') + '</span>';
      h += '</div>';
    });
    if (allPrimers.length === 0) h += '<div style="padding:.5rem;color:#8a7f72;font-size:.78rem;">No primers found</div>';
    h += '</div>';
    h += '<button onclick="_cl.ipcr._picking=null;_clRender();" style="margin-top:.3rem;padding:.2rem .5rem;font-size:.68rem;color:#8a7f72;border:1px solid #d5cec0;border-radius:3px;background:#fff;cursor:pointer;">\u2715 Cancel</button>';
    h += '</div>';
  }

  // Results
  if (ip.result) {
    var r = ip.result;
    var p = r.primary;
    h += '<div style="margin-top:.5rem;">';

    // Warnings
    if (r.warnings && r.warnings.length > 0) {
      h += '<div style="background:#fdf2e9;border:1px solid #e8a838;border-radius:5px;padding:.5rem .7rem;margin-bottom:.6rem;">';
      r.warnings.forEach(function(w) { h += '<div style="font-size:.78rem;color:#8a6d3b;">\u26a0\ufe0f ' + esc(w) + '</div>'; });
      h += '</div>';
    }

    // Primary product
    h += '<div style="border:1px solid #d5cec0;border-radius:5px;overflow:hidden;margin-bottom:.6rem;">';
    h += '<div style="padding:.5rem .7rem;background:#eef4ee;border-bottom:1px solid #d5cec0;display:flex;align-items:center;gap:.6rem;flex-wrap:wrap;">';
    h += '<span style="font-size:.82rem;font-weight:600;color:#4a4139;">\u2705 Primary Product</span>';
    h += '<span style="font-size:.78rem;color:#5b7a5e;font-weight:500;">' + p.product_length + ' bp</span>';
    h += '<span style="font-size:.72rem;color:#8a7f72;">amplicon ' + p.amplicon_length + ' bp</span>';
    if (p.fwd_tail) h += '<span style="font-size:.68rem;padding:.1rem .3rem;border-radius:3px;background:#e8f0f8;color:#2980b9;">+' + p.fwd_tail.length + 'bp fwd tail</span>';
    if (p.rev_tail_rc) h += '<span style="font-size:.68rem;padding:.1rem .3rem;border-radius:3px;background:#f0e8f8;color:#8e44ad;">+' + p.rev_tail_rc.length + 'bp rev tail</span>';
    h += '</div>';

    // Primer details
    h += '<div style="padding:.5rem .7rem;display:grid;grid-template-columns:1fr 1fr;gap:.5rem;font-size:.78rem;">';
    h += '<div><span style="color:#2980b9;font-weight:600;">\u2192 ' + esc(p.fwd_primer) + ' (fwd)</span>';
    h += '<div style="color:#8a7f72;font-size:.72rem;">binds at ' + p.fwd_pos + ' \u00b7 Tm ' + p.fwd_tm + '\u00b0C' + (p.fwd_mismatches > 0 ? ' \u00b7 ' + p.fwd_mismatches + ' mm' : '') + '</div></div>';
    h += '<div><span style="color:#8e44ad;font-weight:600;">\u2190 ' + esc(p.rev_primer) + ' (rev)</span>';
    h += '<div style="color:#8a7f72;font-size:.72rem;">binds at ' + p.rev_pos + ' \u00b7 Tm ' + p.rev_tm + '\u00b0C' + (p.rev_mismatches > 0 ? ' \u00b7 ' + p.rev_mismatches + ' mm' : '') + '</div></div>';
    h += '</div>';

    // Sequence preview
    var pSeq = p.product_seq;
    var tailLen = (p.fwd_tail || '').length;
    var rcLen = (p.rev_tail_rc || '').length;
    h += '<div style="padding:.4rem .7rem;font-family:monospace;font-size:.72rem;word-break:break-all;background:#faf8f4;border-top:1px solid #e8e2d8;">';
    if (tailLen > 0) h += '<span style="color:#2980b9;">' + esc(pSeq.substring(0, tailLen)) + '</span>';
    var mid = pSeq.substring(tailLen, pSeq.length - rcLen);
    h += '<span style="color:#4a4139;">' + esc(mid.length > 80 ? mid.substring(0, 40) + '\u2026(' + (mid.length - 80) + 'bp)\u2026' + mid.substring(mid.length - 40) : mid) + '</span>';
    if (rcLen > 0) h += '<span style="color:#8e44ad;">' + esc(pSeq.substring(pSeq.length - rcLen)) + '</span>';
    h += '</div>';

    // Actions
    h += '<div style="padding:.4rem .7rem;display:flex;gap:.4rem;border-top:1px solid #e8e2d8;flex-wrap:wrap;align-items:center;">';
    h += '<button onclick="navigator.clipboard.writeText(\x27' + esc(p.product_seq) + '\x27).then(function(){toast(\x27Product copied\x27)})" style="padding:.25rem .5rem;font-size:.72rem;color:#5b7a5e;border:1px solid #5b7a5e;border-radius:3px;background:#fff;cursor:pointer;">\ud83d\udccb Copy</button>';
    h += '<button onclick="_ipcrPreview()" style="padding:.25rem .5rem;font-size:.72rem;background:#8E44AD;color:#fff;border:none;border-radius:3px;cursor:pointer;">\ud83d\udd04 View in Map</button>';
    h += '<div style="display:flex;border:1px solid #5b7a5e;border-radius:3px;overflow:hidden;margin-left:auto;">';
    h += '<button onclick="_ipcrSave(\'plasmid\')" style="padding:.25rem .5rem;font-size:.68rem;font-weight:600;background:#5b7a5e;color:#fff;border:none;cursor:pointer;">\ud83d\udcbe Plasmid</button>';
    h += '<button onclick="_ipcrSave(\'gblock\')" style="padding:.25rem .5rem;font-size:.68rem;background:#fff;color:#e67e22;border:none;border-left:1px solid #d5cec0;cursor:pointer;">gBlock</button>';
    h += '<button onclick="_ipcrSave(\'kitpart\')" style="padding:.25rem .5rem;font-size:.68rem;background:#fff;color:#8E44AD;border:none;border-left:1px solid #d5cec0;cursor:pointer;">Kit Part</button>';
    h += '</div>';
    h += '</div>';
    h += '</div>';

    // Off-targets
    if (r.off_targets && r.off_targets.length > 0) {
      h += '<div style="border:1px solid #e8a838;border-radius:5px;overflow:hidden;">';
      h += '<div style="padding:.4rem .7rem;background:#fdf8f0;font-size:.72rem;font-weight:600;color:#8a6d3b;border-bottom:1px solid #e8a838;">\u26a0\ufe0f Off-Target Products (' + r.off_targets.length + ')</div>';
      h += '<div style="padding:.4rem .7rem;">';
      h += '<table style="width:100%;border-collapse:collapse;font-size:.72rem;">';
      h += '<thead><tr style="border-bottom:1px solid #e8a838;"><th style="text-align:left;padding:.2rem .3rem;color:#8a7f72;">Size</th><th style="text-align:left;padding:.2rem .3rem;color:#8a7f72;">Fwd</th><th style="text-align:left;padding:.2rem .3rem;color:#8a7f72;">Rev</th><th style="text-align:center;padding:.2rem .3rem;color:#8a7f72;">Mismatches</th></tr></thead><tbody>';
      r.off_targets.forEach(function(ot) {
        h += '<tr style="border-bottom:1px solid #f0ebe3;">';
        h += '<td style="padding:.2rem .3rem;font-weight:500;">' + ot.product_length + ' bp</td>';
        h += '<td style="padding:.2rem .3rem;">' + esc(ot.fwd_primer) + ' @ ' + ot.fwd_pos + '</td>';
        h += '<td style="padding:.2rem .3rem;">' + esc(ot.rev_primer) + ' @ ' + ot.rev_pos + '</td>';
        h += '<td style="text-align:center;padding:.2rem .3rem;">' + (ot.fwd_mismatches + ot.rev_mismatches) + '</td>';
        h += '</tr>';
      });
      h += '</tbody></table></div></div>';
    }

    // Stats
    h += '<div style="font-size:.66rem;color:#8a7f72;margin-top:.4rem;">Primer 1: ' + r.p1_bindings + ' binding site(s) \u00b7 Primer 2: ' + r.p2_bindings + ' binding site(s) \u00b7 ' + r.total_products + ' total product(s)</div>';
    h += '</div>';
  }

  h += '</div>';  // close panel container
  return h;
}

function _ipcrToggle() { _cl.ipcr.expanded = !_cl.ipcr.expanded; _clRender(); }

function _ipcrPickPrimer(num) {
  if (typeof window._dlPick === 'function') {                       // the shared DNA picker (the Assembly designer's "Choose the vector" dialog)
    window._dlPick({ title: 'Choose primer ' + num, types: ['primer'], multi: false, okLabel: 'Use', onPick: function (items) { var p = items[0]; if (p && p.sequence) _ipcrSetPrimer(num, p.sequence, p.name); else toast('That primer has no sequence', true); } });
    return;
  }
  _cl.ipcr._picking = num;
  _cl.ipcr._pickFilter = '';
  _clRender();
}

function _ipcrSetPrimer(num, seq, name) {
  _cl.ipcr['primer' + num] = seq;
  _cl.ipcr['name' + num] = name;
  _cl.ipcr._picking = null;
  _clRender();
  toast('Set ' + name);
}

function _ipcrRun() {
  var ip = _cl.ipcr;
  if (!_cl.parsed) { toast('Load a sequence first', true); return; }
  // Read latest values from inputs (in case oninput didn't fire)
  var el1 = document.getElementById('cl-ipcr-p1');
  var el2 = document.getElementById('cl-ipcr-p2');
  var en1 = document.getElementById('cl-ipcr-n1');
  var en2 = document.getElementById('cl-ipcr-n2');
  if (el1) ip.primer1 = el1.value;
  if (el2) ip.primer2 = el2.value;
  if (en1) ip.name1 = en1.value;
  if (en2) ip.name2 = en2.value;
  if (!ip.primer1 || !ip.primer2) { toast('Enter both primers', true); return; }
  ip.loading = true; ip.result = null; _clRender();
  var isCirc = (_cl.parsed.topology || '').toLowerCase() !== 'linear';
  api('POST', '/api/cloning/in-silico-pcr', {
    template_seq: _cl.parsed.seq,
    primer1: ip.primer1,
    primer2: ip.primer2,
    primer1_name: ip.name1 || 'Primer 1',
    primer2_name: ip.name2 || 'Primer 2',
    circular: isCirc,
    max_mismatches: ip.maxMm || 2,
    annotations: (_cl.parsed.annotations || []).map(function(a) {
      return { name: a.name, start: a.start, end: a.end, direction: a.direction, color: a.color, type: a.type };
    }),
    template_name: _cl.parsed.name || 'template',
  }).then(function(data) {
    ip.loading = false; ip.result = data; _clRender();
  }).catch(function(err) {
    ip.loading = false; toast('iPCR failed: ' + (err.message || err), true); _clRender();
  });
}

function _ipcrPreview() {
  history.pushState({ cl: 'product' }, '', '#product');
  var r = _cl.ipcr.result;
  if (!r || !r.primary) return;
  var p = r.primary;
  var product = {
    name: 'iPCR Product (' + p.product_length + 'bp)',
    seq: p.product_seq,
    sequence: p.product_seq,
    length: p.product_seq.length,
    annotations: p.product_annotations || [],
    topology: 'linear',
  };
  _cl.pd._productPreview = product;
  _cl.pd._productBaseBody = {
    mode: 'pcr',
    product_seq: p.product_seq,
    product_annotations: p.product_annotations || [],
  };
  _cl.parsed = product;
  _cl.pd._viewingProduct = true;
  _seqVizForceRefresh();
  _clRender();
  toast('iPCR product: ' + p.product_length + ' bp');
}

function _ipcrSave(saveAs) {
  var r = _cl.ipcr.result;
  if (!r || !r.primary) { toast('Run iPCR first', true); return; }
  var p = r.primary;
  var typeLabel = { plasmid: 'plasmid', gblock: 'gBlock', kitpart: 'kit part', part: 'part' }[saveAs] || saveAs;
  var defaultName = 'iPCR ' + (p.product_length) + 'bp from ' + (_cl.parsed ? _cl.parsed.name : 'template');
  var name = prompt('Name for the new ' + typeLabel + ':', defaultName);
  if (!name) return;

  toast('Saving as ' + typeLabel + '\u2026');
  api('POST', '/api/cloning/save-product', {
    mode: 'pcr',
    product_seq: p.product_seq,
    product_annotations: p.product_annotations || [],
    product_name: name,
    save_as: saveAs,
    topology: _cl.ipcr._saveTopo || 'linear',
    overwrite: true,
    template_name: _cl.parsed ? _cl.parsed.name : 'template',
  }).then(function(data) {
    var savedType = data.save_as || 'plasmid';
    toast('Saved as ' + typeLabel + ': ' + data.plasmid_name);
    _clLoadSequences().then(function() {
      _clSelectSequence(savedType, data.plasmid_id);
    });
  }).catch(function(err) { toast('Save failed: ' + (err.message || err), true); });
}

function _saToggle() { _cl.sa.expanded = !_cl.sa.expanded; _clRender(); }
function _saSetMode(m) { _cl.sa.mode = m; _clRender(); }

// ORFs
function _saOrfSetMin(val) { _cl.sa.orfs.minLen = parseInt(val, 10) || 100; }
function _saOrfRun() {
  if (!_cl.parsed) { toast('Load a sequence first', true); return; }
  var o = _cl.sa.orfs;
  o.loading = true; o.result = null; o.hiddenOrfs = {}; o.expandedOrf = null; _clRender();
  api('POST', '/api/cloning/find-orfs', {
    seq: _cl.parsed.seq, min_length: o.minLen,
    circular: (_cl.parsed.topology || '').toLowerCase() === 'circular',
  }).then(function(data) {
    o.loading = false; o.result = data;
    o.hiddenOrfs = {}; // Start with all visible
    _clRender();
    setTimeout(function() { _clRenderSeqViz(); }, 80);
  }).catch(function(err) { o.loading = false; toast('ORF search failed: ' + (err.message || err), true); _clRender(); });
}
function _saOrfToggleMap() {
  _cl.sa.orfs.showOnMap = !_cl.sa.orfs.showOnMap;
  _cl.sa.orfs.hiddenOrfs = {}; // Reset individual visibility
  _clRender();
  setTimeout(function() { _clRenderSeqViz(); }, 80);
}
function _saOrfExpand(idx) {
  _cl.sa.orfs.expandedOrf = _cl.sa.orfs.expandedOrf === idx ? null : idx;
  _clRenderKeepScroll('cl-orf-list');
}
function _saOrfCopyProt(idx) {
  var orfs = (_cl.sa.orfs.result || {}).orfs || [];
  if (orfs[idx]) { navigator.clipboard.writeText(orfs[idx].protein).then(function() { toast('Protein copied'); }); }
}
function _saOrfCopyDna(idx) {
  if (!_cl.parsed) return;
  var orfs = (_cl.sa.orfs.result || {}).orfs || [];
  var o = orfs[idx];
  if (!o) return;
  var seq = _cl.parsed.seq;
  var dna = o.start < o.end ? seq.substring(o.start, o.end) : seq.substring(o.start) + seq.substring(0, o.end);
  if (o.direction === -1) dna = _clRcSeq(dna);
  navigator.clipboard.writeText(dna).then(function() { toast('DNA copied (' + dna.length + ' bp)'); });
}

// Simple client-side RC for copy
function _clRcSeq(s) {
  var comp = { A: 'T', T: 'A', G: 'C', C: 'G', N: 'N', a: 't', t: 'a', g: 'c', c: 'g' };
  return s.split('').reverse().map(function(b) { return comp[b] || 'N'; }).join('');
}
// Complement without reversing (for finding reverse primer binding sites)
function _clCompSeq(s) {
  var comp = { A: 'T', T: 'A', G: 'C', C: 'G', N: 'N', a: 't', t: 'a', g: 'c', c: 'g' };
  return s.split('').map(function(b) { return comp[b] || 'N'; }).join('');
}

// Toggle individual ORF on/off the map
function _saOrfToggleOne(idx) {
  if (_cl.sa.orfs.hiddenOrfs[idx]) {
    delete _cl.sa.orfs.hiddenOrfs[idx];
  } else {
    _cl.sa.orfs.hiddenOrfs[idx] = true;
  }
  // Save scroll, re-render list only, then explicitly refresh SeqViz
  var listEl = document.getElementById('cl-orf-list');
  var scrollY = listEl ? listEl.scrollTop : 0;
  _clRender();
  setTimeout(function() {
    var listEl2 = document.getElementById('cl-orf-list');
    if (listEl2) listEl2.scrollTop = scrollY;
    _clRenderSeqViz();
  }, 80);
}

// Render helper that preserves scroll position of a container
function _clRenderKeepScroll(containerId) {
  var el = document.getElementById(containerId);
  var scrollTop = el ? el.scrollTop : 0;
  _clRender();
  setTimeout(function() {
    var el2 = document.getElementById(containerId);
    if (el2) el2.scrollTop = scrollTop;
  }, 10);
}

// Add an ORF as a feature/annotation
function _saOrfAddFeature(idx) {
  var orfs = (_cl.sa.orfs.result || {}).orfs || [];
  var orf = orfs[idx];
  if (!orf || !_cl.parsed) return;
  var orfColors = ['#e74c3c', '#3498db', '#2ecc71', '#f39c12', '#9b59b6', '#1abc9c'];
  var color = orfColors[idx % orfColors.length];
  var name = prompt('Feature name:', 'ORF ' + orf.length_aa + 'aa (frame ' + (orf.direction === 1 ? '+' : '') + orf.frame + ')');
  if (!name) return;
  if (!_cl.parsed.annotations) _cl.parsed.annotations = [];
  _cl.parsed.annotations.push({
    name: name,
    start: orf.start,
    end: orf.end,
    direction: orf.direction,
    color: color,
    type: 'CDS',
  });
  _cl.featuresDirty = true;
  _cl.featuresOpen = true;
  toast('Added "' + name + '" as CDS feature');
  _clRender();
  setTimeout(function() { _clRenderSeqViz(); }, 50);
}

// Add any feature from stash (used by primer cards, etc.)
function _clAddAsFeature(stashIdx) {
  var feat = (window._featStash || [])[stashIdx];
  if (!feat || !_cl.parsed) return;
  var name = prompt('Feature name:', feat.name || 'feature');
  if (!name) return;
  if (!_cl.parsed.annotations) _cl.parsed.annotations = [];
  _cl.parsed.annotations.push({
    name: name,
    start: feat.start,
    end: feat.end,
    direction: feat.direction || 1,
    color: feat.color || '#E67E22',
    type: feat.type || 'primer_bind',
  });
  _cl.featuresDirty = true;
  _cl.featuresOpen = true;
  toast('Added "' + name + '" as ' + (feat.type || 'primer_bind') + ' feature');
  _clRender();
  setTimeout(function() { _clRenderSeqViz(); }, 50);
}

// RE
function _saReSetEnz(val) { _cl.sa.re.enzymes = val; }
function _saReRun() {
  if (!_cl.parsed) { toast('Load a sequence first', true); return; }
  var re = _cl.sa.re;
  re.loading = true; re.result = null; _clRender();
  var enzList = re.enzymes ? re.enzymes.split(',').map(function(s) { return s.trim(); }).filter(Boolean) : null;
  api('POST', '/api/cloning/restriction-analysis', {
    seq: _cl.parsed.seq, enzymes: enzList,
    circular: (_cl.parsed.topology || '').toLowerCase() === 'circular',
  }).then(function(data) {
    re.loading = false; re.result = data; _clRender();
    setTimeout(function() { _clRenderSeqViz(); }, 50);
  }).catch(function(err) { re.loading = false; toast('RE analysis failed: ' + (err.message || err), true); _clRender(); });
}
function _saReToggleMap() { _cl.sa.re.showOnMap = !_cl.sa.re.showOnMap; _clRender(); setTimeout(function() { _clRenderSeqViz(); }, 50); }
function _saReFilter(f) { _cl.sa.re.filterCuts = f; _clRender(); }

// Digest
function _saDigestSetEnz(val) { _cl.sa.digest.enzymes = val; }
function _saDigestQuickAdd(name) {
  var cur = _cl.sa.digest.enzymes;
  var list = cur ? cur.split(',').map(function(s) { return s.trim(); }).filter(Boolean) : [];
  if (list.indexOf(name) === -1) {
    list.push(name);
    _cl.sa.digest.enzymes = list.join(', ');
    _clRender();
  }
}
function _saDigestRun() {
  if (!_cl.parsed) { toast('Load a sequence first', true); return; }
  var d = _cl.sa.digest;
  var enzList = d.enzymes ? d.enzymes.split(',').map(function(s) { return s.trim(); }).filter(Boolean) : [];
  if (enzList.length < 1) { toast('Enter at least one enzyme', true); return; }
  if (enzList.length > 3) { toast('Maximum 3 enzymes', true); return; }
  d.loading = true; d.result = null; _clRender();
  api('POST', '/api/cloning/digest', {
    seq: _cl.parsed.seq, enzymes: enzList,
    circular: (_cl.parsed.topology || '').toLowerCase() === 'circular',
  }).then(function(data) {
    d.loading = false; d.result = data; _clRender();
  }).catch(function(err) { d.loading = false; toast('Digest failed: ' + (err.message || err), true); _clRender(); });
}

// BLAST
function _saBlastSetSeq(val) { _cl.sa.blast.seq = val; }
function _saBlastSet(field, val) {
  if (field === 'maxHits') _cl.sa.blast.maxHits = parseInt(val, 10) || 10;
  else _cl.sa.blast[field] = val;
}
function _saBlastExpand(idx) { _cl.sa.blast.expandedHit = _cl.sa.blast.expandedHit === idx ? null : idx; _clRender(); }
function _saBlastRun() {
  var b = _cl.sa.blast;
  var seq = _clCleanSeq(b.seq);
  if (seq.length < 10) { toast('Sequence too short (min 10bp)', true); return; }
  if (seq.length > 10000) { toast('Sequence too long for web BLAST (max 10,000bp)', true); return; }
  b.loading = true; b.result = null; b.expandedHit = null; _clRender();
  api('POST', '/api/cloning/blast', {
    seq: seq, program: b.program, database: b.database, max_hits: b.maxHits,
  }).then(function(data) {
    b.loading = false; b.result = data; _clRender();
  }).catch(function(err) {
    b.loading = false;
    toast('BLAST failed: ' + (err.message || err), true);
    _clRender();
  });
}

// Known features scan
function _saScanRun() {
  if (!_cl.parsed) { toast('Load a sequence first', true); return; }
  var sc = _cl.sa.scan;
  sc.loading = true; sc.result = null; sc.filterCat = 'all'; _clRender();
  api('POST', '/api/cloning/scan-features', {
    seq: _cl.parsed.seq,
    circular: (_cl.parsed.topology || '').toLowerCase() === 'circular',
  }).then(function(data) {
    sc.loading = false; sc.result = data; _clRender();
    setTimeout(function() { _clRenderSeqViz(); }, 80);
  }).catch(function(err) { sc.loading = false; toast('Scan failed: ' + (err.message || err), true); _clRender(); });
}
function _saScanToggleMap() {
  _cl.sa.scan.showOnMap = !_cl.sa.scan.showOnMap;
  _clRender();
  setTimeout(function() { _clRenderSeqViz(); }, 80);
}
function _saScanFilter(cat) { _cl.sa.scan.filterCat = cat; _clRender(); }
function _saScanAddFeature(idx) {
  var features = (_cl.sa.scan.result || {}).features || [];
  var f = features[idx];
  if (!f || !_cl.parsed) return;
  var name = prompt('Feature name:', f.name);
  if (!name) return;
  if (!_cl.parsed.annotations) _cl.parsed.annotations = [];
  _cl.parsed.annotations.push({
    name: name, start: f.start, end: f.end,
    direction: f.direction, color: f.color, type: f.type,
  });
  _cl.featuresDirty = true;
  _cl.featuresOpen = true;
  toast('Added "' + name + '" as ' + f.type + ' feature');
  _clRender();
  setTimeout(function() { _clRenderSeqViz(); }, 80);
}

// Seq tools
function _saToolsInput(val) { _cl.sa.tools.input = val; }
function _saToolsRun(op) {
  var seq = _clCleanSeq(_cl.sa.tools.input);
  if (!seq) { toast('Enter a sequence first', true); return; }
  var labels = { rc: 'Reverse Complement', complement: 'Complement', reverse: 'Reverse', translate: 'Translation' };
  api('POST', '/api/cloning/seq-tool', { seq: seq, operation: op })
    .then(function(data) {
      _cl.sa.tools.result = data.result;
      _cl.sa.tools.lastOp = labels[op] || op;
      _clRender();
      // Keep textarea focused
      var ta = document.getElementById('cl-sa-tools-input');
      if (ta) ta.focus();
    }).catch(function(err) { toast('Error: ' + (err.message || err), true); });
}
function _saToolsTm() {
  var seq = _clCleanSeq(_cl.sa.tools.input);
  if (!seq) { toast('Enter a sequence first', true); return; }
  api('POST', '/api/cloning/tm-calc', { seq: seq })
    .then(function(data) {
      _cl.sa.tools.result = 'Tm: ' + data.tm + '\u00b0C  |  GC: ' + data.gc_percent + '%  |  Length: ' + data.length + ' bp';
      _cl.sa.tools.lastOp = 'Tm Calculator';
      _clRender();
    }).catch(function(err) { toast('Error: ' + (err.message || err), true); });
}

// Protein analysis (ProtParam via backend). Uses whatever's in the Tools
// textarea. If it looks like protein (has non-DNA letters), sends is_dna
// = false; otherwise treats as DNA and translates in frame 1 (user can
// change frame in the modal and re-run). Modal shows MW / pI /
// instability / GRAVY / extinction / aa composition.
function _saToolsProteinAnalysis() {
  var raw = (_cl.sa.tools.input || '').trim();
  if (!raw) { toast('Paste a DNA or protein sequence first', true); return; }
  var isDna = _clLooksLikeDna(raw);
  _clShowProteinAnalysisModal(raw, isDna, 1);
}

// Heuristic — treat as DNA if 90%+ of alphabetic characters are ATGCUN.
// Otherwise it's a protein sequence.
function _clLooksLikeDna(s) {
  var letters = s.toUpperCase().replace(/[^A-Z]/g, '');
  if (!letters) return true;
  var dnaChars = letters.replace(/[^ATGCUN]/g, '').length;
  return (dnaChars / letters.length) >= 0.9;
}

function _clShowProteinAnalysisModal(sequence, isDna, frame) {
  // Kick off the fetch first, THEN render the modal so we can show a
  // loading state and then update in place.
  var existing = document.getElementById('cl-protein-modal');
  if (existing) existing.remove();
  var modal = document.createElement('div');
  modal.id = 'cl-protein-modal';
  modal.className = 'rem-notify-backdrop';  // reuse the same overlay CSS
  modal.innerHTML =
    '<div class="rem-notify-card" style="width:min(640px,92vw)">' +
      '<div class="rem-notify-header">' +
        '<h3>Protein analysis</h3>' +
        '<button onclick="document.getElementById(\'cl-protein-modal\').remove()" title="Close">&times;</button>' +
      '</div>' +
      '<div class="rem-notify-body" id="cl-protein-body">' +
        '<div style="text-align:center;padding:24px;color:#8a7f72">Computing\u2026</div>' +
      '</div>' +
    '</div>';
  document.body.appendChild(modal);

  api('POST', '/api/cloning/protein-analysis', {
    sequence: sequence, is_dna: !!isDna, frame: frame || 1
  }).then(function(data) {
    var body = document.getElementById('cl-protein-body');
    if (body) body.innerHTML = _clRenderProteinAnalysis(data, sequence, isDna, frame);
  }).catch(function(err) {
    var body = document.getElementById('cl-protein-body');
    if (body) body.innerHTML = '<div style="color:#c0392b;padding:12px">Error: ' + esc(err.message || String(err)) + '</div>';
  });
}

function _clRenderProteinAnalysis(d, srcSeq, isDna, currentFrame) {
  // Row helper. Grouped by category.
  function row(label, value, unit, hint) {
    return '<tr>' +
      '<td style="padding:4px 8px;color:#6a5f52;font-size:12px" title="' + (hint || '') + '">' + label + '</td>' +
      '<td style="padding:4px 8px;font-family:monospace;font-size:13px;text-align:right">' + value + (unit ? ' <span style="color:#8a7f72;font-size:11px">' + unit + '</span>' : '') + '</td>' +
    '</tr>';
  }
  var stableCol = d.instability_class === 'stable' ? '#5b7a5e' : '#c98a4a';

  // Frame picker only if the input was DNA
  var framePicker = '';
  if (isDna) {
    framePicker = '<div style="margin-bottom:10px;font-size:12px;color:#6a5f52">' +
      'Reading frame: ' +
      [1, 2, 3].map(function(f) {
        var active = f === currentFrame;
        return '<button onclick="_clShowProteinAnalysisModal(' +
          JSON.stringify(srcSeq).replace(/"/g, '&quot;') + ',true,' + f + ')"' +
          ' style="margin-left:4px;padding:2px 8px;border:1px solid ' + (active ? '#5b7a5e' : '#d5cec0') +
          ';background:' + (active ? '#5b7a5e' : '#fff') + ';color:' + (active ? '#fff' : '#4a4139') +
          ';border-radius:3px;cursor:pointer;font-size:11px">Frame ' + f + '</button>';
      }).join('') +
    '</div>';
  }

  // Warning if we dropped non-standard residues
  var warn = '';
  if (d.nonstandard_dropped > 0) {
    warn = '<div style="background:#fef5e7;border:1px solid #e8d5a7;padding:6px 10px;border-radius:4px;font-size:12px;color:#8a6f4a;margin-bottom:10px">' +
      '&#9888; Dropped ' + d.nonstandard_dropped + ' non-standard residue' +
      (d.nonstandard_dropped === 1 ? '' : 's') + ' (X or ambiguous) before analysis.' +
    '</div>';
  }

  // Amino acid composition — top 5 by frequency
  var aaPairs = Object.keys(d.aa_percent).map(function(k) { return [k, d.aa_percent[k]]; });
  aaPairs.sort(function(a, b) { return b[1] - a[1]; });
  var aaTop = aaPairs.slice(0, 8).map(function(p) {
    return '<span style="display:inline-block;margin:2px 4px;padding:2px 6px;background:#faf8f4;border:1px solid #e8e2d8;border-radius:3px;font-family:monospace;font-size:11px">' +
      p[0] + ' ' + p[1].toFixed(1) + '%</span>';
  }).join('');

  return framePicker + warn +
    '<div style="display:grid;grid-template-columns:1fr 1fr;gap:16px">' +
      '<div>' +
        '<h4 style="margin:0 0 6px;font-size:12px;color:#8a7f72;text-transform:uppercase;letter-spacing:.05em">Basic</h4>' +
        '<table style="width:100%;border-collapse:collapse">' +
          row('Length',              d.protein_length, 'aa') +
          row('Molecular weight',    d.mw_kda,         'kDa', 'Monoisotopic MW of the protein chain') +
          row('&nbsp;',              d.mw_da,          'Da') +
          row('Isoelectric point',   d.pi,             '', 'pH at which the protein has no net charge') +
        '</table>' +
      '</div>' +
      '<div>' +
        '<h4 style="margin:0 0 6px;font-size:12px;color:#8a7f72;text-transform:uppercase;letter-spacing:.05em">Stability</h4>' +
        '<table style="width:100%;border-collapse:collapse">' +
          row('Instability index',   '<span style="color:' + stableCol + ';font-weight:600">' + d.instability_index + '</span>',
              '', 'Guruprasad 1990. >40 predicts unstable in test tube.') +
          row('&nbsp;',              '<span style="color:' + stableCol + ';font-size:11px">' + d.instability_class + '</span>', '') +
          row('Aliphatic index',     d.aliphatic_index, '', 'Higher = more thermostable') +
          row('GRAVY',               d.gravy,          '', 'Grand average hydropathy. + = hydrophobic') +
          row('Aromaticity',         d.aromaticity,    '', 'Fraction F+Y+W') +
        '</table>' +
      '</div>' +
    '</div>' +
    '<h4 style="margin:12px 0 6px;font-size:12px;color:#8a7f72;text-transform:uppercase;letter-spacing:.05em">Extinction coefficient (280 nm)</h4>' +
    '<table style="width:100%;border-collapse:collapse">' +
      row('Oxidised (Cys form S-S)',   d.extinction_280_oxidised, 'M\u207B\u00B9 cm\u207B\u00B9') +
      row('Reduced (Cys free)',        d.extinction_280_reduced,  'M\u207B\u00B9 cm\u207B\u00B9') +
    '</table>' +
    '<h4 style="margin:12px 0 6px;font-size:12px;color:#8a7f72;text-transform:uppercase;letter-spacing:.05em">Amino acid composition (top 8)</h4>' +
    '<div>' + aaTop + '</div>' +
    '<h4 style="margin:12px 0 6px;font-size:12px;color:#8a7f72;text-transform:uppercase;letter-spacing:.05em">Protein sequence</h4>' +
    '<div style="font-family:monospace;font-size:11px;word-break:break-all;line-height:1.5;padding:8px;background:#faf8f4;border:1px solid #e8e2d8;border-radius:4px;max-height:120px;overflow:auto">' +
      esc(d.protein_sequence) +
    '</div>';
}

function _saToolsCopy() {
  if (_cl.sa.tools.result) { navigator.clipboard.writeText(_cl.sa.tools.result).then(function() { toast('Copied'); }); }
}

/* ── global actions ────────────────────────────────────────── */
function _clSetTab(tab) { _cl.tab = tab; _clRender(); }
function _clToggleView(which) {
  if (which === 'circular') _cl.showCircular = !_cl.showCircular;
  else if (which === 'translation') {
    /* auto (the CDS are translated) -> off -> all (CDS + ORF / three-frame fallbacks) -> auto */
    var _aaMsg;
    if (!_cl.showTranslation && _cl.aaAuto !== false) { _cl.aaAuto = false; _aaMsg = 'Amino acids: off'; }
    else if (!_cl.showTranslation) { _cl.showTranslation = true; _aaMsg = 'Amino acids: CDS, plus ORFs or all three frames when there is no CDS'; }
    else { _cl.showTranslation = false; _cl.aaAuto = true; _aaMsg = 'Amino acids: automatic (' + (_cl.aaScan === false ? 'annotated CDS only' : 'annotated CDS + ORFs of at least ' + (_cl.aaMin || 100) + ' aa found by scanning') + ')'; }
    toast(_aaMsg); _seqVizForceRefresh(); _clRender(); return;
  }
  else _cl.showLinear = !_cl.showLinear;
  // Ensure at least one is visible
  if (!_cl.showCircular && !_cl.showLinear) {
    if (which === 'circular') _cl.showLinear = true;
    else _cl.showCircular = true;
  }
  _clRender();
}
function _clFilterChange(val) { _cl.filter = val; _clRender(); }
function _clOcFilterChange(val) { _cl.ocFilter = val; _clRender(); }
function _clToggleSidebar() { if (typeof window._pfToggle === 'function') { window._pfToggle(); return; } _cl.sidebarOpen = !_cl.sidebarOpen; _clRender(); }          // the \u00bb button opens the DNA panel (Alt+P) instead
function _clToggleOcSidebar() { _cl.ocSidebarOpen = !_cl.ocSidebarOpen; _clRender(); }
function _clToggleFeatures() { _cl.featuresOpen = !_cl.featuresOpen; _clRender(); }

/* ── Reindex origin ───────────────────────────────────────── */
function _clReindex() {
  if (!_cl.parsed || !_cl.selected) { toast('No sequence loaded', true); return; }
  if ((_cl.parsed.topology || '').toLowerCase() !== 'circular') { toast('Reindex only works on circular sequences', true); return; }

  var sel = _cl.lastSelection || { start: 0, end: 0 };
  var defaultPos = sel.start > 0 ? sel.start : 0;
  var input = prompt('Enter new origin position (current selection start: ' + defaultPos + '):', String(defaultPos));
  if (input === null) return;
  var newOrigin = parseInt(input, 10);
  if (isNaN(newOrigin) || newOrigin < 0 || newOrigin >= _cl.parsed.length) {
    toast('Invalid position (0\u2013' + (_cl.parsed.length - 1) + ')', true);
    return;
  }
  if (newOrigin === 0) { toast('Already at origin 0', false); return; }

  _cl.loading = true;
  _clRender();
  api('POST', '/api/cloning/sequences/' + _cl.selected.type + '/' + _cl.selected.id + '/reindex', {
    new_origin: newOrigin,
  }).then(function(data) {
    _cl.parsed = data;
    _cl.loading = false;
    _cl.lastSelection = { start: 0, end: 0 };
    toast('Origin moved to position ' + newOrigin + ' \u2014 sequence reindexed');
    _clRender();
    setTimeout(function() { _clRenderSeqViz(); }, 50);
  }).catch(function(err) {
    _cl.loading = false;
    toast('Reindex failed: ' + (err.message || err), true);
    _clRender();
  });
}

/* ── Sequence search (forward + reverse complement) ──────── */
function _clSearchToggle() {
  _cl.search.open = !_cl.search.open;
  if (!_cl.search.open) {
    _cl.search.query = '';
    _cl.search.results = null;
    _cl.search.activeIdx = 0;
  }
  _clRender();
  if (_cl.search.open) {
    setTimeout(function() {
      var el = document.getElementById('cl-search-input');
      if (el) el.focus();
    }, 50);
  }
  setTimeout(function() { _clRenderSeqViz(); }, 60);
}

function _clSearchRun(query) {
  _cl.search.query = query;
  var q = query.toUpperCase().replace(/[^ATGCN]/g, '');
  if (q.length < 3) {
    _cl.search.results = null;
    _cl.search.activeIdx = 0;
    _clRender();
    return;
  }
  if (!_cl.parsed || !_cl.parsed.seq) return;

  var seq = _cl.parsed.seq.toUpperCase();
  var results = [];

  // Search forward strand
  var pos = 0;
  while (true) {
    var idx = seq.indexOf(q, pos);
    if (idx === -1) break;
    results.push({ start: idx, end: idx + q.length, strand: 'fwd', pos: idx });
    pos = idx + 1;
  }

  // RC the query and search forward strand (finds reverse complement matches)
  var rcQ = _clRcSeq(q);
  if (rcQ !== q) { // avoid duplicate matches for palindromes
    pos = 0;
    while (true) {
      var idx2 = seq.indexOf(rcQ, pos);
      if (idx2 === -1) break;
      results.push({ start: idx2, end: idx2 + rcQ.length, strand: 'rc', pos: idx2 });
      pos = idx2 + 1;
    }
  }

  // Complement (no reverse) — finds where a reverse primer binds on the template
  var compQ = _clCompSeq(q);
  if (compQ !== q && compQ !== rcQ) { // avoid duplicates
    pos = 0;
    while (true) {
      var idx3 = seq.indexOf(compQ, pos);
      if (idx3 === -1) break;
      results.push({ start: idx3, end: idx3 + compQ.length, strand: 'comp', pos: idx3 });
      pos = idx3 + 1;
    }
  }

  // Sort by position
  results.sort(function(a, b) { return a.start - b.start; });

  _cl.search.results = results;
  _cl.search.activeIdx = 0;
  _clRender();
  setTimeout(function() {
    var el = document.getElementById('cl-search-input');
    if (el) { el.focus(); el.setSelectionRange(query.length, query.length); }
    _clRenderSeqViz();
  }, 30);
}

function _clSearchNext() {
  if (!_cl.search.results || _cl.search.results.length === 0) return;
  _cl.search.activeIdx = (_cl.search.activeIdx + 1) % _cl.search.results.length;
  _clRender();
  setTimeout(function() {
    var el = document.getElementById('cl-search-input');
    if (el) el.focus();
    _clRenderSeqViz();
  }, 30);
}

function _clSearchPrev() {
  if (!_cl.search.results || _cl.search.results.length === 0) return;
  _cl.search.activeIdx = (_cl.search.activeIdx - 1 + _cl.search.results.length) % _cl.search.results.length;
  _clRender();
  setTimeout(function() {
    var el = document.getElementById('cl-search-input');
    if (el) el.focus();
    _clRenderSeqViz();
  }, 30);
}

/* ── Feature editor functions ──────────────────────────────── */
var _featureTypes = ['CDS', 'gene', 'promoter', 'terminator', 'rep_origin', 'primer_bind', 'misc_feature', 'regulatory', 'protein_bind', 'RBS', 'enhancer', 'polyA_signal', 'sig_peptide'];

// Draggable panel position (persists across re-renders)
var _featPanelPos = { x: -1, y: -1 };

function _clRenderFeaturePanel() {
  var isNew = _cl.editFeature === 'new';
  var a;
  if (isNew) {
    // Auto-fill from last SeqViz selection
    var ls = _cl.lastSelection || { start: 0, end: 0 };
    var useSelection = ls.end > ls.start;
    a = { name: '', type: 'misc_feature', start: useSelection ? ls.start : 0, end: useSelection ? ls.end : 100, direction: 1, color: '#95A5A6' };
  } else {
    a = (_cl.parsed.annotations[_cl.editFeature] || null);
  }
  if (!a) return '';

  // Default position: top-right of viewport
  if (_featPanelPos.x < 0) { _featPanelPos.x = Math.max(20, window.innerWidth - 420); _featPanelPos.y = 80; }

  var h = '';
  h += '<div id="cl-feat-panel" style="position:fixed;z-index:1000;left:' + _featPanelPos.x + 'px;top:' + _featPanelPos.y + 'px;width:360px;max-width:90vw;background:#faf8f4;border:1px solid #d5cec0;border-radius:8px;box-shadow:0 8px 30px rgba(0,0,0,.2);">';

  // Drag handle / title bar
  h += '<div id="cl-feat-drag" style="display:flex;align-items:center;justify-content:space-between;padding:.5rem .8rem;cursor:move;background:#f0ebe3;border-radius:8px 8px 0 0;border-bottom:1px solid #d5cec0;user-select:none;">';
  h += '<span style="font-size:.82rem;font-weight:600;color:#4a4139;">' + (isNew ? '\u2795 Add Feature' : '\u270f\ufe0f Edit Feature') + '</span>';
  h += '<button onclick="_clFeatModalClose()" style="padding:.1rem .35rem;font-size:.8rem;border:none;background:none;color:#8a7f72;cursor:pointer;" title="Close">\u2715</button>';
  h += '</div>';

  h += '<div style="padding:.8rem;">';

  // Name
  h += '<div style="margin-bottom:.5rem;"><label style="display:block;font-size:.68rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;margin-bottom:.2rem;">Name</label>';
  h += '<input id="cl-feat-name" type="text" value="' + esc(a.name) + '" style="width:100%;box-sizing:border-box;padding:.35rem .5rem;border:1px solid #d5cec0;border-radius:4px;background:#fff;font-size:.82rem;color:#4a4139;" /></div>';

  // Type + Color
  h += '<div style="display:grid;grid-template-columns:1fr auto;gap:.5rem;margin-bottom:.5rem;">';
  h += '<div><label style="display:block;font-size:.68rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;margin-bottom:.2rem;">Type</label>';
  h += '<select id="cl-feat-type" style="width:100%;box-sizing:border-box;padding:.35rem .5rem;border:1px solid #d5cec0;border-radius:4px;background:#fff;font-size:.8rem;color:#4a4139;">';
  _featureTypes.forEach(function(t) {
    h += '<option value="' + t + '"' + (a.type === t ? ' selected' : '') + '>' + t + '</option>';
  });
  h += '</select></div>';
  h += '<div><label style="display:block;font-size:.68rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;margin-bottom:.2rem;">Color</label>';
  h += '<input id="cl-feat-color" type="color" value="' + esc(a.color || '#95A5A6') + '" style="width:40px;height:30px;border:1px solid #d5cec0;border-radius:4px;padding:0;cursor:pointer;" /></div>';
  h += '</div>';

  // Start + End + Direction
  h += '<div style="display:grid;grid-template-columns:1fr 1fr auto;gap:.5rem;margin-bottom:.5rem;">';
  h += '<div><label style="display:block;font-size:.68rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;margin-bottom:.2rem;">Start</label>';
  h += '<input id="cl-feat-start" type="number" min="0" value="' + a.start + '" style="width:100%;box-sizing:border-box;padding:.35rem .5rem;border:1px solid #d5cec0;border-radius:4px;background:#fff;font-size:.82rem;color:#4a4139;font-family:\'SF Mono\',Monaco,Consolas,monospace;" /></div>';
  h += '<div><label style="display:block;font-size:.68rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;margin-bottom:.2rem;">End</label>';
  h += '<input id="cl-feat-end" type="number" min="0" value="' + a.end + '" style="width:100%;box-sizing:border-box;padding:.35rem .5rem;border:1px solid #d5cec0;border-radius:4px;background:#fff;font-size:.82rem;color:#4a4139;font-family:\'SF Mono\',Monaco,Consolas,monospace;" /></div>';
  h += '<div><label style="display:block;font-size:.68rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;margin-bottom:.2rem;">Dir</label>';
  h += '<div style="display:flex;border:1px solid #d5cec0;border-radius:4px;overflow:hidden;">';
  h += '<button onclick="_clFeatSetDir(1)" id="cl-feat-dir-fwd" style="padding:.35rem .55rem;font-size:.8rem;border:none;cursor:pointer;' + (a.direction === 1 ? 'background:#5b7a5e;color:#fff;' : 'background:#faf8f4;color:#4a4139;') + '">\u2192</button>';
  h += '<button onclick="_clFeatSetDir(-1)" id="cl-feat-dir-rev" style="padding:.35rem .55rem;font-size:.8rem;border:none;cursor:pointer;' + (a.direction === -1 ? 'background:#5b7a5e;color:#fff;' : 'background:#faf8f4;color:#4a4139;') + '">\u2190</button>';
  h += '</div></div>';
  h += '</div>';

  // Hint
  if (isNew) {
    h += '<div style="font-size:.7rem;color:#8a7f72;margin-bottom:.5rem;font-style:italic;">Drag-select on the map to update start/end positions.</div>';
  }

  // Buttons
  h += '<div style="display:flex;gap:.4rem;justify-content:flex-end;">';
  h += '<button onclick="_clFeatModalClose()" style="padding:.35rem .7rem;font-size:.78rem;color:#8a7f72;border:1px solid #d5cec0;border-radius:4px;background:#fff;cursor:pointer;">Cancel</button>';
  h += '<button onclick="_clFeatModalSave()" style="padding:.35rem .7rem;font-size:.78rem;font-weight:600;background:#5b7a5e;color:#fff;border:none;border-radius:4px;cursor:pointer;">' + (isNew ? 'Add' : 'Save') + '</button>';
  h += '</div>';

  h += '</div>'; // padding
  h += '</div>'; // panel
  return h;
}

// Direction toggle for the feature panel
var _featEditDir = 1;
function _clFeatSetDir(dir) {
  _featEditDir = dir;
  var fwd = document.getElementById('cl-feat-dir-fwd');
  var rev = document.getElementById('cl-feat-dir-rev');
  if (fwd) fwd.style.cssText = 'padding:.35rem .55rem;font-size:.8rem;border:none;cursor:pointer;' + (dir === 1 ? 'background:#5b7a5e;color:#fff;' : 'background:#faf8f4;color:#4a4139;');
  if (rev) rev.style.cssText = 'padding:.35rem .55rem;font-size:.8rem;border:none;cursor:pointer;' + (dir === -1 ? 'background:#5b7a5e;color:#fff;' : 'background:#faf8f4;color:#4a4139;');
}

// Drag logic — init after render
function _clInitFeatDrag() {
  var panel = document.getElementById('cl-feat-panel');
  var handle = document.getElementById('cl-feat-drag');
  if (!panel || !handle) return;
  var dragging = false, startX = 0, startY = 0, origX = 0, origY = 0;
  handle.addEventListener('mousedown', function(e) {
    dragging = true;
    startX = e.clientX; startY = e.clientY;
    origX = panel.offsetLeft; origY = panel.offsetTop;
    e.preventDefault();
  });
  document.addEventListener('mousemove', function(e) {
    if (!dragging) return;
    var dx = e.clientX - startX, dy = e.clientY - startY;
    var nx = origX + dx, ny = origY + dy;
    // Clamp to viewport
    nx = Math.max(0, Math.min(nx, window.innerWidth - 100));
    ny = Math.max(0, Math.min(ny, window.innerHeight - 50));
    panel.style.left = nx + 'px';
    panel.style.top = ny + 'px';
    _featPanelPos.x = nx;
    _featPanelPos.y = ny;
  });
  document.addEventListener('mouseup', function() { dragging = false; });
}

function _clFeatColor(idx, color) {
  if (!_cl.parsed || !_cl.parsed.annotations[idx]) return;
  _cl.parsed.annotations[idx].color = color;
  _cl.featuresDirty = true;
  // Don't full re-render (would lose color picker focus), just update SeqViz
  setTimeout(function() { _clRenderSeqViz(); }, 50);
}

function _clFeatDir(idx) {
  if (!_cl.parsed || !_cl.parsed.annotations[idx]) return;
  _cl.parsed.annotations[idx].direction = _cl.parsed.annotations[idx].direction === 1 ? -1 : 1;
  _cl.featuresDirty = true;
  _clRender();
  setTimeout(function() { _clRenderSeqViz(); }, 50);
}

function _clFeatEdit(idx) {
  _cl.editFeature = idx;
  var a = (_cl.parsed && _cl.parsed.annotations) ? _cl.parsed.annotations[idx] : null;
  _featEditDir = a ? a.direction : 1;
  _clRender();
  setTimeout(_clInitFeatDrag, 30);
}

function _clFeatAdd() {
  _cl.editFeature = 'new';
  _featEditDir = 1;
  _clRender();
  setTimeout(_clInitFeatDrag, 30);
}

function _clFeatRemove(idx) {
  if (!_cl.parsed || !_cl.parsed.annotations[idx]) return;
  var name = _cl.parsed.annotations[idx].name;
  if (!confirm('Remove feature "' + name + '"?')) return;
  _cl.parsed.annotations.splice(idx, 1);
  _cl.featuresDirty = true;
  _clRender();
  setTimeout(function() { _clRenderSeqViz(); }, 50);
}

function _clFeatModalClose() {
  _cl.editFeature = null;
  _clRender();
}

function _clFeatModalSave() {
  var name = (document.getElementById('cl-feat-name') || {}).value || 'feature';
  var type = (document.getElementById('cl-feat-type') || {}).value || 'misc_feature';
  var color = (document.getElementById('cl-feat-color') || {}).value || '#95A5A6';
  var start = parseInt((document.getElementById('cl-feat-start') || {}).value, 10) || 0;
  var end = parseInt((document.getElementById('cl-feat-end') || {}).value, 10) || 0;
  var direction = _featEditDir || 1;

  if (start >= end) { toast('Start must be less than end', true); return; }

  var feat = { name: name, type: type, color: color, start: start, end: end, direction: direction };
  if (_cl.editFeature !== 'new') {
    // keep everything else the feature carries (qualifiers, joined parts); if it was moved, the old
    // join and the stored translation no longer describe it
    var old = _cl.parsed.annotations[_cl.editFeature];
    if (old) {
      var moved = old.start !== start || old.end !== end || old.direction !== direction;
      feat = Object.assign({}, old, feat);
      if (moved) {
        delete feat.parts;
        if (feat.qualifiers && feat.qualifiers.translation) { feat.qualifiers = Object.assign({}, feat.qualifiers); delete feat.qualifiers.translation; }
      }
    }
  }

  if (_cl.editFeature === 'new') {
    if (!_cl.parsed.annotations) _cl.parsed.annotations = [];
    _cl.parsed.annotations.push(feat);
  } else {
    _cl.parsed.annotations[_cl.editFeature] = feat;
  }

  _cl.featuresDirty = true;
  _cl.editFeature = null;
  _clRender();
  setTimeout(function() { _clRenderSeqViz(); }, 50);
}

function _clFeatRevert() {
  if (!_cl.selected) return;
  _cl.featuresDirty = false;
  _cl.editFeature = null;
  // Re-parse the original .gb file
  _clSelectSequence(_cl.selected.type, _cl.selected.id);
}

function _clFeatSave() {
  if (!_cl.parsed || !_cl.selected) return;
  toast('Saving annotations to .gb\u2026');
  api('POST', '/api/cloning/sequences/' + _cl.selected.type + '/' + _cl.selected.id + '/update-features', {
    annotations: _cl.parsed.annotations || [],
    seq: _cl.parsed.seq || '',
    topology: _cl.parsed.topology || 'linear',
    name: _cl.parsed.name || '',
  })
  .then(function(data) {
    _cl.featuresDirty = false;
    toast('Saved ' + (data.count || 0) + ' features to .gb file');
    _clRender();
  })
  .catch(function(err) { toast('Save failed: ' + (err.message || err), true); });
}

function _clSendToOC() {
  if (!_cl.selected || !_cl.parsed) { toast('Select and load a sequence first', true); return; }
  var seqName = _cl.parsed.name || 'Sequence';
  fetch('/api/cloning/export/' + _cl.selected.type + '/' + _cl.selected.id)
    .then(function(r) { if (!r.ok) throw new Error('Export failed'); return r.json(); })
    .then(function(strategy) {
      var blob = new Blob([JSON.stringify(strategy, null, 2)], { type: 'application/json' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a'); a.href = url; a.download = seqName + '_opencloning.json';
      document.body.appendChild(a); a.click(); document.body.removeChild(a); URL.revokeObjectURL(url);
      toast('JSON exported \u2014 in OpenCloning click \u2630 \u2192 Load file');
    }).catch(function(err) { toast('Failed to export: ' + (err.message || err), true); });
}

function _pdGenerateProduct(mode) {
  if (!_cl.parsed || !_cl.selected) { toast('Load a sequence first', true); return; }

  var baseBody = {
    mode: mode,
    template_seq: _cl.parsed.seq,
    annotations: (_cl.parsed.annotations || []).map(function(a) {
      return { name: a.name, start: a.start, end: a.end, direction: a.direction, color: a.color, type: a.type };
    }),
    template_name: _cl.parsed.name || 'template',
    template_topology: _cl.parsed.topology || 'circular',
  };

  if (mode === 'kld' && _cl.pd.kld.result) {
    var kldResult = _cl.pd.kld.result;
    baseBody.start_pos = parseInt(kldResult.start_used, 10) || parseInt(_cl.pd.kld.startPos, 10);
    baseBody.end_pos = parseInt(kldResult.end_used, 10) || parseInt(_cl.pd.kld.endPos, 10);
    baseBody.insert_seq = _clCleanSeq(_cl.pd.kld.insertSeq);
    baseBody.insert_label = _cl.pd.kld.insertSeq.length > 20 ? _cl.pd.kld.insertSeq.substring(0, 20) : (_cl.pd.kld.insertSeq || 'insert');
  } else if (mode === 'pcr' && _cl.pd.pcr.result) {
    baseBody.target_start = parseInt(_cl.pd.pcr.targetStart, 10);
    baseBody.target_end = parseInt(_cl.pd.pcr.targetEnd, 10);
  } else {
    toast('Design primers first', true); return;
  }

  // Step 1: Preview product in SeqViz
  toast('Generating product preview\u2026');
  api('POST', '/api/cloning/product-preview', baseBody)
    .then(function(product) {
      // Load product into SeqViz viewer
      _cl.pd._productPreview = product;
      _cl.pd._productBaseBody = baseBody;
      _cl.parsed = product;
      _cl.pd._viewingProduct = true;
      history.pushState({ cl: 'product' }, '', '#product');
      _clRender();
      setTimeout(function() { _clRenderSeqViz(); }, 50);
      toast('Product preview loaded \u2014 ' + product.length.toLocaleString() + ' bp');
    })
    .catch(function(err) { toast('Preview failed: ' + (err.message || err), true); });
}

function _pdSaveProduct(saveAs) {
  var baseBody = _cl.pd._productBaseBody;
  var product = _cl.pd._productPreview;
  if (!baseBody || !product) { toast('Generate a preview first', true); return; }
  saveAs = saveAs || 'plasmid';

  var typeLabel = { plasmid: 'plasmid', gblock: 'gBlock', kitpart: 'kit part', part: 'part' }[saveAs] || saveAs;
  var defaultName = product.name || 'product';
  var name = prompt('Name for the new ' + typeLabel + ':', defaultName);
  if (!name) return;

  var saveBody = JSON.parse(JSON.stringify(baseBody));
  saveBody.product_name = name;
  saveBody.save_as = saveAs;
  saveBody.topology = _cl.pd._saveTopo || 'circular';
  saveBody.overwrite = true;

  toast('Saving as ' + typeLabel + '\u2026');
  api('POST', '/api/cloning/save-product', saveBody)
    .then(function(data) {
      var savedType = data.save_as || 'plasmid';
      toast('Saved as ' + typeLabel + ': ' + data.plasmid_name);
      _cl.pd._viewingProduct = false;
  _cl.pd._saveTopo = 'circular';  // topology for saving products
      _cl.pd._productPreview = null;
      _cl.pd._productBaseBody = null;
      _clLoadSequences().then(function() {
        _clSelectSequence(savedType, data.plasmid_id);
      });
    })
    .catch(function(err) { toast('Save failed: ' + (err.message || err), true); });
}

function _pdExitProductPreview() {
  if (!_cl.selected) return;
  _cl.pd._viewingProduct = false;
  _cl.pd._saveTopo = 'circular';
  _cl.pd._productPreview = null;
  _cl.pd._productBaseBody = null;
  history.back();
}

/* ═══════════════════════════════════════════════════════════
   ASSEMBLY DESIGNER PANEL
   ═══════════════════════════════════════════════════════════ */
function _clRenderAssemblyPanel() {
  var ad = _cl.ad;
  if (!ad.expanded) return '';
  var h = '';
  h += '<div style="border:1px solid #d5cec0;border-radius:6px;background:#fff;overflow:hidden;">';

  // Mode tabs
  h += '<div style="display:flex;border-bottom:1px solid #e8e2d8;background:#faf8f4;">';
  var modes = [
    { key: 'gibson', label: 'Gibson', icon: '\ud83e\udde9' },
    { key: 'goldengate', label: 'Golden Gate', icon: '\u2728' },
    { key: 'digestligate', label: 'Digest-Ligate', icon: '\u2702\ufe0f' },
  ];
  modes.forEach(function(m) {
    var active = ad.mode === m.key;
    h += '<button onclick="_adSetMode(\x27' + m.key + '\x27)" style="flex:1;padding:.5rem .3rem;font-size:.75rem;font-weight:' + (active ? '600' : '400') + ';border:none;border-bottom:2px solid ' + (active ? '#5b7a5e' : 'transparent') + ';cursor:pointer;background:' + (active ? '#fff' : 'transparent') + ';color:' + (active ? '#4a4139' : '#8a7f72') + ';transition:all .15s;">' + m.icon + ' ' + m.label + '</button>';
  });
  h += '</div>';

  h += '<div style="padding:.9rem;">';
  if (ad.mode === 'gibson') { h += _clRenderGibsonTab(); }
  else if (ad.mode === 'goldengate') { h += _clRenderGoldenGateTab(); }
  else if (ad.mode === 'digestligate') { h += _clRenderDigestLigateTab(); }
  h += '</div>';
  h += '</div>';
  return h;
}

/* ── Shared fragment list renderer ────────────────────────── */
function _clRenderFragmentList(fragments, modeKey) {
  var h = '';
  h += '<div style="margin-bottom:.6rem;">';
  h += '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:.4rem;">';
  h += '<span style="font-size:.68rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;">Fragments (' + fragments.length + ')</span>';
  h += '<div style="display:flex;gap:.3rem;">';
  h += '<button onclick="_adAddFromLoaded(\x27' + modeKey + '\x27)" style="padding:.25rem .5rem;font-size:.7rem;color:#5b7a5e;border:1px solid #5b7a5e;border-radius:3px;background:#fff;cursor:pointer;" title="Add the currently loaded sequence (or selection) as a fragment">+ From loaded</button>';
  h += '<button onclick="_adOpenLib(\x27' + modeKey + '\x27)" style="padding:.25rem .5rem;font-size:.7rem;color:#8E44AD;border:1px solid #8E44AD;border-radius:3px;background:#fff;cursor:pointer;" title="Pick from saved plasmids and primers">\ud83d\udcc2 From library</button>';
  h += '<button onclick="_adAddPaste(\x27' + modeKey + '\x27)" style="padding:.25rem .5rem;font-size:.7rem;color:#4682B4;border:1px solid #4682B4;border-radius:3px;background:#fff;cursor:pointer;" title="Paste a raw DNA sequence">+ Paste</button>';
  h += '</div></div>';

  // ── Inline library picker
  if (_cl.ad._libPicker && _cl.ad._libPicker.target === modeKey) {
    h += _clRenderLibPicker(modeKey);
  }

  if (fragments.length === 0) {
    h += '<div style="padding:.8rem;text-align:center;color:#8a7f72;font-size:.78rem;border:1px dashed #d5cec0;border-radius:5px;">No fragments added yet. Use the buttons above or drag-select a region on the map.</div>';
  } else {
    h += '<div style="border:1px solid #e8e2d8;border-radius:5px;overflow:hidden;">';
    fragments.forEach(function(f, i) {
      h += '<div style="display:flex;align-items:center;gap:.5rem;padding:.4rem .6rem;border-bottom:1px solid #f0ebe3;background:#fff;" onmouseover="this.style.background=\x27#f5f1eb\x27" onmouseout="this.style.background=\x27#fff\x27">';
      h += '<span style="font-size:.7rem;color:#8a7f72;min-width:18px;">' + (i + 1) + '.</span>';
      h += '<span style="font-size:.8rem;font-weight:500;color:#4a4139;flex:1;">' + esc(f.name) + '</span>';
      h += '<span style="font-size:.7rem;color:#8a7f72;font-family:monospace;">' + f.seq.length + ' bp</span>';
      if (modeKey === 'gibson') {
        var isGb = !!f.gblock;
        h += '<button onclick="_adFragToggleGblock(\x27' + modeKey + '\x27,' + i + ')" style="padding:.1rem .35rem;font-size:.62rem;border:1px solid ' + (isGb ? '#e67e22' : '#d5cec0') + ';border-radius:3px;background:' + (isGb ? '#fdf8f0' : '#fff') + ';color:' + (isGb ? '#e67e22' : '#8a7f72') + ';cursor:pointer;font-weight:' + (isGb ? '600' : '400') + ';" title="Toggle gBlock mode for this fragment">' + (isGb ? 'gBlock' : 'PCR') + '</button>';
        var noOl = !!f.no_overlap;
        h += '<button onclick="_adFragToggleNoOverlap(\x27' + modeKey + '\x27,' + i + ')" style="padding:.1rem .35rem;font-size:.62rem;border:1px solid ' + (noOl ? '#c0392b' : '#d5cec0') + ';border-radius:3px;background:' + (noOl ? '#fde8e8' : '#fff') + ';color:' + (noOl ? '#c0392b' : '#8a7f72') + ';cursor:pointer;font-weight:' + (noOl ? '600' : '400') + ';" title="' + (noOl ? 'No overlap on this fragment\\u2019s primers (reusable backbone)' : 'Click to remove overlaps from this fragment\\u2019s primers') + '">' + (noOl ? 'No OL' : 'OL') + '</button>';
        h += '<button onclick="_adFragPromoteToVec(\x27' + modeKey + '\x27,' + i + ')" style="padding:.1rem .35rem;font-size:.62rem;border:1px solid #5b7a5e;border-radius:3px;background:#fff;color:#5b7a5e;cursor:pointer;" title="Use as vector">\u2b06 Vec</button>';
      }
      // ── CDS / tag readthrough controls (gibson & goldengate design)
      if (modeKey === 'gibson') {
        h += _clRenderCDSControls(f, modeKey, i, -1);
      }
      if (i > 0) {
        h += '<button onclick="_adFragMove(\x27' + modeKey + '\x27,' + i + ',-1)" style="padding:.1rem .3rem;font-size:.68rem;color:#8a7f72;border:1px solid #d5cec0;border-radius:3px;background:#fff;cursor:pointer;" title="Move up">\u25b2</button>';
      }
      if (i < fragments.length - 1) {
        h += '<button onclick="_adFragMove(\x27' + modeKey + '\x27,' + i + ',1)" style="padding:.1rem .3rem;font-size:.68rem;color:#8a7f72;border:1px solid #d5cec0;border-radius:3px;background:#fff;cursor:pointer;" title="Move down">\u25bc</button>';
      }
      h += '<button onclick="_adFragRemove(\x27' + modeKey + '\x27,' + i + ')" style="padding:.1rem .3rem;font-size:.68rem;color:#c0392b;border:none;background:none;cursor:pointer;" title="Remove">\u2715</button>';
      h += '</div>';
    });
    h += '</div>';
  }
  h += '</div>';
  return h;
}

/* ── Library picker (inline dropdown of saved sequences) ──── */
function _clRenderLibPicker(target) {
  var lp = _cl.ad._libPicker;
  var h = '';
  h += '<div style="border:1px solid #8E44AD;border-radius:5px;background:#faf8f4;margin-bottom:.6rem;overflow:hidden;">';
  // Header with search + close
  h += '<div style="display:flex;align-items:center;gap:.4rem;padding:.4rem .6rem;border-bottom:1px solid #e8e2d8;background:#f3eef8;">';
  h += '<span style="font-size:.68rem;letter-spacing:.1em;text-transform:uppercase;color:#8E44AD;font-weight:600;white-space:nowrap;">\ud83d\udcc2 Library</span>';
  h += '<input id="cl-lib-filter" type="text" placeholder="Filter\u2026" value="' + esc(lp.filter || '') + '" oninput="_adLibFilter(this.value)" style="flex:1;padding:.25rem .4rem;border:1px solid #d5cec0;border-radius:3px;background:#fff;font-size:.76rem;color:#4a4139;" />';
  if (_cl.ad._libLoading) {
    h += '<span style="font-size:.72rem;color:#8a7f72;">\u23f3</span>';
  }
  h += '<button onclick="_adCloseLib()" style="padding:.15rem .35rem;font-size:.72rem;border:1px solid #d5cec0;border-radius:3px;background:#fff;color:#8a7f72;cursor:pointer;">\u2715</button>';
  h += '</div>';

  // Sequence list — plasmids, kit parts, primers, gBlocks, parts
  var plasmids = _cl.sequences.filter(function(s) { return s.type === 'plasmid' && s.has_file; });
  var kitparts = _cl.sequences.filter(function(s) { return s.type === 'kitpart' && s.has_file; });
  var primers = _cl.sequences.filter(function(s) { return s.type === 'primer' && s.has_file; });
  var gblocks = _cl.sequences.filter(function(s) { return s.type === 'gblock' && (s.has_file || s.has_seq); });
  var parts = _cl.sequences.filter(function(s) { return s.type === 'part' && (s.has_file || s.has_seq); });
  if (lp.filter) {
    var f = lp.filter.toLowerCase();
    plasmids = plasmids.filter(function(s) { return s.name.toLowerCase().indexOf(f) !== -1 || (s.use && s.use.toLowerCase().indexOf(f) !== -1); });
    kitparts = kitparts.filter(function(s) { return s.name.toLowerCase().indexOf(f) !== -1 || (s.kit_name && s.kit_name.toLowerCase().indexOf(f) !== -1) || (s.part_type && s.part_type.toLowerCase().indexOf(f) !== -1); });
    primers = primers.filter(function(s) { return s.name.toLowerCase().indexOf(f) !== -1 || (s.sequence && s.sequence.toLowerCase().indexOf(f) !== -1); });
    gblocks = gblocks.filter(function(s) { return s.name.toLowerCase().indexOf(f) !== -1 || (s.use && s.use.toLowerCase().indexOf(f) !== -1) || (s.project && s.project.toLowerCase().indexOf(f) !== -1); });
    parts = parts.filter(function(s) { return s.name.toLowerCase().indexOf(f) !== -1 || (s.description && s.description.toLowerCase().indexOf(f) !== -1) || (s.project && s.project.toLowerCase().indexOf(f) !== -1) || (s.part_type && s.part_type.toLowerCase().indexOf(f) !== -1); });
  }

  var totalCount = plasmids.length + kitparts.length + primers.length + gblocks.length + parts.length;

  h += '<div style="max-height:240px;overflow-y:auto;">';

  // Kit Parts (shown first — most relevant for assembly)
  if (kitparts.length > 0) {
    h += '<div style="padding:.25rem .6rem;font-size:.62rem;letter-spacing:.1em;text-transform:uppercase;color:#8E44AD;font-weight:600;background:#f3eef8;border-bottom:1px solid #e8e2d8;">\ud83e\uddf0 Kit Parts (' + kitparts.length + ')</div>';
    kitparts.forEach(function(s) {
      h += '<div onclick="_adLibPick(\x27' + esc(target) + '\x27,\x27' + s.type + '\x27,' + s.id + ')" style="padding:.35rem .6rem;cursor:pointer;border-bottom:1px solid #f0ebe3;display:flex;align-items:center;gap:.5rem;" onmouseover="this.style.background=\x27#eee8f4\x27" onmouseout="this.style.background=\x27transparent\x27">';
      h += '<span style="font-size:.8rem;color:#4a4139;font-weight:500;flex:1;">' + esc(s.name) + '</span>';
      var meta = [];
      if (s.kit_name) meta.push(s.kit_name);
      if (s.part_type) meta.push(s.part_type);
      if (meta.length > 0) h += '<span style="font-size:.66rem;color:#8E44AD;max-width:160px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + esc(meta.join(' \u00b7 ')) + '</span>';
      h += '</div>';
    });
  }

  // Plasmids
  if (plasmids.length > 0) {
    h += '<div style="padding:.25rem .6rem;font-size:.62rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;background:#f0ebe3;border-bottom:1px solid #e8e2d8;">Plasmids (' + plasmids.length + ')</div>';
    plasmids.forEach(function(s) {
      h += '<div onclick="_adLibPick(\x27' + esc(target) + '\x27,\x27' + s.type + '\x27,' + s.id + ')" style="padding:.35rem .6rem;cursor:pointer;border-bottom:1px solid #f0ebe3;display:flex;align-items:center;gap:.5rem;" onmouseover="this.style.background=\x27#eee8f4\x27" onmouseout="this.style.background=\x27transparent\x27">';
      h += '<span style="font-size:.8rem;color:#4a4139;font-weight:500;flex:1;">' + esc(s.name) + '</span>';
      if (s.use) h += '<span style="font-size:.68rem;color:#8a7f72;max-width:150px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + esc(s.use) + '</span>';
      h += '</div>';
    });
  }

  // Primers
  if (primers.length > 0) {
    h += '<div style="padding:.25rem .6rem;font-size:.62rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;background:#f0ebe3;border-bottom:1px solid #e8e2d8;">Primers (' + primers.length + ')</div>';
    primers.forEach(function(s) {
      h += '<div onclick="_adLibPick(\x27' + esc(target) + '\x27,\x27' + s.type + '\x27,' + s.id + ')" style="padding:.35rem .6rem;cursor:pointer;border-bottom:1px solid #f0ebe3;display:flex;align-items:center;gap:.5rem;" onmouseover="this.style.background=\x27#eee8f4\x27" onmouseout="this.style.background=\x27transparent\x27">';
      h += '<span style="font-size:.8rem;color:#4a4139;font-weight:500;flex:1;">' + esc(s.name) + '</span>';
      if (s.sequence) h += '<span style="font-size:.66rem;color:#8a7f72;font-family:\'SF Mono\',Monaco,Consolas,monospace;max-width:120px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + esc(s.sequence.substring(0, 25)) + '</span>';
      h += '</div>';
    });
  }

  // gBlocks
  if (gblocks.length > 0) {
    h += '<div style="padding:.25rem .6rem;font-size:.62rem;letter-spacing:.1em;text-transform:uppercase;color:#8a6a2e;font-weight:600;background:#fdf2e2;border-bottom:1px solid #e8e2d8;">\ud83e\uddec gBlocks (' + gblocks.length + ')</div>';
    gblocks.forEach(function(s) {
      h += '<div onclick="_adLibPick(\x27' + esc(target) + '\x27,\x27' + s.type + '\x27,' + s.id + ')" style="padding:.35rem .6rem;cursor:pointer;border-bottom:1px solid #f0ebe3;display:flex;align-items:center;gap:.5rem;" onmouseover="this.style.background=\x27#eee8f4\x27" onmouseout="this.style.background=\x27transparent\x27">';
      h += '<span style="font-size:.8rem;color:#4a4139;font-weight:500;flex:1;">' + esc(s.name) + '</span>';
      var gbMeta = [];
      if (s.length) gbMeta.push(s.length + ' bp');
      if (s.project) gbMeta.push(s.project);
      if (gbMeta.length > 0) h += '<span style="font-size:.66rem;color:#8a6a2e;max-width:150px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + esc(gbMeta.join(' \u00b7 ')) + '</span>';
      h += '</div>';
    });
  }

  // Parts
  if (parts.length > 0) {
    h += '<div style="padding:.25rem .6rem;font-size:.62rem;letter-spacing:.1em;text-transform:uppercase;color:#1abc9c;font-weight:600;background:#e8f8f5;border-bottom:1px solid #e8e2d8;">\ud83e\udde9 Parts (' + parts.length + ')</div>';
    parts.forEach(function(s) {
      h += '<div onclick="_adLibPick(\x27' + esc(target) + '\x27,\x27' + s.type + '\x27,' + s.id + ')" style="padding:.35rem .6rem;cursor:pointer;border-bottom:1px solid #f0ebe3;display:flex;align-items:center;gap:.5rem;" onmouseover="this.style.background=\x27#e0f5f0\x27" onmouseout="this.style.background=\x27transparent\x27">';
      h += '<span style="font-size:.8rem;color:#4a4139;font-weight:500;flex:1;">' + esc(s.name) + '</span>';
      var pMeta = [];
      if (s.project) pMeta.push(s.project);
      if (s.part_type) pMeta.push(s.part_type);
      if (s.length) pMeta.push(s.length + ' bp');
      if (pMeta.length > 0) h += '<span style="font-size:.66rem;color:#1abc9c;max-width:160px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + esc(pMeta.join(' \u00b7 ')) + '</span>';
      h += '</div>';
    });
  }

  if (totalCount === 0) {
    h += '<div style="padding:.8rem;text-align:center;color:#8a7f72;font-size:.78rem;">' + (lp.filter ? 'No matches.' : 'No sequences found.') + '</div>';
  }
  h += '</div></div>';
  return h;
}

/* ── GIBSON TAB ───────────────────────────────────────────── */
function _clRenderGibsonTab() {
  var sub = _cl.ad.gibsonSub || 'design';
  var h = '';
  // Sub-tab toggle: Design | Run
  h += '<div style="display:flex;gap:0;margin-bottom:.7rem;border:1px solid #d5cec0;border-radius:5px;overflow:hidden;width:fit-content;">';
  h += '<button onclick="_adSetGibsonSub(\x27design\x27)" style="padding:.35rem .8rem;font-size:.74rem;font-weight:' + (sub === 'design' ? '600' : '400') + ';border:none;cursor:pointer;background:' + (sub === 'design' ? '#5b7a5e' : '#faf8f4') + ';color:' + (sub === 'design' ? '#fff' : '#8a7f72') + ';transition:all .15s;">\ud83c\udfaf Design Primers</button>';
  h += '<button onclick="_adSetGibsonSub(\x27run\x27)" style="padding:.35rem .8rem;font-size:.74rem;font-weight:' + (sub === 'run' ? '600' : '400') + ';border:none;border-left:1px solid #d5cec0;cursor:pointer;background:' + (sub === 'run' ? '#2980b9' : '#faf8f4') + ';color:' + (sub === 'run' ? '#fff' : '#8a7f72') + ';transition:all .15s;">\u25b6 Run Assembly</button>';
  h += '</div>';

  if (sub === 'run') return h + _clRenderRunGibsonTab();

  var g = _cl.ad.gibson;
  var h = '';
  h += '<p style="font-size:.78rem;color:#8a7f72;margin:0 0 .7rem;">Gibson assembly joins 2+ fragments with overlapping primer tails. Set the <strong style="color:#4a4139;">vector</strong> (backbone), add <strong style="color:#4a4139;">insert fragments</strong>, then design primers with ~25bp overlaps.</p>';

  // ── Loaded sequence banner
  if (_cl.parsed) {
    var sel = _cl.lastSelection || { start: 0, end: 0 };
    var hasSelection = sel.end > sel.start && sel.end - sel.start < _cl.parsed.seq.length;
    var isVec = g.vector && g.vector._sourceId === (_cl.selected.type + '_' + _cl.selected.id);
    h += '<div style="border:1px solid ' + (isVec ? '#5b7a5e' : '#4682B4') + ';border-radius:5px;padding:.5rem .7rem;margin-bottom:.7rem;background:' + (isVec ? '#eef4ee' : '#eef2f8') + ';display:flex;align-items:center;gap:.5rem;flex-wrap:wrap;">';
    h += '<span style="font-size:.72rem;font-weight:600;color:#4a4139;">\ud83e\uddec ' + esc(_cl.parsed.name) + '</span>';
    h += '<span style="font-size:.7rem;color:#8a7f72;">' + _cl.parsed.length.toLocaleString() + ' bp \u00b7 ' + esc(_cl.parsed.topology) + '</span>';
    if (hasSelection) {
      h += '<span style="font-size:.7rem;color:#5b7a5e;font-weight:500;">Selection: ' + sel.start + '\u2013' + sel.end + ' (' + (sel.end - sel.start) + ' bp)</span>';
    }
    h += '<div style="display:flex;gap:.3rem;margin-left:auto;">';
    if (!isVec) {
      h += '<button onclick="_adGibsonUseAsVec()" style="padding:.25rem .55rem;font-size:.7rem;font-weight:600;color:#fff;background:#5b7a5e;border:none;border-radius:3px;cursor:pointer;">Use as Vector</button>';
    } else {
      h += '<span style="font-size:.68rem;color:#5b7a5e;font-weight:600;padding:.25rem .4rem;">\u2705 Vector</span>';
    }
    h += '<button onclick="_adGibsonAddLoaded()" style="padding:.25rem .55rem;font-size:.7rem;color:#4682B4;border:1px solid #4682B4;border-radius:3px;background:#fff;cursor:pointer;">' + (hasSelection ? 'Add Selection as Fragment' : 'Add as Fragment') + '</button>';
    h += '</div></div>';
  }

  // ── Vector section
  h += '<div style="margin-bottom:.6rem;">';
  h += '<div style="display:flex;align-items:center;gap:.4rem;margin-bottom:.3rem;">';
  h += '<label style="font-size:.68rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;">Vector (backbone)</label>';
  if (g.vector) {
    h += '<span style="font-size:.76rem;color:#4a4139;font-weight:500;padding:.2rem .5rem;background:#eef4ee;border-radius:3px;border:1px solid #5b7a5e;">' + esc(g.vector.name) + ' (' + g.vector.seq.length + ' bp)</span>';
    var vecNoOl = !!g.vector.no_overlap;
    h += '<button onclick="_cl.ad.gibson.vector.no_overlap=!' + vecNoOl + ';_clRender();" style="padding:.1rem .35rem;font-size:.62rem;border:1px solid ' + (vecNoOl ? '#c0392b' : '#d5cec0') + ';border-radius:3px;background:' + (vecNoOl ? '#fde8e8' : '#fff') + ';color:' + (vecNoOl ? '#c0392b' : '#8a7f72') + ';cursor:pointer;font-weight:' + (vecNoOl ? '600' : '400') + ';" title="' + (vecNoOl ? 'No overlap on vector primers (reusable)' : 'Click to remove overlaps from vector primers') + '">' + (vecNoOl ? 'No OL' : 'OL') + '</button>';
    h += '<button onclick="_adGibsonDemoteVec()" style="padding:.1rem .35rem;font-size:.62rem;color:#4682B4;border:1px solid #4682B4;border-radius:3px;background:#fff;cursor:pointer;" title="Move vector to fragments list">\u2b07 Frag</button>';
    h += '<button onclick="_adGibsonClearVec()" style="padding:.15rem .3rem;font-size:.66rem;color:#c0392b;border:none;background:none;cursor:pointer;" title="Remove vector">\u2715</button>';
  } else {
    h += '<button onclick="_adOpenLib(\x27gibson-vector\x27)" style="padding:.2rem .45rem;font-size:.68rem;color:#8E44AD;border:1px solid #8E44AD;border-radius:3px;background:#fff;cursor:pointer;">\ud83d\udcc2 From library</button>';
    h += '<span style="font-size:.72rem;color:#8a7f72;font-style:italic;">select above or pick from library</span>';
  }
  h += '</div>';
  if (_cl.ad._libPicker && _cl.ad._libPicker.target === 'gibson-vector') {
    h += _clRenderLibPicker('gibson-vector');
  }
  h += '</div>';

  // ── Insert fragments
  h += '<div style="font-size:.68rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;margin-bottom:.3rem;">Insert Fragments</div>';
  h += _clRenderFragmentList(g.fragments, 'gibson');

  // ── Combinatorial mode toggle
  h += '<div style="display:flex;align-items:center;gap:.5rem;margin-bottom:.6rem;">';
  h += '<label style="display:flex;align-items:center;gap:5px;font-size:.74rem;color:#4a4139;cursor:pointer;">';
  h += '<input type="checkbox" ' + (g.useBins ? 'checked' : '') + ' onchange="_cl.ad.gibson.useBins=this.checked;_clRender();" style="margin:0;"> <span style="font-size:.68rem;letter-spacing:.06em;text-transform:uppercase;color:#8E44AD;font-weight:600;">Combinatorial Mode</span>';
  h += '</label>';
  if (g.useBins) {
    h += '<span style="font-size:.68rem;color:#8a7f72;">(each bin = a position with multiple options)</span>';
  }
  h += '</div>';

  // Bins UI (combinatorial mode)
  if (g.useBins) {
    h += '<div style="margin-bottom:.6rem;">';
    g.bins.forEach(function(bin, bi) {
      h += '<div style="border:1px solid #8E44AD;border-radius:5px;margin-bottom:.4rem;overflow:hidden;">';
      h += '<div style="display:flex;align-items:center;justify-content:space-between;padding:.35rem .6rem;background:#f5eef8;">';
      h += '<input id="cl-gb-bin-' + bi + '" type="text" value="' + esc(bin.name) + '" oninput="_cl.ad.gibson.bins[' + bi + '].name=this.value" style="border:none;background:transparent;font-size:.76rem;font-weight:600;color:#8E44AD;width:120px;" />';
      h += '<span style="font-size:.68rem;color:#8a7f72;">' + bin.fragments.length + ' option(s)</span>';
      h += '<div style="display:flex;gap:.2rem;">';
      h += '<button onclick="_adOpenLib(\x27gb-bin-' + bi + '\x27)" style="padding:.15rem .4rem;font-size:.64rem;color:#8E44AD;border:1px solid #8E44AD;border-radius:3px;background:#fff;cursor:pointer;">+ Lib</button>';
      h += '<button onclick="_adGibsonBinAddLoaded(' + bi + ')" style="padding:.15rem .4rem;font-size:.64rem;color:#5b7a5e;border:1px solid #5b7a5e;border-radius:3px;background:#fff;cursor:pointer;">+ Loaded</button>';
      h += '<button onclick="_cl.ad.gibson.bins.splice(' + bi + ',1);_clRender();" style="padding:.15rem .3rem;font-size:.64rem;color:#c0392b;border:none;background:none;cursor:pointer;">\u2715</button>';
      h += '</div></div>';
      if (_cl.ad._libPicker && _cl.ad._libPicker.target === 'gb-bin-' + bi) {
        h += _clRenderLibPicker('gb-bin-' + bi);
      }
      bin.fragments.forEach(function(f, fi) {
        h += '<div style="display:flex;align-items:center;gap:.4rem;padding:.25rem .6rem;border-top:1px solid #f0ebe3;font-size:.76rem;">';
        h += '<span style="color:#8a7f72;min-width:15px;">' + (fi+1) + '.</span>';
        h += '<span style="color:#4a4139;font-weight:500;flex:1;">' + esc(f.name) + '</span>';
        h += '<span style="font-size:.68rem;color:#8a7f72;font-family:monospace;">' + f.seq.length + 'bp</span>';
        var isGb = !!f.gblock;
        h += '<button onclick="_cl.ad.gibson.bins[' + bi + '].fragments[' + fi + '].gblock=!' + isGb + ';_clRender();" style="padding:.1rem .3rem;font-size:.58rem;border:1px solid ' + (isGb ? '#e67e22' : '#d5cec0') + ';border-radius:2px;background:' + (isGb ? '#fdf8f0' : '#fff') + ';color:' + (isGb ? '#e67e22' : '#8a7f72') + ';cursor:pointer;">' + (isGb ? 'gB' : 'PCR') + '</button>';
        h += '<button onclick="_cl.ad.gibson.bins[' + bi + '].fragments.splice(' + fi + ',1);_clRender();" style="padding:0 .25rem;font-size:.62rem;color:#c0392b;border:none;background:none;cursor:pointer;">\u2715</button>';
        h += '</div>';
      });
      h += '</div>';
    });
    h += '<button onclick="_cl.ad.gibson.bins.push({name:\x27Bin \x27+(_cl.ad.gibson.bins.length+1),fragments:[]});_clRender();" style="padding:.3rem .6rem;font-size:.72rem;color:#8E44AD;border:1px solid #8E44AD;border-radius:4px;background:#fff;cursor:pointer;">+ Add Bin</button>';
    h += '</div>';
    var totalCombos = g.bins.reduce(function(acc,b){return acc*(b.fragments.length||1);},1);
    h += '<div style="font-size:.72rem;color:#8a7f72;margin-bottom:.5rem;">Combinations: <strong style="color:#4a4139;">' + totalCombos + '</strong></div>';
  }

  // ── Settings + design
  h += '<div style="display:flex;gap:.6rem;margin-bottom:.7rem;align-items:end;flex-wrap:wrap;">';
  h += '<div><label style="display:block;font-size:.68rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;margin-bottom:.25rem;">Overlap (bp)</label>';
  h += '<input type="number" min="20" max="60" value="' + g.overlapLen + '" oninput="_adGibsonSet(\x27overlapLen\x27,this.value)" style="width:80px;padding:.4rem .5rem;border:1px solid #d5cec0;border-radius:4px;background:#faf8f4;font-size:.82rem;color:#4a4139;" /></div>';
  h += '<div><label style="display:block;font-size:.68rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;margin-bottom:.25rem;">Tm Target (\u00b0C)</label>';
  h += '<input type="number" min="50" max="75" value="' + g.tmTarget + '" oninput="_adGibsonSet(\x27tmTarget\x27,this.value)" style="width:80px;padding:.4rem .5rem;border:1px solid #d5cec0;border-radius:4px;background:#faf8f4;font-size:.82rem;color:#4a4139;" /></div>';

  var totalFrags = g.fragments.length + (g.vector ? 1 : 0);
  if (g.useBins) totalFrags = g.bins.filter(function(b) { return b.fragments.length > 0; }).length + (g.vector ? 1 : 0) + g.fragments.length;
  var minFrags = g.useBins ? 1 : 2;
  h += '<button onclick="_adGibsonDesign()" style="padding:.45rem 1rem;font-size:.82rem;font-weight:600;background:#5b7a5e;color:#fff;border:none;border-radius:5px;cursor:pointer;' + (g.designing ? 'opacity:.6;pointer-events:none;' : '') + (totalFrags < minFrags ? 'opacity:.5;pointer-events:none;' : '') + '">' + (g.designing ? '\u23f3 Designing\u2026' : '\ud83e\udde9 Design Gibson Assembly') + '</button>';
  h += '</div>';

  if (g.result) { h += _clRenderAssemblyResult(g.result, 'gibson'); }
  if (g.comboResult) { h += _clRenderGibsonComboResult(); }
  return h;
}

/* ── GOLDEN GATE TAB ──────────────────────────────────────── */
function _clRenderGoldenGateTab() {
  var sub = _cl.ad.ggSub || 'design';
  var h = '';
  // Sub-tab toggle: Design | Run
  h += '<div style="display:flex;gap:0;margin-bottom:.7rem;border:1px solid #d5cec0;border-radius:5px;overflow:hidden;width:fit-content;">';
  h += '<button onclick="_adSetGGSub(\x27design\x27)" style="padding:.35rem .8rem;font-size:.74rem;font-weight:' + (sub === 'design' ? '600' : '400') + ';border:none;cursor:pointer;background:' + (sub === 'design' ? '#5b7a5e' : '#faf8f4') + ';color:' + (sub === 'design' ? '#fff' : '#8a7f72') + ';transition:all .15s;">\ud83c\udfaf Design Primers</button>';
  h += '<button onclick="_adSetGGSub(\x27run\x27)" style="padding:.35rem .8rem;font-size:.74rem;font-weight:' + (sub === 'run' ? '600' : '400') + ';border:none;border-left:1px solid #d5cec0;cursor:pointer;background:' + (sub === 'run' ? '#2980b9' : '#faf8f4') + ';color:' + (sub === 'run' ? '#fff' : '#8a7f72') + ';transition:all .15s;">\u25b6 Run Assembly</button>';
  h += '</div>';

  if (sub === 'run') return h + _clRenderRunGGTab();

  var gg = _cl.ad.goldengate;
  h += '<p style="font-size:.78rem;color:#8a7f72;margin:0 0 .7rem;">Golden Gate uses type IIS enzymes to join parts via programmable 4bp overhangs. Add <strong style="color:#4a4139;">bins</strong> (positions) \u2014 each bin can hold multiple part options for combinatorial assemblies.</p>';

  // Enzyme selector
  h += '<div style="display:flex;gap:.6rem;align-items:end;margin-bottom:.7rem;flex-wrap:wrap;">';
  h += '<div><label style="display:block;font-size:.68rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;margin-bottom:.25rem;">Type IIS Enzyme</label>';
  h += '<select onchange="_adGGSet(\x27enzyme\x27,this.value)" style="padding:.4rem .5rem;border:1px solid #d5cec0;border-radius:4px;background:#faf8f4;font-size:.82rem;color:#4a4139;">';
  ['BsaI', 'BbsI', 'BpiI', 'SapI', 'BsmBI'].forEach(function(e) {
    h += '<option value="' + e + '"' + (gg.enzyme === e ? ' selected' : '') + '>' + e + '</option>';
  });
  h += '</select></div>';

  // Vector selector
  h += '<div style="display:flex;align-items:center;gap:.3rem;">';
  h += '<label style="font-size:.68rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;">Vector:</label>';
  if (gg.vector) {
    h += '<span style="font-size:.76rem;color:#4a4139;font-weight:500;padding:.25rem .5rem;background:#eef4ee;border-radius:3px;">' + esc(gg.vector.name) + ' (' + gg.vector.seq.length + ' bp)</span>';
    h += '<button onclick="_adGGClearVec()" style="padding:.15rem .3rem;font-size:.66rem;color:#c0392b;border:none;background:none;cursor:pointer;">\u2715</button>';
  } else {
    h += '<button onclick="_adGGLoadVec()" style="padding:.25rem .5rem;font-size:.7rem;color:#5b7a5e;border:1px solid #5b7a5e;border-radius:3px;background:#fff;cursor:pointer;">Use loaded</button>';
    h += '<button onclick="_adOpenLib(\x27gg-vector\x27)" style="padding:.25rem .5rem;font-size:.7rem;color:#8E44AD;border:1px solid #8E44AD;border-radius:3px;background:#fff;cursor:pointer;">\ud83d\udcc2 Library</button>';
    h += '<span style="font-size:.72rem;color:#8a7f72;font-style:italic;">optional backbone</span>';
  }
  h += '</div>';
  h += '</div>';

  // Vector library picker
  if (_cl.ad._libPicker && _cl.ad._libPicker.target === 'gg-vector') {
    h += _clRenderLibPicker('gg-vector');
  }

  // Internal sites warning
  if (gg.result && gg.result.internal_sites && gg.result.internal_sites.length > 0) {
    h += '<div style="background:#fdf2e9;border:1px solid #e8a838;border-radius:5px;padding:.5rem .7rem;margin-bottom:.6rem;">';
    gg.result.internal_sites.forEach(function(is) {
      h += '<div style="font-size:.78rem;color:#8a6d3b;">\u26a0\ufe0f ' + esc(is.fragment) + (is.bin ? ' (bin ' + esc(is.bin) + ')' : '') + ' has internal ' + esc(gg.enzyme) + ' sites at: ' + is.positions.join(', ') + '</div>';
    });
    h += '</div>';
  }

  // ── Bins
  h += '<div style="font-size:.68rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;margin-bottom:.4rem;">Assembly Bins (' + gg.bins.length + ')</div>';

  if (gg.bins.length === 0) {
    h += '<div style="padding:.8rem;text-align:center;color:#8a7f72;font-size:.78rem;border:1px dashed #d5cec0;border-radius:5px;margin-bottom:.5rem;">No bins yet. Click \u201c+ Add Bin\u201d to create assembly positions (e.g. Promoter \u2192 RBS \u2192 CDS \u2192 Terminator).</div>';
  } else {
    var comboCount = 1;
    gg.bins.forEach(function(bin, bi) {
      comboCount *= Math.max(1, bin.fragments.length);
      var binColors = ['#4682B4', '#2ecc71', '#e67e22', '#9b59b6', '#e74c3c', '#1abc9c'];
      var bc = binColors[bi % binColors.length];
      h += '<div style="border:1px solid #d5cec0;border-left:3px solid ' + bc + ';border-radius:5px;margin-bottom:.5rem;overflow:hidden;">';
      // Bin header
      h += '<div style="display:flex;align-items:center;gap:.4rem;padding:.4rem .6rem;background:#faf8f4;border-bottom:1px solid #e8e2d8;">';
      h += '<span style="font-size:.72rem;color:' + bc + ';font-weight:700;min-width:18px;">B' + (bi + 1) + '</span>';
      h += '<input type="text" value="' + esc(bin.name) + '" onchange="_adGGBinRename(' + bi + ',this.value)" style="flex:1;padding:.2rem .4rem;border:1px solid transparent;border-radius:3px;background:transparent;font-size:.8rem;font-weight:500;color:#4a4139;min-width:0;" onfocus="this.style.borderColor=\x27#d5cec0\x27;this.style.background=\x27#fff\x27" onblur="this.style.borderColor=\x27transparent\x27;this.style.background=\x27transparent\x27" />';
      h += '<span style="font-size:.68rem;color:#8a7f72;">' + bin.fragments.length + ' part' + (bin.fragments.length !== 1 ? 's' : '') + '</span>';
      if (bi > 0) h += '<button onclick="_adGGBinMove(' + bi + ',-1)" style="padding:.1rem .3rem;font-size:.65rem;color:#8a7f72;border:1px solid #d5cec0;border-radius:3px;background:#fff;cursor:pointer;">\u25c0</button>';
      if (bi < gg.bins.length - 1) h += '<button onclick="_adGGBinMove(' + bi + ',1)" style="padding:.1rem .3rem;font-size:.65rem;color:#8a7f72;border:1px solid #d5cec0;border-radius:3px;background:#fff;cursor:pointer;">\u25b6</button>';
      h += '<button onclick="_adGGBinRemove(' + bi + ')" style="padding:.1rem .3rem;font-size:.66rem;color:#c0392b;border:none;background:none;cursor:pointer;" title="Remove bin">\u2715</button>';
      h += '</div>';

      // Fragments in this bin
      if (bin.fragments.length > 0) {
        bin.fragments.forEach(function(f, fi) {
          h += '<div style="display:flex;align-items:center;gap:.4rem;padding:.3rem .6rem .3rem 1.4rem;border-bottom:1px solid #f0ebe3;font-size:.78rem;">';
          h += '<span style="color:#8a7f72;min-width:14px;font-size:.68rem;">' + (fi + 1) + '.</span>';
          h += '<span style="color:#4a4139;flex:1;">' + esc(f.name) + '</span>';
          h += '<span style="color:#8a7f72;font-family:\'SF Mono\',Monaco,Consolas,monospace;font-size:.7rem;">' + f.seq.length + ' bp</span>';
          h += _clRenderCDSControls(f, 'gg-bin', fi, bi);
          h += '<button onclick="_adGGFragRemove(' + bi + ',' + fi + ')" style="padding:0 .25rem;font-size:.64rem;color:#c0392b;border:none;background:none;cursor:pointer;">\u2715</button>';
          h += '</div>';
        });
      }

      // Add part buttons
      h += '<div style="display:flex;gap:.3rem;padding:.35rem .6rem .35rem 1.4rem;background:#faf8f4;">';
      h += '<button onclick="_adGGFragFromLoaded(' + bi + ')" style="padding:.2rem .4rem;font-size:.66rem;color:#5b7a5e;border:1px solid #5b7a5e;border-radius:3px;background:#fff;cursor:pointer;">+ Loaded</button>';
      h += '<button onclick="_adOpenLib(\x27gg-bin-' + bi + '\x27)" style="padding:.2rem .4rem;font-size:.66rem;color:#8E44AD;border:1px solid #8E44AD;border-radius:3px;background:#fff;cursor:pointer;">\ud83d\udcc2 Library</button>';
      h += '<button onclick="_adGGFragPaste(' + bi + ')" style="padding:.2rem .4rem;font-size:.66rem;color:#4682B4;border:1px solid #4682B4;border-radius:3px;background:#fff;cursor:pointer;">+ Paste</button>';
      h += '</div>';

      // Library picker for this bin
      if (_cl.ad._libPicker && _cl.ad._libPicker.target === 'gg-bin-' + bi) {
        h += '<div style="padding:0 .6rem .4rem .6rem;">' + _clRenderLibPicker('gg-bin-' + bi) + '</div>';
      }

      h += '</div>';
    });

    // Combinatorial count
    if (comboCount > 1) {
      h += '<div style="font-size:.78rem;color:#4a4139;margin-bottom:.5rem;padding:.35rem .6rem;background:#f3eef8;border:1px solid #d5cec0;border-radius:4px;">\u2728 <strong>' + comboCount + ' possible combination' + (comboCount > 1 ? 's' : '') + '</strong> \u2014 all share the same overhang scheme, compatible in a single reaction.</div>';
    }
  }

  // Add bin button
  h += '<div style="margin-bottom:.7rem;">';
  h += '<button onclick="_adGGAddBin()" style="padding:.35rem .7rem;font-size:.75rem;color:#5b7a5e;border:1px solid #5b7a5e;border-radius:4px;background:#fff;cursor:pointer;">+ Add Bin</button>';
  h += '</div>';

  // Design button
  var canDesign = gg.bins.length >= 1 && gg.bins.every(function(b) { return b.fragments.length > 0; });
  h += '<button onclick="_adGGDesign()" style="padding:.45rem 1rem;font-size:.82rem;font-weight:600;background:#5b7a5e;color:#fff;border:none;border-radius:5px;cursor:pointer;' + (gg.designing ? 'opacity:.6;pointer-events:none;' : '') + (!canDesign ? 'opacity:.5;pointer-events:none;' : '') + '">' + (gg.designing ? '\u23f3 Designing\u2026' : '\u2728 Design Golden Gate Assembly') + '</button>';

  if (gg.result) { h += _clRenderGGResult(gg.result); }
  return h;
}

/* ── Golden Gate result renderer ──────────────────────────── */
function _clRenderGGResult(r) {
  var h = '<div style="margin-top:.8rem;">';

  if (r.warnings && r.warnings.length > 0) {
    h += '<div style="background:#fdf2e9;border:1px solid #e8a838;border-radius:5px;padding:.5rem .7rem;margin-bottom:.6rem;">';
    r.warnings.forEach(function(w) { h += '<div style="font-size:.78rem;color:#8a6d3b;">\u26a0\ufe0f ' + esc(w) + '</div>'; });
    h += '</div>';
  }

  h += '<div style="font-size:.78rem;color:#8a7f72;margin-bottom:.5rem;">Enzyme: <strong style="color:#4a4139;">' + esc(r.enzyme.name) + '</strong> (site: ' + esc(r.enzyme.site) + ')</div>';

  // Pre-cut vector info
  if (r.vector_precut && r.vector_tag_info) {
    var vt = r.vector_tag_info;
    h += '<div style="border:1px solid #1abc9c;border-radius:5px;padding:.5rem .7rem;margin-bottom:.6rem;background:#e8f8f5;">';
    h += '<div style="font-size:.78rem;font-weight:600;color:#1abc9c;margin-bottom:.3rem;">\u2705 Pre-made GG vector \u2014 no vector primers needed</div>';
    h += '<div style="font-size:.74rem;color:#4a4139;">Cloning site overhangs: <span style="font-family:monospace;font-weight:600;color:#8E44AD;">' + esc(vt.left_overhang) + '</span> (5\u2032) \u00b7 <span style="font-family:monospace;font-weight:600;color:#8E44AD;">' + esc(vt.right_overhang) + '</span> (3\u2032)</div>';
    if (vt.c_terminal_tags && vt.c_terminal_tags.length > 0) {
      h += '<div style="font-size:.74rem;color:#4a4139;margin-top:.2rem;">C-terminal tag: <strong>' + esc(vt.c_terminal_tags.join(', ')) + '</strong>';
      if (vt.has_downstream_stop) {
        h += ' <span style="color:#5b7a5e;">(stop codon at +' + vt.downstream_stop_pos + 'bp)</span>';
      } else {
        h += ' <span style="color:#e67e22;">(no in-frame stop found \u2014 check manually)</span>';
      }
      if (!vt.frame_ok) {
        h += ' <span style="color:#c0392b;font-weight:600;">\u26a0 ' + vt.overhang_len + 'bp overhang \u2260 3n \u2014 possible frameshift</span>';
      }
      h += '</div>';
    }
    if (vt.n_terminal_tags && vt.n_terminal_tags.length > 0) {
      h += '<div style="font-size:.74rem;color:#4a4139;margin-top:.2rem;">N-terminal tag: <strong>' + esc(vt.n_terminal_tags.join(', ')) + '</strong></div>';
    }
    h += '</div>';
  }

  // Overhang map
  if (r.overhang_map && r.overhang_map.length > 0) {
    h += '<div style="font-size:.68rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;margin-bottom:.3rem;">Overhang Scheme</div>';
    h += '<div style="display:flex;gap:.3rem;flex-wrap:wrap;margin-bottom:.6rem;">';
    r.overhang_map.forEach(function(om) {
      h += '<div style="padding:.25rem .5rem;background:#f3eef8;border:1px solid #d5cec0;border-radius:4px;font-size:.72rem;">';
      h += '<span style="font-family:\'SF Mono\',Monaco,Consolas,monospace;font-weight:600;color:#8E44AD;">' + esc(om.overhang) + '</span>';
      h += ' <span style="color:#8a7f72;">' + esc(om.label) + '</span>';
      h += '</div>';
    });
    h += '</div>';
  }

  // Per-bin primers
  if (r.bins && r.bins.length > 0) {
    h += '<div style="font-size:.68rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;margin-bottom:.4rem;">Primers by Bin</div>';
    r.bins.forEach(function(bin, bi) {
      var binColors = ['#4682B4', '#2ecc71', '#e67e22', '#9b59b6', '#e74c3c', '#1abc9c'];
      var bc = binColors[bi % binColors.length];
      h += '<div style="border:1px solid #e8e2d8;border-left:3px solid ' + bc + ';border-radius:5px;margin-bottom:.5rem;overflow:hidden;">';
      h += '<div style="padding:.35rem .6rem;background:#faf8f4;border-bottom:1px solid #e8e2d8;display:flex;align-items:center;gap:.4rem;">';
      h += '<span style="font-size:.78rem;font-weight:600;color:#4a4139;">' + esc(bin.name) + '</span>';
      h += '<span style="font-size:.68rem;color:#8a7f72;">overhang: <span style="font-family:\'SF Mono\',Monaco,Consolas,monospace;color:#8E44AD;">' + esc(bin.left_overhang) + '</span> \u2192 <span style="font-family:\'SF Mono\',Monaco,Consolas,monospace;color:#8E44AD;">' + esc(bin.right_overhang) + '</span></span>';
      if (bin.num_options > 1) h += '<span style="font-size:.68rem;color:#5b7a5e;font-weight:600;">' + bin.num_options + ' options</span>';
      h += '</div>';

      bin.fragments.forEach(function(frag) {
        h += '<div style="padding:.3rem .6rem;border-bottom:1px solid #f0ebe3;">';
        h += '<div style="font-size:.76rem;font-weight:500;color:#4a4139;margin-bottom:.3rem;">' + esc(frag.name) + ' <span style="font-weight:400;color:#8a7f72;">(' + frag.length + ' bp)</span></div>';
        h += _clRenderTailedPrimer('Fwd', frag.fwd_primer, '#2980b9', 'ad-ggf-' + bi + '-' + frag.name.replace(/\s/g, ''), null);
        h += _clRenderTailedPrimer('Rev', frag.rev_primer, '#8e44ad', 'ad-ggr-' + bi + '-' + frag.name.replace(/\s/g, ''), null);
        h += '</div>';
      });
      h += '</div>';
    });
  }

  // Vector primers
  if (r.vector_primers) {
    h += '<div style="font-size:.68rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;margin-bottom:.3rem;">Vector Primers (' + esc(r.vector_name || 'Vector') + ')</div>';
    h += _clRenderTailedPrimer('Vector Fwd', r.vector_primers.fwd, '#2980b9', 'ad-gg-vec-fwd', null);
    h += _clRenderTailedPrimer('Vector Rev', r.vector_primers.rev, '#8e44ad', 'ad-gg-vec-rev', null);
  }

  // Summary
  h += '<div style="display:flex;gap:1rem;flex-wrap:wrap;align-items:center;padding:.5rem .7rem;background:#faf8f4;border:1px solid #e8e2d8;border-radius:5px;margin-top:.5rem;">';
  h += '<span style="font-size:.78rem;color:#8a7f72;">Product: <strong style="color:#4a4139;">' + (r.product_length || 0).toLocaleString() + ' bp</strong></span>';
  h += '<span style="font-size:.78rem;color:#8a7f72;">Bins: <strong style="color:#4a4139;">' + (r.num_bins || 0) + '</strong></span>';
  if (r.combo_count > 1) h += '<span style="font-size:.78rem;color:#8E44AD;font-weight:600;">' + r.combo_count + ' combinations</span>';
  h += '<span style="font-size:.78rem;color:#8a7f72;">Primers: <strong style="color:#4a4139;">' + (r.primers || []).length + '</strong></span>';
  h += '<button onclick="_adCopyAllPrimers(\x27goldengate\x27)" style="margin-left:auto;padding:.3rem .6rem;font-size:.72rem;color:#5b7a5e;border:1px solid #5b7a5e;border-radius:4px;background:transparent;cursor:pointer;">\ud83d\udccb Copy All</button>';
  h += '</div>';

  if (r.primers && r.primers.length > 0) {
    var saveItems = r.primers.map(function(p) { return { seq: p.full_seq, label: p.name || 'GG primer' }; });
    h += _clRenderSaveBtn(saveItems);
  }

  h += '</div>';
  return h;
}

/* ── DIGEST-LIGATE TAB ────────────────────────────────────── */
function _clRenderDigestLigateTab() {
  var dl = _cl.ad.digestligate;
  var h = '';
  h += '<p style="font-size:.78rem;color:#8a7f72;margin:0 0 .7rem;">Classical cloning \u2014 digest vector and insert with restriction enzymes, then ligate compatible sticky ends. Select enzymes and provide sequences below.</p>';

  // Vector input
  h += '<div style="margin-bottom:.6rem;">';
  h += '<div style="display:flex;align-items:center;gap:.4rem;margin-bottom:.3rem;">';
  h += '<label style="font-size:.68rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;">Vector</label>';
  h += '<button onclick="_adDLLoadVector()" style="padding:.2rem .45rem;font-size:.68rem;color:#5b7a5e;border:1px solid #5b7a5e;border-radius:3px;background:#fff;cursor:pointer;" title="Use currently loaded sequence as vector">Use loaded</button>';
  h += '<button onclick="_adOpenLib(\x27dl-vector\x27)" style="padding:.2rem .45rem;font-size:.68rem;color:#8E44AD;border:1px solid #8E44AD;border-radius:3px;background:#fff;cursor:pointer;" title="Pick from saved plasmids">\ud83d\udcc2 From library</button>';
  if (dl.vectorSeq) {
    h += '<span style="font-size:.72rem;color:#4a4139;font-weight:500;">' + esc(dl.vectorName || 'vector') + ' (' + dl.vectorSeq.length + ' bp)</span>';
    h += '<button onclick="_adDLClear(\x27vector\x27)" style="padding:.1rem .3rem;font-size:.66rem;color:#c0392b;border:none;background:none;cursor:pointer;" title="Clear vector">\u2715</button>';
  }
  h += '</div>';
  if (_cl.ad._libPicker && _cl.ad._libPicker.target === 'dl-vector') {
    h += _clRenderLibPicker('dl-vector');
  }
  if (!dl.vectorSeq) {
    h += '<textarea oninput="_adDLSet(\x27vectorSeq\x27,this.value)" placeholder="Paste vector sequence, click \'Use loaded\', or pick from library\u2026" style="width:100%;box-sizing:border-box;padding:.35rem .5rem;border:1px solid #d5cec0;border-radius:4px;background:#faf8f4;font-size:.76rem;color:#4a4139;font-family:\'SF Mono\',Monaco,Consolas,monospace;min-height:40px;resize:vertical;"></textarea>';
  }
  h += '</div>';

  // Insert input
  h += '<div style="margin-bottom:.6rem;">';
  h += '<div style="display:flex;align-items:center;gap:.4rem;margin-bottom:.3rem;">';
  h += '<label style="font-size:.68rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;">Insert</label>';
  h += '<button onclick="_adOpenLib(\x27dl-insert\x27)" style="padding:.2rem .45rem;font-size:.68rem;color:#8E44AD;border:1px solid #8E44AD;border-radius:3px;background:#fff;cursor:pointer;" title="Pick from saved sequences">\ud83d\udcc2 From library</button>';
  if (dl.insertSeq) {
    h += '<span style="font-size:.72rem;color:#4a4139;font-weight:500;">' + esc(dl.insertName || 'insert') + ' (' + dl.insertSeq.length + ' bp)</span>';
    h += '<button onclick="_adDLClear(\x27insert\x27)" style="padding:.1rem .3rem;font-size:.66rem;color:#c0392b;border:none;background:none;cursor:pointer;" title="Clear insert">\u2715</button>';
  }
  h += '</div>';
  if (_cl.ad._libPicker && _cl.ad._libPicker.target === 'dl-insert') {
    h += _clRenderLibPicker('dl-insert');
  }
  if (!dl.insertSeq) {
    h += '<textarea oninput="_adDLSet(\x27insertSeq\x27,this.value)" placeholder="Paste insert sequence or pick from library\u2026" style="width:100%;box-sizing:border-box;padding:.35rem .5rem;border:1px solid #d5cec0;border-radius:4px;background:#faf8f4;font-size:.76rem;color:#4a4139;font-family:\'SF Mono\',Monaco,Consolas,monospace;min-height:40px;resize:vertical;">' + esc(dl.insertSeq) + '</textarea>';
  }
  h += '</div>';

  // Enzymes
  h += '<div style="display:flex;gap:.6rem;margin-bottom:.7rem;align-items:end;flex-wrap:wrap;">';
  h += '<div><label style="display:block;font-size:.68rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;margin-bottom:.25rem;">Enzyme 1</label>';
  h += '<input type="text" value="' + esc(dl.enzyme1) + '" oninput="_adDLSet(\x27enzyme1\x27,this.value)" placeholder="e.g. EcoRI" style="width:120px;padding:.4rem .5rem;border:1px solid #d5cec0;border-radius:4px;background:#faf8f4;font-size:.82rem;color:#4a4139;" /></div>';
  h += '<div><label style="display:block;font-size:.68rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;margin-bottom:.25rem;">Enzyme 2 (optional)</label>';
  h += '<input type="text" value="' + esc(dl.enzyme2) + '" oninput="_adDLSet(\x27enzyme2\x27,this.value)" placeholder="e.g. BamHI" style="width:120px;padding:.4rem .5rem;border:1px solid #d5cec0;border-radius:4px;background:#faf8f4;font-size:.82rem;color:#4a4139;" /></div>';
  h += '<button onclick="_adDLDesign()" style="padding:.45rem 1rem;font-size:.82rem;font-weight:600;background:#5b7a5e;color:#fff;border:none;border-radius:5px;cursor:pointer;' + (dl.designing ? 'opacity:.6;pointer-events:none;' : '') + (!dl.vectorSeq || !dl.insertSeq || !dl.enzyme1 ? 'opacity:.5;pointer-events:none;' : '') + '">' + (dl.designing ? '\u23f3 Designing\u2026' : '\u2702\ufe0f Design Digest-Ligate') + '</button>';
  h += '</div>';

  if (dl.result) { h += _clRenderDLResult(dl.result); }
  return h;
}

/* ── Shared assembly result renderer ──────────────────────── */
function _clRenderGblockResult(r) {
  var h = '<div style="margin-top:.8rem;">';
  if (r.warnings && r.warnings.length > 0) {
    h += '<div style="background:#fdf2e9;border:1px solid #e8a838;border-radius:5px;padding:.5rem .7rem;margin-bottom:.6rem;">';
    r.warnings.forEach(function(w) { h += '<div style="font-size:.78rem;color:#8a6d3b;">\u26a0\ufe0f ' + esc(w) + '</div>'; });
    h += '</div>';
  }
  h += '<div style="font-size:.72rem;letter-spacing:.1em;text-transform:uppercase;color:#e67e22;font-weight:600;margin-bottom:.4rem;">\ud83e\uddec Extended Fragments (' + r.extended_fragments.length + ')</div>';
  r.extended_fragments.forEach(function(ef, ei) {
    h += '<div style="border:1px solid #d5cec0;border-radius:5px;overflow:hidden;margin-bottom:.5rem;">';
    h += '<div style="padding:.4rem .7rem;background:#fdf8f0;border-bottom:1px solid #e8e2d8;display:flex;align-items:center;gap:.5rem;flex-wrap:wrap;">';
    h += '<span style="font-size:.8rem;font-weight:600;color:#4a4139;">' + esc(ef.name) + '</span>';
    h += '<span style="font-size:.72rem;color:#e67e22;font-weight:500;">' + ef.extended_length + ' bp</span>';
    h += '<span style="font-size:.68rem;color:#8a7f72;">(';
    if (ef.prefix) h += '<span style="color:#2980b9;">+' + ef.prefix.length + 'bp 5\u2032</span> ';
    h += ef.original_length + 'bp';
    if (ef.suffix) h += ' <span style="color:#8e44ad;">+' + ef.suffix.length + 'bp 3\u2032</span>';
    h += ')</span>';
    h += '<div style="display:flex;gap:.3rem;margin-left:auto;">';
    h += '<button onclick="navigator.clipboard.writeText(\x27' + esc(ef.extended_seq) + '\x27).then(function(){toast(\x27Copied ' + esc(ef.name) + '\x27)})" style="padding:.2rem .5rem;font-size:.68rem;color:#5b7a5e;border:1px solid #5b7a5e;border-radius:3px;background:#fff;cursor:pointer;">\ud83d\udccb Copy</button>';
    h += '<button onclick="_adSaveFragment(' + ei + ')" style="padding:.2rem .5rem;font-size:.68rem;color:#e67e22;border:1px solid #e67e22;border-radius:3px;background:#fff;cursor:pointer;" title="Save as gBlock (overwrites if name exists)">\ud83d\udcbe Save</button>';
    h += '</div>';
    h += '</div>';
    var pre = ef.prefix || '', suf = ef.suffix || '';
    var body = ef.extended_seq.substring(pre.length, ef.extended_seq.length - suf.length);
    h += '<div style="padding:.4rem .7rem;font-family:monospace;font-size:.7rem;word-break:break-all;background:#faf8f4;">';
    if (pre) h += '<span style="color:#2980b9;background:rgba(41,128,185,0.1);padding:1px 2px;border-radius:2px;">' + esc(pre) + '</span>';
    if (body.length > 60) {
      h += '<span style="color:#4a4139;">' + esc(body.substring(0, 30)) + '<span style="color:#8a7f72;">\u2026(' + (body.length - 60) + 'bp)\u2026</span>' + esc(body.substring(body.length - 30)) + '</span>';
    } else {
      h += '<span style="color:#4a4139;">' + esc(body) + '</span>';
    }
    if (suf) h += '<span style="color:#8e44ad;background:rgba(142,68,173,0.1);padding:1px 2px;border-radius:2px;">' + esc(suf) + '</span>';
    h += '</div></div>';
  });
  h += '<div style="display:flex;gap:1rem;flex-wrap:wrap;align-items:center;padding:.5rem .7rem;background:#faf8f4;border:1px solid #e8e2d8;border-radius:5px;margin-top:.5rem;">';
  h += '<span style="font-size:.78rem;color:#8a7f72;">Product: <strong style="color:#4a4139;">' + (r.product_length || 0).toLocaleString() + ' bp</strong></span>';
  h += '<button onclick="_adCopyAllGblocks()" style="margin-left:auto;padding:.3rem .6rem;font-size:.72rem;color:#e67e22;border:1px solid #e67e22;border-radius:4px;background:transparent;cursor:pointer;">\ud83d\udccb Copy All (TSV)</button>';
  if (r.product_seq) {
    h += '<button onclick="_adPreviewProduct(\x27gibson\x27)" style="padding:.3rem .6rem;font-size:.72rem;background:#8E44AD;color:#fff;border:none;border-radius:4px;cursor:pointer;">\ud83d\udd04 Preview Product</button>';
  }
  h += '</div></div>';
  return h;
}

function _adSaveFragment(idx) {
  var r = _cl.ad.gibson.result;
  if (!r || !r.extended_fragments || !r.extended_fragments[idx]) return;
  var ef = r.extended_fragments[idx];
  var name = prompt('Save as gBlock (overwrites if name exists):', ef.name);
  if (!name) return;

  toast('Saving ' + name + '\u2026');
  api('POST', '/api/cloning/save-fragment', {
    name: name,
    seq: ef.extended_seq,
    annotations: ef.annotations || [],
    save_as: 'gblock',
    topology: 'linear',
    overwrite: true,
    use: 'Gibson gBlock fragment for ' + (_cl.parsed ? _cl.parsed.name : 'assembly'),
    project: '',
  }).then(function(data) {
    toast((data.overwritten ? 'Updated' : 'Saved') + ' gBlock: ' + data.name);
    _clLoadSequences();
  }).catch(function(err) { toast('Save failed: ' + (err.message || err), true); });
}

function _adCopyAllGblocks() {
  var r = _cl.ad.gibson.result;
  if (!r || !r.extended_fragments) return;
  var tsv = 'Name\tLength\tSequence\n';
  r.extended_fragments.forEach(function(ef, ei) {
    tsv += ef.name + '\t' + ef.extended_length + '\t' + ef.extended_seq + '\n';
  });
  navigator.clipboard.writeText(tsv).then(function() { toast('All gBlocks copied as TSV'); });
}

function _clRenderAssemblyResult(r, mode) {

  var h = '<div style="margin-top:.8rem;">';

  // Warnings
  if (r.warnings && r.warnings.length > 0) {
    h += '<div style="background:#fdf2e9;border:1px solid #e8a838;border-radius:5px;padding:.5rem .7rem;margin-bottom:.6rem;">';
    r.warnings.forEach(function(w) { h += '<div style="font-size:.78rem;color:#8a6d3b;">\u26a0\ufe0f ' + esc(w) + '</div>'; });
    h += '</div>';
  }

  // Enzyme info for Golden Gate
  if (mode === 'goldengate' && r.enzyme) {
    h += '<div style="font-size:.78rem;color:#8a7f72;margin-bottom:.5rem;">Enzyme: <strong style="color:#4a4139;">' + esc(r.enzyme.name) + '</strong> (site: ' + esc(r.enzyme.site) + ')</div>';
  }

  // Junctions (collapsible, hidden by default)
  if (r.junctions && r.junctions.length > 0) {
    var _pmChecked2 = _cl.ad.showPrimersOnMap ? 'checked' : '';
    h += '<div style="border:1px solid #d5cec0;border-radius:5px;overflow:hidden;margin-bottom:.5rem;">';
    h += '<div style="display:flex;align-items:center;justify-content:space-between;padding:.4rem .7rem;background:#faf8f4;">';
    h += '<span onclick="this.parentElement.nextElementSibling.style.display=this.parentElement.nextElementSibling.style.display===\x27none\x27?\x27block\x27:\x27none\x27" style="font-size:.68rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;cursor:pointer;user-select:none;flex:1;">Junctions & Primers (' + r.junctions.length + ') \u25bc</span>';
    h += '<label onclick="event.stopPropagation()" style="display:flex;align-items:center;gap:.3rem;font-size:.68rem;color:#2980b9;cursor:pointer;font-weight:500;"><input type="checkbox" ' + _pmChecked2 + ' onchange="_adTogglePrimersOnMap()" /> Show on map</label>';
    h += '</div>';
    h += '<div style="display:none;padding:.5rem .7rem;">';
    r.junctions.forEach(function(jn, ji) {
      h += '<div style="border:1px solid #e8e2d8;border-radius:5px;overflow:hidden;margin-bottom:.5rem;">';
      h += '<div style="padding:.35rem .6rem;background:#faf8f4;border-bottom:1px solid #e8e2d8;">';
      h += '<div style="display:flex;align-items:center;gap:.5rem;">';
      h += '<span style="font-size:.78rem;font-weight:600;color:#4a4139;">Junction ' + (ji + 1) + '</span>';
      if (jn.name) h += '<span style="font-size:.72rem;color:#8a7f72;">' + esc(jn.name) + '</span>';
      if (jn.overlap_seq) h += '<span style="font-size:.7rem;color:#8a7f72;">overlap Tm: ' + (jn.overlap_tm || '?') + '\u00b0C</span>';
      if (jn.overhang) h += '<span style="font-size:.72rem;font-family:\'SF Mono\',Monaco,Consolas,monospace;color:#5b7a5e;font-weight:600;">' + esc(jn.overhang) + '</span>';
      h += '</div>';
      // Explain which fragment each primer amplifies
      var jnParts = (jn.name || '').split('\u2192');
      if (jnParts.length === 2) {
        h += '<div style="font-size:.66rem;color:#8a7f72;margin-top:2px;">';
        h += '<span style="color:#8e44ad;">\u25C0</span> Rev amplifies <strong>' + esc(jnParts[0].trim()) + '</strong>';
        h += ' \u00b7 ';
        h += 'Fwd amplifies <strong>' + esc(jnParts[1].trim()) + '</strong> <span style="color:#2980b9;">\u25B6</span>';
        h += '</div>';
      }
      h += '</div>';

      // Primer cards — label with fragment name + tail description
      if (jn.fwd_primer) {
        var fwdName = jn.fwd_primer.name || 'Forward';
        var fwdDesc = jn.fwd_primer.tail ? 'tail: ' + jn.fwd_primer.tail.length + 'bp overlap' : 'no overlap tail';
        h += _clRenderTailedPrimer(fwdName + ' (' + fwdDesc + ')', jn.fwd_primer, '#2980b9', 'ad-fwd-' + ji, null);
      }
      if (jn.rev_primer) {
        var revName = jn.rev_primer.name || 'Reverse';
        var revDesc = jn.rev_primer.tail ? 'tail: ' + jn.rev_primer.tail.length + 'bp overlap' : 'no overlap tail';
        h += _clRenderTailedPrimer(revName + ' (' + revDesc + ')', jn.rev_primer, '#8e44ad', 'ad-rev-' + ji, null);
      }
      h += '</div>';
    });
    h += '</div></div>';  // close collapsible junctions
  }

  // Extended fragments (gBlock mode)
  if (r.extended_fragments && r.extended_fragments.length > 0) {
    h += '<div style="font-size:.72rem;letter-spacing:.1em;text-transform:uppercase;color:#e67e22;font-weight:600;margin:.6rem 0 .4rem;">\ud83e\uddec gBlock Fragments (' + r.extended_fragments.length + ')</div>';
    r.extended_fragments.forEach(function(ef, ei) {
      h += '<div style="border:1px solid #e8a838;border-radius:5px;overflow:hidden;margin-bottom:.5rem;">';
      h += '<div style="padding:.4rem .7rem;background:#fdf8f0;border-bottom:1px solid #e8e2d8;display:flex;align-items:center;gap:.5rem;flex-wrap:wrap;">';
      h += '<span style="font-size:.8rem;font-weight:600;color:#4a4139;">' + esc(ef.name) + '</span>';
      h += '<span style="font-size:.72rem;color:#e67e22;font-weight:500;">' + ef.extended_length + ' bp</span>';
      h += '<span style="font-size:.68rem;color:#8a7f72;">(';
      if (ef.prefix) h += '<span style="color:#2980b9;">+' + ef.prefix.length + 'bp 5\u2032</span> ';
      h += ef.original_length + 'bp';
      if (ef.suffix) h += ' <span style="color:#8e44ad;">+' + ef.suffix.length + 'bp 3\u2032</span>';
      h += ')</span>';
      h += '<div style="display:flex;gap:.3rem;margin-left:auto;">';
      h += '<button onclick="navigator.clipboard.writeText(\x27' + esc(ef.extended_seq) + '\x27).then(function(){toast(\x27Copied ' + esc(ef.name) + '\x27)})" style="padding:.2rem .5rem;font-size:.68rem;color:#5b7a5e;border:1px solid #5b7a5e;border-radius:3px;background:#fff;cursor:pointer;">\ud83d\udccb Copy</button>';
      h += '<button onclick="_adSaveFragment(' + ei + ')" style="padding:.2rem .5rem;font-size:.68rem;color:#e67e22;border:1px solid #e67e22;border-radius:3px;background:#fff;cursor:pointer;">\ud83d\udcbe Save</button>';
      h += '<button onclick="_clSendGblockToCircuit(' + ei + ')" style="padding:.2rem .5rem;font-size:.68rem;color:#4682B4;border:1px solid #4682B4;border-radius:3px;background:#fff;cursor:pointer;" title="Add to Circuit Designer">\u2795 Circuit</button>';
      h += '</div></div>';
      var pre = ef.prefix || '', suf = ef.suffix || '';
      var body = ef.extended_seq.substring(pre.length, ef.extended_seq.length - suf.length);
      h += '<div style="padding:.4rem .7rem;font-family:monospace;font-size:.7rem;word-break:break-all;background:#faf8f4;">';
      if (pre) h += '<span style="color:#2980b9;background:rgba(41,128,185,0.1);padding:1px 2px;border-radius:2px;">' + esc(pre) + '</span>';
      if (body.length > 60) {
        h += '<span style="color:#4a4139;">' + esc(body.substring(0, 30)) + '<span style="color:#8a7f72;">\u2026(' + (body.length - 60) + 'bp)\u2026</span>' + esc(body.substring(body.length - 30)) + '</span>';
      } else {
        h += '<span style="color:#4a4139;">' + esc(body) + '</span>';
      }
      if (suf) h += '<span style="color:#8e44ad;background:rgba(142,68,173,0.1);padding:1px 2px;border-radius:2px;">' + esc(suf) + '</span>';
      h += '</div></div>';
    });
  }

  // Product summary + actions
  h += '<div style="display:flex;gap:1rem;flex-wrap:wrap;align-items:center;padding:.5rem .7rem;background:#faf8f4;border:1px solid #e8e2d8;border-radius:5px;margin-top:.5rem;">';
  h += '<span style="font-size:.78rem;color:#8a7f72;">Product: <strong style="color:#4a4139;">' + (r.product_length || 0).toLocaleString() + ' bp</strong></span>';
  if (r.num_fragments) h += '<span style="font-size:.78rem;color:#8a7f72;">Fragments: <strong style="color:#4a4139;">' + r.num_fragments + '</strong></span>';
  var _pmChecked = _cl.ad.showPrimersOnMap ? 'checked' : '';
  h += '<label style="display:flex;align-items:center;gap:.3rem;font-size:.72rem;color:#8a7f72;cursor:pointer;"><input type="checkbox" ' + _pmChecked + ' onchange="_adTogglePrimersOnMap()" /> Show primers on map</label>';
  h += '<button onclick="_adCopyAllPrimers(\x27' + mode + '\x27)" style="margin-left:auto;padding:.3rem .6rem;font-size:.72rem;color:#5b7a5e;border:1px solid #5b7a5e;border-radius:4px;background:transparent;cursor:pointer;">\ud83d\udccb Copy All Primers</button>';
  if (r.extended_fragments && r.extended_fragments.length > 0) {
    h += '<button onclick="_adCopyAllGblocks()" style="padding:.3rem .6rem;font-size:.72rem;color:#e67e22;border:1px solid #e67e22;border-radius:4px;background:transparent;cursor:pointer;">\ud83d\udccb Copy gBlocks (TSV)</button>';
  }
  if (r.product_seq) {
    h += '<button onclick="_adPreviewProduct(\x27' + mode + '\x27)" style="padding:.3rem .6rem;font-size:.72rem;background:#8E44AD;color:#fff;border:none;border-radius:4px;cursor:pointer;" title="Preview assembled product in sequence viewer">\ud83d\udd04 Generate Circular Product</button>';
  }
  h += '</div>';

  // Save primers button
  if (r.primers && r.primers.length > 0) {
    var saveItems = r.primers.map(function(p) { return { seq: p.full_seq, label: p.name || 'assembly primer' }; });
    h += _clRenderSaveBtn(saveItems);
  }

  // Order sheet (Gibson mode — collect all unique parts)
  if (mode === 'gibson') {
    var g = _cl.ad.gibson;
    // Build order sheet on first render if not already built
    if (!g.orderSheet && r) {
      var parts = {};
      (r.primers || []).forEach(function(p) {
        if (p && p.full_seq) {
          var k = p.full_seq.toUpperCase();
          if (!parts[k]) parts[k] = { name: p.name || 'primer', seq: p.full_seq, type: 'primer', selected: true };
        }
      });
      (r.extended_fragments || []).forEach(function(ef) {
        if (ef && ef.extended_seq) {
          var k = ef.extended_seq.toUpperCase();
          if (!parts[k]) parts[k] = { name: ef.name || 'gblock', seq: ef.extended_seq, type: 'gblock', selected: true };
        }
      });
      var plist = [];
      for (var pk in parts) plist.push(parts[pk]);
      if (plist.length > 0) g.orderSheet = plist;
    }
    if (g.orderSheet && g.orderSheet.length > 0) {
      h += _clRenderOrderSheet(g.orderSheet);
    }
  }

  h += '</div>';
  return h;
}

/* ── Digest-Ligate result renderer ────────────────────────── */
function _clRenderDLResult(r) {
  var h = '<div style="margin-top:.8rem;">';

  // Warnings
  if (r.warnings && r.warnings.length > 0) {
    h += '<div style="background:#fdf2e9;border:1px solid #e8a838;border-radius:5px;padding:.5rem .7rem;margin-bottom:.6rem;">';
    r.warnings.forEach(function(w) { h += '<div style="font-size:.78rem;color:#8a6d3b;">\u26a0\ufe0f ' + esc(w) + '</div>'; });
    h += '</div>';
  }

  // Compatibility
  h += '<div style="font-size:.82rem;margin-bottom:.5rem;padding:.4rem .6rem;border-radius:4px;' + (r.compatible ? 'background:#eef9ee;color:#2d6a2d;' : 'background:#fdf2e9;color:#8a6d3b;') + '">';
  h += (r.compatible ? '\u2705 Ends are compatible' : '\u274c Ends are not compatible') + '</div>';

  // Enzyme info
  if (r.enzyme_info) {
    h += '<div style="font-size:.68rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;margin-bottom:.3rem;">Enzyme Details</div>';
    h += '<div style="display:flex;gap:.6rem;flex-wrap:wrap;margin-bottom:.5rem;">';
    Object.keys(r.enzyme_info).forEach(function(ename) {
      var ei = r.enzyme_info[ename];
      h += '<div style="padding:.3rem .5rem;border:1px solid #e8e2d8;border-radius:4px;font-size:.75rem;">';
      h += '<strong style="color:#4a4139;">' + esc(ename) + '</strong>';
      h += ' <span style="color:#8a7f72;">(site: ' + esc(ei.site) + ')</span>';
      h += ' <span style="color:#8a7f72;">Vector cuts: ' + (ei.num_vector_cuts || 0) + '</span>';
      h += '</div>';
    });
    h += '</div>';
  }

  // Sticky ends
  if (r.sticky_ends) {
    h += '<div style="display:flex;gap:.5rem;flex-wrap:wrap;margin-bottom:.5rem;">';
    Object.keys(r.sticky_ends).forEach(function(ename) {
      var se = r.sticky_ends[ename];
      h += '<span style="font-size:.75rem;padding:.2rem .5rem;background:#f0ebe3;border-radius:3px;color:#4a4139;">' + esc(ename) + ': ' + se.type.replace('_', '\u2032 ') + ' overhang (' + se.length + 'bp)</span>';
    });
    h += '</div>';
  }

  // Vector digest fragments
  if (r.vector_digest && r.vector_digest.fragments) {
    h += '<div style="font-size:.68rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;margin-bottom:.3rem;">Vector Digest Fragments</div>';
    h += '<div style="display:flex;gap:.4rem;flex-wrap:wrap;margin-bottom:.5rem;">';
    r.vector_digest.fragments.forEach(function(f, i) {
      h += '<span style="font-size:.75rem;padding:.2rem .5rem;background:' + (i === 0 ? '#eef4ee' : '#f0ebe3') + ';border:1px solid #d5cec0;border-radius:3px;color:#4a4139;font-family:\'SF Mono\',Monaco,Consolas,monospace;">' + f.size.toLocaleString() + ' bp' + (i === 0 ? ' (backbone)' : '') + '</span>';
    });
    h += '</div>';
  }

  // Primers
  if (r.primers && r.primers.length > 0) {
    h += '<div style="font-size:.68rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;margin-bottom:.3rem;margin-top:.5rem;">Primers (add RE sites to insert)</div>';
    r.primers.forEach(function(p, pi) {
      h += _clRenderTailedPrimer(p.name || ('Primer ' + (pi + 1)), p, pi === 0 ? '#2980b9' : '#8e44ad', 'ad-dl-' + pi, null);
    });

    // Product summary
    h += '<div style="display:flex;gap:1rem;flex-wrap:wrap;align-items:center;padding:.5rem .7rem;background:#faf8f4;border:1px solid #e8e2d8;border-radius:5px;margin-top:.5rem;">';
    h += '<span style="font-size:.78rem;color:#8a7f72;">Expected product: <strong style="color:#4a4139;">' + (r.product_length || 0).toLocaleString() + ' bp</strong> (circular)</span>';
    h += '<button onclick="_adCopyAllPrimers(\x27digestligate\x27)" style="margin-left:auto;padding:.3rem .6rem;font-size:.72rem;color:#5b7a5e;border:1px solid #5b7a5e;border-radius:4px;background:transparent;cursor:pointer;">\ud83d\udccb Copy Primers</button>';
    h += '</div>';

    var saveItems = r.primers.map(function(p) { return { seq: p.full_seq, label: p.name || 'DL primer' }; });
    h += _clRenderSaveBtn(saveItems);
  }

  h += '</div>';
  return h;
}

/* ═══════════════════════════════════════════════════════════
   IN SILICO ASSEMBLY — RUN PANELS
   ═══════════════════════════════════════════════════════════ */

/* ── Run Gibson Assembly tab ───────────────────────────── */
function _clRenderRunGibsonTab() {
  var rg = _cl.ad.runGibson;
  var h = '';
  h += '<p style="font-size:.78rem;color:#8a7f72;margin:0 0 .7rem;">Simulate Gibson assembly on fragments that <strong style="color:#4a4139;">already have overlapping homology</strong>. Provide 2+ DNA fragments \u2014 the algorithm finds overlaps at junctions, trims duplicates, and assembles the product.</p>';

  // ── Fragment list (reuses shared picker system)
  h += _clRenderFragmentList(rg.fragments, 'runGibson');

  // ── Settings
  h += '<div style="display:flex;gap:.6rem;margin-bottom:.7rem;align-items:end;flex-wrap:wrap;">';
  h += '<div><label style="display:block;font-size:.68rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;margin-bottom:.25rem;">Min Overlap (bp)</label>';
  h += '<input id="cl-rg-minovl" type="number" min="10" max="40" value="' + rg.minOverlap + '" oninput="_adRunGibsonSet(\x27minOverlap\x27,this.value)" style="width:80px;padding:.4rem .5rem;border:1px solid #d5cec0;border-radius:4px;background:#faf8f4;font-size:.82rem;color:#4a4139;" /></div>';
  h += '<label style="display:flex;align-items:center;gap:5px;font-size:.76rem;color:#4a4139;cursor:pointer;padding-bottom:.2rem;">';
  h += '<input type="checkbox" ' + (rg.circular ? 'checked' : '') + ' onchange="_adRunGibsonSet(\x27circular\x27,this.checked)" style="margin:0;"> Circular product';
  h += '</label>';

  var canRun = rg.fragments.length >= 2;
  h += '<button onclick="_adRunGibson()" style="padding:.45rem 1rem;font-size:.82rem;font-weight:600;background:#2980b9;color:#fff;border:none;border-radius:5px;cursor:pointer;' + (rg.running ? 'opacity:.6;pointer-events:none;' : '') + (!canRun ? 'opacity:.5;pointer-events:none;' : '') + '">' + (rg.running ? '\u23f3 Assembling\u2026' : '\u25b6 Run Gibson Assembly') + '</button>';
  h += '</div>';

  // ── Result
  if (rg.result) { h += _clRenderRunGibsonResult(rg.result); }
  return h;
}

/* ── Run Golden Gate Assembly tab ──────────────────────── */
function _clRenderRunGGTab() {
  var rgg = _cl.ad.runGG;
  var h = '';
  h += '<p style="font-size:.78rem;color:#8a7f72;margin:0 0 .7rem;">Simulate Golden Gate assembly on fragments that <strong style="color:#4a4139;">already contain Type IIS enzyme sites</strong>. The algorithm digests each fragment, matches sticky ends, and ligates the product.</p>';

  // ── Enzyme selector
  h += '<div style="display:flex;gap:.6rem;align-items:end;margin-bottom:.7rem;flex-wrap:wrap;">';
  h += '<div><label style="display:block;font-size:.68rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;margin-bottom:.25rem;">Type IIS Enzyme</label>';
  h += '<select onchange="_adRunGGSet(\x27enzyme\x27,this.value)" style="padding:.4rem .5rem;border:1px solid #d5cec0;border-radius:4px;background:#faf8f4;font-size:.82rem;color:#4a4139;">';
  ['BsaI', 'BbsI', 'BpiI', 'SapI', 'BsmBI'].forEach(function(e) {
    h += '<option value="' + e + '"' + (rgg.enzyme === e ? ' selected' : '') + '>' + e + '</option>';
  });
  h += '</select></div>';

  // Vector slot (optional)
  h += '<div style="display:flex;align-items:center;gap:.4rem;">';
  h += '<span style="font-size:.68rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;">Vector:</span>';
  if (rgg.vector) {
    h += '<span style="font-size:.76rem;color:#4a4139;font-weight:500;padding:.2rem .5rem;background:#eef4ee;border-radius:3px;border:1px solid #5b7a5e;">' + esc(rgg.vector.name) + ' (' + rgg.vector.seq.length + ' bp)</span>';
    h += '<button onclick="_adRunGGClearVec()" style="padding:.15rem .3rem;font-size:.66rem;color:#c0392b;border:none;background:none;cursor:pointer;" title="Remove vector">\u2715</button>';
  } else {
    h += '<button onclick="_adOpenLib(\x27runGG-vector\x27)" style="padding:.2rem .45rem;font-size:.68rem;color:#8E44AD;border:1px solid #8E44AD;border-radius:3px;background:#fff;cursor:pointer;">\ud83d\udcc2 From library</button>';
    h += '<button onclick="_adRunGGLoadVec()" style="padding:.2rem .45rem;font-size:.68rem;color:#5b7a5e;border:1px solid #5b7a5e;border-radius:3px;background:#fff;cursor:pointer;">Use loaded</button>';
    h += '<span style="font-size:.72rem;color:#8a7f72;font-style:italic;">optional</span>';
  }
  h += '</div>';
  h += '</div>';
  // Vector library picker
  if (_cl.ad._libPicker && _cl.ad._libPicker.target === 'runGG-vector') {
    h += _clRenderLibPicker('runGG-vector');
  }

  // ── Fragment list
  h += _clRenderFragmentList(rgg.fragments, 'runGG');

  // ── Run button
  var canRun = rgg.fragments.length >= 1;
  h += '<div style="margin-top:.5rem;">';
  h += '<button onclick="_adRunGG()" style="padding:.45rem 1rem;font-size:.82rem;font-weight:600;background:#2980b9;color:#fff;border:none;border-radius:5px;cursor:pointer;' + (rgg.running ? 'opacity:.6;pointer-events:none;' : '') + (!canRun ? 'opacity:.5;pointer-events:none;' : '') + '">' + (rgg.running ? '\u23f3 Assembling\u2026' : '\u25b6 Run Golden Gate Assembly') + '</button>';
  h += '</div>';

  // ── Result
  if (rgg.result) { h += _clRenderRunGGResult(rgg.result); }
  return h;
}

/* ── Gibson Run result renderer ────────────────────────── */
function _clRenderRunGibsonResult(r) {
  var h = '<div style="margin-top:.8rem;">';

  // Warnings
  if (r.warnings && r.warnings.length > 0) {
    h += '<div style="background:#fdf2e9;border:1px solid #e8a838;border-radius:5px;padding:.5rem .7rem;margin-bottom:.6rem;">';
    r.warnings.forEach(function(w) { h += '<div style="font-size:.78rem;color:#8a6d3b;">\u26a0\ufe0f ' + esc(w) + '</div>'; });
    h += '</div>';
  }

  if (!r.success) {
    h += '<div style="padding:.8rem;text-align:center;color:#c0392b;font-size:.82rem;font-weight:500;border:1px solid #e8a838;border-radius:5px;background:#fde8e8;">\u274c Assembly failed \u2014 see warnings above</div>';
    // Still show junction details
  }

  // Junction details
  if (r.junctions && r.junctions.length > 0) {
    h += '<div style="font-size:.68rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;margin-bottom:.3rem;">Junctions (' + r.junctions.length + ')</div>';
    h += '<div style="border:1px solid #d5cec0;border-radius:5px;overflow:hidden;margin-bottom:.6rem;">';
    r.junctions.forEach(function(jn, ji) {
      var ok = jn.found;
      h += '<div style="display:flex;align-items:center;gap:.5rem;padding:.45rem .7rem;border-bottom:1px solid #f0ebe3;background:' + (ok ? '#fff' : '#fde8e8') + ';">';
      h += '<span style="font-size:.72rem;font-weight:600;color:' + (ok ? '#5b7a5e' : '#c0392b') + ';min-width:20px;">' + (ok ? '\u2705' : '\u274c') + '</span>';
      h += '<span style="font-size:.78rem;font-weight:500;color:#4a4139;flex:1;">' + esc(jn.name) + '</span>';
      if (ok) {
        h += '<span style="font-size:.7rem;color:#8a7f72;">' + jn.overlap_len + ' bp</span>';
        h += '<span style="font-size:.7rem;color:#8a7f72;">Tm ' + jn.tm + '\u00b0C</span>';
        h += '<span style="font-size:.7rem;color:' + (jn.identity >= 100 ? '#5b7a5e' : '#e67e22') + ';">' + jn.identity + '%</span>';
        if (jn.overlap_seq) {
          h += '<span style="font-size:.66rem;font-family:monospace;color:#4a4139;max-width:120px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="' + esc(jn.overlap_seq) + '">' + esc(jn.overlap_seq.length > 20 ? jn.overlap_seq.substring(0, 20) + '\u2026' : jn.overlap_seq) + '</span>';
        }
      }
      h += '</div>';
    });
    h += '</div>';
  }

  // Product summary + actions
  if (r.success && r.product_seq) {
    h += '<div style="display:flex;gap:1rem;flex-wrap:wrap;align-items:center;padding:.5rem .7rem;background:#eef2f8;border:1px solid #4682B4;border-radius:5px;">';
    h += '<span style="font-size:.82rem;font-weight:600;color:#4a4139;">\u2705 Assembled Product</span>';
    h += '<span style="font-size:.78rem;color:#8a7f72;">' + r.product_length.toLocaleString() + ' bp \u00b7 ' + (r.topology || 'circular') + '</span>';
    h += '<span style="font-size:.78rem;color:#8a7f72;">' + r.num_fragments + ' fragments \u00b7 ' + r.junctions.length + ' junctions</span>';
    h += '<button onclick="_adRunGibsonPreview()" style="margin-left:auto;padding:.3rem .7rem;font-size:.74rem;background:#8E44AD;color:#fff;border:none;border-radius:4px;cursor:pointer;">\ud83d\udd0d Preview in SeqViz</button>';
    h += '</div>';
  }

  h += '</div>';
  return h;
}

/* ── Golden Gate Run result renderer ───────────────────── */
function _clRenderRunGGResult(r) {
  var h = '<div style="margin-top:.8rem;">';

  // Warnings
  if (r.warnings && r.warnings.length > 0) {
    h += '<div style="background:#fdf2e9;border:1px solid #e8a838;border-radius:5px;padding:.5rem .7rem;margin-bottom:.6rem;">';
    r.warnings.forEach(function(w) { h += '<div style="font-size:.78rem;color:#8a6d3b;">\u26a0\ufe0f ' + esc(w) + '</div>'; });
    h += '</div>';
  }

  if (!r.success) {
    h += '<div style="padding:.8rem;text-align:center;color:#c0392b;font-size:.82rem;font-weight:500;border:1px solid #e8a838;border-radius:5px;background:#fde8e8;">\u274c Assembly failed \u2014 see warnings above</div>';
  }

  // Assembly order
  if (r.assembly_order && r.assembly_order.length > 0) {
    h += '<div style="font-size:.68rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;margin-bottom:.3rem;">Assembly Order</div>';
    h += '<div style="display:flex;gap:.2rem;align-items:center;flex-wrap:wrap;margin-bottom:.5rem;">';
    r.assembly_order.forEach(function(ao, ai) {
      if (ai > 0) {
        var prevOh = r.assembly_order[ai - 1].right;
        h += '<span style="font-size:.66rem;font-family:monospace;color:#5b7a5e;font-weight:600;padding:.15rem .3rem;background:#eef4ee;border-radius:3px;border:1px solid #5b7a5e;" title="Overhang">' + esc(prevOh) + '</span>';
      }
      h += '<span style="font-size:.76rem;font-weight:500;color:#4a4139;padding:.25rem .5rem;background:#faf8f4;border:1px solid #d5cec0;border-radius:4px;">' + esc(ao.name) + '</span>';
    });
    // Show closing overhang if circular
    if (r.is_circular && r.assembly_order.length > 0) {
      var lastOh = r.assembly_order[r.assembly_order.length - 1].right;
      h += '<span style="font-size:.66rem;font-family:monospace;color:#5b7a5e;font-weight:600;padding:.15rem .3rem;background:#eef4ee;border-radius:3px;border:1px solid #5b7a5e;" title="Closing overhang">' + esc(lastOh) + '</span>';
      h += '<span style="font-size:.68rem;color:#8a7f72;">\u21ba circular</span>';
    }
    h += '</div>';
  }

  // Piece details (sites found)
  if (r.pieces && r.pieces.length > 0) {
    h += '<div style="border:1px solid #d5cec0;border-radius:5px;overflow:hidden;margin-bottom:.6rem;">';
    h += '<div onclick="this.nextElementSibling.style.display=this.nextElementSibling.style.display===\x27none\x27?\x27block\x27:\x27none\x27" style="display:flex;align-items:center;justify-content:space-between;padding:.4rem .7rem;background:#faf8f4;cursor:pointer;user-select:none;">';
    h += '<span style="font-size:.68rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;">Fragment Details (' + r.pieces.length + ')</span>';
    h += '<span style="font-size:.66rem;color:#8a7f72;">\u25bc</span></div>';
    h += '<div style="display:none;">';
    r.pieces.forEach(function(p) {
      h += '<div style="display:flex;align-items:center;gap:.5rem;padding:.4rem .7rem;border-bottom:1px solid #f0ebe3;">';
      h += '<span style="font-size:.72rem;font-weight:500;color:' + (p.valid ? '#5b7a5e' : '#c0392b') + ';min-width:18px;">' + (p.valid ? '\u2705' : '\u274c') + '</span>';
      h += '<span style="font-size:.78rem;font-weight:500;color:#4a4139;flex:1;">' + esc(p.name) + '</span>';
      h += '<span style="font-size:.7rem;color:#8a7f72;">' + p.sites + ' site(s)</span>';
      if (p.valid) {
        h += '<span style="font-size:.66rem;font-family:monospace;color:#2980b9;" title="Left sticky">' + esc(p.left_sticky) + '</span>';
        h += '<span style="font-size:.66rem;color:#8a7f72;">\u2192</span>';
        h += '<span style="font-size:.66rem;font-family:monospace;color:#8e44ad;" title="Right sticky">' + esc(p.right_sticky) + '</span>';
        h += '<span style="font-size:.7rem;color:#8a7f72;">' + p.insert_len + ' bp insert</span>';
      }
      h += '</div>';
    });
    h += '</div></div>';
  }

  // Product summary + actions
  if (r.success && r.product_seq) {
    h += '<div style="display:flex;gap:1rem;flex-wrap:wrap;align-items:center;padding:.5rem .7rem;background:#eef2f8;border:1px solid #4682B4;border-radius:5px;">';
    h += '<span style="font-size:.82rem;font-weight:600;color:#4a4139;">\u2705 Assembled Product</span>';
    h += '<span style="font-size:.78rem;color:#8a7f72;">' + r.product_length.toLocaleString() + ' bp \u00b7 ' + (r.topology || 'linear') + '</span>';
    h += '<span style="font-size:.78rem;color:#8a7f72;">' + r.num_fragments + ' fragments \u00b7 ' + esc(r.enzyme) + '</span>';
    h += '<button onclick="_adRunGGPreview()" style="margin-left:auto;padding:.3rem .7rem;font-size:.74rem;background:#8E44AD;color:#fff;border:none;border-radius:4px;cursor:pointer;">\ud83d\udd0d Preview in SeqViz</button>';
    h += '</div>';
  }

  h += '</div>';
  return h;
}


/* ═══════════════════════════════════════════════════════════
   ASSEMBLY DESIGNER ACTION HANDLERS
   ═══════════════════════════════════════════════════════════ */
function _adSetGibsonSub(s) { _cl.ad.gibsonSub = s; _cl.ad._libPicker = null; _clRender(); }
function _adSetGGSub(s) { _cl.ad.ggSub = s; _cl.ad._libPicker = null; _clRender(); }

function _adRunGibsonSet(key, val) {
  if (key === 'minOverlap') _cl.ad.runGibson.minOverlap = parseInt(val, 10) || 15;
  else if (key === 'circular') _cl.ad.runGibson.circular = !!val;
  _clRender();
}

function _adRunGGSet(key, val) {
  if (key === 'enzyme') _cl.ad.runGG.enzyme = val;
  _clRender();
}

function _adRunGGLoadVec() {
  if (!_cl.parsed) { toast('Load a sequence first', true); return; }
  _cl.ad.runGG.vector = {
    name: _cl.parsed.name || 'vector',
    seq: _cl.parsed.seq,
    annotations: (_cl.parsed.annotations || []).map(function(a) { return { name: a.name, start: a.start, end: a.end, direction: a.direction, color: a.color, type: a.type }; }),
  };
  toast('Set vector: ' + _cl.parsed.name);
  _clRender();
}

function _adRunGGClearVec() {
  _cl.ad.runGG.vector = null;
  _clRender();
}

function _adRunGibson() {
  var rg = _cl.ad.runGibson;
  if (rg.fragments.length < 2) { toast('Add at least 2 fragments', true); return; }
  rg.running = true;
  rg.result = null;
  _clRender();

  var body = {
    fragments: rg.fragments.map(function(f) { return { name: f.name, seq: f.seq, annotations: f.annotations || [] }; }),
    circular: rg.circular,
    min_overlap: rg.minOverlap,
    max_overlap_scan: 60,
    min_identity: 90.0,
  };
  api('POST', '/api/cloning/run-gibson-assembly', body)
    .then(function(data) {
      rg.running = false;
      rg.result = data;
      _clRender();
      if (data.success) toast('Gibson assembly: ' + data.product_length.toLocaleString() + ' bp product');
      else toast('Assembly incomplete \u2014 check warnings', true);
    })
    .catch(function(err) {
      rg.running = false;
      toast('Gibson assembly failed: ' + (err.message || err), true);
      _clRender();
    });
}

function _adRunGG() {
  var rgg = _cl.ad.runGG;
  if (rgg.fragments.length < 1 && !rgg.vector) { toast('Add at least 1 fragment', true); return; }
  rgg.running = true;
  rgg.result = null;
  _clRender();

  var body = {
    fragments: rgg.fragments.map(function(f) { return { name: f.name, seq: f.seq, annotations: f.annotations || [] }; }),
    enzyme: rgg.enzyme,
  };
  if (rgg.vector) {
    body.vector = { name: rgg.vector.name, seq: rgg.vector.seq, annotations: rgg.vector.annotations || [] };
  }
  api('POST', '/api/cloning/run-golden-gate-assembly', body)
    .then(function(data) {
      rgg.running = false;
      rgg.result = data;
      _clRender();
      if (data.success) toast('GG assembly: ' + data.product_length.toLocaleString() + ' bp product');
      else toast('Assembly incomplete \u2014 check warnings', true);
    })
    .catch(function(err) {
      rgg.running = false;
      toast('GG assembly failed: ' + (err.message || err), true);
      _clRender();
    });
}

function _adRunGibsonPreview() {
  var r = _cl.ad.runGibson.result;
  if (!r || !r.product_seq) { toast('No product data available', true); return; }
  history.pushState({ cl: 'product' }, '', '#product');
  var product = {
    name: r.product_name || 'Gibson Assembly',
    seq: r.product_seq,
    sequence: r.product_seq,
    length: r.product_seq.length,
    annotations: r.product_annotations || [],
    topology: r.topology || 'circular',
  };
  _cl.pd._productPreview = product;
  _cl.pd._productBaseBody = {
    mode: 'gibson-run',
    product_seq: r.product_seq,
    product_annotations: r.product_annotations || [],
  };
  _cl.parsed = product;
  _cl.pd._viewingProduct = true;
  _cl.pd._saveTopo = r.topology || 'circular';
  _clRender();
  setTimeout(function() { _clRenderSeqViz(); }, 50);
  toast('Product preview: ' + product.length.toLocaleString() + ' bp');
}

function _adRunGGPreview() {
  var r = _cl.ad.runGG.result;
  if (!r || !r.product_seq) { toast('No product data available', true); return; }
  history.pushState({ cl: 'product' }, '', '#product');
  var product = {
    name: r.product_name || 'GG Assembly',
    seq: r.product_seq,
    sequence: r.product_seq,
    length: r.product_seq.length,
    annotations: r.product_annotations || [],
    topology: r.topology || 'circular',
  };
  _cl.pd._productPreview = product;
  _cl.pd._productBaseBody = {
    mode: 'gg-run',
    product_seq: r.product_seq,
    product_annotations: r.product_annotations || [],
  };
  _cl.parsed = product;
  _cl.pd._viewingProduct = true;
  _cl.pd._saveTopo = r.topology || 'circular';
  _clRender();
  setTimeout(function() { _clRenderSeqViz(); }, 50);
  toast('Product preview: ' + product.length.toLocaleString() + ' bp');
}

function _adToggle() { _cl.ad.expanded = !_cl.ad.expanded; _cl.ad._libPicker = null; _clRender(); }
function _adSetMode(m) { _cl.ad.mode = m; _cl.ad._libPicker = null; _clRender(); }

// ── Library picker
function _adOpenLib(target) {
  if (_cl.ad._libPicker && _cl.ad._libPicker.target === target) {
    _cl.ad._libPicker = null; // toggle off
  } else {
    _cl.ad._libPicker = { target: target, filter: '' };
  }
  _clRender();
  setTimeout(function() { var el = document.getElementById('cl-lib-filter'); if (el) el.focus(); }, 40);
}

function _adCloseLib() {
  _cl.ad._libPicker = null;
  _clRender();
}

function _adLibFilter(val) {
  if (_cl.ad._libPicker) {
    _cl.ad._libPicker.filter = val;
    _clRender();
    setTimeout(function() {
      var el = document.getElementById('cl-lib-filter');
      if (el) { el.focus(); el.setSelectionRange(val.length, val.length); }
    }, 20);
  }
}

function _adLibPick(target, seqType, seqId) {
  // Fetch the parsed sequence from the server, then add it
  _cl.ad._libLoading = true;
  _clRender();
  api('GET', '/api/cloning/sequences/' + seqType + '/' + seqId + '/parse')
    .then(function(data) {
      _cl.ad._libLoading = false;
      _cl.ad._libPicker = null;
      var name = data.name || (seqType + '_' + seqId);
      var seq = data.seq || '';
      var anns = data.annotations || [];
      if (!seq) { toast('Sequence is empty', true); _clRender(); return; }

      if (target === 'gibson') {
        _cl.ad.gibson.fragments.push({ name: name, seq: seq, annotations: anns });
        toast('Added "' + name + '" (' + seq.length + ' bp)');
      } else if (target === 'gibson-vector') {
        _cl.ad.gibson.vector = { name: name, seq: seq, annotations: anns, _sourceId: seqType + '_' + seqId };
        toast('Gibson vector set to "' + name + '" (' + seq.length + ' bp)');
      } else if (target === 'gg-vector') {
        _cl.ad.goldengate.vector = { name: name, seq: seq, annotations: anns };
        toast('Vector set to "' + name + '" (' + seq.length + ' bp)');
      } else if (target.indexOf('gg-bin-') === 0) {
        var binIdx = parseInt(target.replace('gg-bin-', ''), 10);
        if (_cl.ad.goldengate.bins[binIdx]) {
          _cl.ad.goldengate.bins[binIdx].fragments.push({ name: name, seq: seq, annotations: anns });
          toast('Added "' + name + '" to ' + _cl.ad.goldengate.bins[binIdx].name);
        }
      } else if (target.indexOf('gb-bin-') === 0) {
        var binIdx = parseInt(target.replace('gb-bin-', ''), 10);
        if (_cl.ad.gibson.bins[binIdx]) {
          _cl.ad.gibson.bins[binIdx].fragments.push({ name: name, seq: seq, annotations: anns });
          toast('Added "' + name + '" to ' + _cl.ad.gibson.bins[binIdx].name);
        }
      } else if (target === 'dl-vector') {
        _cl.ad.digestligate.vectorSeq = seq;
        _cl.ad.digestligate.vectorName = name;
        toast('Vector set to "' + name + '" (' + seq.length + ' bp)');
      } else if (target === 'dl-insert') {
        _cl.ad.digestligate.insertSeq = seq;
        _cl.ad.digestligate.insertName = name;
        toast('Insert set to "' + name + '" (' + seq.length + ' bp)');
      } else if (target === 'runGibson') {
        _cl.ad.runGibson.fragments.push({ name: name, seq: seq, annotations: anns });
        toast('Added "' + name + '" (' + seq.length + ' bp)');
      } else if (target === 'runGG') {
        _cl.ad.runGG.fragments.push({ name: name, seq: seq, annotations: anns });
        toast('Added "' + name + '" (' + seq.length + ' bp)');
      } else if (target === 'runGG-vector') {
        _cl.ad.runGG.vector = { name: name, seq: seq, annotations: anns };
        toast('Vector set to "' + name + '" (' + seq.length + ' bp)');
      }
      _clRender();
    })
    .catch(function(err) {
      _cl.ad._libLoading = false;
      toast('Failed to load sequence: ' + (err.message || err), true);
      _clRender();
    });
}

function _adDLClear(which) {
  if (which === 'vector') {
    _cl.ad.digestligate.vectorSeq = '';
    _cl.ad.digestligate.vectorName = '';
  } else {
    _cl.ad.digestligate.insertSeq = '';
    _cl.ad.digestligate.insertName = '';
  }
  _cl.ad.digestligate.result = null;
  _clRender();
}

// ── Fragment management
function _adAddFromLoaded(modeKey) {
  if (!_cl.parsed) { toast('Load a sequence first', true); return; }
  var sel = _cl.lastSelection || { start: 0, end: 0 };
  var seq = _cl.parsed.seq;
  var name = _cl.parsed.name || 'fragment';
  var allAnns = _cl.parsed.annotations || [];
  var anns = [];
  var selLen = _clSelLen(sel.start, sel.end);
  if (selLen > 0 && selLen < seq.length) {
    seq = _clGetSelSeq(sel.start, sel.end);
    name = name + ' (' + sel.start + (sel.crossesOrigin ? '\u2192ori\u2192' : '-') + sel.end + ')';
    // Keep annotations that overlap selection, clip to selection bounds
    var s = sel.start, e = sel.end;
    var seqL = _cl.parsed.seq.length;
    allAnns.forEach(function(a) {
      if (sel.crossesOrigin) {
        // Cross-origin selection: s→end + 0→e
        // Annotation overlaps if it's in [s, seqL) or [0, e)
        var inRight = (a.end > s && a.start < seqL);  // overlaps [s, seqL)
        var inLeft = (a.start < e && a.end > 0);       // overlaps [0, e)
        if (inRight) {
          var cs = Math.max(a.start, s);
          var ce = Math.min(a.end, seqL);
          anns.push({ name: a.name, start: cs - s, end: ce - s, direction: a.direction, color: a.color, type: a.type });
        }
        if (inLeft) {
          var cs2 = Math.max(a.start, 0);
          var ce2 = Math.min(a.end, e);
          var offset = seqL - s;  // right portion length
          anns.push({ name: a.name, start: offset + cs2, end: offset + ce2, direction: a.direction, color: a.color, type: a.type });
        }
      } else {
        // Normal selection: any overlap with [s, e)
        if (a.end > s && a.start < e) {
          var cs = Math.max(a.start, s);
          var ce = Math.min(a.end, e);
          if (ce > cs) {
            anns.push({ name: a.name, start: cs - s, end: ce - s, direction: a.direction, color: a.color, type: a.type });
          }
        }
      }
    });
  } else {
    anns = allAnns.map(function(a) { return { name: a.name, start: a.start, end: a.end, direction: a.direction, color: a.color, type: a.type }; });
  }
  var frags = _adGetFrags(modeKey);
  frags.push({ name: name, seq: seq, annotations: anns });
  toast('Added "' + name + '" (' + seq.length + ' bp, ' + anns.length + ' features)');
  _clRender();
}

function _adAddPaste(modeKey) {
  var raw = prompt('Paste DNA sequence:');
  if (!raw) return;
  var seq = _clCleanSeq(raw);
  if (seq.length < 10) { toast('Sequence too short (min 10bp)', true); return; }
  var name = prompt('Fragment name:', 'Fragment ' + (_adGetFrags(modeKey).length + 1));
  if (!name) name = 'Fragment ' + (_adGetFrags(modeKey).length + 1);
  _adGetFrags(modeKey).push({ name: name, seq: seq });
  toast('Added "' + name + '" (' + seq.length + ' bp)');
  _clRender();
}

function _adGetFrags(modeKey) {
  if (modeKey === 'gibson') return _cl.ad.gibson.fragments;
  if (modeKey === 'runGibson') return _cl.ad.runGibson.fragments;
  if (modeKey === 'runGG') return _cl.ad.runGG.fragments;
  return [];
}

function _adFragMove(modeKey, idx, dir) {
  var frags = _adGetFrags(modeKey);
  var newIdx = idx + dir;
  if (newIdx < 0 || newIdx >= frags.length) return;
  var tmp = frags[idx];
  frags[idx] = frags[newIdx];
  frags[newIdx] = tmp;
  _clRender();
}

function _adFragToggleGblock(modeKey, idx) {
  var frags = _adGetFrags(modeKey);
  if (frags[idx]) {
    frags[idx].gblock = frags[idx].gblock === false ? true : false;  // default is true (gblock=undefined means true)
    _clRender();
  }
}

function _adFragToggleNoOverlap(modeKey, idx) {
  var frags = _adGetFrags(modeKey);
  if (frags[idx]) {
    frags[idx].no_overlap = !frags[idx].no_overlap;
    _clRender();
  }
}

function _adFragPromoteToVec(modeKey, idx) {
  if (modeKey !== 'gibson') return;
  var g = _cl.ad.gibson;
  var frags = g.fragments;
  if (!frags[idx]) return;
  var f = frags[idx];
  if (g.vector) {
    frags.push({ name: g.vector.name, seq: g.vector.seq, annotations: g.vector.annotations || [] });
  }
  g.vector = { name: f.name, seq: f.seq, annotations: f.annotations || [], no_overlap: f.no_overlap || false, _sourceId: 'frag' };
  frags.splice(idx, 1);
  _clRender();
  toast(f.name + ' set as vector');
}

// ── CDS / Tag Readthrough helpers ──
function _adGetSingleFrag(modeKey, fragIdx, binIdx) {
  if (modeKey === 'gibson') return (_cl.ad.gibson.fragments || [])[fragIdx] || null;
  if (modeKey === 'gg-bin' && binIdx >= 0) {
    var bin = (_cl.ad.goldengate.bins || [])[binIdx];
    return bin ? (bin.fragments || [])[fragIdx] || null : null;
  }
  return null;
}

var _STOP_CODONS = { 'TAA': 1, 'TAG': 1, 'TGA': 1 };

function _clRenderCDSControls(f, modeKey, fragIdx, binIdx) {
  // Only show for fragments with annotations that include CDS or gene
  var anns = f.annotations || [];
  var cdsAnns = anns.filter(function(a) { return a.type === 'CDS' || a.type === 'gene'; });
  if (cdsAnns.length === 0) return '';

  var h = '';
  var mk = esc(modeKey);
  var selCDS = f.cds_feature || '';
  var bi = binIdx >= 0 ? binIdx : -1;

  // CDS selector button
  if (!selCDS) {
    h += '<button onclick="_adFragSelectCDS(\x27' + mk + '\x27,' + fragIdx + ',' + bi + ')" style="padding:.1rem .35rem;font-size:.6rem;border:1px solid #1abc9c;border-radius:3px;background:#fff;color:#1abc9c;cursor:pointer;" title="Select CDS for tag readthrough">\ud83e\uddec CDS</button>';
  } else {
    h += '<button onclick="_adFragSelectCDS(\x27' + mk + '\x27,' + fragIdx + ',' + bi + ')" style="padding:.1rem .35rem;font-size:.6rem;border:1px solid #1abc9c;border-radius:3px;background:#e8f8f5;color:#1abc9c;cursor:pointer;font-weight:600;" title="Change CDS selection">\ud83e\uddec ' + esc(selCDS.length > 12 ? selCDS.substring(0, 12) + '\u2026' : selCDS) + '</button>';
    // Detect stop codon at fragment 3' end
    var seq = (f.seq || '').toUpperCase();
    var last3 = seq.substring(seq.length - 3);
    var first3 = seq.substring(0, 3);
    var hasStop = !!_STOP_CODONS[last3];
    var hasStart = first3 === 'ATG';
    // Remove stop checkbox
    if (hasStop) {
      var rsChecked = !!f.remove_stop;
      h += '<label style="display:inline-flex;align-items:center;gap:2px;font-size:.6rem;color:' + (rsChecked ? '#c0392b' : '#8a7f72') + ';cursor:pointer;white-space:nowrap;" title="Remove 3ʹ stop codon (' + last3 + ') so translation reads into C-terminal tag">';
      h += '<input type="checkbox" ' + (rsChecked ? 'checked' : '') + ' onchange="_adFragToggleRemoveStop(\x27' + mk + '\x27,' + fragIdx + ',' + bi + ')" style="margin:0;width:12px;height:12px;">';
      h += '\u2013stop</label>';
    }
    // Remove start checkbox
    if (hasStart) {
      var rmChecked = !!f.remove_start;
      h += '<label style="display:inline-flex;align-items:center;gap:2px;font-size:.6rem;color:' + (rmChecked ? '#c0392b' : '#8a7f72') + ';cursor:pointer;white-space:nowrap;" title="Remove 5ʹ start codon (ATG) for N-terminal tag fusion">';
      h += '<input type="checkbox" ' + (rmChecked ? 'checked' : '') + ' onchange="_adFragToggleRemoveStart(\x27' + mk + '\x27,' + fragIdx + ',' + bi + ')" style="margin:0;width:12px;height:12px;">';
      h += '\u2013ATG</label>';
    }
    // Clear CDS button
    h += '<button onclick="_adFragClearCDS(\x27' + mk + '\x27,' + fragIdx + ',' + bi + ')" style="padding:0 .2rem;font-size:.56rem;color:#8a7f72;border:none;background:none;cursor:pointer;" title="Clear CDS selection">\u2715</button>';
  }
  return h;
}

function _adFragSelectCDS(modeKey, fragIdx, binIdx) {
  var f = _adGetSingleFrag(modeKey, fragIdx, binIdx);
  if (!f) return;
  var anns = f.annotations || [];
  var cdsAnns = anns.filter(function(a) { return a.type === 'CDS' || a.type === 'gene'; });
  if (cdsAnns.length === 0) { toast('No CDS/gene features on this fragment', true); return; }
  if (cdsAnns.length === 1) {
    f.cds_feature = cdsAnns[0].name;
    toast('Selected CDS: ' + cdsAnns[0].name);
  } else {
    var names = cdsAnns.map(function(a, i) { return (i + 1) + '. ' + a.name; }).join('\n');
    var pick = prompt('Select CDS feature (enter number):\n' + names, '1');
    if (!pick) return;
    var idx = parseInt(pick, 10) - 1;
    if (idx >= 0 && idx < cdsAnns.length) {
      f.cds_feature = cdsAnns[idx].name;
      toast('Selected CDS: ' + cdsAnns[idx].name);
    }
  }
  _clRender();
}

function _adFragToggleRemoveStop(modeKey, fragIdx, binIdx) {
  var f = _adGetSingleFrag(modeKey, fragIdx, binIdx);
  if (f) { f.remove_stop = !f.remove_stop; _clRender(); }
}

function _adFragToggleRemoveStart(modeKey, fragIdx, binIdx) {
  var f = _adGetSingleFrag(modeKey, fragIdx, binIdx);
  if (f) { f.remove_start = !f.remove_start; _clRender(); }
}

function _adFragClearCDS(modeKey, fragIdx, binIdx) {
  var f = _adGetSingleFrag(modeKey, fragIdx, binIdx);
  if (f) { f.cds_feature = null; f.remove_stop = false; f.remove_start = false; _clRender(); }
}

function _adFragRemove(modeKey, idx) {
  var frags = _adGetFrags(modeKey);
  frags.splice(idx, 1);
  _clRender();
}

// ── Gibson
function _adGibsonSet(field, val) {
  if (field === 'overlapLen') _cl.ad.gibson.overlapLen = parseInt(val, 10) || 25;
  else if (field === 'tmTarget') _cl.ad.gibson.tmTarget = parseInt(val, 10) || 62;
}

function _adGibsonUseAsVec() {
  if (!_cl.parsed) { toast('Load a sequence first', true); return; }
  _cl.ad.gibson.vector = {
    name: _cl.parsed.name || 'vector',
    seq: _cl.parsed.seq,
    _sourceId: _cl.selected.type + '_' + _cl.selected.id,
  };
  toast('Vector set to "' + (_cl.parsed.name || 'loaded sequence') + '"');
  _clRender();
}

function _adGibsonClearVec() {
  _cl.ad.gibson.vector = null;
  _cl.ad.gibson.result = null;
  _clRender();
}

function _adGibsonDemoteVec() {
  var g = _cl.ad.gibson;
  if (!g.vector) return;
  g.fragments.unshift({ name: g.vector.name, seq: g.vector.seq, annotations: g.vector.annotations || [], no_overlap: g.vector.no_overlap || false });
  g.vector = null;
  _clRender();
  toast('Vector moved to fragments');
}

function _adGibsonAddLoaded() {
  if (!_cl.parsed) { toast('Load a sequence first', true); return; }
  var sel = _cl.lastSelection || { start: 0, end: 0 };
  var seq = _cl.parsed.seq;
  var name = _cl.parsed.name || 'fragment';
  var allAnns = _cl.parsed.annotations || [];
  var anns = [];
  var selLen = _clSelLen(sel.start, sel.end);
  if (selLen > 0 && selLen < seq.length) {
    seq = _clGetSelSeq(sel.start, sel.end);
    name = name + ' (' + sel.start + (sel.crossesOrigin ? '\u2192ori\u2192' : '-') + sel.end + ')';
    var s = sel.start, e = sel.end, seqL = _cl.parsed.seq.length;
    allAnns.forEach(function(a) {
      if (sel.crossesOrigin) {
        if (a.end > s && a.start < seqL) {
          var cs = Math.max(a.start, s), ce = Math.min(a.end, seqL);
          anns.push({ name: a.name, start: cs - s, end: ce - s, direction: a.direction, color: a.color, type: a.type });
        }
        if (a.start < e && a.end > 0) {
          var cs2 = Math.max(a.start, 0), ce2 = Math.min(a.end, e), off = seqL - s;
          anns.push({ name: a.name, start: off + cs2, end: off + ce2, direction: a.direction, color: a.color, type: a.type });
        }
      } else {
        if (a.end > s && a.start < e) {
          var cs = Math.max(a.start, s), ce = Math.min(a.end, e);
          if (ce > cs) anns.push({ name: a.name, start: cs - s, end: ce - s, direction: a.direction, color: a.color, type: a.type });
        }
      }
    });
  } else {
    anns = allAnns.map(function(a) { return { name: a.name, start: a.start, end: a.end, direction: a.direction, color: a.color, type: a.type }; });
  }
  _cl.ad.gibson.fragments.push({ name: name, seq: seq, annotations: anns });
  toast('Added "' + name + '" (' + seq.length + ' bp, ' + anns.length + ' features)');
  _clRender();
}


function _adGibsonDesignCombo() {
  var g = _cl.ad.gibson;
  // Merge regular fragments as single-option bins
  var allBins = [];
  g.fragments.forEach(function(f) {
    allBins.push({ name: f.name, fragments: [f] });
  });
  g.bins.forEach(function(b) { allBins.push(b); });

  if (allBins.length < 1) { toast('Add at least 1 bin or fragment', true); return; }
  for (var i = 0; i < allBins.length; i++) {
    if (allBins[i].fragments.length === 0) { toast('Bin "' + allBins[i].name + '" has no options', true); return; }
  }
  g.designing = true; g.comboResult = null; g.orderSheet = null; _clRender();

  var binsData = allBins.map(function(b) {
    return { name: b.name, fragments: b.fragments.map(function(f) { return { name: f.name, seq: f.seq, annotations: f.annotations || [], no_overlap: f.no_overlap || false }; }) };
  });
  var gbIdx = [];
  var offset = g.vector ? 1 : 0;
  allBins.forEach(function(b, bi) {
    b.fragments.forEach(function(f) { if (f.gblock) gbIdx.push(offset + bi); });
  });

  var body = {
    bins: binsData, circular: true,
    overlap_length: g.overlapLen, tm_target: g.tmTarget,
    criteria: _pdCriteriaPayload(),
    gblock_indices: gbIdx.length > 0 ? gbIdx : null,
  };
  if (g.vector) { body.vector = { name: g.vector.name, seq: g.vector.seq, annotations: g.vector.annotations || [], no_overlap: g.vector.no_overlap || false }; }

  api('POST', '/api/cloning/design-gibson-combinatorial', body)
    .then(function(data) {
      g.designing = false;
      g.comboResult = data;
      // Build order sheet from parts list
      g.orderSheet = data.parts_list.map(function(p, i) {
        return { name: p.name, seq: p.seq, type: p.type, selected: true, editing: false };
      });
      _clRender();
    })
    .catch(function(err) {
      g.designing = false; toast('Combinatorial design failed: ' + (err.message || err), true); _clRender();
    });
}

function _clRenderGibsonComboResult() {
  var g = _cl.ad.gibson;
  var cr = g.comboResult;
  var os = g.orderSheet;
  if (!cr) return '';
  var h = '<div style="margin-top:.8rem;">';

  // Combinations summary
  h += '<div style="border:1px solid #d5cec0;border-radius:5px;overflow:hidden;margin-bottom:.6rem;">';
  h += '<div onclick="this.nextElementSibling.style.display=this.nextElementSibling.style.display===\'none\'?\'block\':\'none\'" style="padding:.4rem .7rem;background:#f5eef8;cursor:pointer;display:flex;align-items:center;justify-content:space-between;">';
  h += '<span style="font-size:.72rem;font-weight:600;color:#8E44AD;">\ud83e\udde9 ' + cr.num_combinations + ' Combinations</span>';
  h += '<span style="font-size:.66rem;color:#8a7f72;">\u25bc</span></div>';
  h += '<div style="display:none;padding:.4rem .7rem;">';
  h += '<table style="width:100%;border-collapse:collapse;font-size:.72rem;">';
  h += '<thead><tr style="border-bottom:2px solid #d5cec0;"><th style="text-align:left;padding:.2rem .3rem;color:#8a7f72;">#</th><th style="text-align:left;padding:.2rem .3rem;color:#8a7f72;">Fragments</th><th style="text-align:center;padding:.2rem .3rem;color:#8a7f72;">Product</th><th style="text-align:center;padding:.2rem .3rem;color:#8a7f72;">Status</th><th style="width:50px;"></th></tr></thead><tbody>';
  cr.combinations.forEach(function(c) {
    var ok = !c.error;
    h += '<tr style="border-bottom:1px solid #f0ebe3;">';
    h += '<td style="padding:.2rem .3rem;">' + (c.combo_index + 1) + '</td>';
    h += '<td style="padding:.2rem .3rem;">' + esc(c.combo_label) + '</td>';
    h += '<td style="text-align:center;padding:.2rem .3rem;">' + (ok ? c.product_length + ' bp' : '-') + '</td>';
    h += '<td style="text-align:center;padding:.2rem .3rem;color:' + (ok ? '#5b7a5e' : '#c0392b') + ';">' + (ok ? '\u2705' : '\u274c ' + esc(c.error || '').substring(0, 40)) + '</td>';
    if (ok) {
      h += '<td style="padding:.2rem .3rem;"><button onclick="_adComboPreview(' + c.combo_index + ')" style="padding:.15rem .4rem;font-size:.62rem;background:#8E44AD;color:#fff;border:none;border-radius:2px;cursor:pointer;">\ud83d\udd04 View</button></td>';
    } else {
      h += '<td></td>';
    }
    h += '</tr>';
  });
  h += '</tbody></table></div></div>';

  // Order sheet
  if (os && os.length > 0) {
    h += _clRenderOrderSheet(os);
  }

  h += '</div>';
  return h;
}

function _clRenderOrderSheet(os) {
  var g = _cl.ad.gibson;
  var h = '';
  h += '<div style="border:1px solid #5b7a5e;border-radius:5px;overflow:hidden;margin-top:.6rem;">';
  h += '<div style="padding:.5rem .7rem;background:#eef4ee;border-bottom:1px solid #5b7a5e;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:.4rem;">';
  h += '<span style="font-size:.76rem;font-weight:600;color:#5b7a5e;">\ud83d\udccb Order Sheet \u2014 ' + os.length + ' unique parts</span>';
  h += '<div style="display:flex;gap:.3rem;align-items:center;">';
  h += '<label style="font-size:.68rem;color:#8a7f72;">Start #:</label>';
  h += '<input id="cl-gb-start-num" type="number" min="1" value="' + (g._startNum || 1) + '" oninput="_cl.ad.gibson._startNum=parseInt(this.value)||1" style="width:55px;padding:.2rem .3rem;border:1px solid #d5cec0;border-radius:3px;font-size:.72rem;text-align:center;" />';
  h += '<button onclick="_adGibsonAutoName()" style="padding:.2rem .5rem;font-size:.68rem;color:#5b7a5e;border:1px solid #5b7a5e;border-radius:3px;background:#fff;cursor:pointer;">Auto-Name</button>';
  h += '<button onclick="_adGibsonCopyTSV()" style="padding:.2rem .5rem;font-size:.68rem;color:#4682B4;border:1px solid #4682B4;border-radius:3px;background:#fff;cursor:pointer;">\ud83d\udccb TSV</button>';
  h += '<button onclick="_adGibsonBulkSave()" style="padding:.2rem .5rem;font-size:.68rem;font-weight:600;color:#fff;background:#5b7a5e;border:none;border-radius:3px;cursor:pointer;">\ud83d\udcbe Save Selected</button>';
  h += '</div></div>';
  h += '<table style="width:100%;border-collapse:collapse;font-size:.72rem;">';
  h += '<thead><tr style="border-bottom:2px solid #d5cec0;background:#faf8f4;">';
  h += '<th style="width:20px;padding:.3rem;"></th>';
  h += '<th style="text-align:left;padding:.3rem .4rem;color:#8a7f72;">Name</th>';
  h += '<th style="text-align:left;padding:.3rem .4rem;color:#8a7f72;">Save As</th>';
  h += '<th style="text-align:center;padding:.3rem .4rem;color:#8a7f72;">Length</th>';
  h += '<th style="text-align:left;padding:.3rem .4rem;color:#8a7f72;">Sequence</th>';
  h += '<th style="width:70px;"></th>';
  h += '</tr></thead><tbody>';
  os.forEach(function(item, ii) {
    h += '<tr style="border-bottom:1px solid #f0ebe3;">';
    h += '<td style="padding:.3rem;text-align:center;"><input type="checkbox" ' + (item.selected ? 'checked' : '') + ' onchange="_cl.ad.gibson.orderSheet[' + ii + '].selected=this.checked;" /></td>';
    h += '<td style="padding:.3rem .4rem;"><input id="cl-os-name-' + ii + '" type="text" value="' + esc(item.name) + '" oninput="_cl.ad.gibson.orderSheet[' + ii + '].name=this.value" style="width:100%;border:1px solid #e8e2d8;border-radius:3px;padding:.2rem .3rem;font-size:.72rem;color:#4a4139;font-weight:500;" /></td>';
    // Type selector dropdown
    h += '<td style="padding:.3rem .4rem;">';
    h += '<select onchange="_cl.ad.gibson.orderSheet[' + ii + '].type=this.value" style="padding:.15rem .3rem;border:1px solid #d5cec0;border-radius:3px;font-size:.68rem;color:#4a4139;background:#faf8f4;">';
    var typeOpts = [
      { val: 'primer', label: 'Primer' },
      { val: 'gblock', label: 'gBlock' },
      { val: 'part', label: 'Part' },
      { val: 'kitpart', label: 'Kit Part' },
      { val: 'plasmid', label: 'Plasmid' },
    ];
    typeOpts.forEach(function(opt) {
      h += '<option value="' + opt.val + '"' + (item.type === opt.val ? ' selected' : '') + '>' + opt.label + '</option>';
    });
    h += '</select></td>';
    h += '<td style="text-align:center;padding:.3rem .4rem;">' + item.seq.length + '</td>';
    h += '<td style="padding:.3rem .4rem;font-family:monospace;font-size:.66rem;color:#8a7f72;max-width:200px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="' + esc(item.seq) + '">' + esc(item.seq.substring(0, 30)) + (item.seq.length > 30 ? '\u2026' : '') + '</td>';
    h += '<td style="padding:.3rem;display:flex;gap:.2rem;">';
    h += '<button onclick="navigator.clipboard.writeText(\x27' + esc(item.seq) + '\x27).then(function(){toast(\x27Copied\x27)})" style="padding:.1rem .3rem;font-size:.62rem;color:#5b7a5e;border:1px solid #d5cec0;border-radius:2px;background:#fff;cursor:pointer;" title="Copy sequence">\ud83d\udccb</button>';
    h += '<button onclick="_adSaveOneOrderItem(' + ii + ')" style="padding:.1rem .3rem;font-size:.62rem;color:#fff;background:#5b7a5e;border:none;border-radius:2px;cursor:pointer;" title="Save this item">\ud83d\udcbe</button>';
    h += '</td>';
    h += '</tr>';
  });
  h += '</tbody></table></div>';
  return h;
}

function _adComboPreview(comboIdx) {
  var g = _cl.ad.gibson;
  var cr = g.comboResult;
  if (!cr || !cr.combinations[comboIdx]) return;
  var combo = cr.combinations[comboIdx];

  // Rebuild the fragment list for this specific combination
  var allBins = [];
  g.fragments.forEach(function(f) { allBins.push([f]); });
  g.bins.forEach(function(b) { allBins.push(b.fragments); });

  var frags = [];
  if (g.vector) frags.push({ name: g.vector.name, seq: g.vector.seq, annotations: g.vector.annotations || [] });
  combo.fragments.forEach(function(fname, fi) {
    // Find the fragment by name in the corresponding bin
    var binFrags = allBins[fi] || [];
    var found = binFrags.find(function(f) { return f.name === fname; });
    if (found) frags.push({ name: found.name, seq: found.seq, annotations: found.annotations || [] });
  });

  toast('Generating product for: ' + combo.combo_label + '\u2026');
  api('POST', '/api/cloning/design-gibson', {
    fragments: frags, circular: true,
    overlap_length: g.overlapLen, tm_target: g.tmTarget,
    criteria: _pdCriteriaPayload(),
  }).then(function(data) {
    if (!data.product_seq) { toast('No product generated', true); return; }
    var product = {
      name: combo.combo_label,
      seq: data.product_seq,
      sequence: data.product_seq,
      length: data.product_seq.length,
      annotations: data.product_annotations || [],
      topology: 'circular',
    };
    _cl.pd._productPreview = product;
    _cl.pd._productBaseBody = { mode: 'gibson', product_seq: data.product_seq, product_annotations: data.product_annotations || [] };
    _cl.parsed = product;
    _cl.pd._viewingProduct = true;
    history.pushState({ cl: 'product' }, '', '#product');
    _seqVizForceRefresh();
    _clRender();
    toast('Product: ' + combo.combo_label + ' (' + data.product_length + ' bp)');
  }).catch(function(err) { toast('Preview failed: ' + (err.message || err), true); });
}

function _adGibsonAutoName() {
  var g = _cl.ad.gibson;
  var os = g.orderSheet;
  if (!os) return;
  var startNum = parseInt(document.getElementById('cl-gb-start-num').value) || (g._startNum || 1);
  g._startNum = startNum;
  // Get prefix from DNA Manager settings (loaded in config)
  var primerPrefix = (_cl.config && _cl.config.primer_prefix) || 'MR';
  var gblockPrefix = (_cl.config && _cl.config.gblock_prefix) || 'g' + primerPrefix;
  var num = startNum;
  os.forEach(function(item) {
    if (!item.selected) return;
    var prefix = item.type === 'gblock' ? gblockPrefix : primerPrefix;
    item.name = prefix + num;
    num++;
  });
  _clRender();
}

function _adGibsonCopyTSV() {
  var os = _cl.ad.gibson.orderSheet;
  if (!os) return;
  var tsv = 'Name\tType\tLength\tSequence\n';
  os.forEach(function(item) {
    if (!item.selected) return;
    // Read latest name from DOM
    var el = document.getElementById('cl-os-name-' + os.indexOf(item));
    if (el) item.name = el.value;
    tsv += item.name + '\t' + item.type + '\t' + item.seq.length + '\t' + item.seq + '\n';
  });
  navigator.clipboard.writeText(tsv).then(function() { toast('Order sheet copied as TSV'); });
}

function _adGibsonBulkSave() {
  var os = _cl.ad.gibson.orderSheet;
  if (!os) return;
  // Read latest names from DOM
  os.forEach(function(item, ii) {
    var el = document.getElementById('cl-os-name-' + ii);
    if (el) item.name = el.value;
  });
  var items = os.filter(function(i) { return i.selected; }).map(function(i) {
    return { name: i.name, seq: i.seq, type: i.type, topology: 'linear' };
  });
  if (items.length === 0) { toast('No items selected', true); return; }
  toast('Saving ' + items.length + ' items\u2026');
  api('POST', '/api/cloning/bulk-save', { items: items, overwrite: true })
    .then(function(data) {
      toast('Saved ' + data.count + ' items to DNA Manager');
      _clLoadSequences();
    })
    .catch(function(err) { toast('Bulk save failed: ' + (err.message || err), true); });
}

function _adSaveOneOrderItem(idx) {
  var os = _cl.ad.gibson.orderSheet;
  if (!os || !os[idx]) return;
  var item = os[idx];
  // Read latest name from DOM
  var el = document.getElementById('cl-os-name-' + idx);
  if (el) item.name = el.value;
  var typeLabels = { primer: 'primer', gblock: 'gBlock', part: 'part', kitpart: 'kit part', plasmid: 'plasmid' };
  var label = typeLabels[item.type] || item.type;
  toast('Saving ' + item.name + ' as ' + label + '\u2026');
  api('POST', '/api/cloning/bulk-save', {
    items: [{ name: item.name, seq: item.seq, type: item.type, topology: 'linear' }],
    overwrite: true,
  }).then(function(data) {
    toast('Saved ' + item.name + ' as ' + label);
    _clLoadSequences();
  }).catch(function(err) { toast('Save failed: ' + (err.message || err), true); });
}
window._adSaveOneOrderItem = _adSaveOneOrderItem;

function _adGibsonBinAddLoaded(bi) {
  if (!_cl.parsed) { toast('Load a sequence first', true); return; }
  var sel = _cl.lastSelection || { start: 0, end: 0 };
  var seq = _cl.parsed.seq;
  var name = _cl.parsed.name || 'fragment';
  var allAnns = _cl.parsed.annotations || [];
  var anns = [];
  var selLen = _clSelLen(sel.start, sel.end);
  if (selLen > 0 && selLen < seq.length) {
    seq = _clGetSelSeq(sel.start, sel.end);
    name += ' (' + sel.start + '-' + sel.end + ')';
    var s = sel.start, e = sel.end;
    allAnns.forEach(function(a) { if (a.end > s && a.start < e) { var cs=Math.max(a.start,s),ce=Math.min(a.end,e); if(ce>cs) anns.push({name:a.name,start:cs-s,end:ce-s,direction:a.direction,color:a.color,type:a.type}); }});
  } else {
    anns = allAnns.map(function(a){return {name:a.name,start:a.start,end:a.end,direction:a.direction,color:a.color,type:a.type};});
  }
  _cl.ad.gibson.bins[bi].fragments.push({ name: name, seq: seq, annotations: anns });
  toast('Added to ' + _cl.ad.gibson.bins[bi].name);
  _clRender();
}

function _adGibsonDesign() {
  var g = _cl.ad.gibson;
  // Build fragment list: vector first (if set), then inserts
  var allFrags = [];
  if (g.vector) {
    allFrags.push({ name: g.vector.name, seq: g.vector.seq, annotations: g.vector.annotations || [], no_overlap: g.vector.no_overlap || false });
  }
  g.fragments.forEach(function(f) { allFrags.push({ name: f.name, seq: f.seq, annotations: f.annotations || [], no_overlap: f.no_overlap || false, remove_stop: f.remove_stop || false, remove_start: f.remove_start || false }); });

  // Combinatorial mode
  if (g.useBins && g.bins.length > 0) {
    return _adGibsonDesignCombo();
  }

  if (allFrags.length < 2) { toast('Need at least a vector + 1 insert, or 2+ fragments', true); return; }
  g.designing = true; g.result = null; g.comboResult = null; g.orderSheet = null; _clRender();
  api('POST', '/api/cloning/design-gibson', {
    fragments: allFrags, circular: true,
    overlap_length: g.overlapLen, tm_target: g.tmTarget,
    criteria: _pdCriteriaPayload(),
    gblock_indices: (function() {
      var idxs = [];
      g.fragments.forEach(function(f, i) {
        if (f.gblock) idxs.push(g.vector ? i + 1 : i);
      });
      return idxs.length > 0 ? idxs : null;
    })(),
  }).then(function(data) {
    g.designing = false; g.result = data; _clRender();
  }).catch(function(err) {
    g.designing = false; toast('Gibson design failed: ' + (err.message || err), true); _clRender();
  });
}

// ── Golden Gate (bin-based)
function _adGGSet(field, val) {
  _cl.ad.goldengate[field] = val;
  if (field === 'enzyme') _clRender();
}

function _adGGAddBin() {
  var idx = _cl.ad.goldengate.bins.length;
  var defaults = ['Promoter', 'RBS', 'CDS', 'Terminator', 'Bin ' + (idx + 1)];
  _cl.ad.goldengate.bins.push({ name: defaults[idx] || 'Bin ' + (idx + 1), fragments: [] });
  _clRender();
}

function _adGGBinRename(bi, val) {
  if (_cl.ad.goldengate.bins[bi]) _cl.ad.goldengate.bins[bi].name = val;
}

function _adGGBinMove(bi, dir) {
  var bins = _cl.ad.goldengate.bins;
  var ni = bi + dir;
  if (ni < 0 || ni >= bins.length) return;
  var tmp = bins[bi]; bins[bi] = bins[ni]; bins[ni] = tmp;
  _clRender();
}

function _adGGBinRemove(bi) {
  _cl.ad.goldengate.bins.splice(bi, 1);
  _cl.ad._libPicker = null;
  _clRender();
}

function _adGGFragFromLoaded(bi) {
  if (!_cl.parsed) { toast('Load a sequence first', true); return; }
  var sel = _cl.lastSelection || { start: 0, end: 0 };
  var seq = _cl.parsed.seq;
  var name = _cl.parsed.name || 'part';
  var allAnns = _cl.parsed.annotations || [];
  var anns = [];
  var selLen = _clSelLen(sel.start, sel.end);
  if (selLen > 0 && selLen < seq.length) {
    seq = _clGetSelSeq(sel.start, sel.end);
    name = name + ' (' + sel.start + (sel.crossesOrigin ? '\u2192ori\u2192' : '-') + sel.end + ')';
    var s = sel.start, e = sel.end;
    allAnns.forEach(function(a) { if (a.end > s && a.start < e) { var cs=Math.max(a.start,s),ce=Math.min(a.end,e); if(ce>cs) anns.push({name:a.name,start:cs-s,end:ce-s,direction:a.direction,color:a.color,type:a.type}); }});
  } else {
    anns = allAnns.map(function(a){return {name:a.name,start:a.start,end:a.end,direction:a.direction,color:a.color,type:a.type};});
  }
  if (_cl.ad.goldengate.bins[bi]) {
    _cl.ad.goldengate.bins[bi].fragments.push({ name: name, seq: seq, annotations: anns });
    toast('Added "' + name + '" to ' + _cl.ad.goldengate.bins[bi].name);
  }
  _clRender();
}

function _adGGFragPaste(bi) {
  var raw = prompt('Paste DNA sequence:');
  if (!raw) return;
  var seq = _clCleanSeq(raw);
  if (seq.length < 10) { toast('Sequence too short', true); return; }
  var name = prompt('Part name:', 'Part ' + (_cl.ad.goldengate.bins[bi].fragments.length + 1));
  if (!name) name = 'Part';
  if (_cl.ad.goldengate.bins[bi]) {
    _cl.ad.goldengate.bins[bi].fragments.push({ name: name, seq: seq });
    toast('Added "' + name + '" to ' + _cl.ad.goldengate.bins[bi].name);
  }
  _clRender();
}

function _adGGFragRemove(bi, fi) {
  if (_cl.ad.goldengate.bins[bi]) {
    _cl.ad.goldengate.bins[bi].fragments.splice(fi, 1);
    _clRender();
  }
}

function _adGGLoadVec() {
  if (!_cl.parsed) { toast('Load a sequence first', true); return; }
  _cl.ad.goldengate.vector = { name: _cl.parsed.name || 'vector', seq: _cl.parsed.seq };
  toast('Vector set to "' + (_cl.parsed.name || 'loaded') + '"');
  _clRender();
}

function _adGGClearVec() {
  _cl.ad.goldengate.vector = null;
  _clRender();
}

function _adGGDesign() {
  var gg = _cl.ad.goldengate;
  if (gg.bins.length < 1) { toast('Add at least 1 bin with parts', true); return; }
  for (var i = 0; i < gg.bins.length; i++) {
    if (gg.bins[i].fragments.length === 0) { toast('Bin "' + gg.bins[i].name + '" has no parts', true); return; }
  }
  gg.designing = true; gg.result = null; _clRender();
  var binsData = gg.bins.map(function(b) {
    return { name: b.name, fragments: b.fragments.map(function(f) { return { name: f.name, seq: f.seq, annotations: f.annotations || [], remove_stop: f.remove_stop || false, remove_start: f.remove_start || false }; }) };
  });
  var body = { bins: binsData, enzyme: gg.enzyme, circular: true, tm_target: 62, criteria: _pdCriteriaPayload() };
  if (gg.vector) { body.vector = { name: gg.vector.name, seq: gg.vector.seq, annotations: gg.vector.annotations || [] }; }
  api('POST', '/api/cloning/design-goldengate', body).then(function(data) {
    gg.designing = false; gg.result = data; _clRender();
  }).catch(function(err) {
    gg.designing = false; toast('Golden Gate design failed: ' + (err.message || err), true); _clRender();
  });
}

// ── Digest-Ligate
function _adDLSet(field, val) {
  _cl.ad.digestligate[field] = val;
}

function _adDLLoadVector() {
  if (!_cl.parsed) { toast('Load a sequence first', true); return; }
  _cl.ad.digestligate.vectorSeq = _cl.parsed.seq;
  _cl.ad.digestligate.vectorName = _cl.parsed.name || 'vector';
  toast('Vector set to "' + (_cl.parsed.name || 'loaded sequence') + '"');
  _clRender();
}

function _adDLDesign() {
  var dl = _cl.ad.digestligate;
  var vecSeq = _clCleanSeq(dl.vectorSeq);
  var insSeq = _clCleanSeq(dl.insertSeq);
  if (!vecSeq) { toast('Provide a vector sequence', true); return; }
  if (!insSeq) { toast('Provide an insert sequence', true); return; }
  if (!dl.enzyme1) { toast('Specify at least one enzyme', true); return; }
  dl.designing = true; dl.result = null; _clRender();
  api('POST', '/api/cloning/design-digest-ligate', {
    vector: { name: dl.vectorName || 'vector', seq: vecSeq },
    insert: { name: dl.insertName || 'insert', seq: insSeq },
    enzyme1: dl.enzyme1.trim(), enzyme2: dl.enzyme2.trim() || null,
    design_primers: true, tm_target: 62,
    criteria: _pdCriteriaPayload(),
  }).then(function(data) {
    dl.designing = false; dl.result = data; _clRender();
  }).catch(function(err) {
    dl.designing = false; toast('Digest-Ligate design failed: ' + (err.message || err), true); _clRender();
  });
}

// ── Toggle primer alternatives
function _clRenderSelBar() {
  var bar = document.getElementById('cl-sel-bar');
  if (!bar) return;
  var ls = _cl.lastSelection || { start: 0, end: 0 };
  var lsLen = _clSelLen(ls.start, ls.end);
  if (lsLen <= 0 || _cl.pd._viewingProduct) { bar.innerHTML = ''; return; }

  var isCirc = _cl.parsed && (_cl.parsed.topology || '').toLowerCase() === 'circular';
  var seqLen = _cl.parsed ? (_cl.parsed.length || _cl.parsed.seq.length) : 0;
  var nbtn = 'padding:.1rem .3rem;font-size:.64rem;border:1px solid #d5cec0;border-radius:2px;background:#fff;color:#4a4139;cursor:pointer;line-height:1;min-width:18px;text-align:center;';

  var h = '<div style="display:flex;align-items:center;gap:.5rem;padding:.3rem .8rem;border-bottom:1px solid #e8e2d8;background:#f8f6f2;font-size:.74rem;flex-wrap:wrap;">';
  h += '<span style="color:#8a7f72;">Selection:</span>';
  // Start with nudge buttons
  h += '<span style="display:inline-flex;align-items:center;gap:2px;">';
  h += '<button onclick="_clNudgeSel(\'start\',-1)" style="' + nbtn + '" title="-1">\u25c0</button>';
  h += '<span style="font-weight:600;color:#4a4139;font-family:monospace;min-width:35px;text-align:center;">' + ls.start + '</span>';
  h += '<button onclick="_clNudgeSel(\'start\',1)" style="' + nbtn + '" title="+1">\u25b6</button>';
  h += '</span>';
  h += '<span style="color:#8a7f72;">\u2013</span>';
  // End with nudge buttons
  h += '<span style="display:inline-flex;align-items:center;gap:2px;">';
  h += '<button onclick="_clNudgeSel(\'end\',-1)" style="' + nbtn + '" title="-1">\u25c0</button>';
  h += '<span style="font-weight:600;color:#4a4139;font-family:monospace;min-width:35px;text-align:center;">' + ls.end + '</span>';
  h += '<button onclick="_clNudgeSel(\'end\',1)" style="' + nbtn + '" title="+1">\u25b6</button>';
  h += '</span>';
  h += '<span style="color:#5b7a5e;font-weight:500;">' + lsLen + ' bp</span>';
  if (isCirc) {
    h += '<button onclick="_clInvertSelection()" style="padding:.2rem .5rem;font-size:.68rem;color:#8E44AD;border:1px solid #8E44AD;border-radius:3px;background:#fff;cursor:pointer;" title="Select complement region">\u21c4 Invert</button>';
  }
  // Translate-and-fold the selected region without leaving Cloning. The
  // launcher resolves the region server-side, so no sequence is passed here.
  h += '<button onclick="_clFoldSelection()" style="padding:.2rem .5rem;font-size:.68rem;color:#2f7fb8;border:1px solid #2f7fb8;border-radius:3px;background:#fff;cursor:pointer;" title="Translate this region and fold it with Boltz">\u2698 Fold</button>';
  h += '<button onclick="_clClearSelection()" style="padding:.2rem .35rem;font-size:.68rem;color:#8a7f72;border:1px solid #d5cec0;border-radius:3px;background:#fff;cursor:pointer;" title="Clear selection">\u2715</button>';
  h += '</div>';
  bar.innerHTML = h;
}

function _clNudgeSel(which, delta) {
  var ls = _cl.lastSelection;
  if (!ls || !_cl.parsed) return;
  var seqLen = _cl.parsed.length || _cl.parsed.seq.length;
  if (which === 'start') {
    ls.start = Math.max(0, Math.min(seqLen, ls.start + delta));
  } else {
    ls.end = Math.max(0, Math.min(seqLen, ls.end + delta));
  }
  // Keep start < end (no cross-origin from nudge)
  if (ls.start > ls.end && !ls.crossesOrigin) {
    var tmp = ls.start; ls.start = ls.end; ls.end = tmp;
  }
  _clRenderSelBar();
  _clSelToPanel();
}

function _clSelToPanel() {
  var ls = _cl.lastSelection;
  if (!ls || !_cl.pd.expanded) return;
  var mode = _cl.pd.mode;
  if (mode === 'kld') {
    _cl.pd.kld.startPos = String(ls.start);
    _cl.pd.kld.endPos = String(ls.end);
    var el1 = document.getElementById('cl-pd-kld-startPos'); if (el1) el1.value = ls.start;
    var el2 = document.getElementById('cl-pd-kld-endPos'); if (el2) el2.value = ls.end;
  } else if (mode === 'custom') {
    _cl.pd.custom.start = String(ls.start);
    _cl.pd.custom.end = String(ls.end);
  } else if (mode === 'pcr') {
    _cl.pd.pcr.targetStart = String(ls.start);
    _cl.pd.pcr.targetEnd = String(ls.end);
  }
}

function _clClearSelection() {
  _cl.lastSelection = { start: 0, end: 0 };
  _clRenderSelBar();
  window._selIgnoreUntil = Date.now() + 300;
  _clRenderSeqViz();
}

function _clInvertSelection() {
  var ls = _cl.lastSelection;
  if (!ls || !_cl.parsed) return;
  var seqLen = _cl.parsed.length || _cl.parsed.seq.length;
  if (!seqLen) return;
  // Complement: select everything NOT currently selected
  var newStart = ls.end;
  var newEnd = ls.start;
  _cl.lastSelection = { start: newStart, end: newEnd, crossesOrigin: !ls.crossesOrigin };
  _clRenderSelBar();
  _clSelToPanel();
  var newLen = _clSelLen(newStart, newEnd);
  toast('Complement selection: ' + newLen + ' bp');
}

function _adToggleAlts(key) {
  window._altExpanded[key] = !window._altExpanded[key];
  _clRender();
}

function _adPreviewProduct(mode) {
  history.pushState({ cl: 'product' }, '', '#product');
  var r = null;
  if (mode === 'gibson') r = _cl.ad.gibson.result;
  else if (mode === 'goldengate') r = _cl.ad.goldengate.result;
  else if (mode === 'digestligate') r = _cl.ad.digestligate.result;
  if (!r || !r.product_seq) { toast('No product data available', true); return; }

  // Build a parsed-like object for SeqViz
  var product = {
    name: (mode === 'gibson' ? 'Gibson' : mode === 'goldengate' ? 'Golden Gate' : 'Digest-Ligate') + ' Product',
    seq: r.product_seq,
    sequence: r.product_seq,
    length: r.product_seq.length,
    annotations: r.product_annotations || [],
    topology: 'circular',
  };
  _cl.pd._productPreview = product;
  _cl.pd._productBaseBody = {
    mode: mode,
    product_seq: r.product_seq,
    product_annotations: r.product_annotations || [],
  };
  _cl.parsed = product;
  _cl.pd._viewingProduct = true;
  _clRender();
  setTimeout(function() { _clRenderSeqViz(); }, 50);
  toast('Product preview: ' + product.length.toLocaleString() + ' bp');
}

function _adSelectPrimer(copyKey, idx) {
  window._adPrimerSel[copyKey] = idx;
  _clRender();
}

// ── Copy all primers
function _adCopyAllPrimers(mode) {
  var result = null;
  if (mode === 'gibson') result = _cl.ad.gibson.result;
  else if (mode === 'goldengate') result = _cl.ad.goldengate.result;
  else if (mode === 'digestligate') result = _cl.ad.digestligate.result;
  if (!result || !result.primers || !result.primers.length) { toast('No primers to copy', true); return; }
  var text = result.primers.map(function(p) { return (p.name || 'primer') + ': ' + p.full_seq; }).join('\n');
  navigator.clipboard.writeText(text).then(function() { toast('All primers copied (' + result.primers.length + ')'); });
}

// ── Copy individual assembly primer
function _adCopyPrimer(key) {
  // key format: 'ad-fwd-0', 'ad-rev-1', 'ad-dl-0', etc.
  var parts = key.split('-');
  var mode = parts[0]; // 'ad'
  var dir = parts[1];  // 'fwd', 'rev', 'dl'
  var idx = parseInt(parts[2], 10);
  var result = null;
  if (_cl.ad.mode === 'gibson') result = _cl.ad.gibson.result;
  else if (_cl.ad.mode === 'goldengate') result = _cl.ad.goldengate.result;
  else if (_cl.ad.mode === 'digestligate') result = _cl.ad.digestligate.result;
  if (!result || !result.primers) return;

  // For junction-based modes, map to primer index
  var primerIdx = dir === 'dl' ? idx : (dir === 'fwd' ? idx * 2 : idx * 2 + 1);
  if (result.primers[primerIdx]) {
    navigator.clipboard.writeText(result.primers[primerIdx].full_seq).then(function() { toast('Primer copied'); });
  }
}

/* ── main entry ────────────────────────────────────────────── */
async function renderCloning(el) {
  _clEl = el;
  /* If we already loaded sequences and have something to show, skip the
     full reload — just re-render from existing _cl state. This is what makes
     navigating away to circuits and back feel instant and preserves the open
     sequence / panel state. */
  var alreadyLoaded = (_cl.sequences && _cl.sequences.length > 0) || _cl.current;
  if (!alreadyLoaded) {
    el.innerHTML = '<div style="text-align:center;padding:3rem;color:#8a7f72;"><div style="font-size:1.4rem;margin-bottom:.5rem;">\u23f3</div>Loading Cloning Workbench\u2026</div>';
    await Promise.all([_clLoadSequences(), _clLoadConfig(), _loadSeqVizDeps()]);
    /* First-time entry: hydrate any previously-open tabs from localStorage.
       Done after sequences load so the sidebar list is populated when the
       user looks for the active tab's library entry. */
    if (!_clTabs.length) {
      await _clTabsLoad();
    }
  } else {
    /* SeqViz deps need to be present but loadSeqVizDeps is itself idempotent */
    _loadSeqVizDeps();
  }
  // Honour a pending selection from another view. Two compatible sources:
  //   - legacy: S._pendingSelect = { type, id } (importer's \uD83E\uDDEC button)
  //   - new:    consumeNavParams('cloning') returns { type, id }
  // _clSelectSequence will toast on its own if the parse endpoint 404s.
  var pending = null;
  if (typeof S !== 'undefined' && S._pendingSelect) {
    pending = S._pendingSelect;
    S._pendingSelect = null;
  } else if (typeof consumeNavParams === 'function') {
    pending = consumeNavParams('cloning');
  }
  if (pending) {
    _clSelectSequence(pending.type, pending.id);
    return;
  }
  _clRender();
  /* If we have tabs (either just hydrated or already loaded), SeqViz needs to
     mount for the active tab. */
  if (_clActiveTab >= 0 && _cl.parsed) {
    setTimeout(function() { _clRenderSeqViz(); }, 50);
  }
  /* Restore scroll position from previous visit. The render is synchronous
     (no async data fetches in _clRender), so the DOM is in place by now. */
  if (typeof _clScrollY === 'number' && _clScrollY > 0) {
    var content = document.getElementById('content');
    if (content) content.scrollTop = _clScrollY;
  }
}

/* Per-view scroll memory. Set on view-leave (see scroll-save hook in core.js),
   restored on view-enter. */
var _clScrollY = 0;

// ── expose globals
window._clSelectSequence = _clSelectSequence;
window._clSetTab = _clSetTab;
window._clToggleView = _clToggleView;
window._clFilterChange = _clFilterChange;
window._clOcFilterChange = _clOcFilterChange;
window._clSendToOC = _clSendToOC;
window._clToggleSidebar = _clToggleSidebar;
window._clToggleOcSidebar = _clToggleOcSidebar;
window._clToggleFeatures = _clToggleFeatures;
window._clReindex = _clReindex;
window._clSearchToggle = _clSearchToggle;
window._clSearchRun = _clSearchRun;
window._clSearchNext = _clSearchNext;
window._clSearchPrev = _clSearchPrev;
window._clFeatColor = _clFeatColor;
window._clFeatDir = _clFeatDir;
window._clFeatEdit = _clFeatEdit;
window._clFeatAdd = _clFeatAdd;
window._clFeatRemove = _clFeatRemove;
window._clFeatModalClose = _clFeatModalClose;
window._clFeatModalSave = _clFeatModalSave;
window._clFeatSetDir = _clFeatSetDir;
window._clFeatRevert = _clFeatRevert;
window._clFeatSave = _clFeatSave;
window._pdToggle = _pdToggle;
window._pdSetMode = _pdSetMode;
window._pdCustomSet = _pdCustomSet;
window._pdCustomDesign = _pdCustomDesign;
window._pdPcrSet = _pdPcrSet;
window._pdPcrDesign = _pdPcrDesign;
window._pdSeqSet = _pdSeqSet;
window._pdSeqDesign = _pdSeqDesign;
window._pdKldSet = _pdKldSet;
window._pdKldDesign = _pdKldDesign;
window._pdKldSelectPrimer = _pdKldSelectPrimer;
window._pdKldLock = _pdKldLock;
window._pdCopy = _pdCopy;
window._pdCopyBoth = _pdCopyBoth;
window._pdCriteria = _pdCriteria;
window._pdCriteriaReset = _pdCriteriaReset;
window._pdCriteriaPayload = _pdCriteriaPayload;
window._pdSavePrimers = _pdSavePrimers;
window._pdShowAddPrimerModal = _pdShowAddPrimerModal;
window._pdAddPrimerToList = _pdAddPrimerToList;
window._pdGenerateProduct = _pdGenerateProduct;
// ── Browser back/forward support
window.addEventListener('popstate', function(e) {
  var s = e.state;
  if (!s || !s.cl) {
    // No state — go to default (clear selection)
    if (_cl.pd._viewingProduct) {
      _cl.pd._viewingProduct = false;
      _cl.pd._productPreview = null;
      if (_cl.selected) _clSelectSequence(_cl.selected.type, _cl.selected.id, true);
    }
    return;
  }
  if (s.cl === 'seq') {
    // Navigating back/forward to a sequence
    if (_cl.pd._viewingProduct) {
      _cl.pd._viewingProduct = false;
      _cl.pd._productPreview = null;
    }
    _clSelectSequence(s.type, s.id, true);
  } else if (s.cl === 'product') {
    // Navigating back to a product preview — can't restore, just stay
  }
});

// Push initial state or restore from hash
if (window.location.hash && window.location.hash.length > 1) {
  var hashParts = window.location.hash.substring(1).split('/');
  if (hashParts.length === 2 && hashParts[1]) {
    var hType = hashParts[0], hId = parseInt(hashParts[1], 10);
    if (hType && hId) {
      setTimeout(function() { _clSelectSequence(hType, hId); }, 100);
    }
  }
} else if (_cl.selected) {
  history.replaceState({ cl: 'seq', type: _cl.selected.type, id: _cl.selected.id }, '');
}

window._pdSaveProduct = _pdSaveProduct;
window._ipcrToggle = _ipcrToggle;
window._ipcrPickPrimer = _ipcrPickPrimer;
window._ipcrSetPrimer = _ipcrSetPrimer;
window._ipcrRun = _ipcrRun;
window._ipcrPreview = _ipcrPreview;
window._ipcrSave = _ipcrSave;
window._pdExitProductPreview = _pdExitProductPreview;
window._saToggle = _saToggle;
window._saSetMode = _saSetMode;
window._saOrfSetMin = _saOrfSetMin;
window._saOrfRun = _saOrfRun;
window._saOrfToggleMap = _saOrfToggleMap;
window._saOrfExpand = _saOrfExpand;
window._saOrfCopyProt = _saOrfCopyProt;
window._saOrfCopyDna = _saOrfCopyDna;
window._saOrfToggleOne = _saOrfToggleOne;
window._saOrfAddFeature = _saOrfAddFeature;
window._clAddAsFeature = _clAddAsFeature;
window._saReSetEnz = _saReSetEnz;
window._saReRun = _saReRun;
window._saReToggleMap = _saReToggleMap;
window._saReFilter = _saReFilter;
window._saToolsInput = _saToolsInput;
window._saToolsRun = _saToolsRun;
window._saToolsTm = _saToolsTm;
window._saToolsCopy = _saToolsCopy;
window._saDigestSetEnz = _saDigestSetEnz;
window._saDigestQuickAdd = _saDigestQuickAdd;
window._saDigestRun = _saDigestRun;
window._saBlastSetSeq = _saBlastSetSeq;
window._saBlastSet = _saBlastSet;
window._saBlastExpand = _saBlastExpand;
window._saBlastRun = _saBlastRun;
window._saScanRun = _saScanRun;
window._saScanToggleMap = _saScanToggleMap;
window._saScanFilter = _saScanFilter;
window._saScanAddFeature = _saScanAddFeature;
window._adToggle = _adToggle;

function _adTogglePrimersOnMap() {
  _cl.ad.showPrimersOnMap = !_cl.ad.showPrimersOnMap;
  _clRender();
  setTimeout(function() { _clRenderSeqViz(); }, 80);
}
window._adTogglePrimersOnMap = _adTogglePrimersOnMap;
window._adSetMode = _adSetMode;
window._adOpenLib = _adOpenLib;
window._adCloseLib = _adCloseLib;
window._adLibFilter = _adLibFilter;
window._adLibPick = _adLibPick;
window._adDLClear = _adDLClear;
window._adAddFromLoaded = _adAddFromLoaded;
window._adAddPaste = _adAddPaste;
window._adFragMove = _adFragMove;
window._adFragRemove = _adFragRemove;
window._adGibsonSet = _adGibsonSet;
window._adGibsonDesign = _adGibsonDesign;
window._adGibsonUseAsVec = _adGibsonUseAsVec;
window._adGibsonClearVec = _adGibsonClearVec;
window._adGibsonAddLoaded = _adGibsonAddLoaded;
window._adGGSet = _adGGSet;
window._adGGAddBin = _adGGAddBin;
window._adGGBinRename = _adGGBinRename;
window._adGGBinMove = _adGGBinMove;
window._adGGBinRemove = _adGGBinRemove;
window._adGGFragFromLoaded = _adGGFragFromLoaded;
window._adGGFragPaste = _adGGFragPaste;
window._adGGFragRemove = _adGGFragRemove;
window._adGGLoadVec = _adGGLoadVec;
window._adGGClearVec = _adGGClearVec;
window._adGGDesign = _adGGDesign;
window._adDLSet = _adDLSet;
window._adDLLoadVector = _adDLLoadVector;
window._adDLDesign = _adDLDesign;
window._adCopyAllPrimers = _adCopyAllPrimers;
window._adToggleAlts = _adToggleAlts;
window._adSelectPrimer = _adSelectPrimer;
window._adPreviewProduct = _adPreviewProduct;
window._adCopyAllGblocks = _adCopyAllGblocks;
window._adSaveFragment = _adSaveFragment;
window._adFragToggleGblock = _adFragToggleGblock;
window._adFragToggleNoOverlap = _adFragToggleNoOverlap;
window._adFragPromoteToVec = _adFragPromoteToVec;
window._adFragSelectCDS = _adFragSelectCDS;
window._adFragToggleRemoveStop = _adFragToggleRemoveStop;
window._adFragToggleRemoveStart = _adFragToggleRemoveStart;
window._adFragClearCDS = _adFragClearCDS;
window._adGibsonDemoteVec = _adGibsonDemoteVec;
window._adGibsonBinAddLoaded = _adGibsonBinAddLoaded;
window._adGibsonDesignCombo = _adGibsonDesignCombo;
window._adGibsonAutoName = _adGibsonAutoName;
window._adGibsonCopyTSV = _adGibsonCopyTSV;
window._adGibsonBulkSave = _adGibsonBulkSave;
window._adComboPreview = _adComboPreview;
window._clInvertSelection = _clInvertSelection;
window._clNudgeSel = _clNudgeSel;
window._clClearSelection = _clClearSelection;
window._clRenderSelBar = _clRenderSelBar;
window._adCopyPrimer = _adCopyPrimer;
window._adSetGibsonSub = _adSetGibsonSub;
window._adSetGGSub = _adSetGGSub;
window._adRunGibsonSet = _adRunGibsonSet;
window._adRunGGSet = _adRunGGSet;
window._adRunGGLoadVec = _adRunGGLoadVec;
window._adRunGGClearVec = _adRunGGClearVec;
window._adRunGibson = _adRunGibson;
window._adRunGG = _adRunGG;
window._adRunGibsonPreview = _adRunGibsonPreview;
window._adRunGGPreview = _adRunGGPreview;

// ── Circuit Designer bridge ──────────────────────────────────
window._circuitInbox = window._circuitInbox || [];

function _clSendToCircuit() {
  if (!_cl.parsed || !_cl.parsed.seq) { toast('Load a sequence first', true); return; }
  window._circuitInbox.push({
    name: _cl.parsed.name || 'Sequence',
    seq: _cl.parsed.seq,
    type: 'misc',
    source: _cl.parsed.name + ' (' + _cl.parsed.length + ' bp, ' + (_cl.parsed.topology || 'linear') + ')',
  });
  setView('circuits');
}

function _clSendGblockToCircuit(idx) {
  var r = _cl.ad.gibson.result || _cl.ad.goldengate.result;
  if (!r || !r.extended_fragments || !r.extended_fragments[idx]) return;
  var ef = r.extended_fragments[idx];
  window._circuitInbox.push({
    name: ef.name || 'gBlock ' + (idx + 1),
    seq: ef.extended_seq,
    type: 'cds',
    source: 'gBlock: ' + ef.name + ' (' + ef.extended_length + ' bp)',
  });
  setView('circuits');
}

window._clSendToCircuit = _clSendToCircuit;
window._clSendGblockToCircuit = _clSendGblockToCircuit;

registerView('cloning', renderCloning, {wide:true});


/* BEGIN (annotations-primers) */
/* ── Annotation visibility + primers that can bind (annotations-primers) ──────────────────────────────────────────
   1. Every feature can be shown or hidden on the map one by one (Features table, "On map" column), not just by type.
   2. The circular map folds crowded labels into one tag such as "ori, +4" (a SeqViz rule). Shift+click that tag to see exactly
      which annotations are inside it, and hide any of them.
   3. "Primers that bind": scans the whole primer library against the loaded sequence (both strands, circular aware,
      POST /api/cloning/primer-binding) and draws the ones that anneal. Show/hide all, or one by one.
   4. iPCR tab: overhangs are now detected automatically (see the backend), so the hint says so and each primer shows how
      it was split into annealing part + overhang. The primer list stacks on a phone.
   Nothing here changes the saved .gb: it only changes what the map draws. It works by wrapping seqviz.Viewer, so the big
   _clRenderSeqViz function is untouched. */
(function () {
  var COL_FWD = '#2980b9', COL_REV = '#8e44ad';
  function st() {
    if (!_cl.hiddenFeat) _cl.hiddenFeat = {};
    if (!_cl.bp) _cl.bp = { open: false, show: false, loading: false, result: null, err: '', min: 15, mm: 1, project: '', hidden: {}, forSeq: null, tok: 0 };
    return _cl;
  }
  function E(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function sig(a) { return (a.name || '') + '|' + a.start + '|' + a.end; }
  function isLinear() { return _cl.parsed && (_cl.parsed.topology || '').toLowerCase() === 'linear'; }

  /* ---- what the map draws ------------------------------------------------------------------------------------- */
  function hiddenKeys() {
    st(); var keys = {};
    ((_cl.parsed && _cl.parsed.annotations) || []).forEach(function (a) {
      if (!_cl.hiddenFeat[sig(a)]) return;
      (a.parts && a.parts.length > 1 ? a.parts : [[a.start, a.end]]).forEach(function (pt) { keys[(a.name || '') + '|' + pt[0] + '|' + pt[1]] = true; });
    });
    return keys;
  }
  function bpHitVisible(h, i) { st(); var bp = _cl.bp; return !bp.hidden[i] && (!bp.project || h.project === bp.project); }
  function bpAnnotations() {
    var bp = _cl.bp, out = [];
    if (!bp || !bp.show || !bp.result || !_cl.parsed) return out;
    var L = (_cl.parsed.seq || '').length;
    bp.result.hits.forEach(function (h, i) {
      if (!bpHitVisible(h, i)) return;
      var name = h.name + (h.mismatches ? ' (' + h.mismatches + ' mm)' : ''), col = h.direction === 1 ? COL_FWD : COL_REV;
      function add(s, e) { out.push({ name: name, type: 'primer_bind', start: s, end: e, direction: h.direction, color: col, _bp: i }); }
      if (h.start + h.length > L) { add(h.start, L); add(0, h.start + h.length - L); } else add(h.start, h.start + h.length);
    });
    return out;
  }
  function adjust(props) {
    try {
      if (!props || !_cl.parsed) return props;
      st();
      var hid = hiddenKeys(), anns = (props.annotations || []).filter(function (a) { return !hid[(a.name || '') + '|' + a.start + '|' + a.end]; }).concat(bpAnnotations()), p2 = {};
      for (var k in props) p2[k] = props[k];
      p2.annotations = anns;
      return p2;
    } catch (e) { return props; }
  }
  function visibleAnnotations() { try { return adjust({ annotations: _clBaseAnnotations() }).annotations; } catch (e) { return []; } }
  function hookViewer() {
    var sv = window.seqviz;
    if (!sv || sv.__apHooked) return;
    try {
      if (typeof sv.Viewer === 'function') { var origV = sv.Viewer; sv.Viewer = function (el, props) { return origV.call(this, el, adjust(props)); }; }
      if (typeof sv.SeqViz === 'function' && window.React) {
        var Orig = sv.SeqViz; sv.SeqViz = function (props) { return window.React.createElement(Orig, adjust(props)); };
      }
      sv.__apHooked = true;
    } catch (e) { /* a frozen module object: the toggles then simply have no effect on the map */ }
  }
  function mapRefresh() { if (typeof _clRenderSeqViz === 'function') _clRenderSeqViz(); }

  /* ---- 1. per-feature show / hide in the Features table ----------------------------------------------------- */
  function fvCounts() { st(); var anns = (_cl.parsed && _cl.parsed.annotations) || []; return { total: anns.length, shown: anns.filter(function (a) { return !_cl.hiddenFeat[sig(a)]; }).length }; }
  function fvUpdateBar() {
    var bar = document.getElementById('cl-fv-bar'); if (!bar) return;
    var c = fvCounts(); bar.querySelector('.fv-n').textContent = 'On the map: ' + c.shown + ' of ' + c.total;
  }
  function fvDecorate() {
    var hd = document.querySelector('[onclick="_clToggleFeatures()"]'); if (!hd || !_cl.parsed) return;
    st();
    var panel = hd.parentElement, table = panel.querySelector('table'); if (!table || table.getAttribute('data-fv')) return;
    table.setAttribute('data-fv', '1');
    var anns = _cl.parsed.annotations || [], hr = table.querySelector('thead tr');
    if (hr) { var th = document.createElement('th'); th.style.cssText = 'padding:.25rem .3rem;font-size:.6rem;letter-spacing:.08em;text-transform:uppercase;color:#8a7f72;font-weight:600;width:34px;text-align:center'; th.textContent = 'Map'; th.title = 'Show this feature on the map'; hr.insertBefore(th, hr.firstChild); }
    [].forEach.call(table.querySelectorAll('tbody tr'), function (tr) {
      var col = tr.querySelector('input[type=color]'), m = col && /_clFeatColor\((\d+),/.exec(col.getAttribute('onchange') || '');
      if (!m) { var cs = tr.querySelector('td[colspan]'); if (cs) cs.colSpan = (parseInt(cs.getAttribute('colspan'), 10) || 6) + 1; else tr.insertBefore(document.createElement('td'), tr.firstChild); return; }
      var a = anns[+m[1]]; if (!a) return;
      var td = document.createElement('td'); td.style.cssText = 'padding:.2rem .3rem;text-align:center';
      var cb = document.createElement('input'); cb.type = 'checkbox'; cb.className = 'cl-fv-cb'; cb.checked = !_cl.hiddenFeat[sig(a)]; cb.title = 'Show on the map'; cb.style.cssText = 'width:16px;height:16px;cursor:pointer;margin:0';
      cb.setAttribute('data-sig', sig(a));
      cb.onchange = function () { if (cb.checked) delete _cl.hiddenFeat[sig(a)]; else _cl.hiddenFeat[sig(a)] = true; tr.style.opacity = cb.checked ? '' : '.5'; fvUpdateBar(); mapRefresh(); };
      if (!cb.checked) tr.style.opacity = '.5';
      td.appendChild(cb); tr.insertBefore(td, tr.firstChild);
    });
    var wrap = table.parentElement, bar = document.createElement('div'); bar.id = 'cl-fv-bar';
    bar.style.cssText = 'display:flex;gap:.7rem;align-items:center;flex-wrap:wrap;padding:.3rem .6rem;font-size:.72rem;color:#8a7f72;background:#fff;border-top:1px solid #f0ebe3';
    bar.innerHTML = '<span class="fv-n"></span><a href="#" data-fv="all" style="color:#5b7a5e">show all</a><a href="#" data-fv="none" style="color:#5b7a5e">hide all</a>';
    bar.onclick = function (ev) {
      var a = ev.target.closest && ev.target.closest('a[data-fv]'); if (!a) return; ev.preventDefault();
      _cl.hiddenFeat = {}; if (a.getAttribute('data-fv') === 'none') anns.forEach(function (x) { _cl.hiddenFeat[sig(x)] = true; });
      [].forEach.call(table.querySelectorAll('.cl-fv-cb'), function (c) { c.checked = !_cl.hiddenFeat[c.getAttribute('data-sig')]; c.closest('tr').style.opacity = c.checked ? '' : '.5'; });
      fvUpdateBar(); mapRefresh();
    };
    wrap.parentElement.insertBefore(bar, wrap); fvUpdateBar();
  }

  /* ---- 2. the folded "name, +N" label on the circular map ---------------------------------------------------- */
  var popAt = 0;
  function closePop() { var p = document.getElementById('cl-grp-pop'); if (p) p.remove(); }
  function showGroupPop(x, y, names) {
    closePop();
    var p = document.createElement('div'); p.id = 'cl-grp-pop';
    p.style.cssText = 'position:fixed;z-index:3000;background:#faf8f4;border:1px solid #d5cec0;border-radius:8px;box-shadow:0 6px 24px rgba(0,0,0,.2);padding:.5rem .6rem;max-width:min(340px,94vw);max-height:60vh;overflow:auto;font-size:.76rem;color:#4a4139;left:' + Math.max(8, Math.min(x, window.innerWidth - 350)) + 'px;top:' + Math.max(8, Math.min(y + 8, window.innerHeight - 120)) + 'px';
    var h = '<div style="font-size:.64rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;margin-bottom:.3rem">Also here (' + names.length + ')</div>';
    names.forEach(function (a, i) {
      h += '<div style="display:flex;align-items:center;gap:.4rem;padding:.2rem 0;border-top:1px solid #f0ebe3"><span style="width:12px;height:12px;border-radius:3px;background:' + E(a.color || '#95a5a6') + ';flex:0 0 auto"></span>' +
           '<span style="flex:1;overflow-wrap:anywhere"><b>' + E(a.name) + '</b> <span style="color:#8a7f72;font-family:monospace;font-size:.7rem">' + a.start + '..' + a.end + ' ' + (a.direction === -1 ? '\u2190' : '\u2192') + '</span></span>' +
           '<button data-i="' + i + '" style="font-size:.68rem;border:1px solid #d5cec0;background:#fff;border-radius:4px;padding:.05rem .4rem;cursor:pointer">hide</button></div>';
    });
    h += '<div style="margin-top:.35rem;font-size:.68rem;color:#8a7f72">The map folds labels that would overlap. Hide a few to give the rest room, or use the Features table. (Shift+click a folded label to open this.)</div>';
    p.innerHTML = h; document.body.appendChild(p); popAt = Date.now();
    p.onclick = function (ev) {
      var b = ev.target.closest && ev.target.closest('button[data-i]'); if (!b) return;
      var a = names[+b.getAttribute('data-i')];
      if (a._bp != null) _cl.bp.hidden[a._bp] = true; else _cl.hiddenFeat[sig(a)] = true;
      closePop(); decorateAgain(); mapRefresh();
    };
  }
  /* SeqViz re-draws a folded label as one line per name while the mouse is over it, which swaps the DOM between mouse-down
     and mouse-up (so a plain click never lands on the label). Listen on pointerdown instead: it works for touch too. */
  function isGroupLabel(t) { return /,\s*\+\d+$/.test((t.textContent || '').trim()) || t.querySelectorAll('tspan').length >= 2; }
  function onMapDown(ev) {
    if (!ev.shiftKey) return;                       // Shift+click only: a plain click or drag must always reach the map (it selects DNA)
    var t = ev.target; while (t && t !== this && t.tagName !== 'text') t = t.parentNode;
    if (!t || t === this || !isGroupLabel(t)) return;
    if (!t.closest || !t.closest('svg.la-vz-viewer-circular')) return;   // folded labels only exist on the circular map, never on the sequence letters
    var labelled = {}; [].forEach.call(this.querySelectorAll('text'), function (x) { if (!x.querySelector('tspan')) labelled[(x.textContent || '').trim()] = true; });
    var seen = {}, rest = visibleAnnotations().filter(function (a) { var k = a.name + '|' + a.start; if (labelled[a.name] || seen[k]) return false; seen[k] = true; return true; });
    if (rest.length) showGroupPop(ev.clientX + 12, ev.clientY + 12, rest);   // beside the pointer, not under it
  }
  function mapHooks() {
    var mount = document.getElementById('cl-seqviz-mount'); if (!mount || mount.__apClick) return;
    mount.__apClick = true; mount.addEventListener('pointerdown', onMapDown, true);
  }
  document.addEventListener('click', function (ev) { var p = document.getElementById('cl-grp-pop'); if (p && !p.contains(ev.target) && Date.now() - popAt > 500) closePop(); });
  document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape') closePop(); });

  /* ---- 3. primers that can bind ------------------------------------------------------------------------------- */
  function bpScan() {
    st(); var bp = _cl.bp; if (!_cl.parsed || !_cl.parsed.seq) return;
    var tok = ++bp.tok; bp.loading = true; bp.err = ''; bpRender();
    api('POST', '/api/cloning/primer-binding', { seq: _cl.parsed.seq, circular: !isLinear(), min_match: bp.min, max_mismatch: bp.mm, min_len: Math.max(bp.min, 18) })
      .then(function (r) { if (tok !== bp.tok) return; bp.result = r; bp.hidden = {}; bp.loading = false; bp.forSeq = _cl.parsed; if (bp.project && r.projects.indexOf(bp.project) < 0) bp.project = ''; bpRender(); mapRefresh(); })
      .catch(function (e) { if (tok !== bp.tok) return; bp.loading = false; bp.err = (e && e.message) || String(e); bpRender(); });
  }
  function bpCounts() {
    st(); var bp = _cl.bp, hits = (bp.result && bp.result.hits) || [], shown = 0;
    hits.forEach(function (h, i) { if (bpHitVisible(h, i)) shown++; });
    return { total: hits.length, shown: shown };
  }
  function bpRender() {
    var host = document.getElementById('cl-bp'); if (!host) return;
    st(); var bp = _cl.bp, r = bp.result, c = bpCounts(), hits = (r && r.hits) || [];
    var h = '<div data-bp="toggle" style="display:flex;align-items:center;justify-content:space-between;padding:.35rem .8rem;cursor:pointer;background:#faf8f4;user-select:none">' +
      '<div style="display:flex;align-items:center;gap:.7rem;flex-wrap:wrap"><span style="font-size:.68rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600">Primers that bind' + (r ? ' (' + c.total + ')' : '') + '</span>' +
      '<label onclick="event.stopPropagation()" style="display:flex;align-items:center;gap:.3rem;font-size:.74rem;color:#4a4139;cursor:pointer"><input type="checkbox" data-bp="master"' + (bp.show ? ' checked' : '') + ' style="width:16px;height:16px;margin:0"> show on map' + (bp.show && r ? ' <span style="color:#8a7f72">(' + c.shown + ')</span>' : '') + '</label>' +
      (bp.loading ? '<span style="font-size:.7rem;color:#8a7f72">scanning\u2026</span>' : '') + (bp.err ? '<span style="font-size:.7rem;color:#c0392b">' + E(bp.err) + '</span>' : '') + '</div>' +
      '<span style="font-size:.7rem;color:#8a7f72;display:inline-block;transform:rotate(' + (bp.open ? '180' : '0') + 'deg)">\u25bc</span></div>';
    if (bp.open) {
      function sel(id, label, val, opts) { return '<label style="display:flex;align-items:center;gap:.3rem">' + label + '<select data-bp="' + id + '" style="padding:.15rem .3rem;font-size:.74rem;border:1px solid #d5cec0;border-radius:4px">' + opts.map(function (o) { return '<option value="' + o + '"' + (String(o) === String(val) ? ' selected' : '') + '>' + o + '</option>'; }).join('') + '</select></label>'; }
      h += '<div style="display:flex;gap:.9rem;flex-wrap:wrap;align-items:center;padding:.4rem .8rem;font-size:.74rem;color:#4a4139;border-top:1px solid #f0ebe3">' +
        sel('min', '3\u2032 end must match \u2265', bp.min, [12, 15, 18, 20, 22]) + ' bases' + sel('mm', 'mismatches \u2264', bp.mm, [0, 1, 2, 3]) +
        (r && r.projects.length ? '<label style="display:flex;align-items:center;gap:.3rem">project<select data-bp="project" style="padding:.15rem .3rem;font-size:.74rem;border:1px solid #d5cec0;border-radius:4px;max-width:160px"><option value="">all</option>' + r.projects.map(function (p) { return '<option value="' + E(p) + '"' + (p === bp.project ? ' selected' : '') + '>' + E(p) + '</option>'; }).join('') + '</select></label>' : '') +
        '<a href="#" data-bp="all" style="color:#5b7a5e">show all</a><a href="#" data-bp="none" style="color:#5b7a5e">hide all</a></div>';
      if (r) {
        h += '<div style="padding:.1rem .8rem .3rem;font-size:.68rem;color:#8a7f72">' + r.primers_checked + ' primers checked' + (r.skipped_short ? ', ' + r.skipped_short + ' skipped (shorter than the 3\u2032 match)' : '') + '. A primer binds when its 3\u2032 end matches exactly; anything un-annealed at its 5\u2032 end is shown as a tail.</div>';
        if (!hits.length) h += '<div style="padding:.5rem .8rem;font-size:.78rem;color:#8a7f72">No primer in the library binds this sequence at these settings. Try a shorter 3\u2032 match or allow a mismatch.</div>';
        else {
          h += '<div style="max-height:240px;overflow:auto;border-top:1px solid #f0ebe3"><table style="width:100%;border-collapse:collapse;font-size:.76rem"><tbody>';
          hits.forEach(function (x, i) {
            var vis = !bp.hidden[i], other = bp.project && x.project !== bp.project, col = x.direction === 1 ? COL_FWD : COL_REV;
            h += '<tr style="border-bottom:1px solid #f0ebe3;' + (!vis || other ? 'opacity:.45' : '') + '"><td style="padding:.2rem .4rem;text-align:center;width:30px"><input type="checkbox" data-bp-hit="' + i + '"' + (vis ? ' checked' : '') + ' style="width:16px;height:16px;margin:0"></td>' +
              '<td style="width:14px"><span style="display:inline-block;width:10px;height:10px;border-radius:50%;background:' + col + '"></span></td>' +
              '<td style="padding:.2rem .4rem;color:#4a4139;overflow-wrap:anywhere"><b>' + E(x.name) + '</b>' + (x.project ? ' <span style="color:#8a7f72;font-size:.68rem">' + E(x.project) + '</span>' : '') + '</td>' +
              '<td style="padding:.2rem .4rem;color:#8a7f72;font-family:monospace;font-size:.7rem;white-space:nowrap">' + (x.direction === 1 ? '\u2192' : '\u2190') + ' ' + (x.start + 1) + '..' + (x.wraps ? ((x.start + x.length - 1) % (_cl.parsed.seq.length)) + 1 : x.start + x.length) + (x.wraps ? ' (over origin)' : '') + '</td>' +
              '<td style="padding:.2rem .4rem;color:#8a7f72;font-size:.7rem">' + x.anneal_len + '/' + x.primer_len + ' nt' + (x.mismatches ? ', ' + x.mismatches + ' mismatch' + (x.mismatches > 1 ? 'es' : '') : '') + (x.tail_len ? ', ' + x.tail_len + ' nt tail' : '') + (x.full ? ' \u00b7 full match' : '') + '</td></tr>';
          });
          h += '</tbody></table></div>';
        }
      } else if (!bp.loading) h += '<div style="padding:.5rem .8rem;font-size:.78rem;color:#8a7f72">Tick \u201cshow on map\u201d to scan the primer library against this sequence.</div>';
    }
    host.innerHTML = h;
  }
  function bpEnsurePanel() {
    var mount = document.getElementById('cl-seqviz-mount'); if (!mount || !_cl.parsed) return;
    st(); var host = document.getElementById('cl-bp');
    if (!host) {
      host = document.createElement('div'); host.id = 'cl-bp'; host.style.cssText = 'border-bottom:1px solid #e8e2d8';
      mount.parentElement.insertBefore(host, mount);
      host.addEventListener('click', function (ev) {
        var bp = _cl.bp, t = ev.target.closest && ev.target.closest('[data-bp]'); if (!t) return;
        var k = t.getAttribute('data-bp');
        if (k === 'toggle') { bp.open = !bp.open; if (bp.open && !bp.result && !bp.loading) { bp.show = true; bpScan(); } else bpRender(); }
        else if (k === 'all' || k === 'none') { ev.preventDefault(); ((bp.result && bp.result.hits) || []).forEach(function (x, i) { if (k === 'all') delete bp.hidden[i]; else bp.hidden[i] = true; }); bpRender(); mapRefresh(); }
      });
      host.addEventListener('change', function (ev) {
        var bp = _cl.bp, t = ev.target, k = t.getAttribute('data-bp'), hi = t.getAttribute('data-bp-hit');
        if (hi != null) { if (t.checked) delete bp.hidden[hi]; else bp.hidden[hi] = true; bpRender(); mapRefresh(); }
        else if (k === 'master') { bp.show = t.checked; if (bp.show && !bp.result && !bp.loading) bpScan(); else { bpRender(); mapRefresh(); } }
        else if (k === 'min') { bp.min = parseInt(t.value, 10); bpScan(); }
        else if (k === 'mm') { bp.mm = parseInt(t.value, 10); bpScan(); }
        else if (k === 'project') { bp.project = t.value; bpRender(); mapRefresh(); }
      });
      bpRender();
    }
    if (_cl.bp.forSeq !== _cl.parsed) {                      // a different sequence was loaded: results no longer apply
      var had = _cl.bp.show || _cl.bp.result; _cl.bp.forSeq = _cl.parsed; _cl.bp.result = null; _cl.bp.hidden = {}; _cl.hiddenFeat = {};
      if (_cl.bp.show && !_cl.bp.loading) bpScan(); else if (had) bpRender();
    }
  }

  /* ---- iPCR tab: overhangs are detected automatically ---------------------------------------------------------- */
  function ipcrDecorate() {
    ['cl-ipcr-p1', 'cl-ipcr-p2'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el && el.getAttribute('data-ap') !== '1') { el.setAttribute('data-ap', '1'); el.placeholder = 'Paste the whole primer, overhang included (the overhang is detected automatically)'; }
    });
    var r = _cl.ipcr && _cl.ipcr.expanded && _cl.ipcr.result && _cl.ipcr.result.primary;
    if (!r || r.fwd_anneal_len == null) return;
    var leaves = [].filter.call(document.querySelectorAll('#content div'), function (d) { return d.children.length === 0 && /^binds at /.test(d.textContent) && !d.getAttribute('data-ap-ann'); });
    leaves.slice(0, 2).forEach(function (d, i) {
      var an = i === 0 ? r.fwd_anneal_len : r.rev_anneal_len, tl = i === 0 ? r.fwd_tail_len : r.rev_tail_len;
      d.setAttribute('data-ap-ann', '1'); d.textContent += ' \u00b7 anneals ' + an + ' nt' + (tl ? ' + ' + tl + ' nt overhang' : ' (no overhang)');
    });
  }
  function injectStyles() {
    if (document.getElementById('ap-styles')) return;
    var st = document.createElement('style'); st.id = 'ap-styles';
    st.textContent = '@media (max-width:640px){#cl-bp table,#cl-bp tbody{display:block;width:100%}#cl-bp tr{display:flex;flex-wrap:wrap;align-items:center;gap:.1rem .5rem;padding:.35rem .6rem;border-bottom:1px solid #f0ebe3}' +
      '#cl-bp td{display:block;padding:.05rem 0!important;border:0}#cl-bp td:nth-child(3){flex:1 1 0;min-width:0}#cl-bp td:nth-child(4),#cl-bp td:nth-child(5){flex:0 0 100%;padding-left:2.1rem!important}}';
    document.head.appendChild(st);
  }

  /* ---- glue ---------------------------------------------------------------------------------------------------- */
  function decorateAgain() { fvDecorate(); bpEnsurePanel(); mapHooks(); ipcrDecorate(); }
  var pending = false;
  function schedule() { if (pending) return; pending = true; requestAnimationFrame(function () { pending = false; try { decorateAgain(); } catch (e) { if (window.console) console.warn('annotations-primers:', e && e.message ? e.message : e); } }); }
  var origRSV = _clRenderSeqViz;
  _clRenderSeqViz = function () { hookViewer(); var r = origRSV.apply(this, arguments); setTimeout(mapHooks, 80); return r; };
  window._clRenderSeqViz = _clRenderSeqViz;
  function start() { injectStyles(); var c = document.getElementById('content'); if (!c || !window.MutationObserver) return; new MutationObserver(schedule).observe(c, { childList: true, subtree: true }); schedule(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
/* END (annotations-primers) */


/* BEGIN (gibson-region) */
/* ── Gibson: choose WHERE in the vector the insert goes (gibson-region) ───────────────────────────────────────────────
   Until now the whole plasmid was the vector and the insert always landed at its origin. Under "Vector (backbone)" there is
   now a "Where the insert goes" panel:  At origin (as before)  |  Replace a region  |  At a point.
   Replace a region: type the first and last base to remove (1-based, both included, like the Features table; first > last wraps
   the origin) or use the map selection. At a point: the plasmid is just opened after a base, nothing is removed.
   The vector is then built as ONE piece that starts right after the region and runs round to right before it (POST
   /api/cloning/gibson-vector-region), so the existing primer design makes the vector primers amplify AROUND the region, and the
   insert tails join the two flanks. The product comes back in the plasmid's original numbering. Works for the single and the
   combinatorial design. The region is highlighted on the map when the vector is the plasmid that is open.
   It works by wrapping existing functions (_clRenderGibsonTab, _clRenderAssemblyResult, _adGibsonDesign*, _seqVizFP). */
(function () {
  function E(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function fmt(n) { return Number(n).toLocaleString(); }
  function G() { return _cl.ad.gibson; }
  function vec() { return G().vector; }
  function slim(a) { var o = { name: a.name, start: a.start, end: a.end, direction: a.direction, color: a.color, type: a.type }; if (a.parts && a.parts.length > 1) o.parts = a.parts.map(function (p) { return [p[0], p[1]]; }); return o; }
  function copyAnns(list) { return (list || []).map(function (a) { var o = {}; for (var k in a) o[k] = a[k]; return o; }); }
  function sameSource(v) { return !!(_cl.parsed && _cl.selected && v && v._sourceId && v._sourceId === _cl.selected.type + '_' + _cl.selected.id); }
  function errText(e) { var m = (e && e.message) ? e.message : String(e); try { var j = JSON.parse(m); if (j && j.detail) return typeof j.detail === 'string' ? j.detail : JSON.stringify(j.detail); } catch (x) {} return m; }
  function selection() {
    var s = _cl.lastSelection; if (!s || !_cl.parsed || !_cl.parsed.seq) return null;
    var L = _cl.parsed.seq.length, n = (typeof _clSelLen === 'function') ? _clSelLen(s.start, s.end) : Math.abs(s.end - s.start);
    return (n > 0 && n < L) ? { start: s.start, end: s.end, len: n } : null;
  }
  /* The untouched plasmid this vector came from; everything is always recomputed from it. */
  function full(v) {
    if (v._full) return v._full;
    var same = sameSource(v), had = v.annotations && v.annotations.length;
    var src = had ? v.annotations : (same ? (_cl.parsed.annotations || []) : []);
    v._full = { seq: v.seq, annotations: src.map(slim), circular: same ? String(_cl.parsed.topology || '').toLowerCase() !== 'linear' : true };
    v._rin = { mode: 'origin', from: '', to: '', at: '' }; v._rsig = '';
    if (!had && v._full.annotations.length) v.annotations = copyAnns(v._full.annotations);      // the vector's features now reach the product map in every mode
    return v._full;
  }
  /* Features to choose a site by (primers are left out: there are hundreds and nobody replaces one). */
  function featList(v) {
    var f = full(v), seen = {}, out = [];
    (f.annotations || []).forEach(function (a) {
      if (a.type === 'primer' || a.type === 'primer_bind') return;
      var s = a.start, e = a.end, ps = a.parts && a.parts.length > 1 ? a.parts : null;
      if (ps) { if (ps[0][0] > ps[ps.length - 1][1]) { s = ps[0][0]; e = ps[ps.length - 1][1]; } else { s = Math.min.apply(null, ps.map(function (p) { return p[0]; })); e = Math.max.apply(null, ps.map(function (p) { return p[1]; })); } }   // joined across the origin: starts late, ends early
      var key = (a.name || '') + '|' + s + '|' + e; if (seen[key]) return; seen[key] = 1;
      out.push({ name: a.name || a.type || 'feature', from: s + 1, to: e, wraps: s >= e });
    });
    out.sort(function (x, y) { return x.from - y.from; });
    return out;
  }
  function featLabel(x) { return x.name + '  (' + fmt(x.from) + '\u2013' + fmt(x.to) + ')'; }
  function num(s) { s = String(s == null ? '' : s).replace(/[,\s]/g, ''); return /^\d+$/.test(s) ? parseInt(s, 10) : NaN; }
  function wanted(v) {
    var f = full(v), L = f.seq.length, r = v._rin;
    if (r.mode === 'replace') {
      var a = num(r.from), b = num(r.to);
      if (isNaN(a) || isNaN(b)) return { wait: 'Enter the first and last base to remove (1 to ' + fmt(L) + '), or use the map selection.' };
      if (a < 1 || a > L || b < 1 || b > L) return { err: 'Positions must be between 1 and ' + fmt(L) + '.' };
      if (a - 1 === b) return { err: 'That would remove the whole plasmid. To insert without removing anything use \u201cAt a point\u201d.' };
      return { start: a - 1, end: b };
    }
    if (r.mode === 'point') {
      var p = num(r.at);
      if (isNaN(p)) return { wait: 'Enter the base after which the insert goes (0 to ' + fmt(L) + '), or use the map selection.' };
      if (p > L) return { err: 'The plasmid is ' + fmt(L) + ' bp long.' };
      return { start: p, end: p };
    }
    return null;
  }
  function invalidate() { var g = G(); g.result = null; g.comboResult = null; g.orderSheet = null; }
  /* A design belongs to one particular region. Clear it only when the region REALLY changed: re-applying the same one (e.g. the field
     blurring as Design is pressed) must never wipe a result that was just made. */
  function setSig(v, sig) { if (v._rsig !== sig) invalidate(); v._rsig = sig; }
  function apply(v) {
    var w = wanted(v), tok = v._rtok = (v._rtok || 0) + 1, f = full(v);
    v._rbusy = false; v._rdirty = false;
    if (!w) { v.seq = f.seq; v.annotations = copyAnns(f.annotations); v.region = null; v._rerr = ''; v._rmsg = ''; setSig(v, ''); return Promise.resolve(); }
    if (w.wait) { v.region = null; v._rerr = ''; v._rmsg = w.wait; setSig(v, 'incomplete'); return Promise.resolve(); }
    if (w.err) { v.region = null; v._rerr = w.err; v._rmsg = ''; setSig(v, 'invalid'); return Promise.resolve(); }
    v._rbusy = true; v._rerr = ''; v._rmsg = '';
    v._rp = api('POST', '/api/cloning/gibson-vector-region', { name: v.name, seq: f.seq, annotations: f.annotations, start: w.start, end: w.end }).then(function (d) {
      if (v._rtok !== tok) return;
      v.seq = d.vector.seq; v.annotations = d.vector.annotations; v.region = d.region; v._rerr = ''; setSig(v, d.region.start + ':' + d.region.end + ':' + d.region.kept_len);
    }).catch(function (e) { if (v._rtok !== tok) return; v.region = null; v._rerr = errText(e); }).then(function () { if (v._rtok === tok) v._rbusy = false; });
    return v._rp;
  }

  /* ---- what a design was made from: anything that changes it makes the shown result out of date ---- */
  function frPart(f) { var s = f.seq || ''; return [f.name, s.length, s.slice(0, 10), s.slice(-10), !!f.no_overlap, !!f.remove_stop, !!f.remove_start, !!f.gblock].join('~'); }
  function designParts() {
    var g = G(), v = g.vector, crit = '';
    try { crit = JSON.stringify(_pdCriteriaPayload()); } catch (e) { /* no criteria panel */ }
    var vs = v ? (v._full ? v._full.seq : v.seq) : '';
    return {
      'vector': v ? [v.name, vs.length, vs.slice(0, 10)].join('~') : '',
      'vector reusable (OL)': v ? String(!!v.no_overlap) : '',
      'insertion site': v && v.region ? v.region.start + ':' + v.region.end : (v && v._rin && v._rin.mode !== 'origin' ? 'not set' : ''),
      'inserts': JSON.stringify((g.fragments || []).map(frPart)),
      'bins': g.useBins ? JSON.stringify((g.bins || []).map(function (b) { return [b.name, (b.fragments || []).map(frPart)]; })) : '',
      'overlap / Tm': g.overlapLen + '/' + g.tmTarget, 'primer criteria': crit
    };
  }
  function designSig() { return JSON.stringify(designParts()); }
  function whatChanged() { var a = G()._rparts || {}, b = designParts(); return Object.keys(b).filter(function (k) { return a[k] !== b[k]; }); }
  function staleNote() {
    var ch = whatChanged();
    return '<div style="margin-top:.8rem;padding:.55rem .75rem;border:1px dashed #d5cec0;border-radius:5px;background:#faf8f4;font-size:.78rem;color:#6b6054;line-height:1.5;">\u21bb The ' + (ch.length ? ch.map(E).join(', ') + ' changed' : 'settings changed') + ' since the last design, so that result was hidden (it no longer matches what is set above). Press <b>Design Gibson Assembly</b> to update it.</div>';
  }

  /* ---- the panel ---- */
  function seg(m, label, cur) {
    var on = m === cur;
    return '<button type="button" onclick="_gbrMode(\'' + m + '\')" style="padding:.22rem .6rem;font-size:.72rem;border:1px solid ' + (on ? '#5b7a5e' : '#d5cec0') + ';background:' + (on ? '#5b7a5e' : '#fff') + ';color:' + (on ? '#fff' : '#4a4139') + ';border-radius:4px;cursor:pointer;font-weight:' + (on ? '600' : '400') + ';">' + label + '</button>';
  }
  function inp(id, field, val, ph, w) {
    return '<input id="' + id + '" type="text" inputmode="numeric" value="' + E(val) + '" placeholder="' + E(ph || '') + '" oninput="_gbrInput(\'' + field + '\',this.value)" onchange="_gbrCommit()" onkeydown="if(event.key===\'Enter\'){this.blur();}" style="width:' + (w || 90) + 'px;max-width:100%;padding:.25rem .4rem;border:1px solid #d5cec0;border-radius:3px;font-size:.78rem;font-family:ui-monospace,Menlo,Consolas,monospace;box-sizing:border-box;">';
  }
  function chips(list, cls, max) {
    max = max || 6; var names = list.map(function (f) { return f.name; }), shown = names.slice(0, max), more = names.length - shown.length;
    return shown.map(function (n) { return '<span class="' + cls + '" style="display:inline-block;margin:0 .25rem .2rem 0;padding:.05rem .4rem;border-radius:999px;font-size:.68rem;">' + E(n) + '</span>'; }).join('') + (more > 0 ? '<span style="font-size:.68rem;color:#8a7f72;">+' + more + ' more</span>' : '');
  }
  function summary(v) {
    if (v._rerr) return '<div style="font-size:.74rem;color:#c0392b;margin-top:.4rem;">' + E(v._rerr) + '</div>';
    if (v._rmsg) return '<div style="font-size:.74rem;color:#8a7f72;margin-top:.4rem;">' + E(v._rmsg) + '</div>';
    if (v._rbusy) return '<div style="font-size:.74rem;color:#8a7f72;margin-top:.4rem;">Working it out\u2026</div>';
    var r = v.region; if (!r) return '';
    var h = '<div style="font-size:.76rem;color:#4a4139;margin-top:.45rem;line-height:1.5;">';
    if (r.removed_len) h += 'Removes bases <b>' + fmt(r.start + 1) + '\u2013' + fmt(r.end) + '</b> (' + fmt(r.removed_len) + ' bp)' + (r.wraps ? ', which spans the origin' : '') + '. ';
    else h += 'Opens the plasmid ' + (r.start ? 'after base <b>' + fmt(r.start) + '</b> (between ' + fmt(r.start) + ' and ' + fmt(r.start + 1) + ')' : 'at the origin') + '; nothing is removed. ';
    h += 'Vector fragment: <b>' + fmt(r.kept_len) + ' bp</b> of ' + fmt(r.plasmid_length) + '.</div>';
    h += '<div style="font-size:.72rem;color:#6b6054;margin-top:.25rem;line-height:1.5;">Vector primers: <b>Fwd</b> anneals from base ' + fmt(r.vector_start + 1) + ' \u2192, <b>Rev</b> anneals up to base ' + fmt(r.vector_end) + ' \u2190, so the PCR product leaves out the ' + (r.removed_len ? 'removed region' : 'cut point') + (r.vector_start >= r.vector_end ? ' and runs past the plasmid\u2019s origin' : '') + '.</div>';
    h += '<div style="font-family:ui-monospace,Menlo,Consolas,monospace;font-size:.7rem;margin-top:.3rem;overflow-wrap:anywhere;color:#4a4139;">\u2026' + E(r.left_flank) + '<span style="color:#c0392b;font-weight:600;">' + (r.removed_len ? ' \u27e8' + fmt(r.removed_len) + ' bp removed\u27e9 ' : ' | insert here | ') + '</span>' + E(r.right_flank) + '\u2026</div>';
    if ((r.removed_features || []).length) h += '<div style="margin-top:.3rem;font-size:.7rem;color:#8a7f72;">Removed features: ' + chips(r.removed_features, 'gbr-rem', 6) + '</div>';
    if ((r.cut_features || []).length) h += '<div style="margin-top:.2rem;font-size:.7rem;color:#8a7f72;">Cut through (left broken): ' + chips(r.cut_features, 'gbr-cut', 6) + '</div>';
    (r.warnings || []).forEach(function (w) { if (/^The removed region cuts through/.test(w)) return; h += '<div style="font-size:.72rem;color:#8a6d3b;margin-top:.2rem;">\u26a0\ufe0f ' + E(w) + '</div>'; });   // the cut features are already shown just above
    if (r.wraps) h += '<div style="font-size:.7rem;color:#8a7f72;margin-top:.2rem;">The region spans the origin, so the product is numbered from the first kept base instead of keeping the original numbering.</div>';
    return h;
  }
  function panel(v) {
    var f = full(v), r = v._rin, L = f.seq.length, sel = (sameSource(v) ? selection() : null);
    var h = '<div id="gbr-card" style="border:1px solid #d5cec0;border-radius:5px;padding:.55rem .7rem;margin:0 0 .7rem;background:#faf8f4;">';
    h += '<div style="display:flex;align-items:center;gap:.4rem;flex-wrap:wrap;"><span style="font-size:.68rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;">Where the insert goes</span>';
    if (f.circular) h += '<span style="display:inline-flex;gap:.25rem;flex-wrap:wrap;">' + seg('origin', 'At origin', r.mode) + seg('replace', 'Replace a region', r.mode) + seg('point', 'At a point', r.mode) + '</span>';
    h += '</div>';
    if (!f.circular) {
      h += '<div style="font-size:.74rem;color:#8a7f72;margin-top:.35rem;">This sequence is linear, so its two ends are used. Choosing a site inside it needs a circular plasmid.</div>';
    } else if (r.mode === 'origin') {
      h += '<div style="font-size:.74rem;color:#8a7f72;margin-top:.35rem;line-height:1.45;">The insert goes where the plasmid\u2019s numbering starts (the end of the sequence joins the first insert, the start joins the last). To put it somewhere else, choose <b>Replace a region</b> (cut out a stretch, e.g. a dropout cassette) or <b>At a point</b>.</div>';
    } else if (r.mode === 'replace') {
      h += '<div style="display:flex;align-items:center;gap:.4rem;flex-wrap:wrap;margin-top:.4rem;font-size:.76rem;color:#4a4139;">Remove bases ' + inp('gbr-from', 'from', r.from, 'first', 84) + ' to ' + inp('gbr-to', 'to', r.to, 'last', 84) + '<span style="color:#8a7f72;font-size:.7rem;">of ' + fmt(L) + '</span>';
      h += '<button type="button" onclick="_gbrUseSel(\'replace\')" ' + (sel ? '' : 'disabled ') + 'title="' + (sel ? 'Use the stretch selected on the map' : 'Select a stretch on the map first') + '" style="padding:.22rem .55rem;font-size:.7rem;border:1px solid #4682B4;color:#4682B4;background:#fff;border-radius:3px;cursor:' + (sel ? 'pointer' : 'default') + ';opacity:' + (sel ? 1 : .45) + ';">Use map selection' + (sel ? ' (' + fmt(sel.start + 1) + '\u2013' + fmt(sel.end) + ')' : '') + '</button></div>';
      var fl = v._flist = featList(v);
      if (fl.length) h += '<div style="display:flex;align-items:center;gap:.4rem;flex-wrap:wrap;margin-top:.4rem;font-size:.76rem;color:#4a4139;">or replace a feature <select id="gbr-feat" onchange="_gbrPickFeature(this.value)" style="max-width:100%;padding:.25rem .3rem;border:1px solid #d5cec0;border-radius:3px;font-size:.76rem;background:#fff;"><option value="">choose\u2026</option>' + fl.map(function (x, i) { return '<option value="' + i + '">' + E(featLabel(x)) + '</option>'; }).join('') + '</select></div>';
      h += '<div style="font-size:.68rem;color:#8a7f72;margin-top:.2rem;">Both ends are removed (1-based, like the Features table). A first base larger than the last wraps past the end of the plasmid.</div>';
    } else {
      h += '<div style="display:flex;align-items:center;gap:.4rem;flex-wrap:wrap;margin-top:.4rem;font-size:.76rem;color:#4a4139;">Insert after base ' + inp('gbr-at', 'at', r.at, '0\u2013' + L, 90) + '<span style="color:#8a7f72;font-size:.7rem;">of ' + fmt(L) + '</span>';
      var fl2 = v._flist = featList(v);
      if (fl2.length) h += '<span style="color:#8a7f72;font-size:.7rem;">or</span><select id="gbr-pf" onchange="_gbrPickPoint(this.value)" style="max-width:100%;padding:.25rem .3rem;border:1px solid #d5cec0;border-radius:3px;font-size:.76rem;background:#fff;"><option value="">before / after a feature\u2026</option><optgroup label="Insert BEFORE">' + fl2.map(function (x, i) { return '<option value="b:' + i + '">' + E(featLabel(x)) + '</option>'; }).join('') + '</optgroup><optgroup label="Insert AFTER">' + fl2.map(function (x, i) { return '<option value="a:' + i + '">' + E(featLabel(x)) + '</option>'; }).join('') + '</optgroup></select>';
      if (sel) h += '<button type="button" onclick="_gbrUseSel(\'pointStart\')" style="padding:.22rem .55rem;font-size:.7rem;border:1px solid #4682B4;color:#4682B4;background:#fff;border-radius:3px;cursor:pointer;">Before the map selection</button><button type="button" onclick="_gbrUseSel(\'pointEnd\')" style="padding:.22rem .55rem;font-size:.7rem;border:1px solid #4682B4;color:#4682B4;background:#fff;border-radius:3px;cursor:pointer;">After the map selection</button>';
      h += '</div>';
    }
    h += '<div id="gbr-summary">' + summary(v) + '</div></div>';
    return h;
  }
  function styles() {
    if (document.getElementById('gbr-styles')) return;
    var st = document.createElement('style'); st.id = 'gbr-styles';
    st.textContent = '.gbr-rem{background:#f6dcd8;color:#8a2a1c}.gbr-cut{background:#fbecd0;color:#8a6d3b}#gbr-card input:focus{outline:2px solid #5b7a5e;outline-offset:0}@media (max-width:640px){#gbr-card button{min-height:34px}#gbr-card input,#gbr-card select{min-height:34px;font-size:16px}}';
    document.head.appendChild(st);
  }
  function decorate(h) {
    styles();
    var v = vec();
    var sel = (_cl.parsed && !(v && sameSource(v))) ? selection() : null;
    if (sel && String(_cl.parsed.topology || '').toLowerCase() !== 'linear') {
      var tag = '>Use as Vector</button>', i = h.indexOf(tag);
      if (i >= 0) h = h.slice(0, i + tag.length) + '<button onclick="_gbrUseAsVecReplace()" style="padding:.25rem .55rem;font-size:.7rem;font-weight:600;color:#5b7a5e;border:1px solid #5b7a5e;border-radius:3px;background:#fff;cursor:pointer;" title="Use this plasmid as the vector and remove the stretch selected on the map">Use as Vector, replace selection</button>' + h.slice(i + tag.length);
    }
    if (v && v.region) {                                           // the chip next to "Vector (backbone)": say it is a part of the plasmid
      var chipTail = ' (' + v.seq.length + ' bp)</span>', ci = h.indexOf(chipTail);
      if (ci >= 0) h = h.slice(0, ci) + ' (' + fmt(v.seq.length) + ' of ' + fmt(v.region.plasmid_length) + ' bp)</span>' + h.slice(ci + chipTail.length);
    }
    if (v && v.seq) {
      var mark = 'Insert Fragments</div>', j = h.indexOf(mark), k = j >= 0 ? h.lastIndexOf('<div', j) : -1;
      if (k >= 0) h = h.slice(0, k) + panel(v) + h.slice(k);
    }
    return h;
  }

  /* ---- actions ---- */
  var timer = null;
  function refresh() {
    var el = document.getElementById('gbr-summary'); if (el && vec()) el.innerHTML = summary(vec());
    try { if (typeof _seqVizForceRefresh === 'function' && document.getElementById('cl-seqviz-mount')) { _seqVizForceRefresh(); _clRenderSeqViz(); } } catch (e) { /* the map just stays as it was */ }   // redraw the map only: replacing the panel would lose the cursor
  }
  window._gbrApi = { full: full, apply: apply, sig: designSig, parts: designParts };
  window._gbrMode = function (m) {
    var v = vec(); if (!v) return; full(v); var r = v._rin, sel = selection();
    r.mode = m;
    if (m === 'replace' && !r.from && !r.to && sel && sameSource(v)) { r.from = String(sel.start + 1); r.to = String(sel.end); }
    if (m === 'point' && !r.at && sel && sameSource(v)) r.at = String(sel.start);
    apply(v).then(function () { _clRender(); }); _clRender();
  };
  window._gbrInput = function (field, value) {
    var v = vec(); if (!v) return; full(v); v._rin[field] = value; v.region = null; v._rbusy = true; v._rdirty = true; v._rerr = ''; v._rmsg = '';
    clearTimeout(timer); timer = setTimeout(function () { apply(v).then(refresh); refresh(); }, 350);
    refresh();
  };
  /* Leaving a field fires `change` BEFORE the click on whatever was tapped (e.g. Design). Re-rendering the panel here would replace
     that button between the press and the release and swallow the click, so only the summary and the map are refreshed. */
  window._gbrCommit = function () { var v = vec(); if (!v) return; clearTimeout(timer); apply(v).then(refresh); refresh(); };
  window._gbrUseSel = function (which) {
    var v = vec(), s = selection(); if (!v || !s) { if (typeof toast === 'function') toast('Select a stretch on the map first', true); return; }
    full(v); var r = v._rin;
    if (which === 'replace') { r.mode = 'replace'; r.from = String(s.start + 1); r.to = String(s.end); }
    else { r.mode = 'point'; r.at = String(which === 'pointStart' ? s.start : s.end); }
    apply(v).then(function () { _clRender(); }); _clRender();
  };
  window._gbrPickFeature = function (i) {
    var v = vec(); if (!v || i === '' || !v._flist || !v._flist[+i]) return; var f = v._flist[+i], r = v._rin;
    r.mode = 'replace'; r.from = String(f.from); r.to = String(f.to); apply(v).then(function () { _clRender(); }); _clRender();
  };
  window._gbrPickPoint = function (val) {
    var v = vec(); if (!v || !val || !v._flist) return; var m = String(val).split(':'), f = v._flist[+m[1]]; if (!f) return;
    var r = v._rin; r.mode = 'point'; r.at = String(m[0] === 'b' ? f.from - 1 : f.to); apply(v).then(function () { _clRender(); }); _clRender();
  };
  window._gbrUseAsVecReplace = function () {
    var s = selection(); if (!s) { if (typeof toast === 'function') toast('Select a stretch on the map first', true); return; }
    _adGibsonUseAsVec(); var v = vec(); if (!v) return; full(v);
    v._rin.mode = 'replace'; v._rin.from = String(s.start + 1); v._rin.to = String(s.end);
    apply(v).then(function () { _clRender(); }); _clRender();
  };

  /* ---- never design against a missing, half-typed or out-of-date site ---- */
  function guard(orig) {
    return function () {
      var self = this, args = arguments, v = vec();
      if (v && v._rin && v._rin.mode !== 'origin') {
        clearTimeout(timer);
        var go = function () { if (v._rerr || !v.region) { if (typeof toast === 'function') toast(v._rerr || v._rmsg || 'Set where the insert goes first (or choose \u201cAt origin\u201d)', true); _clRender(); return; } return orig.apply(self, args); };
        if (v._rdirty || (!v.region && !v._rerr && !v._rmsg)) return apply(v).then(go);   // typed but not worked out yet: do it now
        if (v._rbusy && v._rp) return v._rp.then(go);                                      // already being worked out: wait for that, do not ask again
        return go();
      }
      return orig.apply(self, args);
    };
  }

  /* ---- the result ---- */
  function resultCard(r) {
    var g = r.vector_region, nm = g.name || 'vector', insLen = r.product_length - (g.plasmid_length - g.removed_len), shift = insLen - g.removed_len;
    var h = '<div style="border:1px solid #d5cec0;border-left:3px solid #5b7a5e;border-radius:5px;padding:.45rem .7rem;margin-bottom:.5rem;background:#f6f9f6;font-size:.78rem;color:#4a4139;line-height:1.5;">';
    h += '<b>Where it goes:</b> ' + (g.removed_len ? 'replaces bases ' + fmt(g.start + 1) + '\u2013' + fmt(g.end) + ' of ' + E(nm) + ' (' + fmt(g.removed_len) + ' bp) with ' + fmt(insLen) + ' bp' : 'inserted after base ' + fmt(g.start) + ' of ' + E(nm) + ' (' + fmt(insLen) + ' bp)');
    if (g.product_numbering === 'original') h += ' \u2192 ' + fmt(r.product_length) + ' bp product, original numbering kept' + (shift ? ' (everything after the site shifts ' + (shift > 0 ? '+' : '\u2212') + fmt(Math.abs(shift)) + ' bp)' : '') + '.';
    else h += ' \u2192 ' + fmt(r.product_length) + ' bp product, numbered from base ' + fmt(g.vector_start + 1) + ' (the region spans the origin).';
    var nw = (g.warnings || []).length;
    if (nw) h += ' <span style="font-size:.72rem;color:#8a6d3b;">\u26a0\ufe0f ' + nw + ' note' + (nw === 1 ? '' : 's') + ' about removed or cut features are in the panel above.</span>';
    return h + '</div>';
  }
  function reusableNote() { return '<div style="font-size:.74rem;color:#6b6054;margin-bottom:.5rem;padding:.35rem .6rem;border:1px solid #e8e2d8;border-radius:5px;background:#faf8f4;">\u267b\ufe0f <b>Reusable vector:</b> its primers carry no overlap tails, so one vector PCR serves every insert. The overlaps are on the insert primers.</div>'; }
  function tidyWarnings(ws) {                                        // the removed-region notes are already in the panel above; drop repeats
    var seen = {}, out = [];
    (ws || []).forEach(function (w) { if (/^The removed region (cuts through|deletes)/.test(w) || seen[w]) return; seen[w] = 1; out.push(w); });
    return out;
  }

  /* the combinatorial design: every combination uses the same cut vector, so say where the inserts go once */
  function comboCard(r, c) {
    var lens = c.combinations.map(function (x) { return x.product_length; }).filter(function (n) { return n > 0; }), lo = Math.min.apply(null, lens), hi = Math.max.apply(null, lens);
    var h = '<div style="border:1px solid #d5cec0;border-left:3px solid #5b7a5e;border-radius:5px;padding:.5rem .7rem;margin-bottom:.6rem;background:#f6f9f6;font-size:.78rem;color:#4a4139;line-height:1.5;">';
    h += '<b>Where the inserts go in ' + E(r.name || 'the vector') + ':</b> ' + (r.removed_len ? 'every combination replaces bases ' + fmt(r.start + 1) + '\u2013' + fmt(r.end) + ' (' + fmt(r.removed_len) + ' bp)' : 'every combination is inserted after base ' + fmt(r.start)) + '.<br>';
    h += '<span style="font-size:.72rem;color:#6b6054;">The vector is cut the same way for all ' + c.combinations.length + ' combinations (Fwd primer anneals from base ' + fmt(r.vector_start + 1) + ' \u2192, Rev up to base ' + fmt(r.vector_end) + ' \u2190); only the primer tails differ with each insert option. ' +
      (r.wraps ? 'The region spans the origin, so products are numbered from the first kept base.' : 'Each product keeps the plasmid\u2019s own numbering') + ' (' + (lo === hi ? fmt(lo) : fmt(lo) + '\u2013' + fmt(hi)) + ' bp).</span></div>';
    return h;
  }

  /* ---- the map: show the region ---- */
  function mapHighlights() {
    try {
      var v = vec(); if (!v || !v.region || !_cl.parsed || !sameSource(v)) return [];
      var r = v.region, L = r.plasmid_length;
      if (!r.removed_len) { var a = Math.max(0, r.start - 1), b = Math.min(L, r.start + 1); return b > a ? [{ start: a, end: b, color: '#f1c40f' }] : []; }
      return r.wraps ? [{ start: r.start, end: L, color: '#e74c3c' }, { start: 0, end: r.end, color: '#e74c3c' }] : [{ start: r.start, end: r.end, color: '#e74c3c' }];
    } catch (e) { return []; }
  }
  function addHL(props) {
    try {
      var hl = mapHighlights(); if (!props || !hl.length) return props;
      var p2 = {}; for (var k in props) p2[k] = props[k];
      p2.highlights = (props.highlights || []).concat(hl); return p2;
    } catch (e) { return props; }
  }
  function hookViewer() {
    var sv = window.seqviz; if (!sv || sv.__gbrHooked) return;
    try {
      if (typeof sv.Viewer === 'function') { var o = sv.Viewer; sv.Viewer = function (el, props) { return o.call(this, el, addHL(props)); }; }
      if (typeof sv.SeqViz === 'function' && window.React) { var O = sv.SeqViz; sv.SeqViz = function (props) { return window.React.createElement(O, addHL(props)); }; }
      sv.__gbrHooked = true;
    } catch (e) { /* the map just will not show the region */ }
  }

  /* ---- wire it in ---- */
  var needs = ['_clRenderGibsonTab', '_clRenderAssemblyResult', '_adGibsonDesign', '_adGibsonDesignCombo', '_seqVizFP', '_clRenderSeqViz'];
  var missing = needs.filter(function (n) { return typeof window[n] !== 'function'; });
  if (missing.length) { if (window.console) console.warn('gibson-region: not installed, missing ' + missing.join(', ')); return; }
  var oTab = _clRenderGibsonTab;
  _clRenderGibsonTab = function () {
    var g = G(), saved = { r: g.result, c: g.comboResult }, note = '';
    try {
      var stale = (g.result || g.comboResult) && g._rsig !== undefined && g._rsig !== designSig();
      if (stale) { note = staleNote(); g.result = null; g.comboResult = null; }
      else if (g.useBins && g.bins && g.bins.length) g.result = null; else g.comboResult = null;       // single OR combinatorial, not both
    } catch (e) { /* show everything */ }
    var h; try { h = oTab.apply(this, arguments); } finally { g.result = saved.r; g.comboResult = saved.c; }
    try { h = decorate(h); } catch (e) { if (window.console) console.warn('gibson-region:', e && e.message ? e.message : e); }
    return h + note;
  };
  var oRes = _clRenderAssemblyResult;
  _clRenderAssemblyResult = function (r, mode) {
    var r2 = r;
    if (mode === 'gibson' && r && r.warnings) { r2 = {}; for (var k in r) r2[k] = r[k]; r2.warnings = tidyWarnings(r.warnings); }
    var h = oRes.call(this, r2, mode);
    try {
      if (mode === 'gibson' && r) {
        var v = vec(), pieces = (r.vector_region ? resultCard(r) : '') + (v && v.no_overlap ? reusableNote() : '');
        if (pieces) { var open = '<div style="margin-top:.8rem;">'; h = h.indexOf(open) === 0 ? open + pieces + h.slice(open.length) : pieces + h; }
      }
    } catch (e) { /* result still shows */ }
    return h;
  };
  if (typeof window._clRenderGibsonComboResult === 'function') {
    var oCombo = _clRenderGibsonComboResult;
    _clRenderGibsonComboResult = function () {
      var h = oCombo.apply(this, arguments);
      try { var v = vec(), c = G().comboResult; if (v && v.region && c && c.combinations && c.combinations.length) h = comboCard(v.region, c) + h; } catch (e) { /* the results still show */ }
      return h;
    };
  }
  /* remember what each design was made from, at the moment it really starts (after any wait for the site to be worked out) */
  function rec(orig) { return function () { var g = G(), parts = designParts(), r = orig.apply(this, arguments); if (g.designing) { g._rparts = parts; g._rsig = JSON.stringify(parts); } return r; }; }
  _adGibsonDesign = guard(rec(_adGibsonDesign)); _adGibsonDesignCombo = guard(rec(_adGibsonDesignCombo));
  if (typeof _clRenderOrderSheet === 'function') {                    // the order sheet is long and rarely needed straight away: closed until you open it
    var oOS = _clRenderOrderSheet;
    _clRenderOrderSheet = function (os) {
      var h = oOS.apply(this, arguments);
      return '<details ' + (G()._osOpen ? 'open ' : '') + 'ontoggle="_cl.ad.gibson._osOpen=this.open" style="margin-top:.5rem;"><summary style="cursor:pointer;font-size:.78rem;color:#5b7a5e;font-weight:600;padding:.4rem .1rem;">\uD83D\uDCCB Order sheet: ' + (os ? os.length : 0) + ' parts (names, types, save to library)</summary>' + h + '</details>';
    };
  }
  window._adGibsonDesign = _adGibsonDesign; window._adGibsonDesignCombo = _adGibsonDesignCombo;
  var oFP = _seqVizFP; _seqVizFP = function () { var s = oFP.apply(this, arguments), v = vec(); return s + (v && v.region ? '|gbr:' + v.region.start + '-' + v.region.end + (sameSource(v) ? 'm' : '') : ''); };
  var oRSV = _clRenderSeqViz; _clRenderSeqViz = function () { hookViewer(); return oRSV.apply(this, arguments); };
})();
/* END (gibson-region) */


/* BEGIN (kld-pin) */
/* ── KLD: keep ONE primer fixed (kld-pin) ──────────────────────────────────────────────────────────────────────────────
   For "one reverse, a different forward for each insert": after a KLD design press "Keep this reverse" (or forward). From then on
   Design leaves that primer exactly as it is and redesigns only the other one for whatever insert is in the box
   (POST /api/cloning/design-kld-fixed). A kept reverse that carries insert bases (the designer sometimes splits the insert) needs
   new inserts to start with those bases: the page says so when it refuses. "Annealing-only reverse" designs a reverse with NO insert
   bases, which fits every insert. Separate from the older position "Lock" buttons, which only freeze Start/End.
   Works by wrapping _clRenderKLDResult, _clRenderKLDMode and _pdKldDesign. */
(function () {
  function E(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function K() { return _cl.pd.kld; }
  function strip(p) { var o = {}; for (var k in p) if (k !== 'alternatives') o[k] = p[k]; return o; }
  function errText(e) { var m = (e && e.message) ? e.message : String(e); try { var j = JSON.parse(m); if (j && j.detail) return typeof j.detail === 'string' ? j.detail : JSON.stringify(j.detail); } catch (x) {} return m; }
  function sideName(s) { return s === 'rev' ? 'reverse' : 'forward'; }
  function seqHtml(p) {
    var t = p.tail || '', f = p.full_seq || '';
    return '<span style="font-family:ui-monospace,Menlo,Consolas,monospace;font-size:.72rem;overflow-wrap:anywhere;">5\u2032-<span style="color:#8a7f72;">' + E(f.slice(0, t.length)) + '</span><b>' + E(f.slice(t.length)) + '</b>-3\u2032</span>';
  }
  var BTN = 'padding:.25rem .6rem;font-size:.72rem;border-radius:4px;cursor:pointer;';
  function pinBtn(side, label, on) { return '<button type="button" onclick="_kldPin(\'' + side + '\')" style="' + BTN + 'color:' + (side === 'rev' ? '#8e44ad' : '#2980b9') + ';border:1px solid ' + (side === 'rev' ? '#8e44ad' : '#2980b9') + ';background:#fff;" title="Leave this ' + sideName(side) + ' primer exactly as it is; only the other primer is redesigned when you change the insert">\uD83D\uDCCC ' + label + '</button>'; }

  window._kldPin = function (side) {
    var k = K(), r = k.result; if (!r) return;
    var p = _pdKldGetSelected(side); if (!p) return;
    k.pin = { side: side, primer: strip(p), plasmid: _cl.parsed && _cl.parsed.name };
    if (side === 'rev') k.startPos = String(r.start_used); else k.endPos = String(r.end_used);
    k.optimize = false; k.exhaustive = false;
    var n = side === 'rev' ? (p.tail || '').length : (p.tail || '').length;
    if (typeof toast === 'function') toast('The ' + sideName(side) + ' primer is now fixed.' + (n ? ' It carries ' + n + ' insert bases, so new inserts must ' + (side === 'rev' ? 'start' : 'end') + ' with them.' : ' It carries no insert bases, so it fits any insert.'));
    _clRender();
  };
  window._kldPlain = function (side) {                       // design an annealing-only primer on this side and keep it
    var k = K(); if (!_cl.parsed) { if (typeof toast === 'function') toast('Load a plasmid first', true); return; }
    k.pin = { side: side, primer: null, plasmid: _cl.parsed.name }; k.optimize = false; k.exhaustive = false; _pdKldDesign();
  };
  window._kldUnpin = function () { K().pin = null; _clRender(); };

  /* ---- design: while a primer is fixed, only the other one is designed ---- */
  var oDesign = _pdKldDesign;
  _pdKldDesign = function () {
    var k = K(), pin = k.pin;
    if (!pin) return oDesign.apply(this, arguments);
    if (!_cl.parsed) { if (typeof toast === 'function') toast('Load a plasmid first', true); return; }
    if (pin.plasmid && _cl.parsed.name && pin.plasmid !== _cl.parsed.name) { if (typeof toast === 'function') toast('The fixed primer belongs to ' + pin.plasmid + ', so it was released', true); k.pin = null; _clRender(); return; }
    var L = _cl.parsed.length, s = parseInt(k.startPos, 10), e = parseInt(k.endPos || k.startPos, 10);
    if (isNaN(s) || s < 0 || s >= L) { toast('Enter a valid Start Position', true); return; }
    if (isNaN(e) || e < 0 || e >= L) { toast('Enter a valid End Position', true); return; }
    k.designing = true; k.result = null; k._lastError = null; k.selectedFwdIdx = 0; k.selectedRevIdx = 0; _clRender();
    api('POST', '/api/cloning/design-kld-fixed', {
      template_seq: _cl.parsed.sequence || _cl.parsed.seq, insert_seq: _clCleanSeq(k.insertSeq || ''), start_pos: s, end_pos: e,
      fixed_side: pin.side === 'rev' ? 'reverse' : 'forward', fixed_primer: pin.primer,
      annealing_tm_target: parseInt(k.tmTarget, 10) || 62, max_primer_length: parseInt(k.maxLen, 10) || 60, mg_conc: parseFloat(k.mgConc) || 1.5, criteria: _pdCriteriaPayload()
    }).then(function (data) {
      k.designing = false; k.result = data;
      if (!pin.primer) { pin.primer = strip(pin.side === 'rev' ? data.reverse : data.forward); if (pin.side === 'rev') k.startPos = String(data.start_used); else k.endPos = String(data.end_used); }
      _clRender(); setTimeout(function () { _clRenderSeqViz(); }, 50);
    }).catch(function (err) {
      k.designing = false; k._lastError = errText(err); if (typeof toast === 'function') toast(k._lastError, true); _clRender();
    });
  };
  window._pdKldDesign = _pdKldDesign;

  /* ---- what you see ---- */
  var oRes = _clRenderKLDResult;
  _clRenderKLDResult = function (r) {
    var h = oRes.apply(this, arguments);
    try {
      var k = K(), row = '<div style="display:flex;align-items:center;gap:.4rem;flex-wrap:wrap;margin:0 0 .6rem;padding:.4rem .6rem;border:1px solid #d5cec0;border-radius:5px;background:#faf8f4;font-size:.74rem;color:#4a4139;">';
      if (r && r.pinned) {
        row += '<span>\uD83D\uDCCC The <b>' + sideName(k.pin ? k.pin.side : (r.pinned === 'reverse' ? 'rev' : 'fwd')) + '</b> primer is fixed and unchanged. Change the insert and press Design: only the other primer is redesigned.</span>' +
          '<button type="button" onclick="_kldUnpin()" style="' + BTN + 'color:#c0392b;border:1px solid #e8b4b0;background:#fff;">Release it</button>';
      } else if (r && r.forward && r.reverse) {
        var f = _pdKldGetSelected('fwd') || r.forward, v = _pdKldGetSelected('rev') || r.reverse, nR = (v.tail || '').length, nF = (f.tail || '').length;
        row += '<span><b>Different inserts, same primer?</b> Keep one primer fixed and only the other is redesigned for each new insert.</span>' + pinBtn('rev', 'Keep this reverse') + pinBtn('fwd', 'Keep this forward') +
          '<span style="flex-basis:100%;font-size:.68rem;color:#8a7f72;">This reverse ' + (nR ? 'carries ' + nR + ' insert bases, so new inserts must start with them.' : 'carries no insert bases: it fits any insert.') + ' This forward ' + (nF ? 'carries ' + nF + ' insert bases (the end of the insert).' : 'carries no insert bases.') + '</span>';
      } else row = '';
      if (row) h = row + '</div>' + h;
    } catch (e) { /* the result still shows */ }
    return h;
  };
  var oMode = _clRenderKLDMode;
  _clRenderKLDMode = function () {
    var h = oMode.apply(this, arguments);
    try {
      var k = K(), box = '';
      if (k.pin) {
        var p = k.pin.primer, nm = sideName(k.pin.side);
        box = '<div style="margin:0 0 .6rem;padding:.45rem .65rem;border:1px solid ' + (k.pin.side === 'rev' ? '#8e44ad' : '#2980b9') + ';border-radius:5px;background:#faf8f4;font-size:.76rem;color:#4a4139;">' +
          '<div style="display:flex;align-items:center;gap:.5rem;flex-wrap:wrap;"><b>\uD83D\uDCCC Fixed ' + nm + ' primer</b>' + (p ? '' : '<span style="color:#8a7f72;">(an annealing-only one will be designed with the next Design)</span>') +
          '<button type="button" onclick="_kldUnpin()" style="' + BTN + 'margin-left:auto;color:#c0392b;border:1px solid #e8b4b0;background:#fff;">Release</button></div>' +
          (p ? '<div style="margin-top:.25rem;">' + seqHtml(p) + ' <span style="color:#8a7f72;font-size:.7rem;">(' + (p.full_seq || '').length + ' nt' + ((p.tail || '').length ? ', carries ' + p.tail.length + ' insert bases' : ', annealing only') + ')</span></div>' : '') +
          '<div style="margin-top:.2rem;font-size:.7rem;color:#8a7f72;">Type a new insert and press Design: only the ' + (k.pin.side === 'rev' ? 'forward' : 'reverse') + ' primer is redesigned. ' + (k.pin.side === 'rev' ? 'Start' : 'End') + ' stays at the fixed primer\u2019s position.</div></div>';
      } else {
        box = '<div style="display:flex;align-items:center;gap:.4rem;flex-wrap:wrap;margin:0 0 .6rem;font-size:.72rem;color:#8a7f72;">Reuse a primer across inserts: ' +
          '<button type="button" onclick="_kldPlain(\'rev\')" style="' + BTN + 'color:#8e44ad;border:1px solid #8e44ad;background:#fff;" title="Design a reverse that carries no insert bases and keep it: every insert then goes on its own forward primer">\uD83D\uDCCC Annealing-only reverse</button>' +
          '<button type="button" onclick="_kldPlain(\'fwd\')" style="' + BTN + 'color:#2980b9;border:1px solid #2980b9;background:#fff;" title="Design a forward that carries no insert bases and keep it: every insert then goes on its own reverse primer">\uD83D\uDCCC Annealing-only forward</button></div>';
      }
      var i = h.indexOf('</p>'); h = i >= 0 ? h.slice(0, i + 4) + box + h.slice(i + 4) : box + h;
    } catch (e) { /* the panel still shows */ }
    return h;
  };
})();
/* END (kld-pin) */


/* BEGIN (gibson-tools) */
/* ── Gibson: run an assembly check, and keep designs (gibson-tools) ────────────────────────────────────────────────────
   * "Run assembly check" under a design: runs the designed primers on the templates in silico (PCR), assembles the products with the
     app's Gibson simulator and says whether they join into exactly the designed product, with the overlap at each junction.
     (POST /api/cloning/gibson-check; nothing is stored.)
   * "Save design": keeps the whole design (vector, insertion site, inserts, settings and the result) on the server, so you can close
     the tab, come back on another device, load it and run the check again. Saved designs are listed above the vector.
   * An unsaved draft is also kept in this browser; if you reopen the page with nothing set up you are offered to restore it.
   Works by wrapping _clRenderGibsonTab and _clRenderAssemblyResult. */
(function () {
  var DRAFT = 'labnotes_gibson_draft';
  function E(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function fmt(n) { return Number(n).toLocaleString(); }
  function G() { return _cl.ad.gibson; }
  function GT() { var g = G(); if (!g._gt) g._gt = { name: '', id: null, list: null, open: false, msg: '' }; return g._gt; }
  function errText(e) { var m = (e && e.message) ? e.message : String(e); try { var j = JSON.parse(m); if (j && j.detail) return typeof j.detail === 'string' ? j.detail : JSON.stringify(j.detail); } catch (x) {} return m; }
  function toast2(m, bad) { if (typeof toast === 'function') toast(m, !!bad); }
  function api2() { return window._gbrApi || null; }
  function isStale() { var g = G(), a = api2(); return !!(a && (g.result || g.comboResult) && g._rsig !== undefined && g._rsig !== a.sig()); }
  function slimAnn(list) { return (list || []).map(function (a) { var o = { name: a.name, start: a.start, end: a.end, direction: a.direction, color: a.color, type: a.type }; if (a.parts && a.parts.length > 1) o.parts = a.parts; return o; }); }
  function fragSnap(f) { return { name: f.name, seq: f.seq, annotations: slimAnn(f.annotations), no_overlap: !!f.no_overlap, remove_stop: !!f.remove_stop, remove_start: !!f.remove_start, gblock: !!f.gblock }; }
  function slimResult(r) {                                           // keep it saveable: a few alternatives per primer are enough
    var c = JSON.parse(JSON.stringify(r));
    (c.primers || []).forEach(function (p) { if (p && p.alternatives) p.alternatives = p.alternatives.slice(0, 6); });
    (c.junctions || []).forEach(function (j) { ['fwd_primer', 'rev_primer'].forEach(function (k) { if (j[k] && j[k].alternatives) j[k].alternatives = j[k].alternatives.slice(0, 6); }); });
    return c;
  }

  function styles() {
    if (document.getElementById('gt-styles')) return;
    var st = document.createElement('style'); st.id = 'gt-styles';
    st.textContent = '@media (max-width:640px){.gt-b{min-height:34px}#gt-name{min-height:34px;font-size:16px}}';
    document.head.appendChild(st);
  }

  /* ---- snapshot / restore ---- */
  function snapshot(withResult) {
    var g = G(), v = g.vector, s = { v: 1, vector: null, fragments: (g.fragments || []).map(fragSnap), useBins: !!g.useBins, overlapLen: g.overlapLen, tmTarget: g.tmTarget,
      bins: (g.bins || []).map(function (b) { return { name: b.name, fragments: (b.fragments || []).map(fragSnap) }; }) };
    if (v) {
      var f = v._full || { seq: v.seq, annotations: v.annotations || [], circular: true };
      s.vector = { name: v.name, sourceId: v._sourceId || null, no_overlap: !!v.no_overlap, full: { seq: f.seq, annotations: slimAnn(f.annotations), circular: f.circular !== false }, rin: v._rin ? { mode: v._rin.mode, from: v._rin.from, to: v._rin.to, at: v._rin.at } : null };
    }
    if (withResult && !isStale()) { if (g.result) { s.result = slimResult(g.result); s.sig = g._rsig; } if (g.comboResult) { s.comboResult = slimResult(g.comboResult); s.sig = g._rsig; } }
    return s;
  }
  function isEmpty() { var g = G(); return !g.vector && !(g.fragments || []).length && !(g.bins || []).length; }
  async function restore(s) {
    var g = G(), a = api2();
    g.result = null; g.comboResult = null; g.orderSheet = null; g._check = null; g._rsig = undefined; g._rparts = undefined;
    g.fragments = (s.fragments || []).map(function (f) { return JSON.parse(JSON.stringify(f)); });
    g.useBins = !!s.useBins; g.bins = (s.bins || []).map(function (b) { return JSON.parse(JSON.stringify(b)); });
    if (s.overlapLen) g.overlapLen = s.overlapLen; if (s.tmTarget) g.tmTarget = s.tmTarget;
    g.vector = null;
    if (s.vector) {
      var sv = s.vector; g.vector = { name: sv.name, seq: sv.full.seq, annotations: JSON.parse(JSON.stringify(sv.full.annotations || [])), _sourceId: sv.sourceId, no_overlap: !!sv.no_overlap };
      if (a) { a.full(g.vector); if (g.vector._full) g.vector._full.circular = sv.full.circular !== false; if (sv.rin && sv.rin.mode && sv.rin.mode !== 'origin') { g.vector._rin = sv.rin; try { await a.apply(g.vector); } catch (e) { /* shows its own message */ } } }
    }
    if (a && s.sig && (s.result || s.comboResult) && a.sig() === s.sig) {            // the result still belongs to exactly this setup
      g.result = s.result || null; g.comboResult = s.comboResult || null; g._rsig = s.sig; g._rparts = JSON.parse(s.sig);
    }
    _clRender();
  }

  /* ---- a draft in this browser ---- */
  var dTimer = null;
  function saveDraft() {
    try {
      if (isEmpty()) return;
      localStorage.setItem(DRAFT, JSON.stringify({ at: Date.now(), snap: snapshot(true) }));
    } catch (e) { /* storage full or blocked: the saved designs still work */ }
  }
  function scheduleDraft() { clearTimeout(dTimer); dTimer = setTimeout(saveDraft, 600); }
  function readDraft() { try { var d = JSON.parse(localStorage.getItem(DRAFT) || 'null'); return d && d.snap ? d : null; } catch (e) { return null; } }
  window._gtRestoreDraft = function () { var d = readDraft(); if (d) restore(d.snap); };
  window._gtDiscardDraft = function () { try { localStorage.removeItem(DRAFT); } catch (e) {} _clRender(); };

  /* ---- saved designs ---- */
  function when(s) { return s ? String(s).slice(0, 16).replace('T', ' ') : ''; }
  async function refreshList() { try { GT().list = (await api('GET', '/api/cloning/gibson-designs')).designs || []; } catch (e) { GT().list = []; GT().msg = errText(e); } }
  window._gtSet = function (k, v) { GT()[k] = v; };
  window._gtToggle = async function () { var t = GT(); t.open = !t.open; if (t.open) { t.msg = ''; await refreshList(); } _clRender(); };
  window._gtSave = async function () {
    var t = GT(), g = G(), v = g.vector;
    if (isEmpty()) { toast2('Nothing to save yet: set a vector and add an insert', true); return; }
    var name = (t.name || '').trim() || (((v && v.name) || 'design') + ' + ' + ((g.fragments || []).map(function (f) { return f.name; }).slice(0, 2).join(', ') || 'inserts'));
    var body = { name: name, data: snapshot(true) }; if (t.id && t.loadedName === name) body.id = t.id;
    try { var r = await api('POST', '/api/cloning/gibson-designs', body); t.id = r.id; t.name = name; t.loadedName = name; t.msg = 'Saved \u201c' + name + '\u201d.'; toast2('Saved \u201c' + name + '\u201d'); await refreshList(); }
    catch (e) { t.msg = errText(e); toast2(t.msg, true); }
    _clRender();
  };
  window._gtLoad = async function (id, thenCheck) {
    var t = GT();
    try { var d = await api('GET', '/api/cloning/gibson-designs/' + id); await restore(d.data); var t2 = GT(); t2.id = d.id; t2.name = d.name; t2.loadedName = d.name; t2.open = false; t2.msg = 'Loaded \u201c' + d.name + '\u201d.'; _clRender(); if (thenCheck) { if (G().result) window._gtCheck(); else toast2('This design was saved without a result: press Design Gibson Assembly first', true); } }
    catch (e) { t.msg = errText(e); toast2(t.msg, true); _clRender(); }
  };
  window._gtDelete = async function (id, name) {
    if (!confirm('Delete the saved design \u201c' + name + '\u201d?')) return;
    try { await api('DELETE', '/api/cloning/gibson-designs/' + id); if (GT().id === id) GT().id = null; await refreshList(); } catch (e) { GT().msg = errText(e); }
    _clRender();
  };
  function bar() {
    styles(); var t = GT(), n = t.list ? t.list.length : null, d = isEmpty() ? readDraft() : null, h = '';
    if (d) {
      var s = d.snap, nm = (s.vector && s.vector.name) || 'design', ni = (s.fragments || []).length + (s.useBins ? (s.bins || []).length : 0);
      h += '<div style="display:flex;align-items:center;gap:.5rem;flex-wrap:wrap;margin:0 0 .5rem;padding:.45rem .65rem;border:1px solid #d5cec0;border-radius:5px;background:#fffbea;font-size:.76rem;color:#4a4139;">\u21ba Your last design (' + E(nm) + ', ' + ni + ' insert' + (ni === 1 ? '' : 's') + (s.result ? ', with its result' : '') + ', ' + E(new Date(d.at).toLocaleString()) + ') was kept in this browser.' +
        '<button type="button" class="gt-b" onclick="_gtRestoreDraft()" style="padding:.25rem .6rem;font-size:.72rem;font-weight:600;color:#fff;background:#5b7a5e;border:none;border-radius:4px;cursor:pointer;">Restore it</button>' +
        '<button type="button" class="gt-b" onclick="_gtDiscardDraft()" style="padding:.25rem .6rem;font-size:.72rem;color:#8a7f72;border:1px solid #d5cec0;border-radius:4px;background:#fff;cursor:pointer;">Discard</button></div>';
    }
    h += '<div id="gt-bar" style="margin:0 0 .6rem;border:1px solid #d5cec0;border-radius:5px;padding:.4rem .65rem;background:#faf8f4;"><div style="display:flex;align-items:center;gap:.4rem;flex-wrap:wrap;font-size:.76rem;color:#4a4139;">' +
      '<span style="font-size:.68rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;">\uD83D\uDCBE Designs</span>' +
      '<input id="gt-name" type="text" value="' + E(t.name) + '" placeholder="name this design" oninput="_gtSet(\'name\',this.value)" onkeydown="if(event.key===\'Enter\'){_gtSave();}" style="flex:1 1 150px;min-width:0;padding:.25rem .4rem;border:1px solid #d5cec0;border-radius:3px;font-size:.78rem;box-sizing:border-box;">' +
      '<button type="button" class="gt-b" onclick="_gtSave()" style="padding:.25rem .65rem;font-size:.72rem;font-weight:600;color:#fff;background:#5b7a5e;border:none;border-radius:4px;cursor:pointer;">' + (t.id && t.loadedName === (t.name || '').trim() ? 'Update' : 'Save') + '</button>' +
      '<button type="button" class="gt-b" onclick="_gtToggle()" style="padding:.25rem .65rem;font-size:.72rem;color:#4682B4;border:1px solid #4682B4;border-radius:4px;background:#fff;cursor:pointer;">Saved' + (n != null ? ' (' + n + ')' : '') + (t.open ? ' \u25b2' : ' \u25bc') + '</button></div>';
    if (t.msg) h += '<div style="font-size:.72rem;color:#6b6054;margin-top:.3rem;">' + E(t.msg) + '</div>';
    if (t.open) {
      h += '<div style="margin-top:.4rem;">';
      if (!t.list || !t.list.length) h += '<div style="font-size:.74rem;color:#8a7f72;padding:.3rem 0;">No saved designs yet. Set one up, give it a name and press Save.</div>';
      else t.list.forEach(function (d) {
        var sm = d.summary || {}, line = (sm.vector ? E(sm.vector) : '') + (sm.inserts && sm.inserts.length ? ' + ' + sm.inserts.map(E).join(', ') : '') + (sm.bin_options ? ' + ' + sm.bin_options + ' bin options' : '') + (sm.product_length ? ' \u00b7 ' + fmt(sm.product_length) + ' bp' : '') + ' \u00b7 ' + E(when(d.updated));
        h += '<div style="display:flex;align-items:center;gap:.4rem;flex-wrap:wrap;padding:.35rem 0;border-top:1px solid #ece6db;"><span style="flex:1 1 180px;min-width:0;overflow-wrap:anywhere;font-size:.76rem;"><b>' + E(d.name) + '</b><br><span style="font-size:.7rem;color:#8a7f72;">' + line + '</span></span>' +
          '<button type="button" class="gt-b" onclick="_gtLoad(' + d.id + ')" style="padding:.22rem .55rem;font-size:.7rem;color:#5b7a5e;border:1px solid #5b7a5e;border-radius:4px;background:#fff;cursor:pointer;">Load</button>' +
          (sm.has_result ? '<button type="button" class="gt-b" onclick="_gtLoad(' + d.id + ',true)" style="padding:.22rem .55rem;font-size:.7rem;color:#8E44AD;border:1px solid #8E44AD;border-radius:4px;background:#fff;cursor:pointer;" title="Load it and run the assembly check">\u25b6 Check</button>' : '') +
          '<button type="button" class="gt-b" onclick="_gtDelete(' + d.id + ',' + E(JSON.stringify(d.name)).replace(/'/g, '&#39;') + ')" style="padding:.22rem .45rem;font-size:.7rem;color:#c0392b;border:1px solid #e8b4b0;border-radius:4px;background:#fff;cursor:pointer;" aria-label="Delete">\u2715</button></div>';
      });
      h += '</div>';
    }
    return h + '</div>';
  }

  /* ---- the assembly check ---- */
  function buildCheck() {
    var g = G(), r = g.result, v = g.vector; if (!r || !v) return null;
    var pm = {}, ef = {}; (r.primers || []).forEach(function (p) { if (p) pm[p.name] = p; }); (r.extended_fragments || []).forEach(function (e) { ef[e.name] = e; });
    function need(n) { var f = pm[n + '_Fwd'], rv = pm[n + '_Rev']; if (!f || !rv) throw new Error('The primers for ' + n + ' are not in this result'); return { fwd: f.full_seq, rev: rv.full_seq }; }
    var full = v._full || { seq: v.seq, circular: true }, frs = [], p0 = need(v.name);
    frs.push({ name: v.name, kind: 'pcr', template_seq: full.seq, template_circular: full.circular !== false, fwd: p0.fwd, rev: p0.rev });
    (g.fragments || []).forEach(function (f) {
      if (ef[f.name]) frs.push({ name: f.name, kind: 'seq', seq: ef[f.name].extended_seq });
      else { var p = need(f.name); frs.push({ name: f.name, kind: 'pcr', template_seq: f.seq, template_circular: false, fwd: p.fwd, rev: p.rev }); }
    });
    return { fragments: frs, expected_seq: r.product_seq, circular: true, min_overlap: 15 };
  }
  window._gtCheck = async function () {
    var g = G(), body; try { body = buildCheck(); } catch (e) { g._check = { sig: g._rsig, data: { ok: false, stage: 'input', error: e.message } }; _clRender(); return; }
    if (!body) { toast2('Design first', true); return; }
    g._check = { sig: g._rsig, running: true }; _clRender();
    try { var d = await api('POST', '/api/cloning/gibson-check', body); g._check = { sig: g._rsig, data: d }; }
    catch (e) { g._check = { sig: g._rsig, data: { ok: false, stage: 'request', error: errText(e) } }; }
    _clRender();
  };
  function checkCard() {
    var g = G(), c = g._check; if (!c || c.sig !== g._rsig) return '';
    var box = function (col, bg, inner) { return '<div style="border:1px solid ' + col + ';border-left:3px solid ' + col + ';border-radius:5px;padding:.5rem .75rem;margin-bottom:.5rem;background:' + bg + ';font-size:.78rem;color:#4a4139;line-height:1.5;">' + inner + '</div>'; };
    if (c.running) return box('#8E44AD', '#f9f4fb', '\u23f3 Running the assembly in silico\u2026');
    var d = c.data || {}, rows = '';
    (d.fragments || []).forEach(function (f) { rows += '<tr><td style="padding:.1rem .6rem .1rem 0;"><b>' + E(f.name) + '</b></td><td style="padding:.1rem .6rem .1rem 0;color:#8a7f72;">' + E(f.method) + '</td><td style="padding:.1rem .6rem .1rem 0;">' + fmt(f.length) + ' bp</td><td style="color:#8a7f72;">' + (f.method === 'PCR' ? '+' + (f.fwd_tail_len || 0) + ' / +' + (f.rev_tail_len || 0) + ' nt overhang' : '') + '</td></tr>'; });
    var jn = (d.junctions || []).map(function (j) { return '<div style="font-size:.72rem;color:#6b6054;">' + E(j.name || 'junction') + ': ' + (j.found === false ? '<b style="color:#c0392b;">no overlap found</b>' : fmt(j.overlap_len) + ' bp overlap, ' + (j.identity != null ? j.identity + '% identity' : '') + (j.tm ? ', Tm ' + j.tm + ' \u00b0C' : '')) + '</div>'; }).join('');
    var det = (rows ? '<table style="font-size:.72rem;margin-top:.3rem;border-collapse:collapse;">' + rows + '</table>' : '') + jn + (d.notes || []).map(function (n) { return '<div style="font-size:.72rem;color:#8a6d3b;">\u26a0\ufe0f ' + E(n) + '</div>'; }).join('');
    if (d.ok && d.matches_design) return box('#5b7a5e', '#f3f8f3', '<b style="color:#2f5236;">\u2713 Assembly check passed.</b> Run on your templates, the designed primers make fragments that assemble into a <b>' + fmt(d.product_length) + ' bp</b> circular product identical to the design.' + det);
    if (d.ok) return box('#e67e22', '#fff8ef', '<b style="color:#a85a0c;">\u2717 It assembles, but not into the design.</b> ' + E(d.difference || '') + det);
    return box('#c0392b', '#fdf2f1', '<b style="color:#a52a1f;">\u2717 Assembly check failed.</b> ' + E(d.error || 'Unknown problem') + det);
  }
  function actions() {
    var g = G(), run = g._check && g._check.running;
    return '<div style="display:flex;align-items:center;gap:.4rem;flex-wrap:wrap;margin-bottom:.5rem;">' +
      '<button type="button" class="gt-b" onclick="_gtCheck()" ' + (run ? 'disabled ' : '') + 'style="padding:.3rem .7rem;font-size:.74rem;font-weight:600;color:#fff;background:#8E44AD;border:none;border-radius:4px;cursor:pointer;" title="Run the designed primers on the templates in silico and assemble the products">\u25b6 Run assembly check</button>' +
      '<button type="button" class="gt-b" onclick="_gtSave()" style="padding:.3rem .7rem;font-size:.74rem;color:#5b7a5e;border:1px solid #5b7a5e;border-radius:4px;background:#fff;cursor:pointer;" title="Keep this design (and its result) so you can come back to it">\uD83D\uDCBE Save design</button></div>' + checkCard();
  }

  /* ---- wire in ---- */
  var needs = ['_clRenderGibsonTab', '_clRenderAssemblyResult'], missing = needs.filter(function (n) { return typeof window[n] !== 'function'; });
  if (missing.length) { if (window.console) console.warn('gibson-tools: not installed, missing ' + missing.join(', ')); return; }
  var oTab = _clRenderGibsonTab;
  _clRenderGibsonTab = function () {
    var h = oTab.apply(this, arguments);
    try { if (_cl.ad.gibsonSub !== 'run') { var i = h.indexOf('</p>'); if (i >= 0) h = h.slice(0, i + 4) + bar() + h.slice(i + 4); scheduleDraft(); } } catch (e) { if (window.console) console.warn('gibson-tools:', e && e.message ? e.message : e); }
    return h;
  };
  var oRes = _clRenderAssemblyResult;
  _clRenderAssemblyResult = function (r, mode) {
    var h = oRes.apply(this, arguments);
    try { if (mode === 'gibson' && r && r.primers) { var open = '<div style="margin-top:.8rem;">'; var a = actions(); h = h.indexOf(open) === 0 ? open + a + h.slice(open.length) : a + h; } } catch (e) { /* result still shows */ }
    return h;
  };
  window.addEventListener('pagehide', saveDraft);
  window._gtApi = { snapshot: snapshot, restore: restore };          // used by the assembly history to reopen a Gibson design exactly
})();
/* END (gibson-tools) */


/* BEGIN (assembly-log) */
/* ── Assembly history + "choose which parts go where" (assembly-log) ──────────────────────────────────────────────────────
   * History: every design made in the Assembly Designer (Gibson, Golden Gate, Digest-Ligate, and the two Run simulators) is recorded
     automatically. A "History" bar at the top of the designer lists them; Reopen puts the design back exactly as it was, "Parts" sends its
     primers / gBlocks on without reopening it.
   * Choose parts: next to the existing Save buttons (every assembly mode and the primer panels) a "Choose parts" step lets you decide,
     part by part, what goes in the real DNA lists ("Library"), what is kept as "Pending" (designed but not ordered yet, e.g. until the
     critical one is tested) and what is skipped. Pending parts live in the DNA manager's new Pending tab.
   Works by wrapping _clRender (to notice a new result), _clRenderAssemblyPanel and _clRenderSaveBtn. */
(function () {
  var MODES = {
    'gibson': { icon: '\uD83E\uDDE9', label: 'Gibson', fam: 'gibson' }, 'run-gibson': { icon: '\u25B6\uFE0F', label: 'Run Gibson', fam: 'gibson' },
    'goldengate': { icon: '\u2728', label: 'Golden Gate', fam: 'goldengate' }, 'run-gg': { icon: '\u25B6\uFE0F', label: 'Run Golden Gate', fam: 'goldengate' },
    'digestligate': { icon: '\u2702\uFE0F', label: 'Digest-Ligate', fam: 'digestligate' }
  };
  var seen = {}, HIDS = {}, TITLES = {}, TOK = {}, tokN = 0, CTX = null, H = { open: false, all: false, list: null, loading: false, msg: '' }, CH = null;
  function E(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function fmt(n) { return Number(n).toLocaleString(); }
  function errText(e) { var m = (e && e.message) ? e.message : String(e); try { var j = JSON.parse(m); if (j && j.detail) return typeof j.detail === 'string' ? j.detail : JSON.stringify(j.detail); } catch (x) {} return m; }
  function toast2(m, bad) { if (typeof toast === 'function') toast(m, !!bad); }
  function san(n) { return String(n || '').trim().replace(/\s+/g, '_'); }
  function when(s) { s = String(s || ''); return s.length >= 16 ? s.slice(5, 16).replace('-', '/') : s; }
  function styles() {
    if (document.getElementById('al-styles')) return;
    var st = document.createElement('style'); st.id = 'al-styles';
    st.textContent = '.al-ov{position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(40,34,28,.45);z-index:4000;display:flex;align-items:center;justify-content:center;padding:12px}' +
      '.al-box{background:#faf8f4;border:1px solid #d5cec0;border-radius:10px;width:min(820px,100%);max-height:92vh;overflow:auto;padding:14px 16px;box-sizing:border-box;color:#4a4139}' +
      '.al-part{display:flex;gap:.45rem;align-items:center;flex-wrap:wrap;padding:.45rem 0;border-top:1px solid #ece6db}.al-part input[type=text]{min-width:0}' +
      '.al-b{font-family:inherit}.al-sel{padding:.25rem .3rem;border:1px solid #d5cec0;border-radius:3px;font-size:.76rem;background:#fff}' +
      '@media (max-width:640px){.al-ov{padding:0}.al-box{width:100%;height:100%;max-height:100%;border-radius:0;border:0;padding:12px}.al-b,.al-sel{min-height:34px}.al-part input[type=text],#al-proj{min-height:34px;font-size:16px}}';
    document.head.appendChild(st);
  }

  /* ---- what a result contains ---- */
  function partsOf(mode, res) {
    var out = [], dup = {};
    function add(name, seq, kind) { if (!seq) return; seq = String(seq).replace(/\s+/g, ''); var k = kind + ':' + seq.toUpperCase(); if (dup[k]) return; dup[k] = 1; out.push({ name: name || kind, seq: seq, kind: kind }); }
    if (!res) return out;
    (res.primers || []).forEach(function (p) { if (p) add(p.name, p.full_seq, 'primer'); });
    (res.extended_fragments || []).forEach(function (e) { if (e) add((e.name || 'fragment') + '_gBlock', e.extended_seq, 'gblock'); });
    (res.parts_list || []).forEach(function (p) { if (p) add(p.name, p.seq, p.type === 'gblock' ? 'gblock' : 'primer'); });
    return out;
  }
  function resultOf(m) {
    var ad = _cl.ad;
    if (m === 'gibson') return ad.gibson.designing ? null : (ad.gibson.result || ad.gibson.comboResult);
    if (m === 'goldengate') return ad.goldengate.designing ? null : ad.goldengate.result;
    if (m === 'digestligate') return ad.digestligate.designing ? null : ad.digestligate.result;
    if (m === 'run-gibson') return ad.runGibson.running ? null : ad.runGibson.result;
    if (m === 'run-gg') return ad.runGG.running ? null : ad.runGG.result;
    return null;
  }
  function names(list, n) { var a = (list || []).map(function (f) { return f.name; }).filter(Boolean); return a.slice(0, n || 3).join(', ') + (a.length > (n || 3) ? '\u2026' : ''); }
  function titleOf(m) {
    var ad = _cl.ad, g = ad.gibson, gg = ad.goldengate, dl = ad.digestligate;
    if (m === 'gibson') {
      var ins = g.useBins && g.bins && g.bins.length ? g.bins.map(function (b) { return b.name; }).join(' | ') : names(g.fragments);
      var site = g.vector && g.vector.region ? ' @ ' + fmt(g.vector.region.start + 1) + (g.vector.region.removed_len ? '\u2013' + fmt(g.vector.region.end) : '') : '';
      return ((g.vector ? g.vector.name : '') + (ins ? ' + ' + ins : '') + site).trim() || 'Gibson design';
    }
    if (m === 'goldengate') return (gg.enzyme || 'GG') + ': ' + ((gg.vector ? gg.vector.name + ' + ' : '') + (gg.bins || []).map(function (b) { return b.name; }).join(' | '));
    if (m === 'digestligate') return (dl.enzyme1 || '') + (dl.enzyme2 ? '+' + dl.enzyme2 : '') + ': ' + (dl.vectorName || 'vector') + ' + ' + (dl.insertName || 'insert');
    if (m === 'run-gibson') return 'Run: ' + (names(ad.runGibson.fragments, 4) || 'fragments');
    if (m === 'run-gg') return 'Run (' + (ad.runGG.enzyme || 'GG') + '): ' + (names(ad.runGG.fragments, 4) || 'fragments');
    return m;
  }
  function slim(r) {
    var c = JSON.parse(JSON.stringify(r));
    (c.primers || []).forEach(function (p) { if (p && p.alternatives) p.alternatives = p.alternatives.slice(0, 6); });
    (c.junctions || []).forEach(function (j) { ['fwd_primer', 'rev_primer'].forEach(function (k) { if (j[k] && j[k].alternatives) j[k].alternatives = j[k].alternatives.slice(0, 6); }); });
    return c;
  }
  function copyState(o) { var skip = { designing: 1, running: 1, _libPicker: 1, orderSheet: 1, _gt: 1, _check: 1 }; var c = JSON.parse(JSON.stringify(o, function (k, v) { return skip[k] ? undefined : v; })); if (c.result) c.result = slim(c.result); if (c.comboResult) c.comboResult = slim(c.comboResult); return c; }
  function snapshotState(m) {
    var ad = _cl.ad;
    if (m === 'gibson' && window._gtApi) return { kind: 'gt', snap: window._gtApi.snapshot(true) };
    var key = { gibson: 'gibson', goldengate: 'goldengate', digestligate: 'digestligate', 'run-gibson': 'runGibson', 'run-gg': 'runGG' }[m];
    return { kind: 'copy', state: copyState(ad[key]) };
  }

  /* ---- recording ---- */
  async function record(m, res) {
    try {
      var title = titleOf(m), parts = partsOf(m, res);
      var key = [m, title, res.product_length || res.num_combinations || 0, parts.map(function (p) { return p.seq.slice(0, 14) + p.seq.length; }).join(',')].join('|');
      var r = await api('POST', '/api/assembly-history', { mode: m, title: title, summary: { product_length: res.product_length || null, combos: res.num_combinations || null, parts: parts.length }, data: snapshotState(m), dedupe_key: key });
      HIDS[m] = r.id; TITLES[m] = title; if (H.list) { H.list = null; loadHistory(); }
    } catch (e) { /* the history is a convenience: it must never get in the way of a design */ }
  }
  function scan() { Object.keys(MODES).forEach(function (m) { var res = resultOf(m); if (res && seen[m] !== res) { seen[m] = res; record(m, res); } else if (!res) seen[m] = null; }); }
  async function loadHistory() {
    if (H.loading) return; H.loading = true;
    try { H.list = (await api('GET', '/api/assembly-history')).items || []; } catch (e) { H.list = []; H.msg = errText(e); }
    H.loading = false; _clRender();
  }

  /* ---- the History bar ---- */
  function family() { var ad = _cl.ad; return ad.mode === 'gibson' ? ['gibson', 'run-gibson'] : (ad.mode === 'goldengate' ? ['goldengate', 'run-gg'] : [ad.mode]); }
  function histBar() {
    styles();
    var fam = family(), list = H.list, shown = list ? (H.all ? list : list.filter(function (x) { return fam.indexOf(x.mode) >= 0; })) : [], n = list ? shown.length : null;
    var h = '<div id="al-hbar" style="margin:0 0 .6rem;border:1px solid #d5cec0;border-radius:5px;padding:.35rem .65rem;background:#faf8f4;"><div style="display:flex;align-items:center;gap:.4rem;flex-wrap:wrap;font-size:.76rem;color:#4a4139;">' +
      '<span style="font-size:.68rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600;">\uD83D\uDD58 History</span>' +
      '<button type="button" class="al-b" onclick="_alHistToggle()" style="padding:.22rem .6rem;font-size:.72rem;color:#4682B4;border:1px solid #4682B4;border-radius:4px;background:#fff;cursor:pointer;">' + (n != null ? n + ' design' + (n === 1 ? '' : 's') : 'Show') + (H.open ? ' \u25B2' : ' \u25BC') + '</button>';
    if (H.open) h += '<label style="font-size:.72rem;color:#6b6054;display:flex;align-items:center;gap:.25rem;"><input type="checkbox" ' + (H.all ? 'checked' : '') + ' onchange="_alHistAll(this.checked)"> all modes</label>';
    h += '</div>';
    if (H.msg) h += '<div style="font-size:.72rem;color:#c0392b;margin-top:.25rem;">' + E(H.msg) + '</div>';
    if (H.open) {
      if (!shown.length) h += '<div style="font-size:.74rem;color:#8a7f72;padding:.4rem 0;">Nothing here yet. Every design you make in the Assembly Designer is kept automatically.</div>';
      else shown.slice(0, 40).forEach(function (x) {
        var md = MODES[x.mode] || { icon: '', label: x.mode }, sm = x.summary || {};
        h += '<div class="al-part" style="justify-content:space-between;"><span style="flex:1 1 190px;min-width:0;overflow-wrap:anywhere;font-size:.76rem;"><span title="' + E(md.label) + '">' + md.icon + '</span> <b>' + E(x.title) + '</b><br><span style="font-size:.7rem;color:#8a7f72;">' + E(md.label) + (sm.product_length ? ' \u00B7 ' + fmt(sm.product_length) + ' bp' : '') + (sm.combos ? ' \u00B7 ' + sm.combos + ' combinations' : '') + (sm.parts ? ' \u00B7 ' + sm.parts + ' parts' : '') + ' \u00B7 ' + E(when(x.created)) + '</span></span>' +
          '<button type="button" class="al-b" onclick="_alReopen(' + x.id + ')" style="padding:.22rem .55rem;font-size:.7rem;color:#5b7a5e;border:1px solid #5b7a5e;border-radius:4px;background:#fff;cursor:pointer;">Reopen</button>' +
          (sm.parts ? '<button type="button" class="al-b" onclick="_alChooseHistory(' + x.id + ')" style="padding:.22rem .55rem;font-size:.7rem;color:#8E44AD;border:1px solid #8E44AD;border-radius:4px;background:#fff;cursor:pointer;" title="Send this design\u2019s primers and gBlocks to the library or Pending">Parts\u2026</button>' : '') +
          '<button type="button" class="al-b" onclick="_alHistDelete(' + x.id + ')" style="padding:.22rem .45rem;font-size:.7rem;color:#c0392b;border:1px solid #e8b4b0;border-radius:4px;background:#fff;cursor:pointer;" aria-label="Delete">\u2715</button></div>';
      });
      if (shown.length > 40) h += '<div style="font-size:.7rem;color:#8a7f72;">Showing the newest 40 of ' + shown.length + '.</div>';
    }
    return h + '</div>';
  }
  window._alHistToggle = function () { H.open = !H.open; if (H.open && !H.list) loadHistory(); else _clRender(); };
  window._alHistAll = function (v) { H.all = !!v; _clRender(); };
  window._alHistDelete = async function (id) { if (!confirm('Remove this design from the history? (Parts already sent to the library or Pending stay there.)')) return; try { await api('DELETE', '/api/assembly-history/' + id); H.list = null; await loadHistory(); } catch (e) { H.msg = errText(e); _clRender(); } };
  function replaceState(target, src) { Object.keys(target).forEach(function (k) { delete target[k]; }); Object.keys(src).forEach(function (k) { target[k] = JSON.parse(JSON.stringify(src[k])); }); }
  window._alReopen = async function (id) {
    try {
      var e = await api('GET', '/api/assembly-history/' + id), ad = _cl.ad, d = e.data, m = e.mode;
      ad.expanded = true;
      if (m === 'gibson') { ad.mode = 'gibson'; ad.gibsonSub = 'design'; if (d.kind === 'gt' && window._gtApi) await window._gtApi.restore(d.snap); else { replaceState(ad.gibson, d.state); } }
      else if (m === 'goldengate') { ad.mode = 'goldengate'; ad.ggSub = 'design'; replaceState(ad.goldengate, d.state); ad.goldengate.designing = false; }
      else if (m === 'digestligate') { ad.mode = 'digestligate'; replaceState(ad.digestligate, d.state); ad.digestligate.designing = false; }
      else if (m === 'run-gibson') { ad.mode = 'gibson'; ad.gibsonSub = 'run'; replaceState(ad.runGibson, d.state); ad.runGibson.running = false; }
      else if (m === 'run-gg') { ad.mode = 'goldengate'; ad.ggSub = 'run'; replaceState(ad.runGG, d.state); ad.runGG.running = false; }
      seen[m] = resultOf(m); HIDS[m] = e.id; TITLES[m] = e.title; H.msg = ''; toast2('Reopened \u201c' + e.title + '\u201d'); _clRender();
    } catch (x) { H.msg = errText(x); toast2(H.msg, true); _clRender(); }
  };


  /* ---- the DNA log: every save is also written, with an explanation, into the DNA tab of today's Workflow ---- */
  function localDate() { try { return typeof todayLocal === 'function' ? todayLocal() : new Date().toISOString().slice(0, 10); } catch (e) { return new Date().toISOString().slice(0, 10); } }
  function hhmm() { var d = new Date(); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); }
  function ctxLine() { var q = _cl.parsed; return q && q.name ? 'Open sequence when saved: ' + q.name + (q.length ? ' (' + fmt(q.length) + ' bp)' : '') : ''; }
  function explainFor(mode) {
    var L = [];
    try {
      var ad = _cl.ad, g = ad.gibson;
      if (mode === 'gibson') {
        var r = g.useBins && g.comboResult ? g.comboResult : g.result;
        if (g.vector && g.vector.name) L.push('Vector: ' + g.vector.name + (g.vector.region ? ' (insertion site at base ' + fmt(g.vector.region.start + 1) + ')' : '') + '.');
        var fr = (g.fragments || []).map(function (f) { return f.name; }).filter(Boolean); if (fr.length) L.push('Fragments: ' + fr.join(', ') + '.');
        if (r && r.product_length) L.push('Designed product: ' + fmt(r.product_length) + ' bp.');
      } else if (mode === 'goldengate' || mode === 'digestligate') {
        var rr = ad[mode] && ad[mode].result; if (rr && rr.product_length) L.push('Designed product: ' + fmt(rr.product_length) + ' bp.');
      }
    } catch (e) { /* the entry just has less detail */ }
    return L;
  }

  /* ---- the ONE save popup: every route that saves DNA from the Cloning page ends here ---- */
  var KIND_LIST = { primer: 'Primers', gblock: 'gBlocks', part: 'Parts', plasmid: 'Plasmids' };
  function closeCh() { var o = document.getElementById('al-ov'); if (o) o.remove(); document.removeEventListener('keydown', chKey); CH = null; }
  function chKey(e) { if (e.key === 'Escape') closeCh(); }
  async function openChooser(parts, src, opts) {
    styles(); closeCh();
    parts = (parts || []).filter(function (p) { return p && p.seq; });
    if (!parts.length) { toast2('There is no DNA to save here', true); return; }
    CH = { parts: parts.map(function (p) { return { name: p.name || 'DNA', seq: p.seq, kind: KIND_LIST[p.kind] ? p.kind : 'primer', dest: p.dest || 'list', note: p.note || '', annotations: p.annotations || null, topology: p.topology || '', use: p.use || '' }; }), src: src || {}, opts: opts || {}, taken: {}, busy: false, project: '', msg: '' };
    var ov = document.createElement('div'); ov.id = 'al-ov'; ov.className = 'al-ov'; ov.innerHTML = '<div class="al-box" id="al-box"><div style="font-size:.85rem;color:#8a7f72;">Checking what is already in your lists\u2026</div></div>';
    document.body.appendChild(ov); document.addEventListener('keydown', chKey); ov.addEventListener('mousedown', function (e) { if (e.target === ov) closeCh(); });
    try { await _clLoadSequences(); } catch (e) { /* the server still refuses a clash */ }
    if (!CH) return;
    (_cl.sequences || []).forEach(function (x) { (CH.taken[x.type] = CH.taken[x.type] || {})[x.name] = 1; });
    try { if (window._clLoadProjMap) await window._clLoadProjMap(true); } catch (e) { /* no hundreds known */ }
    if (!CH) return;
    drawCh();
  }
  function derivedProj(r) { return (window._clDerivedProject && window._clDerivedProject(r.kind, san(r.name))) || ''; }
  function rowProj(r, c) { var own = r.projManual ? (r.project || '').trim() : (derivedProj(r) || (r.project || '').trim()); return own || ((c && c.project) || '').trim(); }
  function needProject(c) { return c.parts.filter(function (r) { return r.dest !== 'skip' && !rowProj(r, c); }); }
  /* NAMES BY PROJECT (autonames). A plasmid or gBlock row with a project (its own, or the Default project) is named by that project: the HIGHEST NUMBER IN THAT PROJECT plus one
     (GET /api/dna/next-names; the DNA manager's "projects by the hundred" count too). Set the project, and the name follows; several rows in one project get consecutive numbers; a name you
     typed yourself is never replaced (the Auto-Name button does replace it); changing the project renames the rows that were named automatically. The project you chose is the one saved
     (it is not re-derived from the new number's hundred). Primers keep their own numbering. */
  var ANSEQ = 0;
  function numProject(r, c) { return ((r.projManual && !r.projFromAuto) ? (r.project || '') : '').trim() || ((c && c.project) || '').trim() || (r.projFromAuto ? '' : (r.project || '').trim()) || (r.nameAuto ? '' : derivedProj(r)); }
  function autoNames(force) {
    var c = CH; if (!c) return; var groups = {};
    c.parts.forEach(function (r) {
      if (!(r.kind === 'plasmid' || r.kind === 'gblock') || r.dest === 'skip') return;
      if (r.nameManual && !force) return;
      var p = numProject(r, c); if (!p) return;                                              // no project yet: nothing to number within
      var key = r.kind + '|' + p; if (!force && r.autoKey === key) return;
      (groups[key] = groups[key] || { kind: r.kind, project: p, rows: [] }).rows.push(r); r.autoKey = key;
    });
    Object.keys(groups).forEach(function (key) {
      var g = groups[key]; ++ANSEQ;
      api('GET', '/api/dna/next-names?kind=' + g.kind + '&project=' + encodeURIComponent(g.project) + '&n=' + g.rows.length).then(function (d) {
        if (CH !== c || !d || !d.names) return;
        g.rows.forEach(function (r, i) {
          if (!d.names[i]) return; if (!r.nameAuto && !r.origName) r.origName = r.name;
          r.name = d.names[i]; r.nameAuto = true; r.nameManual = false; r.project = g.project; r.projManual = true; r.projFromAuto = true;
          if (r.origName && r.origName !== r.name && !/^was /.test(r.note || '')) r.note = 'was \u201C' + r.origName + '\u201D' + (r.note ? ' \u00B7 ' + r.note : '');
        });
        c.msg = 'Named by project ' + g.project + ': ' + d.names[0] + (d.names.length > 1 ? ' to ' + d.names[d.names.length - 1] : '') + (d.basis === 'project' ? ' (its highest number was ' + d.highest + ')' : (d.basis === 'hundred' ? ' (the start of its hundred)' : '')) + ((d.warnings && d.warnings.length) ? ' \u26A0 ' + d.warnings[0] : '');
        drawCh();
      }, function () { g.rows.forEach(function (r) { r.autoKey = ''; }); });
    });
  }
  function rowExtra(r, i) {
    var d = derivedProj(r), shown = r.projManual ? (r.project || '') : (d || r.project || ''), auto = !r.projManual && !!d, none = !rowProj(r, CH);
    return '<div style="flex-basis:100%;display:flex;gap:.4rem;flex-wrap:wrap;">' +
      '<input type="text" value="' + E(r.use) + '" oninput="_alEdit(' + i + ',\'use\',this.value)" placeholder="Use (blank: ' + E(CH.src.title || 'none') + ')" aria-label="Use" style="flex:2 1 160px;padding:.24rem .4rem;border:1px solid #d5cec0;border-radius:3px;font-size:.74rem;box-sizing:border-box;">' +
      '<input type="text" list="global-projects" value="' + E(shown) + '" oninput="_alEdit(' + i + ',\'project\',this.value)" onchange="_alRedraw()" placeholder="Project' + (r.kind === 'primer' ? ' (which project is this for?)' : '') + '" aria-label="Project" title="' + (auto ? 'Filled in from this number\u2019s hundred. Type to change it.' : 'The project this belongs to') + '" style="flex:1 1 140px;padding:.24rem .4rem;border:1px solid ' + (none ? '#d4a017' : '#d5cec0') + ';border-radius:3px;font-size:.74rem;box-sizing:border-box;' + (auto ? 'background:#eef5ee;' : '') + '"></div>';
  }
  function clash(r) { return r.dest === 'list' && !!(CH.taken[r.kind] && CH.taken[r.kind][san(r.name)]); }
  function destLabel(r, d) { return d === 'list' ? '\uD83D\uDCDA ' + KIND_LIST[r.kind] + ' list' : (d === 'pending' ? '\u23F3 Pending' : 'Skip'); }
  function drawCh() {
    var box = document.getElementById('al-box'); if (!box || !CH) return;
    autoNames();
    var cnt = { list: 0, pending: 0, skip: 0 }, bad = 0, blank = 0;
    CH.parts.forEach(function (r) { cnt[r.dest]++; if (clash(r)) bad++; if (r.dest !== 'skip' && !san(r.name)) blank++; });
    var off = bad || blank || CH.busy || (!cnt.list && !cnt.pending);
    var kindsSeen = []; CH.parts.forEach(function (r) { if (kindsSeen.indexOf(r.kind) < 0) kindsSeen.push(r.kind); });
    var byType = kindsSeen.length < 2 ? '' : '<div style="display:flex;gap:.55rem;flex-wrap:wrap;align-items:center;font-size:.74rem;margin-bottom:.3rem;">By type: ' + kindsSeen.map(function (k) { var ds = [], n = 0; CH.parts.forEach(function (r) { if (r.kind === k) { n++; if (ds.indexOf(r.dest) < 0) ds.push(r.dest); } }); return '<label style="display:flex;align-items:center;gap:.25rem;">' + KIND_LIST[k] + ' (' + n + ') <select class="al-sel" onchange="_alKind(\'' + k + '\',this.value)" aria-label="All ' + KIND_LIST[k] + '">' + (ds.length > 1 ? '<option value="" selected>(mixed)</option>' : '') + ['list', 'pending', 'skip'].map(function (d) { return '<option value="' + d + '"' + (ds.length === 1 && ds[0] === d ? ' selected' : '') + '>' + (d === 'list' ? 'their list' : (d === 'pending' ? 'Pending' : 'Skip')) + '</option>'; }).join('') + '</select></label>'; }).join('') + '</div>';
    var h = '<div style="display:flex;justify-content:space-between;align-items:center;gap:.6rem;"><div style="font-size:1.05rem;font-weight:600;">Save DNA</div><button type="button" class="al-b" onclick="_alClose()" aria-label="Close" style="padding:.2rem .6rem;font-size:.9rem;border:1px solid #d5cec0;border-radius:4px;background:#fff;cursor:pointer;">\u00D7</button></div>' +
      '<div style="font-size:.76rem;color:#8a7f72;margin:.3rem 0 .5rem;line-height:1.45;">From <b>' + E(CH.src.title || 'this design') + '</b>. Each part is set to go to <b>its own list</b>. Choose <b>Pending</b> to hold it (designed, not ordered yet) or <b>Skip</b> to leave it out. Nothing is saved until you press Save.</div>' +
      '<div style="display:flex;gap:.35rem;flex-wrap:wrap;align-items:center;font-size:.74rem;margin-bottom:.3rem;">Set all: ' + [['list', 'Their lists'], ['pending', 'Pending'], ['skip', 'Skip']].map(function (d) { return '<button type="button" class="al-b" onclick="_alAll(\'' + d[0] + '\')" style="padding:.2rem .55rem;font-size:.72rem;border:1px solid #d5cec0;border-radius:4px;background:#fff;color:#4a4139;cursor:pointer;">' + d[1] + '</button>'; }).join('') +
      '<button type="button" class="al-b" onclick="_alAutoName()" style="padding:.2rem .55rem;font-size:.72rem;border:1px solid #5b7a5e;border-radius:4px;background:#fff;color:#5b7a5e;cursor:pointer;" title="Name the DNA the way your DNA settings do. Primers: your prefix and the next numbers. Plasmids and gBlocks: the highest number in their project plus one (set the project first)">Name by your numbering</button>' +
      '<button type="button" class="al-b" onclick="_alCopy()" style="padding:.2rem .55rem;font-size:.72rem;border:1px solid #4682B4;border-radius:4px;background:#fff;color:#4682B4;cursor:pointer;">Copy (name \u21E5 sequence)</button></div>' +
      byType + '<div style="display:flex;gap:.4rem;align-items:center;flex-wrap:wrap;font-size:.74rem;margin-bottom:.2rem;">Default project <input id="al-proj" list="global-projects" type="text" value="' + E(CH.project) + '" oninput="_alProj(this.value)" onchange="_alRedraw()" placeholder="used for any row below that has no project of its own" style="flex:1 1 180px;min-width:0;padding:.25rem .4rem;border:1px solid #d5cec0;border-radius:3px;font-size:.78rem;box-sizing:border-box;"></div>';
    if (CH.msg) h += '<div style="font-size:.74rem;color:' + (/Already|Problem|clash|no project/i.test(CH.msg) ? '#c0392b' : '#5b7a5e') + ';margin:.2rem 0;">' + E(CH.msg) + '</div>';
    CH.parts.forEach(function (r, i) {
      var c = clash(r);
      h += '<div class="al-part"><input type="text" value="' + E(r.name) + '" oninput="_alEdit(' + i + ',\'name\',this.value)" onchange="_alRedraw()" style="flex:1 1 150px;padding:.28rem .4rem;border:1px solid ' + (c ? '#c0392b' : '#d5cec0') + ';border-radius:3px;font-size:.78rem;box-sizing:border-box;" aria-label="Name">' +
        '<select class="al-sel" onchange="_alEdit(' + i + ',\'kind\',this.value);_alRedraw()" aria-label="Type">' + [['primer', 'primer'], ['gblock', 'gBlock'], ['part', 'part'], ['plasmid', 'plasmid']].map(function (k) { return '<option value="' + k[0] + '"' + (r.kind === k[0] ? ' selected' : '') + '>' + k[1] + '</option>'; }).join('') + '</select>' +
        (r.kind !== 'primer' ? '<select class="al-sel" onchange="_alEdit(' + i + ',\'topology\',this.value)" aria-label="Topology"><option value="circular"' + ((r.topology || (r.kind === 'plasmid' ? 'circular' : 'linear')) === 'circular' ? ' selected' : '') + '>circular</option><option value="linear"' + ((r.topology || (r.kind === 'plasmid' ? 'circular' : 'linear')) === 'linear' ? ' selected' : '') + '>linear</option></select>' : '') +
        '<span style="font-size:.72rem;color:#8a7f72;min-width:54px;" title="' + E(r.seq.slice(0, 200)) + '">' + r.seq.length + ' nt</span>' +
        '<select class="al-sel" data-dest="' + i + '" onchange="_alEdit(' + i + ',\'dest\',this.value);_alRedraw()" style="font-weight:600;" aria-label="Where it goes">' + ['list', 'pending', 'skip'].map(function (d) { return '<option value="' + d + '"' + (r.dest === d ? ' selected' : '') + '>' + destLabel(r, d) + '</option>'; }).join('') + '</select>' +
        rowExtra(r, i) + (c ? '<div style="flex-basis:100%;font-size:.7rem;color:#c0392b;">\u26A0 \u201C' + E(san(r.name)) + '\u201D is already in your ' + KIND_LIST[r.kind] + ' list: rename it, or send it to Pending.</div>' : '') +
        (r.note ? '<div style="flex-basis:100%;font-size:.7rem;color:#8a7f72;">' + E(r.note) + '</div>' : '') + '</div>';
    });
    h += '<div style="position:sticky;bottom:-1px;background:#faf8f4;padding:.6rem 0 .1rem;border-top:1px solid #e5dfd4;margin-top:.4rem;display:flex;gap:.5rem;flex-wrap:wrap;align-items:center;">' +
      '<button type="button" class="al-b" onclick="_alApply()" ' + (off ? 'disabled ' : '') + 'style="padding:.4rem .9rem;font-size:.8rem;font-weight:600;color:#fff;background:#5b7a5e;border:none;border-radius:5px;cursor:pointer;' + (off ? 'opacity:.45;' : '') + '">' + (CH.busy ? 'Saving\u2026' : (CH.askedProject && needProject(CH).length ? 'Save anyway' : 'Save')) + '</button>' +
      '<span style="font-size:.76rem;color:#4a4139;">' + cnt.list + ' to their lists \u00B7 ' + cnt.pending + ' to Pending \u00B7 ' + cnt.skip + ' skipped</span>' +
      (bad ? '<span style="font-size:.72rem;color:#c0392b;">' + bad + ' name clash' + (bad === 1 ? '' : 'es') + '</span>' : '') + (blank ? '<span style="font-size:.72rem;color:#c0392b;">a name is empty</span>' : '') + '</div>';
    var keep = box.scrollTop; box.innerHTML = h; box.scrollTop = keep;
  }
  window._alClose = closeCh;
  window._alOpen = openChooser;                                   // the one entry point: other tools (KLD bin, Ends, Simulate...) call this too
  window._alKind = function (kind, d) { if (CH && d) { CH.parts.forEach(function (r) { if (r.kind === kind) r.dest = d; }); drawCh(); } };
  window._alAll = function (d) { if (CH) { CH.parts.forEach(function (r) { r.dest = d; }); drawCh(); } };
  window._alEdit = function (i, k, v) { if (CH && CH.parts[i]) { CH.parts[i][k] = v; if (k === 'name') { CH.parts[i].nameManual = true; CH.parts[i].nameAuto = false; } if (k === 'project') { CH.parts[i].projManual = true; CH.parts[i].projFromAuto = false; CH.parts[i].autoKey = ''; CH.askedProject = false; } } };
  window._alProj = function (v) { if (CH) { CH.project = v; CH.askedProject = false; } };
  window._alRedraw = function () { drawCh(); };
  window._alCopy = function () {
    if (!CH) return; var t = CH.parts.filter(function (r) { return r.dest !== 'skip'; }).map(function (r) { return r.name + '\t' + r.seq; }).join('\n'); if (!t) { toast2('Everything is on Skip', true); return; }
    try { navigator.clipboard.writeText(t).then(function () { toast2('Copied (name, tab, sequence)'); }, function () { toast2('Copying was blocked by the browser', true); }); } catch (e) { toast2('Copying is not available here', true); }
  };
  window._alAutoName = async function () {
    if (!CH) return; var rows = CH.parts.filter(function (r) { return r.kind === 'primer' && r.dest !== 'skip'; });
    if (!rows.length) { toast2('There are no primers here to name', true); return; }
    try { var d = await api('GET', '/api/dna/next-primer-names?n=' + rows.length); rows.forEach(function (r, i) { r.name = d.names[i]; }); CH.msg = 'Named ' + d.names[0] + (d.names.length > 1 ? ' to ' + d.names[d.names.length - 1] : '') + ' (your prefix \u201C' + d.prefix + '\u201D, after the newest primer).'; drawCh(); }
    catch (e) { toast2(errText(e), true); }
  };
  var _anPrimers = window._alAutoName;                              // the original: numbers the primers
  window._alAutoName = async function () {                           // plasmids and gBlocks are numbered within their project, primers as before
    if (!CH) return; var pr = CH.parts.filter(function (r) { return r.kind === 'primer' && r.dest !== 'skip'; }), np = CH.parts.filter(function (r) { return (r.kind === 'plasmid' || r.kind === 'gblock') && r.dest !== 'skip'; });
    if (!pr.length && !np.length) { toast2('There is nothing here to name', true); return; }
    if (np.length) {
      if (!np.some(function (r) { return numProject(r, CH); })) { CH.msg = 'Set the project first (the Default project below, or a row\u2019s own): plasmids and gBlocks are numbered within their project.'; drawCh(); if (!pr.length) return; }
      else { np.forEach(function (r) { r.nameManual = false; r.autoKey = ''; }); autoNames(true); }
    }
    if (pr.length && _anPrimers) await _anPrimers.apply(this, arguments);
  };
  window._alApply = async function () {
    if (!CH || CH.busy) return; var c = CH, opts = c.opts, src = c.src;
    var lack = needProject(c);
    if (lack.length && !c.askedProject) {                      // ask about the missing project once, then let it save without
      c.askedProject = true; var nParts = c.parts.filter(function (r) { return r.dest !== 'skip'; }).length;
      c.msg = lack.length + ' of ' + nParts + ' have no project (' + lack.slice(0, 4).map(function (r) { return san(r.name) || 'unnamed'; }).join(', ') + (lack.length > 4 ? ', \u2026' : '') + '). Fill the Project boxes, or press Save anyway.';
      drawCh(); return;
    }
    var items = c.parts.filter(function (r) { return r.dest !== 'skip'; }).map(function (r) { return { name: r.name.trim(), seq: r.seq, kind: r.kind, dest: r.dest, use: r.use || src.title || '', project: rowProj(r, c), annotations: r.annotations, topology: r.kind === 'plasmid' ? (r.topology || 'circular') : (r.topology || null) }; });
    c.busy = true; c.msg = ''; drawCh();
    try {
      var res = await api('POST', '/api/dna/save', { items: items, source: { mode: src.mode || '', title: src.title || '', history_id: src.hid || null, date: localDate(), time: hhmm(), explain: (src.explain && src.explain.length ? src.explain : explainFor(src.mode)), context: ctxLine() } });
      if (!res.ok) { c.busy = false; c.msg = 'Already in your lists, nothing was saved: ' + res.conflicts.map(function (x) { return x.name + ' (' + KIND_LIST[x.kind] + (x.within ? ', twice in this save' : '') + ')'; }).join(', ') + '. Rename them or send them to Pending.'; (res.conflicts || []).forEach(function (x) { (c.taken[x.kind] = c.taken[x.kind] || {})[x.name] = 1; }); if (CH === c) drawCh(); return; }
      var bits = []; if (res.saved.length) bits.push(res.saved.length + ' saved to your lists'); if (res.pending) bits.push(res.pending + ' held in Pending');
      toast2((bits.join(', ') || 'Nothing to do') + (res.logged ? ' \u00B7 logged on today\u2019s DNA page' : '')); closeCh(); try { await _clLoadSequences(); } catch (e) { /* the lists catch up on the next visit */ } if (opts.onDone) opts.onDone(res); _clRender();
    } catch (e) { c.busy = false; c.msg = 'Problem: ' + errText(e); if (CH === c) drawCh(); toast2(c.msg, true); }
  };
  window._alChoose = function (tok) {
    var t = TOK[tok]; if (!t) return; var ctx = t.ctx, ad = _cl.ad, parts, mode = ctx;
    if (ctx === 'gibson') parts = partsOf('gibson', ad.gibson.useBins && ad.gibson.comboResult ? ad.gibson.comboResult : ad.gibson.result);
    else if (ctx === 'goldengate') parts = partsOf('goldengate', ad.goldengate.result);
    else if (ctx === 'digestligate') parts = partsOf('digestligate', ad.digestligate.result);
    else { parts = (t.items || []).map(function (i) { return { name: i.label || 'primer', seq: i.seq, kind: 'primer' }; }); mode = 'primers'; }
    if (!parts || !parts.length) parts = (t.items || []).map(function (i) { return { name: i.label || 'primer', seq: i.seq, kind: 'primer' }; });
    openChooser(parts, { mode: mode, title: TITLES[mode] || (mode === 'primers' ? 'Primer design' : titleOf(mode)), hid: HIDS[mode] || null });
  };
  window._alChooseHistory = async function (id) {
    try { var e = await api('GET', '/api/assembly-history/' + id), d = e.data, s = d.kind === 'gt' ? d.snap : d.state; openChooser(partsOf(e.mode, s.result || s.comboResult), { mode: e.mode, title: e.title, hid: e.id }); }
    catch (x) { toast2(errText(x), true); }
  };
  /* the Gibson "parts" list: the same popup, with ticks for Save selected */
  function osKind(t) { return t === 'kitpart' ? 'part' : (KIND_LIST[t] ? t : 'primer'); }
  window._alOsSel = function (i, on) { var os = _cl.ad.gibson.orderSheet; if (os && os[i]) os[i].selected = !!on; };
  window._alOsSave = function (all) {
    var os = _cl.ad.gibson.orderSheet || [], rows = os.filter(function (x) { return all || x.selected; });
    if (!rows.length) { toast2('Tick at least one part first', true); return; }
    openChooser(rows.map(function (x) { return { name: x.name, seq: x.seq, kind: osKind(x.type) }; }), { mode: 'gibson', title: TITLES.gibson || titleOf('gibson'), hid: HIDS.gibson || null });
  };

  /* ---- the library table: pick MANY entries from the DNA manager at once ---- */
  var DL = null, ALLT = [['plasmid', 'Plasmids'], ['gblock', 'gBlocks'], ['part', 'Parts'], ['kitpart', 'Kit parts'], ['primer', 'Primers']];
  function dlStyles() {
    if (document.getElementById('dl-styles')) return;
    var st = document.createElement('style'); st.id = 'dl-styles';
    st.textContent = '.dl-ov{position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(40,34,28,.45);z-index:4200;display:flex;align-items:center;justify-content:center;padding:12px}.dl-box{background:#faf8f4;border:1px solid #d5cec0;border-radius:10px;width:min(860px,100%);height:min(86vh,720px);display:flex;flex-direction:column;box-sizing:border-box;color:#4a4139}' +
      '.dl-head{padding:12px 16px 6px}.dl-chips{display:flex;gap:.3rem;flex-wrap:wrap;margin:.45rem 0}.dl-chip{padding:.22rem .6rem;font-size:.74rem;border:1px solid #d5cec0;border-radius:999px;background:#fff;color:#4a4139;cursor:pointer;font-family:inherit}.dl-chip.on{background:#5b7a5e;color:#fff;border-color:#5b7a5e}' +
      '.dl-list{flex:1;overflow:auto;border-top:1px solid #e5dfd4;border-bottom:1px solid #e5dfd4;background:#fff}.dl-row{display:grid;grid-template-columns:26px minmax(120px,1.4fr) 72px 70px 2fr;gap:.5rem;align-items:center;padding:.4rem .8rem;border-bottom:1px solid #f0ebe3;font-size:.78rem;cursor:pointer}.dl-row:hover{background:#f6f2ea}.dl-row.on{background:#eaf2ea}' +
      '.dl-th{display:grid;grid-template-columns:26px minmax(120px,1.4fr) 72px 70px 2fr;gap:.5rem;padding:.3rem .8rem;font-size:.66rem;letter-spacing:.08em;text-transform:uppercase;color:#8a7f72;font-weight:600;background:#faf8f4;position:sticky;top:0;border-bottom:1px solid #e5dfd4}' +
      '.dl-t{font-size:.7rem;color:#6b6054}.dl-m{display:none}.dl-seq{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:.7rem;color:#8a7f72;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.dl-foot{padding:10px 16px;display:flex;gap:.5rem;flex-wrap:wrap;align-items:center}.dl-b{padding:.3rem .7rem;font-size:.76rem;border-radius:4px;cursor:pointer;background:#fff;font-family:inherit}' +
      '@media (max-width:640px){.dl-ov{padding:0}.dl-box{width:100%;height:100%;border-radius:0;border:0}.dl-row,.dl-th{grid-template-columns:26px 1fr 60px;}.dl-row .dl-i,.dl-th .dl-i,.dl-row .dl-l,.dl-th .dl-l{display:none}.dl-m{display:block}.dl-row{padding:.72rem .6rem}.dl-b,.dl-chip{min-height:36px}#dl-q{min-height:38px;font-size:16px}}';
    document.head.appendChild(st);
  }
  function closeDl() { var o = document.getElementById('dl-ov'); if (o) o.remove(); document.removeEventListener('keydown', dlKey); DL = null; }
  function dlKey(e) { if (e.key === 'Escape') closeDl(); }
  function dlKeyOf(x) { return x.type + ':' + x.id; }
  function dlAll() { var t = DL.opts.types; return (_cl.sequences || []).filter(function (x) { return t.indexOf(x.type) >= 0 && (x.type === 'primer' ? !!x.sequence : (x.has_file || x.has_seq)); }); }
  function dlLen(x) { return x.sequence ? x.sequence.length : (x.length || ''); }
  function dlInfo(x) { return x.use || x.description || x.project || x.kit_name || x.part_type || ''; }
  function dlFiltered() { var q = DL.q.toLowerCase().trim(); return dlAll().filter(function (x) { if (DL.type !== 'all' && x.type !== DL.type) return false; return !q || (x.name + ' ' + dlInfo(x) + ' ' + (x.type === 'primer' ? x.sequence : '')).toLowerCase().indexOf(q) >= 0; }); }
  function dlTypeName(t) { for (var i = 0; i < ALLT.length; i++) if (ALLT[i][0] === t) return ALLT[i][1].replace(/s$/, ''); return t; }
  function dlRows() {
    var rows = dlFiltered(), shown = rows.slice(0, DL.limit), h = '';
    if (!rows.length) return '<div style="padding:1.2rem;color:#8a7f72;font-size:.8rem;">Nothing matches.</div>';
    h += '<div class="dl-th"><span></span><span>Name</span><span class="dl-l">Length</span><span>Type</span><span class="dl-i">Details</span></div>';
    shown.forEach(function (x) { var k = dlKeyOf(x), on = !!DL.sel[k]; h += '<div class="dl-row' + (on ? ' on' : '') + '" data-k="' + E(k) + '" onclick="_dlTog(this.dataset.k)"><input type="' + (DL.opts.multi === false ? 'radio' : 'checkbox') + '" tabindex="-1" ' + (on ? 'checked' : '') + ' style="pointer-events:none;"><span style="overflow-wrap:anywhere;"><b>' + E(x.name) + '</b>' + (x.type === 'primer' ? '<div class="dl-seq">' + E(String(x.sequence).slice(0, 48)) + '</div>' : '') + (dlLen(x) ? '<div class="dl-m dl-t">' + fmt(dlLen(x)) + ' bp</div>' : '') + '</span><span class="dl-l dl-t">' + (dlLen(x) ? fmt(dlLen(x)) + ' bp' : '') + '</span><span class="dl-t">' + E(dlTypeName(x.type)) + '</span><span class="dl-i dl-t" style="overflow-wrap:anywhere;">' + E(dlInfo(x)) + '</span></div>'; });
    if (rows.length > shown.length) h += '<div style="padding:.6rem .8rem;font-size:.76rem;color:#8a7f72;">Showing ' + shown.length + ' of ' + fmt(rows.length) + '. <button type="button" class="dl-b" onclick="_dlMore()" style="color:#4682B4;border:1px solid #4682B4;">Show 200 more</button> or search to narrow it down.</div>';
    return h;
  }
  function dlFoot() {
    var n = Object.keys(DL.sel).length, max = DL.opts.max, over = max && n > max;
    return '<span style="font-size:.8rem;"><b>' + n + '</b> selected' + (max ? ' (up to ' + max + ')' : '') + '</span>' + (DL.opts.multi === false ? '' : '<button type="button" class="dl-b" onclick="_dlAllShown()" style="color:#4a4139;border:1px solid #d5cec0;">Select all shown</button>') + '<button type="button" class="dl-b" onclick="_dlClear()" style="color:#4a4139;border:1px solid #d5cec0;">Clear</button>' +
      '<span style="flex:1;"></span>' + (over ? '<span style="font-size:.74rem;color:#c0392b;">choose at most ' + max + '</span>' : '') + '<button type="button" class="dl-b" onclick="_dlClose()" style="color:#4a4139;border:1px solid #d5cec0;">Cancel</button><button type="button" class="dl-b" onclick="_dlOk()" ' + (!n || over ? 'disabled ' : '') + 'style="color:#fff;background:#5b7a5e;border:none;font-weight:600;' + (!n || over ? 'opacity:.45;' : '') + '">' + E(DL.opts.okLabel || 'Add') + (n ? ' ' + n : '') + '</button>';
  }
  function dlChips() {
    var all = dlAll(), h = '';
    ALLT.forEach(function (t) { if (DL.opts.types.indexOf(t[0]) < 0) return; var c = all.filter(function (x) { return x.type === t[0]; }).length; h += '<button type="button" class="dl-chip' + (DL.type === t[0] ? ' on' : '') + '" onclick="_dlType(\'' + t[0] + '\')">' + t[1] + ' <span style="opacity:.75;">' + fmt(c) + '</span></button>'; });
    if (DL.opts.types.length > 1) h += '<button type="button" class="dl-chip' + (DL.type === 'all' ? ' on' : '') + '" onclick="_dlType(\'all\')">All <span style="opacity:.75;">' + fmt(all.length) + '</span></button>';
    return h;
  }
  function dlRepaint() { var l = document.getElementById('dl-rows'), f = document.getElementById('dl-foot'), c = document.getElementById('dl-chips'); if (l) l.innerHTML = dlRows(); if (f) f.innerHTML = dlFoot(); if (c) c.innerHTML = dlChips(); }
  window._dlPick = async function (opts) {
    dlStyles(); closeDl(); opts = opts || {}; opts.types = opts.types || ALLT.map(function (t) { return t[0]; });
    DL = { opts: opts, sel: {}, q: '', type: 'all', limit: 200 };
    var ov = document.createElement('div'); ov.id = 'dl-ov'; ov.className = 'dl-ov'; ov.innerHTML = '<div class="dl-box"><div class="dl-head"><div style="display:flex;justify-content:space-between;align-items:center;gap:.6rem;"><div style="font-size:1.05rem;font-weight:600;">' + E(opts.title || 'Choose DNA from your lists') + '</div><button type="button" class="dl-b" onclick="_dlClose()" aria-label="Close" style="border:1px solid #d5cec0;">\u00D7</button></div>' +
      '<div style="font-size:.74rem;color:#8a7f72;margin:.2rem 0 .3rem;">' + (opts.multi === false ? 'Choose one.' : 'Tick as many as you like.') + '</div><input id="dl-q" type="text" placeholder="search name, details or primer sequence\u2026" oninput="_dlSearch(this.value)" style="width:100%;padding:.4rem .55rem;border:1px solid #d5cec0;border-radius:4px;font-size:.8rem;box-sizing:border-box;"><div class="dl-chips" id="dl-chips"></div></div><div class="dl-list" id="dl-rows"><div style="padding:1rem;color:#8a7f72;">Loading your lists\u2026</div></div><div class="dl-foot" id="dl-foot"></div></div>';
    document.body.appendChild(ov); document.addEventListener('keydown', dlKey); ov.addEventListener('mousedown', function (e) { if (e.target === ov) closeDl(); });
    try { await _clLoadSequences(); } catch (e) { /* use what is loaded */ }
    if (!DL) return;
    var all = dlAll(), first = ALLT.filter(function (t) { return opts.types.indexOf(t[0]) >= 0 && t[0] !== 'primer' && all.some(function (x) { return x.type === t[0]; }); })[0];
    DL.type = opts.type || (first ? first[0] : (opts.types.length > 1 ? 'all' : opts.types[0])); dlRepaint(); var q = document.getElementById('dl-q'); if (q && window.innerWidth > 640) q.focus();
  };
  window._dlClose = closeDl;
  window._dlSearch = function (v) { if (!DL) return; DL.q = v; DL.limit = 200; dlRepaint(); };
  window._dlType = function (t) { if (!DL) return; DL.type = t; DL.limit = 200; dlRepaint(); };
  window._dlMore = function () { if (DL) { DL.limit += 200; dlRepaint(); } };
  window._dlTog = function (k) { if (!DL) return; if (DL.opts.multi === false) { var was = !!DL.sel[k]; DL.sel = {}; if (!was) DL.sel[k] = 1; } else if (DL.sel[k]) delete DL.sel[k]; else DL.sel[k] = 1; dlRepaint(); };
  window._dlClear = function () { if (DL) { DL.sel = {}; dlRepaint(); } };
  window._dlAllShown = function () { if (!DL) return; var rows = dlFiltered().slice(0, 500); rows.forEach(function (x) { DL.sel[dlKeyOf(x)] = 1; }); if (dlFiltered().length > 500) toast2('Selected the first 500 of ' + fmt(dlFiltered().length) + ': narrow the search for the rest'); dlRepaint(); };
  window._dlOk = function () {
    if (!DL) return; var d = DL, items = (_cl.sequences || []).filter(function (x) { return d.sel[dlKeyOf(x)]; });
    if (!items.length || (d.opts.max && items.length > d.opts.max)) return; closeDl(); if (d.opts.onPick) d.opts.onPick(items);
  };
  /* load what a picked entry contains (its sequence, features and shape) */
  window._dlLoad = async function (it) {
    if (it.type === 'primer' || (it.sequence && it.type !== 'plasmid' && !it.has_file)) return { name: it.name, seq: String(it.sequence || ''), annotations: [], topology: 'linear', item: it };
    var d = await api('GET', '/api/cloning/sequences/' + it.type + '/' + it.id + '/parse');
    return { name: d.name || it.name, seq: d.seq || d.sequence || '', annotations: d.annotations || [], topology: String(d.topology || '').toLowerCase(), item: it };
  };

  /* ---- wire in ---- */
  var needs = ['_clRender', '_clRenderAssemblyPanel', '_clRenderSaveBtn'], missing = needs.filter(function (n) { return typeof window[n] !== 'function'; });
  if (missing.length) { if (window.console) console.warn('assembly-log: not installed, missing ' + missing.join(', ')); return; }
  function withCtx(name, fn) { if (typeof window[name] !== 'function') return; var o = window[name]; window[name] = function () { var prev = CTX; CTX = fn.apply(this, arguments); try { return o.apply(this, arguments); } finally { CTX = prev; } }; }
  withCtx('_clRenderAssemblyResult', function (r, mode) { return mode === 'goldengate' ? 'goldengate' : 'gibson'; }); withCtx('_clRenderGGResult', function () { return 'goldengate'; }); withCtx('_clRenderDLResult', function () { return 'digestligate'; });
  /* 1. the old "Save primers" button becomes "Save..." (the popup); the Gibson result has its own list, so it gets none */
  var oSave = _clRenderSaveBtn;
  _clRenderSaveBtn = function (items) {
    oSave.apply(this, arguments);                                    // keeps its side effect (the stashed items)
    if (CTX === 'gibson') return '';
    var tok = 't' + (++tokN); TOK[tok] = { ctx: CTX || 'primers', items: items }; delete TOK['t' + (tokN - 40)]; styles();
    return '<div style="margin-top:.6rem;display:flex;justify-content:flex-end;"><button type="button" onclick="_alChoose(\'' + tok + '\')" style="padding:.4rem .9rem;font-size:.8rem;font-weight:600;color:#fff;background:#5b7a5e;border:none;border-radius:4px;cursor:pointer;" title="Choose where each primer goes: its list, Pending, or skip">\uD83D\uDCBE Save\u2026</button></div>';
  };
  /* 2. the Gibson order sheet (Save As / Auto-Name / Save selected / per-row save) becomes a plain list with Save all / Save selected */
  if (typeof _clRenderOrderSheet === 'function') {
    _clRenderOrderSheet = function (os) {
      if (!os || !os.length) return ''; styles(); var g = _cl.ad.gibson, n = os.filter(function (x) { return x.selected; }).length;
      var h = '<div style="margin-top:.6rem;border:1px solid #d5cec0;border-radius:5px;background:#fff;"><div style="display:flex;align-items:center;gap:.4rem;flex-wrap:wrap;padding:.45rem .65rem;background:#f4f8f4;border-bottom:1px solid #e1e9e1;"><span style="font-size:.76rem;font-weight:600;color:#5b7a5e;">' + os.length + ' part' + (os.length === 1 ? '' : 's') + ' to save</span><span style="flex:1;"></span>' +
        '<button type="button" onclick="_alOsSave(true)" style="padding:.3rem .7rem;font-size:.74rem;font-weight:600;color:#fff;background:#5b7a5e;border:none;border-radius:4px;cursor:pointer;">\uD83D\uDCBE Save all\u2026</button><button type="button" onclick="_alOsSave(false)" style="padding:.3rem .7rem;font-size:.74rem;color:#5b7a5e;border:1px solid #5b7a5e;border-radius:4px;background:#fff;cursor:pointer;">Save selected\u2026 (' + n + ')</button></div>' +
        '<details ' + (g._osOpen ? 'open ' : '') + 'ontoggle="_cl.ad.gibson._osOpen=this.open"><summary style="cursor:pointer;font-size:.74rem;color:#6b6054;padding:.4rem .65rem;">Show the parts</summary>';
      os.forEach(function (x, i) { h += '<label style="display:flex;gap:.5rem;align-items:flex-start;padding:.35rem .65rem;border-top:1px solid #f0ebe3;font-size:.76rem;cursor:pointer;"><input type="checkbox" ' + (x.selected ? 'checked' : '') + ' onchange="_alOsSel(' + i + ',this.checked);_clRender()" style="margin-top:.15rem;"><span style="flex:1;min-width:0;"><b>' + E(x.name) + '</b> <span style="color:#8a7f72;font-size:.7rem;">' + E(osKind(x.type)) + ' \u00B7 ' + String(x.seq).length + ' nt</span><div style="font-family:ui-monospace,Menlo,Consolas,monospace;font-size:.68rem;color:#8a7f72;overflow-wrap:anywhere;">' + E(String(x.seq).slice(0, 90)) + (String(x.seq).length > 90 ? '\u2026' : '') + '</div></span></label>'; });
      return h + '</details></div>';
    };
  }
  /* 3. every other old save route opens the same popup */
  if (typeof _adSaveFragment === 'function') { _adSaveFragment = function (idx) { var r = _cl.ad.gibson.result, ef = r && r.extended_fragments && r.extended_fragments[idx]; if (!ef) return; openChooser([{ name: (ef.name || 'fragment') + '_gBlock', seq: ef.extended_seq, kind: 'gblock', annotations: ef.annotations || [], topology: 'linear', use: 'Gibson gBlock fragment for ' + (_cl.parsed ? _cl.parsed.name : 'assembly') }], { mode: 'gibson', title: TITLES.gibson || titleOf('gibson'), hid: HIDS.gibson || null, explain: ['Saved the extended fragment ' + (ef.name || 'fragment') + ' as a gBlock to order: the fragment plus the overlap sequences the Gibson design added to each end.'].concat(explainFor('gibson')) }); }; window._adSaveFragment = _adSaveFragment; }
  if (typeof _pdShowAddPrimerModal === 'function') {
    _pdShowAddPrimerModal = async function (seq, useDesc) { var nm = null; try { nm = (await api('GET', '/api/dna/next-primer-names?n=1')).names[0]; } catch (e) { /* the name can be typed */ } openChooser([{ name: nm || 'primer', seq: seq || '', kind: 'primer', use: useDesc || '' }], { mode: 'custom', title: useDesc || 'Custom primer', explain: ['A single primer from the primer designer' + (useDesc ? ': ' + useDesc : '') + '.'] }); };
    window._pdShowAddPrimerModal = _pdShowAddPrimerModal;
  }
  function selectSaved(res) { var s = res.saved && res.saved[0]; if (s) _clLoadSequences().then(function () { _clSelectSequence(s.type, s.id); }); }
  var KMAP = { plasmid: 'plasmid', gblock: 'gblock', kitpart: 'part', part: 'part' };
  if (typeof _pdSaveProduct === 'function') {
    _pdSaveProduct = function (saveAs) {
      var p = _cl.pd._productPreview; if (!p) { toast2('Generate a preview first', true); return; }
      openChooser([{ name: p.name || 'product', seq: p.seq || p.sequence, kind: KMAP[saveAs || 'plasmid'] || 'plasmid', annotations: p.annotations || [], topology: _cl.pd._saveTopo || 'circular', use: 'Product: ' + (p.name || '') }], { mode: 'product', title: p.name || 'Product', explain: ['Saved the assembled product ' + (p.name || '') + ' (' + fmt((p.seq || p.sequence || '').length) + ' bp, ' + (_cl.pd._saveTopo || 'circular') + (p.annotations && p.annotations.length ? ', ' + p.annotations.length + ' features' : '') + ') from its preview.'] },
        { onDone: function (res) { _cl.pd._viewingProduct = false; _cl.pd._saveTopo = 'circular'; _cl.pd._productPreview = null; _cl.pd._productBaseBody = null; selectSaved(res); } });
    };
    window._pdSaveProduct = _pdSaveProduct;
  }
  if (typeof _ipcrSave === 'function') {
    _ipcrSave = function (saveAs) {
      var r = _cl.ipcr.result; if (!r || !r.primary) { toast2('Run iPCR first', true); return; } var p = r.primary;
      openChooser([{ name: 'iPCR ' + p.product_length + 'bp from ' + (_cl.parsed ? _cl.parsed.name : 'template'), seq: p.product_seq, kind: KMAP[saveAs || 'plasmid'] || 'plasmid', annotations: p.product_annotations || [], topology: _cl.ipcr._saveTopo || 'linear', use: 'iPCR product' }], { mode: 'ipcr', title: 'iPCR product', explain: ['In-silico inverse PCR on ' + (_cl.parsed ? _cl.parsed.name : 'the template') + ': a ' + fmt(p.product_length) + ' bp product.'] }, { onDone: selectSaved });
    };
    window._ipcrSave = _ipcrSave;
  }
  /* 4. every "pick DNA from your lists" button opens the table: many at once where a list takes many, one where only one fits */
  if (typeof _adOpenLib === 'function' && typeof _adLibPick === 'function') {
    var MULTI = function (t) { return ['gibson', 'runGibson', 'runGG'].indexOf(t) >= 0 || /^(gg|gb)-bin-/.test(t); };
    var TITLES_LIB = { 'gibson': 'Add fragments from your lists', 'runGibson': 'Add fragments from your lists', 'runGG': 'Add fragments from your lists', 'gibson-vector': 'Choose the vector', 'gg-vector': 'Choose the vector', 'runGG-vector': 'Choose the vector', 'dl-vector': 'Choose the vector', 'dl-insert': 'Choose the insert' };
    _adOpenLib = function (target) {
      var multi = MULTI(target);
      window._dlPick({ title: TITLES_LIB[target] || (multi ? 'Add to this bin from your lists' : 'Choose DNA'), multi: multi, okLabel: multi ? 'Add' : 'Use', onPick: async function (items) {
        for (var i = 0; i < items.length; i++) { _adLibPick(target, items[i].type, items[i].id); var t0 = Date.now(); await new Promise(function (r) { setTimeout(r, 30); }); while (_cl.ad._libLoading && Date.now() - t0 < 15000) await new Promise(function (r) { setTimeout(r, 30); }); }
        if (items.length > 1) toast2('Added ' + items.length + ' from your lists');
      } });
    };
    window._adOpenLib = _adOpenLib;
  }
  var oPanel = _clRenderAssemblyPanel;
  _clRenderAssemblyPanel = function () {
    var h = oPanel.apply(this, arguments); if (!h) return h;
    try { var m = '<div style="padding:.9rem;">', i = h.indexOf(m); if (i >= 0) h = h.slice(0, i + m.length) + histBar() + h.slice(i + m.length); if (!H.list && !H.loading && !H._tried) { H._tried = true; loadHistory(); } } catch (e) { if (window.console) console.warn('assembly-log:', e && e.message ? e.message : e); }
    return h;
  };
  var oRender = _clRender;
  _clRender = function () { var r = oRender.apply(this, arguments); try { scan(); } catch (e) { /* never break a render */ } return r; };
})();
/* END (assembly-log) */


/* BEGIN (kld-tools) */
/* ── KLD tools (kld-tools) ────────────────────────────────────────────────────────────────────────────────────────────────
   1. KLD INSERT BIN (inside the KLD panel): several inserts at the same site. One primer (the reverse by default) is designed once and kept
      fixed, and only the other primer is designed per insert; or give every insert an independent design.
   2. ENDS tab (next to KLD): change the ends of a LINEAR piece of DNA (a gBlock) at both termini with one NORMAL PCR: trim bases off, add new
      ones (restriction sites, Golden Gate overhangs, Gibson overlaps) on the primers' 5' tails.
   "Add all" and "Add selected" open the Choose parts popup, so adding to your lists (or to Pending) is a deliberate next step.
   POST /api/cloning/design-kld-bin, /api/cloning/design-ends. Works by wrapping _clRenderKLDMode and _clRenderPDPanel. */
(function () {
  function E(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function fmt(n) { return Number(n).toLocaleString(); }
  function errText(e) { var m = (e && e.message) ? e.message : String(e); try { var j = JSON.parse(m); if (j && j.detail) return typeof j.detail === 'string' ? j.detail : JSON.stringify(j.detail); } catch (x) {} return m; }
  function toast2(m, bad) { if (typeof toast === 'function') toast(m, !!bad); }
  function clean(s) { return String(s || '').replace(/\s+/g, '').toUpperCase(); }
  function rcs(s) { var m = { A: 'T', T: 'A', G: 'C', C: 'G' }; return s.split('').reverse().map(function (c) { return m[c] || 'N'; }).join(''); }
  var KDNA = {}, ksig = '';
  function styles() {
    if (document.getElementById('kt-styles')) return;
    var st = document.createElement('style'); st.id = 'kt-styles';
    st.textContent = '.kt-in{padding:.28rem .4rem;border:1px solid #d5cec0;border-radius:3px;font-size:.78rem;box-sizing:border-box;min-width:0;font-family:inherit}.kt-seq{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:.72rem}.kt-row{display:flex;gap:.4rem;align-items:center;flex-wrap:wrap;margin-top:.4rem}' +
      '.kt-b{padding:.25rem .6rem;font-size:.72rem;border-radius:4px;cursor:pointer;background:#fff;font-family:inherit}.kt-lab{font-size:.66rem;letter-spacing:.08em;text-transform:uppercase;color:#8a7f72;font-weight:600}' +
      '.kt-mut{background:#fde2e0;color:#a52a1f;font-weight:700;border-radius:2px;padding:0 1px}.kt-site{display:flex;gap:.4rem;align-items:center;flex-wrap:wrap;padding:.3rem 0;border-top:1px solid #f0ebe3;font-size:.76rem}.kt-chk{display:flex;gap:.35rem;align-items:flex-start;font-size:.74rem;line-height:1.4;padding:.15rem 0}' +
      '.kt-card{border:1px solid #e5dfd4;border-radius:6px;padding:.45rem .6rem;margin-bottom:.35rem;background:#fff}.kt-prim{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:.7rem;overflow-wrap:anywhere;line-height:1.4;margin-top:.2rem}' +
      '@media (max-width:640px){.kt-b{min-height:34px}.kt-in{min-height:34px;font-size:16px}}';
    document.head.appendChild(st);
  }
  function lists() {
    var seqs = _cl.sequences || [], s2 = seqs.length + ':' + (seqs[0] ? seqs[0].id : ''); if (s2 === ksig && document.getElementById('kt-dna-list')) return; ksig = s2; KDNA = {};
    var d = ''; seqs.forEach(function (x) { if ((x.type === 'gblock' || x.type === 'part' || x.type === 'plasmid' || x.type === 'kitpart') && (x.has_file || x.has_seq)) { var v = x.name + ' \u00B7 ' + x.type; KDNA[v] = x; d += '<option value="' + E(v) + '"></option>'; } });
    var o = document.getElementById('kt-dna-wrap'); if (o) o.remove(); var el = document.createElement('div'); el.id = 'kt-dna-wrap'; el.style.display = 'none'; el.innerHTML = '<datalist id="kt-dna-list">' + d + '</datalist>'; document.body.appendChild(el);
  }
  async function libDNA(val) { var it = KDNA[val]; if (!it) return null; var d = await api('GET', '/api/cloning/sequences/' + it.type + '/' + it.id + '/parse'); return { name: it.name, seq: d.seq || d.sequence || '', topology: String(d.topology || '').toLowerCase(), source: it.name + ' (' + it.type + ')', annotations: d.annotations || [] }; }
  function popup(parts, title, mode, explain) {
    if (typeof window._alOpen !== 'function') { toast2('Install the "Choose parts" update to send these to your lists', true); return; }
    window._alOpen(parts, { mode: mode, title: title, hid: null, explain: explain || [] });
  }
  function primHtml(p) { var t = (p.tail || '').length, f = p.full_seq || ''; return '5\u2032-<span style="color:#8a7f72;">' + E(f.slice(0, t)) + '</span><b>' + E(f.slice(t)) + '</b>-3\u2032'; }


  /* ---- annealing temperature: a dimer matters only if it is stable at the temperature the reaction runs at ---- */
  function annealVal() { var v = _cl.pd.annealTemp; return v === undefined ? '60' : String(v); }
  function annealTemp() { var v = parseFloat(annealVal()); return v > 0 ? v : null; }
  window._ktAnneal = function (v) { _cl.pd.annealTemp = v; var e = _cl.pd.ends2; if (e) e.result = null; };
  function annealBox() {
    return '<div class="kt-row"><label style="font-size:.76rem;display:flex;align-items:center;gap:.3rem;">Annealing temperature <input class="kt-in" type="number" min="30" max="80" step="1" value="' + E(annealVal()) + '" oninput="_ktAnneal(this.value)" aria-label="Annealing temperature" style="width:68px;"> \u00B0C</label>' +
      '<span style="font-size:.7rem;color:#8a7f72;line-height:1.4;flex:1 1 240px;">Primer dimers that melt more than 10 \u00B0C below this are ignored, because they cannot form while the reaction cycles. Leave it empty to judge dimers cold (by energy at 25 \u00B0C), which flags more.</span></div>';
  }


  /* ---- what happened, in words, for the DNA page of the Workflow day ---- */
  function dimerLine() { var ta = annealTemp(); return ta ? 'Primer dimers were judged by their melting temperature against a ' + ta + ' \u00B0C annealing temperature (ignored if more than 10 \u00B0C below it).' : 'Primer dimers were judged cold, by their energy at 25 \u00B0C.'; }
  function explainBin() {
    var b = Bin(), r = b.result, k = _cl.pd.kld || {}, L = [], ok = r.items.filter(function (i) { return i.ok; }), bad = r.items.filter(function (i) { return !i.ok; });
    L.push(ok.length + ' insert' + (ok.length === 1 ? '' : 's') + ' (' + ok.map(function (i) { return i.name + ' ' + i.insert_length + ' bp'; }).join(', ') + ') at positions ' + ((b.res && b.res.s) + 1) + (b.res && b.res.e !== b.res.s ? '\u2013' + (b.res.e + 1) : '') + ' of ' + ((b.res && b.res.name) || 'the plasmid') + '.');
    L.push(r.shared === 'none' ? 'Each insert got its own independent KLD primer pair.' : 'One ' + r.shared + ' primer was designed once and kept fixed (annealing-only: it carries no insert bases, so it is reusable), and only the ' + (r.shared === 'reverse' ? 'forward' : 'reverse') + ' primer was designed for each insert.');
    L.push('Annealing Tm target ' + (parseInt(k.tmTarget, 10) || 62) + ' \u00B0C, primers up to ' + (parseInt(k.maxLen, 10) || 60) + ' nt. ' + dimerLine());
    if (bad.length) L.push('Could not be designed: ' + bad.map(function (i) { return i.name + ' (' + i.error + ')'; }).join('; '));
    return L;
  }
  function explainManual() {
    var e = Ends(), r = e.result, L = [], bits = [];
    if (r.left_trim) bits.push('trimmed ' + r.left_trim + ' bp off the start'); if (r.right_trim) bits.push('trimmed ' + r.right_trim + ' bp off the end');
    if (r.left_add) bits.push('added ' + r.left_add + ' (' + r.left_add.length + ' bp) at the start'); if (r.right_add) bits.push('added ' + r.right_add + ' (' + r.right_add.length + ' bp) at the end');
    L.push((e.name || 'The DNA') + ' (' + fmt(clean(e.seq).length) + ' bp): ' + bits.join(', ') + '.');
    L.push('One normal PCR on the linear DNA: the forward primer anneals at the start and the reverse at the end, and the new end sequence rides on their 5\u2032 tails. Product ' + fmt(r.product_length) + ' bp' + (r.verified ? ', verified by a simulated PCR' : ', NOT verified') + '.');
    L.push(dimerLine());
    (r.warnings || []).slice(0, 4).forEach(function (w) { L.push('Warning: ' + w); });
    return L;
  }
  function explainEdit() {
    var e = Ed(), r = e.result, L = [], v = Vec(), as = r.assembly;
    r.items.forEach(function (it) { if (!it.ok) { L.push(it.name + ' could not be designed: ' + it.error); return; } it.changes.forEach(function (c) { L.push(it.name + ': ' + c.enzyme + ' site at the ' + (c.end === 'left' ? 'start' : 'end') + ' (base ' + (c.site_pos + 1) + ', ' + c.strand + ' strand): sticky part ' + c.before + ' \u2192 ' + c.after + '.'); }); });
    L.push('Each primer binds around the sticky part and changes only it, so each edited gBlock is the same length as the original (checked by a simulated PCR: ' + r.items.filter(function (i) { return i.ok && i.verified; }).length + ' of ' + r.items.filter(function (i) { return i.ok; }).length + ' verified).');
    if (v.data && v.data.fragments && v.data.fragments[v.pick]) L.push('Vector ' + (v.name || '') + ' (' + fmt(clean(v.seq).length) + ' bp, ' + (v.circ ? 'circular' : 'linear') + ') cut with ' + v.data.enzyme + ' leaves sticky ends ' + v.data.fragments[v.pick].left_overhang + ' / ' + v.data.fragments[v.pick].right_overhang + '; an insert needs to start with ' + v.data.fragments[v.pick].insert_start + ' and end with ' + v.data.fragments[v.pick].insert_end + '.');
    if (as) L.push(as.ok ? 'Assembled into ' + as.vector + ' with ' + as.enzyme + ' in the order ' + as.order.join(' \u2192 ') + ': a ' + fmt(as.product_length) + ' bp circle.' : 'Did NOT assemble into ' + as.vector + ': ' + (as.error || 'unknown reason') + '.');
    L.push(dimerLine());
    var cs = (r.checks || []).filter(function (c) { return c.level === 'warn' || c.level === 'bad'; });
    L.push(cs.length ? cs.length + ' thing' + (cs.length === 1 ? '' : 's') + ' to look at: ' + cs.slice(0, 4).map(function (c) { return c.text; }).join(' | ') : 'Checks found no overlapping, clashing or off-target primers.');
    return L;
  }

  /* ================= 1. the KLD insert bin ================= */
  function Bin() { var k = _cl.pd.kld; if (!k.bin) k.bin = { open: false, shared: 'reverse', inserts: [{ name: 'insert 1', seq: '' }], result: null, loading: false, err: '', sel: {} }; return k.bin; }
  window._kbToggle = function () { var b = Bin(); b.open = !b.open; _clRender(); };
  window._kbShared = function (v) { var b = Bin(); b.shared = v; b.result = null; _clRender(); };
  window._kbAddRow = function () { var b = Bin(); b.inserts.push({ name: 'insert ' + (b.inserts.length + 1), seq: '' }); b.result = null; _clRender(); };
  window._kbRemove = function (i) { var b = Bin(); b.inserts.splice(i, 1); if (!b.inserts.length) b.inserts.push({ name: 'insert 1', seq: '' }); b.result = null; _clRender(); };
  window._kbSet = function (i, k, v) { var b = Bin(); b.inserts[i][k] = v; b.result = null; };
  window._kbLib = async function (i, val) { try { var d = await libDNA(val); if (!d) return; var r = Bin().inserts[i]; r.seq = d.seq; if (!r.name || /^insert \d+$/.test(r.name)) r.name = d.name; Bin().result = null; } catch (e) { toast2(errText(e), true); } _clRender(); };
  window._kbRedraw = function () { _clRender(); };
  window._kbSel = function (i, on) { Bin().sel[i] = !!on; };
  window._kbDesign = async function () {
    var b = Bin(), k = _cl.pd.kld; if (!_cl.parsed) { toast2('Load a plasmid first', true); return; }
    var s = parseInt(k.startPos, 10), e = parseInt(k.endPos || k.startPos, 10), L = _cl.parsed.length;
    if (isNaN(s) || s < 0 || s >= L) { toast2('Enter a valid Start Position above first', true); return; } if (isNaN(e) || e < 0 || e >= L) { toast2('Enter a valid End Position above first', true); return; }
    var ins = b.inserts.filter(function (r) { return clean(r.seq); }); if (!ins.length) { toast2('Add at least one insert sequence', true); return; }
    b.loading = true; b.err = ''; b.result = null; b.sel = {}; _clRender();
    try {
      b.result = await api('POST', '/api/cloning/design-kld-bin', { template_seq: _cl.parsed.sequence || _cl.parsed.seq, start_pos: s, end_pos: e, shared: b.shared, inserts: ins.map(function (r) { return { name: r.name, seq: clean(r.seq) }; }),
        annealing_tm_target: parseInt(k.tmTarget, 10) || 62, annealing_temp: annealTemp(), max_primer_length: parseInt(k.maxLen, 10) || 60, mg_conc: parseFloat(k.mgConc) || 1.5, criteria: (typeof _pdCriteriaPayload === 'function' ? _pdCriteriaPayload() : null) });
      b.res = { s: s, e: e, name: _cl.parsed.name }; b.result.items.forEach(function (it, i) { if (it.ok) b.sel[i] = true; });
    } catch (x) { b.err = errText(x); }
    b.loading = false; _clRender();
  };
  window._kbAdd = function (all) {
    var b = Bin(), r = b.result; if (!r) return; var parts = [], site = (b.res.name || 'plasmid') + '_' + b.res.s, n = 0;
    if (r.shared_primer) parts.push({ name: site + '_shared_' + (r.shared === 'reverse' ? 'Rev' : 'Fwd'), seq: r.shared_primer.full_seq, kind: 'primer' });
    r.items.forEach(function (it, i) {
      if (!it.ok || (!all && !b.sel[i])) return; n++;
      if (r.shared === 'reverse') parts.push({ name: it.name + '_Fwd', seq: it.forward.full_seq, kind: 'primer' });
      else if (r.shared === 'forward') parts.push({ name: it.name + '_Rev', seq: it.reverse.full_seq, kind: 'primer' });
      else { parts.push({ name: it.name + '_Fwd', seq: it.forward.full_seq, kind: 'primer' }); parts.push({ name: it.name + '_Rev', seq: it.reverse.full_seq, kind: 'primer' }); }
    });
    if (!n) { toast2('Tick at least one insert first', true); return; }
    popup(parts, 'KLD bin at ' + site + ' (' + n + ' insert' + (n === 1 ? '' : 's') + ')', 'kld-bin', explainBin());
  };
  function binHtml() {
    var b = Bin(); styles(); lists();
    var h = '<div style="margin-top:.9rem;border:1px solid #d5cec0;border-radius:6px;background:#faf8f4;"><div onclick="_kbToggle()" style="display:flex;align-items:center;justify-content:space-between;padding:.45rem .7rem;cursor:pointer;user-select:none;"><span style="font-size:.78rem;font-weight:600;color:#4a4139;">\uD83D\uDCE6 Insert bin <span style="font-weight:400;color:#8a7f72;">(several inserts at this site)</span></span><span style="font-size:.7rem;color:#8a7f72;">' + (b.open ? '\u25B2' : '\u25BC') + '</span></div>';
    if (!b.open) return h + '</div>';
    h += '<div style="padding:.2rem .7rem .7rem;"><div style="font-size:.74rem;color:#8a7f72;line-height:1.5;">Uses the Start / End positions and settings above. Put every insert you want at this site in the bin and design them together.</div>';
    h += '<div class="kt-row"><span class="kt-lab">Primers</span>' + [['reverse', 'one fixed reverse for all (recommended)'], ['forward', 'one fixed forward for all'], ['none', 'independent designs']].map(function (o) { return '<label style="font-size:.76rem;display:flex;align-items:center;gap:.25rem;"><input type="radio" name="kb-shared" ' + (b.shared === o[0] ? 'checked' : '') + ' onchange="_kbShared(\'' + o[0] + '\')"> ' + o[1] + '</label>'; }).join('') + '</div>';
    b.inserts.forEach(function (r, i) {
      h += '<div class="kt-card" style="margin-top:.4rem;"><div style="display:flex;gap:.4rem;align-items:center;"><span class="kt-lab">' + (i + 1) + '</span><input class="kt-in" value="' + E(r.name) + '" oninput="_kbSet(' + i + ',\'name\',this.value)" style="flex:1;" aria-label="Insert name"><button type="button" class="kt-b" onclick="_kbRemove(' + i + ')" style="color:#c0392b;border:1px solid #e8b4b0;" aria-label="Remove">\u2715</button></div>' +
        '<div class="kt-row"><input class="kt-in kt-seq" value="' + E(r.seq) + '" placeholder="insert sequence (A, C, G, T)" oninput="_kbSet(' + i + ',\'seq\',this.value)" onchange="_kbRedraw()" style="flex:1 1 220px;"><input class="kt-in" list="kt-dna-list" placeholder="or pick from library\u2026" onchange="_kbLib(' + i + ',this.value)" style="flex:0 1 170px;"></div>' + (clean(r.seq) ? '<div style="font-size:.7rem;color:#8a7f72;margin-top:.15rem;">' + clean(r.seq).length + ' bp</div>' : '') + '</div>';
    });
    h += annealBox();
    h += '<div class="kt-row"><button type="button" class="kt-b" onclick="_kbAddRow()" style="color:#5b7a5e;border:1px solid #5b7a5e;">+ Add insert</button><button type="button" class="kt-b" onclick="_kbPickLib()" style="color:#8E44AD;border:1px solid #8E44AD;">+ Add from your lists\u2026</button><button type="button" class="kt-b" onclick="_kbDesign()" ' + (b.loading ? 'disabled ' : '') + 'style="color:#fff;background:#5b7a5e;border:none;font-weight:600;">' + (b.loading ? 'Designing\u2026' : 'Design bin') + '</button></div>';
    if (b.err) h += '<div style="font-size:.76rem;color:#c0392b;margin-top:.4rem;">' + E(b.err) + '</div>';
    var r = b.result;
    if (r) {
      h += '<div style="margin-top:.7rem;">';
      if (r.shared_primer) h += '<div class="kt-card" style="border-color:' + (r.shared === 'reverse' ? '#8e44ad' : '#2980b9') + ';"><b style="font-size:.76rem;">\uD83D\uDCCC Shared ' + r.shared + ' primer</b> <span style="font-size:.7rem;color:#8a7f72;">one primer for the whole bin \u00B7 ' + r.shared_primer.full_seq.length + ' nt \u00B7 Tm ' + r.shared_primer.tm + ' \u00B0C \u00B7 carries no insert bases</span><div class="kt-prim">' + primHtml(r.shared_primer) + '</div></div>';
      r.items.forEach(function (it, i) {
        h += '<div class="kt-card" style="display:flex;gap:.45rem;align-items:flex-start;">' + (it.ok ? '<input type="checkbox" ' + (b.sel[i] ? 'checked' : '') + ' onchange="_kbSel(' + i + ',this.checked)" aria-label="Select" style="margin-top:.2rem;">' : '<span style="color:#c0392b;">\u2717</span>') +
          '<div style="flex:1;min-width:0;"><b style="font-size:.78rem;">' + E(it.name) + '</b>' + (it.ok ? ' <span style="font-size:.7rem;color:#8a7f72;">' + it.insert_length + ' bp insert \u2192 ' + fmt(it.product_length) + ' bp product</span>' : '') +
          (it.ok ? '<div class="kt-prim"><span style="color:#2980b9;">Fwd</span> ' + primHtml(it.forward) + ' <span style="color:#8a7f72;">(' + it.forward.full_seq.length + ' nt, Tm ' + it.forward.tm + ')</span>' + (r.shared === 'none' ? '<br><span style="color:#8e44ad;">Rev</span> ' + primHtml(it.reverse) + ' <span style="color:#8a7f72;">(' + it.reverse.full_seq.length + ' nt, Tm ' + it.reverse.tm + ')</span>' : (r.shared === 'forward' ? '<br><span style="color:#8e44ad;">Rev</span> ' + primHtml(it.reverse) + ' <span style="color:#8a7f72;">(' + it.reverse.full_seq.length + ' nt, Tm ' + it.reverse.tm + ')</span>' : '')) + '</div>' + (it.warnings || []).filter(function (w) { return !/fixed one, unchanged/.test(w); }).slice(0, 2).map(function (w) { return '<div style="font-size:.7rem;color:#8a6d3b;">\u26A0\uFE0F ' + E(w) + '</div>'; }).join('') : '<div style="font-size:.74rem;color:#c0392b;">' + E(it.error) + '</div>') + '</div></div>';
      });
      var nsel = Object.keys(b.sel).filter(function (k) { return b.sel[k]; }).length;
      h += '<div class="kt-row"><button type="button" class="kt-b" onclick="_kbAdd(true)" style="color:#fff;background:#8E44AD;border:none;font-weight:600;">Save all\u2026</button><button type="button" class="kt-b" onclick="_kbAdd(false)" style="color:#8E44AD;border:1px solid #8E44AD;">Save selected\u2026</button><span style="font-size:.7rem;color:#8a7f72;">opens a box where you choose where each primer goes: its list, Pending, or skip</span></div></div>';
    }
    return h + '</div></div>';
  }


  var LIB_DNA = ['gblock', 'part', 'plasmid', 'kitpart'];
  window._kbPickLib = function () {
    if (typeof window._dlPick !== 'function') { toast2('The library table needs the Choose parts update', true); return; }
    window._dlPick({ title: 'Add inserts from your lists', types: LIB_DNA, multi: true, okLabel: 'Add', onPick: async function (items) {
      var b = Bin(), added = 0;
      for (var i = 0; i < items.length; i++) { try { var d = await window._dlLoad(items[i]); if (!d.seq) continue; if (b.inserts.length === 1 && !clean(b.inserts[0].seq)) b.inserts.pop(); b.inserts.push({ name: d.name, seq: d.seq }); added++; } catch (e) { toast2('Could not load ' + items[i].name + ': ' + errText(e), true); } }
      b.result = null; if (added) toast2('Added ' + added + ' insert' + (added === 1 ? '' : 's') + ' to the bin'); _clRender();
    } });
  };

  /* ================= 2. the Ends tab: manual mode (add new ends) ================= */
  var ENZ = { BsaI: ['GGTCTC', 1, 4], BsmBI: ['CGTCTC', 1, 4], BbsI: ['GAAGAC', 2, 4], SapI: ['GCTCTTC', 1, 3] };
  function Ends() { var pd = _cl.pd; if (!pd.ends) pd.ends = { name: '', seq: '', source: '', leftTrim: '0', leftAdd: '', rightTrim: '0', rightAdd: '', enz: 'BsaI', ohL: '', ohR: '', pad: 'TT', result: null, loading: false, err: '', sel: { f: true, r: true } }; return pd.ends; }
  window._ekSet = function (k, v) { var e = Ends(); e[k] = v; e.result = null; };
  window._ekRedraw = function () { _clRender(); };
  window._ekDNA = async function (val) { try { var d = await libDNA(val); if (!d) return; var e = Ends(); e.seq = d.seq; e.name = d.name; e.source = d.source; e.circ = d.topology === 'circular'; e.result = null; } catch (x) { toast2(errText(x), true); } _clRender(); };
  window._ekLoaded = function () { if (!_cl.parsed || !_cl.parsed.seq) { toast2('Open a sequence first', true); return; } var e = Ends(), q = _cl.parsed; e.seq = q.seq; e.name = q.name || 'DNA'; e.source = q.name || 'open sequence'; e.circ = String(q.topology || '').toLowerCase() === 'circular'; e.result = null; _clRender(); };
  window._ekBuild = function () {
    var e = Ends(), z = ENZ[e.enz]; if (!z) { toast2('Choose an enzyme first', true); return; }
    var l = clean(e.ohL), r = clean(e.ohR), pad = clean(e.pad);
    if (l && l.length !== z[2]) { toast2(e.enz + ' leaves a ' + z[2] + ' base overhang: the start overhang needs ' + z[2] + ' letters', true); return; } if (r && r.length !== z[2]) { toast2(e.enz + ' leaves a ' + z[2] + ' base overhang: the end overhang needs ' + z[2] + ' letters', true); return; }
    if (!l && !r) { toast2('Type the overhang you want at the start and/or the end', true); return; }
    if (l) e.leftAdd = pad + z[0] + new Array(z[1] + 1).join('A') + l;
    if (r) e.rightAdd = r + new Array(z[1] + 1).join('T') + rcs(z[0]) + rcs(pad);
    e.result = null; _clRender();
  };
  window._ekDesign = async function () {
    var e = Ends(); if (!clean(e.seq)) { toast2('Choose or paste the DNA first', true); return; }
    e.loading = true; e.err = ''; e.result = null; _clRender();
    try {
      var k = _cl.pd.kld || {}, z = ENZ[e.enz] ? [e.enz] : null;
      e.result = await api('POST', '/api/cloning/design-ends', { seq: clean(e.seq), left_trim: parseInt(e.leftTrim, 10) || 0, left_add: clean(e.leftAdd), right_trim: parseInt(e.rightTrim, 10) || 0, right_add: clean(e.rightAdd), annealing_tm_target: parseInt(k.tmTarget, 10) || 62, annealing_temp: annealTemp(), max_primer_length: parseInt(k.maxLen, 10) || 60, mg_conc: parseFloat(k.mgConc) || 1.5, criteria: (typeof _pdCriteriaPayload === 'function' ? _pdCriteriaPayload() : null), check_enzymes: (clean(e.leftAdd + e.rightAdd).indexOf(ENZ[e.enz] ? ENZ[e.enz][0] : '#') >= 0 || clean(e.leftAdd + e.rightAdd).indexOf(ENZ[e.enz] ? rcs(ENZ[e.enz][0]) : '#') >= 0) ? z : null });
      e.sel = { f: true, r: true };
    } catch (x) { e.err = errText(x); }
    e.loading = false; _clRender();
  };
  window._ekSelect = function (w, on) { Ends().sel[w] = !!on; };
  window._ekAdd = function (all) {
    var e = Ends(), r = e.result; if (!r) return; var base = (e.name || 'DNA').replace(/\s+/g, '_'), parts = [];
    if (all || e.sel.f) parts.push({ name: base + '_endF', seq: r.forward.full_seq, kind: 'primer' }); if (all || e.sel.r) parts.push({ name: base + '_endR', seq: r.reverse.full_seq, kind: 'primer' });
    if (!parts.length) { toast2('Tick a primer first', true); return; }
    popup(parts, 'Ends edit of ' + (e.name || 'DNA') + ' (' + (r.left_add ? '+' + r.left_add.length + ' start' : (r.left_trim ? '\u2212' + r.left_trim + ' start' : 'start unchanged')) + ', ' + (r.right_add ? '+' + r.right_add.length + ' end' : (r.right_trim ? '\u2212' + r.right_trim + ' end' : 'end unchanged')) + ')', 'ends', explainManual());
  };
  function manualHtml() {
    var e = Ends(); styles(); lists(); var L = clean(e.seq).length;
    var h = '<p style="font-size:.78rem;color:#8a7f72;margin:0 0 .6rem;line-height:1.5;">Change the <b style="color:#4a4139;">sticky ends of a linear piece of DNA</b> (a gBlock, say) at <b style="color:#4a4139;">both ends at once</b>. This is a <b style="color:#4a4139;">normal PCR</b>, not an inverse one: the forward primer anneals at the start of the DNA and the reverse at its end, and the new end sequences ride on their 5\u2032 tails. You can also trim bases off an end.</p>';
    h += '<div class="kt-row" style="margin-top:0;"><span class="kt-lab" style="min-width:34px;">DNA</span><input class="kt-in" list="kt-dna-list" placeholder="search your library (gBlocks, parts, plasmids)\u2026" onchange="_ekDNA(this.value)" style="flex:1 1 200px;"><button type="button" class="kt-b" onclick="_ekLoaded()" style="color:#5b7a5e;border:1px solid #5b7a5e;">Use open sequence</button></div>';
    h += '<textarea class="kt-in kt-seq" rows="2" placeholder="or paste the DNA here" oninput="_ekSet(\'seq\',this.value);_ekSet(\'source\',\'pasted\')" onchange="_ekRedraw()" style="width:100%;margin-top:.35rem;">' + E(e.seq) + '</textarea>';
    h += '<div style="font-size:.72rem;color:#6b6054;margin-top:.25rem;">' + (L ? E(e.source || 'DNA') + ' \u00B7 <b>' + fmt(L) + ' bp</b>' + (e.circ ? ' <span style="color:#c0392b;">circular: this tool is for linear DNA</span>' : '') : 'No DNA yet.') + '</div>';
    [['left', 'Start (5\u2032 end)', 'leftTrim', 'leftAdd', 'Trim first', 'Add at the start'], ['right', 'End (3\u2032 end)', 'rightTrim', 'rightAdd', 'Trim last', 'Add at the end']].forEach(function (s) {
      h += '<div class="kt-card" style="margin-top:.45rem;"><span class="kt-lab">' + s[1] + '</span><div class="kt-row"><label style="font-size:.76rem;">' + s[4] + ' <input class="kt-in" type="number" min="0" value="' + E(e[s[2]]) + '" oninput="_ekSet(\'' + s[2] + '\',this.value)" style="width:70px;"> bp</label><label style="font-size:.76rem;flex:1 1 220px;display:flex;align-items:center;gap:.3rem;">' + s[5] + ' <input class="kt-in kt-seq" value="' + E(e[s[3]]) + '" placeholder="new bases (top strand, 5\u2032\u21923\u2032)" oninput="_ekSet(\'' + s[3] + '\',this.value)" style="flex:1;"></label></div></div>';
    });
    h += '<div class="kt-card" style="margin-top:.45rem;background:#faf8f4;"><span class="kt-lab">Build sticky ends with an enzyme</span><div class="kt-row"><select class="kt-in" onchange="_ekSet(\'enz\',this.value)">' + Object.keys(ENZ).map(function (k) { return '<option ' + (e.enz === k ? 'selected' : '') + '>' + k + '</option>'; }).join('') + '</select>' +
      '<label style="font-size:.76rem;">start overhang <input class="kt-in kt-seq" value="' + E(e.ohL) + '" oninput="_ekSet(\'ohL\',this.value)" style="width:70px;" placeholder="e.g. CGTT"></label><label style="font-size:.76rem;">end overhang <input class="kt-in kt-seq" value="' + E(e.ohR) + '" oninput="_ekSet(\'ohR\',this.value)" style="width:70px;" placeholder="e.g. GCTA"></label><label style="font-size:.76rem;">padding <input class="kt-in kt-seq" value="' + E(e.pad) + '" oninput="_ekSet(\'pad\',this.value)" style="width:64px;"></label><button type="button" class="kt-b" onclick="_ekBuild()" style="color:#4682B4;border:1px solid #4682B4;">Fill in the two ends</button></div>' +
      '<div style="font-size:.7rem;color:#8a7f72;margin-top:.25rem;line-height:1.4;">The overhangs are written as they will read on the top strand of the finished fragment. The start gets <i>padding + site + spacer + overhang</i>; the end gets the mirror image. Edit the two boxes above afterwards if you want something different.</div></div>';
    h += annealBox();
    h += '<div class="kt-row"><button type="button" class="kt-b" onclick="_ekDesign()" ' + (e.loading ? 'disabled ' : '') + 'style="padding:.45rem 1rem;font-size:.82rem;font-weight:600;color:#fff;background:#5b7a5e;border:none;">' + (e.loading ? 'Designing\u2026' : 'Design end primers') + '</button></div>';
    if (e.err) h += '<div style="font-size:.76rem;color:#c0392b;margin-top:.4rem;">' + E(e.err) + '</div>';
    var r = e.result;
    if (r) {
      h += '<div style="margin-top:.7rem;"><div class="kt-card" style="border-color:' + (r.verified ? '#5b7a5e' : '#e67e22') + ';">' + (r.verified ? '<b style="color:#2f5236;font-size:.78rem;">\u2713 Verified</b>' : '<b style="color:#a85a0c;font-size:.78rem;">Not verified</b>') + ' <span style="font-size:.74rem;color:#6b6054;">a simulated PCR with these primers gives the <b>' + fmt(r.product_length) + ' bp</b> product' + (r.left_trim || r.right_trim ? ' (' + (r.left_trim ? r.left_trim + ' bp off the start' : '') + (r.left_trim && r.right_trim ? ', ' : '') + (r.right_trim ? r.right_trim + ' bp off the end' : '') + ')' : '') + '</span>' +
        '<div class="kt-prim" style="margin-top:.35rem;"><span style="background:#e8f2fb;">' + E(r.left_add) + '</span>' + (r.left_add ? ' ' : '') + '<span style="color:#8a7f72;">\u2026' + fmt(r.core_length) + ' bp of your DNA\u2026</span>' + (r.right_add ? ' ' : '') + '<span style="background:#f3e8f8;">' + E(r.right_add) + '</span></div></div>';
      [['f', 'Forward', r.forward, '#2980b9'], ['r', 'Reverse', r.reverse, '#8e44ad']].forEach(function (p) { h += '<div class="kt-card" style="display:flex;gap:.45rem;align-items:flex-start;"><input type="checkbox" ' + (e.sel[p[0]] ? 'checked' : '') + ' onchange="_ekSelect(\'' + p[0] + '\',this.checked)" aria-label="Select ' + p[1] + '" style="margin-top:.2rem;"><div style="flex:1;min-width:0;"><b style="font-size:.78rem;color:' + p[3] + ';">' + p[1] + '</b> <span style="font-size:.7rem;color:#8a7f72;">' + p[2].full_seq.length + ' nt \u00B7 tail ' + (p[2].tail || '').length + ' + anneal ' + (p[2].annealing || '').length + ' \u00B7 Tm ' + p[2].tm + ' \u00B0C \u00B7 GC ' + p[2].gc_percent + '%</span><div class="kt-prim">' + primHtml(p[2]) + '</div></div></div>'; });
      (r.warnings || []).forEach(function (w) { h += '<div style="font-size:.74rem;color:#8a6d3b;">\u26A0\uFE0F ' + E(w) + '</div>'; });
      h += '<div class="kt-row"><button type="button" class="kt-b" onclick="_ekAdd(true)" style="color:#fff;background:#8E44AD;border:none;font-weight:600;">Save all\u2026</button><button type="button" class="kt-b" onclick="_ekAdd(false)" style="color:#8E44AD;border:1px solid #8E44AD;">Save selected\u2026</button><span style="font-size:.7rem;color:#8a7f72;">opens a box where you choose where each primer goes: its list, Pending, or skip</span></div></div>';
    }
    return h;
  }


  /* ================= 2b. EDIT EXISTING STICKY ENDS (the default Ends mode) ================= */
  var ENZ_LIST = ['BsaI', 'BsmBI', 'BbsI', 'SapI', 'AarI'];
  function newItem() { return { name: '', seq: '', source: '', circ: false, sites: null, finding: false, newOh: {}, err: '', annotations: [] }; }
  function Ed() { var pd = _cl.pd; if (!pd.ends2) pd.ends2 = { mode: 'edit', enz: { BsaI: true }, items: [newItem()], result: null, loading: false, err: '', sel: {} }; return pd.ends2; }
  function enzList() { var e = Ed(); return ENZ_LIST.filter(function (k) { return e.enz[k]; }); }
  function siteKey(s) { return s.enzyme + ':' + s.pos + ':' + s.strand; }
  async function findSites(i) {
    var it = Ed().items[i]; if (!it) return; var seq = clean(it.seq), en = enzList();
    if (!seq || !en.length || /[^ACGT]/.test(seq)) { it.sites = seq ? [] : null; it.err = /[^ACGT]/.test(seq) ? 'The DNA can only contain A, C, G and T' : ''; _clRender(); return; }
    it.finding = true; it.err = '';
    try { it.sites = (await api('POST', '/api/cloning/find-enzyme-sites', { seq: seq, enzymes: en })).sites; } catch (x) { it.sites = []; it.err = errText(x); }
    it.finding = false; _clRender();
  }
  function findAll() { Ed().items.forEach(function (it, i) { if (clean(it.seq)) findSites(i); }); }

  window._e2PickLib = function () {
    if (typeof window._dlPick !== 'function') { toast2('The library table needs the Choose parts update', true); return; }
    window._dlPick({ title: 'Add DNAs to the bin from your lists', types: LIB_DNA, multi: true, okLabel: 'Add', onPick: async function (items) {
      var e = Ed(), added = [];
      for (var i = 0; i < items.length; i++) {
        try { var d = await window._dlLoad(items[i]); if (!d.seq) continue; if (e.items.length === 1 && !clean(e.items[0].seq)) e.items.pop(); var it = newItem(); it.name = d.name; it.seq = d.seq; it.source = items[i].name + ' (' + items[i].type + ')'; it.circ = d.topology === 'circular'; it.annotations = d.annotations || []; e.items.push(it); added.push(e.items.length - 1); }
        catch (x) { toast2('Could not load ' + items[i].name + ': ' + errText(x), true); }
      }
      e.result = null; if (added.length) toast2('Added ' + added.length + ' DNA' + (added.length === 1 ? '' : 's') + ' to the bin'); _clRender(); added.forEach(function (n) { findSites(n); });
    } });
  };

  window._e2FillSet = function (k, v) { Ed()[k] = v; };
  function fillSites(skipIdx, vL, vR) {
    var e = Ed(), set = 0, skipped = 0;
    e.items.forEach(function (it, n) {
      if (n === skipIdx || !it.sites) return;
      it.sites.forEach(function (s) {
        if (!s.editable) return; var v = s.location === 'left end' ? vL : (s.location === 'right end' ? vR : ''); if (!v) return;
        if (v.length !== s.overhang.length) { skipped++; return; } it.newOh[siteKey(s)] = v; set++;
      });
    });
    e.result = null; return { set: set, skipped: skipped };
  }
  function fillMsg(r) { return 'Filled ' + r.set + ' site' + (r.set === 1 ? '' : 's') + (r.skipped ? '; skipped ' + r.skipped + ' whose sticky part is a different length' : ''); }
  window._e2FillDown = function () {
    var e = Ed(), vL = clean(e.fillL), vR = clean(e.fillR);
    if (!vL && !vR) { toast2('Type the start and/or end sticky part to fill down first', true); return; }
    if (/[^ACGT]/.test(vL + vR)) { toast2('Sticky parts can only contain A, C, G and T', true); return; }
    var r = fillSites(-1, vL, vR); toast2(r.set ? fillMsg(r) : 'No editable site matched: nothing was filled', !r.set); _clRender();
  };
  window._e2FillOne = function (i, key) {
    var e = Ed(), src = e.items[i], s0 = (src.sites || []).filter(function (s) { return siteKey(s) === key; })[0], v = clean(src.newOh[key]);
    if (!s0 || !v) { toast2('Type the new sticky part here first', true); return; }
    if (/[^ACGT]/.test(v)) { toast2('Sticky parts can only contain A, C, G and T', true); return; }
    src.newOh[key] = v;                                              // the box you copied from is tidied to match the copies
    var r = fillSites(i, s0.location === 'left end' ? v : '', s0.location === 'right end' ? v : ''); toast2(r.set ? fillMsg(r) : 'No other DNA has a matching end to fill', !r.set); _clRender();
  };

  /* ---- match a vector: its sites, the sticky ends its cut leaves, and what an insert needs to join it ---- */
  function Vec() { var e = Ed(); if (!e.vec) e.vec = { name: '', seq: '', circ: true, source: '', enzyme: '', data: null, pick: 0, finding: false, err: '', chain: true, paste: false }; return e.vec; }
  function vecEnz() { var v = Vec(), en = enzList(); if (en.indexOf(v.enzyme) < 0) v.enzyme = en[0] || ''; return v.enzyme; }
  async function vecFind() {
    var v = Vec(), seq = clean(v.seq), en = vecEnz(); v.data = null; v.err = '';
    if (!seq) { _clRender(); return; }
    if (/[^ACGT]/.test(seq)) { v.err = 'The vector can only contain A, C, G and T. If this came from a file: SnapGene .dna files are not supported, so export it as GenBank or FASTA.'; _clRender(); return; }
    if (!en) { v.err = 'Tick an enzyme first'; _clRender(); return; }
    v.finding = true; _clRender();
    try { v.data = await api('POST', '/api/cloning/vector-overhangs', { seq: seq, circular: v.circ, enzyme: en, n_inserts: Math.max(1, Ed().items.filter(function (it) { return clean(it.seq); }).length) }); v.pick = v.data.recommended == null ? 0 : v.data.recommended; }
    catch (x) { v.err = errText(x); }
    v.finding = false; _clRender();
  }
  function parseSeqFile(txt, fname) {
    var name = String(fname || 'vector').replace(/\.[^.]+$/, ''), circ = true, seq = '', m = txt.match(/^LOCUS[^\n]*/m);
    if (m) { var f = m[0].split(/\s+/); name = f[1] || name; circ = !/linear/i.test(m[0]); var o = txt.search(/^ORIGIN/m); seq = o >= 0 ? txt.slice(o + 6).split('//')[0] : ''; }
    else if (txt.charAt(0) === '>') { var ls = txt.split(/\r?\n/); name = (ls[0].slice(1).trim().split(/\s+/)[0]) || name; circ = !/linear/i.test(ls[0]); seq = ls.slice(1).join(''); }
    else seq = txt;
    return { name: name, seq: seq.replace(/[^A-Za-z]/g, '').toUpperCase(), circ: circ };
  }
  window._e2VecLib = function () {
    if (typeof window._dlPick !== 'function') { toast2('The library table needs the Choose parts update', true); return; }
    window._dlPick({ title: 'Choose the vector', types: LIB_DNA, multi: false, okLabel: 'Use', onPick: async function (items) {
      try { var d = await window._dlLoad(items[0]), v = Vec(); v.name = d.name; v.seq = d.seq; v.circ = d.topology !== 'linear'; v.source = items[0].name + ' (' + items[0].type + ')'; v.paste = false; v.annotations = d.annotations || []; vecFind(); } catch (x) { toast2(errText(x), true); }
    } });
  };
  window._e2VecDNA = async function (val) { try { var d = await libDNA(val); if (!d) return; var v = Vec(); v.name = d.name; v.seq = d.seq; v.circ = d.topology !== 'linear'; v.source = d.source; v.annotations = d.annotations || []; vecFind(); } catch (x) { toast2(errText(x), true); } };
  window._e2VecLoaded = function () { if (!_cl.parsed || !_cl.parsed.seq) { toast2('Open a sequence first', true); return; } var v = Vec(), q = _cl.parsed; v.name = q.name || 'vector'; v.seq = q.seq; v.circ = String(q.topology || '').toLowerCase() !== 'linear'; v.source = (q.name || 'open sequence'); v.annotations = q.annotations || []; vecFind(); };
  window._e2VecFile = function (inp) {
    var f = inp.files && inp.files[0]; if (!f) return; var rd = new FileReader();
    rd.onload = function () { var p = parseSeqFile(String(rd.result || ''), f.name), v = Vec(); v.name = p.name; v.seq = p.seq; v.circ = p.circ; v.source = f.name + ' (uploaded)'; v.annotations = []; vecFind(); inp.value = ''; };
    rd.onerror = function () { toast2('Could not read that file', true); }; rd.readAsText(f);
  };
  window._e2VecSeq = function (s) { var v = Vec(); v.seq = s; v.source = 'pasted'; v.data = null; v.annotations = []; };
  window._e2VecCommit = function () { vecFind(); };
  window._e2VecPaste = function () { var v = Vec(); v.paste = !v.paste; _clRender(); };
  window._e2VecEnz = function (k) { Vec().enzyme = k; vecFind(); };
  window._e2VecTopo = function (c) { Vec().circ = !!c; vecFind(); };
  window._e2VecPick = function (i) { Vec().pick = i; _clRender(); };
  window._e2VecChain = function (on) { Vec().chain = !!on; };
  window._e2VecFill = async function () {
    var e = Ed(), v = Vec(), d = v.data; if (!d || !d.fragments.length) { toast2('Give it a vector with the enzyme\u2019s sites first', true); return; }
    var f = d.fragments[v.pick], en = d.enzyme, w = d.overhang_len, elig = [];
    e.items.forEach(function (it, n) {
      if (!it.sites) return;
      var Ls = it.sites.filter(function (s) { return s.editable && s.enzyme === en && s.location === 'left end' && s.overhang.length === w; })[0], Rs = it.sites.filter(function (s) { return s.editable && s.enzyme === en && s.location === 'right end' && s.overhang.length === w; })[0];
      if (Ls && Rs) elig.push({ n: n, L: Ls, R: Rs });
    });
    if (!elig.length) { toast2('No DNA in the bin has an editable ' + en + ' site at both its start and its end (with a ' + w + '-base sticky part)', true); return; }
    var chain = null, note = '';
    if (v.chain && elig.length > 1) {
      try { var d2 = await api('POST', '/api/cloning/vector-overhangs', { seq: clean(v.seq), circular: v.circ, enzyme: en, n_inserts: elig.length }), f2 = d2.fragments[v.pick]; chain = f2.chain; if (!f2.chain_fully_distinct) note = ' (not every junction could be kept 2 bases apart)'; } catch (x) { toast2(errText(x), true); return; }
    }
    elig.forEach(function (q, i) {
      var a = chain ? chain[i] : f.insert_start, b = chain ? chain[i + 1] : f.insert_end;
      e.items[q.n].newOh[siteKey(q.L)] = a; e.items[q.n].newOh[siteKey(q.R)] = b;
    });
    e.fillL = f.insert_start; e.fillR = f.insert_end; e.result = null;
    var skipped = e.items.length - elig.length;
    toast2(chain ? 'Chained ' + elig.length + ' DNAs in the bin order: ' + chain.join(' \u2192 ') + note + (skipped ? '; ' + skipped + ' skipped (no editable ' + en + ' ends)' : '') : 'Filled ' + elig.length + ' DNA' + (elig.length === 1 ? '' : 's') + ' with START ' + f.insert_start + ' and END ' + f.insert_end + (skipped ? '; ' + skipped + ' skipped (no editable ' + en + ' ends)' : ''));
    _clRender();
  };
  function vecCard() {
    var v = Vec(), e = Ed(), en = vecEnz(), d = v.data, L = clean(v.seq).length;
    var h = '<div class="kt-card" style="margin-top:.45rem;border-color:#8E44AD;"><span class="kt-lab" style="color:#8E44AD;">Match a vector</span><div style="font-size:.74rem;color:#8a7f72;margin:.15rem 0 .1rem;line-height:1.45;">Give it your destination vector. It finds the enzyme\u2019s sites, works out the sticky ends its cut leaves on the backbone, and fills in the <b>compatible</b> sticky parts for the start and end of your insert.</div>';
    h += '<div class="kt-row"><label style="font-size:.76rem;">cut with <select class="kt-in" onchange="_e2VecEnz(this.value)">' + (enzList().length ? enzList().map(function (k) { return '<option ' + (en === k ? 'selected' : '') + '>' + k + '</option>'; }).join('') : '<option>(tick an enzyme)</option>') + '</select></label>' +
      '<button type="button" class="kt-b" onclick="_e2VecLib()" style="color:#8E44AD;border:1px solid #8E44AD;font-weight:600;">Choose from your lists\u2026</button><button type="button" class="kt-b" onclick="_e2VecLoaded()" style="color:#5b7a5e;border:1px solid #5b7a5e;">Use open sequence</button>' +
      '<label class="kt-b" style="color:#4682B4;border:1px solid #4682B4;display:inline-block;">Upload a file\u2026<input type="file" accept=".gb,.gbk,.genbank,.fa,.fasta,.fna,.txt,.seq" onchange="_e2VecFile(this)" style="display:none;"></label><button type="button" class="kt-b" onclick="_e2VecPaste()" style="color:#6b6054;border:1px solid #d5cec0;">Paste</button></div>';
    if (v.paste) h += '<textarea class="kt-in kt-seq" rows="2" placeholder="paste the vector sequence" oninput="_e2VecSeq(this.value)" onchange="_e2VecCommit()" style="width:100%;margin-top:.35rem;">' + E(v.seq) + '</textarea>';
    h += '<div style="font-size:.72rem;color:#6b6054;margin-top:.25rem;">' + (L ? E(v.source || 'vector') + ' \u00B7 <b>' + fmt(L) + ' bp</b> \u00B7 ' + (v.circ ? 'circular' : 'linear') + ' <button type="button" class="kt-b" onclick="_e2VecTopo(' + (v.circ ? 'false' : 'true') + ')" style="padding:.05rem .4rem;font-size:.66rem;color:#8a7f72;border:1px solid #d5cec0;">switch to ' + (v.circ ? 'linear' : 'circular') + '</button>' : 'No vector yet.') + (v.finding ? ' \u00B7 looking for sites\u2026' : '') + '</div>';
    if (v.err) h += '<div style="font-size:.74rem;color:#c0392b;margin-top:.25rem;">' + E(v.err) + '</div>';
    if (d) {
      if (!d.sites.length) h += '<div style="font-size:.76rem;color:#8a7f72;margin-top:.3rem;">No ' + E(d.enzyme) + ' site found in this vector.</div>';
      d.sites.forEach(function (s) { h += '<div class="kt-site"><span class="kt-lab">' + E(s.enzyme) + '</span><span>site at base ' + s.site_start + '\u2013' + s.site_end + ' (' + s.strand + ' strand)</span>' + (s.cuts ? '<span>\u2192 cut leaves sticky part <b class="kt-seq">' + E(s.overhang) + '</b></span>' : '<span style="color:#8a7f72;">cuts outside the sequence</span>') + '</div>'; });
      if (d.fragments.length) {
        h += '<div style="font-size:.72rem;color:#6b6054;margin:.35rem 0 .1rem;">Pieces the digest makes' + (d.fragments.length > 1 ? ' (choose the backbone):' : ':') + '</div>';
        d.fragments.forEach(function (f, i) { h += '<label style="display:flex;gap:.4rem;align-items:flex-start;font-size:.76rem;padding:.15rem 0;cursor:pointer;"><input type="radio" name="e2vp" ' + (v.pick === i ? 'checked' : '') + ' onchange="_e2VecPick(' + i + ')" style="margin-top:.15rem;"><span><b>' + fmt(f.length) + ' bp</b> \u00B7 ends <b class="kt-seq">' + E(f.left_overhang) + '</b> \u2026 <b class="kt-seq">' + E(f.right_overhang) + '</b> \u00B7 ' + (f.sites_inside ? '<span style="color:#a85a0c;">still has ' + f.sites_inside + ' site' + (f.sites_inside === 1 ? '' : 's') + '</span>' : 'no sites left') + (d.recommended === i ? ' <span style="color:#2f5236;font-weight:600;">\u2190 the backbone</span>' : '') + '</span></label>'; });
        var f = d.fragments[v.pick];
        if (f) {
          h += '<div style="margin-top:.4rem;padding:.45rem .6rem;background:#f4eef8;border-radius:5px;font-size:.8rem;line-height:1.5;">An insert for this backbone must <b>START</b> with <b class="kt-seq" style="color:#6c3483;">' + E(f.insert_start) + '</b> and <b>END</b> with <b class="kt-seq" style="color:#6c3483;">' + E(f.insert_end) + '</b>.</div>';
          (f.warnings || []).forEach(function (w) { h += '<div style="font-size:.72rem;color:#8a6d3b;margin-top:.15rem;">\u26A0\uFE0F ' + E(w) + '</div>'; });
          h += '<div class="kt-row">' + (e.items.length > 1 ? '<label style="font-size:.76rem;display:flex;align-items:center;gap:.3rem;"><input type="checkbox" ' + (v.chain ? 'checked' : '') + ' onchange="_e2VecChain(this.checked)"> chain the bin <span style="color:#8a7f72;">(in the order below: the first starts with ' + E(f.insert_start) + ', the last ends with ' + E(f.insert_end) + ', and each junction in between gets its own distinct sticky part)</span></label>' : '') + '<button type="button" class="kt-b" onclick="_e2VecFill()" style="color:#fff;background:#8E44AD;border:none;font-weight:600;">\u2B07 Fill the ' + (e.items.length > 1 ? 'bin' : 'start and end boxes') + '</button></div>';
        }
      }
    }
    return h + '</div>';
  }
  window._e2Mode = function (m) { Ed().mode = m; _clRender(); };
  window._e2Enz = function (k, on) { var e = Ed(); e.enz[k] = !!on; e.result = null; e.items.forEach(function (it) { it.sites = null; it.newOh = {}; }); findAll(); if (e.vec && e.vec.seq) vecFind(); else _clRender(); };
  window._e2AddDNA = function () { var e = Ed(); e.items.push(newItem()); e.result = null; _clRender(); };
  window._e2Remove = function (i) { var e = Ed(); e.items.splice(i, 1); if (!e.items.length) e.items.push(newItem()); e.result = null; _clRender(); };
  window._e2Name = function (i, v) { Ed().items[i].name = v; Ed().result = null; };
  window._e2Seq = function (i, v) { var it = Ed().items[i]; it.seq = v; it.source = 'pasted'; it.sites = null; it.newOh = {}; it.annotations = []; Ed().result = null; };
  window._e2Commit = function (i) { findSites(i); };
  window._e2DNA = async function (i, val) { try { var d = await libDNA(val); if (!d) return; var it = Ed().items[i]; it.seq = d.seq; it.name = it.name || d.name; it.source = d.source; it.circ = d.topology === 'circular'; it.newOh = {}; it.annotations = d.annotations || []; Ed().result = null; } catch (x) { toast2(errText(x), true); } findSites(i); };
  window._e2Loaded = function (i) { if (!_cl.parsed || !_cl.parsed.seq) { toast2('Open a sequence first', true); return; } var it = Ed().items[i], q = _cl.parsed; it.seq = q.seq; it.name = it.name || q.name || 'DNA'; it.source = q.name || 'open sequence'; it.circ = String(q.topology || '').toLowerCase() === 'circular'; it.newOh = {}; it.annotations = q.annotations || []; Ed().result = null; findSites(i); };
  window._e2Oh = function (i, key, v) { Ed().items[i].newOh[key] = v; Ed().result = null; };
  window._e2Sel = function (i, on) { Ed().sel[i] = !!on; };
  window._e2CopySeq = function (i) { var r = Ed().result, it = r && r.items[i]; if (!it || !it.product_seq) return; try { navigator.clipboard.writeText('>' + it.name.replace(/\s+/g, '_') + '_edited\n' + it.product_seq).then(function () { toast2('Copied the edited gBlock (FASTA)'); }, function () { toast2('Copying was blocked by the browser', true); }); } catch (x) { toast2('Copying is not available here', true); } };
  window._e2Design = async function () {
    var e = Ed(), k = _cl.pd.kld || {}, items = [];
    e.items.forEach(function (it, n) {
      if (!clean(it.seq) || !it.sites) return;
      var ch = it.sites.filter(function (s) { var v = clean(it.newOh[siteKey(s)]); return s.editable && v && v !== s.overhang; }).map(function (s) { return { enzyme: s.enzyme, pos: s.pos, strand: s.strand, new_overhang: clean(it.newOh[siteKey(s)]) }; });
      if (ch.length) items.push({ name: it.name || ('DNA ' + (n + 1)), seq: clean(it.seq), changes: ch, annotations: it.annotations || [] });
    });
    if (!items.length) { toast2('Type a new sticky part for at least one end first', true); return; }
    e.loading = true; e.err = ''; e.result = null; _clRender();
    var vv = Vec(), vecPayload = (vv.data && clean(vv.seq) && vv.data.fragments && vv.data.fragments.length) ? { name: vv.name || 'vector', seq: clean(vv.seq), annotations: vv.annotations || [], enzyme: vv.data.enzyme } : null;
    try { e.result = await api('POST', '/api/cloning/design-ends-edit', { items: items, vector: vecPayload, enzymes: enzList(), annealing_tm_target: parseInt(k.tmTarget, 10) || 62, annealing_temp: annealTemp(), max_primer_length: parseInt(k.maxLen, 10) || 60, mg_conc: parseFloat(k.mgConc) || 1.5, criteria: (typeof _pdCriteriaPayload === 'function' ? _pdCriteriaPayload() : null) }); e.sel = {}; e.result.items.forEach(function (r, i) { if (r.ok) e.sel[i] = true; }); }
    catch (x) { e.err = errText(x); }
    e.loading = false; _clRender();
  };
  window._e2Send = function (all) {
    var e = Ed(), r = e.result; if (!r) return;
    var parts = r.parts.filter(function (p) { return all || (p.requires_all ? p.items.every(function (i) { return e.sel[i]; }) : p.items.some(function (i) { return e.sel[i]; })); }).map(function (p) { return { name: p.name, seq: p.seq, kind: p.kind, dest: p.dest, note: p.note, use: p.use, annotations: p.annotations, topology: p.topology }; });
    if (!parts.length) { toast2('Tick at least one DNA first', true); return; }
    var names = r.items.filter(function (x, i) { return x.ok && (all || e.sel[i]); }).map(function (x) { return x.name; });
    popup(parts, 'Sticky-end edit of ' + names.slice(0, 3).join(', ') + (names.length > 3 ? ' +' + (names.length - 3) : '') + ' (' + names.length + ' DNA)', 'ends-edit', explainEdit());
  };
  function markPrimer(p) {
    var f = p.full_seq || '', t = (p.tail || '').length;
    if (!p.mark) return '5\u2032-<span style="color:#8a7f72;">' + E(f.slice(0, t)) + '</span><b>' + E(f.slice(t)) + '</b>-3\u2032';
    var a = p.mark[0], b = p.mark[1], out = '5\u2032-', pieces = [[0, a, 0], [a, b, 1], [b, f.length, 0]];
    pieces.forEach(function (pc) { var s = f.slice(pc[0], pc[1]); if (!s) return; if (pc[2]) out += '<span class="kt-mut">' + E(s) + '</span>'; else out += (pc[0] < t ? '<span style="color:#8a7f72;">' + E(s.slice(0, Math.max(0, t - pc[0]))) + '</span><b>' + E(s.slice(Math.max(0, t - pc[0]))) + '</b>' : '<b>' + E(s) + '</b>'); });
    return out + '-3\u2032';
  }
  function itemCard(it, i) {
    var L = clean(it.seq).length, h = '<div class="kt-card" style="margin-top:.45rem;"><div style="display:flex;gap:.4rem;align-items:center;"><span class="kt-lab">DNA ' + (i + 1) + '</span><input class="kt-in" value="' + E(it.name) + '" placeholder="name" oninput="_e2Name(' + i + ',this.value)" style="flex:1;" aria-label="Name"><button type="button" class="kt-b" onclick="_e2Remove(' + i + ')" style="color:#c0392b;border:1px solid #e8b4b0;" aria-label="Remove">\u2715</button></div>';
    h += '<div class="kt-row"><input class="kt-in" list="kt-dna-list" placeholder="search your library (gBlocks, parts, plasmids)\u2026" onchange="_e2DNA(' + i + ',this.value)" style="flex:1 1 200px;"><button type="button" class="kt-b" onclick="_e2Loaded(' + i + ')" style="color:#5b7a5e;border:1px solid #5b7a5e;">Use open sequence</button></div>';
    h += '<textarea class="kt-in kt-seq" rows="2" placeholder="or paste the DNA here" oninput="_e2Seq(' + i + ',this.value)" onchange="_e2Commit(' + i + ')" style="width:100%;margin-top:.35rem;">' + E(it.seq) + '</textarea>';
    h += '<div style="font-size:.72rem;color:#6b6054;margin-top:.2rem;">' + (L ? E(it.source || 'DNA') + ' \u00B7 <b>' + fmt(L) + ' bp</b>' + (it.circ ? ' <span style="color:#c0392b;">circular: this tool is for linear DNA</span>' : '') : 'No DNA yet.') + (it.finding ? ' \u00B7 looking for sites\u2026' : '') + '</div>';
    if (it.err) h += '<div style="font-size:.74rem;color:#c0392b;">' + E(it.err) + '</div>';
    if (it.sites) {
      if (!it.sites.length) h += '<div style="font-size:.76rem;color:#8a7f72;margin-top:.35rem;">No ' + enzList().join(' / ') + ' site found in this DNA. If it needs one, use <b>Add new ends</b>.</div>';
      it.sites.forEach(function (s) {
        var key = siteKey(s);
        h += '<div class="kt-site"><span class="kt-lab">' + E(s.enzyme) + '</span><span>site at base ' + s.site_start + '\u2013' + s.site_end + ' (' + s.strand + ' strand)</span><span>\u2192 sticky part <b class="kt-seq">' + E(s.overhang || '\u2014') + '</b></span><span style="color:#8a7f72;">' + E(s.location) + '</span>' +
          (s.editable ? '<label style="display:flex;align-items:center;gap:.25rem;">new <input class="kt-in kt-seq" value="' + E(it.newOh[key] || '') + '" maxlength="' + s.overhang.length + '" placeholder="' + s.overhang.length + ' nt" oninput="_e2Oh(' + i + ',\'' + key + '\',this.value)" style="width:' + Math.max(92, 46 + s.overhang.length * 9) + 'px;" aria-label="New sticky part">' + (Ed().items.length > 1 ? '<button type="button" class="kt-b" onclick="_e2FillOne(' + i + ',\'' + key + '\')" title="Copy this sticky part to the same end of every other DNA in the bin" style="padding:.15rem .45rem;color:#8E44AD;border:1px solid #8E44AD;">\u2B07 all</button>' : '') + '</label>' : '<span style="color:#8a7f72;flex-basis:100%;font-size:.7rem;">cannot be edited: ' + E(s.why) + '</span>') + '</div>';
      });
    }
    return h + '</div>';
  }
  function editHtml() {
    var e = Ed(); styles(); lists();
    var h = '<p style="font-size:.78rem;color:#8a7f72;margin:0 0 .6rem;line-height:1.5;">Finds the <b style="color:#4a4139;">recognition site</b> of the enzyme(s) you choose, shows the <b style="color:#4a4139;">sticky part it would leave</b>, and designs a primer that <b style="color:#4a4139;">binds around that part and changes only it</b>. Everything else stays exactly as it is, and the product is the same length. One normal PCR on linear DNA, so the site has to be near an end of the DNA.</p>';
    h += '<div class="kt-row" style="margin-top:0;"><span class="kt-lab">Enzymes</span>' + ENZ_LIST.map(function (k) { return '<label style="font-size:.78rem;display:flex;align-items:center;gap:.25rem;"><input type="checkbox" ' + (e.enz[k] ? 'checked' : '') + ' onchange="_e2Enz(\'' + k + '\',this.checked)"> ' + k + '</label>'; }).join('') + '</div>';
    h += vecCard();
    if (e.items.length > 1) h += '<div class="kt-card" style="margin-top:.45rem;background:#faf8f4;"><span class="kt-lab">Fill down the bin</span><div class="kt-row"><label style="font-size:.76rem;">start <input class="kt-in kt-seq" value="' + E(e.fillL || '') + '" oninput="_e2FillSet(\'fillL\',this.value)" placeholder="e.g. AGTC" style="width:84px;"></label><label style="font-size:.76rem;">end <input class="kt-in kt-seq" value="' + E(e.fillR || '') + '" oninput="_e2FillSet(\'fillR\',this.value)" placeholder="e.g. TCGA" style="width:84px;"></label><button type="button" class="kt-b" onclick="_e2FillDown()" style="color:#fff;background:#8E44AD;border:none;font-weight:600;">\u2B07 Fill down</button></div><div style="font-size:.7rem;color:#8a7f72;margin-top:.25rem;line-height:1.4;">Sets the new sticky part at the start and/or end of every DNA in the bin below (it replaces anything typed there). Sites whose sticky part is a different length are skipped. You can still change any one afterwards.</div></div>';
    e.items.forEach(function (it, i) { h += itemCard(it, i); });
    h += annealBox();
    h += '<div class="kt-row"><button type="button" class="kt-b" onclick="_e2AddDNA()" style="color:#5b7a5e;border:1px solid #5b7a5e;">+ Add DNA to the bin</button><button type="button" class="kt-b" onclick="_e2PickLib()" style="color:#8E44AD;border:1px solid #8E44AD;">+ Add DNAs from your lists\u2026</button><button type="button" class="kt-b" onclick="_e2Design()" ' + (e.loading ? 'disabled ' : '') + 'style="padding:.45rem 1rem;font-size:.82rem;font-weight:600;color:#fff;background:#5b7a5e;border:none;">' + (e.loading ? 'Designing\u2026' : 'Design primers') + '</button></div>';
    if (e.err) h += '<div style="font-size:.76rem;color:#c0392b;margin-top:.4rem;">' + E(e.err) + '</div>';
    var r = e.result;
    if (r) {
      h += '<div style="margin-top:.7rem;">';
      r.items.forEach(function (it, i) {
        if (!it.ok) { h += '<div class="kt-card" style="border-color:#c0392b;"><b style="font-size:.78rem;">' + E(it.name) + '</b><div style="font-size:.76rem;color:#c0392b;">' + E(it.error) + '</div></div>'; return; }
        h += '<div class="kt-card"><div style="display:flex;gap:.45rem;align-items:flex-start;"><input type="checkbox" ' + (e.sel[i] ? 'checked' : '') + ' onchange="_e2Sel(' + i + ',this.checked)" aria-label="Select" style="margin-top:.2rem;"><div style="flex:1;min-width:0;"><b style="font-size:.8rem;">' + E(it.name) + '</b> <span style="font-size:.72rem;color:#8a7f72;">' + fmt(it.length) + ' bp \u2192 ' + fmt(it.product_length) + ' bp (same length) \u00B7 ' + (it.verified ? '<span style="color:#2f5236;font-weight:600;">\u2713 verified: only the sticky part differs</span>' : '<span style="color:#a85a0c;">not verified</span>') + '</span>';
        it.changes.forEach(function (c) { h += '<div style="font-size:.76rem;margin-top:.3rem;">' + E(c.enzyme) + ' at the ' + (c.end === 'left' ? 'start' : 'end') + ' (site at base ' + (c.site_pos + 1) + ', ' + c.strand + ' strand): sticky part <b class="kt-seq">' + E(c.before) + '</b> \u2192 <b class="kt-seq" style="color:#a52a1f;">' + E(c.after) + '</b><div class="kt-prim" style="color:#6b6054;">\u2026' + E(c.context.replace(/\[|\]/g, function (m) { return m; })).replace('[', '<span class="kt-mut">').replace(']', '</span>') + '\u2026</div></div>'; });
        [['Forward', it.forward, '#2980b9'], ['Reverse', it.reverse, '#8e44ad']].forEach(function (p) { h += '<div class="kt-prim"><b style="color:' + p[2] + ';">' + p[0] + '</b> <span style="color:#8a7f72;">' + (p[1].role === 'changed' ? 'covers the sticky part' : 'plain end primer') + ' \u00B7 ' + p[1].full_seq.length + ' nt \u00B7 Tm ' + p[1].tm + ' \u00B0C</span><br>' + markPrimer(p[1]) + '</div>'; });
        (it.warnings || []).forEach(function (w) { h += '<div style="font-size:.72rem;color:#8a6d3b;margin-top:.15rem;">\u26A0\uFE0F ' + E(w) + '</div>'; });
        h += '<div style="margin-top:.3rem;"><button type="button" class="kt-b" onclick="_e2CopySeq(' + i + ')" style="color:#4682B4;border:1px solid #4682B4;">Copy the edited gBlock</button></div></div></div></div>';
      });
      var as = r.assembly;
      if (as) h += as.ok ? '<div class="kt-card" style="border-color:#5b7a5e;background:#f3f8f3;"><b style="font-size:.8rem;color:#2f5236;">\u2713 Assembled into ' + E(as.vector) + '</b> <span style="font-size:.74rem;color:#6b6054;">' + fmt(as.product_length) + ' bp circle \u00B7 ' + E(as.order.join(' \u2192 ')) + ' \u2192 (back to the start) \u00B7 cut with ' + E(as.enzyme) + '. It is offered below as a plasmid to save.</span></div>' : '<div class="kt-card" style="border-color:#c0392b;background:#fdf2f1;"><b style="font-size:.8rem;color:#a52a1f;">\u2717 These do not assemble into ' + E(as.vector) + '</b><div style="font-size:.74rem;color:#6b6054;margin-top:.2rem;">' + E(as.error || '') + '</div><div style="font-size:.72rem;color:#8a7f72;margin-top:.2rem;">Check that the start and end sticky parts match the vector (use <b>Match a vector</b> then <b>Fill</b>). The edited gBlocks can still be saved.</div></div>';
      var cs = r.checks || [], bad = cs.filter(function (c) { return c.level === 'bad' || c.level === 'warn'; }).length;
      h += '<div class="kt-card" style="border-color:' + (bad ? '#e67e22' : '#5b7a5e') + ';"><b style="font-size:.78rem;">' + (bad ? '\u26A0\uFE0F ' + bad + ' thing' + (bad === 1 ? '' : 's') + ' to look at' : '\u2713 Checks passed') + '</b> <span style="font-size:.7rem;color:#8a7f72;">overlapping and clashing primers, off-target binding, your primer list, and the sticky parts</span>';
      var ico = { ok: '\u2713', info: '\u2139\uFE0F', warn: '\u26A0\uFE0F', bad: '\u274C' }, col = { ok: '#2f5236', info: '#6b6054', warn: '#8a6d3b', bad: '#a52a1f' };
      ['bad', 'warn', 'ok', 'info'].forEach(function (lv) { cs.filter(function (c) { return c.level === lv; }).forEach(function (c) { h += '<div class="kt-chk" style="color:' + col[lv] + ';"><span>' + ico[lv] + '</span><span>' + E(c.text) + '</span></div>'; }); });
      h += '</div><div class="kt-row"><button type="button" class="kt-b" onclick="_e2Send(true)" style="color:#fff;background:#8E44AD;border:none;font-weight:600;">Save all\u2026</button><button type="button" class="kt-b" onclick="_e2Send(false)" style="color:#8E44AD;border:1px solid #8E44AD;">Save selected\u2026</button><span style="font-size:.7rem;color:#8a7f72;">saves the edited gBlocks, the assembled plasmid (if a vector was used) and each distinct primer once; opens a box where you choose where each goes: its list, Pending, or skip</span></div></div>';
    }
    return h;
  }
  function endsHtml() {
    var e = Ed(); styles();
    var seg = function (m, label) { var on = e.mode === m; return '<button type="button" class="kt-b" onclick="_e2Mode(\'' + m + '\')" style="' + (on ? 'background:#5b7a5e;color:#fff;border:1px solid #5b7a5e;font-weight:600;' : 'color:#4a4139;border:1px solid #d5cec0;') + '">' + label + '</button>'; };
    return '<div class="kt-row" style="margin:0 0 .6rem;">' + seg('edit', 'Edit existing sticky ends') + seg('manual', 'Add new ends (manual)') + '</div>' + (e.mode === 'manual' ? manualHtml() : editHtml());
  }

  /* ---- wire in ---- */
  var needs = ['_clRenderKLDMode', '_clRenderPDPanel'], missing = needs.filter(function (n) { return typeof window[n] !== 'function'; });
  if (missing.length) { if (window.console) console.warn('kld-tools: not installed, missing ' + missing.join(', ')); return; }
  var oKld = _clRenderKLDMode;
  _clRenderKLDMode = function () { var h = oKld.apply(this, arguments); try { return h + binHtml(); } catch (e) { if (window.console) console.warn('kld-tools:', e && e.message ? e.message : e); return h; } };
  var oPD = _clRenderPDPanel;
  _clRenderPDPanel = function () {
    var h = oPD.apply(this, arguments); if (!h) return h;
    try {
      var re = /<button onclick="_pdSetMode\('(custom|pcr|seq|kld)'\)"[^>]*>[\s\S]*?<\/button>/g, m, inactive = null, kldEnd = -1;
      while ((m = re.exec(h))) { if (!inactive && m[0].indexOf('font-weight:400') >= 0) inactive = m[0]; if (m[1] === 'kld') kldEnd = m.index + m[0].length; }
      if (kldEnd >= 0 && inactive) {
        var tab = inactive.replace(/_pdSetMode\('[a-z]+'\)/, "_pdSetMode('ends')").replace(/>[^<]*<\/button>$/, '>\u2194\uFE0F Ends</button>');
        if (_cl.pd.mode === 'ends') tab = tab.replace('font-weight:400', 'font-weight:600').replace('border-bottom:2px solid transparent', 'border-bottom:2px solid #5b7a5e');
        h = h.slice(0, kldEnd) + tab + h.slice(kldEnd);
        if (_cl.pd.mode === 'ends') { var empty = '<div style="padding:.9rem;"></div>'; var k = h.indexOf(empty); if (k >= 0) h = h.slice(0, k) + '<div style="padding:.9rem;">' + endsHtml() + '</div>' + h.slice(k + empty.length); }
      }
    } catch (e) { if (window.console) console.warn('kld-tools:', e && e.message ? e.message : e); }
    return h;
  };
})();
/* END (kld-tools) */


/* BEGIN (gibson-simulate) */
/* ── Gibson: Simulate (gibson-simulate) ───────────────────────────────────────────────────────────────────────────────────
   A third sub-tab next to Design and Run. Choose two or more pieces of DNA (from your library, the sequence that is open, or pasted),
   say for each whether it is amplified with a forward and reverse primer (chosen from your primer list or pasted) or used as it is, and
   simulate: the PCRs are run, the products are joined by their overlaps (any orientation, and any order for up to four pieces), and every
   junction is drawn strand by strand so you can see exactly what anneals. POST /api/cloning/gibson-simulate. Nothing is saved. */
(function () {
  function E(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function fmt(n) { return Number(n).toLocaleString(); }
  function errText(e) { var m = (e && e.message) ? e.message : String(e); try { var j = JSON.parse(m); if (j && j.detail) return typeof j.detail === 'string' ? j.detail : JSON.stringify(j.detail); } catch (x) {} return m; }
  function toast2(m, bad) { if (typeof toast === 'function') toast(m, !!bad); }
  function clean(s) { return String(s || '').replace(/\s+/g, '').toUpperCase(); }
  function S() { var ad = _cl.ad; if (!ad.sim) ad.sim = { pieces: [], circular: true, minOverlap: 15, autoOrient: true, autoOrder: true, result: null, running: false, n: 0 }; return ad.sim; }
  var DNA = {}, PR = {}, sig = '';
  function styles() {
    if (document.getElementById('ds-styles')) return;
    var st = document.createElement('style'); st.id = 'ds-styles';
    st.textContent = '.ds-card{border:1px solid #d5cec0;border-radius:6px;padding:.6rem .7rem;margin-bottom:.55rem;background:#fff}.ds-row{display:flex;gap:.4rem;align-items:center;flex-wrap:wrap;margin-top:.4rem}' +
      '.ds-in{padding:.28rem .4rem;border:1px solid #d5cec0;border-radius:3px;font-size:.78rem;box-sizing:border-box;min-width:0;font-family:inherit}.ds-seq{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:.72rem}' +
      '.ds-b{padding:.25rem .6rem;font-size:.72rem;border-radius:4px;cursor:pointer;background:#fff;font-family:inherit}.ds-lab{font-size:.66rem;letter-spacing:.08em;text-transform:uppercase;color:#8a7f72;font-weight:600}' +
      '.ds-pre{margin:.25rem 0 .1rem;padding:.45rem .55rem;background:#faf8f4;border:1px solid #e8e2d8;border-radius:4px;font-family:ui-monospace,Menlo,Consolas,monospace;font-size:.7rem;line-height:1.35;overflow-x:auto;white-space:pre}' +
      '@media (max-width:640px){.ds-b{min-height:34px}.ds-in{min-height:34px;font-size:16px}}';
    document.head.appendChild(st);
  }
  /* the searchable lists live outside the page's re-drawn area, so a library of thousands of primers is built once */
  function lists() {
    var seqs = _cl.sequences || [], s2 = seqs.length + ':' + (seqs[0] ? seqs[0].id : '') + ':' + (seqs.length ? seqs[seqs.length - 1].id : '');
    if (s2 === sig && document.getElementById('ds-dna-list')) return; sig = s2; DNA = {}; PR = {};
    var d = '', p = '';
    seqs.forEach(function (x) {
      if (x.type === 'primer') { if (x.sequence) { PR[x.name] = x; p += '<option value="' + E(x.name) + '">' + E(String(x.sequence).slice(0, 40)) + '</option>'; } }
      else if ((x.type === 'plasmid' || x.type === 'gblock' || x.type === 'part' || x.type === 'kitpart') && (x.has_file || x.has_seq)) { var v = x.name + ' \u00B7 ' + x.type; DNA[v] = x; d += '<option value="' + E(v) + '"></option>'; }
    });
    ['ds-dna-list', 'ds-primer-list'].forEach(function (id) { var o = document.getElementById(id); if (o) o.remove(); });
    var el = document.createElement('div'); el.style.display = 'none'; el.innerHTML = '<datalist id="ds-dna-list">' + d + '</datalist><datalist id="ds-primer-list">' + p + '</datalist>'; document.body.appendChild(el);
  }

  /* ---- pieces ---- */

  window._dsPickLib = function () {
    if (typeof window._dlPick !== 'function') { toast2('The library table needs the Choose parts update', true); return; }
    window._dlPick({ title: 'Add DNA from your lists', types: ['plasmid', 'gblock', 'part', 'kitpart'], multi: true, okLabel: 'Add', onPick: async function (items) {
      var s = S(), added = 0;
      for (var i = 0; i < items.length; i++) {
        try { var d = await window._dlLoad(items[i]); if (!d.seq) continue; while (s.pieces.length && !s.pieces[s.pieces.length - 1].seq) s.pieces.pop(); s.n++; var circ = d.topology === 'circular'; s.pieces.push({ name: d.name, auto: false, seq: d.seq, annotations: d.annotations || [], circular: circ, source: items[i].name + ' (' + items[i].type + ')', mode: circ ? 'pcr' : 'asis', fwd: '', fwdName: '', rev: '', revName: '' }); added++; }
        catch (e) { toast2('Could not load ' + items[i].name + ': ' + errText(e), true); }
      }
      s.result = null; if (added) toast2('Added ' + added + ' piece' + (added === 1 ? '' : 's')); _clRender();
    } });
  };
  window._dsPickPrimers = function (i) {
    if (typeof window._dlPick !== 'function') { toast2('The library table needs the Choose parts update', true); return; }
    window._dlPick({ title: 'Choose the primers for this piece', types: ['primer'], multi: true, max: 2, okLabel: 'Use', onPick: function (items) {
      var p = S().pieces[i]; if (!p) return;
      if (items.length === 2) { p.fwd = items[0].sequence; p.fwdName = items[0].name; p.rev = items[1].sequence; p.revName = items[1].name; }
      else { var w = !p.fwd ? 'fwd' : 'rev'; p[w] = items[0].sequence; p[w + 'Name'] = items[0].name; }
      S().result = null; _clRender();
    } });
  };
  window._dsAdd = function () { var s = S(); s.n++; s.pieces.push({ name: 'Piece ' + s.n, auto: true, seq: '', circular: false, source: '', mode: 'pcr', fwd: '', fwdName: '', rev: '', revName: '' }); s.result = null; _clRender(); };
  window._dsRemove = function (i) { var s = S(); s.pieces.splice(i, 1); s.result = null; _clRender(); };
  window._dsSet = function (i, k, v) { var p = S().pieces[i]; if (p) { p[k] = v; if (k === 'name') p.auto = false; if (k === 'fwd') p.fwdName = ''; if (k === 'rev') p.revName = ''; S().result = null; } };
  window._dsRedraw = function () { _clRender(); };
  window._dsMode = function (i, m) { S().pieces[i].mode = m; S().result = null; _clRender(); };
  window._dsTopo = function (i, c) { S().pieces[i].circular = !!c; S().result = null; _clRender(); };
  window._dsLoaded = function (i) {
    if (!_cl.parsed || !_cl.parsed.seq) { toast2('Open a sequence first', true); return; }
    var p = S().pieces[i], q = _cl.parsed; p.seq = q.seq; p.annotations = q.annotations || []; p.circular = String(q.topology || '').toLowerCase() === 'circular'; p.source = q.name || 'open sequence'; if (p.auto) p.name = q.name || p.name; p.mode = p.circular ? 'pcr' : p.mode; S().result = null; _clRender();
  };
  window._dsDNA = async function (i, val) {
    var it = DNA[val]; if (!it) return; var p = S().pieces[i];
    try { var d = await api('GET', '/api/cloning/sequences/' + it.type + '/' + it.id + '/parse'); p.seq = d.seq || d.sequence || ''; p.annotations = d.annotations || []; p.circular = String(d.topology || '').toLowerCase() === 'circular'; p.source = it.name + ' (' + it.type + ')'; if (p.auto) p.name = it.name; p.mode = p.circular ? 'pcr' : p.mode; S().result = null; }
    catch (e) { toast2('Could not load ' + it.name + ': ' + errText(e), true); }
    _clRender();
  };
  window._dsPrimer = function (i, which, val) { var it = PR[val]; if (!it) return; var p = S().pieces[i]; p[which] = it.sequence; p[which + 'Name'] = it.name; S().result = null; _clRender(); };
  window._dsOpt = function (k, v) { S()[k] = (k === 'minOverlap') ? (parseInt(v, 10) || 15) : !!v; S().result = null; };

  function card(p, i) {
    var h = '<div class="ds-card"><div style="display:flex;align-items:center;gap:.4rem;"><span class="ds-lab">Piece ' + (i + 1) + '</span><input class="ds-in" value="' + E(p.name) + '" oninput="_dsSet(' + i + ',\'name\',this.value)" style="flex:1;" aria-label="Name"><button type="button" class="ds-b" onclick="_dsRemove(' + i + ')" style="color:#c0392b;border:1px solid #e8b4b0;" aria-label="Remove">\u2715</button></div>';
    h += '<div class="ds-row"><span class="ds-lab" style="min-width:34px;">DNA</span><input class="ds-in" list="ds-dna-list" placeholder="search your library (plasmids, gBlocks, parts)\u2026" onchange="_dsDNA(' + i + ',this.value)" style="flex:1 1 200px;"><button type="button" class="ds-b" onclick="_dsLoaded(' + i + ')" style="color:#5b7a5e;border:1px solid #5b7a5e;">Use open sequence</button></div>';
    if (!p.seq || p._paste) h += '<textarea class="ds-in ds-seq" rows="3" placeholder="or paste the sequence here" oninput="_dsSet(' + i + ',\'seq\',this.value);_dsSet(' + i + ',\'source\',\'pasted\')" onchange="_dsRedraw()" style="width:100%;margin-top:.35rem;">' + E(p.seq) + '</textarea>';
    h += '<div style="font-size:.72rem;color:#6b6054;margin-top:.3rem;">' + (p.seq ? E(p.source || 'DNA') + ' \u00B7 <b>' + fmt(clean(p.seq).length) + ' bp</b> \u00B7 ' + (p.circular ? 'circular' : 'linear') + ' <button type="button" class="ds-b" onclick="_dsTopo(' + i + ',' + (p.circular ? 'false' : 'true') + ')" style="padding:.05rem .4rem;font-size:.66rem;color:#8a7f72;border:1px solid #d5cec0;">switch to ' + (p.circular ? 'linear' : 'circular') + '</button> <button type="button" class="ds-b" onclick="S_paste(' + i + ')" style="padding:.05rem .4rem;font-size:.66rem;color:#8a7f72;border:1px solid #d5cec0;">edit sequence</button>' : '<span style="color:#8a7f72;">No DNA yet: search the library, use the open sequence, or paste one.</span>') + '</div>';
    h += '<div class="ds-row"><span class="ds-lab">Use</span><label style="font-size:.76rem;display:flex;align-items:center;gap:.25rem;"><input type="radio" name="ds-m' + i + '" ' + (p.mode === 'pcr' ? 'checked' : '') + ' onchange="_dsMode(' + i + ',\'pcr\')"> amplify with primers</label><label style="font-size:.76rem;display:flex;align-items:center;gap:.25rem;"><input type="radio" name="ds-m' + i + '" ' + (p.mode === 'asis' ? 'checked' : '') + ' onchange="_dsMode(' + i + ',\'asis\')"> use as it is (linear DNA)</label></div>';
    if (p.mode === 'pcr') h += '<div class="ds-row"><span class="ds-lab" style="min-width:34px;">Primers</span><button type="button" class="ds-b" onclick="_dsPickPrimers(' + i + ')" style="color:#8E44AD;border:1px solid #8E44AD;">Browse your primer list\u2026</button><span style="font-size:.7rem;color:#8a7f72;">tick one or two</span></div>';
    if (p.mode === 'pcr') ['fwd', 'rev'].forEach(function (w) {
      h += '<div class="ds-row"><span class="ds-lab" style="min-width:34px;">' + (w === 'fwd' ? 'Fwd' : 'Rev') + '</span><input class="ds-in" list="ds-primer-list" placeholder="search primers\u2026" value="' + E(p[w + 'Name']) + '" onchange="_dsPrimer(' + i + ',\'' + w + '\',this.value)" style="flex:0 1 150px;">' +
        '<input class="ds-in ds-seq" value="' + E(p[w]) + '" placeholder="or paste the primer 5\u2032\u21923\u2032 (tail included)" oninput="_dsSet(' + i + ',\'' + w + '\',this.value)" style="flex:1 1 200px;"></div>';
    });
    return h + '</div>';
  }
  window.S_paste = function (i) { S().pieces[i]._paste = !S().pieces[i]._paste; _clRender(); };

  /* ---- run ---- */
  window._dsRun = async function () {
    var s = S(); if (s.pieces.length < 2) { toast2('Add at least two pieces of DNA', true); return; }
    s.running = true; s.result = null; _clRender();
    try {
      s.result = await api('POST', '/api/cloning/gibson-simulate', { circular: s.circular, min_overlap: s.minOverlap, auto_orient: s.autoOrient, auto_order: s.autoOrder,
        pieces: s.pieces.map(function (p) { return { name: p.name || 'piece', seq: clean(p.seq), annotations: p.annotations || [], circular: !!p.circular, mode: p.mode, fwd: clean(p.fwd), rev: clean(p.rev), fwd_name: p.fwdName || null, rev_name: p.revName || null }; }) });
    } catch (e) { s.result = { success: false, stage: 'request', error: errText(e), pieces: [] }; }
    s.running = false; _clRender();
  };
  function colorBars(l) { return E(l).replace(/\|/g, '<span style="color:#2f7d4f">|</span>').replace(/x/g, '<span style="color:#c0392b;font-weight:700">x</span>'); }
  function resultHtml(r) {
    var h = '<div style="margin-top:.7rem;">', ok = r.success;
    h += '<div style="border:1px solid ' + (ok ? '#5b7a5e' : '#c0392b') + ';border-left:3px solid ' + (ok ? '#5b7a5e' : '#c0392b') + ';border-radius:5px;padding:.55rem .75rem;background:' + (ok ? '#f3f8f3' : '#fdf2f1') + ';font-size:.8rem;color:#4a4139;line-height:1.5;">';
    if (ok) h += '<b style="color:#2f5236;">\u2713 These pieces assemble</b> into a <b>' + fmt(r.product_length) + ' bp</b> ' + (r.circular ? 'circular' : 'linear') + ' product: ' + E((r.order_names || []).join(' \u2192 ')) + (r.circular ? ' \u2192 (back to the start)' : '') + '.';
    else h += '<b style="color:#a52a1f;">\u2717 These pieces do not assemble.</b> ' + E(r.error || '');
    if (r.flipped && r.flipped.length) h += '<div style="font-size:.74rem;color:#8a6d3b;">\u21C5 To make them join, ' + r.flipped.map(E).join(', ') + ' had to be used as the <b>reverse complement</b>.</div>';
    if (r.reordered) h += '<div style="font-size:.74rem;color:#8a6d3b;">\u21C4 The pieces were put in a different order from the one you gave.</div>';
    if (r.attempts > 1) h += '<div style="font-size:.7rem;color:#8a7f72;">' + r.attempts + ' orientation / order combinations were tried.</div>';
    if (ok && r.features && r.features.given) h += '<div style="font-size:.74rem;color:#4a4139;">' + r.features.carried + ' of ' + r.features.given + ' feature' + (r.features.given === 1 ? '' : 's') + ' carried over to the product' + (r.features.carried < r.features.given ? ' (the rest lie outside the amplified part, or are cut by an overlap)' : '') + '.</div>';
    h += '</div>';
    if ((r.pieces || []).length) {
      h += '<div class="ds-lab" style="margin:.7rem 0 .25rem;">PCR of each piece</div>';
      r.pieces.forEach(function (p) {
        h += '<div style="font-size:.76rem;color:#4a4139;padding:.3rem 0;border-top:1px solid #ece6db;line-height:1.5;"><b>' + E(p.name) + '</b> \u00B7 ' + E(p.method) + (p.method === 'PCR' ? ' \u00B7 ' + fmt(p.template_length) + ' bp template \u2192 <b>' + fmt(p.product_length) + ' bp</b> product' : ' \u00B7 ' + fmt(p.product_length) + ' bp');
        if (p.fwd) h += '<br><span style="font-size:.72rem;color:#6b6054;">Fwd ' + E(p.fwd.name || '') + ' binds from base ' + fmt((p.fwd.start || 0) + 1) + ': ' + p.fwd.anneal_len + ' nt anneal' + (p.fwd.tail_len ? ' + <b>' + p.fwd.tail_len + ' nt tail</b>' : '') + (p.fwd.mismatches ? ', ' + p.fwd.mismatches + ' mismatch' : '') + (p.fwd.tm ? ', Tm ' + p.fwd.tm + ' \u00B0C' : '') + '</span>';
        if (p.rev) h += '<br><span style="font-size:.72rem;color:#6b6054;">Rev ' + E(p.rev.name || '') + ' binds up to base ' + fmt(p.rev.end || 0) + ': ' + p.rev.anneal_len + ' nt anneal' + (p.rev.tail_len ? ' + <b>' + p.rev.tail_len + ' nt tail</b>' : '') + (p.rev.mismatches ? ', ' + p.rev.mismatches + ' mismatch' : '') + (p.rev.tm ? ', Tm ' + p.rev.tm + ' \u00B0C' : '') + '</span>';
        if (p.extra_products) h += '<br><span style="font-size:.72rem;color:#8a6d3b;">\u26A0\uFE0F these primers can also make ' + p.extra_products + ' other product' + (p.extra_products === 1 ? '' : 's') + '; the best one was used.</span>';
        h += '</div>';
      });
    }
    if ((r.junctions || []).length) {
      h += '<div class="ds-lab" style="margin:.7rem 0 .25rem;">How the ends anneal</div><div style="font-size:.7rem;color:#8a7f72;margin-bottom:.2rem;">Top: the 3\u2032 end of one fragment (UPPER CASE = the overlap, lower case = what lies before it). Bottom: the strand of the next fragment it pairs with.  <span style="color:#2f7d4f">|</span> pairs, <span style="color:#c0392b">x</span> mismatch.</div>';
      r.junctions.forEach(function (j) {
        h += '<div style="margin-bottom:.5rem;"><div style="font-size:.76rem;color:#4a4139;"><b>' + E(j.from_name) + '</b> \u2192 <b>' + E(j.to_name) + '</b> \u00B7 ' + (j.found ? fmt(j.overlap_len) + ' bp overlap \u00B7 ' + (j.identity != null ? j.identity + '% identity' : '') + (j.tm ? ' \u00B7 Tm ' + j.tm + ' \u00B0C' : '') + (j.diagram ? ' \u00B7 GC ' + j.diagram.gc + '%' : '') : '<b style="color:#c0392b;">no overlap found</b>') + '</div>';
        if (j.diagram) h += '<div class="ds-pre">' + E(j.diagram.top) + '\n' + colorBars(j.diagram.bars) + '\n' + E(j.diagram.bottom) + '</div>';
        else if (j.ends) h += '<div class="ds-pre">end of ' + E(j.from_name) + ':   ...' + E(j.ends.a_end) + '\nstart of ' + E(j.to_name) + ': ' + E(j.ends.b_start) + '...</div>';
        h += '</div>';
      });
    }
    (r.warnings || []).forEach(function (w) { h += '<div style="font-size:.74rem;color:#8a6d3b;">\u26A0\uFE0F ' + E(w) + '</div>'; });
    if (ok) h += '<div class="ds-row"><button type="button" class="ds-b" onclick="_dsPreview()" style="color:#fff;background:#8E44AD;border:none;">\uD83D\uDC41 Preview product</button><button type="button" class="ds-b" onclick="_dsCopy()" style="color:#4682B4;border:1px solid #4682B4;">Copy product (FASTA)</button></div>';
    return h + '</div>';
  }
  window._dsPreview = function () {
    var r = S().result; if (!r || !r.product_seq) return; history.pushState({ cl: 'product' }, '', '#product');
    var topo = r.circular ? 'circular' : 'linear', product = { name: 'Gibson simulation', seq: r.product_seq, sequence: r.product_seq, length: r.product_seq.length, annotations: r.product_annotations || [], topology: topo };
    _cl.pd._productPreview = product; _cl.pd._productBaseBody = { mode: 'gibson-run', product_seq: r.product_seq, product_annotations: r.product_annotations || [] }; _cl.parsed = product; _cl.pd._viewingProduct = true; _cl.pd._saveTopo = topo; _clRender();
  };
  window._dsCopy = function () { var r = S().result; if (!r) return; try { navigator.clipboard.writeText('>Gibson_simulation_' + r.product_length + 'bp\n' + r.product_seq).then(function () { toast2('Product copied'); }, function () { toast2('Copying was blocked by the browser', true); }); } catch (e) { toast2('Copying is not available here', true); } };

  function simBody() {
    var s = S(); styles(); lists();
    var h = '<p style="font-size:.78rem;color:#8a7f72;margin:0 0 .7rem;line-height:1.5;">Pick <b style="color:#4a4139;">two or more pieces of DNA</b> (a plasmid, gBlock or part from your library, the open sequence, or pasted DNA). For each, choose the <b style="color:#4a4139;">forward and reverse primers</b> that amplify it. The PCRs are simulated, the products are joined by their overlaps, and you see how the ends anneal. Orientation and order are worked out for you.</p>';
    s.pieces.forEach(function (p, i) { h += card(p, i); });
    h += '<div class="ds-row" style="margin:.3rem 0 .6rem;"><button type="button" class="ds-b" onclick="_dsAdd()" style="color:#5b7a5e;border:1px solid #5b7a5e;font-weight:600;">+ Add DNA</button><button type="button" class="ds-b" onclick="_dsPickLib()" style="color:#8E44AD;border:1px solid #8E44AD;font-weight:600;">+ Add DNA from your lists\u2026</button></div>';
    h += '<div class="ds-row" style="margin-bottom:.4rem;"><label style="font-size:.76rem;display:flex;align-items:center;gap:.3rem;">min overlap <input class="ds-in" type="number" min="10" max="60" value="' + s.minOverlap + '" oninput="_dsOpt(\'minOverlap\',this.value)" style="width:64px;"> bp</label>' +
      '<label style="font-size:.76rem;display:flex;align-items:center;gap:.25rem;"><input type="checkbox" ' + (s.circular ? 'checked' : '') + ' onchange="_dsOpt(\'circular\',this.checked)"> circular product</label>' +
      '<label style="font-size:.76rem;display:flex;align-items:center;gap:.25rem;"><input type="checkbox" ' + (s.autoOrient ? 'checked' : '') + ' onchange="_dsOpt(\'autoOrient\',this.checked)"> try other orientations</label>' +
      '<label style="font-size:.76rem;display:flex;align-items:center;gap:.25rem;"><input type="checkbox" ' + (s.autoOrder ? 'checked' : '') + ' onchange="_dsOpt(\'autoOrder\',this.checked)"> try other orders (up to 4)</label></div>';
    h += '<button type="button" class="ds-b" onclick="_dsRun()" ' + (s.running || s.pieces.length < 2 ? 'disabled ' : '') + 'style="padding:.45rem 1rem;font-size:.82rem;font-weight:600;color:#fff;background:#2980b9;border:none;' + (s.running || s.pieces.length < 2 ? 'opacity:.55;' : '') + '">' + (s.running ? 'Simulating\u2026' : '\u25B6 Simulate assembly') + '</button>' + (s.pieces.length < 2 ? ' <span style="font-size:.74rem;color:#8a7f72;">add at least two pieces</span>' : '');
    if (s.result) h += resultHtml(s.result);
    return h;
  }
  function bar(sub) {
    function btn(k, label, first) { var on = sub === k; return '<button onclick="_adSetGibsonSub(\'' + k + '\')" style="padding:.35rem .8rem;font-size:.74rem;font-weight:' + (on ? '600' : '400') + ';border:none;' + (first ? '' : 'border-left:1px solid #d5cec0;') + 'cursor:pointer;background:' + (on ? '#5b7a5e' : '#fff') + ';color:' + (on ? '#fff' : '#4a4139') + ';">' + label + '</button>'; }
    return '<div style="display:flex;gap:0;margin-bottom:.7rem;border:1px solid #d5cec0;border-radius:5px;overflow:hidden;width:fit-content;max-width:100%;flex-wrap:wrap;">' + btn('design', '\uD83E\uDDE9 Design', true) + btn('run', '\u25B6 Run', false) + btn('sim', '\uD83D\uDD2C Simulate', false) + '</div>';
  }

  var needs = ['_clRenderGibsonTab'], missing = needs.filter(function (n) { return typeof window[n] !== 'function'; });
  if (missing.length) { if (window.console) console.warn('gibson-simulate: not installed, missing ' + missing.join(', ')); return; }
  var oTab = _clRenderGibsonTab, START = '<div style="display:flex;gap:0;margin-bottom:.7rem;border:1px solid #d5cec0;border-radius:5px;overflow:hidden;width:fit-content;">';
  _clRenderGibsonTab = function () {
    var sub = _cl.ad.gibsonSub || 'design';
    if (sub === 'sim') { try { return bar('sim') + simBody(); } catch (e) { if (window.console) console.warn('gibson-simulate:', e && e.message ? e.message : e); return bar('sim'); } }
    var h = oTab.apply(this, arguments);
    try {
      var i = h.indexOf(START);
      if (i >= 0) { var j = h.indexOf('</div>', i); if (j > i) h = h.slice(0, i) + bar(sub) + h.slice(j + 6); }      // the Run tab draws its own two-button bar: make it three
      else h = bar(sub) + h;                                                                                           // the Design tab draws NONE (the original builds it, then throws it away), so Run was unreachable
    } catch (e) { /* the original output stays */ }
    return h;
  };
})();
/* END (gibson-simulate) */

/* BEGIN (natural-order) */
(function () {
  if (typeof _clLoadSequences !== 'function') { if (window.console) console.warn('natural-order: not installed, missing _clLoadSequences'); return; }
  /* One place decides the order of the whole DNA library (the picker table, the Cloning sidebar, the designer
     dropdowns and the name lists all read _cl.sequences). Names compare the way people count: p5 before p11.
     The comparison is the DNA manager's own (_dnaNaturalCmp), so every list agrees. */
  var PRIMERS_BY_NAME = true;      // false keeps primers in the order they were made
  function str(v) { return String(v == null ? '' : v); }
  function natSort(list) {
    if (!Array.isArray(list) || list.length < 2 || typeof _dnaNaturalCmp !== 'function') return list;
    var rank = {}, n = 0;
    list.forEach(function (x) { if (!(x.type in rank)) rank[x.type] = n++; });   // the type blocks stay in the order the server sent them
    var pairs = list.map(function (x, i) { return [x, i]; });
    pairs.sort(function (a, b) {
      var x = a[0], y = b[0];
      if (rank[x.type] !== rank[y.type]) return rank[x.type] - rank[y.type];
      if (x.type === 'primer' && !PRIMERS_BY_NAME) return a[1] - b[1];
      if (x.type === 'kitpart') { var k = _dnaNaturalCmp(str(x.kit_name), str(y.kit_name)); if (k) return k; }
      return _dnaNaturalCmp(str(x.name), str(y.name)) || (a[1] - b[1]);
    });
    return pairs.map(function (p) { return p[0]; });
  }
  var orig = _clLoadSequences;
  _clLoadSequences = function () {
    var p = orig.apply(this, arguments);
    if (!p || typeof p.then !== 'function') return p;
    return p.then(function (r) { try { _cl.sequences = natSort(_cl.sequences); } catch (e) { /* keep the server's order */ } return r; });
  };
})();
/* END (natural-order) */

/* BEGIN (gibson-sim-annotations) */
(function () {
  if (typeof window._dsSet !== 'function' || typeof _cl === 'undefined') { if (window.console) console.warn('gibson-sim-annotations: not installed, missing _dsSet'); return; }
  /* A piece's features are positions on ITS sequence. If that sequence is edited by hand, the positions are wrong, so they are dropped
     (and you are told once). Changes of case or spaces do not count. */
  function norm(s) { return String(s || '').replace(/\s+/g, '').toUpperCase(); }
  var orig = window._dsSet;
  window._dsSet = function (i, k, v) {
    var sim = _cl.ad && _cl.ad.sim, p = sim && sim.pieces && sim.pieces[i], before = p ? norm(p.seq) : '';
    var r = orig.apply(this, arguments);
    try {
      if (k === 'seq' && p && p.annotations && p.annotations.length && norm(p.seq) !== before) {
        p.annotations = [];
        if (typeof toast === 'function') toast('The features of that piece were dropped because its sequence was edited');
      }
    } catch (e) { /* the edit itself is already made */ }
    return r;
  };
})();
/* END (gibson-sim-annotations) */

/* BEGIN (topology-tools) */
(function () {
  var need = ['_clRenderIPCRPanel', '_ipcrPreview', '_ipcrSave', '_clRender', '_clLoadSequences', '_clSelectSequence'], missing = need.filter(function (n) { return typeof window[n] !== 'function'; });
  if (missing.length || typeof _cl === 'undefined') { if (window.console) console.warn('topology-tools: not installed, missing ' + (missing.join(', ') || '_cl')); return; }
  /* 1. iPCR: the product can be made circular.  Linear | Circular above the Save buttons (state: _cl.ipcr._saveTopo, which the Save already read).
        Circular joins the two ends. If they share an overlap (Gibson-style tails) one copy of it is dropped, as the assembled circle contains it
        once. View in Map, Save and Copy then use the circle.
     2. Any saved sequence: a "Make circular / Make linear" button by the topology label in the Cloning toolbar (the server flips the .gb's LOCUS line,
        keeps a backup, and refuses to linearise across features that wrap the origin). */
  var MIN_OVERLAP = 15;
  function E(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function fmt(n) { return Number(n).toLocaleString(); }
  (function css() {
    if (document.getElementById('ti-css')) return; var st = document.createElement('style'); st.id = 'ti-css';
    st.textContent = '.ti-row{padding:.4rem .7rem;display:flex;gap:.5rem;align-items:center;flex-wrap:wrap;border-top:1px solid #e8e2d8;background:#faf8f4}' +
      '.ti-lab{font-size:.68rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:600}.ti-seg{display:inline-flex;border:1px solid #5b7a5e;border-radius:4px;overflow:hidden}' +
      '.ti-b{padding:.25rem .65rem;font-size:.74rem;border:none;background:#fff;color:#5b7a5e;cursor:pointer;font-family:inherit}.ti-b+.ti-b{border-left:1px solid #5b7a5e}.ti-b.on{background:#5b7a5e;color:#fff;font-weight:600}' +
      '.ti-note{font-size:.72rem;color:#6b6054;line-height:1.45;flex:1 1 200px;min-width:0}.ti-tb{padding:.15rem .45rem;font-size:.7rem;color:#5b7a5e;border:1px solid #5b7a5e;border-radius:3px;background:#fff;cursor:pointer;margin-left:.4rem;font-family:inherit}' +
      '@media (max-width:640px){.ti-b{min-height:34px}.ti-tb{min-height:30px}}';
    document.head.appendChild(st);
  })();

  /* ---- the iPCR product as a circle ---- */
  function overlapLen(seq) {                      // the longest stretch (at least MIN_OVERLAP) that the end of the product shares with its own start
    var s = String(seq || '').toUpperCase(), n = s.length;
    for (var k = Math.floor(n / 2); k >= MIN_OVERLAP; k--) if (s.slice(n - k) === s.slice(0, k)) return k;
    return 0;
  }
  function circ(p) {
    var seq = String(p.product_seq || ''), k = overlapLen(seq), L = seq.length, keep = L - k;
    if (!k) return { primary: p, k: 0, from: L, to: L };
    var anns = [];
    (p.product_annotations || []).forEach(function (a) {          // features inside the dropped copy go with it; one that runs into it is cut at the junction
      if (a.start >= keep) return;
      var b = {}; for (var key in a) b[key] = a[key];
      if (b.end > keep) b.end = keep;
      if (b.end > b.start) anns.push(b);
    });
    anns.push({ name: 'End overlap (' + k + ' bp)', start: 0, end: k, direction: 1, color: 'rgba(41,128,185,0.3)', type: 'overlap' });
    var c = {}; for (var key2 in p) c[key2] = p[key2];
    c.product_seq = seq.slice(0, keep); c.product_length = keep; c.product_annotations = anns;
    return { primary: c, k: k, from: L, to: keep };
  }
  window._ipcrTopo = function (v) { _cl.ipcr._saveTopo = (v === 'circular') ? 'circular' : 'linear'; _clRender(); };

  var oPanel = _clRenderIPCRPanel;
  _clRenderIPCRPanel = function () {
    var h = oPanel.apply(this, arguments);
    try {
      var ip = _cl.ipcr, r = ip && ip.result, p = r && r.primary; if (!p || !p.product_seq) return h;
      var circular = ip._saveTopo === 'circular', c = circ(p), note;
      if (circular) note = c.k ? 'Circular: the ' + c.k + ' bp overlap shared by the two ends is merged, so the circle is <b>' + fmt(c.to) + ' bp</b> (the PCR product is ' + fmt(c.from) + ' bp). View in Map, Save and Copy use the circle.'
                               : 'Circular: the two ends are joined as they are (blunt-end ligation or KLD), <b>' + fmt(c.from) + ' bp</b>. View in Map, Save and Copy use the circle.';
      else note = c.k ? 'The two ends share a ' + c.k + ' bp overlap. Choose Circular to merge it, as a Gibson assembly would.' : 'A linear fragment. Choose Circular to join its two ends.';
      var row = '<div id="cl-ipcr-topo" class="ti-row"><span class="ti-lab">Product</span><span class="ti-seg">' +
        '<button type="button" class="ti-b' + (circular ? '' : ' on') + '" onclick="_ipcrTopo(\'linear\')">Linear</button>' +
        '<button type="button" class="ti-b' + (circular ? ' on' : '') + '" onclick="_ipcrTopo(\'circular\')">Circular</button></span><span class="ti-note">' + note + '</span></div>';
      var mark = h.indexOf('Primary Product'), anchor = '<div style="padding:.4rem .7rem;display:flex;gap:.4rem;border-top:1px solid #e8e2d8;flex-wrap:wrap;align-items:center;">';
      var at = mark < 0 ? -1 : h.indexOf(anchor, mark);
      if (at < 0) return h;
      h = h.slice(0, at) + row + h.slice(at);
      if (circular && c.k) h = h.split("writeText('" + esc(p.product_seq) + "')").join("writeText('" + esc(c.primary.product_seq) + "')");     // the Copy button
    } catch (e) { /* the panel is drawn without the extra row */ }
    return h;
  };

  function asCircle(fn) {                         // run an original with the circle in place of the linear product, then put the product back
    return function () {
      var ip = _cl.ipcr, r = ip && ip.result, p = r && r.primary;
      if (!p || ip._saveTopo !== 'circular') return fn.apply(this, arguments);
      r.primary = circ(p).primary;
      try { return fn.apply(this, arguments); } finally { r.primary = p; }
    };
  }
  var oPreview = _ipcrPreview;
  _ipcrPreview = function () {
    var circular = _cl.ipcr && _cl.ipcr._saveTopo === 'circular';
    var out = asCircle(oPreview).apply(this, arguments);
    if (circular && _cl.pd && _cl.pd._productPreview) {          // the original always says linear
      _cl.pd._productPreview.topology = 'circular'; if (_cl.parsed) _cl.parsed.topology = 'circular'; _cl.pd._saveTopo = 'circular';
      if (typeof _seqVizForceRefresh === 'function') _seqVizForceRefresh();
      _clRender();
    }
    return out;
  };
  _ipcrSave = asCircle(_ipcrSave);

  /* ---- any saved sequence: Make circular / Make linear ---- */
  window._clTopoBtn = function () {
    try {
      var sel = _cl.selected, q = _cl.parsed;
      if (!sel || !q || (_cl.pd && _cl.pd._viewingProduct) || sel.type === 'primer') return '';
      var isCirc = String(q.topology || '').toLowerCase().indexOf('circular') >= 0;
      return '<button type="button" class="ti-tb" onclick="_clSetTopology()" title="' + (isCirc ? 'Store this sequence as linear (a backup of the .gb is kept)' : 'Store this sequence as circular (a backup of the .gb is kept)') + '">' + (isCirc ? '\u2192 Make linear' : '\u21BB Make circular') + '</button>';
    } catch (e) { return ''; }
  };
  window._clSetTopology = async function () {
    var sel = _cl.selected, q = _cl.parsed; if (!sel || !q) return;
    var was = String(q.topology || '').toLowerCase().indexOf('circular') >= 0 ? 'circular' : 'linear';
    try {
      var r = await api('POST', '/api/cloning/sequences/' + sel.type + '/' + sel.id + '/toggle-topology');
      var now = (r && r.new_topology) ? r.new_topology : (was === 'circular' ? 'linear' : 'circular');
      toast('Now ' + now + '. The old .gb is backed up.');
      /* re-selecting an open sequence only switches to its cached tab, so the open sequence is updated here (the tab snapshots it when you switch away) */
      if (_cl.parsed && _cl.selected && _cl.selected.type === sel.type && _cl.selected.id === sel.id) _cl.parsed.topology = now;
      if (typeof _seqVizForceRefresh === 'function') _seqVizForceRefresh();
      try { await _clLoadSequences(); } catch (x) { /* the lists catch up on the next visit */ }      // a database-only sequence now has a .gb
      _clRender();
    } catch (e) {
      var msg = (e && e.message) ? e.message : String(e);
      try { var j = JSON.parse(msg), d = j.detail; msg = (d && typeof d === 'object') ? ((d.error || '') + (d.detail ? ': ' + d.detail : '')) : (d || msg); } catch (x) { /* plain text */ }
      toast('Could not change the topology. ' + msg, true);
    }
  };
})();
/* END (topology-tools) */

/* BEGIN (back-to-template) */
(function () {
  var need = ['_pdExitProductPreview', '_clTabSwitch', '_clRender'], missing = need.filter(function (n) { return typeof window[n] !== 'function'; });
  if (missing.length || typeof _cl === 'undefined') { if (window.console) console.warn('back-to-template: not installed, missing ' + (missing.join(', ') || '_cl')); return; }
  /* Previewing a product (iPCR "View in Map", an assembly's "Preview product", a designer's product) puts the PRODUCT into the open sequence's slot.
     "Back to Template" used to switch the preview off but leave the product there: re-selecting an open sequence only re-focuses its tab, so you had to
     close the tab and open the sequence again. Now whenever a product is on screen WITHOUT being in preview mode (however you got there: the Back to
     Template button, the browser's Back, clicking the tab or the sequence's name, switching tabs and back) the template is reloaded from the library.
     Everything else you had stays: the iPCR result and its Circular choice, the assembly designer's pieces and result. */
  var healing = {};

  function reload(sel) {
    return api('GET', '/api/cloning/sequences/' + sel.type + '/' + sel.id + '/parse').then(function (d) {
      var cur = _cl.selected;
      if (!cur || cur.type !== sel.type || cur.id !== sel.id || (_cl.pd && _cl.pd._viewingProduct)) return;     // you have moved on
      _cl.parsed = d;
      if (typeof _seqVizForceRefresh === 'function') _seqVizForceRefresh();
      _clRender();
      setTimeout(function () { try { if (typeof _clRenderSeqViz === 'function') _clRenderSeqViz(); } catch (e) { /* the map draws on the next render */ } }, 50);
    }, function (e) { if (typeof toast === 'function') toast('Could not reload the template: ' + ((e && e.message) ? e.message : e), true); });
  }
  function heal() {                                 // a product is showing as if it were the sequence: bring the template back
    var q = _cl.parsed, sel = _cl.selected;
    if (!q || !q.__isProduct || (_cl.pd && _cl.pd._viewingProduct) || !sel) return;
    var key = sel.type + ':' + sel.id; if (healing[key]) return; healing[key] = 1;
    var done = function () { delete healing[key]; };
    reload(sel).then(done, done);
  }
  function leave() {                                // what the Back to Template button does: the same resets as before, no history.back()
    var sel = _cl.selected; if (!sel || !(_cl.pd && _cl.pd._viewingProduct)) return;
    _cl.pd._viewingProduct = false; _cl.pd._productPreview = null; _cl.pd._productBaseBody = null; _cl.pd._saveTopo = 'circular';
    try { if (history.state && history.state.cl === 'product') history.replaceState({ cl: 'seq', type: sel.type, id: sel.id }, '', '#' + sel.type + '/' + sel.id); } catch (e) { /* the address bar keeps #product */ }
    heal();
  }

  var oRender = _clRender;
  _clRender = function () {
    if (_cl.pd && _cl.pd._viewingProduct && _cl.parsed && !_cl.parsed.__isProduct) {   // remember which object is the product (it is not copied to anything that is sent anywhere)
      try { Object.defineProperty(_cl.parsed, '__isProduct', { value: true, configurable: true }); } catch (e) { /* untagged: the old behaviour */ }
    }
    var out = oRender.apply(this, arguments);
    try { heal(); } catch (e) { /* the page is drawn as it was */ }
    return out;
  };
  window._clRender = _clRender;

  _pdExitProductPreview = function () { leave(); };
  window._pdExitProductPreview = _pdExitProductPreview;

  var oSwitch = _clTabSwitch;
  _clTabSwitch = function (idx) {
    if (idx === _clActiveTab && _cl.pd && _cl.pd._viewingProduct && _cl.selected) { leave(); return idx; }     // clicking the sequence you are already on while previewing = back to it
    return oSwitch.apply(this, arguments);
  };
  window._clTabSwitch = _clTabSwitch;

  window.addEventListener('popstate', function () { setTimeout(function () { try { heal(); } catch (e) { /* nothing to do */ } }, 0); });   // the app's own handler has run by then
})();
/* END (back-to-template) */

/* BEGIN (cloning-aa-annotate) */
(function () {
  var need = ['_clTopoBtn', '_saAutoRun', '_clRender'], missing = need.filter(function (n) { return typeof window[n] !== 'function'; });
  if (missing.length || typeof _cl === 'undefined') { if (window.console) console.warn('cloning-aa-annotate: not installed, missing ' + (missing.join(', ') || '_cl')); return; }
  /* ✨ Annotate: auto-annotation from your own past DNA files (and the common features) already exists, but it was three clicks deep (Analysis, the Annotate tab,
     Find features). This button next to the topology label opens the Annotate tab and runs it at once, with the options you last used (and never with both
     sources switched off). It lists suggestions to tick and add; nothing is added by itself.
     (The amino-acid change in this patch is made by edits in the main cloning code: CDS features are translated automatically, and the Aa button cycles
     automatic -> off -> all.) */
  function eligible() { var sel = _cl.selected, q = _cl.parsed; return !!(sel && q && !(_cl.pd && _cl.pd._viewingProduct) && sel.type !== 'primer'); }
  var oTopo = _clTopoBtn;
  _clTopoBtn = function () {
    var h = oTopo.apply(this, arguments) || '';
    try { if (eligible()) h += '<button type="button" class="ti-tb" onclick="_clAutoNow()" title="Find known features in this sequence: ones learned from your past DNA files and the common features. You choose which to add.">\u2728 Annotate</button>'; } catch (e) { /* the toolbar is drawn without it */ }
    return h;
  };
  window._clAutoNow = function () {
    if (!eligible()) return;
    var au = _cl.sa.auto;
    _cl.sa.expanded = true; _cl.sa.mode = 'auto';
    if (!au.useBundled && !au.useMine) au.useMine = true;        // never run with nothing to look in
    _clRender();
    setTimeout(function () {
      _saAutoRun();
      var b = document.querySelector('button[onclick="_saAutoRun()"]'); if (b && b.scrollIntoView) b.scrollIntoView({ block: 'nearest' });
    }, 30);
  };
})();
/* END (cloning-aa-annotate) */

/* BEGIN (cl-save-details) */
(function () {
  if (typeof api !== 'function' || typeof _cl === 'undefined') { if (window.console) console.warn('cl-save-details: not installed, api() or _cl is missing'); return; }
  /* Cloning has ONE save popup ("Save DNA"): the iPCR, product, fragment and Add Primer saves all open it. It now asks for what the DNA manager needs, per row: a Use and a
     Project (edited into the popup's own code). This block supplies the project of a NUMBER: a plasmid called pMR312 belongs to whatever project you chose for that hundred in the
     DNA manager (Edit mode > Projects by the hundred). window._clLoadProjMap() reads those choices when the popup opens, and window._clDerivedProject(kind, name) answers for a name.
     The server fills the same project in for any save that arrives without one (so it holds whichever way a save is made).
     The older primer design "Save primers" button posted straight to a route that knew no project; it now opens the same popup, with the primers numbered by your prefix. */
  var TBL = { plasmid: 'plasmids', primer: 'primers', gblock: 'gblocks', part: 'parts', kitpart: 'kit_parts' }, MAP = null, mapP = null;
  window._clLoadProjMap = function (force) {
    if (force) { MAP = null; mapP = null; }
    if (MAP) return Promise.resolve(MAP);
    if (!mapP) mapP = api('GET', '/api/dna/blocks').then(function (r) {
      MAP = { cfg: {}, proj: {} };
      ((r && r.cfg) || []).forEach(function (c) { MAP.cfg[c.tbl + '|' + c.prefix] = { size: c.size, enabled: !!c.enabled }; });
      ((r && r.proj) || []).forEach(function (p) { MAP.proj[p.tbl + '|' + p.prefix + '|' + p.block] = p.project; });
      return MAP;
    }, function () { MAP = { cfg: {}, proj: {} }; return MAP; });
    return mapP;
  };
  window._clDerivedProject = function (kind, name) {
    if (!MAP) return ''; var tbl = TBL[kind]; if (!tbl) return '';
    var m = /^(.*?)(\d+)$/.exec(String(name || '')); if (!m || m[2] !== String(parseInt(m[2], 10))) return '';
    var c = MAP.cfg[tbl + '|' + m[1]]; if (!c || !c.enabled) return '';
    return MAP.proj[tbl + '|' + m[1] + '|' + Math.floor(parseInt(m[2], 10) / c.size)] || '';
  };
  if (typeof _pdSavePrimers === 'function' && typeof window._alOpen === 'function') {
    _pdSavePrimers = function () {
      var items = window._pdSaveItems; if (!items || !items.length) { toast('Nothing to save', true); return; }
      Promise.resolve(window._alOpen(items.map(function (it) { return { name: '', seq: it.seq, kind: 'primer', use: it.label || '' }; }), { mode: 'primers', title: 'Primer design' }))
        .then(function () { if (window._alAutoName) window._alAutoName(); });
    };
    window._pdSavePrimers = _pdSavePrimers;
  }
})();
/* END (cl-save-details) */

/* BEGIN (pairs-cloning) */
(function () {
  if (typeof _clRender !== 'function' || typeof _clRenderIPCRPanel !== 'function' || typeof _cl === 'undefined' || typeof api !== 'function') { if (window.console) console.warn('pairs-cloning: not installed, a Cloning function is missing'); return; }
  /* Primer pairs in Cloning (pairs-cloning). The DNA manager's Pairs tab (dna-pairs block in import_data.js) sets window._pairPending and opens the pair's plasmid here;
     the first _clRender after that plasmid is the open sequence applies the pair:
       1. iPCR panel: forward and reverse boxes (and names) are filled and the panel opens;
       2. Gibson Simulate: the plasmid is added as a piece, amplified with the pair (the Assembly designer opens on Simulate);
       3. the map: "Primers that bind" is switched on and narrowed to the pair's two primers.
     Nothing is run and nothing is saved. The iPCR panel also gets a "Pairs for this plasmid" row, so a pair can be loaded without leaving Cloning. */
  function E(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function say(m, bad) { if (typeof toast === 'function') toast(m, !!bad); }
  var CACHE = {};
  window._pairCacheClear = function () { CACHE = {}; };

  function applyPair(p) {
    var parsed = _cl.parsed; if (!parsed || !parsed.seq) return;
    var did = [];
    var ip = _cl.ipcr; ip.primer1 = p.fwd.sequence || ''; ip.name1 = p.fwd.name || 'Forward'; ip.primer2 = p.rev.sequence || ''; ip.name2 = p.rev.name || 'Reverse';
    ip.result = null; ip.loading = false; ip._picking = null; ip.expanded = true; did.push('iPCR');
    var ad = _cl.ad; ad.expanded = true; ad.mode = 'gibson'; ad.gibsonSub = 'sim';
    var s = ad.sim || (ad.sim = { pieces: [], circular: true, minOverlap: 15, autoOrient: true, autoOrder: true, result: null, running: false, n: 0 });
    while (s.pieces.length && !s.pieces[s.pieces.length - 1].seq) s.pieces.pop();
    var src = (parsed.name || 'plasmid') + ' (plasmid)';
    var dup = s.pieces.filter(function (x) { return x.source === src && x.fwdName === p.fwd.name && x.revName === p.rev.name; })[0];
    if (!dup) { s.n++; s.pieces.push({ name: parsed.name || 'plasmid', auto: false, seq: parsed.seq, annotations: parsed.annotations || [], circular: String(parsed.topology || '').toLowerCase() === 'circular', source: src, mode: 'pcr', fwd: p.fwd.sequence || '', fwdName: p.fwd.name || '', rev: p.rev.sequence || '', revName: p.rev.name || '' }); }
    s.result = null; did.push('Gibson Simulate');
    say('Pair ' + (p.name || '') + ' loaded: ' + did.join(', ') + ' and the map.');
    showOnMap(p, 0);
  }
  window._pairApply = applyPair;

  /* the map: switch "Primers that bind" on, let it scan, then hide every hit that is not one of the pair's two primers */
  function showOnMap(p, tries) {
    var bp = _cl.bp;
    if (!bp) { if (tries < 40) setTimeout(function () { showOnMap(p, tries + 1); }, 150); return; }
    var host = document.getElementById('cl-bp');
    if (!host) { if (tries < 40) setTimeout(function () { showOnMap(p, tries + 1); }, 150); return; }
    if (!bp.result) {
      if (!bp.loading) { var master = host.querySelector('input[data-bp="master"]'); if (master) { master.checked = true; master.dispatchEvent(new Event('change', { bubbles: true })); } }
      if (tries < 60) setTimeout(function () { showOnMap(p, tries + 1); }, 200); return;
    }
    var hits = bp.result.hits || [], keep = {}; keep[p.fwd.id] = 1; keep[p.rev.id] = 1;
    var none = host.querySelector('a[data-bp="none"]');
    if (!bp.open) { var tg = host.querySelector('[data-bp="toggle"]'); if (tg) tg.click(); }
    host = document.getElementById('cl-bp'); none = host && host.querySelector('a[data-bp="none"]');
    if (none) none.click();
    host = document.getElementById('cl-bp');
    hits.forEach(function (h, i) { if (keep[h.id]) { var cb = host && host.querySelector('input[data-bp-hit="' + i + '"]'); if (cb) { cb.checked = true; cb.dispatchEvent(new Event('change', { bubbles: true })); } } });
  }

  var oRender = _clRender;
  _clRender = function () {
    try {
      var pp = window._pairPending;
      if (pp) {
        if (Date.now() - pp.at > 30000) window._pairPending = null;
        else if (_cl.selected && _cl.selected.type === 'plasmid' && _cl.selected.id === pp.plasmid_id && _cl.parsed && _cl.parsed.seq && !(_cl.pd && _cl.pd._viewingProduct)) { window._pairPending = null; applyPair(pp); }
      }
    } catch (e) { if (window.console) console.warn('pairs-cloning:', e && e.message ? e.message : e); }
    return oRender.apply(this, arguments);
  };

  /* When the pair's plasmid is already the open tab, Cloning just switches to it and does not draw again, so nothing would trigger the render above. After a plasmid is selected
     with a pair waiting, look (for up to 3 s) until that plasmid is the open one and draw once. */
  if (typeof _clSelectSequence === 'function') {
    var oSel = _clSelectSequence;
    _clSelectSequence = function () {
      var r = oSel.apply(this, arguments);
      if (window._pairPending) {
        var n = 0, iv = setInterval(function () {
          var pp = window._pairPending;
          if (!pp || ++n > 20) { clearInterval(iv); return; }
          if (_cl.selected && _cl.selected.type === 'plasmid' && _cl.selected.id === pp.plasmid_id && _cl.parsed && _cl.parsed.seq) { clearInterval(iv); _clRender(); }
        }, 150);
      }
      return r;
    };
  }

  /* ---- the iPCR panel: pairs saved for this plasmid ---- */
  function pairsFor(id) {
    var c = CACHE[id];
    if (c && (c.items || Date.now() - c.at < 8000)) { if (c.items && Date.now() - c.at > 15000 && !c.busy) fetchPairs(id, true); return c.items || null; }
    fetchPairs(id, false); return null;
  }
  function fetchPairs(id, quiet) {
    var c = CACHE[id] = CACHE[id] || { items: null, at: Date.now(), busy: false }; if (c.busy) return; c.busy = true;
    api('GET', '/api/dna/pairs?plasmid_id=' + id).then(function (r) { c.items = r.items || []; c.at = Date.now(); c.busy = false; if (!quiet && _cl.ipcr && _cl.ipcr.expanded && _cl.selected && _cl.selected.id === id) _clRender(); })
      .catch(function () { c.items = []; c.at = Date.now(); c.busy = false; });
  }
  var oIp = _clRenderIPCRPanel;
  _clRenderIPCRPanel = function () {
    var h = oIp.apply(this, arguments);
    try {
      if (!_cl.selected || _cl.selected.type !== 'plasmid') return h;
      var items = pairsFor(_cl.selected.id); if (items === null) return h;
      var row = '<div style="border:1px solid #d5cec0;border-radius:5px;background:#faf8f4;padding:.45rem .6rem;margin:0 0 .7rem;font-size:.76rem;color:#4a4139;">';
      if (!items.length) row += '<span style="color:#8a7f72;">No primer pair is saved for this plasmid. In the DNA manager tick two primers and use Make pair.</span>';
      else {
        row += '<span style="font-size:.68rem;letter-spacing:.08em;text-transform:uppercase;color:#8a7f72;font-weight:600;">Pairs for this plasmid</span> <select id="cl-pair-sel" style="padding:.25rem .4rem;border:1px solid #d5cec0;border-radius:3px;font-size:.78rem;max-width:100%;">' +
          items.map(function (it) { var a = it.analysis || {}; return '<option value="' + it.id + '">' + E(it.name) + (a.ok ? ' \u2014 ' + Number(a.region_bp).toLocaleString() + ' bp region' + (a.ta != null ? ', anneal ' + a.ta + ' \u00B0C' : '') : ' \u2014 not checked') + '</option>'; }).join('') +
          '</select> <button type="button" onclick="_pairLoadSelected()" style="padding:.25rem .6rem;font-size:.72rem;color:#fff;background:#5b7a5e;border:none;border-radius:4px;cursor:pointer;font-weight:600;">Load pair</button> <span style="color:#8a7f72;">fills iPCR, Gibson Simulate and the map</span>';
      }
      row += '</div>';
      var i = h.indexOf('</p>'); if (i >= 0) h = h.slice(0, i + 4) + row + h.slice(i + 4);
    } catch (e) { if (window.console) console.warn('pairs-cloning:', e && e.message ? e.message : e); }
    return h;
  };
  window._pairLoadSelected = function () {
    var sel = document.getElementById('cl-pair-sel'); if (!sel || !_cl.selected) return;
    var items = (CACHE[_cl.selected.id] || {}).items || [], it = items.filter(function (x) { return String(x.id) === sel.value; })[0]; if (!it) return;
    applyPair({ id: it.id, name: it.name, plasmid_id: it.plasmid_id, fwd: { id: it.fwd_id, name: it.fwd_name, sequence: it.fwd_sequence }, rev: { id: it.rev_id, name: it.rev_name, sequence: it.rev_sequence } });
    _clRender();
  };
})();
/* END (pairs-cloning) */

/* BEGIN (primer-row) */
(function () {
  if (typeof _clRenderSeqViz !== 'function' || typeof _clTopoBtn !== 'function' || typeof _clRender !== 'function') { if (window.console) console.warn('primer-row: not installed, a Cloning function is missing'); return; }
  /* Primers drawn as primers (primer-row). SeqViz has a separate `primers` prop: forward primers are drawn as arrows above the sequence, reverse ones below, in their own rows,
     instead of among the feature annotations. SeqViz only draws it on the LINEAR map (its own limit, in 3.10), so:
       linear map, or both maps  -> every primer-like annotation is moved out of `annotations` into `primers` (the circular map then shows no primer marks);
       circular map only         -> unchanged: primers stay annotations, because that map cannot draw primers.
     Primer-like = type primer_bind (the "Primers that bind" hits, iPCR product primers, primer_bind features in a .gb) or one of the designers' own labels with no type
     (Fwd primer, Rev primer, Fwd anneal, Rev anneal, Primer, Seq#n, off-target warnings). Assembly-design primers carry no type or fixed name and stay as annotations.
     A button beside the topology label turns this off (localStorage lab_primer_row = 0) if you would rather see them as annotations on both maps. Nothing is saved to the .gb.
     The wrapper must run closest to SeqViz so it sees what the other map blocks added: it is hooked from _clRenderSeqViz before they hook theirs. */
  var KEY = 'lab_primer_row';
  function on() { try { return localStorage.getItem(KEY) !== '0'; } catch (e) { return true; } }
  var NAMED = /^(fwd|rev) (primer|anneal)$|^primer$|^seq#\d+$|^\u26a0 off-target: /i;
  function isPrimer(a) {
    var t = String(a && a.type || '').toLowerCase();
    if (t === 'primer_bind' || t === 'primer') return true;
    return !t && NAMED.test(String(a && a.name || ''));
  }
  function adjust(props) {
    try {
      if (!on() || !props || !props.annotations || props.viewer === 'circular') return props;
      var rows = [], keep = [];
      props.annotations.forEach(function (a) { (isPrimer(a) && (a.direction === 1 || a.direction === -1) && a.end > a.start ? rows : keep).push(a); });
      if (!rows.length) return props;
      var p2 = {}; for (var k in props) p2[k] = props[k];
      p2.annotations = keep;
      p2.primers = (props.primers || []).concat(rows.map(function (a) { var o = { name: a.name, start: a.start, end: a.end, direction: a.direction }; if (a.color) o.color = a.color; return o; }));
      return p2;
    } catch (e) { return props; }
  }
  function hook() {
    var sv = window.seqviz; if (!sv || sv.__prHooked) return;
    try {
      if (typeof sv.Viewer === 'function') { var origV = sv.Viewer; sv.Viewer = function (el, props) { return origV.call(this, el, adjust(props)); }; }
      if (typeof sv.SeqViz === 'function' && window.React) { var Orig = sv.SeqViz; sv.SeqViz = function (props) { return window.React.createElement(Orig, adjust(props)); }; }
      sv.__prHooked = true;
    } catch (e) { if (window.console) console.warn('primer-row:', e && e.message ? e.message : e); }
  }
  var oRSV = _clRenderSeqViz;
  _clRenderSeqViz = function () { hook(); return oRSV.apply(this, arguments); };

  var oTopo = _clTopoBtn;
  _clTopoBtn = function () {
    var h = oTopo.apply(this, arguments) || '';
    try { var sel = _cl.selected; if (sel && _cl.parsed && sel.type !== 'primer') h += '<button type="button" class="ti-tb" onclick="_clPrimerRowToggle()" title="' + (on() ? 'Primers are drawn as arrows in their own rows on the linear map (the circular map cannot draw them). Click to show them as ordinary annotations on both maps.' : 'Primers are shown as annotations on both maps. Click to draw them as arrows in their own rows on the linear map.') + '">' + (on() ? '\u21E2 Primers: arrows' : '\u25AD Primers: marks') + '</button>'; } catch (e) { /* the toolbar is drawn without it */ }
    return h;
  };
  window._clPrimerRowToggle = function () {
    try { localStorage.setItem(KEY, on() ? '0' : '1'); } catch (e) { /* this visit only */ }
    if (typeof _seqVizFingerprint !== 'undefined') _seqVizFingerprint = null;
    _clRender();
  };
})();
/* END (primer-row) */

/* BEGIN (primer-project-block) */
(function () {
  if (typeof window._alApply !== 'function') { if (window.console) console.warn('primer-project-block: not installed, the Save DNA popup was not found'); return; }
  /* Save DNA popup: a PRIMER with no project is not saved (primer-project-block). Before this, the popup warned once about any part without a project and then saved on the second
     press ("Save anyway"). That still happens for gBlocks, parts and plasmids. For primers it now refuses every time, until each primer going to a list or to Pending has a project:
     type it in the row's Project box, or fill the Default project at the top (that covers every row without its own). A primer set to Skip is not checked.
     The check reads the popup's own rows (a row's Project box has an amber border when nothing covers it), so the popup's code is untouched. It guards this popup only: the
     routes themselves still accept a blank project from other callers. */
  var oApply = window._alApply;
  window._alApply = function () {
    try {
      var missing = [].filter.call(document.querySelectorAll('#al-box .al-part'), function (row) {
        var t = row.querySelector('select[aria-label="Type"]'), d = row.querySelector('select[aria-label="Where it goes"]'), p = row.querySelector('input[aria-label="Project"]');
        return t && d && p && t.value === 'primer' && d.value !== 'skip' && /d4a017/i.test(p.getAttribute('style') || '');
      });
      if (missing.length) {
        var names = missing.slice(0, 4).map(function (row) { var n = row.querySelector('input[aria-label="Name"]'); return (n && n.value.trim()) || 'unnamed'; }).join(', ') + (missing.length > 4 ? ', \u2026' : '');
        var msg = missing.length + (missing.length === 1 ? ' primer has' : ' primers have') + ' no project (' + names + '). Primers need one: fill the Project box on the row, or the Default project at the top. Nothing was saved.';
        var box = document.getElementById('al-box'), old = document.getElementById('al-projblock'); if (old) old.remove();
        if (box) { var d = document.createElement('div'); d.id = 'al-projblock'; d.setAttribute('role', 'alert'); d.style.cssText = 'font-size:.78rem;color:#c0392b;font-weight:600;margin:.3rem 0;padding:.35rem .5rem;border:1px solid #e8b4b0;background:#fdf7f6;border-radius:4px;'; d.textContent = msg; box.insertBefore(d, box.firstChild.nextSibling || null); }
        var first = missing[0].querySelector('input[aria-label="Project"]'); if (first) { try { first.focus(); first.scrollIntoView({ block: 'nearest' }); } catch (e) { /* focus is a courtesy */ } }
        if (typeof toast === 'function') toast(msg, true);
        return;
      }
    } catch (e) { if (window.console) console.warn('primer-project-block:', e && e.message ? e.message : e); }
    return oApply.apply(this, arguments);
  };
})();
/* END (primer-project-block) */

/* BEGIN (ipcr-tm) */
(function () {
  if (typeof api !== 'function' || typeof _clRenderIPCRPanel !== 'function' || typeof _clRender !== 'function') { if (window.console) console.warn('ipcr-tm: not installed, a Cloning function is missing'); return; }
  /* iPCR Tm from the polymerase (ipcr-tm). The iPCR screen showed Tm from the designers' own function, about 10 C below the Tm Calculator for the same primer. Now the iPCR request goes to
     /api/dna/ipcr (features/ipcr_tm) with the polymerase chosen here, so the Tm shown for each primer is the Tm Calculator's value for that polymerase on the part that anneals, and the
     annealing temperature is shown. The chooser shares the Tm Calculator's setting (localStorage lab_tm_poly). Nothing else about iPCR changes; the designers' Tm scale is untouched. */
  var KEY = 'lab_tm_poly', POLYS = [{ id: 'q5', name: 'Q5 High-Fidelity' }];
  function poly() { try { return localStorage.getItem(KEY) || 'q5'; } catch (e) { return 'q5'; } }
  function E(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  api('GET', '/api/tm/polymerases').then(function (r) { if (r && r.items && r.items.length) { POLYS = r.items.map(function (p) { return { id: p.id, name: p.name }; }); if (_cl.ipcr && _cl.ipcr.expanded) _clRender(); } }, function () { /* the Q5 default */ });

  var oApi = api;
  api = function (method, path, body) {
    if (method === 'POST' && path === '/api/cloning/in-silico-pcr' && body) { body = Object.assign({}, body, { polymerase: poly() }); path = '/api/dna/ipcr'; }
    return oApi.call(this, method, path, body);
  };

  var oIp = _clRenderIPCRPanel;
  _clRenderIPCRPanel = function () {
    var h = oIp.apply(this, arguments);
    try {
      var r = _cl.ipcr && _cl.ipcr.result, tm = r && r.tm, p = r && r.primary;
      var row = '<div style="display:flex;gap:.5rem;align-items:center;flex-wrap:wrap;margin:0 0 .6rem;font-size:.76rem;color:#4a4139;">' +
        '<span style="font-size:.68rem;letter-spacing:.08em;text-transform:uppercase;color:#8a7f72;font-weight:600;">Tm for</span> <select onchange="_ipcrPoly(this.value)" aria-label="Polymerase for Tm" style="padding:.25rem .4rem;border:1px solid #d5cec0;border-radius:3px;font-size:.78rem;max-width:100%;">' +
        POLYS.map(function (x) { return '<option value="' + E(x.id) + '"' + (x.id === poly() ? ' selected' : '') + '>' + E(x.name) + '</option>'; }).join('') + '</select>';
      if (tm && tm.ta != null && p) row += '<span style="border:1px solid #e5dfd4;border-radius:5px;background:#faf8f4;padding:.2rem .5rem;"><b>Annealing temperature ' + tm.ta + ' \u00B0C</b> <span style="color:#8a7f72;">(' + E(tm.name) + ', \u0394Tm ' + p.tm_diff + ' \u00B0C)</span></span>';
      else if (tm && tm.note) row += '<span style="color:#b9770e;">' + E(tm.note) + '</span>';
      else row += '<span style="color:#8a7f72;">Tm of each primer comes from the Tm Calculator\u2019s engine for this polymerase, on the part that anneals.</span>';
      row += '</div>';
      var i = h.indexOf('</p>'); if (i >= 0) h = h.slice(0, i + 4) + row + h.slice(i + 4);
    } catch (e) { if (window.console) console.warn('ipcr-tm:', e && e.message ? e.message : e); }
    return h;
  };
  window._ipcrPoly = function (v) {
    try { localStorage.setItem(KEY, v); } catch (e) { /* this visit only */ }
    var ip = _cl.ipcr; if (ip && ip.result && typeof _ipcrRun === 'function') _ipcrRun(); else _clRender();
  };
})();
/* END (ipcr-tm) */

/* BEGIN (cloning-drawer) */
/* retired: the right-hand drawer was replaced by the colored overlay windows of (cloning-windows) at the end of this file */
/* END (cloning-drawer) */

/* BEGIN (cloning-windows) */
(function () {
  if (typeof _clRender !== 'function' || typeof _clRenderSeqViz !== 'function' || typeof _cl === 'undefined') { if (window.console) console.warn('cloning-windows: not installed, a Cloning function is missing'); return; }
  /* Cloning page: one inline toolbar, coloured overlay tabs with movable windows, an auto-hiding top bar and a scalable viewer (cloning-windows; replaces the right-hand drawer of cloning-drawer).
     TOOLBAR. The card's toolbar is one row: name, size, topology (+ Make linear) on the left; on the right Circular / Linear / Aa, the viewer size (Fit, -, +, a zoom slider), the primer options
       (Primers: arrows / marks), Annotate, .gb, Reindex, Circuit and search, all inline with the view controls. The four tool switches (Primers, Analysis, Assembly, iPCR) are no longer in it.
     OVERLAY TABS. Like the DNA tab on the right edge, six coloured tabs open six windows: Primers (blue), Analysis (purple), Assembly (orange), iPCR (teal), Features (gold) and Binding = Primers that
       bind (rose). A window floats OVER the sequence, so the viewer keeps its full size; drag it by its header, resize it from its corner, open several at once (the one you click comes to the front);
       its position and size are remembered. Double-click a header to put it back. The windows hold the page's own panels (the same elements, so every button works); a window is open exactly when its panel is
       switched on, so anything that switches a panel on (Load into Cloning) opens its window. The DNA tab is moved down on this page when it would sit under the new tabs.
     TOOL WINDOWS (setting 'Windows' in the toolbar, localStorage lab_cl_win): floating (default: movable, resizable, several open) or docked (one at a time, stuck to the bottom above the tab bar, full width, height by dragging its top edge, lab_cl_dockh; the viewer's Fit leaves room for it; a phone always gets the one-sheet bottom mode).
     TAB PLACEMENT (setting 'Tabs' in the toolbar, localStorage lab_cl_tabs): bottom (default: a bar stuck to the bottom edge, the viewer leaves room for it), float (the same bar with a handle: drag it anywhere, double-click the handle to reset; lab_cl_tabs_xy) or right (the old column on the right edge). A phone always gets the bottom bar. Every page-level scrollbar (page, #content, .main) is hidden on this page.
     TOP BAR. On this page the header (the title bar) slides away; it comes back when the pointer touches the top edge. A pin button in the toolbar keeps it showing. Not on a phone (the menu button lives there).
     SCROLLBAR. On this page the browser's own page scrollbar is hidden (it sat on top of the tabs) and Fit leaves a little more room so the page does not overflow; the wheel and keys still scroll. On a phone only one sheet shows at a time.
     VIEWER. Fit (default, fills the window), - / + (100 px steps), a drag handle under the viewer, and a zoom slider (SeqViz's own linear zoom; the app passed a fixed 50).
     OpenCloning stays gone: the title row, the OpenCloning toggle and Send to OC are removed, and _cl.tab is forced to 'viewer'. */
  var K = { h: 'lab_cl_viewh', z: 'lab_cl_zoom', hdr: 'lab_cl_hdr', w: 'lab_cl_w_' };
  function ls(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function put(k, v) { try { localStorage.setItem(k, String(v)); } catch (e) { /* this visit only */ } }
  function clamp(n, a, b) { return Math.max(a, Math.min(b, n)); }
  var D = { h: 'fit', z: 50, hdr: ls(K.hdr) === 'pin' ? 'pin' : 'auto' };
  var hh = parseInt(ls(K.h), 10); if (ls(K.h) !== 'fit' && hh >= 300) D.h = hh;
  var zz = parseInt(ls(K.z), 10); if (zz >= 0 && zz <= 100) D.z = zz;
  var TABMODES = ['bottom', 'float', 'right'];
  D.win = ls('lab_cl_win') === 'dock' ? 'dock' : 'float';                                       // how the tool WINDOWS open: free-floating (default) or docked at the bottom, one at a time
  D.dockH = parseInt(ls('lab_cl_dockh'), 10); if (!(D.dockH >= 160)) D.dockH = 320;
  D.tabs = TABMODES.indexOf(ls('lab_cl_tabs')) >= 0 ? ls('lab_cl_tabs') : 'bottom';          // where the tool tabs live: a bar stuck to the bottom (default), a bar you can drag anywhere, or a column down the right edge

  var WINS = [
    { k: 'primers', label: 'Primers', color: '#2f7fb8', w: 560, h: 470, mark: /KLD Insertion|Custom[\s\S]{0,40}PCR/ },
    { k: 'analysis', label: 'Analysis', color: '#8e44ad', w: 560, h: 430, mark: /ORFs[\s\S]{0,40}RE Sites/ },
    { k: 'assembly', label: 'Assembly', color: '#d35400', w: 660, h: 580, mark: /Gibson[\s\S]{0,60}Golden Gate/ },
    { k: 'ipcr', label: 'iPCR', color: '#148f77', w: 540, h: 540, mark: /Simulate PCR with two primers/ },
    { k: 'features', label: 'Features', color: '#8a6d1f', w: 580, h: 400 },
    { k: 'bind', label: 'Binding', color: '#b03a6a', w: 540, h: 380 }
  ];
  var TITLE = { primers: 'Primer design', analysis: 'Sequence analysis', assembly: 'Assembly designer', ipcr: 'In silico PCR', features: 'Features', bind: 'Primers that bind' };
  function isOpen(k) {
    try {
      if (k === 'primers') return !!_cl.pd.expanded; if (k === 'analysis') return !!_cl.sa.expanded; if (k === 'assembly') return !!_cl.ad.expanded;
      if (k === 'ipcr') return !!_cl.ipcr.expanded; if (k === 'features') return !!_cl.featuresOpen; if (k === 'bind') return !!(_cl.bp && _cl.bp.open);
    } catch (e) { /* closed */ }
    return false;
  }
  var TOG = {
    primers: function () { _pdToggle(); }, analysis: function () { _saToggle(); }, assembly: function () { _adToggle(); }, ipcr: function () { _ipcrToggle(); }, features: function () { _clToggleFeatures(); },
    bind: function () { var tg = document.querySelector('[data-bp="toggle"]'); if (tg) tg.click(); else setTimeout(function () { var t2 = document.querySelector('[data-bp="toggle"]'); if (t2) t2.click(); }, 700); }      // the panel is drawn a moment after the viewer
  };
  var Z = 430, busy = false;

  function mountEl() { return document.getElementById('cl-seqviz-mount'); }
  function active() { return typeof S !== 'undefined' && S.view === 'cloning' && _cl.tab === 'viewer' && !!mountEl(); }
  function winEl(k) { return document.getElementById('cldw-' + k); }
  function bodyEl(k) { var w = winEl(k); return w && w.querySelector('.cldw-b'); }

  /* ---- windows ---- */
  function geomFor(w) {
    var g = null; try { g = JSON.parse(ls(K.w + w.k) || 'null'); } catch (e) { g = null; }
    if (!g || !(g.w > 0)) {
      var others = WINS.filter(function (x) { return x.k !== w.k && winEl(x.k) && winEl(x.k).style.display !== 'none'; }).map(function (x) { return winEl(x.k); }), n = others.length, x = window.innerWidth - w.w - (effTabs() === 'right' ? 52 : 24), y = 84;
      if (n) {                                                       // a new window opens beside the ones already open when there is room, else it cascades
        var left = Math.min.apply(null, others.map(function (o) { return o.getBoundingClientRect().left; })), cand = left - w.w - 12;
        if (cand >= 12) { x = cand; y = Math.min.apply(null, others.map(function (o) { return o.getBoundingClientRect().top; })); } else { x = window.innerWidth - w.w - (effTabs() === 'right' ? 52 : 24) - n * 26; y = 84 + n * 32; }
      }
      g = { w: w.w, h: w.h, x: x, y: y };
    }
    g.w = clamp(g.w, 300, Math.max(300, window.innerWidth - 20)); g.h = clamp(g.h, 160, Math.max(160, window.innerHeight - 20));
    g.x = clamp(g.x, 0, Math.max(0, window.innerWidth - 140)); g.y = clamp(g.y, 0, Math.max(0, window.innerHeight - 60));
    return g;
  }
  function applyGeom(w, g) { var el = winEl(w.k); el.style.left = g.x + 'px'; el.style.top = g.y + 'px'; el.style.width = g.w + 'px'; el.style.height = g.h + 'px'; }
  function readGeom(k) { var el = winEl(k), r = el.getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) }; }
  function raise(k) {
    var el = winEl(k); if (!el) return; Z++;
    if (Z > 600) { WINS.map(function (w) { return winEl(w.k); }).filter(Boolean).sort(function (a, b) { return (parseInt(a.style.zIndex, 10) || 0) - (parseInt(b.style.zIndex, 10) || 0); }).forEach(function (e, i) { e.style.zIndex = 430 + i; }); Z = 436; }
    el.style.zIndex = Z;
  }
  function drag(handle, move, end) {
    handle.addEventListener('pointerdown', function (e) {
      if (e.button !== undefined && e.button !== 0) return; if (e.target.closest && e.target.closest('button')) return;
      e.preventDefault(); try { handle.setPointerCapture(e.pointerId); } catch (x) { /* mouse events still arrive */ }
      var sx = e.clientX, sy = e.clientY, done = false, mv = function (ev) { if (ev.pointerType === 'mouse' && ev.buttons === 0) { up(); return; } move(ev.clientX - sx, ev.clientY - sy); }, up = function () {      // a move with no button held means the release was missed: stop, don't keep dragging
        if (done) return; done = true; try { handle.releasePointerCapture(e.pointerId); } catch (x) { /* nothing held */ }
        ['pointermove', 'pointerup', 'pointercancel', 'lostpointercapture'].forEach(function (n) { handle.removeEventListener(n, n === 'pointermove' ? mv : up); }); if (end) end();
      };
      handle.addEventListener('pointermove', mv); handle.addEventListener('pointerup', up); handle.addEventListener('pointercancel', up); handle.addEventListener('lostpointercapture', up);      // a release outside the window still ends the drag (Firefox may not send pointerup there)
    });
  }
  function ensureRoot() {
    var root = document.getElementById('cldw-root'); if (root) return root;
    root = document.createElement('div'); root.id = 'cldw-root';
    root.innerHTML = '<div id="cldw-tabs" class="pos-bottom" role="tablist" aria-label="Cloning tools"><span class="cldw-grab" id="cldw-grab" title="Drag the tabs anywhere (double-click to put them back)">\u2807</span>' + WINS.map(function (w) { return '<button type="button" class="cldw-tab" role="tab" aria-selected="false" id="cldw-tab-' + w.k + '" data-k="' + w.k + '" style="--c:' + w.color + '" onclick="_cldwTab(\'' + w.k + '\')" title="' + TITLE[w.k] + '"><span>' + w.label + '</span></button>'; }).join('') + '</div>' +
      WINS.map(function (w) { return '<section class="cldw" id="cldw-' + w.k + '" data-k="' + w.k + '" style="--c:' + w.color + ';display:none" aria-label="' + TITLE[w.k] + '"><div class="cldw-h" title="Drag to move; double-click to put it back"><span class="cldw-t">' + TITLE[w.k] + '</span><button type="button" class="cldw-md" aria-label="Dock this window at the bottom" title="Dock at the bottom" onclick="_cldwWinToggle()">\u2913</button><button type="button" class="cldw-x" aria-label="Close ' + TITLE[w.k] + '" onclick="_cldwTab(\'' + w.k + '\')">&times;</button></div><div class="cldw-b"></div><div class="cldw-r" title="Drag to resize"></div></section>'; }).join('');
    document.body.appendChild(root);
    WINS.forEach(function (w) {
      var el = winEl(w.k), h = el.querySelector('.cldw-h'), r = el.querySelector('.cldw-r'), g0 = null;
      el.addEventListener('pointerdown', function () { raise(w.k); }, true);
      drag(h, function (dx, dy) { if (D.win === 'dock' && !phone()) return; if (!g0) g0 = readGeom(w.k); el.style.left = clamp(g0.x + dx, 0, window.innerWidth - 140) + 'px'; el.style.top = clamp(g0.y + dy, 0, window.innerHeight - 40) + 'px'; }, function () { g0 = null; if (D.win === 'dock' && !phone()) return; put(K.w + w.k, JSON.stringify(readGeom(w.k))); });
      drag(r, function (dx, dy) { if (!g0) g0 = readGeom(w.k); el.style.width = clamp(g0.w + dx, 300, window.innerWidth - g0.x - 4) + 'px'; el.style.height = clamp(g0.h + dy, 160, window.innerHeight - g0.y - 4) + 'px'; }, function () { g0 = null; put(K.w + w.k, JSON.stringify(readGeom(w.k))); });
      var dh = document.createElement('div'), h0 = null; dh.className = 'cldw-dh'; dh.title = 'Drag to change the height (double-click: back to the usual)'; el.insertBefore(dh, el.firstChild);
      drag(dh, function (dx, dy) { if (h0 === null) h0 = D.dockH; D.dockH = clamp(h0 - dy, 160, Math.max(160, Math.round(window.innerHeight * 0.7))); dockApply(); fit(); }, function () { h0 = null; put('lab_cl_dockh', D.dockH); try { window.dispatchEvent(new Event('resize')); } catch (x) { /* next render */ } });
      dh.addEventListener('dblclick', function () { D.dockH = 320; put('lab_cl_dockh', 320); dockApply(); fit(); });
      h.addEventListener('dblclick', function (e) { if (D.win === 'dock' && !phone()) return; if (e.target.closest && e.target.closest('button')) return; try { localStorage.removeItem(K.w + w.k); } catch (x) { /* nothing saved */ } applyGeom(w, geomFor(w)); });
    });
    return root;
  }
  window._cldwTab = function (k) {
    if (!active() || !TOG[k]) return;
    if (single()) {
      var el = winEl(k);
      if (isOpen(k) && el && el.style.display === 'none') { front = k; place(); return; }      // open but behind: bring it to the front instead of closing it
      if (!isOpen(k)) front = k;                                                              // a newly opened sheet is the one shown
    }
    TOG[k]();
  };
  window.addEventListener('resize', function () { try { WINS.forEach(function (w) { var el = winEl(w.k); if (el && el.style.display !== 'none' && window.innerWidth > 640 && D.win !== 'dock') applyGeom(w, readGeomClamped(w)); }); applyTabs(); dockApply(); fit(); hdrApply(); adjustDna(); } catch (e) { /* later */ } });
  function readGeomClamped(w) { var g = readGeom(w.k); g.w = clamp(g.w, 300, Math.max(300, window.innerWidth - 20)); g.h = clamp(g.h, 160, Math.max(160, window.innerHeight - 20)); g.x = clamp(g.x, 0, Math.max(0, window.innerWidth - 140)); g.y = clamp(g.y, 0, Math.max(0, window.innerHeight - 60)); return g; }

  function nodeFor(k) {
    var m = mountEl(); if (!m) return null; var card = m.parentElement, col = card && card.parentElement;
    if (k === 'bind') return document.getElementById('cl-bp');
    var b = bodyEl(k);
    if (k === 'features') {
      var f = null; Array.prototype.forEach.call(card.children, function (c) { if (c.firstElementChild && /_clToggleFeatures/.test(c.firstElementChild.getAttribute('onclick') || '')) f = c; });
      if (!f && b) Array.prototype.forEach.call(b.children, function (c) { if (c.firstElementChild && /_clToggleFeatures/.test(c.firstElementChild.getAttribute('onclick') || '')) f = c; });
      return f;
    }
    var w = WINS.filter(function (x) { return x.k === k; })[0], found = null;
    if (col) Array.prototype.forEach.call(col.children, function (c) { if (c !== card && w.mark.test((c.textContent || '').slice(0, 500))) found = c; });
    if (!found && b && b.firstElementChild && w.mark.test((b.firstElementChild.textContent || '').slice(0, 500))) found = b.firstElementChild;
    return found;
  }
  var PRI = ['ipcr', 'assembly', 'primers', 'analysis', 'features', 'bind'], front = null;
  function phone() { return window.innerWidth <= 640; }
  (function css2() { if (document.getElementById('cldw-css2')) return; var st = document.createElement('style'); st.id = 'cldw-css2'; st.textContent = 'html.cl-dock-open #proto-timer-float{bottom:calc(var(--cldw-db,0px) + var(--cldw-dh,0px) + 22px)!important}'; document.head.appendChild(st); })();          // the floating Timer pill sits above a docked tool window, not on its corner
  function pfLeft() { var r = document.documentElement; return r.classList.contains('pf-dock-open') ? ((parseInt(r.style.getPropertyValue('--pfd-w'), 10) || 340) + 14) : 0; }      // the DNA list docked to the left: the tab bar and the docked tool window start after it
  function pfopt(k, t, d) { var cur = typeof window._pfDockMode === 'function' ? window._pfDockMode() : 'float'; return '<button type="button" role="menuitemradio" aria-checked="' + (cur === k) + '" data-pf="' + k + '" onclick="_pfSetDock(\'' + k + '\')">' + (cur === k ? '\u25cf ' : '\u25cb ') + '<b>' + t + '</b><span class="dim">' + d + '</span></button>'; }
  function single() { return phone() || D.win === 'dock'; }                                      // one window at a time: a phone sheet, or the dock
  function dockPx() { return clamp(D.dockH, 160, Math.max(160, Math.round(window.innerHeight * 0.7))) + 8; }
  function dockApply() {                                                                       // docked windows: where the dock sits, how tall, and the room the viewer must leave
    var dk = D.win === 'dock' && !phone(), root = document.documentElement, any = false, bar = document.getElementById('cldw-tabs'), main = document.querySelector('.main');
    WINS.forEach(function (w) { var el = winEl(w.k); if (!el) return; if (el.classList.contains('cldw-dock') !== dk) el.classList.toggle('cldw-dock', dk); if (dk && el.style.display !== 'none') any = true; });
    var db = (effTabs() === 'bottom' && bar && bar.style.display !== 'none') ? Math.round(bar.getBoundingClientRect().height) : 0, dl = (main ? Math.round(main.getBoundingClientRect().left) : 0) + 8 + pfLeft(), dh = dockPx() - 8;
    root.style.setProperty('--cldw-dl', dl + 'px'); root.style.setProperty('--cldw-db', db + 'px'); root.style.setProperty('--cldw-dh', dh + 'px');
    var want = dk && any && active(); if (root.classList.contains('cl-dock-open') !== want) root.classList.toggle('cl-dock-open', want);
    WINS.forEach(function (w) { var el = winEl(w.k), md = el && el.querySelector('.cldw-md'); if (!md) return; var g = D.win === 'dock' ? '\u2922' : '\u2913', t = D.win === 'dock' ? 'Float this window (move and resize it anywhere)' : 'Dock at the bottom'; if (md.textContent !== g) { md.textContent = g; md.title = t; md.setAttribute('aria-label', t); } });
  }
  function place() {
    if (!mountEl()) return;
    var openMap = {};
    WINS.forEach(function (w) {                                        // pass 1: find each panel and move it into its window
      var node = nodeFor(w.k), open = isOpen(w.k) && !!node, b = bodyEl(w.k);
      if (node) {
        if (open) { node.style.display = ''; if (node.parentNode !== b) b.appendChild(node); }
        else if (w.k === 'features' || w.k === 'bind') node.style.display = 'none';            // the always-drawn strips stay out of the page while their window is closed
      }
      openMap[w.k] = open;
    });
    var vis = null;                                                    // on a phone only ONE sheet is shown (stacked sheets covered each other's buttons): the one you last picked, else the first open in this order
    if (single()) { var opened = PRI.filter(function (k) { return openMap[k]; }); vis = (front && openMap[front]) ? front : (opened[0] || null); }
    WINS.forEach(function (w) {                                        // pass 2: show / hide
      var el = winEl(w.k), was = el.style.display !== 'none', open = openMap[w.k], show = open && (!single() || w.k === vis);
      if (show && !was) { if (D.win !== 'dock') applyGeom(w, geomFor(w)); raise(w.k); }
      el.style.display = show ? '' : 'none';
      var t = document.getElementById('cldw-tab-' + w.k); if (t) { t.classList.toggle('on', open); t.classList.toggle('bg', open && !show); t.setAttribute('aria-selected', show ? 'true' : 'false'); }
      if (w.k === 'features' && show) { var tt = el.querySelector('.cldw-t'), n = ((_cl.parsed && _cl.parsed.annotations) || []).length; if (tt) tt.textContent = 'Features (' + n + ')'; }
    });
    dockApply();
  }
  function clearBodies() { WINS.forEach(function (w) { var b = bodyEl(w.k); if (b) b.innerHTML = ''; }); }

  /* ---- the toolbar ---- */
  function slimBar(card) {
    var bar = card.firstElementChild; if (!bar || bar.classList.contains('cldw-bar')) return bar;
    var left = bar.children[0], right = bar.children[1]; if (!left || !right || !bar.querySelector('button[onclick^="_clToggleView"]')) return null;
    bar.classList.add('cldw-bar');
    Array.prototype.forEach.call(bar.querySelectorAll('button[onclick*="_clSendToOC"]'), function (b) { b.remove(); });
    Array.prototype.slice.call(right.children).forEach(function (d) { if (d.querySelector && d.querySelector('button[onclick^="_pdToggle"]')) d.remove(); });      // the Primers / Analysis / Assembly / iPCR switches: the coloured tabs replace them
    var spans = 0, toRight = [];
    Array.prototype.slice.call(left.children).forEach(function (k) {
      if (k.tagName === 'SPAN') { spans++; return; }
      if (spans >= 3 && (/_clPrimerRowToggle/.test(k.getAttribute('onclick') || '') || /Annotate/.test(k.textContent || ''))) toRight.push(k);      // Make linear stays beside the topology
    });
    var viewDiv = right.children[0], gb = right.querySelector('a[download]'), re = right.querySelector('button[onclick^="_clReindex"]'), ci = right.querySelector('button[onclick^="_clSendToCircuit"]'), se = right.querySelector('button[onclick^="_clSearchToggle"]');
    var ctl = document.createElement('div'); ctl.className = 'cldw-ctl';
    ctl.innerHTML = '<span class="cldw-lab">Size</span><button type="button" id="cld-fit-btn" class="' + (D.h === 'fit' ? 'on' : '') + '" onclick="_cldH(\'fit\')" title="Fill the window">Fit</button><button type="button" onclick="_cldH(-100)" title="100 px shorter" aria-label="Shorter">&minus;</button><button type="button" onclick="_cldH(100)" title="100 px taller" aria-label="Taller">+</button>' +
      '<input type="range" id="cld-zoom" min="0" max="100" value="' + D.z + '" oninput="_cldZoom(this.value)" title="Linear zoom: ' + D.z + '" aria-label="Linear zoom"><button type="button" id="cld-pin" class="' + (D.hdr === 'pin' ? 'on' : '') + '" onclick="_cldwPin()" title="' + (D.hdr === 'pin' ? 'The top bar stays showing. Click to let it hide.' : 'The top bar hides. Click to keep it showing.') + '" aria-label="Keep the top bar showing">\ud83d\udccc Bar</button><button type="button" id="cld-tabs-btn" onclick="_cldwTabsMenu(event)" aria-haspopup="true" title="Layout: where the tool tabs live, and whether the tool windows float or dock at the bottom">Layout \u25be</button>';
    var sep = function () { var s = document.createElement('span'); s.className = 'cldw-sep'; return s; };
    right.style.flexWrap = 'wrap'; right.style.rowGap = '.3rem';
    var order = [viewDiv, ctl, sep()].concat(toRight, toRight.length ? [sep()] : [], [gb, re, ci, se]);
    order.forEach(function (n) { if (n) right.appendChild(n); });
    return bar;
  }

  /* ---- the viewer size and zoom ---- */
  function fit() {
    var m = mountEl(); if (!m) return; var card = m.parentElement, grid = card && card.parentElement;
    if (grid) { grid.style.minHeight = '0'; if (grid.parentElement) grid.parentElement.style.minHeight = '0'; }
    var h = D.h;
    if (h === 'fit') { var mr = m.getBoundingClientRect(), grip = card.querySelector('.cldw-vgrip'), se = document.scrollingElement || document.documentElement; h = clamp(Math.floor(window.innerHeight - (mr.top + se.scrollTop) - (grip ? grip.offsetHeight : 0) - 22 - (document.documentElement.classList.contains('cl-tabs-bottom') ? 40 : 0) - (document.documentElement.classList.contains('cl-dock-open') ? dockPx() : 0)), (document.documentElement.classList.contains('cl-dock-open') ? 220 : 420), 3000); }
    if (parseInt(m.style.height, 10) !== h) { m.style.minHeight = h + 'px'; m.style.height = h + 'px'; m.style.flex = '0 0 auto'; }
    var f = document.getElementById('cld-fit-btn'); if (f) f.classList.toggle('on', D.h === 'fit');
  }
  window._cldH = function (v) {
    var m = mountEl(); if (v === 'fit') D.h = 'fit'; else if (m) D.h = clamp(Math.round((m.getBoundingClientRect().height || 500) + v), 300, 2400);
    put(K.h, D.h); fit(); try { window.dispatchEvent(new Event('resize')); } catch (e) { /* next render */ }
  };
  var zt = null;
  window._cldZoom = function (v) {
    D.z = clamp(parseInt(v, 10) || 0, 0, 100); put(K.z, D.z); var r = document.getElementById('cld-zoom'); if (r) { if (String(r.value) !== String(D.z)) r.value = D.z; r.title = 'Linear zoom: ' + D.z; }
    if (zt) clearTimeout(zt); zt = setTimeout(function () { if (typeof _seqVizForceRefresh === 'function') _seqVizForceRefresh(); _clRender(); }, 150);
  };
  function hookZoom() {
    var sv = window.seqviz; if (!sv || sv.__cldZ) return;
    try {
      if (typeof sv.Viewer === 'function') { var o = sv.Viewer; sv.Viewer = function (el, props) { var p = {}; for (var k in props) p[k] = props[k]; p.zoom = { linear: D.z }; return o.call(this, el, p); }; }
      if (typeof sv.SeqViz === 'function' && window.React) { var O = sv.SeqViz; sv.SeqViz = function (props) { var p = {}; for (var k in props) p[k] = props[k]; p.zoom = { linear: D.z }; return window.React.createElement(O, p); }; }
      sv.__cldZ = true;
    } catch (e) { if (window.console) console.warn('cloning-windows:', e && e.message ? e.message : e); }
  }
  var oRSV = _clRenderSeqViz; _clRenderSeqViz = function () { hookZoom(); return oRSV.apply(this, arguments); };

  /* ---- the top bar ---- */
  var hdrZone = null, hdrTimer = null;
  function hdrApply() {
    var on = typeof S !== 'undefined' && S.view === 'cloning' && window.innerWidth > 640 && D.hdr === 'auto', main = document.querySelector('.main'), hd = document.querySelector('header');
    document.body.classList.toggle('cl-hdr-auto', on); if (!on) document.body.classList.remove('cl-hdr-peek');
    if (on && main && hd && !hdrZone) {
      hdrZone = document.createElement('div'); hdrZone.id = 'cl-hdr-zone'; main.insertBefore(hdrZone, main.firstChild);
      var show = function () { if (hdrTimer) { clearTimeout(hdrTimer); hdrTimer = null; } document.body.classList.add('cl-hdr-peek'); };
      var hide = function () { if (hdrTimer) clearTimeout(hdrTimer); hdrTimer = setTimeout(function () { if (!hd.contains(document.activeElement)) document.body.classList.remove('cl-hdr-peek'); }, 420); };
      hdrZone.addEventListener('mouseenter', show); hd.addEventListener('mouseenter', show); hd.addEventListener('mouseleave', hide); hdrZone.addEventListener('mouseleave', hide);
    }
    var p = document.getElementById('cld-pin'); if (p) { p.classList.toggle('on', D.hdr === 'pin'); p.title = D.hdr === 'pin' ? 'The top bar stays showing. Click to let it hide.' : 'The top bar hides. Click to keep it showing.'; }
  }
  window._cldwPin = function () { D.hdr = D.hdr === 'pin' ? 'auto' : 'pin'; put(K.hdr, D.hdr); hdrApply(); setTimeout(function () { fit(); try { window.dispatchEvent(new Event('resize')); } catch (e) { /* next render */ } }, 240); };
  function effTabs() { return phone() ? 'bottom' : D.tabs; }
  function stackSize() { var st = document.getElementById('cldw-tabs'), r = st ? st.getBoundingClientRect() : null; return { w: (r && r.width) || 420, h: (r && r.height) || 34 }; }
  function floatXY() {
    var xy = null; try { xy = JSON.parse(ls('lab_cl_tabs_xy') || 'null'); } catch (e) { xy = null; } var sz = stackSize();
    if (!xy || typeof xy.x !== 'number') xy = { x: Math.round((window.innerWidth - sz.w) / 2), y: window.innerHeight - sz.h - 56 };
    return { x: clamp(xy.x, 0, Math.max(0, window.innerWidth - sz.w)), y: clamp(xy.y, 0, Math.max(0, window.innerHeight - sz.h)) };
  }
  function applyTabs() {                                             // put the tab bar where the setting says; reserve its room on the page
    var st = document.getElementById('cldw-tabs'); if (!st) return; var m = effTabs(), on = active(), h = document.documentElement.classList;
    st.className = 'pos-' + m; h.toggle('cl-tabs-bottom', on && m === 'bottom'); h.toggle('cl-tabs-right', on && m === 'right'); h.toggle('cl-tabs-float', on && m === 'float');
    if (m === 'bottom') { var main = document.querySelector('.main'), left = phone() ? 0 : ((main ? Math.round(main.getBoundingClientRect().left) + 14 : 14) + pfLeft()); st.style.left = left + 'px'; st.style.top = ''; st.style.right = phone() ? '0' : 'auto'; st.style.bottom = '0'; }
    else if (m === 'float') { var xy = floatXY(); st.style.left = xy.x + 'px'; st.style.top = xy.y + 'px'; st.style.right = 'auto'; st.style.bottom = 'auto'; }
    else { st.style.left = ''; st.style.top = ''; st.style.right = ''; st.style.bottom = ''; }
    var b = document.getElementById('cld-tabs-btn'); if (b && b.textContent !== 'Layout \u25be') b.textContent = 'Layout \u25be';
  }
  window._cldwPos = function (m) {
    if (TABMODES.indexOf(m) < 0) return; D.tabs = m; put('lab_cl_tabs', m); var mm = document.getElementById('cldw-menu'); if (mm) mm.remove();
    applyTabs(); dockApply(); adjustDna(); fit(); try { window.dispatchEvent(new Event('resize')); } catch (e) { /* next render */ }
    setTimeout(function () { try { dockApply(); adjustDna(); fit(); } catch (e) { /* later */ } }, 260);        // the tabs animate their padding when the mode changes: measure again when they have settled
  };
  window._cldwTabsMenu = function (ev) {
    if (ev) ev.stopPropagation(); var old = document.getElementById('cldw-menu'); if (old) { old.remove(); return; }
    var b = document.getElementById('cld-tabs-btn'); if (!b) return; var r = b.getBoundingClientRect(), m = document.createElement('div'); m.id = 'cldw-menu'; m.setAttribute('role', 'menu');
    var opt = function (k, t, d) { return '<button type="button" role="menuitemradio" aria-checked="' + (D.tabs === k) + '" data-pos="' + k + '" onclick="_cldwPos(\'' + k + '\')">' + (D.tabs === k ? '\u25cf ' : '\u25cb ') + '<b>' + t + '</b><span class="dim">' + d + '</span></button>'; };
    var wopt = function (k, t, d) { return '<button type="button" role="menuitemradio" aria-checked="' + (D.win === k) + '" data-win="' + k + '" onclick="_cldwWin(\'' + k + '\')">' + (D.win === k ? '\u25cf ' : '\u25cb ') + '<b>' + t + '</b><span class="dim">' + d + '</span></button>'; };
    m.innerHTML = '<div class="cldw-mh">Tab bar</div>' + opt('bottom', 'Bottom bar', 'Stuck to the bottom of the screen') + opt('float', 'Free float', 'A small bar you drag anywhere (double-click its handle to put it back)') + opt('right', 'Right edge', 'A column down the right-hand side') +
      '<div class="cldw-mh" style="margin-top:6px;border-top:1px solid #ece7dd;padding-top:8px">Tool windows (Primers, Analysis, Assembly ...)</div>' + wopt('float', 'Free floating', 'Move and resize each one anywhere; several can be open at once') + wopt('dock', 'Docked at the bottom', 'One at a time, stuck to the bottom of the screen; drag its top edge for the height. The viewer makes room for it') +
      (typeof window._pfSetDock === 'function' ? '<div class="cldw-mh" style="margin-top:6px;border-top:1px solid #ece7dd;padding-top:8px">DNA list (the \u00bb button, Alt+P)</div>' + pfopt('float', 'Free floating', 'Move and resize it anywhere') + pfopt('left', 'Docked to the left', 'Stuck to the left of the page, full height; the page makes room. Drag its right edge for the width') : '');
    document.body.appendChild(m); m.style.top = (r.bottom + 4) + 'px'; m.style.left = clamp(r.left - 120, 8, Math.max(8, window.innerWidth - 270)) + 'px';
    setTimeout(function () { document.addEventListener('click', function close(e) { if (!m.contains(e.target)) { m.remove(); document.removeEventListener('click', close); } }); }, 0);
  };
  window._cldwWinToggle = function () { window._cldwWin(D.win === 'dock' ? 'float' : 'dock'); };
  window._cldwWin = function (m) {
    if (m !== 'float' && m !== 'dock') return; var was = D.win; D.win = m; put('lab_cl_win', m); var mm = document.getElementById('cldw-menu'); if (mm) mm.remove();
    if (m === 'dock' && was !== 'dock') {                                                       // the window you used last stays; the others wait behind it (their tabs stay lit, grey)
      var top = null, zt = -1; WINS.forEach(function (w) { var el = winEl(w.k); if (el && el.style.display !== 'none') { var z = parseInt(el.style.zIndex, 10) || 0; if (z >= zt) { zt = z; top = w.k; } } }); if (top) front = top;
    }
    place(); dockApply(); fit(); try { window.dispatchEvent(new Event('resize')); } catch (e) { /* next render */ }
  };
  function bindTabs() {                                              // the free-float bar is moved by its handle
    var g = document.getElementById('cldw-grab'); if (!g || g._b) return; g._b = true; var st = document.getElementById('cldw-tabs'), x0, y0;
    var saveT = null, saveXY = function () { var r = st.getBoundingClientRect(); put('lab_cl_tabs_xy', JSON.stringify({ x: Math.round(r.left), y: Math.round(r.top) })); };
    drag(g, function (dx, dy) { if (x0 === undefined) { var r = st.getBoundingClientRect(); x0 = r.left; y0 = r.top; } var sz = stackSize(); st.style.left = clamp(x0 + dx, 0, Math.max(0, window.innerWidth - sz.w)) + 'px'; st.style.top = clamp(y0 + dy, 0, Math.max(0, window.innerHeight - sz.h)) + 'px'; if (saveT) clearTimeout(saveT); saveT = setTimeout(saveXY, 250); },      // also saved a moment after the last move, in case the release is never seen
      function () { x0 = undefined; if (saveT) clearTimeout(saveT); saveXY(); });
    g.addEventListener('dblclick', function () { try { localStorage.removeItem('lab_cl_tabs_xy'); } catch (e) { /* nothing saved */ } applyTabs(); });
  }
  function adjustDna() {                                             // the DNA tab (Alt+P) sits at 42 % of the height at the right edge: only the right-edge column could cover it
    var pf = document.getElementById('pf-tab'), st = document.getElementById('cldw-tabs'); if (!pf) return;
    if (effTabs() === 'right' && active() && st && st.style.display !== 'none') { var b = st.getBoundingClientRect().bottom + 14; if (b > pf.getBoundingClientRect().top - 2 || pf.style.top) pf.style.top = Math.max(b, 0) + 'px'; } else if (pf.style.top) pf.style.top = '';
  }


  /* ---- sync ---- */
  function sync(fresh) {
    ensureRoot(); var on = active();
    var st = document.getElementById('cldw-tabs'); if (st) st.style.display = on ? '' : 'none';
    applyTabs(); document.documentElement.classList.toggle('cl-noscroll', on);          // the page's own scrollbar is hidden here (the wheel and keys still scroll): it sat on top of the coloured tabs at the right edge
    if (!on) { WINS.forEach(function (w) { var e = winEl(w.k); if (e) e.style.display = 'none'; }); dockApply(); hdrApply(); adjustDna(); return; }
    var el = (typeof _clEl !== 'undefined') ? _clEl : null;
    if (fresh && el) {
      var first = el.firstElementChild; if (first && first.querySelector && first.querySelector('h2') && /Cloning Workbench/.test(first.textContent)) first.remove();       // the title row and the OpenCloning toggle
      var m = mountEl(), card = m.parentElement; slimBar(card);
      if (!card.querySelector('.cldw-vgrip')) {
        var g = document.createElement('div'); g.className = 'cldw-vgrip'; g.title = 'Drag to change the viewer height'; g.innerHTML = '<span></span>'; card.appendChild(g);
        drag(g, function (dx, dy) { var r = m.getBoundingClientRect(); D.h = clamp(Math.round(r.height + dy - (g._dy || 0)), 300, 2400); g._dy = dy; fit(); }, function () { g._dy = 0; put(K.h, D.h); try { window.dispatchEvent(new Event('resize')); } catch (x) { /* next render */ } });
      }
    }
    place(); hdrApply(); fit(); adjustDna();
  }
  function focusInfo() { var a = document.activeElement; if (!a || !a.id || !(a.tagName === 'INPUT' || a.tagName === 'TEXTAREA')) return null; return { id: a.id, s: a.selectionStart, e: a.selectionEnd, v: a.value }; }
  function restore(f) { if (!f) return; var el = document.getElementById(f.id); if (el && document.activeElement !== el) { el.value = f.v; el.focus(); try { el.setSelectionRange(f.s, f.e); } catch (x) { /* not a text box */ } } }

  var oRender = _clRender, obs = null;
  _clRender = function () {
    var f = focusInfo(), r; ensureRoot(); clearBodies(); busy = true;
    try { _cl.tab = 'viewer'; } catch (e) { /* the state object is there */ }
    try { r = oRender.apply(this, arguments); } finally { busy = false; }
    try { busy = true; sync(true); restore(f); } catch (e) { if (window.console) console.warn('cloning-windows:', e && e.message ? e.message : e); } finally { busy = false; try { if (obs) obs.takeRecords(); } catch (x) { /* nothing queued */ } }
    return r;
  };
  var pend = false;
  function watch() {
    var c = document.getElementById('content'); if (!c || !window.MutationObserver) return;
    obs = new MutationObserver(function () { if (busy || pend) return; pend = true; requestAnimationFrame(function () { pend = false; if (busy) return; try { busy = true; sync(false); } catch (e) { /* the next render fixes it */ } finally { busy = false; try { obs.takeRecords(); } catch (x) { /* nothing queued */ } } }); });
    obs.observe(c, { childList: true, subtree: true });
    var root = document.getElementById('cldw-root');                  // panels redraw themselves (Primers that bind does, without a page render): watch the windows too
    if (root) obs.observe(root, { childList: true, subtree: true });
  }
  if (document.body) { ensureRoot(); bindTabs(); watch(); } else document.addEventListener('DOMContentLoaded', function () { ensureRoot(); bindTabs(); watch(); });

  (function css() {
    if (document.getElementById('cldw-css')) return; var st = document.createElement('style'); st.id = 'cldw-css';
    st.textContent =
      '#cldw-tabs{position:fixed;z-index:6800;display:flex;gap:3px}#cldw-tabs.pos-right{right:0;top:70px;flex-direction:column}.cldw-tab{writing-mode:vertical-rl;padding:.62rem .28rem;font:600 .68rem var(--sans,sans-serif);letter-spacing:.1em;text-transform:uppercase;color:#fff;background:var(--c);border:none;border-radius:6px 0 0 6px;cursor:pointer;opacity:.82;box-shadow:-1px 1px 4px rgba(0,0,0,.18);transition:opacity .12s,padding .12s,margin .12s}' +
      '.cldw-tab:hover{opacity:1}.cldw-tab.on{opacity:1;padding-right:.5rem;margin-left:-5px;box-shadow:-2px 1px 8px rgba(0,0,0,.3)}.cldw-tab span{display:block}' +
      '.cldw{position:fixed;z-index:430;display:flex;flex-direction:column;background:#fffdf9;border:1px solid var(--c);border-top:3px solid var(--c);border-radius:6px;box-shadow:0 8px 30px rgba(0,0,0,.28);min-width:300px;min-height:160px;box-sizing:border-box}' +
      '.cldw-h{display:flex;justify-content:space-between;align-items:center;padding:6px 6px 6px 12px;background:#f3efe8;background:color-mix(in srgb,var(--c) 14%,#fff);cursor:move;user-select:none;touch-action:none;flex:0 0 auto;border-bottom:1px solid #e2ddd6;border-bottom:1px solid color-mix(in srgb,var(--c) 35%,#fff)}.cldw-t{font:700 .82rem var(--sans,sans-serif);color:var(--c)}' +
      '.cldw-x{border:none;background:none;font-size:1.3rem;line-height:1;color:#8a7f72;cursor:pointer;padding:0 6px}.cldw-x:hover{color:#c0392b}.cldw-b{flex:1;overflow:auto;padding:0;min-height:0}.cldw-b>*{max-width:100%;box-sizing:border-box}' +
      '.cldw-r{position:absolute;right:0;bottom:0;width:18px;height:18px;cursor:nwse-resize;touch-action:none;background:linear-gradient(135deg,transparent 52%,var(--c) 52%,var(--c) 60%,transparent 60%,transparent 74%,var(--c) 74%,var(--c) 82%,transparent 82%)}' +
      '.cldw-bar{padding:.3rem .7rem!important;gap:.3rem!important}.cldw-ctl{display:flex;align-items:center;gap:.22rem}.cldw-lab{font-size:.62rem;letter-spacing:.08em;text-transform:uppercase;color:#8a7f72;font-weight:600;margin-right:2px}' +
      '.cldw-ctl button{padding:.2rem .5rem;font:inherit;font-size:.72rem;border:1px solid #d5cec0;border-radius:4px;background:#faf8f4;color:#4a4139;cursor:pointer}.cldw-ctl button.on{background:#5b7a5e;border-color:#5b7a5e;color:#fff}.cldw-ctl input[type=range]{width:74px;margin:0 2px}.cldw-sep{width:1px;height:18px;background:#d5cec0;margin:0 3px}' +
      '.cldw-vgrip{flex:0 0 auto;height:10px;cursor:ns-resize;display:flex;align-items:center;justify-content:center;background:#faf8f4;border-top:1px solid #e8e2d8;touch-action:none}.cldw-vgrip span{width:44px;height:3px;border-radius:2px;background:#d5cec0}.cldw-vgrip:hover span{background:#5b7a5e}' +
      'body.cl-hdr-auto .main{position:relative}body.cl-hdr-auto header{position:absolute;top:0;left:0;right:0;z-index:320;transform:translateY(-101%);transition:transform .18s ease;box-shadow:none}body.cl-hdr-auto.cl-hdr-peek header{transform:none;box-shadow:0 4px 14px rgba(0,0,0,.14)}' +
      '#cl-hdr-zone{position:absolute;top:0;left:0;right:0;height:9px;z-index:319;display:none}body.cl-hdr-auto #cl-hdr-zone{display:block}' +
      'html.cl-noscroll,html.cl-noscroll body,html.cl-noscroll #content,html.cl-noscroll .main{scrollbar-width:none;-ms-overflow-style:none}html.cl-noscroll::-webkit-scrollbar,html.cl-noscroll body::-webkit-scrollbar,html.cl-noscroll #content::-webkit-scrollbar,html.cl-noscroll .main::-webkit-scrollbar{width:0;height:0;display:none}html.cl-tabs-right #content{padding-right:34px}html.cl-tabs-bottom #content{padding-bottom:44px}' +
      '#cldw-tabs.pos-bottom,#cldw-tabs.pos-float{flex-direction:row;align-items:flex-end}.pos-bottom .cldw-tab,.pos-float .cldw-tab{writing-mode:horizontal-tb;padding:.42rem .9rem;letter-spacing:.07em;border-radius:7px 7px 0 0;box-shadow:0 -1px 4px rgba(0,0,0,.16);margin:0}.pos-bottom .cldw-tab.on,.pos-float .cldw-tab.on{padding:.42rem .9rem;margin:0;transform:translateY(-3px);box-shadow:0 -3px 8px rgba(0,0,0,.28)}' +
      '#cldw-tabs.pos-float{padding:4px 8px 4px 4px;background:#fffdf9;border:1px solid #d5cec0;border-radius:10px;box-shadow:0 6px 20px rgba(0,0,0,.24);align-items:center}.pos-float .cldw-tab{border-radius:7px}.cldw-grab{display:none;cursor:move;color:#8a7f72;padding:0 7px;font-size:15px;user-select:none;touch-action:none}.pos-float .cldw-grab{display:inline-block}' +
      '.cldw-md{margin-left:auto;border:none;background:none;cursor:pointer;font-size:1rem;line-height:1;color:#8a7f72;padding:2px 7px;border-radius:4px}.cldw-md:hover{background:rgba(0,0,0,.07);color:#4a4139}.cldw-md+.cldw-x{margin-left:2px}' +
      '.cldw.cldw-dock{left:var(--cldw-dl,0)!important;right:34px!important;top:auto!important;bottom:var(--cldw-db,0)!important;width:auto!important;height:var(--cldw-dh,320px)!important;border-radius:8px 8px 0 0;z-index:431}.cldw.cldw-dock .cldw-h{cursor:default}.cldw.cldw-dock .cldw-r{display:none}' +
      '.cldw-dh{display:none}.cldw.cldw-dock .cldw-dh{display:block;position:absolute;left:0;right:0;top:-8px;height:14px;cursor:ns-resize;touch-action:none;z-index:4}.cldw.cldw-dock .cldw-dh::after{content:"";position:absolute;left:50%;top:5px;width:60px;height:4px;margin-left:-30px;border-radius:2px;background:var(--c);opacity:.6}' +
      'html.cl-dock-open #content{padding-bottom:calc(var(--cldw-dh,320px) + 56px)}' +
      '.cldw-mh{font-size:.66rem;letter-spacing:.08em;text-transform:uppercase;color:#8a7f72;font-weight:700;padding:3px 10px 5px}' +
      '#cldw-menu{position:fixed;z-index:6900;background:#fffdf9;border:1px solid #d5cec0;border-radius:8px;box-shadow:0 8px 24px rgba(0,0,0,.25);padding:6px;min-width:280px;max-width:min(330px,94vw)}#cldw-menu button{display:block;width:100%;text-align:left;padding:7px 10px;border:none;background:none;font:inherit;font-size:.8rem;color:#4a4139;cursor:pointer;border-radius:5px}#cldw-menu button:hover{background:#f0ebe3}#cldw-menu .dim{color:#8a7f72;font-size:.72rem;display:block;font-weight:400;margin-left:15px}.cldw-tab.bg{opacity:.55;border-left:3px solid rgba(255,255,255,.7)}' +
      '@media (max-width:640px){.cldw-bar>div:nth-child(2){flex-wrap:nowrap!important;overflow-x:auto;width:100%;padding-bottom:3px;-webkit-overflow-scrolling:touch}.cldw-bar>div:nth-child(2)>*{flex:0 0 auto}#cldw-tabs.pos-bottom{left:0!important;right:0!important;gap:2px;padding:0 4px}.pos-bottom .cldw-tab{flex:1 1 0;text-align:center;padding:.5rem .1rem;font-size:.62rem;letter-spacing:.02em}#cld-tabs-btn,#cld-win-btn{display:none}.cldw{left:0!important;right:0!important;top:auto!important;bottom:34px!important;width:100%!important;height:64vh!important;border-radius:10px 10px 0 0;min-width:0}.cldw-r{display:none}.cldw-h{cursor:default}.cldw-ctl button{min-height:34px}.cldw-ctl input[type=range]{width:60px}}';
    document.head.appendChild(st);
  })();
})();
/* END (cloning-windows) */

/* BEGIN (aa-autoscan) */
(function () {
  if (typeof _cl === 'undefined' || typeof _clRender !== 'function' || typeof _seqVizForceRefresh !== 'function') { if (window.console) console.warn('aa-autoscan: not installed, the Cloning view was not found'); return; }
  /* Amino acids that show by themselves (aa-autoscan). The Aa button's "automatic" mode used to translate only ANNOTATED CDS features, so a plasmid without CDS annotations (most imported ones) showed nothing,
     and "all" needed the ORF finder to have been run first. Now automatic = the annotated CDS + the ORFs found by SCANNING the sequence (both strands, all six frames, circular wrap-around), instantly,
     with no tool to run. window._clAaScan(seq, circular, opts) is the scanner; the edit in _clRenderSeqViz feeds its result to SeqViz as `translations` (an ORF that lies in the same frame as an
     annotated CDS it overlaps is not drawn twice). Same ORF rules as the server's finder behind Analysis > ORFs (ATG to the first stop in frame; a stop ends it; the next ATG after a stop starts a new
     one; coordinates are 0-based, the end includes the stop; an ORF across the origin has end < start), plus what that one lacks: the minimum is in AMINO ACIDS (default 100), GTG / TTG can count as starts,
     and an ORF that mostly overlaps a LONGER one (a shadow in another frame or on the other strand) is hidden unless you ask to see them.
     The small \u25be beside Aa opens the options: mode (automatic / annotated CDS only / off / all three frames), the minimum length, alternative starts, overlapping ORFs, how many were found, and a button
     that opens the Analysis ORF list at the same length. Settings are remembered (localStorage lab_cl_aa). */
  var KEY = 'lab_cl_aa', MINS = [30, 50, 75, 100, 150, 200, 300];
  function ls(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function put(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* this visit only */ } }
  (function load() { var o = null; try { o = JSON.parse(ls(KEY) || 'null'); } catch (e) { o = null; } o = o || {}; _cl.aaScan = o.scan !== false; _cl.aaMin = MINS.indexOf(o.min) >= 0 ? o.min : 100; _cl.aaAlt = !!o.alt; _cl.aaOverlap = !!o.overlap; })();
  function save() { put(KEY, JSON.stringify({ scan: _cl.aaScan !== false, min: _cl.aaMin, alt: !!_cl.aaAlt, overlap: !!_cl.aaOverlap })); }

  var COMP = { A: 'T', T: 'A', G: 'C', C: 'G' };
  function rc(s) { var o = new Array(s.length); for (var i = 0, n = s.length; i < n; i++) o[n - 1 - i] = COMP[s.charAt(i)] || 'N'; return o.join(''); }
  var STOP = { TAA: 1, TAG: 1, TGA: 1 }, cache = { key: '', res: null };
  function strand(sq, n, circular, starts, minBp) {
    var s2 = circular ? sq + sq : sq, L2 = s2.length, out = [];
    for (var f = 0; f < 3; f++) {
      var open = -1;
      for (var i = f; i + 3 <= L2; i += 3) {
        var c = s2.substr(i, 3);
        if (open < 0) { if (starts[c]) { if (circular && i >= n) break; open = i; } }
        else if (STOP[c]) { var len = i + 3 - open; if (len >= minBp && len <= n) out.push([open, i + 3]); open = -1; }
      }
    }
    return out;
  }
  function pieces(o, n) { return o.start < o.end ? [[o.start, o.end]] : [[o.start, n], [0, o.end]]; }
  function overlapBp(a, b, n) { var t = 0; pieces(a, n).forEach(function (p) { pieces(b, n).forEach(function (q) { t += Math.max(0, Math.min(p[1], q[1]) - Math.max(p[0], q[0])); }); }); return t; }
  /* -> { orfs: [{start, end, direction, aa, frame}], found, hidden } (orfs sorted longest first, at most 60) */
  window._clAaScan = function (seq, circular, opts) {
    opts = opts || {}; var minAa = opts.minAa || _cl.aaMin || 100, alt = opts.alt !== undefined ? opts.alt : !!_cl.aaAlt, ovl = opts.overlap !== undefined ? opts.overlap : !!_cl.aaOverlap;
    seq = String(seq || '').toUpperCase().replace(/[^ACGTN]/g, 'N'); var n = seq.length; circular = !!circular;
    var key = n + '|' + seq.slice(0, 40) + seq.slice(-40) + '|' + circular + '|' + minAa + '|' + alt + '|' + ovl; if (cache.key === key) return cache.res;
    var res = { orfs: [], found: 0, hidden: 0, n: n };
    if (n >= 90 && n <= 600000) {
      var starts = alt ? { ATG: 1, GTG: 1, TTG: 1 } : { ATG: 1 }, minBp = (minAa + 1) * 3, all = [];
      strand(seq, n, circular, starts, minBp).forEach(function (r) {
        var e = r[1], s = r[0]; all.push({ start: s % n, end: (e % n) || n, direction: 1, aa: (e - s) / 3 - 1, frame: (s % 3) + 1 });
      });
      strand(rc(seq), n, circular, starts, minBp).forEach(function (r) {
        var s = r[0], e = r[1], top0 = (((n - e) % n) + n) % n, top1 = ((n - s) % n) || n; all.push({ start: top0, end: top1, direction: -1, aa: (e - s) / 3 - 1, frame: -((s % 3) + 1) });
      });
      all.sort(function (a, b) { return b.aa - a.aa; }); res.found = all.length;
      var kept = [];
      all.forEach(function (o) { if (!ovl && kept.some(function (k) { return overlapBp(o, k, n) > 0.6 * (o.aa * 3 + 3); })) { res.hidden++; return; } kept.push(o); });
      res.orfs = kept.slice(0, 60);
    }
    cache = { key: key, res: res }; return res;
  };
  window._clAaCovered = function (t0, o) {                          // is this ORF already drawn as an annotated CDS (same strand, overlapping, same frame)?
    if (t0.direction !== o.direction || !(t0.start < t0.end) || !(o.start < o.end)) return false;
    if (Math.min(t0.end, o.end) <= Math.max(t0.start, o.start)) return false;
    var d = o.direction === 1 ? (o.start - t0.start) : (o.end - t0.end); return ((d % 3) + 3) % 3 === 0;
  };

  /* ---- the little menu beside Aa ---- */
  function mode() { if (_cl.showTranslation) return 'all'; if (_cl.aaAuto === false) return 'off'; return _cl.aaScan === false ? 'cds' : 'auto'; }
  function apply() { save(); try { _seqVizForceRefresh(); _clRender(); } catch (e) { /* next render */ } setTimeout(fill, 60); }
  function info() {
    if (!_cl.parsed) return 'No sequence loaded.'; var r = window._clAaScan(_cl.parsed.seq, (_cl.parsed.topology || '').toLowerCase() === 'circular'), cds = 0;
    ((_cl.parsed.annotations) || []).forEach(function (a) { var t = (a.type || '').toLowerCase(); if (t === 'cds') cds++; });
    return 'Found <b>' + r.found + '</b> ORF' + (r.found === 1 ? '' : 's') + ' of at least ' + _cl.aaMin + ' aa' + (r.hidden ? ' (' + r.hidden + ' hidden as overlapping a longer one)' : '') + '; <b>' + cds + '</b> annotated CDS.';
  }
  function fill() {
    var m = document.getElementById('cl-aa-menu'); if (!m) return; var md = mode(), o = function (k, t, d) { return '<label class="aa-r"><input type="radio" name="aa-mode" value="' + k + '"' + (md === k ? ' checked' : '') + ' onchange="_clAaSet(\'mode\',this.value)"><span><b>' + t + '</b><span class="aa-d">' + d + '</span></span></label>'; };
    m.innerHTML = '<div class="aa-h">Amino acids</div>' + o('auto', 'Automatic', 'the annotated CDS, plus ORFs found by scanning') + o('cds', 'Annotated CDS only', 'what the file says is a protein') + o('off', 'Off', '') + o('all', 'All three forward frames', 'the whole sequence, frame by frame') +
      '<div class="aa-row"><label for="aa-min">Smallest ORF</label><select id="aa-min" onchange="_clAaSet(\'min\',this.value)">' + MINS.map(function (v) { return '<option value="' + v + '"' + (v === _cl.aaMin ? ' selected' : '') + '>' + v + ' aa</option>'; }).join('') + '</select></div>' +
      '<label class="aa-c"><input type="checkbox"' + (_cl.aaAlt ? ' checked' : '') + ' onchange="_clAaSet(\'alt\',this.checked)"> also GTG and TTG starts</label><label class="aa-c"><input type="checkbox"' + (_cl.aaOverlap ? ' checked' : '') + ' onchange="_clAaSet(\'overlap\',this.checked)"> show ORFs that overlap a longer one</label>' +
      '<div class="aa-i" id="aa-info">' + info() + '</div><button type="button" class="aa-b" onclick="_clAaList()">Open the ORF list in Analysis\u2026</button>';
  }
  window._clAaSet = function (k, v) {
    if (k === 'mode') { _cl.showTranslation = v === 'all'; _cl.aaAuto = v !== 'off'; _cl.aaScan = v !== 'cds'; if (v === 'auto' || v === 'cds') _cl.showTranslation = false; }
    else if (k === 'min') _cl.aaMin = parseInt(v, 10) || 100; else if (k === 'alt') _cl.aaAlt = !!v; else if (k === 'overlap') _cl.aaOverlap = !!v;
    apply();
  };
  window._clAaList = function () {                                   // the same length in the Analysis ORF tool (it measures in base pairs, and counts the stop)
    if (!_cl.parsed) return; var mm = document.getElementById('cl-aa-menu'); if (mm) mm.remove();
    _cl.sa.expanded = true; _cl.sa.mode = 'orfs'; _cl.sa.orfs.minLen = (_cl.aaMin + 1) * 3; _clRender(); setTimeout(function () { try { _saOrfRun(); } catch (e) { /* the tool's own button still works */ } }, 150);
  };
  window._clAaMenu = function (ev) {
    if (ev) ev.stopPropagation(); var old = document.getElementById('cl-aa-menu'); if (old) { old.remove(); return; }
    var b = document.getElementById('cl-aa-menu-btn'); if (!b) return; var r = b.getBoundingClientRect(), m = document.createElement('div'); m.id = 'cl-aa-menu'; document.body.appendChild(m); fill();
    m.style.top = (r.bottom + 4) + 'px'; m.style.left = Math.max(8, Math.min(r.left - 10, window.innerWidth - 300)) + 'px';
    setTimeout(function () { document.addEventListener('click', function close(e) { if (!m.contains(e.target)) { m.remove(); document.removeEventListener('click', close); } }); }, 0);
  };
  function inject() {                                                // the Aa button is redrawn with the page, so the little arrow is put back after every render
    var aa = document.querySelector('button[onclick*="translation"]'); if (!aa || document.getElementById('cl-aa-menu-btn')) return;
    var b = document.createElement('button'); b.type = 'button'; b.id = 'cl-aa-menu-btn'; b.className = 'cl-aa-btn'; b.setAttribute('aria-label', 'Amino acid options'); b.title = 'Amino acid options: automatic ORF scan, smallest ORF, start codons'; b.textContent = '\u25be'; b.onclick = window._clAaMenu;
    b.style.cssText = 'padding:.25rem .35rem;font-size:.72rem;border:none;border-left:1px solid #d5cec0;cursor:pointer;background:#faf8f4;color:#5b7a5e;'; aa.insertAdjacentElement('afterend', b);
  }
  var oRender = _clRender;
  _clRender = function () { var r = oRender.apply(this, arguments); try { inject(); } catch (e) { /* the Aa button works without it */ } return r; };
  (function css() {
    if (document.getElementById('aa-css')) return; var st = document.createElement('style'); st.id = 'aa-css';
    st.textContent = '#cl-aa-menu{position:fixed;z-index:6900;background:#fffdf9;border:1px solid #d5cec0;border-radius:8px;box-shadow:0 8px 24px rgba(0,0,0,.25);padding:10px 12px;width:280px;font-size:.8rem;color:#4a4139}#cl-aa-menu .aa-h{font-size:.66rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;font-weight:700;margin-bottom:6px}' +
      '#cl-aa-menu .aa-r{display:flex;gap:7px;align-items:flex-start;padding:3px 0;cursor:pointer}#cl-aa-menu .aa-d{display:block;color:#8a7f72;font-size:.72rem}#cl-aa-menu .aa-row{display:flex;gap:8px;align-items:center;margin:8px 0 4px}#cl-aa-menu select{padding:3px 6px;border:1px solid #d5cec0;border-radius:4px;font:inherit;background:#fff}' +
      '#cl-aa-menu .aa-c{display:flex;gap:6px;align-items:center;padding:2px 0;cursor:pointer}#cl-aa-menu .aa-i{margin:8px 0;padding:6px 8px;background:#f3efe8;border-radius:5px;font-size:.76rem;line-height:1.45}#cl-aa-menu .aa-b{width:100%;padding:6px;border:1px solid #5b7a5e;border-radius:5px;background:#fff;color:#3d6b4f;cursor:pointer;font:inherit;font-size:.78rem}#cl-aa-menu .aa-b:hover{background:#eef5ee}' +
      '@media (max-width:640px){#cl-aa-menu{width:min(300px,92vw)}.cl-aa-btn{min-height:34px}}';
    document.head.appendChild(st);
  })();
})();
/* END (aa-autoscan) */


/* Hand the current selection to the global fold launcher.

   SeqViz reports a selection as a 0-based start with an EXCLUSIVE end —
   the rest of cloning.js relies on that with seq.slice(start, end). The
   translate endpoint takes 1-based inclusive coordinates, so the start is
   shifted by one here. Getting this wrong moves the reading frame and the
   translation silently comes back wrong or empty.

   Record kinds line up with the protein feature's DNA_KINDS except kit
   parts, which cloning calls "kit-part". */
function _clFoldSelection() {
  if (typeof openFoldLauncher !== 'function') {
    toast('Fold launcher is not loaded \u2014 rebuild with fold_launcher in FEATURE_ORDER', true);
    return;
  }
  var sel = _cl.lastSelection, rec = _cl.selected;
  if (!sel || !(sel.end > sel.start)) {
    toast('Drag a region on the map first', true);
    return;
  }
  if (!rec || !rec.type || !rec.id) {
    toast('This tab has no saved record behind it, so there is nothing to fold from', true);
    return;
  }
  var kind = String(rec.type).replace('kit-part', 'kitpart');
  var start = Number(sel.start) + 1;      // 0-based -> 1-based
  var end = Number(sel.end);              // exclusive -> inclusive
  var len = end - start + 1;
  if (len < 6) { toast('That region is only ' + len + ' bp', true); return; }
  if (len % 3) {
    toast('Region is ' + len + ' bp, not a multiple of 3 \u2014 translating from the first start codon', false);
  }
  openFoldLauncher({
    dnaKind: kind, dnaId: rec.id,
    start: start, end: end, strand: 1,
    label: (_cl.parsed && _cl.parsed.name ? _cl.parsed.name : kind + ' ' + rec.id) + ' ' + start + '-' + end
  });
}
