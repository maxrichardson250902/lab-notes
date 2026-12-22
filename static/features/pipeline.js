/* ═══════════════════════════════════════════════════
   Pipeline — Experimental workflow graph editor
   ═══════════════════════════════════════════════════ */

(function () {

/* ── inject styles once ────────────────────────────── */
if (!document.getElementById('pl-css')) {
  var _css = document.createElement('style');
  _css.id = 'pl-css';
  _css.textContent = `
.pl-root { display: flex; height: calc(100% - 43px); overflow: hidden; }

/* ── sidebar ── */
.pl-sb {
  width: 268px; min-width: 268px;
  background: #faf8f4; border-right: 1px solid #d5cec0;
  display: flex; flex-direction: column; overflow: hidden;
}
.pl-sb-head {
  display: flex; align-items: center; justify-content: space-between;
  padding: 14px 14px 10px; border-bottom: 1px solid #e8e2d8; flex-shrink: 0;
}
.pl-sec { font-size: .67rem; font-weight: 700; letter-spacing: .14em; text-transform: uppercase; color: #8a7f72; }
.pl-ptitle-wrap { padding: 12px 14px 10px; border-bottom: 1px solid #e8e2d8; flex-shrink: 0; }
.pl-ptitle {
  font-size: .97rem; font-weight: 700; color: #4a4139;
  outline: none; border-radius: 4px; padding: 2px 5px; margin: -2px -5px;
  cursor: text; line-height: 1.35;
}
.pl-ptitle:hover { background: #f0ebe3; }
.pl-ptitle:focus { background: #f0ebe3; box-shadow: 0 0 0 2px #5b7a5e44; }
.pl-pdescr { font-size: .75rem; color: #8a7f72; margin-top: 4px; padding: 0 5px; }
.pl-step-lh {
  display: flex; align-items: center; justify-content: space-between;
  padding: 9px 14px 5px; flex-shrink: 0;
}
.pl-step-scroll { flex: 1; overflow-y: auto; padding: 0 8px 8px; }
.pl-sb-foot { padding: 10px 10px; border-top: 1px solid #e8e2d8; flex-shrink: 0; }

/* step cards */
.pl-scrd {
  background: #f5f1eb; border: 1px solid #d5cec0; border-radius: 7px;
  padding: 8px 10px; margin-bottom: 5px; cursor: pointer;
  transition: border-color .14s; position: relative;
}
.pl-scrd:hover { border-color: #b5aca0; }
.pl-scrd-sel { border-color: #5b7a5e !important; background: #edf2ed; }
.pl-scrd-done { opacity: .6; }
.pl-scrd-done .pl-sname { text-decoration: line-through; }
.pl-sname { font-size: .83rem; font-weight: 600; color: #4a4139; }
.pl-sproto { font-size: .7rem; color: #5b7a5e; margin-top: 2px; }
.pl-snotes { font-size: .7rem; color: #8a7f72; margin-top: 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.pl-sstatus { font-size: .62rem; font-weight: 600; margin-top: 3px; }
.pl-sstatus-done { color: #5b7a5e; }
.pl-sstatus-pending { color: #8a7f72; }
.pl-sbtns { position: absolute; top: 6px; right: 6px; display: none; gap: 2px; }
.pl-scrd:hover .pl-sbtns { display: flex; }

/* step form */
.pl-sform {
  margin: 4px 8px 8px; background: #f0ebe3; border: 1px solid #d5cec0;
  border-radius: 8px; padding: 12px; flex-shrink: 0;
}
.pl-ftitle { font-size: .65rem; font-weight: 700; letter-spacing: .1em; text-transform: uppercase; color: #8a7f72; margin-bottom: 8px; }

/* new pipeline form */
.pl-new-form { padding: 10px 12px; background: #f0ebe3; border-bottom: 1px solid #d5cec0; flex-shrink: 0; }
.pl-list { flex: 1; overflow-y: auto; padding: 8px; }
.pl-pcrd {
  background: #f5f1eb; border: 1px solid #d5cec0; border-radius: 7px;
  padding: 10px 12px; margin-bottom: 6px; cursor: pointer;
  transition: border-color .14s, box-shadow .14s;
}
.pl-pcrd:hover { border-color: #5b7a5e; box-shadow: 0 2px 7px rgba(0,0,0,.07); }
.pl-pname { font-size: .89rem; font-weight: 600; color: #4a4139; }
.pl-pdesc { font-size: .74rem; color: #8a7f72; margin-top: 3px; }

.pl-empty { padding: 28px 16px; text-align: center; color: #8a7f72; font-size: .81rem; line-height: 1.65; }
.pl-empty-sm { padding: 12px 4px; text-align: center; color: #8a7f72; font-size: .76rem; }

/* inputs */
.pl-inp {
  width: 100%; box-sizing: border-box;
  background: #faf8f4; border: 1px solid #d5cec0; border-radius: 5px;
  padding: 6px 8px; font-size: .81rem; color: #4a4139;
  font-family: inherit; outline: none; margin-bottom: 5px; display: block;
}
.pl-inp:focus { border-color: #5b7a5e; }
.pl-ta { resize: vertical; min-height: 50px; }
.pl-sel { cursor: pointer; }

/* buttons */
.pl-btn {
  padding: 5px 11px; border-radius: 5px; font-size: .76rem; font-family: inherit;
  border: 1px solid #d5cec0; background: #faf8f4; color: #4a4139;
  cursor: pointer; transition: background .12s, border-color .12s; white-space: nowrap;
}
.pl-btn:hover { background: #f0ebe3; }
.pl-btn-sm { padding: 3px 8px; font-size: .71rem; }
.pl-btn-p { background: #5b7a5e; border-color: #5b7a5e; color: #fff; }
.pl-btn-p:hover { background: #4a6a4d; }
.pl-btn-on { background: #5b7a5e; border-color: #5b7a5e; color: #fff; }
.pl-btn-on:hover { background: #4a6a4d; }
.pl-btn-del { background: transparent; border-color: #c0796a; color: #c0796a; width: 100%; }
.pl-btn-del:hover { background: #c0796a18; }
.pl-btn-sync { background: transparent; border-color: #5b7a5e; color: #5b7a5e; width: 100%; margin-bottom: 6px; }
.pl-btn-sync:hover { background: #5b7a5e14; }
.pl-btn-back { color: #8a7f72; font-size: .74rem; padding: 3px 8px; }
.pl-row-btns { display: flex; gap: 6px; margin-top: 4px; }
.pl-ibtn { background: none; border: none; cursor: pointer; padding: 2px 4px; font-size: .78rem; color: #8a7f72; border-radius: 3px; }
.pl-ibtn:hover { background: #d5cec0; color: #4a4139; }
.pl-ibtn-d:hover { background: #c0796a22; color: #c0796a; }

/* ── canvas ── */
.pl-cv {
  flex: 1; display: flex; flex-direction: column; overflow: hidden;
  background-color: #ede8df;
  background-image: radial-gradient(circle, #c2b9ad 1px, transparent 1px);
  background-size: 22px 22px;
}
.pl-cv-empty {
  flex: 1; display: flex; align-items: center; justify-content: center;
  background-color: #ede8df;
  background-image: radial-gradient(circle, #c2b9ad 1px, transparent 1px);
  background-size: 22px 22px;
}
.pl-cv-hint { color: #8a7f72; font-size: .87rem; }
.pl-toolbar {
  padding: 8px 12px; display: flex; align-items: center; gap: 10px;
  background: #faf8f4; border-bottom: 1px solid #d5cec0;
  height: 42px; box-sizing: border-box; flex-shrink: 0;
}
.pl-hint { font-size: .74rem; color: #8a7f72; }
.pl-svg { flex: 1; width: 100%; display: block; cursor: default; user-select: none; }

/* ── SVG elements ── */
.pl-node { cursor: grab; }
.pl-ncm { cursor: crosshair; }
.pl-nbg {
  fill: #faf8f4; stroke: #ccc5bb; stroke-width: 1.5;
  filter: drop-shadow(0 1px 4px rgba(0,0,0,.11));
}
.pl-ns .pl-nbg { stroke: #5b7a5e; stroke-width: 2; fill: #edf2ed; }
.pl-ncs .pl-nbg { stroke: #5b7a5e; stroke-width: 2.5; fill: #e4ede4; }
.pl-ncm:hover .pl-nbg { stroke: #8aaa8a; }
.pl-ndone .pl-nbg { fill: #d4e6d6; stroke: #5b7a5e; stroke-width: 1.5; }
.pl-ndone .pl-nlbl { fill: #3a5a3d; }
.pl-nlbl { font-size: 13px; font-weight: 600; fill: #4a4139; pointer-events: none; }
.pl-nproto { font-size: 10.5px; fill: #5b7a5e; pointer-events: none; }
.pl-nnotes { font-size: 10.5px; fill: #8a7f72; pointer-events: none; }
.pl-ncheck { font-size: 11px; fill: #5b7a5e; pointer-events: none; }
.pl-edge { fill: none; stroke: #bfb8ae; stroke-width: 2; cursor: pointer; }
.pl-edge:hover { stroke: #c07060; stroke-width: 2.5; }
.pl-eprev {
  fill: none; stroke: #5b7a5e; stroke-width: 2;
  stroke-dasharray: 7,4; pointer-events: none;
  animation: pldash .65s linear infinite;
}
@keyframes pldash { to { stroke-dashoffset: -22; } }
.pl-hdl { fill: #5b7a5e; stroke: #faf8f4; stroke-width: 2.5; cursor: crosshair; }
.pl-hdl:hover { fill: #4a6a4d; }

/* ── pipeline tabs ── */
.pl-tabs {
  display: flex; gap: 0; border-bottom: 1px solid #d5cec0;
  background: #faf8f4; flex-shrink: 0; padding: 0 16px;
}
.pl-tab {
  padding: 10px 18px; font-size: .81rem; font-weight: 600; color: #8a7f72;
  cursor: pointer; border-bottom: 2px solid transparent;
  transition: color .15s, border-color .15s; background: none; border-top: none;
  border-left: none; border-right: none; font-family: inherit;
}
.pl-tab:hover { color: #4a4139; }
.pl-tab-on { color: #5b7a5e; border-bottom-color: #5b7a5e; }
`;
  document.head.appendChild(_css);
}

/* ═══════════════ STATE ═══════════════ */
var PL = {
  pipelines: [], current: null, protocols: [],
  selectedStep: null, connectMode: false, connectFrom: null,
  editing: null,
  editForm: { name: '', notes: '', protocol_id: '' },
  newForm: { name: '', description: '' },
  showNew: false,
  pan: { x: 40, y: 40 },
  dragging: null,   // { id, ox, oy, sx, sy }
  panning:  null,   // { ox, oy, px, py }
  dragged:  false,
  mouse:    { x: 0, y: 0 },
};

var NW = 164, NH = 62;   // node width / height
var _plEl = null;

/* ═══════════════ HELPERS ═══════════════ */
function plProto(id) {
  return PL.protocols.find(function (p) { return p.id === id; }) || null;
}
function plStep(id) {
  return PL.current
    ? PL.current.steps.find(function (s) { return s.id === id; }) || null
    : null;
}
function trunc(str, n) {
  return str && str.length > n ? str.substring(0, n - 1) + '\u2026' : (str || '');
}
function isDone(s) {
  return s && (s.status === 'done');
}
function bezier(from, to) {
  var x1 = from.pos_x + NW, y1 = from.pos_y + NH / 2;
  var x2 = to.pos_x,        y2 = to.pos_y  + NH / 2;
  var cx = Math.max(55, Math.abs(x2 - x1) * 0.44);
  return 'M' + x1 + ',' + y1 +
         ' C' + (x1 + cx) + ',' + y1 +
         ' '  + (x2 - cx) + ',' + y2 +
         ' '  + x2        + ',' + y2;
}
function autoPos() {
  var ss = PL.current ? PL.current.steps : [];
  if (!ss.length) return { x: 80, y: 120 };
  var maxX = Math.max.apply(null, ss.map(function (s) { return s.pos_x; }));
  var avgY = ss.reduce(function (a, s) { return a + s.pos_y; }, 0) / ss.length;
  return { x: maxX + NW + 70, y: Math.round(avgY) };
}
function worldPt(svg, worldEl, e) {
  var pt = svg.createSVGPoint();
  pt.x = e.clientX; pt.y = e.clientY;
  return pt.matrixTransform(worldEl.getScreenCTM().inverse());
}

/* ═══════════════ NODE HTML ═══════════════ */
function plNodeHtml(s) {
  var sel  = PL.selectedStep === s.id;
  var csrc = PL.connectFrom  === s.id;
  var done = isDone(s);
  var cls  = 'pl-node' + (sel ? ' pl-ns' : '') + (csrc ? ' pl-ncs' : '') + (done ? ' pl-ndone' : '') + (PL.connectMode ? ' pl-ncm' : '');
  var h = '<g class="' + cls + '" data-sid="' + s.id + '" transform="translate(' + s.pos_x + ',' + s.pos_y + ')">';
  h += '<rect class="pl-nbg" width="' + NW + '" height="' + NH + '" rx="8"/>';
  if (done) {
    h += '<text class="pl-ncheck" x="' + (NW - 18) + '" y="16">\u2713</text>';
  }
  h += '<text class="pl-nlbl" x="12" y="26">' + esc(trunc(s.name, 17)) + '</text>';
  var pr = plProto(s.protocol_id);
  if (pr) {
    h += '<text class="pl-nproto" x="12" y="45">\u2B21 ' + esc(trunc(pr.title, 20)) + '</text>';
  } else if (s.notes) {
    h += '<text class="pl-nnotes" x="12" y="45">' + esc(trunc(s.notes, 22)) + '</text>';
  }
  if (PL.connectMode && !PL.connectFrom) {
    h += '<circle class="pl-hdl" cx="' + NW + '" cy="' + (NH / 2) + '" r="6" data-sid="' + s.id + '"/>';
  }
  h += '</g>';
  return h;
}

/* ═══════════════ DRAW ═══════════════ */
function plDraw() {
  if (!_plEl) return;
  var tabs = '<div class="pl-tabs">' +
    '<button class="pl-tab pl-tab-on">Pipelines</button>' +
    '<button class="pl-tab" onclick="setView(\x27plan_converter\x27)">Plan \u2192 Pipeline</button>' +
    '</div>';
  _plEl.innerHTML = tabs + '<div class="pl-root">' + plSidebar() + plCanvas() + '</div>';
  plBind();
  // Render Papers references into the selected step's placeholder (if any).
  // Guarded on the papers feature being loaded so pipeline still works
  // without it.
  if (PL.selectedStep !== null && typeof window.papersRenderReferencesInto === 'function') {
    var refBox = document.getElementById('pl-refs-' + PL.selectedStep);
    if (refBox) {
      window.papersRenderReferencesInto(refBox, 'pipeline_step', String(PL.selectedStep), {compact: true});
    }
  }
}

/* ── sidebar ── */
function plSidebar() {
  return PL.current ? plSbPipeline() : plSbList();
}

function plSbList() {
  var h = '<div class="pl-sb">';
  h += '<div class="pl-sb-head"><span class="pl-sec">Pipelines</span>';
  h += '<button class="pl-btn pl-btn-sm" onclick="plShowNew()">+ New</button></div>';
  if (PL.showNew) {
    h += '<div class="pl-new-form">';
    h += '<input id="pl-nn" class="pl-inp" placeholder="Pipeline name" value="' + esc(PL.newForm.name) + '">';
    h += '<textarea id="pl-nd" class="pl-inp pl-ta" placeholder="Description (optional)">' + esc(PL.newForm.description) + '</textarea>';
    h += '<div class="pl-row-btns">';
    h += '<button class="pl-btn pl-btn-p" onclick="plCreate()">Create</button>';
    h += '<button class="pl-btn" onclick="plHideNew()">Cancel</button>';
    h += '</div></div>';
  }
  if (!PL.pipelines.length) {
    h += '<div class="pl-empty">No pipelines yet.<br>Create one to start mapping<br>your experimental workflows.</div>';
  } else {
    h += '<div class="pl-list">';
    PL.pipelines.forEach(function (p) {
      h += '<div class="pl-pcrd" onclick="plOpen(' + p.id + ')">';
      h += '<div class="pl-pname">' + esc(p.name) + '</div>';
      if (p.description) h += '<div class="pl-pdesc">' + esc(p.description) + '</div>';
      h += '</div>';
    });
    h += '</div>';
  }
  h += '</div>';
  return h;
}

function plSbPipeline() {
  var c = PL.current;
  var doneCount = c.steps.filter(isDone).length;
  var totalCount = c.steps.length;
  var h = '<div class="pl-sb">';
  h += '<div class="pl-sb-head">';
  h += '<button class="pl-btn pl-btn-back" onclick="plClose()">\u2190 Back</button>';
  if (totalCount > 0) {
    h += '<span style="font-size:.68rem;color:#8a7f72">' + doneCount + '/' + totalCount + ' done</span>';
  }
  h += '</div>';
  h += '<div class="pl-ptitle-wrap">';
  h += '<div contenteditable="true" id="pl-ptitle" class="pl-ptitle" onblur="plSaveTitle(this)">' + esc(c.pipeline.name) + '</div>';
  if (c.pipeline.description) h += '<div class="pl-pdescr">' + esc(c.pipeline.description) + '</div>';
  h += '</div>';
  h += '<div class="pl-step-lh">';
  h += '<span class="pl-sec">Steps</span>';
  h += '<button class="pl-btn pl-btn-sm" onclick="plAddStep()">+ Add</button>';
  h += '</div>';
  if (PL.editing !== null) h += plStepForm();
  h += '<div class="pl-step-scroll">';
  if (!c.steps.length) {
    h += '<div class="pl-empty-sm">No steps yet. Add one to begin.</div>';
  } else {
    c.steps.forEach(function (s) {
      var sel = PL.selectedStep === s.id;
      var done = isDone(s);
      h += '<div class="pl-scrd' + (sel ? ' pl-scrd-sel' : '') + (done ? ' pl-scrd-done' : '') + '" onclick="plSelStep(' + s.id + ')">';
      h += '<div class="pl-sname">' + (done ? '\u2713 ' : '') + esc(s.name) + '</div>';
      var pr = plProto(s.protocol_id);
      if (pr) h += '<div class="pl-sproto">\u2B21 ' + esc(pr.title) + '</div>';
      if (s.notes) h += '<div class="pl-snotes">' + esc(s.notes) + '</div>';
      h += '<div class="pl-sbtns">';
      h += '<button class="pl-ibtn" onclick="event.stopPropagation();plEditStep(' + s.id + ')" title="Edit">\u270E</button>';
      h += '<button class="pl-ibtn pl-ibtn-d" onclick="event.stopPropagation();plDelStep(' + s.id + ')" title="Delete">\u2715</button>';
      h += '</div>';
      // Papers references — only for the selected step, and only when the
      // papers feature is loaded. Placeholder div; the papers helper renders
      // into it after the DOM is inserted (wired in plDraw below).
      if (sel) {
        h += '<div class="pl-step-refs" id="pl-refs-' + s.id + '" onclick="event.stopPropagation()"></div>';
      }
      h += '</div>';
    });
  }
  h += '</div>';
  h += '<div class="pl-sb-foot">';
  h += '<button class="pl-btn pl-btn-sync" onclick="plSyncReminders()">\u21BB Push to Reminders</button>';
  h += '<button class="pl-btn pl-btn-del" onclick="plDelPipeline()">Delete Pipeline</button>';
  h += '</div>';
  h += '</div>';
  return h;
}

function plStepForm() {
  var isNew = PL.editing === 'new';
  var h = '<div class="pl-sform">';
  h += '<div class="pl-ftitle">' + (isNew ? 'New Step' : 'Edit Step') + '</div>';
  h += '<input id="pl-sn" class="pl-inp" placeholder="Step name" value="' + esc(PL.editForm.name) + '">';
  h += '<textarea id="pl-sno" class="pl-inp pl-ta" placeholder="Notes (optional)">' + esc(PL.editForm.notes) + '</textarea>';
  h += '<select id="pl-sp" class="pl-inp pl-sel">';
  h += '<option value="">No protocol linked</option>';
  PL.protocols.forEach(function (p) {
    var sel = String(PL.editForm.protocol_id) === String(p.id) ? ' selected' : '';
    h += '<option value="' + p.id + '"' + sel + '>' + esc(p.title) + '</option>';
  });
  h += '</select>';
  h += '<div class="pl-row-btns">';
  h += '<button class="pl-btn pl-btn-p" onclick="plSaveStep()">Save</button>';
  h += '<button class="pl-btn" onclick="plCancelEdit()">Cancel</button>';
  h += '</div></div>';
  return h;
}

/* ── canvas ── */
function plCanvas() {
  if (!PL.current) {
    return '<div class="pl-cv-empty"><div class="pl-cv-hint">\u2190 Select a pipeline to view its graph</div></div>';
  }
  var c = PL.current;
  var h = '<div class="pl-cv">';

  /* toolbar */
  h += '<div class="pl-toolbar">';
  if (PL.connectMode) {
    h += '<button class="pl-btn pl-btn-on" onclick="plTogConn()">\u2715 Cancel</button>';
    h += '<span class="pl-hint">' + (PL.connectFrom ? 'Now click the destination step' : 'Click the source step') + '</span>';
  } else {
    h += '<button class="pl-btn" onclick="plTogConn()">\u219D Connect Steps</button>';
    h += '<span class="pl-hint">Drag nodes to reposition \u00B7 Click edges to remove</span>';
  }
  h += '</div>';

  /* SVG */
  h += '<svg class="pl-svg" id="pl-svg">';
  h += '<defs>';
  h += '<marker id="arr" markerWidth="9" markerHeight="9" refX="8" refY="3.5" orient="auto">';
  h += '<path d="M0,0 L0,7 L9,3.5 z" fill="#b5aca0"/></marker>';
  h += '<marker id="arr-hi" markerWidth="9" markerHeight="9" refX="8" refY="3.5" orient="auto">';
  h += '<path d="M0,0 L0,7 L9,3.5 z" fill="#5b7a5e"/></marker>';
  h += '</defs>';

  h += '<g id="pl-world" transform="translate(' + PL.pan.x + ',' + PL.pan.y + ')">';

  /* edges */
  h += '<g id="pl-edges">';
  c.edges.forEach(function (e) {
    var f = plStep(e.from_step), t = plStep(e.to_step);
    if (!f || !t) return;
    h += '<path class="pl-edge" d="' + bezier(f, t) + '" data-eid="' + e.id + '" marker-end="url(#arr)"/>';
  });
  h += '</g>';

  /* preview edge while connecting */
  if (PL.connectMode && PL.connectFrom) {
    var src = plStep(PL.connectFrom);
    if (src) {
      var x1 = src.pos_x + NW, y1 = src.pos_y + NH / 2;
      var x2 = PL.mouse.x,     y2 = PL.mouse.y;
      var cx = Math.max(40, Math.abs(x2 - x1) * 0.4);
      h += '<path class="pl-eprev" d="M' + x1 + ',' + y1 +
           ' C' + (x1 + cx) + ',' + y1 +
           ' ' + (x2 - cx) + ',' + y2 +
           ' ' + x2 + ',' + y2 + '" marker-end="url(#arr-hi)"/>';
    }
  }

  /* nodes */
  h += '<g id="pl-nodes">';
  c.steps.forEach(function (s) {
    h += plNodeHtml(s);
  });
  h += '</g>';
  h += '</g>'; /* world */
  h += '</svg></div>';
  return h;
}

/* ═══════════════ FAST REDRAW (graph only, no sidebar) ═══════════════ */
function plRedrGraph() {
  var world = document.getElementById('pl-world');
  if (!world || !PL.current) return;

  /* edges */
  var eEl = document.getElementById('pl-edges');
  if (eEl) {
    var eh = '';
    PL.current.edges.forEach(function (e) {
      var f = plStep(e.from_step), t = plStep(e.to_step);
      if (!f || !t) return;
      eh += '<path class="pl-edge" d="' + bezier(f, t) + '" data-eid="' + e.id + '" marker-end="url(#arr)"/>';
    });
    eEl.innerHTML = eh;
  }

  /* preview edge */
  var prev = world.querySelector('.pl-eprev');
  if (prev) prev.remove();
  if (PL.connectMode && PL.connectFrom) {
    var src = plStep(PL.connectFrom);
    if (src) {
      var x1 = src.pos_x + NW, y1 = src.pos_y + NH / 2;
      var x2 = PL.mouse.x, y2 = PL.mouse.y;
      var cx = Math.max(40, Math.abs(x2 - x1) * 0.4);
      var p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      p.setAttribute('class', 'pl-eprev');
      p.setAttribute('d', 'M' + x1 + ',' + y1 + ' C' + (x1 + cx) + ',' + y1 + ' ' + (x2 - cx) + ',' + y2 + ' ' + x2 + ',' + y2);
      p.setAttribute('marker-end', 'url(#arr-hi)');
      world.insertBefore(p, document.getElementById('pl-nodes'));
    }
  }

  /* nodes */
  var nEl = document.getElementById('pl-nodes');
  if (nEl) {
    var nh = '';
    PL.current.steps.forEach(function (s) {
      nh += plNodeHtml(s);
    });
    nEl.innerHTML = nh;
  }

  world.setAttribute('transform', 'translate(' + PL.pan.x + ',' + PL.pan.y + ')');
}

/* ═══════════════ EVENT BINDING ═══════════════ */
function plKeydown(e) {
  if (e.key === 'Escape' && PL.connectMode) {
    PL.connectMode = false; PL.connectFrom = null;
    plDraw();
  }
}

function plBind() {
  document.removeEventListener('keydown', plKeydown);
  var svg = document.getElementById('pl-svg');
  if (!svg) return;
  document.addEventListener('keydown', plKeydown);

  /* mousemove: drag node, pan, preview edge */
  svg.addEventListener('mousemove', function (e) {
    var world = document.getElementById('pl-world');
    if (!world) return;
    var wp = worldPt(svg, world, e);
    PL.mouse = { x: wp.x, y: wp.y };

    if (PL.dragging) {
      PL.dragged = true;
      var s = plStep(PL.dragging.id);
      if (s) {
        s.pos_x = PL.dragging.sx + (wp.x - PL.dragging.ox);
        s.pos_y = PL.dragging.sy + (wp.y - PL.dragging.oy);
      }
      plRedrGraph();
    } else if (PL.panning) {
      PL.dragged = true;
      PL.pan.x = PL.panning.px + (e.clientX - PL.panning.ox);
      PL.pan.y = PL.panning.py + (e.clientY - PL.panning.oy);
      var w2 = document.getElementById('pl-world');
      if (w2) w2.setAttribute('transform', 'translate(' + PL.pan.x + ',' + PL.pan.y + ')');
    } else if (PL.connectMode && PL.connectFrom) {
      plRedrGraph();
    }
  });

  /* mouseup: save position after drag */
  svg.addEventListener('mouseup', function () {
    if (PL.dragging) {
      var s = plStep(PL.dragging.id);
      if (s && PL.dragged) {
        var pid = PL.current.pipeline.id;
        api('PATCH', '/api/pipelines/' + pid + '/steps/' + s.id + '/pos',
            { pos_x: s.pos_x, pos_y: s.pos_y }).catch(function () {});
      }
      PL.dragging = null;
    }
    PL.panning = null;
  });
  /* also catch mouseup outside svg */
  document.addEventListener('mouseup', function () {
    if (PL.dragging) { PL.dragging = null; }
    PL.panning = null;
  }, { once: false });

  /* mousedown: start drag or pan */
  svg.addEventListener('mousedown', function (e) {
    PL.dragged = false;
    var hdl  = e.target.closest('.pl-hdl');
    var node = e.target.closest('[data-sid]');
    var world = document.getElementById('pl-world');

    /* handle click in connect mode */
    if (hdl && PL.connectMode && !PL.connectFrom) {
      PL.connectFrom = parseInt(hdl.dataset.sid);
      plRedrGraph();
      e.stopPropagation(); return;
    }

    /* start node drag (not in connect mode) */
    if (node && !PL.connectMode) {
      var sid = parseInt(node.dataset.sid);
      var s = plStep(sid);
      if (!s) return;
      var wp = worldPt(svg, world, e);
      PL.dragging = { id: sid, ox: wp.x, oy: wp.y, sx: s.pos_x, sy: s.pos_y };
      e.preventDefault(); e.stopPropagation(); return;
    }

    /* pan on empty background */
    if (!node) {
      PL.panning = { ox: e.clientX, oy: e.clientY, px: PL.pan.x, py: PL.pan.y };
    }
  });

  /* click: connect / select / delete edge */
  svg.addEventListener('click', function (e) {
    if (PL.dragged) return;

    var node = e.target.closest('[data-sid]');
    var edge = e.target.closest('.pl-edge');

    if (PL.connectMode) {
      if (node) {
        var sid = parseInt(node.dataset.sid);
        if (!PL.connectFrom) {
          PL.connectFrom = sid; plRedrGraph();
        } else if (PL.connectFrom !== sid) {
          var pid = PL.current.pipeline.id;
          api('POST', '/api/pipelines/' + pid + '/edges',
              { from_step: PL.connectFrom, to_step: sid })
            .then(function (edge) {
              var exists = PL.current.edges.find(function (x) { return x.id === edge.id; });
              if (!exists) PL.current.edges.push(edge);
              PL.connectFrom = null; PL.connectMode = false;
              plDraw(); toast('Connection added');
            }).catch(function () { toast('Failed', true); });
        }
      }
      return;
    }

    if (edge) {
      var eid = parseInt(edge.dataset.eid);
      if (confirm('Remove this connection?')) {
        var pid2 = PL.current.pipeline.id;
        api('DELETE', '/api/pipelines/' + pid2 + '/edges/' + eid).then(function () {
          PL.current.edges = PL.current.edges.filter(function (x) { return x.id !== eid; });
          plRedrGraph(); toast('Connection removed');
        });
      }
      return;
    }

    if (node) {
      var sid2 = parseInt(node.dataset.sid);
      PL.selectedStep = PL.selectedStep === sid2 ? null : sid2;
      plDraw(); return;
    }

    /* click on empty canvas — deselect */
    if (PL.selectedStep !== null) {
      PL.selectedStep = null; plDraw();
    }
  });
}

/* ═══════════════ ACTIONS ═══════════════ */
function plShowNew() {
  PL.showNew = true; PL.newForm = { name: '', description: '' };
  plDraw(); setTimeout(function () { var e = document.getElementById('pl-nn'); if (e) e.focus(); }, 0);
}
function plHideNew() { PL.showNew = false; plDraw(); }

async function plCreate() {
  var n = (document.getElementById('pl-nn').value || '').trim();
  var d = (document.getElementById('pl-nd').value || '').trim();
  if (!n) { toast('Name required', true); return; }
  var p = await api('POST', '/api/pipelines', { name: n, description: d });
  PL.pipelines.unshift(p);
  PL.showNew = false;
  await plOpen(p.id);
}

async function plOpen(id) {
  var data = await api('GET', '/api/pipelines/' + id);
  PL.current = data;
  PL.selectedStep = null; PL.connectMode = false; PL.connectFrom = null;
  PL.editing = null; PL.pan = { x: 40, y: 40 };
  plDraw();
}

async function plClose() {
  var d = await api('GET', '/api/pipelines');
  PL.pipelines = d.items || [];
  PL.current = null; PL.selectedStep = null; PL.connectMode = false;
  PL.connectFrom = null; PL.editing = null;
  document.removeEventListener('keydown', plKeydown);
  plDraw();
}

async function plDelPipeline() {
  if (!confirm('Delete this pipeline and all its steps?')) return;
  await api('DELETE', '/api/pipelines/' + PL.current.pipeline.id);
  toast('Pipeline deleted');
  plClose();
}

async function plSaveTitle(el) {
  var n = el.textContent.trim();
  if (!n) { el.textContent = PL.current.pipeline.name; return; }
  if (n === PL.current.pipeline.name) return;
  var p = await api('PUT', '/api/pipelines/' + PL.current.pipeline.id,
    { name: n, description: PL.current.pipeline.description });
  PL.current.pipeline = p;
  var i = PL.pipelines.findIndex(function (x) { return x.id === p.id; });
  if (i !== -1) PL.pipelines[i] = p;
  toast('Saved');
}

function plSelStep(id) {
  PL.selectedStep = PL.selectedStep === id ? null : id;
  plDraw();
}

function plAddStep() {
  PL.editing = 'new'; PL.editForm = { name: '', notes: '', protocol_id: '' };
  plDraw(); setTimeout(function () { var e = document.getElementById('pl-sn'); if (e) e.focus(); }, 0);
}

function plEditStep(id) {
  var s = plStep(id); if (!s) return;
  PL.editing = id; PL.editForm = { name: s.name, notes: s.notes, protocol_id: s.protocol_id || '' };
  plDraw(); setTimeout(function () { var e = document.getElementById('pl-sn'); if (e) e.focus(); }, 0);
}

function plCancelEdit() { PL.editing = null; plDraw(); }

async function plSaveStep() {
  var n  = (document.getElementById('pl-sn').value  || '').trim();
  var no = (document.getElementById('pl-sno').value || '').trim();
  var pv = document.getElementById('pl-sp').value;
  var protoId = pv ? parseInt(pv) : null;
  if (!n) { toast('Name required', true); return; }
  var pid = PL.current.pipeline.id;

  if (PL.editing === 'new') {
    var pos = autoPos();
    var s = await api('POST', '/api/pipelines/' + pid + '/steps',
      { name: n, notes: no, protocol_id: protoId, pos_x: pos.x, pos_y: pos.y });
    PL.current.steps.push(s);
    PL.editing = null; PL.selectedStep = s.id;
    toast('Step added');
  } else {
    var ex = plStep(PL.editing);
    var s2 = await api('PUT', '/api/pipelines/' + pid + '/steps/' + PL.editing,
      { name: n, notes: no, protocol_id: protoId, pos_x: ex.pos_x, pos_y: ex.pos_y });
    var i = PL.current.steps.findIndex(function (x) { return x.id === s2.id; });
    if (i !== -1) PL.current.steps[i] = s2;
    PL.editing = null; toast('Step updated');
  }
  plDraw();
}

async function plDelStep(id) {
  if (!confirm('Delete this step? Its connections will also be removed.')) return;
  var pid = PL.current.pipeline.id;
  await api('DELETE', '/api/pipelines/' + pid + '/steps/' + id);
  PL.current.steps = PL.current.steps.filter(function (s) { return s.id !== id; });
  PL.current.edges = PL.current.edges.filter(function (e) { return e.from_step !== id && e.to_step !== id; });
  if (PL.selectedStep === id) PL.selectedStep = null;
  toast('Step deleted'); plDraw();
}

function plTogConn() {
  PL.connectMode = !PL.connectMode; PL.connectFrom = null;
  plDraw();
}

async function plSyncReminders() {
  if (!PL.current) return;
  var pid = PL.current.pipeline.id;
  var res = await api('POST', '/api/pipelines/' + pid + '/sync-reminders');
  if (res.synced > 0) {
    toast(res.synced + ' step' + (res.synced > 1 ? 's' : '') + ' pushed to ' + res.group_name + ' reminders');
  } else {
    toast('All steps already in reminders');
  }
}

/* ═══════════════ REGISTER ═══════════════ */
async function renderPipeline(el) {
  _plEl = el;
  var results = await Promise.all([
    api('GET', '/api/pipelines'),
    api('GET', '/api/pipeline/protocols').catch(function () { return { items: [] }; })
  ]);
  PL.pipelines = results[0].items || [];
  PL.protocols = results[1].items || [];
  /* preserve current pipeline state if user navigates away and back */
  if (!PL.current) {
    PL.pan = { x: 40, y: 40 };
    PL.editing = null; PL.selectedStep = null;
    PL.connectMode = false; PL.connectFrom = null; PL.showNew = false;
  }
  plDraw();
}

registerView('pipeline', renderPipeline, {wide:true});

/* BEGIN (pipeline-plus) */
  /* Pipeline plus (pipeline-plus). This block sits INSIDE the Pipeline page's closure (it needs its private PL, NW, NH, plDraw ...) and replaces functions there.
     * Nodes carry what a stage needs ("Needs"), what it makes ("Output"), the project and the DNA it uses, and a check circle: click it to tick the stage off (its reminder follows). A stage is "ready" when
       everything connected into it is done and "waiting on N" until then.
     * Fit to page lays the stages out as a SNAKE in order (left to right, then right to left, row by row) and zooms so all of them are on screen; Make linear spreads them in one line. Both save the places,
       the nodes stay draggable, and Undo layout goes back. Ctrl / Cmd + wheel zooms.
     * Import from Claude: copy a template (it lists YOUR protocol names) into a Claude chat, paste the reply back, check the preview, import. (server: features/pipeline_plus)
     * The Workflow link: a stage can name a protocol, a project and the DNA it uses. When a protocol run is saved the app matches it to a stage (same protocol, same project, the stage's DNA among what the run
       used) and ticks it; "Run this" starts the run for a stage (the planner); "Link a run" links one by hand; a stage lists its linked runs with a link to that day in Workflow, and the run's block in Workflow
       links back here. */
  NW = 188; NH = 116;
  PL.zoom = 1; PL.undo = null; PL.links = {}; PL.imp = null;
  var PLA = '/api/pipelines/';
  function plJ(s) { try { return JSON.parse(s || '[]') || []; } catch (e) { return []; } }
  function plUses(s) { return plJ(s.dna); }
  function plUp(s) { return PL.current.edges.filter(function (e) { return e.to_step === s.id; }).map(function (e) { return plStep(e.from_step); }).filter(Boolean); }
  function plState(s) { if (isDone(s)) return 'done'; var up = plUp(s); return up.some(function (u) { return !isDone(u); }) ? 'blocked' : 'ready'; }
  function plNice(iso) { var d = new Date((iso || '') + 'T00:00:00'); return isNaN(d.getTime()) ? (iso || '') : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }); }
  function plApplyT() { var w = document.getElementById('pl-world'); if (w) w.setAttribute('transform', 'translate(' + PL.pan.x + ',' + PL.pan.y + ') scale(' + (PL.zoom || 1) + ')'); }

  (function css() {
    if (document.getElementById('pl-plus-css')) return; var st = document.createElement('style'); st.id = 'pl-plus-css';
    st.textContent = '.pl-chkc{fill:#fff;stroke:#b5aca0;stroke-width:1.6;cursor:pointer}.pl-chk:hover .pl-chkc{stroke:#5b7a5e}.pl-ndone .pl-chkc{fill:#5b7a5e;stroke:#5b7a5e}.pl-chkm{fill:none;stroke:#fff;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round;pointer-events:none}' +
      '.pl-nuse,.pl-nin,.pl-nout{font-size:10.5px;fill:#6b6054}.pl-nout{fill:#3d6b4f}.pl-nft{font-size:10px;fill:#8a7f72}.pl-nft-ready{fill:#3d6b4f;font-weight:600}.pl-nft-blocked{fill:#b0865a}.pl-nft-done{fill:#5b7a5e}.pl-st-blocked .pl-nbg{stroke-dasharray:5 3}.pl-st-blocked{opacity:.82}.pl-st-ready .pl-nbg{stroke:#8fb394;stroke-width:1.8}' +
      '.pl-toolbar{height:auto!important;min-height:42px;flex-wrap:wrap;row-gap:6px}@media (max-width:760px){.pl-root{flex-direction:column!important;height:auto!important}.pl-sb{width:100%!important;min-width:0!important;max-height:44vh;border-right:none!important;border-bottom:1px solid #d5cec0}.pl-cv{min-height:70vh;flex:none!important}.pl-svg{min-height:62vh}.pl-tabs{flex-wrap:wrap}}.pl-sep{display:inline-block;width:1px;height:20px;background:#d5cec0;margin:0 6px;vertical-align:middle}.pl-tb2{display:inline-flex;gap:4px;align-items:center;flex-wrap:wrap}' +
      '.pl-sck{border:1.5px solid #b5aca0;background:#fff;border-radius:50%;width:18px;height:18px;padding:0;cursor:pointer;font-size:11px;line-height:15px;color:#fff;margin-right:6px;vertical-align:middle;flex:0 0 auto}.pl-sck.on{background:#5b7a5e;border-color:#5b7a5e}' +
      '.pl-detail{margin-top:6px;padding:7px 8px;background:#faf8f4;border:1px solid #e5dfd4;border-radius:5px;font-size:11.5px;line-height:1.5;color:#4a4139}.pl-detail b{color:#8a7f72;font-weight:600;font-size:10.5px;text-transform:uppercase;letter-spacing:.05em;display:block;margin-top:5px}.pl-detail a{color:#3d6b4f;cursor:pointer;text-decoration:underline}' +
      '.pl-lk{display:flex;gap:6px;align-items:center;flex-wrap:wrap;padding:2px 0}.pl-lk .x{color:#c0392b;cursor:pointer;margin-left:auto}.pl-dbtns{display:flex;gap:5px;flex-wrap:wrap;margin-top:7px}' +
      '#pl-imp{position:fixed;inset:0;background:rgba(40,36,30,.45);z-index:9000;display:flex;align-items:center;justify-content:center;padding:14px}#pl-imp .box{background:#fffdf9;border-radius:10px;width:min(980px,100%);max-height:92vh;overflow:auto;padding:16px 18px;box-shadow:0 12px 40px rgba(0,0,0,.35);font-size:13px;color:#4a4139}' +
      '#pl-imp h3{margin:0 0 4px;font-size:16px}#pl-imp .st{font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:#8a7f72;font-weight:700;margin:14px 0 5px}#pl-imp textarea{width:100%;box-sizing:border-box;border:1px solid #d5cec0;border-radius:6px;padding:8px;font:12px/1.45 var(--mono,monospace);background:#fff;color:#2c2a27}' +
      '#pl-imp table{width:100%;border-collapse:collapse;font-size:12px}#pl-imp th{text-align:left;font-size:10.5px;text-transform:uppercase;letter-spacing:.05em;color:#8a7f72;padding:3px 6px;border-bottom:1px solid #e5dfd4}#pl-imp td{padding:4px 6px;border-bottom:1px solid #f0ebe3;vertical-align:top}#pl-imp select,#pl-imp input[type=text]{font:inherit;font-size:12px;padding:3px 5px;border:1px solid #d5cec0;border-radius:4px;background:#fff;max-width:200px}' +
      '#pl-imp .warn{background:#fdf3e1;border:1px solid #ecc983;color:#7a5a1a;border-radius:6px;padding:6px 9px;font-size:12px;margin:4px 0}#pl-imp .row{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:6px 0}@media (max-width:640px){#pl-imp .box{padding:12px}}';
    document.head.appendChild(st);
  })();

  /* ---- the node ---- */
  plNodeHtml = function (s) {
    var sel = PL.selectedStep === s.id, csrc = PL.connectFrom === s.id, st = plState(s), done = st === 'done', links = PL.links[s.id] || [];
    var cls = 'pl-node' + (sel ? ' pl-ns' : '') + (csrc ? ' pl-ncs' : '') + (done ? ' pl-ndone' : '') + (PL.connectMode ? ' pl-ncm' : '') + ' pl-st-' + st;
    var pr = plProto(s.protocol_id), uses = plUses(s), lines = [];
    if (pr) lines.push(['pl-nproto', '\u2B21 ' + trunc(pr.title, 25)]);
    if (uses.length) lines.push(['pl-nuse', '\u25E6 ' + trunc(uses.join(' \u00B7 '), 27)]);
    if (s.depends) lines.push(['pl-nin', '\u2190 ' + trunc(s.depends, 27)]);
    if (s.output) lines.push(['pl-nout', '\u2192 ' + trunc(s.output, 27)]);
    if (!lines.length && s.notes) lines.push(['pl-nnotes', trunc(s.notes, 28)]);
    var waiting = plUp(s).filter(function (u) { return !isDone(u); }).length;
    var foot = done ? (links.length ? '\u26D3 ' + plNice(links[0].run_date) + (links[0].mode === 'auto' ? ' (auto)' : '') : 'done') : (st === 'blocked' ? 'waiting on ' + waiting : (links.some(function (l) { return l.state === 'planned'; }) ? '\u25B6 run planned' : 'ready'));
    var tip = [s.name, pr ? 'Protocol: ' + pr.title : '', (s.project ? 'Project: ' + s.project : ''), uses.length ? 'Uses: ' + uses.join(', ') : '', s.depends ? 'Needs: ' + s.depends : '', s.output ? 'Output: ' + s.output : '', s.notes || ''].filter(Boolean).join('\n');
    var h = '<g class="' + cls + '" data-sid="' + s.id + '" transform="translate(' + s.pos_x + ',' + s.pos_y + ')"><title>' + esc(tip) + '</title>';
    h += '<rect class="pl-nbg" width="' + NW + '" height="' + NH + '" rx="8"/>';
    h += '<g class="pl-chk" data-chk="' + s.id + '" transform="translate(9,8)"><circle class="pl-chkc" cx="9" cy="9" r="9"/>' + (done ? '<path class="pl-chkm" d="M4.6 9.4 L8 12.8 L13.6 5.6"/>' : '') + '</g>';
    h += '<text class="pl-nlbl" x="34" y="23">' + esc(trunc(s.name, 17)) + '</text>';
    lines.slice(0, 4).forEach(function (l, i) { h += '<text class="' + l[0] + '" x="12" y="' + (46 + i * 15) + '">' + esc(l[1]) + '</text>'; });
    h += '<text class="pl-nft pl-nft-' + st + '" x="12" y="' + (NH - 9) + '">' + esc(foot) + '</text>';
    if (PL.connectMode && !PL.connectFrom) h += '<circle class="pl-hdl" cx="' + NW + '" cy="' + (NH / 2) + '" r="6" data-sid="' + s.id + '"/>';
    return h + '</g>';
  };

  /* ---- ticking off ---- */
  window.plToggleDone = async function (id) {
    var s = plStep(id); if (!s) return; var want = !isDone(s);
    try { var r = await api('POST', PLA + PL.current.pipeline.id + '/steps/' + id + '/done', { done: want }); var i = PL.current.steps.findIndex(function (x) { return x.id === id; }); if (i >= 0) PL.current.steps[i] = Object.assign({}, PL.current.steps[i], r); }
    catch (e) { toast('Could not update: ' + (e.message || e), true); return; }
    plDraw();
  };

  /* ---- layout: Fit to page (snake), Make linear, Undo, zoom ---- */
  function plOrder() {                                              // the stages in the order they depend on each other (ties: left to right, then top to bottom)
    var ss = PL.current.steps.slice(), indeg = {}, out = {};
    ss.forEach(function (s) { indeg[s.id] = 0; out[s.id] = []; });
    PL.current.edges.forEach(function (e) { if (indeg[e.to_step] !== undefined && out[e.from_step]) { indeg[e.to_step]++; out[e.from_step].push(e.to_step); } });
    var cmp = function (a, b) { return (a.pos_x - b.pos_x) || (a.pos_y - b.pos_y) || (a.id - b.id); }, ready = ss.filter(function (s) { return indeg[s.id] === 0; }).sort(cmp), res = [], seen = {};
    while (ready.length) { var s = ready.shift(); if (seen[s.id]) continue; seen[s.id] = 1; res.push(s); out[s.id].forEach(function (t) { if (--indeg[t] === 0) { ready.push(plStep(t)); } }); ready.sort(cmp); }
    ss.filter(function (s) { return !seen[s.id]; }).sort(cmp).forEach(function (s) { res.push(s); });          // a loop in the connections: the rest keep their order
    return res;
  }
  function plSnapshot() { return { zoom: PL.zoom, pan: { x: PL.pan.x, y: PL.pan.y }, pos: PL.current.steps.map(function (s) { return { id: s.id, x: s.pos_x, y: s.pos_y }; }) }; }
  function plCommit(pos, label) {
    PL.undo = PL.undo || null; PL.undoNext = plSnapshot();
    pos.forEach(function (p) { var s = plStep(p.id); if (s) { s.pos_x = Math.round(p.x); s.pos_y = Math.round(p.y); } });
    PL.undo = PL.undoNext; PL.undoNext = null;
    api('POST', PLA + PL.current.pipeline.id + '/positions', { positions: PL.current.steps.map(function (s) { return { id: s.id, x: s.pos_x, y: s.pos_y }; }) }).catch(function () { toast('The layout could not be saved', true); });
    plDraw(); if (label) toast(label);
  }
  function plBox() { var svg = document.getElementById('pl-svg'); return { W: (svg && svg.clientWidth) || 900, H: (svg && svg.clientHeight) || 600 }; }
  window.plFit = function () {
    if (!PL.current || !PL.current.steps.length) return; var ord = plOrder(), n = ord.length, b = plBox(), gx = 36, gy = 40, m = 24, z = 1, cols = 1, rows = n;
    for (z = 1; z >= 0.3; z = Math.round((z - 0.05) * 100) / 100) {
      cols = Math.max(1, Math.floor((b.W / z - 2 * m + gx) / (NW + gx))); rows = Math.ceil(n / cols);
      if (rows * (NH + gy) - gy + 2 * m <= b.H / z) break;
    }
    var snap = plSnapshot(), pos = ord.map(function (s, i) { var r = Math.floor(i / cols), c = i % cols; return { id: s.id, x: m + (r % 2 ? cols - 1 - c : c) * (NW + gx), y: m + r * (NH + gy) }; });
    var usedW = Math.min(cols, n) * (NW + gx) - gx + 2 * m;
    plCommit(pos); PL.undo = snap; PL.zoom = z; PL.pan = { x: Math.max(0, (b.W - usedW * z) / 2), y: 4 }; plDraw(); toast('Fitted to the page: ' + n + ' stages in ' + rows + ' row' + (rows === 1 ? '' : 's') + ' (zoom ' + Math.round(z * 100) + '%)');
  };
  window.plLinear = function () {
    if (!PL.current || !PL.current.steps.length) return; var ord = plOrder(), n = ord.length, b = plBox(), gap = 76, m = 24, total = n * (NW + gap) - gap + 2 * m, z = Math.max(0.6, Math.min(1, b.W / total));            // never so small that the text is unreadable: a long line is panned along
    var snap = plSnapshot(), pos = ord.map(function (s, i) { return { id: s.id, x: m + i * (NW + gap), y: m }; });
    plCommit(pos); PL.undo = snap; PL.zoom = Math.round(z * 100) / 100; PL.pan = { x: 0, y: Math.max(8, (b.H - (NH + 2 * m) * PL.zoom) / 2) }; plDraw(); toast('Spread out in one line' + (z < 1 ? ' (zoom ' + Math.round(z * 100) + '%)' : '') + '. They can still be moved.');
  };
  window.plUndoLayout = function () {
    var u = PL.undo; if (!u || !PL.current) { toast('Nothing to undo'); return; }
    u.pos.forEach(function (p) { var s = plStep(p.id); if (s) { s.pos_x = p.x; s.pos_y = p.y; } }); PL.zoom = u.zoom; PL.pan = u.pan; PL.undo = null;
    api('POST', PLA + PL.current.pipeline.id + '/positions', { positions: PL.current.steps.map(function (s) { return { id: s.id, x: s.pos_x, y: s.pos_y }; }) }).catch(function () {}); plDraw(); toast('Layout undone');
  };
  window.plZoomBy = function (f, ev) {
    var z0 = PL.zoom || 1, z1 = Math.max(0.25, Math.min(2.5, Math.round(z0 * f * 100) / 100)); if (z1 === z0) return; var svg = document.getElementById('pl-svg'), r = svg ? svg.getBoundingClientRect() : { left: 0, top: 0, width: 600, height: 400 };
    var cx = ev && ev.clientX != null ? ev.clientX - r.left : r.width / 2, cy = ev && ev.clientY != null ? ev.clientY - r.top : r.height / 2;
    PL.pan.x = cx - (cx - PL.pan.x) * (z1 / z0); PL.pan.y = cy - (cy - PL.pan.y) * (z1 / z0); PL.zoom = z1; plApplyT(); var lab = document.getElementById('pl-zlab'); if (lab) lab.textContent = Math.round(z1 * 100) + '%';
  };
  window.plZoomReset = function () { PL.zoom = 1; PL.pan = { x: 40, y: 40 }; plDraw(); };

  /* ---- the toolbar, the zoom, the tick circle and the wheel ---- */
  var oCanvas = plCanvas;
  plCanvas = function () {
    var h = oCanvas.apply(this, arguments); if (!PL.current) return h;
    h = h.replace(/(<g id="pl-world" transform="translate\([^)]*\))/, '$1 scale(' + (PL.zoom || 1) + ')');
    var bar = '<span class="pl-sep"></span><span class="pl-tb2"><button class="pl-btn" onclick="plFit()" title="Lay the stages out as a snake in order, and zoom so they all fit on this page">\u229E Fit to page</button>' +
      '<button class="pl-btn" onclick="plLinear()" title="Spread the stages out in one line (they can still be moved)">\u2501 Make linear</button><button class="pl-btn" onclick="plUndoLayout()" title="Go back to where they were"' + (PL.undo ? '' : ' disabled') + '>\u21B6 Undo layout</button>' +
      '<button class="pl-btn" onclick="plZoomBy(1/1.2)" title="Zoom out">\u2212</button><span id="pl-zlab" style="font-size:.7rem;color:#8a7f72;min-width:34px;text-align:center">' + Math.round((PL.zoom || 1) * 100) + '%</span><button class="pl-btn" onclick="plZoomBy(1.2)" title="Zoom in">+</button><button class="pl-btn" onclick="plZoomReset()" title="100 %">1:1</button>' +
      '<span class="pl-sep"></span><button class="pl-btn" onclick="plImportOpen()" title="Paste a pipeline written by Claude">\u2728 Import from Claude</button></span>';
    return h.replace('</div><svg class="pl-svg" id="pl-svg">', bar + '</div><svg class="pl-svg" id="pl-svg">');
  };
  var oRedr = plRedrGraph; plRedrGraph = function () { oRedr.apply(this, arguments); plApplyT(); };
  var oBind = plBind;
  plBind = function () {
    oBind.apply(this, arguments); var svg = document.getElementById('pl-svg'); if (!svg) return;
    svg.addEventListener('mousemove', function () { if (PL.panning) plApplyT(); });                                           // the page's own pan handler knows nothing of the zoom
    svg.addEventListener('mousedown', function (e) { if (e.target.closest && e.target.closest('.pl-chk')) { e.stopImmediatePropagation(); e.preventDefault(); } }, true);
    svg.addEventListener('click', function (e) { var c = e.target.closest && e.target.closest('.pl-chk'); if (c) { e.stopImmediatePropagation(); e.preventDefault(); window.plToggleDone(parseInt(c.getAttribute('data-chk'), 10)); } }, true);
    svg.addEventListener('wheel', function (e) { if (!(e.ctrlKey || e.metaKey)) return; e.preventDefault(); window.plZoomBy(e.deltaY < 0 ? 1.1 : 1 / 1.1, e); }, { passive: false });
  };

  /* ---- loading the links with a pipeline ---- */
  async function plLoadLinks() {
    PL.links = {}; if (!PL.current) return;
    try { var r = await api('GET', '/api/pipeline-links?pipeline_id=' + PL.current.pipeline.id); (r.links || []).forEach(function (l) { (PL.links[l.step_id] = PL.links[l.step_id] || []).push(l); }); } catch (e) { /* the pipeline works without them */ }
  }
  var oOpen = plOpen;
  plOpen = async function () { var r = await oOpen.apply(this, arguments); await plLoadLinks(); plDraw(); return r; };

  /* ---- the step form ---- */
  plStepForm = function () {
    var f = PL.editForm, isNew = PL.editing === 'new', inp = 'class="pl-inp"';
    var h = '<div class="pl-sform"><div class="pl-ftitle">' + (isNew ? 'New Step' : 'Edit Step') + '</div>';
    h += '<input id="pl-sn" ' + inp + ' placeholder="Step name" value="' + esc(f.name) + '">';
    h += '<select id="pl-sp" class="pl-inp pl-sel"><option value="">No protocol linked</option>' + PL.protocols.map(function (p) { return '<option value="' + p.id + '"' + (String(f.protocol_id) === String(p.id) ? ' selected' : '') + '>' + esc(p.title) + '</option>'; }).join('') + '</select>';
    h += '<input id="pl-spj" ' + inp + ' list="global-projects" placeholder="Project (blank = this pipeline\u2019s name)" value="' + esc(f.project || '') + '" title="A protocol run in this project can be matched to this step">';
    h += '<input id="pl-suse" ' + inp + ' placeholder="DNA it uses, e.g. ER1, MR84, MR85" value="' + esc(f.uses || '') + '" title="A run is matched to this step when it used all of these (84 matches MR84)">';
    h += '<button type="button" class="pl-btn pl-btn-sm" style="margin-top:4px" onclick="plPickUses()" title="Choose from your DNA lists">Choose from your DNA lists\u2026</button>';
    h += '<input id="pl-sin" ' + inp + ' placeholder="Needs (what must be ready)" value="' + esc(f.depends || '') + '">';
    h += '<input id="pl-sout" ' + inp + ' placeholder="Output (what it makes)" value="' + esc(f.output || '') + '">';
    h += '<textarea id="pl-sno" class="pl-inp pl-ta" placeholder="Notes (optional)">' + esc(f.notes) + '</textarea>';
    return h + '<div class="pl-row-btns"><button class="pl-btn pl-btn-p" onclick="plSaveStep()">Save</button><button class="pl-btn" onclick="plCancelEdit()">Cancel</button></div></div>';
  };
  function plFormOf(s) { return { name: s.name, notes: s.notes, protocol_id: s.protocol_id || '', project: s.project || '', uses: plUses(s).join(', '), depends: s.depends || '', output: s.output || '' }; }
  plAddStep = function () { PL.editing = 'new'; PL.editForm = { name: '', notes: '', protocol_id: '', project: '', uses: '', depends: '', output: '' }; plDraw(); setTimeout(function () { var e = document.getElementById('pl-sn'); if (e) e.focus(); }, 0); };
  plEditStep = function (id) { var s = plStep(id); if (!s) return; PL.editing = id; PL.editForm = plFormOf(s); plDraw(); setTimeout(function () { var e = document.getElementById('pl-sn'); if (e) e.focus(); }, 0); };
  plSaveStep = async function () {
    var g = function (id) { var e = document.getElementById(id); return e ? e.value : ''; }, n = g('pl-sn').trim(), pv = g('pl-sp'), protoId = pv ? parseInt(pv, 10) : null;
    if (!n) { toast('Name required', true); return; }
    var pid = PL.current.pipeline.id, f = { output: g('pl-sout').trim(), depends: g('pl-sin').trim(), project: g('pl-spj').trim(), dna: g('pl-suse').trim() }, s;
    try {
      if (PL.editing === 'new') { var pos = autoPos(); s = await api('POST', PLA + pid + '/steps', { name: n, notes: g('pl-sno').trim(), protocol_id: protoId, pos_x: pos.x, pos_y: pos.y }); }
      else { var ex = plStep(PL.editing); s = await api('PUT', PLA + pid + '/steps/' + PL.editing, { name: n, notes: g('pl-sno').trim(), protocol_id: protoId, pos_x: ex.pos_x, pos_y: ex.pos_y }); }
      s = await api('PATCH', PLA + pid + '/steps/' + s.id + '/fields', f);
    } catch (e) { toast('Save failed: ' + (e.message || e), true); return; }
    var i = PL.current.steps.findIndex(function (x) { return x.id === s.id; }); if (i >= 0) PL.current.steps[i] = s; else PL.current.steps.push(s);
    var wasNew = PL.editing === 'new'; PL.editing = null; if (wasNew) PL.selectedStep = s.id; toast(wasNew ? 'Step added' : 'Step updated'); plDraw();
  };

  /* ---- the side list: a tick box, the fields, and, for the chosen stage, its Workflow links ---- */
  function plRunsOf(s) { return PL.links[s.id] || []; }
  function plDetail(s) {
    var up = plUp(s), links = plRunsOf(s), pr = plProto(s.protocol_id), h = '<div class="pl-detail" onclick="event.stopPropagation()">';
    h += '<b>Project</b>' + esc(s.project || PL.current.pipeline.name) + (s.project ? '' : ' <span style="color:#a39a8c">(the pipeline\u2019s name)</span>');
    if (plUses(s).length) h += '<b>Uses</b>' + esc(plUses(s).join(', '));
    if (s.depends) h += '<b>Needs</b>' + esc(s.depends);
    if (up.length) h += '<b>After</b>' + up.map(function (u) { return (isDone(u) ? '\u2713 ' : '\u25CB ') + esc(u.name); }).join('<br>');
    if (s.output) h += '<b>Output</b>' + esc(s.output);
    var pls = PL.plans[s.id]; if (pls === undefined) { PL.plans[s.id] = null; api('GET', '/api/day-plan/by-step?step_id=' + s.id).then(function (r) { PL.plans[s.id] = r.items || []; plDraw(); }, function () { PL.plans[s.id] = []; }); }
    if (pls && pls.length) h += '<b>Planned</b>' + pls.map(function (x) { return '\uD83D\uDCC5 ' + esc(plNice(x.plan_date)); }).join(' \u00B7 ');
    h += '<b>Workflow</b>';
    if (!links.length) h += '<span style="color:#a39a8c">No run linked yet.' + (s.protocol_id ? '' : ' Link a protocol to this step so runs can be matched to it.') + '</span>';
    links.forEach(function (l) {
      h += '<div class="pl-lk"><span>\u26D3 ' + esc(plNice(l.run_date)) + '</span><span style="color:#8a7f72">' + (l.state === 'planned' ? 'run planned' : (l.mode === 'auto' ? 'matched automatically' : 'linked by hand')) + '</span>' +
        (l.run_date ? '<a onclick="plOpenWorkflowDay(\'' + esc(l.run_date) + '\')">Open in Workflow</a>' : '') + '<span class="x" title="Remove this link' + (l.state === 'done' ? ' and reopen the step' : '') + '" onclick="plUnlink(' + l.id + ')">\u2715</span></div>';
    });
    h += '<div class="pl-dbtns">' + (s.protocol_id && !isDone(s) ? '<button class="pl-btn pl-btn-sm" onclick="plRunStep(' + s.id + ')" title="Start this protocol as a run in ' + esc(s.project || PL.current.pipeline.name) + (plUses(s).length ? ' (use ' + esc(plUses(s).join(', ')) + ')' : '') + '">\u25B6 Run this</button>' : '') +
      (s.protocol_id ? '<button class="pl-btn pl-btn-sm" onclick="plLinkRunOpen(' + s.id + ')">\u26D3 Link a run\u2026</button>' : '') + (s.protocol_id && !isDone(s) ? '<button class="pl-btn pl-btn-sm" onclick="plPlanDay(' + s.id + ')" title="Put this stage in the plan for a day: it appears in Workflow that day with a Run button">\uD83D\uDCC5 Plan for a day\u2026</button>' : '') + '</div>';
    return h + '</div>';
  }
  plSbPipeline = function () {
    var c = PL.current, done = c.steps.filter(isDone).length, total = c.steps.length, h = '<div class="pl-sb"><div class="pl-sb-head"><button class="pl-btn pl-btn-back" onclick="plClose()">\u2190 Back</button>';
    if (total) h += '<span style="font-size:.68rem;color:#8a7f72">' + done + '/' + total + ' done</span>';
    h += '</div><div class="pl-ptitle-wrap"><div contenteditable="true" id="pl-ptitle" class="pl-ptitle" onblur="plSaveTitle(this)">' + esc(c.pipeline.name) + '</div>';
    if (c.pipeline.description) h += '<div class="pl-pdescr">' + esc(c.pipeline.description) + '</div>';
    h += '</div><div class="pl-step-lh"><span class="pl-sec">Steps</span><button class="pl-btn pl-btn-sm" onclick="plAddStep()">+ Add</button></div>';
    if (PL.editing !== null) h += plStepForm();
    h += '<div class="pl-step-scroll">';
    if (!c.steps.length) h += '<div class="pl-empty-sm">No steps yet. Add one, or use \u2728 Import from Claude.</div>';
    else plOrder().forEach(function (s) {
      var sel = PL.selectedStep === s.id, d = isDone(s), pr = plProto(s.protocol_id), st = plState(s);
      h += '<div class="pl-scrd' + (sel ? ' pl-scrd-sel' : '') + (d ? ' pl-scrd-done' : '') + '" onclick="plSelStep(' + s.id + ')">';
      h += '<div class="pl-sname"><button class="pl-sck' + (d ? ' on' : '') + '" title="' + (d ? 'Done: click to reopen' : 'Tick it off') + '" onclick="event.stopPropagation();plToggleDone(' + s.id + ')">' + (d ? '\u2713' : '') + '</button>' + esc(s.name) + '</div>';
      if (pr) h += '<div class="pl-sproto">\u2B21 ' + esc(pr.title) + '</div>';
      if (!d) h += '<div style="font-size:.66rem;color:' + (st === 'ready' ? '#3d6b4f' : '#b0865a') + '">' + (st === 'ready' ? 'ready' : 'waiting on ' + plUp(s).filter(function (u) { return !isDone(u); }).length) + '</div>';
      if (s.notes && !sel) h += '<div class="pl-snotes">' + esc(s.notes) + '</div>';
      h += '<div class="pl-sbtns"><button class="pl-ibtn" onclick="event.stopPropagation();plEditStep(' + s.id + ')" title="Edit">\u270E</button><button class="pl-ibtn pl-ibtn-d" onclick="event.stopPropagation();plDelStep(' + s.id + ')" title="Delete">\u2715</button></div>';
      if (sel) { h += plDetail(s); if (s.notes) h += '<div class="pl-snotes" style="margin-top:4px">' + esc(s.notes) + '</div>'; h += '<div class="pl-step-refs" id="pl-refs-' + s.id + '" onclick="event.stopPropagation()"></div>'; }
      h += '</div>';
    });
    return h + '</div><div class="pl-sb-foot"><button class="pl-btn pl-btn-sync" onclick="plSyncReminders()">\u21BB Push to Reminders</button><button class="pl-btn pl-btn-del" onclick="plDelPipeline()">Delete Pipeline</button></div></div>';
  };

  /* ---- Workflow: open a day, plan a run, link a run, unlink ---- */
  window.plOpenWorkflowDay = function (iso) { try { _workflowDate = iso; } catch (e) { /* the page opens on today */ } setView('workflow'); };
  window.plUnlink = async function (id) {
    var l = null; Object.keys(PL.links).forEach(function (k) { PL.links[k].forEach(function (x) { if (x.id === id) l = x; }); });
    if (!confirm(l && l.state === 'done' ? 'Remove this link and reopen the step?' : 'Remove this link?')) return;
    try { await api('DELETE', '/api/pipeline-links/' + id + '?reopen=1'); } catch (e) { toast('Could not remove it', true); return; }
    var open = PL.current.pipeline.id; var r = await api('GET', PLA + open); PL.current.steps = r.steps; PL.current.edges = r.edges; await plLoadLinks(); plDraw();
  };
  window.plRunStep = async function (sid) {
    var s = plStep(sid); if (!s || !s.protocol_id) { toast('Link a protocol to this step first', true); return; }
    var all = (typeof S !== 'undefined' && S.protocols && S.protocols.length) ? S.protocols : ((await api('GET', '/api/protocols')).protocols || []), p = all.find(function (x) { return x.id === s.protocol_id; });
    if (!p || typeof spLaunchRunDirect !== 'function') { toast('That protocol could not be started from here', true); return; }
    var project = s.project || PL.current.pipeline.name, uses = plUses(s);
    spLaunchRunDirect(p, project, '');
    if (window._spPrefillUses && uses && uses.length) window._spPrefillUses(uses).then(function (n) { if (n) toast('Filled ' + n + ' DNA field' + (n === 1 ? '' : 's') + ' from the stage'); }, function () { /* the run is open anyway */ });
    var rs = (typeof _scratchProtoRun !== 'undefined') ? _scratchProtoRun : null;
    if (rs && rs.runId) { try { await api('POST', '/api/pipeline-links/link', { step_id: sid, run_key: 'run_' + rs.runId, state: 'planned', mode: 'manual', protocol_id: p.id, protocol_title: p.title, project: project, uses: uses }); } catch (e) { /* the run still starts */ } }
    toast('Run started for \u201C' + s.name + '\u201D in ' + project + (uses.length ? '. Use: ' + uses.join(', ') : '') + '. It ticks this step off when you save it.');
    setView('scratch');
  };
  window.plLinkRunOpen = async function (sid) {
    var s = plStep(sid); if (!s || !s.protocol_id) return; var runs = [], act = [];
    try { runs = (await api('GET', '/api/pipeline-links/recent-runs?protocol_id=' + s.protocol_id + '&days=120')).runs || []; } catch (e) { /* none */ }
    try { act = ((await api('GET', '/api/active-runs')).runs || []).filter(function (r) { return r.protocol_id === s.protocol_id; }); } catch (e) { /* none */ }
    var ov = document.createElement('div'); ov.id = 'pl-imp'; ov.onclick = function (e) { if (e.target === ov) ov.remove(); };
    var h = '<div class="box" style="max-width:560px"><h3>Link a run to \u201C' + esc(s.name) + '\u201D</h3><div style="color:#8a7f72;font-size:12px">Pick the run that did this step. It ticks the step off.</div>';
    h += '<div class="st">Running now</div>' + (act.length ? act.map(function (r) { return '<div class="row"><span>' + esc((JSON.parse(r.protocol_json || '{}').title) || 'run') + ' \u00B7 ' + esc(r.group_name || '') + ' \u00B7 started ' + esc((r.started_at || '').slice(0, 10)) + '</span><button class="pl-btn pl-btn-sm" onclick="plLinkRun(' + sid + ',\'run_' + esc(r.run_id) + '\',\'planned\',\'\')">Link (ticks it when the run is saved)</button></div>'; }).join('') : '<div style="color:#a39a8c">None.</div>');
    h += '<div class="st">Saved runs (last 120 days)</div>' + (runs.length ? runs.map(function (r) { return '<div class="row"><span>' + esc(plNice(r.date)) + ' \u00B7 ' + esc(r.title || 'protocol') + (r.group_name ? ' \u00B7 ' + esc(r.group_name) : '') + '</span><button class="pl-btn pl-btn-sm" onclick="plLinkRun(' + sid + ',\'pr_' + r.id + '\',\'done\',\'' + esc(r.date) + '\')">Link and tick off</button></div>'; }).join('') : '<div style="color:#a39a8c">No saved runs of this protocol.</div>');
    ov.innerHTML = h + '<div class="row" style="justify-content:flex-end;margin-top:12px"><button class="pl-btn" onclick="document.getElementById(\'pl-imp\').remove()">Close</button></div></div>'; document.body.appendChild(ov);
  };
  window.plLinkRun = async function (sid, key, state, d) {
    var s = plStep(sid); try { await api('POST', '/api/pipeline-links/link', { step_id: sid, run_key: key, state: state, mode: 'manual', protocol_id: s.protocol_id, project: s.project || PL.current.pipeline.name, uses: plUses(s), run_date: d || '' }); } catch (e) { toast('Could not link it: ' + (e.message || e), true); return; }
    var o = document.getElementById('pl-imp'); if (o) o.remove(); var r = await api('GET', PLA + PL.current.pipeline.id); PL.current.steps = r.steps; await plLoadLinks(); plDraw(); toast(state === 'done' ? 'Linked, and the step is ticked off' : 'Linked: the step is ticked off when that run is saved');
  };
  window.plOpenStep = function (pid, sid) {                                                      // from the link in a Workflow run block
    setView('pipeline'); var tries = 0;
    (function go() { if (!_plEl || !document.getElementById('pl-svg') && PL.pipelines.length === 0 && ++tries < 30) { setTimeout(go, 150); return; } plOpen(pid).then(function () { PL.selectedStep = sid; plDraw(); }); })();
  };

  window.plPickUses = function () { if (window._dnaPickInto) window._dnaPickInto(document.getElementById('pl-suse'), { title: 'DNA this stage uses' }); };
  /* ---- plan a stage for a day (it becomes a Run button in Workflow that day) ---- */
  PL.plans = {};
  window.plPlanDay = function (sid) {
    var s = plStep(sid); if (!s || !s.protocol_id) return; var pr = plProto(s.protocol_id), t = new Date(); t.setDate(t.getDate() + 1); var tomorrow = t.toISOString().slice(0, 10), ov = document.createElement('div'); ov.id = 'pl-imp'; ov.onclick = function (e) { if (e.target === ov) ov.remove(); };
    ov.innerHTML = '<div class="box" style="max-width:430px"><h3>Plan \u201C' + esc(s.name) + '\u201D for a day</h3><div style="color:#8a7f72;font-size:12px">On that day it appears in Workflow with a \u25B6 Run button (' + esc(pr ? pr.title : 'protocol') + ' in ' + esc(s.project || PL.current.pipeline.name) + (plUses(s).length ? ', using ' + esc(plUses(s).join(', ')) : '') + '). Saving the run ticks this stage off.</div><div class="st">Day</div><input type="date" id="pl-plan-d" value="' + tomorrow + '" min="' + todayLocal() + '" style="padding:6px 8px;border:1px solid #d5cec0;border-radius:5px;font:inherit"><div class="row" style="justify-content:flex-end;margin-top:14px"><button class="pl-btn" onclick="document.getElementById(\'pl-imp\').remove()">Cancel</button><button class="pl-btn pl-btn-p" onclick="plPlanDaySave(' + sid + ')">Add to the plan</button></div></div>'; document.body.appendChild(ov);
  };
  window.plPlanDaySave = async function (sid) {
    var s = plStep(sid), d = (document.getElementById('pl-plan-d') || {}).value; if (!s || !d) return;
    try { var r = await api('POST', '/api/day-plan/protocol', { plan_date: d, protocol_id: s.protocol_id, project: s.project || PL.current.pipeline.name, uses: plUses(s), pipeline_step_id: sid }); var o = document.getElementById('pl-imp'); if (o) o.remove(); delete PL.plans[sid]; toast('Planned for ' + plNice(r.plan_date) + ': it will be in Workflow that day with a Run button'); plDraw(); }
    catch (e) { toast('Could not plan it: ' + (e.message || e), true); }
  };

  /* ---- Import from Claude ---- */
  window.plImportOpen = async function () {
    var ov = document.getElementById('pl-imp'); if (ov) ov.remove(); PL.imp = { tpl: '', text: '', parsed: null, target: PL.current ? 'this' : 'new', name: '' };
    try { PL.imp.tpl = (await api('GET', '/api/pipeline-tools/claude-template' + (PL.current ? '?pipeline_id=' + PL.current.pipeline.id : ''))).template; } catch (e) { toast('Could not load the template', true); return; }
    plImpDraw(true);
  };
  window.plImpClose = function () { var o = document.getElementById('pl-imp'); if (o) o.remove(); PL.imp = null; };
  function plImpFull() { var d = (document.getElementById('pl-imp-desc') || {}).value || ''; return PL.imp.tpl.replace('<describe what you want to do here>', d.trim() || '<describe what you want to do here>'); }
  window.plImpRefresh = function () { var a = document.getElementById('pl-imp-tpl'); if (a && PL.imp) a.value = plImpFull(); };           // the template you can see is the one that gets copied
  window.plImpCopy = function () {
    var t = plImpFull(), done = function () { toast('Template copied: paste it into a Claude chat'); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(done, function () { var a = document.getElementById('pl-imp-tpl'); if (a) { a.value = t; a.select(); } toast('Select the text and copy it', true); });
    else { var a = document.getElementById('pl-imp-tpl'); if (a) { a.value = t; a.select(); document.execCommand('copy'); done(); } }
  };
  window.plImpParse = async function () {
    var txt = (document.getElementById('pl-imp-paste') || {}).value || ''; PL.imp.text = txt; if (!txt.trim()) { toast('Paste Claude\u2019s reply first', true); return; }
    try { PL.imp.parsed = await api('POST', '/api/pipeline-tools/parse-text', { text: txt }); } catch (e) { toast('Could not read it: ' + (e.message || e), true); return; }
    PL.imp.name = PL.imp.name || PL.imp.parsed.name || ''; plImpDraw(false);
  };
  window.plImpProto = function (i, v) { PL.imp.parsed.steps[i].protocol_id = v ? parseInt(v, 10) : null; };
  window.plImpTarget = function (t) { PL.imp.target = t; };
  window.plImpName = function (v) { PL.imp.name = v; };
  window.plImpGo = async function () {
    var p = PL.imp && PL.imp.parsed; if (!p || !p.steps.length) return; var body = { steps: p.steps.map(function (s) { return { name: s.name, protocol_id: s.protocol_id, project: s.project, uses: s.uses, depends: s.depends, output: s.output, notes: s.notes, strand: s.strand || '' }; }), edges: p.edges, columns: 4 };
    if (PL.imp.target === 'this' && PL.current) body.pipeline_id = PL.current.pipeline.id; else { body.name = (PL.imp.name || '').trim() || 'Imported pipeline'; body.description = p.goal || ''; }
    var r; try { r = await api('POST', '/api/pipeline-tools/import', body); } catch (e) { toast('Import failed: ' + (e.message || e), true); return; }
    var n = p.steps.length; plImpClose(); PL.pipelines = (await api('GET', '/api/pipelines')).items || PL.pipelines; await plOpen(r.pipeline_id); toast(n + ' stage' + (n === 1 ? '' : 's') + ' added' + (p.strands && p.strands.length > 1 ? ' in ' + p.strands.length + ' lanes. Fit to page shows them all.' : '. Use Fit to page to tidy them.'));
  };
  function plImpDraw(first) {
    var im = PL.imp; if (!im) return; var o = document.getElementById('pl-imp'), keepDesc = (document.getElementById('pl-imp-desc') || {}).value || '', keepPaste = (document.getElementById('pl-imp-paste') || {}).value || im.text || '';
    if (!o) { o = document.createElement('div'); o.id = 'pl-imp'; o.onclick = function (e) { if (e.target === o) plImpClose(); }; document.body.appendChild(o); }
    var h = '<div class="box"><div style="display:flex;justify-content:space-between;align-items:baseline"><h3>\u2728 Import a pipeline from Claude</h3><button class="pl-btn" onclick="plImpClose()">Close</button></div>';
    h += '<div style="color:#8a7f72;font-size:12px">Describe the experiment to Claude with the template below, paste the reply here, check the preview, and import. The template contains your own protocol names so the steps can be matched to them.</div>';
    h += '<div class="st">1 \u00B7 Copy the template into a Claude chat</div><textarea id="pl-imp-desc" rows="2" oninput="plImpRefresh()" placeholder="Describe the experiment in a sentence or two (optional: you can also write it in the chat)">' + esc(keepDesc) + '</textarea>';
    h += '<div class="row"><button class="pl-btn pl-btn-p" onclick="plImpCopy()">Copy template</button><details><summary style="cursor:pointer;color:#8a7f72;font-size:12px">Show the template</summary><textarea id="pl-imp-tpl" rows="12" readonly>' + esc(plImpFull()) + '</textarea></details></div>';
    h += '<div class="st">2 \u00B7 Paste Claude\u2019s reply</div><textarea id="pl-imp-paste" rows="8" placeholder="PIPELINE: ...&#10;STEP 1: ...">' + esc(keepPaste) + '</textarea><div class="row"><button class="pl-btn pl-btn-p" onclick="plImpParse()">Read it</button><span style="font-size:12px;color:#8a7f72">JSON (the Plan converter\u2019s too) and markdown bullets are accepted as well.</span></div>';
    var p = im.parsed;
    if (p) {
      h += '<div class="st">3 \u00B7 Check the preview</div>';
      (p.warnings || []).forEach(function (w) { h += '<div class="warn">\u26A0 ' + esc(w) + '</div>'; });
      if (p.steps.length) {
        h += '<div style="overflow-x:auto"><table><thead><tr><th>#</th><th>Step</th><th>Protocol</th><th>Uses</th><th>Needs</th><th>Output</th><th>After</th></tr></thead><tbody>';
        p.steps.forEach(function (s, i) {
          var after = p.edges.filter(function (e) { return e.to === i; }).map(function (e) { return p.steps[e.from].n; }).join(', ');
          h += '<tr><td>' + esc(s.n) + '</td><td><b>' + esc(s.name) + '</b>' + (s.project ? '<div style="color:#8a7f72;font-size:11px">' + esc(s.project) + '</div>' : '') + '</td><td><select onchange="plImpProto(' + i + ',this.value)"><option value="">(none)</option>' + PL.protocols.map(function (q) { return '<option value="' + q.id + '"' + (q.id === s.protocol_id ? ' selected' : '') + '>' + esc(q.title) + '</option>'; }).join('') + '</select>' + (s.protocol_match === 'fuzzy' ? '<div style="color:#b0865a;font-size:11px">closest match to \u201C' + esc(s.protocol) + '\u201D</div>' : '') + '</td><td>' + esc((s.uses || []).join(', ')) + '</td><td>' + esc(s.depends || '') + '</td><td>' + esc(s.output || '') + '</td><td>' + esc(after || '\u2014') + '</td></tr>';
        });
        h += '</tbody></table></div><div class="row" style="margin-top:10px">';
        if (PL.current) h += '<label><input type="radio" name="pl-imp-t" ' + (im.target === 'this' ? 'checked' : '') + ' onchange="plImpTarget(\'this\')"> add to \u201C' + esc(PL.current.pipeline.name) + '\u201D</label>';
        h += '<label><input type="radio" name="pl-imp-t" ' + (im.target === 'new' ? 'checked' : '') + ' onchange="plImpTarget(\'new\')"> a new pipeline called</label><input type="text" value="' + esc(im.name) + '" oninput="plImpName(this.value)" style="width:220px"><button class="pl-btn pl-btn-p" onclick="plImpGo()">Import ' + p.steps.length + ' step' + (p.steps.length === 1 ? '' : 's') + '</button></div>';
      }
    }
    o.innerHTML = h + '</div>';
  }


/* BEGIN (pipeline-strands) */
  /* Pipeline strands (pipeline-strands). Steps can carry a strand (pipeline_steps.strand: "A", "Cloning" ...). This block, inside the page closure like pipeline-plus:
     * draws every strand as a soft band with a vertical label behind its steps (#pl-lanes, from the node positions, so the bands follow when you drag); toolbar toggle "Lanes".
     * Fit to page, for a pipeline that has strands, lays it out as lanes (the same layout the importer uses: a step is always to the right of what it needs, one row per strand) and zooms to fit.
     * The import preview says how many strands it found instead of listing them. */
  PL.lanes = true;
  var PLN = { fill: ['#eef4ee', '#ebf1f8', '#f9f0e1', '#f2ebf7', '#f9ebeb', '#e8f4f2', '#f5f3df', '#efefef'], ink: ['#5b7a5e', '#4f7099', '#a9792d', '#7d5a99', '#a85a5a', '#3f8a82', '#8a8530', '#777777'] };
  function plHasStrands() { return !!(PL.current && PL.current.steps.some(function (s) { return s.strand; })); }
  function plLaneHtml() {
    if (!PL.current || PL.lanes === false) return '';
    var by = {}, order = []; PL.current.steps.forEach(function (s) { if (!s.strand) return; if (!by[s.strand]) { by[s.strand] = []; order.push(s.strand); } by[s.strand].push(s); });
    if (!order.length) return '';
    var minId = function (k) { return Math.min.apply(null, by[k].map(function (s) { return s.id; })); };
    order.sort(function (a, b) { return minId(a) - minId(b); });
    var xs = PL.current.steps.map(function (s) { return s.pos_x; }), x0 = Math.min.apply(null, xs) - 52, x1 = Math.max.apply(null, xs) + NW + 36, h = '';
    order.forEach(function (k, i) {
      var ss = by[k], y0 = Math.min.apply(null, ss.map(function (s) { return s.pos_y; })) - 16, y1 = Math.max.apply(null, ss.map(function (s) { return s.pos_y; })) + NH + 16, c = i % PLN.fill.length, lab = k.length > 18 ? k.slice(0, 17) + '\u2026' : k;
      h += '<g class="pl-lane" data-strand="' + esc(k) + '" style="pointer-events:none"><rect x="' + x0 + '" y="' + y0 + '" width="' + (x1 - x0) + '" height="' + (y1 - y0) + '" rx="10" fill="' + PLN.fill[c] + '"/>' +
        '<text transform="rotate(-90)" x="' + (-(y0 + y1) / 2) + '" y="' + (x0 + 16) + '" text-anchor="middle" font-size="12" font-weight="600" fill="' + PLN.ink[c] + '">' + esc(lab) + '</text></g>';
    });
    return h;
  }
  var oCanvasS = plCanvas;
  plCanvas = function () {
    var h = oCanvasS.apply(this, arguments); if (!PL.current) return h; var lh = plLaneHtml();
    if (lh) h = h.replace('<g id="pl-edges">', '<g id="pl-lanes">' + lh + '</g><g id="pl-edges">');
    if (plHasStrands()) h = h.replace('<span class="pl-sep"></span><button class="pl-btn" onclick="plImportOpen()"', '<button class="pl-btn' + (PL.lanes === false ? '' : ' pl-btn-p') + '" onclick="plLanesToggle()" title="Show or hide the coloured band behind each strand">\u2261 Lanes</button><span class="pl-sep"></span><button class="pl-btn" onclick="plImportOpen()"');
    return h;
  };
  var oRedrS = plRedrGraph; plRedrGraph = function () { oRedrS.apply(this, arguments); var e = document.getElementById('pl-lanes'); if (e) e.innerHTML = plLaneHtml(); };
  window.plLanesToggle = function () { PL.lanes = PL.lanes === false; plDraw(); };

  /* the lane layout: the same algorithm and numbers as lane_layout() in features/pipeline_plus/router.py */
  function plLanePos() {
    var ss = PL.current.steps, idx = {}, i, GX = 40, GY = 30, LG = 54, M = 28; ss.forEach(function (s, k) { idx[s.id] = k; });
    var preds = ss.map(function () { return []; }); PL.current.edges.forEach(function (e) { var a = idx[e.from_step], b = idx[e.to_step]; if (a !== undefined && b !== undefined && a !== b) preds[b].push(a); });
    var depth = ss.map(function () { return 0; }), ch = true, it;
    for (it = 0; it <= ss.length && ch; it++) { ch = false; ss.forEach(function (s, b) { var d = 0; preds[b].forEach(function (a) { d = Math.max(d, depth[a] + 1); }); if (d > depth[b] && d <= ss.length) { depth[b] = d; ch = true; } }); }
    var order = [], minId = {}; ss.forEach(function (s) { if (s.strand) { if (order.indexOf(s.strand) < 0) order.push(s.strand); minId[s.strand] = Math.min(minId[s.strand] === undefined ? 1e12 : minId[s.strand], s.id); } });
    order.sort(function (a, b) { return minId[a] - minId[b]; }); if (ss.some(function (s) { return !s.strand; })) order.push('');
    var pos = [], top = M;
    order.forEach(function (lane) {
      var seen = {}, rows = 1;
      ss.map(function (s, k) { return k; }).filter(function (k) { return (ss[k].strand || '') === lane; }).sort(function (a, b) { return ss[a].id - ss[b].id; }).forEach(function (k) { var sub = seen[depth[k]] || 0; seen[depth[k]] = sub + 1; rows = Math.max(rows, sub + 1); pos.push({ id: ss[k].id, x: M + 32 + depth[k] * (NW + GX), y: top + sub * (NH + GY) }); });
      top += rows * (NH + GY) - GY + LG;
    });
    return pos;
  }
  var oFitS = window.plFit;
  window.plFit = function () {
    if (!plHasStrands()) return oFitS.apply(this, arguments);
    var pos = plLanePos(), b = plBox(), m = 28, w = 0, h = 0, lanes = {}; pos.forEach(function (p) { w = Math.max(w, p.x + NW); h = Math.max(h, p.y + NH); });
    PL.current.steps.forEach(function (s) { lanes[s.strand || ''] = 1; });
    var z = Math.max(0.1, Math.min(1, b.W / (w + 2 * m), b.H / (h + 2 * m))); z = Math.round(z * 100) / 100; /* an overview: it always fits, even if the text is then too small to read (zoom in to read) */ var snap = plSnapshot();
    plCommit(pos); PL.undo = snap; PL.zoom = z; PL.pan = { x: 6, y: 6 }; plDraw(); toast('Laid out in ' + Object.keys(lanes).length + ' lane' + (Object.keys(lanes).length === 1 ? '' : 's') + ' (zoom ' + Math.round(z * 100) + '%)');
  };

  /* the import preview: a one-line note instead of a list of strands */
  var oImpS = plImpDraw;
  plImpDraw = function () {
    oImpS.apply(this, arguments);
    try {
      var p = PL.imp && PL.imp.parsed, o = document.getElementById('pl-imp'); if (!p || !o || !p.strands || p.strands.length < 2 || o.querySelector('.pl-strand-note')) return;
      var st = o.querySelectorAll('.st'), el = st[st.length - 1]; if (!el) return;
      el.insertAdjacentHTML('afterend', '<div class="pl-strand-note" style="margin:4px 0 8px;font-size:12px;color:#5b7a5e">\u2261 ' + p.strands.length + ' parallel strands found. Each is laid out as its own lane, and the strand labels are taken out of the step names' + (p.goal_removed ? ' and out of the description' : '') + '.</div>');
    } catch (e) { /* the preview works without the note */ }
  };
/* END (pipeline-strands) */
/* END (pipeline-plus) */
window.plShowNew    = plShowNew;
window.plHideNew    = plHideNew;
window.plCreate     = plCreate;
window.plOpen       = plOpen;
window.plClose      = plClose;
window.plDelPipeline= plDelPipeline;
window.plSaveTitle  = plSaveTitle;
window.plSelStep    = plSelStep;
window.plAddStep    = plAddStep;
window.plEditStep   = plEditStep;
window.plCancelEdit = plCancelEdit;
window.plSaveStep   = plSaveStep;
window.plDelStep    = plDelStep;
window.plTogConn    = plTogConn;
window.plSyncReminders = plSyncReminders;

})(); /* end IIFE */
