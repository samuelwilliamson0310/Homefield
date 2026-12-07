// End-to-end smoke test against a running build (default: `npm run preview`).
//
//   node scripts/smoke.mjs [baseUrl] [screenshotDir]
//   SMOKE_SNAPSHOT=dir node scripts/smoke.mjs ...   (replay site.api.espn.com from captures)
//
// Visits every page on a phone and a desktop viewport with real provider data,
// fails on uncaught errors or console errors, and saves screenshots. It also
// checks that the service worker installs and that the app shell then loads
// offline.
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Playwright is pre-installed globally in CI images / dev containers rather than a project dependency.
const { chromium, devices } = createRequire(import.meta.url)('playwright');

const base = (process.argv[2] ?? 'http://localhost:4173/').replace(/\/?$/, '/');
const shots = process.argv[3];
const scale = Number(process.env.SMOKE_SCALE ?? 1);
if (shots) mkdirSync(shots, { recursive: true });

const ROUTES = [
  ['home', '#/'],
  ['home-upcoming', '#/?b=upcoming'],
  ['home-nfl', '#/?f=nfl'],
  ['scores', '#/scores'],
  ['scores-nfl', '#/scores?l=nfl'],
  ['standings', '#/standings?l=nfl'],
  ['news', '#/news'],
  ['favorites', '#/favorites'],
  ['settings', '#/settings'],
  ['team-bills', '#/team/nfl/2'],
  ['team-uga', '#/team/cfb/61'],
];

// ESPN's site API edge answers "Access Denied" to headless browsers. We don't
// disguise the test browser; with SMOKE_SNAPSHOT set, requests to that host are
// served from responses captured by scripts/snapshot.mjs (an ordinary client).
// Any URL not captured yet is listed in <dir>/missing.txt for the next capture.
const snapDir = process.env.SMOKE_SNAPSHOT;
const missing = new Set();
const snapName = (url) => createHash('sha1').update(url).digest('hex').slice(0, 16) + '.json';
async function replay(route) {
  const url = route.request().url();
  const file = snapDir && join(snapDir, snapName(url));
  if (!file || !existsSync(file)) {
    missing.add(url);
    return route.fulfill({ status: 503, headers: { 'access-control-allow-origin': '*' }, body: 'not captured' });
  }
  const snap = JSON.parse(readFileSync(file, 'utf8'));
  // Replay the CORS header exactly as captured, so an endpoint browsers can't read fails here too.
  const headers = { 'content-type': snap.contentType ?? 'application/json' };
  if (snap.cors) headers['access-control-allow-origin'] = snap.cors;
  return route.fulfill({ status: snap.status, headers, body: snap.body });
}

const proxy = process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY, bypass: 'localhost,127.0.0.1' } : undefined;
const browser = await chromium.launch({ proxy });
let failures = 0;

async function run(name, contextOptions) {
  const ctx = await browser.newContext({ ...contextOptions, serviceWorkers: 'allow', timezoneId: 'America/New_York' });
  if (snapDir) await ctx.route('https://site.api.espn.com/**', replay);
  const page = await ctx.newPage();
  const problems = [];
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') problems.push(`console: ${m.text()}`);
  });
  let newsFallbackOk = false;
  page.on('response', (r) => {
    if (r.url().startsWith('https://now.core.api.espn.com/') && r.ok() && r.headers()['access-control-allow-origin']) newsFallbackOk = true;
  });
  const requests = new Map();
  page.on('requestfinished', (r) => {
    const host = new URL(r.url()).host;
    requests.set(host, (requests.get(host) ?? 0) + 1);
  });

  for (const [id, hash] of ROUTES) {
    await page.goto(base + hash, { waitUntil: 'domcontentloaded' });
    // Wait for skeletons to resolve (data loaded) or give up after 15 s.
    await page.waitForFunction(() => !document.querySelector('.skel'), null, { timeout: 15_000 }).catch(() => problems.push(`${id}: still loading after 15s`));
    await page.waitForTimeout(600);
    const errorStates = await page.locator('.empty--error').count();
    if (errorStates) problems.push(`${id}: ${errorStates} error state(s): ${(await page.locator('.empty--error').first().innerText()).replace(/\s+/g, ' ')}`);
    if (shots) await page.screenshot({ path: join(shots, `${name}-${id}.png`), fullPage: false });
  }

  // Accuracy: every NFL score on the page must match ESPN's raw scoreboard JSON
  // for the same moment (the captured snapshot when replaying).
  if (snapDir) {
    const day = process.env.SMOKE_DAY ?? new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' }).replaceAll('-', '');
    const url = `https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard?dates=${day}`;
    const file = join(snapDir, snapName(url));
    if (existsSync(file)) {
      const raw = JSON.parse(JSON.parse(readFileSync(file, 'utf8')).body);
      await page.goto(base + `#/scores?l=nfl&d=${day}`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('a.sc', { timeout: 15_000 }).catch(() => {});
      const cards = await page.$$eval('a.sc', (els) =>
        els.map((a) => ({
          id: a.getAttribute('href').split('/').pop(),
          names: [...a.querySelectorAll('.sc__label')].map((n) => n.textContent.trim()),
          scores: [...a.querySelectorAll('.sc__score')].map((n) => n.textContent.trim()),
        })),
      );
      let checked = 0;
      for (const ev of raw.events) {
        const comp = ev.competitions[0];
        const card = cards.find((c) => c.id === ev.id);
        if (!card) {
          problems.push(`accuracy: game ${ev.id} (${ev.shortName}) missing from page`);
          continue;
        }
        const away = comp.competitors.find((c) => c.homeAway === 'away');
        const home = comp.competitors.find((c) => c.homeAway === 'home');
        if (!card.names[0]?.includes(away.team.shortDisplayName) || !card.names[1]?.includes(home.team.shortDisplayName))
          problems.push(`accuracy: ${ev.id} teams ${card.names.join(' / ')} != ${away.team.shortDisplayName} / ${home.team.shortDisplayName}`);
        if (comp.status.type.state !== 'pre') {
          const want = [away.score, home.score].map(String);
          if (card.scores.join('-') !== want.join('-')) problems.push(`accuracy: ${ev.shortName} shows ${card.scores.join('-')}, ESPN says ${want.join('-')}`);
          else checked++;
        } else if (card.scores.some((x) => x !== '')) {
          problems.push(`accuracy: ${ev.shortName} has not started but shows a score`);
        }
      }
      console.log(`[${name}] accuracy: ${raw.events.length} NFL games listed, ${checked} scores match ESPN exactly`);
    }
  }

  // Game details open as a sheet over the list: page through games, then dismiss back to the list.
  await page.goto(base + '#/scores?l=nfl', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('a.sc', { timeout: 15_000 }).catch(() => {});
  const cardCount = await page.locator('a.sc').count();
  if (cardCount) {
    await page.locator('a.sc').first().click();
    await page.waitForSelector('.sheet .gh', { timeout: 15_000 }).catch(() => problems.push('game sheet did not render'));
    await page.waitForTimeout(1500);
    if (shots) await page.screenshot({ path: join(shots, `${name}-game.png`), fullPage: false });
    if (!(await page.locator('main.main a.sc').count())) problems.push('sheet: list underneath was unmounted');
    if (cardCount > 1) {
      const before = new URL(page.url()).hash;
      await page.keyboard.press('ArrowRight');
      await page.waitForFunction((h) => location.hash !== h, before, { timeout: 5000 }).catch(() => problems.push('sheet: ArrowRight did not move to the next game'));
      const count = (await page.locator('.sheet__count').innerText().catch(() => '')).replace(/\s+/g, ' ');
      if (!/^2 of \d+$/.test(count)) problems.push(`sheet: pager shows "${count}" after moving to the next game`);
      await page.waitForTimeout(800);
      if (shots) await page.screenshot({ path: join(shots, `${name}-game-2.png`), fullPage: false });
    }
    await page.keyboard.press('Escape');
    await page.waitForSelector('.sheet-layer', { state: 'detached', timeout: 5000 }).catch(() => problems.push('sheet: Escape did not close it'));
    if (!new URL(page.url()).hash.startsWith('#/scores')) problems.push(`sheet: closing returned to ${new URL(page.url()).hash}, expected the scores list`);
  } else {
    problems.push('no NFL games listed');
  }

  // A game link opened directly (shared URL) shows the sheet over Home.
  const direct = await page.locator('main.main a.sc').first().getAttribute('href').catch(() => null);
  if (direct) {
    // Hash-only navigation doesn't reload the document; reload so this is a cold start on the game URL.
    await page.goto(base + direct, { waitUntil: 'domcontentloaded' });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.sheet .gh', { timeout: 15_000 }).catch(() => problems.push('direct game link: sheet did not render'));
    await page.locator('.sheet__close').click();
    await page.waitForSelector('.sheet-layer', { state: 'detached', timeout: 5000 }).catch(() => problems.push('direct game link: close button did not close the sheet'));
  }

  // Light appearance.
  if (shots) {
    await page.evaluate(() => {
      const key = 'homefield:settings:v1';
      const s = JSON.parse(localStorage.getItem(key) || '{}');
      localStorage.setItem(key, JSON.stringify({ ...s, theme: 'light' }));
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    for (const [id, hash] of [['home', '#/'], ['standings', '#/standings?l=nfl']]) {
      await page.goto(base + hash, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => !document.querySelector('.skel'), null, { timeout: 15_000 }).catch(() => {});
      await page.waitForTimeout(600);
      await page.screenshot({ path: join(shots, `${name}-light-${id}.png`), fullPage: false });
    }
    await page.goto(base + '#/scores?l=nfl', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('a.sc', { timeout: 15_000 }).catch(() => {});
    const first = page.locator('main.main a.sc').first();
    if (await first.count()) {
      await first.click();
      await page.waitForSelector('.sheet .gh', { timeout: 15_000 }).catch(() => {});
      await page.waitForTimeout(1200);
      await page.screenshot({ path: join(shots, `${name}-light-game.png`), fullPage: false });
      await page.keyboard.press('Escape');
    }
    await page.evaluate(() => {
      const key = 'homefield:settings:v1';
      const s = JSON.parse(localStorage.getItem(key) || '{}');
      localStorage.setItem(key, JSON.stringify({ ...s, theme: 'dark' }));
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
  }

  // Offline: once the service worker controls the page, the shell must load without network.
  const controlled = await page.evaluate(async () => {
    await navigator.serviceWorker?.ready;
    return !!navigator.serviceWorker?.controller;
  });
  if (controlled) {
    await ctx.setOffline(true);
    await page.goto(base + '#/', { waitUntil: 'domcontentloaded' });
    const shell = await page.locator('.tabbar, .sidenav').count();
    if (!shell) problems.push('offline: app shell did not load');
    const offlineBanner = await page.locator('.banner--offline').count();
    if (!offlineBanner) problems.push('offline: banner not shown');
    if (shots) await page.screenshot({ path: join(shots, `${name}-offline.png`) });
    await ctx.setOffline(false);
  } else {
    problems.push('service worker did not take control');
  }

  // Offline navigation logs net::ERR_INTERNET_DISCONNECTED for provider calls; that is expected.
  // now.core.api.espn.com's CDN caches responses without varying on Origin, so a copy
  // first cached for a non-browser client lacks its public CORS header. The provider
  // retries under another cache key; the browser still logs the first, blocked attempt.
  const known = problems.filter((p) => /now\.core\.api\.espn\.com.*blocked by CORS policy/.test(p));
  if (known.length && newsFallbackOk) console.log(`[${name}] note: ${known.length} top-news request(s) hit ESPN's CDN copy without a CORS header; the retry succeeded`);
  else if (known.length) problems.push('top news: blocked by CORS and no readable response from now.core.api.espn.com');
  const real = problems.filter((p) => !/ERR_INTERNET_DISCONNECTED|Failed to load resource/.test(p) && !known.includes(p));
  console.log(`\n[${name}] requests by host:`, Object.fromEntries(requests));
  if (real.length) {
    failures += real.length;
    console.log(`[${name}] problems:\n  - ${real.join('\n  - ')}`);
  } else {
    console.log(`[${name}] OK`);
  }
  await ctx.close();
}

const phone = { ...devices['iPhone 15 Pro'] };
delete phone.defaultBrowserType;
await run('phone', scale === 1 ? { ...phone, deviceScaleFactor: 1 } : phone);
await run('desktop', { viewport: { width: 1440, height: 900 }, deviceScaleFactor: scale });
await browser.close();
if (snapDir) {
  writeFileSync(join(snapDir, 'missing.txt'), [...missing].join('\n'));
  console.log(`\n${missing.size} site.api.espn.com URL(s) not captured yet${missing.size ? ` (listed in ${join(snapDir, 'missing.txt')})` : ''}`);
  if (missing.size) failures++;
}
process.exit(failures ? 1 : 0);
