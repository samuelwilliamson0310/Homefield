import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Game, GameStatus } from '../src/domain/types';
import { backoffDelay, gameInterval, scoreboardInterval, STOP, BACKOFF_MAX_MS } from '../src/data/refresh-policy';
import { REFRESH_PRESETS } from '../src/state/settings';
import { getQuery, resetQueries, env, appOnline, appVisible } from '../src/data/query';
import { ProviderError } from '../src/providers/types';

const r = REFRESH_PRESETS.realtime;
const NOW = Date.parse('2026-12-06T20:00:00Z');

function game(state: GameStatus['state'], opts: { start?: string; completed?: boolean; code?: GameStatus['code']; home?: string; away?: string } = {}): Game {
  const team = (id: string) => ({ id, leagueId: 'nfl', key: `nfl:${id}`, displayName: id, shortName: id, abbreviation: id });
  const code = opts.code ?? (state === 'pre' ? 'scheduled' : state === 'in' ? 'live' : 'final');
  return {
    id: 'g',
    leagueId: 'nfl',
    sport: 'football',
    date: opts.start ?? '2026-12-06T21:25:00Z',
    timeTBD: false,
    name: 'x',
    status: { state, code, completed: opts.completed ?? (state === 'post' && code === 'final'), detail: '', shortDetail: '' },
    home: { team: team(opts.home ?? '17'), homeAway: 'home' },
    away: { team: team(opts.away ?? '2'), homeAway: 'away' },
    broadcasts: [],
    providerId: 'espn',
  };
}

const favs = new Set(['nfl:2']);
const opts = { favoriteKeys: favs, refresh: r, now: NOW, liveLane: false };

describe('refresh tiers (realtime preset)', () => {
  it('favorite team live: 10 s', () => {
    expect(gameInterval(game('in'), opts)).toBe(10_000);
  });
  it('favorite live but tracked by the live-state lane: scoreboard drops to 30 s', () => {
    expect(gameInterval(game('in'), { ...opts, liveLane: true })).toBe(30_000);
  });
  it('other live game: 30 s', () => {
    expect(gameInterval(game('in', { home: '1', away: '8' }), opts)).toBe(30_000);
  });
  it('starting within the hour: 5 min (or sooner if kickoff is closer)', () => {
    expect(gameInterval(game('pre', { start: '2026-12-06T20:50:00Z' }), opts)).toBe(300_000);
    expect(gameInterval(game('pre', { start: '2026-12-06T20:01:00Z' }), opts)).toBe(60_000);
  });
  it('past start time but not live yet: poll at live rate', () => {
    expect(gameInterval(game('pre', { start: '2026-12-06T19:59:00Z' }), opts)).toBe(30_000);
  });
  it('upcoming later: 30 min', () => {
    expect(gameInterval(game('pre', { start: '2026-12-07T20:00:00Z' }), opts)).toBe(1_800_000);
  });
  it('confirmed final: stop', () => {
    expect(gameInterval(game('post', { completed: true }), opts)).toBe(STOP);
  });
  it('ended but not yet confirmed: keep polling', () => {
    expect(gameInterval(game('post', { completed: false, code: 'final' }), opts)).toBe(10_000);
  });
  it('postponed: stop', () => {
    expect(gameInterval(game('post', { code: 'postponed', completed: false }), opts)).toBe(STOP);
  });
  it('scoreboard takes the minimum across games; all-final stops', () => {
    expect(scoreboardInterval([game('post', { completed: true }), game('in', { home: '1', away: '8' })], opts)).toBe(30_000);
    expect(scoreboardInterval([game('post', { completed: true }), game('post', { completed: true })], opts)).toBe(STOP);
    expect(scoreboardInterval([], { ...opts, isPastDay: true })).toBe(STOP);
  });
});

describe('backoff', () => {
  it('doubles from 5 s with jitter and caps at 5 min', () => {
    const mid = () => 0.5;
    expect(backoffDelay(1, undefined, mid)).toBe(5_000);
    expect(backoffDelay(2, undefined, mid)).toBe(10_000);
    expect(backoffDelay(4, undefined, mid)).toBe(40_000);
    expect(backoffDelay(20, undefined, mid)).toBe(BACKOFF_MAX_MS);
    expect(backoffDelay(1, undefined, () => 0)).toBe(4_000);
    expect(backoffDelay(1, undefined, () => 1)).toBe(6_000);
  });
  it('honors Retry-After and treats permanent errors as max', () => {
    expect(backoffDelay(1, { retryAfterMs: 60_000, transient: true }, () => 0.5)).toBe(60_000);
    expect(backoffDelay(1, { retryAfterMs: undefined, transient: false })).toBe(BACKOFF_MAX_MS);
  });
});

describe('query scheduler', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    env.now = () => Date.now();
    env.persistEnabled = () => false;
    appOnline.value = true;
    appVisible.value = true;
    resetQueries();
  });
  afterEach(() => {
    resetQueries();
    vi.useRealTimers();
  });

  it('dedupes subscribers into one request and refreshes at the shortest interval', async () => {
    const fetcher = vi.fn(async () => ({ data: 1, providerId: 'p' }));
    const q = getQuery({ key: 'k', fetcher });
    const a = q.subscribe(() => 30_000);
    const b = getQuery({ key: 'k', fetcher }).subscribe(() => 10_000);
    await vi.advanceTimersByTimeAsync(0);
    expect(fetcher).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(fetcher).toHaveBeenCalledTimes(2);
    b();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(fetcher).toHaveBeenCalledTimes(2); // now on the 30 s tier
    await vi.advanceTimersByTimeAsync(20_000);
    expect(fetcher).toHaveBeenCalledTimes(3);
    a();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(fetcher).toHaveBeenCalledTimes(3); // nobody watching: no requests
  });

  it('stops refreshing when the interval is STOP (confirmed finals)', async () => {
    const fetcher = vi.fn(async () => ({ data: 'final', providerId: 'p' }));
    const q = getQuery({ key: 'final', fetcher });
    q.subscribe(() => STOP);
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('keeps last good data on failure, backs off, then recovers', async () => {
    let fail = false;
    const fetcher = vi.fn(async () => {
      if (fail) throw new ProviderError('p', 'http', 'HTTP 503', { status: 503 });
      return { data: 'good', providerId: 'p' };
    });
    const q = getQuery({ key: 'flaky', fetcher });
    q.subscribe(() => 10_000);
    await vi.advanceTimersByTimeAsync(0);
    fail = true;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(q.state.value.data).toBe('good');
    expect(q.state.value.meta.failures).toBe(1);
    expect(q.state.value.meta.error).toBeInstanceOf(ProviderError);
    // Backoff never polls faster than the normal 10 s interval.
    const calls = fetcher.mock.calls.length;
    await vi.advanceTimersByTimeAsync(9_000);
    expect(fetcher.mock.calls.length).toBe(calls);
    fail = false;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(q.state.value.meta.failures).toBe(0);
    expect(q.state.value.meta.error).toBeUndefined();
  });

  it('rate limiting waits for Retry-After', async () => {
    let calls = 0;
    const fetcher = vi.fn(async () => {
      calls++;
      if (calls === 1) throw new ProviderError('p', 'rateLimited', '429', { status: 429, retryAfterMs: 120_000 });
      return { data: 'ok', providerId: 'p' };
    });
    const q = getQuery({ key: 'rl', fetcher });
    q.subscribe(() => 10_000);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(100_000);
    expect(calls).toBe(1);
    await vi.advanceTimersByTimeAsync(25_000);
    expect(calls).toBe(2);
  });

  it('pauses while hidden and catches up when visible again', async () => {
    const fetcher = vi.fn(async () => ({ data: 1, providerId: 'p' }));
    const q = getQuery({ key: 'vis', fetcher });
    q.subscribe(() => 30_000);
    await vi.advanceTimersByTimeAsync(0);
    appVisible.value = false;
    q.pause();
    await vi.advanceTimersByTimeAsync(300_000);
    expect(fetcher).toHaveBeenCalledTimes(1);
    appVisible.value = true;
    q.kick();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('invalidate() refetches even data whose interval is STOP (standings after a final)', async () => {
    const fetcher = vi.fn(async () => ({ data: 'standings', providerId: 'p' }));
    const q = getQuery({ key: 'st', fetcher });
    q.subscribe(() => STOP);
    await vi.advanceTimersByTimeAsync(0);
    q.invalidate();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetcher).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});
