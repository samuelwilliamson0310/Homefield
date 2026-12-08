import { DurableObject } from 'cloudflare:workers';
import { keys, push, pushService } from './push.js';
import { check, loadJson, supports, choices, expiredGame } from './events.ts';

// One shared alert service for everyone who uses the published Homefield site.
// Nobody enters an address or a code: the app has this Worker's address built
// in, and a phone signs up by proving it receives this service's pushes.
//
// The published site(s) allowed to sign up. Override with the APP_ORIGINS
// variable (comma-separated) if the site moves.
const DEFAULT_ORIGINS = 'https://homefield.fantasticborage1.chatgpt.site';
// A free-plan Worker run may make 50 outbound requests: up to 11 scoreboards
// plus one push per alert. Alerts over budget wait for the next minute.
export const MAX_DEVICES = 30;
const MAX_PENDING = 12;
const PROOF_TTL = 60_000;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const VERSION = '4';

const headers = {
  'X-Homefield-Alerts': VERSION,
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
};
const reply = (data, status = 200) => Response.json(data, { status, headers });
const fail = (error, status) => reply({ error }, status);
const TEST = { title: 'Homefield', body: 'Game alerts are connected.', tag: 'homefield-test', route: '#/settings' };
const CONFIRM = { title: 'Homefield', body: 'Turning on game alerts…', tag: 'homefield-test', route: '#/settings' };

export function allowedOrigin(env, origin) {
  if (!origin) return false;
  return (env.APP_ORIGINS || DEFAULT_ORIGINS)
    .split(',')
    .map((o) => o.trim())
    .includes(origin);
}

export function validSub(sub) {
  return (
    !!sub &&
    typeof sub.endpoint === 'string' &&
    sub.endpoint.length <= 2048 &&
    JSON.stringify(sub).length <= 3000 &&
    pushService(sub.endpoint) &&
    /^[A-Za-z0-9_-]{87}$/.test(sub.keys?.p256dh) &&
    /^[A-Za-z0-9_-]{22}$/.test(sub.keys?.auth)
  );
}

export function validRules(rules) {
  return (
    !!rules &&
    typeof rules === 'object' &&
    !Array.isArray(rules) &&
    Object.keys(rules).length <= 60 &&
    Object.entries(rules).every(
      ([k, v]) => supports(k) && Array.isArray(v) && v.length <= 7 && v.every((t) => Object.hasOwn(choices, t)),
    )
  );
}

const keyOf = (sub) => sub.keys.p256dh + ':' + sub.keys.auth;

export default {
  async fetch(req, env) {
    if (req.method === 'OPTIONS') return new Response(null, { headers });
    // Credential-free health check: open the Worker address in a browser.
    if (req.method === 'GET' && new URL(req.url).pathname === '/') return reply({ service: 'homefield-alerts', version: VERSION });
    if (req.method !== 'POST') return fail('method', 405);
    if (!allowedOrigin(env, req.headers.get('Origin'))) return fail('origin', 403);
    if (Number(req.headers.get('Content-Length')) > 32768) return fail('size', 413);
    return env.WATCH.getByName('home').fetch(req);
  },
  async scheduled(_, env) {
    await env.WATCH.getByName('home').tick();
  },
};

export class Watch extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.store = ctx.storage;
    ctx.blockConcurrencyWhile(async () => {
      this.pair = await this.store.get('vapid');
      if (!this.pair) {
        this.pair = await keys();
        await this.store.put('vapid', this.pair);
      }
    });
  }

  async fetch(req) {
    try {
      const path = new URL(req.url).pathname;
      const bearer = req.headers.get('Authorization')?.match(/^Bearer (.+)$/)?.[1];
      const token = bearer && UUID.test(bearer) ? bearer : undefined;
      const body = await req.json().catch(() => ({}));
      switch (path) {
        case '/public-key':
          return reply({ key: this.pair.publicKey });
        case '/challenge':
          return await this.challenge(body.sub, body.attempt);
        case '/enroll':
          return await this.enroll(token, body);
        case '/save':
        case '/test':
        case '/remove':
          return await this.device(path, token, body);
        default:
          return fail('not-found', 404);
      }
    } catch {
      return fail('server', 502);
    }
  }

  async devices() {
    return [...(await this.store.list({ prefix: 'device:' }))];
  }

  /** Step 1 of sign-up: send an encrypted, single-use proof that only the receiving installation can read. */
  async challenge(sub, attempt) {
    if (!validSub(sub) || typeof attempt !== 'string' || !UUID.test(attempt)) return fail('bad-request', 400);
    const now = Date.now();
    let open = 0;
    for (const [key, item] of await this.store.list({ prefix: 'pending:' })) {
      if (item.until <= now) await this.store.delete(key);
      else if (item.endpoint === sub.endpoint && item.until - PROOF_TTL > now - 10_000) return fail('busy', 429);
      else open++;
    }
    if (open >= MAX_PENDING) return fail('busy', 429);
    const others = (await this.devices()).filter(([, d]) => d.sub.endpoint !== sub.endpoint);
    if (others.length >= MAX_DEVICES) return fail('full', 503);
    const proof = crypto.randomUUID();
    await this.store.put('pending:' + proof, { endpoint: sub.endpoint, keys: keyOf(sub), attempt, until: now + PROOF_TTL });
    if (await push(this.pair, sub, { ...CONFIRM, proof, attempt })) return reply({ sent: true });
    await this.store.delete('pending:' + proof);
    return fail('expired', 410);
  }

  /** Step 2: the app returns the proof; the device is saved and gets its own token. */
  async enroll(proof, { sub, rules, attempt }) {
    if (!proof) return fail('proof', 401);
    if (!validSub(sub) || !validRules(rules)) return fail('bad-request', 400);
    const pending = await this.store.get('pending:' + proof);
    if (!pending || pending.until <= Date.now() || pending.attempt !== attempt || pending.endpoint !== sub.endpoint || pending.keys !== keyOf(sub))
      return fail('proof', 401);
    await this.store.delete('pending:' + proof);
    let count = 0;
    for (const [key, d] of await this.devices()) {
      // Signing up again from the same phone replaces its old record.
      if (d.sub.endpoint === sub.endpoint) await this.store.delete(key);
      else count++;
    }
    if (count >= MAX_DEVICES) return fail('full', 503);
    const token = crypto.randomUUID();
    await this.store.put('device:' + token, {
      sub: { endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } },
      rules,
      history: {},
      version: crypto.randomUUID(),
    });
    return reply({ token });
  }

  async device(path, token, { rules }) {
    const id = 'device:' + token;
    const d = token && (await this.store.get(id));
    if (!d) return fail('unknown-device', 401);
    if (path === '/remove') {
      await this.store.delete(id);
      return reply({ ok: true });
    }
    if (path === '/test') return (await push(this.pair, d.sub, TEST)) ? reply({ ok: true }) : fail('expired', 410);
    if (!validRules(rules)) return fail('bad-request', 400);
    await this.store.put(id, { ...d, rules, version: crypto.randomUUID() });
    return reply({ token });
  }

  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      const now = Date.now();
      for (const [key, item] of await this.store.list({ prefix: 'pending:' }))
        if (item.until <= now) await this.store.delete(key);
      // Each league's scoreboard is fetched once per run and shared by every device.
      const boards = new Map();
      const load = (url) => {
        if (!boards.has(url)) boards.set(url, loadJson(url));
        return boards.get(url);
      };
      for (const [id, d] of await this.devices()) {
        for (const key of Object.keys(d.rules)) {
          if (expiredGame(key, Date.now())) delete d.rules[key];
        }
        let expired = false;
        await check(
          d.rules,
          d.history,
          async (notice) => {
            if (!expired && (await this.store.get(id))?.version === d.version)
              expired = !(await push(this.pair, d.sub, notice));
          },
          load,
        );
        if ((await this.store.get(id))?.version === d.version) {
          if (expired) await this.store.delete(id);
          else await this.store.put(id, d);
        }
      }
    } finally {
      this.running = false;
    }
  }
}
