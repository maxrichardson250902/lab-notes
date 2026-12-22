// ── Enrichment ───────────────────────────────────────────────────────────────
let _enrichPollTimer=null;

function _enrichRemoveBanner(){
  var b=document.getElementById('enrich-model-banner');
  if(b) b.remove();
}

async function _enrichRefreshBannerGating(){
  var startBtn=document.getElementById('enrich-start-btn');
  if(!startBtn) return;
  try{
    var r=await fetch('/api/llm/status');
    if(!r.ok) return;
    var s=await r.json();
    startBtn.disabled = !(s && s.host_up === true);
  }catch(e){}
}

async function _enrichModelAction(action, btn){
  if(btn) btn.disabled=true;
  try{
    var resp=await fetch('/api/llm/'+action,{
      method:'POST',
      headers:{'Content-Type':'application/json'},
      body:'{}'
    });
    var data=null;
    try{ data=await resp.json(); }catch(e){ data=null; }
    if(!resp.ok){
      toast((data && data.reason) || ('Request failed (HTTP '+resp.status+')'), true);
    }else if(action==='wake'){
      toast('Wake requested \u2014 workstation waking...');
    }else{
      toast('Model start requested \u2014 this can take minutes...');
    }
  }catch(e){
    toast('Request failed: '+e.message, true);
  }
  setTimeout(_enrichRefreshBannerGating, 3000);
  _enrichRefreshBannerGating();
}

function _enrichShowModelBanner(reason){
  _enrichRemoveBanner();
  var btn=document.getElementById('enrich-btn');
  if(!btn || !btn.parentNode) return;
  var banner=document.createElement('div');
  banner.id='enrich-model-banner';
  banner.style.cssText='margin-top:8px;padding:10px 12px;border:1px solid var(--amber,#c79a3b);border-radius:6px;font-size:.8rem;';
  var msg=document.createElement('div');
  msg.textContent='Model unavailable \u2014 '+reason;
  banner.appendChild(msg);
  var row=document.createElement('div');
  row.style.cssText='display:flex;gap:8px;margin-top:8px;';
  var wakeBtn=document.createElement('button');
  wakeBtn.className='btn';
  wakeBtn.textContent='Wake workstation';
  wakeBtn.addEventListener('click', function(){ _enrichModelAction('wake', wakeBtn); });
  var startBtn=document.createElement('button');
  startBtn.className='btn primary';
  startBtn.id='enrich-start-btn';
  startBtn.textContent='Start model';
  startBtn.disabled=true;
  startBtn.addEventListener('click', function(){ _enrichModelAction('llm-start', startBtn); });
  row.appendChild(wakeBtn);
  row.appendChild(startBtn);
  banner.appendChild(row);
  btn.parentNode.insertBefore(banner, btn.nextSibling);
  _enrichRefreshBannerGating();
}

async function triggerEnrichment(){
  var btn=document.getElementById('enrich-btn');
  var icon=document.getElementById('enrich-icon');
  var label=document.getElementById('enrich-label');
  _enrichRemoveBanner();
  try{
    var resp=await fetch('/api/enrich',{method:'POST'});
    if(!resp.ok) throw new Error('Enrich endpoint not available');
    btn.style.borderColor='var(--amber)';
    btn.style.color='var(--amber)';
    icon.style.animation='spin .8s linear infinite';
    label.textContent='Running...';
    toast('Enrichment started');
    if(_enrichPollTimer) clearInterval(_enrichPollTimer);
    _enrichPollTimer=setInterval(async function(){
      try{
        var sr=await fetch('/api/enrich-status');
        if(!sr.ok)return;
        var s=await sr.json();
        var logs=s.recent_log||[];
        if(logs.length) label.textContent=logs[logs.length-1].replace(/^\[[\d:]+\] /,'').slice(0,25)+'...';
        if(!s.enrichment_running){
          clearInterval(_enrichPollTimer);
          _enrichPollTimer=null;
          btn.style.borderColor='var(--accent)';
          btn.style.color='var(--accent)';
          icon.style.animation='';
          icon.innerHTML='&#10003;';
          label.textContent='Done';
          if(s.error){
            toast('Model unavailable: '+s.error, true);
            _enrichShowModelBanner(s.error);
          }else{
            toast('Enrichment complete');
          }
          await load();
          setTimeout(function(){
            btn.style.borderColor='var(--border2)';
            btn.style.color='var(--muted)';
            icon.innerHTML='&#9881;';
            label.textContent='Enrich';
          },3000);
        }
      }catch(e){}
    },5000);
  }catch(e){
    toast('Could not start enrichment: '+e.message,true);
  }
}

// ── CSV ───────────────────────────────────────────────────────────────
boot();
