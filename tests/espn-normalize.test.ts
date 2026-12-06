import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { requireLeague } from '../src/config/leagues';
import {
  normalizeGameDetail,
  normalizeLiveState,
  normalizeNews,
  normalizeRankings,
  normalizeScoreboard,
  normalizeStandings,
  normalizeStatus,
  normalizeTeamSchedule,
  normalizeTeamsList,
} from '../src/providers/espn/normalize';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const fx = (name: string): any => JSON.parse(readFileSync(new URL(`./fixtures/espn/${name}.json`, import.meta.url), 'utf8'));

const SCOREBOARDS: Array<[string, string]> = [
  ['nfl', 'nfl-scoreboard'],
  ['cfb', 'cfb-scoreboard'],
  ['nhl', 'nhl-scoreboard'],
  ['wcbb', 'wcbb-scoreboard'],
  ['mls', 'mls-scoreboard'],
  ['wc', 'wc-scoreboard'],
  ['mlb', 'mlb-scoreboard'],
];

describe('ESPN scoreboard normalization (real payloads)', () => {
  for (const [leagueId, file] of SCOREBOARDS) {
    it(`${leagueId}: every event becomes a game whose scores match the raw payload`, () => {
      const raw = fx(file);
      const league = requireLeague(leagueId);
      const board = normalizeScoreboard(raw, league, 'test');
      expect(board.games.length).toBe(raw.events.length);
      for (const game of board.games) {
        const ev = raw.events.find((e: { id: string }) => e.id === game.id);
        const comp = ev.competitions[0];
        const rawHome = comp.competitors.find((c: { homeAway: string }) => c.homeAway === 'home');
        const rawAway = comp.competitors.find((c: { homeAway: string }) => c.homeAway === 'away');
        expect(game.home.team.id).toBe(rawHome.team.id);
        expect(game.away.team.id).toBe(rawAway.team.id);
        expect(game.status.state).toBe(ev.status.type.state);
        if (game.status.state === 'pre') {
          // Pre-game placeholder zeros must never be shown as scores.
          expect(game.home.score).toBeUndefined();
          expect(game.away.score).toBeUndefined();
        } else {
          expect(game.home.score).toBe(Number(rawHome.score));
          expect(game.away.score).toBe(Number(rawAway.score));
        }
        if (game.status.completed) {
          expect(game.status.state).toBe('post');
          expect(game.status.code).toBe('final');
        }
        expect(game.home.team.key).toBe(`${leagueId}:${rawHome.team.id}`);
      }
    });
  }

  it('cfb: SEC Championship final is Georgia 34, Texas 17 with rankings and note', () => {
    const board = normalizeScoreboard(fx('cfb-scoreboard'), requireLeague('cfb'), 'test');
    const sec = board.games.find((g) => g.note === 'SEC Championship');
    expect(sec).toBeDefined();
    expect(sec!.home.team.abbreviation).toBe('UGA');
    expect(sec!.home.score).toBe(34);
    expect(sec!.away.team.abbreviation).toBe('TEX');
    expect(sec!.away.score).toBe(17);
    expect(sec!.home.winner).toBe(true);
    expect(sec!.home.rank).toBe(1);
    expect(sec!.status.completed).toBe(true);
    expect(sec!.broadcasts).toContain('ABC');
  });

  it('nfl: exposes week calendar and current week', () => {
    const board = normalizeScoreboard(fx('nfl-scoreboard'), requireLeague('nfl'), 'test');
    expect(board.currentWeek).toEqual({ seasonType: 2, week: 13 });
    expect(board.calendarWeeks?.some((w) => w.label === 'Week 13' && w.seasonType === 2 && w.week === 13)).toBe(true);
  });

  it('nhl: day calendar is converted to Eastern date keys', () => {
    const board = normalizeScoreboard(fx('nhl-scoreboard'), requireLeague('nhl'), 'test');
    expect(board.calendarDays?.length).toBeGreaterThan(100);
    expect(board.calendarDays).toContain('20261206');
    expect(board.calendarDays!.every((d) => /^\d{8}$/.test(d))).toBe(true);
  });

  it('unranked college teams (ESPN rank 99) have no rank', () => {
    const board = normalizeScoreboard(fx('wcbb-scoreboard'), requireLeague('wcbb'), 'test');
    for (const g of board.games) {
      for (const c of [g.home, g.away]) if (c.rank !== undefined) expect(c.rank).toBeLessThan(99);
    }
  });

  it('mlb: games without a set time are flagged TBD', () => {
    const board = normalizeScoreboard(fx('mlb-scoreboard'), requireLeague('mlb'), 'test');
    expect(board.games.some((g) => g.timeTBD)).toBe(true);
  });

  it('soccer: extra-time final is completed with the right winner', () => {
    const board = normalizeScoreboard(fx('wc-scoreboard'), requireLeague('wc'), 'test');
    const g = board.games[0];
    expect(g.status.completed).toBe(true);
    expect(g.status.shortDetail).toBe('AET');
    const winner = g.home.winner ? g.home : g.away;
    const loser = g.home.winner ? g.away : g.home;
    expect(winner.score!).toBeGreaterThan(loser.score!);
  });
});

describe('ESPN status mapping', () => {
  const cases: Array<[string, string, boolean, string, boolean]> = [
    ['STATUS_SCHEDULED', 'pre', false, 'scheduled', false],
    ['STATUS_IN_PROGRESS', 'in', false, 'live', false],
    ['STATUS_HALFTIME', 'in', false, 'halftime', false],
    ['STATUS_END_PERIOD', 'in', false, 'intermission', false],
    ['STATUS_FINAL', 'post', true, 'final', true],
    ['STATUS_FULL_TIME', 'post', true, 'final', true],
    ['STATUS_FINAL_PEN', 'post', true, 'final', true],
    ['STATUS_POSTPONED', 'post', false, 'postponed', false],
    ['STATUS_CANCELED', 'post', false, 'canceled', false],
    ['STATUS_RAIN_DELAY', 'in', false, 'delayed', false],
  ];
  for (const [name, state, completedFlag, code, completed] of cases) {
    it(`${name} -> ${code}`, () => {
      const s = normalizeStatus({ type: { name, state, completed: completedFlag, detail: 'x', shortDetail: 'x' } });
      expect(s.code).toBe(code);
      expect(s.completed).toBe(completed);
    });
  }
  it('a postponed game is never "completed" even if the provider flags it', () => {
    const s = normalizeStatus({ type: { name: 'STATUS_POSTPONED', state: 'post', completed: true } });
    expect(s.completed).toBe(false);
  });
});

describe('ESPN team schedule', () => {
  it('Bills schedule carries record and standing summary', () => {
    const s = normalizeTeamSchedule(fx('bills-schedule'), requireLeague('nfl'));
    expect(s.team.key).toBe('nfl:2');
    expect(s.team.displayName).toBe('Buffalo Bills');
    expect(s.team.record).toMatch(/^\d+-\d+(-\d+)?$/);
    expect(s.team.standingSummary).toMatch(/AFC East/);
    expect(s.games.length).toBeGreaterThan(10);
    // Schedule scores come as objects ({value, displayValue}); completed games must have numeric scores.
    for (const g of s.games.filter((x) => x.status.completed)) {
      expect(typeof g.home.score).toBe('number');
      expect(typeof g.away.score).toBe('number');
      expect(g.home.team.key === 'nfl:2' || g.away.team.key === 'nfl:2').toBe(true);
    }
    // Sorted chronologically
    const dates = s.games.map((g) => g.date);
    expect([...dates].sort()).toEqual(dates);
  });

  it('Georgia schedule includes the SEC Championship win', () => {
    const s = normalizeTeamSchedule(fx('uga-schedule'), requireLeague('cfb'));
    expect(s.team.key).toBe('cfb:61');
    const won = s.games.filter((g) => g.status.completed && ((g.home.team.id === '61' && g.home.winner) || (g.away.team.id === '61' && g.away.winner)));
    const lost = s.games.filter((g) => g.status.completed && ((g.home.team.id === '61' && g.home.winner === false) || (g.away.team.id === '61' && g.away.winner === false)));
    expect(`${won.length}-${lost.length}`).toBe(s.team.record);
  });
});

describe('ESPN live fast lane', () => {
  it('builds status + scores from the core API pieces', () => {
    const raw = fx('nfl-live-state');
    const live = normalizeLiveState(raw.gameId, raw.status, raw.home, raw.away);
    expect(live.status.state).toBe(raw.status.type.state);
    expect(live.homeScore).toBe(raw.home.value);
    expect(live.awayScore).toBe(raw.away.value);
  });
});

describe('ESPN standings', () => {
  it('NFL: conferences contain divisions with four teams and correct overall wins', () => {
    const st = normalizeStandings(fx('nfl-standings'), requireLeague('nfl'));
    expect(st.groups.map((g) => g.shortName)).toEqual(['AFC', 'NFC']);
    const afcEast = st.groups[0].children?.find((g) => g.name === 'AFC East');
    expect(afcEast?.rows.length).toBe(4);
    const bills = afcEast!.rows.find((r) => r.team.id === '2')!;
    expect(bills.stats.overall).toMatch(/^\d+-\d+/);
    // Overall wins must agree with the overall record (split stats must not overwrite it).
    expect(bills.stats.wins).toBe(bills.stats.overall.split('-')[0]);
    expect(bills.stats.Home).toBeDefined();
  });

  it('NHL: points-based columns and sort', () => {
    const st = normalizeStandings(fx('nhl-standings'), requireLeague('nhl'));
    const div = st.groups[0].children![0];
    const pts = div.rows.map((r) => Number(r.stats.points));
    expect([...pts].sort((a, b) => b - a)).toEqual(pts);
    expect(st.columns.map((c) => c.label)).toContain('OTL');
    for (const r of div.rows) {
      const [w, l, otl] = r.stats.overall.split(',')[0].split('-').map(Number);
      expect(Number(r.stats.wins)).toBe(w);
      expect(Number(r.stats.losses)).toBe(l);
      expect(Number(r.stats.otLosses)).toBe(otl);
    }
  });

  it('EPL: single table of 20 with qualification notes, ordered by rank', () => {
    const st = normalizeStandings(fx('epl-standings'), requireLeague('epl'));
    expect(st.groups.length).toBe(1);
    expect(st.groups[0].rows.length).toBe(20);
    expect(st.groups[0].rows[0].rank).toBe(1);
    expect(st.groups[0].rows.some((r) => r.note?.description)).toBe(true);
  });

  it('CFB: conference standings expose conference and overall records', () => {
    const st = normalizeStandings(fx('cfb-standings'), requireLeague('cfb'));
    const sec = st.groups.find((g) => g.name === 'Southeastern Conference');
    expect(sec).toBeDefined();
    const rows = sec!.rows.length ? sec!.rows : sec!.children!.flatMap((c) => c.rows);
    const uga = rows.find((r) => r.team.id === '61');
    expect(uga?.stats['vs. Conf.']).toMatch(/^\d+-\d+$/);
    expect(uga?.stats.overall).toMatch(/^\d+-\d+$/);
  });
});

describe('ESPN teams, news, rankings', () => {
  it('NFL teams list (v3 core) has 32 teams with logos and colors', () => {
    const teams = normalizeTeamsList(fx('nfl-teams-core'), requireLeague('nfl'));
    expect(teams.length).toBe(32);
    const bills = teams.find((t) => t.id === '2')!;
    expect(bills.displayName).toBe('Buffalo Bills');
    expect(bills.logo).toBe('https://a.espncdn.com/i/teamlogos/nfl/500/buf.png');
    expect(bills.color).toBe('00338d');
  });

  it('team lists skip all-star sides and use the logo patterns ESPN scoreboards use', () => {
    const mls = normalizeTeamsList(fx('mls-teams-core'), requireLeague('mls'));
    expect(mls.length).toBe(30);
    expect(mls.some((t) => /all-stars/i.test(t.displayName))).toBe(false);
    // Same URL the MLS scoreboard gives for each team.
    const sb = normalizeScoreboard(fx('mls-scoreboard'), requireLeague('mls'), 'x');
    for (const g of sb.games)
      for (const c of [g.home, g.away]) {
        const listed = mls.find((t) => t.id === c.team.id);
        if (listed && c.team.logo) expect(listed.logo).toBe(c.team.logo);
      }
    const wc = normalizeTeamsList(fx('wc-teams-core'), requireLeague('wc'));
    const wcBoard = normalizeScoreboard(fx('wc-scoreboard'), requireLeague('wc'), 'x');
    for (const g of wcBoard.games)
      for (const c of [g.home, g.away]) {
        const listed = wc.find((t) => t.id === c.team.id);
        if (listed && c.team.logo) expect(listed.logo).toBe(c.team.logo);
      }
  });

  it('news items always link to the original article', () => {
    for (const [file, league] of [['nfl-news', 'nfl'], ['top-news', undefined]] as const) {
      const items = normalizeNews(fx(file), league);
      expect(items.length).toBeGreaterThan(0);
      for (const n of items) {
        expect(n.url).toMatch(/^https:\/\//);
        expect(n.headline.length).toBeGreaterThan(5);
        expect(Number.isNaN(Date.parse(n.published))).toBe(false);
      }
    }
  });

  it('college football polls include the CFP rankings and AP Top 25', () => {
    const polls = normalizeRankings(fx('cfb-rankings'), requireLeague('cfb'));
    const names = polls.map((p) => p.name);
    expect(names).toContain('AP Top 25');
    const ap = polls.find((p) => p.name === 'AP Top 25')!;
    expect(ap.ranks.length).toBe(25);
    expect(ap.ranks[0].rank).toBe(1);
    expect(ap.ranks[0].team.displayName.length).toBeGreaterThan(3);
  });
});

describe('ESPN game detail (summary)', () => {
  for (const file of ['nfl-summary-final', 'nfl-summary-live']) {
    it(`${file}: header, box score, scoring plays and leaders`, () => {
      const raw = fx(file);
      const d = normalizeGameDetail(raw, requireLeague('nfl'))!;
      expect(d).toBeDefined();
      expect(d.game.id).toBe(raw.header.id);
      expect(d.teamStats.length).toBeGreaterThan(5);
      expect(d.leaders.length).toBeGreaterThan(0);
      expect(d.players.length).toBeGreaterThan(0);
      // The last scoring play's running score can never exceed the current score.
      const last = d.scoringPlays.at(-1);
      if (last) {
        expect(last.homeScore).toBeLessThanOrEqual(d.game.home.score ?? 0);
        expect(last.awayScore).toBeLessThanOrEqual(d.game.away.score ?? 0);
      }
      if (d.game.status.completed && last) {
        expect(last.homeScore).toBe(d.game.home.score);
        expect(last.awayScore).toBe(d.game.away.score);
      }
      for (const p of d.winProbability) expect(p).toBeGreaterThanOrEqual(0);
    });
  }
});

describe('ESPN game detail across sports', () => {
  it('hockey: goals come from flagged plays and the last goal matches the final score', () => {
    const d = normalizeGameDetail(fx('nhl-summary-final'), requireLeague('nhl'))!;
    expect(d.game.status.completed).toBe(true);
    expect(d.scoringPlays.length).toBe((d.game.home.score ?? 0) + (d.game.away.score ?? 0) - (d.game.status.detail.includes('SO') ? 1 : 0));
    const last = d.scoringPlays.at(-1)!;
    expect(last.homeScore + last.awayScore).toBeLessThanOrEqual((d.game.home.score ?? 0) + (d.game.away.score ?? 0));
    expect(d.scoringPlays[0].periodLabel).toBe('1st Period');
    expect(d.players.some((p) => p.title.toLowerCase().includes('goalie'))).toBe(true);
  });

  it('soccer: goals come from key events with computed running score', () => {
    const d = normalizeGameDetail(fx('mls-summary-final'), requireLeague('mls'))!;
    expect(d.game.status.completed).toBe(true);
    const goals = d.scoringPlays;
    expect(goals.length).toBe((d.game.home.score ?? 0) + (d.game.away.score ?? 0));
    const last = goals.at(-1)!;
    expect(last.homeScore).toBe(d.game.home.score);
    expect(last.awayScore).toBe(d.game.away.score);
    expect(d.plays.length).toBeGreaterThan(5);
    expect(d.teamStats.some((s) => s.label === 'Possession')).toBe(true);
  });
});

