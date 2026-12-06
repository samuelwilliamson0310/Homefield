import type { SportId } from '../domain/types';

/**
 * League registry. To add a league, add an entry here with the identifiers each
 * provider uses for it. Nothing else in the app needs to change: menus, filters,
 * favorites, scoreboards and provider routing are all driven from this list.
 */
export interface LeagueDef {
  id: string;
  /** Short label for chips and headers. */
  name: string;
  fullName: string;
  sport: SportId;
  /** How the scoreboard is browsed: by calendar day, or by week (football). */
  schedule: 'day' | 'week';
  /** Label for one period of play. */
  periodName: 'Quarter' | 'Half' | 'Period' | 'Inning';
  regulationPeriods: number;
  college?: boolean;
  /** Accent used for this league's chip and placeholders. */
  accent: string;
  /**
   * Postseason format used to draw lines in conference standings views: teams
   * seeded at or above `playoffLine` qualify; `playInLine` marks the last play-in seed.
   */
  playoffLine?: number;
  playInLine?: number;
  /** Provider-specific identifiers. A provider only serves leagues it has an entry for. */
  providers: {
    espn?: {
      /** e.g. "football/nfl" */
      path: string;
      /** Extra scoreboard params, e.g. groups=80 to get every FBS game instead of the Top 25 default. */
      scoreboardParams?: Record<string, string>;
      standingsParams?: Record<string, string>;
      rankings?: boolean;
    };
    thesportsdb?: {
      leagueId: string;
    };
  };
  /** Preferred provider order when the user has not chosen one. */
  providerOrder: string[];
}

export const LEAGUES: LeagueDef[] = [
  {
    id: 'nfl',
    name: 'NFL',
    fullName: 'National Football League',
    sport: 'football',
    schedule: 'week',
    periodName: 'Quarter',
    regulationPeriods: 4,
    accent: '#3b82f6',
    playoffLine: 7,
    providers: { espn: { path: 'football/nfl', standingsParams: { level: '3' } } },
    providerOrder: ['espn'],
  },
  {
    id: 'cfb',
    name: 'CFB',
    fullName: 'NCAA Football',
    sport: 'football',
    schedule: 'week',
    periodName: 'Quarter',
    regulationPeriods: 4,
    college: true,
    accent: '#f59e0b',
    providers: {
      espn: {
        path: 'football/college-football',
        scoreboardParams: { groups: '80', limit: '300' },
        rankings: true,
      },
    },
    providerOrder: ['espn'],
  },
  {
    id: 'nhl',
    name: 'NHL',
    fullName: 'National Hockey League',
    sport: 'hockey',
    schedule: 'day',
    periodName: 'Period',
    regulationPeriods: 3,
    accent: '#94a3b8',
    playoffLine: 8,
    providers: { espn: { path: 'hockey/nhl', standingsParams: { level: '3' } } },
    providerOrder: ['espn'],
  },
  {
    id: 'ahl',
    name: 'AHL',
    fullName: 'American Hockey League',
    sport: 'hockey',
    schedule: 'day',
    periodName: 'Period',
    regulationPeriods: 3,
    accent: '#ef4444',
    // ESPN does not cover the AHL (verified: 400/404). TheSportsDB's free tier
    // provides the daily schedule and final scores, but no live scoring.
    providers: { thesportsdb: { leagueId: '4738' } },
    providerOrder: ['thesportsdb'],
  },
  {
    id: 'mlb',
    name: 'MLB',
    fullName: 'Major League Baseball',
    sport: 'baseball',
    schedule: 'day',
    periodName: 'Inning',
    regulationPeriods: 9,
    accent: '#22c55e',
    playoffLine: 6,
    providers: { espn: { path: 'baseball/mlb', standingsParams: { level: '3' } } },
    providerOrder: ['espn'],
  },
  {
    id: 'nba',
    name: 'NBA',
    fullName: 'National Basketball Association',
    sport: 'basketball',
    schedule: 'day',
    periodName: 'Quarter',
    regulationPeriods: 4,
    accent: '#f97316',
    playoffLine: 6,
    playInLine: 10,
    providers: { espn: { path: 'basketball/nba' } },
    providerOrder: ['espn'],
  },
  {
    id: 'mcbb',
    name: 'NCAAM',
    fullName: "NCAA Men's Basketball",
    sport: 'basketball',
    schedule: 'day',
    periodName: 'Half',
    regulationPeriods: 2,
    college: true,
    accent: '#a855f7',
    providers: {
      espn: {
        path: 'basketball/mens-college-basketball',
        scoreboardParams: { groups: '50', limit: '400' },
        rankings: true,
      },
    },
    providerOrder: ['espn'],
  },
  {
    id: 'wcbb',
    name: 'NCAAW',
    fullName: "NCAA Women's Basketball",
    sport: 'basketball',
    schedule: 'day',
    periodName: 'Quarter',
    regulationPeriods: 4,
    college: true,
    accent: '#ec4899',
    providers: {
      espn: {
        path: 'basketball/womens-college-basketball',
        scoreboardParams: { groups: '50', limit: '400' },
        rankings: true,
      },
    },
    providerOrder: ['espn'],
  },
  {
    id: 'mls',
    name: 'MLS',
    fullName: 'Major League Soccer',
    sport: 'soccer',
    schedule: 'day',
    periodName: 'Half',
    regulationPeriods: 2,
    accent: '#14b8a6',
    providers: { espn: { path: 'soccer/usa.1' } },
    providerOrder: ['espn'],
  },
  {
    id: 'epl',
    name: 'EPL',
    fullName: 'Premier League',
    sport: 'soccer',
    schedule: 'day',
    periodName: 'Half',
    regulationPeriods: 2,
    accent: '#8b5cf6',
    providers: { espn: { path: 'soccer/eng.1' } },
    providerOrder: ['espn'],
  },
  {
    id: 'ucl',
    name: 'UCL',
    fullName: 'UEFA Champions League',
    sport: 'soccer',
    schedule: 'day',
    periodName: 'Half',
    regulationPeriods: 2,
    accent: '#0ea5e9',
    providers: { espn: { path: 'soccer/uefa.champions' } },
    providerOrder: ['espn'],
  },
  {
    id: 'wc',
    name: 'World Cup',
    fullName: 'FIFA World Cup',
    sport: 'soccer',
    schedule: 'day',
    periodName: 'Half',
    regulationPeriods: 2,
    accent: '#eab308',
    providers: { espn: { path: 'soccer/fifa.world' } },
    providerOrder: ['espn'],
  },
];

const byId = new Map(LEAGUES.map((l) => [l.id, l]));

export function getLeague(id: string): LeagueDef | undefined {
  return byId.get(id);
}

export function requireLeague(id: string): LeagueDef {
  const league = byId.get(id);
  if (!league) throw new Error(`Unknown league: ${id}`);
  return league;
}

export const SPORT_LABELS: Record<SportId, string> = {
  football: 'Football',
  hockey: 'Hockey',
  baseball: 'Baseball',
  basketball: 'Basketball',
  soccer: 'Soccer',
};
