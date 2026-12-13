'use strict';
// Start the local P99 dev server, then run node test/password-ui.cjs.
// Only ephemeral browser profiles and locally created test accounts are used.
const {randomBytes} = require('node:crypto');
const {chromium} = require(process.env.PLAYWRIGHT || 'playwright');
const base = new URL(process.env.BASE_URL || 'http://localhost:8787');
if (!['localhost','127.0.0.1','[::1]'].includes(base.hostname) ||
    !['http:','https:'].includes(base.protocol) || base.username || base.password) {
  throw new Error('This test requires a loopback P99 instance.');
}

const newLogin = () => 'qa_' + randomBytes(8).toString('hex');
const newPassword = () => randomBytes(24).toString('base64url') + 'X7!a';
const check = ok => { if (!ok) throw new Error('Check failed'); };
let stage = 'launching a disposable browser';

async function device(browser, mobile) {
  const context = await browser.newContext({
    serviceWorkers:'block', isMobile:mobile, hasTouch:mobile,
    viewport:mobile ? {width:375,height:812} : {width:1440,height:980}
  });
  await context.route('**/*', route => new URL(route.request().url()).origin === base.origin
    ? route.continue() : route.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  let pageErrors = 0;
  page.on('pageerror', () => pageErrors++);
  const profile = page.locator('#modal[open] #cloudProfile');
  const action = name => profile.locator('[data-action="' + name + '"]');
  const user = () => page.evaluate(() => globalThis.P99Sync.state().user);

  async function ready(kind) {
    await page.locator('#account[data-session="' + kind + '"]').waitFor();
    await page.waitForFunction(() => {
      const state = globalThis.P99Sync.state();
      return state.online && !state.busy;
    });
    check(await page.evaluate(() => globalThis.P99Sync.state().passwords));
    if (!await profile.isVisible()) await page.locator('#account').click();
    await profile.waitFor();
  }

  async function visit(kind = 'guest') {
    check((await page.goto(base.href)).ok());
    await ready(kind);
  }

  async function fits() {
    check(await profile.evaluate(root => {
      const box = root.getBoundingClientRect();
      return root.scrollWidth <= root.clientWidth + 1 && box.left >= -1 &&
        box.right <= innerWidth + 1 && document.documentElement.scrollWidth <= innerWidth + 1;
    }));
  }

  async function submit(method, {login, current, code, password}) {
    if (method === 'recover' && !await action('recover').isVisible()) {
      await action('passwordLogin').click();
    }
    await action(method).click();
    const fields = {pcUsername:login, pcCurrent:current, pcCode:code, pcPassword:password,
      pcConfirm:method === 'passwordLogin' ? undefined : password};
    for (const [id,value] of Object.entries(fields)) {
      if (value !== undefined) await profile.locator('#' + id).fill(value);
    }
    if (password) check(await profile.locator('#pcPassword').getAttribute('type') === 'password');
    await fits();
    await profile.locator('#pcSubmit').click();
  }

  async function codes(account) {
    const panel = profile.locator('#pcCodes');
    await ready('player');
    const identity = await user();
    if (!account.id) account.id = identity.id;
    check(account.id && identity.id === account.id && identity.login === account.login);
    await panel.waitFor();
    await fits();
    const values = (await panel.locator('code').allTextContents()).map(s => s.trim());
    check(values.length === 5 && new Set(values).size === 5);
    for (const value of values) {
      check(/^[a-f0-9]{4}(?:-[a-f0-9]{4}){7}$/.test(value) && !account.issued.has(value));
      account.issued.add(value);
    }
    // Neither passwords nor one-use recovery codes should be retained by game storage.
    check(await page.evaluate(inputs => {
      const saved = JSON.stringify([localStorage, sessionStorage]);
      return inputs.every(value => !saved.includes(value));
    }, [...values,account.password]));
    await action('doneCodes').click();
    await panel.waitFor({state:'detached'});
    await profile.locator('.pc-login-name').waitFor();
    return values;
  }

  async function signedIn(account) {
    await ready('player');
    const identity = await user();
    check(account.id && identity.id === account.id && identity.login === account.login);
    const label = profile.locator('.pc-login-name');
    await label.waitFor();
    check((await label.textContent()).includes(account.login));
    await fits();
  }

  async function signIn(account) {
    await submit('passwordLogin',account);
    await signedIn(account);
  }

  async function logout() {
    await action('logout').click();
    await ready('guest');
    await action('passwordLogin').waitFor();
    check(!await user());
  }

  async function remove(account) {
    // Never operate on an account other than the one this run created.
    check(account.id && (await user())?.id === account.id);
    await action('delete').click();
    check((await user())?.id === account.id);
    await action('remove').click();
    await ready('guest');
    await action('passwordLogin').waitFor();
    account.id = null;
  }

  async function rejected() {
    await profile.locator('.pc-message.red').first().waitFor();
    await ready('guest');
    check(!await user());
    await visit();
  }

  return {context, page, action, user, visit, ready, submit, codes, signedIn, signIn, logout,
    rejected, remove, healthy:() => pageErrors === 0};
}

async function exercise(browser) {
  const desktop = await device(browser,false);
  const phone = await device(browser,true);
  const makeAccount = () => ({login:newLogin(),password:newPassword(),issued:new Set()});
  let account = makeAccount();
  try {
    stage = 'opening desktop and mobile guest profiles';
    await Promise.all([desktop.visit(),phone.visit()]);
    stage = 'registering with a desktop username and password';
    await desktop.submit('passwordRegister',account);
    await desktop.codes(account);
    await desktop.visit('player');
    await desktop.signedIn(account);
    await desktop.logout();

    stage = 'signing in on mobile and changing the password';
    await phone.signIn(account);
    const previous = account.password;
    account.password = newPassword();
    await phone.submit('changePassword',{current:previous,password:account.password});
    await phone.codes(account);
    await phone.logout();

    stage = 'rejecting the old password and rotating codes on desktop';
    await desktop.submit('passwordLogin',{login:account.login,password:previous});
    await desktop.rejected();
    await desktop.signIn(account);
    await desktop.submit('newCode',{current:account.password});
    const [code] = await desktop.codes(account);
    await desktop.logout();

    stage = 'recovering the original account on mobile';
    account.password = newPassword();
    await phone.submit('recover',{login:account.login,code,password:account.password});
    await phone.codes(account);
    await phone.signedIn(account);
    await phone.logout();
    stage = 'confirming the recovery code is single use';
    await phone.submit('recover',{login:account.login,code,password:newPassword()});
    await phone.rejected();
    await desktop.signIn(account);
    await desktop.remove(account);
    console.log('Passed desktop and mobile registration, login, password change, code rotation and recovery.');

    stage = 'creating an isolated platform passkey';
    account = makeAccount();
    const cdp = await desktop.context.newCDPSession(desktop.page);
    await cdp.send('WebAuthn.enable');
    await cdp.send('WebAuthn.addVirtualAuthenticator',{options:{
      protocol:'ctap2',transport:'internal',hasResidentKey:true,hasUserVerification:true,
      isUserVerified:true,automaticPresenceSimulation:true
    }});
    await desktop.action('register').click();
    await desktop.ready('player');
    const identity = await desktop.user();
    account.id = identity.id;
    check(account.id && !identity.login);
    stage = 'adding a password after passkey verification';
    await desktop.submit('addPassword',account);
    await desktop.codes(account);
    await desktop.logout();
    stage = 'verifying the linked account by password and by passkey';
    await phone.signIn(account);
    await phone.logout();
    await desktop.action('login').click();
    await desktop.signedIn(account);
    await desktop.remove(account);
    check(desktop.healthy() && phone.healthy());
    console.log('Passed passkey linking and both sign-in methods. Deleted both temporary players.');
  } finally {
    if (account.id) {
      // A failed assertion may leave a modal or an expired session. Reload
      // first, and clean up only after confirming the original player's ID.
      try {
        const owner = (await phone.user())?.id === account.id ? phone : desktop;
        await owner.page.goto(base.href);
        await owner.page.waitForFunction(() => globalThis.P99Sync && !P99Sync.state().busy);
        if (await owner.user()) await owner.ready('player');
        else { await owner.ready('guest'); await owner.signIn(account); }
        await owner.remove(account);
      } catch { console.error('Local test account cleanup was incomplete.'); }
    }
    await Promise.all([desktop.context.close(),phone.context.close()]);
  }
}

(async () => {
  const browser = await chromium.launch({
    headless:true,executablePath:process.env.CHROME_EXECUTABLE || undefined
  });
  try { await exercise(browser); }
  finally { await browser.close(); }
})().catch(error => {
  // Locator call logs can include field contents. Only report a stage and source location.
  const line = error.stack?.match(/password-ui\.cjs:\d+:\d+/)?.[0];
  console.error('P99 password UI test failed while ' + stage + '.', line || '');
  process.exitCode = 1;
});
