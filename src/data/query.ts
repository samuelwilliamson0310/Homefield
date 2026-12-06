import { signal, type Signal } from '@preact/signals';
import { ProviderError } from '../providers/types';
import { backoffDelay, STOP } from './refresh-policy';
import { readEntry, writeEntry } from './persist';

/**
 * Shared query cache and refresh scheduler.
 *
 * - One Query per key, shared by every component that needs it (no duplicate requests).
 * - In-flight requests are de-duplicated.
 * - Each subscriber supplies an interval function; the query refreshes at the
 *   shortest interval any subscriber needs, computed from the latest data.
 * - Failures back off exponentially (honoring Retry-After) while the last good
 *   data stays on screen, labelled as cached.
 * - Timers pause when the app is hidden or offline and catch up on return.
 * - Successful results can be persisted to IndexedDB for instant start-up and offline use.
 */

export type DataSource = 'network' | 'persisted' | 'none';

export interface QueryMeta {
  providerId?: string;
  /** When data was last fetched from the network (or when the persisted copy was saved). */
  fetchedAt?: number;
  source: DataSource;
  error?: ProviderError | Error;
  failures: number;
  loading: boolean;
  /** Effective refresh interval in ms (Infinity = not refreshing). */
  intervalMs: number;
  nextRefreshAt?: number;
}

export interface QueryState<T> {
  data?: T;
  meta: QueryMeta;
}

export type IntervalFn<T> = (data: T | undefined, now: number) => number;

export interface QueryConfig<T> {
  key: string;
  fetcher: (signal: AbortSignal) => Promise<{ data: T; providerId: string }>;
  /** Persist successful results for offline use (default true). */
  persist?: boolean;
  /** Data younger than this is not refetched on (re)subscribe even if the interval says otherwise. */
  minFreshMs?: number;
  /** Called after each successful fetch with the previous data. */
  onSuccess?: (data: T, previous: T | undefined) => void;
}

const GC_MS = 5 * 60_000;

/** Environment hooks, replaceable in tests. */
export const env = {
  now: () => Date.now(),
  persistEnabled: () => true,
};

export const appVisible = signal(typeof document === 'undefined' ? true : document.visibilityState !== 'hidden');
export const appOnline = signal(typeof navigator === 'undefined' ? true : navigator.onLine !== false);
export const backgroundRefresh = signal(false);

export function isPaused(): boolean {
  return !appOnline.value || (!appVisible.value && !backgroundRefresh.value);
}

const registry = new Map<string, Query<unknown>>();

export class Query<T> {
  readonly key: string;
  readonly state: Signal<QueryState<T>>;
  private config: QueryConfig<T>;
  private subscribers = new Map<number, IntervalFn<T>>();
  private nextSubId = 1;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private gcTimer: ReturnType<typeof setTimeout> | undefined;
  private inflight: Promise<void> | undefined;
  private controller: AbortController | undefined;
  private hydrated = false;
  private lastAttemptAt = 0;
  /** Set by invalidate(): refetch even if the data's own interval says "stop". */
  private forceStale = false;

  constructor(config: QueryConfig<T>) {
    this.key = config.key;
    this.config = config;
    this.state = signal<QueryState<T>>({ meta: { source: 'none', failures: 0, loading: false, intervalMs: STOP } });
  }

  /** Latest config wins (fetchers close over current settings). */
  updateConfig(config: QueryConfig<T>): void {
    this.config = config;
  }

  get subscriberCount(): number {
    return this.subscribers.size;
  }

  subscribe(intervalFn: IntervalFn<T>): () => void {
    const id = this.nextSubId++;
    this.subscribers.set(id, intervalFn);
    if (this.gcTimer) {
      clearTimeout(this.gcTimer);
      this.gcTimer = undefined;
    }
    void this.hydrate();
    this.kick();
    return () => {
      this.subscribers.delete(id);
      if (!this.subscribers.size) {
        this.clearTimer();
        this.gcTimer = setTimeout(() => {
          if (!this.subscribers.size) {
            this.controller?.abort();
            registry.delete(this.key);
          }
        }, GC_MS);
      } else {
        this.schedule();
      }
    };
  }

  /** Shortest interval any subscriber currently needs. */
  interval(): number {
    const data = this.state.value.data;
    const now = env.now();
    let min = STOP;
    for (const fn of this.subscribers.values()) min = Math.min(min, fn(data, now));
    return min;
  }

  private setMeta(patch: Partial<QueryMeta>, data?: { value: T | undefined }): void {
    const prev = this.state.value;
    this.state.value = { data: data ? data.value : prev.data, meta: { ...prev.meta, ...patch } };
  }

  private async hydrate(): Promise<void> {
    if (this.hydrated) return;
    this.hydrated = true;
    if (this.config.persist === false || !env.persistEnabled()) return;
    const entry = await readEntry<T>(this.key);
    // Never overwrite fresher network data with the stored copy.
    if (!entry || this.state.value.meta.source === 'network') return;
    this.setMeta({ source: 'persisted', fetchedAt: entry.fetchedAt, providerId: entry.providerId }, { value: entry.data });
    this.schedule();
  }

  /** Fetch now if the data is missing or older than its interval; otherwise just schedule. */
  kick(): void {
    if (isPaused() && this.state.value.data !== undefined) return this.clearTimer();
    if (this.isStale() && !this.inflight) void this.fetch();
    else this.schedule();
  }

  /**
   * Needs a network fetch now?
   *  - no data, or explicitly invalidated: yes
   *  - data whose interval is "stop" (e.g. confirmed finals): only if older than minFreshMs
   *  - otherwise: if it came from storage or is older than its interval
   */
  isStale(): boolean {
    const { data, meta } = this.state.value;
    if (data === undefined || this.forceStale) return true;
    const age = meta.fetchedAt === undefined ? STOP : env.now() - meta.fetchedAt;
    const interval = this.interval();
    const minFresh = this.config.minFreshMs ?? 0;
    if (interval === STOP) return minFresh > 0 && age >= minFresh;
    return meta.source !== 'network' || age >= Math.max(interval, minFresh);
  }

  /** Force a refresh (pull-to-refresh, retry button, invalidation). */
  refetch(): Promise<void> {
    return this.fetch(true);
  }

  /** Mark stale; refetch immediately if anyone is watching. */
  invalidate(): void {
    this.forceStale = true;
    if (this.subscribers.size) this.kick();
  }

  private fetch(force = false): Promise<void> {
    if (this.inflight) return this.inflight;
    if (!force && isPaused() && this.state.value.data !== undefined) return Promise.resolve();
    this.clearTimer();
    this.controller = new AbortController();
    const controller = this.controller;
    this.lastAttemptAt = env.now();
    this.setMeta({ loading: true });
    this.inflight = this.config
      .fetcher(controller.signal)
      .then(({ data, providerId }) => {
        const previous = this.state.value.data;
        const fetchedAt = env.now();
        this.forceStale = false;
        this.setMeta({ loading: false, error: undefined, failures: 0, source: 'network', fetchedAt, providerId }, { value: data });
        if (this.config.persist !== false && env.persistEnabled()) void writeEntry({ key: this.key, data, fetchedAt, providerId });
        try {
          this.config.onSuccess?.(data, previous);
        } catch {
          /* listeners must not break the query */
        }
      })
      .catch((err: unknown) => {
        if (err instanceof ProviderError && err.kind === 'aborted') {
          this.setMeta({ loading: false });
          return;
        }
        const error = err instanceof Error ? err : new Error(String(err));
        this.setMeta({ loading: false, error, failures: this.state.value.meta.failures + 1 });
      })
      .finally(() => {
        this.inflight = undefined;
        this.controller = undefined;
        this.schedule();
      });
    return this.inflight;
  }

  private clearTimer(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
  }

  schedule(): void {
    this.clearTimer();
    const { data, meta } = this.state.value;
    if (!this.subscribers.size || this.inflight) {
      this.setMeta({ nextRefreshAt: undefined, intervalMs: this.interval() });
      return;
    }
    const interval = this.interval();
    let delay: number;
    if (meta.failures > 0) {
      const err = meta.error instanceof ProviderError ? meta.error : undefined;
      const backoff = backoffDelay(meta.failures, err);
      // With data on screen and nothing to refresh, do not keep retrying.
      // Never retry faster than the normal interval; never stop retrying while there is nothing to show.
      if (data !== undefined && interval === STOP && !this.forceStale) delay = STOP;
      else delay = (interval === STOP ? backoff : Math.max(interval, backoff)) - (env.now() - this.lastAttemptAt);
    } else if (this.forceStale) {
      delay = 0;
    } else if (interval === STOP) {
      delay = STOP;
    } else {
      const age = meta.fetchedAt === undefined ? interval : env.now() - meta.fetchedAt;
      delay = meta.source === 'network' ? interval - age : 0;
    }
    if (isPaused() && data !== undefined) {
      this.setMeta({ intervalMs: interval, nextRefreshAt: undefined });
      return;
    }
    if (delay === STOP) {
      this.setMeta({ intervalMs: interval, nextRefreshAt: undefined });
      return;
    }
    const wait = Math.max(250, delay);
    this.setMeta({ intervalMs: interval, nextRefreshAt: env.now() + wait });
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.fetch();
    }, wait);
  }

  /** Pause timers (app hidden/offline). */
  pause(): void {
    this.clearTimer();
    this.setMeta({ nextRefreshAt: undefined });
  }
}

export function getQuery<T>(config: QueryConfig<T>): Query<T> {
  let q = registry.get(config.key) as Query<T> | undefined;
  if (!q) {
    q = new Query<T>(config);
    registry.set(config.key, q as Query<unknown>);
  } else {
    q.updateConfig(config);
  }
  return q;
}

export function peekQuery<T>(key: string): Query<T> | undefined {
  return registry.get(key) as Query<T> | undefined;
}

export function invalidateQueries(predicate: (key: string) => boolean): void {
  for (const [key, q] of registry) if (predicate(key)) q.invalidate();
}

export function allQueries(): Query<unknown>[] {
  return [...registry.values()];
}

/** Re-evaluate every active query (after resume, coming online, or a settings change). */
export function resumeAll(): void {
  for (const q of registry.values()) if (q.subscriberCount) q.kick();
}

export function pauseAll(): void {
  for (const q of registry.values()) q.pause();
}

export function rescheduleAll(): void {
  for (const q of registry.values()) if (q.subscriberCount) q.schedule();
}

/** Wire page visibility and connectivity to the scheduler. Call once at start-up. */
export function installLifecycle(): void {
  if (typeof document === 'undefined') return;
  const update = () => {
    appVisible.value = document.visibilityState !== 'hidden';
    appOnline.value = navigator.onLine !== false;
    if (isPaused()) pauseAll();
    else resumeAll();
  };
  document.addEventListener('visibilitychange', update);
  window.addEventListener('online', update);
  window.addEventListener('offline', update);
  window.addEventListener('pageshow', update);
  window.addEventListener('focus', update);
}

/** For tests. */
export function resetQueries(): void {
  for (const q of registry.values()) q.pause();
  registry.clear();
}
