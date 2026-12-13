import {oauth, currentUser, providers} from './auth.mjs';
import {passkeys} from './passkeys.mjs';
import {passwordApi,passwordsEnabled} from './password.mjs';
import {verifyRun} from './verify.mjs';

const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'};
const json=(value,status=200)=>Response.json(value,{status,headers});
const fail=(message,status=400)=>json({error:message},status);
const day=()=>new Date().toISOString().slice(0,10);
const userInfo=({id,name,provider,created})=>({id,name,provider,created});
const selectRun='SELECT challenge AS key,score,good,duration,win,cost AS peakCost,worst,failed,created,frames FROM runs';
function unpack(row){
  return {...row,win:Boolean(row.win),frames:JSON.parse(row.frames)}
}

async function readBody(request,limit){
  if(Number(request.headers.get('Content-Length'))>limit)return null;
  const reader=request.body?.getReader();
  if(!reader)return null;
  const decoder=new TextDecoder();
  let content='',size=0;
  while(true){
    const {done,value}=await reader.read();if(done)break;
    size+=value.byteLength;
    if(size>limit){await reader.cancel();return null}
    content+=decoder.decode(value,{stream:true});
  }
  try{
    const data=JSON.parse(content+decoder.decode());
    return data&&typeof data==='object'&&!Array.isArray(data)?data:null
  }catch{return null}
}
async function profile(db,user,env){
  const common={passwords:passwordsEnabled(env),today:day(),providers:providers(env),analytics:/^[0-9a-f]{32}$/i.test(env.WEB_ANALYTICS_TOKEN||'')?env.WEB_ANALYTICS_TOKEN:null};
  if(!user)return json({...common,user:null,runs:[],days:[]});
  // Only current daily replays need transferring. Historical winning dates retain streaks.
  const [rows,days,method]=await db.batch([
    db.prepare(selectRun+" WHERE user_id=? AND (challenge LIKE 'campaign-%' OR challenge=?)").bind(user.id,'daily-'+common.today),
    db.prepare("SELECT substr(challenge,7) AS day FROM runs WHERE user_id=? AND win=1 AND challenge LIKE 'daily-%' ORDER BY challenge DESC").bind(user.id),
    db.prepare("SELECT login FROM password_logins WHERE user_id=?").bind(user.id)
  ]);
  return json({...common,user:{...userInfo(user),login:method.results[0]?.login??null},runs:rows.results.map(unpack),days:days.results.map(r=>r.day)})
}
async function rankings(db,key,user){
  if(key!=='overall'&&!/^campaign-(?:[1-9]|1[0-5])$/.test(key)&&key!=='daily-'+day())return fail('Unknown challenge.');
  const result=key==='overall'?
    await db.prepare("SELECT u.id,u.name,SUM(r.score) AS score,SUM(r.win) AS good,15 AS duration,MAX(r.created) AS updated FROM runs r JOIN users u ON u.id=r.user_id WHERE r.challenge LIKE 'campaign-%' GROUP BY r.user_id ORDER BY score DESC,updated ASC,u.name LIMIT 100").all():
    await db.prepare("SELECT u.id,u.name,r.score,r.good,r.duration FROM runs r JOIN users u ON u.id=r.user_id WHERE challenge=? ORDER BY r.score DESC,r.created ASC,u.name LIMIT 100").bind(key).all();
  return json({rows:result.results.map(({id,name,score,good,duration},i)=>({rank:i+1,name,score,good,duration,mine:id===user?.id}))});
}
async function submit(db,user,body){
  const {key,frames}=body;
  let run;
  try{run=verifyRun(key,frames,day())}catch{return fail('Replay did not validate. Check the mission date, budget and routes.',422)}
  const result=await db.batch([
    db.prepare(`INSERT INTO runs(user_id,challenge,score,good,duration,win,cost,worst,failed,created,frames) VALUES(?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(user_id,challenge) DO UPDATE SET score=excluded.score,good=excluded.good,duration=excluded.duration,win=excluded.win,
      cost=excluded.cost,worst=excluded.worst,failed=excluded.failed,created=excluded.created,frames=excluded.frames
      WHERE excluded.score>runs.score OR (excluded.score=runs.score AND excluded.win>runs.win)`)
      .bind(user.id,key,run.score,run.good,run.duration,Number(run.win),run.peakCost,run.worst,run.failed,Date.now(),JSON.stringify(run.frames)),
    db.prepare(selectRun+' WHERE user_id=? AND challenge=?').bind(user.id,key)
  ]);
  return json({run:unpack(result[1].results[0])})
}
async function api(request,env,url){
  const path=url.pathname,verb=request.method,ip=request.headers.get('CF-Connecting-IP')||'local';
  if(env.ORIGIN&&env.ORIGIN.replace(/\/$/,'')!==url.origin)return fail('Please use the main game address.',403);
  if(url.protocol!=='https:'&&!['localhost','127.0.0.1','[::1]'].includes(url.hostname))return fail('HTTPS required.',403);
  if(verb!=='POST'&&verb!=='GET')return fail('Unsupported method.',405);
  if(verb==='POST'){
    if(request.headers.get('Origin')!==url.origin)return fail('Request origin does not match.',403);
    if(request.headers.get('Content-Type')?.split(';')[0]?.trim()!=='application/json')return fail('Expected JSON.',415);
  }
  const limiter=path.includes('/auth/')||path.includes('/passkey/')||path.startsWith('/api/password/')?env.LOGIN_LIMIT:verb==='GET'?env.READ_LIMIT:env.SUBMIT_LIMIT;
  if(limiter&&!(await limiter.limit({key:ip})).success)return fail('Too many requests. Please try again in a minute.',429);
  if(path.startsWith('/api/auth/')||path==='/api/logout')return oauth(request,env);
  const db=env.DB;
  if(path==='/api/passkey/options'||path==='/api/passkey/verify'){
    if(verb!=='POST')return fail('Use POST.',405);
    const body=await readBody(request,32768);
    return body?passkeys(request,env,path,body):fail('Invalid passkey request.');
  }
  const user=await currentUser(request,env);
  if(path.startsWith('/api/password/')){
    if(verb!=='POST')return fail('Use POST.',405);
    const body=await readBody(request,32768);
    return body?passwordApi(request,env,path.slice('/api/password/'.length),body,user):fail('Invalid sign-in data.');
  }
  if(verb==='GET'){
    if(path==='/api/me')return profile(db,user,env);
    if(path==='/api/leaderboard')return rankings(db,url.searchParams.get('key'),user);
    return fail('Unknown endpoint.',404)
  }
  if(!user)return fail('Your session ended. Sign in again to sync.',401);
  const body=await readBody(request,path==='/api/runs'?512*1024:1024);
  if(!body)return fail('Invalid request or payload too large.',400);
  if(body.account!==user.id)return fail('Your signed-in account changed. Refresh before syncing.',409);
  if(path==='/api/runs')return submit(db,user,body);
  if(path==='/api/name'){
    if(typeof body.name!=='string'||!/^[a-zA-Z0-9_-]{3,18}$/.test(body.name))return fail('Use 3–18 letters, numbers, hyphens or underscores.');
    const changed=await db.prepare('UPDATE OR IGNORE users SET name=? WHERE id=? RETURNING id,name,provider,created').bind(body.name,user.id).first();
    return changed?json({user:changed}):fail('That nickname is taken. Try another.',409)
  }
  if(path==='/api/delete'){
    if(body.confirm!=='delete')return fail('Confirmation required.');
    await db.prepare('DELETE FROM users WHERE id=?').bind(user.id).run();
    return oauth(new Request(new URL('/api/logout',url),{method:'POST',headers:request.headers}),env)
  }
  return fail('Unknown endpoint.',404)
}
export default {
  async fetch(request,env){
    const url=new URL(request.url);
    if(!url.pathname.startsWith('/api/'))return env.ASSETS.fetch(request);
    try{return await api(request,env,url)}
    catch(err){
      // Keep authorization headers, SQL values, identifiers and OAuth query strings out of logs.
      console.error('P99 service error',err?.name||'Error');
      return fail('P99 could not finish this request. Please retry.',503)
    }
  }
};
