import { DurableObject } from 'cloudflare:workers';
import { keys, push } from './push.js';
import { check, supports, choices, expiredGame } from './events.ts';

const headers = {
  'X-Homefield-Alerts': '3',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
};
const reply = (data, status = 200) => Response.json(data, { status, headers });
const test = { title: 'Homefield', body: 'Game alerts are connected.', tag: 'homefield-test', route: '#/settings' };
export default {
  async fetch(req, env) {
    if (req.method === 'OPTIONS') return new Response(null, { headers });
    if (req.method !== 'POST' || !req.headers.get('Origin')?.endsWith('.chatgpt.site')) return reply({}, 403);
    if (Number(req.headers.get('Content-Length')) > 32768) return reply({}, 413);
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
      const token = req.headers.get('Authorization')?.match(/^Bearer (.+)$/)?.[1];
      const path = new URL(req.url).pathname;
      const code = this.env.PAIRING_CODE;
      if (!code || code.length < 12 || code === 'replace-this-value') return reply({}, 503);
      if (path === '/key' || path === '/connect') {
        if (!token || token !== code) return reply({}, 401);
        if (path === '/key') return reply({ key: this.pair.publicKey });
      } else if (!token || !/^[a-f0-9-]{36}$/.test(token)) return reply({}, 401);
      const { sub, rules } = await req.json();
      const id = 'device:' + (path === '/connect' ? crypto.randomUUID() : token);
      const device = await this.store.get(id);
      if (path !== '/connect' && !device) return reply({}, 401);
      if (path === '/remove') {
        await this.store.delete(id);
        return reply({ ok: true });
      }
      if (path === '/test') return reply({}, (await push(this.pair, device.sub, test)) ? 200 : 410);
      if (
        !['/connect', '/save'].includes(path) ||
        !rules ||
        Object.keys(rules).length > 60 ||
        !Object.entries(rules).every(
          ([k, v]) => supports(k) && Array.isArray(v) && v.every((t) => Object.hasOwn(choices, t)),
        )
      )
        return reply({}, 400);
      if (path === '/connect') {
        if (!(await push(this.pair, sub, test))) return reply({}, 410);
        for (const [old, d] of await this.store.list({ prefix: 'device:' }))
          if (d.sub.endpoint === sub.endpoint) await this.store.delete(old);
      }
      await this.store.put(id, {
        sub: device?.sub ?? sub,
        rules,
        history: device?.history ?? {},
        version: crypto.randomUUID(),
      });
      return reply({ token: id.slice(7) });
    } catch {
      return reply({}, 502);
    }
  }
  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      for (const [id, d] of await this.store.list({ prefix: 'device:' })) {
        for (const key of Object.keys(d.rules)) {
          if (expiredGame(key, Date.now())) delete d.rules[key];
        }
        let expired = false;
        await check(d.rules, d.history, async (notice) => {
          if (!expired && (await this.store.get(id))?.version === d.version)
            expired = !(await push(this.pair, d.sub, notice));
        });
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
