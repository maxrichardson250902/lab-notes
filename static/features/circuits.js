/* Genetic Circuit Designer — SBOL Visual circuit drawing with sequence assignment */
/* global api, esc, toast, registerView */

// ── SBOL part definitions ──────────────────────────────────────────────
var SBOL_PARTS = [
  { key: 'promoter',    name: 'Promoter',       color: '#E8A838' },
  { key: 'rbs',         name: 'RBS',            color: '#D4AC0D' },
  { key: 'cds',         name: 'CDS',            color: '#4682B4' },
  { key: 'terminator',  name: 'Terminator',     color: '#C0392B' },
  { key: 'operator',    name: 'Operator',       color: '#8E44AD' },
  { key: 'insulator',   name: 'Insulator',      color: '#1ABC9C' },
  { key: 'origin',      name: 'Origin of Rep',  color: '#8E44AD' },
  { key: 'riboswitch',  name: 'Riboswitch',     color: '#E67E22' },
  { key: 'spacer',      name: 'Spacer',         color: '#BDC3C7' },
  { key: 'scar',        name: 'Scar',           color: '#95A5A6' },
  { key: 'backbone',    name: 'Backbone',       color: '#7F8C8D' },
  { key: 'tag',         name: 'Tag',            color: '#E67E22' },
  { key: 'misc',        name: 'Misc Feature',   color: '#95A5A6' },
];

// ── State ──────────────────────────────────────────────────────────────
var _cd = {
  sequences: [],
  seqFilter: '',
  seqvizReady: false,
  browseType: null,
  browseParsed: null,
  browseLoading: false,
  browseSel: { start: 0, end: 0, crossesOrigin: false },
  parts: [],
  selectedIdx: null,
  nextId: 1,
  name: 'New Circuit',
  dirty: false,
  savedId: null,
  seqPanelOpen: false,
  seqPanelTarget: null,
  savedDesigns: [],
  dragIdx: null,
  dragStartX: 0,
  compositeOpen: false,
};

// ── Cross-feature inbox ────────────────────────────────────────────────
window._circuitInbox = window._circuitInbox || [];

// ── Helpers ────────────────────────────────────────────────────────────
function _cdActiveParts() {
  return _cd.parts.filter(function(p) { return p.seq && p.enabled !== false; });
}
function _cdGetSelSeq(seq, start, end) {
  if (start <= end) return seq.substring(start, end);
  return seq.substring(start) + seq.substring(0, end);
}
function _cdSelLen(seq, start, end) {
  if (start <= end) return end - start;
  return (seq.length - start) + end;
}

// ── Script loading ─────────────────────────────────────────────────────
function _loadScript(src) {
  return new Promise(function(resolve, reject) {
    var existing = document.querySelector('script[src="' + src + '"]');
    if (existing) { resolve(); return; }
    var s = document.createElement('script');
    s.src = src; s.onload = resolve;
    s.onerror = function() { reject(new Error('Failed: ' + src)); };
    document.head.appendChild(s);
  });
}

var _cdScriptsLoaded = false;
function _cdEnsureScripts() {
  if (_cdScriptsLoaded) return Promise.resolve();
  var chain = Promise.resolve();
  if (!window.seqviz) chain = chain.then(function() { return _loadScript('https://unpkg.com/seqviz'); });
  return chain.then(function() {
      _cdScriptsLoaded = true;
      _cd.seqvizReady = true;
    })
    .catch(function(e) { console.error('SeqViz load failed:', e); });
}

// ── SVG Symbol Drawing ─────────────────────────────────────────────────
function _cdDrawSymbol(type, x, y, color, direction, hasSeq) {
  var fill = hasSeq ? color : 'none';
  var stroke = color;
  var dash = hasSeq ? '' : ' stroke-dasharray="4,3"';
  var sw = ' stroke-width="2"';
  var g = '';
  var tx = (direction === -1) ? ' transform="translate(' + (2 * x + 50) + ',0) scale(-1,1)"' : '';

  switch (type) {
    case 'promoter':
      g = '<g' + tx + '>'
        + '<line x1="' + x + '" y1="' + y + '" x2="' + (x + 20) + '" y2="' + y + '" stroke="' + stroke + '"' + sw + dash + '/>'
        + '<line x1="' + (x + 20) + '" y1="' + y + '" x2="' + (x + 20) + '" y2="' + (y - 25) + '" stroke="' + stroke + '"' + sw + dash + '/>'
        + '<polygon points="' + (x + 20) + ',' + (y - 25) + ' ' + (x + 45) + ',' + (y - 25) + ' ' + (x + 40) + ',' + (y - 30) + '" fill="' + fill + '" stroke="' + stroke + '"' + sw + dash + '/>'
        + '</g>';
      break;
    case 'rbs':
      g = '<g' + tx + '>'
        + '<path d="M ' + x + ' ' + y + ' A 15 15 0 0 1 ' + (x + 30) + ' ' + y + '" fill="' + fill + '" stroke="' + stroke + '"' + sw + dash + '/>'
        + '</g>';
      break;
    case 'cds':
      var pts = x + ',' + (y - 18) + ' ' + (x + 35) + ',' + (y - 18) + ' ' + (x + 50) + ',' + y + ' ' + (x + 35) + ',' + (y + 18) + ' ' + x + ',' + (y + 18);
      g = '<g' + tx + '><polygon points="' + pts + '" fill="' + fill + '" stroke="' + stroke + '"' + sw + dash + '/></g>';
      break;
    case 'terminator':
      g = '<g' + tx + '>'
        + '<line x1="' + (x + 25) + '" y1="' + y + '" x2="' + (x + 25) + '" y2="' + (y - 28) + '" stroke="' + stroke + '"' + sw + dash + '/>'
        + '<line x1="' + (x + 10) + '" y1="' + (y - 28) + '" x2="' + (x + 40) + '" y2="' + (y - 28) + '" stroke="' + stroke + '"' + sw + dash + '/>'
        + '</g>';
      break;
    case 'operator':
      var dp = 'M ' + (x + 25) + ' ' + (y - 18) + ' L ' + (x + 43) + ' ' + y + ' L ' + (x + 25) + ' ' + (y + 18) + ' L ' + (x + 7) + ' ' + y + ' Z';
      g = '<g' + tx + '><path d="' + dp + '" fill="' + fill + '" stroke="' + stroke + '"' + sw + dash + '/></g>';
      break;
    case 'insulator':
      g = '<g' + tx + '>'
        + '<rect x="' + (x + 8) + '" y="' + (y - 18) + '" width="14" height="36" rx="2" fill="' + fill + '" stroke="' + stroke + '"' + sw + dash + '/>'
        + '<rect x="' + (x + 28) + '" y="' + (y - 18) + '" width="14" height="36" rx="2" fill="' + fill + '" stroke="' + stroke + '"' + sw + dash + '/>'
        + '</g>';
      break;
    case 'origin':
      g = '<g' + tx + '><circle cx="' + (x + 25) + '" cy="' + (y - 5) + '" r="16" fill="' + fill + '" stroke="' + stroke + '"' + sw + dash + '/></g>';
      break;
    case 'riboswitch':
      g = '<g' + tx + '>'
        + '<path d="M ' + x + ' ' + y + ' Q ' + (x + 12) + ' ' + (y - 30) + ' ' + (x + 25) + ' ' + (y - 15) + ' Q ' + (x + 38) + ' ' + y + ' ' + (x + 50) + ' ' + y + '" fill="none" stroke="' + stroke + '"' + sw + dash + '/>'
        + '</g>';
      break;
    case 'spacer':
      g = '<g' + tx + '>'
        + '<line x1="' + x + '" y1="' + y + '" x2="' + (x + 50) + '" y2="' + y + '" stroke="' + stroke + '" stroke-width="2" stroke-dasharray="6,4"/>'
        + '</g>';
      break;
    case 'scar':
      g = '<g' + tx + '>'
        + '<line x1="' + (x + 15) + '" y1="' + (y - 12) + '" x2="' + (x + 35) + '" y2="' + (y + 12) + '" stroke="' + stroke + '"' + sw + dash + '/>'
        + '<line x1="' + (x + 35) + '" y1="' + (y - 12) + '" x2="' + (x + 15) + '" y2="' + (y + 12) + '" stroke="' + stroke + '"' + sw + dash + '/>'
        + '</g>';
      break;
    case 'tag':
      var fp = x + ',' + (y - 16) + ' ' + (x + 40) + ',' + (y - 16) + ' ' + (x + 40) + ',' + (y + 8) + ' ' + (x + 20) + ',' + (y + 16) + ' ' + x + ',' + (y + 8);
      g = '<g' + tx + '><polygon points="' + fp + '" fill="' + fill + '" stroke="' + stroke + '"' + sw + dash + '/></g>';
      break;
    case 'backbone':
    case 'misc':
    default:
      g = '<g' + tx + '><rect x="' + (x + 5) + '" y="' + (y - 16) + '" width="40" height="32" rx="3" fill="' + fill + '" stroke="' + stroke + '"' + sw + dash + '/></g>';
      break;
  }
  return g;
}

// ── Canvas SVG ─────────────────────────────────────────────────────────
function _cdRenderCanvas() {
  var el = document.getElementById('cd-canvas');
  if (!el) return;
  var parts = _cd.parts;
  var gap = 5;
  var partW = 55;
  var totalW = Math.max(parts.length * partW + 80, 400);
  var h = 140;
  var baseY = 70;

  var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="' + h + '" viewBox="0 0 ' + totalW + ' ' + h + '" style="cursor:default">';

  // Backbone line
  if (parts.length > 0) {
    var x1 = 15;
    var x2 = parts.length * partW + 25;
    svg += '<line x1="' + x1 + '" y1="' + baseY + '" x2="' + x2 + '" y2="' + baseY + '" stroke="#8a7f72" stroke-width="2.5"/>';
  }

  for (var i = 0; i < parts.length; i++) {
    var p = parts[i];
    var px = 20 + i * partW;
    var isDisabled = p.enabled === false;
    var opacity = isDisabled ? '0.3' : '1';

    // Selection highlight
    if (_cd.selectedIdx === i) {
      svg += '<rect x="' + (px - 2) + '" y="' + (baseY - 35) + '" width="54" height="70" rx="5" fill="' + p.color + '" fill-opacity="0.13" stroke="' + p.color + '" stroke-width="1.5" stroke-dasharray="4,2"/>';
    }

    // Hit target (invisible, for clicks)
    svg += '<rect x="' + px + '" y="' + (baseY - 35) + '" width="50" height="70" fill="transparent" data-idx="' + i + '" style="cursor:pointer"/>';

    // Symbol + label with opacity for disabled
    svg += '<g opacity="' + opacity + '">';
    svg += _cdDrawSymbol(p.type, px, baseY, p.color, p.direction, !!p.seq);

    // Label
    var lbl = esc(p.name.length > 8 ? p.name.substring(0, 7) + '\u2026' : p.name);
    svg += '<text x="' + (px + 25) + '" y="' + (baseY + 38) + '" text-anchor="middle" font-size="10" font-family="SF Mono,Monaco,Consolas,monospace" fill="#4a4139">' + lbl + '</text>';
    svg += '</g>';
  }

  svg += '</svg>';
  el.innerHTML = svg;

  // Attach click/dblclick/drag handlers
  var rects = el.querySelectorAll('rect[data-idx]');
  for (var j = 0; j < rects.length; j++) {
    (function(rect) {
      var idx = parseInt(rect.getAttribute('data-idx'), 10);
      rect.addEventListener('click', function(e) {
        e.stopPropagation();
        _cdSelectPart(idx);
      });
      rect.addEventListener('dblclick', function(e) {
        e.stopPropagation();
        _cdOpenSeqPanel(idx);
      });
      rect.addEventListener('mousedown', function(e) {
        _cd.dragIdx = idx;
        _cd.dragStartX = e.clientX;
      });
    })(rects[j]);
  }

  // Click on empty = deselect
  el.addEventListener('click', function(e) {
    if (!e.target.getAttribute('data-idx')) {
      _cd.selectedIdx = null;
      _cdRenderInspector();
      _cdRenderCanvas();
    }
  });
}

// Drag-to-reorder
document.addEventListener('mousemove', function(e) {
  if (_cd.dragIdx === null) return;
  var dx = e.clientX - _cd.dragStartX;
  if (Math.abs(dx) > 30) {
    var dir = dx > 0 ? 1 : -1;
    var newIdx = _cd.dragIdx + dir;
    if (newIdx >= 0 && newIdx < _cd.parts.length) {
      var tmp = _cd.parts[_cd.dragIdx];
      _cd.parts[_cd.dragIdx] = _cd.parts[newIdx];
      _cd.parts[newIdx] = tmp;
      if (_cd.selectedIdx === _cd.dragIdx) _cd.selectedIdx = newIdx;
      _cd.dragIdx = newIdx;
      _cd.dragStartX = e.clientX;
      _cd.dirty = true;
      _cdRenderCanvas();
    }
  }
});
document.addEventListener('mouseup', function() {
  _cd.dragIdx = null;
});

// ── Part operations ────────────────────────────────────────────────────
function _cdAddPart(key) {
  var def = SBOL_PARTS.find(function(p) { return p.key === key; });
  if (!def) return;
  _cd.parts.push({
    id: _cd.nextId++,
    type: key,
    name: def.name,
    color: def.color,
    seq: '',
    seqSource: '',
    direction: 1,
    enabled: true,
  });
  _cd.dirty = true;
  _cd.selectedIdx = _cd.parts.length - 1;
  _cdRenderCanvas();
  _cdRenderInspector();
  _cdRenderComposite();
}
window.cdAddPart = _cdAddPart;

function _cdSelectPart(idx) {
  _cd.selectedIdx = idx;
  _cdRenderCanvas();
  _cdRenderInspector();
}

function _cdDeletePart() {
  if (_cd.selectedIdx === null) return;
  _cd.parts.splice(_cd.selectedIdx, 1);
  _cd.selectedIdx = null;
  _cd.dirty = true;
  _cdRenderCanvas();
  _cdRenderInspector();
  _cdRenderComposite();
}
window.cdDeletePart = _cdDeletePart;

// ── Inspector panel ────────────────────────────────────────────────────
function _cdRenderInspector() {
  var el = document.getElementById('cd-inspector');
  if (!el) return;
  if (_cd.selectedIdx === null || !_cd.parts[_cd.selectedIdx]) {
    el.innerHTML = '<div style="color:#8a7f72;padding:18px;text-align:center;font-size:.85rem">Click a part on the canvas to inspect it</div>';
    return;
  }
  var p = _cd.parts[_cd.selectedIdx];
  var idx = _cd.selectedIdx;
  var seqInfo = p.seq
    ? '<span style="color:#5b7a5e;font-weight:600">' + p.seq.length + ' bp</span>' + (p.seqSource ? ' <span style="color:#8a7f72">from ' + esc(p.seqSource) + '</span>' : '')
    : '<span style="color:#8a7f72">No sequence assigned</span>';

  var seqPreview = '';
  if (p.seq) {
    var displaySeq = p.seq.length > 200 ? p.seq.substring(0, 100) + ' ... ' + p.seq.substring(p.seq.length - 100) : p.seq;
    seqPreview = '<div style="margin-top:10px;border-top:1px solid #d5cec0;padding-top:8px">'
      + '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:4px">'
      + '<span style="font-size:.72rem;text-transform:uppercase;letter-spacing:.12em;color:#8a7f72">Sequence</span>'
      + '<button onclick="cdCopyPartSeq()" style="padding:2px 8px;border:1px solid #d5cec0;border-radius:3px;background:#faf8f4;cursor:pointer;font-size:.75rem;color:#4a4139">Copy</button>'
      + '</div>'
      + '<div style="background:#f0ebe3;border:1px solid #d5cec0;border-radius:4px;padding:6px 8px;font-family:SF Mono,Monaco,Consolas,monospace;font-size:.75rem;color:#4a4139;max-height:80px;overflow-y:auto;word-break:break-all;line-height:1.4">' + esc(displaySeq) + '</div>'
      + '</div>';
  }

  var enabledChecked = p.enabled !== false ? 'checked' : '';

  el.innerHTML = '<div style="padding:12px 16px">'
    + '<div style="display:flex;align-items:center;gap:10px;margin-bottom:10px">'
    + '<input id="cd-part-enabled" type="checkbox" ' + enabledChecked + ' onchange="cdToggleEnabled()" title="Include in composite" style="width:16px;height:16px;cursor:pointer" />'
    + '<label style="font-size:.72rem;text-transform:uppercase;letter-spacing:.12em;color:#8a7f72">Name</label>'
    + '<input id="cd-part-name" type="text" value="' + esc(p.name) + '" style="flex:1;padding:4px 8px;border:1px solid #d5cec0;border-radius:4px;background:#f0ebe3;font-family:SF Mono,Monaco,Consolas,monospace;font-size:.85rem;color:#4a4139" />'
    + '<label style="font-size:.72rem;text-transform:uppercase;letter-spacing:.12em;color:#8a7f72">Color</label>'
    + '<input id="cd-part-color" type="color" value="' + p.color + '" style="width:32px;height:28px;border:1px solid #d5cec0;border-radius:4px;cursor:pointer;background:none" />'
    + '</div>'
    + '<div style="display:flex;align-items:center;gap:10px;margin-bottom:10px">'
    + '<label style="font-size:.72rem;text-transform:uppercase;letter-spacing:.12em;color:#8a7f72">Direction</label>'
    + '<button onclick="cdSetDir(1)" style="padding:3px 10px;border:1px solid ' + (p.direction === 1 ? '#5b7a5e' : '#d5cec0') + ';border-radius:4px;background:' + (p.direction === 1 ? '#5b7a5e' : '#faf8f4') + ';color:' + (p.direction === 1 ? '#fff' : '#4a4139') + ';cursor:pointer;font-size:.85rem">\u2192 Fwd</button>'
    + '<button onclick="cdSetDir(-1)" style="padding:3px 10px;border:1px solid ' + (p.direction === -1 ? '#5b7a5e' : '#d5cec0') + ';border-radius:4px;background:' + (p.direction === -1 ? '#5b7a5e' : '#faf8f4') + ';color:' + (p.direction === -1 ? '#fff' : '#4a4139') + ';cursor:pointer;font-size:.85rem">\u2190 Rev</button>'
    + '<span style="margin-left:auto">' + seqInfo + '</span>'
    + '</div>'
    + '<div style="display:flex;gap:8px;flex-wrap:wrap">'
    + '<button onclick="cdOpenSeqPanel()" style="padding:5px 12px;background:#5b7a5e;color:#fff;border:none;border-radius:4px;cursor:pointer;font-size:.82rem">\uD83D\uDCC2 Assign Sequence</button>'
    + '<button onclick="cdPasteSeq()" style="padding:5px 12px;background:#faf8f4;border:1px solid #d5cec0;border-radius:4px;cursor:pointer;font-size:.82rem;color:#4a4139">\uD83D\uDCCB Paste</button>'
    + '<button onclick="cdClearSeq()" style="padding:5px 12px;background:#faf8f4;border:1px solid #d5cec0;border-radius:4px;cursor:pointer;font-size:.82rem;color:#4a4139">\u2715 Clear Seq</button>'
    + (p.seq ? '<button onclick="cdSavePartToDB()" style="padding:5px 12px;background:#faf8f4;border:1px solid #5b7a5e;border-radius:4px;cursor:pointer;font-size:.82rem;color:#5b7a5e">\uD83D\uDCBE Save to DB</button>' : '')
    + '<button onclick="cdDeletePart()" style="padding:5px 12px;background:#faf8f4;border:1px solid #C0392B;border-radius:4px;cursor:pointer;font-size:.82rem;color:#C0392B;margin-left:auto">\uD83D\uDDD1 Delete</button>'
    + '</div>'
    + seqPreview
    + '</div>';

  // Bind change events
  var nameInput = document.getElementById('cd-part-name');
  var colorInput = document.getElementById('cd-part-color');
  if (nameInput) {
    nameInput.addEventListener('input', function() {
      if (_cd.parts[idx]) { _cd.parts[idx].name = this.value; _cd.dirty = true; _cdRenderCanvas(); }
    });
  }
  if (colorInput) {
    colorInput.addEventListener('input', function() {
      if (_cd.parts[idx]) { _cd.parts[idx].color = this.value; _cd.dirty = true; _cdRenderCanvas(); }
    });
  }
}

function _cdSetDir(d) {
  if (_cd.selectedIdx !== null && _cd.parts[_cd.selectedIdx]) {
    _cd.parts[_cd.selectedIdx].direction = d;
    _cd.dirty = true;
    _cdRenderCanvas();
    _cdRenderInspector();
  }
}
window.cdSetDir = _cdSetDir;

function _cdToggleEnabled() {
  if (_cd.selectedIdx !== null && _cd.parts[_cd.selectedIdx]) {
    _cd.parts[_cd.selectedIdx].enabled = !(_cd.parts[_cd.selectedIdx].enabled !== false);
    _cd.dirty = true;
    _cdRenderCanvas();
    _cdRenderInspector();
    _cdRenderComposite();
  }
}
window.cdToggleEnabled = _cdToggleEnabled;

function _cdSaveComposite() {
  var active = _cdActiveParts();
  if (!active.length) { toast('No enabled parts with sequences'); return; }
  var fullSeq = active.map(function(p) { return p.seq; }).join('');
  // Build annotations at part boundaries
  var anns = [];
  var offset = 0;
  active.forEach(function(p) {
    anns.push({ name: p.name, start: offset, end: offset + p.seq.length, direction: p.direction, color: p.color, type: p.type });
    offset += p.seq.length;
  });
  // Use the circuits save-to-db endpoint
  api('POST', '/api/circuits/export-gb', {
    name: _cd.name || 'Circuit',
    parts: active.map(function(p) {
      return { name: p.name, seq: p.seq, type: p.type, color: p.color, direction: p.direction };
    }),
  }).then(function(r) {
    // Save as plasmid via cloning bulk-save
    var saveName = prompt('Save composite as:', _cd.name || 'Circuit');
    if (!saveName) return;
    return api('POST', '/api/cloning/bulk-save', {
      items: [{
        name: saveName,
        seq: fullSeq,
        type: 'plasmid',
        annotations: anns,
        /* "Save composite" goes through the cloning bulk-save path and saves
           the whole assembled construct as a plasmid — circular by definition.
           The newer save modal has a per-save toggle, but this older entry
           point doesn't, so default to circular as the sensible plasmid behaviour. */
        topology: 'circular',
      }],
      overwrite: true,
    });
  }).then(function(data) {
    if (data) toast('Saved composite: ' + data.saved[0].name + ' (' + data.saved[0].type + ')');
  }).catch(function(e) { toast('Save failed: ' + e.message); });
}
window.cdSaveComposite = _cdSaveComposite;

function _cdClearSeq() {
  if (_cd.selectedIdx !== null && _cd.parts[_cd.selectedIdx]) {
    _cd.parts[_cd.selectedIdx].seq = '';
    _cd.parts[_cd.selectedIdx].seqSource = '';
    _cd.dirty = true;
    _cdRenderCanvas();
    _cdRenderInspector();
    _cdRenderComposite();
  }
}
window.cdClearSeq = _cdClearSeq;

function _cdCopyPartSeq() {
  if (_cd.selectedIdx !== null && _cd.parts[_cd.selectedIdx] && _cd.parts[_cd.selectedIdx].seq) {
    navigator.clipboard.writeText(_cd.parts[_cd.selectedIdx].seq).then(function() { toast('Sequence copied'); });
  }
}
window.cdCopyPartSeq = _cdCopyPartSeq;

// ── Save-to-DB modal ──────────────────────────────────────────────────
var SAVE_TARGETS = [
  { key: 'parts',     label: 'Parts',     fields: ['name','description','sequence','project','subcategory','part_type','notes'] },
  { key: 'kit_parts', label: 'Kit Parts', fields: ['name','kit_name','part_type','description'] },
  { key: 'plasmids',  label: 'Plasmids',  fields: ['name','use'] },
  { key: 'primers',   label: 'Primers',   fields: ['name','sequence','use'] },
  { key: 'gblocks',   label: 'gBlocks',   fields: ['name','sequence','project','use','notes'] },
];

function _cdOpenSaveModal(mode) {
  // mode: 'single' or 'all'
  if (mode === 'single') {
    if (_cd.selectedIdx === null || !_cd.parts[_cd.selectedIdx] || !_cd.parts[_cd.selectedIdx].seq) {
      toast('No sequence to save'); return;
    }
  } else {
    var withSeq = _cdActiveParts();
    if (!withSeq.length) { toast('No parts have sequences'); return; }
  }
  _cd._saveMode = mode;
  _cd._saveTarget = 'parts';
  _cdRenderSaveModal();
}
window.cdSavePartToDB = function() { _cdOpenSaveModal('single'); };
window.cdSaveAllPartsToDB = function() { _cdOpenSaveModal('all'); };

function _cdCloseSaveModal() {
  var el = document.getElementById('cd-save-modal');
  if (el) el.remove();
}
window.cdCloseSaveModal = _cdCloseSaveModal;

function _cdSetSaveTarget(key) {
  _cd._saveTarget = key;
  _cdRenderSaveModal();
}
window.cdSetSaveTarget = _cdSetSaveTarget;

function _cdRenderSaveModal() {
  _cdCloseSaveModal();
  var mode = _cd._saveMode;
  var targetKey = _cd._saveTarget;
  var target = SAVE_TARGETS.find(function(t) { return t.key === targetKey; });

  // Gather parts to save
  var partsToSave = [];
  if (mode === 'single') {
    partsToSave = [_cd.parts[_cd.selectedIdx]];
  } else {
    partsToSave = _cdActiveParts();
  }

  var overlay = document.createElement('div');
  overlay.id = 'cd-save-modal';
  overlay.style.cssText = 'position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(60,52,42,.35);z-index:2000;display:flex;align-items:center;justify-content:center';

  var partsList = partsToSave.map(function(p) {
    return '<div style="padding:4px 0;font-size:.85rem"><span style="color:#5b7a5e;font-weight:600">' + esc(p.name) + '</span> <span style="color:#8a7f72">' + p.seq.length + ' bp</span></div>';
  }).join('');

  // Target selector tabs
  var tabs = SAVE_TARGETS.map(function(t) {
    var active = t.key === targetKey;
    return '<button onclick="cdSetSaveTarget(\x27' + t.key + '\x27)" style="padding:5px 12px;border:1px solid ' + (active ? '#5b7a5e' : '#d5cec0') + ';border-radius:4px;background:' + (active ? '#5b7a5e' : '#faf8f4') + ';color:' + (active ? '#fff' : '#4a4139') + ';cursor:pointer;font-size:.82rem">' + t.label + '</button>';
  }).join('');

  // Extra fields based on target
  var extraFields = '';
  if (targetKey === 'parts') {
    extraFields = '<div style="display:flex;gap:8px;margin-bottom:8px">'
      + '<div style="flex:1"><label style="font-size:.72rem;text-transform:uppercase;letter-spacing:.12em;color:#8a7f72">Project</label>'
      + '<input id="cd-save-project" list="global-projects" type="text" value="' + esc(_cd.name) + '" style="width:100%;padding:4px 8px;border:1px solid #d5cec0;border-radius:4px;background:#f0ebe3;font-size:.85rem;color:#4a4139;box-sizing:border-box;margin-top:2px" /></div>'
      + '<div style="flex:1"><label style="font-size:.72rem;text-transform:uppercase;letter-spacing:.12em;color:#8a7f72">Subcategory</label>'
      + '<input id="cd-save-subcategory" type="text" value="" style="width:100%;padding:4px 8px;border:1px solid #d5cec0;border-radius:4px;background:#f0ebe3;font-size:.85rem;color:#4a4139;box-sizing:border-box;margin-top:2px" /></div>'
      + '</div>'
      + '<div style="margin-bottom:8px"><label style="font-size:.72rem;text-transform:uppercase;letter-spacing:.12em;color:#8a7f72">Notes</label>'
      + '<input id="cd-save-notes" type="text" value="" placeholder="Optional notes..." style="width:100%;padding:4px 8px;border:1px solid #d5cec0;border-radius:4px;background:#f0ebe3;font-size:.85rem;color:#4a4139;box-sizing:border-box;margin-top:2px" /></div>';
  } else if (targetKey === 'kit_parts') {
    extraFields = '<div style="display:flex;gap:8px;margin-bottom:8px">'
      + '<div style="flex:1"><label style="font-size:.72rem;text-transform:uppercase;letter-spacing:.12em;color:#8a7f72">Kit Name</label>'
      + '<input id="cd-save-kit" type="text" value="Circuit Design" style="width:100%;padding:4px 8px;border:1px solid #d5cec0;border-radius:4px;background:#f0ebe3;font-size:.85rem;color:#4a4139;box-sizing:border-box;margin-top:2px" /></div>'
      + '</div>';
  } else if (targetKey === 'plasmids') {
    extraFields = '<div style="margin-bottom:8px"><label style="font-size:.72rem;text-transform:uppercase;letter-spacing:.12em;color:#8a7f72">Use / Description</label>'
      + '<input id="cd-save-use" type="text" value="Circuit design: ' + esc(_cd.name) + '" style="width:100%;padding:4px 8px;border:1px solid #d5cec0;border-radius:4px;background:#f0ebe3;font-size:.85rem;color:#4a4139;box-sizing:border-box;margin-top:2px" /></div>';
  } else if (targetKey === 'primers') {
    extraFields = '<div style="margin-bottom:8px"><label style="font-size:.72rem;text-transform:uppercase;letter-spacing:.12em;color:#8a7f72">Use / Description</label>'
      + '<input id="cd-save-use" type="text" value="Circuit design: ' + esc(_cd.name) + '" style="width:100%;padding:4px 8px;border:1px solid #d5cec0;border-radius:4px;background:#f0ebe3;font-size:.85rem;color:#4a4139;box-sizing:border-box;margin-top:2px" /></div>';
  } else if (targetKey === 'gblocks') {
    extraFields = '<div style="display:flex;gap:8px;margin-bottom:8px">'
      + '<div style="flex:1"><label style="font-size:.72rem;text-transform:uppercase;letter-spacing:.12em;color:#8a7f72">Project</label>'
      + '<input id="cd-save-project" list="global-projects" type="text" value="' + esc(_cd.name) + '" style="width:100%;padding:4px 8px;border:1px solid #d5cec0;border-radius:4px;background:#f0ebe3;font-size:.85rem;color:#4a4139;box-sizing:border-box;margin-top:2px" /></div>'
      + '<div style="flex:1"><label style="font-size:.72rem;text-transform:uppercase;letter-spacing:.12em;color:#8a7f72">Use</label>'
      + '<input id="cd-save-use" type="text" value="Circuit design: ' + esc(_cd.name) + '" style="width:100%;padding:4px 8px;border:1px solid #d5cec0;border-radius:4px;background:#f0ebe3;font-size:.85rem;color:#4a4139;box-sizing:border-box;margin-top:2px" /></div>'
      + '</div>'
      + '<div style="margin-bottom:8px"><label style="font-size:.72rem;text-transform:uppercase;letter-spacing:.12em;color:#8a7f72">Notes</label>'
      + '<input id="cd-save-notes" type="text" value="" placeholder="Optional notes..." style="width:100%;padding:4px 8px;border:1px solid #d5cec0;border-radius:4px;background:#f0ebe3;font-size:.85rem;color:#4a4139;box-sizing:border-box;margin-top:2px" /></div>';
  }

  // Topology toggle — applies to the .gb file that gets written. Defaults to
  // circular when target is plasmid (the obvious case), linear everywhere else.
  var defaultCircular = (targetKey === 'plasmids');
  var topologyBlock = '<div style="margin-bottom:8px;display:flex;align-items:center;gap:10px;padding:8px 10px;background:#f0ebe3;border:1px solid #d5cec0;border-radius:4px">'
    + '<label style="font-size:.72rem;text-transform:uppercase;letter-spacing:.12em;color:#8a7f72;flex-shrink:0">Topology</label>'
    + '<label style="display:flex;align-items:center;gap:4px;cursor:pointer;font-size:.85rem;color:#4a4139">'
    + '  <input type="radio" name="cd-save-topology" value="circular" ' + (defaultCircular ? 'checked' : '') + ' style="margin:0" /> Circular'
    + '</label>'
    + '<label style="display:flex;align-items:center;gap:4px;cursor:pointer;font-size:.85rem;color:#4a4139">'
    + '  <input type="radio" name="cd-save-topology" value="linear" ' + (!defaultCircular ? 'checked' : '') + ' style="margin:0" /> Linear'
    + '</label>'
    + '<span style="flex:1;font-size:.72rem;color:#8a7f72;text-align:right">'
    + (defaultCircular ? 'Plasmid \u2192 defaults to circular' : 'Default for ' + (target ? target.label : targetKey))
    + '</span>'
    + '</div>';
  extraFields += topologyBlock;

  // When saving multiple parts to plasmids, combine into ONE row — flag this
  // so the user isn't surprised. For other multi-part targets, one row per part.
  var combineNotice = '';
  if (mode !== 'single' && targetKey === 'plasmids' && partsToSave.length > 1) {
    combineNotice = '<div style="margin-bottom:8px;padding:6px 10px;background:#fff4d6;border:1px solid #e8c569;border-radius:4px;font-size:.78rem;color:#7a5a1d">'
      + '\u24D8 ' + partsToSave.length + ' parts will be combined into <strong>one plasmid</strong> containing the full circuit.'
      + '</div>';
  }

  overlay.innerHTML = '<div style="background:#faf8f4;border:1px solid #d5cec0;border-radius:8px;padding:20px;width:480px;max-width:90vw;max-height:80vh;overflow-y:auto;box-shadow:0 8px 40px rgba(0,0,0,.18)">'
    + '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px">'
    + '<span style="font-weight:700;font-size:1rem;color:#4a4139">Save ' + (mode === 'single' ? 'Part' : partsToSave.length + ' Parts') + ' to Database</span>'
    + '<button onclick="cdCloseSaveModal()" style="background:none;border:none;font-size:1.2rem;cursor:pointer;color:#8a7f72">\u2715</button>'
    + '</div>'
    + '<div style="font-size:.72rem;text-transform:uppercase;letter-spacing:.12em;color:#8a7f72;margin-bottom:6px">Save to</div>'
    + '<div style="display:flex;gap:6px;margin-bottom:14px;flex-wrap:wrap">' + tabs + '</div>'
    + '<div style="font-size:.72rem;text-transform:uppercase;letter-spacing:.12em;color:#8a7f72;margin-bottom:6px">' + (mode === 'single' ? 'Part' : 'Parts') + ' to save</div>'
    + '<div style="background:#f0ebe3;border:1px solid #d5cec0;border-radius:4px;padding:8px 10px;margin-bottom:14px;max-height:120px;overflow-y:auto">' + partsList + '</div>'
    + combineNotice
    + extraFields
    + '<div style="display:flex;justify-content:flex-end;gap:8px;margin-top:14px">'
    + '<button onclick="cdCloseSaveModal()" style="padding:6px 16px;border:1px solid #d5cec0;border-radius:4px;background:#faf8f4;cursor:pointer;font-size:.85rem;color:#4a4139">Cancel</button>'
    + '<button onclick="cdConfirmSave()" style="padding:6px 16px;border:none;border-radius:4px;background:#5b7a5e;color:#fff;cursor:pointer;font-size:.85rem">\uD83D\uDCBE Save</button>'
    + '</div>'
    + '</div>';

  document.body.appendChild(overlay);
  // Close on overlay click
  overlay.addEventListener('click', function(e) { if (e.target === overlay) _cdCloseSaveModal(); });
}

function _cdConfirmSave() {
  var mode = _cd._saveMode;
  var targetKey = _cd._saveTarget;
  var partsToSave = [];
  if (mode === 'single') {
    partsToSave = [_cd.parts[_cd.selectedIdx]];
  } else {
    partsToSave = _cdActiveParts();
  }

  // Gather extra fields
  var extra = {};
  if (targetKey === 'parts') {
    var projEl = document.getElementById('cd-save-project');
    var subEl = document.getElementById('cd-save-subcategory');
    var notesEl = document.getElementById('cd-save-notes');
    extra.project = projEl ? projEl.value : _cd.name;
    extra.subcategory = subEl ? subEl.value : '';
    extra.notes = notesEl ? notesEl.value : '';
  } else if (targetKey === 'kit_parts') {
    var kitEl = document.getElementById('cd-save-kit');
    extra.kit_name = kitEl ? kitEl.value : 'Circuit Design';
  } else if (targetKey === 'plasmids' || targetKey === 'primers') {
    var useEl = document.getElementById('cd-save-use');
    extra.use = useEl ? useEl.value : '';
  } else if (targetKey === 'gblocks') {
    var projEl2 = document.getElementById('cd-save-project');
    var useEl2 = document.getElementById('cd-save-use');
    var notesEl2 = document.getElementById('cd-save-notes');
    extra.project = projEl2 ? projEl2.value : _cd.name;
    extra.use = useEl2 ? useEl2.value : '';
    extra.notes = notesEl2 ? notesEl2.value : '';
  }

  // Read topology radio. If neither is checked (shouldn't happen but be defensive),
  // fall back to circular-for-plasmids, linear-otherwise.
  var topology;
  var topRadios = document.getElementsByName('cd-save-topology');
  for (var i = 0; i < topRadios.length; i++) {
    if (topRadios[i].checked) { topology = topRadios[i].value; break; }
  }
  if (!topology) topology = (targetKey === 'plasmids') ? 'circular' : 'linear';

  api('POST', '/api/circuits/save-to-db', {
    target: targetKey,
    circuit_name: _cd.name,
    extra: extra,
    topology: topology,
    parts: partsToSave.map(function(p) {
      return {
        name: p.name,
        sequence: p.seq,
        part_type: p.type,
        source: p.seqSource || '',
        direction: p.direction,
      };
    }),
  }).then(function(r) {
    _cdCloseSaveModal();
    var targetLabel = (SAVE_TARGETS.find(function(t) { return t.key === targetKey; }) || {}).label || targetKey;
    /* If a single new item was created, offer "View in cloning". For multi-row
       saves (e.g. all parts → parts table) just show the count. */
    if (r.saved && r.saved.length === 1) {
      var item = r.saved[0];
      _cdShowSaveToast(
        r.combined
          ? 'Saved combined plasmid \u201c' + item.name + '\u201d to ' + targetLabel
          : 'Saved \u201c' + item.name + '\u201d to ' + targetLabel,
        item.cloning_type, item.id
      );
    } else {
      toast('Saved ' + r.count + ' to ' + targetLabel);
    }
  }).catch(function(e) { toast('Save failed: ' + e.message); });
}
window.cdConfirmSave = _cdConfirmSave;

/* Custom toast with a "View in cloning" action button — only shown when we have
   exactly one created row to navigate to. Disappears after 6s or on action. */
function _cdShowSaveToast(message, cloningType, cloningId) {
  /* Remove any existing custom toast first */
  var existing = document.getElementById('cd-save-toast');
  if (existing) existing.remove();

  var el = document.createElement('div');
  el.id = 'cd-save-toast';
  el.style.cssText = 'position:fixed;bottom:20px;left:50%;transform:translateX(-50%);background:#4a4139;color:#faf8f4;padding:12px 18px;border-radius:6px;font-size:14px;box-shadow:0 4px 16px rgba(0,0,0,.25);display:flex;align-items:center;gap:12px;z-index:3000;max-width:90vw';
  el.innerHTML = '<span>\u2713 ' + esc(message) + '</span>'
    + '<button id="cd-toast-view" style="background:#5b7a5e;color:#fff;border:none;padding:5px 12px;border-radius:4px;cursor:pointer;font-size:13px">View in cloning \u2192</button>'
    + '<button id="cd-toast-close" style="background:transparent;color:#bdb5a8;border:none;cursor:pointer;font-size:18px;padding:0 4px">\u00d7</button>';
  document.body.appendChild(el);

  document.getElementById('cd-toast-view').addEventListener('click', function() {
    el.remove();
    /* navigateWith is the new helper in core.js — cloning view consumes the
       {type, id} pending-params and auto-selects the sequence. */
    if (typeof navigateWith === 'function') {
      navigateWith('cloning', { type: cloningType, id: cloningId });
    } else if (typeof setView === 'function') {
      if (typeof S !== 'undefined') S._pendingSelect = { type: cloningType, id: cloningId };
      setView('cloning');
    }
  });
  document.getElementById('cd-toast-close').addEventListener('click', function() { el.remove(); });

  /* Auto-dismiss after 6s — long enough to read & decide, short enough to not linger */
  setTimeout(function() { if (el.parentNode) el.remove(); }, 6000);
}

function _cdPasteSeq() {
  _cdOpenSeqPanel(_cd.selectedIdx, true);
}
window.cdPasteSeq = _cdPasteSeq;

// ── Composite bar ──────────────────────────────────────────────────────
function _cdRenderComposite() {
  var el = document.getElementById('cd-composite');
  if (!el) return;
  var withSeq = _cdActiveParts();
  var totalBp = 0;
  withSeq.forEach(function(p) { totalBp += p.seq.length; });

  var vizBtnStyle = _cd.compositeOpen
    ? 'padding:4px 10px;border:1px solid #4682B4;border-radius:4px;background:#4682B4;color:#fff;cursor:pointer;font-size:.82rem'
    : 'padding:4px 10px;border:1px solid #4682B4;border-radius:4px;background:#faf8f4;color:#4682B4;cursor:pointer;font-size:.82rem';

  el.innerHTML = '<div style="padding:10px 16px;display:flex;align-items:center;gap:12px;flex-wrap:wrap">'
    + '<span style="font-size:.72rem;text-transform:uppercase;letter-spacing:.12em;color:#8a7f72">Composite</span>'
    + '<span style="font-weight:600;color:#4a4139">' + totalBp.toLocaleString() + ' bp</span>'
    + '<span style="color:#8a7f72">(' + withSeq.length + '/' + _cd.parts.length + ' parts with sequence)</span>'
    + '<span style="margin-left:auto;display:flex;gap:6px">'
    + (withSeq.length > 0 ? '<button onclick="cdToggleCompositeViz()" style="' + vizBtnStyle + '">\uD83E\uDDEC ' + (_cd.compositeOpen ? 'Hide' : 'View') + ' Map</button>' : '')
    + '<button onclick="cdCopyComposite()" style="padding:4px 10px;border:1px solid #d5cec0;border-radius:4px;background:#faf8f4;cursor:pointer;font-size:.82rem;color:#4a4139">Copy</button>'
    + '<button onclick="cdExportGB()" style="padding:4px 10px;border:1px solid #d5cec0;border-radius:4px;background:#faf8f4;cursor:pointer;font-size:.82rem;color:#4a4139">Export .gb</button>'
    + '<button onclick="cdExportSVG()" style="padding:4px 10px;border:1px solid #d5cec0;border-radius:4px;background:#faf8f4;cursor:pointer;font-size:.82rem;color:#4a4139">Export SVG</button>'
    + (withSeq.length > 0 ? '<button onclick="cdSaveComposite()" style="padding:4px 10px;border:1px solid #4682B4;border-radius:4px;background:#4682B4;color:#fff;cursor:pointer;font-size:.82rem">\uD83D\uDCBE Save Circuit</button>' : '')
    + '<button onclick="cdSaveAllPartsToDB()" style="padding:4px 10px;border:1px solid #5b7a5e;border-radius:4px;background:#5b7a5e;color:#fff;cursor:pointer;font-size:.82rem">\uD83D\uDCBE Save Parts</button>'
    + '</span>'
    + '</div>';

  // Render or hide composite SeqViz
  _cdRenderCompositeViz();
}

// ── Composite SeqViz viewer ────────────────────────────────────────────
function _cdToggleCompositeViz() {
  _cd.compositeOpen = !_cd.compositeOpen;
  _cdRenderComposite();
}
window.cdToggleCompositeViz = _cdToggleCompositeViz;

function _cdRenderCompositeViz() {
  var el = document.getElementById('cd-composite-seqviz');
  if (!el) return;

  if (!_cd.compositeOpen) {
    el.style.display = 'none';
    el.innerHTML = '';
    return;
  }

  var withSeq = _cdActiveParts();
  if (!withSeq.length) {
    el.style.display = 'none';
    return;
  }

  el.style.display = 'block';
  el.innerHTML = '<div style="border-top:1px solid #d5cec0;padding:8px 16px 4px">'
    + '<div style="font-size:.72rem;text-transform:uppercase;letter-spacing:.12em;color:#8a7f72;margin-bottom:6px">\uD83E\uDDEC Composite Sequence Map</div>'
    + '</div>'
    + '<div id="cd-composite-mount" style="height:400px;border:1px solid #d5cec0;margin:0 16px 16px;border-radius:4px;overflow:hidden"></div>';

  // Build concatenated sequence + annotations at part boundaries
  var fullSeq = '';
  var annotations = [];
  withSeq.forEach(function(p) {
    var start = fullSeq.length;
    fullSeq += p.seq;
    var end = fullSeq.length;
    annotations.push({
      name: p.name,
      start: start,
      end: end,
      direction: p.direction || 1,
      color: p.color || '#95A5A6',
    });
  });

  // Load seqviz and render
  _cdEnsureScripts().then(function() {
    var mount = document.getElementById('cd-composite-mount');
    if (!mount || !window.seqviz || typeof window.seqviz.Viewer !== 'function') return;
    mount.innerHTML = '';
    try {
      var viewer = window.seqviz.Viewer('cd-composite-mount', {
        name: _cd.name || 'Circuit',
        seq: fullSeq,
        annotations: annotations,
        style: { height: '100%', width: '100%' },
        viewer: 'both',
        showComplement: true,
        showIndex: true,
      });
      viewer.render();
    } catch (err) {
      console.error('[circuits] Composite SeqViz error:', err);
      mount.innerHTML = '<div style="padding:20px;color:#C0392B">SeqViz error: ' + esc(err.message) + '</div>';
    }
  });
}

// ── Inbox draining (from cloning feature) ──────────────────────────────
function _cdDrainInbox() {
  var inbox = window._circuitInbox;
  if (!inbox || !inbox.length) return;
  var added = 0;
  while (inbox.length > 0) {
    var item = inbox.shift();
    if (!item || !item.seq) continue;
    var sbolType = item.type || 'misc';
    var def = SBOL_PARTS.find(function(p) { return p.key === sbolType; }) || SBOL_PARTS[SBOL_PARTS.length - 1];
    _cd.parts.push({
      id: _cd.nextId++,
      type: sbolType,
      name: item.name || def.name,
      color: def.color,
      seq: item.seq,
      seqSource: item.source || '',
      direction: 1,
      enabled: true,
    });
    added++;
  }
  if (added > 0) {
    _cd.dirty = true;
    _cd.selectedIdx = _cd.parts.length - 1;
    toast(added === 1 ? 'Part added from Cloning' : added + ' parts added from Cloning');
  }
}

function _cdCopyComposite() {
  var seq = _cdActiveParts().map(function(p) { return p.seq; }).join('');
  if (!seq) { toast('No sequences to copy'); return; }
  navigator.clipboard.writeText(seq).then(function() { toast('Composite sequence copied'); });
}
window.cdCopyComposite = _cdCopyComposite;

function _cdExportGB() {
  var partsWithSeq = _cdActiveParts();
  if (!partsWithSeq.length) { toast('No parts have sequences'); return; }
  api('POST', '/api/circuits/export-gb', {
    name: _cd.name,
    parts: partsWithSeq.map(function(p) {
      return { name: p.name, seq: p.seq, type: p.type, color: p.color, direction: p.direction };
    }),
  }).then(function(r) {
    var blob = new Blob([r.gb_content], { type: 'text/plain' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = (_cd.name || 'circuit').replace(/\s+/g, '_') + '.gb';
    a.click();
    toast('GenBank exported (' + r.length + ' bp, ' + r.num_parts + ' parts)');
  }).catch(function(e) { toast('Export failed: ' + e.message); });
}
window.cdExportGB = _cdExportGB;

function _cdExportSVG() {
  var svgEl = document.querySelector('#cd-canvas svg');
  if (!svgEl) { toast('No canvas to export'); return; }
  var clone = svgEl.cloneNode(true);
  // Remove hit targets
  var trans = clone.querySelectorAll('rect[data-idx]');
  for (var i = 0; i < trans.length; i++) {
    if (trans[i].getAttribute('fill') === 'transparent') trans[i].remove();
  }
  // Remove selection highlights (dashed rects with fill-opacity)
  var rects = clone.querySelectorAll('rect[fill-opacity]');
  for (var j = 0; j < rects.length; j++) rects[j].remove();

  var blob = new Blob([clone.outerHTML], { type: 'image/svg+xml' });
  var a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = (_cd.name || 'circuit').replace(/\s+/g, '_') + '.svg';
  a.click();
  toast('SVG exported');
}
window.cdExportSVG = _cdExportSVG;

// ── Sequence browser panel ─────────────────────────────────────────────
function _cdOpenSeqPanel(idx, pasteMode) {
  if (idx === undefined || idx === null) idx = _cd.selectedIdx;
  if (idx === null) return;
  _cd.seqPanelTarget = idx;
  _cd.seqPanelOpen = true;
  _cd.browseSel = { start: 0, end: 0, crossesOrigin: false };
  _cdRenderSeqPanel(!!pasteMode);
  // Load sequences if not loaded
  if (!_cd.sequences.length) {
    api('GET', '/api/circuits/sequences').then(function(r) {
      _cd.sequences = (r.items || []).filter(function(s) { return s.has_file; });
      _cdRenderSeqList();
    });
  }
}
window.cdOpenSeqPanel = function() { _cdOpenSeqPanel(_cd.selectedIdx); };

function _cdCloseSeqPanel() {
  _cd.seqPanelOpen = false;
  var el = document.getElementById('cd-seq-panel');
  if (el) el.style.display = 'none';
}
window.cdCloseSeqPanel = _cdCloseSeqPanel;

function _cdRenderSeqPanel(pasteMode) {
  var el = document.getElementById('cd-seq-panel');
  if (!el) return;
  var part = _cd.parts[_cd.seqPanelTarget];
  if (!part) return;
  el.style.display = 'flex';

  el.innerHTML = '<div style="display:flex;flex-direction:column;width:100%;height:100%">'
    + '<div style="display:flex;justify-content:space-between;align-items:center;padding:10px 16px;border-bottom:1px solid #d5cec0;background:#f0ebe3">'
    + '<span style="font-weight:600;color:#4a4139">Assign Sequence to: <em>' + esc(part.name) + '</em></span>'
    + '<button onclick="cdCloseSeqPanel()" style="background:none;border:none;font-size:1.2rem;cursor:pointer;color:#8a7f72">\u2715</button>'
    + '</div>'
    + '<div style="display:flex;flex:1;overflow:hidden">'
    // Left sidebar: sequence list
    + '<div id="cd-seq-sidebar" style="width:220px;min-width:180px;border-right:1px solid #d5cec0;display:flex;flex-direction:column;overflow:hidden">'
    + '<div style="padding:8px"><input id="cd-seq-filter" type="text" placeholder="Filter..." style="width:100%;padding:4px 8px;border:1px solid #d5cec0;border-radius:4px;background:#faf8f4;font-size:.82rem;color:#4a4139;box-sizing:border-box" /></div>'
    + '<div id="cd-seq-list" style="flex:1;overflow-y:auto;padding:0 4px"></div>'
    + '</div>'
    // Right: viewer + controls
    + '<div style="flex:1;display:flex;flex-direction:column;overflow:hidden">'
    + '<div id="cd-seqviz-mount" style="flex:1;overflow:auto;min-height:350px;height:350px;position:relative"></div>'
    + '<div id="cd-seq-controls" style="padding:10px 16px;border-top:1px solid #d5cec0;background:#f0ebe3">'
    + '<div id="cd-sel-info" style="margin-bottom:8px;font-size:.85rem;color:#8a7f72">Select a sequence from the sidebar, then drag to select a region</div>'
    + '<div style="display:flex;gap:8px;flex-wrap:wrap">'
    + '<button id="cd-btn-reindex" onclick="cdReindex()" style="display:none;padding:4px 10px;border:1px solid #d5cec0;border-radius:4px;background:#faf8f4;cursor:pointer;font-size:.82rem;color:#4a4139">\uD83D\uDD04 Reindex</button>'
    + '<button onclick="cdUseSelection()" style="padding:4px 10px;border:1px solid #5b7a5e;border-radius:4px;background:#5b7a5e;color:#fff;cursor:pointer;font-size:.82rem">Use Selection</button>'
    + '<button onclick="cdUseFull()" style="padding:4px 10px;border:1px solid #d5cec0;border-radius:4px;background:#faf8f4;cursor:pointer;font-size:.82rem;color:#4a4139">Use Full Sequence</button>'
    + '</div>'
    + '<div style="margin-top:10px;border-top:1px solid #d5cec0;padding-top:10px">'
    + '<div style="font-size:.72rem;text-transform:uppercase;letter-spacing:.12em;color:#8a7f72;margin-bottom:4px">Or paste sequence</div>'
    + '<textarea id="cd-paste-seq" rows="3" placeholder="Paste ATCG sequence..." style="width:100%;padding:6px 8px;border:1px solid #d5cec0;border-radius:4px;background:#faf8f4;font-family:SF Mono,Monaco,Consolas,monospace;font-size:.82rem;color:#4a4139;resize:vertical;box-sizing:border-box"></textarea>'
    + '<button onclick="cdUsePasted()" style="margin-top:4px;padding:4px 10px;border:1px solid #d5cec0;border-radius:4px;background:#faf8f4;cursor:pointer;font-size:.82rem;color:#4a4139">Use Pasted Sequence</button>'
    + '</div>'
    + '</div>'
    + '</div>'
    + '</div>'
    + '</div>';

  // Filter binding
  var filterInput = document.getElementById('cd-seq-filter');
  if (filterInput) {
    filterInput.addEventListener('input', function() {
      _cd.seqFilter = this.value.toLowerCase();
      _cdRenderSeqList();
    });
  }

  _cdRenderSeqList();

  // If we already had a sequence loaded, re-render it
  if (_cd.browseParsed && !pasteMode) {
    _cdEnsureScripts().then(function() { _cdRenderSeqViz(_cd.browseParsed); });
  }

  // Focus paste area if paste mode
  if (pasteMode) {
    setTimeout(function() {
      var ta = document.getElementById('cd-paste-seq');
      if (ta) ta.focus();
    }, 100);
  }
}

function _cdRenderSeqList() {
  var el = document.getElementById('cd-seq-list');
  if (!el) return;
  var filter = _cd.seqFilter;
  var groups = { kitpart: [], plasmid: [], primer: [], gblock: [], part: [] };
  _cd.sequences.forEach(function(s) {
    if (filter && s.name.toLowerCase().indexOf(filter) === -1 && (s.kit_name || '').toLowerCase().indexOf(filter) === -1) return;
    if (groups[s.type]) groups[s.type].push(s);
  });

  var html = '';
  var sections = [
    { key: 'plasmid', label: 'Plasmids', icon: '\uD83E\uDDEC' },
    { key: 'kitpart', label: 'Kit Parts', icon: '\uD83E\uDDF0' },
    { key: 'part',    label: 'Parts',     icon: '\uD83E\uDDEA' },
    { key: 'gblock',  label: 'gBlocks',   icon: '\uD83E\uDDF5' },
    { key: 'primer',  label: 'Primers',   icon: '\uD83E\uDD8A' },
  ];
  sections.forEach(function(sec) {
    var items = groups[sec.key];
    if (!items || !items.length) return;
    html += '<div style="font-size:.72rem;text-transform:uppercase;letter-spacing:.12em;color:#8a7f72;padding:6px 8px;margin-top:4px">' + sec.icon + ' ' + sec.label + '</div>';
    items.forEach(function(s) {
      var active = _cd.browseType && _cd.browseType.type === s.type && _cd.browseType.id === s.id;
      html += '<div data-stype="' + s.type + '" data-sid="' + s.id + '" style="padding:5px 10px;cursor:pointer;border-radius:4px;margin:1px 4px;font-size:.82rem;color:#4a4139;background:' + (active ? '#e8e2d8' : 'transparent') + '" onmouseover="this.style.background=\x27#e8e2d8\x27" onmouseout="this.style.background=\x27' + (active ? '#e8e2d8' : 'transparent') + '\x27">'
        + esc(s.name)
        + (s.kit_name ? ' <span style="color:#8a7f72;font-size:.75rem">(' + esc(s.kit_name) + ')</span>' : '')
        + '</div>';
    });
  });

  if (!html) html = '<div style="padding:12px;color:#8a7f72;font-size:.82rem;text-align:center">No sequences found</div>';
  el.innerHTML = html;

  // Bind clicks
  var clickable = el.querySelectorAll('[data-stype]');
  for (var i = 0; i < clickable.length; i++) {
    (function(item) {
      item.addEventListener('click', function() {
        var stype = item.getAttribute('data-stype');
        var sid = parseInt(item.getAttribute('data-sid'), 10);
        _cdLoadSequence(stype, sid);
      });
    })(clickable[i]);
  }
}

function _cdLoadSequence(stype, sid) {
  if (_cd.browseLoading) return;
  _cd.browseLoading = true;
  _cd.browseType = { type: stype, id: sid };
  _cd.browseSel = { start: 0, end: 0, crossesOrigin: false };
  var infoEl = document.getElementById('cd-sel-info');
  if (infoEl) infoEl.innerHTML = 'Loading...';

  _cdEnsureScripts().then(function() {
    return api('GET', '/api/circuits/sequences/' + stype + '/' + sid + '/parse');
  }).then(function(parsed) {
    _cd.browseParsed = parsed;
    _cd.browseLoading = false;
    _cdRenderSeqViz(parsed);
    _cdRenderSeqList();
    // Show/hide reindex button
    var btn = document.getElementById('cd-btn-reindex');
    if (btn) btn.style.display = (parsed.topology || '').toLowerCase() === 'circular' ? 'inline-block' : 'none';
    if (infoEl) infoEl.innerHTML = esc(parsed.name) + ' \u2014 ' + parsed.length + ' bp (' + parsed.topology + ')';
  }).catch(function(e) {
    _cd.browseLoading = false;
    toast('Failed to load sequence: ' + e.message);
    if (infoEl) infoEl.innerHTML = 'Error loading sequence';
  });
}

// ── SeqViz rendering ───────────────────────────────────────────────────
function _cdRenderSeqViz(parsed) {
  var el = document.getElementById('cd-seqviz-mount');
  if (!el || !parsed || !window.seqviz || typeof window.seqviz.Viewer !== 'function') return;

  el.innerHTML = '';
  var annotations = (parsed.annotations || []).map(function(a) {
    return { name: a.name, start: a.start, end: a.end, direction: a.direction || 1, color: a.color || '#95A5A6' };
  });
  try {
    var viewer = window.seqviz.Viewer('cd-seqviz-mount', {
      name: parsed.name,
      seq: parsed.seq,
      annotations: annotations,
      style: { height: '100%', width: '100%' },
      viewer: 'both',
      showComplement: true,
      showIndex: true,
      onSelection: _cdOnSelection,
    });
    viewer.render();
    _cd._viewer = viewer; // keep ref for setState on re-renders
  } catch (err) {
    console.error('[circuits] SeqViz render error:', err);
    el.innerHTML = '<div style="padding:20px;color:#C0392B">SeqViz error: ' + esc(err.message) + '</div>';
  }
}

function _cdOnSelection(sel) {
  var start, end;
  if (sel && typeof sel.start === 'number') { start = sel.start; end = sel.end; }
  else if (sel && sel.selection) { start = sel.selection.start; end = sel.selection.end; }
  else return;
  if (start === end && start === 0) return;
  var isCircular = _cd.browseParsed && (_cd.browseParsed.topology || '').toLowerCase() === 'circular';
  var crossesOrigin = false;
  if (start > end) {
    if (isCircular) { crossesOrigin = true; }
    else { var tmp = start; start = end; end = tmp; }
  }
  _cd.browseSel = { start: start, end: end, crossesOrigin: crossesOrigin };
  var infoEl = document.getElementById('cd-sel-info');
  if (infoEl && _cd.browseParsed) {
    var len = _cdSelLen(_cd.browseParsed.seq, start, end);
    infoEl.innerHTML = crossesOrigin
      ? 'Selected ' + start + '\u2192ori\u2192' + end + ' (' + len + ' bp, wraps origin)'
      : 'Selected ' + start + '\u2013' + end + ' (' + len + ' bp)';
  }
}

// ── Use sequence actions ───────────────────────────────────────────────
function _cdUseSelection() {
  if (!_cd.browseParsed || !_cd.browseSel || (_cd.browseSel.start === 0 && _cd.browseSel.end === 0)) {
    toast('No region selected'); return;
  }
  var seq = _cdGetSelSeq(_cd.browseParsed.seq, _cd.browseSel.start, _cd.browseSel.end);
  var len = _cdSelLen(_cd.browseParsed.seq, _cd.browseSel.start, _cd.browseSel.end);
  var srcName = _cd.browseParsed.name || 'sequence';
  var srcLabel = srcName + ' (' + _cd.browseSel.start + '\u2013' + _cd.browseSel.end + ')';
  _cdAssignSeq(seq, srcLabel, srcName);
}
window.cdUseSelection = _cdUseSelection;

function _cdUseFull() {
  if (!_cd.browseParsed) { toast('No sequence loaded'); return; }
  var seq = _cd.browseParsed.seq;
  var srcName = _cd.browseParsed.name || 'sequence';
  _cdAssignSeq(seq, srcName + ' (full, ' + seq.length + ' bp)', srcName);
}
window.cdUseFull = _cdUseFull;

function _cdUsePasted() {
  var ta = document.getElementById('cd-paste-seq');
  if (!ta) return;
  var raw = ta.value.replace(/[^A-Za-z]/g, '').toUpperCase();
  if (!raw) { toast('Paste a sequence first'); return; }
  _cdAssignSeq(raw, 'Pasted (' + raw.length + ' bp)', '');
}
window.cdUsePasted = _cdUsePasted;

function _cdAssignSeq(seq, source, seqName) {
  var idx = _cd.seqPanelTarget;
  if (idx === null || !_cd.parts[idx]) return;
  _cd.parts[idx].seq = seq;
  _cd.parts[idx].seqSource = source;
  // Auto-update name if it's still the default type name
  if (seqName) {
    var def = SBOL_PARTS.find(function(p) { return p.key === _cd.parts[idx].type; });
    if (def && _cd.parts[idx].name === def.name) {
      _cd.parts[idx].name = seqName;
    }
  }
  _cd.dirty = true;
  _cdCloseSeqPanel();
  _cdRenderCanvas();
  _cdRenderInspector();
  _cdRenderComposite();
  toast('Sequence assigned (' + seq.length + ' bp)');
}

// ── Reindex ────────────────────────────────────────────────────────────
function _cdReindex() {
  if (!_cd.browseType || !_cd.browseParsed) return;
  var origin = _cd.browseSel.start || 0;
  var newOrigin = prompt('New origin position:', origin);
  if (newOrigin === null) return;
  newOrigin = parseInt(newOrigin, 10);
  if (isNaN(newOrigin)) return;

  api('POST', '/api/circuits/reindex', {
    seq_type: _cd.browseType.type,
    seq_id: _cd.browseType.id,
    new_origin: newOrigin,
  }).then(function(parsed) {
    _cd.browseParsed = parsed;
    _cd.browseSel = { start: 0, end: 0, crossesOrigin: false };
    _cdRenderSeqViz(parsed);
    toast('Reindexed to position ' + newOrigin);
  }).catch(function(e) { toast('Reindex failed: ' + e.message); });
}
window.cdReindex = _cdReindex;

// ── Save / Load ────────────────────────────────────────────────────────
function _cdSave() {
  var partsJson = JSON.stringify(_cd.parts);
  if (_cd.savedId) {
    api('PUT', '/api/circuits/designs/' + _cd.savedId, { name: _cd.name, parts: partsJson })
      .then(function() { _cd.dirty = false; toast('Circuit saved'); _cdLoadDesignList(); })
      .catch(function(e) { toast('Save failed: ' + e.message); });
  } else {
    api('POST', '/api/circuits/designs', { name: _cd.name, parts: partsJson })
      .then(function(r) { _cd.savedId = r.id; _cd.dirty = false; toast('Circuit saved'); _cdLoadDesignList(); })
      .catch(function(e) { toast('Save failed: ' + e.message); });
  }
}
window.cdSave = _cdSave;

function _cdNew() {
  if (_cd.dirty && !confirm('Discard unsaved changes?')) return;
  _cd.parts = [];
  _cd.selectedIdx = null;
  _cd.nextId = 1;
  _cd.name = 'New Circuit';
  _cd.dirty = false;
  _cd.savedId = null;
  _cdRender();
}
window.cdNew = _cdNew;

function _cdLoadDesign(id) {
  api('GET', '/api/circuits/designs/' + id).then(function(r) {
    if (_cd.dirty && !confirm('Discard unsaved changes?')) return;
    _cd.name = r.name;
    _cd.parts = JSON.parse(r.parts || '[]');
    _cd.savedId = r.id;
    _cd.selectedIdx = null;
    _cd.dirty = false;
    // Ensure nextId is above existing IDs
    var maxId = 0;
    _cd.parts.forEach(function(p) { if (p.id > maxId) maxId = p.id; });
    _cd.nextId = maxId + 1;
    _cdRender();
    toast('Loaded: ' + r.name);
  }).catch(function(e) { toast('Load failed: ' + e.message); });
}
window.cdLoadDesign = _cdLoadDesign;

function _cdDeleteDesign(id) {
  if (!confirm('Delete this saved design?')) return;
  api('DELETE', '/api/circuits/designs/' + id).then(function() {
    if (_cd.savedId === id) { _cd.savedId = null; _cd.dirty = true; }
    toast('Design deleted');
    _cdLoadDesignList();
  }).catch(function(e) { toast('Delete failed: ' + e.message); });
}
window.cdDeleteDesign = _cdDeleteDesign;

function _cdLoadDesignList() {
  api('GET', '/api/circuits/designs').then(function(r) {
    _cd.savedDesigns = r.items || [];
    _cdRenderLoadDropdown();
  });
}

function _cdToggleLoadDropdown() {
  var dd = document.getElementById('cd-load-dropdown');
  if (!dd) return;
  if (dd.style.display === 'none' || !dd.style.display) {
    _cdLoadDesignList();
    dd.style.display = 'block';
  } else {
    dd.style.display = 'none';
  }
}
window.cdToggleLoadDropdown = _cdToggleLoadDropdown;

function _cdRenderLoadDropdown() {
  var dd = document.getElementById('cd-load-dropdown');
  if (!dd) return;
  if (!_cd.savedDesigns.length) {
    dd.innerHTML = '<div style="padding:12px;color:#8a7f72;font-size:.82rem">No saved designs</div>';
    return;
  }
  var html = '';
  _cd.savedDesigns.forEach(function(d) {
    var parts = [];
    try { parts = JSON.parse(d.parts || '[]'); } catch(e) {}
    html += '<div style="display:flex;align-items:center;padding:6px 10px;border-bottom:1px solid #e8e2d8">'
      + '<div style="flex:1;cursor:pointer" onclick="cdLoadDesign(' + d.id + ')">'
      + '<div style="font-weight:600;font-size:.85rem;color:#4a4139">' + esc(d.name) + '</div>'
      + '<div style="font-size:.75rem;color:#8a7f72">' + parts.length + ' parts \u2022 ' + d.updated.substring(0, 10) + '</div>'
      + '</div>'
      + '<button onclick="cdDeleteDesign(' + d.id + ')" style="background:none;border:none;cursor:pointer;color:#C0392B;font-size:.9rem" title="Delete">\uD83D\uDDD1</button>'
      + '</div>';
  });
  dd.innerHTML = html;
}

// ── Name editing ───────────────────────────────────────────────────────
function _cdOnNameChange(val) {
  _cd.name = val;
  _cd.dirty = true;
}
window.cdOnNameChange = _cdOnNameChange;

// ── Main render ────────────────────────────────────────────────────────
function _cdRender() {
  var container = document.getElementById('circuits-view');
  if (!container) return;

  // Drain inbox from cloning feature
  _cdDrainInbox();

  container.innerHTML = '<div style="background:#faf8f4;min-height:100vh;color:#4a4139;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif">'
    // Top bar
    + '<div style="display:flex;align-items:center;padding:12px 20px;border-bottom:1px solid #d5cec0;gap:12px;flex-wrap:wrap">'
    + '<span style="font-weight:700;font-size:1.05rem;color:#4a4139">Genetic Circuit Designer</span>'
    + '<input id="cd-name-input" type="text" value="' + esc(_cd.name) + '" style="padding:4px 10px;border:1px solid #d5cec0;border-radius:4px;background:#f0ebe3;font-size:.9rem;color:#4a4139;min-width:180px" />'
    + '<span style="margin-left:auto;display:flex;gap:6px">'
    + '<button onclick="cdSave()" style="padding:5px 14px;background:#5b7a5e;color:#fff;border:none;border-radius:4px;cursor:pointer;font-size:.85rem">Save</button>'
    + '<span style="position:relative">'
    + '<button onclick="cdToggleLoadDropdown()" style="padding:5px 14px;background:#faf8f4;border:1px solid #d5cec0;border-radius:4px;cursor:pointer;font-size:.85rem;color:#4a4139">Load \u25BE</button>'
    + '<div id="cd-load-dropdown" style="display:none;position:absolute;right:0;top:100%;width:280px;background:#faf8f4;border:1px solid #d5cec0;border-radius:6px;box-shadow:0 4px 16px rgba(0,0,0,.1);z-index:100;max-height:320px;overflow-y:auto"></div>'
    + '</span>'
    + '<button onclick="cdNew()" style="padding:5px 14px;background:#faf8f4;border:1px solid #d5cec0;border-radius:4px;cursor:pointer;font-size:.85rem;color:#4a4139">New</button>'
    + '</span>'
    + '</div>'
    // Body
    + '<div style="display:flex">'
    // Left palette
    + '<div style="width:140px;min-width:120px;border-right:1px solid #d5cec0;padding:10px 8px">'
    + '<div style="font-size:.72rem;text-transform:uppercase;letter-spacing:.12em;color:#8a7f72;margin-bottom:8px">SBOL Parts</div>'
    + _cdRenderPaletteButtons()
    + '</div>'
    // Main area
    + '<div style="flex:1;display:flex;flex-direction:column;min-width:0">'
    + '<div id="cd-canvas" style="padding:16px;border-bottom:1px solid #d5cec0;overflow-x:auto;min-height:140px"></div>'
    + '<div id="cd-inspector" style="border-bottom:1px solid #d5cec0;min-height:60px"></div>'
    + '<div id="cd-composite" style="min-height:40px"></div>'
    + '<div id="cd-composite-seqviz" style="display:none"></div>'
    + '</div>'
    + '</div>'
    // Seq panel overlay
    + '<div id="cd-seq-panel" style="display:none;position:fixed;top:5vh;left:5vw;right:5vw;bottom:5vh;background:#faf8f4;border:1px solid #d5cec0;border-radius:8px;box-shadow:0 8px 40px rgba(0,0,0,.18);z-index:1000;flex-direction:column;overflow:hidden"></div>'
    + '</div>';

  // Bind name input
  var nameInput = document.getElementById('cd-name-input');
  if (nameInput) {
    nameInput.addEventListener('input', function() { _cdOnNameChange(this.value); });
  }

  // Close dropdown on outside click
  document.addEventListener('click', function(e) {
    var dd = document.getElementById('cd-load-dropdown');
    if (dd && dd.style.display === 'block' && !e.target.closest('#cd-load-dropdown') && !e.target.closest('[onclick*="cdToggleLoadDropdown"]')) {
      dd.style.display = 'none';
    }
  });

  _cdRenderCanvas();
  _cdRenderInspector();
  _cdRenderComposite();
}

function _cdRenderPaletteButtons() {
  var html = '';
  SBOL_PARTS.forEach(function(p) {
    html += '<button onclick="cdAddPart(\x27' + p.key + '\x27)" style="display:flex;align-items:center;gap:6px;width:100%;padding:5px 8px;margin-bottom:3px;border:1px solid #d5cec0;border-radius:4px;background:#faf8f4;cursor:pointer;font-size:.8rem;color:#4a4139;text-align:left">'
      + '<span style="display:inline-block;width:10px;height:10px;border-radius:2px;background:' + p.color + '"></span>'
      + '+ ' + esc(p.name)
      + '</button>';
  });
  return html;
}

// ── Register view ──────────────────────────────────────────────────────
/* Per-view scroll memory. Set on view-leave, restored on view-enter. */
var _cdScrollY = 0;
registerView('circuits', function(container) {
  container.innerHTML = '<div id="circuits-view"></div>';
  _cdRender();
  /* Restore scroll position after the render lands. */
  if (typeof _cdScrollY === 'number' && _cdScrollY > 0) {
    setTimeout(function() {
      var content = document.getElementById('content');
      if (content) content.scrollTop = _cdScrollY;
    }, 0);
  }
}, {wide: true});

/* BEGIN (circuits-plus) */
(function () {
  var need = ['_cdRenderCanvas', '_cdAddPart', '_cdRenderInspector', '_cdRenderComposite', '_cdDrawSymbol', '_cdRenderSeqPanel', '_cdRenderSeqViz', '_cdAssignSeq', '_cdRender', '_cdDeletePart', '_cdSelectPart', '_cdOpenSeqPanel', '_cdGetSelSeq', '_cdSelLen'];
  var missing = need.filter(function (n) { return typeof window[n] !== 'function'; });
  if (missing.length || typeof _cd === 'undefined' || typeof SBOL_PARTS === 'undefined') { if (window.console) console.warn('circuits-plus: not installed, missing ' + (missing.join(', ') || '_cd / SBOL_PARTS')); return; }
  /* Circuit designer, stage 1 (circuits-plus).
     DESIGNING: a Cassette menu (expression cassette, tagged protein, inducible, operon, ...) drops a whole set of parts in at once; new parts go in AFTER the selected part (a switch makes them go at the end, as they used to);
       Duplicate (button or Ctrl+D); Undo / Redo (buttons, Ctrl+Z, Ctrl+Y); a canvas you can zoom (- / + / Fit) and scroll, at a size you can read.
     DIAGRAM: labels are written in full (long ones wrap onto two lines), each transcription unit (a promoter through its terminator, or up to the next promoter) gets a bracket with a name you can change,
       regulation arrows (a part activates or represses another: set in the inspector), PNG export beside SVG.
     JOINED REGIONS: in "Assign Sequence" you can add several regions of the sequence you are browsing (the current selection, or any annotation of it) and use them as ONE part; the DNA between them is skipped.
     Part fields added (saved with the design like the rest): regs [{to: part id, kind: 'activates' | 'represses'}], tu (a promoter's unit name), regions [{start, end, name}] (what a joined part was made from).
     Wraps _cdRenderCanvas (replaced), _cdAddPart (replaced), _cdRenderInspector, _cdDeletePart, _cdSetDir, _cdToggleEnabled, _cdClearSeq, _cdAssignSeq, _cdRender, _cdRenderSeqPanel, _cdRenderSeqViz, _cdExportSVG. */
  function E(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function ls(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function put(k, v) { try { localStorage.setItem(k, String(v)); } catch (e) { /* this visit only */ } }
  function clamp(n, a, b) { return Math.max(a, Math.min(b, n)); }
  function say(m) { if (typeof toast === 'function') toast(m); }
  _cd.zoom = parseFloat(ls('lab_cd_zoom')) > 0 ? parseFloat(ls('lab_cd_zoom')) : 1; _cd.zoomFit = ls('lab_cd_zfit') === '1'; _cd.addMode = ls('lab_cd_add') === 'end' ? 'end' : 'after'; _cd.regions = [];

  /* ---- undo / redo ---- */
  var HIST = { u: [], r: [] };
  function snap() { return JSON.stringify({ parts: _cd.parts, name: _cd.name, sel: _cd.selectedIdx, nextId: _cd.nextId }); }
  function pushUndo() { var s = snap(); if (HIST.u.length && HIST.u[HIST.u.length - 1] === s) return; HIST.u.push(s); if (HIST.u.length > 80) HIST.u.shift(); HIST.r.length = 0; }
  function refreshAll() { _cdRenderCanvas(); _cdRenderInspector(); _cdRenderComposite(); var ni = document.getElementById('cd-name-input'); if (ni && ni.value !== _cd.name) ni.value = _cd.name; }
  function restore(s) { var o = JSON.parse(s); _cd.parts = o.parts || []; _cd.name = o.name; _cd.nextId = o.nextId || 1; _cd.selectedIdx = (o.sel !== null && o.sel < _cd.parts.length) ? o.sel : null; _cd.dirty = true; refreshAll(); }
  window.cdUndo = function () { if (!HIST.u.length) { say('Nothing to undo'); return; } HIST.r.push(snap()); restore(HIST.u.pop()); };
  window.cdRedo = function () { if (!HIST.r.length) { say('Nothing to redo'); return; } HIST.u.push(snap()); restore(HIST.r.pop()); };
  ['_cdDeletePart:cdDeletePart', '_cdSetDir:cdSetDir', '_cdToggleEnabled:cdToggleEnabled', '_cdClearSeq:cdClearSeq', '_cdAssignSeq:'].forEach(function (pair) {
    var n = pair.split(':'), o = window[n[0]]; if (typeof o !== 'function') return;
    var w = function () { pushUndo(); return o.apply(this, arguments); }; window[n[0]] = w; if (n[1]) window[n[1]] = w;
  });
  var oRender = _cdRender;
  window._cdRender = _cdRender = function () { HIST.u.length = 0; HIST.r.length = 0; return oRender.apply(this, arguments); };       // a new, loaded or re-opened design starts with a clean history
  document.addEventListener('keydown', function (e) {
    if (!document.getElementById('circuits-view') || !(e.ctrlKey || e.metaKey)) return;
    var t = e.target, tag = t && t.tagName; if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (t && t.isContentEditable)) return;
    var panel = document.getElementById('cd-seq-panel'); if (panel && panel.style.display !== 'none' && panel.style.display !== '') return;
    var k = String(e.key).toLowerCase();
    if (k === 'z' && !e.shiftKey) { e.preventDefault(); cdUndo(); } else if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); cdRedo(); } else if (k === 'd') { e.preventDefault(); cdDup(); }
  });

  /* ---- adding, inserting, duplicating ---- */
  function mkPart(key) { var def = SBOL_PARTS.filter(function (p) { return p.key === key; })[0]; return def ? { id: _cd.nextId++, type: key, name: def.name, color: def.color, seq: '', seqSource: '', direction: 1, enabled: true } : null; }
  function insertAt() { return (_cd.addMode === 'after' && _cd.selectedIdx !== null && _cd.selectedIdx >= 0 && _cd.selectedIdx < _cd.parts.length) ? _cd.selectedIdx + 1 : _cd.parts.length; }
  function insertParts(keys, focusKey) {
    var list = keys.map(mkPart).filter(Boolean); if (!list.length) return; pushUndo();
    var at = insertAt(); Array.prototype.splice.apply(_cd.parts, [at, 0].concat(list));
    var f = focusKey ? keys.indexOf(focusKey) : 0; _cd.selectedIdx = at + (f < 0 ? 0 : f); _cd.dirty = true; refreshAll();
  }
  window._cdAddPart = _cdAddPart = window.cdAddPart = function (key) { insertParts([key]); };
  var CASSETTES = [
    ['Expression cassette', ['promoter', 'rbs', 'cds', 'terminator']],
    ['Tagged protein', ['promoter', 'rbs', 'cds', 'tag', 'terminator']],
    ['Inducible (promoter + operator)', ['promoter', 'operator', 'rbs', 'cds', 'terminator']],
    ['Two-gene operon', ['promoter', 'rbs', 'cds', 'rbs', 'cds', 'terminator']],
    ['Cassette with insulators', ['insulator', 'promoter', 'rbs', 'cds', 'terminator', 'insulator']]
  ];
  window.cdCassette = function (i) { var c = CASSETTES[parseInt(i, 10)]; if (c) insertParts(c[1], 'cds'); };
  window.cdAddMode = function (m) { _cd.addMode = m === 'end' ? 'end' : 'after'; put('lab_cd_add', _cd.addMode); _cdRenderCanvas(); };
  window.cdDup = function () {
    var i = _cd.selectedIdx; if (i === null || !_cd.parts[i]) { say('Select a part first'); return; } pushUndo();
    var c = JSON.parse(JSON.stringify(_cd.parts[i])); c.id = _cd.nextId++; delete c.regs; _cd.parts.splice(i + 1, 0, c); _cd.selectedIdx = i + 1; _cd.dirty = true; refreshAll();
  };

  /* ---- zoom ---- */
  window.cdZoom = function (d) { _cd.zoomFit = false; put('lab_cd_zfit', 0); _cd.zoom = clamp(Math.round((_cd.zoom + d * 0.15) * 100) / 100, 0.4, 2.5); put('lab_cd_zoom', _cd.zoom); _cdRenderCanvas(); };
  window.cdZoomFit = function () { _cd.zoomFit = !_cd.zoomFit; put('lab_cd_zfit', _cd.zoomFit ? 1 : 0); _cdRenderCanvas(); };

  /* ---- transcription units and regulation ---- */
  function tus() {
    var out = [], cur = null;
    _cd.parts.forEach(function (p, i) {
      if (p.type === 'promoter') { if (cur) { cur.end = i - 1; out.push(cur); } cur = { start: i, end: i, pi: i, name: p.tu || ('TU ' + (out.length + 1)) }; }
      else if (cur) { cur.end = i; if (p.type === 'terminator') { out.push(cur); cur = null; } }
    });
    if (cur) out.push(cur); return out;
  }
  function cleanRegs() { var ids = {}; _cd.parts.forEach(function (p) { ids[p.id] = 1; }); _cd.parts.forEach(function (p) { if (Array.isArray(p.regs)) p.regs = p.regs.filter(function (r) { return ids[r.to] && r.to !== p.id; }); }); }
  var FS = 10, CW = 6.3;
  function lines(name) { var n = String(name == null ? '' : name); if (n.length <= 18) return [n]; var cut = n.lastIndexOf(' ', 18); if (cut < 6) cut = 18; return [n.slice(0, cut).trim(), n.slice(cut).trim()]; }

  /* ---- the canvas ---- */
  function bar(zShown) {
    var b = 'padding:3px 9px;border:1px solid #d5cec0;border-radius:4px;background:#faf8f4;cursor:pointer;font:inherit;font-size:.78rem;color:#4a4139';
    var on = 'padding:3px 9px;border:1px solid #5b7a5e;border-radius:4px;background:#5b7a5e;cursor:pointer;font:inherit;font-size:.78rem;color:#fff';
    return '<div class="cdp-bar" style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-bottom:8px">' +
      '<button type="button" onclick="cdUndo()" style="' + b + '" title="Undo (Ctrl+Z)" aria-label="Undo">\u21b6</button><button type="button" onclick="cdRedo()" style="' + b + '" title="Redo (Ctrl+Y)" aria-label="Redo">\u21b7</button>' +
      '<span style="width:1px;height:18px;background:#d5cec0"></span>' +
      '<select onchange="cdCassette(this.value);this.value=\'\'" style="' + b + '" title="Add a whole set of parts at once" aria-label="Add a cassette"><option value="">\uff0b Cassette\u2026</option>' + CASSETTES.map(function (c, i) { return '<option value="' + i + '">' + E(c[0]) + '</option>'; }).join('') + '</select>' +
      '<span style="font-size:.72rem;color:#8a7f72">New parts go</span><button type="button" onclick="cdAddMode(\'after\')" style="' + (_cd.addMode === 'after' ? on : b) + '" title="Put new parts after the selected part">after selected</button><button type="button" onclick="cdAddMode(\'end\')" style="' + (_cd.addMode === 'end' ? on : b) + '" title="Always put new parts at the end">at the end</button>' +
      '<button type="button" onclick="cdDup()" style="' + b + '" title="Copy the selected part (Ctrl+D)">\u29c9 Duplicate</button>' +
      '<span style="margin-left:auto;display:flex;gap:4px;align-items:center"><button type="button" onclick="cdZoom(-1)" style="' + b + '" aria-label="Zoom out" title="Zoom out">\u2212</button><span style="min-width:42px;text-align:center;font-size:.78rem;color:#4a4139" id="cdp-zoom">' + Math.round(zShown * 100) + '%</span><button type="button" onclick="cdZoom(1)" style="' + b + '" aria-label="Zoom in" title="Zoom in">+</button>' +
      '<button type="button" onclick="cdZoomFit()" style="' + (_cd.zoomFit ? on : b) + '" title="Fit the whole design in the window">Fit</button><button type="button" onclick="cdExportPNG()" style="' + b + '" title="Download the diagram as a PNG picture">PNG</button></span></div>';
  }
  window._cdRenderCanvas = _cdRenderCanvas = function () {
    var el = document.getElementById('cd-canvas'); if (!el) return;
    cleanRegs();
    var parts = _cd.parts, slots = [], x = 24, maxLines = 1;
    parts.forEach(function (p) { var L = lines(p.name), w = Math.max(62, Math.max.apply(null, L.map(function (l) { return l.length * CW; })) + 14); maxLines = Math.max(maxLines, L.length); slots.push({ x: x, w: w, cx: x + w / 2, L: L }); x += w + 4; });
    var totalW = Math.max(x + 20, 420);
    var arcs = [];
    parts.forEach(function (p, i) { (p.regs || []).forEach(function (r) { var j = -1; parts.forEach(function (q, k) { if (q.id === r.to) j = k; }); if (j >= 0 && j !== i) arcs.push({ i: i, j: j, kind: r.kind === 'represses' ? 'represses' : 'activates' }); }); });
    arcs.forEach(function (a, k) { var lo = Math.min(a.i, a.j), hi = Math.max(a.i, a.j), lvl = 0; for (var m = 0; m < k; m++) { var o = arcs[m], ol = Math.min(o.i, o.j), oh = Math.max(o.i, o.j); if (ol < hi && lo < oh) lvl++; } a.h = Math.min(70, 24 + 0.1 * Math.abs(slots[a.i].cx - slots[a.j].cx)) + lvl * 15; });
    var topPad = arcs.length ? Math.max.apply(null, arcs.map(function (a) { return a.h; })) + 30 : 22, baseY = topPad + 44, units = tus();
    var labelBottom = baseY + 38 + 12 * maxLines, bracketY = labelBottom + 8, h = units.length ? bracketY + 30 : labelBottom + 14;
    var z = _cd.zoom; if (_cd.zoomFit) z = clamp(((el.clientWidth || 900) - 34) / totalW, 0.1, 2.5);          // Fit may go as small as it must (on a phone the canvas is narrow)
    var s = '<svg id="cd-svg" xmlns="http://www.w3.org/2000/svg" width="' + Math.round(totalW * z) + '" height="' + Math.round(h * z) + '" viewBox="0 0 ' + totalW + ' ' + h + '" style="display:block;cursor:default;max-width:none">';
    if (parts.length) s += '<line x1="12" y1="' + baseY + '" x2="' + (totalW - 18) + '" y2="' + baseY + '" stroke="#8a7f72" stroke-width="2.5"/>';
    arcs.forEach(function (a) {                                                                     // regulation arrows above the parts
      var x1 = slots[a.i].cx, x2 = slots[a.j].cx, y0 = baseY - 42, col = a.kind === 'represses' ? '#c0392b' : '#2e8b57';
      s += '<path class="cdp-reg" data-kind="' + a.kind + '" d="M ' + x1 + ' ' + y0 + ' Q ' + ((x1 + x2) / 2) + ' ' + (y0 - 2 * a.h) + ' ' + x2 + ' ' + (y0 - 2) + '" fill="none" stroke="' + col + '" stroke-width="1.8"/>';
      s += a.kind === 'represses' ? '<line x1="' + (x2 - 8) + '" y1="' + (y0 - 2) + '" x2="' + (x2 + 8) + '" y2="' + (y0 - 2) + '" stroke="' + col + '" stroke-width="2.4"/>' : '<polygon points="' + x2 + ',' + (y0 + 1) + ' ' + (x2 - 5) + ',' + (y0 - 9) + ' ' + (x2 + 5) + ',' + (y0 - 9) + '" fill="' + col + '"/>';
    });
    parts.forEach(function (p, i) {
      var sl = slots[i], op = p.enabled === false ? '0.3' : '1', hit = 76 + 12 * (sl.L.length - 1);
      if (_cd.selectedIdx === i) s += '<rect class="cdp-ui" x="' + (sl.x - 1) + '" y="' + (baseY - 40) + '" width="' + (sl.w + 2) + '" height="' + (hit + 4) + '" rx="5" fill="' + p.color + '" fill-opacity="0.13" stroke="' + p.color + '" stroke-width="1.5"/>';
      s += '<g opacity="' + op + '">' + _cdDrawSymbol(p.type, sl.cx - 25, baseY, p.color, p.direction, !!p.seq);
      sl.L.forEach(function (l, k) { s += '<text class="cdp-lbl" x="' + sl.cx + '" y="' + (baseY + 38 + 12 * k) + '" text-anchor="middle" font-size="' + FS + '" font-family="SF Mono,Monaco,Consolas,monospace" fill="#4a4139">' + E(l) + '</text>'; });
      s += '</g>';
      s += '<rect class="cdp-ui" x="' + sl.x + '" y="' + (baseY - 38) + '" width="' + sl.w + '" height="' + hit + '" fill="transparent" data-idx="' + i + '" style="cursor:pointer"/>';      // the click target is ON TOP of the drawing, so clicking the glyph itself selects the part
    });
    units.forEach(function (u) {                                                                      // a bracket under each transcription unit
      var x1 = slots[u.start].x + 2, x2 = slots[u.end].x + slots[u.end].w - 2, mid = (x1 + x2) / 2;
      s += '<path class="cdp-tu" d="M ' + x1 + ' ' + (bracketY - 6) + ' L ' + x1 + ' ' + bracketY + ' L ' + x2 + ' ' + bracketY + ' L ' + x2 + ' ' + (bracketY - 6) + '" fill="none" stroke="#a89e91" stroke-width="1.4"/>';
      s += '<text class="cdp-tulbl" x="' + mid + '" y="' + (bracketY + 14) + '" text-anchor="middle" font-size="10" font-family="-apple-system,Segoe UI,sans-serif" font-weight="600" fill="#6f655a">' + E(u.name) + '</text>';
    });
    s += '</svg>';
    var legend = arcs.length ? '<div style="font-size:.7rem;color:#8a7f72;margin-top:4px"><span style="color:#2e8b57">\u25b2 activates</span> &nbsp; <span style="color:#c0392b">\u22a3 represses</span></div>' : '';
    el.innerHTML = bar(z) + '<div id="cdp-scroll" style="overflow-x:auto;padding-bottom:4px">' + s + '</div>' + legend;
    if (!el._cdpBound) {                                                                              // one delegated set of handlers per canvas element
      el._cdpBound = true;
      el.addEventListener('click', function (e) { var t = e.target; if (t && t.getAttribute && t.getAttribute('data-idx') !== null) { e.stopPropagation(); _cdSelectPart(parseInt(t.getAttribute('data-idx'), 10)); return; } if (t && t.closest && (t.closest('.cdp-bar') || t.closest('.cdp-legend'))) return; if (_cd.selectedIdx !== null) { _cd.selectedIdx = null; _cdRenderInspector(); _cdRenderCanvas(); } });
      el.addEventListener('dblclick', function (e) { var t = e.target; if (t && t.getAttribute && t.getAttribute('data-idx') !== null) { e.stopPropagation(); _cdOpenSeqPanel(parseInt(t.getAttribute('data-idx'), 10)); } });
      el.addEventListener('mousedown', function (e) { var t = e.target; if (t && t.getAttribute && t.getAttribute('data-idx') !== null) { _cd.dragIdx = parseInt(t.getAttribute('data-idx'), 10); _cd.dragStartX = e.clientX; _cd._preDrag = snap(); } });
    }
  };
  document.addEventListener('mouseup', function () { if (_cd._preDrag) { if (_cd._preDrag !== snap()) { HIST.u.push(_cd._preDrag); if (HIST.u.length > 80) HIST.u.shift(); HIST.r.length = 0; } _cd._preDrag = null; } });
  window.addEventListener('resize', function () { if (_cd.zoomFit && document.getElementById('cd-canvas')) _cdRenderCanvas(); });

  /* ---- export: SVG and PNG at the design's own size, without the selection box ---- */
  function svgText() {
    var s = document.getElementById('cd-svg'); if (!s) return null; var c = s.cloneNode(true), vb = s.viewBox.baseVal, ns = 'http://www.w3.org/2000/svg';
    Array.prototype.forEach.call(c.querySelectorAll('.cdp-ui'), function (n) { n.remove(); });
    c.setAttribute('width', Math.round(vb.width * 1.5)); c.setAttribute('height', Math.round(vb.height * 1.5)); c.removeAttribute('style');
    var bg = document.createElementNS(ns, 'rect'); bg.setAttribute('width', vb.width); bg.setAttribute('height', vb.height); bg.setAttribute('fill', '#ffffff'); c.insertBefore(bg, c.firstChild);
    return { text: new XMLSerializer().serializeToString(c), w: vb.width, h: vb.height };
  }
  function fname(ext) { return (_cd.name || 'circuit').replace(/[^\w\-]+/g, '_') + '.' + ext; }
  function download(blob, name) { var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); setTimeout(function () { a.remove(); URL.revokeObjectURL(a.href); }, 500); }
  window._cdExportSVG = _cdExportSVG = window.cdExportSVG = function () { var o = svgText(); if (!o) { say('No canvas to export'); return; } download(new Blob([o.text], { type: 'image/svg+xml' }), fname('svg')); say('SVG exported'); };
  window.cdExportPNG = function () {
    var o = svgText(); if (!o) { say('No canvas to export'); return; } var img = new Image();
    img.onload = function () { var cv = document.createElement('canvas'), sc = 2; cv.width = Math.round(o.w * sc); cv.height = Math.round(o.h * sc); var cx = cv.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, cv.width, cv.height); cx.drawImage(img, 0, 0, cv.width, cv.height); cv.toBlob(function (b) { if (b) { download(b, fname('png')); say('PNG exported'); } else say('Could not make the PNG'); }, 'image/png'); };
    img.onerror = function () { say('Could not make the PNG'); }; img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(o.text);
  };

  /* ---- inspector: duplicate, unit name, regulation, joined regions ---- */
  var oInsp = _cdRenderInspector;
  window._cdRenderInspector = _cdRenderInspector = function () {
    oInsp.apply(this, arguments);
    try {
      var el = document.getElementById('cd-inspector'), p = _cd.selectedIdx !== null ? _cd.parts[_cd.selectedIdx] : null, box = el && el.firstElementChild; if (!p || !box) return;
      ['cd-part-name', 'cd-part-color'].forEach(function (id) { var i = document.getElementById(id); if (i) i.addEventListener('focus', pushUndo); });
      var sel = 'padding:3px 6px;border:1px solid #d5cec0;border-radius:4px;background:#fff;font:inherit;font-size:.8rem', btn = 'padding:3px 10px;border:1px solid #d5cec0;border-radius:4px;background:#faf8f4;cursor:pointer;font:inherit;font-size:.8rem;color:#4a4139';
      var others = _cd.parts.map(function (q, i) { return i === _cd.selectedIdx ? '' : '<option value="' + q.id + '">' + (i + 1) + '. ' + E(q.name) + '</option>'; }).join('');
      var regs = (p.regs || []).map(function (r, k) { var q = _cd.parts.filter(function (x) { return x.id === r.to; })[0]; return q ? '<span style="display:inline-flex;gap:4px;align-items:center;margin:2px 8px 2px 0;font-size:.8rem;color:' + (r.kind === 'represses' ? '#c0392b' : '#2e8b57') + '">' + (r.kind === 'represses' ? '\u22a3 represses' : '\u25b2 activates') + ' <b>' + E(q.name) + '</b><button type="button" onclick="cdRegDel(' + k + ')" style="border:none;background:none;cursor:pointer;color:#8a7f72" aria-label="Remove">\u00d7</button></span>' : ''; }).join('');
      var h = '<div id="cdp-ext" style="margin-top:10px;border-top:1px solid #d5cec0;padding-top:8px;font-size:.8rem;color:#4a4139">' +
        (p.type === 'promoter' ? '<div style="display:flex;gap:8px;align-items:center;margin-bottom:6px"><label style="font-size:.72rem;text-transform:uppercase;letter-spacing:.12em;color:#8a7f72">Transcription unit</label><input id="cdp-tu" type="text" value="' + E(p.tu || '') + '" placeholder="TU name (shown under the unit)" style="' + sel + ';flex:1;max-width:260px" oninput="cdTuName(this.value)"></div>' : '') +
        '<div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap"><label style="font-size:.72rem;text-transform:uppercase;letter-spacing:.12em;color:#8a7f72">Regulates</label>' + (others ? '<select id="cdp-reg-to" style="' + sel + '" aria-label="Regulates">' + others + '</select><select id="cdp-reg-kind" style="' + sel + '" aria-label="How"><option value="activates">activates</option><option value="represses">represses</option></select><button type="button" onclick="cdRegAdd()" style="' + btn + '">+ Add arrow</button>' : '<span style="color:#8a7f72">add another part first</span>') + '</div>' +
        (regs ? '<div style="margin-top:4px">' + regs + '</div>' : '') +
        (p.regions && p.regions.length ? '<div style="margin-top:6px;color:#8a7f72">Joined from ' + p.regions.length + ' regions: ' + p.regions.map(function (r) { return E(r.name || 'region') + ' (' + r.start + '\u2013' + r.end + ')'; }).join(' + ') + '</div>' : '') + '</div>';
      box.insertAdjacentHTML('beforeend', h);
      var tuIn = document.getElementById('cdp-tu'); if (tuIn) tuIn.addEventListener('focus', pushUndo);
    } catch (e) { if (window.console) console.warn('circuits-plus:', e && e.message ? e.message : e); }
  };
  window.cdRegAdd = function () {
    var p = _cd.parts[_cd.selectedIdx], to = document.getElementById('cdp-reg-to'), kind = document.getElementById('cdp-reg-kind'); if (!p || !to || !to.value) return; pushUndo();
    if (!Array.isArray(p.regs)) p.regs = []; var id = parseInt(to.value, 10); p.regs = p.regs.filter(function (r) { return r.to !== id; }); p.regs.push({ to: id, kind: kind.value === 'represses' ? 'represses' : 'activates' });
    _cd.dirty = true; _cdRenderCanvas(); _cdRenderInspector();
  };
  window.cdRegDel = function (k) { var p = _cd.parts[_cd.selectedIdx]; if (!p || !p.regs) return; pushUndo(); p.regs.splice(k, 1); _cd.dirty = true; _cdRenderCanvas(); _cdRenderInspector(); };
  window.cdTuName = function (v) { var p = _cd.parts[_cd.selectedIdx]; if (!p) return; p.tu = v; _cd.dirty = true; _cdRenderCanvas(); };

  /* ---- joined regions in the Assign Sequence panel ---- */
  function regionsHtml() {
    var parsed = _cd.browseParsed, b = 'padding:4px 10px;border:1px solid #d5cec0;border-radius:4px;background:#faf8f4;cursor:pointer;font:inherit;font-size:.8rem;color:#4a4139';
    var anns = (parsed && parsed.annotations) || [];
    var total = _cd.regions.reduce(function (n, r) { return n + r.len; }, 0);
    var h = '<div style="font-size:.72rem;text-transform:uppercase;letter-spacing:.12em;color:#8a7f72;margin-bottom:4px">Join regions into one part <span style="text-transform:none;letter-spacing:0">(the DNA between them is skipped)</span></div>' +
      '<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">' +
      (anns.length ? '<select id="cdp-ann" style="padding:4px 6px;border:1px solid #d5cec0;border-radius:4px;background:#fff;font:inherit;font-size:.8rem;max-width:240px" aria-label="Annotation">' + anns.map(function (a, i) { return '<option value="' + i + '">' + E(a.name || 'feature') + ' (' + a.start + '\u2013' + a.end + ')</option>'; }).join('') + '</select><button type="button" onclick="cdRegionAddAnn()" style="' + b + '">+ Add annotation</button>' : '<span style="font-size:.8rem;color:#8a7f72">' + (parsed ? 'This sequence has no annotations. ' : 'Load a sequence first. ') + '</span>') +
      '<button type="button" onclick="cdRegionAddSel()" style="' + b + '">+ Add selection</button></div>';
    if (_cd.regions.length) {
      h += '<div id="cdp-region-list" style="margin-top:6px">' + _cd.regions.map(function (r, i) { return '<div class="cdp-region" style="display:flex;gap:6px;align-items:center;padding:2px 0;font-size:.82rem"><span style="color:#8a7f72;min-width:16px">' + (i + 1) + '.</span><span style="flex:1"><b>' + E(r.name) + '</b> <span style="color:#8a7f72">' + r.start + '\u2013' + r.end + ' \u00b7 ' + r.len + ' bp</span>' + (r.rc ? ' <span style="color:#c0392b;font-size:.75rem">reverse complement</span>' : '') + '</span>' +
        '<button type="button" onclick="cdRegionRc(' + i + ')" style="' + b + ';padding:1px 7px' + (r.rc ? ';background:#fbe9e7;border-color:#e0a99f' : '') + '" title="Use the reverse complement of this region" aria-label="Reverse complement of this region">\u21c4</button><button type="button" onclick="cdRegionMove(' + i + ',-1)" style="' + b + ';padding:1px 7px" aria-label="Move up">\u25b2</button><button type="button" onclick="cdRegionMove(' + i + ',1)" style="' + b + ';padding:1px 7px" aria-label="Move down">\u25bc</button><button type="button" onclick="cdRegionDel(' + i + ')" style="' + b + ';padding:1px 7px;color:#c0392b" aria-label="Remove">\u00d7</button></div>'; }).join('') + '</div>' +
        '<div style="display:flex;gap:6px;margin-top:6px;align-items:center"><button type="button" id="cdp-region-use" onclick="cdRegionUse()" style="padding:4px 12px;border:1px solid #5b7a5e;border-radius:4px;background:#5b7a5e;color:#fff;cursor:pointer;font:inherit;font-size:.82rem">Use joined regions (' + _cd.regions.length + ', ' + total + ' bp)</button><button type="button" onclick="cdRegionClear()" style="' + b + '">Clear</button></div>';
    }
    return h;
  }
  function injectRegions() {
    var ctr = document.getElementById('cd-seq-controls'); if (!ctr) return; var old = document.getElementById('cdp-regions'); if (old) old.remove();
    var d = document.createElement('div'); d.id = 'cdp-regions'; d.style.cssText = 'margin-top:10px;border-top:1px solid #d5cec0;padding-top:10px'; d.innerHTML = regionsHtml();
    var paste = document.getElementById('cd-paste-seq'), anchor = paste ? paste.parentNode : null; if (anchor && anchor.parentNode === ctr) ctr.insertBefore(d, anchor); else ctr.appendChild(d);
  }
  var oPanel = _cdRenderSeqPanel;
  window._cdRenderSeqPanel = _cdRenderSeqPanel = function () { _cd.regions = []; var r = oPanel.apply(this, arguments); try { injectRegions(); } catch (e) { /* the panel works without it */ } return r; };
  var oViz = _cdRenderSeqViz;
  window._cdRenderSeqViz = _cdRenderSeqViz = function (parsed) {
    var key = parsed ? parsed.name + '|' + parsed.length : ''; if (_cd._regKey !== key) { _cd._regKey = key; _cd.regions = []; }
    var r = oViz.apply(this, arguments); try { injectRegions(); } catch (e) { /* the panel works without it */ } return r;
  };
  function addRegion(start, end, name) {
    var parsed = _cd.browseParsed; if (!parsed) { say('Load a sequence first'); return; }
    var len = _cdSelLen(parsed.seq, start, end); if (!(len > 0)) { say('That region is empty'); return; }
    _cd.regions.push({ start: start, end: end, name: name, len: len }); injectRegions();
  }
  window.cdRegionAddSel = function () {
    var s = _cd.browseSel; if (!_cd.browseParsed || !s || (s.start === 0 && s.end === 0)) { say('Drag to select a region in the viewer first'); return; }
    addRegion(s.start, s.end, 'selection ' + (_cd.regions.length + 1));
  };
  window.cdRegionAddAnn = function () {
    var sel = document.getElementById('cdp-ann'), a = sel && _cd.browseParsed && _cd.browseParsed.annotations[parseInt(sel.value, 10)]; if (!a) return; addRegion(a.start, a.end, a.name || 'feature');
  };
  window.cdRegionDel = function (i) { _cd.regions.splice(i, 1); injectRegions(); };
  window.cdRegionMove = function (i, d) { var j = i + d; if (j < 0 || j >= _cd.regions.length) return; var t = _cd.regions[i]; _cd.regions[i] = _cd.regions[j]; _cd.regions[j] = t; injectRegions(); };
  window.cdRegionRc = function (i) { var r = _cd.regions[i]; if (!r) return; r.rc = !r.rc; injectRegions(); };
  window.cdRegionClear = function () { _cd.regions = []; injectRegions(); };
  window.cdRegionUse = function () {
    var parsed = _cd.browseParsed, idx = _cd.seqPanelTarget; if (!parsed || !_cd.regions.length || idx === null || !_cd.parts[idx]) return;
    var rcs = function (s) { var c = { A: 'T', T: 'A', G: 'C', C: 'G' }; return s.split('').reverse().map(function (x) { return c[x] || 'N'; }).join(''); };
    var seq = _cd.regions.map(function (r) { var piece = _cdGetSelSeq(parsed.seq, r.start, r.end); return r.rc ? rcs(piece.toUpperCase()) : piece; }).join(''), srcName = parsed.name || 'sequence', regions = _cd.regions.map(function (r) { return { start: r.start, end: r.end, name: r.name, rc: !!r.rc }; });
    var label = srcName + ' (' + regions.map(function (r) { return r.start + '\u2013' + r.end + (r.rc ? ' rc' : ''); }).join(' + ') + ')', nm = regions.length > 1 ? regions.map(function (r) { return r.name; }).join(' + ') : srcName;
    _cdAssignSeq(seq, label, nm); if (_cd.parts[idx]) { _cd.parts[idx].regions = regions.length > 1 ? regions : undefined; _cdRenderInspector(); }
  };
  var oAssign = _cdAssignSeq;
  window._cdAssignSeq = _cdAssignSeq = function (seq, source, seqName) { var idx = _cd.seqPanelTarget; if (idx !== null && _cd.parts[idx]) delete _cd.parts[idx].regions; return oAssign.apply(this, arguments); };
})();
/* END (circuits-plus) */

/* BEGIN (circuits-checks) */
(function () {
  var need = ['_cdRenderCanvas', '_cdRenderInspector', '_cdRenderComposite', '_cdAssignSeq', '_cdUseSelection', '_cdUseFull', '_cdActiveParts'], miss = need.filter(function (n) { try { return typeof eval(n) !== 'function'; } catch (e) { return true; } });
  if (miss.length) { if (window.console) console.warn('circuits-checks: not installed, missing ' + miss.join(', ')); return; }
  /* Circuits stage 2 (circuits-checks). Checks, links and hand-offs for a circuit.
     CHECKS (run in the browser, instantly, on every change; a badge on each part's glyph, a summary and a panel under the composite, and a list in the part's inspector):
       * every coding run (a CDS, with any tags next to it of the same direction, read as ONE fusion): a start codon (ATG; GTG / TTG are flagged), a length that keeps the frame (a part in the middle whose length
         is not a multiple of 3 throws the next part out of frame), no stop codon inside, a stop codon at the end; a reverse-direction part is read as its reverse complement;
       * restriction sites inside the composite, both strands, round the join of a circle and ACROSS the joins between parts: the Golden Gate enzymes (BsaI, BsmBI, BbsI, SapI; the one chosen as the assembly enzyme is a
         problem, the others are to watch) and, if asked, common cloning sites (information);
       * the same part sequence used twice (recombination / synthesis risk);
       * the composite's synthesis complexity, from the DNA manager's own service (POST /api/dna/complexity/sequence: GC, runs, repeats, hairpins).
     LINKS: a part remembers the DNA entry it was assigned from (part.ref {type, id, name, start, end}; saved with the design): open it in the DNA manager or in Cloning from the inspector. The composite can be saved
       as a part and opened in Cloning, and its parts sent to Cloning's Assembly designer as Gibson Simulate pieces or as Golden Gate bins (one bin per part). Settings: localStorage lab_cd_chk. */
  var KEY = 'lab_cd_chk', CFG = { enzyme: 'BsaI', common: false };
  try { var o = JSON.parse(localStorage.getItem(KEY) || 'null'); if (o) { if (['BsaI', 'BsmBI', 'BbsI', 'SapI'].indexOf(o.enzyme) >= 0) CFG.enzyme = o.enzyme; CFG.common = !!o.common; } } catch (e) { /* defaults */ }
  var GG = { BsaI: 'GGTCTC', BsmBI: 'CGTCTC', BbsI: 'GAAGAC', SapI: 'GCTCTTC' };
  var COMMON = { EcoRI: 'GAATTC', BamHI: 'GGATCC', HindIII: 'AAGCTT', XhoI: 'CTCGAG', NdeI: 'CATATG', NcoI: 'CCATGG', XbaI: 'TCTAGA', SpeI: 'ACTAGT', PstI: 'CTGCAG', NotI: 'GCGGCCGC', KpnI: 'GGTACC', SacI: 'GAGCTC', SalI: 'GTCGAC', NheI: 'GCTAGC', BglII: 'AGATCT', EcoRV: 'GATATC' };
  var RANK = { ok: 0, info: 1, watch: 2, problem: 3 }, ICON = { ok: '\u2713', info: 'i', watch: '!', problem: '\u2715' }, COL = { ok: '#3d8b5a', info: '#6b86a8', watch: '#d08a1c', problem: '#c0392b' };
  var STOP = { TAA: 1, TAG: 1, TGA: 1 }, STARTS = { ATG: 'ok', GTG: 'watch', TTG: 'watch' };
  function E(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function say(m, bad) { if (typeof toast === 'function') toast(m, !!bad); }
  var COMPLEMENT = { A: 'T', T: 'A', G: 'C', C: 'G', N: 'N' };
  function rc(s) { var o = new Array(s.length); for (var i = 0, n = s.length; i < n; i++) o[n - 1 - i] = COMPLEMENT[s.charAt(i)] || 'N'; return o.join(''); }
  function clean(s) { return String(s || '').toUpperCase().replace(/[^ACGTN]/g, ''); }
  function worse(a, b) { return RANK[a] >= RANK[b] ? a : b; }
  function nm(p) { return p.name || p.type; }

  /* ---- the checks ---- */
  function findAll(hay, needle) { var out = [], i = hay.indexOf(needle); while (i >= 0) { out.push(i); i = hay.indexOf(needle, i + 1); } return out; }
  function sitesOf(seq) {                                                      // composite sites, both strands, across the origin of the circle
    var n = seq.length, res = [], set = {}; Object.keys(GG).forEach(function (k) { set[k] = GG[k]; }); if (CFG.common) Object.keys(COMMON).forEach(function (k) { set[k] = COMMON[k]; });
    Object.keys(set).forEach(function (name) {
      var S = set[name], R = rc(S), hay = n > S.length ? seq + seq.slice(0, S.length - 1) : seq, pos = {};
      findAll(hay, S).forEach(function (p) { if (p < n) pos[p] = 1; }); if (R !== S) findAll(hay, R).forEach(function (p) { if (p < n) pos[p] = 1; });
      Object.keys(pos).map(Number).sort(function (a, b) { return a - b; }).forEach(function (p) { res.push({ enzyme: name, start: p, len: S.length, site: S }); });
    });
    return res;
  }
  function partsWithSeq() { var off = 0; return _cdActiveParts().map(function (p) { var c = { part: p, off: off, len: p.seq.length, s: clean(p.seq) }; off += p.seq.length; return c; }); }
  function check() {
    var list = partsWithSeq(), items = [], byPart = {}, total = list.reduce(function (n, c) { return n + c.len; }, 0);
    var add = function (c, level, what, text) { items.push({ pid: c ? c.part.id : null, scope: c ? nm(c.part) : 'Composite', level: level, check: what, text: text }); if (c) byPart[c.part.id] = worse(byPart[c.part.id] || 'ok', level); };
    list.forEach(function (c) { byPart[c.part.id] = 'ok'; });
    /* coding runs */
    var groups = [], cur = null;
    list.forEach(function (c) { var t = c.part.type, dir = c.part.direction === -1 ? -1 : 1, coding = t === 'cds' || t === 'tag'; if (coding && cur && cur.dir === dir) cur.items.push(c); else if (coding) { cur = { dir: dir, items: [c] }; groups.push(cur); } else cur = null; });
    groups.filter(function (g) { return g.items.some(function (c) { return c.part.type === 'cds'; }); }).forEach(function (g) {
      var ord = g.dir === -1 ? g.items.slice().reverse() : g.items.slice(), segs = ord.map(function (c) { return { c: c, s: g.dir === -1 ? rc(c.s) : c.s }; }), full = segs.map(function (x) { return x.s; }).join(''), L = full.length;
      var firstC = segs[0].c, lastC = segs[segs.length - 1].c, fusion = segs.length > 1, label = fusion ? 'the fusion ' + segs.map(function (x) { return nm(x.c.part); }).join(' + ') : nm(firstC.part), bad = false;
      var codon0 = full.slice(0, 3); if (!STARTS[codon0]) { add(firstC, 'problem', 'start', label + ' does not start with a start codon (it starts ' + (codon0 || 'empty') + ')'); bad = true; } else if (STARTS[codon0] === 'watch') add(firstC, 'watch', 'start', label + ' starts ' + codon0 + ' (not ATG: a weaker start in most hosts)');
      var run = 0, shifted = false; segs.forEach(function (x, i) { if (run % 3 !== 0 && !shifted) { add(x.c, 'problem', 'frame', nm(x.c.part) + ' is read out of frame: the part(s) before it add up to ' + run + ' bp, which is not a multiple of 3'); shifted = true; bad = true; } run += x.s.length; });
      if (L % 3 !== 0) { add(lastC, 'problem', 'frame', label + ' is ' + L + ' bp: not a multiple of 3 (' + (L % 3) + ' base' + (L % 3 === 1 ? '' : 's') + ' over)'); bad = true; }
      var stops = [], o = 0, ofs = []; segs.forEach(function (x) { ofs.push(o); o += x.s.length; });
      for (var i = 0; i + 3 <= L - 3 && stops.length < 3; i += 3) { if (STOP[full.substr(i, 3)]) stops.push(i); }
      stops.forEach(function (p) { var k = 0; while (k + 1 < ofs.length && ofs[k + 1] <= p) k++; add(segs[k].c, 'problem', 'stop', 'a stop codon (' + full.substr(p, 3) + ') at codon ' + (p / 3 + 1) + ' of ' + label + ' ends the protein early (in ' + nm(segs[k].c.part) + ')'); bad = true; });
      if (L >= 3 && !STOP[full.slice(L - 3)]) { add(lastC, 'problem', 'stop', label + ' has no stop codon at its end (it ends ' + full.slice(L - 3) + ')'); bad = true; }
      if (!bad) add(null, 'ok', 'cds', label + ': ' + (L / 3 - 1) + ' codons, a start and a stop, in frame' + (g.dir === -1 ? ' (read on the reverse strand)' : '')), items[items.length - 1].pid = firstC.part.id;
    });
    /* restriction sites in the composite */
    if (total >= 6) {
      var seq = list.map(function (c) { return c.part.seq; }).join(''); seq = clean(seq);
      var where = function (pos, len) { var a = null, b = null; list.forEach(function (c) { if (pos >= c.off && pos < c.off + c.len) a = c; var e = (pos + len - 1) % total; if (e >= c.off && e < c.off + c.len) b = c; }); return [a, b]; };
      var byEnz = {}; sitesOf(seq).forEach(function (s) { (byEnz[s.enzyme] = byEnz[s.enzyme] || []).push(s); });
      Object.keys(byEnz).forEach(function (name) {
        var isGG = !!GG[name], lv = !isGG ? 'info' : (name === CFG.enzyme ? 'problem' : 'watch');
        byEnz[name].forEach(function (s) {
          var w = where(s.start, s.len), a = w[0], b = w[1], text, owner = a;
          if (a && b && a !== b) text = name + ' site (' + s.site + ') across the join of ' + nm(a.part) + ' and ' + nm(b.part) + ', at ' + (s.start + 1) + (isGG && name === CFG.enzyme ? ': it would be cut when assembling with ' + name : '');
          else text = name + ' site (' + s.site + ') at ' + (s.start + 1) + (a ? ' in ' + nm(a.part) : '') + (isGG && name === CFG.enzyme ? ': it would be cut when assembling with ' + name : '');
          add(owner, lv, 'site', text); if (a && b && a !== b) byPart[b.part.id] = worse(byPart[b.part.id] || 'ok', lv);
        });
      });
    }
    /* the same part twice */
    var seen = {}; list.forEach(function (c) { if (c.s.length < 40) return; var k = c.s < rc(c.s) ? c.s : rc(c.s); (seen[k] = seen[k] || []).push(c); });
    Object.keys(seen).forEach(function (k) { if (seen[k].length > 1) seen[k].forEach(function (c) { add(c, 'watch', 'duplicate', nm(c.part) + ' has the same sequence as ' + (seen[k].length - 1) + ' other part' + (seen[k].length === 2 ? '' : 's') + ' here: repeats are a recombination and synthesis risk'); }); });
    var worst = 'ok'; items.forEach(function (i) { worst = worse(worst, i.level); });
    return { items: items, byPart: byPart, worst: worst, total: total, n: list.length };
  }
  var SIG = '', RES = null;
  function sig() { return JSON.stringify([CFG, _cd.parts.map(function (p) { var s = p.seq || ''; return [p.id, p.type, p.direction, p.enabled !== false, s.length, s.slice(0, 24), s.slice(-24)]; })]); }
  function result() { var s = sig(); if (s !== SIG) { SIG = s; RES = check(); } return RES; }
  window._cdCheck = function () { SIG = ''; return result(); };
  window._cdCheckConfig = CFG;

  /* ---- synthesis complexity of the composite (the DNA manager's service) ---- */
  var SY = { key: '', res: null, busy: false }, syT = null;
  function hash(s) { var h = 5381; for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return h; }
  function synthKey() { return partsWithSeq().map(function (c) { return c.part.seq; }).join(''); }
  function ensureSynth() {
    var seq = synthKey(), key = seq.length + ':' + hash(seq); if (!seq) { SY = { key: '', res: null, busy: false }; return; } if (SY.key === key && (SY.res || SY.busy)) return;
    SY = { key: key, res: null, busy: true }; clearTimeout(syT);
    syT = setTimeout(function () { api('POST', '/api/dna/complexity/sequence', { sequence: seq, kind: 'gblock' }).then(function (r) { if (SY.key === key) { SY = { key: key, res: r, busy: false }; refreshStrip(); } }, function () { if (SY.key === key) { SY = { key: key, res: { level: 'info', findings: [{ level: 'info', text: 'the complexity check could not be reached' }] }, busy: false }; refreshStrip(); } }); }, 500);
  }
  function synthItems() { var r = SY.res; if (!r) return []; return (r.findings || []).filter(function (f) { return f.level === 'watch' || f.level === 'problem'; }).slice(0, 8).map(function (f) { return { pid: null, scope: 'Composite', level: f.level, check: 'synthesis', text: 'Synthesis: ' + f.text }; }); }

  /* ---- badges on the glyphs ---- */
  function badges() {
    var ch = result(); var rects = document.querySelectorAll('#circuits-view rect[data-idx]');
    Array.prototype.forEach.call(rects, function (r) {
      var p = _cd.parts[parseInt(r.getAttribute('data-idx'), 10)]; if (!p || !p.seq || p.enabled === false) return; var lv = ch.byPart[p.id] || 'ok';
      var x = parseFloat(r.getAttribute('x')) + parseFloat(r.getAttribute('width')) - 4, y = parseFloat(r.getAttribute('y')) + 5, g = document.createElementNS('http://www.w3.org/2000/svg', 'g'); g.setAttribute('class', 'cdc-badge'); g.setAttribute('pointer-events', 'none'); g.setAttribute('data-level', lv);
      g.innerHTML = '<circle cx="' + x + '" cy="' + y + '" r="8" fill="' + COL[lv] + '" stroke="#fff" stroke-width="1.5"/><text x="' + x + '" y="' + (y + 3.6) + '" text-anchor="middle" font-size="10" font-weight="700" fill="#fff" font-family="sans-serif">' + ICON[lv] + '</text><title>' + E(nm(p) + ': ' + (lv === 'ok' ? 'no problems found' : lv === 'problem' ? 'a problem was found' : lv === 'watch' ? 'something to watch' : 'for information')) + '</title>';
      r.parentNode.appendChild(g);
    });
  }
  var oCanvas = _cdRenderCanvas; window._cdRenderCanvas = _cdRenderCanvas = function () { var r = oCanvas.apply(this, arguments); try { badges(); } catch (e) { if (window.console) console.warn('circuits-checks:', e && e.message ? e.message : e); } return r; };

  /* ---- where a part came from ---- */
  var REF = null;
  function refNow() { var b = _cd.browseType, p = _cd.browseParsed, s = _cd.browseSel || {}; return (b && p && b.id != null) ? { type: b.type, id: b.id, name: p.name || '', start: s.start, end: s.end } : null; }
  var oSel = _cdUseSelection; window.cdUseSelection = _cdUseSelection = function () { REF = refNow(); try { return oSel.apply(this, arguments); } finally { REF = null; } };
  var oFull = _cdUseFull; window.cdUseFull = _cdUseFull = function () { var r = refNow(); if (r) { r.start = 0; r.end = _cd.browseParsed ? _cd.browseParsed.length : 0; } REF = r; try { return oFull.apply(this, arguments); } finally { REF = null; } };
  if (typeof window.cdRegionUse === 'function') { var oRU = window.cdRegionUse; window.cdRegionUse = function () { var r = refNow(), rg = _cd.regions || []; if (r && rg.length) { r.start = rg[0].start; r.end = rg[rg.length - 1].end; r.joined = rg.length; } REF = r; try { return oRU.apply(this, arguments); } finally { REF = null; } }; }          // joined regions: the part still remembers its entry
  var oAssign = _cdAssignSeq;
  window._cdAssignSeq = _cdAssignSeq = function (seq) {
    var idx = _cd.seqPanelTarget, r = REF; var out = oAssign.apply(this, arguments);
    if (idx !== null && _cd.parts[idx] && _cd.parts[idx].seq === seq) { if (r) _cd.parts[idx].ref = JSON.parse(JSON.stringify(r)); else delete _cd.parts[idx].ref; try { _cdRenderInspector(); _cdRenderCanvas(); _cdRenderComposite(); } catch (e) { /* redrawn later */ } }
    return out;
  };
  var TABLES = { plasmid: 'plasmids', gblock: 'gblocks', part: 'parts', kitpart: 'kit_parts', kit_part: 'kit_parts', primer: 'primers' };
  window.cdOpenRef = function (idx, where) {
    var p = _cd.parts[idx], r = p && p.ref; if (!r || typeof navigateWith !== 'function') { say('That part has no source entry', true); return; }
    if (where === 'dna') navigateWith('import_data', { dnaTable: TABLES[r.type] || (r.type + 's'), dnaId: r.id, dnaName: r.name }); else navigateWith('cloning', { type: r.type, id: r.id });
  };

  /* ---- the inspector ---- */
  function partBlock(idx) {
    var p = _cd.parts[idx], ch = result(), mine = ch.items.filter(function (i) { return i.pid === p.id; }), h = '<div class="cdc-pb" style="margin-top:10px;border-top:1px solid #d5cec0;padding-top:8px">';
    if (p.ref) h += '<div style="font-size:.8rem;margin-bottom:6px">\uD83D\uDD17 From <b>' + E(p.ref.name || 'an entry') + '</b> <span style="color:#8a7f72">(' + E(p.ref.type) + (p.ref.start != null && p.ref.end ? ', ' + p.ref.start + '\u2013' + p.ref.end : '') + ')</span> <button type="button" class="cdc-b" onclick="cdOpenRef(' + idx + ',\'dna\')">Open in DNA manager</button> <button type="button" class="cdc-b" onclick="cdOpenRef(' + idx + ',\'cloning\')">Open in Cloning</button></div>';
    if (p.seq && p.enabled !== false) {
      h += '<div style="font-size:.72rem;text-transform:uppercase;letter-spacing:.12em;color:#8a7f72;margin-bottom:3px">Checks</div>';
      h += mine.length ? mine.map(function (i) { return '<div class="cdc-li"><span class="cdc-ic" style="background:' + COL[i.level] + '">' + ICON[i.level] + '</span><span>' + E(i.text) + '</span></div>'; }).join('') : '<div class="cdc-li"><span class="cdc-ic" style="background:' + COL.ok + '">\u2713</span><span>No problems found for this part.</span></div>';
    }
    return h + '</div>';
  }
  var oInsp = _cdRenderInspector; window._cdRenderInspector = _cdRenderInspector = function () {
    var r = oInsp.apply(this, arguments);
    try { var el = document.getElementById('cd-inspector'), i = _cd.selectedIdx; if (el && i !== null && _cd.parts[i] && el.firstElementChild) el.firstElementChild.insertAdjacentHTML('beforeend', partBlock(i)); } catch (e) { if (window.console) console.warn('circuits-checks:', e && e.message ? e.message : e); }
    return r;
  };

  /* ---- the composite: summary, panel, open in Cloning, send to Assembly ---- */
  var OPEN = false;
  function counts(items) { var c = { problem: 0, watch: 0, info: 0, ok: 0 }; items.forEach(function (i) { c[i.level]++; }); return c; }
  function stripHtml() {
    var ch = result(), all = ch.items.concat(synthItems()), c = counts(all); if (!ch.n) return '';
    var lvl = c.problem ? 'problem' : (c.watch ? 'watch' : 'ok'), sum = c.problem || c.watch ? (c.problem ? c.problem + ' problem' + (c.problem === 1 ? '' : 's') : '') + (c.problem && c.watch ? ' \u00B7 ' : '') + (c.watch ? c.watch + ' to watch' : '') : 'no problems found', h = '';
    h += '<div id="cd-checks" style="padding:6px 16px 10px;border-top:1px solid #ece7dd"><div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><span class="cdc-sum" role="button" tabindex="0" onclick="cdChecksToggle()" title="Show the checks" style="cursor:pointer"><span class="cdc-ic" style="background:' + COL[lvl] + '">' + ICON[lvl] + '</span> <b>Checks:</b> ' + sum + (SY.busy ? ' <span style="color:#8a7f72">(checking synthesis\u2026)</span>' : '') + ' <span style="color:#8a7f72">' + (OPEN ? '\u25B4' : '\u25BE') + '</span></span>' +
      '<span style="margin-left:auto;display:flex;gap:6px;position:relative"><button type="button" class="cdc-b" id="cdc-open" onclick="cdOpenInCloning()" title="Save the composite as a part (named like this design) and open it in Cloning">\uD83E\uDDEC Open in Cloning</button><button type="button" class="cdc-b" id="cdc-send" onclick="cdSendMenu(event)" title="Send the parts to the Assembly designer in Cloning">\u2794 Send to Assembly \u25BE</button></span></div>';
    if (OPEN) {
      h += '<div class="cdc-panel" style="margin-top:8px"><div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap;font-size:.8rem;margin-bottom:6px">Assembly enzyme <select id="cdc-enz" onchange="cdChecksCfg(\'enzyme\',this.value)" style="padding:2px 6px;border:1px solid #d5cec0;border-radius:4px">' + Object.keys(GG).map(function (k) { return '<option' + (k === CFG.enzyme ? ' selected' : '') + '>' + k + '</option>'; }).join('') + '</select><label style="display:flex;gap:4px;align-items:center;cursor:pointer"><input type="checkbox" id="cdc-common" onchange="cdChecksCfg(\'common\',this.checked)"' + (CFG.common ? ' checked' : '') + '> also common cloning sites</label></div>';
      h += all.length ? all.map(function (i) { return '<div class="cdc-li"><span class="cdc-ic" style="background:' + COL[i.level] + '">' + ICON[i.level] + '</span><span>' + E(i.text) + (i.scope && i.scope !== 'Composite' && i.text.indexOf(i.scope) < 0 ? ' <span style="color:#8a7f72">(' + E(i.scope) + ')</span>' : '') + '</span></div>'; }).join('') : '<div style="color:#8a7f72;font-size:.8rem">Nothing to report.</div>';
      if (SY.res) h += '<div style="color:#8a7f72;font-size:.76rem;margin-top:4px">Synthesis check: ' + E(SY.res.length || ch.total) + ' bp' + (SY.res.gc != null ? ', GC ' + (+SY.res.gc).toFixed(1) + ' %' : '') + ', overall ' + E(SY.res.level || 'ok') + '. Restriction sites are looked for on both strands, round the join of the circle and across the joins between parts.</div>';
      h += '</div>';
    }
    return h + '</div>';
  }
  function refreshStrip() { var el = document.getElementById('cd-composite'); if (!el) return; var old = document.getElementById('cd-checks'); if (old) old.remove(); var h = stripHtml(); if (h) el.insertAdjacentHTML('beforeend', h); }
  var oComp = _cdRenderComposite; window._cdRenderComposite = _cdRenderComposite = function () {
    var r = oComp.apply(this, arguments); try { ensureSynth(); refreshStrip(); } catch (e) { if (window.console) console.warn('circuits-checks:', e && e.message ? e.message : e); } return r;
  };
  window.cdChecksToggle = function () { OPEN = !OPEN; refreshStrip(); };
  window.cdChecksCfg = function (k, v) { CFG[k] = k === 'common' ? !!v : v; try { localStorage.setItem(KEY, JSON.stringify(CFG)); } catch (e) { /* this visit only */ } SIG = ''; try { _cdRenderCanvas(); _cdRenderInspector(); } catch (e) { /* redrawn later */ } refreshStrip(); };

  function compositeParts() { return _cdActiveParts().map(function (p) { return { p: p, seq: clean(p.seq) }; }); }
  function annsOf(p, seq) { return [{ name: nm(p), start: 0, end: seq.length, direction: p.direction === -1 ? -1 : 1, color: p.color, type: p.type }]; }
  async function saveComposite() {
    var parts = compositeParts(); if (!parts.length) { say('No enabled parts with sequences yet', true); return null; }
    var off = 0, seq = '', anns = []; parts.forEach(function (x) { anns.push({ name: nm(x.p), start: off, end: off + x.seq.length, direction: x.p.direction === -1 ? -1 : 1, color: x.p.color, type: x.p.type }); off += x.seq.length; seq += x.seq; });
    var name = (_cd.name || 'Circuit').trim() || 'Circuit';
    var r = await api('POST', '/api/cloning/save-product', { mode: 'circuit', product_seq: seq, product_annotations: anns, product_name: name, save_as: 'part', topology: 'linear', overwrite: true, template_name: name, use_text: 'Composite of the circuit \u201C' + name + '\u201D' });          // the product-save route: it knows "part" (bulk-save would have made a plasmid)
    if (!r || r.plasmid_id == null) { say('Could not save the composite', true); return null; } return { type: r.save_as || 'part', id: r.plasmid_id, _name: name };
  }
  async function toCloning(after) {
    var it = await saveComposite(); if (!it) return; if (typeof navigateWith !== 'function') { say('Cannot open Cloning from here', true); return; }
    navigateWith('cloning', { type: it.type || 'part', id: it.id });
    if (!after) { say('Saved as the part \u201C' + it._name + '\u201D and opened in Cloning'); return; }
    for (var i = 0; i < 50; i++) { await new Promise(function (r) { setTimeout(r, 200); }); try { if (typeof _cl !== 'undefined' && _cl.parsed && _cl.parsed.name === it._name && _cl.ad) break; } catch (e) { /* keep waiting */ } }
    try { after(it); } catch (e) { say('Opened in Cloning, but the parts could not be sent: ' + (e && e.message ? e.message : e), true); }
  }
  window.cdOpenInCloning = function () { toCloning(null); };
  window.cdSendMenu = function (ev) {
    if (ev) ev.stopPropagation(); var old = document.getElementById('cdc-menu'); if (old) { old.remove(); return; }
    var b = document.getElementById('cdc-send'); if (!b) return; var r = b.getBoundingClientRect(), m = document.createElement('div'); m.id = 'cdc-menu'; m.style.cssText = 'position:fixed;z-index:9000;background:#fffdf9;border:1px solid #d5cec0;border-radius:8px;box-shadow:0 8px 24px rgba(0,0,0,.25);padding:6px;min-width:260px;top:' + (r.bottom + 4) + 'px;left:' + Math.max(8, Math.min(r.left - 80, window.innerWidth - 290)) + 'px';
    m.innerHTML = '<button type="button" class="cdc-mi" data-k="gibson"><b>Gibson (simulate)</b><span>each part becomes a piece in Gibson Simulate, in this order</span></button><button type="button" class="cdc-mi" data-k="gg"><b>Golden Gate (' + CFG.enzyme + ')</b><span>one bin per part, in this order</span></button>';
    document.body.appendChild(m); m.onclick = function (e) { var k = e.target.closest && e.target.closest('[data-k]'); if (k) { m.remove(); window.cdSendTo(k.getAttribute('data-k')); } };
    setTimeout(function () { document.addEventListener('click', function close(e) { if (!m.contains(e.target)) { m.remove(); document.removeEventListener('click', close); } }); }, 0);
  };
  window.cdSendTo = function (kind) {
    var parts = compositeParts(); if (!parts.length) { say('No enabled parts with sequences yet', true); return; }
    toCloning(function (it) {
      var ad = _cl.ad, src = 'Circuit: ' + (it._name || _cd.name || '');
      if (kind === 'gibson') {
        ad.expanded = true; ad.mode = 'gibson'; ad.gibsonSub = 'sim';
        var s = ad.sim || (ad.sim = { pieces: [], circular: true, minOverlap: 15, autoOrient: true, autoOrder: true, result: null, running: false, n: 0 });
        s.pieces = s.pieces.filter(function (x) { return !(x.source && String(x.source).indexOf('Circuit: ') === 0) && x.seq; });
        parts.forEach(function (x) { s.n = (s.n || 0) + 1; s.pieces.push({ name: nm(x.p), auto: false, seq: x.seq, annotations: annsOf(x.p, x.seq), circular: false, source: src }); });
        s.result = null; say(parts.length + ' parts are pieces in Gibson Simulate');
      } else {
        var gg = ad.goldengate; if (gg.bins && gg.bins.length && !confirm('Replace the ' + gg.bins.length + ' bin' + (gg.bins.length === 1 ? '' : 's') + ' already in the Golden Gate designer with this circuit\u2019s ' + parts.length + ' parts?')) return;
        ad.expanded = true; ad.mode = 'goldengate'; ad.ggSub = 'design'; gg.enzyme = CFG.enzyme; gg.result = null;
        gg.bins = parts.map(function (x) { return { name: nm(x.p), fragments: [{ name: nm(x.p), seq: x.seq, annotations: annsOf(x.p, x.seq) }] }; }); say(parts.length + ' parts are bins in the Golden Gate designer (' + CFG.enzyme + ')');
      }
      if (typeof _clRender === 'function') _clRender();
    });
  };

  (function css() {
    if (document.getElementById('cdc-css')) return; var st = document.createElement('style'); st.id = 'cdc-css';
    st.textContent = '.cdc-ic{display:inline-flex;align-items:center;justify-content:center;width:17px;height:17px;border-radius:50%;color:#fff;font:700 10px sans-serif;flex:0 0 auto;vertical-align:middle}.cdc-li{display:flex;gap:7px;align-items:flex-start;padding:2px 0;font-size:.8rem;line-height:1.4;color:#4a4139}.cdc-li .cdc-ic{margin-top:1px}' +
      '.cdc-b{padding:3px 10px;border:1px solid #d5cec0;border-radius:4px;background:#faf8f4;cursor:pointer;font:inherit;font-size:.78rem;color:#4a4139}.cdc-b:hover{background:#f0ebe3}.cdc-mi{display:block;width:100%;text-align:left;padding:7px 10px;border:none;background:none;cursor:pointer;font:inherit;font-size:.82rem;color:#4a4139;border-radius:5px}.cdc-mi:hover{background:#f0ebe3}.cdc-mi span{display:block;color:#8a7f72;font-size:.72rem}';
    document.head.appendChild(st);
  })();
})();
/* END (circuits-checks) */

/* BEGIN (circuits-dna-pick) */
(function () {
  if (typeof _cdRenderSeqPanel !== 'function' || typeof _cdLoadSequence !== 'function') { if (window.console) console.warn('circuits-dna-pick: not installed'); return; }
  /* Assign Sequence: the sequence is chosen with the shared DNA picker (window._dlPick, as in the Assembly designer) instead of the narrow list down the left of the panel; the viewer, region selection and paste are unchanged. */
  var o = _cdRenderSeqPanel; _cdRenderSeqPanel = function (pasteMode) { var r = o.apply(this, arguments); try { swap(); } catch (e) { if (window.console) console.warn('circuits-dna-pick:', e); } return r; };
  function paint() { var el = document.getElementById('cd-dl-cur'); if (!el) return; var p = _cd.browseParsed; el.innerHTML = p ? 'Browsing <b>' + esc(p.name || '') + '</b>' : 'Choose a sequence, then drag to select a region.'; }
  function swap() {
    var sb = document.getElementById('cd-seq-sidebar'); if (!sb || sb.getAttribute('data-dl')) return; sb.setAttribute('data-dl', '1'); sb.style.width = '176px'; sb.style.minWidth = '150px';
    sb.innerHTML = '<div style="padding:10px"><button type="button" id="cd-dl-btn" style="width:100%;padding:8px 10px;border:1px solid #5b7a5e;border-radius:6px;background:#5b7a5e;color:#fff;cursor:pointer;font-size:.82rem;font-weight:600">Choose from your DNA lists\u2026</button><div id="cd-dl-cur" style="margin-top:8px;font-size:.78rem;color:#8a7f72"></div></div><div id="cd-seq-list" style="display:none"></div>';
    document.getElementById('cd-dl-btn').onclick = pick; paint();
  }
  function pick() {
    if (typeof window._dlPick !== 'function') { toast('The DNA list is not available here', true); return; }
    var part = _cd.parts[_cd.seqPanelTarget];
    window._dlPick({ title: 'Choose a sequence' + (part ? ' for ' + part.name : ''), types: ['plasmid', 'gblock', 'part', 'kitpart'], multi: false, okLabel: 'Use', onPick: function (items) {
      var it = items[0]; if (!it) return; if (!it.has_file) { toast(it.name + ' has no sequence file (.gb) to browse yet. Open it in Cloning and save it first.', true); return; }
      _cdLoadSequence(it.type, it.id); setTimeout(paint, 900); setTimeout(paint, 2500);
    } });
  }
})();
/* END (circuits-dna-pick) */
