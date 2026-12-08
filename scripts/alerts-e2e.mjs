// Browser test of one-tap phone notifications against a built site.
//
//   VITE_ALERTS_URL=https://alerts.homefield.test npx vite build --outDir /tmp/hf-alerts
//   npx vite preview --outDir /tmp/hf-alerts --port 4174 &
//   node scripts/alerts-e2e.mjs http://localhost:4174/
//
// Runs the real app and service worker in Chromium. Two things are stood in:
// the alert service (answered here, speaking the Worker's protocol, which
// tests/worker.test.ts covers) and the browser's push subscription (headless
// Chromium can't reach a push service). The confirmation push itself is
// delivered to the service worker through Chrome DevTools, the same path a
// real push takes from there on.
import { createRequire } from 'node:module';

const { chromium } = createRequire(import.meta.url)('playwright');
const base = (process.argv[2] ?? 'http://localhost:4174/').replace(/\/?$/, '/');
const SERVICE = 'https://alerts.homefield.test';
const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/e2e-device';
const failures = [];
const expect = (ok, what) => (ok ? console.log('  ✓', what) : (failures.push(what), console.log('  ✗', what)));

// Stand-in push subscription (the page's PushManager), installed before the app loads.
function fakePush(endpoint) {
  let current = null;
  const make = (key) => ({
    endpoint,
    expirationTime: null,
    options: { applicationServerKey: key, userVisibleOnly: true },
    toJSON: () => ({ endpoint, expirationTime: null, keys: { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) } }),
    unsubscribe: async () => ((current = null), true),
  });
  PushManager.prototype.subscribe = async function (opts) {
    if (!opts?.userVisibleOnly || !opts.applicationServerKey) throw new DOMException('bad options', 'NotAllowedError');
    return (current = make(opts.applicationServerKey));
  };
  PushManager.prototype.getSubscription = async () => current;
}

async function scenario(name, fn, { service = 'ok' } = {}) {
  console.log(name);
  // Full Chromium (new headless): the headless shell always reports notifications as denied.
  const browser = await chromium.launch({ channel: 'chromium' });
  const ctx = await browser.newContext({ serviceWorkers: 'allow', permissions: ['notifications'], viewport: { width: 430, height: 900 } });
  await ctx.addInitScript(fakePush, ENDPOINT);
  // Provider data is irrelevant here.
  await ctx.route(/espn\.com|thesportsdb\.com|espncdn\.com/, (r) => r.abort());
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('ServiceWorker.enable');
  let registrationId;
  cdp.on('ServiceWorker.workerRegistrationUpdated', ({ registrations }) => {
    const r = registrations.find((x) => x.scopeURL.startsWith(base) && !x.isDeleted);
    if (r) registrationId = r.registrationId;
  });

  const calls = [];
  const pending = new Map();
  await ctx.route(SERVICE + '/**', async (route) => {
    const req = route.request();
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'Content-Type, Authorization', 'access-control-allow-methods': 'POST, OPTIONS' };
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const path = new URL(req.url()).pathname;
    const body = req.postDataJSON() ?? {};
    const auth = req.headers()['authorization'];
    calls.push({ path, body, auth, origin: req.headers()['origin'] });
    const json = (data, status = 200) => route.fulfill({ status, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(data) });
    if (service === 'origin') return json({ error: 'origin' }, 403);
    if (path === '/public-key') return json({ key: 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U' });
    if (path === '/challenge') {
      const proof = crypto.randomUUID();
      pending.set(proof, body);
      const data = JSON.stringify({ title: 'Homefield', body: 'Turning on game alerts…', tag: 'homefield-test', route: '#/settings', proof, attempt: body.attempt });
      // Deliver the encrypted-push equivalent straight to the service worker.
      setTimeout(() => cdp.send('ServiceWorker.deliverPushMessage', { origin: new URL(base).origin, registrationId, data }).catch((e) => failures.push('push delivery: ' + e.message)), 300);
      return json({ sent: true });
    }
    if (path === '/enroll') {
      const proof = auth?.replace(/^Bearer /, '');
      const p = pending.get(proof);
      if (!p || p.attempt !== body.attempt || p.sub.endpoint !== body.sub.endpoint) return json({ error: 'proof' }, 401);
      pending.delete(proof);
      return json({ token: '11111111-2222-4333-8444-555555555555' });
    }
    if (['/save', '/test', '/remove'].includes(path)) return auth === 'Bearer 11111111-2222-4333-8444-555555555555' ? json({ ok: true }) : json({ error: 'unknown-device' }, 401);
    return json({ error: 'not-found' }, 404);
  });

  await page.goto(base + '#/settings');
  await page.waitForFunction(() => navigator.serviceWorker?.controller, null, { timeout: 20000 }).catch(() => {});
  // Reload once so the page is controlled from the start (as on any later visit).
  await page.waitForTimeout(500);
  await page.reload().catch(() => {});
  await page.waitForFunction(() => navigator.serviceWorker?.controller, null, { timeout: 20000 });
  await fn({ page, calls, errors });
  expect(!errors.length, 'no script errors' + (errors.length ? ': ' + errors.join('; ') : ''));
  await browser.close();
}

const stored = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('homefield.game-alerts.v1') || '{}'));

await scenario('Settings: one tap, nothing to type', async ({ page, calls }) => {
  expect((await page.locator('input[aria-label="Worker URL"], input[aria-label="Pairing code"]').count()) === 0, 'no address or code fields');
  const button = page.getByRole('button', { name: 'Turn on phone notifications' });
  expect(await button.isVisible(), '"Turn on phone notifications" button shown');
  await button.click();
  await page.getByText('Phone notifications are on.').waitFor({ timeout: 20000 }).catch(() => {});
  const s = await stored(page);
  expect(s.device?.token === '11111111-2222-4333-8444-555555555555' && s.device?.url === SERVICE, 'device enrolled with the built-in service');
  expect(calls.map((c) => c.path).join(' ') === '/public-key /challenge /enroll', `service calls in order (${calls.map((c) => c.path).join(' ')})`);
  expect(calls.every((c) => c.origin === new URL(base).origin), 'requests carry the site origin');
  expect(!calls[0].auth && !calls[1].auth, 'no credentials sent to sign up');
  expect(calls[1].body.sub?.keys?.p256dh?.length === 87 && /^[0-9a-f-]{36}$/.test(calls[1].body.attempt), 'challenge sends the subscription and an attempt id');
  expect(await page.getByText('On for this device.').isVisible(), 'settings show phone alerts on');

  await page.getByRole('button', { name: 'Send test' }).click();
  await page.getByText('Test sent.').waitFor({ timeout: 5000 }).catch(() => {});
  expect(calls.at(-1).path === '/test', 'send test uses the device token');

  await page.getByRole('button', { name: 'Turn off' }).click();
  await page.getByRole('button', { name: 'Turn on phone notifications' }).waitFor({ timeout: 5000 }).catch(() => {});
  expect(calls.at(-1).path === '/remove' && !(await stored(page)).device, 'turn off removes the device');
});

await scenario('Choosing an alert turns phone notifications on by itself', async ({ page, calls }) => {
  await page.locator('details.alert-team summary').first().click();
  await page.locator('details.alert-team[open] input.switch').first().check();
  await page.getByText('Phone notifications are on.').waitFor({ timeout: 20000 }).catch(() => {});
  const s = await stored(page);
  expect(!!s.device?.token, 'enrolled after turning on a team alert');
  const enroll = calls.find((c) => c.path === '/enroll');
  expect(enroll && Object.values(enroll.body.rules).some((v) => v.length), 'the chosen alert is sent with the sign-up');
});

await scenario(
  'A copy on another site gets a clear message',
  async ({ page }) => {
    await page.getByRole('button', { name: 'Turn on phone notifications' }).click();
    await page.getByText('Phone notifications only work on the published Homefield site.').waitFor({ timeout: 10000 }).catch(() => {});
    expect(await page.getByText('Phone notifications only work on the published Homefield site.').isVisible(), 'origin refusal explained');
    expect(!(await stored(page)).device, 'nothing saved');
  },
  { service: 'origin' },
);

console.log(failures.length ? `\n${failures.length} failure(s)` : '\nAll alert checks passed');
process.exit(failures.length ? 1 : 0);
