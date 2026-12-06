import { useState } from 'preact/hooks';
import { getLeague, type LeagueDef } from '../../config/leagues';
import type { Game, GameDetail, PlayItem, ScoringPlay, StatLine } from '../../domain/types';
import { findCachedGame, useGameDetail, useLiveGame, useScoreboard } from '../../data/hooks';
import { providerChain } from '../../providers/registry';
import { periodLabel } from '../../providers/espn/normalize';
import { accentFor } from '../../lib/color';
import { sizedImage, isCorsImage } from '../../lib/images';
import { teamHref } from '../../lib/router';
import { dateKeyInZone, formatDateTime, PROVIDER_DAY_ZONE } from '../../lib/time';
import { favoriteKeys, settings } from '../../state/settings';
import { FreshnessBadge } from '../components/Freshness';
import { StatusBlock } from '../components/GameCard';
import { Empty, ErrorState, Section } from '../components/States';
import { TeamLogo } from '../components/TeamLogo';
import { IconExternal, IconStar } from '../icons';
import { resolvedTheme } from '../theme';

function Linescore({ game, league }: { game: Game; league: LeagueDef }) {
  const a = game.away.linescores ?? [];
  const h = game.home.linescores ?? [];
  const n = Math.max(a.length, h.length);
  if (!n) return null;
  const label = (i: number) => (league.sport === 'soccer' ? (i < 2 ? `${i + 1}H` : i < 4 ? `ET${i - 1}` : 'PK') : i < league.regulationPeriods || league.sport === 'baseball' ? String(i + 1) : i === league.regulationPeriods ? 'OT' : `${i - league.regulationPeriods + 1}OT`);
  return (
    <div class="tablewrap" style={{ marginTop: 12 }}>
      <table class="table">
        <thead>
          <tr>
            <th scope="col">Team</th>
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
              <td class="teamcell" style={{ minWidth: 0 }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600 }}>
                  <TeamLogo team={c.team} size={20} />
                  {c.team.abbreviation}
                </span>
              </td>
              {Array.from({ length: n }, (_, i) => (
                <td key={i}>{(c.linescores ?? [])[i] ?? '–'}</td>
              ))}
              <td style={{ fontWeight: 800 }}>{c.score ?? '–'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Header({ game, league, fetchedAt }: { game: Game; league: LeagueDef; fetchedAt?: number }) {
  const { game: g } = useLiveGame(game, fetchedAt);
  const dark = resolvedTheme.value === 'dark';
  const favs = favoriteKeys.value;
  const { timeZone, hour12 } = settings.value;
  const post = g.status.completed;
  const team = (side: 'home' | 'away') => {
    const c = g[side];
    return (
      <a class="gc-team" href={teamHref(league.id, c.team.id)}>
        <TeamLogo team={c.team} size={60} decorative={false} />
        <span class="gc-team__name">
          {c.rank ? <span class="faint" style={{ fontSize: 12, marginRight: 4 }}>{c.rank}</span> : null}
          {c.team.shortName}
          {favs.has(c.team.key) ? <IconStar filled class="game__star" style={{ display: 'inline', marginLeft: 4, verticalAlign: -1 }} /> : null}
        </span>
        <span class="gc-team__rec num">{c.record ?? (side === 'home' ? 'Home' : 'Away')}</span>
      </a>
    );
  };
  return (
    <div class="gc-head" style={{ ['--home' as string]: accentFor(g.home.team.color, g.home.team.altColor, dark), ['--away' as string]: accentFor(g.away.team.color, g.away.team.altColor, dark) }}>
      <div class="gc-score">
        {team('away')}
        <div class="gc-mid">
          {g.status.state === 'pre' ? (
            <div class="gc-status" style={{ display: 'grid', gap: 4, justifyItems: 'center' }}>
              <StatusBlock game={g} showDate />
            </div>
          ) : (
            <>
              <div class="gc-nums" aria-label={`${g.away.team.displayName} ${g.away.score}, ${g.home.team.displayName} ${g.home.score}`}>
                <span class={post && g.away.winner === false ? 'is-loser' : ''}>{g.away.score ?? 0}</span>
                <span class="sep">–</span>
                <span class={post && g.home.winner === false ? 'is-loser' : ''}>{g.home.score ?? 0}</span>
              </div>
              <div class="gc-status" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                {g.status.state === 'in' ? <span class="live-pill">LIVE</span> : null}
                <span class="num">{g.status.code === 'halftime' ? 'Halftime' : g.status.detail}</span>
              </div>
            </>
          )}
        </div>
        {team('home')}
      </div>
      <div class="gc-sub">
        {g.note ? <span style={{ fontWeight: 700, color: 'var(--text)' }}>{g.note}</span> : null}
        {g.status.state !== 'pre' ? <span>{g.timeTBD ? 'Time TBD' : formatDateTime(g.date, timeZone, hour12)}</span> : null}
        {g.status.state !== 'pre' && g.broadcasts.length ? <span>📺 {g.broadcasts.join(', ')}</span> : null}
        {g.venue ? <span>{g.venue}</span> : null}
      </div>
      {g.status.state === 'in' && g.situation ? (
        <div class="situation">
          {g.situation.downDistanceText ? <b>{g.situation.downDistanceText}</b> : null}
          {g.situation.downDistanceText && g.situation.lastPlay ? ' · ' : ''}
          {g.situation.lastPlay ? <span class="muted">{g.situation.lastPlay}</span> : null}
          {g.situation.balls !== undefined ? (
            <span class="muted">
              {' '}
              · {g.situation.balls}-{g.situation.strikes} count, {g.situation.outs} out
            </span>
          ) : null}
        </div>
      ) : null}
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
      <div class="statbar__labels" style={{ fontSize: 12 }}>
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
                <i style={{ background: ac, opacity: a! >= h! ? 1 : 0.45 }} />
                <i style={{ background: hc, opacity: h! >= a! ? 1 : 0.45 }} />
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
                    <div style={{ fontWeight: 600 }}>{p.type ?? ''}</div>
                    <div class="muted" style={{ fontSize: 13 }}>
                      {p.text}
                    </div>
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
                <div>{p.text}</div>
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
        <button class="btn" style={{ margin: 12 }} onClick={() => setAll(true)}>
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
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, marginBottom: 6 }}>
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
      {detail.players.length ? (
        <Section
          title="Player stats"
          action={
            <div class="segmented" role="group" aria-label="Team">
              <button aria-pressed={side === 'away'} onClick={() => setSide('away')}>
                {g.away.team.abbreviation}
              </button>
              <button aria-pressed={side === 'home'} onClick={() => setSide('home')}>
                {g.home.team.abbreviation}
              </button>
            </div>
          }
        >
          {tables.map((t) => (
            <div key={t.title} class="tablewrap" style={{ marginBottom: 10 }}>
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
                      <td style={{ fontWeight: 600 }}>{r.athlete}</td>
                      {r.values.map((v, j) => (
                        <td key={j}>{v}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </Section>
      ) : (
        <Section title="Player stats">
          <Empty title="Individual statistics aren’t published for this game" />
        </Section>
      )}
    </>
  );
}

type Tab = 'summary' | 'box' | 'plays' | 'info';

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

  if (!league) return <Empty title="Unknown league" />;
  const d = detail.data;
  const game = d?.game ?? board.data?.games.find((x) => x.id === gameId) ?? cached;

  if (!game) {
    if (detail.meta.error) return <ErrorState error={detail.meta.error} onRetry={detail.refetch} what="this game" />;
    if (noDetail) return <Empty title="Game details aren’t available">The {league.name} provider only supplies scoreboards. Open the game from Scores to see its result.</Empty>;
    return <div class="skel" style={{ height: 220 }} />;
  }

  const tabs: Array<[Tab, string]> = [['summary', 'Summary']];
  if (d) tabs.push(['box', 'Box score'], ['plays', game.sport === 'soccer' ? 'Timeline' : 'Plays']);
  tabs.push(['info', 'Info']);

  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, gap: 8 }}>
        <span class="league-label" style={{ margin: 0, ['--league' as string]: league.accent }}>
          {league.fullName}
        </span>
        {d ? <FreshnessBadge freshness={detail.freshness} meta={detail.meta} hasData /> : board.data ? <FreshnessBadge freshness={board.freshness} meta={board.meta} hasData /> : null}
      </div>
      <Header game={game} league={league} fetchedAt={detail.meta.fetchedAt ?? board.meta.fetchedAt} />
      <Linescore game={game} league={league} />
      {noDetail ? (
        <p class="faint" style={{ fontSize: 13, marginTop: 12 }}>
          Box score, play-by-play and statistics aren’t available from the free {league.name} provider.
        </p>
      ) : null}
      <div class="tabs" role="tablist" aria-label="Game sections">
        {tabs.map(([id, label]) => (
          <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>
            {label}
          </button>
        ))}
      </div>
      {!d && detail.meta.loading ? <div class="skel" style={{ height: 200 }} /> : null}
      {!d && detail.meta.error ? <ErrorState error={detail.meta.error} onRetry={detail.refetch} what="game details" /> : null}

      {tab === 'summary' && d ? (
        <div class="two-col">
          <div>
            {d.recap && game.status.completed ? (
              <Section title="Recap">
                <a class="card" style={{ display: 'block', padding: 14 }} href={d.recap.url} target="_blank" rel="noopener noreferrer">
                  <b>{d.recap.headline}</b>
                  {d.recap.description ? <p class="muted" style={{ margin: '6px 0 0', fontSize: 14 }}>{d.recap.description}</p> : null}
                  {d.recap.url ? (
                    <span class="section__link" style={{ display: 'inline-flex', gap: 4, alignItems: 'center', marginTop: 8 }}>
                      Read on ESPN <IconExternal width={14} height={14} />
                    </span>
                  ) : null}
                </a>
              </Section>
            ) : null}
            <Section title="Scoring summary">
              <ScoringSummary plays={d.scoringPlays} game={game} />
            </Section>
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
        <div class="card" style={{ padding: 14 }}>
          <dl class="kv">
            <dt>Start</dt>
            <dd>{game.timeTBD ? 'TBD' : formatDateTime(game.date, settings.value.timeZone, settings.value.hour12)}</dd>
            <dt>Broadcast</dt>
            <dd>{(d?.broadcasts ?? game.broadcasts).join(', ') || 'Not listed'}</dd>
            {d?.venue || game.venue ? (
              <>
                <dt>Venue</dt>
                <dd>{[d?.venue?.name ?? game.venue, d?.venue?.city].filter(Boolean).join(' · ')}</dd>
              </>
            ) : null}
            {d?.venue?.attendance ? (
              <>
                <dt>Attendance</dt>
                <dd>{d.venue.attendance.toLocaleString()}</dd>
              </>
            ) : null}
            {d?.officials?.length ? (
              <>
                <dt>Officials</dt>
                <dd>{d.officials.join(', ')}</dd>
              </>
            ) : null}
            <dt>Data</dt>
            <dd>{game.providerId === 'espn' ? 'ESPN' : game.providerId === 'thesportsdb' ? 'TheSportsDB (delayed)' : game.providerId}</dd>
          </dl>
          {game.webUrl ? (
            <a class="btn btn--sm" style={{ marginTop: 12 }} href={game.webUrl} target="_blank" rel="noopener noreferrer">
              Open on ESPN <IconExternal />
            </a>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
