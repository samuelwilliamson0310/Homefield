import { MatchAlerts } from '../GameAlerts';
import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import { getLeague, type LeagueDef } from '../../config/leagues';
import type { Competitor, Game, GameDetail, PlayItem, ScoringPlay, StatLine } from '../../domain/types';
import { findCachedGame, useGameDetail, useLiveGame, useScoreboard, type UseQueryResult } from '../../data/hooks';
import { providerChain } from '../../providers/registry';
import { periodLabel } from '../../providers/espn/normalize';
import { accentFor, fillFor } from '../../lib/color';
import { sizedImage, isCorsImage } from '../../lib/images';
import { teamHref } from '../../lib/router';
import { dateKeyInZone, formatDateTime, formatTime, formatWeekdayDate, PROVIDER_DAY_ZONE } from '../../lib/time';
import { favoriteKeys, settings } from '../../state/settings';
import { ballSpot } from '../gameUtils';
import { Segmented } from '../components/Chrome';
import { FreshnessBadge } from '../components/Freshness';
import { Bases, splitLiveDetail } from '../components/GameCard';
import { Empty, ErrorState, Section } from '../components/States';
import { TeamLogo } from '../components/TeamLogo';
import { IconExternal, IconStar } from '../icons';
import { resolvedTheme } from '../theme';

/* ---------------- Header ---------------- */

function Timeouts({ left }: { left?: number }) {
  if (left === undefined) return null;
  return (
    <span class="gh__to" aria-label={`${left} timeouts left`}>
      {[0, 1, 2].map((i) => (
        <i key={i} class={i < left ? 'on' : ''} />
      ))}
    </span>
  );
}

function HeaderTeam({ c, game, league, side }: { c: Competitor; game: Game; league: LeagueDef; side: 'home' | 'away' }) {
  const fav = favoriteKeys.value.has(c.team.key);
  const football = game.sport === 'football' && game.status.state === 'in';
  return (
    <a class={`gh__team gh__team--${side}`} href={teamHref(league.id, c.team.id)}>
      <TeamLogo team={c.team} size={56} decorative={false} />
      <span class="gh__name">
        {c.rank ? <span class="gh__rank">{c.rank}</span> : null}
        {c.team.shortName}
        {fav ? <IconStar filled class="gh__star" aria-label="Favorite" /> : null}
      </span>
      <span class="gh__rec num">{c.record ?? (side === 'home' ? 'Home' : 'Away')}</span>
      {football ? <Timeouts left={side === 'home' ? game.situation?.homeTimeouts : game.situation?.awayTimeouts} /> : null}
    </a>
  );
}

function HeaderScore({ c, other, game }: { c: Competitor; other: Competitor; game: Game }) {
  const final = game.status.state === 'post' && game.status.completed;
  const lost = final && (c.winner === false || (c.winner === undefined && (c.score ?? 0) < (other.score ?? 0)));
  return (
    <span class={`gh__score num ${lost ? 'is-loser' : ''}`}>
      {c.score ?? 0}
      {c.shootout !== undefined ? <small>({c.shootout})</small> : null}
    </span>
  );
}

/** Field graphic for a live football game: line of scrimmage, line to gain and drive direction. */
function DriveTracker({ game }: { game: Game }) {
  const spot = ballSpot(game);
  const s = game.situation!;
  if (!spot) return s.downDistanceText ? <div class="gh__situation">{s.downDistanceText}</div> : null;
  const X = (v: number) => 10 + v; // 10-unit end zones on a 120-unit field
  const poss = spot.dir === 1 ? game.away.team : spot.dir === -1 ? game.home.team : undefined;
  return (
    <div class="drive">
      <div class="drive__field">
        <svg viewBox="0 0 120 20" preserveAspectRatio="none" role="img" aria-label={`${s.downDistanceText ?? ''}${poss ? `, ${poss.shortName} ball` : ''}`}>
          <rect x="0" y="0" width="10" height="20" fill="var(--away)" />
          <rect x="110" y="0" width="10" height="20" fill="var(--home)" />
          <rect x="10" y="0" width="100" height="20" class="drive__turf" />
          {Array.from({ length: 9 }, (_, i) => (
            <line key={i} x1={20 + i * 10} x2={20 + i * 10} y1="0" y2="20" class="drive__yard" />
          ))}
          {spot.firstDown !== undefined ? <rect x={X(spot.firstDown) - 0.35} y="0" width="0.7" height="20" class="drive__gain" /> : null}
          {spot.dir ? (
            <rect x={Math.min(X(spot.x), X(spot.firstDown ?? spot.x))} y="8" width={Math.abs(X(spot.firstDown ?? spot.x) - X(spot.x))} height="4" class="drive__togo" />
          ) : null}
          <rect x={X(spot.x) - 0.45} y="0" width="0.9" height="20" class="drive__los" />
        </svg>
        {poss ? (
          <span class="drive__ball" style={{ left: `${(X(spot.x) / 120) * 100}%` }}>
            <TeamLogo team={poss} size={22} />
            <i class={`drive__arrow ${spot.dir === 1 ? 'is-right' : 'is-left'}`} />
          </span>
        ) : null}
      </div>
      <div class="drive__text">
        <b>{s.downDistanceText}</b>
        {s.isRedZone ? <span class="drive__rz">Red zone</span> : null}
      </div>
    </div>
  );
}

function Header({ game, league, freshness }: { game: Game; league: LeagueDef; freshness?: ComponentChildren }) {
  const g = game;
  const { timeZone, hour12 } = settings.value;
  const st = g.status;
  const style = {
    ['--away' as string]: fillFor(g.away.team.color, g.away.team.altColor),
    ['--home' as string]: fillFor(g.home.team.color, g.home.team.altColor),
  };
  let mid: ComponentChildren;
  if (st.state === 'pre') {
    mid = (
      <>
        <span class="gh__date">{formatWeekdayDate(g.date, timeZone)}</span>
        <span class="gh__time num">{g.timeTBD ? 'TBD' : formatTime(g.date, timeZone, hour12)}</span>
        {g.broadcasts.length ? <span class="gh__tv">{g.broadcasts.slice(0, 2).join(' · ')}</span> : null}
        {st.code === 'postponed' || st.code === 'canceled' ? <span class="status-tag">{st.shortDetail}</span> : null}
      </>
    );
  } else if (st.state === 'in') {
    const [period, clock] = splitLiveDetail(st.code === 'halftime' ? 'Halftime' : st.shortDetail || st.detail);
    mid = (
      <>
        <span class="gh__live">{period}</span>
        {clock ? <span class="gh__clock num">{clock}</span> : null}
      </>
    );
  } else {
    mid = (
      <>
        <span class="gh__final">{st.shortDetail || 'Final'}</span>
        <span class="gh__date">{formatWeekdayDate(g.date, timeZone)}</span>
      </>
    );
  }
  return (
    <div class="gh" style={style}>
      <div class="gh__top">
        <span class="gh__league">{g.note ? `${league.name} · ${g.note}` : league.fullName}</span>
        {freshness}
      </div>
      <div class={`gh__main ${st.state === 'pre' ? 'is-pre' : ''}`}>
        <HeaderTeam c={g.away} game={g} league={league} side="away" />
        {st.state !== 'pre' ? <HeaderScore c={g.away} other={g.home} game={g} /> : <span />}
        <div class="gh__mid" aria-live={st.state === 'in' ? 'polite' : undefined}>
          {mid}
        </div>
        {st.state !== 'pre' ? <HeaderScore c={g.home} other={g.away} game={g} /> : <span />}
        <HeaderTeam c={g.home} game={g} league={league} side="home" />
      </div>
      {st.state === 'in' && g.sport === 'football' && g.situation ? <DriveTracker game={g} /> : null}
      {st.state === 'in' && g.sport === 'baseball' && g.situation ? (
        <div class="gh__situation">
          <Bases game={g} />
        </div>
      ) : null}
      {st.state === 'in' && g.situation?.lastPlay ? <div class="gh__last">{g.situation.lastPlay}</div> : null}
    </div>
  );
}

/* ---------------- Sections ---------------- */

function Linescore({ game, league }: { game: Game; league: LeagueDef }) {
  const a = game.away.linescores ?? [];
  const h = game.home.linescores ?? [];
  const n = Math.max(a.length, h.length);
  if (!n) return null;
  const label = (i: number) => (league.sport === 'soccer' ? (i < 2 ? `${i + 1}H` : i < 4 ? `ET${i - 1}` : 'PK') : i < league.regulationPeriods || league.sport === 'baseball' ? String(i + 1) : i === league.regulationPeriods ? 'OT' : `${i - league.regulationPeriods + 1}OT`);
  return (
    <div class="tablewrap linescore">
      <table class="table">
        <thead>
          <tr>
            <th scope="col">
              <span class="sr-only">Team</span>
            </th>
            {Array.from({ length: n }, (_, i) => (
              <th key={i} scope="col">
                {label(i)}
              </th>
            ))}
            <th scope="col">{league.sport === 'baseball' ? 'R' : 'T'}</th>
          </tr>
        </thead>
        <tbody>
          {[game.away, game.home].map((c) => (
            <tr key={c.team.key}>
              <td class="teamcell">
                <span class="teamcell__in">
                  <TeamLogo team={c.team} size={20} />
                  {c.team.abbreviation}
                </span>
              </td>
              {Array.from({ length: n }, (_, i) => (
                <td key={i}>{(c.linescores ?? [])[i] ?? '–'}</td>
              ))}
              <td class="strong">{c.score ?? '–'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function parseNum(v: string): number | undefined {
  const m = v.replace(/,/g, '').match(/^-?\d+(\.\d+)?/);
  return m ? Number(m[0]) : undefined;
}

function TeamStats({ lines, game, dark }: { lines: StatLine[]; game: Game; dark: boolean }) {
  if (!lines.length) return <Empty title="Team statistics not available yet" />;
  const ac = accentFor(game.away.team.color, game.away.team.altColor, dark);
  const hc = accentFor(game.home.team.color, game.home.team.altColor, dark);
  return (
    <div class="card statbars">
      <div class="statbar__labels statbar__labels--head">
        <span>{game.away.team.abbreviation}</span>
        <span />
        <span>{game.home.team.abbreviation}</span>
      </div>
      {lines.map((l) => {
        const a = parseNum(l.away);
        const h = parseNum(l.home);
        const total = a !== undefined && h !== undefined && a >= 0 && h >= 0 ? a + h : 0;
        return (
          <div key={l.label}>
            <div class="statbar__labels">
              <span>{l.away}</span>
              <span>{l.label}</span>
              <span>{l.home}</span>
            </div>
            {total > 0 ? (
              <div class="statbar__track" style={{ ['--a' as string]: `${(a! / total) * 100}fr`, ['--h' as string]: `${(h! / total) * 100}fr` }}>
                <i style={{ background: ac, opacity: a! >= h! ? 1 : 0.4 }} />
                <i style={{ background: hc, opacity: h! >= a! ? 1 : 0.4 }} />
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

function ScoringSummary({ plays, game }: { plays: ScoringPlay[]; game: Game }) {
  if (!plays.length) return <Empty title={game.status.state === 'pre' ? 'Game hasn’t started' : 'No scoring yet'} />;
  const periods = [...new Set(plays.map((p) => p.period))];
  const teamOf = (id?: string) => (id === game.home.team.id ? game.home.team : id === game.away.team.id ? game.away.team : undefined);
  return (
    <div class="card plays">
      {periods.map((per) => (
        <div key={per}>
          <div class="period-head">{plays.find((p) => p.period === per)?.periodLabel}</div>
          {plays
            .filter((p) => p.period === per)
            .map((p, i) => {
              const t = teamOf(p.teamId);
              return (
                <div key={i} class="play">
                  {t ? <TeamLogo team={t} size={26} /> : <span />}
                  <div>
                    <div class="play__type">{p.type ?? ''}</div>
                    <div class="play__text">{p.text}</div>
                    {p.clock ? <div class="play__clock">{p.clock}</div> : null}
                  </div>
                  <div class="play__score">
                    {p.awayScore}–{p.homeScore}
                  </div>
                </div>
              );
            })}
        </div>
      ))}
    </div>
  );
}

function PlayByPlay({ plays, game, league }: { plays: PlayItem[]; game: Game; league: LeagueDef }) {
  const [all, setAll] = useState(false);
  if (!plays.length) return <Empty title="Play-by-play not available" />;
  const ordered = [...plays].reverse();
  const shown = all ? ordered : ordered.slice(0, 60);
  let lastPeriod = -1;
  return (
    <div class="card plays">
      {shown.map((p) => {
        const head = p.period !== lastPeriod;
        lastPeriod = p.period;
        const team = p.teamId === game.home.team.id ? game.home.team : p.teamId === game.away.team.id ? game.away.team : undefined;
        return (
          <div key={p.id}>
            {head && p.period ? <div class="period-head">{periodLabel(league, p.period)}</div> : null}
            <div class={`play ${p.scoring ? 'is-scoring' : ''}`}>
              {team ? <TeamLogo team={team} size={22} /> : <span />}
              <div>
                <div class="play__text">{p.text}</div>
                {p.clock ? <div class="play__clock">{p.clock}</div> : null}
              </div>
              {p.scoring && p.homeScore !== undefined ? (
                <div class="play__score">
                  {p.awayScore}–{p.homeScore}
                </div>
              ) : (
                <span />
              )}
            </div>
          </div>
        );
      })}
      {!all && ordered.length > shown.length ? (
        <button class="btn btn--plain" onClick={() => setAll(true)}>
          Show all {ordered.length} plays
        </button>
      ) : null}
    </div>
  );
}

function WinProbability({ series, game, dark }: { series: number[]; game: Game; dark: boolean }) {
  if (series.length < 2) return null;
  const w = 300;
  const h = 90;
  const pts = series.map((p, i) => `${((i / (series.length - 1)) * w).toFixed(1)},${(h - p * h).toFixed(1)}`).join(' ');
  const last = series[series.length - 1];
  const hc = accentFor(game.home.team.color, game.home.team.altColor, dark);
  return (
    <div class="card winprob">
      <div class="winprob__head">
        <span>
          <b>{game.home.team.abbreviation}</b> {(last * 100).toFixed(1)}%
        </span>
        <span class="faint">Win probability (ESPN)</span>
        <span>
          <b>{game.away.team.abbreviation}</b> {((1 - last) * 100).toFixed(1)}%
        </span>
      </div>
      <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" role="img" aria-label={`${game.home.team.displayName} win probability ${(last * 100).toFixed(0)} percent`}>
        <line x1="0" y1={h / 2} x2={w} y2={h / 2} stroke="var(--line-strong)" stroke-dasharray="3 4" />
        <polyline points={pts} fill="none" stroke={hc} stroke-width="2.2" vector-effect="non-scaling-stroke" />
      </svg>
    </div>
  );
}

function BoxScore({ detail, dark }: { detail: GameDetail; dark: boolean }) {
  const g = detail.game;
  const [side, setSide] = useState<'away' | 'home'>('away');
  const team = g[side].team;
  const tables = detail.players.filter((t) => t.teamId === team.id);
  return (
    <>
      <Section title="Team stats">
        <TeamStats lines={detail.teamStats} game={g} dark={dark} />
      </Section>
      <Section
        title="Player stats"
        action={
          detail.players.length ? (
            <Segmented
              compact
              label="Team"
              value={side}
              onChange={setSide}
              options={[
                { value: 'away', label: g.away.team.abbreviation },
                { value: 'home', label: g.home.team.abbreviation },
              ]}
            />
          ) : undefined
        }
      >
        {detail.players.length ? (
          tables.map((t) => (
            <div key={t.title} class="tablewrap boxtable">
              <table class="table">
                <caption>{t.title}</caption>
                <thead>
                  <tr>
                    <th scope="col">Player</th>
                    {t.columns.map((c, i) => (
                      <th key={i} scope="col">
                        {c}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {t.rows.map((r, i) => (
                    <tr key={i}>
                      <td class="strong">{r.athlete}</td>
                      {r.values.map((v, j) => (
                        <td key={j}>{v}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))
        ) : (
          <Empty title="Individual statistics aren’t published for this game" />
        )}
      </Section>
    </>
  );
}

/* ---------------- Page ---------------- */

type Tab = 'summary' | 'box' | 'plays' | 'info';

function Freshness({ result }: { result: UseQueryResult<unknown> }) {
  return result.data !== undefined ? <FreshnessBadge freshness={result.freshness} meta={result.meta} hasData /> : null;
}

/**
 * Game summaries don't include timeouts (football) and sometimes no situation at
 * all; fill the gaps from the scoreboard copy of the same live game.
 */
function withScoreboardSituation(detail: Game | undefined, board: Game | undefined): Game | undefined {
  if (!detail || detail.status.state !== 'in' || !board?.situation || board.status.state !== 'in') return detail;
  const own = Object.fromEntries(Object.entries(detail.situation ?? {}).filter(([, v]) => v !== undefined));
  return { ...detail, situation: { ...board.situation, ...own } };
}

export function GamePage({ leagueId, gameId }: { leagueId: string; gameId: string }) {
  const league = getLeague(leagueId);
  const [tab, setTab] = useState<Tab>('summary');
  const detail = useGameDetail(league?.id, gameId);
  const cached = league ? findCachedGame(league.id, gameId) : undefined;
  // Leagues without a game-detail provider (AHL) show the scoreboard copy of the game.
  const noDetail = !!league && !providerChain(league, 'gameDetail').length;
  const fallbackDate = cached ? dateKeyInZone(new Date(cached.date), PROVIDER_DAY_ZONE) : undefined;
  const board = useScoreboard(noDetail && fallbackDate ? league!.id : undefined, { date: fallbackDate });
  const dark = resolvedTheme.value === 'dark';
  const d = detail.data;
  const base = withScoreboardSituation(d?.game, cached) ?? board.data?.games.find((x) => x.id === gameId) ?? cached;
  const live = useLiveGame(base ?? PLACEHOLDER, detail.meta.fetchedAt ?? board.meta.fetchedAt);

  if (!league) return <Empty title="Unknown league" />;
  if (!base) {
    if (detail.meta.error) return <ErrorState error={detail.meta.error} onRetry={detail.refetch} what="this game" />;
    if (noDetail) return <Empty title="Game details aren’t available">The {league.name} provider only supplies scoreboards. Open the game from Scores to see its result.</Empty>;
    return <div class="skel" style={{ height: 240, borderRadius: 20 }} />;
  }
  const game = live.game;

  const tabs: Array<{ value: Tab; label: string }> = [{ value: 'summary', label: 'Summary' }];
  if (d) tabs.push({ value: 'box', label: 'Box Score' }, { value: 'plays', label: game.sport === 'soccer' ? 'Timeline' : 'Plays' });
  tabs.push({ value: 'info', label: 'Info' });

  return (
    <div class="game-page">
      <Header game={game} league={league} freshness={d ? <Freshness result={detail} /> : <Freshness result={board} />} />
      <MatchAlerts key={game.leagueId+game.id} game={game} />
      <Linescore game={game} league={league} />
      {noDetail ? <p class="note">Box score, play-by-play and statistics aren’t available from the free {league.name} provider.</p> : null}
      <div class="game-tabs">
        <Segmented label="Game sections" value={tab} onChange={setTab} options={tabs} />
      </div>
      {!d && detail.meta.loading ? <div class="skel" style={{ height: 200 }} /> : null}
      {!d && detail.meta.error ? <ErrorState error={detail.meta.error} onRetry={detail.refetch} what="game details" /> : null}

      {tab === 'summary' && d ? (
        <div class="two-col">
          <div>
            {d.recap && game.status.completed ? (
              <Section title="Recap">
                <a class="card recap" href={d.recap.url} target="_blank" rel="noopener noreferrer">
                  <b>{d.recap.headline}</b>
                  {d.recap.description ? <p>{d.recap.description.replace(/^\s*[—–-]+\s*/, '')}</p> : null}
                  {d.recap.url ? (
                    <span class="section__link">
                      Read on ESPN <IconExternal width={14} height={14} />
                    </span>
                  ) : null}
                </a>
              </Section>
            ) : null}
            {game.status.state !== 'pre' ? (
              <Section title="Scoring">
                <ScoringSummary plays={d.scoringPlays} game={game} />
              </Section>
            ) : null}
          </div>
          <div>
            {d.winProbability.length > 1 ? (
              <Section title="Win probability">
                <WinProbability series={d.winProbability} game={game} dark={dark} />
              </Section>
            ) : null}
            {d.leaders.length ? (
              <Section title={game.status.state === 'pre' ? 'Season leaders' : 'Game leaders'}>
                <div class="leaders">
                  {d.leaders.map((l, i) => {
                    const t = l.teamId === game.home.team.id ? game.home.team : game.away.team;
                    const img = sizedImage(l.headshot, 88);
                    return (
                      <div key={i} class="card leader">
                        {img ? <img src={img} alt="" loading="lazy" crossOrigin={isCorsImage(img) ? 'anonymous' : undefined} /> : <TeamLogo team={t} size={44} />}
                        <div style={{ minWidth: 0 }}>
                          <div class="leader__cat">
                            {t.abbreviation} · {l.category}
                          </div>
                          <div class="leader__name">{l.athlete}</div>
                          <div class="leader__val">{l.value}</div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </Section>
            ) : null}
          </div>
        </div>
      ) : null}
      {tab === 'summary' && !d && noDetail ? <Empty title="Summary unavailable for this league" /> : null}
      {tab === 'box' && d ? <BoxScore detail={d} dark={dark} /> : null}
      {tab === 'plays' && d ? <PlayByPlay plays={d.plays} game={game} league={league} /> : null}
      {tab === 'info' ? (
        <div class="list list--kv">
          <div class="kvrow">
            <span>Start</span>
            <span>{game.timeTBD ? 'TBD' : formatDateTime(game.date, settings.value.timeZone, settings.value.hour12)}</span>
          </div>
          <div class="kvrow">
            <span>Broadcast</span>
            <span>{(d?.broadcasts ?? game.broadcasts).join(', ') || 'Not listed'}</span>
          </div>
          {d?.venue || game.venue ? (
            <div class="kvrow">
              <span>Venue</span>
              <span>{[d?.venue?.name ?? game.venue, d?.venue?.city].filter(Boolean).join(' · ')}</span>
            </div>
          ) : null}
          {d?.venue?.attendance ? (
            <div class="kvrow">
              <span>Attendance</span>
              <span>{d.venue.attendance.toLocaleString()}</span>
            </div>
          ) : null}
          {d?.officials?.length ? (
            <div class="kvrow">
              <span>Officials</span>
              <span>{d.officials.join(', ')}</span>
            </div>
          ) : null}
          <div class="kvrow">
            <span>Data</span>
            <span>{game.providerId === 'espn' ? 'ESPN' : game.providerId === 'thesportsdb' ? 'TheSportsDB (delayed)' : game.providerId}</span>
          </div>
          {game.webUrl ? (
            <a class="kvrow kvrow--link" href={game.webUrl} target="_blank" rel="noopener noreferrer">
              <span>Open on ESPN</span>
              <IconExternal width={16} height={16} />
            </a>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** Stand-in so the live-update hook can be called unconditionally before the game loads (never displayed). */
const PLACEHOLDER: Game = {
  id: '',
  leagueId: '',
  sport: 'football',
  date: new Date(0).toISOString(),
  timeTBD: false,
  name: '',
  status: { state: 'post', code: 'final', completed: true, detail: '', shortDetail: '', period: 0 },
  home: { team: { id: '', leagueId: '', key: '', displayName: '', shortName: '', abbreviation: '' }, homeAway: 'home' },
  away: { team: { id: '', leagueId: '', key: '', displayName: '', shortName: '', abbreviation: '' }, homeAway: 'away' },
  broadcasts: [],
  providerId: 'none',
};
