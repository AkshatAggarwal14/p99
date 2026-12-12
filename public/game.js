(() => {
'use strict';
const $ = id=>document.getElementById(id);
const E=P99Engine, levels=P99Levels, art=P99Art, C=E.catalog;
const clone=obj=>JSON.parse(JSON.stringify(obj)), fmt=v=>v.toLocaleString('en-US'), pad=v=>String(v).padStart(2,'0');
const clamp=(n,a,b)=>Math.min(b,Math.max(n,a)), time=t=>pad(Math.floor(t/60))+':'+pad(t%60);
const colors={gateway:'#48edda',lb:'#b88aff',app:'#5a97ff',db:'#39ecff',cache:'#ffb23d',queue:'#ff7fb0',replica:'#62fbce'};
const parts=['lb','app','cache','db','replica','queue'];
let mode='campaign', level, net, sim, history, logs, undo=[], redo=[], serial=0, running=false, replay=false;
let tool='move', startNode=null, selected=null, drag=null, nextTick, speed=1, zoom=1, pan={x:0,y:0}, auto=true;
let storageOK=true, sound=true, audio, toastTimer, peakCost, lastResult, layoutHash, refs={}, measured={};
const board=$('board'), dialog=$('modal');
let day=new Date().toISOString().slice(0,10);
let space='p99.1.';
const read=(k,f)=>{try{return JSON.parse(localStorage.getItem(space+k))??f}catch{return f}};
function save(k,v){try{localStorage.setItem(space+k,JSON.stringify(v))}catch{if(storageOK)tell('Local storage is unavailable. Scores will last for this session.');storageOK=false}}
let records=read('records',{}), bestRuns=read('runs',{}), lastLevel=Number(read('last',1))||1;
sound=read('sound',true);
let sandboxSettings={peak:3200,writes:30,duration:90,event:'none'};
const key=()=>mode==='daily'?'daily-'+day:mode==='sandbox'?'sandbox':'campaign-'+level.id;
const tone=(hz,duration=.08,volume=.036,delay=0)=>{
  if(!sound)return;
  try{
    audio=audio||new (window.AudioContext||window.webkitAudioContext)();
    if(audio.state==='suspended')audio.resume();
    const osc=audio.createOscillator(), amp=audio.createGain(), at=audio.currentTime+delay;
    osc.type='triangle';osc.frequency.value=hz;
    amp.gain.setValueAtTime(.0001,at);amp.gain.exponentialRampToValueAtTime(volume,at+.009);
    amp.gain.exponentialRampToValueAtTime(.0001,at+duration);
    osc.connect(amp).connect(audio.destination);osc.start(at);osc.stop(at+duration+.02)
  }catch{}
};
function ping(f=440){tone(f);tone(f*1.5,.12,.03,.06)}
function tell(msg,ms=2300){
  clearTimeout(toastTimer);$('notice').textContent=msg;$('notice').classList.add('visible');
  toastTimer=setTimeout(()=>$('notice').classList.remove('visible'),ms)
}
function log(msg,color='soft'){
  logs.push({t:sim.t,msg,color});drawLog();
}
function logHTML(items){
  return items.slice().reverse().map(l=>'<div class="log"><time>'+time(l.t)+'</time><b class="dot" style="color:var(--'+l.color+')"></b><span>'+l.msg+'</span></div>').join('')
}
function drawLog(){$('feed').innerHTML=logHTML(logs.slice(-50));$('feed').scrollTop=0}
function initLevel(item,kind='campaign',initialNet){
  pause(); if(dialog.open) dialog.close();
  mode=kind; level=item; net=clone(initialNet||level.start);serial=20;
  if(kind==='campaign'){lastLevel=item.id;save('last',lastLevel)}
  sim=E.create(level,net); history=[];logs=[];undo=[];redo=[];lastResult=null;replay=false;peakCost=0;
  zoom=1;pan={x:0,y:0};$('notice').classList.remove('visible');$('hintText').hidden=true;
  $('nav').querySelectorAll('button').forEach(b=>b.classList.toggle('active',b.dataset.mode===kind));
  paintSky($('sky'),kind==='campaign'?level.id-1:kind==='daily'?Number(day.slice(-2)):2);
  const sandbox=kind==='sandbox';
  $('missionList').innerHTML=(sandbox?ico('settings')+'Sandbox settings':kind==='daily'?ico('calendar')+day+' UTC':ico('flag')+'Mission '+pad(level.id)+' / 15')+ico('down');
  $('missionList').setAttribute('aria-label',sandbox?'Sandbox settings':kind==='daily'?'Daily challenge details':'Select mission');
  $('title').textContent=level.title;$('brief').textContent=level.brief;
  let d=level.id<=4?1:level.id<=9?2:3;
  $('difficulty').style.color=['','var(--green)','var(--gold)','var(--red)'][d];
  $('difficulty').innerHTML=sandbox?'': [1,2,3].map(i=>'<b style="height:'+(i*3+2)+'px;opacity:'+(i>d?.25:1)+'"></b>').join('')+['','Easy','Medium','Hard'][d];
  $('hint').setAttribute('aria-expanded','false');$('hintText').textContent=level.hint;$('hint').innerHTML=sandbox?ico('settings')+'Edit traffic'+ico('right'):ico('bulb')+'Show hint'+ico('down');
  $('goals').innerHTML='<h2>Objectives</h2>'+[['pulse','P99 latency','≤ '+level.latency+' ms','latencyGoal'],['alert','Error rate','≤ '+level.errors+'%','errorGoal'],['time','Healthy time','','timeGoal']].map(([icon,name,value,id])=>'<div class="goal">'+ico(icon)+name+'<strong id="'+id+'">'+value+'</strong></div>').join('')+'<div class="meter"><b id="healthBar"></b></div>';
  $('scrub').max=level.duration;$('end').textContent=time(level.duration);
  $('ticks').innerHTML=level.events.map(e=>'<i style="left:'+e.at*100/level.duration+'%"></i>').join('');
  log('Network online. '+net.nodes.length+' components ready.','green');
  log('Traffic forecast peaks at '+fmt(Math.max(...level.traffic.map(p=>p[1])))+' req/s.','blue');
  if(level.events.length)log(time(level.events[0].at)+' · '+level.events[0].text+'.','gold');
  record();choose('move');layoutHash='';render();resize();
}
function record(){
  history.length=sim.t+1;
  history[sim.t]={net:clone(net),sim:clone(sim),logs:logs.length,peakCost};
}
function restore(t,quiet=false){
  const f=history[clamp(t,0,history.length-1)];if(!f)return;
  sim=clone(f.sim);net=clone(f.net);peakCost=f.peakCost;undo=[];redo=[];
  select(null);startNode=null;
  $('feed').innerHTML=logHTML(logs.slice(0,f.logs));
  if(!quiet)render()
}
function branch(){
  if(sim.t<history.length-1)logs.length=history[sim.t].logs;
  history.length=sim.t+1;replay=false;lastResult=null
}
function daily(){day=P99Sync.day();return P99Rules.daily(levels,day)}
function sandbox(){
  const {peak,writes,duration,event}=sandboxSettings;
  let lv=clone(levels[0]);
  Object.assign(lv,{id:0,title:'Sandbox',brief:'Build freely. Tune the traffic mix and inject a failure to see how your design holds up.',budget:3000,duration,goal:Math.floor(duration*.9),writes:writes/100,traffic:[[0,Math.min(300,peak)],[Math.floor(duration*.5),peak],[duration,peak]]});
  if(event!=='none')lv.events=[{type:event==='cache'?'flush':'outage',at:Math.floor(duration*.4),end:Math.floor(duration*.7),target:event,text:event==='cache'?'Cache bypass':C[event].name+' outage'}];
  return lv
}
function changeMode(kind){
  if(kind===mode){
    if(kind==='campaign')missions();else if(kind==='sandbox')settings();else dailyDetails();
    return
  }
  guard(()=>initLevel(kind==='daily'?daily():kind==='sandbox'?sandbox():levels[lastLevel-1],kind))
}
function changed(){return sim.t<level.duration&&(sim.t>0||JSON.stringify(net)!==JSON.stringify(level.start))}
function guard(action){
  if(!changed()){action();return}
  openDialog('Leave this run?','<p class="copy">Your current network and timeline will be reset. Your saved scores will be kept.</p><div class="actions"><button class="secondary" data-close>Cancel</button><button class="primary" id="confirm">Continue</button></div>');
  $('confirm').onclick=action
}
const metrics=[
  ['traffic','Traffic','blue','rps','req/s'],['pulse','P99 latency','violet','p99','ms'],['alert','Error rate','red','errors','%'],['wallet','Budget','gold','cost','']
];
$('metrics').innerHTML=metrics.map(([icon,label,color,id,unit])=>'<div class="metric" style="--color:var(--'+color+')"><div class="label">'+ico(icon)+label+'</div><div class="value"><span id="'+id+'"></span><small id="'+id+'Unit">'+unit+'</small></div>'+(id==='cost'?'<div id="budgetMeter" class="meter"><b></b></div>':'<svg id="spark'+id+'" class="spark" viewBox="0 0 80 32" preserveAspectRatio="none" aria-hidden="true"></svg>')+'</div>').join('');
function spark(id,arr){
  let low=Math.min(...arr), high=Math.max(...arr);
  if(high-low<1){low-=.5;high+=.5}
  const pts=arr.map((v,i)=>[i*78/(arr.length-1),26-21*(v-low)/(high-low)]);
  const path='M'+pts.map(([x,y])=>x.toFixed(1)+' '+y.toFixed(1)).join(' L');
  $('spark'+id).innerHTML='<defs><linearGradient id="g'+id+'" x1="0" y1="0" x2="0" y2="1"><stop stop-color="var(--color)" stop-opacity=".26"/><stop offset="1" stop-color="var(--color)" stop-opacity="0"/></linearGradient></defs><path d="'+path+' L78 32 L0 32Z" fill="url(#g'+id+')"/><path d="'+path+'" stroke="var(--color)" stroke-width="1.8" stroke-linejoin="round" fill="none"/><circle cx="78" cy="'+pts.at(-1)[1]+'" r="2.4" fill="var(--color)"/>'
}
function drawMetrics(){
  const c=E.cost(net);
  $('rps').closest('.metric').classList.toggle('long',sim.rps>=1000);
  $('cost').closest('.metric').classList.toggle('long',level.budget>=1000);
  $('rps').textContent=fmt(sim.rps);$('p99').textContent=fmt(sim.p99);
  $('errors').textContent=sim.errors.toFixed(sim.errors<10?2:1);
  $('cost').textContent='$'+fmt(c);$('costUnit').textContent='/ $'+fmt(level.budget);
  $('budgetMeter').firstElementChild.style.width=c/level.budget*100+'%';
  for(const [id,limit,dom] of [['p99',level.latency,'latencyGoal'],['errors',level.errors,'errorGoal']]){
    $(id).parentElement.classList.toggle('critical',sim[id]>limit);$(dom).classList.toggle('red',sim[id]>limit)
  }
  // A pre-flight trace is an actual dry run of this topology. Once live, show history.
  let samples;
  if(!sim.t){
    let s=clone(sim);samples=[clone(s)];
    for(let i=1;i<=30;i++){E.step(s,level,net);samples.push({rps:s.rps,p99:s.p99,errors:s.errors})}
  }else{
    samples=history.slice(Math.max(0,sim.t-29),sim.t).map(f=>f.sim).concat(sim)
  }
  for(const id of ['rps','p99','errors']){
    spark(id,samples.map(s=>s[id]));
    $('spark'+id).parentElement.title=sim.t?'Recent values from this run':'Forecast for the first 30 seconds with this network'
  }
  $('timeGoal').textContent=sim.good>=level.goal?'✓ '+sim.good+' s':sim.good+' / '+level.goal+' s';
  $('smallTitle').textContent=level.title;
  $('smallGoal').textContent=sim.good>=level.goal?'✓ Healthy '+sim.good+' s':'Healthy '+sim.good+' / '+level.goal+' s';
  $('timeGoal').style.color=sim.good>=level.goal?'var(--green)':'';
  $('healthBar').style.width=clamp(100*sim.good/level.goal,0,100)+'%';
  $('now').textContent=time(sim.t);$('scrub').value=sim.t;
  $('played').style.width=$('thumb').style.left=sim.t/level.duration*100+'%';
  $('undo').disabled=undo.length===0||sim.t===level.duration||replay;
  $('redo').disabled=redo.length===0||sim.t===level.duration||replay;
  for(let b of $('rack').children)b.classList.toggle('locked',C[b.dataset.part].cost+c>level.budget);
  updateStatus()
}
function updateStatus(){
  const done=sim.t===level.duration, healthy=sim.errors<=level.errors&&sim.p99<=level.latency;
  let status=done?'Run complete':replay?'Replay':running?healthy?'Running':'Degraded':sim.t?'Paused':'Build mode';
  let symbol=done?'trophy':running?'pause':'play';
  $('play').innerHTML=ico(symbol)+(done?'Results':running?'Pause':sim.t?'Resume':'Start');
  $('status').innerHTML='<b style="color:var(--'+(done||replay?'blue':!healthy?'red':running?'green':'accent')+')"></b>'+status;
  $('scrub').setAttribute('aria-valuetext',time(sim.t));
  $('scrub').title='Rewind to an earlier second · '+time(history.length-1)+' recorded'
}
function render(){drawMetrics();network();if(selected)inspect()}
function pause(){running=false;clearTimeout(nextTick);if(sim){updateStatus();if(sim.t)$('wires').pauseAnimations?.()}}
function schedule(){clearTimeout(nextTick);if(running)nextTick=setTimeout(tick,1000/speed)}
function play(){
  if(sim.t===level.duration){resultDialog();return}
  if(running){pause();tone(370);return}
  if(!replay)branch();running=true;$('wires').unpauseAnimations?.();ping(520);choose('move');updateStatus();schedule()
}
function tick(){
  if(!running)return;
  if(replay){
    restore(sim.t+1);
    if(sim.t>=level.duration){pause();replay=false;resultDialog();return}
    schedule();return
  }
  const prev=sim.errors<=level.errors&&sim.p99<=level.latency, oldGood=sim.good;
  if(sim.t===0)log('Simulation started.','green');
  E.step(sim,level,net);
  for(const e of level.events){
    if(sim.t===e.at){log(e.text+'.','gold');tone(240,.2)}
    if(sim.t===e.end)log(({writes:'Traffic mix back to normal',flush:'Cache bypass ended',degrade:C[e.target].name+' capacity restored',outage:C[e.target].name+' back online'})[e.type]+'.','green')
  }
  const good=sim.good>oldGood;
  if(!good&&(prev||sim.t===1)){
    const bottleneck=net.nodes.find(n=>sim.stats[n.id].util>=.99&&!sim.stats[n.id].down);
    log(bottleneck?C[bottleneck.type].name+' saturated.':sim.errors>level.errors?'Too many requests failed.':'Latency target missed.','red');tone(145,.38,.06)
  }
  if(good&&!prev)log('Back within both targets.','green');
  if(good&&sim.good===level.goal)log('Healthy time target met!','green');
  if(sim.t%15===0&&sim.t<level.duration)log(fmt(sim.rps)+' req/s · '+Math.round(100*sim.writes)+'% writes.','blue');
  peakCost=Math.max(peakCost,E.cost(net));record();render();
  if(sim.t===level.duration){
    pause();finish();return
  }
  schedule()
}
function choose(which){
  tool=which;startNode=null;select(null);board.dataset.tool=tool;
  document.querySelectorAll('[data-tool]').forEach(b=>b.classList.toggle('active',b.dataset.tool===tool));
  $('notice').classList.remove('visible');
  if(tool==='link')tell('Click the source, then its destination.');
  if(tool==='remove')tell('Click a node or wire to remove it.');
  highlight()
}
function commit(before,msg,remember=true){
  branch();
  $('notice').classList.remove('visible');
  if(remember){undo.push(before);if(undo.length>80)undo.shift();redo=[]}
  E.preview(sim,level,net);if(msg)log(msg,'blue');record();render();
}
function editable(){
  if(sim.t>=level.duration){tell('Rewind or restart to edit this network.');return false}
  if(replay){pause();branch();tell('Replay paused. Your changes start a new timeline.')}
  return true
}
function revert(back){
  let from=back?undo:redo,to=back?redo:undo;
  if(!from.length||!editable())return;
  choose('move');const next=from.at(-1);
  if(net.nodes.some(n=>(sim.backlog[n.id]||0)>1e-7&&!next.nodes.some(m=>m.id===n.id))){tell('Drain queued writes before removing this queue.');return}
  to.push(clone(net));net=from.pop();commit(null,back?'Change undone.':'Change restored.',false);tone(300)
}
function arrange(){
  const group=(...types)=>net.nodes.filter(n=>types.includes(n.type));
  let cols=[group('gateway'),group('lb'),group('app'),group('cache','queue'),group('db','replica')].filter(v=>v.length);
  const positions={1:[500],2:[235,765],3:[140,500,860],4:[105,335,565,875],5:[86,274,470,674,894]};
  cols.forEach((col,i)=>col.forEach((n,j)=>{
    n.x=positions[cols.length][i];
    n.y=col.length===1?240:col.length===2?[129,351][j]:75+j*330/(col.length-1);
  }))
}
function linkNew(node){
  const hasLB=net.nodes.some(n=>n.type==='lb');
  if(node.type==='lb')net.edges=net.edges.filter(e=>!(get(e.from).type==='gateway'&&get(e.to).type==='app'));
  for(const a of net.nodes)for(const b of net.nodes){
    if(a!==node&&b!==node)continue;
    if(a.type==='gateway'&&b.type==='app'&&hasLB)continue;
    if(E.canLink(net,a.id,b.id))net.edges.push({from:a.id,to:b.id})
  }
}
function add(type,pos){
  if(!editable())return;
  let cost=C[type].cost, cash=level.budget-E.cost(net);
  if(cost>cash){tell('You need $'+(cost-cash)+' more. Remove a component for a full refund.');tone(180);return}
  const group=['db','replica'].includes(type)?['db','replica']:['cache','queue'].includes(type)?['cache','queue']:[type];
  if(net.nodes.filter(n=>group.includes(n.type)).length>=5){tell('This tier is full. It supports up to five components.');return}
  const before=clone(net);
  const node={id:type+'-'+(++serial),type,x:pos?.x||500,y:pos?.y||240};
  net.nodes.push(node);if(auto)linkNew(node);
  if(!pos)arrange();
  else if(tooClose(node))moveFree(node);
  choose('move');commit(before,C[type].name+' deployed · $'+cost+'.');ping(660);
  if(!auto)tell('Auto-link is off. Use Connect to wire your component.');
}
function get(id){return net.nodes.find(n=>n.id===id)}
function remove(id){
  if(!editable())return;
  const n=get(id);if(!n)return;
  if(n.type==='gateway'){tell('The gateway is the source of all traffic.');return}
  if((sim.backlog[id]||0)>1e-7){tell('Drain the queued writes before removing this component.');return}
  const before=clone(net);
  net.nodes=net.nodes.filter(n=>n.id!==id);net.edges=net.edges.filter(e=>e.from!==id&&e.to!==id);
  if(auto&&n.type==='lb'&&!net.nodes.some(n=>n.type==='lb')){
    const g=net.nodes.find(n=>n.type==='gateway');
    net.nodes.filter(n=>n.type==='app'&&E.canLink(net,g.id,n.id)).forEach(n=>net.edges.push({from:g.id,to:n.id}));
  }
  select(null);commit(before,C[n.type].name+' removed · $'+C[n.type].cost+' refunded.');tone(240)
}
function connect(id){
  if(!editable())return;
  if(!startNode){startNode=id;highlight();tell('Now click a highlighted destination.');return}
  if(startNode===id){startNode=null;highlight();return}
  if(!E.canLink(net,startNode,id)){tell('Invalid or existing connection. Choose a highlighted node.');return}
  const before=clone(net);net.edges.push({from:startNode,to:id});
  const msg=C[get(startNode).type].name+' linked to '+C[get(id).type].name+'.';
  startNode=null;commit(before,msg);ping(570);highlight()
}
function cut(a,b){
  if(!editable())return;
  const before=clone(net);net.edges=net.edges.filter(e=>e.from!==a||e.to!==b);
  commit(before,'Connection removed.');tone(260)
}
// Geometry lives in a fixed logical space. Nodes and wires scale with the board.
function resize(silent=false){
  if(!sim)return;
  const w=board.clientWidth,h=board.clientHeight;
  if(!w||!h)return;
  const counts={};
  net.nodes.forEach(n=>{counts[n.x]=(counts[n.x]||0)+1});
  const rows=Math.max(...Object.values(counts),2);
  const tiny=w<590,top=tiny?42:52,foot=tiny?27:33;
  const compact=rows>=4, cap=compact?18:tiny?26:rows>2?29:38;
  const budget=(h-top-foot)/rows;
  const size=clamp(Math.min(w*(tiny?.125:.103),(budget-cap-12)*1.17),tiny?30:34,rows>2?90:116);
  const full=h-top-foot-cap, mid=top+full/2;
  const range=Math.max(30,full/2-size*.42-4);
  const scaleY=rows>2?range/165:Math.min(range/119,full*.292/108);
  measured={w,h,size,mid,scaleY,tiny,rows,cap,top,foot,range};
  board.classList.toggle('dense',rows>=3);
  board.classList.toggle('compact',compact);
  board.style.setProperty('--nw',size+'px');board.style.setProperty('--nh',size*80/96+'px');
  board.style.setProperty('--label',clamp(Math.min(size*.2,w/66),tiny?9:10,rows>=3?12:14)+'px');
  board.style.setProperty('--grid',clamp(w/43,16,27)+'px');
  transform();if(!silent){layoutHash='';network()}
}
function transform(){
  let {w,h}=measured;
  pan.x=clamp(pan.x,-w*Math.max(0,zoom-.83)/2,w*Math.max(0,zoom-.83)/2);
  pan.y=clamp(pan.y,-h*Math.max(0,zoom-.83)/2,h*Math.max(0,zoom-.83)/2);
  $('world').style.transform='translate('+pan.x+'px,'+pan.y+'px) scale('+zoom+')';
  $('zoomText').textContent=Math.round(zoom*100)+'%';
  $('out').disabled=zoom<=.65;$('in').disabled=zoom>=1.8
}
function zoomBy(n){
  zoom=n?clamp(Math.round((zoom+n)*100)/100,.65,1.8):1;
  if(!n)pan={x:0,y:0};
  transform();select(null)
}
function point(n){return {x:n.x*measured.w/1000,y:measured.mid+clamp((n.y-240)*measured.scaleY,-measured.range,measured.range)}}
function logical(x,y){
  const r=$('world').getBoundingClientRect(),{w,h,size,mid,scaleY}=measured;
  const left=(x-r.left)/zoom,top=(y-r.top)/zoom;
  const offset=Math.max(size*.55,w<600?26:45), min=offset/w*1000;
  return {x:Math.round(clamp(left/w*1000,min,1000-min)),y:Math.round(clamp((top-mid)/scaleY+240,65,395))}
}
function tooClose(n){
  const p=point(n),sz=measured.size;
  return net.nodes.some(a=>{const q=point(a);return a!==n&&Math.abs(q.x-p.x)<sz*1.04&&Math.abs(q.y-p.y)<sz*.87+26})
}
function moveFree(n){
  let best=1e6,place=null;const {x,y}=n;
  for(let cy=70;cy<=390;cy+=20)for(let cx=65;cx<=935;cx+=20){
    n.x=cx;n.y=cy;let d=(cx-x)**2+(cy-y)**2;
    if(d<best&&!tooClose(n)){place={x:cx,y:cy};best=d}
  }
  if(place)Object.assign(n,place);else arrange()
}
function nodeName(n){
  const same=net.nodes.filter(a=>a.type===n.type);
  return C[n.type].name+(same.length>1?' '+(1+same.indexOf(n)):'')
}
function redrawNodes(){
  $('machines').innerHTML=net.nodes.map(n=>'<button class="node" data-id="'+n.id+'" aria-label="'+nodeName(n)+'" style="--tint:'+colors[n.type]+'"><div class="hardware">'+art[n.type]+'</div><div class="caption"><span>'+nodeName(n)+'</span><span class="usage"></span></div></button>').join('');
  refs={};
  for(let el of $('machines').children){
    refs[el.dataset.id]=el;
    el.onclick=e=>{if(e.detail===0)activateNode(el.dataset.id)};
  }
  highlight()
}
function network(){
  if(!measured.w)return;
  const hash=net.nodes.map(n=>n.id).join(',');
  if(layoutHash!==hash){resize(true);layoutHash=hash;redrawNodes()}
  for(let n of net.nodes){
    const el=refs[n.id],p=point(n),s=sim.stats[n.id];
    el.style.left=p.x+'px';el.style.top=p.y+'px';
    const pct=Math.round(s.util*100);
    const color=s.down||s.dropped||pct>=98?'red':pct>=80?'gold':'green';
    el.classList.toggle('offline',s.down);el.classList.toggle('warn',color==='red');
    let sub=s.down?'<span class="red">Offline</span>':!s.rps&&n.type!=='queue'?'Idle':n.type==='gateway'?fmt(s.rps)+' req/s':n.type==='queue'&&s.queue?fmt(s.queue)+' queued':'<span class="strip"><b style="background:var(--'+color+');width:'+Math.max(5,pct)+'%"></b></span>'+pct+'%';
    const usage=el.querySelector('.usage');if(usage.dataset.text!==sub){usage.dataset.text=sub;usage.innerHTML=sub}
  }
  drawWires()
}
let wireStamp='';
function roundedPath(points){
  const pts=points.filter((p,i)=>!i||Math.hypot(p.x-points[i-1].x,p.y-points[i-1].y)>0.1);
  let d='M'+pts[0].x+' '+pts[0].y;
  for(let j=1;j<pts.length-1;j++){
    const a=pts[j-1],b=pts[j],c=pts[j+1];
    const ab=Math.hypot(b.x-a.x,b.y-a.y),bc=Math.hypot(c.x-b.x,c.y-b.y);
    const r=Math.min(13,ab/2,bc/2);
    d+=' L'+(b.x+(a.x-b.x)*r/ab)+' '+(b.y+(a.y-b.y)*r/ab)+' Q'+b.x+' '+b.y+' '+(b.x+(c.x-b.x)*r/bc)+' '+(b.y+(c.y-b.y)*r/bc);
  }
  return d+' L'+pts.at(-1).x+' '+pts.at(-1).y
}
function drawWires(){
  const segments=net.edges.map((e,i)=>{
    const a=get(e.from),b=get(e.to),active=sim.flows[e.from+'>'+e.to]>0;
    const p=point(a),q=point(b),dx=q.x-p.x,dy=q.y-p.y,dir=Math.sign(dx)||1,v=Math.sign(dy)||1;
    // Short orthogonal bends with distinct rails for shared fan-out and fan-in.
    let mx=p.x+dx*.50;
    const middle=net.nodes.filter(n=>['cache','queue'].includes(n.type)&&n.x>a.x&&n.x<b.x).map(point).sort((a,b)=>a.y-b.y);
    let route;
    if(a.type==='app'&&['replica','db'].includes(b.type)&&middle.length){
      // Route direct storage traffic around the cache/queue tier.
      const {mid,cap,size}=measured;
      const isAbove=p.y<mid, height=size*.42;
      let y=p.y;
      if(middle.some(m=>p.y>m.y-height-9&&p.y<m.y+height+cap+7)){
        if(middle.length===1)y=isAbove||Math.abs(p.y-mid)<3?middle[0].y-height-13:middle[0].y+height+cap+8;
        else y=(middle[0].y+middle[1].y+cap)/2;
      }
      const l=p.x+dx*.27,r=q.x-dx*.27;
      route=roundedPath([p,{x:l,y:p.y},{x:l,y},{x:r,y},{x:r,y:q.y},q]);
    }else{
      route=roundedPath([p,{x:mx,y:p.y},{x:mx,y:q.y},q]);
    }
    let arrowX=q.x-dir*(measured.size*.53+7);
    let arrow= Math.abs(dx)>(measured.size+15)?'<path stroke="currentColor" stroke-width="2.2" fill="none" stroke-linecap="round" stroke-linejoin="round" d="M'+(arrowX-dir*5)+' '+(q.y-4)+'l'+(5*dir)+' 4l'+(-5*dir)+' 4"/>':'';
    const dots=clamp(Math.round((Math.abs(dx)+Math.abs(dy))/102),1,6);
    const motion=active&&!matchMedia('(prefers-reduced-motion: reduce)').matches?
      Array.from({length:dots},(_,j)=>'<rect class="packet" x="-3" y="-2" width="6" height="4" rx="1"><animateMotion rotate="auto" dur="'+(dots*.94)+'s" begin="-'+((j+i*.24)*.94).toFixed(2)+'s" repeatCount="indefinite" path="'+route+'"/></rect>').join(''):'';
    return '<g class="cable '+(active?'':'dead')+'"><path class="wire '+(active?'':'broken')+'" d="'+route+'"/>'+motion+arrow+'<path class="clickline" data-from="'+e.from+'" data-to="'+e.to+'" d="'+route+'"/></g>'
  }).join('');
  if(wireStamp!==segments){wireStamp=segments;$('wires').innerHTML=segments}
  if(sim.t&&!running)$('wires').pauseAnimations?.();else $('wires').unpauseAnimations?.()
}
function highlight(){
  for(const [id,el] of Object.entries(refs)){
    el.classList.toggle('inspect',selected===id);
    el.classList.toggle('source',startNode===id);
    el.classList.toggle('valid',!!startNode&&E.canLink(net,startNode,id))
  }
}
function select(id){
  selected=id;highlight();if(!id){$('inspector').hidden=true;return}
  inspect()
}
function inspect(){
  const node=get(selected);
  if(!node){select(null);return}
  const s=sim.stats[selected],entry=C[node.type],box=$('inspector');
  if(box.dataset.id!==selected||box.hidden){
    box.innerHTML='<div class="line"><h2>'+nodeName(node)+'</h2><button class="icon-btn" data-dismiss aria-label="Close">'+ico('close')+'</button></div><p class="copy">'+entry.description+'</p><div class="liveInfo"></div><div class="row"><button class="secondary" id="wireBtn">'+ico('route',15)+'Connect</button><button class="secondary" id="routesBtn">Routes</button>'+(node.type!=='gateway'?'<button class="icon-btn red" title="Remove and refund $'+entry.cost+'" aria-label="Remove" id="removeBtn">'+ico('trash',16)+'</button>':'')+'</div>';
    box.dataset.id=selected;box.hidden=false;
    box.querySelector('[data-dismiss]').onclick=()=>select(null);
    $('wireBtn').onclick=()=>{let id=selected;choose('link');connect(id)};
    $('routesBtn').onclick=()=>routes(selected);
    if($('removeBtn'))$('removeBtn').onclick=()=>remove(selected)
  }
  box.querySelector('.liveInfo').textContent=fmt(s.rps)+' / '+fmt(s.capacity)+' req/s'+(s.queue?' · '+fmt(s.queue)+' queued':s.hits?' · '+fmt(s.hits)+' hits':s.dropped?' · '+fmt(s.dropped)+' dropped':'');
  const p=refs[selected].getBoundingClientRect(),b=board.getBoundingClientRect();
  box.style.left=clamp(p.right-b.left+10+box.offsetWidth<b.width?p.right-b.left+10:p.left-b.left-box.offsetWidth-10,6,b.width-box.offsetWidth-6)+'px';
  box.style.top=clamp(p.top-b.top-26,6,b.height-box.offsetHeight-6)+'px'
}
function routes(id){
  const n=get(id),links=net.edges.filter(e=>e.from===id||e.to===id);
  if(!n)return;
  const list=links.map((e,i)=>'<div class="routeRow"><div>'+nodeName(get(e.from))+' → '+nodeName(get(e.to))+'<small>'+fmt(sim.flows[e.from+'>'+e.to]||0)+' req/s</small></div>'+(sim.t===level.duration?'':'<button class="icon-btn red" data-cut="'+i+'" aria-label="Remove connection">'+ico('trash',16)+'</button>')+'</div>').join('');
  openDialog(nodeName(n)+' routes',list||'<p class="copy">No connections. Use Connect to link a source to a destination.</p>');
  dialog.querySelectorAll('[data-cut]').forEach(b=>b.onclick=()=>{const {from,to}=links[Number(b.dataset.cut)];cut(from,to);routes(id)})
}
function activateNode(id){
  if(tool==='remove')remove(id);
  else if(tool==='link')connect(id);
  else select(selected===id?null:id)
}
function showTip(html,x,y){
  const tip=$('tip');tip.innerHTML=html;tip.hidden=false;
  tip.style.left=clamp(x-tip.offsetWidth/2,10,innerWidth-tip.offsetWidth-10)+'px';
  tip.style.top=(y-tip.offsetHeight-12>10?y-tip.offsetHeight-12:y+25)+'px'
}
function hideTip(){$('tip').hidden=true}
$('rack').innerHTML=parts.map((p,i)=>'<button class="part" data-part="'+p+'" aria-label="Add '+C[p].name+' for $'+C[p].cost+'"><span class="art">'+art[p]+'</span><span><b>'+C[p].name+'</b><small>$'+C[p].cost+'</small></span></button>').join('');
for(let b of $('rack').children){
  const p=b.dataset.part;
  b.onpointerenter=e=>{
    if(drag||e.pointerType==='touch')return;
    const r=b.getBoundingClientRect();showTip('<h2>'+C[p].name+' · $'+C[p].cost+'</h2><p>'+C[p].description+'</p><div>'+fmt(C[p].capacity)+' req/s capacity</div>',r.x+r.width/2,r.top)
  };
  b.onpointerleave=hideTip;
  b.onpointerdown=e=>{
    if(e.button!==0||!e.isPrimary)return;
    hideTip();e.preventDefault();b.setPointerCapture(e.pointerId);
    drag={type:'part',part:p,x:e.clientX,y:e.clientY,pointer:e.pointerId};
  };
  b.onclick=e=>{if(e.detail===0)add(p)}
}
board.onpointerdown=e=>{
  if(e.button!==0||!e.isPrimary||e.target.closest('.cluster,.boardFooter,#inspector'))return;
  hideTip();e.preventDefault();
  const node=e.target.closest('.node'),wire=e.target.closest('.clickline');
  if(wire){
    const {from,to}=wire.dataset;
    if(tool==='remove')cut(from,to);
    else tell(nodeName(get(from))+' → '+nodeName(get(to))+' · '+fmt(sim.flows[from+'>'+to]||0)+' req/s');
    return
  }
  if(!node){select(null);startNode=null;highlight()}
  const id=node?.dataset.id,p=id?point(get(id)):null,r=$('world').getBoundingClientRect();
  drag={type:node?'node':'pan',id,x:e.clientX,y:e.clientY,pan:{...pan},pointer:e.pointerId,dx:p?e.clientX-r.x-p.x*zoom:0,dy:p?e.clientY-r.y-p.y*zoom:0};
  board.setPointerCapture(e.pointerId)
};
window.addEventListener('pointermove',e=>{
  if(!drag||e.pointerId!==drag.pointer)return;
  const d=drag,x=e.clientX,y=e.clientY;
  if(!d.moved&&Math.hypot(x-d.x,y-d.y)<5)return;
  if(!d.moved){
    d.moved=true;select(null);
    if(d.type==='part'){
      d.ghost=document.createElement('div');d.ghost.className='ghost art';d.ghost.innerHTML=art[d.part];document.body.appendChild(d.ghost)
    }
    if(d.type==='node'&&tool==='move'){
      if(!editable()){drag=null;return}
      d.before=clone(net);d.resume=running;if(running)pause();
    }
  }
  if(d.type==='part'){d.ghost.style.left=x+'px';d.ghost.style.top=y+'px'}
  if(d.type==='node'&&tool==='move'&&get(d.id)&&d.before){
    Object.assign(get(d.id),logical(x-d.dx,y-d.dy));network()
  }
  if(d.type==='pan'){pan={x:d.pan.x+x-d.x,y:d.pan.y+y-d.y};transform()}
});
function drop(e){
  if(!drag||drag.pointer!==e.pointerId)return;
  const d=drag;drag=null;d.ghost?.remove();
  const r=board.getBoundingClientRect(),x=e.clientX,y=e.clientY;
  const cancel=e.type==='pointercancel';
  if(d.type==='part'&&!cancel){
    if(!d.moved)add(d.part);
    else if(x>=r.left&&x<=r.right&&y>=r.top&&y<=r.bottom)add(d.part,logical(x,y))
  }
  if(d.type==='node'&&get(d.id)){
    if(!cancel&&!d.moved)activateNode(d.id);
    else if(d.before){
      if(cancel){net=d.before;network()}
      else{if(tooClose(get(d.id)))moveFree(get(d.id));commit(d.before)}
      if(d.resume&&!running)play()
    }
  }
}
window.addEventListener('pointerup',drop);window.addEventListener('pointercancel',drop);
board.addEventListener('wheel',e=>{if(e.ctrlKey||e.metaKey){e.preventDefault();zoomBy(e.deltaY>0?-.1:.1)}},{passive:false});
function openDialog(title,html,wide=false){
  pause();hideTip();select(null);
  dialog.className=wide?'wide':'';
  dialog.innerHTML='<div class="dialogHead line"><h1 id="dialogTitle">'+title+'</h1><button class="icon-btn" data-close autofocus aria-label="Close">'+ico('close',22)+'</button></div><div class="dialogInner">'+html+'</div>';
  dialog.querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>dialog.close());
  if(!dialog.open)dialog.showModal();dialog.scrollTop=0
}
dialog.addEventListener('click',e=>{
  if(e.target!==dialog)return;const r=dialog.getBoundingClientRect();
  if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dialog.close()
});
function missions(){
  const passed=levels.filter(l=>records['campaign-'+l.id]?.some(r=>r.win)).length;
  openDialog('Campaign','<p class="copy">'+passed+' of 15 missions complete. Choose any mission to play.</p><div class="levelGrid">'+levels.map(l=>{
    const rec=records['campaign-'+l.id]?.[0];
    return '<button class="missionBtn '+(mode==='campaign'&&level.id===l.id?'current':'')+'" data-level="'+l.id+'"><div class="line"><small>MISSION '+pad(l.id)+'</small>'+(rec?.win?'<strong class="success">'+ico('check',17)+'</strong>':'')+'</div><b>'+l.title+'</b><span>'+(rec?fmt(rec.score)+' pts':time(l.duration)+' · $'+l.budget)+'</span></button>'
  }).join('')+'</div>',true);
  dialog.querySelectorAll('[data-level]').forEach(btn=>btn.onclick=()=>guard(()=>initLevel(levels[Number(btn.dataset.level)-1])))
}
function dailyDetails(){
  openDialog('Daily challenge','<p class="copy">Everyone gets the same mission and traffic on '+day+' UTC. The healthy-time target is stricter than in campaign mode. Come back tomorrow for a new challenge.</p><div class="actions"><button class="secondary" id="dailyScores">Leaderboard</button><button data-close class="primary">Continue</button></div>');
  $('dailyScores').onclick=leaderboard
}
function settings(){
  openDialog('Sandbox settings','<p class="copy">Apply changes to run the current design from the beginning.</p><div class="form">'+[['peak','Peak requests per second',100,12000,100],['writes','Writes (%)',0,100,5],['duration','Duration (seconds)',30,180,15]].map(([id,label,min,max,step])=>'<label>'+label+'<input id="opt_'+id+'" type="number" min="'+min+'" max="'+max+'" step="'+step+'" value="'+sandboxSettings[id]+'"></label>').join('')+'<label>Incident<select id="opt_event"><option value="none">None</option><option value="app">App outage</option><option value="db">Database outage</option><option value="lb">Balancer outage</option><option value="cache">Cache bypass</option></select></label></div><div class="actions"><button class="secondary" data-close>Cancel</button><button id="apply" class="primary">Apply changes</button></div>');
  $('opt_event').value=sandboxSettings.event;
  $('apply').onclick=()=>{
    let opts={event:$('opt_event').value};
    for(let k of ['peak','writes','duration']){
      const o=$('opt_'+k);o.required=true;if(!o.reportValidity())return;opts[k]=Number(o.value)
    }
    sandboxSettings=opts;initLevel(sandbox(),'sandbox',net)
  }
}
function help(){
  openDialog('How to play','<div class="guide"><h2>01 &nbsp; Keep the system healthy</h2><p>Press Start to send traffic. Each second counts when both targets are met. P99 is how long 99% of successful requests took or less. Watch the percentage of requests that fail, too.</p><h2>02 &nbsp; Build within budget</h2><p>Click or drag hardware from Components. Auto-link wires it up. Select a node for capacity, throughput and a full refund. Select Connect to draw a route from source to destination. The trash tool cuts wires too.</p><h2>03 &nbsp; Read the network</h2><p>Moving lights are requests. Bars show utilization. Red means saturation, dropped requests or an outage. Dashed lines are idle. Click any wire to check its flow. Before Start, the charts forecast the first 30 seconds. After Start, they show recent history.</p><h2>04 &nbsp; Rewind an incident</h2><p>Drag the time slider back, edit your network and resume to try a different fix. The event log lets you jump to an earlier incident. Replaying the same design gives the same results.</p><h2>05 &nbsp; Beat your score</h2><p>Earn up to 7,000 points for healthy time, 1,000 for request success, 1,000 for spare budget and 1,000 for completing the goal. Budget points use your highest running cost.</p><details><summary>Hardware and routes</summary>'+Object.entries(C).map(([k,c])=>'<div class="partInfo"><span class="art">'+art[k]+'</span><div><b>'+c.name+' · '+fmt(c.capacity)+' req/s</b><p>'+c.description+'</p></div></div>').join('')+'<p>Gateway → balancer or app. Balancer → app. App → cache, queue, replica or database. Cache → replica or database. Queue → database. Up to five nodes fit in each tier.</p></details><details><summary>Keyboard shortcuts</summary><p>Space · Play or pause<br>V · Select &nbsp; C · Connect &nbsp; X · Remove<br>1–6 · Deploy a component in tray order<br>F · Fit view &nbsp; R · Restart &nbsp; ? · Help<br>⌘ / Ctrl + Z · Undo &nbsp; Shift + Z with ⌘ / Ctrl · Redo<br>Esc · Deselect or close</p></details></div><div class="actions"><button class="primary" data-close>Got it</button></div>')
}
function fullLog(){
  const list=logs.slice(0,history[sim.t].logs).reverse();
  openDialog('Event log','<p class="copy">Select an event to rewind to that moment.</p><div class="fullLog">'+list.map(l=>'<button data-at="'+l.t+'">'+logHTML([l])+'</button>').join('')+'</div>');
  dialog.querySelectorAll('[data-at]').forEach(b=>b.onclick=()=>{dialog.close();replay=false;restore(Number(b.dataset.at))})
}
function finish(){
  const win=sim.good>=level.goal;
  const score=P99Rules.score(sim,level,peakCost);
  lastResult={score,win,good:sim.good,duration:level.duration,created:Date.now(),peakCost,worst:sim.worst,failed:sim.failed};
  const k=key();
  if(mode!=='sandbox'){
    const rows=records[k]||[];
    records[k]=[lastResult,...rows].sort((a,b)=>b.score-a.score||b.created-a.created).slice(0,10);
    lastResult.best=records[k][0]===lastResult;
    if(lastResult.best){
      let prev='';
      bestRuns[k]=history.flatMap((f,t)=>{
        const n=JSON.stringify(f.net);if(n===prev)return [];
        prev=n;return [[t,f.net]]
      });
      save('runs',bestRuns)
    }
    save('records',records);P99Sync.finished(k,lastResult,bestRuns[k]);
  }
  log(win?'Mission complete!':'Healthy time target missed.',win?'green':'red');record();
  (win?[523,659,784,1047]:[330,293,196]).forEach((freq,i)=>tone(freq,.22,.05,i*.11));resultDialog()
}
function resultDialog(){
  if(!lastResult)return;
  const r=lastResult,k=key(),firstBad=history.findIndex((f,i)=>i&&f.sim.good===history[i-1].sim.good);
  const canNext=r.win&&mode==='campaign'&&level.id<levels.length;
  const doneCampaign=r.win&&mode==='campaign'&&level.id===levels.length;
  openDialog(r.win?(doneCampaign?'Final mission cleared!':'Mission complete!'):'Target missed',
    '<div class="result '+(r.win?'success':'red')+'">'+ico(r.win?'trophy':'pulse',32)+'<strong>'+fmt(r.score)+'</strong><span>points</span></div><div class="line"><b>'+level.title+'</b><span class="muted">'+(r.best?'Personal best':mode==='daily'?day:'')+'</span></div>'+
    '<div class="summaryGrid">'+[['Healthy time',r.good+' / '+r.duration+' s'],['Peak cost','$'+fmt(r.peakCost)],['Worst P99',fmt(r.worst)+' ms'],['Failed requests',fmt(r.failed)]].map(([title,v])=>'<div><span>'+title+'</span><b>'+v+'</b></div>').join('')+'</div>'+
    '<p class="copy">'+(r.win?'You met both targets for '+r.good+' of '+r.duration+' seconds. '+(r.failed?'':'Every request succeeded.'):'You needed '+(level.goal-r.good)+' more healthy seconds. '+level.hint)+'</p>'+
    '<div class="actions resultActions"><button class="secondary" id="replay">'+ico('play',15)+'Replay</button><button class="secondary" id="again">'+ico('reset',16)+'Retry</button>'+
    (canNext?'<button class="primary" id="next">Next mission '+ico('arrow',17)+'</button>':firstBad>0?'<button class="primary" id="beforeFailure">Rewind to '+time(Math.max(0,firstBad-4))+'</button>':'<button data-close class="primary">Review run</button>')+'</div>'+
    (mode!=='sandbox'?'<div class="actions resultLinks"><button id="report">'+ico('copy',16)+'Copy result</button><button id="myScores">'+ico('trophy',16)+'Leaderboard</button></div>':''));
  $('again').onclick=()=>initLevel(level,mode);
  if($('next'))$('next').onclick=()=>initLevel(levels[level.id]);
  if($('beforeFailure'))$('beforeFailure').onclick=()=>{dialog.close();replay=false;restore(Math.max(0,firstBad-4))};
  $('replay').onclick=()=>{dialog.close();replay=true;restore(0);play()};
  if($('report'))P99Cloud.result(k,r);
  if($('myScores'))$('myScores').onclick=leaderboard
}
function watchBest(){
  const run=bestRuns[key()],result=records[key()][0],target=level,kind=mode;
  if(!run)return;
  guard(()=>{
    initLevel(target,kind,run[0][1]);serial=Math.max(20,...run.flatMap(([,n])=>n.nodes.map(a=>Number(a.id.split("-")[1]))));
    let j=1;
    for(let t=1;t<=level.duration;t++){
      peakCost=Math.max(peakCost,E.cost(net));E.step(sim,level,net);
      if(j<run.length&&run[j][0]===t){net=clone(run[j++][1]);E.preview(sim,level,net);log('Network updated.','blue')}
      for(let e of level.events)if(e.at===t)log(e.text+'.','gold');
      record()
    }
    lastResult=result;replay=true;restore(0);play()
  })
}
function leaderboard(){
  const kind=mode==='sandbox'?'campaign':mode, k=kind==='daily'?'daily-'+day:'campaign-'+(mode==='sandbox'?lastLevel:level.id);
  const rows=records[k]||[], title=kind==='daily'?'Daily · '+day:levels[Number(k.slice(9))-1].title;
  openDialog('Leaderboard','<p class="copy">'+title+' · Best scores</p><div class="tabs"><button class="secondary active" id="personal">My runs</button><button class="secondary" id="all">Campaign</button><button class="secondary" id="shared">Global</button></div><div id="ranking"></div>');
  const pane=$('ranking');
  function tab(name){dialog.querySelectorAll('.tabs button').forEach(b=>b.classList.toggle('active',b.id===name))}
  function table(data,friends=false){
    if(!data.length)return '<p class="empty">'+(friends?'No scores submitted yet.':'Finish a run to set the first score.')+'</p>';
    return '<div class="ranking">'+data.map((v,i)=>'<div><span>'+pad(i+1)+'</span><b>'+(friends?v.name:new Date(v.created).toLocaleDateString(undefined,{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}))+'</b><span>'+v.good+'/'+v.duration+' s</span><strong>'+fmt(v.score)+'</strong></div>').join('')+'</div>'
  }
  $('personal').onclick=()=>{
    tab('personal');pane.innerHTML=table(rows)+(bestRuns[k]&&k===key()?'<div class="actions"><button class="secondary" id="watchBest">'+ico('play',15)+'Watch best run</button></div>':'');
    if($('watchBest'))$('watchBest').onclick=watchBest
  };
  $('all').onclick=()=>{
    tab('all');pane.innerHTML='<div class="ranking">'+levels.map(l=>{
      const best=records['campaign-'+l.id]?.[0];
      return '<div><span>'+pad(l.id)+'</span><b>'+l.title+'</b><span>'+(best?.win?'Cleared':best?'Attempted':'')+'</span><strong>'+(best?fmt(best.score):'—')+'</strong></div>'
    }).join('')+'</div>'
  };
  $('shared').onclick=()=>{tab('shared');P99Cloud.global(pane,k)};
  if(mode==='sandbox')$('all').click();else $('personal').click()
}
// Input controls
$('mini').onclick=()=>{document.querySelector('aside').scrollIntoView({block:'start',behavior:'smooth'})};
$('play').onclick=play;$('reset').onclick=()=>guard(()=>initLevel(level,mode));
$('undo').onclick=()=>revert(true);$('redo').onclick=()=>revert(false);
$('fit').onclick=$('zoomText').onclick=()=>zoomBy(0);$('in').onclick=()=>zoomBy(.1);$('out').onclick=()=>zoomBy(-.1);
$('arrange').onclick=()=>{if(!editable())return;const before=clone(net);arrange();zoomBy(0);commit(before);resize()};
$('auto').onclick=()=>{auto=!auto;$('auto').setAttribute('aria-checked',String(auto));tell(auto?'New components will connect automatically.':'Use Connect to wire new components manually.')};
$('scrub').oninput=()=>{
  pause();replay=false;const t=Number($('scrub').value);
  if(t>=history.length)tell('Run the simulation to record more time.');
  restore(Math.min(history.length-1,t));
};
$('scrub').onpointerdown=()=>{if(running)pause()};
$('missionList').onclick=()=>changeMode(mode);
$('hint').onclick=()=>{
  if(mode==='sandbox'){settings();return}
  const shown=$('hintText').hidden;$('hintText').hidden=!shown;
  $('hint').innerHTML=ico('bulb')+(shown?'Hide hint':'Show hint')+ico('down');
  $('hint').setAttribute('aria-expanded',String(shown));$('hint').lastElementChild.style.transform=shown?'rotate(180deg)':'';
};
$('scores').onclick=leaderboard;$('help').onclick=help;$('expand').onclick=fullLog;
function renderSound(){
  $('sound').innerHTML=ico(sound?'volume':'mute');$('sound').setAttribute('aria-pressed',String(sound));$('sound').title=sound?'Mute sound':'Enable sound'
}
$('sound').onclick=()=>{sound=!sound;save('sound',sound);renderSound();ping()};
document.querySelectorAll('[data-mode]').forEach(b=>b.onclick=()=>changeMode(b.dataset.mode));
document.querySelectorAll('[data-tool]').forEach(b=>b.onclick=()=>choose(b.dataset.tool));
document.querySelectorAll('[data-speed]').forEach(b=>b.onclick=()=>{
  speed=Number(b.dataset.speed);document.querySelectorAll('[data-speed]').forEach(s=>s.classList.toggle('active',s===b));schedule();
});
window.addEventListener('keydown',e=>{
  if(dialog.open||e.target.matches('input,select,textarea')||e.repeat)return;
  if(e.metaKey||e.ctrlKey){
    if(e.key.toLowerCase()==='z'){e.preventDefault();revert(!e.shiftKey)}
    return
  }
  switch(e.key.toLowerCase()){
    case ' ':e.preventDefault();play();break;
    case 'v':case 'escape':choose('move');break;
    case 'c':choose('link');break;
    case 'x':choose('remove');break;
    case 'r':$('reset').click();break;
    case 'f':zoomBy(0);break;
    case '?':help();break;
    case 'delete':case 'backspace':if(selected)remove(selected);break;
    default:if(/^[1-6]$/.test(e.key))add(parts[Number(e.key)-1])
  }
});
document.addEventListener('visibilitychange',()=>{if(document.hidden&&running)pause()});
new ResizeObserver(()=>resize()).observe(board);
const params=new URLSearchParams(location.search);
const requested=Number(params.get('mission'));
const deepLink=params.get('daily')==='1'||(Number.isInteger(requested)&&requested>=1&&requested<=15);
const startingLevel=levels[(requested||lastLevel)-1]||levels[0];
renderSound();
if(params.get('daily')==='1')initLevel(daily(),'daily');else initLevel(startingLevel);
P99Cloud.init({openDialog,tell,leaderboard,guard,resultDialog});
P99Sync.init({
  records:()=>records, runs:()=>bestRuns,
  switchAccount(id){
    const next=id?'p99.user.'+id+'.':'p99.1.';
    if(space===next)return;
    space=next;records=read('records',{});bestRuns=read('runs',{});lastLevel=Number(read('last',1))||1;
    if(dialog.open&&$('ranking'))dialog.close();
    if(sim.t===0&&!deepLink&&!changed()&&mode==='campaign'&&!dialog.open&&levels[lastLevel-1])initLevel(levels[lastLevel-1]);
  },
  merge(server){
    const {frames,key,...row}=server;
    const prev=records[key]||[];
    records[key]=[row,...prev.filter(r=>r.score!==row.score||r.good!==row.good)].sort((a,b)=>b.score-a.score).slice(0,10);
    if(records[key][0]===row)bestRuns[key]=frames;
    save('runs',bestRuns);save('records',records)
  },
  tell
});
if(params.has('auth_error')||params.has('signedin'))window.history.replaceState({},'',location.pathname);
})();
