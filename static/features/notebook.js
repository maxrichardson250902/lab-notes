// ── NOTEBOOK ──────────────────────────────────────────────────────────────────
async function renderNotebook(el){
  /* Honour cross-view navigation from global search (Ctrl+K).
     A search-nav with entryId should: fetch the entry → switch into its book →
     scroll to it. We do this here so we have full control over the navigation
     before the dashboard render kicks in. */
  var navParams = (typeof consumeNavParams === 'function') ? consumeNavParams('notebook') : null;
  if (navParams && navParams.entryId) {
    try {
      var entry = await api('GET', '/api/entries/' + navParams.entryId);
      if (entry && entry.group_name) {
        S.nbBook = entry.group_name;
        /* Set both the book AND the page so the editor opens to this entry's date */
        S.nbPage = entry.date;
        S.filterGroup = entry.group_name;
        S._nbScrollToEntry = entry.id;
      }
    } catch (e) { /* fall through */ }
  }

  if(S.nbBook){
    await renderNotebookBook(el);
    return;
  }

  // Dashboard + books landing
  var todayData=null;
  try{todayData=await api('GET','/api/today');}catch{}

  var data=await api('GET','/api/entries?limit=500');
  S.entries=data.entries||[];

  var html='';
  var todayStr=todayLocal();

  // Dashboard cards
  if(todayData){
    var reminders=todayData.reminders||[];
    var todayEntries=todayData.entries_today||[];
    var workflow=todayData.workflow||[];
    var recent=todayData.recent_entries||[];

    html+='<div style="font-family:var(--serif);font-size:22px;font-weight:600;margin-bottom:4px">'+formatDate(todayStr)+'</div>';
    html+='<div style="font-family:var(--mono);font-size:12px;color:var(--muted);margin-bottom:18px">'+
      todayEntries.length+' entries today &middot; '+
      reminders.length+' reminder'+(reminders.length!==1?'s':'')+' &middot; '+
      (todayData.scratch_pending||0)+' scratch pending'+
    '</div>';

    html+='<div class="dash-grid">';

    // Reminders card
    html+='<div class="dash-card">';
    html+='<div class="dash-card-title">Reminders</div>';
    if(reminders.length){
      reminders.slice(0,6).forEach(function(r){
        var cls='future';
        if(r.due_date){
          if(r.due_date<todayStr) cls='overdue';
          else if(r.due_date===todayStr) cls='today';
        }
        html+='<div class="dash-reminder">'+
          '<span class="dash-reminder-dot '+cls+'"></span>'+
          '<div style="flex:1"><div>'+esc(r.text)+'</div>'+
          (r.due_date?'<div style="font-size:11px;color:var(--'+(cls==='overdue'?'red':cls==='today'?'accent':'muted')+');font-family:var(--mono)">'+esc(r.due_date)+'</div>':'')+
          '</div></div>';
      });
      if(reminders.length>6) html+='<div style="font-size:12px;color:var(--dim);padding:4px 0">+'+(reminders.length-6)+' more</div>';
    } else {
      html+='<div style="color:var(--dim);font-size:13px;font-style:italic;padding:8px 0">No active reminders</div>';
    }
    html+='</div>';

    // Today's work card
    html+='<div class="dash-card">';
    html+='<div class="dash-card-title">Today</div>';
    if(todayEntries.length){
      todayEntries.slice(0,5).forEach(function(e){
        html+='<div class="dash-entry-mini" data-group="'+esc(e.group_name)+'" data-date="'+esc(e.date)+'">'+
          '<div class="dash-entry-mini-title">'+esc(e.title)+'</div>'+
          '<div class="dash-entry-mini-meta">'+esc(e.group_name)+'</div>'+
        '</div>';
      });
    } else if(workflow.length){
      workflow.slice(0,5).forEach(function(w){
        html+='<div class="dash-wf-item"><span class="dash-wf-time">'+esc(w.time)+'</span><span>'+esc(w.content)+'</span></div>';
      });
    } else {
      html+='<div style="color:var(--dim);font-size:13px;font-style:italic;padding:8px 0">Nothing logged today yet</div>';
    }
    html+='</div>';

    // Recent entries card
    html+='<div class="dash-card" style="grid-column:1/-1">';
    html+='<div class="dash-card-title">Recent (7 days)</div>';
    if(recent.length){
      var byDateR={};
      recent.forEach(function(e){byDateR[e.date]=byDateR[e.date]||[];byDateR[e.date].push(e);});
      Object.entries(byDateR).forEach(function(pair){
        var dt=pair[0],entries=pair[1];
        html+='<div style="display:flex;gap:10px;padding:4px 0;border-bottom:1px solid var(--border)">';
        html+='<span style="font-family:var(--mono);font-size:11px;color:var(--muted);min-width:70px">'+esc(dt)+'</span>';
        html+='<span style="font-size:13px">'+entries.map(function(e){return esc(e.title);}).join(', ')+'</span>';
        html+='</div>';
      });
    } else {
      html+='<div style="color:var(--dim);font-size:13px;font-style:italic;padding:8px 0">No recent entries</div>';
    }
    html+='</div>';

    html+='</div>';
  }

  // Books section
  html+='<div class="section-label" style="margin-top:8px">Project books</div>';

  /* Project books = the unified project list (the same list as Project settings, the DNA pickers and the
     Workflow tag picker), plus any legacy-entry group names, so nothing tagged anywhere is missing from here. */
  var unified=[];
  try{ var pd=await api('GET','/api/projects'); unified=(pd&&pd.projects)||[]; }catch(err){ unified=[]; }
  var projects={};
  unified.forEach(function(p){ projects[p.name]={name:p.name,entries:[],dates:new Set(),days:p.day_count||0,dna:p.dna_count||0}; });
  S.entries.forEach(function(e){
    var g=e.group_name||'Ungrouped';
    if(!projects[g]) projects[g]={name:g,entries:[],dates:new Set(),days:0,dna:0};
    projects[g].entries.push(e);
    projects[g].dates.add(e.date);
  });
  var books=Object.values(projects).filter(function(b){ return !(window._projHide && window._projHide(b.name)); });
  if(!books.length){
    html+='<div class="empty"><big>&#128221;</big>No projects yet. Create one in Project settings, or tag a Workflow block with a project.</div>';
    el.innerHTML=html;return;
  }
  books.sort(function(a,b){
    var sa=a.days+a.entries.length, sb=b.days+b.entries.length;
    if(sa!==sb) return sb-sa;
    return a.name.toLowerCase()<b.name.toLowerCase()?-1:1;
  });
  html+='<div class="nb-books">';
  books.forEach(function(proj){
    var dates=Array.from(proj.dates).sort();
    var firstDate=dates[0]||'';
    var lastDate=dates[dates.length-1]||'';
    var bits=[proj.days+' workflow day'+(proj.days===1?'':'s')];
    if(proj.entries.length) bits.push(proj.entries.length+' legacy entr'+(proj.entries.length===1?'y':'ies'));
    if(proj.dna) bits.push(proj.dna+' DNA');
    var empty=!(proj.days||proj.entries.length);
    html+='<div class="nb-book" data-group="'+esc(proj.name)+'"'+(empty?' style="opacity:.6"':'')+'>'+
      '<div class="nb-book-title">'+esc(proj.name)+'</div>'+
      '<div class="nb-book-meta">'+bits.join(' &middot; ')+'</div>'+
      '<div class="nb-book-dates">'+(firstDate?esc(firstDate)+' &#8594; '+esc(lastDate):(empty?'nothing tagged yet':''))+'</div>'+
    '</div>';
  });
  html+='</div>';
  el.innerHTML=html;

  setTimeout(function(){
    el.querySelectorAll('.nb-book').forEach(function(book){
      book.addEventListener('click',function(){
        var g=this.dataset.group;
        S.nbBook=g;S.nbPage=null;S.filterGroup=g;
        document.getElementById('page-title').textContent='Notebook — '+g;
        loadView();
      });
    });
    el.querySelectorAll('.dash-entry-mini').forEach(function(item){
      item.addEventListener('click',function(){
        var g=this.dataset.group;
        if(g){S.nbBook=g;S.nbPage=this.dataset.date;S.filterGroup=g;
          document.getElementById('page-title').textContent='Notebook — '+g;loadView();}
      });
    });
  },0);
}

async function renderNotebookBook(el){
  /* Notebook book view — reads from workflow blocks (verbatim), grouped by
     date. Not an editor; edits happen in the Workflow view. This replaces
     the previous LLM-summary-based view. Any legacy `entries` rows for this
     group are still in the DB but not shown here. */
  /* Reuse the workflow's block styling (data-groups colours, wf-time chips,
     task-done / protocol accents). No-op if already injected. */
  if (typeof _wfInjectDocStyles === 'function') _wfInjectDocStyles();
  /* Also load projects registry + inject per-project colour CSS so pills
     match Workflow view exactly. */
  if (typeof _wfLoadKnownProjects === 'function') { try { await _wfLoadKnownProjects(); } catch(e){} }

  var group = S.nbBook;
  var resp;
  try {
    resp = await api('GET', '/api/workflow/blocks-by-group?group=' + encodeURIComponent(group));
  } catch (e) {
    el.innerHTML = '<div style="padding:20px;color:var(--red)">Failed to load: ' + esc(e.message || String(e)) + '</div>';
    return;
  }
  var days = (resp && resp.days) || [];
  if (!S.nbPage && days.length) S.nbPage = days[0].date;

  var html = '<div class="nb-layout">';

  /* ── Sidebar: dates with block counts ──────────────────────────── */
  html += '<div class="nb-page-list">';
  html += '<div class="nb-page-list-hdr">' +
    '<button id="nb-back-btn" title="Back to projects">&#8592;</button>' +
    '<span class="nb-page-list-title">' + esc(group) + '</span>' +
    '<button class="nb-delete-btn" id="nb-del-book-btn" title="Delete legacy entries (workflow blocks unaffected)">DELETE</button>' +
  '</div>';
  if (!days.length) {
    html += '<div style="padding:20px 16px;color:var(--muted);font-size:13px;font-style:italic">No blocks tagged with this project yet.<br><br>Tag blocks in Workflow view by setting the active project, or click Groups on a specific block.</div>';
  } else {
    days.forEach(function(d) {
      var active = (S.nbPage === d.date);
      var count = d.blocks.length;
      var preview = _nbBlockPreview(d.blocks[0]) || '';
      html += '<div class="nb-page-item' + (active ? ' active' : '') + '" data-date="' + esc(d.date) + '">' +
        '<div class="nb-page-date">' + esc(d.date) + '</div>' +
        '<div class="nb-page-titles">' + esc(preview.slice(0, 80)) + '</div>' +
        '<div class="nb-page-count">' + count + ' block' + (count === 1 ? '' : 's') + '</div>' +
      '</div>';
    });
  }
  html += '</div>';

  /* ── Main pane: selected day's blocks ───────────────────────────── */
  html += '<div class="nb-editor">';
  var selectedDay = days.find(function(d) { return d.date === S.nbPage; });
  if (selectedDay) {
    var dt = new Date(selectedDay.date + 'T00:00:00');
    html += '<div class="nb-editor-date">' + dt.toLocaleDateString('en-GB', {day:'numeric', month:'long', year:'numeric'}) + '</div>';
    html += '<div class="nb-editor-weekday">' +
      dt.toLocaleDateString('en-GB', {weekday:'long'}) + ' &middot; ' +
      selectedDay.blocks.length + ' block' + (selectedDay.blocks.length === 1 ? '' : 's') + ' tagged with ' + esc(group) +
      ' &middot; <a href="#" class="nb-jump-workflow" data-date="' + esc(selectedDay.date) + '">edit in workflow &rarr;</a>' +
    '</div>';
    html += '<div class="nb-blocks wf-read-day-body">';
    selectedDay.blocks.forEach(function(b) {
      html += '<div class="nb-block-wrap">' + b + '</div>';
    });
    html += '</div>';
  } else if (days.length) {
    html += '<div class="nb-empty-page">Select a day from the sidebar.</div>';
  } else {
    html += '<div class="nb-empty-page">No tagged content yet for this project.</div>';
  }
  html += '</div>';
  html += '</div>';

  el.innerHTML = html;

  /* ── Wiring ─────────────────────────────────────────────────────── */
  setTimeout(function() {
    var backBtn = document.getElementById('nb-back-btn');
    if (backBtn) backBtn.addEventListener('click', function() {
      S.nbBook = null; S.nbPage = null; S.filterGroup = '';
      document.getElementById('page-title').textContent = 'Notebook';
      loadView();
    });

    var delBtn = document.getElementById('nb-del-book-btn');
    if (delBtn) delBtn.addEventListener('click', function() {
      /* This only removes LEGACY `entries` rows for this group (Process Day
         output). Workflow blocks are NOT touched — deletion of those happens
         in the workflow editor. */
      if (!confirm('Delete legacy LLM-summary entries for "' + group + '"?\n\nThis does NOT touch your workflow notes (which are the current source of truth). It only removes leftover entries from Process Day runs.')) return;
      api('DELETE', '/api/entries/group/' + encodeURIComponent(group)).then(function(r) {
        toast('Deleted ' + r.count + ' legacy entries. Workflow blocks unaffected.');
      }).catch(function(e) { toast('Failed: ' + e.message, true); });
    });

    el.querySelectorAll('.nb-page-item').forEach(function(item) {
      item.addEventListener('click', function() {
        S.nbPage = this.dataset.date;
        renderNotebookBook(el);
      });
    });

    /* Deep-link into workflow for editing */
    el.querySelectorAll('.nb-jump-workflow').forEach(function(a) {
      a.addEventListener('click', function(e) {
        e.preventDefault();
        var date = this.dataset.date;
        if (typeof _workflowDate !== 'undefined') _workflowDate = date;
        if (typeof setView === 'function') setView('workflow');
      });
    });
  }, 0);
}


function _nbBlockPreview(blockHtml) {
  /* Yank plain text out of a block for the sidebar preview. Naive strip-tags;
     good enough for a 1-line preview. */
  if (!blockHtml) return '';
  var tmp = document.createElement('div');
  tmp.innerHTML = blockHtml;
  return (tmp.textContent || '').trim().replace(/\s+/g, ' ');
}

async function loadEntryImages(entryId){
  try{
    var data=await api('GET','/api/entries/'+entryId+'/images');
    var container=document.getElementById('nb-imgs-'+entryId);
    if(!container)return;
    var imgs=data.images||[];
    if(!imgs.length){container.innerHTML='<span style="font-size:12px;color:var(--dim);font-style:italic">No images</span>';return;}
    container.innerHTML=imgs.map(function(img){
      return '<div style="position:relative;display:inline-block">'+
        '<img src="/api/entry-images/'+img.id+'/raw" style="max-width:200px;max-height:150px;border-radius:4px;border:1px solid var(--border);cursor:pointer" onclick="window.open(this.src)"/>'+
        '<button onclick="deleteEntryImage('+img.id+','+entryId+')" style="position:absolute;top:2px;right:2px;background:rgba(0,0,0,.6);color:#fff;border:none;border-radius:50%;width:18px;height:18px;cursor:pointer;font-size:11px;line-height:18px;text-align:center">&times;</button>'+
      '</div>';
    }).join('');
  }catch{}
}

async function uploadEntryImage(entryId,file){
  var fd=new FormData();fd.append('file',file);
  try{
    await fetch('/api/entries/'+entryId+'/images',{method:'POST',body:fd});
    toast('Image uploaded');
    loadEntryImages(entryId);
  }catch(e){toast('Upload failed',true);}
}

async function deleteEntryImage(imageId,entryId){
  if(!confirm('Delete this image?'))return;
  await api('DELETE','/api/entry-images/'+imageId);
  loadEntryImages(entryId);
}

function toggleEntry(id){
  var card=document.getElementById('ec-'+id);
  if(card) card.classList.toggle('open');
}

async function saveEntry(id){
  var notes=document.getElementById('en-'+id)?.value||'';
  var results=document.getElementById('er-'+id)?.value||'';
  var yields=document.getElementById('ey-'+id)?.value||'';
  var issues=document.getElementById('ei-'+id)?.value||'';
  await api('PUT','/api/entries/'+id,{notes,results,yields,issues});
  toast('Saved');
}

async function saveEntryFull(id){
  var title=document.getElementById('nt-'+id)?.value||'';
  var date=document.getElementById('nd-'+id)?.value||'';
  var group=document.getElementById('ng-'+id)?.value||'';
  var sub=document.getElementById('ns-'+id)?.value||'';
  var notes=document.getElementById('en-'+id)?.value||'';
  var results=document.getElementById('er-'+id)?.value||'';
  var yields=document.getElementById('ey-'+id)?.value||'';
  var issues=document.getElementById('ei-'+id)?.value||'';
  await api('PUT','/api/entries/'+id,{title,date,group_name:group,subgroup:sub,notes,results,yields,issues});
  // If date or group changed, refresh the page list
  toast('Saved');
  await loadView();
}

async function summariseEntry(id){
  toast('Summarising...');
  var r=await api('POST','/api/entries/'+id+'/summarise');
  toast('Summary added');
  await loadView();
}

async function deleteEntry(id){
  if(!confirm('Delete this entry? This cannot be undone.'))return;
  await api('DELETE','/api/entries/'+id);
  toast('Entry deleted');
  await load();
  // If we're in a book, refresh book view
  if(S.nbBook) await renderNotebookBook(document.getElementById('content'));
}
registerView('notebook', renderNotebook);

/* BEGIN (notebook-timeline) */
(function () {
  if (typeof renderNotebook !== 'function' || typeof renderTimeline !== 'function' || typeof registerView !== 'function' || typeof setView !== 'function') { if (window.console) console.warn('notebook-timeline: not installed, a notebook or timeline function is missing'); return; }
  /* Timeline is now part of the Notebook (notebook-timeline). The Notebook page gets two tabs, "Notebook" and "Timeline"; Timeline is the same project timeline as before, drawn inside the Notebook page
     (open a book and the tabs step aside, as the book has its own header). The separate Timeline and Summaries sidebar items are gone: anything that still opens the 'timeline' or 'summaries' view (a saved
     default view, an old link) lands on the Notebook instead, on the Timeline tab for 'timeline'. S.nbTab holds the tab; clicking Notebook in the sidebar always shows the Notebook tab. */
  function tabs(active) {
    var b = function (key, label) { return '<button type="button" class="nbt-tab' + (active === key ? ' on' : '') + '" role="tab" aria-selected="' + (active === key ? 'true' : 'false') + '" onclick="_nbtGo(\'' + key + '\')">' + label + '</button>'; };
    return '<div class="nbt-tabs" role="tablist">' + b('', 'Notebook') + b('timeline', 'Timeline') + '</div>';
  }
  window._nbtGo = function (tab) { S.nbTab = tab; if (typeof loadView === 'function') loadView(); };
  var o = renderNotebook;
  var wrapped = async function (el) {
    if (S.nbTab === 'timeline' && !S.nbBook) {
      var t = document.getElementById('page-title'); if (t) t.textContent = 'Notebook \u2014 Timeline';
      el.classList.add('wide');
      el.innerHTML = tabs('timeline') + '<div id="nbt-body"></div>';
      await renderTimeline(document.getElementById('nbt-body'));
      return;
    }
    var r = await o.apply(this, arguments);
    try { if (!S.nbBook && el.firstChild) el.insertAdjacentHTML('afterbegin', tabs('')); } catch (e) { /* the notebook without its tabs */ }
    return r;
  };
  renderNotebook = wrapped; registerView('notebook', wrapped);

  var oSet = setView;
  setView = function (v) {
    var tl = (v === 'timeline');
    if (v === 'timeline' || v === 'summaries') v = 'notebook';
    S.nbTab = tl ? 'timeline' : '';
    return oSet.call(this, v);
  };
  function alias(tab) {                                              // a saved default view or a link that opens the old view directly
    return async function (el) {
      S.nbTab = tab; S.view = 'notebook'; S.nbBook = null;
      document.querySelectorAll('.nav-item').forEach(function (n) { n.classList.toggle('active', n.id === 'nav-notebook'); });
      var btn = document.getElementById('add-btn'); if (btn) { btn.textContent = '+ New entry'; btn.style.display = ''; }
      var pt = document.getElementById('page-title'); if (pt) pt.textContent = 'Notebook';
      return wrapped(el);
    };
  }
  /* timeline.js and summaries.js load AFTER this file and register their own views over these, so the redirects are put back before every page render (and once more when the scripts are all in). */
  var aTl = alias('timeline'), aSm = alias('');
  function ensureAliases() { if (_views.timeline !== aTl) registerView('timeline', aTl, { wide: true }); if (_views.summaries !== aSm) registerView('summaries', aSm); }
  ensureAliases(); setTimeout(ensureAliases, 0);
  if (typeof loadView === 'function') { var oLoad = loadView; loadView = function () { try { ensureAliases(); } catch (e) { /* the views stay as registered */ } return oLoad.apply(this, arguments); }; }
  (function css() {
    if (document.getElementById('nbt-css')) return; var st = document.createElement('style'); st.id = 'nbt-css';
    st.textContent = '.nbt-tabs{display:flex;gap:2px;margin:0 0 14px;border-bottom:1px solid var(--border,#e2ddd6)}.nbt-tab{background:none;border:1px solid transparent;border-bottom:none;border-radius:6px 6px 0 0;padding:6px 16px;font:inherit;font-size:13px;font-weight:600;color:var(--muted,#7a7368);cursor:pointer;margin-bottom:-1px}' +
      '.nbt-tab:hover{background:var(--surface2,#f0ede8)}.nbt-tab.on{background:var(--surface,#fff);color:var(--accent,#3d6b4f);border-color:var(--border,#e2ddd6);padding-bottom:7px}@media (max-width:640px){.nbt-tab{min-height:38px;padding:8px 18px}}';
    document.head.appendChild(st);
  })();
})();
/* END (notebook-timeline) */

/* BEGIN (project-export) */
(function () {
  if (typeof renderNotebookBook !== 'function') { if (window.console) console.warn('project-export: not installed, renderNotebookBook was not found'); return; }
  /* An "Export" button in the header of an open project book (next to DELETE). It opens a small dialog and downloads GET /api/project-export (features/project_export):
     everything the app holds about the project as one file for an LLM: the tagged notebook blocks (Workflow, and optionally Analysis and Planning), the protocols that were run
     with their steps and each run's ticks and deviations, older entries, and the project's DNA (details, features, sequences as chosen). Formats: text, PDF, zip (text + .gb files). */
  function E(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function T(m, bad) { if (typeof toast === 'function') toast(m, !!bad); }
  function pref(k, d) { try { return localStorage.getItem('pe_' + k) || d; } catch (e) { return d; } }
  function save(k, v) { try { localStorage.setItem('pe_' + k, v); } catch (e) { /* kept for this visit */ } }
  function close() { var o = document.getElementById('pe-ov'); if (o) o.remove(); document.removeEventListener('keydown', onKey); }
  function onKey(e) { if (e.key === 'Escape') close(); }
  window._peClose = close;
  window._peOpen = function () {
    var name = S.nbBook; if (!name) return; close();
    var fmt = pref('fmt', 'txt'), seq = pref('seq', 'short'), ex = pref('tabs', '1') === '1';
    var ov = document.createElement('div'); ov.id = 'pe-ov'; ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true'); ov.setAttribute('aria-label', 'Export project for an LLM');
    ov.style.cssText = 'position:fixed;inset:0;background:rgba(40,34,28,.45);z-index:4000;display:flex;align-items:center;justify-content:center;padding:12px';
    var radio = function (g, v, lab, cur, hint) { return '<label style="display:flex;gap:8px;align-items:baseline;margin:3px 0;font-size:13px;cursor:pointer"><input type="radio" name="pe-' + g + '" value="' + v + '"' + (cur === v ? ' checked' : '') + '><span>' + lab + (hint ? ' <span style="color:#8a7f72;font-size:11.5px">' + hint + '</span>' : '') + '</span></label>'; };
    ov.innerHTML = '<div style="background:#fff;border:1px solid #d5cec0;border-radius:8px;width:min(460px,100%);max-height:94vh;overflow:auto;padding:16px 18px;box-shadow:0 12px 40px rgba(0,0,0,.25)">' +
      '<div style="font-size:15px;font-weight:600;color:#4a4139;margin-bottom:2px">Export for an LLM</div><div style="font-size:12px;color:#8a7f72;margin-bottom:12px">' + E(name) + ': the notebook blocks, protocols run (with their steps) and the project\u2019s DNA, in one file.</div>' +
      '<div style="font-size:11px;color:#6a5f52;margin-top:6px">File</div>' + radio('fmt', 'txt', 'Text (.txt)', fmt, 'easiest to paste or attach') + radio('fmt', 'pdf', 'PDF', fmt, 'same content') + radio('fmt', 'zip', 'Zip: text + the .gb files', fmt, 'for tools that read GenBank') +
      '<div style="font-size:11px;color:#6a5f52;margin-top:10px">DNA sequences</div>' + radio('seq', 'none', 'Details only', seq, 'names, use, length, features') + radio('seq', 'short', 'Short sequences', seq, 'up to 3000 bp') + radio('seq', 'all', 'All sequences', seq, 'long: uses many tokens') +
      '<label style="display:flex;gap:8px;align-items:center;margin-top:10px;font-size:13px;cursor:pointer"><input type="checkbox" id="pe-tabs"' + (ex ? ' checked' : '') + '> Include tagged blocks from the Analysis and Planning tabs</label>' +
      '<div id="pe-msg" style="font-size:12px;color:#8a7f72;min-height:16px;margin-top:10px" aria-live="polite"></div>' +
      '<div style="display:flex;gap:8px;justify-content:flex-end;margin-top:8px"><button type="button" class="btn" onclick="_peClose()">Cancel</button><button type="button" class="btn" id="pe-go" style="background:#5b7a5e;color:#fff;border-color:#5b7a5e" onclick="_peGo()">Download</button></div></div>';
    document.body.appendChild(ov); document.addEventListener('keydown', onKey); ov.addEventListener('mousedown', function (e) { if (e.target === ov) close(); });
  };
  window._peGo = async function () {
    var name = S.nbBook, g = function (n) { var r = document.querySelector('input[name="pe-' + n + '"]:checked'); return r ? r.value : ''; };
    var fmt = g('fmt') || 'txt', seq = g('seq') || 'short', ex = document.getElementById('pe-tabs').checked ? 1 : 0, btn = document.getElementById('pe-go'), msg = document.getElementById('pe-msg');
    save('fmt', fmt); save('seq', seq); save('tabs', ex ? '1' : '0'); btn.disabled = true; msg.textContent = 'Collecting the project\u2026';
    try {
      var r = await fetch('/api/project-export?project=' + encodeURIComponent(name) + '&format=' + fmt + '&sequences=' + seq + '&extra_tabs=' + ex);
      if (!r.ok) { var d = null; try { d = await r.json(); } catch (e) { /* not JSON */ } throw new Error((d && d.detail) || ('The server answered ' + r.status)); }
      var cd = r.headers.get('Content-Disposition') || '', m = /filename\*=UTF-8''([^;]+)/.exec(cd) || /filename="([^"]+)"/.exec(cd), fn = m ? decodeURIComponent(m[1]) : 'project_context.' + fmt;
      var blob = await r.blob(), url = URL.createObjectURL(blob), a = document.createElement('a'); a.href = url; a.download = fn; document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
      T('Exported ' + fn + ' (' + Math.max(1, Math.round(blob.size / 1024)) + ' KB)'); close();
    } catch (e) { msg.style.color = '#b0412f'; msg.textContent = 'Export failed: ' + (e.message || e); btn.disabled = false; }
  };
  var oBook = renderNotebookBook;
  renderNotebookBook = async function () {
    var r = await oBook.apply(this, arguments);
    try {
      var hdr = document.querySelector('.nb-page-list-hdr');
      if (hdr && !document.getElementById('nb-export-btn')) {
        var b = document.createElement('button'); b.id = 'nb-export-btn'; b.type = 'button'; b.textContent = 'EXPORT'; b.title = 'Download everything about this project as one file for an LLM';
        b.className = 'nb-delete-btn'; b.style.color = '#3d5a3f'; b.onclick = window._peOpen;
        var del = document.getElementById('nb-del-book-btn'); if (del) hdr.insertBefore(b, del); else hdr.appendChild(b);
      }
    } catch (e) { /* the book works without the button */ }
    return r;
  };
})();
/* END (project-export) */
