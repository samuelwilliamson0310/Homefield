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
      await page.waitForSelector('a.game', { timeout: 15_000 }).catch(() => {});
      const cards = await page.$$eval('a.game', (els) =>
        els.map((a) => ({
          id: a.getAttribute('href').split('/').pop(),
          names: [...a.querySelectorAll('.game__name')].map((n) => n.textContent.trim()),
          scores: [...a.querySelectorAll('.game__score')].map((n) => n.textContent.trim()),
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

  // Open the first game on the scores page (game center).
  await page.goto(base + '#/scores?l=nfl', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('a.game', { timeout: 15_000 }).catch(() => {});
  const firstGame = page.locator('a.game').first();
  if (await firstGame.count()) {
    await firstGame.click();
    await page.waitForSelector('.gc-head', { timeout: 15_000 }).catch(() => problems.push('game center did not render'));
    await page.waitForTimeout(1500);
    if (shots) await page.screenshot({ path: join(shots, `${name}-game.png`), fullPage: false });
  } else {
    problems.push('no NFL games listed');
  }

  // Offline: once the service worker controls the page, the shell must load without network.
  const controlled = await page.evaluate(async () => {
    await navigator.serviceWorker?.ready;
    return !!navigator.serviceWorker?.controller;
  });
  if (controlled) {
    await ctx.setOffline(true);
    await page.goto(base + '#/', { waitUntil: 'domcontentloaded' });
    const shell = await page.locator('.bottomnav, .sidenav').count();
    if (!shell) problems.push('offline: app shell did not load');
    const offlineBanner = await page.locator('.banner--offline').count();
    if (!offlineBanner) problems.push('offline: banner not shown');
    if (shots) await page.screenshot({ path: join(shots, `${name}-offline.png`) });
    await ctx.setOffline(false);
  } else {
    problems.push('service worker did not take control');
  }

  // Offline navigation logs net::ERR_INTERNET_DISCONNECTED for provider calls; that is expected.
  const real = problems.filter((p) => !/ERR_INTERNET_DISCONNECTED|Failed to load resource/.test(p));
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
