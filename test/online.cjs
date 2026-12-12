'use strict';
// Run against a local P99 development server: node test/online.cjs
// This test uses a fresh, non-persistent browser and one virtual platform passkey.
const assert = require('node:assert/strict');
const {randomBytes} = require('node:crypto');
const {chromium} = require(process.env.PLAYWRIGHT || 'playwright');
const base = new URL(process.env.BASE_URL || 'http://localhost:8787');
assert.ok(['localhost','127.0.0.1','[::1]'].includes(base.hostname) &&
  ['http:','https:'].includes(base.protocol) && !base.username && !base.password,
  'This test only runs against a loopback P99 instance.');

async function exercise(browser) {
  const context = await browser.newContext({
    viewport:{width:1440,height:980}, serviceWorkers:'block'
  });
  // Also prevent redirects or resources from reaching a deployed service.
  await context.route('**/*', route => new URL(route.request().url()).origin === base.origin
    ? route.continue() : route.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  const cdp = await context.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  const {authenticatorId} = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options:{
      protocol:'ctap2', transport:'internal', hasResidentKey:true,
      hasUserVerification:true, isUserVerified:true, automaticPresenceSimulation:true
    }
  });
  const name = 'qa_' + randomBytes(6).toString('hex');
  const modal = page.locator('#modal[open]');
  const profile = modal.locator('#cloudProfile');
  const action = key => profile.locator('[data-action="' + key + '"]');
  const currentId = () => page.evaluate(() => globalThis.P99Sync.state().user?.id);
  let createdId;
  async function dismiss() {
    if (await modal.isVisible()) {
      await page.keyboard.press('Escape');
      await modal.waitFor({state:'hidden'});
    }
  }
  async function openProfile() {
    if (await profile.isVisible()) return;
    await dismiss();
    await page.locator('#account[data-session]').click();
    await profile.waitFor();
  }
  async function session(status) {
    await page.locator('#account[data-session="' + status + '"]').waitFor();
    await page.waitForFunction(() => {
      const s = globalThis.P99Sync.state();
      return s.online && !s.busy;
    });
  }
  async function checkProfile(score) {
    await session('player');
    assert.equal(await currentId(),createdId,'A different player signed in');
    await openProfile();
    await profile.locator('.pc-name strong').filter({hasText:name}).waitFor();
    await profile.locator('.pc-identity small').filter({hasText:'Synced'}).waitFor();
    const stats = profile.locator('.pc-stats > div > b');
    await stats.nth(2).filter({hasText:score}).waitFor();
    assert.equal((await stats.nth(2).textContent()).trim(),score);
    assert.match(await stats.first().textContent(),/^1\s*\/\s*15$/);
    await profile.locator('.pc-achievements .earned').first().waitFor();
  }
  async function deleteTestAccount() {
    // Only touch the account created in this exact isolated test session.
    assert.ok(createdId && await currentId() === createdId);
    await dismiss();
    await openProfile();
    await action('delete').click();
    assert.equal(await currentId(),createdId);
    await action('remove').click();
    await session('guest');
    await action('register').waitFor();
    createdId = null;
  }

  try {
    const response = await page.goto(base.href);
    assert.ok(response?.ok(),'Local game did not load');
    await session('guest');
    await openProfile();
    await action('register').click();
    await session('player');
    createdId = await currentId();
    assert.ok(createdId,'Registration did not create a player');
    await action('edit').click();
    await profile.locator('#pcNickname').fill(name);
    await profile.getByRole('button',{name:'Save nickname'}).click();
    await profile.locator('.pc-name strong').filter({hasText:name}).waitFor();
    await dismiss();

    // Make a real, winning Launch Day run with one cache at 4x speed.
    assert.equal(await page.locator('#title').textContent(),'Launch Day');
    await page.locator('#rack [data-part="cache"]').click();
    await page.locator('[data-speed="4"]').click();
    await page.locator('#play').click();
    const result = modal.locator('.result.success strong');
    await result.waitFor({timeout:45000});
    const score = (await result.textContent()).trim();
    assert.equal(score,'9,090');
    await page.waitForFunction(() => {
      const s = globalThis.P99Sync.state();
      return s.online && !s.busy && !s.error && s.stats.total === 9090;
    });
    await checkProfile(score);
    await dismiss();
    await page.locator('#scores').click();
    await modal.locator('#shared').click();
    const row = modal.locator('.pc-board-results tr.pc-me').filter({hasText:name});
    await row.waitFor();
    assert.equal(await row.locator('td').last().textContent(),score);
    assert.equal(await row.locator('td').nth(1).textContent(),'60/60 s');
    await modal.locator('[data-scope="all"]').click();
    await row.locator('td').nth(1).filter({hasText:'1/15'}).waitFor();
    assert.equal(await row.locator('td').last().textContent(),score);
    console.log('Registered a passkey, renamed the player and confirmed 9,090 points on the profile and global leaderboard.');

    await page.reload();
    await checkProfile(score);
    await action('logout').click();
    await session('guest');
    // Erase only this throwaway context's game storage. Sign-in must recover
    // progress from the backend with the same virtual authenticator.
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await session('guest');
    await openProfile();
    assert.equal((await profile.locator('.pc-stats > div > b').nth(2).textContent()).trim(),'0');
    await action('login').click();
    await checkProfile(score);
    await deleteTestAccount();
    await page.reload();
    await session('guest');
    assert.ok(!await currentId());
    assert.deepEqual(errors,[]);
    console.log('Verified reload, sign-out, server restore after sign-in and deletion of the test account.');
  } catch (err) {
    const message = await profile.locator('.pc-message').first().textContent({timeout:500}).catch(() => '');
    if (message) console.error('Profile:',message);
    if (errors.length) console.error('Page errors:',errors);
    if (createdId) {
      try {
        if (!await currentId()) {
          await openProfile();
          await action('login').click();
          await session('player');
        }
        await deleteTestAccount();
      } catch (cleanup) {
        console.error('Failed to clean up local test player',name,cleanup.message);
      }
    }
    throw err;
  } finally {
    await cdp.send('WebAuthn.removeVirtualAuthenticator',{authenticatorId}).catch(() => {});
    await context.close();
  }
}

(async () => {
  const browser = await chromium.launch({
    headless:true, executablePath:process.env.CHROME_EXECUTABLE || undefined
  });
  try { await exercise(browser); }
  finally { await browser.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });
