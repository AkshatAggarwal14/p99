import {createSession} from './auth.mjs';
import {passkeys} from './passkeys.mjs';

const headers={'Cache-Control':'no-store','Referrer-Policy':'no-referrer'};
const send=(body,status=200)=>Response.json(body,{status,headers});
const fail=(error,status=400)=>send({error},status);
const utf8=new TextEncoder();
const randomHex=n=>Array.from(crypto.getRandomValues(new Uint8Array(n)),b=>b.toString(16).padStart(2,'0')).join('');
const encode=b=>btoa(String.fromCharCode(...new Uint8Array(b)));
const decode=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
const validKey=s=>typeof s==='string'&&/^[A-Za-z0-9+/]{43}=$/.test(s)&&encode(decode(s))===s;
const mismatch=()=>fail('Check your username and password and try again.',401);
const duplicate=()=>fail('That sign-in username is taken. Choose a different one.',409);
export const passwordsEnabled=env=>typeof env.PASSWORD_PEPPER==='string'&&env.PASSWORD_PEPPER.length>=32;

// Account-specific, opaque browser KDF salts do not reveal whether a login exists.
// The Worker separately protects the browser-derived secret with a per-record salt
// and a deployment key held outside D1. Neither derived keys nor codes are logged.
async function macKey(env){
  return crypto.subtle.importKey('raw',utf8.encode(env.PASSWORD_PEPPER),{name:'HMAC',hash:'SHA-256'},false,['sign','verify'])
}
const message=(...parts)=>utf8.encode(JSON.stringify(['p99-v1',...parts]));
const mac=async(key,...parts)=>encode(await crypto.subtle.sign('HMAC',key,message(...parts)));
const verify=(key,digest,...parts)=>crypto.subtle.verify('HMAC',key,decode(digest),message(...parts));
async function newCodes(key,uid){
  const codes=Array.from({length:5},()=>randomHex(16).match(/.{4}/g).join('-'));
  const digests=await Promise.all(codes.map(c=>mac(key,'recovery',uid,c.replaceAll('-',''))));
  return {codes,digests:JSON.stringify(digests)}
}
async function success(req,env,uid,version,data){
  const cookie=await createSession(req,env,uid,version);
  if(!cookie)return fail('Your sign-in changed. Try again.',409);
  const result=send({ok:true,...data});
  result.headers.append('Set-Cookie',cookie);
  return result
}
export async function passwordApi(req,env,action,body,user){
  if(!passwordsEnabled(env))return fail('Password sign-in is unavailable on this server.',503);
  if(!['options','login','register','add','change','rotate','recover'].includes(action))return fail('Unknown action.',404);
  const db=env.DB;
  const login=typeof body.login==='string'?body.login.trim().toLowerCase():'';
  if(!/^[a-z0-9_-]{3,24}$/.test(login))return fail('Use 3–24 letters, digits, hyphens or underscores for your username.');
  const key=await macKey(env);
  if(action==='options')return send({salt:await mac(key,'client-salt',login)});
  const personal=['add','change','rotate'].includes(action);
  if(personal&&(!user||body.account!==user.id))return fail('Sign in to your account again.',401);
  if(!personal&&user)return fail('Sign out before switching accounts.',409);
  if(action!=='rotate'&&!validKey(body.secret))return fail('Invalid password data.');
  if(env.LOGIN_LIMIT&&!(await env.LOGIN_LIMIT.limit({key:await mac(key,'limit',login)})).success)
    return fail('Too many attempts. Please wait a minute.',429);
  const record=await db.prepare('SELECT * FROM password_logins WHERE login=?').bind(login).first();
  if(action==='register'||action==='add'){
    if(record)return duplicate();
    const uid=user?.id||crypto.randomUUID();
    if(action==='add'){
      if(user.provider!=='passkey'||await db.prepare('SELECT 1 FROM password_logins WHERE user_id=?').bind(uid).first())
        return fail('This profile cannot add another username.',409);
      const proof=await passkeys(req,env,'/api/passkey/verify',{kind:'login',response:body.passkey},uid);
      if(!proof.ok)return proof
    }
    const salt=randomHex(16);
    const verifier=await mac(key,'password',uid,login,salt,body.secret);
    const {codes,digests}=await newCodes(key,uid);
    const ops=[],version=crypto.randomUUID();
    if(!user)ops.push(db.prepare("INSERT INTO users(id,provider,subject,name,created) VALUES(?,'password',?,?,?)")
      .bind(uid,uid,'Node-'+randomHex(5).toUpperCase(),Date.now()));
    ops.push(db.prepare('INSERT INTO password_logins(user_id,login,salt,verifier,codes,version,updated) VALUES(?,?,?,?,?,?,?)')
      .bind(uid,login,salt,verifier,digests,version,Date.now()));
    try{await db.batch(ops)}
    catch(e){if(String(e.message).includes('UNIQUE'))return duplicate();throw e}
    return success(req,env,uid,version,{login,codes})
  }
  const existing=record||{user_id:'missing',salt:'missing',verifier:encode(new Uint8Array(32))};
  const uid=existing.user_id;
  if(action==='recover'){
    const code=typeof body.code==='string'?body.code.replace(/[-\s]/g,'').toLowerCase():'';
    if(!/^[a-f0-9]{32}$/.test(code))return fail('Enter the complete recovery code.');
    const hashes=record?JSON.parse(record.codes):Array(5).fill(existing.verifier);
    const ok=await Promise.all(hashes.map(digest=>verify(key,digest,'recovery',uid,code)));
    if(!record||!ok.some(Boolean))return fail('The username or recovery code is invalid.',401)
  }else{
    const secret=action==='login'?body.secret:body.current;
    if(!validKey(secret))return mismatch();
    const ok=await verify(key,existing.verifier,'password',uid,login,existing.salt,secret);
    if(!record||!ok||(personal&&uid!==user.id))return mismatch();
    if(action==='login')return success(req,env,uid,record.version,{login});
    if(action==='change'&&secret===body.secret)return fail('Choose a different new password.')
  }
  // Compare-and-swap makes concurrent use of a recovery code succeed at most once.
  const salt=action==='rotate'?record.salt:randomHex(16);
  const verifier=action==='rotate'?record.verifier:await mac(key,'password',uid,login,salt,body.secret);
  const version=crypto.randomUUID(),{codes,digests}=await newCodes(key,uid);
  const [updated]=await db.batch([
    db.prepare('UPDATE password_logins SET salt=?,verifier=?,codes=?,version=?,updated=? WHERE user_id=? AND version=?')
      .bind(salt,verifier,digests,version,Date.now(),uid,record.version),
    db.prepare('DELETE FROM sessions WHERE user_id=? AND EXISTS (SELECT 1 FROM password_logins WHERE user_id=? AND version=?)')
      .bind(uid,uid,version)
  ]);
  if(updated.meta.changes!==1)return fail('This sign-in method changed. Start again.',409);
  return success(req,env,uid,version,{login,codes})
}
