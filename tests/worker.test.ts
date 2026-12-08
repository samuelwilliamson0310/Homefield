import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Push delivery is replaced by a recorder; everything else is the real Worker.
const sent: Array<{ endpoint: string; notice: Record<string, string> }> = [];
const gone = new Set<string>();
vi.mock('../alerts/push.js', async (importActual) => {
  const real = await importActual<{ pushService: (endpoint: string) => boolean }>();
  return {
    pushService: real.pushService,
    keys: async () => ({ publicKey: 'SERVER-PUBLIC-KEY', privateKey: {} }),
    push: async (_pair: unknown, sub: { endpoint: string }, notice: Record<string, string>) => {
      if (!real.pushService(sub.endpoint)) throw Error('Unsupported push service');
      sent.push({ endpoint: sub.endpoint, notice });
      return !gone.has(sub.endpoint);
    },
  };
});

const { default: worker, Watch, MAX_DEVICES, validRules } = await import('../alerts/worker.js');

const ORIGIN = 'https://homefield.fantasticborage1.chatgpt.site';
const board = JSON.parse(readFileSync(new URL('./fixtures/espn/nfl-scoreboard.json', import.meta.url), 'utf8'));

class Storage {
  data = new Map<string, unknown>();
  async get(k: string) {
    return structuredClone(this.data.get(k));
  }
  async put(k: string, v: unknown) {
    this.data.set(k, structuredClone(v));
  }
  async delete(k: string) {
    return this.data.delete(k);
  }
  async list({ prefix = '' } = {}) {
    return new Map([...this.data].filter(([k]) => k.startsWith(prefix)).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, structuredClone(v)]));
  }
}

function setup(vars: Record<string, string> = {}) {
  const storage = new Storage();
  let ready: Promise<unknown> = Promise.resolve();
  const ctx = { storage, blockConcurrencyWhile: (fn: () => Promise<unknown>) => (ready = fn()) };
  const watch = new Watch(ctx, vars);
  const env = { ...vars, WATCH: { getByName: () => watch } };
  const call = async (path: string, body: unknown = {}, opts: { token?: string; origin?: string | null; method?: string } = {}) => {
    await ready;
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (opts.origin !== null) headers.Origin = opts.origin ?? ORIGIN;
    if (opts.token) headers.Authorization = 'Bearer ' + opts.token;
    const method = opts.method ?? 'POST';
    const res = await worker.fetch(new Request('https://alerts.example.workers.dev' + path, { method, headers, body: method === 'POST' ? JSON.stringify(body) : undefined }), env);
    return { status: res.status, json: (await res.json().catch(() => ({}))) as Record<string, string> };
  };
  return { storage, watch, call, tick: async () => (await ready, watch.tick()) };
}

const b64 = (n: number, c: string) => c.repeat(n);
const subscription = (id: string, host = 'https://fcm.googleapis.com/fcm/send/') => ({ endpoint: host + id, expirationTime: null, keys: { p256dh: b64(87, 'B'), auth: b64(22, id[0] ?? 'a') } });
const uuid = () => crypto.randomUUID();

/** What the app does: ask for a challenge, read the proof from the push, enroll with it. */
async function signUp(call: ReturnType<typeof setup>['call'], sub = subscription('phone-1'), rules = {}) {
  const attempt = uuid();
  const challenge = await call('/challenge', { sub, attempt });
  if (challenge.status !== 200) return challenge;
  const proof = sent.at(-1)!.notice.proof;
  return call('/enroll', { sub, rules, attempt }, { token: proof });
}

beforeEach(() => {
  sent.length = 0;
  gone.clear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('alert service access', () => {
  it('only the published site can use it; no password involved', async () => {
    const { call } = setup();
    expect((await call('/public-key', {}, { origin: null })).json).toEqual({ error: 'origin' });
    expect((await call('/public-key', {}, { origin: 'https://evil.chatgpt.site' })).status).toBe(403);
    expect((await call('/public-key')).json).toEqual({ key: 'SERVER-PUBLIC-KEY' });
    expect((await call('/', {}, { method: 'GET', origin: null })).json).toMatchObject({ service: 'homefield-alerts' });
  });

  it('APP_ORIGINS overrides the allowed site', async () => {
    const { call } = setup({ APP_ORIGINS: 'https://a.example, https://b.example' });
    expect((await call('/public-key')).status).toBe(403);
    expect((await call('/public-key', {}, { origin: 'https://b.example' })).status).toBe(200);
  });

  it('the old pairing-code routes are gone', async () => {
    const { call } = setup();
    expect((await call('/key', {}, { token: 'a-long-pairing-code' })).status).toBe(404);
    expect((await call('/connect', { sub: subscription('x'), rules: {} }, { token: 'a-long-pairing-code' })).status).toBe(404);
  });
});

describe('one-tap sign-up', () => {
  it('a phone that receives the encrypted proof is enrolled and gets its own token', async () => {
    const { call, storage } = setup();
    const res = await signUp(call, subscription('phone-1'), { 'nfl:2': ['score', 'final'] });
    expect(res.status).toBe(200);
    expect(res.json.token).toMatch(/^[a-f0-9-]{36}$/);
    const saved = (await storage.get('device:' + res.json.token)) as { rules: unknown };
    expect(saved.rules).toEqual({ 'nfl:2': ['score', 'final'] });
    // The confirmation push carried the proof; it is single-use.
    expect(sent[0].notice).toMatchObject({ title: 'Homefield', tag: 'homefield-test' });
    expect([...storage.data.keys()].some((k) => k.startsWith('pending:'))).toBe(false);
  });

  it('rejects a made-up, reused, mismatched or expired proof', async () => {
    const { call } = setup();
    const sub = subscription('phone-2');
    const attempt = uuid();
    await call('/challenge', { sub, attempt });
    const proof = sent.at(-1)!.notice.proof;
    expect((await call('/enroll', { sub, rules: {}, attempt }, { token: uuid() })).status).toBe(401);
    expect((await call('/enroll', { sub, rules: {}, attempt: uuid() }, { token: proof })).status).toBe(401);
    expect((await call('/enroll', { sub: { ...sub, keys: { ...sub.keys, auth: b64(22, 'z') } }, rules: {}, attempt }, { token: proof })).status).toBe(401);
    expect((await call('/enroll', { sub: subscription('someone-else'), rules: {}, attempt }, { token: proof })).status).toBe(401);
    expect((await call('/enroll', { sub, rules: {}, attempt }, { token: proof })).status).toBe(200);
    expect((await call('/enroll', { sub, rules: {}, attempt }, { token: proof })).status).toBe(401);

    vi.useFakeTimers({ toFake: ['Date'] });
    const later = uuid();
    sent.length = 0;
    vi.setSystemTime(Date.now() + 20_000);
    await call('/challenge', { sub, attempt: later });
    const stale = sent.at(-1)!.notice.proof;
    vi.setSystemTime(Date.now() + 61_000);
    expect((await call('/enroll', { sub, rules: {}, attempt: later }, { token: stale })).json).toEqual({ error: 'proof' });
  });

  it('never posts to anything but a browser push service', async () => {
    const { call } = setup();
    const res = await call('/challenge', { sub: subscription('x', 'https://attacker.example/'), attempt: uuid() });
    expect(res.status).toBe(400);
    expect(sent).toHaveLength(0);
    expect((await call('/challenge', { sub: subscription('x', 'https://fcm.googleapis.com.evil.example/'), attempt: uuid() })).status).toBe(400);
    expect((await signUp(call, subscription('apple', 'https://web.push.apple.com/'))).status).toBe(200);
    expect((await signUp(call, subscription('edge', 'https://wns2-par02p.notify.windows.com/w/?token='))).status).toBe(200);
  });

  it('limits repeat challenges, replaces a re-enrolled phone and caps the number of devices', async () => {
    const { call, storage } = setup();
    const sub = subscription('phone-3');
    expect((await call('/challenge', { sub, attempt: uuid() })).status).toBe(200);
    expect((await call('/challenge', { sub, attempt: uuid() })).json).toEqual({ error: 'busy' });

    const first = await signUp(call, subscription('phone-4'));
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 11_000);
    const again = await signUp(call, subscription('phone-4'));
    expect(again.status).toBe(200);
    expect(await storage.get('device:' + first.json.token)).toBeUndefined();
    expect([...storage.data.keys()].filter((k) => k.startsWith('device:'))).toHaveLength(1);

    for (let i = 1; i < MAX_DEVICES; i++) await storage.put('device:' + uuid(), { sub: subscription('filler-' + i), rules: {}, history: {}, version: 'v' });
    sent.length = 0;
    expect((await call('/challenge', { sub: subscription('one-too-many'), attempt: uuid() })).json).toEqual({ error: 'full' });
    expect(sent).toHaveLength(0);
    // An enrolled phone can still sign up again.
    vi.setSystemTime(Date.now() + 11_000);
    expect((await signUp(call, subscription('phone-4'))).status).toBe(200);
  });
});

describe('enrolled devices', () => {
  it('save, test and remove need the device token', async () => {
    const { call, storage } = setup();
    const { token } = (await signUp(call)).json;
    expect((await call('/save', { rules: { 'nhl:1': ['final'] } }, { token })).status).toBe(200);
    expect(((await storage.get('device:' + token)) as { rules: unknown }).rules).toEqual({ 'nhl:1': ['final'] });
    expect((await call('/save', { rules: { 'ahl:1': ['final'] } }, { token })).status).toBe(400);
    expect((await call('/save', { rules: { 'nfl:1': ['explode'] } }, { token })).status).toBe(400);
    expect((await call('/save', { rules: {} }, { token: uuid() })).status).toBe(401);
    expect((await call('/test', {}, { token })).status).toBe(200);
    expect(sent.at(-1)!.notice.body).toBe('Game alerts are connected.');
    expect((await call('/remove', {}, { token })).status).toBe(200);
    expect((await call('/test', {}, { token })).status).toBe(401);
  });

  it('validates rule shapes', () => {
    expect(validRules({})).toBe(true);
    expect(validRules({ 'nfl:2': ['score'], 'cfb:game:401752900:1796000000': ['start'] })).toBe(true);
    expect(validRules([])).toBe(false);
    expect(validRules(null)).toBe(false);
    expect(validRules({ 'nfl:2': 'score' })).toBe(false);
  });
});

describe('minute check', () => {
  it('fetches each scoreboard once per run for all devices and alerts each follower', async () => {
    const { call, tick } = setup();
    const event = board.events[0];
    const away = event.competitions[0].competitors.find((c: { homeAway: string }) => c.homeAway === 'away');
    const rules = { ['nfl:' + away.team.id]: ['score'] };
    await signUp(call, subscription('fan-1'), rules);
    await signUp(call, subscription('fan-2'), rules);
    sent.length = 0;

    let live = structuredClone(board);
    const fetch = vi.fn(async () => new Response(JSON.stringify(live)));
    vi.stubGlobal('fetch', fetch);
    await tick(); // baseline: nothing old is announced
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(sent).toHaveLength(0);

    live = structuredClone(board);
    const c = live.events[0].competitions[0].competitors.find((x: { homeAway: string }) => x.homeAway === 'away');
    c.score = String(Number(c.score) + 7);
    await tick();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(sent.map((s) => s.endpoint).sort()).toEqual(['https://fcm.googleapis.com/fcm/send/fan-1', 'https://fcm.googleapis.com/fcm/send/fan-2']);
    expect(sent[0].notice.title).toBe('Score update');
  });

  it('drops a device whose push subscription has expired', async () => {
    const { call, tick, storage } = setup();
    const event = board.events[0];
    const home = event.competitions[0].competitors.find((c: { homeAway: string }) => c.homeAway === 'home');
    const sub = subscription('old-phone');
    const { token } = (await signUp(call, sub, { ['nfl:' + home.team.id]: ['score'] })).json;
    let live = structuredClone(board);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(live))));
    await tick();
    gone.add(sub.endpoint);
    live = structuredClone(board);
    const c = live.events[0].competitions[0].competitors.find((x: { homeAway: string }) => x.homeAway === 'home');
    c.score = String(Number(c.score) + 3);
    await tick();
    expect(await storage.get('device:' + token)).toBeUndefined();
  });
});
