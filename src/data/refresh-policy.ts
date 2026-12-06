import type { Game, GameDetail, TeamSchedule } from '../domain/types';
import type { RefreshSettings } from '../state/settings';
import type { ProviderError } from '../providers/types';

/**
 * Refresh tiers. All functions are pure: given data, settings and the current
 * time they return how long to wait before the next refresh (Infinity = stop).
 *
 *   favorite team live ........ favoriteLive (default 10 s, via the light "live state" lane)
 *   any other live game ....... live         (default 30 s)
 *   starts within soonWindow .. soon         (default 5 min)
 *   upcoming only ............. upcoming     (default 30 min)
 *   all games confirmed final . stop
 */

export const STOP = Number.POSITIVE_INFINITY;

export function isGameLiveish(g: Game): boolean {
  return g.status.state === 'in' || g.status.code === 'delayed' || g.status.code === 'suspended';
}

/** A game that ended but whose result the provider has not yet marked official. */
export function isAwaitingConfirmation(g: Game): boolean {
  return g.status.state === 'post' && !g.status.completed && g.status.code === 'final';
}

export function involvesFavorite(g: Game, favoriteKeys: Set<string>): boolean {
  return favoriteKeys.has(g.home.team.key) || favoriteKeys.has(g.away.team.key);
}

export interface GameIntervalOptions {
  favoriteKeys: Set<string>;
  refresh: RefreshSettings;
  now: number;
  /** True when favorite live games are already tracked by the fast live-state lane. */
  liveLane: boolean;
}

export function gameInterval(g: Game, o: GameIntervalOptions): number {
  const { refresh: r } = o;
  if (isGameLiveish(g) || isAwaitingConfirmation(g)) {
    return involvesFavorite(g, o.favoriteKeys) && !o.liveLane ? r.favoriteLive : r.live;
  }
  if (g.status.state === 'pre') {
    if (g.status.code === 'postponed' || g.status.code === 'canceled') return STOP;
    const untilStart = Date.parse(g.date) - o.now;
    // Past its start time but not yet live: it will flip any moment.
    if (untilStart <= 0) return g.timeTBD ? r.upcoming : r.live;
    if (untilStart <= r.soonWindow) return Math.min(r.soon, Math.max(r.live, untilStart));
    return r.upcoming;
  }
  return STOP; // final & confirmed, postponed, canceled
}

export function scoreboardInterval(games: Game[], o: GameIntervalOptions & { isPastDay?: boolean }): number {
  if (!games.length) return o.isPastDay ? STOP : o.refresh.upcoming * 2;
  return games.reduce((min, g) => Math.min(min, gameInterval(g, o)), STOP);
}

/** Interval for the fast lane that tracks a single favorite live game. */
export function liveLaneInterval(g: Game | undefined, refresh: RefreshSettings): number {
  if (!g) return STOP;
  return isGameLiveish(g) || isAwaitingConfirmation(g) ? refresh.favoriteLive : STOP;
}

/** Team schedules change when a game finishes (record) or is rescheduled. */
export function teamScheduleInterval(s: TeamSchedule | undefined, refresh: RefreshSettings, now: number): number {
  if (!s) return refresh.upcoming;
  const active = s.games.some((g) => {
    const t = Date.parse(g.date);
    return isGameLiveish(g) || isAwaitingConfirmation(g) || (g.status.state === 'pre' && t - now < 12 * 3600_000 && t - now > -6 * 3600_000);
  });
  return active ? refresh.soon : refresh.upcoming * 4;
}

export function gameDetailInterval(d: GameDetail | undefined, o: GameIntervalOptions): number {
  if (!d) return o.refresh.live;
  // Box scores are heavy (~40 KB compressed); the live lane covers the 10 s score updates.
  return gameInterval(d.game, { ...o, liveLane: true });
}

/* ---------------- Backoff ---------------- */

export const BACKOFF_BASE_MS = 5_000;
export const BACKOFF_MAX_MS = 5 * 60_000;

/**
 * Exponential backoff with ±20% jitter: 5 s, 10 s, 20 s ... capped at 5 min.
 * Honors Retry-After on rate limiting. Permanent errors (e.g. 404) wait the maximum.
 */
export function backoffDelay(failures: number, error?: Pick<ProviderError, 'retryAfterMs' | 'transient'>, random: () => number = Math.random): number {
  if (error && error.transient === false) return BACKOFF_MAX_MS;
  const exp = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** Math.max(0, failures - 1));
  const jittered = Math.round(exp * (0.8 + 0.4 * random()));
  return Math.max(jittered, error?.retryAfterMs ?? 0);
}
