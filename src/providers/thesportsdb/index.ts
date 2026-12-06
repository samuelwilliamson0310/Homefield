/* eslint-disable @typescript-eslint/no-explicit-any */
import type { LeagueDef } from '../../config/leagues';
import type { Competitor, Game, GameStatus, Scoreboard, TeamRef } from '../../domain/types';
import { addDays, dateKeyInZone, PROVIDER_DAY_ZONE, todayKey } from '../../lib/time';
import { getJson } from '../http';
import { ProviderError, type ScoreboardQuery, type SportsDataProvider } from '../types';
import seed from './ahl-teams.json';

/**
 * TheSportsDB (https://www.thesportsdb.com), used for the AHL, which ESPN does not cover.
 *
 * Uses the published free API key ("123") under the free tier's terms: 30 requests
 * per minute, no live scores. Daily schedules and final scores only, so all data
 * from this provider is labelled "delayed".
 */
export const TSDB_ID = 'thesportsdb';
const BASE = 'https://www.thesportsdb.com/api/v1/json/123';

type Raw = any;

const FINAL: Record<string, string> = { FT: 'Final', AOT: 'Final/OT', AET: 'Final/OT', AP: 'Final/SO', PEN: 'Final/SO' };

function toUtcIso(e: Raw): string {
  if (e.strTimestamp) {
    const ts = String(e.strTimestamp);
    return /[zZ]|[+-]\d\d:?\d\d$/.test(ts) ? new Date(ts).toISOString() : new Date(`${ts}Z`).toISOString();
  }
  return new Date(`${e.dateEvent}T${e.strTime ?? '00:00:00'}Z`).toISOString();
}

function normalizeStatus(e: Raw): GameStatus {
  const raw = String(e.strStatus ?? '').trim();
  const postponed = String(e.strPostponed ?? '').toLowerCase() === 'yes' || /postp|pst/i.test(raw);
  if (postponed) return { state: 'post', code: 'postponed', completed: false, detail: 'Postponed', shortDetail: 'PPD' };
  if (/canc|abd/i.test(raw)) return { state: 'post', code: 'canceled', completed: false, detail: 'Canceled', shortDetail: 'Canceled' };
  if (FINAL[raw.toUpperCase()]) {
    const label = FINAL[raw.toUpperCase()];
    return { state: 'post', code: 'final', completed: true, detail: label, shortDetail: label };
  }
  const hasScore = e.intHomeScore !== null && e.intHomeScore !== undefined && e.intHomeScore !== '';
  if (raw && raw !== 'NS' && raw !== 'TBD' && hasScore) {
    return { state: 'in', code: 'live', completed: false, detail: `In progress (${raw})`, shortDetail: raw };
  }
  return { state: 'pre', code: 'scheduled', completed: false, detail: 'Scheduled', shortDetail: 'Scheduled' };
}

function team(league: LeagueDef, id: string, name: string, badge?: string): TeamRef {
  const words = name.split(/\s+/);
  const nickname = words.length > 1 ? words.slice(-1)[0] : name;
  const location = words.length > 1 ? words.slice(0, -1).join(' ') : name;
  return {
    id,
    leagueId: league.id,
    key: `${league.id}:${id}`,
    displayName: name,
    shortName: nickname,
    abbreviation: (location.split(/[\s/-]+/).map((w) => w[0]).join('') + nickname[0]).toUpperCase().slice(0, 4),
    location,
    nickname,
    logo: badge ? `${badge}/tiny` : undefined,
  };
}

function competitor(league: LeagueDef, e: Raw, side: 'Home' | 'Away', status: GameStatus, other: number | undefined): Competitor {
  const score = status.state === 'pre' ? undefined : e[`int${side}Score`] === null || e[`int${side}Score`] === undefined ? undefined : Number(e[`int${side}Score`]);
  return {
    team: team(league, String(e[`id${side}Team`]), String(e[`str${side}Team`] ?? 'TBD'), e[`str${side}TeamBadge`] ?? undefined),
    homeAway: side === 'Home' ? 'home' : 'away',
    score,
    winner: status.completed && score !== undefined && other !== undefined ? score > other : undefined,
  };
}

export function normalizeTsdbEvent(e: Raw, league: LeagueDef): Game {
  const status = normalizeStatus(e);
  const hs = e.intHomeScore === null || e.intHomeScore === undefined ? undefined : Number(e.intHomeScore);
  const as = e.intAwayScore === null || e.intAwayScore === undefined ? undefined : Number(e.intAwayScore);
  const home = competitor(league, e, 'Home', status, as);
  const away = competitor(league, e, 'Away', status, hs);
  return {
    id: String(e.idEvent),
    leagueId: league.id,
    sport: league.sport,
    date: toUtcIso(e),
    timeTBD: !e.strTime || e.strTime === '00:00:00',
    name: `${away.team.displayName} at ${home.team.displayName}`,
    status,
    home,
    away,
    venue: e.strVenue || undefined,
    broadcasts: e.strTVStation ? [String(e.strTVStation)] : [],
    providerId: TSDB_ID,
  };
}

function utcDay(key: string): string {
  return `${key.slice(0, 4)}-${key.slice(4, 6)}-${key.slice(6, 8)}`;
}

export const theSportsDbProvider: SportsDataProvider = {
  id: TSDB_ID,
  name: 'TheSportsDB (free tier)',
  description: 'Community sports database. Used for the AHL: daily schedules and final scores, no live scoring.',
  homepage: 'https://www.thesportsdb.com',
  latency: 'delayed',
  termsNote: 'Free public API key with a 30 requests/minute limit. Live scores require a paid tier, which Homefield never enables.',

  supports(league, category) {
    if (!league?.providers.thesportsdb) return false;
    return category === 'scoreboard' || category === 'teams';
  },

  async getScoreboard(league, query: ScoreboardQuery, ctx): Promise<Scoreboard> {
    const leagueId = league.providers.thesportsdb?.leagueId;
    if (!leagueId) throw new ProviderError(TSDB_ID, 'unsupported', `TheSportsDB is not configured for ${league.name}`);
    const key = query.date ?? todayKey(PROVIDER_DAY_ZONE);
    // TheSportsDB groups events by UTC date; an Eastern evening game lands on the next UTC day.
    const days = [key, addDays(key, 1)];
    const results = await Promise.all(days.map((d) => getJson<Raw>(TSDB_ID, `${BASE}/eventsday.php?d=${utcDay(d)}&l=${leagueId}`, ctx)));
    const seen = new Set<string>();
    const games = results
      .flatMap((r) => (Array.isArray(r?.events) ? r.events : []))
      .filter((e: Raw) => (seen.has(e.idEvent) ? false : (seen.add(e.idEvent), true)))
      .map((e: Raw) => normalizeTsdbEvent(e, league))
      .filter((g: Game) => dateKeyInZone(new Date(g.date), PROVIDER_DAY_ZONE) === key)
      .sort((a: Game, b: Game) => a.date.localeCompare(b.date));
    return { leagueId: league.id, label: key, games, providerId: TSDB_ID };
  },

  async ping(ctx) {
    await getJson(TSDB_ID, `${BASE}/lookupleague.php?id=4738`, ctx);
  },

  async getTeams(league) {
    // Seed list generated from real schedules by scripts/build-ahl-teams.mjs (the free tier caps team lookups at 10).
    return (seed.teams as Array<{ id: string; name: string; badge: string | null }>)
      .map((t) => team(league, t.id, t.name, t.badge ?? undefined))
      .sort((a, b) => a.displayName.localeCompare(b.displayName));
  },
};
