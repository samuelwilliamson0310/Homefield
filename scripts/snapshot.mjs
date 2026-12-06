// Captures provider responses with an ordinary Node client so the browser smoke
// test can replay them (see scripts/smoke.mjs and README "Testing").
//
//   NODE_USE_ENV_PROXY=1 node scripts/snapshot.mjs <dir> <urls.txt>
//
// Why: ESPN's site API edge refuses automated headless browsers ("Access
// Denied"), while answering normal clients. We respect that rather than
// disguising the test browser: the browser is served these captured,
// unmodified responses instead of contacting that host itself.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [dir, list] = process.argv.slice(2);
if (!dir || !list) {
  console.error('usage: node scripts/snapshot.mjs <dir> <urls.txt>');
  process.exit(2);
}
mkdirSync(dir, { recursive: true });
export const snapshotName = (url) => createHash('sha1').update(url).digest('hex').slice(0, 16) + '.json';

const urls = [...new Set(readFileSync(list, 'utf8').split('\n').map((s) => s.trim()).filter(Boolean))];
for (const url of urls) {
  // An Origin header makes the server answer exactly as it would a browser app.
  const res = await fetch(url, { headers: { accept: 'application/json', origin: 'https://homefield.example' } });
  const body = await res.text();
  writeFileSync(
    join(dir, snapshotName(url)),
    JSON.stringify({ url, status: res.status, capturedAt: new Date().toISOString(), contentType: res.headers.get('content-type'), cors: res.headers.get('access-control-allow-origin'), body }),
  );
  console.log(res.status, `${(body.length / 1024).toFixed(0)} KB`, url);
  await new Promise((r) => setTimeout(r, 250)); // be gentle
}
