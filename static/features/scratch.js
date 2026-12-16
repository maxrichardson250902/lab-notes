// ── SCRATCH PAD ───────────────────────────────────────────────────────────────

var _scratchProtoRun = null;
var _RUNS_KEY = 'lab_proto_runs'; // localStorage cache key
var _dbSaveTimer = null;          // debounce timer for DB writes

// ── run persistence: localStorage (fast) + DB (cross-machine) ────────────────

function _getAllRunsLocal() {
  try { return JSON.parse(localStorage.getItem(_RUNS_KEY) || '[]'); } catch(e) { return []; }
}

function _saveLocalOnly(run) {
  if (!run || !run.runId) return;
  var runs = _getAllRunsLocal();
  var idx = -1; runs.forEach(function(r, i) { if (r.runId === run.runId) idx = i; });
  if (idx >= 0) runs[idx] = run; else runs.push(run);
  try { localStorage.setItem(_RUNS_KEY, JSON.stringify(runs)); } catch(e) {}
}

function _removeLocal(runId) {
  try { localStorage.setItem(_RUNS_KEY, JSON.stringify(_getAllRunsLocal().filter(function(r) { return r.runId !== runId; }))); } catch(e) {}
}

function _getRunByIdLocal(runId) {
  return _getAllRunsLocal().find(function(r) { return r.runId === runId; }) || null;
}

// save to localStorage immediately + debounced DB write 800ms later
function _saveRun(run) {
  if (!run || !run.runId) return;
  _saveLocalOnly(run);
  if (_dbSaveTimer) clearTimeout(_dbSaveTimer);
  _dbSaveTimer = setTimeout(function() { _saveRunToDb(run); }, 800);
}

async function _saveRunToDb(run) {
  if (run && window.__removedRuns && window.__removedRuns[run.runId]) return;
  try {
    await api('PUT', '/api/active-runs/' + encodeURIComponent(run.runId), {
      steps_json:   JSON.stringify(run.steps),
      recipe_json:  JSON.stringify(run.recipe),
      scaling:      run.scaling || false,
      scale_factor: run.scaleFactor || 1.0,
      // Metadata values (side-panel form). Send even when empty ({}) so
      // clearing a field actually persists rather than reverting to
      // whatever was on disk. run.metadata is a plain object.
      metadata_values: JSON.stringify(run.metadata || {}),
      // Linked-run group id. Empty string = unlink. null / undefined =
      // leave as-is (Pydantic Optional[str] treats missing key as None).
      // Only send it when it's actually set on the run object.
      ...(run.linkedGroupId !== undefined ? {linked_group_id: run.linkedGroupId || ''} : {})
    });
    // ── Local sibling propagation ────────────────────────────────
    // Backend already fanned out to sibling rows in DB, but the local
    // cache (_getAllRunsLocal) for other tabs is stale until reload.
    // Mirror the shared fields onto every locally-known sibling so tab
    // switches show current state without a reload.
    if (run.linkedGroupId) {
      _spPropagateToLocalSiblings(run);
    }
  } catch(e) {
    // record may not exist yet - create it
    try {
      await api('POST', '/api/active-runs', {
        run_id:        run.runId,
        protocol_id:   run.protocol.id,
        protocol_json: JSON.stringify(run.protocol),
        steps_json:    JSON.stringify(run.steps),
        recipe_json:   JSON.stringify(run.recipe),
        group_name:    run.group_name || '',
        subgroup:      run.subgroup || '',
        scaling:       run.scaling || false,
        scale_factor:  run.scaleFactor || 1.0,
        started_at:    run.startedAt
      });
    } catch(e2) {}
  }
}

async function _removeRun(runId) {
  (window.__removedRuns = window.__removedRuns || {})[runId] = 1;          // a save still waiting (800 ms after your last edit) must not bring the finished run back
  _removeLocal(runId);
  try { await api('DELETE', '/api/active-runs/' + encodeURIComponent(runId)); } catch(e) {}
}

// fetch from DB (source of truth), fall back to localStorage
async function _getAllRuns() {
  try {
    var data = await api('GET', '/api/active-runs');
    var dbRuns = (data.runs || []).map(function(r) {
      var meta = {};
      try { meta = JSON.parse(r.metadata_values || '{}') || {}; } catch (e) { meta = {}; }
      return {
        runId:       r.run_id,
        protocol:    JSON.parse(r.protocol_json),
        steps:       JSON.parse(r.steps_json || '[]'),
        recipe:      JSON.parse(r.recipe_json || 'null') || _parseRecipeRun(null),
        scaling:     !!r.scaling,
        scaleFactor: r.scale_factor || 1.0,
        group_name:  r.group_name || 'Protocols',
        subgroup:    r.subgroup || '',
        startedAt:   r.started_at,
        // Filled-in metadata values (side-panel form). Empty object when
        // the run is new or the schema was blank.
        metadata:    meta,
        // Linked-run group id — string when this run is linked to others,
        // null when standalone. Used for tab-icon rendering + local
        // propagation of ticks/deviations/scaling to sibling runs.
        linkedGroupId: r.linked_group_id || null
      };
    });
    try { localStorage.setItem(_RUNS_KEY, JSON.stringify(dbRuns)); } catch(e) {}
    return dbRuns;
  } catch(e) {
    return _getAllRunsLocal();
  }
}

(function injectScratchProtoStyles() {
  if (document.getElementById('scratch-proto-styles')) return;
  var s = document.createElement('style');
  s.id = 'scratch-proto-styles';
  s.textContent = [
    '.sp-picker{background:#f0ebe3;border:1px solid #d5cec0;border-radius:8px;padding:14px;margin-top:14px}',
    '.sp-picker-row{display:flex;gap:8px;align-items:center}',
    '.sp-picker-row input{flex:1}',
    '.sp-picker select{width:100%;margin-top:8px;border:1px solid #d5cec0;border-radius:4px;background:#faf8f4;font-family:inherit;font-size:13px;padding:4px;color:#4a4139}',
    '.sp-run-header{display:flex;align-items:flex-start;justify-content:space-between;padding-bottom:12px;border-bottom:1px solid #e8e2d8;margin-bottom:14px}',
    '.sp-run-title{font-weight:700;font-size:15px;color:#4a4139}',
    '.sp-run-meta{font-size:12px;color:#8a7f72;margin-top:2px}',
    '.sp-run-group-badge{display:inline-block;font-size:11px;background:#e8f0e8;color:#5b7a5e;border:1px solid #c8d8c8;border-radius:3px;padding:1px 7px;margin-top:4px;font-weight:600}',
    '.sp-progress{height:4px;background:#e8e2d8;border-radius:2px;margin-bottom:18px}',
    '.sp-progress-fill{height:100%;background:#5b7a5e;border-radius:2px;transition:width .25s ease}',
    /* Pre-flight warnings banner — always visible above the progress
       bar when the protocol has warnings set. Warm amber tone so it
       reads as "check" not "error". */
    '.sp-run-warnings{background:#fdf6e6;border:1px solid #e8a735;border-left:4px solid #e8a735;border-radius:4px;padding:10px 14px;margin-bottom:14px}',
    '.sp-run-warnings-head{display:flex;align-items:center;gap:8px;font-weight:600;font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:#8a5b0d;margin-bottom:6px}',
    '.sp-run-warnings-icon{font-size:15px;color:#e8a735;line-height:1}',
    '.sp-run-warnings-list{margin:0;padding-left:22px;color:#4a4139;font-size:13px;line-height:1.5}',
    '.sp-run-warnings-list li{margin:2px 0}',
    '.sp-recipe-section{background:#f0ebe3;border:1px solid #d5cec0;border-radius:8px;padding:14px;margin-bottom:18px}',
    '.sp-recipe-head{display:flex;align-items:center;justify-content:space-between;margin-bottom:10px}',
    '.sp-recipe-label{font-size:.72rem;letter-spacing:.12em;text-transform:uppercase;font-weight:600;color:#8a7f72}',
    '.sp-scale-row{display:flex;align-items:center;gap:8px;font-size:13px;color:#4a4139}',
    '.sp-scale-row input[type=checkbox]{accent-color:#5b7a5e;width:14px;height:14px}',
    '.sp-scale-row input[type=number]{width:70px;padding:3px 6px;border:1px solid #d5cec0;border-radius:4px;font-size:13px;font-family:inherit}',
    '.sp-recipe-wrap{overflow-x:auto}',
    '.sp-recipe-table{border-collapse:collapse;font-size:13px;color:#4a4139;min-width:100%;background:#faf8f4}',
    '.sp-recipe-table th{background:#e8e2d8;border:1px solid #d5cec0;padding:6px 10px;text-align:left;font-weight:600;font-size:12px;white-space:nowrap}',
    '.sp-recipe-table td{border:1px solid #e8e2d8;padding:0}',
    '.sp-recipe-table td input{width:100%;border:none;background:transparent;padding:6px 10px;font-size:13px;font-family:inherit;color:#4a4139;outline:none;min-width:70px}',
    '.sp-recipe-table td input:focus{background:#fff8f0}',
    '.sp-recipe-table td.vol-cell input{font-weight:600;color:#5b7a5e}',
    '.sp-recipe-table td.vol-cell input[readonly]{color:#8a7f72;background:#f0f4f0}',
    '.sp-recipe-add{margin-top:7px;display:flex;gap:6px}',

    /* Per-row "added" checkbox column — sits at the far left of every recipe
       table. State stored in rs.recipe._addedTables[tableIndex][rowIndex],
       persisted via the existing recipe_json blob (no schema change). */
    '.sp-recipe-table th.sp-recipe-check-cell{width:32px;text-align:center;padding:6px 4px}',
    '.sp-recipe-table td.sp-recipe-check-cell{width:32px;text-align:center;padding:6px 4px;background:#f0ebe3}',
    '.sp-recipe-table td.sp-recipe-check-cell input[type=checkbox]{margin:0;cursor:pointer;accent-color:#5b7a5e;width:15px;height:15px;vertical-align:middle}',
    /* Added row: green tint on every cell, muted text so it reads as "done" */
    '.sp-recipe-table tr.added td{background:#e8f0e8}',
    '.sp-recipe-table tr.added td input{color:#5b7a5e}',
    '.sp-recipe-table tr.added td.vol-cell input{color:#5b7a5e}',
    '.sp-recipe-table tr.added td.sp-recipe-check-cell{background:#d8e8d8}',

    /* Totals row (tfoot). Slightly darker than headers so it reads as an
       endcap. The Σ label sits in the checkbox column so it doesn't crowd
       the first data column. Warning ⚠ has red dotted underline (see
       inline style in _computeColTotal output). */
    '.sp-recipe-table tfoot td.sp-recipe-total-cell{background:#e0d8c8;border:1px solid #d5cec0;padding:6px 10px;font-size:12px;font-weight:600;color:#4a4139;white-space:nowrap}',
    '.sp-recipe-table tfoot td.sp-recipe-total-label{text-align:center;color:#8a7f72;font-size:14px}',
    '.sp-step{border:1px solid #e8e2d8;border-radius:6px;padding:10px 12px;margin-bottom:7px;background:#fff;transition:background .15s,border-color .15s}',
    '.sp-step.done{background:#f0f4f0;border-color:#c8d8c8}',
    '.sp-step.has-dev{border-left:3px solid #c97b3c}',
    '.sp-step-check{display:flex;gap:10px;align-items:flex-start;cursor:pointer}',
    '.sp-step-check input[type=checkbox]{margin-top:3px;flex-shrink:0;accent-color:#5b7a5e;width:15px;height:15px}',
    '.sp-step-text{font-size:13px;color:#4a4139;line-height:1.55;flex:1}',
    '.sp-step.done .sp-step-text{color:#8a7f72}',
    '.sp-dev-btn{background:none;border:none;font-size:11px;color:#8a7f72;cursor:pointer;padding:4px 0 0 25px;text-decoration:underline dotted;display:block}',
    '.sp-dev-btn:hover{color:#4a4139}',
    '.sp-dev-note{display:none;margin-top:7px;padding-left:25px}',
    '.sp-dev-note.open{display:block}',
    '.sp-dev-note textarea{width:100%;font-size:12px;font-family:inherit;border:1px solid #d5cec0;border-radius:4px;padding:6px 8px;background:#fdf6ee;color:#4a4139;resize:vertical;min-height:44px}',
    '.sp-dev-note textarea::placeholder{color:#b0a898}',
    '.sp-summary{background:#f0ebe3;border:1px solid #d5cec0;border-radius:8px;padding:16px;margin-top:18px}',
    '.sp-summary-head{font-size:.72rem;letter-spacing:.12em;text-transform:uppercase;font-weight:600;color:#8a7f72;margin-bottom:10px}',
    '.sp-summary-list{margin:0 0 10px 16px;padding:0;font-size:13px;color:#4a4139;line-height:1.6}',
    '.sp-summary-list li{margin-bottom:6px}',
    '.sp-dev-orig{color:#8a7f72;font-size:12px}',
    '.sp-dev-orig s{text-decoration:line-through}',
    '.sp-dev-new{color:#b85c1a;font-size:12px;margin-top:1px}',
    '.sp-summary-clean{font-size:13px;color:#5b7a5e;font-style:italic}',
    '.sp-run-footer{display:flex;gap:8px;justify-content:flex-end;margin-top:16px;flex-wrap:wrap}',

    '.sp-runtabs{display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin-bottom:14px;padding-bottom:10px;border-bottom:1px solid #e8e2d8}',
    '.sp-runtab{display:inline-flex;align-items:center;gap:8px;background:#f0ebe3;border:1px solid #d5cec0;border-radius:6px 6px 0 0;padding:6px 10px 6px 12px;font-size:12px;color:#8a7f72;cursor:pointer;transition:background 120ms}',
    '.sp-runtab:hover{background:#e6dfd0}',
    '.sp-runtab.active{background:#faf8f4;color:#4a4139;font-weight:600;border-bottom-color:#faf8f4;position:relative;top:1px}',
    '.sp-runtab-title{max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.sp-runtab-count{font-size:10px;background:#e8f0e8;color:#5b7a5e;padding:1px 6px;border-radius:8px;font-weight:600}',
    '.sp-runtab-x{background:none;border:none;color:#8a7f72;cursor:pointer;padding:0 2px;font-size:14px;line-height:1;font-weight:600}',
    '.sp-runtab-x:hover{color:#c0392b}',
    '.sp-runtab-add{background:#fff;border-style:dashed;color:#5b7a5e;border-radius:6px;font-weight:600}',
    '.sp-runtab-add:hover{background:#e8f0e8}',
    '.sp-inline-picker{width:100%;background:#faf8f4;border:1px solid #d5cec0;border-radius:6px;padding:10px;margin-top:8px;display:flex;flex-direction:column;gap:6px}',
    '.sp-inline-picker input,.sp-inline-picker select{width:100%;box-sizing:border-box;padding:6px 10px;border:1px solid #d5cec0;border-radius:4px;font-size:13px;color:#4a4139;background:#fff;font-family:inherit}',

    /* Step timer button — all timer state (running/paused/expired/countdown)
       lives in the floating widget (static/proto-timer.js). This is a plain
       "start" affordance. Clicking hands off to protoTimerAdd. */
    '.sp-timer-btn{background:none;border:1px solid #d5cec0;border-radius:4px;font-size:11px;color:#8a7f72;cursor:pointer;padding:2px 8px;margin-left:25px;margin-top:4px;display:inline-flex;align-items:center;gap:4px}',
    '.sp-timer-btn:hover{background:#f0ebe3;color:#4a4139}',
    /* Brief highlight when navigated here via "Finish" from dashboard */
    '@keyframes sp-finish-pulse { 0%, 100% { box-shadow: 0 0 0 0 rgba(91,122,94,.4); } 50% { box-shadow: 0 0 0 8px rgba(91,122,94,0); } }',
    '.sp-finish-highlight { animation: sp-finish-pulse 1.1s ease-in-out 2; }'
  ].join('');
  document.head.appendChild(s);
})();


// ── recipe helpers ────────────────────────────────────────────────────────────
var _DEFAULT_RECIPE = { columns: ['Component', 'Stock conc.', 'Volume (uL)', 'Final conc.'], rows: [] };

// ── timer helpers (delegates to floating proto-timer widget) ─────────────────
// All timer state, persistence, and countdown ticking live in
// /static/proto-timer.js. From this file we only:
//   - detect a duration from step.text (or prompt),
//   - build a label with the step number,
//   - hand off to window.protoTimerAdd(label, seconds, protocol, runId).
// Timers are TAGGED with the active run's runId so we can selectively remove
// only that run's timers on Abandon / DiscardRunTab, without touching timers
// from other concurrent runs.

function _parseDurationFromText(text) {
  // Prefer the widget's parser — one source of truth. Fall back to a local
  // regex if the widget hasn't loaded yet (boot-order safety).
  if (typeof window.protoTimerParseDuration === 'function') {
    return window.protoTimerParseDuration(text);
  }
  var t = (text || '').toLowerCase(); var m;
  if ((m = t.match(/(\d+(?:\.\d+)?)\s*h(?:ours?)?(?:\s|$)/))) return Math.round(parseFloat(m[1]) * 3600);
  if ((m = t.match(/(\d+(?:\.\d+)?)\s*min(?:utes?)?(?:\s|$)/))) return Math.round(parseFloat(m[1]) * 60);
  if ((m = t.match(/(\d+(?:\.\d+)?)\s*s(?:ec(?:onds?)?)?(?:\s|$)/))) return Math.round(parseFloat(m[1]));
  return 0;
}

function _fmtDurShortSp(sec) {
  if (sec >= 3600) { var h = Math.floor(sec/3600), m = Math.floor((sec%3600)/60); return h + 'h' + (m ? m + 'm' : ''); }
  if (sec >= 60) { var m = Math.floor(sec/60), s = sec % 60; return m + 'm' + (s ? s + 's' : ''); }
  return sec + 's';
}

// Prompt-input parser — used only for the fallback prompt() when the step
// text has no parseable duration. Kept local because prompt() is synchronous
// and the widget doesn't expose an equivalent public parser for this format.
function _parseInputDurationSp(input) {
  input = (input || '').trim().toLowerCase();
  var m;
  if ((m = input.match(/^(\d+(?:\.\d+)?)\s*h/))) return Math.round(parseFloat(m[1]) * 3600);
  if ((m = input.match(/^(\d+(?:\.\d+)?)\s*m/))) return Math.round(parseFloat(m[1]) * 60);
  if ((m = input.match(/^(\d+(?:\.\d+)?)\s*s/))) return Math.round(parseFloat(m[1]));
  if ((m = input.match(/^(\d+)$/))) return parseInt(m[1]);
  return 0;
}

// Wired to the ⏱ button on each step. Only the ACTIVE run's steps are
// visible in the DOM at any time (multi-run tabs swap _scratchProtoRun on
// switch and re-render), so tagging with the active run's runId gives an
// unambiguous "which run owns this timer" association.
function spStartTimer(stepId) {
  var rs = _scratchProtoRun; if (!rs) return;
  var idx = rs.steps.findIndex(function(s){ return s.id === stepId; });
  if (idx < 0) return;
  var step = rs.steps[idx];

  if (typeof window.protoTimerAdd !== 'function') {
    toast('Timer widget not loaded — try refreshing the page', true);
    return;
  }

  var duration = step.duration || _parseDurationFromText(step.text);
  if (!duration) {
    var input = prompt('Timer duration for this step (e.g. 30min, 1h, 45sec):');
    if (!input) return;
    duration = _parseInputDurationSp(input);
    if (!duration) { toast('Could not parse duration', true); return; }
    step.duration = duration;
    if (typeof _saveRun === 'function') _saveRun(rs);
  }

  var shortText = (step.text || '').replace(/\s+/g, ' ').trim();
  if (shortText.length > 60) shortText = shortText.substring(0, 57) + '...';
  var label = 'Step ' + (idx + 1) + (shortText ? ': ' + shortText : '');
  var protoTitle = (rs.protocol && rs.protocol.title) || '';

  window.protoTimerAdd(label, duration, protoTitle, rs.runId);
  toast('Timer started: ' + _fmtDurShortSp(duration));
}

// Rendered inside each step row. Each click starts a NEW timer in the
// widget — pause / reset / countdown display are the widget's job now.
function _getTimerHTML(step) {
  var dur = step.duration || _parseDurationFromText(step.text);
  var label = dur ? _fmtDurShortSp(dur) : 'Timer';
  return '<button class="sp-timer-btn" onclick="spStartTimer(' + step.id + ')" title="Start timer in the floating widget">' +
    '&#9202; ' + label +
    '</button>';
}

function _parseRecipeRun(raw) {
  if (!raw) return JSON.parse(JSON.stringify(_DEFAULT_RECIPE));
  try {
    var r = JSON.parse(raw);
    if (Array.isArray(r) && r.length && r[0].columns) return r[0];
    if (r && Array.isArray(r.columns) && Array.isArray(r.rows)) return r;
  } catch(e) {}
  return JSON.parse(JSON.stringify(_DEFAULT_RECIPE));
}

function _parseAllRecipesRun(raw) {
  if (!raw) return null;
  try {
    var r = JSON.parse(raw);
    if (Array.isArray(r) && r.length && r[0].columns) return r;
  } catch(e) {}
  return null;
}

function _volColIndex(columns) {
  for (var i = 0; i < columns.length; i++) { if (/vol|µl|ul/i.test(columns[i])) return i; }
  return -1;
}

// Detect "up to N units" / "q.s. to N" style fill-to-volume cells so scaling
// multiplies through them (e.g. "up to 25 uL" at 2× → "up to 50 uL") and so
// the display can show them distinctly from summable values.
function _matchFillToVolume(val) {
  var s = (val || '').trim();
  if (!s) return null;
  var m = s.match(/^((?:up\s+to|q\.?s\.?(?:\s+to)?|(?:fill|bring|adjust)\s+to|to))\s+([\d.,]+)\s*(.*)$/i);
  if (!m) return null;
  var n = parseFloat(m[2].replace(/,/g, ''));
  if (isNaN(n)) return null;
  return { prefix: m[1], num: n, tail: m[3] };
}

// ── unit-aware column totals ─────────────────────────────────────────────────
// Every recipe column gets a total row when possible. Values are parsed for
// number + unit, categorized into a family, and summed within-family only.
// Mixed families in the same column produce a warning ("g + mL don't sum").
// Non-additive families (concentration, ratio, %) get no total — summing
// concentrations across components is meaningless.
//
// `factor` in _UNIT_TABLE is the multiplier to the family's base unit:
//   volume base = L, mass base = g, mole base = mol, molar base = M.
// This means "largest unit" = the entry with the biggest factor, which is
// where the total gets displayed.
var _UNIT_TABLE = {
  // volume (base L)
  'l':{family:'volume',factor:1}, 'liter':{family:'volume',factor:1}, 'liters':{family:'volume',factor:1}, 'litre':{family:'volume',factor:1}, 'litres':{family:'volume',factor:1},
  'ml':{family:'volume',factor:1e-3}, 'milliliter':{family:'volume',factor:1e-3}, 'milliliters':{family:'volume',factor:1e-3}, 'millilitre':{family:'volume',factor:1e-3}, 'millilitres':{family:'volume',factor:1e-3},
  'ul':{family:'volume',factor:1e-6}, 'μl':{family:'volume',factor:1e-6}, 'µl':{family:'volume',factor:1e-6}, 'microliter':{family:'volume',factor:1e-6}, 'microliters':{family:'volume',factor:1e-6},
  'nl':{family:'volume',factor:1e-9}, 'nanoliter':{family:'volume',factor:1e-9}, 'nanoliters':{family:'volume',factor:1e-9},
  'pl':{family:'volume',factor:1e-12},

  // mass (base g)
  'kg':{family:'mass',factor:1e3},
  'g':{family:'mass',factor:1}, 'gram':{family:'mass',factor:1}, 'grams':{family:'mass',factor:1},
  'mg':{family:'mass',factor:1e-3}, 'milligram':{family:'mass',factor:1e-3}, 'milligrams':{family:'mass',factor:1e-3},
  'ug':{family:'mass',factor:1e-6}, 'μg':{family:'mass',factor:1e-6}, 'µg':{family:'mass',factor:1e-6}, 'microgram':{family:'mass',factor:1e-6}, 'micrograms':{family:'mass',factor:1e-6},
  'ng':{family:'mass',factor:1e-9}, 'nanogram':{family:'mass',factor:1e-9},
  'pg':{family:'mass',factor:1e-12},

  // amount (base mol)
  'mol':{family:'mole',factor:1}, 'moles':{family:'mole',factor:1},
  'mmol':{family:'mole',factor:1e-3},
  'umol':{family:'mole',factor:1e-6}, 'μmol':{family:'mole',factor:1e-6}, 'µmol':{family:'mole',factor:1e-6},
  'nmol':{family:'mole',factor:1e-9},
  'pmol':{family:'mole',factor:1e-12},
  'fmol':{family:'mole',factor:1e-15},

  // molar concentration — NOT additive (kept in family for detection only)
  'm':{family:'conc_molar',factor:1}, 'mm':{family:'conc_molar',factor:1e-3},
  'um':{family:'conc_molar',factor:1e-6}, 'μm':{family:'conc_molar',factor:1e-6}, 'µm':{family:'conc_molar',factor:1e-6},
  'nm':{family:'conc_molar',factor:1e-9}, 'pm':{family:'conc_molar',factor:1e-12},

  // ratios / percent — NOT additive
  'x':{family:'ratio',factor:1}, '×':{family:'ratio',factor:1},
  '%':{family:'percent',factor:1}
};

// Families where a sum is scientifically meaningful.
var _ADDITIVE_FAMILIES = { volume:1, mass:1, mole:1, unitless:1 };

function _lookupUnit(str) {
  if (!str) return null;
  return _UNIT_TABLE[_normalizeUnit(str)] || null;
}

// Normalize a unit string so "UL", "uL", "Ul", "μL", "µL" all map together.
// Merges lowercase-ing, Unicode micro sign U+00B5, Greek mu U+03BC, and
// ASCII 'u' when used as a micro prefix. Only used for canonical grouping —
// display strings keep the user's original casing.
function _normalizeUnit(str) {
  return String(str || '').toLowerCase().replace(/\u00b5|\u03bc/g, 'u');
}

// Parse a cell value into { number, unit, family, factor, isFillTo }.
// Returns null for empty. `number: null` marks a non-numeric cell (e.g. a
// component name) — those get filtered out of totals.
function _parseValueUnit(raw) {
  if (raw == null) return null;
  var s = String(raw).trim();
  if (!s) return null;

  var fill = _matchFillToVolume(s);
  if (fill) {
    var fUnit = _lookupUnit(fill.tail || '');
    return {
      number: fill.num, unit: fill.tail || '',
      family: fUnit ? fUnit.family : 'unitless',
      factor: fUnit ? fUnit.factor : 1,
      isFillTo: true
    };
  }

  var m = s.match(/^([+-]?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)\s*(.*)$/);
  if (!m) return { number: null, unit: '', family: 'unknown' };
  var num = parseFloat(m[1]);
  var unitStr = (m[2] || '').trim();
  if (!unitStr) return { number: num, unit: '', family: 'unitless', factor: 1 };
  // Compound units like "mg/mL" — mass-per-volume concentration, non-additive
  if (/^[a-zμµ]+\/[a-zμµ]+$/i.test(unitStr)) {
    return { number: num, unit: unitStr, family: 'conc_massvol', factor: 1 };
  }
  var info = _lookupUnit(unitStr);
  if (info) return { number: num, unit: unitStr, family: info.family, factor: info.factor };
  return { number: num, unit: unitStr, family: 'unknown', factor: 1 };
}

// Compute a single column's total. Returns null if no total should be shown
// (all cells empty/non-numeric, or column is a non-additive concentration/
// ratio/percent). Returns { text, warn, tip } otherwise; warn=true triggers
// the ⚠ icon.
function _computeColTotal(parsedCells, scaleFactor) {
  var sf = scaleFactor || 1;
  var cells = parsedCells.filter(function(p) { return p && p.number !== null; });
  if (!cells.length) return null;

  // Fill-to shortcut: any fill-to row IS the total for this column.
  var fill = cells.filter(function(p) { return p.isFillTo; })[0];
  if (fill) {
    var val = _fmtTotalNum(fill.number * sf);
    return { text: val + (fill.unit ? ' ' + fill.unit : ''), warn: false, isFillTo: true };
  }

  var families = {};
  cells.forEach(function(p) { families[p.family] = (families[p.family] || 0) + 1; });
  var famList = Object.keys(families);

  // All same family and non-additive → no total (concentrations don't sum).
  if (famList.length === 1 && !_ADDITIVE_FAMILIES[famList[0]]) return null;

  // Mixed families → warn, no numeric total. Includes cases like "one row
  // has a unit, another is bare number" (unitless + volume) — user's fix
  // is to add a unit or convert.
  if (famList.length > 1) {
    return {
      text: '—', warn: true,
      tip: 'Column has mixed unit types (' + famList.join(', ') + ') — cannot sum'
    };
  }

  // Single additive family. Sum in the largest unit encountered.
  var totalInBase = 0, largestFactor = 0, largestUnit = '';
  cells.forEach(function(p) {
    var f = p.factor || 1;
    totalInBase += p.number * f;
    if (f > largestFactor) { largestFactor = f; largestUnit = p.unit; }
  });
  var displayTotal = (totalInBase / (largestFactor || 1)) * sf;
  var text = _fmtTotalNum(displayTotal) + (largestUnit ? ' ' + largestUnit : '');

  // Warn if units were mixed within the family (uL + mL) — sum is correct
  // but user should sanity-check. Compare by canonical form so "UL" vs
  // "uL" doesn't count as mixed.
  var canonUnits = {};
  cells.forEach(function(p) { canonUnits[_normalizeUnit(p.unit) || '(none)'] = 1; });
  var mixed = Object.keys(canonUnits).length > 1;
  return {
    text: text, warn: mixed,
    tip: mixed ? 'Converted mixed units (' + Object.keys(canonUnits).join(', ') + ') to ' + (largestUnit || 'dimensionless') : ''
  };
}

function _fmtTotalNum(n) {
  if (!isFinite(n)) return '?';
  // Trim trailing zeros; keep up to 4 significant fractional digits.
  return parseFloat(n.toFixed(4)).toString();
}

function _renderSingleTable(recipe, scaling, factor, tableIndex) {
  var volCol = _volColIndex(recipe.columns);
  if (!recipe.rows.length) return '<div style="color:#8a7f72;font-size:13px;font-style:italic">No components defined.</div>';
  // Lazy-read added flags off the run's recipe (piggybacked storage). Missing
  // entries default to false so pre-existing runs render unchecked without a
  // migration step.
  var rs = _scratchProtoRun;
  var addedTables = (rs && rs.recipe && rs.recipe._addedTables) || {};
  var addedRow = addedTables[String(tableIndex || 0)] || [];
  var html = '<div class="sp-recipe-wrap"><table class="sp-recipe-table"><thead><tr>';
  // Checkbox column header — no label; the column speaks for itself with an
  // icon at column-header height would be visually noisy against real headers.
  html += '<th class="sp-recipe-check-cell" title="Mark row as added">&#10003;</th>';
  recipe.columns.forEach(function(c) { html += '<th>' + esc(c) + '</th>'; });
  html += '</tr></thead><tbody>';
  recipe.rows.forEach(function(row, ri) {
    var isAdded = !!addedRow[ri];
    html += '<tr' + (isAdded ? ' class="added"' : '') + '>';
    // Checkbox cell — always present, always clickable, even for read-only
    // (multi-table protocol) rows since the whole point is to track additions
    // to buffer recipes that come from the protocol definition.
    html += '<td class="sp-recipe-check-cell">' +
      '<input type="checkbox"' + (isAdded ? ' checked' : '') +
      ' onchange="spToggleRecipeRow(' + (tableIndex || 0) + ',' + ri + ',this.checked)"' +
      ' title="Mark this component as added"/></td>';
    recipe.columns.forEach(function(_, ci) {
      var rawVal = row[ci] || '', isVol = (ci === volCol), displayVal = rawVal;
      if (isVol && scaling && factor && rawVal) {
        // Fill-to-volume ("up to 25 uL"): scale the embedded number, keep the
        // "up to" prefix and unit tail so the semantics survive scaling.
        var fill = _matchFillToVolume(rawVal);
        if (fill) {
          var scaledN = (fill.num * factor).toFixed(2).replace(/\.00$/, '');
          displayVal = fill.prefix + ' ' + scaledN + (fill.tail ? ' ' + fill.tail : '');
        } else {
          var num = parseFloat(rawVal);
          if (!isNaN(num)) displayVal = (num * factor).toFixed(2).replace(/\.00$/, '');
        }
      }
      var cc = isVol ? ' class="vol-cell"' : '';
      if (isVol && scaling) {
        html += '<td' + cc + '><input type="text" value="' + esc(displayVal) + '" readonly/></td>';
      } else {
        html += '<td' + cc + '><input type="text" value="' + esc(displayVal) + '" oninput="spRecipeCell(' + ri + ',' + ci + ',this.value)"/></td>';
      }
    });
    html += '</tr>';
  });
  html += '</tbody>';

  // Totals row. Each column gets computed independently. Scaling only affects
  // the volume column (matching existing per-cell scaling logic above).
  html += '<tfoot><tr>';
  html += '<td class="sp-recipe-total-cell sp-recipe-total-label" title="Column totals — unit-aware">&Sigma;</td>';
  recipe.columns.forEach(function(_, ci) {
    var parsedCol = recipe.rows.map(function(row) { return _parseValueUnit(row[ci] || ''); });
    var sf = (ci === volCol && scaling && factor) ? factor : 1;
    var t = _computeColTotal(parsedCol, sf);
    var cellHtml = '';
    var extraStyle = '';
    if (t) {
      var text = esc(t.text);
      if (t.isFillTo) {
        cellHtml = '<span title="Fill-to-volume: the &quot;up to X&quot; value is the total" style="color:#5b7a5e;font-weight:600">' + text + '</span>';
      } else if (t.warn) {
        cellHtml = '<span title="' + esc(t.tip) + '" style="border-bottom:1.5px dotted #c0392b;cursor:help">' + text + ' &#9888;</span>';
      } else {
        cellHtml = text;
      }
    }
    html += '<td class="sp-recipe-total-cell"' + extraStyle + '>' + cellHtml + '</td>';
  });
  html += '</tr></tfoot>';

  return html + '</table></div>';
}

function _renderRunRecipe() {
  var rs = _scratchProtoRun; if (!rs) return '';
  var scaling = rs.scaling, factor = rs.scaleFactor || 1;
  var tables = _parseAllRecipesRun(rs.protocol.recipe);
  var html = '<div class="sp-recipe-section"><div class="sp-recipe-head"><span class="sp-recipe-label">Reaction Recipe</span>';
  html += '<div class="sp-scale-row"><input type="checkbox" id="sp-scale-toggle"' + (scaling ? ' checked' : '') +
    ' onchange="spToggleScale(this.checked)"/> <label for="sp-scale-toggle" style="cursor:pointer">Scale</label>';
  if (scaling) html += '&nbsp;&times;&nbsp;<input type="number" id="sp-scale-factor" value="' + factor + '" min="0.01" step="0.1" style="width:65px" oninput="spUpdateScale(this.value)"/>';
  html += '</div></div>';
  if (tables && tables.length > 1) {
    tables.forEach(function(t, ti) {
      html += '<div style="margin-bottom:12px">';
      if (t.name) html += '<div style="font-size:11px;font-weight:600;color:#8a7f72;text-transform:uppercase;letter-spacing:.08em;margin-bottom:4px">' + esc(t.name) + '</div>';
      html += _renderSingleTable(ti === 0 ? rs.recipe : t, scaling, factor, ti);
      html += '</div>';
    });
    html += '<div class="sp-recipe-add"><button class="btn" onclick="spAddRecipeRow()">+ Row (table 1)</button><button class="btn" onclick="spAddRecipeCol()">+ Column</button></div>';
  } else {
    html += _renderSingleTable(rs.recipe, scaling, factor, 0);
    html += '<div class="sp-recipe-add"><button class="btn" onclick="spAddRecipeRow()">+ Row</button><button class="btn" onclick="spAddRecipeCol()">+ Column</button></div>';
  }
  return html + '</div>';
}

function spToggleScale(c) { if (!_scratchProtoRun) return; _scratchProtoRun.scaling = c; if (c && !_scratchProtoRun.scaleFactor) _scratchProtoRun.scaleFactor = 1; _saveRun(_scratchProtoRun); document.getElementById('sp-recipe-wrap').innerHTML = _renderRunRecipe(); }
function spUpdateScale(v) { if (!_scratchProtoRun) return; var n = parseFloat(v); _scratchProtoRun.scaleFactor = isNaN(n) ? 1 : n; _saveRun(_scratchProtoRun); document.getElementById('sp-recipe-wrap').innerHTML = _renderRunRecipe(); }
function spRecipeCell(ri, ci, value) { if (_scratchProtoRun && _scratchProtoRun.recipe.rows[ri]) { _scratchProtoRun.recipe.rows[ri][ci] = value; _saveRun(_scratchProtoRun); } }
function spAddRecipeRow() {
  if (!_scratchProtoRun) return;
  var r = _scratchProtoRun.recipe;
  r.rows.push(r.columns.map(function() { return ''; }));
  // Keep the parallel added-flags array in sync for table 0 so the new row
  // starts unchecked (rather than reading past the end of the array).
  if (r._addedTables && r._addedTables['0']) r._addedTables['0'].push(false);
  _saveRun(_scratchProtoRun);
  document.getElementById('sp-recipe-wrap').innerHTML = _renderRunRecipe();
}
function spAddRecipeCol() { var name = prompt('Column name:'); if (!name || !_scratchProtoRun) return; var r = _scratchProtoRun.recipe; r.columns.push(name); r.rows.forEach(function(row) { row.push(''); }); _saveRun(_scratchProtoRun); document.getElementById('sp-recipe-wrap').innerHTML = _renderRunRecipe(); }

// Toggle a single row's "added" state. Called from the checkbox onchange in
// _renderSingleTable. State lives on rs.recipe._addedTables so it piggybacks
// on the existing recipe_json serialisation — no schema migration.
//
// We deliberately mutate only the tr's class rather than re-rendering the
// whole recipe section. Re-rendering would reset every open text-input's
// caret position and IME state — bad UX when the user is mid-edit.
function spToggleRecipeRow(tableIndex, rowIndex, checked) {
  var rs = _scratchProtoRun; if (!rs || !rs.recipe) return;
  if (!rs.recipe._addedTables) rs.recipe._addedTables = {};
  var key = String(tableIndex);
  if (!rs.recipe._addedTables[key]) rs.recipe._addedTables[key] = [];
  rs.recipe._addedTables[key][rowIndex] = !!checked;
  _saveRun(rs);
  // Find the specific tr the click came from and toggle its class in-place.
  // Query scoped to #sp-recipe-wrap so we don't accidentally hit an unrelated
  // table elsewhere on the page.
  var wrap = document.getElementById('sp-recipe-wrap');
  if (!wrap) return;
  var tables = wrap.querySelectorAll('table.sp-recipe-table');
  var tbl = tables[tableIndex]; if (!tbl) return;
  var tr = tbl.querySelectorAll('tbody tr')[rowIndex]; if (!tr) return;
  tr.classList.toggle('added', !!checked);
}

// ── main render ───────────────────────────────────────────────────────────────
async function renderScratch(el) {
  if (_scratchProtoRun) { _renderProtoRunInScratch(el); return; }
  var data = await api('GET', '/api/scratch');
  var entries = data.entries || [];
  var html = '<div class="scratch-area">' +
    '<div class="section-label">Quick note</div>' +
    '<div class="scratch-quick"><input type="text" id="sq-input" placeholder="Type and hit Enter - gets filed overnight" spellcheck="false"/><button onclick="addScratchQuick()">Dump it</button></div>' +
    '<div class="section-label" style="margin-top:14px">Brain dump</div>' +
    '<textarea class="scratch-big" id="sb-input" placeholder="Dump everything here — rough notes, observations, half-formed ideas."></textarea>' +
    '<div style="display:flex;justify-content:flex-end"><button class="btn primary" onclick="addScratchBig()">Save dump</button></div>' +
    '<div class="section-label" style="margin-top:14px">Run a protocol</div>' +
    '<div id="sp-proto-picker-wrap"><button class="btn" style="color:#5b7a5e" onclick="spShowPicker()">&#9654; Pick &amp; run a protocol</button></div>' +
    '<div class="section-label" style="margin-top:14px">Drop a figure</div>' +
    '<div class="drop-zone" id="drop-zone" onclick="triggerFileInput()" ondrop="handleDrop(event)">' +
      '<input type="file" id="file-input" accept="image/*,.pdf" onchange="handleFileSelect(event)"/>' +
      '&#128247; Drop a gel, western blot, SEC trace, or any figure here' +
    '</div>';
  if (entries.length) {
    html += '<div class="section-label" style="margin-top:14px">Pending (' + entries.length + ')</div><div class="scratch-list">' +
      entries.map(function(e) {
        return '<div class="scratch-item ' + (e.has_image ? 'has-image' : '') + '">' +
          (e.has_image ? '<img class="scratch-thumb" src="/api/scratch/' + e.id + '/image-raw" onerror="this.style.display=\'none\'" onclick="viewScratchImage(' + e.id + ')"/>' : '') +
          '<div class="scratch-item-content">' + esc((e.content || e.filename || 'image').slice(0, 200)) + '</div>' +
          '<div style="display:flex;flex-direction:column;align-items:flex-end;gap:4px"><div class="scratch-item-time">' + relTime(e.created) + '</div>' +
          '<button class="btn" style="color:var(--red);padding:2px 8px" onclick="deleteScratch(' + e.id + ')">&#215;</button></div></div>';
      }).join('') + '</div>';
  } else {
    html += '<div style="margin-top:8px;color:var(--muted);font-size:13px;font-style:italic">&#10003; All clear.</div>';
  }
  html += '</div>';
  el.innerHTML = html;
  setTimeout(function() {
    initDropZone();
    var sq = document.getElementById('sq-input');
    if (sq) sq.addEventListener('keydown', function(e) { if (e.key === 'Enter') addScratchQuick(); });
  }, 50);
}

// ── picker ────────────────────────────────────────────────────────────────────
async function spShowPicker() {
  var wrap = document.getElementById('sp-proto-picker-wrap'); if (!wrap) return;
  wrap.innerHTML = '<div style="color:var(--muted);font-size:13px">Loading...</div>';
  var data = await api('GET', '/api/protocols');
  S.protocols = data.protocols || [];
  if (!S.protocols.length) { wrap.innerHTML = '<div style="color:var(--muted);font-size:13px;font-style:italic">No protocols saved yet.</div>'; return; }
  var opts = S.protocols.map(function(p) { return '<option value="' + p.id + '">' + esc(p.title) + '</option>'; }).join('');
  wrap.innerHTML = '<div class="sp-picker">' +
    '<div class="sp-picker-row"><input type="text" id="sp-pk-q" placeholder="Search protocols..." spellcheck="false" oninput="spPickerFilter()"/><button class="btn" onclick="spHidePicker()">Cancel</button></div>' +
    '<select id="sp-pk-sel" size="5">' + opts + '</select>' +
    '<div style="margin-top:8px;text-align:right"><button class="btn primary" onclick="spLaunchRun()">&#9654; Start run</button></div>' +
    '</div>';
  document.getElementById('sp-pk-q')?.focus();
}

function spHidePicker() {
  var wrap = document.getElementById('sp-proto-picker-wrap');
  if (wrap) wrap.innerHTML = '<button class="btn" style="color:#5b7a5e" onclick="spShowPicker()">&#9654; Pick &amp; run a protocol</button>';
}

function spPickerFilter() {
  var q = (document.getElementById('sp-pk-q')?.value || '').toLowerCase();
  document.querySelectorAll('#sp-pk-sel option').forEach(function(o) { o.style.display = (!q || o.textContent.toLowerCase().includes(q)) ? '' : 'none'; });
}

function spLaunchRun() {
  var sel = document.getElementById('sp-pk-sel');
  if (!sel || !sel.value) { toast('Select a protocol first', true); return; }
  var p = (S.protocols || []).find(function(x) { return x.id === parseInt(sel.value); });
  if (p) spLaunchRunDirect(p, null, null);
}

// ── shared launch ─────────────────────────────────────────────────────────────
function spLaunchRunDirect(p, group, subgroup) {
  var steps = [];
  try { var parsed = JSON.parse(p.steps || '[]'); if (Array.isArray(parsed) && parsed.length && typeof parsed[0].text !== 'undefined') steps = parsed; } catch(e) {}
  if (!steps.length) { toast('No structured steps yet', true); return; }

  _scratchProtoRun = {
    runId:       p.id + '_' + Date.now(),
    protocol:    p,
    steps:       steps.map(function(s, i) { return { id: i, text: s.text, done: false, deviation: '' }; }),
    recipe:      JSON.parse(JSON.stringify(_parseRecipeRun(p.recipe))),
    scaling:     false,
    scaleFactor: 1,
    group_name:  group || 'Protocols',
    subgroup:    subgroup || '',
    startedAt:   new Date().toISOString(),
    // Seed metadata with defaults from the protocol's schema so scalar
    // fields with a default show pre-filled in the side panel. Table
    // fields start empty (the "Add row" button is how they grow).
    metadata:    _spSeedMetadataFromSchema(p.metadata_schema)
  };

  // create in DB immediately (non-blocking)
  api('POST', '/api/active-runs', {
    run_id:        _scratchProtoRun.runId,
    protocol_id:   p.id,
    protocol_json: JSON.stringify(p),
    steps_json:    JSON.stringify(_scratchProtoRun.steps),
    recipe_json:   JSON.stringify(_scratchProtoRun.recipe),
    group_name:    _scratchProtoRun.group_name,
    subgroup:      _scratchProtoRun.subgroup,
    scaling:       false,
    scale_factor:  1.0,
    started_at:    _scratchProtoRun.startedAt
  }).catch(function() {});

  _saveLocalOnly(_scratchProtoRun);
  // Notification permission is requested lazily by protoTimerAdd on first use.

  if (S.view === 'scratch') {
    var el = document.getElementById('content');
    if (el) { _renderProtoRunInScratch(el); return; }
  }
  if (typeof setView === 'function') setView('scratch');
}

// resume by runId — fetches from DB so works across machines
async function spResumeRunById(runId) {
  try {
    var data = await api('GET', '/api/active-runs');
    var dbRun = (data.runs || []).find(function(r) { return r.run_id === runId; });
    if (dbRun) {
      var meta = {};
      try { meta = JSON.parse(dbRun.metadata_values || '{}') || {}; } catch(e) { meta = {}; }
      _scratchProtoRun = {
        runId:       dbRun.run_id,
        protocol:    JSON.parse(dbRun.protocol_json),
        steps:       JSON.parse(dbRun.steps_json || '[]'),
        recipe:      JSON.parse(dbRun.recipe_json || 'null') || _parseRecipeRun(null),
        scaling:     !!dbRun.scaling,
        scaleFactor: dbRun.scale_factor || 1.0,
        group_name:  dbRun.group_name || 'Protocols',
        subgroup:    dbRun.subgroup || '',
        startedAt:   dbRun.started_at,
        metadata:    meta,
        linkedGroupId: dbRun.linked_group_id || null
      };
      _saveLocalOnly(_scratchProtoRun);
      if (typeof setView === 'function') setView('scratch');
      return;
    }
  } catch(e) {}
  // fallback to localStorage
  var local = _getRunByIdLocal(runId);
  if (local) { _scratchProtoRun = local; if (typeof setView === 'function') setView('scratch'); return; }
  toast('Run not found', true);
}

/* Resume a run and immediately scroll to the finish-button context.
   Used by the "Finish" button on the workflow sidebar — keeps the user inside
   the regular save flow (so they can review recipe/steps) rather than committing
   silently from another view. */
async function spResumeAndFinish(runId) {
  await spResumeRunById(runId);
  /* Give the scratch view a moment to render, then scroll the finish button
     into view so it's obvious what to do next. */
  setTimeout(function() {
    var btn = document.querySelector('[data-sp-finish]') || document.querySelector('.sp-finish-btn');
    if (btn) {
      btn.scrollIntoView({ behavior: 'smooth', block: 'center' });
      btn.classList.add('sp-finish-highlight');
      setTimeout(function() { btn.classList.remove('sp-finish-highlight'); }, 2200);
    }
  }, 300);
}
window.spResumeAndFinish = spResumeAndFinish;

async function spDiscardRunById(runId) {
  if (!confirm('Discard this run? Progress will be lost.')) return;
  await _removeRun(runId);
  if (_scratchProtoRun && _scratchProtoRun.runId === runId) _scratchProtoRun = null;
  loadView();
}

// ── run view ──────────────────────────────────────────────────────────────────
// Pre-flight warnings banner — reads rs.protocol.warnings (JSON string
// from the protocols row, snapshotted into protocol_json when the run
// was started). Always visible while the run is open; not dismissable
// on purpose (the point is to prompt every time).
function _renderRunWarnings(rs) {
  if (!rs || !rs.protocol) return '';
  var raw = rs.protocol.warnings;
  var warnings = [];
  if (Array.isArray(raw)) {
    warnings = raw;
  } else if (typeof raw === 'string' && raw.trim()) {
    try { var p = JSON.parse(raw); if (Array.isArray(p)) warnings = p; } catch(e) {}
  }
  warnings = warnings.filter(function(w){ return typeof w === 'string' && w.trim(); });
  if (!warnings.length) return '';
  var items = warnings.map(function(w) {
    return '<li>' + esc(w) + '</li>';
  }).join('');
  return '<div class="sp-run-warnings" role="note">' +
    '<div class="sp-run-warnings-head">' +
      '<span class="sp-run-warnings-icon">&#9888;</span>' +
      '<span>Before you start</span>' +
    '</div>' +
    '<ul class="sp-run-warnings-list">' + items + '</ul>' +
    '</div>';
}

function _renderProtoRunInScratch(el) {
  var rs = _scratchProtoRun; if (!rs) return;
  var done = rs.steps.filter(function(s) { return s.done; }).length;
  var pct  = Math.round((done / rs.steps.length) * 100);
  var stepsHtml = rs.steps.map(function(step) {
    var hasDev = step.deviation.trim().length > 0;
    return '<div class="sp-step' + (step.done ? ' done' : '') + (hasDev ? ' has-dev' : '') + '" id="sps-' + step.id + '">' +
      '<label class="sp-step-check"><input type="checkbox"' + (step.done ? ' checked' : '') + ' onchange="spToggleStep(' + step.id + ',this.checked)"/>' +
      '<span class="sp-step-text">' + esc(step.text) + '</span></label>' +
      '<div style="display:flex;gap:0;align-items:center;flex-wrap:wrap">' +
        _getTimerHTML(step) +
        '<button class="sp-dev-btn" style="margin-left:8px" onclick="spToggleDev(' + step.id + ')">' + (hasDev ? '&#9998; deviation noted' : '+ deviation note') + '</button>' +
      '</div>' +
      '<div class="sp-dev-note' + (hasDev ? ' open' : '') + '" id="spd-' + step.id + '"><textarea placeholder="What did you change?" oninput="spUpdateDev(' + step.id + ',this.value)">' + esc(step.deviation) + '</textarea></div>' +
    '</div>';
  }).join('');
  var groupLabel = rs.group_name + (rs.subgroup ? ' / ' + rs.subgroup : '');
  el.innerHTML =
    _renderRunTabs() +
    '<div class="sp-run-layout" style="display:grid;grid-template-columns:1fr 340px;gap:20px;padding:0 0 24px;align-items:start">' +
      '<div class="sp-run-main">' +
        '<div class="sp-run-header">' +
          '<div>' +
            '<div class="sp-run-title">&#9654; ' + esc(rs.protocol.title) +
              (rs.linkedGroupId ? ' <span style="color:hsl(' + _spLinkedGroupHue(rs.linkedGroupId) + ',55%,42%);font-size:14px" title="Linked to other runs — steps/deviations/scaling propagate">&#128279;</span>' : '') +
            '</div>' +
            '<div class="sp-run-meta" id="sp-run-meta">' + done + ' / ' + rs.steps.length + ' steps &nbsp;&#183;&nbsp; started ' + new Date(rs.startedAt).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'}) +
              (rs.linkedGroupId ? ' &nbsp;&#183;&nbsp; <span style="color:hsl(' + _spLinkedGroupHue(rs.linkedGroupId) + ',55%,35%)">linked group</span>' : '') +
            '</div>' +
            '<span class="sp-run-group-badge">&#128193; ' + esc(groupLabel) + '</span>' +
          '</div>' +
          '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
            (rs.linkedGroupId
              ? '<button class="btn" onclick="spUnlinkRun()" title="Break the link — this run becomes independent">&#128279;&#10060; Unlink</button>'
              : '<button class="btn" onclick="spDuplicateAsLinked()" title="Create a linked copy — step ticks propagate, metadata stays separate">&#128279;+ Duplicate as linked</button>') +
            '<button class="btn" onclick="spSaveAndExit()">&#9632; Save &amp; exit</button>' +
            '<button class="btn" style="color:#c0392b" onclick="spAbandonRun()">&#215; Abandon</button>' +
          '</div>' +
        '</div>' +
        _renderRunWarnings(rs) +
        '<div class="sp-progress"><div class="sp-progress-fill" id="sp-pfill" style="width:' + pct + '%"></div></div>' +
        '<div id="sp-recipe-wrap">' + _renderRunRecipe() + '</div>' +
        '<div style="font-size:.72rem;letter-spacing:.12em;text-transform:uppercase;font-weight:600;color:#8a7f72;margin-bottom:10px">Steps</div>' +
        '<div id="sp-steps-list">' + stepsHtml + '</div>' +
        '<div id="sp-summary-wrap"></div>' +
        '<div class="sp-run-footer">' +
          '<button class="btn" onclick="spShowSummary()">View summary</button>' +
          '<button class="btn" onclick="spSaveAndExit()">&#9632; Save &amp; exit</button>' +
          '<button class="btn primary sp-finish-btn" data-sp-finish="1" onclick="spSaveToEntry()">&#10003; Save to Entry &amp; finish</button>' +
        '</div>' +
      '</div>' +
      '<aside class="sp-meta-panel" id="sp-meta-panel">' +
        _spRenderMetaPanel(rs) +
      '</aside>' +
    '</div>';
}

// ── Linked-runs handlers ──────────────────────────────────────────────────
// Steps + deviations + recipe + scaling propagate; metadata_values stays
// per-run. Backend enforces the propagation authoritatively (see the
// PUT /active-runs/{id} handler); this client-side mirror keeps the
// local run cache in sync so tab-switches don't show stale data
// between saves.

// After a save on a linked run, update the locally-cached copies of
// every sibling run to match the shared fields. Doesn't touch metadata.
function _spPropagateToLocalSiblings(sourceRun) {
  if (!sourceRun.linkedGroupId) return;
  var runs = _getAllRunsLocal();
  var changed = false;
  runs.forEach(function(r) {
    if (r.runId === sourceRun.runId) return;
    if (r.linkedGroupId !== sourceRun.linkedGroupId) return;
    r.steps       = JSON.parse(JSON.stringify(sourceRun.steps));
    r.recipe      = JSON.parse(JSON.stringify(sourceRun.recipe));
    r.scaling     = sourceRun.scaling;
    r.scaleFactor = sourceRun.scaleFactor;
    changed = true;
  });
  if (changed) {
    try { localStorage.setItem(_RUNS_KEY, JSON.stringify(runs)); } catch (e) {}
    // If one of the affected siblings happens to also be _scratchProtoRun
    // (rare — same tab, but possible if the user duplicated then switched)
    // its in-memory copy stays stale until next _saveRun. Not worth
    // syncing here; the switch path already re-hydrates.
  }
}

async function spDuplicateAsLinked() {
  var rs = _scratchProtoRun; if (!rs) { toast('No active run', true); return; }
  // Save current state first so the duplicate copies the latest ticks.
  await _saveRunToDb(rs);
  try {
    var resp = await api('POST', '/api/active-runs/' + encodeURIComponent(rs.runId) + '/duplicate-linked');
    // Refresh runs from server so both source (now with linkedGroupId)
    // and the new run appear correctly in the tab bar.
    var all = await _getAllRuns();
    var newRun = all.find(function(r) { return r.runId === resp.new_run_id; });
    var srcRun = all.find(function(r) { return r.runId === rs.runId; });
    // Update the in-memory active run so the header re-renders with the
    // new linkedGroupId (source got it too when backend created group).
    if (srcRun) _scratchProtoRun = srcRun;
    toast('Linked run created');
    // Switch to the new run so user starts filling its metadata.
    if (newRun) {
      await spSwitchRun(newRun.runId);
    } else {
      // Fallback: just re-render.
      var el = document.getElementById('scratch-view');
      if (el && typeof _renderScratchProtoRun === 'function') _renderScratchProtoRun(el);
      else if (typeof setView === 'function') setView('scratch');
    }
  } catch (e) {
    toast('Duplicate failed: ' + (e.message || e), true);
  }
}

async function spUnlinkRun() {
  var rs = _scratchProtoRun; if (!rs || !rs.linkedGroupId) return;
  if (!confirm('Unlink this run? Future changes will no longer propagate to its linked siblings.')) return;
  var prevGid = rs.linkedGroupId;
  rs.linkedGroupId = null;
  try {
    await api('PUT', '/api/active-runs/' + encodeURIComponent(rs.runId), {
      linked_group_id: ''  // empty string = unlink
    });
    // Also strip the local cache copy so tabs render with the link
    // indicator removed on next redraw.
    _saveLocalOnly(rs);
    toast('Unlinked');
    if (typeof setView === 'function') setView('scratch');
  } catch (e) {
    rs.linkedGroupId = prevGid;  // rollback
    toast('Unlink failed: ' + (e.message || e), true);
  }
}

// ── Metadata side panel (protocol-run details) ───────────────────────────
// Renders the protocol's metadata_schema as form inputs, bound to
// _scratchProtoRun.metadata. On any change: _saveRun() writes the whole
// run object to /active-runs/{id}, which now accepts metadata_values.
// If the protocol has no schema, panel shows a "no fields defined" hint
// with a link to the protocol edit view.
function _spRenderMetaPanel(rs) {
  var schema = _spParseSchema(rs.protocol && rs.protocol.metadata_schema);
  var h = '<div class="sp-meta-h">Run details</div>';
  if (!schema || !schema.fields || !schema.fields.length) {
    h += '<div class="sp-meta-empty">' +
      'This protocol has no metadata fields defined.' +
      '<br><br>' +
      '<a href="#" onclick="event.preventDefault();spEditProtocol(' + (rs.protocol.id || 0) + ')" style="color:#5b7a5e;text-decoration:underline">Edit protocol</a> to add a schema, or pick a preset (Colony PCR, Gel, etc).' +
    '</div>';
    return h;
  }
  if (!rs.metadata) rs.metadata = {};
  schema.fields.forEach(function(f) {
    h += _spRenderMetaField(f, rs.metadata);
  });
  return h;
}

// Parse metadata_schema — protocols API returns it as a JSON string,
// but tolerate a pre-parsed object too (in case something upstream
// deserialised for us). Returns null on any failure.
function _spParseSchema(raw) {
  if (!raw) return null;
  if (typeof raw === 'object') return raw;
  try { return JSON.parse(raw); } catch (e) { return null; }
}

// Seed a run.metadata object from a schema's defaults. Scalars with a
// `default` get pre-filled; table fields start as empty arrays. Fields
// without a default and non-table fields are omitted (frontend renders
// them as empty inputs).
function _spSeedMetadataFromSchema(rawSchema) {
  var schema = _spParseSchema(rawSchema);
  var out = {};
  if (!schema || !schema.fields) return out;
  schema.fields.forEach(function(f) {
    if (f.type === 'table') out[f.id] = [];
    else if (f.default !== undefined) out[f.id] = f.default;
  });
  return out;
}

// Render a run's filled-in metadata as HTML for the workflow log. Called
// during Save-to-Entry so the workflow doc records what the run actually
// used (primers/temps/samples). Skipped silently if schema or metadata
// are empty — no visual clutter when there's nothing to say.

/* Extract the wells-like table from a run's metadata for the data-wells
   attribute stashed on the ported workflow block. Returns
   { label, columns: [...], rows: [{...}] } or null if there's no wells
   field or it hasn't been filled in. Prefers a field with id='wells'
   (matches dna_gel / sds_page presets), falls back to the first
   type=table field with rows. Kept minimal — just what gel-annotation
   needs to reconstruct lane data. */
function _spExtractWellsForPort(rs) {
  var schema = _spParseSchema(rs.protocol && rs.protocol.metadata_schema);
  if (!schema || !Array.isArray(schema.fields)) return null;
  var meta = rs.metadata || {};
  var field = null;
  for (var i = 0; i < schema.fields.length; i++) {
    if (schema.fields[i].id === 'wells' && schema.fields[i].type === 'table' &&
        Array.isArray(meta[schema.fields[i].id]) && meta[schema.fields[i].id].length) {
      field = schema.fields[i]; break;
    }
  }
  if (!field) {
    for (var j = 0; j < schema.fields.length; j++) {
      if (schema.fields[j].type === 'table' &&
          Array.isArray(meta[schema.fields[j].id]) && meta[schema.fields[j].id].length) {
        field = schema.fields[j]; break;
      }
    }
  }
  if (!field) return null;
  return {
    label: field.label || field.id,
    columns: field.columns || [],
    rows: meta[field.id],
  };
}


/* Render the run's TICKED recipe rows (the ones the user marked as
   "added" via the checkbox column in the run form) as a small table
   for the ported workflow block. Only ticked rows are included —
   unticked rows aren't part of the "what was actually done" record.

   Applies the current scaling factor to the volume column so numbers
   in the workflow match what was pipetted. Returns '' if the recipe
   has no rows or none were ticked. */
function _spRenderCheckedRecipeForWorkflow(rs) {
  if (!rs || !rs.recipe || !Array.isArray(rs.recipe.rows) || !rs.recipe.rows.length) return '';
  var addedTables = (rs.recipe._addedTables) || {};
  /* Currently the run form renders a single recipe table (tableIndex=0).
     Iterate all _addedTables keys to be forward-compatible with any
     multi-table recipes that might land later. */
  var keys = Object.keys(addedTables);
  if (!keys.length) return '';
  var cols = rs.recipe.columns || [];
  if (!cols.length) return '';
  var volCol = _volColIndex(cols);
  var scaling = !!rs.scaling;
  var factor = rs.scaleFactor || 1;

  var html = '';
  keys.forEach(function(key) {
    var addedRow = addedTables[key] || [];
    /* Collect ticked rows for THIS table index. For key='0' use
       rs.recipe.rows; other keys have no in-run data source today, so
       they're skipped. */
    if (key !== '0') return;
    var checkedRows = [];
    for (var i = 0; i < rs.recipe.rows.length; i++) {
      if (addedRow[i]) checkedRows.push(rs.recipe.rows[i]);
    }
    if (!checkedRows.length) return;
    html += '<div style="margin-top:6px"><strong>Reagents added</strong>';
    html += '<table><thead><tr>';
    cols.forEach(function(c) { html += '<th>' + _gelEsc(c) + '</th>'; });
    html += '</tr></thead><tbody>';
    checkedRows.forEach(function(row) {
      html += '<tr>';
      cols.forEach(function(_, ci) {
        var val = row[ci] || '';
        /* Apply scaling to the volume column, matching how the run form
           displays scaled values. Non-numeric cells and fill-to-volume
           strings are left as-is (rare edge case; the notebook entry
           path in this same function has richer handling if needed). */
        if (ci === volCol && scaling && factor && val) {
          var n = parseFloat(val);
          if (!isNaN(n)) val = (n * factor).toFixed(2).replace(/\.00$/, '') + ' (scaled)';
        }
        html += '<td>' + _gelEsc(String(val)) + '</td>';
      });
      html += '</tr>';
    });
    html += '</tbody></table></div>';
  });
  return html;
}


function _spRenderMetaForWorkflow(rs) {
  var schema = _spParseSchema(rs.protocol && rs.protocol.metadata_schema);
  var meta = rs.metadata || {};
  if (!schema || !schema.fields || !schema.fields.length) return '';
  // Split into scalars (rendered as inline definition list) and tables
  // (rendered as HTML tables). Skip fields the user didn't fill.
  var scalarRows = [];
  var tableBlocks = [];
  schema.fields.forEach(function(f) {
    var v = meta[f.id];
    if (v == null || v === '') return;  // unfilled — omit
    if (f.type === 'table') {
      if (!Array.isArray(v) || v.length === 0) return;
      var cols = f.columns || [];
      var thead = '<tr>' + cols.map(function(c) {
        return '<th style="text-align:left;font-size:11px;color:#6a5f52;font-weight:600;padding:3px 8px;border-bottom:1px solid #d5cec0">' + _gelEsc(c.label || c.id) + '</th>';
      }).join('') + '</tr>';
      var tbody = v.map(function(row) {
        return '<tr>' + cols.map(function(c) {
          return '<td style="padding:3px 8px;font-size:12px">' + _gelEsc(row[c.id] == null ? '' : String(row[c.id])) + '</td>';
        }).join('') + '</tr>';
      }).join('');
      tableBlocks.push(
        '<div style="margin-top:6px"><strong style="font-size:12px;color:#6a5f52">' + _gelEsc(f.label || f.id) + '</strong>' +
        '<table style="border-collapse:collapse;margin-top:2px"><thead>' + thead + '</thead><tbody>' + tbody + '</tbody></table></div>'
      );
    } else {
      scalarRows.push(
        '<span style="margin-right:14px"><strong style="color:#6a5f52">' + _gelEsc(f.label || f.id) + ':</strong> ' + _gelEsc(String(v)) + '</span>'
      );
    }
  });
  if (!scalarRows.length && !tableBlocks.length) return '';
  var out = '<div class="wf-block wf-proto-meta" style="margin:6px 0 8px;padding:8px 12px;background:#faf8f4;border-left:3px solid #5b7aa0;border-radius:0 4px 4px 0;font-family:inherit">';
  if (scalarRows.length) out += '<div style="font-size:12px;line-height:1.7">' + scalarRows.join('') + '</div>';
  tableBlocks.forEach(function(t) { out += t; });
  out += '</div>';
  return out;
}

function _spRenderMetaField(f, values) {
  var cur = values[f.id];
  if (cur === undefined && f.default !== undefined) {
    cur = f.default;
    values[f.id] = cur;
  }
  if (f.type === 'table') {
    return _spRenderMetaTable(f, values);
  }
  var inputType = (f.type === 'number') ? 'number' : 'text';
  var val = cur == null ? '' : String(cur);
  return '<div class="sp-meta-field">' +
    '<label>' + esc(f.label || f.id) + '</label>' +
    '<input type="' + inputType + '" value="' + esc(val) +
      '" oninput="_spMetaSet(\'' + esc(f.id) + '\', this.value, \'' + inputType + '\')"/>' +
  '</div>';
}

function _spRenderMetaTable(f, values) {
  if (!Array.isArray(values[f.id])) values[f.id] = [];
  var rows = values[f.id];
  var cols = f.columns || [];
  /* Two small action buttons in the label row:
     — Paste: opens a modal, parses TSV/CSV/markdown, strict-validates
       against the schema, replaces the current rows on Import.
     — Copy prompt: puts a prefilled LLM prompt on the clipboard
       (column schema + current rows or empty placeholders) so you can
       paste it straight into Claude/ChatGPT and get back a TSV to
       feed back through the Paste flow. */
  var h = '<div class="sp-meta-field sp-meta-table">' +
    '<label style="display:flex;align-items:baseline;gap:10px">' +
      '<span>' + esc(f.label || f.id) + ' <span style="color:#8a7f72;font-weight:normal">(' + rows.length + ' row' + (rows.length === 1 ? '' : 's') + ')</span></span>' +
      '<span style="flex:1"></span>' +
      '<button class="sp-meta-tblbtn" onclick="_spMetaTablePastePrompt(\'' + esc(f.id) + '\')" title="Paste TSV, CSV, or markdown-table rows here (columns must match the schema)">\uD83D\uDCCB Paste</button>' +
      '<button class="sp-meta-tblbtn" onclick="_spMetaTableCopyPrompt(\'' + esc(f.id) + '\')" title="Copy an LLM prompt to your clipboard — paste it into Claude/ChatGPT and it will respond with a TSV you can paste back">\uD83D\uDCE4 Copy prompt</button>' +
    '</label>' +
    '<table><thead><tr>';
  cols.forEach(function(c) {
    h += '<th>' + esc(c.label || c.id) + '</th>';
  });
  h += '<th style="width:20px"></th></tr></thead><tbody>';
  rows.forEach(function(row, ri) {
    h += '<tr>';
    cols.forEach(function(c) {
      var v = row[c.id] == null ? '' : String(row[c.id]);
      var t = (c.type === 'number') ? 'number' : 'text';
      h += '<td><input type="' + t + '" value="' + esc(v) +
           '" oninput="_spMetaSetTableCell(\'' + esc(f.id) + '\',' + ri + ',\'' + esc(c.id) + '\', this.value, \'' + t + '\')"/></td>';
    });
    h += '<td><button class="sp-meta-x" onclick="_spMetaTableRemoveRow(\'' + esc(f.id) + '\',' + ri + ')" title="Remove row">&times;</button></td>';
    h += '</tr>';
  });
  h += '</tbody></table>' +
    '<button class="sp-meta-addrow" onclick="_spMetaTableAddRow(\'' + esc(f.id) + '\')">+ Add row</button>' +
  '</div>';
  return h;
}


/* ═════════════════════════════════════════════════════════════════════
   Paste + Copy for meta-table fields
   ═════════════════════════════════════════════════════════════════════
   Both operate on the CURRENT active protocol run's metadata. Paste
   validates strictly against the schema's columns — anything that
   doesn't map cleanly is refused with a plain-English message so the
   user can reformat their input.
   ══════════════════════════════════════════════════════════════════ */

/* Parse a text blob into cell rows. Auto-detects TSV, markdown pipe
   tables, CSV, and whitespace-separated fallback. Auto-drops a header
   row when the first line's cells match schema column ids or labels.
   Strips ```-fenced code blocks (LLM output is usually fenced). Returns
   { rows: [{colId: value, …}, …], format: 'tsv|md|csv|ws' } on success
   or { error: 'string reason' } on failure. */
function _spParseTablePaste(text, cols) {
  if (!text || !text.trim()) return { error: 'Nothing pasted' };
  // Strip leading/trailing code fences (```tsv, ```csv, ```, etc.)
  text = text.replace(/^\s*```(?:\w+)?\s*\n/, '').replace(/\n\s*```\s*$/, '').trim();
  var raw = text.split(/\r?\n/).map(function(l) { return l.trim(); }).filter(function(l) { return l.length > 0; });
  if (!raw.length) return { error: 'Nothing to import' };

  // Detect format — check in priority order. Markdown pipe wins if any
  // line contains |, since spreadsheet TSV/CSV rarely contains | in the
  // wild. Then tab-separated. Then comma-separated. Whitespace fallback.
  var isMd  = raw.some(function(l) { return /\|/.test(l); });
  var isTsv = !isMd && raw.some(function(l) { return /\t/.test(l); });
  var isCsv = !isMd && !isTsv && raw.some(function(l) { return /,/.test(l); });
  var format = isMd ? 'md' : (isTsv ? 'tsv' : (isCsv ? 'csv' : 'ws'));

  var rows;
  if (format === 'md') {
    // Strip surrounding | on each line, drop separator rows (|---|---|)
    rows = raw
      .map(function(l) { return l.replace(/^\|/, '').replace(/\|$/, ''); })
      .filter(function(l) { return !/^\s*:?-{2,}:?(\s*\|\s*:?-{2,}:?)*\s*$/.test(l); })
      .map(function(l) { return l.split('|').map(function(c) { return c.trim(); }); });
  } else if (format === 'tsv') {
    rows = raw.map(function(l) { return l.split('\t').map(function(c) { return c.trim(); }); });
  } else if (format === 'csv') {
    /* Simple CSV split — no quoted-comma handling. Sufficient for lab
       inputs where users tend to have clean cells. Real CSVs with
       embedded commas should be pasted as TSV instead. */
    rows = raw.map(function(l) { return l.split(',').map(function(c) { return c.trim(); }); });
  } else {
    /* Fallback: split on runs of 2+ spaces or tabs. Fragile — the copy-
       prompt output uses TSV so users using our own round-trip won't
       hit this path. */
    rows = raw.map(function(l) { return l.split(/\t+|\s{2,}/).map(function(c) { return c.trim(); }); });
  }

  // Auto-skip a header row if the first line looks like column IDs/labels
  if (rows.length > 1) {
    var first = rows[0].map(function(c) { return String(c).toLowerCase(); });
    var idSet = {}, labelSet = {};
    cols.forEach(function(c) {
      idSet[String(c.id).toLowerCase()] = true;
      if (c.label) labelSet[String(c.label).toLowerCase()] = true;
    });
    var matches = first.filter(function(cell) { return idSet[cell] || labelSet[cell]; }).length;
    if (matches >= Math.max(1, Math.ceil(cols.length / 2))) {
      rows.shift();
    }
  }

  // Strict validation. Collect up to 5 errors so the user can fix them
  // in one pass. Everything must map cleanly — no partial imports.
  var errs = [];
  var expectedN = cols.length;
  rows.forEach(function(r, i) {
    if (r.length !== expectedN) {
      errs.push('Row ' + (i + 1) + ' has ' + r.length + ' cells (expected ' + expectedN + ')');
      return;
    }
    cols.forEach(function(c, ci) {
      if (c.type === 'number' && r[ci] !== '' && r[ci] != null) {
        var n = parseFloat(r[ci]);
        if (isNaN(n)) {
          errs.push('Row ' + (i + 1) + ' \u00b7 column "' + (c.label || c.id) + '": "' + r[ci] + '" is not a number');
        }
      }
    });
  });
  if (errs.length) {
    return {
      error: errs.slice(0, 5).join('\n') + (errs.length > 5 ? '\n\u2026 and ' + (errs.length - 5) + ' more' : ''),
      format: format,
    };
  }

  // Build row objects mapped by column id, coercing numbers where set.
  var rowObjs = rows.map(function(r) {
    var o = {};
    cols.forEach(function(c, ci) {
      var v = r[ci] == null ? '' : r[ci];
      if (c.type === 'number' && v !== '') {
        var n = parseFloat(v);
        v = isNaN(n) ? v : n;
      }
      o[c.id] = v;
    });
    return o;
  });
  return { rows: rowObjs, format: format };
}


/* Open the paste-rows modal for a specific table field. Textarea +
   Cancel/Import buttons. Import calls _spMetaTablePasteImport which
   either populates the table or shows an inline error. */
function _spMetaTablePastePrompt(fieldId) {
  var rs = _scratchProtoRun; if (!rs) return;
  var schema = _spParseSchema(rs.protocol && rs.protocol.metadata_schema);
  if (!schema || !schema.fields) return;
  var f = null;
  for (var i = 0; i < schema.fields.length; i++) {
    if (schema.fields[i].id === fieldId) { f = schema.fields[i]; break; }
  }
  if (!f || f.type !== 'table') return;

  var cols = f.columns || [];
  var colDesc = cols.map(function(c) {
    return (c.label || c.id) + (c.type === 'number' ? ' (number)' : '');
  }).join(' \u00b7 ');

  var overlay = document.createElement('div');
  overlay.className = 'sp-paste-ov';
  overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.4);z-index:10000;display:flex;align-items:center;justify-content:center';
  overlay.onclick = function(e) { if (e.target === overlay) overlay.remove(); };

  var modal = document.createElement('div');
  modal.style.cssText = 'background:#faf8f4;border:1px solid #d5cec0;border-radius:8px;padding:20px;width:min(640px,92vw);max-height:80vh;overflow:auto;box-shadow:0 12px 40px rgba(0,0,0,0.2)';
  modal.onclick = function(e) { e.stopPropagation(); };
  modal.innerHTML =
    '<h3 style="margin:0 0 6px;font-size:16px;color:#4a4139">Paste rows for "' + esc(f.label || f.id) + '"</h3>' +
    '<div style="font-size:12px;color:#6a5f52;margin-bottom:12px">Expected columns (in order): <code style="background:#ece7dd;padding:2px 6px;border-radius:3px">' + esc(colDesc) + '</code></div>' +
    '<div style="font-size:11px;color:#8a7f72;margin-bottom:6px">Accepts TSV (from Excel/Sheets), CSV, or a markdown pipe table. A header row is auto-detected and skipped.</div>' +
    '<textarea id="sp-paste-ta" style="width:100%;height:180px;font-family:\'SF Mono\',Monaco,Consolas,monospace;font-size:12px;padding:10px;border:1px solid #d5cec0;border-radius:4px;resize:vertical;box-sizing:border-box" placeholder="Paste your rows here\u2026"></textarea>' +
    '<div id="sp-paste-err" style="color:#c25a4a;font-size:12px;margin-top:10px;white-space:pre-line;min-height:1.2em;line-height:1.5"></div>' +
    '<div style="display:flex;gap:8px;justify-content:flex-end;margin-top:14px">' +
      '<button class="btn" onclick="this.closest(\'.sp-paste-ov\').remove()" style="padding:7px 14px">Cancel</button>' +
      '<button class="btn primary" style="padding:7px 14px;background:#5b7a5e;color:#fff;border:none;border-radius:4px;cursor:pointer" onclick="_spMetaTablePasteImport(\'' + esc(fieldId) + '\')">Import</button>' +
    '</div>';
  overlay.appendChild(modal);
  document.body.appendChild(overlay);
  setTimeout(function() {
    var ta = document.getElementById('sp-paste-ta');
    if (ta) ta.focus();
  }, 50);
}

function _spMetaTablePasteImport(fieldId) {
  var rs = _scratchProtoRun; if (!rs) return;
  var schema = _spParseSchema(rs.protocol && rs.protocol.metadata_schema);
  if (!schema || !schema.fields) return;
  var f = null;
  for (var i = 0; i < schema.fields.length; i++) {
    if (schema.fields[i].id === fieldId) { f = schema.fields[i]; break; }
  }
  if (!f) return;
  var ta = document.getElementById('sp-paste-ta');
  var errEl = document.getElementById('sp-paste-err');
  if (!ta || !errEl) return;
  var parsed = _spParseTablePaste(ta.value, f.columns || []);
  if (parsed.error) {
    errEl.textContent = 'Cannot import:\n' + parsed.error + '\n\nPlease reformat the pasted content so it has one row per line and one cell per column (' + (f.columns || []).length + ' columns expected).';
    return;
  }
  if (!rs.metadata) rs.metadata = {};
  rs.metadata[fieldId] = parsed.rows;
  _saveRun(rs);
  var overlay = document.querySelector('.sp-paste-ov');
  if (overlay) overlay.remove();
  // Re-render the meta panel so the table shows new rows
  var el = document.getElementById('sp-meta-panel');
  if (el) el.innerHTML = _spRenderMetaPanel(rs);
  toast('Imported ' + parsed.rows.length + ' row' + (parsed.rows.length === 1 ? '' : 's') + ' (' + parsed.format + ')');
}


/* Build an LLM-oriented prompt describing the table's schema + current
   rows, put it on the clipboard, toast confirming. The LLM's response
   can be pasted back through the Paste flow. */
function _spMetaTableCopyPrompt(fieldId) {
  var rs = _scratchProtoRun; if (!rs) return;
  var schema = _spParseSchema(rs.protocol && rs.protocol.metadata_schema);
  if (!schema || !schema.fields) return;
  var f = null;
  for (var i = 0; i < schema.fields.length; i++) {
    if (schema.fields[i].id === fieldId) { f = schema.fields[i]; break; }
  }
  if (!f || f.type !== 'table') return;

  var cols = f.columns || [];
  var currentRows = Array.isArray(rs.metadata && rs.metadata[fieldId]) ? rs.metadata[fieldId] : [];
  var protoTitle = (rs.protocol && rs.protocol.title) || 'this protocol';

  /* Build a compact prompt. Column schema lines give the LLM enough
     context to produce sensible values (labels + types). Then a
     tab-separated skeleton of the current rows (or three empty rows
     if there aren't any yet) so the LLM's response is directly
     paste-compatible with our importer. */
  var lines = [];
  lines.push('I need to fill in a table for a lab protocol run: ' + protoTitle + '.');
  lines.push('Table name: ' + (f.label || f.id));
  lines.push('');
  lines.push('Columns (in order, name — type):');
  cols.forEach(function(c) {
    lines.push('  - ' + (c.label || c.id) + ' \u2014 ' + (c.type || 'text'));
  });
  lines.push('');
  lines.push('Please respond with ONLY tab-separated values \u2014 one row per line, ' +
             'one cell per column (' + cols.length + ' cells per row), in the order above. ' +
             'No header row. No prose. No code fences. Use empty cells for values I need to fill in myself.');
  lines.push('');
  if (currentRows.length) {
    lines.push('Current values (edit / extend as needed):');
    currentRows.forEach(function(row) {
      lines.push(cols.map(function(c) {
        var v = row[c.id];
        return (v == null ? '' : String(v));
      }).join('\t'));
    });
  } else {
    lines.push('Skeleton (fill in with real values, add or remove rows as needed):');
    // Three empty rows as a hint
    var emptyRow = cols.map(function() { return ''; }).join('\t');
    lines.push(emptyRow);
    lines.push(emptyRow);
    lines.push(emptyRow);
  }
  var prompt = lines.join('\n');

  // Write to clipboard (async — falls back to a manual copy dialog if the
  // Clipboard API isn't available, e.g. non-HTTPS contexts).
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(prompt).then(function() {
      toast('Prompt copied \u2014 paste into your LLM');
    }, function() {
      _spMetaTableShowPromptFallback(prompt);
    });
  } else {
    _spMetaTableShowPromptFallback(prompt);
  }
}

function _spMetaTableShowPromptFallback(prompt) {
  /* Fallback: show the prompt in a modal with a preselected textarea so
     the user can Ctrl+C it manually. Fires when clipboard API is
     unavailable (older browsers, non-secure origin). */
  var overlay = document.createElement('div');
  overlay.className = 'sp-paste-ov';
  overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.4);z-index:10000;display:flex;align-items:center;justify-content:center';
  overlay.onclick = function(e) { if (e.target === overlay) overlay.remove(); };
  var modal = document.createElement('div');
  modal.style.cssText = 'background:#faf8f4;border:1px solid #d5cec0;border-radius:8px;padding:20px;width:min(640px,92vw);max-height:80vh;overflow:auto';
  modal.onclick = function(e) { e.stopPropagation(); };
  modal.innerHTML =
    '<h3 style="margin:0 0 8px;font-size:15px">Copy this prompt</h3>' +
    '<div style="font-size:11px;color:#8a7f72;margin-bottom:8px">Clipboard access unavailable \u2014 select all and copy manually (Ctrl+A, Ctrl+C).</div>' +
    '<textarea id="sp-copy-ta" style="width:100%;height:220px;font-family:monospace;font-size:12px;padding:8px;border:1px solid #d5cec0;border-radius:4px;box-sizing:border-box" readonly></textarea>' +
    '<div style="display:flex;justify-content:flex-end;margin-top:12px">' +
      '<button class="btn primary" onclick="this.closest(\'.sp-paste-ov\').remove()" style="padding:6px 14px">Close</button>' +
    '</div>';
  overlay.appendChild(modal);
  document.body.appendChild(overlay);
  var ta = document.getElementById('sp-copy-ta');
  ta.value = prompt;
  ta.focus();
  ta.select();
}

// State mutations — all funnel through _saveRun so debounce handles
// batching, and the same code path handles disk persistence.
function _spMetaSet(fieldId, value, inputType) {
  var rs = _scratchProtoRun; if (!rs) return;
  if (!rs.metadata) rs.metadata = {};
  var v = value;
  if (inputType === 'number' && v !== '') {
    var n = parseFloat(v);
    v = isNaN(n) ? value : n;
  }
  rs.metadata[fieldId] = v;
  _saveRun(rs);
}

function _spMetaTableAddRow(fieldId) {
  var rs = _scratchProtoRun; if (!rs) return;
  if (!rs.metadata) rs.metadata = {};
  if (!Array.isArray(rs.metadata[fieldId])) rs.metadata[fieldId] = [];
  rs.metadata[fieldId].push({});
  _saveRun(rs);
  // Re-render just the meta panel so the new row appears.
  var el = document.getElementById('sp-meta-panel');
  if (el) el.innerHTML = _spRenderMetaPanel(rs);
}

function _spMetaTableRemoveRow(fieldId, rowIdx) {
  var rs = _scratchProtoRun; if (!rs) return;
  if (!rs.metadata || !Array.isArray(rs.metadata[fieldId])) return;
  rs.metadata[fieldId].splice(rowIdx, 1);
  _saveRun(rs);
  var el = document.getElementById('sp-meta-panel');
  if (el) el.innerHTML = _spRenderMetaPanel(rs);
}

function _spMetaSetTableCell(fieldId, rowIdx, colId, value, inputType) {
  var rs = _scratchProtoRun; if (!rs) return;
  if (!rs.metadata || !Array.isArray(rs.metadata[fieldId])) return;
  var v = value;
  if (inputType === 'number' && v !== '') {
    var n = parseFloat(v); v = isNaN(n) ? value : n;
  }
  if (!rs.metadata[fieldId][rowIdx]) rs.metadata[fieldId][rowIdx] = {};
  rs.metadata[fieldId][rowIdx][colId] = v;
  _saveRun(rs);
}

// Navigate to protocol edit — called from the empty-state link.
function spEditProtocol(protocolId) {
  if (!protocolId) return;
  if (typeof setView === 'function') {
    setView('protocols');
    // Best-effort: signal the protocols view to open this protocol's edit.
    setTimeout(function() {
      if (typeof _openProtocolEdit === 'function') _openProtocolEdit(protocolId);
    }, 100);
  }
}

// Inject side-panel CSS once at module load.
(function _spInjectMetaCss() {
  var css = [
    '.sp-meta-panel{background:#faf8f4;border:1px solid #e8e2d8;border-radius:6px;padding:12px 14px;position:sticky;top:12px;max-height:calc(100vh - 40px);overflow-y:auto;font-size:12px}',
    '.sp-meta-h{font-size:.72rem;letter-spacing:.12em;text-transform:uppercase;font-weight:600;color:#8a7f72;margin-bottom:10px;padding-bottom:6px;border-bottom:1px solid #e8e2d8}',
    '.sp-meta-empty{color:#8a7f72;line-height:1.5}',
    '.sp-meta-field{margin-bottom:10px}',
    '.sp-meta-field label{display:block;font-size:11px;color:#6a5f52;font-weight:600;margin-bottom:3px}',
    '.sp-meta-field input{width:100%;box-sizing:border-box;padding:5px 8px;border:1px solid #d5cec0;border-radius:3px;background:#fff;font-size:12px;color:#4a4139;font-family:inherit}',
    '.sp-meta-field input:focus{outline:none;border-color:#5b7a5e}',
    '.sp-meta-table table{width:100%;border-collapse:collapse;margin-top:4px}',
    '.sp-meta-table th{font-size:10px;color:#8a7f72;text-transform:uppercase;letter-spacing:.05em;font-weight:600;padding:2px 4px;text-align:left;border-bottom:1px solid #e8e2d8}',
    '.sp-meta-table td{padding:2px}',
    '.sp-meta-table input{padding:3px 6px;font-size:11px}',
    '.sp-meta-x{background:none;border:none;color:#c0796a;cursor:pointer;font-size:14px;padding:0}',
    '.sp-meta-addrow{margin-top:6px;padding:4px 10px;font-size:11px;background:#fff;border:1px solid #d5cec0;border-radius:3px;color:#5b7a5e;cursor:pointer}',
    '.sp-meta-addrow:hover{background:#5b7a5e;color:#fff}',
    '.sp-meta-tblbtn{padding:2px 8px;font-size:11px;background:transparent;border:1px solid #d5cec0;border-radius:3px;color:#5b7a5e;cursor:pointer;font-weight:normal}',
    '.sp-meta-tblbtn:hover{background:#5b7a5e;color:#fff;border-color:#5b7a5e}',
    '@media (max-width:1000px){.sp-run-layout{grid-template-columns:1fr !important}.sp-meta-panel{position:static;max-height:none}}',
  ].join('');
  var s = document.createElement('style');
  s.textContent = css;
  document.head.appendChild(s);
})();

// ── multi-run tabs ─────────────────────────────────────────────────────
// The scratch pad historically showed ONE run at a time — you had to save
// or abandon to start a new one. Underlying storage (localStorage +
// /api/active-runs) already supported multiple concurrent runs; the workflow
// sidebar could see them all. These functions expose that in the scratch UI:
// a tab bar shows every active run, click switches, × discards, "+ Run
// another" opens the picker inline without losing your current run.

function _renderRunTabs() {
  var allRuns = _getAllRunsLocal();
  var activeId = _scratchProtoRun && _scratchProtoRun.runId;
  // Ensure the active run appears in the list even if localStorage was
  // out of sync (e.g. cross-tab race). Idempotent since dedupe below.
  if (activeId && !allRuns.some(function(r){return r.runId === activeId;})) {
    allRuns.push(_scratchProtoRun);
  }
  var seen = {}; allRuns = allRuns.filter(function(r){
    if (!r || !r.runId || seen[r.runId]) return false;
    seen[r.runId] = true; return true;
  });
  var tabs = allRuns.map(function(r) {
    var isActive = r.runId === activeId;
    var doneCount = (r.steps || []).filter(function(s){return s.done;}).length;
    var total = (r.steps || []).length;
    var title = (r.protocol && r.protocol.title) || 'Untitled';
    // Linked-run indicator: chain-link glyph tinted by the group id
    // (deterministic colour hash — same colour for all runs in one group).
    var linkChip = '';
    if (r.linkedGroupId) {
      var hue = _spLinkedGroupHue(r.linkedGroupId);
      linkChip = ' <span class="sp-runtab-link" style="color:hsl(' + hue + ',55%,42%)" title="Linked to other runs — step ticks propagate">&#128279;</span>';
    }
    return '<div class="sp-runtab' + (isActive ? ' active' : '') + '" ' +
                'onclick="spSwitchRun(\'' + esc(r.runId) + '\')" ' +
                'title="' + esc(title) + ' — ' + doneCount + '/' + total + ' steps' + (r.linkedGroupId ? ' (linked)' : '') + '">' +
      '<span class="sp-runtab-title">' + esc(title) + '</span>' + linkChip +
      '<span class="sp-runtab-count">' + doneCount + '/' + total + '</span>' +
      '<button class="sp-runtab-x" onclick="event.stopPropagation();spDiscardRunTab(\'' + esc(r.runId) + '\')" title="Discard this run">&#215;</button>' +
    '</div>';
  }).join('');
  return '<div class="sp-runtabs">' + tabs +
    '<button class="sp-runtab sp-runtab-add" onclick="spShowRunPickerInline()" title="Start another run alongside this one">+ Run another</button>' +
    '<div id="sp-runpicker-inline" style="flex-basis:100%"></div>' +
    '</div>';
}

// Deterministic hue (0–360) for a linked_group_id, so all runs in the
// same group get the same chain-link colour. Just sums char codes;
// collisions are visually fine (different groups may share a hue).
function _spLinkedGroupHue(gid) {
  var h = 0;
  for (var i = 0; i < gid.length; i++) h = (h + gid.charCodeAt(i) * 13) % 360;
  return h;
}

async function spSwitchRun(runId) {
  if (!runId || (_scratchProtoRun && _scratchProtoRun.runId === runId)) return;
  // Save (but don't remove) the current run before swapping. _saveRun writes
  // to localStorage synchronously and schedules a DB write; safe to switch away.
  // Timers are NOT cleared on tab switch — the whole point of the floating
  // widget is that timers persist across view changes.
  if (_scratchProtoRun) _saveRun(_scratchProtoRun);
  var target = _getRunByIdLocal(runId);
  if (!target) {
    // Fall back to the DB — the run might exist there but not in this tab's
    // localStorage (cross-machine / cross-tab).
    try {
      var data = await api('GET', '/api/active-runs');
      var dbRun = (data.runs || []).find(function(r){return r.run_id === runId;});
      if (dbRun) {
        target = {
          runId:       dbRun.run_id,
          protocol:    JSON.parse(dbRun.protocol_json),
          steps:       JSON.parse(dbRun.steps_json || '[]'),
          recipe:      JSON.parse(dbRun.recipe_json || 'null') || _parseRecipeRun(null),
          scaling:     !!dbRun.scaling,
          scaleFactor: dbRun.scale_factor || 1.0,
          group_name:  dbRun.group_name || 'Protocols',
          subgroup:    dbRun.subgroup || '',
          startedAt:   dbRun.started_at
        };
        _saveLocalOnly(target);
      }
    } catch (e) {}
  }
  if (!target) { toast('Run not found', true); return; }
  _scratchProtoRun = target;
  var el = document.getElementById('content');
  if (el) _renderProtoRunInScratch(el);
}

async function spDiscardRunTab(runId) {
  if (!runId) return;
  if (!confirm('Discard this run? Progress will be lost.')) return;
  var wasActive = _scratchProtoRun && _scratchProtoRun.runId === runId;
  // Only this run's timers should die — timers from other runs, or ad-hoc
  // ones started outside a run, stay put. The `wasActive` gate is retained
  // for the render-fallback logic below, not for timer scope.
  if (typeof window.protoTimerRemoveByTag === 'function') {
    window.protoTimerRemoveByTag(runId);
  }
  await _removeRun(runId);
  if (wasActive) {
    // Fall through to next remaining run, or back to picker if none left.
    var remaining = _getAllRunsLocal();
    _scratchProtoRun = remaining.length ? remaining[0] : null;
  }
  var el = document.getElementById('content');
  if (el) { if (_scratchProtoRun) _renderProtoRunInScratch(el); else renderScratch(el); }
}

async function spShowRunPickerInline() {
  var wrap = document.getElementById('sp-runpicker-inline'); if (!wrap) return;
  wrap.innerHTML = '<div style="color:var(--muted);font-size:13px;padding:6px">Loading...</div>';
  var data = await api('GET', '/api/protocols');
  S.protocols = data.protocols || [];
  if (!S.protocols.length) {
    wrap.innerHTML = '<div style="color:var(--muted);font-size:13px;padding:6px;font-style:italic">No protocols saved yet.</div>';
    return;
  }
  // Filter out protocols already running (dedup by protocol.id)
  var runningPids = _getAllRunsLocal()
    .map(function(r){return r.protocol && r.protocol.id;})
    .filter(function(x){return x != null;});
  var choices = S.protocols.filter(function(p){return runningPids.indexOf(p.id) === -1;});
  var opts = choices.map(function(p){return '<option value="' + p.id + '">' + esc(p.title) + '</option>';}).join('');
  wrap.innerHTML =
    '<div class="sp-inline-picker">' +
      '<input type="text" id="sp-inline-q" placeholder="Filter protocols..." spellcheck="false" oninput="spInlinePickerFilter()"/>' +
      '<select id="sp-inline-sel" size="4">' + (opts || '<option disabled>All protocols already running</option>') + '</select>' +
      '<div style="margin-top:6px;display:flex;gap:6px;justify-content:flex-end">' +
        '<button class="btn" onclick="spHideRunPickerInline()">Cancel</button>' +
        '<button class="btn primary" onclick="spLaunchInline()">&#9654; Start run</button>' +
      '</div>' +
    '</div>';
  document.getElementById('sp-inline-q')?.focus();
}
function spInlinePickerFilter() {
  var q = (document.getElementById('sp-inline-q')?.value || '').toLowerCase();
  document.querySelectorAll('#sp-inline-sel option').forEach(function(o){o.style.display = (!q || o.textContent.toLowerCase().includes(q)) ? '' : 'none';});
}
function spHideRunPickerInline() {
  var wrap = document.getElementById('sp-runpicker-inline'); if (wrap) wrap.innerHTML = '';
}
function spLaunchInline() {
  var sel = document.getElementById('sp-inline-sel');
  if (!sel || !sel.value) { toast('Select a protocol first', true); return; }
  var p = (S.protocols || []).find(function(x){return x.id === parseInt(sel.value);});
  if (!p) return;
  // spLaunchRunDirect swaps _scratchProtoRun to the new run and re-renders.
  // The tab bar picks up the new run automatically.
  spLaunchRunDirect(p, null, null);
}

function spSaveAndExit() {
  // Deliberately do NOT clear timers. Save & exit means "I'll come back to
  // this later" — a running incubation should keep counting in the widget.
  if (_scratchProtoRun) _saveRun(_scratchProtoRun);
  _scratchProtoRun = null;
  if (typeof setView === 'function') setView('protocols'); else loadView();
  toast('Run saved \u2014 resume from any machine via the Protocols page');
}

function spAbandonRun() {
  if (!confirm('Abandon this run? Progress will be lost.')) return;
  // Abandon means "this run isn't happening anymore" — its timers are stale
  // and should be removed. Other runs' timers stay put.
  if (_scratchProtoRun && typeof window.protoTimerRemoveByTag === 'function') {
    window.protoTimerRemoveByTag(_scratchProtoRun.runId);
  }
  if (_scratchProtoRun) _removeRun(_scratchProtoRun.runId);
  _scratchProtoRun = null;
  if (typeof setView === 'function') setView('protocols'); else loadView();
}

function spToggleStep(id, checked) {
  if (!_scratchProtoRun) return;
  var step = _scratchProtoRun.steps.find(function(s) { return s.id === id; }); if (!step) return;
  step.done = checked; _saveRun(_scratchProtoRun);
  document.getElementById('sps-' + id)?.classList.toggle('done', checked);
  var done = _scratchProtoRun.steps.filter(function(s) { return s.done; }).length;
  var fill = document.getElementById('sp-pfill'); if (fill) fill.style.width = Math.round((done / _scratchProtoRun.steps.length) * 100) + '%';
  var meta = document.getElementById('sp-run-meta'); if (meta) meta.textContent = done + ' / ' + _scratchProtoRun.steps.length + ' steps \xb7 started ' + new Date(_scratchProtoRun.startedAt).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'});

  // Honest time-event log — records the moment the click happened, not
  // some inferred "when the step was actually done" time. Fire-and-forget;
  // if the log endpoint fails or is missing (older backend), the tick
  // itself still persists via _saveRun. The read side collapses
  // spam-catchup ticks so this doesn't produce noise.
  var idx = _scratchProtoRun.steps.findIndex(function(s) { return s.id === id; });
  var stepNumber = idx >= 0 ? (idx + 1) : id;
  var shortText = (step.text || '').replace(/\s+/g, ' ').trim();
  if (shortText.length > 80) shortText = shortText.substring(0, 77) + '...';
  fetch('/api/time-events/log', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({
      ts_iso: new Date().toISOString(),
      event_type: checked ? 'step_done' : 'step_undone',
      source_type: 'protocol_run',
      source_id: _scratchProtoRun.runId,
      content: 'Step ' + stepNumber + ': ' + shortText,
      metadata: {
        protocol_id: _scratchProtoRun.protocol && _scratchProtoRun.protocol.id,
        protocol_title: _scratchProtoRun.protocol && _scratchProtoRun.protocol.title,
        step_id: id,
        step_number: stepNumber
      }
    })
  }).catch(function() { /* silent — the tick already persisted via _saveRun */ });
}

function spToggleDev(id) {
  var n = document.getElementById('spd-' + id); if (!n) return;
  if (n.classList.toggle('open')) n.querySelector('textarea')?.focus();
}

function spUpdateDev(id, value) {
  if (!_scratchProtoRun) return;
  var step = _scratchProtoRun.steps.find(function(s) { return s.id === id; }); if (step) step.deviation = value;
  _saveRun(_scratchProtoRun);
  var el = document.getElementById('sps-' + id); if (!el) return;
  el.classList.toggle('has-dev', value.trim().length > 0);
  var btn = el.querySelector('.sp-dev-btn'); if (btn) btn.textContent = value.trim() ? '\u270e deviation noted' : '+ deviation note';
}

function spShowSummary() {
  var wrap = document.getElementById('sp-summary-wrap'); if (!wrap || !_scratchProtoRun) return;
  var rs = _scratchProtoRun;
  var devs = rs.steps.filter(function(s) { return s.deviation.trim(); });
  var inc  = rs.steps.filter(function(s) { return !s.done; });
  var html = '<div class="sp-summary"><div class="sp-summary-head">Run summary</div>';
  if (devs.length) {
    html += '<div style="font-size:.72rem;letter-spacing:.12em;text-transform:uppercase;color:#8a7f72;margin-bottom:6px">Deviations</div><ul class="sp-summary-list">';
    devs.forEach(function(s) { html += '<li><div class="sp-dev-orig"><s>' + esc(s.text) + '</s></div><div class="sp-dev-new">&#8594; ' + esc(s.deviation) + '</div></li>'; });
    html += '</ul>';
  } else { html += '<div class="sp-summary-clean">No deviations.</div>'; }
  if (inc.length) {
    html += '<div style="font-size:.72rem;letter-spacing:.12em;text-transform:uppercase;color:#8a7f72;margin:12px 0 6px">Incomplete</div><ul class="sp-summary-list">';
    inc.forEach(function(s) { html += '<li style="color:#8a7f72">' + esc(s.text) + '</li>'; });
    html += '</ul>';
  }
  html += '</div>';
  wrap.innerHTML = html;
  wrap.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

// ── save to entry + record completed run ──────────────────────────────────────
async function spSaveRunToEntry(runId, opts) {
  var rs = null;
  if (runId) {
    // fetch from DB first
    try {
      var data = await api('GET', '/api/active-runs');
      var dbRun = (data.runs || []).find(function(r) { return r.run_id === runId; });
      if (dbRun) rs = { runId: dbRun.run_id, protocol: JSON.parse(dbRun.protocol_json), steps: JSON.parse(dbRun.steps_json || '[]'), recipe: JSON.parse(dbRun.recipe_json || 'null') || _parseRecipeRun(null), scaling: !!dbRun.scaling, scaleFactor: dbRun.scale_factor || 1.0, group_name: dbRun.group_name || 'Protocols', subgroup: dbRun.subgroup || '', startedAt: dbRun.started_at };
    } catch(e) {}
    if (!rs) rs = _getRunByIdLocal(runId);
  } else {
    rs = _scratchProtoRun;
  }
  if (!rs) { toast('Run not found', true); return; }

  /* Auto-tick any unchecked steps. Clicking "Save & complete" is the
     user's commitment that the run is finished — every step gets marked
     done so the ported block, notebook entry, and history all reflect a
     complete run. If a step was deliberately un-completable, the user
     should have left a deviation on it (deviation state is preserved). */
  var autoTicked = 0;
  rs.steps.forEach(function(s) {
    if (!s.done) { s.done = true; autoTicked++; }
  });
  if (autoTicked > 0) _saveRun(rs);

  var done  = rs.steps.filter(function(s) { return s.done; }).length;
  var devs  = rs.steps.filter(function(s) { return s.deviation.trim(); });
  var inc   = rs.steps.filter(function(s) { return !s.done; });
  /* Default to today, but honour an override date set by the daily check-in
     popup (window._spOverrideDate). The override is consumed once and cleared. */
  var today = new Date().toISOString().split('T')[0];
  if (window._spOverrideDate) {
    today = window._spOverrideDate;
    window._spOverrideDate = null;
  }
  var volCol = _volColIndex(rs.recipe.columns);

  var lines = ['## Protocol Run: ' + rs.protocol.title, '', '**Date:** ' + new Date(rs.startedAt).toLocaleString(), '**Progress:** ' + done + ' / ' + rs.steps.length + ' steps completed', ''];

  if (rs.recipe.rows.length) {
    lines.push('### Reaction Recipe');
    if (rs.scaling && rs.scaleFactor !== 1) lines.push('_Scale factor: x' + rs.scaleFactor + '_');
    lines.push('| ' + rs.recipe.columns.join(' | ') + ' |');
    lines.push('| ' + rs.recipe.columns.map(function() { return '---'; }).join(' | ') + ' |');
    rs.recipe.rows.forEach(function(row) {
      var cells = rs.recipe.columns.map(function(_, ci) {
        var val = row[ci] || '';
        if (ci === volCol && rs.scaling && rs.scaleFactor && val) { var n = parseFloat(val); if (!isNaN(n)) val = (n * rs.scaleFactor).toFixed(2).replace(/\.00$/, '') + ' (scaled)'; }
        return val;
      });
      lines.push('| ' + cells.join(' | ') + ' |');
    });
    lines.push('');
  }

  lines.push('### Steps');
  rs.steps.forEach(function(step, i) {
    lines.push((i + 1) + '. [' + (step.done ? 'x' : ' ') + '] ' + step.text);
    if (step.deviation) lines.push('   _\u21b3 ' + step.deviation + '_');
  });
  if (devs.length) { lines.push('', '### Deviation Log'); devs.forEach(function(s) { lines.push('- ~~' + s.text + '~~'); lines.push('  \u2192 ' + s.deviation); }); }
  if (inc.length) { lines.push('', '### Not completed'); inc.forEach(function(s) { lines.push('- ' + s.text); }); }

  try {
    var entry = await api('POST', '/api/entries', {
      title: 'Protocol Run: ' + rs.protocol.title,
      date: today, group_name: rs.group_name, subgroup: rs.subgroup || '',
      notes: lines.join('\n'), summary: ''
    });
    await api('POST', '/api/protocol-runs', {
      protocol_id: rs.protocol.id, date: today, group_name: rs.group_name,
      steps_json: JSON.stringify(rs.steps), recipe_json: JSON.stringify(rs.recipe),
      entry_id: entry.id || null
    });
    /* Append a completion block to today's workflow document. List the completed
       steps (no times per user pref) plus any deviations. Tagged with the run's
       group so process-day pulls it into the right notebook entry. */
    try {
      var doneSteps = rs.steps.filter(function(s) { return s.done; });
      var devSteps = rs.steps.filter(function(s) { return s.deviation && s.deviation.trim(); });
      var stepHtml = '';
      if (doneSteps.length) {
        stepHtml += '<ul>' + doneSteps.map(function(s) {
          var line = _gelEsc(s.text);
          if (s.deviation && s.deviation.trim()) {
            line += '<br><em style="color:#b89a3a">\u21b3 ' + _gelEsc(s.deviation) + '</em>';
          }
          return '<li>' + line + '</li>';
        }).join('') + '</ul>';
      }
      /* Ticked recipe rows — user marked these components as "added"
         during the run via the checkbox column. Render them as a table
         in the ported block so the workflow log carries a record of
         what was actually pipetted (scaled values if scaling was on).
         Empty when no rows are ticked. */
      var recipeHtml = _spRenderCheckedRecipeForWorkflow(rs);
      /* Data-run-id anchors this block so a subsequent Save-to-entry (or
         explicit re-sync) can find and replace it via the
         /workflow/document/replace-run-block endpoint. Preserves user
         edits to OTHER blocks in the same document — only THIS block
         gets swapped.
         Data-wells stashes the run's wells-like table (rows + column
         schema) as URL-encoded JSON so gel-annotation's Load-from-run
         can pick it up from THIS DAY's document, without depending on
         the active run still existing. Only emitted when the run has
         a wells-like field with rows. */
      var runAnchor = 'run_' + (rs.runId || Date.now());
      var wellsAttr = '';
      try {
        var wellsPayload = _spExtractWellsForPort(rs);
        if (wellsPayload) {
          /* encodeURIComponent avoids collision with " ' & < > in the attribute value */
          wellsAttr = ' data-wells="' + encodeURIComponent(JSON.stringify(wellsPayload)) + '"';
        }
      } catch(_wellsErr) { /* non-fatal — port without data-wells */ }
      var completionHtml =
        '<div class="wf-block wf-protocol" data-run-id="' + _gelEsc(runAnchor) + '"' + wellsAttr + '>' +
          '<p><strong>\u2713 Completed protocol:</strong> ' + _gelEsc(rs.protocol.title) +
          ' (' + doneSteps.length + ' / ' + rs.steps.length + ' steps' +
          (devSteps.length ? ', ' + devSteps.length + ' deviation' + (devSteps.length > 1 ? 's' : '') : '') +
          ')</p>' + _spRenderMetaForWorkflow(rs) + recipeHtml + stepHtml +
        '</div>';
      /* Tab defaults to 'workflow' but can be overridden by opts.tab.
         The Save-to-entry UI passes analysis when the user picks that
         option so results-ish content lands in the right place. */
      var targetTab = (opts && opts.tab) || 'workflow';
      /* Try replace first (idempotent re-save). If the anchor doesn't
         exist yet in any document, replaced=false → fall back to append. */
      var replaceResp = await api('POST', '/api/workflow/document/replace-run-block', {
        run_id: runAnchor,
        html: completionHtml,
        groups: rs.group_name ? [rs.group_name] : null,
      }).catch(function() { return { replaced: false }; });
      if (!replaceResp || !replaceResp.replaced) {
        await api('POST', '/api/workflow/document/append', {
          date: today,
          html: completionHtml,
          groups: rs.group_name ? [rs.group_name] : null,
          tab: targetTab,
          run_id: runAnchor,
        });
      }
    } catch(_appendErr) {
      /* Non-fatal — notebook entry already saved successfully */
    }
    toast('Saved to ' + rs.group_name + ' \u2713');
    await _removeRun(rs.runId);
    if (_scratchProtoRun && _scratchProtoRun.runId === rs.runId) _scratchProtoRun = null;
    if (typeof setView === 'function') setView('protocols'); else loadView();
  } catch(e) { toast('Save failed: ' + e.message, true); }
}

/* Tiny local HTML escaper so we don't depend on workflow.js loading first */
function _gelEsc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function(c) {
    return { '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c];
  });
}

/* Save-to-entry entry point from the run detail toolbar. Asks the user
   which workflow tab to port to (Workflow for procedure, Analysis for
   results-shaped output). Defaults to Workflow if they hit Cancel or
   type something unrecognised. If the run has been ported before (data-
   run-id already exists), the replace-run-block path fires regardless
   of tab choice — the block gets updated in whichever tab it originally
   landed in. */
function spSaveToEntry() {
  var choice = prompt('Port this run to which workflow tab?\n\nType "w" for Workflow (procedure) or "a" for Analysis (results).\n\nCancel to abort.', 'w');
  if (choice === null) return;
  var tab = /^a/i.test(choice.trim()) ? 'analysis' : 'workflow';
  spSaveRunToEntry(null, { tab: tab });
}

// expose for protocols.js active runs section
async function spGetActiveRuns() { return await _getAllRuns(); }

// ── original scratch functions ────────────────────────────────────────────────
async function addScratchQuick() {
  var inp = document.getElementById('sq-input');
  var text = inp?.value.trim(); if (!text) return;
  await api('POST', '/api/scratch', { type: 'text', content: text });
  inp.value = ''; await load(); toast('Noted');
}
async function addScratchBig() {
  var ta = document.getElementById('sb-input');
  var text = ta?.value.trim(); if (!text) return;
  await api('POST', '/api/scratch', { type: 'text', content: text });
  ta.value = ''; await load(); toast('Saved');
}
function viewScratchImage(id) { var w = window.open('', '_blank', 'width=800,height=600'); w.document.write('<img src="/api/scratch/' + id + '/image-raw" style="max-width:100%;max-height:100vh"/>'); }
async function deleteScratch(id) { await api('DELETE', '/api/scratch/' + id); await load(); }
function triggerFileInput() { document.getElementById('file-input').click(); }
function initDropZone() {
  var dz = document.getElementById('drop-zone'); if (!dz) return;
  dz.addEventListener('dragover', function(e) { e.preventDefault(); dz.classList.add('dragover'); });
  dz.addEventListener('dragleave', function() { dz.classList.remove('dragover'); });
}
function handleDrop(e) { e.preventDefault(); document.getElementById('drop-zone').classList.remove('dragover'); var file = e.dataTransfer.files[0]; if (file) uploadScratchFile(file); }
function handleFileSelect(e) { var file = e.target.files[0]; if (file) uploadScratchFile(file); }
async function uploadScratchFile(file) {
  var reader = new FileReader();
  reader.onload = async function(e) {
    var b64 = e.target.result.split(',')[1];
    await api('POST', '/api/scratch', { type: 'image', content: '', filename: file.name, image_data: b64 });
    await load(); toast('Figure saved');
  };
  reader.readAsDataURL(file);
}

registerView('scratch', renderScratch);


/* BEGIN (protocol-dna) */
/* ── Protocol runs: choose primers and templates from the DNA manager, and see their Tm (protocol-dna) ───────────────────────────────────
   In a run's "Run details" panel, a text field that is a PRIMER field (its id or label has primer / fwd / rev / forward / reverse) or a TEMPLATE field
   (template / plasmid / vector / insert) gets a button that opens the DNA manager table. Typing a name still works, and a name that matches a DNA manager
   entry is recognised too. When a primer is known, its Tm and (with both) the suggested annealing temperature are shown, worked out with the Tm
   calculator's own engine (POST /api/protocol-dna/tm, read-only). What was chosen and the Tm values are kept in the run and written into the workflow
   log. Nothing in the protocol or its schema changes. Wraps _spRenderMetaField, _spRenderMetaPanel, _spMetaSet and _spRenderMetaForWorkflow. */
(function () {
  function E(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function fmt(n) { return Number(n).toLocaleString(); }
  function errText(e) { var m = (e && e.message) ? e.message : String(e); try { var j = JSON.parse(m); if (j && j.detail) return typeof j.detail === 'string' ? j.detail : JSON.stringify(j.detail); } catch (x) {} return m; }
  var needs = ['_spRenderMetaField', '_spRenderMetaPanel', '_spMetaSet', '_spRenderMetaForWorkflow', '_saveRun', '_spParseSchema'], missing = needs.filter(function (n) { return typeof window[n] !== 'function'; });
  if (missing.length) { if (window.console) console.warn('protocol-dna: not installed, missing ' + missing.join(', ')); return; }
  var TEMPLATE_TYPES = ['plasmid', 'gblock', 'part', 'kitpart'], TYPE_NAME = { primer: 'primer', plasmid: 'plasmid', gblock: 'gBlock', part: 'part', kitpart: 'kit part' };
  (function css() {
    if (document.getElementById('sp-dna-css')) return; var st = document.createElement('style'); st.id = 'sp-dna-css';
    st.textContent = '.sp-dna-row{display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin-top:4px}.sp-dna-btn{padding:3px 9px;font-size:11px;border:1px solid #8E44AD;color:#8E44AD;background:#fff;border-radius:4px;cursor:pointer;font-family:inherit}.sp-dna-btn:hover{background:#f4eef8}' +
      '.sp-dna-st{font-size:11px;color:#4a4139;line-height:1.5;flex:1 1 140px;min-width:0;overflow-wrap:anywhere}.sp-dna-tm{border-top:1px dashed #d5cec0;padding-top:8px;margin-top:6px}.sp-dna-tm select{padding:2px 6px;border:1px solid #d5cec0;border-radius:3px;font-size:11px;background:#fff;max-width:100%}.sp-dna-tmrow{font-size:12px;line-height:1.6;color:#4a4139}' +
      '@media (max-width:640px){.sp-dna-btn{min-height:34px}.sp-dna-tm select{min-height:32px;font-size:16px}}';
    document.head.appendChild(st);
  })();
  function runNow() { return typeof _scratchProtoRun !== 'undefined' ? _scratchProtoRun : null; }
  function schemaOf(rs) { return _spParseSchema(rs && rs.protocol && rs.protocol.metadata_schema); }
  function fieldsOf(rs) { var s = schemaOf(rs); return (s && s.fields) || []; }
  function dnaRole(f) {
    if (!f || f.type === 'table' || f.type === 'number' || f.type === 'group') return null;
    var s = ((f.id || '') + ' ' + (f.label || '')).toLowerCase();
    if (/polymerase|buffer|enzyme|ladder|stain|strain|medium|media|antibiotic|cycles/.test(s)) return null;
    if (/primer|fwd|forward|\brev\b|_rev|reverse|oligo/.test(s)) return 'primer';
    if (/template|plasmid|vector|insert|gblock|construct|\bdna\b/.test(s)) return 'template';
    return null;
  }
  function hasDna(rs) { return fieldsOf(rs).some(function (f) { return !!dnaRole(f); }); }
  function dnaMap(rs) { if (!rs.metadata) rs.metadata = {}; if (!rs.metadata.__dna) rs.metadata.__dna = {}; return rs.metadata.__dna; }
  function libReady() { return typeof _cl !== 'undefined' && _cl.sequences && _cl.sequences.length > 0; }
  var libAsked = false;
  function ensureLib() { if (libReady() || libAsked || typeof _clLoadSequences !== 'function') return; libAsked = true; Promise.resolve(_clLoadSequences()).then(function () { var rs = runNow(); if (rs) repaintPanel(rs); }, function () { /* typed names are kept */ }); }
  function findLib(role, name) {
    var q = String(name || '').trim().toLowerCase(); if (!q || !libReady()) return null; var ok = role === 'primer' ? ['primer'] : TEMPLATE_TYPES, hit = null;
    _cl.sequences.forEach(function (x) { if (!hit && ok.indexOf(x.type) >= 0 && String(x.name).toLowerCase() === q) hit = x; }); return hit;
  }
  function entryFrom(it) { return { type: it.type, id: it.id, name: it.name, seq: it.type === 'primer' ? String(it.sequence || '') : '', length: it.sequence ? String(it.sequence).length : (it.length || null) }; }
  function resolveField(rs, f) {
    var role = dnaRole(f), m = dnaMap(rs), v = rs.metadata[f.id], cur = m[f.id];
    if (v == null || String(v).trim() === '') { if (cur) { delete m[f.id]; return true; } return false; }
    if (cur && String(cur.name).toLowerCase() === String(v).trim().toLowerCase()) return false;
    var hit = findLib(role, v); if (hit) { m[f.id] = entryFrom(hit); return true; }
    if (cur) { delete m[f.id]; return true; } return false;
  }
  function resolveAll(rs) { var ch = false; fieldsOf(rs).forEach(function (f) { if (dnaRole(f) && resolveField(rs, f)) ch = true; }); return ch; }
  function primerSlots(rs) {
    var fs = fieldsOf(rs).filter(function (f) { return dnaRole(f) === 'primer'; }), fwd = null, rev = null, rest = [];
    fs.forEach(function (f) { var t = ((f.id || '') + ' ' + (f.label || '')).toLowerCase(); if (!rev && /\brev\b|_rev|reverse/.test(t) && !/fwd|forward/.test(t)) rev = f; else if (!fwd && /fwd|forward/.test(t)) fwd = f; else rest.push(f); });
    rest.forEach(function (f) { if (!fwd) fwd = f; else if (!rev) rev = f; });
    return { fwd: fwd, rev: rev };
  }
  function polyField(rs) { return fieldsOf(rs).filter(function (f) { return f.type !== 'table' && /polymerase/i.test((f.id || '') + ' ' + (f.label || '')); })[0] || null; }
  function polyHint(rs) {
    var m = rs.metadata || {}; if (m.__tm_poly) return m.__tm_poly; var pf = polyField(rs); if (pf && m[pf.id]) return String(m[pf.id]);
    try { return localStorage.getItem('sp_tm_poly') || ''; } catch (e) { return ''; }
  }
  var TMC = {}, TMBUSY = {}, POLYS = null, POLYBUSY = false;
  function seqOf(rs, f) { var d = f ? dnaMap(rs)[f.id] : null; return d && d.seq ? d.seq : ''; }
  function tmKey(rs) { var sl = primerSlots(rs); return JSON.stringify([seqOf(rs, sl.fwd), seqOf(rs, sl.rev), polyHint(rs)]); }
  function tmResult(rs) { return TMC[tmKey(rs)] || null; }
  function storeTm(rs, r) {
    if (!r || r.error) return; var sl = primerSlots(rs), d = dnaMap(rs);
    var tm = { poly: r.polymerase.name, fwd: r.fwd && r.fwd.tm, rev: r.rev && r.rev.tm, ta: r.ta, diff: r.tm_diff, fwd_name: sl.fwd && d[sl.fwd.id] ? d[sl.fwd.id].name : '', rev_name: sl.rev && d[sl.rev.id] ? d[sl.rev.id].name : '' };
    if (JSON.stringify(tm) !== JSON.stringify(rs.metadata.__tm || null)) { rs.metadata.__tm = tm; _saveRun(rs); }
  }
  function ensureTm(rs) {
    var sl = primerSlots(rs), fwd = seqOf(rs, sl.fwd), rev = seqOf(rs, sl.rev);
    if (!fwd && !rev) { if (rs.metadata && rs.metadata.__tm) { delete rs.metadata.__tm; _saveRun(rs); } paintDna(rs); return; }
    var key = tmKey(rs); if (TMC[key]) { storeTm(rs, TMC[key]); paintDna(rs); return; } if (TMBUSY[key]) return; TMBUSY[key] = 1;
    api('POST', '/api/protocol-dna/tm', { fwd: fwd, rev: rev, polymerase: polyHint(rs) }).then(function (r) { TMC[key] = r; delete TMBUSY[key]; if (runNow() === rs) { storeTm(rs, r); paintDna(rs); } }, function (e) { delete TMBUSY[key]; TMC[key] = { error: errText(e) }; if (runNow() === rs) paintDna(rs); });
  }
  function fetchPolys() { if (POLYS || POLYBUSY) return; POLYBUSY = true; api('GET', '/api/tm/polymerases').then(function (r) { POLYS = r.items || []; POLYBUSY = false; var rs = runNow(); if (rs) paintDna(rs); }, function () { POLYBUSY = false; POLYS = []; }); }
  function tmFor(rs, f) { var r = tmResult(rs); if (!r || r.error) return null; var sl = primerSlots(rs); return (sl.fwd && sl.fwd.id === f.id) ? r.fwd : ((sl.rev && sl.rev.id === f.id) ? r.rev : null); }
  function statusHtml(rs, f) {
    var role = dnaRole(f), d = dnaMap(rs)[f.id], v = rs.metadata && rs.metadata[f.id], h = '';
    if (d) {
      h = '<b>' + E(d.name) + '</b> <span style="color:#8a7f72;">\u00B7 ' + E(TYPE_NAME[d.type] || d.type) + ' in your DNA manager</span>';
      if (role === 'primer') {
        var t = tmFor(rs, f), tmx = tmResult(rs);
        if (d.seq) h += ' \u00B7 ' + d.seq.length + ' nt';
        if (t && t.tm != null) h += ' \u00B7 Tm <b>' + t.tm + ' \u00B0C</b>' + (t.overhang_length ? ' <span style="color:#8a7f72;">(binds with ' + t.binding_length + ' nt, tail ' + t.overhang_length + ' nt)</span>' : '');
        else if (t && t.error) h += ' \u00B7 <span style="color:#a85a0c;">' + E(t.error) + '</span>';
        else if (tmx && tmx.error) h += ' \u00B7 <span style="color:#a85a0c;">Tm unavailable</span>';
        else if (primerSlots(rs).fwd && (primerSlots(rs).fwd.id === f.id || (primerSlots(rs).rev && primerSlots(rs).rev.id === f.id))) h += ' \u00B7 <span style="color:#8a7f72;">working out Tm\u2026</span>';
      } else if (d.length) h += ' \u00B7 ' + fmt(d.length) + ' bp';
    } else if (v != null && String(v).trim()) {
      h = '<span style="color:#8a7f72;">' + (libReady() ? 'Not found in your DNA manager' + (role === 'primer' ? ', so no Tm' : '') + ' (what you typed is kept).' : 'Checking your DNA manager\u2026') + '</span>';
    }
    return h;
  }
  function annealField(rs) { return fieldsOf(rs).filter(function (f) { return f.type === 'number' && /anneal|\bta\b|_ta\b/.test(((f.id || '') + ' ' + (f.label || '')).toLowerCase()); })[0] || null; }
  function tmBoxHtml(rs) {
    var sl = primerSlots(rs); if (!sl.fwd && !sl.rev) return '';
    if (!seqOf(rs, sl.fwd) && !seqOf(rs, sl.rev)) return '<div class="sp-meta-field sp-dna-tm" id="sp-dna-tm"><div class="sp-dna-st">Choose your primers from the DNA manager (the \uD83D\uDCDA buttons) and their Tm appears here.</div></div>';
    var r = tmResult(rs), d = dnaMap(rs), h = '<div class="sp-meta-field sp-dna-tm" id="sp-dna-tm"><label>Tm (from the Tm calculator)</label>';
    if (!r) return h + '<div class="sp-dna-st">working out\u2026</div></div>';
    if (r.error) return h + '<div class="sp-dna-st" style="color:#c0392b;">' + E(r.error) + '</div></div>';
    var pf = polyField(rs), fromField = r.resolved_from === 'hint' && pf && rs.metadata[pf.id] && !rs.metadata.__tm_poly;
    h += '<div class="sp-dna-tmrow" style="margin-bottom:3px;">with <select onchange="_spTmPoly(this.value)" aria-label="Polymerase">' + (POLYS || [{ id: r.polymerase.id, name: r.polymerase.name, vendor: r.polymerase.vendor }]).map(function (p) { return '<option value="' + E(p.id) + '"' + (p.id === r.polymerase.id ? ' selected' : '') + '>' + E(p.name) + (p.vendor ? ' (' + E(p.vendor) + ')' : '') + '</option>'; }).join('') + '</select>' +
      (fromField ? ' <span style="color:#8a7f72;font-size:11px;">chosen from the Polymerase field (\u201C' + E(rs.metadata[pf.id]) + '\u201D)</span>' : '') + '</div>';
    [['Forward', sl.fwd, r.fwd], ['Reverse', sl.rev, r.rev]].forEach(function (x) {
      if (!x[1] || !x[2]) return; var e = d[x[1].id];
      h += '<div class="sp-dna-tmrow"><b>' + x[0] + '</b> ' + E(e ? e.name : '') + ': ' + (x[2].error ? '<span style="color:#a85a0c;">' + E(x[2].error) + '</span>' : 'Tm <b>' + x[2].tm + ' \u00B0C</b> \u00B7 GC ' + x[2].gc + '% \u00B7 ' + x[2].binding_length + ' nt bind' + (x[2].overhang_length ? ' + ' + x[2].overhang_length + ' nt tail' : '')) + '</div>';
    });
    if (r.ta != null) {
      var af = annealField(rs), cur = af ? rs.metadata[af.id] : null;
      h += '<div class="sp-dna-tmrow" style="margin-top:3px;">Tm difference <b>' + r.tm_diff + ' \u00B0C</b> \u00B7 suggested annealing <b>' + r.ta + ' \u00B0C</b>' + (af && cur != null && Number(cur) === Number(r.ta) ? ' <span style="color:#2f5236;">\u2713 already set</span>' : '') + '</div>';
      if (af && !(cur != null && Number(cur) === Number(r.ta))) h += '<div class="sp-dna-row"><button type="button" class="sp-dna-btn" onclick="_spTmUse()">Use ' + r.ta + ' \u00B0C as ' + E(af.label || af.id) + '</button></div>';
    }
    (r.warnings || []).forEach(function (w) { h += '<div class="sp-dna-st" style="color:#8a6d3b;">\u26A0\uFE0F ' + E(w) + '</div>'; });
    return h + '</div>';
  }
  function paintDna(rs) {
    if (!rs || runNow() !== rs) return;
    fieldsOf(rs).forEach(function (f) { if (!dnaRole(f)) return; var el = document.getElementById('sp-dna-st-' + f.id); if (el) el.innerHTML = statusHtml(rs, f); });
    var box = document.getElementById('sp-dna-tm'); if (box) { var h = tmBoxHtml(rs); if (h) { var t = document.createElement('div'); t.innerHTML = h; if (t.firstChild) box.replaceWith(t.firstChild); } }
  }
  function repaintPanel(rs) { var el = document.getElementById('sp-meta-panel'); if (el && runNow() === rs) el.innerHTML = _spRenderMetaPanel(rs); }

  window._spDnaPick = function (fieldId) {
    var rs = runNow(); if (!rs) return; var f = fieldsOf(rs).filter(function (x) { return x.id === fieldId; })[0]; if (!f) return; var role = dnaRole(f);
    if (typeof window._dlPick !== 'function') { if (typeof toast === 'function') toast('The DNA manager table needs the \u201CChoose parts\u201D update', true); return; }
    window._dlPick({ title: (role === 'primer' ? 'Choose a primer for \u201C' : 'Choose the template for \u201C') + (f.label || f.id) + '\u201D', types: role === 'primer' ? ['primer'] : TEMPLATE_TYPES, multi: false, okLabel: 'Use', onPick: async function (items) {
      var it = items[0], e = entryFrom(it);
      try { var d = await window._dlLoad(it); if (it.type === 'primer') e.seq = String(it.sequence || d.seq || ''); else e.length = (d.seq || '').length || e.length; } catch (x) { /* the name still goes in */ }
      if (!rs.metadata) rs.metadata = {}; rs.metadata[f.id] = it.name; dnaMap(rs)[f.id] = e; _saveRun(rs); repaintPanel(rs); ensureTm(rs);
    } });
  };
  window._spTmPoly = function (id) { var rs = runNow(); if (!rs) return; rs.metadata.__tm_poly = id; try { localStorage.setItem('sp_tm_poly', id); } catch (e) { /* only a convenience */ } _saveRun(rs); ensureTm(rs); };
  /* Fill a run from a plan: the DNA a pipeline stage or plan item says it uses (ER1, 84, 85 ...) goes into the run's EMPTY DNA fields. A name is looked up in the DNA library (exactly, or a bare number as the one with that number: 84 -> MR84);
     a primer goes to the next free primer field (forward, then reverse, then any other), a plasmid / gBlock / part to the next free template field, and any "DNA manager" field takes what its kinds allow. Nothing already typed is replaced; a name that is not in the library is left for you.
     Returns how many fields it filled. */
  function lookupAll(token) {
    var t = String(token || '').trim().toLowerCase(); if (!t || !libReady()) return [];
    var ex = _cl.sequences.filter(function (x) { return String(x.name).toLowerCase() === t; });
    if (!ex.length && /^\d+$/.test(t)) { var re = new RegExp('^[a-z]*0*' + t + '$', 'i'); ex = _cl.sequences.filter(function (x) { return re.test(String(x.name)); }); }
    return ex;
  }
  window._spPrefillUses = async function (names, rsArg) {
    var rs = rsArg || runNow(); if (!rs || !names || !names.length) return 0;
    if (!libReady() && typeof _clLoadSequences === 'function') { try { await _clLoadSequences(); } catch (e) { /* no library: nothing to fill from */ } }
    if (!libReady()) return 0;
    var fields = fieldsOf(rs), meta = rs.metadata || (rs.metadata = {}), m = dnaMap(rs), slots = primerSlots(rs), used = {}, n = 0, ALL = ['primer', 'plasmid', 'gblock', 'part', 'kitpart'];
    var empty = function (f) { var v = meta[f.id]; return v == null || String(v).trim() === ''; };
    var pr = []; if (slots.fwd) pr.push(slots.fwd); if (slots.rev) pr.push(slots.rev); fields.forEach(function (f) { if (dnaRole(f) === 'primer' && pr.indexOf(f) < 0) pr.push(f); });
    var tp = fields.filter(function (f) { return dnaRole(f) === 'template'; }), ex = fields.filter(function (f) { return f.type === 'dna'; });
    names.forEach(function (name) {
      var hits = lookupAll(name); if (!hits.length) return; var placed = false;
      function put(f, hit) { meta[f.id] = hit.name; m[f.id] = entryFrom(hit); used[f.id] = true; n++; placed = true; }
      for (var i = 0; i < ex.length && !placed; i++) { var f = ex[i]; if (used[f.id] || !empty(f)) continue; var allowed = Array.isArray(f.dna_types) && f.dna_types.length ? f.dna_types : ALL; var h = hits.filter(function (x) { return allowed.indexOf(x.type) >= 0; })[0]; if (h) put(f, h); }
      if (!placed) { var ph = hits.filter(function (x) { return x.type === 'primer'; })[0]; if (ph) for (var j = 0; j < pr.length && !placed; j++) if (!used[pr[j].id] && empty(pr[j])) put(pr[j], ph); }
      if (!placed) { var th = hits.filter(function (x) { return TEMPLATE_TYPES.indexOf(x.type) >= 0; })[0]; if (th) for (var k = 0; k < tp.length && !placed; k++) if (!used[tp[k].id] && empty(tp[k])) put(tp[k], th); }
    });
    if (n) { _saveRun(rs); repaintPanel(rs); try { ensureTm(rs); } catch (e) { /* the temperature panel catches up on its own */ } }
    return n;
  };
  window._spTmUse = function () {
    var rs = runNow(), r = rs && tmResult(rs), af = rs && annealField(rs); if (!r || r.ta == null || !af) return;
    rs.metadata[af.id] = r.ta; _saveRun(rs); repaintPanel(rs); ensureTm(rs);
  };

  var oField = _spRenderMetaField;
  _spRenderMetaField = function (f, values) {
    var h = oField(f, values), role = dnaRole(f); if (!role) return h; var rs = runNow();
    var tail = '<div class="sp-dna-row"><button type="button" class="sp-dna-btn" onclick="_spDnaPick(\'' + E(f.id) + '\')" title="Choose from your DNA manager">\uD83D\uDCDA ' + (role === 'primer' ? 'Choose a primer' : 'Choose the template') + '</button><span class="sp-dna-st" id="sp-dna-st-' + E(f.id) + '">' + (rs ? statusHtml(rs, f) : '') + '</span></div>';
    var i = h.lastIndexOf('</div>'); return i >= 0 ? h.slice(0, i) + tail + h.slice(i) : h + tail;
  };
  var oPanel = _spRenderMetaPanel;
  _spRenderMetaPanel = function (rs) {
    try { if (hasDna(rs)) { if (libReady()) { if (resolveAll(rs)) _saveRun(rs); } else ensureLib(); } } catch (e) { if (window.console) console.warn('protocol-dna:', e && e.message ? e.message : e); }
    var h = oPanel(rs);
    try { if (hasDna(rs)) { h += tmBoxHtml(rs); setTimeout(function () { ensureTm(rs); fetchPolys(); }, 0); } } catch (e) { if (window.console) console.warn('protocol-dna:', e && e.message ? e.message : e); }
    return h;
  };
  var oSet = _spMetaSet, timers = {};
  _spMetaSet = function (fieldId, value, inputType) {
    oSet(fieldId, value, inputType);
    try {
      var rs = runNow(); if (!rs) return; var f = fieldsOf(rs).filter(function (x) { return x.id === fieldId; })[0], pf = polyField(rs); if (!f) return;
      if (dnaRole(f) || (pf && pf.id === fieldId)) { clearTimeout(timers[fieldId]); timers[fieldId] = setTimeout(function () { if (dnaRole(f) && resolveField(rs, f)) _saveRun(rs); paintDna(rs); ensureTm(rs); }, 600); }
    } catch (e) { /* the value itself is already saved */ }
  };
  var oLog = _spRenderMetaForWorkflow;
  _spRenderMetaForWorkflow = function (rs) {
    var h = oLog(rs); if (!h) return h;
    try {
      var m = rs.metadata || {}, d = m.__dna || {}, bits = [], tm = m.__tm;
      if (tm && (tm.fwd != null || tm.rev != null)) {
        var p = []; if (tm.fwd != null) p.push('forward ' + (tm.fwd_name ? E(tm.fwd_name) + ' ' : '') + tm.fwd + ' \u00B0C'); if (tm.rev != null) p.push('reverse ' + (tm.rev_name ? E(tm.rev_name) + ' ' : '') + tm.rev + ' \u00B0C');
        if (tm.diff != null) p.push('difference ' + tm.diff + ' \u00B0C'); if (tm.ta != null) p.push('suggested annealing ' + tm.ta + ' \u00B0C');
        bits.push('<strong style="color:#6a5f52;">Tm (' + E(tm.poly || '') + '):</strong> ' + p.join(' \u00B7 '));
      }
      fieldsOf(rs).forEach(function (f) { var e = d[f.id]; if (e && dnaRole(f) === 'template') bits.push('<strong style="color:#6a5f52;">' + E(f.label || f.id) + ' from the DNA manager:</strong> ' + E(e.name) + ' (' + E(TYPE_NAME[e.type] || e.type) + (e.length ? ', ' + fmt(e.length) + ' bp' : '') + ')'); });
      if (bits.length) { var i = h.lastIndexOf('</div>'); h = h.slice(0, i) + '<div style="font-size:12px;line-height:1.7;margin-top:2px;">' + bits.join('<br>') + '</div>' + h.slice(i); }
    } catch (e) { /* the log keeps its normal content */ }
    return h;
  };
})();
/* END (protocol-dna) */

/* BEGIN (protocol-dna-field) */
(function () {
  var needs = ['_spRenderMetaField', '_spRenderMetaPanel', '_saveRun', '_spParseSchema'], missing = needs.filter(function (n) { return typeof window[n] !== 'function'; });
  if (missing.length) { if (window.console) console.warn('protocol-dna-field: not installed, missing ' + missing.join(', ')); return; }
  /* A metadata field of type "DNA manager" is drawn as a drop-down of the DNA manager's own lists (every entry, with or without a sequence),
     filtered to the kinds the protocol allows. The choice is kept as the entry's name (so the log and every other view show it like any field)
     plus run.metadata.__dna[field] = {type, id, name, ...}, which is what the "Open in DNA manager" link uses. */
  var ALL = ['primer', 'plasmid', 'gblock', 'part', 'kitpart'];
  var GROUP = { primer: 'Primers', plasmid: 'Plasmids', gblock: 'gBlocks', part: 'Parts', kitpart: 'Kit parts' };
  var ONE = { primer: 'primer', plasmid: 'plasmid', gblock: 'gBlock', part: 'part', kitpart: 'kit part' };
  var SRC = { primer: '/api/primers', plasmid: '/api/plasmids', gblock: '/api/gblocks', part: '/api/parts', kitpart: '/api/kit-parts' };
  var TABLE = { primer: 'primers', plasmid: 'plasmids', gblock: 'gblocks', part: 'parts', kitpart: 'kit_parts' };
  var FILTER_OVER = 25, TTL = 120000;
  function E(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function fmt(n) { return Number(n).toLocaleString(); }
  (function css() {
    if (document.getElementById('sp-dnaf-css')) return; var st = document.createElement('style'); st.id = 'sp-dnaf-css';
    st.textContent = '.sp-dnaf select,.sp-dnaf input[type=text]{width:100%;box-sizing:border-box;padding:5px 8px;border:1px solid #d5cec0;border-radius:4px;font-family:inherit;font-size:13px;background:#fff}' +
      '.sp-dnaf input[type=text]{margin-bottom:4px}.sp-dnaf-row{display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin-top:4px}' +
      '.sp-dnaf-btn{padding:3px 9px;font-size:11px;border:1px solid #8E44AD;color:#8E44AD;background:#fff;border-radius:4px;cursor:pointer;font-family:inherit}.sp-dnaf-btn:hover{background:#f6eefa}' +
      '.sp-dnaf-st{font-size:11px;color:#4a4139;line-height:1.5;flex:1 1 140px;min-width:0;overflow-wrap:anywhere}' +
      '@media (max-width:640px){.sp-dnaf select,.sp-dnaf input[type=text]{font-size:16px;min-height:36px}.sp-dnaf-btn{min-height:34px}}';
    document.head.appendChild(st);
  })();
  function run() { return typeof _scratchProtoRun !== 'undefined' ? _scratchProtoRun : null; }
  function fieldsOf(rs) { var s = _spParseSchema(rs && rs.protocol && rs.protocol.metadata_schema); return (s && s.fields) || []; }
  function typesOf(f) { var t = Array.isArray(f.dna_types) ? f.dna_types.filter(function (x) { return ALL.indexOf(x) >= 0; }) : []; return t.length ? t : ALL.slice(); }
  function dnaMap(rs) { if (!rs.metadata) rs.metadata = {}; if (!rs.metadata.__dna) rs.metadata.__dna = {}; return rs.metadata.__dna; }
  function nat(a, b) { return typeof _dnaNaturalCmp === 'function' ? _dnaNaturalCmp(String(a), String(b)) : (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0); }

  /* the DNA manager's lists, fetched when a field needs them and refreshed when they are older than two minutes */
  var CACHE = {}, STAMP = {}, BUSY = {}, FAILED = {};
  function sig(list) { return (list || []).map(function (x) { return x.id + ':' + x.name; }).join('|'); }
  function ensure(types) {
    types.forEach(function (t) {
      if (BUSY[t] || (CACHE[t] && Date.now() - (STAMP[t] || 0) < TTL)) return;
      BUSY[t] = 1;
      api('GET', SRC[t]).then(function (r) {
        var list = ((r && r.items) || []).map(function (x) { x.type = t; return x; }).sort(function (a, b) { return nat(a.name || '', b.name || '') || (a.id - b.id); });
        var changed = !CACHE[t] || sig(CACHE[t]) !== sig(list);
        CACHE[t] = list; STAMP[t] = Date.now(); delete BUSY[t]; delete FAILED[t];
        if (changed) refreshFields();
      }, function () { delete BUSY[t]; FAILED[t] = 1; STAMP[t] = Date.now(); if (!CACHE[t]) CACHE[t] = []; refreshFields(); });
    });
  }
  function itemsFor(types) { var out = []; types.forEach(function (t) { (CACHE[t] || []).forEach(function (x) { out.push(x); }); }); return out; }
  function entryOf(it) { return { type: it.type, id: it.id, name: it.name, seq: it.type === 'primer' ? String(it.sequence || '') : '', length: it.sequence ? String(it.sequence).length : (it.length || null) }; }
  function keyOf(x) { return x.type + ':' + x.id; }
  function findByKey(types, key) { var hit = null; itemsFor(types).forEach(function (x) { if (!hit && keyOf(x) === key) hit = x; }); return hit; }

  function selectedKey(rs, f, types) {
    var cur = rs.metadata && rs.metadata[f.id], name = cur == null ? '' : String(cur).trim(), e = rs.metadata && rs.metadata.__dna && rs.metadata.__dna[f.id];
    if (e && findByKey(types, e.type + ':' + e.id)) return e.type + ':' + e.id;
    if (name) { var hit = null; itemsFor(types).forEach(function (x) { if (!hit && String(x.name).toLowerCase() === name.toLowerCase()) hit = x; }); if (hit) return keyOf(hit); }
    return '';
  }
  function optionsHtml(types, selKey, orphan, q) {
    var items = itemsFor(types), lq = String(q || '').toLowerCase().trim(), grouped = types.length > 1, h = '<option value="">Choose from the DNA manager\u2026</option>';
    if (orphan) h += '<option value="__keep" selected>' + E(orphan) + ' (not in the DNA manager)</option>';
    types.forEach(function (t) {
      var rows = items.filter(function (x) { return x.type === t && (!lq || String(x.name).toLowerCase().indexOf(lq) >= 0 || keyOf(x) === selKey); });
      if (!rows.length) return;
      var o = rows.map(function (x) { return '<option value="' + E(keyOf(x)) + '"' + (keyOf(x) === selKey ? ' selected' : '') + '>' + E(x.name) + '</option>'; }).join('');
      h += grouped ? '<optgroup label="' + E(GROUP[t]) + '">' + o + '</optgroup>' : o;
    });
    return h;
  }
  function statusHtml(rs, f, types, selKey, orphan) {
    var it = selKey ? findByKey(types, selKey) : null, loading = types.some(function (t) { return BUSY[t] && !CACHE[t]; });
    if (it) {
      var bits = ['<b>' + E(it.name) + '</b>', E(ONE[it.type])];
      var n = it.sequence ? String(it.sequence).length : it.length; if (n) bits.push(fmt(n) + (it.type === 'primer' ? ' nt' : ' bp'));
      if (it.project) bits.push(E(it.project)); if (it.kit_name) bits.push(E(it.kit_name));
      return bits.join(' \u00B7 ');
    }
    if (loading) return '<span style="color:#8a7f72;">Loading your DNA manager\u2026</span>';
    if (types.some(function (t) { return FAILED[t]; }) && !itemsFor(types).length) return '<span style="color:#a85a0c;">Could not load the DNA manager just now.</span>';
    if (orphan) return '<span style="color:#8a7f72;">That name is not in your DNA manager any more (the name is kept).</span>';
    if (!itemsFor(types).length) return '<span style="color:#8a7f72;">Your DNA manager has no ' + types.map(function (t) { return GROUP[t].toLowerCase(); }).join(' or ') + ' yet.</span>';
    return '';
  }
  function render(f, values) {
    var rs = run() || { metadata: values }, types = typesOf(f); ensure(types);
    var cur = values[f.id], name = cur == null ? '' : String(cur).trim(), selKey = selectedKey(rs, f, types), orphan = (!selKey && name) ? name : '';
    var many = itemsFor(types).length > FILTER_OVER, id = E(f.id);
    return '<div class="sp-meta-field sp-dnaf" data-dnaf="' + id + '"><label>' + E(f.label || f.id) + '</label>' +
      '<div class="sp-dnaf-row"><button type="button" class="sp-dnaf-btn" onclick="_spDnaFPick(\'' + id + '\')">Choose from your DNA lists\u2026</button></div>' +
      '<select id="sp-dnaf-sel-' + id + '" style="display:none" aria-label="' + E(f.label || f.id) + '" onchange="_spDnaFSel(\'' + id + '\',this.value)">' + optionsHtml(types, selKey, orphan, '') + '</select>' +
      '<div class="sp-dnaf-row">' + (selKey ? '<button type="button" class="sp-dnaf-btn" onclick="_spDnaFOpen(\'' + id + '\')" title="Open this entry in the DNA manager">\u2197 Open in DNA manager</button>' : '') +
      '<div class="sp-dnaf-st">' + statusHtml(rs, f, types, selKey, orphan) + '</div></div></div>';
  }
  /* repaint only the DNA manager fields (the rest of the panel, and whatever is being typed in it, is left alone) */
  function refreshFields() {
    var rs = run(); if (!rs) return;
    Array.prototype.forEach.call(document.querySelectorAll('.sp-dnaf[data-dnaf]'), function (el) {
      var f = fieldsOf(rs).filter(function (x) { return x.id === el.getAttribute('data-dnaf'); })[0]; if (!f) return;
      var t = document.createElement('div'); t.innerHTML = render(f, rs.metadata || {}); if (t.firstChild) el.replaceWith(t.firstChild);
    });
  }
  function repaintPanel(rs) { var el = document.getElementById('sp-meta-panel'); if (el && run() === rs) el.innerHTML = _spRenderMetaPanel(rs); }
  function fieldById(rs, id) { return fieldsOf(rs).filter(function (x) { return x.id === id; })[0] || null; }

  window._spDnaFPick = function (fid) {
    var rs = run(); if (!rs) return; var f = fieldById(rs, fid); if (!f) return;
    if (typeof window._dlPick !== 'function') { if (typeof toast === 'function') toast('The DNA list is not available here', true); return; }
    window._dlPick({ title: 'Choose ' + (f.label || f.id), types: typesOf(f), multi: false, okLabel: 'Use', onPick: function (items) { var it = items[0]; if (it) window._spDnaFSel(fid, it.type + ':' + it.id); } });
  };
  window._spDnaFSel = function (fid, key) {
    var rs = run(); if (!rs) return; var f = fieldById(rs, fid); if (!f || f.type !== 'dna') return;
    if (key === '__keep') return;
    if (!rs.metadata) rs.metadata = {}; var m = dnaMap(rs);
    if (!key) { rs.metadata[fid] = ''; delete m[fid]; }
    else { var it = findByKey(typesOf(f), key); if (!it) return; rs.metadata[fid] = it.name; m[fid] = entryOf(it); }
    _saveRun(rs); repaintPanel(rs);
  };
  window._spDnaFFilter = function (fid, q) {
    var rs = run(); if (!rs) return; var f = fieldById(rs, fid), sel = document.getElementById('sp-dnaf-sel-' + fid); if (!f || !sel) return;
    var types = typesOf(f), selKey = selectedKey(rs, f, types), cur = rs.metadata[fid], name = cur == null ? '' : String(cur).trim();
    sel.innerHTML = optionsHtml(types, selKey, (!selKey && name) ? name : '', q);
  };
  window._spDnaFOpen = function (fid) {
    var rs = run(); if (!rs) return; var f = fieldById(rs, fid); if (!f) return;
    var it = findByKey(typesOf(f), selectedKey(rs, f, typesOf(f))); if (!it) return;
    if (typeof navigateWith !== 'function') { if (typeof toast === 'function') toast('Cannot open the DNA manager from here', true); return; }
    navigateWith('import_data', { dnaTable: TABLE[it.type], dnaId: it.id, dnaName: it.name });
  };

  var oField = _spRenderMetaField;
  _spRenderMetaField = function (f, values) {
    if (!f || f.type !== 'dna') return oField.apply(this, arguments);
    try { return render(f, values || {}); } catch (e) { if (window.console) console.warn('protocol-dna-field:', e && e.message ? e.message : e); return oField.apply(this, arguments); }
  };
})();
/* END (protocol-dna-field) */

/* BEGIN (scratch-runs-only) */
(function () {
  if (typeof renderScratch !== 'function' || typeof registerView !== 'function') { if (window.console) console.warn('scratch-runs-only: not installed, the Scratch Pad view was not found'); return; }
  /* The Scratch Pad is now "Protocol runs" (scratch-runs-only). Its page had two jobs: an inbox for quick notes / brain dumps / figures ("gets filed overnight", processed by the Enrich button) and the place
     protocol runs are carried out. The inbox is redundant now (the Workflow page does that job) and is taken off the page; the run workspace is untouched, and so is everything that opens it (Run on a protocol,
     Run a protocol on Workflow). Notes still waiting in the old inbox are NOT deleted: if there are any they stay listed, each with its x, under a short explanation. The Run-a-protocol picker is grouped
     like the other two (General / Project / One-off) when window._protoOrg exists. */
  function E(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function trim(el) {
    var area = el.querySelector('.scratch-area'); if (!area) return;
    var drop = false, pendingLabel = null;
    Array.prototype.slice.call(area.children).forEach(function (k) {
      if (k.classList && k.classList.contains('section-label')) {
        var t = (k.textContent || '').trim(); drop = /^(Quick note|Brain dump|Drop a figure)$/.test(t); if (/^Pending/.test(t)) pendingLabel = k;
      }
      if (drop) k.remove();
    });
    var intro = document.createElement('div'); intro.style.cssText = 'font-size:13px;color:var(--muted);margin:0 0 4px;line-height:1.5';
    intro.textContent = 'Protocol runs are carried out here. Start one below, or from the Workflow page (Run a protocol). A run you have open appears as a tab.';
    area.insertBefore(intro, area.firstChild);
    if (pendingLabel) {
      var note = document.createElement('div'); note.style.cssText = 'font-size:12px;color:#8a6d3b;background:#fdf5e6;border:1px solid #e8c27a;border-radius:5px;padding:6px 9px;margin:4px 0 6px;line-height:1.45';
      note.textContent = 'The quick-note inbox is retired (the Workflow page replaces it). These notes were never filed; read them, copy what you need into Workflow, then delete them with \u00d7.';
      pendingLabel.parentNode.insertBefore(note, pendingLabel.nextSibling);
    }
  }
  var o = renderScratch;
  var wrapped = async function (el) { var r = await o.apply(this, arguments); try { trim(el); } catch (e) { if (window.console) console.warn('scratch-runs-only:', e && e.message ? e.message : e); } return r; };
  renderScratch = wrapped; registerView('scratch', wrapped);       // the view table holds the function itself, and scratch.js also calls renderScratch by name
  if (typeof deleteScratch === 'function') {                         // deleting a note removed it but never redrew the page; on this page the note list is all that is left, so redraw
    var oDel = deleteScratch;
    deleteScratch = async function () { var r = await oDel.apply(this, arguments); try { if (S.view === 'scratch' && !_scratchProtoRun && typeof loadView === 'function') await loadView(); } catch (e) { /* the note is gone either way */ } return r; };
  }

  /* the picker: grouped like the Workflow one */
  var SC = 'all';
  function fill() {
    var sel = document.getElementById('sp-pk-sel'), O = window._protoOrg; if (!sel || !O) return;
    var q = ((document.getElementById('sp-pk-q') || {}).value || '').trim().toLowerCase(), list = S.protocols || [], keep = sel.value, secs = O.sections(list, SC, q);
    sel.innerHTML = secs.map(function (sc) { return '<optgroup label="' + E(sc.title) + '">' + sc.items.map(function (p) { return '<option value="' + p.id + '">' + E(p.title) + (O.scopeOf(p) === 'oneoff' && p.day && p.title.indexOf(O.dayLabel(p.day)) < 0 ? ' \u00b7 ' + E(O.dayLabel(p.day)) : '') + '</option>'; }).join('') + '</optgroup>'; }).join('') || '<option disabled>Nothing matches</option>';
    if (keep) sel.value = keep;
  }
  if (typeof spShowPicker === 'function' && typeof spPickerFilter === 'function') {
    var oShow = spShowPicker;
    spShowPicker = async function () {
      var r = await oShow.apply(this, arguments);
      try {
        var sel = document.getElementById('sp-pk-sel'), q = document.getElementById('sp-pk-q'), O = window._protoOrg; if (!sel || !q || !O) return r;
        sel.size = 7;
        if (!document.getElementById('sp-pk-scope')) {
          var s = document.createElement('select'); s.id = 'sp-pk-scope'; s.setAttribute('aria-label', 'Show protocols'); s.style.cssText = 'border:1px solid #d5cec0;border-radius:4px;background:#faf8f4;font-family:inherit;font-size:13px;padding:5px 6px;max-width:42%';
          var opts = O.scopeOptions(S.protocols || []); if (!opts.some(function (x) { return x[0] === SC; })) SC = 'all';
          s.innerHTML = opts.map(function (x) { return '<option value="' + E(x[0]) + '"' + (x[0] === SC ? ' selected' : '') + '>' + E(x[1]) + '</option>'; }).join('');
          s.onchange = function () { SC = s.value; fill(); }; q.parentNode.insertBefore(s, q.nextSibling);
        }
        fill();
      } catch (e) { if (window.console) console.warn('scratch-runs-only:', e && e.message ? e.message : e); }
      return r;
    };
    spPickerFilter = function () { try { fill(); } catch (e) { /* the list stays as it was */ } };
  }
})();
/* END (scratch-runs-only) */

/* BEGIN (protocol-groups-run) */
(function () {
  var need = ['_spRenderMetaField', '_spSeedMetadataFromSchema', '_spRenderMetaForWorkflow', '_spRenderMetaPanel', '_saveRun', '_spParseSchema'], missing = need.filter(function (n) { return typeof window[n] !== 'function'; });
  if (missing.length) { if (window.console) console.warn('protocol-groups-run: not installed, missing ' + missing.join(', ')); return; }
  /* Repeating groups in a protocol run (protocol-groups-run). The shared implementation is window._grp (protocols.js); this block plugs the run into it: where the repeats are kept (run.metadata[group id],
     saved with the run like every other field), how the panel is redrawn, which polymerase the Tm hint uses. A group is drawn in "Run details" as one card per repeat (add / duplicate / remove), a new run starts with
     one empty repeat (plus the boxes' defaults), and the workflow log gets one line per repeat. Wraps _spRenderMetaField, _spSeedMetadataFromSchema and _spRenderMetaForWorkflow. */
  function E(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function run() { return typeof _scratchProtoRun !== 'undefined' ? _scratchProtoRun : null; }
  function fieldsOf(rs) { var s = _spParseSchema(rs && rs.protocol && rs.protocol.metadata_schema); return (s && s.fields) || []; }
  function register() {
    var g = window._grp; if (!g || g.ctx.run) return;
    g.ctx.run = {
      get: function (gid) { var rs = run(); return rs && rs.metadata ? rs.metadata[gid] : null; },
      put: function (gid, rows) { var rs = run(); if (!rs) return; if (!rs.metadata) rs.metadata = {}; rs.metadata[gid] = rows; },
      field: function (gid) { var rs = run(); return rs ? (fieldsOf(rs).filter(function (f) { return f.id === gid && f.type === 'group'; })[0] || null) : null; },
      changed: function () { var rs = run(); if (rs) _saveRun(rs); },
      repaint: function () { var rs = run(), el = document.getElementById('sp-meta-panel'); if (rs && el) el.innerHTML = _spRenderMetaPanel(rs); },
      poly: function () {
        var rs = run(), m = (rs && rs.metadata) || {}; if (m.__tm_poly) return m.__tm_poly;
        var pf = rs && fieldsOf(rs).filter(function (f) { return f.type === 'text' && /polymerase/i.test((f.id || '') + ' ' + (f.label || '')); })[0]; if (pf && m[pf.id]) return String(m[pf.id]);
        try { return localStorage.getItem('sp_tm_poly') || ''; } catch (e) { return ''; }
      }
    };
  }
  var oField = _spRenderMetaField;
  _spRenderMetaField = function (f, values) {
    if (!f || f.type !== 'group' || !window._grp) return oField.apply(this, arguments);
    try { register(); return window._grp.render('run', f); } catch (e) { if (window.console) console.warn('protocol-groups-run:', e && e.message ? e.message : e); return oField.apply(this, arguments); }
  };
  var oSeed = _spSeedMetadataFromSchema;
  _spSeedMetadataFromSchema = function (raw) {
    var out = oSeed.apply(this, arguments);
    try { var s = _spParseSchema(raw); ((s && s.fields) || []).forEach(function (f) { if (f.type === 'group' && window._grp) out[f.id] = window._grp.seed(f); }); } catch (e) { /* the other defaults stay */ }
    return out;
  };
  var oLog = _spRenderMetaForWorkflow;
  _spRenderMetaForWorkflow = function (rs) {
    var groups = []; try { groups = fieldsOf(rs).filter(function (f) { return f.type === 'group'; }); } catch (e) { groups = []; }
    if (!groups.length || !window._grp) return oLog.apply(this, arguments);
    /* the original prints anything that is not a table as "label: value", which for a group would be [object Object]: give it the schema without the groups, then add the groups' own lines */
    var h = '';
    try {
      var s = _spParseSchema(rs.protocol.metadata_schema), rs2 = {}; for (var k in rs) rs2[k] = rs[k];
      rs2.protocol = {}; for (var k2 in rs.protocol) rs2.protocol[k2] = rs.protocol[k2]; rs2.protocol.metadata_schema = JSON.stringify({ fields: s.fields.filter(function (f) { return f.type !== 'group'; }) });
      h = oLog.call(this, rs2) || '';
    } catch (e) { h = ''; }
    var extra = ''; groups.forEach(function (f) { extra += window._grp.logHtml(f, (rs.metadata || {})[f.id]); });
    if (!extra) return h;
    if (!h) return '<div class="wf-block wf-proto-meta" style="margin:6px 0 8px;padding:8px 12px;background:#faf8f4;border-left:3px solid #5b7aa0;border-radius:0 4px 4px 0;font-family:inherit">' + extra + '</div>';
    var i = h.lastIndexOf('</div>'); return i >= 0 ? h.slice(0, i) + extra + h.slice(i) : h + extra;
  };
})();
/* END (protocol-groups-run) */
