(() => {
  'use strict';
  let hooks,user=null,providers=[],busy=0,online=true,error='',wonDays=[],offset=0;
  const redirect=new URLSearchParams(location.search);
  const day=()=>new Date(Date.now()+offset).toISOString().slice(0,10);
  const read=k=>{try{return JSON.parse(localStorage.getItem(k))||{}}catch{return {}}};
  const refresh=()=>globalThis.P99Cloud?.refresh();
  const allowed=k=>/^campaign-(?:[1-9]|1[0-5])$/.test(k)||k==='daily-'+day();
  const notify=msg=>hooks?.tell(msg,4000);
  function stats(records){
    const games=Object.entries(records).filter(([k,r])=>k.startsWith('campaign-')&&r?.length);
    const wins=games.filter(([,rows])=>rows.some(r=>r.win));
    const days=new Set(wonDays);
    for(const [key,rows] of Object.entries(records))if(key.startsWith('daily-')&&rows.some(v=>v.win))days.add(key.slice(6));
    let prev=-Infinity,chain=0,best=0;
    for(const date of [...days].sort()){
      const t=Date.parse(date)/86400000;
      chain=t===prev+1?chain+1:1;best=Math.max(chain,best);prev=t
    }
    const streak=prev>=Date.parse(day())/86400000-1?chain:0;
    const achievements=[
      ['first','On call','Clear your first campaign mission.',wins.length>=1],
      ['perfect','Zero drops','Clear a mission without a single failed request.',wins.some(([,rs])=>rs.some(r=>r.win&&r.failed===0))],
      ['fast','Under 100','Win with worst P99 below 100 ms.',wins.some(([,rs])=>rs.some(r=>r.win&&r.worst<100))],
      ['clear','Shift lead','Clear five campaign missions.',wins.length>=5],
      ['daily','Daily duty','Beat a daily challenge.',days.size>0],
      ['streak','Three in a row','Win on three consecutive UTC days.',best>=3],
      ['final','All systems go','Clear all 15 missions.',wins.length===15]
    ].map(([id,title,description,unlocked])=>({id,title,description,unlocked}));
    return {cleared:wins.length,streak,bestStreak:best,total:games.reduce((v,[,rs])=>v+rs[0].score,0),achievements}
  }
  function guestRuns(){
    if(!user||!hooks)return [];
    const guest=read('p99.1.records'),runs=read('p99.1.runs');
    return Object.keys(guest).filter(k=>allowed(k)&&runs[k]&&guest[k]?.[0]?.score>(hooks.records()[k]?.[0]?.score??-1)).map(k=>[k,runs[k]])
  }
  function state(){
    return {user,providers,busy:busy>0,online,error,guestCount:guestRuns().length,stats:stats(hooks?.records()||{})}
  }
  async function api(path,body){
    let res;
    try{
      res=await fetch('/api/'+path,{method:body?'POST':'GET',credentials:'same-origin',cache:'no-store',
        headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(20000)});
    }catch{
      online=false;
      throw new Error('Connection lost. Your local runs are saved. Retry when online.')
    }
    online=true;
    const data=await res.json().catch(()=>null);
    if(!data||!res.ok)throw new Error(data?.error||'Cannot reach P99. Try again shortly.');
    return data
  }
  function track(fn){
    busy++;refresh();
    return Promise.resolve().then(fn).finally(()=>{busy--;refresh()})
  }
  function changeUser(value){
    user=value;wonDays=[];hooks.switchAccount(value?.id);error=''
  }
  function enableAnalytics(token){
    if(!token||document.getElementById('cf-beacon'))return;
    const s=document.createElement('script');s.id='cf-beacon';s.src='https://static.cloudflareinsights.com/beacon.min.js';
    s.dataset.cfBeacon=JSON.stringify({token});s.defer=true;document.head.append(s)
  }
  async function submit(account,key,frames){
    if(!account||user?.id!==account)return;
    const {run}=await api('runs',{account,key,frames});
    if(user?.id===account){
      hooks.merge(run);
      if(run.win&&key.startsWith('daily-'))wonDays=[...new Set([...wonDays,key.slice(6)])]
    }
  }
  async function load(){
    const info=await api('me');
    providers=info.providers;enableAnalytics(info.analytics);
    if(info.today!==day())offset=Date.parse(info.today)-Date.parse(new Date().toISOString().slice(0,10));
    changeUser(info.user);
    if(!user)return;
    const id=user.id;
    wonDays=info.days;
    for(const row of info.runs)hooks.merge(row);
    // Retry better runs from this player's own local namespace. Guests require an explicit import.
    for(const [key,frames] of Object.entries(hooks.runs())){
      if(!allowed(key))continue;
      const remote=info.runs.find(r=>r.key===key), local=hooks.records()[key]?.[0];
      if(local&&(!remote||local.score>remote.score))await submit(id,key,frames)
    }
  }
  async function retry(){
    try{await track(load)}
    catch(err){error=err.message;refresh();throw err}
  }
  function finished(key,result,frames){
    refresh();
    if(!user||!result.best||!frames)return;
    if(!allowed(key)){error='The daily challenge rolled over. Open today’s challenge to compete.';refresh();return}
    const account=user.id;
    track(async()=>{await submit(account,key,frames)}).catch(err=>{error=err.message;refresh()})
  }
  async function passkey(kind){
    return track(async()=>{
      const optionsJSON=await api('passkey/options',{kind});
      let response;
      try{
        response=await (kind==='register'?Passkeys.startRegistration({optionsJSON}):Passkeys.startAuthentication({optionsJSON}));
      }catch(err){
        throw new Error(err.name==='NotAllowedError'?'The passkey request was dismissed or timed out.':'Could not use this passkey. Try another device or browser.')
      }
      await api('passkey/verify',{kind,response});await load()
    })
  }
  async function logout(){
    return track(async()=>{await api('logout',{});changeUser(null)})
  }
  async function removeAccount(){
    const id=user.id;
    return track(async()=>{
      await api('delete',{account:id,confirm:'delete'});
      for(const k of ['last','sound','runs','records'])try{localStorage.removeItem('p99.user.'+id+'.'+k)}catch{}
      changeUser(null)
    })
  }
  async function rename(name){
    return track(async()=>{user=(await api('name',{account:user.id,name})).user})
  }
  async function importGuest(){
    const id=user.id;
    return track(async()=>{for(const [k,frames] of guestRuns())await submit(id,k,frames)})
  }
  async function ranks(key){
    return (await api('leaderboard?key='+encodeURIComponent(key))).rows
  }
  function init(apiHooks){
    hooks=apiHooks;
    retry().then(()=>{
      if(redirect.has('auth_error'))notify('Sign-in did not complete. Please try again.');
      else if(redirect.has('signedin')&&user)notify('Signed in as '+user.name+'.')
    }).catch(()=>{});
    addEventListener('online',()=>retry().catch(()=>{}));
    addEventListener('offline',()=>{online=false;refresh()});
  }
  globalThis.P99Sync={init,state,finished,day,retry,passkey,rename,importGuest,ranks,logout,removeAccount};
})();
