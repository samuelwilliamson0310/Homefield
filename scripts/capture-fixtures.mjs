// Captures real provider responses into tests/fixtures/ so normalizer tests run
// against genuine payload shapes. Heavy fields the app never reads are stripped.
// Usage: node scripts/capture-fixtures.mjs   (Node >= 20; behind a proxy set NODE_USE_ENV_PROXY=1)
import { mkdirSync, writeFileSync } from 'node:fs';

const SITE = 'https://site.api.espn.com/apis/site/v2/sports';
const V2 = 'https://site.api.espn.com/apis/v2/sports';
const out = new URL('../tests/fixtures/', import.meta.url);
mkdirSync(new URL('espn/', out), { recursive: true });
mkdirSync(new URL('thesportsdb/', out), { recursive: true });

const STRIP = ['links', 'athletesInvolved', 'commentary', 'videos', 'pickcenter', 'odds', 'againstTheSpread', 'news', 'injuries', 'meta', 'promoModule', 'tickets', 'highlights', 'headlines', 'geoBroadcasts'];
function strip(value) {
  if (Array.isArray(value)) return value.map(strip);
  if (value && typeof value === 'object') {
    const o = {};
    for (const [k, v] of Object.entries(value)) if (!STRIP.includes(k)) o[k] = strip(v);
    return o;
  }
  return value;
}

async function get(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.json();
}

async function save(dir, name, url, keepNews = false) {
  const json = await get(url);
  const data = keepNews ? json : strip(json);
  writeFileSync(new URL(`${dir}/${name}.json`, out), JSON.stringify(data));
  console.log(`saved ${dir}/${name}.json`);
  return json;
}

const nfl = await save('espn', 'nfl-scoreboard', `${SITE}/football/nfl/scoreboard`);
await save('espn', 'cfb-scoreboard', `${SITE}/football/college-football/scoreboard?groups=80`);
await save('espn', 'nhl-scoreboard', `${SITE}/hockey/nhl/scoreboard`);
await save('espn', 'wcbb-scoreboard', `${SITE}/basketball/womens-college-basketball/scoreboard`);
await save('espn', 'mls-scoreboard', `${SITE}/soccer/usa.1/scoreboard`);
await save('espn', 'wc-scoreboard', `${SITE}/soccer/fifa.world/scoreboard`);
await save('espn', 'mlb-scoreboard', `${SITE}/baseball/mlb/scoreboard`);
await save('espn', 'nfl-standings', `${V2}/football/nfl/standings?level=3`);
await save('espn', 'nhl-standings', `${V2}/hockey/nhl/standings?level=3`);
await save('espn', 'epl-standings', `${V2}/soccer/eng.1/standings`);
const cfbStandings = await get(`${V2}/football/college-football/standings`);
// Keep two conferences: the full FBS+FCS tree is ~2.5 MB uncompressed.
cfbStandings.children = cfbStandings.children.filter((c) => ['Southeastern Conference', 'Big Ten Conference'].includes(c.name));
writeFileSync(new URL('espn/cfb-standings.json', out), JSON.stringify(strip(cfbStandings)));
console.log('saved espn/cfb-standings.json');
await save('espn', 'bills-schedule', `${SITE}/football/nfl/teams/2/schedule`);
await save('espn', 'uga-schedule', `${SITE}/football/college-football/teams/61/schedule`);
await save('espn', 'nfl-news', `${SITE}/football/nfl/news?limit=10`, true);
await save('espn', 'top-news', 'https://now.core.api.espn.com/v1/sports/news?limit=10', true);
await save('espn', 'cfb-rankings', `${SITE}/football/college-football/rankings`);
for (const [id, path] of [['nfl', 'football/nfl'], ['wc', 'soccer/fifa.world'], ['mls', 'soccer/usa.1']]) {
  await save('espn', `${id}-teams-core`, `https://sports.core.api.espn.com/v3/sports/${path}/teams?limit=1000`);
}

// A completed and (if any) an in-progress NFL game summary.
const events = nfl.events ?? [];
const final = events.find((e) => e.status?.type?.completed);
const live = events.find((e) => e.status?.type?.state === 'in');
if (final) await save('espn', 'nfl-summary-final', `${SITE}/football/nfl/summary?event=${final.id}`);
if (live) {
  await save('espn', 'nfl-summary-live', `${SITE}/football/nfl/summary?event=${live.id}`);
  const comp = live.competitions[0];
  const base = `https://sports.core.api.espn.com/v2/sports/football/leagues/nfl/events/${live.id}/competitions/${live.id}`;
  const home = comp.competitors.find((c) => c.homeAway === 'home');
  const away = comp.competitors.find((c) => c.homeAway === 'away');
  const live_state = {
    gameId: live.id,
    status: await get(`${base}/status`),
    home: await get(`${base}/competitors/${home.team.id}/score`),
    away: await get(`${base}/competitors/${away.team.id}/score`),
  };
  writeFileSync(new URL('espn/nfl-live-state.json', out), JSON.stringify(live_state));
  console.log('saved espn/nfl-live-state.json');
}

// Completed hockey and soccer games (different summary shapes: goals in `plays` / `keyEvents`).
const nhlYesterday = await get(`${SITE}/hockey/nhl/scoreboard?dates=${new Date(Date.now() - 864e5).toISOString().slice(0, 10).replace(/-/g, '')}`);
const nhlFinal = (nhlYesterday.events ?? []).find((e) => e.status?.type?.completed);
if (nhlFinal) await save('espn', 'nhl-summary-final', `${SITE}/hockey/nhl/summary?event=${nhlFinal.id}`);
const mls = await get(`${SITE}/soccer/usa.1/scoreboard`);
const mlsFinal = (mls.events ?? []).find((e) => e.status?.type?.completed);
if (mlsFinal) await save('espn', 'mls-summary-final', `${SITE}/soccer/usa.1/summary?event=${mlsFinal.id}`);

await save('thesportsdb', 'ahl-eventsday', 'https://www.thesportsdb.com/api/v1/json/123/eventsday.php?d=2026-12-05&l=4738');
writeFileSync(new URL('CAPTURED_AT.txt', out), `${new Date().toISOString()}\n`);
