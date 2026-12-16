/* Sanger Sequencing — Benchling-style stacked alignment viewer */

/* ── state ────────────────────────────────────────────────── */
var SG = {
  alignments: [],
  view: 'list',         // 'list' | 'new' | 'viewer'
  batchItems: [],
  batchId: null,
  refSeq: '',
  refAnnos: [],
  refName: '',
  traces: {},           // {alignmentId: traceData}
  refs: [],
  refMode: 'plasmid',
  zoom: 1.0,
  COL_W: 14,            // base px per column at 1x
};

var TRACE_COLORS = { A: '#2e8b40', C: '#2266cc', G: '#333', T: '#cc2222' };
var ANNO_COLORS = {
  CDS: '#4a90d9', gene: '#5b7a5e', promoter: '#c9a84c', terminator: '#c25a4a',
  rep_origin: '#7b68ae', misc_feature: '#b0a89a', primer_bind: '#d48c2e',
  RBS: '#d48c2e', regulatory: '#c9a84c', protein_bind: '#8a6daf',
  oriT: '#7b68ae', sig_peptide: '#7b9ebd', mat_peptide: '#4a90d9',
  misc_binding: '#b0a89a', misc_difference: '#c25a4a', misc_recomb: '#5b7a5e',
  mobile_element: '#8a7f72', repeat_region: '#b88a5e'
};
var QUAL_GOOD = '#5b7a5e', QUAL_MED = '#c9a84c', QUAL_BAD = '#c25a4a';

function qualColor(q) { return q >= 30 ? QUAL_GOOD : q >= 20 ? QUAL_MED : QUAL_BAD; }
function identityBadge(pct) {
  var c = pct >= 98 ? QUAL_GOOD : pct >= 90 ? QUAL_MED : QUAL_BAD;
  return '<span style="background:'+c+';color:#fff;padding:2px 8px;border-radius:4px;font-size:.75rem;font-weight:600">'+pct.toFixed(1)+'%</span>';
}
function sgNav(v) { SG.view = v || 'list'; S.view = ''; setView('sanger'); }

/* ── main render ─────────────────────────────────────────── */
async function renderSanger(el) {
  // Honour cross-view navigation from importer's \uD83D\uDCCA button (and any
  // future caller). Two compatible sources:
  //   - legacy: S._pendingSanger = { type, id } (importer still sets this)
  //   - new:    consumeNavParams('sanger') returns { type, id }
  // Either way we force the 'new alignment' screen with the From-inventory tab
  // and stash the target so renderNew can preselect the dropdown.
  var pendingSg = null;
  if (typeof S !== 'undefined' && S._pendingSanger) {
    pendingSg = S._pendingSanger;
    S._pendingSanger = null;
  }
  if (!pendingSg && typeof consumeNavParams === 'function') {
    pendingSg = consumeNavParams('sanger');
  }
  if (pendingSg) {
    SG.view = 'new';
    SG.refMode = 'plasmid';
    SG._preselectRef = pendingSg;  // { type: 'plasmid'|'kitpart'|..., id: N }
  }

  if (SG.view === 'new')     return renderNew(el);
  if (SG.view === 'screen')  return renderScreen(el);
  if (SG.view === 'compare') return renderCompare(el);
  if (SG.view === 'viewer')  return renderViewer(el);
  return renderList(el);
}

/* ── Shared mode-tabs helper (used by renderNew / renderScreen / renderCompare)
   Lets the user swap between the three "new alignment" workflows in one click.
   All three share this bar so navigating between them is natural.        */
function sgModeTabs(currentMode) {
  var modes = [
    ['single',  'Single alignment',  'new'],
    ['screen',  'Screen refs',       'screen'],
    ['compare', 'Compare sequences', 'compare'],
  ];
  var h = '<div class="sg-tabs" style="margin-bottom:18px">';
  modes.forEach(function(m) {
    var active = (currentMode === m[0]) ? ' active' : '';
    h += '<button class="sg-tab' + active + '" onclick="sgNav(\'' + m[2] + '\')">' + m[1] + '</button>';
  });
  h += '</div>';
  return h;
}

/* ── LIST VIEW ───────────────────────────────────────────── */
async function renderList(el) {
  var data = await api('GET', '/api/sanger/alignments');
  SG.alignments = data.items || [];
  var items = SG.alignments;

  var h = '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:20px">';
  h += '<div class="sg-section-hdr">sanger alignments</div>';
  h += '<button class="sg-btn-pri" onclick="sgNav(\'new\')">+ New Alignment</button>';
  h += '</div>';

  if (!items.length) {
    h += '<div class="sg-empty"><div style="font-size:1.5rem;margin-bottom:8px">No alignments yet</div>';
    h += '<div style="color:#8a7f72">Upload AB1 files and align them against a reference.</div></div>';
  } else {
    var batches = {}, singles = [];
    items.forEach(function(a) {
      if (a.batch_id) { if (!batches[a.batch_id]) batches[a.batch_id] = []; batches[a.batch_id].push(a); }
      else singles.push(a);
    });
    h += '<div class="sg-table-wrap"><table class="sg-table"><thead><tr>';
    h += '<th>Name</th><th>Reference</th><th>Identity</th><th>Reads</th><th>Date</th><th></th>';
    h += '</tr></thead><tbody>';
    Object.keys(batches).forEach(function(bid) {
      var g = batches[bid];
      var avg = g.reduce(function(s,a){return s+a.identity_pct;},0)/g.length;
      h += '<tr class="sg-row" onclick="sgOpenBatch(\''+bid+'\')" style="cursor:pointer">';
      h += '<td style="font-weight:600">'+esc(g[0].ref_name)+' batch</td>';
      h += '<td><span class="sg-mono-tag">'+esc(g[0].ref_name)+'</span></td>';
      h += '<td>'+identityBadge(avg)+' <span style="font-size:.72rem;color:#8a7f72">avg</span></td>';
      h += '<td><span class="sg-batch-count">'+g.length+'</span></td>';
      h += '<td style="color:#8a7f72;font-size:.85rem">'+relTime(g[0].created)+'</td>';
      h += '<td><button class="sg-btn-x" onclick="event.stopPropagation();sgDelBatch(\''+bid+'\')">✕</button></td>';
      h += '</tr>';
    });
    singles.forEach(function(a) {
      h += '<tr class="sg-row" onclick="sgOpenSingle('+a.id+',\''+a.batch_id+'\')" style="cursor:pointer">';
      h += '<td style="font-weight:600">'+esc(a.name)+'</td>';
      h += '<td><span class="sg-mono-tag">'+esc(a.ref_name)+'</span></td>';
      h += '<td>'+identityBadge(a.identity_pct)+'</td>';
      h += '<td>1</td>';
      h += '<td style="color:#8a7f72;font-size:.85rem">'+relTime(a.created)+'</td>';
      h += '<td><button class="sg-btn-x" onclick="event.stopPropagation();sgDel('+a.id+')">✕</button></td>';
      h += '</tr>';
    });
    h += '</tbody></table></div>';
  }
  el.innerHTML = sgStyles() + h;
}

/* ── NEW ALIGNMENT VIEW ─────────────────────────────────── */
async function renderNew(el) {
  try {
    var refData = await api('GET', '/api/sanger/references');
    SG.refs = refData.items||[];
  } catch(e) { SG.refs = []; }

  var h = '<div style="max-width:720px;margin:0 auto">';
  h += '<div style="display:flex;align-items:center;gap:12px;margin-bottom:16px">';
  h += '<button class="sg-btn-ghost" onclick="sgNav(\'list\')">← Back</button>';
  h += '<div class="sg-section-hdr">new alignment</div></div>';
  h += sgModeTabs('single');

  h += '<label class="sg-label">Name <span style="font-variant:normal;text-transform:none;letter-spacing:0;color:#b0a89a">(optional)</span></label>';
  h += '<input type="text" id="sg-name" class="sg-input" placeholder="e.g. Colony 1 fwd">';

  h += '<label class="sg-label" style="margin-top:16px">AB1 files</label>';
  h += '<div id="sg-ab1-drop" class="sg-drop" onclick="document.getElementById(\'sg-ab1-input\').click()">';
  h += '<div id="sg-ab1-label">Drop .ab1 file(s) here or click to browse</div>';
  h += '<input type="file" id="sg-ab1-input" accept=".ab1,.abi" multiple style="display:none"></div>';
  h += '<div id="sg-file-list" style="margin-top:6px"></div>';

  h += '<label class="sg-label" style="margin-top:16px">Reference sequence</label>';
  h += '<div class="sg-tabs">';
  h += '<button class="sg-tab'+(SG.refMode==='plasmid'?' active':'')+'" onclick="SG.refMode=\'plasmid\';sgNav(\'new\')">From inventory</button>';
  h += '<button class="sg-tab'+(SG.refMode==='upload'?' active':'')+'" onclick="SG.refMode=\'upload\';sgNav(\'new\')">Upload file</button>';
  h += '<button class="sg-tab'+(SG.refMode==='raw'?' active':'')+'" onclick="SG.refMode=\'raw\';sgNav(\'new\')">Paste sequence</button>';
  h += '</div>';

  if (SG.refMode === 'plasmid') {
    h += '<select id="sg-ref-plasmid" class="sg-input"><option value="">Select a reference…</option>';
    // Group by type
    var groups = {};
    SG.refs.forEach(function(r) {
      if (!groups[r.label]) groups[r.label] = [];
      groups[r.label].push(r);
    });
    Object.keys(groups).forEach(function(label) {
      h += '<optgroup label="'+esc(label)+'s">';
      groups[label].forEach(function(r) {
        /* Append meta (project / kit / subcategory) after the name in dim
           parentheses so identical-named items can be told apart. */
        var meta = r.meta ? ' \u00b7 ' + r.meta : '';
        h += '<option value="'+r.type+':'+r.id+'">'+esc(r.name)+esc(meta)+'</option>';
      });
      h += '</optgroup>';
    });
    h += '</select>';
    if (!SG.refs.length) h += '<div style="color:#8a7f72;font-size:.85rem;margin-top:4px">No items with .gb files found.</div>';
  } else if (SG.refMode === 'upload') {
    h += '<div class="sg-drop" onclick="document.getElementById(\'sg-ref-file\').click()" style="margin-top:8px">';
    h += '<div id="sg-ref-label">Drop FASTA or GenBank file here</div>';
    h += '<input type="file" id="sg-ref-file" accept=".fa,.fasta,.gb,.gbk,.genbank" style="display:none"></div>';
  } else {
    h += '<textarea id="sg-ref-raw" class="sg-input" rows="4" placeholder="Paste raw DNA sequence or FASTA" style="font-family:\'SF Mono\',Monaco,Consolas,monospace;font-size:.82rem"></textarea>';
  }

  h += '<label class="sg-label" style="margin-top:16px">Quality trim</label>';
  h += '<div style="display:flex;align-items:center;gap:12px">';
  h += '<input type="range" id="sg-trim-qual" min="0" max="40" value="20" style="flex:1;accent-color:#5b7a5e" oninput="document.getElementById(\'sg-trim-val\').textContent=this.value===\'0\'?\'Off\':\'Q\'+this.value">';
  h += '<span id="sg-trim-val" style="font-family:\'SF Mono\',Monaco,Consolas,monospace;font-size:.82rem;color:#4a4139;min-width:36px">Q20</span>';
  h += '</div>';
  h += '<div style="font-size:.75rem;color:#8a7f72;margin-top:2px">Trims low-quality bases from read ends. Set to 0 to disable.</div>';

  h += '<button class="sg-btn-pri" style="margin-top:24px;width:100%" onclick="sgRunAlign()" id="sg-run-btn">Align</button>';
  h += '<div id="sg-status" style="margin-top:12px;color:#8a7f72;font-size:.85rem"></div>';
  h += '</div>';
  el.innerHTML = sgStyles() + h;

  setTimeout(function() {
    var inp = document.getElementById('sg-ab1-input');
    var drop = document.getElementById('sg-ab1-drop');
    if (inp) inp.onchange = function() { sgUpdateFiles(); };
    if (drop) {
      drop.ondragover = function(e) { e.preventDefault(); drop.style.borderColor='#5b7a5e'; };
      drop.ondragleave = function() { drop.style.borderColor='#d5cec0'; };
      drop.ondrop = function(e) { e.preventDefault(); inp.files=e.dataTransfer.files; sgUpdateFiles(); };
    }
    var rf = document.getElementById('sg-ref-file');
    if (rf) rf.onchange = function() { if(rf.files[0]) document.getElementById('sg-ref-label').textContent=rf.files[0].name; };

    // Preselect the From-inventory dropdown when navigated here via the DNA
    // importer's \uD83D\uDCCA button. The dropdown encodes options as "<table>:<id>"
    // (table-plural), whereas the rest of the app uses cloning-style singular
    // type strings — translate before matching.
    if (SG._preselectRef) {
      var TYPE_TO_TABLE = {
        plasmid: 'plasmids', kitpart: 'kit_parts', part: 'parts',
        gblock: 'gblocks', primer: 'primers',
      };
      var table = TYPE_TO_TABLE[SG._preselectRef.type];
      var sel = document.getElementById('sg-ref-plasmid');
      if (sel && table) {
        var wantedVal = table + ':' + SG._preselectRef.id;
        for (var i = 0; i < sel.options.length; i++) {
          if (sel.options[i].value === wantedVal) { sel.selectedIndex = i; break; }
        }
        if (sel.selectedIndex <= 0) {
          // Reference exists in the cloning view but not in /api/sanger/references
          // (no .gb file on disk for that item) — surface that rather than silently failing.
          toast('That item has no .gb file available as a reference yet.', true);
        }
      }
      SG._preselectRef = null;
    }
  }, 50);
}

function sgUpdateFiles() {
  var inp = document.getElementById('sg-ab1-input');
  var list = document.getElementById('sg-file-list');
  var label = document.getElementById('sg-ab1-label');
  var drop = document.getElementById('sg-ab1-drop');
  if (!inp||!list) return;
  var f = inp.files;
  if (!f.length) { list.innerHTML=''; label.textContent='Drop .ab1 file(s) here or click to browse'; drop.style.borderColor='#d5cec0'; return; }
  drop.style.borderColor='#5b7a5e';
  if (f.length===1) { label.textContent=f[0].name; list.innerHTML=''; }
  else {
    label.textContent=f.length+' files selected';
    var h='<div style="display:flex;flex-wrap:wrap;gap:4px">';
    for(var i=0;i<f.length;i++) h+='<span class="sg-mono-tag">'+esc(f[i].name)+'</span>';
    list.innerHTML=h+'</div>';
  }
}

async function sgRunAlign() {
  var btn=document.getElementById('sg-run-btn'), status=document.getElementById('sg-status');
  var inp=document.getElementById('sg-ab1-input');
  if(!inp||!inp.files.length){toast('Select at least one AB1 file',true);return;}

  var fd=new FormData();
  for(var i=0;i<inp.files.length;i++) fd.append('ab1',inp.files[i]);
  var nm=(document.getElementById('sg-name')||{}).value||'';
  if(nm)fd.append('name',nm);
  var trimVal=document.getElementById('sg-trim-qual');
  fd.append('trim_qual', trimVal ? trimVal.value : '20');

  if(SG.refMode==='plasmid'){
    var sel=document.getElementById('sg-ref-plasmid');
    if(!sel||!sel.value){toast('Select a reference',true);return;}
    var parts=sel.value.split(':');
    fd.append('ref_source',parts[0]); fd.append('ref_id',parts[1]);
  } else if(SG.refMode==='upload'){
    var rf=document.getElementById('sg-ref-file');
    if(!rf||!rf.files[0]){toast('Select a reference file',true);return;}
    var txt=await rf.files[0].text();
    var ext=rf.files[0].name.split('.').pop().toLowerCase();
    fd.append('ref_source',(ext==='gb'||ext==='gbk'||ext==='genbank')?'genbank':'fasta');
    fd.append('ref_text',txt);
  } else {
    var raw=(document.getElementById('sg-ref-raw')||{}).value;
    if(!raw||!raw.trim()){toast('Paste a reference',true);return;}
    fd.append('ref_source',raw.trim().startsWith('>')?'fasta':'raw');
    fd.append('ref_text',raw.trim());
  }

  btn.disabled=true; btn.textContent='Aligning…';
  status.textContent='Uploading and aligning…';
  try {
    var resp=await fetch('/api/sanger/align',{method:'POST',body:fd});
    if(!resp.ok){var e=await resp.json().catch(function(){return{detail:resp.statusText};});throw new Error(e.detail||'Failed');}
    var res=await resp.json();
    if(res.errors&&res.errors.length&&res.items.length) toast(res.items.length+' aligned, '+res.errors.length+' failed');
    else if(res.errors&&res.errors.length) { toast('All failed: '+res.errors[0].error,true); btn.disabled=false; btn.textContent='Align'; status.textContent=''; return; }
    else toast(res.items.length+' alignment'+(res.items.length>1?'s':'')+' complete');
    SG.batchId=res.batch_id;
    if (window._sgApplyPairs) { try { await window._sgApplyPairs(res.batch_id); } catch (pe) { toast('Aligned, but the pairs could not be saved: ' + (pe.message || pe), true); } }
    sgOpenBatch(res.batch_id);
  } catch(e) { toast(e.message,true); btn.disabled=false; btn.textContent='Align'; status.textContent=''; }
}

/* ── SCREEN VIEW: multi-file × multi-ref ephemeral matrix ────────────
   Purpose: "did the sequencing lab mix up my tubes?" — try each read
   against a set of candidate references and see where the identity
   spikes. Results are NOT persisted. Clicking a matrix cell fires a
   normal /sanger/align for that (file, ref) pair, which becomes a
   real alignment record.                                              */
async function renderScreen(el) {
  try {
    var refData = await api('GET', '/api/sanger/references');
    SG.refs = refData.items || [];
  } catch (e) { SG.refs = []; }
  if (!SG._screenSelectedRefs) SG._screenSelectedRefs = {};   // {"plasmids:5": true, ...}
  if (!SG._screenFilter) SG._screenFilter = '';

  var h = '<div style="max-width:960px;margin:0 auto">';
  h += '<div style="display:flex;align-items:center;gap:12px;margin-bottom:16px">';
  h += '<button class="sg-btn-ghost" onclick="sgNav(\'list\')">← Back</button>';
  h += '<div class="sg-section-hdr">screen against multiple refs</div></div>';
  h += sgModeTabs('screen');

  h += '<div style="color:#8a7f72;font-size:.85rem;margin-bottom:14px">' +
       'Upload the AB1 file(s) you\u2019re not sure about, tick the refs to test them against. ' +
       'Each pair gets scored; nothing is stored unless you click a result to persist it.' +
       '</div>';

  h += '<label class="sg-label">AB1 files</label>';
  h += '<div id="sg-scr-drop" class="sg-drop" onclick="document.getElementById(\'sg-scr-input\').click()">';
  h += '<div id="sg-scr-label">Drop .ab1 file(s) here or click to browse</div>';
  h += '<input type="file" id="sg-scr-input" accept=".ab1,.abi" multiple style="display:none"></div>';
  h += '<div id="sg-scr-file-list" style="margin-top:6px"></div>';

  h += '<label class="sg-label" style="margin-top:16px">References to try</label>';
  h += '<div style="display:flex;gap:8px;margin-bottom:6px">';
  h += '<input type="text" class="sg-input" id="sg-scr-filter" placeholder="Filter by name\u2026" oninput="_sgScreenFilter(this.value)" style="flex:1">';
  h += '<button class="sg-btn-ghost" onclick="_sgScreenSelectAll(true)">Select all</button>';
  h += '<button class="sg-btn-ghost" onclick="_sgScreenSelectAll(false)">Clear</button>';
  h += '</div>';
  h += '<div id="sg-scr-refs" style="border:1px solid #d5cec0;border-radius:4px;background:#faf8f4;max-height:280px;overflow-y:auto;padding:6px 10px">';
  h += _sgScreenRefListHtml();
  h += '</div>';
  h += '<div id="sg-scr-count" style="font-size:.75rem;color:#8a7f72;margin-top:4px">' + _sgScreenCountText() + '</div>';

  h += '<label class="sg-label" style="margin-top:16px">Quality trim</label>';
  h += '<div style="display:flex;align-items:center;gap:12px">';
  h += '<input type="range" id="sg-scr-trim" min="0" max="40" value="20" style="flex:1;accent-color:#5b7a5e" oninput="document.getElementById(\'sg-scr-trim-val\').textContent=this.value===\'0\'?\'Off\':\'Q\'+this.value">';
  h += '<span id="sg-scr-trim-val" style="font-family:\'SF Mono\',Monaco,Consolas,monospace;font-size:.82rem;color:#4a4139;min-width:36px">Q20</span>';
  h += '</div>';

  h += '<button class="sg-btn-pri" style="margin-top:24px;width:100%" onclick="sgRunScreen()" id="sg-scr-btn">Screen</button>';
  h += '<div id="sg-scr-status" style="margin-top:12px;color:#8a7f72;font-size:.85rem"></div>';
  h += '<div id="sg-scr-results" style="margin-top:20px"></div>';
  h += '</div>';
  el.innerHTML = sgStyles() + h;

  setTimeout(function() {
    var inp = document.getElementById('sg-scr-input');
    var drop = document.getElementById('sg-scr-drop');
    if (inp) inp.onchange = function() { _sgScrUpdateFiles(); };
    if (drop) {
      drop.ondragover = function(e) { e.preventDefault(); drop.style.borderColor = '#5b7a5e'; };
      drop.ondragleave = function() { drop.style.borderColor = '#d5cec0'; };
      drop.ondrop = function(e) { e.preventDefault(); inp.files = e.dataTransfer.files; _sgScrUpdateFiles(); };
    }
  }, 50);
}
function _sgScrUpdateFiles() {
  var inp = document.getElementById('sg-scr-input');
  var list = document.getElementById('sg-scr-file-list');
  var label = document.getElementById('sg-scr-label');
  var drop = document.getElementById('sg-scr-drop');
  if (!inp || !list) return;
  var f = inp.files;
  if (!f.length) { list.innerHTML = ''; label.textContent = 'Drop .ab1 file(s) here or click to browse'; drop.style.borderColor = '#d5cec0'; return; }
  drop.style.borderColor = '#5b7a5e';
  if (f.length === 1) { label.textContent = f[0].name; list.innerHTML = ''; return; }
  label.textContent = f.length + ' files selected';
  var names = [];
  for (var i = 0; i < f.length; i++) names.push(esc(f[i].name));
  list.innerHTML = '<div style="font-size:.75rem;color:#8a7f72">' + names.join(', ') + '</div>';
}
// Ref list — one checkbox row per inventory item, filtered by search.
// Keys like "plasmids:5" match the SG.refs.type prefix used in
// renderNew's dropdown. We reuse SG.refs (already fetched) so the same
// items appear in both flows.
function _sgScreenRefListHtml() {
  var filt = (SG._screenFilter || '').toLowerCase();
  var items = SG.refs.filter(function(r) {
    if (!filt) return true;
    return (r.name || '').toLowerCase().indexOf(filt) >= 0 ||
           (r.meta || '').toLowerCase().indexOf(filt) >= 0;
  });
  if (!items.length) return '<div style="color:#8a7f72;padding:6px 0">No references match.</div>';
  var h = '';
  items.forEach(function(r) {
    var key = r.type + ':' + r.id;
    var checked = SG._screenSelectedRefs[key] ? 'checked' : '';
    var meta = r.meta ? ' <span style="color:#8a7f72;font-size:.75rem">\u00b7 ' + esc(r.meta) + '</span>' : '';
    h += '<label style="display:flex;align-items:center;gap:8px;padding:3px 0;cursor:pointer;font-size:.82rem">';
    h += '<input type="checkbox" ' + checked + ' onchange="_sgScreenToggleRef(\'' + key + '\', this.checked)">';
    h += '<span style="color:#8a7f72;font-family:\'SF Mono\',Monaco,Consolas,monospace;font-size:.7rem;min-width:60px">' + esc(r.label) + '</span>';
    h += '<span>' + esc(r.name) + meta + '</span>';
    h += '</label>';
  });
  return h;
}
function _sgScreenCountText() {
  var n = Object.keys(SG._screenSelectedRefs).filter(function(k) { return SG._screenSelectedRefs[k]; }).length;
  return n ? (n + ' reference' + (n === 1 ? '' : 's') + ' selected') : 'No references selected';
}
window._sgScreenFilter = function(v) {
  SG._screenFilter = v;
  var list = document.getElementById('sg-scr-refs');
  if (list) list.innerHTML = _sgScreenRefListHtml();
};
window._sgScreenToggleRef = function(key, on) {
  SG._screenSelectedRefs[key] = !!on;
  var c = document.getElementById('sg-scr-count');
  if (c) c.textContent = _sgScreenCountText();
};
window._sgScreenSelectAll = function(on) {
  var filt = (SG._screenFilter || '').toLowerCase();
  SG.refs.forEach(function(r) {
    if (!filt || (r.name || '').toLowerCase().indexOf(filt) >= 0 ||
                 (r.meta || '').toLowerCase().indexOf(filt) >= 0) {
      SG._screenSelectedRefs[r.type + ':' + r.id] = !!on;
    }
  });
  var list = document.getElementById('sg-scr-refs');
  if (list) list.innerHTML = _sgScreenRefListHtml();
  var c = document.getElementById('sg-scr-count');
  if (c) c.textContent = _sgScreenCountText();
};
async function sgRunScreen() {
  var btn = document.getElementById('sg-scr-btn');
  var status = document.getElementById('sg-scr-status');
  var inp = document.getElementById('sg-scr-input');
  if (!inp || !inp.files.length) { toast('Upload at least one AB1 file', true); return; }
  var refKeys = Object.keys(SG._screenSelectedRefs).filter(function(k) { return SG._screenSelectedRefs[k]; });
  if (!refKeys.length) { toast('Select at least one reference', true); return; }

  var refs = refKeys.map(function(k) {
    var p = k.split(':');
    return { source: p[0], id: p[1] };
  });
  var fd = new FormData();
  for (var i = 0; i < inp.files.length; i++) fd.append('ab1', inp.files[i]);
  fd.append('refs', JSON.stringify(refs));
  var trimVal = document.getElementById('sg-scr-trim');
  fd.append('trim_qual', trimVal ? trimVal.value : '20');

  btn.disabled = true; btn.textContent = 'Screening\u2026';
  status.textContent = 'Aligning ' + inp.files.length + ' file(s) \u00d7 ' + refs.length + ' ref(s) \u2014 this may take a moment\u2026';
  try {
    var resp = await fetch('/api/sanger/screen', { method: 'POST', body: fd });
    if (!resp.ok) { var e = await resp.json().catch(function(){return{detail:resp.statusText};}); throw new Error(e.detail || 'Failed'); }
    var data = await resp.json();
    SG._lastScreenFiles = inp.files;   // stash so click-to-persist can re-send
    sgRenderScreenResults(data);
    status.textContent = 'Done \u00b7 click a cell to keep that pair as a full alignment';
  } catch (err) {
    toast(err.message, true);
    status.textContent = '';
  }
  btn.disabled = false; btn.textContent = 'Screen';
}
function sgRenderScreenResults(data) {
  var out = document.getElementById('sg-scr-results');
  if (!out) return;
  if (!data.files || !data.files.length) { out.innerHTML = '<div style="color:#c25a4a">No results.</div>'; return; }
  var refs = data.refs || [];
  var h = '<div class="sg-table-wrap"><table class="sg-table sg-screen-table"><thead><tr>';
  h += '<th>File</th>';
  refs.forEach(function(r) {
    h += '<th title="' + esc(r.name) + ' (' + r.length + ' bp)" style="min-width:120px;max-width:200px">' + esc(r.name) + '</th>';
  });
  h += '</tr></thead><tbody>';
  data.files.forEach(function(f, fileIdx) {
    h += '<tr>';
    var label = esc(f.file) + '<div style="font-size:.7rem;color:#8a7f72">' + (f.query_length || 0) + ' bp</div>';
    if (f.error) label += '<div style="color:#c25a4a;font-size:.7rem">' + esc(f.error) + '</div>';
    h += '<td style="font-family:\'SF Mono\',Monaco,Consolas,monospace;font-size:.82rem">' + label + '</td>';
    if (f.error) {
      refs.forEach(function() { h += '<td style="color:#c0b8b0">\u2014</td>'; });
    } else {
      (f.results || []).forEach(function(res, refIdx) {
        var pct = res.identity_pct || 0;
        var bg = pct >= 95 ? '#d5e7d5' : pct >= 70 ? '#f2e6c8' : '#f0dcd8';
        var textColor = pct >= 95 ? '#3a5a3d' : pct >= 70 ? '#8a5b0d' : '#8a3a30';
        var star = res.is_best ? ' \u2b50' : '';
        var cov = res.coverage_bp + '/' + res.ref_length + 'bp';
        h += '<td style="background:' + bg + ';color:' + textColor + ';cursor:pointer;font-size:.85rem" ' +
             'title="Click to run a full alignment for this pair (persists it)" ' +
             'onclick="_sgScreenPersistCell(' + fileIdx + ',' + refIdx + ')">' +
             '<div style="font-weight:600">' + pct.toFixed(1) + '%' + star + '</div>' +
             '<div style="font-size:.7rem;opacity:.75">' + cov + (res.is_reverse ? ' \u00b7 RC' : '') + '</div>' +
             '</td>';
      });
    }
    h += '</tr>';
  });
  h += '</tbody></table></div>';
  h += '<div style="margin-top:10px;font-size:.75rem;color:#8a7f72">' +
       '<span style="display:inline-block;width:12px;height:12px;background:#d5e7d5;vertical-align:middle;margin-right:4px"></span> \u226595% ' +
       '<span style="display:inline-block;width:12px;height:12px;background:#f2e6c8;vertical-align:middle;margin:0 4px 0 12px"></span> 70\u201395% ' +
       '<span style="display:inline-block;width:12px;height:12px;background:#f0dcd8;vertical-align:middle;margin:0 4px 0 12px"></span> <70% \u00b7 ' +
       '\u2b50 = best score per row' +
       '</div>';
  SG._lastScreenData = data;   // stash for the click-to-persist handler
  out.innerHTML = h;
}
// Click a matrix cell → send just THAT (file, ref) pair to /sanger/align
// and navigate into the resulting batch. Uses stashed FileList + ref info
// from the last screen run.
window._sgScreenPersistCell = async function(fileIdx, refIdx) {
  var files = SG._lastScreenFiles;
  var data = SG._lastScreenData;
  if (!files || !data) { toast('Screen data lost \u2014 re-run screen', true); return; }
  var fileRow = data.files[fileIdx];
  var refInfo = data.refs[refIdx];
  if (!fileRow || !refInfo) return;
  // Find the file blob matching fileRow.file (by name).
  var fileBlob = null;
  for (var i = 0; i < files.length; i++) {
    if (files[i].name === fileRow.file) { fileBlob = files[i]; break; }
  }
  if (!fileBlob) { toast('File no longer available \u2014 re-upload', true); return; }
  var trimVal = document.getElementById('sg-scr-trim');
  var fd = new FormData();
  fd.append('ab1', fileBlob);
  fd.append('ref_source', refInfo.source);
  fd.append('ref_id', String(refInfo.id));
  fd.append('trim_qual', trimVal ? trimVal.value : '20');
  fd.append('name', fileRow.file.replace(/\.ab1$|\.abi$/i, '') + ' vs ' + refInfo.name);
  toast('Running full alignment\u2026');
  try {
    var resp = await fetch('/api/sanger/align', { method: 'POST', body: fd });
    if (!resp.ok) throw new Error((await resp.json().catch(function(){return{};})).detail || 'Failed');
    var res = await resp.json();
    SG.batchId = res.batch_id;
    sgOpenBatch(res.batch_id);
  } catch (err) {
    toast(err.message, true);
  }
};

/* ── COMPARE VIEW: two stored/pasted sequences, ephemeral ─────────── */
async function renderCompare(el) {
  try {
    var refData = await api('GET', '/api/sanger/references');
    SG.refs = refData.items || [];
  } catch (e) { SG.refs = []; }
  if (!SG._cmpQuerySide) SG._cmpQuerySide = { mode: 'inventory' };  // 'inventory' | 'paste'
  if (!SG._cmpRefSide)   SG._cmpRefSide   = { mode: 'inventory' };

  var h = '<div style="max-width:960px;margin:0 auto">';
  h += '<div style="display:flex;align-items:center;gap:12px;margin-bottom:16px">';
  h += '<button class="sg-btn-ghost" onclick="sgNav(\'list\')">← Back</button>';
  h += '<div class="sg-section-hdr">compare two sequences</div></div>';
  h += sgModeTabs('compare');

  h += '<div style="color:#8a7f72;font-size:.85rem;margin-bottom:14px">' +
       'Align any two sequences (from your inventory or pasted). No AB1 needed. ' +
       'Result is shown once and not stored.' +
       '</div>';

  h += '<div style="display:grid;grid-template-columns:1fr 1fr;gap:20px">';
  h += _sgCmpSideHtml('Query',     'q', SG._cmpQuerySide);
  h += _sgCmpSideHtml('Reference', 'r', SG._cmpRefSide);
  h += '</div>';

  h += '<button class="sg-btn-pri" style="margin-top:24px;width:100%" onclick="sgRunCompare()" id="sg-cmp-btn">Compare</button>';
  h += '<div id="sg-cmp-status" style="margin-top:12px;color:#8a7f72;font-size:.85rem"></div>';
  h += '<div id="sg-cmp-results" style="margin-top:20px"></div>';
  h += '</div>';
  el.innerHTML = sgStyles() + h;
}
function _sgCmpSideHtml(title, sidePrefix, sideState) {
  var h = '<div style="border:1px solid #d5cec0;border-radius:6px;padding:14px;background:#faf8f4">';
  h += '<div class="sg-label" style="margin-top:0">' + esc(title) + '</div>';
  h += '<div class="sg-tabs" style="margin-bottom:10px">';
  h += '<button class="sg-tab' + (sideState.mode === 'inventory' ? ' active' : '') +
       '" onclick="_sgCmpSetMode(\'' + sidePrefix + '\',\'inventory\')">From inventory</button>';
  h += '<button class="sg-tab' + (sideState.mode === 'paste' ? ' active' : '') +
       '" onclick="_sgCmpSetMode(\'' + sidePrefix + '\',\'paste\')">Paste sequence</button>';
  h += '</div>';
  if (sideState.mode === 'inventory') {
    h += '<select id="sg-cmp-' + sidePrefix + '-sel" class="sg-input"><option value="">Select\u2026</option>';
    var groups = {};
    SG.refs.forEach(function(r) { if (!groups[r.label]) groups[r.label] = []; groups[r.label].push(r); });
    Object.keys(groups).forEach(function(label) {
      h += '<optgroup label="' + esc(label) + 's">';
      groups[label].forEach(function(r) {
        var meta = r.meta ? ' \u00b7 ' + r.meta : '';
        h += '<option value="' + r.type + ':' + r.id + '">' + esc(r.name) + esc(meta) + '</option>';
      });
      h += '</optgroup>';
    });
    h += '</select>';
    if (!SG.refs.length) h += '<div style="color:#8a7f72;font-size:.85rem;margin-top:4px">No items with .gb files found.</div>';
  } else {
    h += '<textarea id="sg-cmp-' + sidePrefix + '-txt" class="sg-input" rows="6" placeholder="Paste raw DNA / FASTA / GenBank" style="font-family:\'SF Mono\',Monaco,Consolas,monospace;font-size:.78rem"></textarea>';
  }
  h += '</div>';
  return h;
}
window._sgCmpSetMode = function(side, mode) {
  var state = (side === 'q') ? SG._cmpQuerySide : SG._cmpRefSide;
  state.mode = mode;
  renderCompare(document.getElementById('content'));
};
async function sgRunCompare() {
  var btn = document.getElementById('sg-cmp-btn');
  var status = document.getElementById('sg-cmp-status');
  var body = { query_source: '', ref_source: '' };
  // Query side
  if (SG._cmpQuerySide.mode === 'inventory') {
    var qs = document.getElementById('sg-cmp-q-sel');
    if (!qs || !qs.value) { toast('Select a query', true); return; }
    var qp = qs.value.split(':');
    body.query_source = qp[0]; body.query_id = qp[1];
  } else {
    var qt = (document.getElementById('sg-cmp-q-txt') || {}).value || '';
    if (!qt.trim()) { toast('Paste a query sequence', true); return; }
    body.query_source = qt.trim().startsWith('LOCUS') ? 'genbank' :
                        qt.trim().startsWith('>') ? 'fasta' : 'raw';
    body.query_text = qt.trim();
  }
  // Ref side
  if (SG._cmpRefSide.mode === 'inventory') {
    var rs = document.getElementById('sg-cmp-r-sel');
    if (!rs || !rs.value) { toast('Select a reference', true); return; }
    var rp = rs.value.split(':');
    body.ref_source = rp[0]; body.ref_id = rp[1];
  } else {
    var rt = (document.getElementById('sg-cmp-r-txt') || {}).value || '';
    if (!rt.trim()) { toast('Paste a reference sequence', true); return; }
    body.ref_source = rt.trim().startsWith('LOCUS') ? 'genbank' :
                      rt.trim().startsWith('>') ? 'fasta' : 'raw';
    body.ref_text = rt.trim();
  }

  btn.disabled = true; btn.textContent = 'Comparing\u2026';
  status.textContent = 'Aligning\u2026';
  try {
    var resp = await api('POST', '/api/sanger/compare', body);
    sgRenderCompareResults(resp);
    status.textContent = '';
  } catch (e) {
    toast((e && e.message) || 'Compare failed', true);
    status.textContent = '';
  }
  btn.disabled = false; btn.textContent = 'Compare';
}
function sgRenderCompareResults(data) {
  var out = document.getElementById('sg-cmp-results');
  if (!out) return;
  var h = '<div style="background:#faf8f4;border:1px solid #d5cec0;border-radius:6px;padding:16px">';
  h += '<div style="display:flex;justify-content:space-between;align-items:baseline;margin-bottom:10px">';
  h += '<div><strong>' + esc(data.query_name) + '</strong> <span style="color:#8a7f72;font-size:.82rem">(' + data.query_length + ' bp)</span> ' +
       '<span style="color:#8a7f72">vs</span> <strong>' + esc(data.ref_name) + '</strong> ' +
       '<span style="color:#8a7f72;font-size:.82rem">(' + data.ref_length + ' bp' + (data.ref_is_circular ? ', circular' : '') + ')</span></div>';
  h += '<div>' + (data.is_reverse ? '<span style="color:#c9a84c;font-weight:600">reverse-complement match</span>' : '') + '</div>';
  h += '</div>';

  data.pieces.forEach(function(p, i) {
    var partLabel = data.pieces.length > 1 ? ' (part ' + (i + 1) + '/' + data.pieces.length + ')' : '';
    h += '<div style="margin-top:' + (i === 0 ? '0' : '18px') + ';padding-top:' + (i === 0 ? '0' : '12px') + ';' +
         (i > 0 ? 'border-top:1px dashed #d5cec0;' : '') + '">';
    h += '<div style="display:flex;gap:16px;font-size:.82rem;color:#4a4139;margin-bottom:8px">';
    h += 'identity: ' + identityBadge(p.identity_pct) + ' \u00b7 ';
    h += 'ref ' + p.ref_start + '\u2013' + p.ref_end + ' \u00b7 query ' + p.query_start + '\u2013' + p.query_end + ' \u00b7 ';
    h += p.num_mismatches + ' mm, ' + p.num_gaps + ' gaps' + partLabel;
    h += '</div>';
    h += _sgCompareAlignmentBlock(p);
    h += '</div>';
  });

  h += '</div>';
  out.innerHTML = h;
}
// BLAST-style alignment block: 60 cols per row, ref/match/query stacked.
function _sgCompareAlignmentBlock(piece) {
  var ref = piece.aligned_ref || '';
  var qry = piece.aligned_query || '';
  var W = 60;
  var out = '<pre style="font-family:\'SF Mono\',Monaco,Consolas,monospace;font-size:.78rem;background:#fff;border:1px solid #ece7dd;padding:10px;overflow-x:auto;line-height:1.3;margin:0">';
  var refPos = piece.ref_start || 0;
  var qryPos = piece.query_start || 0;
  for (var i = 0; i < ref.length; i += W) {
    var refChunk = ref.substr(i, W);
    var qryChunk = qry.substr(i, W);
    var matchLine = '';
    for (var j = 0; j < refChunk.length; j++) {
      matchLine += (refChunk[j].toUpperCase() === qryChunk[j].toUpperCase() && refChunk[j] !== '-') ? '|' : ' ';
    }
    var refNoGap = refChunk.replace(/-/g, '').length;
    var qryNoGap = qryChunk.replace(/-/g, '').length;
    out += 'ref   ' + String(refPos + 1).padStart(6) + '  ' + esc(refChunk) + '  ' + (refPos + refNoGap) + '\n';
    out += '                ' + esc(matchLine) + '\n';
    out += 'query ' + String(qryPos + 1).padStart(6) + '  ' + esc(qryChunk) + '  ' + (qryPos + qryNoGap) + '\n\n';
    refPos += refNoGap;
    qryPos += qryNoGap;
  }
  out += '</pre>';
  return out;
}


/* ── open batch / load data ──────────────────────────────── */
async function sgOpenBatch(bid) {
  try {
    var data = await api('GET','/api/sanger/batch/'+bid);
    SG.batchItems = data.items||[];
    SG.batchId = bid;
    SG.refSeq = data.ref_sequence||'';
    SG.refAnnos = data.ref_annotations||[];
    SG.refName = data.ref_name||'';
    SG.traces = {};
    SG.view = 'viewer';
    // Load all traces in parallel
    var promises = SG.batchItems.map(function(a) {
      return api('GET','/api/sanger/alignments/'+a.id+'/trace').then(function(t) { SG.traces[a.id]=t; }).catch(function(){});
    });
    await Promise.all(promises);
    sgNav('viewer');
  } catch(e) { toast('Failed to load batch',true); }
}

async function sgOpenSingle(id, bid) {
  if (bid) return sgOpenBatch(bid);
  // Single without batch - wrap it
  try {
    var a = await api('GET','/api/sanger/alignments/'+id);
    SG.batchItems = [a];
    SG.batchId = a.batch_id;
    SG.refSeq = '';
    SG.refAnnos = [];
    SG.refName = a.ref_name;
    SG.traces = {};
    // Try loading batch data
    if (a.batch_id) {
      try {
        var bd = await api('GET','/api/sanger/batch/'+a.batch_id);
        SG.refSeq = bd.ref_sequence||'';
        SG.refAnnos = bd.ref_annotations||[];
        SG.batchItems = bd.items||[a];
      } catch(e) {}
    }
    var promises = SG.batchItems.map(function(al) {
      return api('GET','/api/sanger/alignments/'+al.id+'/trace').then(function(t){SG.traces[al.id]=t;}).catch(function(){});
    });
    await Promise.all(promises);
    SG.view = 'viewer';
    sgNav('viewer');
  } catch(e) { toast('Failed to load',true); }
}

/* ── VIEWER — Benchling-style stacked alignment ──────────── */
async function renderViewer(el) {
  var items = SG.batchItems;
  if (!items.length) return sgNav('list');

  // Show full reference, compute alignment region for auto-scroll
  var alnStart = Infinity, alnEnd = 0;
  items.forEach(function(a) {
    if (a.ref_start < alnStart) alnStart = a.ref_start;
    if (a.ref_end > alnEnd) alnEnd = a.ref_end;
  });
  var spanStart = 0;
  var spanEnd = SG.refSeq.length || alnEnd || 100;
  if (alnStart >= alnEnd) { alnStart = 0; alnEnd = spanEnd; }

  var colW = Math.round(SG.COL_W * SG.zoom);
  var numCols = spanEnd - spanStart;
  var totalW = numCols * colW;
  var TRACE_H = 120;
  var BASE_H = 18;

  var h = '';
  // Header
  h += '<div style="display:flex;align-items:center;gap:12px;margin-bottom:16px;flex-wrap:wrap">';
  h += '<button class="sg-btn-ghost" onclick="SG.traces={};sgNav(\'list\')">← Back</button>';
  h += '<div style="font-weight:600;font-size:1.05rem;color:#4a4139">'+esc(SG.refName)+'</div>';
  h += '<div style="flex:1"></div>';
  h += '<div style="display:flex;align-items:center;gap:6px">';
  h += '<button class="sg-btn-ghost sg-btn-sm" onclick="sgZoom(-1)">−</button>';
  h += '<span id="sg-zoom-lbl" style="font-size:.78rem;color:#8a7f72;min-width:36px;text-align:center">'+SG.zoom.toFixed(1)+'x</span>';
  h += '<button class="sg-btn-ghost sg-btn-sm" onclick="sgZoom(1)">+</button>';
  h += '<button class="sg-btn-ghost sg-btn-sm" onclick="sgZoom(0)">Reset</button>';
  h += '</div>';
  h += '<div style="display:flex;gap:8px;font-size:.75rem;font-family:\'SF Mono\',Monaco,Consolas,monospace">';
  h += '<span style="color:'+TRACE_COLORS.A+';font-weight:700">A</span>';
  h += '<span style="color:'+TRACE_COLORS.C+';font-weight:700">C</span>';
  h += '<span style="color:'+TRACE_COLORS.G+';font-weight:700">G</span>';
  h += '<span style="color:'+TRACE_COLORS.T+';font-weight:700">T</span>';
  h += '</div></div>';

  // Compute annotation rows before building the layout
  var annoRows = [];
  var visAnnos = [];
  if (SG.refAnnos.length) {
    SG.refAnnos.forEach(function(an) {
      var aStart = Math.max(an.start, spanStart);
      var aEnd = Math.min(an.end, spanEnd);
      if (aStart >= aEnd) return;
      visAnnos.push({ start: aStart, end: aEnd, label: an.label, type: an.type, color: an.color || null, strand: an.strand || 0 });
    });
    visAnnos.sort(function(a, b) { return a.start - b.start || (b.end - b.start) - (a.end - a.start); });
    visAnnos.forEach(function(an) {
      var placed = false;
      for (var r = 0; r < annoRows.length; r++) {
        var last = annoRows[r][annoRows[r].length - 1];
        if (an.start >= last.end + 1) { annoRows[r].push(an); placed = true; break; }
      }
      if (!placed) annoRows.push([an]);
    });
  }
  var ANNO_ROW_H = 20;
  var annoTrackH = Math.max(annoRows.length, visAnnos.length ? 1 : 0) * ANNO_ROW_H;

  // Main layout: fixed labels + scrollable content
  h += '<div style="display:flex;border:1px solid #d5cec0;border-radius:8px;overflow:hidden;background:#fff;max-width:100%">';

  // Left labels panel
  h += '<div class="sg-labels" style="width:130px;min-width:130px;border-right:1px solid #d5cec0;background:#faf8f4">';
  h += '<div class="sg-label-row" style="height:22px;font-size:.7rem;color:#8a7f72;line-height:22px">Position</div>';
  if (visAnnos.length) {
    h += '<div class="sg-label-row" style="height:'+annoTrackH+'px;font-size:.7rem;color:#8a7f72;line-height:'+annoTrackH+'px">Features</div>';
  }
  h += '<div class="sg-label-row" style="height:'+BASE_H+'px;font-size:.7rem;color:#8a7f72;line-height:'+BASE_H+'px;border-bottom:2px solid #d5cec0">Reference</div>';
  items.forEach(function(a) {
    var trackH = TRACE_H + BASE_H;
    h += '<div class="sg-label-row" style="height:'+trackH+'px;border-bottom:1px solid #ece7dd;padding:6px 10px">';
    h += '<div style="font-weight:600;font-size:.82rem;color:#4a4139;white-space:nowrap;overflow:hidden;text-overflow:ellipsis" title="'+esc(a.name)+'">'+esc(a.name)+'</div>';
    h += '<div style="margin-top:3px">'+identityBadge(a.identity_pct)+'</div>';
    h += '<div style="font-size:.7rem;color:#8a7f72;margin-top:2px">'+a.num_mismatches+'mm '+a.num_gaps+'gap</div>';
    h += '</div>';
  });
  h += '</div>';

  // Scrollable content
  h += '<div id="sg-scroll" style="flex:1;min-width:0;overflow-x:auto;overflow-y:hidden;overscroll-behavior-x:contain">';
  h += '<div style="width:'+totalW+'px;min-width:'+totalW+'px">';

  // Ruler track (canvas-based)
  h += '<div style="height:22px;position:relative;background:#f5f1ea">';
  h += '<canvas id="sg-ruler" height="22" style="display:block;position:sticky;left:0;height:22px"></canvas>';
  h += '</div>';

  // Annotation track
  if (visAnnos.length) {
    h += '<div style="height:'+annoTrackH+'px;position:relative;background:#faf8f4">';
    annoRows.forEach(function(row, rowIdx) {
      row.forEach(function(an) {
        var x = (an.start - spanStart) * colW;
        var w = (an.end - an.start) * colW;
        var y = rowIdx * ANNO_ROW_H + 1;
        // Use .gb file color if available, otherwise fall back to type color
        var col = an.color || ANNO_COLORS[an.type] || ANNO_COLORS.misc_feature;
        var arrow = an.strand === -1 ? '◂ ' : an.strand === 1 ? ' ▸' : '';
        var labelText = an.strand === -1 ? '◂ '+an.label : an.strand === 1 ? an.label+' ▸' : an.label;
        h += '<div title="'+esc(an.label)+' ('+an.type+', '+(an.end-an.start)+'bp)" style="position:absolute;left:'+x+'px;top:'+y+'px;width:'+w+'px;height:'+(ANNO_ROW_H - 2)+'px;background:'+col+';border-radius:3px;overflow:hidden;display:flex;align-items:center;padding:0 4px;opacity:0.85">';
        if (w > 25) h += '<span style="font-size:.6rem;color:#fff;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;text-shadow:0 0 2px rgba(0,0,0,.3)">'+esc(labelText)+'</span>';
        h += '</div>';
      });
    });
    h += '</div>';
  }

  // Reference sequence track (canvas-based)
  h += '<div style="height:'+BASE_H+'px;border-bottom:2px solid #d5cec0;background:#f5f1ea;position:relative">';
  h += '<canvas id="sg-ref-bases" height="'+BASE_H+'" style="display:block;position:sticky;left:0;height:'+BASE_H+'px"></canvas>';
  h += '</div>';

  // Per-file tracks (canvas trace + canvas bases)
  items.forEach(function(a, idx) {
    h += '<div style="border-bottom:1px solid #ece7dd">';
    h += '<div style="height:'+TRACE_H+'px;position:relative">';
    h += '<canvas id="sg-trace-'+a.id+'" height="'+TRACE_H+'" style="display:block;position:sticky;left:0;height:'+TRACE_H+'px"></canvas>';
    h += '</div>';
    h += '<div style="height:'+BASE_H+'px;position:relative;background:#fff">';
    h += '<canvas id="sg-bases-'+a.id+'" height="'+BASE_H+'" style="display:block;position:sticky;left:0;height:'+BASE_H+'px"></canvas>';
    h += '</div>';
    h += '</div>';
  });

  h += '</div></div>'; // end scrollable
  h += '</div>'; // end flex container

  el.innerHTML = sgStyles() + h;

  // Store render params for scroll-based redraw
  SG._renderParams = { items: items, spanStart: spanStart, spanEnd: spanEnd, colW: colW, TRACE_H: TRACE_H };

  // Draw traces after DOM paint + scroll positioning
  setTimeout(function() {
    var scroller = document.getElementById('sg-scroll');
    if (scroller) {
      if (SG._scrollCol !== undefined) {
        // Restore scroll position from zoom
        scroller.scrollLeft = SG._scrollCol * colW - scroller.clientWidth / 2;
        SG._scrollCol = undefined;
      } else {
        // First load — scroll to alignment start
        scroller.scrollLeft = Math.max(0, (alnStart - spanStart) * colW - 40);
      }
      scroller.addEventListener('scroll', function() {
        window.requestAnimationFrame(sgDrawAllTraces);
      });
    }
    sgDrawAllTraces();
  }, 60);
}

function sgDrawAllTraces() {
  var rp = SG._renderParams;
  if (!rp) return;
  var scroller = document.getElementById('sg-scroll');
  if (!scroller) return;
  var viewW = scroller.clientWidth;
  var scrollLeft = scroller.scrollLeft;
  var colW = rp.colW;
  var spanStart = rp.spanStart;
  var spanEnd = rp.spanEnd;
  var BASE_H = 18;

  // Draw ruler
  drawRulerCanvas(viewW, scrollLeft, colW, spanStart, spanEnd);

  // Draw ref bases
  drawBaseCanvas('sg-ref-bases', viewW, BASE_H, scrollLeft, colW, spanStart, spanEnd, function(p) {
    var base = SG.refSeq[p] || '';
    return { char: base, fg: '#4a4139', bg: null };
  });

  // Draw traces + alignment bases
  rp.items.forEach(function(a) {
    drawAlignedTrace(a, spanStart, spanEnd, colW, rp.TRACE_H, viewW, scrollLeft);
    var refMap = buildRefToQuery(a.aligned_ref, a.aligned_query, a.ref_start);
    drawBaseCanvas('sg-bases-'+a.id, viewW, BASE_H, scrollLeft, colW, spanStart, spanEnd, function(p) {
      var entry = refMap[p];
      var refBase = (SG.refSeq[p] || '').toUpperCase();
      if (!entry || entry.qi < 0) {
        if (entry && entry.qi === -1) return { char: '-', fg: '#a08930', bg: '#f5ecc8' };
        return { char: '·', fg: '#e0dbd3', bg: null };
      }
      var qBase = entry.base;
      var match = qBase.toUpperCase() === refBase;
      if (match) return { char: qBase, fg: '#8a7f72', bg: null };
      return { char: qBase, fg: '#c25a4a', bg: '#f5d0ca' };
    });
  });
}

/* ── Draw a base row canvas (viewport-based) ─────────────── */
function drawBaseCanvas(canvasId, viewW, h, scrollLeft, colW, spanStart, spanEnd, getBase) {
  var canvas = document.getElementById(canvasId);
  if (!canvas) return;
  var dpr = window.devicePixelRatio || 1;
  canvas.width = Math.ceil(viewW * dpr);
  canvas.height = Math.ceil(h * dpr);
  canvas.style.width = viewW + 'px';
  canvas.style.height = h + 'px';
  var ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, viewW, h);

  var fontSize = Math.min(12, Math.max(7, colW - 2));
  ctx.font = fontSize + 'px "SF Mono",Monaco,Consolas,monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  var colStart = Math.max(0, Math.floor(scrollLeft / colW) - 1);
  var colEnd = Math.min(spanEnd - spanStart, Math.ceil((scrollLeft + viewW) / colW) + 1);

  for (var c = colStart; c < colEnd; c++) {
    var p = spanStart + c;
    var info = getBase(p);
    if (!info || !info.char) continue;
    var x = c * colW - scrollLeft;
    if (info.bg) {
      ctx.fillStyle = info.bg;
      ctx.fillRect(x, 0, colW, h);
    }
    ctx.fillStyle = info.fg || '#4a4139';
    ctx.fillText(info.char, x + colW / 2, h / 2);
  }
}

/* ── Draw ruler canvas (viewport-based) ──────────────────── */
function drawRulerCanvas(viewW, scrollLeft, colW, spanStart, spanEnd) {
  var canvas = document.getElementById('sg-ruler');
  if (!canvas) return;
  var dpr = window.devicePixelRatio || 1;
  var h = 22;
  canvas.width = Math.ceil(viewW * dpr);
  canvas.height = Math.ceil(h * dpr);
  canvas.style.width = viewW + 'px';
  canvas.style.height = h + 'px';
  var ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, viewW, h);

  ctx.font = '9px "SF Mono",Monaco,Consolas,monospace';
  ctx.fillStyle = '#8a7f72';
  ctx.textAlign = 'left';

  var colStart = Math.max(0, Math.floor(scrollLeft / colW) - 1);
  var colEnd = Math.min(spanEnd - spanStart, Math.ceil((scrollLeft + viewW) / colW) + 1);

  // Tick interval based on zoom
  var interval = 10;
  if (colW < 5) interval = 100;
  else if (colW < 8) interval = 50;
  else if (colW < 12) interval = 20;

  for (var c = colStart; c < colEnd; c++) {
    var pos = spanStart + c + 1; // 1-based
    if (pos % interval === 0 || c === 0) {
      var x = c * colW - scrollLeft;
      ctx.fillText(String(pos), x + 2, 14);
      // Small tick mark
      ctx.fillRect(x, 18, 1, 4);
    }
  }
}

/* ── Build ref→query mapping ─────────────────────────────── */
function buildRefToQuery(alignedRef, alignedQuery, refStart) {
  var map = {};
  var refPos = refStart;
  var queryIdx = 0;
  for (var i = 0; i < alignedRef.length; i++) {
    var r = alignedRef[i];
    var q = alignedQuery[i];
    if (r !== '-') {
      if (q !== '-') {
        map[refPos] = { qi: queryIdx, base: q };
      } else {
        map[refPos] = { qi: -1, base: '-' };
      }
      refPos++;
    }
    if (q !== '-') queryIdx++;
  }
  return map;
}

/* ── Draw aligned trace on canvas (viewport-based) ───────── */
function drawAlignedTrace(alignment, spanStart, spanEnd, colW, trackH, viewW, scrollLeft) {
  var canvas = document.getElementById('sg-trace-'+alignment.id);
  if (!canvas) return;
  var td = SG.traces[alignment.id];
  if (!td || !td.traces || !td.peaks || !td.peaks.length) return;

  // Size canvas to viewport
  var dpr = window.devicePixelRatio || 1;
  canvas.width = Math.ceil(viewW * dpr);
  canvas.height = Math.ceil(trackH * dpr);
  canvas.style.width = viewW + 'px';
  canvas.style.height = trackH + 'px';

  var ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, viewW, trackH);

  var peaks = td.peaks;
  var bases = td.bases || '';
  var trimStart = td.trim_start || 0;
  var refMap = buildRefToQuery(alignment.aligned_ref, alignment.aligned_query, alignment.ref_start);

  // Visible column range (with buffer of a few columns for smooth edges)
  var colStart = Math.max(0, Math.floor(scrollLeft / colW) - 2);
  var colEnd = Math.min(spanEnd - spanStart, Math.ceil((scrollLeft + viewW) / colW) + 2);

  // Build column→queryIdx for full span
  var colToQi = [];
  for (var p = spanStart; p < spanEnd; p++) {
    var entry = refMap[p];
    colToQi.push(entry ? entry.qi : -2);
  }

  // Find max amplitude
  var maxAmp = 0;
  ['G','A','T','C'].forEach(function(ch) {
    var d = td.traces[ch];
    for (var i = 0; i < d.length; i++) { if (d[i] > maxAmp) maxAmp = d[i]; }
  });
  if (!maxAmp) return;
  var scaleY = (trackH - 24) / maxAmp;

  // Collect ALL mapped columns (need neighbors for interpolation)
  var allMapped = [];
  for (var c = 0; c < colToQi.length; c++) {
    var qi = colToQi[c];
    var peakIdx = qi + trimStart;
    if (qi >= 0 && peakIdx >= 0 && peakIdx < peaks.length) {
      allMapped.push({ col: c, qi: qi, peakIdx: peakIdx, peak: peaks[peakIdx] });
    }
  }
  if (allMapped.length < 2) return;

  // Filter to visible range + neighbors for drawing
  var visMapped = [];
  for (var i = 0; i < allMapped.length; i++) {
    var m = allMapped[i];
    if (m.col >= colStart - 1 && m.col <= colEnd + 1) visMapped.push(m);
  }
  // Also need the neighbor just before visible range for line continuity
  if (visMapped.length && visMapped[0].col > 0) {
    for (var i = allMapped.length - 1; i >= 0; i--) {
      if (allMapped[i].col < visMapped[0].col) { visMapped.unshift(allMapped[i]); break; }
    }
  }

  // Draw each channel
  ['G','A','T','C'].forEach(function(ch) {
    var trace = td.traces[ch];
    ctx.beginPath();
    ctx.strokeStyle = TRACE_COLORS[ch];
    ctx.lineWidth = 1.2;
    ctx.globalAlpha = 0.8;
    var started = false;

    for (var m = 0; m < visMapped.length - 1; m++) {
      var m1 = visMapped[m], m2 = visMapped[m + 1];
      var x1 = (m1.col + 0.5) * colW - scrollLeft;
      var x2 = (m2.col + 0.5) * colW - scrollLeft;
      var p1 = m1.peak, p2 = m2.peak;
      var nSamp = p2 - p1;
      var nPx = Math.max(1, Math.round(x2 - x1));

      for (var px = 0; px <= nPx; px++) {
        var sf = p1 + (px / nPx) * nSamp;
        var si = Math.floor(sf);
        var frac = sf - si;
        var val = (trace[si] || 0) * (1 - frac) + (trace[si + 1] || 0) * frac;
        var x = x1 + px;
        var y = trackH - 20 - val * scaleY;
        y = Math.max(2, Math.min(trackH - 2, y));
        if (!started) { ctx.moveTo(x, y); started = true; }
        else ctx.lineTo(x, y);
      }
    }
    ctx.stroke();
    ctx.globalAlpha = 1;
  });

  // Draw base letters at peak positions
  ctx.font = (colW >= 10 ? '10' : '8') + 'px "SF Mono",Monaco,Consolas,monospace';
  ctx.textAlign = 'center';
  visMapped.forEach(function(m) {
    var xc = (m.col + 0.5) * colW - scrollLeft;
    if (xc < -colW || xc > viewW + colW) return;
    var base = bases[m.peakIdx] || '';
    ctx.fillStyle = TRACE_COLORS[base] || '#999';
    ctx.fillText(base, xc, trackH - 4);
  });

  // Quality bars at top
  if (td.quals) {
    visMapped.forEach(function(m) {
      var xc = m.col * colW - scrollLeft;
      if (xc < -colW || xc > viewW + colW) return;
      var q = td.quals[m.peakIdx] || 0;
      var bh = Math.round((q / 50) * 12);
      ctx.fillStyle = qualColor(q);
      ctx.globalAlpha = 0.5;
      ctx.fillRect(xc + 1, 0, Math.max(1, colW - 2), bh);
    });
    ctx.globalAlpha = 1;
  }
}

/* ── Zoom ────────────────────────────────────────────────── */
function sgZoom(dir) {
  // Save current scroll position as column fraction
  var scroller = document.getElementById('sg-scroll');
  var rp = SG._renderParams;
  if (scroller && rp && rp.colW) {
    SG._scrollCol = (scroller.scrollLeft + scroller.clientWidth / 2) / rp.colW;
  }
  if (dir === 0) SG.zoom = 1;
  else if (dir > 0) SG.zoom = Math.min(4, SG.zoom * 1.3);
  else SG.zoom = Math.max(0.4, SG.zoom / 1.3);
  sgNav('viewer');
}

/* ── Actions ─────────────────────────────────────────────── */
async function sgDel(id) {
  if (!confirm('Delete this alignment?')) return;
  try { await api('DELETE','/api/sanger/alignments/'+id); toast('Deleted'); sgNav('list'); } catch(e) { toast('Failed',true); }
}
async function sgDelBatch(bid) {
  if (!confirm('Delete all alignments in this batch?')) return;
  try { await api('DELETE','/api/sanger/batch/'+bid); toast('Batch deleted'); sgNav('list'); } catch(e) { toast('Failed',true); }
}

/* ── Styles ──────────────────────────────────────────────── */
function sgStyles() {
  return '<style>\
.sg-section-hdr{font-variant:small-caps;font-size:.72rem;letter-spacing:.12em;color:#8a7f72}\
.sg-btn-pri{background:#5b7a5e;color:#fff;border:none;padding:8px 18px;border-radius:6px;font-size:.85rem;cursor:pointer;font-weight:600}\
.sg-btn-pri:hover{background:#4a6a4d}.sg-btn-pri:disabled{opacity:.5;cursor:default}\
.sg-btn-ghost{background:none;border:1px solid #d5cec0;color:#4a4139;padding:5px 14px;border-radius:6px;font-size:.82rem;cursor:pointer}\
.sg-btn-ghost:hover{border-color:#8a7f72}\
.sg-btn-ghost.sg-btn-sm{padding:3px 10px;font-size:.78rem}\
.sg-btn-x{background:none;border:none;color:#8a7f72;cursor:pointer;font-size:.9rem;padding:4px 6px;border-radius:4px}\
.sg-btn-x:hover{color:#c25a4a}\
.sg-empty{text-align:center;padding:60px 20px;color:#4a4139}\
.sg-table-wrap{overflow-x:auto}\
.sg-table{width:100%;border-collapse:collapse;font-size:.88rem}\
.sg-table th{text-align:left;font-variant:small-caps;font-size:.72rem;letter-spacing:.1em;color:#8a7f72;padding:8px 12px;border-bottom:2px solid #d5cec0}\
.sg-table td{padding:10px 12px;border-bottom:1px solid #ece7dd}\
.sg-row:hover{background:#f5f1ea}\
.sg-mono-tag{font-family:"SF Mono",Monaco,Consolas,monospace;font-size:.78rem;background:#f0ebe3;padding:2px 6px;border-radius:3px}\
.sg-batch-count{display:inline-block;background:#5b7a5e;color:#fff;font-size:.7rem;padding:2px 7px;border-radius:3px;font-weight:600}\
.sg-label{display:block;font-variant:small-caps;font-size:.72rem;letter-spacing:.12em;color:#8a7f72;margin-bottom:4px}\
.sg-input{width:100%;padding:9px 12px;border:1px solid #d5cec0;border-radius:6px;background:#fff;font-size:.9rem;color:#4a4139;box-sizing:border-box}\
.sg-input:focus{outline:none;border-color:#5b7a5e}\
.sg-drop{border:2px dashed #d5cec0;border-radius:8px;padding:28px;text-align:center;color:#8a7f72;cursor:pointer;font-size:.88rem}\
.sg-drop:hover{border-color:#5b7a5e}\
.sg-tabs{display:flex;gap:0;margin-bottom:10px}\
.sg-tab{padding:7px 16px;border:1px solid #d5cec0;background:#f0ebe3;color:#8a7f72;font-size:.82rem;cursor:pointer;border-right:none}\
.sg-tab:first-child{border-radius:6px 0 0 6px}.sg-tab:last-child{border-radius:0 6px 6px 0;border-right:1px solid #d5cec0}\
.sg-tab.active{background:#5b7a5e;color:#fff;border-color:#5b7a5e}\
.sg-label-row{padding:0 10px;box-sizing:border-box;border-bottom:1px solid #ece7dd}\
.sg-base{height:18px;font-family:"SF Mono",Monaco,Consolas,monospace;font-size:.7rem;text-align:center;line-height:18px;flex-shrink:0}\
.sg-base-match{color:#8a7f72}\
.sg-base-mm{background:#f5d0ca;color:#c25a4a;font-weight:700}\
.sg-base-gap{background:#f5ecc8;color:#a08930}\
</style>';
}

registerView('sanger', renderSanger, {wide:true});

/* BEGIN (sanger-plus) */
(function () {
  if (typeof renderSanger !== 'function' || typeof renderNew !== 'function' || typeof api !== 'function') { if (window.console) console.warn('sanger-plus: not installed, the Sanger page was not found'); return; }
  /* Sanger plus (sanger-plus), with features/sanger_pairs.
     * REFERENCES come from the DNA panel (Alt+P, the DNA tab): "Choose from the DNA list" on New alignment, on Screen (several references) and on Compare (each side) opens the same floating / docked list as Cloning's \u00BB
       button, and clicking a row (or Enter) picks it, leaving the panel open. The old drop-downs and checkbox list are gone from view (the drop-downs stay in the page, hidden, so the run code is unchanged).
       A primer, a pair, or an item with no .gb file cannot be a reference, and the toast says why.
     * PAIRS before the run: New alignment lists the files you chose with a row per forward + reverse pair (found by name: c1_F / c1_R, fwd / rev, M13F / M13R ...; change them or add your own, name the clone). They are sent right
       after the run (PUT /api/sanger/batch/{id}/pairs). "Pair reads..." on a result does the same later.
     * SCORE: a batch shows its BEST clone's best read (never a mean), and a pair's differences that the other read, nearer its own start, does not show are not counted (the list shows each, with why).
     * UPDATE THE REFERENCE: "Update the reference..." on a result lists its differences (the counted and confirmed ones ticked, the uncounted ones not; tick any by hand) and saves the backbone with the ticked ones made as a NEW DNA listing
       (name, project, plasmid / gBlock / part / kit part, circular, the changes marked as features). Made to your original .gb when it is still the sequence that was aligned, so its features and notes are kept; the original is never changed.
     * WORKED: a button on the list row and on the result (it can name the clone). ADD TO WORKFLOW writes the result into the day (anchored, rewritten in place when pairs or Worked change) with a link #sanger/<batch> that opens it here. */
  var TABLE = { plasmids: 'plasmids', gblocks: 'gblocks', kitparts: 'kit_parts', parts: 'parts' }, TYPE_TABLE = { plasmid: 'plasmids', gblock: 'gblocks', kitpart: 'kit_parts', part: 'parts' };
  function E(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function say(m, bad) { if (typeof toast === 'function') toast(m, !!bad); }
  function mark() { if (typeof window._pfMark === 'function') window._pfMark(); }
  function content() { return document.getElementById('content'); }
  (function css() {
    if (document.getElementById('sgp-css')) return; var st = document.createElement('style'); st.id = 'sgp-css';
    st.textContent = '.sgp-pickrow{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:6px}.sgp-picked{font-size:.88rem;color:#4a4139}.sgp-picked a{color:#8a7f72;margin-left:6px;font-size:.78rem}' +
      '.sgp-chip{display:inline-flex;gap:6px;align-items:center;background:#eef2ee;border:1px solid #c8d8c8;border-radius:14px;padding:2px 4px 2px 10px;margin:2px 4px 2px 0;font-size:.82rem}.sgp-chip a{cursor:pointer;color:#c25a4a;padding:0 5px}' +
      '.sgp-pr{display:flex;gap:6px;align-items:center;margin-bottom:6px;flex-wrap:wrap}.sgp-pr select{padding:6px 8px;border:1px solid #d5cec0;border-radius:6px;background:#fff;font-size:.82rem;max-width:230px}.sgp-pr input{flex:1 1 140px;min-width:120px;padding:6px 8px!important}' +
      '.sgp-card{border:1px solid #d5cec0;border-radius:8px;background:#fffdf9;padding:14px 16px;margin-bottom:16px}.sgp-top{display:flex;gap:14px;align-items:center;flex-wrap:wrap}.sgp-top .grow{flex:1;min-width:200px}.sgp-actions{display:flex;gap:6px;align-items:center;flex-wrap:wrap}' +
      '.sgp-worked{display:inline-block;background:#5b7a5e;color:#fff;border-radius:12px;padding:1px 10px;font-size:.74rem;font-weight:600}.sgp-t{width:100%;border-collapse:collapse;font-size:.82rem;margin-top:10px}.sgp-t th{text-align:left;font-size:.68rem;letter-spacing:.1em;text-transform:uppercase;color:#8a7f72;padding:5px 8px;border-bottom:1px solid #d5cec0}' +
      '.sgp-t td{padding:6px 8px;border-bottom:1px solid #f0ebe3;vertical-align:top}.sgp-m{display:flex;gap:6px;align-items:baseline;flex-wrap:wrap;font-size:.78rem;margin:2px 0}.sgp-m code{font-weight:700}.sgp-s{padding:0 7px;border-radius:9px;font-size:.68rem;color:#fff}' +
      '.sgp-s.counted{background:#c25a4a}.sgp-s.confirmed{background:#a03a2c}.sgp-s.discounted{background:#a39a8c}.sgp-m.discounted code{text-decoration:line-through;color:#a39a8c}.sgp-why{color:#8a7f72}' +
      '#sgp-modal{position:fixed;inset:0;background:rgba(40,36,30,.45);z-index:9000;display:flex;align-items:center;justify-content:center;padding:14px}#sgp-modal .box{background:#fffdf9;border-radius:10px;width:min(620px,100%);max-height:90vh;overflow:auto;padding:16px 18px;box-shadow:0 12px 40px rgba(0,0,0,.35);font-size:.88rem;color:#4a4139}';
    document.head.appendChild(st);
  })();

  /* ---- choosing a reference from the DNA panel ---- */
  function refFor(entry) {
    var table = TABLE[entry.tab]; if (!table) { say((entry.tab === 'primers' ? 'A primer' : 'A pair') + ' cannot be a reference: choose a plasmid, gBlock, part or kit part', true); return null; }
    var key = table + ':' + entry.id, hit = (SG.refs || []).filter(function (r) { return r.type + ':' + r.id === key; })[0];
    if (!hit) { say(entry.name + ' has no sequence file (.gb) yet, so it cannot be a reference. Open it in Cloning and save it first.', true); return null; }
    return { key: key, name: hit.name, label: hit.label, meta: hit.meta };
  }
  function openPanel(tab) {
    var p = document.getElementById('pf-panel'); if (!p || !p.classList.contains('open')) { if (typeof window._pfToggle === 'function') window._pfToggle(); }
    setTimeout(function () { if (window._pfLists) window._pfLists.tab(tab || 'plasmids'); mark(); }, 150);
  }
  function pickDna(o) { if (typeof window._dlPick !== 'function') { say('The DNA list is not available on this page', true); return; } window._dlPick({ title: o.title, types: ['plasmid', 'gblock', 'part', 'kitpart'], multi: !!o.multi, okLabel: o.multi ? 'Add' : 'Use', onPick: o.onPick }); }
  function keyOfItem(it) { return (TYPE_TABLE[it.type] || '') + ':' + it.id; }
  function ensureOption(sel, key, name) { if (!Array.prototype.some.call(sel.options, function (o) { return o.value === key; })) sel.add(new Option(name, key)); }
  function pickInto(sel, span, label, onChange) {
    var paint = function () { var o = sel.options[sel.selectedIndex]; span.innerHTML = sel.value ? '<b>' + E(o.textContent) + '</b><a href="#" data-clear="1">clear</a>' : '<span style="color:#8a7f72">nothing chosen yet</span>'; };
    span.addEventListener('click', function (e) { if (e.target.getAttribute && e.target.getAttribute('data-clear')) { e.preventDefault(); sel.value = ''; paint(); } });
    paint(); setTimeout(paint, 150);
    return { paint: paint, activate: function () {
      pickDna({ title: 'Choose the ' + label, multi: false, onPick: function (items) { var it = items[0]; if (!it) return; var key = keyOfItem(it); ensureOption(sel, key, it.name); sel.value = key; paint(); say('The ' + label + ' is ' + it.name); if (onChange) onChange(); } });
    } };
  }
  var oRenderSanger = renderSanger; renderSanger = function (el) { window._pfPick = null; return oRenderSanger.apply(this, arguments); };

  /* ---- New alignment: the reference, and the pairs ---- */
  var oNew = renderNew; renderNew = async function (el) { window._pfPick = null; await oNew(el); try { augmentNew(); } catch (e) { if (window.console) console.warn('sanger-plus:', e); } };
  function augmentNew() {
    var sel = document.getElementById('sg-ref-plasmid');
    if (sel) {
      sel.style.display = 'none'; var row = document.createElement('div'); row.className = 'sgp-pickrow'; row.id = 'sgp-newref'; row.innerHTML = '<button type="button" class="sg-btn-ghost" id="sgp-pick">Choose from the DNA list\u2026</button><span class="sgp-picked" id="sgp-picked"></span>'; sel.parentNode.insertBefore(row, sel);
      var p = pickInto(sel, row.querySelector('#sgp-picked'), 'reference'); row.querySelector('#sgp-pick').onclick = p.activate;
    }
    var fl = document.getElementById('sg-file-list'); if (fl && !document.getElementById('sgp-pairs')) { var box = document.createElement('div'); box.id = 'sgp-pairs'; fl.parentNode.insertBefore(box, fl.nextSibling); box.addEventListener('change', onPairChange); box.addEventListener('input', onPairChange); box.addEventListener('click', onPairClick); }
    SG._pairs = SG._pairs || []; autoPair(); renderPairs();
  }
  var DIRF = /^(?:m13)?(?:f|fwd|for|forward|fw)$/i, DIRR = /^(?:m13)?(?:r|rev|reverse|rv)$/i;
  function parseName(n) {
    var b = String(n).replace(/\.(ab1|abi)$/i, ''), parts = b.split(/[-_.\s]+/), dir = '', keep = [];
    parts.forEach(function (p) { if (!dir && DIRF.test(p)) dir = 'f'; else if (!dir && DIRR.test(p)) dir = 'r'; else keep.push(p); });
    if (!dir) { var m = /^(.*\d)([fr])$/i.exec(b); if (m) { dir = m[2].toLowerCase(); keep = [m[1]]; } }
    return { dir: dir, key: keep.join('_').toLowerCase(), label: keep.join(' ') || b };
  }
  function fileNames() { var inp = document.getElementById('sg-ab1-input'); return inp ? Array.prototype.map.call(inp.files, function (f) { return f.name; }) : []; }
  function autoPair() {
    var names = fileNames(), used = {}; SG._pairs = (SG._pairs || []).filter(function (p) { return (!p.a || names.indexOf(p.a) >= 0) && (!p.b || names.indexOf(p.b) >= 0); });
    SG._pairs.forEach(function (p) { used[p.a] = used[p.b] = true; });
    var by = {}; names.forEach(function (n) { if (used[n]) return; var q = parseName(n); if (q.dir && q.key) (by[q.key] = by[q.key] || { f: [], r: [], label: q.label })[q.dir].push(n); });
    Object.keys(by).forEach(function (k) { var g = by[k]; if (g.f.length === 1 && g.r.length === 1) SG._pairs.push({ a: g.f[0], b: g.r[0], name: g.label, auto: true }); });
  }
  function renderPairs() {
    var box = document.getElementById('sgp-pairs'); if (!box) return; var names = fileNames();
    if (names.length < 2) { box.innerHTML = ''; return; }
    var opts = function (cur) { return '<option value="">\u2014</option>' + names.map(function (n) { return '<option' + (n === cur ? ' selected' : '') + '>' + E(n) + '</option>'; }).join(''); }, inPair = {};
    SG._pairs.forEach(function (p) { inPair[p.a] = inPair[p.b] = 1; }); var alone = names.filter(function (n) { return !inPair[n]; }).length;
    var h = '<div class="sg-label" style="margin-top:16px">Pair a forward and a reverse read <span style="font-variant:normal;text-transform:none;letter-spacing:0;color:#b0a89a">(optional)</span></div><div style="font-size:.78rem;color:#8a7f72;margin-bottom:6px">Two reads of one clone. A difference that shows in one read but not the other, and lies nearer the other read\u2019s start, is not counted, and the clone is scored by its best read.</div>';
    SG._pairs.forEach(function (p, i) { h += '<div class="sgp-pr" data-i="' + i + '"><select data-k="a" aria-label="First read">' + opts(p.a) + '</select><span>+</span><select data-k="b" aria-label="Second read">' + opts(p.b) + '</select><input class="sg-input" data-k="n" placeholder="Clone name" value="' + E(p.name || '') + '"><button type="button" class="sg-btn-x" data-rm="' + i + '" title="Unpair">\u2715</button></div>'; });
    h += '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><button type="button" class="sg-btn-ghost sg-btn-sm" id="sgp-add">+ Add a pair</button><button type="button" class="sg-btn-ghost sg-btn-sm" id="sgp-auto">Pair by name</button><span style="font-size:.78rem;color:#8a7f72">' + (alone ? alone + ' read' + (alone === 1 ? '' : 's') + ' on their own' : 'every read is in a pair') + '</span></div>';
    box.innerHTML = h;
  }
  function onPairChange(e) {
    var t = e.target, row = t.closest && t.closest('.sgp-pr'); if (!row) return; var p = SG._pairs[parseInt(row.getAttribute('data-i'), 10)]; if (!p) return; var k = t.getAttribute('data-k');
    if (k === 'n') { p.name = t.value; p.auto = false; return; }
    if (e.type !== 'change') return; p[k] = t.value; p.auto = false;
    SG._pairs.forEach(function (q) { if (q !== p && t.value) { if (q.a === t.value) q.a = ''; if (q.b === t.value) q.b = ''; } }); renderPairs();
  }
  function onPairClick(e) {
    var rm = e.target.closest && e.target.closest('[data-rm]'); if (rm) { SG._pairs.splice(parseInt(rm.getAttribute('data-rm'), 10), 1); renderPairs(); return; }
    if (e.target.id === 'sgp-add') { SG._pairs.push({ a: '', b: '', name: '' }); renderPairs(); }
    if (e.target.id === 'sgp-auto') { SG._pairs = []; autoPair(); renderPairs(); say(SG._pairs.length ? SG._pairs.length + ' pair' + (SG._pairs.length === 1 ? '' : 's') + ' found by name' : 'No forward / reverse names to pair (try F / R, fwd / rev in the file names)', !SG._pairs.length); }
  }
  var oUF = sgUpdateFiles; sgUpdateFiles = function () { var r = oUF.apply(this, arguments); try { autoPair(); renderPairs(); } catch (e) { /* the file list still shows */ } return r; };
  window._sgApplyPairs = async function (bid) {
    var ps = (SG._pairs || []).filter(function (p) { return p.a && p.b && p.a !== p.b; }).map(function (p) { return { name: p.name || '', files: [p.a, p.b] }; }); SG._pairs = []; if (!ps.length) return;
    await api('PUT', '/api/sanger/batch/' + bid + '/pairs', { pairs: ps });
  };

  /* ---- Compare: each side's reference ---- */
  var oCmp = renderCompare; renderCompare = async function (el) { window._pfPick = null; await oCmp(el); try { ['q', 'r'].forEach(function (side) {
    var sel = document.getElementById('sg-cmp-' + side + '-sel'); if (!sel) return; sel.style.display = 'none'; var row = document.createElement('div'); row.className = 'sgp-pickrow'; row.innerHTML = '<button type="button" class="sg-btn-ghost">Choose from the DNA list\u2026</button><span class="sgp-picked"></span>'; sel.parentNode.insertBefore(row, sel);
    var p = pickInto(sel, row.querySelector('.sgp-picked'), side === 'q' ? 'query' : 'reference'); row.querySelector('button').onclick = p.activate;
  }); } catch (e) { if (window.console) console.warn('sanger-plus:', e); } };

  /* ---- Screen: several references ---- */
  function nameOfKey(k) { var r = (SG.refs || []).filter(function (x) { return x.type + ':' + x.id === k; })[0]; return r ? r.name : ((SG._screenNames || {})[k] || k); }
  _sgScreenRefListHtml = function () {
    var keys = Object.keys(SG._screenSelectedRefs || {}).filter(function (k) { return SG._screenSelectedRefs[k]; });
    return (keys.length ? keys.map(function (k) { return '<span class="sgp-chip">' + E(nameOfKey(k)) + '<a data-rk="' + E(k) + '" title="Remove">\u2715</a></span>'; }).join('') : '<span style="color:#8a7f72;font-size:.85rem">No references yet: choose them from your DNA lists.</span>');
  };
  var oScr = renderScreen; renderScreen = async function (el) { window._pfPick = null; await oScr(el); try {
    var f = document.getElementById('sg-scr-filter'); if (f && f.parentNode) f.parentNode.style.display = 'none'; var box = document.getElementById('sg-scr-refs'); if (!box) return; box.style.maxHeight = 'none'; box.style.background = 'transparent'; box.style.border = 'none'; box.style.padding = '0';
    var bar = document.createElement('div'); bar.className = 'sgp-pickrow'; bar.innerHTML = '<button type="button" class="sg-btn-ghost" id="sgp-scr-add">Add references from the DNA list\u2026</button><button type="button" class="sg-btn-ghost sg-btn-sm" id="sgp-scr-clear">Clear</button>'; box.parentNode.insertBefore(bar, box);
    var repaint = function () { box.innerHTML = _sgScreenRefListHtml(); var c = document.getElementById('sg-scr-count'); if (c) c.textContent = _sgScreenCountText(); };
    bar.querySelector('#sgp-scr-add').onclick = function () {
      pickDna({ title: 'Add references from your lists', multi: true, onPick: function (items) { SG._screenNames = SG._screenNames || {}; items.forEach(function (it) { var k = keyOfItem(it); SG._screenSelectedRefs[k] = true; SG._screenNames[k] = it.name; }); repaint(); say('Added ' + items.length + ' reference' + (items.length === 1 ? '' : 's')); } });
    };
    bar.querySelector('#sgp-scr-clear').onclick = function () { SG._screenSelectedRefs = {}; repaint(); };
    box.addEventListener('click', function (e) { var a = e.target.closest && e.target.closest('[data-rk]'); if (a) { SG._screenSelectedRefs[a.getAttribute('data-rk')] = false; repaint(); } });
  } catch (e) { if (window.console) console.warn('sanger-plus:', e); } };

  /* ---- the list: the best of each batch, and a Worked button ---- */
  var oList = renderList; renderList = async function (el) { window._pfPick = null; await oList(el); try { await patchList(el); } catch (e) { if (window.console) console.warn('sanger-plus:', e); } };
  async function patchList(el) {
    var sm = (await api('GET', '/api/sanger/summaries')).items || [], by = {}; sm.forEach(function (s) { by[s.batch_id] = s; });
    Array.prototype.forEach.call(el.querySelectorAll('tr.sg-row'), function (tr) {
      var m = /sgOpenBatch\('([^']+)'\)/.exec(tr.getAttribute('onclick') || ''); if (!m || !by[m[1]]) return; var s = by[m[1]], td = tr.children[2]; if (!td) return;
      td.innerHTML = identityBadge(s.best_identity) + ' <span style="font-size:.72rem;color:#8a7f72" title="The best clone, by its best read. A mean would hide a success behind one poor read.">best' + (s.clones.length > 1 ? ' of ' + s.clones.length + ' clones' : '') + '</span> ' +
        (s.worked ? '<span class="sgp-worked" title="' + E(s.worked_clone ? 'Worked: ' + s.worked_clone : 'Worked') + '">\u2713 worked</span> <button type="button" class="sg-btn-ghost sg-btn-sm" data-sgw="' + E(s.batch_id) + '" title="Un-mark">undo</button>' : '<button type="button" class="sg-btn-ghost sg-btn-sm" data-sgw="' + E(s.batch_id) + '" title="Press once this one has worked">Worked</button>');
    });
  }
  document.addEventListener('click', function (e) { var b = e.target.closest && e.target.closest('[data-sgw]'); if (!b) return; e.stopPropagation(); e.preventDefault(); window.sgToggleWorked(b.getAttribute('data-sgw')); }, true);

  /* ---- the result: score, differences, Worked, Workflow, pairs ---- */
  var oView = renderViewer; renderViewer = async function (el) { window._pfPick = null; await oView(el); try { await card(el); } catch (e) { if (window.console) console.warn('sanger-plus:', e); } };
  function ident(p) { return identityBadge(p); }
  function mutText(m) { return m.kind === 'sub' ? m.ref + m.pos + m.alt : (m.kind === 'del' ? '\u0394' + m.ref + m.pos : 'ins ' + m.alt + ' before ' + m.pos); }
  function cardHtml(s) {
    var multi = s.clones.length > 1, h = '<div id="sgp-card" class="sgp-card"><div class="sgp-top"><div class="grow"><div class="sg-label" style="margin:0 0 4px">Result</div>' + ident(s.best_identity) + ' <b>best</b>' + (s.best_clone ? ' <span style="color:#8a7f72">(' + E(s.best_clone) + ')</span>' : '') + '<span style="color:#8a7f72;font-size:.78rem"> \u00B7 ' + s.reads + ' read' + (s.reads === 1 ? '' : 's') + (multi ? ', ' + s.clones.length + ' clones' : '') + ' \u00B7 you only need one clone to be right</span></div><div class="sgp-actions">';
    if (s.worked) h += '<span class="sgp-worked" style="font-size:.82rem;padding:4px 12px">\u2713 Worked' + (s.worked_clone ? ' \u00B7 ' + E(s.worked_clone) : '') + '</span><button type="button" class="sg-btn-ghost sg-btn-sm" id="sgp-unworked">undo</button>';
    else h += (multi ? '<select id="sgp-wclone" aria-label="Which clone worked" style="padding:5px 8px;border:1px solid #d5cec0;border-radius:6px;font-size:.8rem">' + s.clones.map(function (c) { return '<option' + (c.name === s.best_clone ? ' selected' : '') + '>' + E(c.name) + '</option>'; }).join('') + '</select>' : '') + '<button type="button" class="sg-btn-pri" id="sgp-worked" title="Press once it has worked">\u2713 Worked</button>';
    h += s.workflow_date ? '<button type="button" class="sg-btn-ghost" id="sgp-wfopen" title="Open that day in Workflow">In Workflow (' + E(s.workflow_date) + ') \u2197</button>' : '<button type="button" class="sg-btn-ghost" id="sgp-wf">Add to Workflow</button>';
    h += '<button type="button" class="sg-btn-ghost" id="sgp-update" title="Make the changes this result shows in the reference backbone and save it as a new DNA listing">Update the reference\u2026</button><button type="button" class="sg-btn-ghost" id="sgp-pair">Pair reads\u2026</button></div></div>';
    if (s.made && s.made.length) h += '<div style="margin-top:8px;font-size:.82rem;color:#4a4139">Updated reference saved as ' + s.made.map(function (m) { return '<a href="#" data-made="' + E(m.type) + ':' + m.id + '" style="color:#3d6b4f;font-weight:600">' + E(m.name) + '</a> <span style="color:#8a7f72">(' + m.changes + ' change' + (m.changes === 1 ? '' : 's') + ', ' + E(m.date) + ')</span>'; }).join(', ') + '</div>';
    h += '<table class="sgp-t"><thead><tr><th>Clone</th><th>Reads (identity, with the uncounted differences taken out)</th><th>Differences</th></tr></thead><tbody>';
    s.clones.forEach(function (c) {
      h += '<tr><td><b>' + E(c.name) + '</b><div style="color:#8a7f72;font-size:.74rem">' + (c.paired ? 'forward + reverse pair' : 'single read') + '</div><div style="margin-top:3px">' + ident(c.best_identity) + ' <span style="font-size:.7rem;color:#8a7f72">best</span></div>' + (c.paired ? '<div style="font-size:.72rem;color:#8a7f72;margin-top:2px">consensus ' + c.consensus_identity.toFixed(2) + '%</div>' : '') + '</td><td>' +
        c.reads.map(function (r) { return '<div>' + E(r.name) + ' <span style="color:#8a7f72">(' + r.orientation + ', ' + r.length + ' bp)</span> ' + r.identity.toFixed(2) + '%' + (r.not_counted ? ' \u2192 <b>' + r.adj_identity.toFixed(2) + '%</b>' : '') + '</div>'; }).join('') + '</td><td>' +
        (c.mutations.length ? c.mutations.map(function (m) { var st = m.status === 'discounted' ? 'not counted' : (m.status === 'confirmed' ? 'both reads' : 'counted'); return '<div class="sgp-m ' + m.status + '"><code>' + E(mutText(m)) + '</code><span class="sgp-s ' + m.status + '">' + st + '</span><span class="sgp-why">' + E(m.reason.replace(/^not counted: /, '')) + '</span></div>'; }).join('') : '<span style="color:#5b7a5e">none</span>') + '</td></tr>';
    });
    return h + '</tbody></table></div>';
  }
  async function card(el) {
    var bid = SG.batchId; if (!bid) return; var s = await api('GET', '/api/sanger/batch/' + bid + '/summary'); SG._sum = s; var old = document.getElementById('sgp-card'); if (old) old.remove();
    var hdr = el.querySelector(':scope > div'); if (hdr) hdr.insertAdjacentHTML('afterend', cardHtml(s));
    var q = function (id) { return document.getElementById(id); };
    if (q('sgp-worked')) q('sgp-worked').onclick = function () { window.sgToggleWorked(bid, (q('sgp-wclone') || {}).value || ''); };
    if (q('sgp-unworked')) q('sgp-unworked').onclick = function () { window.sgToggleWorked(bid); };
    if (q('sgp-wf')) q('sgp-wf').onclick = function () { window.sgToWorkflow(bid); };
    if (q('sgp-wfopen')) q('sgp-wfopen').onclick = function () { _workflowDate = s.workflow_date; if (typeof _wfActiveTab !== 'undefined') _wfActiveTab = 'workflow'; setView('workflow'); };
    if (q('sgp-pair')) q('sgp-pair').onclick = function () { pairDialog(s); };
    if (q('sgp-update')) q('sgp-update').onclick = function () { updateDialog(s); };
    Array.prototype.forEach.call(document.querySelectorAll('#sgp-card [data-made]'), function (a) { a.onclick = function (e) { e.preventDefault(); var p = a.getAttribute('data-made').split(':'); openListing(p[0], parseInt(p[1], 10), a.textContent); }; });
  }
  async function refresh() { var el = content(); if (!el) return; if (SG.view === 'viewer') await card(el); else if (SG.view === 'list' || !SG.view) await renderList(el); }
  window.sgToggleWorked = async function (bid, clone) {
    var s = (SG._sum && SG._sum.batch_id === bid) ? SG._sum : await api('GET', '/api/sanger/batch/' + bid + '/summary'), on = !s.worked; clone = clone || (on ? (s.clones.length === 1 ? s.clones[0].name : s.best_clone) : '');
    var r; try { r = await api('PUT', '/api/sanger/batch/' + bid + '/worked', { worked: on, clone: clone }); } catch (e) { say('Could not save that: ' + (e.message || e), true); return; }
    SG._sum = r; say(on ? 'Marked as worked' + (clone ? ': ' + clone : '') : 'No longer marked as worked');
    if (on && !r.workflow_date && confirm('Marked as worked. Add it to today\u2019s Workflow too?')) { await window.sgToWorkflow(bid, true); return; }
    refresh();
  };
  window.sgToWorkflow = async function (bid, quiet) {
    var r; try { r = await api('POST', '/api/sanger/batch/' + bid + '/to-workflow', { project: (typeof _wfActiveProject === 'string' ? _wfActiveProject : '') || '' }); } catch (e) { say('Could not add it: ' + (e.message || e), true); return; }
    SG._sum = r.summary; say('Added to Workflow (' + r.date + '), with a link back to this result'); refresh();
  };
  function pairDialog(s) {
    var old = document.getElementById('sgp-modal'); if (old) old.remove(); var reads = []; s.clones.forEach(function (c) { c.reads.forEach(function (r) { reads.push(r); }); });
    var pairs = s.clones.filter(function (c) { return c.paired; }).map(function (c) { return { a: c.reads[0].id, b: c.reads[1].id, name: c.name }; });
    var ov = document.createElement('div'); ov.id = 'sgp-modal'; ov.onclick = function (e) { if (e.target === ov) ov.remove(); };
    var draw = function () {
      var opts = function (cur) { return '<option value="">\u2014</option>' + reads.map(function (r) { return '<option value="' + r.id + '"' + (r.id === cur ? ' selected' : '') + '>' + E(r.name) + ' (' + r.orientation + ')</option>'; }).join(''); };
      ov.innerHTML = '<div class="box"><h3 style="margin:0 0 4px">Pair reads</h3><div style="color:#8a7f72;font-size:.8rem;margin-bottom:8px">Pick the forward and reverse read of each clone. A difference that shows in one read but not the other, and lies nearer the other read\u2019s start, is not counted.</div>' +
        pairs.map(function (p, i) { return '<div class="sgp-pr" data-i="' + i + '"><select data-k="a">' + opts(p.a) + '</select><span>+</span><select data-k="b">' + opts(p.b) + '</select><input class="sg-input" data-k="n" placeholder="Clone name" value="' + E(p.name || '') + '"><button type="button" class="sg-btn-x" data-rm="' + i + '">\u2715</button></div>'; }).join('') +
        '<div style="display:flex;gap:8px;margin-top:10px;justify-content:space-between"><button type="button" class="sg-btn-ghost sg-btn-sm" data-m="add">+ Add a pair</button><span><button type="button" class="sg-btn-ghost" data-m="close">Cancel</button> <button type="button" class="sg-btn-pri" data-m="save">Save pairs</button></span></div></div>';
    };
    draw(); document.body.appendChild(ov);
    ov.addEventListener('change', function (e) { var row = e.target.closest('.sgp-pr'); if (!row) return; var p = pairs[parseInt(row.getAttribute('data-i'), 10)], k = e.target.getAttribute('data-k'); if (k === 'n') { p.name = e.target.value; return; } p[k] = parseInt(e.target.value, 10) || ''; pairs.forEach(function (q) { if (q !== p && p[k]) { if (q.a === p[k]) q.a = ''; if (q.b === p[k]) q.b = ''; } }); draw(); });
    ov.addEventListener('click', async function (e) {
      var b = e.target.closest && e.target.closest('button'); if (!b) return; var rm = b.getAttribute('data-rm'); if (rm != null) { pairs.splice(parseInt(rm, 10), 1); draw(); return; }
      var m = b.getAttribute('data-m'); if (m === 'close') ov.remove(); else if (m === 'add') { pairs.push({ a: '', b: '', name: '' }); draw(); }
      else if (m === 'save') { try { SG._sum = await api('PUT', '/api/sanger/batch/' + s.batch_id + '/pairs', { pairs: pairs.filter(function (p) { return p.a && p.b && p.a !== p.b; }).map(function (p) { return { name: p.name || '', ids: [p.a, p.b] }; }) }); ov.remove(); say('Pairs saved'); refresh(); } catch (er) { say('Could not save the pairs: ' + (er.message || er), true); } }
    });
  }

  /* ---- update the reference from this result ---- */
  var TABLES = { plasmid: 'plasmids', gblock: 'gblocks', kitpart: 'kit_parts', part: 'parts' };
  function openListing(type, id, name, where) { if (typeof navigateWith !== 'function') return; if (where === 'dna') navigateWith('import_data', { dnaTable: TABLES[type], dnaId: id, dnaName: name }); else navigateWith('cloning', { type: type, id: id }); }
  async function updateDialog(s) {
    var old = document.getElementById('sgp-modal'); if (old) old.remove(), old = null; var pv;
    try { pv = await api('GET', '/api/sanger/batch/' + s.batch_id + '/update-preview'); } catch (e) { say('This result has no reference to update: ' + (e.message || e), true); return; }
    if (!pv.changes.length) { say('This result shows no differences from the reference, so there is nothing to update', true); return; }
    var ov = document.createElement('div'); ov.id = 'sgp-modal'; ov.onclick = function (e) { if (e.target === ov) ov.remove(); };
    var rows = pv.changes.map(function (c) { return '<tr class="' + c.status + '"><td><input type="checkbox" data-k="' + E(c.key) + '"' + (c.default ? ' checked' : '') + ' aria-label="Apply this change"></td><td><code>' + E(mutText(c)) + '</code></td><td><span class="sgp-s ' + c.status + '">' + (c.status === 'discounted' ? 'not counted' : (c.status === 'confirmed' ? 'both reads' : 'counted')) + '</span></td><td style="font-size:.76rem;color:#8a7f72">' + E(c.reads.join(', ')) + (c.clone ? ' \u00B7 ' + E(c.clone) : '') + '<div>' + E(c.reason.replace(/^not counted: /, '')) + '</div></td></tr>'; }).join('');
    ov.innerHTML = '<div class="box" style="width:min(720px,100%)"><div id="sgu-body"><h3 style="margin:0 0 4px">Save the reference with these changes</h3><div style="font-size:.8rem;color:#8a7f72;margin-bottom:8px"><b>' + E(pv.ref_name) + '</b> (' + pv.length.toLocaleString() + ' bp). ' + (pv.used === 'original' ? 'The changes are made to your original listing\u2019s sequence file, so its features and notes are kept. The original is not changed.' : 'The listing has changed since this alignment, so the reference as it was aligned is used, with its simplified features. The original is not changed.') + '</div>' +
      '<table class="sgp-t"><thead><tr><th></th><th>Change</th><th></th><th>Seen in</th></tr></thead><tbody>' + rows + '</tbody></table>' +
      '<div style="display:flex;gap:8px;margin:6px 0"><button type="button" class="sg-btn-ghost sg-btn-sm" data-m="counted">Tick the counted ones</button><button type="button" class="sg-btn-ghost sg-btn-sm" data-m="none">Tick none</button></div><div id="sgu-prev" style="font-size:.82rem;margin:6px 0;color:#4a4139;min-height:1.2em"></div>' +
      '<label class="sg-label">Name of the new listing</label><div style="display:flex;gap:6px"><input id="sgu-name" class="sg-input" value="' + E(pv.suggest.name) + '"><button type="button" class="sg-btn-ghost sg-btn-sm" id="sgu-num" title="Name it by your numbering for the project">Use my numbering</button></div>' +
      '<div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:8px"><div><label class="sg-label">Project</label><input id="sgu-project" class="sg-input" value="' + E(pv.suggest.project) + '"></div><div><label class="sg-label">Save as</label><select id="sgu-type" class="sg-input"><option value="plasmid">Plasmid</option><option value="gblock">gBlock</option><option value="part">Part</option><option value="kitpart">Kit part</option></select></div></div>' +
      '<div style="display:flex;gap:16px;margin-top:8px;font-size:.84rem;flex-wrap:wrap"><label style="cursor:pointer"><input type="checkbox" id="sgu-circ"' + (pv.circular ? ' checked' : '') + '> circular</label><label style="cursor:pointer"><input type="checkbox" id="sgu-mark" checked> mark the changes as features</label></div>' +
      '<div style="display:flex;gap:8px;justify-content:flex-end;margin-top:14px"><button type="button" class="sg-btn-ghost" data-m="close">Cancel</button><button type="button" class="sg-btn-pri" id="sgu-save">Save as a new listing</button></div></div></div>';
    document.body.appendChild(ov); var $ = function (id) { return document.getElementById(id); }; $('sgu-type').value = pv.suggest.save_as;
    var keys = function () { return Array.prototype.map.call(ov.querySelectorAll('input[data-k]:checked'), function (c) { return c.getAttribute('data-k'); }); };
    var body = function (dry) { return { keys: keys(), name: $('sgu-name').value, project: $('sgu-project').value, save_as: $('sgu-type').value, circular: $('sgu-circ').checked, mark: $('sgu-mark').checked, dry_run: !!dry }; };
    var T = null, seq = 0;
    var check = function () {
      clearTimeout(T); T = setTimeout(async function () {
        var my = ++seq, pr = $('sgu-prev'), sv = $('sgu-save'); if (!pr) return; if (!keys().length) { pr.innerHTML = '<span style="color:#c25a4a">Tick at least one change.</span>'; sv.disabled = true; return; }
        try { var r = await api('POST', '/api/sanger/batch/' + s.batch_id + '/update-reference', body(true)); if (my !== seq || !$('sgu-prev')) return;
          var bits = [r.subs ? r.subs + ' substitution' + (r.subs === 1 ? '' : 's') : '', r.dels ? r.dels + ' deletion' + (r.dels === 1 ? '' : 's') : '', r.ins ? r.ins + ' insertion' + (r.ins === 1 ? '' : 's') : ''].filter(Boolean).join(', ');
          pr.innerHTML = 'New sequence ' + r.length.toLocaleString() + ' bp (was ' + r.old_length.toLocaleString() + '): ' + bits + '. Features kept: ' + r.kept + (r.shortened ? ' (' + r.shortened + ' lengthened or shortened)' : '') + (r.dropped ? ', <b>' + r.dropped + ' lost</b> (all of their bases were deleted)' : '') + '.' + (r.name_taken ? ' <span style="color:#c25a4a">A listing with that name already exists: choose another.</span>' : '');
          sv.disabled = !!r.name_taken || !$('sgu-name').value.trim();
        } catch (e) { if (my !== seq || !$('sgu-prev')) return; var m = (e && e.message) || ''; try { m = JSON.parse(m).detail || m; } catch (x) { /* plain text */ } pr.innerHTML = '<span style="color:#c25a4a">' + E(m) + '</span>'; sv.disabled = true; }
      }, 220);
    };
    ov.addEventListener('change', check); ov.addEventListener('input', check); check();
    ov.addEventListener('click', async function (e) {
      var b = e.target.closest && e.target.closest('button'); if (!b) return; var m = b.getAttribute('data-m');
      if (m === 'close') { ov.remove(); return; }
      if (m === 'none' || m === 'counted') { Array.prototype.forEach.call(ov.querySelectorAll('input[data-k]'), function (c, i) { c.checked = m === 'counted' && pv.changes[i].status !== 'discounted'; }); check(); return; }
      if (b.id === 'sgu-num') { var kind = $('sgu-type').value; if (kind !== 'plasmid' && kind !== 'gblock') { say('Parts and kit parts are not numbered', true); return; }
        try { var r = await api('GET', '/api/dna/next-names?kind=' + kind + '&project=' + encodeURIComponent($('sgu-project').value) + '&n=1'); if (r.names && r.names[0]) { $('sgu-name').value = r.names[0]; say(r.names[0] + (r.warnings && r.warnings.length ? ': ' + r.warnings[0] : '')); check(); } } catch (er) { say('Could not get a number: ' + (er.message || er), true); } return; }
      if (b.id === 'sgu-save') {
        b.disabled = true; b.textContent = 'Saving\u2026';
        try { var out = await api('POST', '/api/sanger/batch/' + s.batch_id + '/update-reference', body(false)); SG._sum = null;
          $('sgu-body').innerHTML = '<h3 style="margin:0 0 6px">Saved</h3><div style="margin-bottom:10px"><b>' + E(out.name) + '</b> is a new ' + E(out.type === 'kitpart' ? 'kit part' : out.type) + ' of ' + out.length.toLocaleString() + ' bp with ' + out.applied + ' change' + (out.applied === 1 ? '' : 's') + ' made to ' + E(pv.ref_name) + '.' + (out.used === 'original' ? ' Its features and notes came from your original listing.' : '') + '</div><div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end"><button type="button" class="sg-btn-ghost" data-o="cloning">Open in Cloning</button><button type="button" class="sg-btn-ghost" data-o="dna">Open in the DNA manager</button><button type="button" class="sg-btn-pri" data-o="close">Done</button></div>';
          ov.addEventListener('click', function (ev) { var o = ev.target.closest && ev.target.closest('button[data-o]'); if (!o) return; var w = o.getAttribute('data-o'); ov.remove(); if (w === 'close') { refresh(); return; } openListing(out.type, out.id, out.name, w); });
          say('Saved as ' + out.name); } catch (er) { b.disabled = false; b.textContent = 'Save as a new listing'; var msg = (er && er.message) || ''; try { msg = JSON.parse(msg).detail || msg; } catch (x) { /* plain text */ } say('Could not save it: ' + msg, true); }
      }
    });
  }

  /* ---- a link in a Workflow day opens the result ---- */
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a.wf-sg-link'); if (!a) return; var m = /#sanger\/([^\/\s"]+)/.exec(a.getAttribute('href') || ''); if (!m) return; e.preventDefault(); e.stopPropagation(); sgOpenBatch(m[1]);
  }, true);
})();
/* END (sanger-plus) */
