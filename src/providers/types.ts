import type { LeagueDef } from '../config/leagues';
import type {
  DataCategory,
  Game,
  GameDetail,
  LiveState,
  NewsItem,
  RankingPoll,
  Scoreboard,
  Standings,
  TeamRef,
  TeamSchedule,
} from '../domain/types';

export interface RequestContext {
  signal?: AbortSignal;
}

export interface ScoreboardQuery {
  /** YYYYMMDD. Omit for the provider's "current" slate. */
  date?: string;
  /** Football week browsing. */
  week?: { seasonType: number; week: number };
}

export interface NewsQuery {
  league?: LeagueDef;
  teamId?: string;
  /** Cross-sport top headlines. */
  top?: boolean;
  limit?: number;
}

/**
 * The adapter contract every data provider implements. Methods are optional:
 * `supports()` tells the registry which league/category pairs a provider can
 * serve, so the app can mix providers per league and per data category.
 */
export interface SportsDataProvider {
  id: string;
  name: string;
  description: string;
  homepage?: string;
  /** Whether this provider's scores are real-time, published late, or fictional. */
  latency: 'live' | 'delayed' | 'demo';
  /** Human-readable terms/usage note shown in Settings. */
  termsNote: string;
  supports(league: LeagueDef | undefined, category: DataCategory): boolean;

  getScoreboard?(league: LeagueDef, query: ScoreboardQuery, ctx?: RequestContext): Promise<Scoreboard>;
  getLiveState?(league: LeagueDef, game: Game, ctx?: RequestContext): Promise<LiveState>;
  getGameDetail?(league: LeagueDef, gameId: string, ctx?: RequestContext): Promise<GameDetail>;
  getTeams?(league: LeagueDef, ctx?: RequestContext): Promise<TeamRef[]>;
  getTeamSchedule?(league: LeagueDef, teamId: string, ctx?: RequestContext): Promise<TeamSchedule>;
  getStandings?(league: LeagueDef, ctx?: RequestContext): Promise<Standings>;
  getNews?(query: NewsQuery, ctx?: RequestContext): Promise<NewsItem[]>;
  getRankings?(league: LeagueDef, ctx?: RequestContext): Promise<RankingPoll[]>;
  /** Cheapest possible request, used by Settings > Connection to test reachability. */
  ping?(ctx?: RequestContext): Promise<void>;
}

export type ProviderErrorKind = 'network' | 'timeout' | 'http' | 'rateLimited' | 'parse' | 'unsupported' | 'offline' | 'aborted';

export class ProviderError extends Error {
  readonly kind: ProviderErrorKind;
  readonly status?: number;
  readonly retryAfterMs?: number;
  readonly providerId: string;

  constructor(providerId: string, kind: ProviderErrorKind, message: string, opts: { status?: number; retryAfterMs?: number } = {}) {
    super(message);
    this.name = 'ProviderError';
    this.providerId = providerId;
    this.kind = kind;
    this.status = opts.status;
    this.retryAfterMs = opts.retryAfterMs;
  }

  /** Errors worth retrying later (as opposed to "this endpoint does not exist"). */
  get transient(): boolean {
    if (this.kind === 'http') return this.status === undefined || this.status >= 500 || this.status === 408;
    return this.kind !== 'unsupported' && this.kind !== 'parse' && this.kind !== 'aborted';
  }
}
