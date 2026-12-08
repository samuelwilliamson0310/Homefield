// Web Push payload encryption (RFC 8291) and VAPID (RFC 8292).
const bytes = (s) => new TextEncoder().encode(s);
const join = (...chunks) => Uint8Array.from(chunks.flatMap((c) => Array.from(c)));
const encode = (b) =>
  btoa(String.fromCharCode(...new Uint8Array(b)))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');
const decode = (s) => Uint8Array.from(atob(s.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
const jwtPart = (o) => encode(bytes(JSON.stringify(o)));
const api = crypto.subtle;
const sign = { name: 'ECDSA', namedCurve: 'P-256' };
const dh = { name: 'ECDH', namedCurve: 'P-256' };
export async function keys() {
  const pair = await api.generateKey(sign, true, ['sign', 'verify']);
  return {
    publicKey: encode(await api.exportKey('raw', pair.publicKey)),
    privateKey: await api.exportKey('jwk', pair.privateKey),
  };
}
async function derive(secret, salt, info, length) {
  const key = await api.importKey('raw', secret, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await api.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8));
}
// Browser push services only, so the Worker never posts anywhere else.
const SERVICES = ['https://web.push.apple.com', 'https://fcm.googleapis.com', 'https://updates.push.services.mozilla.com'];
export function pushService(endpoint) {
  try {
    const url = new URL(endpoint);
    if (url.username || url.password || url.protocol !== 'https:') return false;
    return SERVICES.includes(url.origin) || /^https:\/\/[a-z0-9-]+\.notify\.windows\.com$/.test(url.origin);
  } catch {
    return false;
  }
}
export async function push(pair, sub, notice) {
  if (!pushService(sub.endpoint)) throw Error('Unsupported push service');
  const url = new URL(sub.endpoint);
  const jwt =
    jwtPart({ typ: 'JWT', alg: 'ES256' }) +
    '.' +
    jwtPart({
      aud: url.origin,
      exp: Math.floor(Date.now() / 1000) + 3600,
      sub: 'https://github.com/samuelwilliamson0310/Homefield',
    });
  const key = await api.importKey('jwk', pair.privateKey, sign, false, ['sign']);
  const signature = encode(await api.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, bytes(jwt)));
  const sender = await api.generateKey(dh, true, ['deriveBits']);
  const pub = new Uint8Array(await api.exportKey('raw', sender.publicKey));
  const receiver = decode(sub.keys.p256dh);
  const peer = await api.importKey('raw', receiver, dh, false, []);
  const shared = await api.deriveBits({ name: 'ECDH', public: peer }, sender.privateKey, 256);
  const ikm = await derive(shared, decode(sub.keys.auth), join(bytes('WebPush: info\0'), receiver, pub), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const raw = await derive(ikm, salt, bytes('Content-Encoding: aes128gcm\0'), 16);
  const iv = await derive(ikm, salt, bytes('Content-Encoding: nonce\0'), 12);
  const aes = await api.importKey('raw', raw, 'AES-GCM', false, ['encrypt']);
  const data = await api.encrypt({ name: 'AES-GCM', iv }, aes, join(bytes(JSON.stringify(notice)), [2]));
  const body = join(salt, [0, 0, 16, 0, 65], pub, new Uint8Array(data));
  const res = await fetch(url, {
    method: 'POST',
    // Workers on the configured compatibility date support manual redirects.
    // Never forward the signed request. The non-2xx check below rejects redirects.
    redirect: 'manual',
    headers: {
      Authorization: 'vapid t=' + jwt + '.' + signature + ', k=' + pair.publicKey,
      TTL: '300',
      Urgency: 'high',
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
    },
    body,
  });
  if (res.status === 404 || res.status === 410) return false;
  if (!res.ok) throw Error('Push refused');
  return true;
}
