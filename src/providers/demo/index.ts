import type { LeagueDef } from '../../config/leagues';
import type { Competitor, Game, GameStatus, NewsItem, Scoreboard, Standings, TeamRef, TeamSchedule } from '../../domain/types';
import { addDays, keyToDate, todayKey, PROVIDER_DAY_ZONE } from '../../lib/time';
import type { SportsDataProvider } from '../types';

/**
 * Demonstration data. Every team is FICTIONAL and every score is generated, so
 * nothing here can be mistaken for a real result. The UI shows a persistent
 * "Demo data" banner whenever this provider is active. It is only used when the
 * user turns on Demo mode in Settings; it is never an automatic fallback.
 */
export const DEMO_ID = 'demo';

const CITIES = ['Harbor City', 'Pine Ridge', 'Copper Falls', 'Lakeshore', 'Redstone', 'Northgate', 'Silver Bay', 'Ironwood'];
const NAMES: Record<string, string[]> = {
  football: ['Comets', 'Foxes', 'Rangers', 'Tide', 'Bison', 'Sentinels', 'Hawks', 'Miners'],
  hockey: ['Glaciers', 'Lynx', 'Blizzard', 'Wolves', 'Pike', 'Storm', 'Owls', 'Anchors'],
  baseball: ['Sparrows', 'Mariners', 'Pioneers', 'Hornets', 'Rails', 'Clippers', 'Robins', 'Forge'],
  basketball: ['Jets', 'Herons', 'Voltage', 'Kings', 'Rapids', 'Summit', 'Flyers', 'Embers'],
  soccer: ['United', 'Athletic', 'Rovers', 'FC', 'City', 'Wanderers', 'Albion', 'Town'],
};
const COLORS = ['2563eb', 'dc2626', '16a34a', '9333ea', 'ea580c', '0891b2', 'ca8a04', 'db2777'];

function demoTeams(league: LeagueDef): TeamRef[] {
  return CITIES.map((city, i) => {
    const nick = NAMES[league.sport][i];
    const id = `demo-${league.id}-${i}`;
    return {
      id,
      leagueId: league.id,
      key: `${league.id}:${id}`,
      displayName: `${city} ${nick}`,
      shortName: nick,
      abbreviation: (city.split(' ').map((w) => w[0]).join('') + nick[0]).toUpperCase().slice(0, 3),
      location: city,
      nickname: nick,
      color: COLORS[i],
      altColor: 'ffffff',
    };
  });
}

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

function gamesFor(league: LeagueDef, key: string, now = Date.now()): Game[] {
  const teams = demoTeams(league);
  const seed = hash(league.id + key);
  const order = [...teams].sort((a, b) => (hash(a.id + seed) % 1000) - (hash(b.id + seed) % 1000));
  const day = keyToDate(key);
  const games: Game[] = [];
  for (let i = 0; i < 4; i++) {
    const home = order[i * 2];
    const away = order[i * 2 + 1];
    const start = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), 17 + i * 2, 0));
    const durationMs = 2.5 * 3600_000;
    const elapsed = now - start.getTime();
    const progress = Math.max(0, Math.min(1, elapsed / durationMs));
    const state: GameStatus['state'] = elapsed < 0 ? 'pre' : progress >= 1 ? 'post' : 'in';
    const scale = league.sport === 'football' ? 35 : league.sport === 'basketball' ? 110 : league.sport === 'baseball' ? 7 : 4;
    const hs = state === 'pre' ? undefined : Math.round(((hash(home.id + key) % 100) / 100) * scale * progress);
    const as = state === 'pre' ? undefined : Math.round(((hash(away.id + key) % 100) / 100) * scale * progress);
    const period = Math.min(league.regulationPeriods, Math.floor(progress * league.regulationPeriods) + 1);
    const status: GameStatus =
      state === 'pre'
        ? { state, code: 'scheduled', completed: false, detail: 'Scheduled', shortDetail: 'Scheduled' }
        : state === 'post'
          ? { state, code: 'final', completed: true, detail: 'Final (demo)', shortDetail: 'Final' }
          : { state, code: 'live', completed: false, detail: `${league.periodName} ${period} (demo)`, shortDetail: `${league.periodName[0]}${period}`, period };
    const mk = (t: TeamRef, side: 'home' | 'away', score?: number, other?: number): Competitor => ({
      team: t,
      homeAway: side,
      score,
      winner: state === 'post' && score !== undefined && other !== undefined ? score > other : undefined,
    });
    games.push({
      id: `demo-${league.id}-${key}-${i}`,
      leagueId: league.id,
      sport: league.sport,
      date: start.toISOString(),
      timeTBD: false,
      name: `${away.displayName} at ${home.displayName}`,
      status,
      home: mk(home, 'home', hs, as),
      away: mk(away, 'away', as, hs),
      venue: `${home.location} Demo Arena`,
      broadcasts: ['DEMO TV'],
      note: 'Demonstration data: not a real game',
      providerId: DEMO_ID,
    });
  }
  return games;
}

export const demoProvider: SportsDataProvider = {
  id: DEMO_ID,
  name: 'Demo data (fictional)',
  description: 'Fictional teams and generated scores for trying the app without a data connection. Never real results.',
  latency: 'demo',
  termsNote: 'Generated locally. No network requests.',

  supports(_league, category) {
    return ['scoreboard', 'liveState', 'teams', 'teamSchedule', 'standings', 'news'].includes(category);
  },

  async getScoreboard(league, query): Promise<Scoreboard> {
    const key = query.date ?? todayKey(PROVIDER_DAY_ZONE);
    return { leagueId: league.id, label: key, games: gamesFor(league, key), providerId: DEMO_ID };
  },

  async getLiveState(league, game) {
    const key = game.id.split('-')[2] ?? todayKey(PROVIDER_DAY_ZONE);
    const g = gamesFor(league, key).find((x) => x.id === game.id) ?? game;
    return { gameId: game.id, status: g.status, homeScore: g.home.score, awayScore: g.away.score };
  },

  async getTeams(league) {
    return demoTeams(league);
  },

  async getTeamSchedule(league, teamId): Promise<TeamSchedule> {
    const team = demoTeams(league).find((t) => t.id === teamId) ?? demoTeams(league)[0];
    const today = todayKey(PROVIDER_DAY_ZONE);
    const games: Game[] = [];
    for (let d = -6; d <= 6; d++) {
      const g = gamesFor(league, addDays(today, d)).find((x) => x.home.team.id === team.id || x.away.team.id === team.id);
      if (g) games.push(g);
    }
    return { team: { ...team, record: 'Demo', standingSummary: 'Demonstration team' }, games, providerId: DEMO_ID };
  },

  async getStandings(league): Promise<Standings> {
    const rows = demoTeams(league).map((t, i) => ({ team: t, rank: i + 1, stats: { wins: String(8 - i), losses: String(i), winPercent: ((8 - i) / 8).toFixed(3) } }));
    return {
      leagueId: league.id,
      seasonLabel: 'Demo season',
      groups: [{ id: 'demo', name: `${league.name} Demo Conference`, rows }],
      columns: [
        { key: 'wins', label: 'W' },
        { key: 'losses', label: 'L' },
        { key: 'winPercent', label: 'PCT' },
      ],
      providerId: DEMO_ID,
    };
  },

  async getNews(query): Promise<NewsItem[]> {
    const name = query.league?.name ?? 'Sports';
    return [0, 1, 2].map((i) => ({
      id: `demo-news-${name}-${i}`,
      headline: `[DEMO] Sample ${name} headline ${i + 1}`,
      description: 'Demonstration article placeholder. Turn off Demo mode in Settings to see real news.',
      published: new Date(Date.now() - i * 3600_000).toISOString(),
      url: 'about:blank',
      source: 'Demo',
      leagueIds: query.league ? [query.league.id] : [],
      teamKeys: [],
    }));
  },
};
