// Validates every provider endpoint the app relies on, for every league, and
// writes the result matrix to docs/ENDPOINTS.md.
//
//   NODE_USE_ENV_PROXY=1 npm run validate:endpoints     (proxy flag only needed behind a proxy)
//
// Checks status, CORS (Access-Control-Allow-Origin, required for browser reads),
// payload size and whether the payload actually contains the data we use.
// Requests are sequential and spaced out; the whole run is ~90 small requests.
import { mkdirSync, writeFileSync } from 'node:fs';
import { LEAGUES } from '../src/config/leagues.ts';

const SITE = 'https://site.api.espn.com/apis/site/v2/sports';
const STANDINGS = 'https://site.api.espn.com/apis/v2/sports';
const CORE = 'https://sports.core.api.espn.com/v2/sports';
const CORE_V3 = 'https://sports.core.api.espn.com/v3/sports';
const ORIGIN = 'https://homefield.example'; // any origin: we only check the CORS response header
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const qs = (p) => (p && Object.keys(p).length ? '?' + new URLSearchParams(p) : '');

async function probe(url) {
  await sleep(200);
  const t0 = Date.now();
  try {
    const res = await fetch(url, { headers: { origin: ORIGIN, accept: 'application/json' } });
    const text = await res.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch {}
    return { url, status: res.status, cors: res.headers.get('access-control-allow-origin'), kb: Math.round(text.length / 1024), ms: Date.now() - t0, json };
  } catch (e) {
    return { url, status: 0, error: String(e.cause?.code ?? e.message), json: undefined };
  }
}

function countStandings(node) {
  let n = node?.standings?.entries?.length ?? 0;
  for (const c of node?.children ?? []) n += countStandings(c);
  return n;
}

const rows = [];
function record(league, what, r, detail) {
  const ok = r.status === 200 && r.cors === '*' && detail.ok !== false;
  rows.push({ league, what, status: r.status || r.error, cors: r.cors ?? '—', kb: r.kb ?? '—', detail: detail.text, ok });
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${league.padEnd(5)} ${what.padEnd(14)} ${r.status} cors=${r.cors} ${r.kb ?? '-'}KB ${detail.text}`);
}

const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' }).replaceAll('-', '');

for (const league of LEAGUES) {
  const espn = league.providers.espn;
  if (!espn) continue;
  const path = espn.path;

  const sb = await probe(`${SITE}/${path}/scoreboard${qs(espn.scoreboardParams)}`);
  const events = sb.json?.events ?? [];
  const cal = sb.json?.leagues?.[0]?.calendar?.length ?? 0;
  record(league.id, 'scoreboard', sb, { text: `${events.length} games now; calendar ${cal} entries`, ok: !!sb.json?.leagues });

  const teams = await probe(`${CORE_V3}/${path}/teams?limit=1000`);
  const teamList = (teams.json?.items ?? []).filter((t) => t.active !== false && !t.allstar);
  record(league.id, 'teams (v3)', teams, { text: `${teamList.length} teams, colors ${teamList.filter((t) => t.color).length}`, ok: teamList.length > 0 });

  const st = await probe(`${STANDINGS}/${path}/standings${qs(espn.standingsParams)}`);
  const stCount = countStandings(st.json);
  record(league.id, 'standings', st, { text: stCount ? `${stCount} rows` : 'no table (out of season or tournament)', ok: st.status === 200 });

  const news = await probe(`${SITE}/${path}/news?limit=10`);
  record(league.id, 'news', news, { text: `${news.json?.articles?.length ?? 0} articles`, ok: (news.json?.articles?.length ?? 0) > 0 });

  const team = teamList[0];
  if (team) {
    const sched = await probe(`${SITE}/${path}/teams/${team.id}/schedule`);
    record(league.id, 'team schedule', sched, { text: `${team.abbreviation}: ${sched.json?.events?.length ?? 0} games, record ${sched.json?.team?.recordSummary ?? '—'}`, ok: !!sched.json?.team });
  }

  // Prefer a game in progress or finished, so the summary has content.
  const ev = events.find((e) => e.status?.type?.state === 'in') ?? events.find((e) => e.status?.type?.state === 'post') ?? events[0];
  if (ev) {
    const sum = await probe(`${SITE}/${path}/summary?event=${ev.id}`);
    const j = sum.json ?? {};
    const parts = [`${ev.shortName} (${ev.status?.type?.state})`, j.boxscore?.players?.length ? 'player box' : j.boxscore?.teams?.length ? 'team box' : 'no box', `${(j.plays ?? j.keyEvents ?? []).length || [...(j.drives?.previous ?? []), ...(j.drives?.current ? [j.drives.current] : [])].reduce((n, d) => n + (d.plays?.length ?? 0), 0)} plays/events`];
    record(league.id, 'game summary', sum, { text: parts.join(', '), ok: !!j.header });

    const [sport, slug] = path.split('/');
    const status = await probe(`${CORE}/${sport}/leagues/${slug}/events/${ev.id}/competitions/${ev.id}/status`);
    record(league.id, 'live status', status, { text: `${status.json?.type?.state ?? '?'} ${status.json?.type?.shortDetail ?? ''}`, ok: !!status.json?.type });
  } else {
    rows.push({ league: league.id, what: 'game summary', status: '—', cors: '—', kb: '—', detail: 'no games on the current scoreboard to test', ok: true });
  }

  if (espn.rankings) {
    const rk = await probe(`${SITE}/${path}/rankings`);
    record(league.id, 'rankings', rk, { text: (rk.json?.rankings ?? []).map((p) => p.shortName ?? p.name).join(', '), ok: (rk.json?.rankings?.length ?? 0) > 0 });
  }
}

// Cross-sport headlines and the AHL provider.
const top = await probe('https://now.core.api.espn.com/v1/sports/news?limit=10');
record('all', 'top news', top, { text: `${top.json?.headlines?.length ?? 0} headlines`, ok: (top.json?.headlines?.length ?? 0) > 0 });

const ahl = LEAGUES.find((l) => l.id === 'ahl');
if (ahl?.providers.thesportsdb) {
  for (const offset of [1, 2, 3]) {
    const d = new Date(Date.now() - offset * 86400_000).toISOString().slice(0, 10);
    const r = await probe(`https://www.thesportsdb.com/api/v1/json/123/eventsday.php?d=${d}&l=${ahl.providers.thesportsdb.leagueId}`);
    const n = r.json?.events?.length ?? 0;
    record('ahl', `TSDB ${d}`, r, { text: `${n} games${n ? `, e.g. ${r.json.events[0].strEvent} ${r.json.events[0].intAwayScore ?? ''}-${r.json.events[0].intHomeScore ?? ''} (${r.json.events[0].strStatus ?? ''})` : ''}`, ok: r.status === 200 });
  }
}

// Documented gaps: these site-API endpoints don't allow cross-origin reads, so the app doesn't use them.
const list = await probe(`${SITE}/football/nfl/teams`);
rows.push({ league: 'nfl', what: 'site /teams (unused)', status: list.status, cors: list.cors ?? 'none', kb: list.kb, detail: 'no CORS header: the app uses the v3 core teams list instead', ok: true });
const single = await probe(`${SITE}/football/nfl/teams/2`);
rows.push({ league: 'nfl', what: 'site /teams/{id} (unused)', status: single.status, cors: single.cors ?? 'none', kb: single.kb, detail: 'no CORS header: team info comes from the schedule endpoint instead', ok: true });

const failed = rows.filter((r) => !r.ok);
const md = [
  '# Endpoint validation',
  '',
  `Generated by \`npm run validate:endpoints\` on ${new Date().toISOString()} (US Eastern date ${today}).`,
  '',
  '"CORS" is the `Access-Control-Allow-Origin` response header; `*` means a browser app may read the response directly.',
  'ESPN endpoints are unofficial and undocumented: this file records what was observed, not a guarantee.',
  '',
  `Result: ${rows.length - failed.length}/${rows.length} checks passed.`,
  '',
  '| League | Endpoint | HTTP | CORS | KB | What came back | OK |',
  '| --- | --- | --- | --- | --- | --- | --- |',
  ...rows.map((r) => `| ${r.league} | ${r.what} | ${r.status} | ${r.cors} | ${r.kb} | ${String(r.detail).replaceAll('|', '/')} | ${r.ok ? '✅' : '❌'} |`),
  '',
].join('\n');
mkdirSync('docs', { recursive: true });
writeFileSync('docs/ENDPOINTS.md', md);
console.log(`\n${rows.length - failed.length}/${rows.length} passed; wrote docs/ENDPOINTS.md`);
process.exit(failed.length ? 1 : 0);
