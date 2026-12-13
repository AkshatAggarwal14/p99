// Provider credentials stay on the Worker. Only hashed session tokens and
// short-lived browser-bound OAuth challenges are stored in D1.
const settings = {
  google: {
    authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: 'https://oauth2.googleapis.com/token',
    issuer: 'https://accounts.google.com',
  },
  github: {
    issuer: 'https://github.com/login/oauth',
    authorize: 'https://github.com/login/oauth/authorize',
    token: 'https://github.com/login/oauth/access_token',
  },
};
const SESSION = '__Host-p99-session', LOGIN = '__Host-p99-oauth';
const SESSION_TTL = 14 * 86400, LOGIN_TTL = 600;
const headers = {'Cache-Control':'no-store', 'Referrer-Policy':'no-referrer'};
const utf8 = new TextEncoder();

function encode(bytes) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
}

function random() {
  return encode(crypto.getRandomValues(new Uint8Array(32)));
}

async function hash(text) {
  return encode(new Uint8Array(await crypto.subtle.digest('SHA-256', utf8.encode(text))));
}

function cookie(name, value = '', ttl = 0) {
  return name + '=' + value + '; Path=/; Max-Age=' + ttl + '; Secure; HttpOnly; SameSite=Lax';
}

function readCookie(request, name) {
  const values = (request.headers.get('Cookie') || '').split(';')
    .map(v => v.trim()).filter(v => v.startsWith(name + '='));
  const value = values.length === 1 && values[0].slice(name.length + 1);
  return value && /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null;
}

function validOrigin(url, env) {
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' &&
      ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) return false;
  return !env.ORIGIN || env.ORIGIN === url.origin || env.ORIGIN === url.origin + '/';
}

function redirect(location, ...cookies) {
  const response = new Response(null, {status:302, headers:{...headers, Location:location}});
  for (const value of cookies) response.headers.append('Set-Cookie',value);
  return response;
}

function credentials(provider, env) {
  const key = provider.toUpperCase();
  return {client_id: env[key + '_CLIENT_ID']?.trim(), client_secret: env[key + '_CLIENT_SECRET']?.trim()};
}

export function providers(env) {
  return Object.keys(settings).filter(provider => {
    const {client_id, client_secret} = credentials(provider, env);
    return client_id && client_secret;
  });
}

// Only return this row to trusted Worker code. The subject is not a public handle.
export async function currentUser(request, env) {
  const token = readCookie(request, SESSION);
  if (!token || !validOrigin(new URL(request.url), env)) return null;
  return env.DB.prepare('SELECT u.* FROM users u JOIN sessions s ON s.user_id=u.id WHERE s.hash=? AND s.expires>?')
    .bind(await hash(token), Date.now()).first();
}

export async function createSession(request, env, userId, version=null) {
  if (!validOrigin(new URL(request.url), env)) throw new Error('Invalid session origin');
  const old = readCookie(request, SESSION), token = random(), now = Date.now();
  const ops = [
    env.DB.prepare('DELETE FROM sessions WHERE expires<=?').bind(now),
    // Never issue a fresh session for a password superseded during this request.
    version ? env.DB.prepare('INSERT INTO sessions(hash,user_id,expires) SELECT ?,user_id,? FROM password_logins WHERE user_id=? AND version=?')
      .bind(await hash(token), now + SESSION_TTL * 1000, userId, version)
      : env.DB.prepare('INSERT INTO sessions(hash,user_id,expires) VALUES(?,?,?)')
      .bind(await hash(token), userId, now + SESSION_TTL * 1000),
  ];
  if (old) ops.push(env.DB.prepare('DELETE FROM sessions WHERE hash=?').bind(await hash(old)));
  const [,added]=await env.DB.batch(ops);
  if(version && !added.meta.changes)return null;
  return cookie(SESSION, token, SESSION_TTL);
}

async function logout(request, env) {
  if (request.method !== 'POST') return new Response(null, {status:405, headers:{...headers, Allow:'POST'}});
  const origin = request.headers.get('Origin');
  if (origin && origin !== new URL(request.url).origin) return new Response(null, {status:403, headers});
  const token = readCookie(request, SESSION);
  if (token) await env.DB.prepare('DELETE FROM sessions WHERE hash=?').bind(await hash(token)).run();
  const response = Response.json({ok:true}, {headers});
  response.headers.append('Set-Cookie', cookie(SESSION));
  response.headers.append('Set-Cookie', cookie(LOGIN));
  return response;
}

// The state sent to the provider is insufficient to finish login without a
// separate HttpOnly cookie in the initiating browser, on the exact same host.
async function begin(env, provider, redirectURI) {
  const state = random(), browser = random(), verifier = random(), now = Date.now();
  const params = new URLSearchParams({
    client_id: credentials(provider,env).client_id,
    redirect_uri: redirectURI, response_type:'code', state,
    code_challenge_method:'S256', code_challenge: await hash(verifier),
  });
  if (provider === 'google') {
    params.set('scope','openid profile');
    params.set('nonce',await hash('nonce:' + verifier));
  }
  // GitHub returns the stable public account ID without any extra scopes.
  await env.DB.batch([
    env.DB.prepare('DELETE FROM oauth_states WHERE expires<=?').bind(now),
    env.DB.prepare('INSERT INTO oauth_states(hash,provider,verifier,expires) VALUES(?,?,?,?)')
      .bind(await hash(redirectURI + ':' + state + ':' + browser), provider, verifier, now + LOGIN_TTL*1000),
  ]);
  return redirect(settings[provider].authorize + '?' + params, cookie(LOGIN,browser,LOGIN_TTL));
}

async function fetchJSON(url, init = {}) {
  // Workers at the pinned compatibility date support manual redirects.
  // Reject every non-2xx response before parsing or forwarding credentials.
  const response = await fetch(url, {...init, redirect:'manual', signal:AbortSignal.timeout(10000)});
  if (!response.ok) throw new Error('Provider unavailable');
  const data = await response.json();
  if (!data || data.error) throw new Error('Provider rejected request');
  return data;
}

function decode(part) {
  return Uint8Array.from(atob(part.replace(/-/g,'+').replace(/_/g,'/')), c => c.charCodeAt(0));
}

function decodeJSON(part) {
  return JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(decode(part)));
}

async function googleSubject(idToken, clientID, verifier) {
  if (typeof idToken !== 'string' || idToken.length > 16384 ||
      !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(idToken)) return null;
  const [header, body, signature] = idToken.split('.');
  const {alg,kid} = decodeJSON(header);
  if (alg !== 'RS256' || !kid || typeof kid !== 'string') return null;
  // Never use a key URL or algorithm supplied by the JWT.
  const {keys} = await fetchJSON('https://www.googleapis.com/oauth2/v3/certs');
  const jwk = keys.find(k => k.kid === kid && k.kty === 'RSA' && k.use === 'sig' && k.alg === 'RS256');
  if (!jwk) return null;
  const algorithm = {name:'RSASSA-PKCS1-v1_5', hash:'SHA-256'};
  const key = await crypto.subtle.importKey('jwk', jwk, algorithm, false, ['verify']);
  if (!await crypto.subtle.verify(algorithm, key, decode(signature), utf8.encode(header + '.' + body))) return null;
  const c = decodeJSON(body), now = Date.now() / 1000;
  if (!['accounts.google.com',settings.google.issuer].includes(c.iss) || c.aud !== clientID ||
      (c.azp !== undefined && c.azp !== clientID) || c.nonce !== await hash('nonce:' + verifier) ||
      !Number.isInteger(c.exp) || c.exp <= now || !Number.isInteger(c.iat) ||
      c.iat > now + 60 || c.iat < now - LOGIN_TTL - 60 ||
      (c.nbf !== undefined && (!Number.isInteger(c.nbf) || c.nbf > now + 60)) ||
      typeof c.sub !== 'string' || !/^[!-~]{1,255}$/.test(c.sub)) return null;
  return c.sub;
}

async function subjectForCode(provider, env, code, redirectURI, verifier) {
  const client = credentials(provider, env);
  const tokens = await fetchJSON(settings[provider].token, {
    method:'POST',
    headers:{Accept:'application/json', 'Content-Type':'application/x-www-form-urlencoded', 'User-Agent':'P99-Game'},
    body:new URLSearchParams({...client, code, redirect_uri:redirectURI,
      grant_type:'authorization_code', code_verifier:verifier}).toString(),
  });
  if (provider === 'google') return googleSubject(tokens.id_token, client.client_id, verifier);
  if (typeof tokens.access_token !== 'string' || !tokens.access_token) return null;
  const {id} = await fetchJSON('https://api.github.com/user', {
    headers:{Accept:'application/vnd.github+json', Authorization:'Bearer ' + tokens.access_token,
      'User-Agent':'P99-Game', 'X-GitHub-Api-Version':'2026-03-10'},
  });
  return Number.isSafeInteger(id) && id > 0 ? String(id) : null;
}

async function findOrCreateUser(env, provider, subject) {
  // A unique constraint on (provider, subject) also handles concurrent first logins.
  for (let i=0; i<3; i++) {
    const nickname = 'Node-' + crypto.randomUUID().slice(0,8).toUpperCase();
    const user = await env.DB.prepare(
      'INSERT INTO users(id,provider,subject,name,created) VALUES(?,?,?,?,?) ' +
      'ON CONFLICT(provider,subject) DO UPDATE SET subject=excluded.subject ' +
      'ON CONFLICT(name) DO NOTHING RETURNING id'
    ).bind(crypto.randomUUID(), provider, subject, nickname, Date.now()).first();
    if (user) return user.id;
  }
  throw new Error('No available nickname');
}

async function finish(request, env, url, provider, redirectURI) {
  const p = url.searchParams, browser = readCookie(request, LOGIN), state = p.get('state');
  if (!browser || p.getAll('state').length !== 1 || !/^[A-Za-z0-9_-]{43}$/.test(state))
    return redirect('/?auth_error=state');
  const challenge = await env.DB.prepare(
    'DELETE FROM oauth_states WHERE hash=? AND provider=? AND expires>? RETURNING verifier'
  ).bind(await hash(redirectURI + ':' + state + ':' + browser), provider, Date.now()).first();
  if (!challenge) return redirect('/?auth_error=state');
  if (p.has('error')) return redirect('/?auth_error=cancelled', cookie(LOGIN));
  if (p.getAll('code').length !== 1 || !/^[!-~]{1,2048}$/.test(p.get('code')) ||
      (p.has('iss') && (p.getAll('iss').length !== 1 || p.get('iss') !== settings[provider].issuer))) {
    return redirect('/?auth_error=provider', cookie(LOGIN));
  }
  const subject = await subjectForCode(provider, env, p.get('code'), redirectURI, challenge.verifier);
  if (!subject) return redirect('/?auth_error=provider', cookie(LOGIN));
  const userId = await findOrCreateUser(env, provider, subject);
  return redirect('/?signedin=1', await createSession(request,env,userId), cookie(LOGIN));
}

export async function oauth(request, env) {
  const url = new URL(request.url);
  if (!validOrigin(url,env)) return redirect('/?auth_error=origin');
  if (url.pathname === '/api/logout') return logout(request,env);
  const match = /^\/api\/auth\/(google|github)(\/callback)?$/.exec(url.pathname);
  if (!match) return new Response(null, {status:404, headers});
  if (request.method !== 'GET') return new Response(null, {status:405, headers:{...headers, Allow:'GET'}});
  const [,provider,callback] = match;
  if (!providers(env).includes(provider)) return redirect('/?auth_error=disabled');
  const redirectURI = url.origin + '/api/auth/' + provider + '/callback';
  try {
    return callback ? await finish(request,env,url,provider,redirectURI) : await begin(env,provider,redirectURI);
  } catch {
    // Do not log provider errors, callback URLs, code verifiers or tokens.
    return redirect('/?auth_error=provider', cookie(LOGIN));
  }
}
