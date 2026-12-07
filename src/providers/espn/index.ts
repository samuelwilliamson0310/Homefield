import type { LeagueDef } from '../../config/leagues';
import type { DataCategory, Game } from '../../domain/types';
import { getJson, withParams } from '../http';
import { ProviderError, type NewsQuery, type RequestContext, type ScoreboardQuery, type SportsDataProvider } from '../types';
import {
  ESPN_ID,
  normalizeGameDetail,
  normalizeLiveState,
  normalizeNews,
  normalizeRankings,
  normalizeScoreboard,
  normalizeStandings,
  normalizeTeamSchedule,
  normalizeTeamsList,
} from './normalize';

/**
 * ESPN's public, undocumented JSON endpoints.
 *
 * Every URL used here was validated (see docs/ENDPOINTS.md and
 * `npm run validate:endpoints`) and returns `Access-Control-Allow-Origin: *`,
 * so the browser may read it directly. Endpoints that do NOT allow
 * cross-origin reads (site-API /teams and /teams/{id}) are deliberately not used.
 */
const SITE = 'https://site.api.espn.com/apis/site/v2/sports';
const STANDINGS = 'https://site.api.espn.com/apis/v2/sports';
const CORE = 'https://sports.core.api.espn.com/v2/sports';
const CORE_V3 = 'https://sports.core.api.espn.com/v3/sports';
const NOW = 'https://now.core.api.espn.com/v1/sports/news';

const SUPPORTED: DataCategory[] = ['scoreboard', 'liveState', 'gameDetail', 'teams', 'teamSchedule', 'standings', 'news', 'rankings'];

function path(league: LeagueDef): string {
  const p = league.providers.espn?.path;
  if (!p) throw new ProviderError(ESPN_ID, 'unsupported', `ESPN does not cover ${league.name}`);
  return p;
}

export const espnProvider: SportsDataProvider = {
  id: ESPN_ID,
  name: 'ESPN (public JSON)',
  description: 'Real-time scores, schedules, standings, game details and news from ESPN’s public site JSON endpoints.',
  homepage: 'https://www.espn.com',
  latency: 'live',
  termsNote:
    'Unofficial, undocumented endpoints used for personal, non-commercial viewing. Requests are cached and rate-limited by the app. ESPN may change or withdraw them at any time. Content © ESPN; articles open on espn.com.',

  supports(league, category) {
    if (category === 'news' && !league) return true; // cross-sport top headlines
    if (!league?.providers.espn) return false;
    if (category === 'rankings') return !!league.providers.espn.rankings;
    return SUPPORTED.includes(category);
  },

  async getScoreboard(league, query: ScoreboardQuery, ctx?: RequestContext) {
    const params: Record<string, string | undefined> = { ...league.providers.espn?.scoreboardParams };
    let label = 'current';
    if (query.week) {
      params.seasontype = String(query.week.seasonType);
      params.week = String(query.week.week);
      label = `w${query.week.seasonType}-${query.week.week}`;
    } else if (query.date) {
      params.dates = query.date;
      label = query.date;
    }
    const json = await getJson(ESPN_ID, withParams(`${SITE}/${path(league)}/scoreboard`, params), ctx);
    return normalizeScoreboard(json, league, label);
  },

  async getLiveState(league, game: Game, ctx?: RequestContext) {
    const [sport, slug] = path(league).split('/');
    const base = `${CORE}/${sport}/leagues/${slug}/events/${game.id}/competitions/${game.id}`;
    const [status, home, away] = await Promise.all([
      getJson(ESPN_ID, `${base}/status`, ctx),
      getJson(ESPN_ID, `${base}/competitors/${game.home.team.id}/score`, ctx),
      getJson(ESPN_ID, `${base}/competitors/${game.away.team.id}/score`, ctx),
    ]);
    return normalizeLiveState(game.id, status, home, away);
  },

  async getGameDetail(league, gameId, ctx) {
    const json = await getJson(ESPN_ID, withParams(`${SITE}/${path(league)}/summary`, { event: gameId }), ctx);
    const detail = normalizeGameDetail(json, league);
    if (!detail) throw new ProviderError(ESPN_ID, 'parse', 'Game summary missing header');
    return detail;
  },

  async getTeams(league, ctx) {
    // Not `${SITE}/.../teams`: that endpoint sends no CORS header, so browsers can't read it.
    const json = await getJson(ESPN_ID, `${CORE_V3}/${path(league)}/teams?limit=1000`, ctx);
    return normalizeTeamsList(json, league);
  },

  async getTeamSchedule(league, teamId, ctx) {
    const json = await getJson(ESPN_ID, `${SITE}/${path(league)}/teams/${encodeURIComponent(teamId)}/schedule`, ctx);
    return normalizeTeamSchedule(json, league);
  },

  async getStandings(league, ctx) {
    const json = await getJson(ESPN_ID, withParams(`${STANDINGS}/${path(league)}/standings`, { ...league.providers.espn?.standingsParams }), ctx);
    return normalizeStandings(json, league);
  },

  async getNews(query: NewsQuery, ctx) {
    const limit = query.limit ?? 20;
    if (query.top || !query.league) {
      const json = await getJson(ESPN_ID, withParams(NOW, { limit }), ctx).catch((err: unknown) => {
        // This host's CDN doesn't vary its cache on Origin: a copy first cached for a
        // non-browser client lacks the (public, *) CORS header and the browser blocks it.
        // Ask once more under a different cache key; that copy is normally browser-made.
        const online = typeof navigator === 'undefined' || navigator.onLine;
        if (err instanceof ProviderError && err.kind === 'network' && online) return getJson(ESPN_ID, withParams(NOW, { limit: limit + 1 }), ctx);
        throw err;
      });
      return normalizeNews(json).slice(0, limit);
    }
    const url = withParams(`${SITE}/${path(query.league)}/news`, { limit, team: query.teamId });
    const json = await getJson(ESPN_ID, url, ctx);
    return normalizeNews(json, query.league.id);
  },

  async ping(ctx) {
    // ~700 bytes: the NFL league descriptor from the core API (CORS-enabled).
    await getJson(ESPN_ID, `${CORE}/football/leagues/nfl`, ctx);
  },

  async getRankings(league, ctx) {
    const json = await getJson(ESPN_ID, `${SITE}/${path(league)}/rankings`, ctx);
    return normalizeRankings(json, league);
  },
};
