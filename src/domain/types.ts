/**
 * Homefield's provider-independent data model.
 *
 * Every data provider (ESPN, TheSportsDB, demo, future API-Sports, official league
 * feeds, RSS) converts its raw payloads into these shapes. UI code only ever sees
 * these types, so swapping or combining providers never touches the interface.
 */

export type SportId = 'football' | 'hockey' | 'baseball' | 'basketball' | 'soccer';

/** Kinds of data a provider can supply. Used for per-category provider selection. */
export type DataCategory =
  | 'scoreboard'
  | 'liveState'
  | 'gameDetail'
  | 'teams'
  | 'teamSchedule'
  | 'standings'
  | 'news'
  | 'rankings';

export interface TeamRef {
  /** Provider-scoped team id (e.g. ESPN "2" for the Bills). */
  id: string;
  leagueId: string;
  /** Stable key across the app: `${leagueId}:${id}`. */
  key: string;
  displayName: string;
  shortName: string;
  abbreviation: string;
  location?: string;
  nickname?: string;
  /** Hex without '#'. */
  color?: string;
  altColor?: string;
  logo?: string;
  logoDark?: string;
}

export interface Competitor {
  team: TeamRef;
  homeAway: 'home' | 'away';
  /** Undefined before the game starts or when the provider has no score. */
  score?: number;
  winner?: boolean;
  /** Overall record at the time, e.g. "10-1" or "15-10-5". */
  record?: string;
  /** Poll ranking (college) when ranked. */
  rank?: number;
  /** Per-period scores. */
  linescores?: number[];
  /** Penalty shootout goals (soccer). */
  shootout?: number;
  /** Recent form, e.g. "WWDLW" (soccer). */
  form?: string;
}

/**
 * Normalized game state. `state` is the coarse lifecycle used by the refresh
 * scheduler; `code` is the finer status used for display.
 */
export type GameState = 'pre' | 'in' | 'post';
export type GameStatusCode =
  | 'scheduled'
  | 'live'
  | 'halftime'
  | 'intermission'
  | 'final'
  | 'postponed'
  | 'canceled'
  | 'delayed'
  | 'suspended';

export interface GameStatus {
  state: GameState;
  code: GameStatusCode;
  /** True only when the provider marks the result as completed/official. */
  completed: boolean;
  /** Long human description, e.g. "10:17 - 3rd Quarter", "Final/OT". */
  detail: string;
  /** Compact description, e.g. "10:17 - 3rd", "FT", "Final". */
  shortDetail: string;
  displayClock?: string;
  period?: number;
}

export interface Situation {
  /** Football */
  downDistanceText?: string;
  possessionTeamId?: string;
  isRedZone?: boolean;
  down?: number;
  /** Yards to go (ignored for "& Goal"). */
  distance?: number;
  /** Ball spot as "<team abbreviation> <yard line>", e.g. "NYG 40", or "50". */
  possessionText?: string;
  homeTimeouts?: number;
  awayTimeouts?: number;
  /** Baseball */
  balls?: number;
  strikes?: number;
  outs?: number;
  onFirst?: boolean;
  onSecond?: boolean;
  onThird?: boolean;
  /** Any sport */
  lastPlay?: string;
  homeWinProbability?: number;
}

export interface Game {
  id: string;
  leagueId: string;
  sport: SportId;
  /** ISO start time (UTC). */
  date: string;
  /** Start time not yet set by the league. */
  timeTBD: boolean;
  name: string;
  status: GameStatus;
  home: Competitor;
  away: Competitor;
  venue?: string;
  neutralSite?: boolean;
  broadcasts: string[];
  /** Headline note, e.g. "SEC Championship", "Game 3". */
  note?: string;
  situation?: Situation;
  /** Link to the provider's public page for this game. */
  webUrl?: string;
  providerId: string;
}

export interface CalendarDay {
  /** YYYYMMDD in the league's scheduling day. */
  dateKey: string;
}

export interface CalendarWeek {
  label: string;
  seasonType: number;
  week: number;
  startDate: string;
  endDate: string;
}

export interface Scoreboard {
  leagueId: string;
  /** The day (YYYYMMDD) or week label this scoreboard covers. */
  label: string;
  games: Game[];
  /** Game days (daily sports) or weeks (football) known to the provider. */
  calendarDays?: string[];
  calendarWeeks?: CalendarWeek[];
  currentWeek?: { seasonType: number; week: number };
  providerId: string;
}

/** Fast-lane update for a single live game: status and scores only. */
export interface LiveState {
  gameId: string;
  status: GameStatus;
  homeScore?: number;
  awayScore?: number;
}

export interface TeamSummary extends TeamRef {
  record?: string;
  standingSummary?: string;
  groupName?: string;
}

export interface TeamSchedule {
  team: TeamSummary;
  games: Game[];
  seasonLabel?: string;
  providerId: string;
}

export interface NewsItem {
  id: string;
  headline: string;
  description?: string;
  published: string;
  byline?: string;
  imageUrl?: string;
  url: string;
  source: string;
  leagueIds: string[];
  teamKeys: string[];
  premium?: boolean;
}

export interface StandingsRow {
  team: TeamRef;
  rank?: number;
  seed?: number;
  /** Clinch / elimination marker as provided by the source (e.g. "z", "x", "e"). */
  clincher?: string;
  /** Note supplied by the provider, e.g. "Champions League" qualification zone. */
  note?: { description: string; color?: string };
  stats: Record<string, string>;
}

export interface StandingsGroup {
  id: string;
  name: string;
  shortName?: string;
  rows: StandingsRow[];
  children?: StandingsGroup[];
}

export interface Standings {
  leagueId: string;
  seasonLabel?: string;
  groups: StandingsGroup[];
  /** Column definitions in display order for this league. */
  columns: Array<{ key: string; label: string; title?: string }>;
  providerId: string;
}

export interface RankingPoll {
  id: string;
  name: string;
  shortName?: string;
  ranks: Array<{ rank: number; team: TeamRef; record?: string; points?: number; previous?: number; firstPlaceVotes?: number }>;
}

/* ---------- Game center (detail) ---------- */

export interface StatLine {
  label: string;
  home: string;
  away: string;
}

export interface ScoringPlay {
  period: number;
  periodLabel: string;
  clock?: string;
  teamId?: string;
  text: string;
  homeScore: number;
  awayScore: number;
  type?: string;
}

export interface LeaderEntry {
  category: string;
  athlete: string;
  headshot?: string;
  value: string;
  teamId: string;
}

export interface PlayerStatTable {
  teamId: string;
  title: string;
  columns: string[];
  rows: Array<{ athlete: string; athleteId?: string; values: string[] }>;
}

export interface PlayItem {
  id: string;
  period: number;
  clock?: string;
  text: string;
  teamId?: string;
  scoring?: boolean;
  homeScore?: number;
  awayScore?: number;
}

export interface GameDetail {
  game: Game;
  teamStats: StatLine[];
  leaders: LeaderEntry[];
  scoringPlays: ScoringPlay[];
  players: PlayerStatTable[];
  plays: PlayItem[];
  /** Home team win probability series 0..1, chronological. */
  winProbability: number[];
  recap?: { headline: string; description?: string; url?: string };
  broadcasts: string[];
  venue?: { name: string; city?: string; attendance?: number };
  officials?: string[];
  providerId: string;
}

/* ---------- Freshness ---------- */

/**
 * How trustworthy/current a piece of data is. The UI must always show this:
 *  - live:        fetched from the provider within its expected refresh window
 *  - delayed:     provider is known to publish late (or the data is older than expected)
 *  - cached:      shown from local storage, not yet confirmed by the network this session
 *  - unavailable: no data could be obtained
 *  - demo:        fictional demonstration data, never real results
 */
export type Freshness = 'live' | 'delayed' | 'cached' | 'unavailable' | 'demo';
