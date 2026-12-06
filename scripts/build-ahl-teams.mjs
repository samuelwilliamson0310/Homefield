// Builds src/providers/thesportsdb/ahl-teams.json from real AHL game data.
//
// TheSportsDB's free tier limits team listings to 10 results, so instead we read
// the daily schedules for recent days (one request per day, paced well under the
// free tier's 30 requests/minute) and collect every team that appears.
// Usage: node scripts/build-ahl-teams.mjs [days=28]
import { writeFileSync } from 'node:fs';

const DAYS = Number(process.argv[2] ?? 28);
const BASE = 'https://www.thesportsdb.com/api/v1/json/123';
const LEAGUE = '4738';
const teams = new Map();
const statuses = new Map();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

for (let i = 0; i < DAYS; i++) {
  const d = new Date(Date.now() - i * 86400_000).toISOString().slice(0, 10);
  const res = await fetch(`${BASE}/eventsday.php?d=${d}&l=${LEAGUE}`);
  if (res.status === 429) { console.warn('rate limited; waiting 60s'); await sleep(60_000); i--; continue; }
  const json = await res.json();
  for (const e of json.events ?? []) {
    statuses.set(e.strStatus, (statuses.get(e.strStatus) ?? 0) + 1);
    for (const side of ['Home', 'Away']) {
      const id = e[`id${side}Team`];
      if (!id || teams.has(id)) continue;
      teams.set(id, { id, name: e[`str${side}Team`], badge: e[`str${side}TeamBadge`] ?? null });
    }
  }
  process.stdout.write(`${d}: ${(json.events ?? []).length} games, ${teams.size} teams\n`);
  await sleep(2500);
}
const list = [...teams.values()].sort((a, b) => a.name.localeCompare(b.name));
writeFileSync(new URL('../src/providers/thesportsdb/ahl-teams.json', import.meta.url), JSON.stringify({ generatedAt: new Date().toISOString(), source: 'TheSportsDB eventsday (free tier)', teams: list }, null, 2) + '\n');
console.log(`Wrote ${list.length} teams. Status values seen:`, Object.fromEntries(statuses));
