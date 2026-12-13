import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {randomBytes} from 'node:crypto';
import {passwordApi} from '../src/password.mjs';
import {createSession,currentUser} from '../src/auth.mjs';

const key=()=>randomBytes(32).toString('base64');
const req=cookie=>new Request('https://play.example/api/password/login',{headers:{cookie:cookie||''}});
const cookie=r=>r.headers.get('set-cookie').split(';')[0];
function fixture(t){
  const sql=new DatabaseSync(':memory:');
  t.after(()=>sql.close());
  for(const name of ['0001_players','0002_login_methods'])
    sql.exec(readFileSync(new URL('../migrations/'+name+'.sql',import.meta.url),'utf8'));
  const DB={
    prepare:q=>({bind:(...args)=>({
      first:async()=>sql.prepare(q).get(...args)??null,
      run:async()=>({meta:sql.prepare(q).run(...args)})
    })}),
    batch:async ops=>Promise.all(ops.map(op=>op.run()))
  };
  const env={DB,PASSWORD_PEPPER:key()},login='private_login',secret=key();
  const call=async(action,fields={},token)=>{
    const request=req(token);
    return passwordApi(request,env,action,{login,secret,...fields},await currentUser(request,env));
  };
  return {call,env,sql,login,secret};
}
test('login is separate from nickname, with no usable password or codes in D1',async t=>{
  const {call,sql,login,secret,env}=fixture(t);
  const r=await call('register'),user=await currentUser(req(cookie(r)),env);
  const {codes}=await r.json();
  assert.equal(codes.length,5);
  assert.notEqual(user.name,login);
  const stored=JSON.stringify(sql.prepare('SELECT * FROM password_logins').get());
  for(const value of [secret,...codes,...codes.map(v=>v.replaceAll('-',''))])assert(!stored.includes(value));
  assert.equal((await call('register',{login:login.toUpperCase()})).status,409);
  assert.equal((await call('login',{secret:key()})).status,401);
  assert.equal((await call('login',{login:'other_name'})).status,401);
  assert.equal((await call('change',{account:user.id,current:secret})).status,401);
  assert.equal((await call('rotate',{account:'different',current:secret},cookie(r))).status,401);
  assert.equal((await call('add',{account:user.id,login:'other_name'},cookie(r))).status,409);
  sql.prepare('DELETE FROM users WHERE id=?').run(user.id);
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM password_logins').get().n,0);
});
test('recovery invalidates all prior codes, sessions and delayed logins',async t=>{
  const {call,env,sql}=fixture(t);
  const r=await call('register'),{codes}=await r.json();
  const second=await call('login'),user=await currentUser(req(cookie(r)),env);
  const {version}=sql.prepare('SELECT version FROM password_logins').get(),secret=key();
  const attempts=await Promise.all([0,1].map(i=>call('recover',{code:codes[i],secret})));
  assert.equal(attempts.filter(r=>r.ok).length,1);
  assert.equal((await call('recover',{code:codes[2],secret})).status,401);
  for(const token of [cookie(r),cookie(second)])assert.equal(await currentUser(req(token),env),null);
  assert.equal(await createSession(req(),env,user.id,version),null);
  assert.equal((await call('login')).status,401);
  assert.equal((await currentUser(req(cookie(await call('login',{secret}))),env)).id,user.id);
});
test('invalid input, rate limits and absent deployment secret fail closed',async t=>{
  const {call,env}=fixture(t);
  for(const fields of [{login:'a'},{login:'a b'},{secret:'short'},{secret:null}])
    assert.equal((await call('register',fields)).status,400);
  env.LOGIN_LIMIT={limit:async()=>({success:false})};
  assert.equal((await call('login')).status,429);
  delete env.PASSWORD_PEPPER;
  assert.equal((await call('options')).status,503);
});
