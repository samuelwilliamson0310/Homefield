import { useEffect, useMemo, useRef } from 'preact/hooks';
import { getLeague, type LeagueDef } from '../config/leagues';
import type { DataCategory, Freshness, Game, GameDetail, LiveState, NewsItem, RankingPoll, Scoreboard, Standings, TeamRef, TeamSchedule } from '../domain/types';
import { addDays, PROVIDER_DAY_ZONE, todayKey } from '../lib/time';
import { getProvider, providerChain, withProviders } from '../providers/registry';
import type { ScoreboardQuery } from '../providers/types';
import { favoriteKeys, settings } from '../state/settings';
import { allQueries, getQuery, invalidateQueries, isPaused, type IntervalFn, type QueryConfig, type QueryMeta, type QueryState } from './query';
import { gameDetailInterval, involvesFavorite, isAwaitingConfirmation, isGameLiveish, liveLaneInterval, scoreboardInterval, STOP, teamScheduleInterval } from './refresh-policy';

export interface UseQueryResult<T> extends QueryState<T> {
  refetch: () => void;
  freshness: Freshness;
  key?: string;
}

const EMPTY: QueryState<never> = { meta: { source: 'none', failures: 0, loading: false, intervalMs: STOP } };

/** Scope keys by provider chain (and demo mode) so cached data never mixes sources. */
function scope(league: LeagueDef | undefined, category: DataCategory): string {
  if (settings.value.demoMode) return 'demo';
  return providerChain(league, category).map((p) => p.id).join('+') || 'none';
}

export function freshnessOf(meta: QueryMeta, hasData: boolean): Freshness {
  if (meta.providerId === 'demo') return 'demo';
  if (!hasData) return 'unavailable';
  if (meta.source === 'persisted' || meta.error || isPaused()) return 'cached';
  if (meta.providerId && getProvider(meta.providerId)?.latency === 'delayed') return 'delayed';
  return 'live';
}

export function useQuery<T>(config: QueryConfig<T> | null, intervalFn: IntervalFn<T>): UseQueryResult<T> {
  const key = config?.key;
  const query = useMemo(() => (config ? getQuery(config) : undefined), [key]);
  if (query && config) query.updateConfig(config);
  const fnRef = useRef(intervalFn);
  fnRef.current = intervalFn;
  useEffect(() => {
    if (!query) return;
    return query.subscribe((d, now) => fnRef.current(d, now));
  }, [query]);
  const state = (query?.state.value ?? EMPTY) as QueryState<T>;
  return {
    ...state,
    key,
    freshness: freshnessOf(state.meta, state.data !== undefined),
    refetch: () => void query?.refetch(),
  };
}

export interface QuerySpec<T> {
  config: QueryConfig<T>;
  interval: IntervalFn<T>;
}

/**
 * Subscribe to a variable-length list of queries (e.g. one scoreboard per
 * favorite league) without calling hooks in a loop. Results keep input order.
 */
export function useQueries<T>(specs: Array<QuerySpec<T> | null>): Array<UseQueryResult<T>> {
  const keySig = specs.map((s) => s?.config.key ?? '-').join('|');
  const queries = useMemo(() => specs.map((s) => (s ? getQuery(s.config) : undefined)), [keySig]);
  specs.forEach((s, i) => s && queries[i]?.updateConfig(s.config));
  const fnRef = useRef(specs.map((s) => s?.interval));
  fnRef.current = specs.map((s) => s?.interval);
  useEffect(() => {
    const unsubs = queries.map((q, i) => q?.subscribe((d, now) => fnRef.current[i]?.(d as T, now) ?? STOP));
    return () => unsubs.forEach((u) => u?.());
  }, [queries]);
  return queries.map((q, i) => {
    const state = (q?.state.value ?? EMPTY) as QueryState<T>;
    return { ...state, key: specs[i]?.config.key, freshness: freshnessOf(state.meta, state.data !== undefined), refetch: () => void q?.refetch() };
  });
}

/* ---------------- Cross-query effects ---------------- */

/** When a game becomes final, standings and both teams' schedules change. */
function onGamesCompleted(league: LeagueDef, games: Game[]): void {
  if (!games.length) return;
  invalidateQueries((k) => k.startsWith(`st:${league.id}@`) || k.startsWith(`rk:${league.id}@`));
  for (const g of games) {
    invalidateQueries((k) => k.startsWith(`ts:${g.home.team.key}@`) || k.startsWith(`ts:${g.away.team.key}@`));
  }
}

function newlyCompleted(prev: Game[] | undefined, next: Game[]): Game[] {
  if (!prev) return [];
  const before = new Map(prev.map((g) => [g.id, g.status.completed]));
  return next.filter((g) => g.status.completed && before.get(g.id) === false);
}

/* ---------------- Scoreboard ---------------- */

export function scoreboardKey(league: LeagueDef, q: ScoreboardQuery): string {
  const label = q.week ? `w${q.week.seasonType}-${q.week.week}` : (q.date ?? 'current');
  return `sb:${league.id}:${label}@${scope(league, 'scoreboard')}`;
}

export function scoreboardSpec(leagueId: string | undefined, q: ScoreboardQuery): QuerySpec<Scoreboard> | null {
  const league = leagueId ? getLeague(leagueId) : undefined;
  if (!league || !providerChain(league, 'scoreboard').length) return null;
  return {
    config: {
      key: scoreboardKey(league, q),
      fetcher: async (signal) => {
        const r = await withProviders(league, 'scoreboard', (p) => p.getScoreboard?.(league, q, { signal }));
        return { data: r.data, providerId: r.providerId };
      },
      onSuccess: (data, prev) => onGamesCompleted(league, newlyCompleted(prev?.games, data.games)),
    },
    interval: (data, now) => {
      const today = todayKey(PROVIDER_DAY_ZONE);
      return scoreboardInterval(data?.games ?? [], {
        favoriteKeys: favoriteKeys.value,
        refresh: settings.value.refresh,
        now,
        liveLane: providerChain(league, 'liveState').length > 0,
        isPastDay: !!q.date && q.date < addDays(today, -1),
      });
    },
  };
}

export function useScoreboard(leagueId: string | undefined, q: ScoreboardQuery): UseQueryResult<Scoreboard> {
  return useSpec(scoreboardSpec(leagueId, q));
}

export function useScoreboards(leagueIds: string[], q: ScoreboardQuery): Array<UseQueryResult<Scoreboard>> {
  return useQueries(leagueIds.map((id) => scoreboardSpec(id, q)));
}

function useSpec<T>(spec: QuerySpec<T> | null): UseQueryResult<T> {
  return useQuery(spec?.config ?? null, spec?.interval ?? (() => STOP));
}

/* ---------------- Live fast lane ---------------- */

/**
 * Overlay fresher status/score from the light live-state endpoint onto a game.
 * Only active for favorite-team games that are in progress; other games rely
 * on the (30 s) scoreboard refresh.
 */
export function useLiveGame(game: Game, scoreboardFetchedAt: number | undefined): { game: Game; liveFetchedAt?: number } {
  const league = getLeague(game.leagueId);
  const tracked = !!league && involvesFavorite(game, favoriteKeys.value) && (isGameLiveish(game) || isAwaitingConfirmation(game)) && providerChain(league, 'liveState').length > 0;
  const result = useQuery<LiveState>(
    tracked && league
      ? {
          key: `live:${league.id}:${game.id}@${scope(league, 'liveState')}`,
          persist: false,
          fetcher: async (signal) => {
            const r = await withProviders(league, 'liveState', (p) => p.getLiveState?.(league, game, { signal }));
            return { data: r.data, providerId: r.providerId };
          },
          onSuccess: (data, prev) => {
            // A period change or the final whistle: pull the full scoreboard for details.
            const changed = !prev || prev.status.state !== data.status.state || prev.status.period !== data.status.period;
            if (changed && (data.status.state !== game.status.state || data.status.period !== game.status.period)) {
              invalidateQueries((k) => k.startsWith(`sb:${league.id}:`));
            }
          },
        }
      : null,
    () => liveLaneInterval(game, settings.value.refresh),
  );
  const live = result.data;
  const liveAt = result.meta.fetchedAt;
  if (!live || !liveAt || (scoreboardFetchedAt !== undefined && liveAt <= scoreboardFetchedAt)) return { game };
  return {
    game: {
      ...game,
      status: live.status,
      home: { ...game.home, score: live.homeScore ?? game.home.score },
      away: { ...game.away, score: live.awayScore ?? game.away.score },
    },
    liveFetchedAt: liveAt,
  };
}

/* ---------------- Teams, schedules, standings, news ---------------- */

export function useTeams(leagueId: string | undefined): UseQueryResult<TeamRef[]> {
  const league = leagueId ? getLeague(leagueId) : undefined;
  return useQuery<TeamRef[]>(
    league
      ? {
          key: `teams:${league.id}@${scope(league, 'teams')}`,
          minFreshMs: 7 * 24 * 3600_000,
          fetcher: async (signal) => {
            const r = await withProviders(league, 'teams', (p) => p.getTeams?.(league, { signal }));
            return { data: r.data, providerId: r.providerId };
          },
        }
      : null,
    () => STOP,
  );
}

export function teamScheduleSpec(leagueId: string | undefined, teamId: string | undefined): QuerySpec<TeamSchedule> | null {
  const league = leagueId ? getLeague(leagueId) : undefined;
  if (!league || !teamId || !providerChain(league, 'teamSchedule').length) return null;
  return {
    config: {
      key: `ts:${league.id}:${teamId}@${scope(league, 'teamSchedule')}`,
      fetcher: async (signal) => {
        const r = await withProviders(league, 'teamSchedule', (p) => p.getTeamSchedule?.(league, teamId, { signal }));
        return { data: r.data, providerId: r.providerId };
      },
    },
    interval: (data, now) => teamScheduleInterval(data, settings.value.refresh, now),
  };
}

export function useTeamSchedule(leagueId: string | undefined, teamId: string | undefined): UseQueryResult<TeamSchedule> {
  return useSpec(teamScheduleSpec(leagueId, teamId));
}

export function useTeamSchedules(teams: Array<{ leagueId: string; id: string }>): Array<UseQueryResult<TeamSchedule>> {
  return useQueries(teams.map((t) => teamScheduleSpec(t.leagueId, t.id)));
}

export function useStandings(leagueId: string | undefined): UseQueryResult<Standings> {
  const league = leagueId ? getLeague(leagueId) : undefined;
  return useQuery<Standings>(
    league && providerChain(league, 'standings').length
      ? {
          key: `st:${league.id}@${scope(league, 'standings')}`,
          // Standings change only when games end (handled by invalidation); re-check on revisit after this long.
          minFreshMs: settings.value.refresh.standings,
          fetcher: async (signal) => {
            const r = await withProviders(league, 'standings', (p) => p.getStandings?.(league, { signal }));
            return { data: r.data, providerId: r.providerId };
          },
        }
      : null,
    () => STOP,
  );
}

export function useRankings(leagueId: string | undefined): UseQueryResult<RankingPoll[]> {
  const league = leagueId ? getLeague(leagueId) : undefined;
  return useQuery<RankingPoll[]>(
    league && providerChain(league, 'rankings').length
      ? {
          key: `rk:${league.id}@${scope(league, 'rankings')}`,
          minFreshMs: 6 * 3600_000,
          fetcher: async (signal) => {
            const r = await withProviders(league, 'rankings', (p) => p.getRankings?.(league, { signal }));
            return { data: r.data, providerId: r.providerId };
          },
        }
      : null,
    () => STOP,
  );
}

export interface NewsParams {
  leagueId?: string;
  teamId?: string;
  top?: boolean;
  limit?: number;
}

export function newsSpec(params: NewsParams | null): QuerySpec<NewsItem[]> | null {
  if (!params) return null;
  const league = params.leagueId ? getLeague(params.leagueId) : undefined;
  const ok = params.top ? providerChain(undefined, 'news').length > 0 : !!league && providerChain(league, 'news').length > 0;
  if (!ok) return null;
  return {
    config: {
      // One request per feed, whatever count a page shows: pages slice the shared result.
      key: `news:${params.top ? 'top' : league!.id}:${params.teamId ?? ''}@${scope(params.top ? undefined : league, 'news')}`,
      fetcher: async (signal) => {
        const target = params.top ? undefined : league;
        const r = await withProviders(target, 'news', (p) => p.getNews?.({ league: target, teamId: params.teamId, top: params.top, limit: NEWS_FETCH_LIMIT }, { signal }));
        const data = params.teamId && league ? r.data.map((n) => ({ ...n, teamKeys: [...new Set([...n.teamKeys, `${league.id}:${params.teamId}`])] })) : r.data;
        return { data, providerId: r.providerId };
      },
    },
    interval: () => settings.value.refresh.news,
  };
}

const NEWS_FETCH_LIMIT = 20;

function sliceNews(r: UseQueryResult<NewsItem[]>, limit: number | undefined): UseQueryResult<NewsItem[]> {
  return limit && r.data && r.data.length > limit ? { ...r, data: r.data.slice(0, limit) } : r;
}

export function useNews(params: NewsParams | null): UseQueryResult<NewsItem[]> {
  return sliceNews(useSpec(newsSpec(params)), params?.limit);
}

export function useNewsMany(list: NewsParams[]): Array<UseQueryResult<NewsItem[]>> {
  return useQueries(list.map((p) => newsSpec(p))).map((r, i) => sliceNews(r, list[i]?.limit));
}

export function useGameDetail(leagueId: string | undefined, gameId: string | undefined): UseQueryResult<GameDetail> {
  const league = leagueId ? getLeague(leagueId) : undefined;
  return useQuery<GameDetail>(
    league && gameId && providerChain(league, 'gameDetail').length
      ? {
          key: `gd:${league.id}:${gameId}@${scope(league, 'gameDetail')}`,
          fetcher: async (signal) => {
            const r = await withProviders(league, 'gameDetail', (p) => p.getGameDetail?.(league, gameId, { signal }));
            return { data: r.data, providerId: r.providerId };
          },
          onSuccess: (data, prev) => {
            if (data.game.status.completed && prev && !prev.game.status.completed) onGamesCompleted(league, [data.game]);
          },
        }
      : null,
    (data, now) => gameDetailInterval(data, { favoriteKeys: favoriteKeys.value, refresh: settings.value.refresh, now, liveLane: true }),
  );
}

/** Find a game in any cached scoreboard or team schedule (renders the game center header instantly). */
export function findCachedGame(leagueId: string, gameId: string): Game | undefined {
  const league = getLeague(leagueId);
  if (!league) return undefined;
  const prefixes = [`sb:${league.id}:`, `ts:${league.id}:`];
  for (const q of allQueries()) {
    if (!prefixes.some((p) => q.key.startsWith(p))) continue;
    const data = q.state.value.data as Scoreboard | TeamSchedule | undefined;
    const games = data && 'games' in data ? data.games : [];
    const g = games.find((x) => x.id === gameId);
    if (g) return g;
  }
  return undefined;
}
