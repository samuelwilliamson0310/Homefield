/**
 * Live-data verification against the real providers (network required).
 *
 *   npm run test:live        (behind a proxy: NODE_USE_ENV_PROXY=1 npm run test:live)
 *
 * Skipped in the normal test run. For every league it fetches the current
 * scoreboard, normalizes it with the app's own code and checks each game
 * against the raw payload. For games in progress it also checks the 10-second
 * "fast lane" (core API status + score) against the scoreboard.
 */
import { describe, expect, it } from 'vitest';
import { LEAGUES, type LeagueDef } from '../src/config/leagues';
import { normalizeLiveState, normalizeScoreboard } from '../src/providers/espn/normalize';

const LIVE = !!process.env.LIVE;
const SITE = 'https://site.api.espn.com/apis/site/v2/sports';
const CORE = 'https://sports.core.api.espn.com/v2/sports';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function get(url: string): Promise<any> {
  const res = await fetch(url, { headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.json();
}

const espnLeagues = LEAGUES.filter((l): l is LeagueDef & { providers: { espn: { path: string } } } => !!l.providers.espn);

describe.skipIf(!LIVE)('live ESPN data', () => {
  for (const league of espnLeagues) {
    it(`${league.id}: every scoreboard game matches the raw payload`, { timeout: 60_000 }, async () => {
      const qs = new URLSearchParams(league.providers.espn.scoreboardParams ?? {}).toString();
      const raw = await get(`${SITE}/${league.providers.espn.path}/scoreboard${qs ? `?${qs}` : ''}`);
      const board = normalizeScoreboard(raw, league, 'live');
      expect(board.games.length).toBe(raw.events?.length ?? 0);
      for (const ev of raw.events ?? []) {
        const comp = ev.competitions[0];
        const g = board.games.find((x) => x.id === ev.id)!;
        expect(g, ev.shortName).toBeDefined();
        for (const side of ['home', 'away'] as const) {
          const c = comp.competitors.find((x: { homeAway: string }) => x.homeAway === side);
          expect(g[side].team.id).toBe(String(c.team.id));
          if (ev.status.type.state === 'pre') expect(g[side].score, `${ev.shortName} pre-game score`).toBeUndefined();
          else expect(g[side].score, `${ev.shortName} ${side}`).toBe(Number(c.score));
        }
        expect(g.status.state).toBe(ev.status.type.state);
        expect(g.status.completed).toBe(ev.status.type.completed === true && ev.status.type.state === 'post' && !/POSTPONED|CANCEL/.test(ev.status.type.name));
      }
      console.log(`${league.id}: ${board.games.length} games verified (${board.games.filter((x) => x.status.state === 'in').length} live)`);
    });
  }

  it('fast lane (core status + scores) agrees with the scoreboard for live games', { timeout: 120_000 }, async () => {
    let checked = 0;
    for (const league of espnLeagues) {
      const qs = new URLSearchParams(league.providers.espn.scoreboardParams ?? {}).toString();
      const raw = await get(`${SITE}/${league.providers.espn.path}/scoreboard${qs ? `?${qs}` : ''}`);
      const board = normalizeScoreboard(raw, league, 'live');
      const [sport, slug] = league.providers.espn.path.split('/');
      for (const g of board.games.filter((x) => x.status.state === 'in').slice(0, 2)) {
        const base = `${CORE}/${sport}/leagues/${slug}/events/${g.id}/competitions/${g.id}`;
        const [status, home, away] = await Promise.all([get(`${base}/status`), get(`${base}/competitors/${g.home.team.id}/score`), get(`${base}/competitors/${g.away.team.id}/score`)]);
        const live = normalizeLiveState(g.id, status, home, away);
        // Fetched moments apart: allow the fast lane to be ahead, never behind or different.
        expect(live.status.state).not.toBe('pre');
        expect(live.status.period ?? 0).toBeGreaterThanOrEqual(g.status.period ?? 0);
        expect(live.homeScore!).toBeGreaterThanOrEqual(g.home.score!);
        expect(live.awayScore!).toBeGreaterThanOrEqual(g.away.score!);
        if (live.status.period === g.status.period) {
          expect(live.homeScore! - g.home.score!).toBeLessThanOrEqual(league.sport === 'basketball' ? 6 : 8);
          expect(live.awayScore! - g.away.score!).toBeLessThanOrEqual(league.sport === 'basketball' ? 6 : 8);
        }
        console.log(`${league.id} ${g.away.team.abbreviation} ${g.away.score}-${g.home.score} ${g.home.team.abbreviation} (${g.status.shortDetail}) | fast lane ${live.awayScore}-${live.homeScore} (${live.status.shortDetail})`);
        checked++;
      }
    }
    if (!checked) console.log('No live games right now: fast lane not exercised.');
  });
});
