import {generateRegistrationOptions, generateAuthenticationOptions, verifyRegistrationResponse, verifyAuthenticationResponse} from '@simplewebauthn/server';
import {createSession} from './auth.mjs';

const nonceName='__Host-p99-handshake';
const headers={'Cache-Control':'no-store'};
const fail=(msg,status=400)=>Response.json({error:msg},{status,headers});
const encode=bytes=>btoa(String.fromCharCode(...bytes));
const decode=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
const cookie=(value,age)=>nonceName+'='+value+'; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age='+age;

export async function passkeys(req,env,path,body,verifyFor=null){
  const url=new URL(req.url), rpID=url.hostname, db=env.DB;
  const kind=body.kind;
  if(!['login','register'].includes(kind)) return fail('Choose sign in or create a passkey.');
  if(path==='/api/passkey/options'){
    const nonce=crypto.randomUUID(), uid=crypto.randomUUID();
    const name='Node-'+uid.slice(0,8).toUpperCase();
    const options=kind==='register'?
      await generateRegistrationOptions({rpName:'P99',rpID,userName:name,userID:new TextEncoder().encode(uid),userDisplayName:name,
        attestationType:'none',timeout:90000,authenticatorSelection:{residentKey:'required',userVerification:'required'}}):
      await generateAuthenticationOptions({rpID,userVerification:'required',timeout:90000});
    await db.batch([
      db.prepare('DELETE FROM challenges WHERE expires<=?').bind(Date.now()),
      db.prepare('INSERT INTO challenges(nonce,kind,challenge,uid,name,expires) VALUES(?,?,?,?,?,?)').bind(nonce,kind,options.challenge,uid,name,Date.now()+180000)
    ]);
    return Response.json(options,{headers:{...headers,'Set-Cookie':cookie(nonce,180)}});
  }
  const nonce=(req.headers.get('Cookie')||'').split(';').map(s=>s.trim()).find(s=>s.startsWith(nonceName+'='))?.slice(nonceName.length+1);
  if(!nonce)return fail('The sign-in request expired. Please try again.');
  const row=await db.prepare('DELETE FROM challenges WHERE nonce=? AND kind=? AND expires>? RETURNING challenge,uid,name').bind(nonce,kind,Date.now()).first();
  if(!row)return fail('The sign-in request expired. Please try again.');
  const response=body.response;
  if(!response||typeof response.id!=='string'||!response.id.length||response.id.length>1600)return fail('Invalid passkey response.');
  const opts={response,expectedChallenge:row.challenge,expectedOrigin:url.origin,expectedRPID:rpID,requireUserVerification:true};
  let uid;
  if(kind==='register'){
    let result;
    try{result=await verifyRegistrationResponse(opts)}catch{return fail('Passkey registration could not be verified.')}
    if(!result.verified||!result.registrationInfo)return fail('Passkey verification failed.');
    const {credential}=result.registrationInfo;
    uid=row.uid;
    await db.batch([
      db.prepare("INSERT INTO users(id,provider,subject,name,created) VALUES(?,'passkey',?,?,?)").bind(uid,uid,row.name,Date.now()),
      db.prepare('INSERT INTO credentials(id,user_id,public_key,count) VALUES(?,?,?,?)').bind(credential.id,uid,encode(credential.publicKey),credential.counter)
    ]);
  }else{
    const stored=await db.prepare('SELECT id,user_id,public_key,count FROM credentials WHERE id=?').bind(response.id).first();
    if(!stored)return fail('This passkey is not linked to a P99 account.',401);
    const credential={id:stored.id,publicKey:decode(stored.public_key),counter:stored.count};
    let result;
    try{result=await verifyAuthenticationResponse({...opts,credential})}catch{return fail('Passkey sign-in could not be verified.',401)}
    if(!result.verified)return fail('Passkey verification failed.',401);
    uid=stored.user_id;
    const counter=result.authenticationInfo.newCounter;
    if(counter>0){
      const updated=await db.prepare('UPDATE credentials SET count=? WHERE id=? AND count=? RETURNING id').bind(counter,stored.id,stored.count).first();
      if(!updated)return fail('Please sign in again.',401);
    }
  }
  if(verifyFor!==null){
    return uid===verifyFor?Response.json({ok:true},{headers}):fail('Choose the passkey for this profile.',401)
  }
  const res=Response.json({ok:true},{headers});
  res.headers.append('Set-Cookie',cookie('',0));
  res.headers.append('Set-Cookie',await createSession(req,env,uid));
  return res;
}
