/* eslint-disable @typescript-eslint/no-explicit-any */
import type { LeagueDef } from '../../config/leagues';
import type {
  CalendarWeek,
  Competitor,
  Game,
  GameDetail,
  GameStatus,
  GameStatusCode,
  LeaderEntry,
  LiveState,
  NewsItem,
  PlayItem,
  PlayerStatTable,
  RankingPoll,
  Scoreboard,
  ScoringPlay,
  Situation,
  Standings,
  StandingsGroup,
  StandingsRow,
  StatLine,
  TeamRef,
  TeamSchedule,
} from '../../domain/types';
import { dateKeyInZone, PROVIDER_DAY_ZONE } from '../../lib/time';

type Raw = any;
export const ESPN_ID = 'espn';

const str = (v: unknown): string | undefined => (v === null || v === undefined || v === '' ? undefined : String(v));
const num = (v: unknown): number | undefined => {
  if (v === null || v === undefined || v === '') return undefined;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : undefined;
};
const arr = <T = Raw>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
/** ESPN still emits some http:// links; upgrade them so nothing is blocked as mixed content. */
export const https = (url: string | undefined): string | undefined =>
  url ? url.replace(/^http:\/\/([a-z0-9.-]*\.)?(espn\.com|espncdn\.com)\//i, 'https://$1$2/') : url;

/* ---------------- Teams ---------------- */

export function normalizeTeam(raw: Raw, league: LeagueDef): TeamRef {
  const t = raw ?? {};
  const logos = arr(t.logos);
  const logo = https(str(t.logo) ?? str(logos.find((l: Raw) => arr(l.rel).includes('default'))?.href) ?? str(logos[0]?.href));
  const logoDark = https(str(t.logoDark) ?? str(logos.find((l: Raw) => arr(l.rel).includes('dark'))?.href));
  const id = String(t.id ?? '');
  return {
    id,
    leagueId: league.id,
    key: `${league.id}:${id}`,
    displayName: str(t.displayName) ?? str(t.name) ?? 'TBD',
    shortName: str(t.shortDisplayName) ?? str(t.name) ?? str(t.abbreviation) ?? 'TBD',
    abbreviation: str(t.abbreviation) ?? (str(t.shortDisplayName) ?? 'TBD').slice(0, 4).toUpperCase(),
    location: str(t.location),
    nickname: str(t.name),
    color: str(t.color),
    altColor: str(t.alternateColor),
    logo,
    logoDark,
  };
}

const LOGO_BASE = 'https://a.espncdn.com/i/teamlogos';

/**
 * The logo URL ESPN's own payloads use for a team, for lists that omit logos
 * (the v3 core teams list). Same patterns as scoreboard logos: college teams and
 * soccer clubs by id, national teams and pro teams by abbreviation.
 */
export function derivedLogo(league: LeagueDef, t: Raw): string | undefined {
  const id = str(t?.id);
  const abbr = str(t?.abbreviation)?.toLowerCase();
  if (league.college) return id ? `${LOGO_BASE}/ncaa/500/${id}.png` : undefined;
  if (league.sport === 'soccer') return t?.national ? (abbr ? `${LOGO_BASE}/countries/500/${abbr}.png` : undefined) : id ? `${LOGO_BASE}/soccer/500/${id}.png` : undefined;
  const slug = league.providers.espn?.path.split('/')[1];
  return slug && abbr ? `${LOGO_BASE}/${slug}/500/${abbr}.png` : undefined;
}

/**
 * Team list from the v3 core endpoint (`items`), which is complete (every
 * division), compact, includes colors and allows cross-origin reads. The
 * site-API `/teams` shape is accepted too.
 */
export function normalizeTeamsList(json: Raw, league: LeagueDef): TeamRef[] {
  const raw: Raw[] = Array.isArray(json?.items)
    ? json.items.filter((t: Raw) => t?.active !== false && !t?.allstar).map((t: Raw) => ({ ...t, logo: derivedLogo(league, t) }))
    : arr(json?.sports?.[0]?.leagues?.[0]?.teams).map((w: Raw) => w.team);
  const teams = raw.map((t) => normalizeTeam(t, league));
  return teams.filter((t) => t.id).sort((a, b) => a.displayName.localeCompare(b.displayName));
}

/* ---------------- Status ---------------- */

const STATUS_CODES: Record<string, GameStatusCode> = {
  STATUS_SCHEDULED: 'scheduled',
  STATUS_HALFTIME: 'halftime',
  STATUS_END_PERIOD: 'intermission',
  STATUS_POSTPONED: 'postponed',
  STATUS_CANCELED: 'canceled',
  STATUS_CANCELLED: 'canceled',
  STATUS_ABANDONED: 'canceled',
  STATUS_DELAYED: 'delayed',
  STATUS_RAIN_DELAY: 'delayed',
  STATUS_SUSPENDED: 'suspended',
};

export function normalizeStatus(raw: Raw): GameStatus {
  const type = raw?.type ?? {};
  const name: string = type.name ?? '';
  const state: GameStatus['state'] = type.state === 'in' ? 'in' : type.state === 'post' ? 'post' : 'pre';
  let code: GameStatusCode = STATUS_CODES[name] ?? (state === 'in' ? 'live' : state === 'post' ? 'final' : 'scheduled');
  // Postponed/canceled games report state "post" but have no result.
  if (state === 'post' && code === 'scheduled') code = 'final';
  const completed = Boolean(type.completed) && code === 'final';
  return {
    state,
    code,
    completed,
    detail: str(type.detail) ?? str(type.description) ?? '',
    shortDetail: str(type.shortDetail) ?? str(type.detail) ?? '',
    displayClock: str(raw?.displayClock),
    period: num(raw?.period),
  };
}

/* ---------------- Competitors / games ---------------- */

function readScore(v: Raw): number | undefined {
  if (v && typeof v === 'object') return num(v.value ?? v.displayValue);
  return num(v);
}

function readRecord(c: Raw): string | undefined {
  const records = arr(c.records ?? c.record);
  const overall = records.find((r: Raw) => r.type === 'total' || r.name === 'overall' || r.type === 'ytd') ?? records[0];
  return str(overall?.summary ?? overall?.displayValue);
}

function normalizeCompetitor(c: Raw, league: LeagueDef, state: GameStatus['state']): Competitor {
  const rank = num(c.curatedRank?.current ?? c.rank);
  const linescores = arr(c.linescores)
    .map((l: Raw) => num(l.value ?? l.displayValue))
    .filter((n): n is number => n !== undefined);
  return {
    team: normalizeTeam(c.team, league),
    homeAway: c.homeAway === 'away' ? 'away' : 'home',
    // Never surface a pre-game placeholder "0" as if it were a score.
    score: state === 'pre' ? undefined : readScore(c.score),
    winner: typeof c.winner === 'boolean' ? c.winner : undefined,
    record: readRecord(c),
    rank: rank && rank > 0 && rank < 99 ? rank : undefined,
    linescores: linescores.length ? linescores : undefined,
    shootout: num(c.shootoutScore),
    form: str(c.form),
  };
}

function normalizeBroadcasts(comp: Raw): string[] {
  const names = new Set<string>();
  for (const b of arr(comp.broadcasts)) {
    for (const n of arr(b.names)) if (n) names.add(String(n));
    const media = str(b.media?.shortName);
    if (media) names.add(media);
  }
  if (!names.size) {
    for (const g of arr(comp.geoBroadcasts)) {
      const n = str(g.media?.shortName);
      if (n) names.add(n);
    }
  }
  return [...names];
}

function normalizeSituation(s: Raw): Situation | undefined {
  if (!s || typeof s !== 'object') return undefined;
  const lastPlay = str(s.lastPlay?.text)?.trim();
  const prob = num(s.lastPlay?.probability?.homeWinPercentage);
  const sit: Situation = {
    downDistanceText: str(s.downDistanceText) ?? str(s.shortDownDistanceText),
    possessionTeamId: str(s.possession),
    isRedZone: typeof s.isRedZone === 'boolean' ? s.isRedZone : undefined,
    down: num(s.down),
    distance: num(s.distance),
    possessionText: str(s.possessionText),
    homeTimeouts: num(s.homeTimeouts),
    awayTimeouts: num(s.awayTimeouts),
    balls: num(s.balls),
    strikes: num(s.strikes),
    outs: num(s.outs),
    onFirst: typeof s.onFirst === 'boolean' ? s.onFirst : undefined,
    onSecond: typeof s.onSecond === 'boolean' ? s.onSecond : undefined,
    onThird: typeof s.onThird === 'boolean' ? s.onThird : undefined,
    lastPlay,
    homeWinProbability: prob,
  };
  return Object.values(sit).some((v) => v !== undefined) ? sit : undefined;
}

/** Normalize one ESPN event (scoreboard or team schedule shape). */
export function normalizeEvent(ev: Raw, league: LeagueDef): Game | undefined {
  const comp = arr(ev?.competitions)[0];
  if (!comp) return undefined;
  const status = normalizeStatus(comp.status ?? ev.status);
  const competitors = arr(comp.competitors).map((c: Raw) => normalizeCompetitor(c, league, status.state));
  const home = competitors.find((c) => c.homeAway === 'home') ?? competitors[0];
  const away = competitors.find((c) => c.homeAway === 'away') ?? competitors[1];
  if (!home || !away) return undefined;
  const noteHeadline = str(arr(comp.notes)[0]?.headline) ?? str(comp.series?.summary);
  const web = arr(ev.links).find((l: Raw) => arr(l.rel).includes('summary') || arr(l.rel).includes('desktop'));
  return {
    id: String(ev.id),
    leagueId: league.id,
    sport: league.sport,
    date: str(ev.date) ?? str(comp.date) ?? new Date(0).toISOString(),
    timeTBD: comp.timeValid === false || ev.timeValid === false,
    name: str(ev.name) ?? `${away.team.displayName} at ${home.team.displayName}`,
    status,
    home,
    away,
    venue: str(comp.venue?.fullName),
    neutralSite: Boolean(comp.neutralSite),
    broadcasts: normalizeBroadcasts(comp),
    note: noteHeadline,
    situation: status.state === 'in' ? normalizeSituation(comp.situation) : undefined,
    webUrl: str(web?.href),
    providerId: ESPN_ID,
  };
}

export function normalizeScoreboard(json: Raw, league: LeagueDef, label: string): Scoreboard {
  const games = arr(json?.events)
    .map((e: Raw) => normalizeEvent(e, league))
    .filter((g): g is Game => !!g)
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const lg = arr(json?.leagues)[0] ?? {};
  const calendar = arr(lg.calendar);
  let calendarDays: string[] | undefined;
  let calendarWeeks: CalendarWeek[] | undefined;
  if (calendar.length && typeof calendar[0] === 'string') {
    calendarDays = [...new Set(calendar.map((d: string) => dateKeyInZone(new Date(d), PROVIDER_DAY_ZONE)))].sort();
  } else if (calendar.length) {
    calendarWeeks = calendar.flatMap((section: Raw) =>
      arr(section.entries).map((e: Raw) => ({
        label: String(e.label ?? ''),
        seasonType: Number(section.value),
        week: Number(e.value),
        startDate: String(e.startDate ?? ''),
        endDate: String(e.endDate ?? ''),
      })),
    );
  }
  const currentWeek =
    num(json?.week?.number) !== undefined && num(json?.season?.type) !== undefined
      ? { seasonType: Number(json.season.type), week: Number(json.week.number) }
      : undefined;
  return { leagueId: league.id, label, games, calendarDays, calendarWeeks, currentWeek, providerId: ESPN_ID };
}

/* ---------------- Live fast lane (core API) ---------------- */

export function normalizeLiveState(gameId: string, statusJson: Raw, homeScoreJson: Raw, awayScoreJson: Raw): LiveState {
  const status = normalizeStatus(statusJson);
  return {
    gameId,
    status,
    homeScore: status.state === 'pre' ? undefined : num(homeScoreJson?.value),
    awayScore: status.state === 'pre' ? undefined : num(awayScoreJson?.value),
  };
}

/* ---------------- Team schedule ---------------- */

export function normalizeTeamSchedule(json: Raw, league: LeagueDef): TeamSchedule {
  const t = json?.team ?? {};
  const team = normalizeTeam(t, league);
  const games = arr(json?.events)
    .map((e: Raw) => normalizeEvent(e, league))
    .filter((g): g is Game => !!g)
    .sort((a, b) => a.date.localeCompare(b.date));
  return {
    team: {
      ...team,
      record: str(t.recordSummary),
      standingSummary: str(t.standingSummary),
      groupName: str(t.groups?.name),
    },
    games,
    seasonLabel: str(json?.season?.displayName ?? json?.requestedSeason?.displayName),
    providerId: ESPN_ID,
  };
}

/* ---------------- News ---------------- */

export function normalizeArticle(a: Raw, leagueId?: string): NewsItem | undefined {
  const url = https(str(a?.links?.web?.href) ?? str(a?.links?.mobile?.href));
  const headline = str(a?.headline) ?? str(a?.title);
  if (!url || !headline) return undefined;
  const images = arr(a.images);
  const image = images.find((i: Raw) => (num(i.width) ?? 0) >= 400) ?? images[0];
  const teamKeys = leagueId
    ? arr(a.categories)
        .filter((c: Raw) => c.type === 'team' && (c.teamId ?? c.team?.id))
        .map((c: Raw) => `${leagueId}:${c.teamId ?? c.team.id}`)
    : [];
  return {
    id: String(a.id ?? a.nowId ?? url),
    headline,
    description: str(a.description),
    published: str(a.published) ?? str(a.lastModified) ?? new Date(0).toISOString(),
    byline: str(a.byline),
    imageUrl: https(str(image?.url)),
    url,
    source: 'ESPN',
    leagueIds: leagueId ? [leagueId] : [],
    teamKeys,
    premium: Boolean(a.premium),
  };
}

export function normalizeNews(json: Raw, leagueId?: string): NewsItem[] {
  const list = arr(json?.articles ?? json?.headlines);
  return list
    .filter((a: Raw) => a.type !== 'Media' || a.links?.web?.href)
    .map((a: Raw) => normalizeArticle(a, leagueId))
    .filter((n): n is NewsItem => !!n);
}

/* ---------------- Standings ---------------- */

interface ColumnDef {
  key: string;
  label: string;
  title?: string;
}

/** Display columns per sport, keyed by ESPN stat `name` (or `abbreviation` for soccer). */
const STANDINGS_COLUMNS: Record<string, ColumnDef[]> = {
  football: [
    { key: 'wins', label: 'W', title: 'Wins' },
    { key: 'losses', label: 'L', title: 'Losses' },
    { key: 'ties', label: 'T', title: 'Ties' },
    { key: 'winPercent', label: 'PCT', title: 'Winning percentage' },
    { key: 'pointsFor', label: 'PF', title: 'Points for' },
    { key: 'pointsAgainst', label: 'PA', title: 'Points against' },
    { key: 'differential', label: 'DIFF', title: 'Point differential' },
    { key: 'streak', label: 'STRK', title: 'Streak' },
  ],
  hockey: [
    { key: 'gamesPlayed', label: 'GP', title: 'Games played' },
    { key: 'wins', label: 'W', title: 'Wins' },
    { key: 'losses', label: 'L', title: 'Regulation losses' },
    { key: 'otLosses', label: 'OTL', title: 'Overtime/shootout losses' },
    { key: 'points', label: 'PTS', title: 'Points' },
    { key: 'pointDifferential', label: 'DIFF', title: 'Goal differential' },
    { key: 'streak', label: 'STRK', title: 'Streak' },
  ],
  basketball: [
    { key: 'wins', label: 'W', title: 'Wins' },
    { key: 'losses', label: 'L', title: 'Losses' },
    { key: 'winPercent', label: 'PCT', title: 'Winning percentage' },
    { key: 'gamesBehind', label: 'GB', title: 'Games behind' },
    { key: 'streak', label: 'STRK', title: 'Streak' },
  ],
  baseball: [
    { key: 'wins', label: 'W', title: 'Wins' },
    { key: 'losses', label: 'L', title: 'Losses' },
    { key: 'winPercent', label: 'PCT', title: 'Winning percentage' },
    { key: 'gamesBehind', label: 'GB', title: 'Games behind' },
    { key: 'streak', label: 'STRK', title: 'Streak' },
  ],
  soccer: [
    { key: 'gamesPlayed', label: 'GP', title: 'Games played' },
    { key: 'wins', label: 'W', title: 'Wins' },
    { key: 'ties', label: 'D', title: 'Draws' },
    { key: 'losses', label: 'L', title: 'Losses' },
    { key: 'pointDifferential', label: 'GD', title: 'Goal difference' },
    { key: 'points', label: 'PTS', title: 'Points' },
  ],
};

const COLLEGE_COLUMNS: ColumnDef[] = [
  { key: 'vs. Conf.', label: 'CONF', title: 'Conference record' },
  { key: 'overall', label: 'OVR', title: 'Overall record' },
  { key: 'streak', label: 'STRK', title: 'Streak' },
];

function normalizeStandingsRow(entry: Raw, league: LeagueDef): StandingsRow {
  const stats: Record<string, string> = {};
  for (const s of arr(entry.stats)) {
    const value = str(s.displayValue) ?? str(s.summary) ?? str(s.value);
    if (value === undefined) continue;
    // ESPN repeats stat names for home/away/conference splits with a compound type
    // (e.g. name "wins", type "homerecord_wins"). Only the un-split values are overall.
    if (typeof s.type === 'string' && s.type.includes('_')) continue;
    // Record summaries use display names as `name`: "overall", "Home", "vs. Conf.".
    const key = str(s.name) ?? str(s.type);
    if (key && !(key in stats)) stats[key] = value;
  }
  const note = entry.note ? { description: String(entry.note.description ?? ''), color: str(entry.note.color) } : undefined;
  const clincher = stats.clincher && stats.clincher !== '-' ? stats.clincher : undefined;
  return {
    team: normalizeTeam(entry.team, league),
    rank: num(stats.rank) ?? num(entry.note?.rank),
    seed: num(stats.playoffSeed),
    clincher,
    note,
    stats,
  };
}

function walkStandings(node: Raw, league: LeagueDef): StandingsGroup | undefined {
  const entries = arr(node?.standings?.entries);
  const children = arr(node?.children)
    .map((c: Raw) => walkStandings(c, league))
    .filter((g): g is StandingsGroup => !!g);
  if (!entries.length && !children.length) return undefined;
  const rows = entries.map((e: Raw) => normalizeStandingsRow(e, league));
  sortStandingsRows(rows, league);
  return {
    id: String(node.id ?? node.uid ?? node.name),
    name: String(node.name ?? ''),
    shortName: str(node.abbreviation) ?? str(node.shortName),
    rows,
    children: children.length ? children : undefined,
  };
}

function sortStandingsRows(rows: StandingsRow[], league: LeagueDef): void {
  const n = (r: StandingsRow, k: string) => Number.parseFloat(r.stats[k] ?? '') || 0;
  if (league.sport === 'soccer') {
    rows.sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99) || n(b, 'points') - n(a, 'points'));
  } else if (league.sport === 'hockey') {
    rows.sort((a, b) => n(b, 'points') - n(a, 'points') || n(a, 'gamesPlayed') - n(b, 'gamesPlayed'));
  } else if (league.college) {
    // ESPN orders college conference standings by its own (tiebreaker-aware) rank; keep provider order.
  } else {
    rows.sort((a, b) => n(b, 'winPercent') - n(a, 'winPercent') || n(b, 'wins') - n(a, 'wins'));
  }
}

export function normalizeStandings(json: Raw, league: LeagueDef): Standings {
  const root = walkStandings(json, league);
  const groups = root ? (root.children ?? [root]) : [];
  const columns = league.college ? COLLEGE_COLUMNS : STANDINGS_COLUMNS[league.sport] ?? STANDINGS_COLUMNS.basketball;
  const season = arr(json?.seasons)[0] ?? json?.season;
  return {
    leagueId: league.id,
    seasonLabel: str(season?.displayName) ?? str(season?.year),
    groups,
    columns,
    providerId: ESPN_ID,
  };
}

/* ---------------- Rankings ---------------- */

export function normalizeRankings(json: Raw, league: LeagueDef): RankingPoll[] {
  return arr(json?.rankings).map((p: Raw) => ({
    id: String(p.id ?? p.type ?? p.name),
    name: String(p.name ?? 'Poll'),
    shortName: str(p.shortName),
    ranks: arr(p.ranks).map((r: Raw) => ({
      rank: Number(r.current),
      previous: num(r.previous),
      points: num(r.points),
      firstPlaceVotes: num(r.firstPlaceVotes),
      record: str(r.recordSummary),
      team: normalizeTeam(
        {
          ...r.team,
          displayName: r.team?.displayName ?? [r.team?.location, r.team?.name].filter(Boolean).join(' '),
          shortDisplayName: r.team?.shortDisplayName ?? r.team?.location,
          logo: r.team?.logo ?? arr(r.team?.logos)[0]?.href,
        },
        league,
      ),
    })),
  }));
}

/* ---------------- Game detail (summary endpoint) ---------------- */

function periodLabel(league: LeagueDef, period: number): string {
  if (league.sport === 'soccer') return period <= 2 ? (period === 1 ? '1st Half' : '2nd Half') : period <= 4 ? 'Extra Time' : 'Penalties';
  if (period > league.regulationPeriods) {
    const ot = period - league.regulationPeriods;
    return league.sport === 'baseball' ? `${ordinal(period)} Inning` : ot === 1 ? 'Overtime' : `${ot}OT`;
  }
  return `${ordinal(period)} ${league.periodName}`;
}

export function ordinal(n: number): string {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] ?? s[v] ?? s[0]);
}

/**
 * Football summaries carry no `situation` block; the state after the last play
 * of the current drive gives the same down, distance and spot.
 */
export function driveSituation(json: Raw): Raw | undefined {
  const cur = json?.drives?.current;
  const plays = arr(cur?.plays);
  const last = plays[plays.length - 1];
  const end = last?.end;
  if (!end || !str(end.possessionText)) return undefined;
  const toGo = num(end.yardsToEndzone);
  return {
    downDistanceText: end.downDistanceText,
    shortDownDistanceText: end.shortDownDistanceText,
    possession: end.team?.id ?? cur.team?.id,
    possessionText: end.possessionText,
    down: end.down,
    distance: end.distance,
    isRedZone: toGo !== undefined ? toGo <= 20 : undefined,
    lastPlay: { text: last.text },
  };
}

function headerToGame(json: Raw, league: LeagueDef): Game | undefined {
  const header = json?.header;
  if (!header) return undefined;
  const comp = arr(header.competitions)[0] ?? {};
  // The summary header has the same competition shape as the scoreboard; reuse the event normalizer.
  const situation = json?.situation ?? comp.situation ?? (league.sport === 'football' ? driveSituation(json) : undefined);
  const game = normalizeEvent({ ...header, competitions: [{ ...comp, situation }], links: header.links }, league);
  if (!game) return undefined;
  const venue = json?.gameInfo?.venue;
  return { ...game, venue: game.venue ?? str(venue?.fullName) };
}

function teamStatLines(json: Raw): StatLine[] {
  const teams = arr(json?.boxscore?.teams);
  const home = teams.find((t: Raw) => t.homeAway === 'home') ?? teams[1];
  const away = teams.find((t: Raw) => t.homeAway === 'away') ?? teams[0];
  if (!home || !away) return [];
  const awayMap = new Map<string, Raw>(arr(away.statistics).map((s: Raw) => [s.name ?? s.label, s]));
  return arr(home.statistics)
    .map((s: Raw) => {
      const a = awayMap.get(s.name ?? s.label);
      return {
        label: String(s.label ?? s.displayName ?? s.name ?? ''),
        home: String(s.displayValue ?? ''),
        away: String(a?.displayValue ?? ''),
      };
    })
    .filter((l) => l.label && (l.home !== '' || l.away !== ''));
}

function leaderEntries(json: Raw): LeaderEntry[] {
  const out: LeaderEntry[] = [];
  for (const teamBlock of arr(json?.leaders)) {
    const teamId = String(teamBlock.team?.id ?? '');
    for (const cat of arr(teamBlock.leaders)) {
      const top = arr(cat.leaders)[0];
      if (!top?.athlete) continue;
      out.push({
        category: String(cat.displayName ?? cat.name ?? ''),
        athlete: String(top.athlete.shortName ?? top.athlete.displayName ?? ''),
        headshot: str(top.athlete.headshot?.href ?? top.athlete.headshot),
        value: String(top.displayValue ?? ''),
        teamId,
      });
    }
  }
  return out;
}

function scoringPlays(json: Raw, league: LeagueDef, game: Game): ScoringPlay[] {
  let plays = arr(json?.scoringPlays);
  // Hockey/basketball/baseball flag scoring plays inside `plays`; soccer uses `keyEvents`.
  if (!plays.length) plays = arr(json?.plays).filter((p: Raw) => p.scoringPlay);
  if (!plays.length) plays = arr(json?.keyEvents).filter((p: Raw) => p.scoringPlay);
  const hasRunningScore = plays.some((p: Raw) => p.homeScore !== undefined || p.awayScore !== undefined);
  let home = 0;
  let away = 0;
  return plays.map((p: Raw) => {
    const period = Number(p.period?.number ?? p.period ?? 0);
    const teamId = str(p.team?.id);
    if (!hasRunningScore) {
      // Soccer key events carry no running score: count goals (own goals are credited to the scoring side by ESPN).
      if (teamId === game.home.team.id) home += 1;
      else if (teamId === game.away.team.id) away += 1;
    }
    return {
      period,
      periodLabel: periodLabel(league, period),
      clock: str(p.clock?.displayValue),
      teamId,
      text: String(p.text ?? p.type?.text ?? ''),
      homeScore: hasRunningScore ? Number(p.homeScore ?? 0) : home,
      awayScore: hasRunningScore ? Number(p.awayScore ?? 0) : away,
      type: str(p.type?.text),
    };
  });
}

function playerTables(json: Raw): PlayerStatTable[] {
  const out: PlayerStatTable[] = [];
  for (const teamBlock of arr(json?.boxscore?.players)) {
    const teamId = String(teamBlock.team?.id ?? '');
    for (const group of arr(teamBlock.statistics)) {
      const columns = arr<string>(group.labels).map(String);
      const rows = arr(group.athletes)
        .filter((a: Raw) => arr(a.stats).length)
        .map((a: Raw) => ({
          athlete: String(a.athlete?.shortName ?? a.athlete?.displayName ?? ''),
          athleteId: str(a.athlete?.id),
          values: arr(a.stats).map(String),
        }));
      if (!rows.length || !columns.length) continue;
      const title = String(group.text ?? group.name ?? group.type ?? '').replace(/^\w/, (c) => c.toUpperCase());
      out.push({ teamId, title, columns, rows });
    }
  }
  return out;
}

function playItems(json: Raw): PlayItem[] {
  // Football groups plays into drives; other sports have a flat play list.
  const drivePlays = [...arr(json?.drives?.previous), ...(json?.drives?.current ? [json.drives.current] : [])].flatMap((d: Raw) =>
    arr(d.plays).map((p: Raw) => ({ ...p, team: p.team ?? d.team })),
  );
  const raw = drivePlays.length ? drivePlays : arr(json?.plays).length ? arr(json?.plays) : arr(json?.keyEvents);
  const seen = new Set<string>();
  const items: PlayItem[] = [];
  for (const p of raw) {
    const id = String(p.id ?? `${items.length}`);
    if (seen.has(id)) continue;
    seen.add(id);
    const text = str(p.text)?.trim();
    if (!text) continue;
    items.push({
      id,
      period: Number(p.period?.number ?? 0),
      clock: str(p.clock?.displayValue),
      text,
      teamId: str(p.team?.id),
      scoring: Boolean(p.scoringPlay),
      homeScore: num(p.homeScore),
      awayScore: num(p.awayScore),
    });
  }
  return items;
}

export function normalizeGameDetail(json: Raw, league: LeagueDef): GameDetail | undefined {
  const game = headerToGame(json, league);
  if (!game) return undefined;
  const article = json?.article;
  const gameInfo = json?.gameInfo ?? {};
  const broadcasts = new Set<string>(game.broadcasts);
  for (const b of arr(json?.broadcasts)) {
    const n = str(b.media?.shortName) ?? str(b.station);
    if (n) broadcasts.add(n);
  }
  const winProbability = arr(json?.winprobability)
    .map((w: Raw) => num(w.homeWinPercentage))
    .filter((n): n is number => n !== undefined);
  return {
    game: { ...game, broadcasts: [...broadcasts] },
    teamStats: teamStatLines(json),
    leaders: leaderEntries(json),
    scoringPlays: scoringPlays(json, league, game),
    players: playerTables(json),
    plays: playItems(json),
    winProbability,
    recap:
      article && str(article.headline)
        ? { headline: String(article.headline), description: str(article.description), url: str(article.links?.web?.href) }
        : undefined,
    broadcasts: [...broadcasts],
    venue: gameInfo.venue
      ? {
          name: String(gameInfo.venue.fullName ?? ''),
          city: [gameInfo.venue.address?.city, gameInfo.venue.address?.state ?? gameInfo.venue.address?.country].filter(Boolean).join(', ') || undefined,
          attendance: num(gameInfo.attendance) || undefined,
        }
      : undefined,
    officials: arr(gameInfo.officials)
      .map((o: Raw) => str(o.displayName ?? o.fullName))
      .filter((n): n is string => !!n),
    providerId: ESPN_ID,
  };
}

export { periodLabel };
