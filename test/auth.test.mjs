import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {createHash, generateKeyPairSync, sign} from 'node:crypto';
import {oauth,providers,currentUser,createSession} from '../src/auth.mjs';

const origin = 'https://play.example';
const sha = v => createHash('sha256').update(v).digest('base64url');
const login = '__Host-p99-oauth=', session = '__Host-p99-session=';
const location = response => response.headers.get('location');
const set = (response,prefix) => response.headers.getSetCookie().find(c => c.startsWith(prefix));
const pair = value => value.split(';')[0];

function setup(t) {
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  sql.exec(readFileSync(new URL('../migrations/0001_players.sql',import.meta.url),'utf8'));
  const DB = {
    prepare: query => ({bind: (...args) => ({
      first: async () => sql.prepare(query).get(...args) ?? null,
      run: async () => sql.prepare(query).run(...args),
    })}),
    batch: async ops => Promise.all(ops.map(op => op.run())),
  };
  const env = {
    DB, ORIGIN:origin,
    GOOGLE_CLIENT_ID:'fake-google', GOOGLE_CLIENT_SECRET:'fake-secret-1',
    GITHUB_CLIENT_ID:'fake-github', GITHUB_CLIENT_SECRET:'fake-secret-2',
  };
  const remote = {responses:[], calls:[]};
  // Every external provider request is intercepted locally, including the JWKS lookup.
  t.mock.method(globalThis,'fetch', async (url,options) => {
    remote.calls.push({url,options});
    const next = remote.responses.shift();
    if (next instanceof Error) throw next;
    return next instanceof Response ? next : Response.json(next ?? {error:'unexpected'});
  });
  return {env,sql,remote};
}

function request(path,cookie='',method='GET',site=origin) {
  return new Request(site + path, {method,headers:{Cookie:cookie,Origin:site}});
}

function cookieChecks(value, prefix, ttl) {
  assert.ok(value.startsWith(prefix));
  for (const attr of ['Secure','HttpOnly','SameSite=Lax','Path=/','Max-Age='+ttl]) {
    assert.ok(value.split('; ').includes(attr),attr);
  }
  assert.doesNotMatch(value,/Domain=/i);
}

async function begin(env,provider='github') {
  const r = await oauth(request('/api/auth/'+provider),env);
  assert.equal(r.status,302);
  assert.equal(r.headers.get('Cache-Control'),'no-store');
  assert.equal(r.headers.get('Referrer-Policy'),'no-referrer');
  const url = new URL(location(r)), q = url.searchParams;
  const base = provider === 'github' ? 'https://github.com/login/oauth/authorize' :
    'https://accounts.google.com/o/oauth2/v2/auth';
  assert.equal(url.origin+url.pathname,base);
  assert.equal(q.get('client_id'),'fake-'+provider);
  assert.equal(q.get('code_challenge_method'),'S256');
  assert.equal(q.get('redirect_uri'),origin+'/api/auth/'+provider+'/callback');
  assert.equal(q.has('client_secret'),false);
  assert.equal(q.has('code_verifier'),false);
  const full = set(r,login);
  cookieChecks(full,login,600);
  const cookie = pair(full);
  const state = q.get('state');
  assert.match(state,/^[\w-]{43}$/);
  assert.notEqual(cookie,login+state);
  const path = '/api/auth/'+provider+'/callback?state='+state;
  return {q, state, cookie, path, finish:(suffix='&code=sample', c=cookie) => oauth(request(path+suffix,c),env)};
}

test('only complete provider settings enable sign-in and callbacks use a trusted origin', async t => {
  const {env,remote} = setup(t);
  assert.deepEqual(providers(env),['google','github']);
  assert.deepEqual(providers({...env,GITHUB_CLIENT_ID:'  '}),['google']);
  assert.deepEqual(providers({GOOGLE_CLIENT_ID:'only'}),[]);
  assert.equal(location(await oauth(request('/api/auth/github'),{})),'/?auth_error=disabled');
  assert.equal(location(await oauth(request('/api/auth/google','','GET','https://other.example'),env)),'/?auth_error=origin');
  assert.equal(location(await oauth(request('/api/auth/google','','GET','http://play.example'),{...env,ORIGIN:''})),'/?auth_error=origin');
  assert.equal((await oauth(request('/api/auth/github','','POST'),env)).status,405);
  assert.equal((await oauth(request('/api/logout'),env)).status,405);
  assert.equal(remote.calls.length,0);
});

test('GitHub uses PKCE, a numeric subject and a fresh handle, ignoring login and email', async t => {
  const {env,sql,remote} = setup(t);
  const flow = await begin(env);
  assert.equal(flow.q.has('scope'),false);
  remote.responses.push({access_token:'throwaway'}, {id:12345,login:'PrivateName',email:'fake@example.test'});
  const first = await flow.finish('&code=sample&iss=https%3A%2F%2Fgithub.com%2Flogin%2Foauth');
  assert.equal(location(first),'/?signedin=1');
  cookieChecks(set(first,login),login,0);
  cookieChecks(set(first,session),session,14*86400);
  const token = remote.calls[0], params = new URLSearchParams(token.options.body);
  assert.equal(token.url,'https://github.com/login/oauth/access_token');
  assert.equal(token.options.redirect,'manual');
  assert.equal(params.get('client_secret'),env.GITHUB_CLIENT_SECRET);
  assert.equal(params.get('code'),'sample');
  assert.equal(params.get('redirect_uri'),flow.q.get('redirect_uri'));
  assert.equal(sha(params.get('code_verifier')),flow.q.get('code_challenge'));
  assert.equal(remote.calls[1].url,'https://api.github.com/user');
  assert.equal(remote.calls[1].options.headers.Authorization,'Bearer throwaway');
  const logged = request('/',pair(set(first,session)));
  const u = await currentUser(logged,env);
  assert.equal(u.provider,'github');
  assert.equal(u.subject,'12345');
  assert.match(u.name,/^Node-[0-9A-F]{8}$/);
  assert.doesNotMatch(JSON.stringify(u),/PrivateName|fake@example|throwaway/);
  assert.equal(sql.prepare('SELECT count(*) n FROM oauth_states').get().n,0);
  assert.equal(location(await flow.finish()),'/?auth_error=state');
  assert.equal(remote.calls.length,2);

  const second = await begin(env);
  remote.responses.push({access_token:'another'}, {id:12345,login:'Renamed'});
  const again = await currentUser(request('/',pair(set(await second.finish(),session))),env);
  assert.deepEqual(again,u);
  assert.equal(sql.prepare('SELECT count(*) n FROM users').get().n,1);
});

test('state is provider-specific, browser-bound, single use and expires', async t => {
  const {env,sql,remote} = setup(t);
  const f = await begin(env);
  assert.equal(location(await f.finish('&code=example','')),'/?auth_error=state');
  assert.equal(location(await f.finish('&code=example',login+'a'.repeat(43))),'/?auth_error=state');
  assert.equal(location(await f.finish('&code=abc&state='+f.state)),'/?auth_error=state');
  assert.equal(location(await oauth(request(f.path.replace('github','google')+'&code=abc',f.cookie),env)),'/?auth_error=state');
  assert.equal(location(await f.finish('&error=access_denied')),'/?auth_error=cancelled');
  assert.equal(location(await f.finish()),'/?auth_error=state');
  const expired = await begin(env);
  sql.exec('UPDATE oauth_states SET expires=0');
  assert.equal(location(await expired.finish()),'/?auth_error=state');
  for (const suffix of ['', '&code=a&code=b','&code=x&iss=https://other.example','&code=x&iss=https://github.com/login/oauth&iss=https://github.com/login/oauth']) {
    const attempt = await begin(env);
    assert.equal(location(await attempt.finish(suffix)),'/?auth_error=provider');
  }
  assert.equal(remote.calls.length,0);
  assert.equal(sql.prepare('SELECT count(*) n FROM oauth_states').get().n,0);
});

test('a simultaneous duplicate callback only attempts one token exchange', async t => {
  const {env,remote} = setup(t);
  const f = await begin(env);
  remote.responses.push({access_token:'one'}, {id:5});
  const results = await Promise.all([f.finish(),f.finish()]);
  assert.deepEqual(results.map(location).sort(),['/?auth_error=state','/?signedin=1']);
  assert.equal(remote.calls.length,2);
});

test('provider redirects are rejected at both token and identity endpoints', async t => {
  const {env,remote,sql}=setup(t);
  for (const first of [[], [{access_token:'test-token'}]]) {
    const flow=await begin(env);
    const start=remote.calls.length;
    remote.responses.push(...first,Response.redirect('https://other.example/',307));
    const result=await flow.finish();
    assert.equal(location(result),'/?auth_error=provider');
    assert.equal(set(result,session),undefined);
    assert.equal(remote.calls.length-start,first.length+1);
    for(const call of remote.calls.slice(start))assert.equal(call.options.redirect,'manual');
  }
  assert.equal(sql.prepare('SELECT count(*) n FROM users').get().n,0);
});

test('bad provider responses fail closed and never reflect error details', async t => {
  const {env,sql,remote} = setup(t);
  for (const replies of [
    [new Error('network detail')], [new Response('private',{status:500})],
    [{error:'bad_secret'}], [{access_token:'private'},{id:'1234'}],
    [{access_token:'private'},{login:'a username'}],
  ]) {
    const f = await begin(env);
    remote.responses.push(...replies);
    const r = await f.finish();
    assert.equal(location(r),'/?auth_error=provider');
    assert.equal(set(r,session),undefined);
    assert.equal(await r.text(),'');
  }
  assert.equal(sql.prepare('SELECT count(*) n FROM users').get().n,0);
});

test('Google sign-in verifies the provider signature, PKCE, nonce, audience, issuer and timestamps', async t => {
  const {env,sql,remote} = setup(t);
  const {privateKey,publicKey} = generateKeyPairSync('rsa',{modulusLength:2048});
  const jwk = {...publicKey.export({format:'jwk'}),alg:'RS256',kid:'fixture',use:'sig'};
  const encode = obj => Buffer.from(JSON.stringify(obj)).toString('base64url');
  async function google(extra = {}, tamper = false) {
    const f = await begin(env,'google');
    assert.equal(f.q.get('scope'),'openid profile');
    assert.match(f.q.get('nonce'),/^[\w-]{43}$/);
    const now = Math.floor(Date.now()/1000);
    const payload = {iss:'https://accounts.google.com',aud:env.GOOGLE_CLIENT_ID,sub:'12345',
      nonce:f.q.get('nonce'),iat:now,exp:now+3600,name:'NotForStorage',...extra};
    const data = encode({kid:'fixture',alg:'RS256'})+'.'+encode(payload);
    const signature = sign('RSA-SHA256',Buffer.from(data),privateKey);
    if (tamper) signature[0] ^= 1;
    remote.responses.push({id_token:data+'.'+signature.toString('base64url')},{keys:[jwk]});
    const r = await f.finish();
    assert.equal(remote.calls.at(-2).url,'https://oauth2.googleapis.com/token');
    assert.equal(remote.calls.at(-1).url,'https://www.googleapis.com/oauth2/v3/certs');
    const params = new URLSearchParams(remote.calls.at(-2).options.body);
    assert.equal(sha(params.get('code_verifier')),f.q.get('code_challenge'));
    return r;
  }
  for (const patch of [{iss:'other'},{aud:'other'},{azp:'other'},{exp:1},{iat:0},{nonce:'other'},{sub:''}]) {
    assert.equal(location(await google(patch)),'/?auth_error=provider');
  }
  assert.equal(location(await google({},true)),'/?auth_error=provider');
  assert.equal(sql.prepare('SELECT count(*) n FROM sessions').get().n,0);
  const signed = await google();
  assert.equal(location(signed),'/?signedin=1');
  const u = await currentUser(request('/',pair(set(signed,session))),env);
  assert.equal(u.subject,'12345');
  assert.equal(u.provider,'google');
  assert.notEqual(u.name,'NotForStorage');
  const github = await begin(env);
  remote.responses.push({access_token:'another'},{id:12345});
  const g = await currentUser(request('/',pair(set(await github.finish(),session))),env);
  assert.notEqual(g.id,u.id);
});

test('passkey sessions use the same rotated hashed cookies, expire, and support logout', async t => {
  const {env,sql} = setup(t);
  sql.exec("INSERT INTO users VALUES('p','passkey','other','Example',10)");
  const first = await createSession(request('/'),env,'p');
  cookieChecks(first,session,14*86400);
  assert.equal(sql.prepare('SELECT hash FROM sessions').get().hash,sha(pair(first).slice(session.length)));
  const old = request('/',pair(first));
  assert.equal((await currentUser(old,env)).id,'p');
  assert.equal(await currentUser(request('/',pair(first)+'; '+pair(first)),env),null);
  const second = pair(await createSession(old,env,'p'));
  assert.notEqual(second,pair(first));
  assert.equal(await currentUser(old,env),null);
  const r = await oauth(request('/api/logout',second,'POST'),env);
  assert.deepEqual(await r.json(),{ok:true});
  cookieChecks(set(r,session),session,0);
  assert.equal(await currentUser(request('/',second),env),null);
  const third = pair(await createSession(request('/'),env,'p'));
  sql.exec('UPDATE sessions SET expires=0');
  assert.equal(await currentUser(request('/',third),env),null);
  const fourth = pair(await createSession(request('/'),env,'p'));
  assert.equal(sql.prepare('SELECT count(*) n FROM sessions').get().n,1);
  sql.exec("DELETE FROM users WHERE id='p'");
  assert.equal(await currentUser(request('/',fourth),env),null);
  assert.equal(sql.prepare('SELECT count(*) n FROM sessions').get().n,0);
});
