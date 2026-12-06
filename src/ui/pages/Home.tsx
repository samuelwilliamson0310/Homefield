import { getLeague } from '../../config/leagues';
import type { Game, NewsItem, RankingPoll, TeamSchedule } from '../../domain/types';
import { useLiveGame, useNewsMany, useRankings, useScoreboards, useTeamSchedules, type UseQueryResult } from '../../data/hooks';
import { isGameLiveish } from '../../data/refresh-policy';
import { href, teamHref } from '../../lib/router';
import { formatDateTime, formatTime, PROVIDER_DAY_ZONE, todayKey, dateKeyInZone } from '../../lib/time';
import { accentFor } from '../../lib/color';
import { favoriteKeys, settings, type FavoriteTeam } from '../../state/settings';
import { GameCard } from '../components/GameCard';
import { FreshnessBadge } from '../components/Freshness';
import { NewsCard } from '../components/NewsCard';
import { Empty, Section, SkeletonCards } from '../components/States';
import { TeamLogo } from '../components/TeamLogo';
import { featuredGames, mergeGames, resultFor, sortGames, vsLabel } from '../gameUtils';
import { resolvedTheme } from '../theme';

function LiveLine({ game, fetchedAt, teamKey }: { game: Game; fetchedAt?: number; teamKey: string }) {
  const { game: g } = useLiveGame(game, fetchedAt);
  const us = g.home.team.key === teamKey ? g.home : g.away;
  const them = g.home.team.key === teamKey ? g.away : g.home;
  return (
    <a class="favline" href={href(`/game/${g.leagueId}/${g.id}`)}>
      <span class="favline__label" style={{ color: 'var(--live)' }}>
        Live
      </span>
      <span class="favline__main num">
        {us.team.abbreviation} {us.score ?? 0} · {them.team.abbreviation} {them.score ?? 0}
      </span>
      <span class="favline__side num">{g.status.code === 'halftime' ? 'Half' : g.status.shortDetail}</span>
    </a>
  );
}

function FavoriteTeamCard({ fav, schedule, todayGames }: { fav: FavoriteTeam; schedule?: UseQueryResult<TeamSchedule>; todayGames: Map<string, { game: Game; fetchedAt?: number }> }) {
  const { timeZone, hour12 } = settings.value;
  const dark = resolvedTheme.value === 'dark';
  const s = schedule?.data;
  const team = s?.team;
  const league = getLeague(fav.leagueId);
  const merged = mergeGames([
    { games: s?.games ?? [], fetchedAt: schedule?.meta.fetchedAt },
    { games: [...todayGames.values()].filter((x) => x.game.leagueId === fav.leagueId).map((x) => x.game), fetchedAt: Math.max(0, ...[...todayGames.values()].map((x) => x.fetchedAt ?? 0)) },
  ]);
  const games = [...merged.values()].map((x) => x.game);
  const { live, next, last } = featuredGames(games, fav.key);
  const liveEntry = live ? merged.get(`${live.leagueId}:${live.id}`) : undefined;
  const lastResult = last ? resultFor(last, fav.key) : undefined;
  const color = accentFor(team?.color ?? fav.color, team?.altColor, dark);
  return (
    <article class="favcard" style={{ ['--team' as string]: color }}>
      <a class="favcard__head" href={teamHref(fav.leagueId, fav.id)}>
        <TeamLogo team={{ ...fav, ...team }} size={48} />
        <div style={{ minWidth: 0 }}>
          <div class="favcard__name">{team?.displayName ?? fav.displayName}</div>
          <div class="favcard__meta">
            {team?.record ? <b class="num">{team.record}</b> : league?.name}
            {team?.standingSummary ? ` · ${team.standingSummary}` : ''}
          </div>
        </div>
      </a>
      <div class="favcard__body">
        {live && liveEntry ? <LiveLine game={live} fetchedAt={liveEntry.fetchedAt} teamKey={fav.key} /> : null}
        {next && (!live || next.id !== live.id) ? (
          <a class="favline" href={href(`/game/${next.leagueId}/${next.id}`)}>
            <span class="favline__label">Next</span>
            <span class="favline__main">{vsLabel(next, fav.key)}</span>
            <span class="favline__side">
              {dateKeyInZone(new Date(next.date), timeZone) === dateKeyInZone(new Date(), timeZone)
                ? `Today ${next.timeTBD ? 'TBD' : formatTime(next.date, timeZone, hour12)}`
                : next.timeTBD
                  ? new Date(next.date).toLocaleDateString('en-US', { timeZone, month: 'short', day: 'numeric' }) + ' · TBD'
                  : formatDateTime(next.date, timeZone, hour12)}
              {next.broadcasts[0] ? ` · ${next.broadcasts[0]}` : ''}
            </span>
          </a>
        ) : null}
        {last && lastResult ? (
          <a class="favline" href={href(`/game/${last.leagueId}/${last.id}`)}>
            <span class="favline__label">Last</span>
            <span class="favline__main">
              <span class={`result-${lastResult.letter.toLowerCase()}`}>{lastResult.letter}</span> <span class="num">{lastResult.score}</span> {vsLabel(last, fav.key)}
            </span>
            <span class="favline__side">{new Date(last.date).toLocaleDateString('en-US', { timeZone, month: 'short', day: 'numeric' })}</span>
          </a>
        ) : null}
        {!s && schedule?.meta.loading ? <div class="skel" style={{ height: 60, marginTop: 6 }} /> : null}
        {!s && !schedule && !live && !next && !last ? <div class="favline faint" style={{ gridTemplateColumns: '1fr' }}>Schedule not available from the {league?.name} provider; see Scores.</div> : null}
        {s && !live && !next && !last ? <div class="favline faint" style={{ gridTemplateColumns: '1fr' }}>No games scheduled.</div> : null}
      </div>
    </article>
  );
}

function CfpPicture({ polls }: { polls: RankingPoll[] }) {
  const seeding = polls.find((p) => /seeding/i.test(p.name)) ?? polls.find((p) => /playoff/i.test(p.name));
  if (!seeding?.ranks.length) return null;
  const favs = favoriteKeys.value;
  return (
    <Section title="College Football Playoff" sub={seeding.name}>
      <div class="list">
        {seeding.ranks.slice(0, 12).map((r) => (
          <a key={r.team.key} class="list__item" href={teamHref('cfb', r.team.id)} style={favs.has(r.team.key) ? { background: 'var(--accent-soft)' } : undefined}>
            <span class="num faint" style={{ width: 22, textAlign: 'right', fontWeight: 800 }}>
              {r.rank}
            </span>
            <TeamLogo team={r.team} size={26} />
            <span class="list__main">
              <span class="list__title">{r.team.displayName}</span>
            </span>
            <span class="faint num">{r.record}</span>
          </a>
        ))}
      </div>
    </Section>
  );
}

function dedupeNews(lists: NewsItem[][]): NewsItem[] {
  const seen = new Map<string, NewsItem>();
  for (const list of lists) {
    for (const n of list) {
      const prev = seen.get(n.url);
      if (prev) seen.set(n.url, { ...prev, teamKeys: [...new Set([...prev.teamKeys, ...n.teamKeys])], leagueIds: [...new Set([...prev.leagueIds, ...n.leagueIds])] });
      else seen.set(n.url, n);
    }
  }
  return [...seen.values()].sort((a, b) => b.published.localeCompare(a.published));
}

export function HomePage() {
  const s = settings.value;
  const favs = s.favoriteTeams;
  const favKeys = favoriteKeys.value;
  const today = todayKey(PROVIDER_DAY_ZONE);
  const leagueIds = [...new Set([...favs.map((f) => f.leagueId), ...s.favoriteLeagues])].filter((id) => getLeague(id));
  const boards = useScoreboards(leagueIds, { date: today });
  const schedules = useTeamSchedules(favs.map((f) => ({ leagueId: f.leagueId, id: f.id })));
  const newsLists = useNewsMany([
    ...favs.map((f) => ({ leagueId: f.leagueId, teamId: f.id, limit: 6 })),
    ...s.favoriteLeagues.slice(0, 4).map((id) => ({ leagueId: id, limit: 6 })),
    { top: true, limit: 12 },
  ]);
  const rankings = useRankings(s.favoriteLeagues.includes('cfb') || favs.some((f) => f.leagueId === 'cfb') ? 'cfb' : undefined);

  const todayGames = mergeGames(boards.map((b) => ({ games: b.data?.games ?? [], fetchedAt: b.meta.fetchedAt })));
  const fetchedAtOf = (g: Game) => todayGames.get(`${g.leagueId}:${g.id}`)?.fetchedAt;
  const all = [...todayGames.values()].map((x) => x.game);
  const live = sortGames(all.filter(isGameLiveish), favKeys);
  const rest = all.filter((g) => !isGameLiveish(g));
  const loadingBoards = boards.some((b) => !b.data && b.meta.loading);

  // Favorite teams' upcoming (after today) and recent results from their schedules.
  const upcoming: Game[] = [];
  const recent: Game[] = [];
  favs.forEach((f, i) => {
    const sched = schedules[i]?.data;
    if (!sched) return;
    const { next, last } = featuredGames(sched.games, f.key);
    if (next && dateKeyInZone(new Date(next.date), PROVIDER_DAY_ZONE) !== today) upcoming.push(next);
    if (last && dateKeyInZone(new Date(last.date), PROVIDER_DAY_ZONE) !== today) recent.push(last);
  });
  upcoming.sort((a, b) => a.date.localeCompare(b.date));
  recent.sort((a, b) => b.date.localeCompare(a.date));

  const topNews = newsLists[newsLists.length - 1];
  const personal = dedupeNews(newsLists.slice(0, -1).map((n) => n.data ?? [])).slice(0, 6);
  const trending = (topNews?.data ?? []).filter((n) => !personal.some((p) => p.url === n.url)).slice(0, 6);
  const newsLoading = newsLists.some((n) => !n.data && n.meta.loading);

  // Overall freshness: worst state across today's scoreboards.
  const order = ['unavailable', 'cached', 'delayed', 'demo', 'live'] as const;
  const worst = boards.filter((b) => b.data || b.meta.error).sort((a, b) => order.indexOf(a.freshness) - order.indexOf(b.freshness))[0];

  const byLeague = leagueIds
    .map((id) => ({ league: getLeague(id)!, games: sortGames(rest.filter((g) => g.leagueId === id), favKeys) }))
    .filter((x) => x.games.length);

  return (
    <>
      <Section title="Your teams" action={<a class="section__link" href={href('/favorites')}>Edit</a>}>
        {favs.length ? (
          <div class="favs">
            {favs.map((f, i) => (
              <FavoriteTeamCard key={f.key} fav={f} schedule={schedules[i]?.key ? schedules[i] : undefined} todayGames={todayGames} />
            ))}
          </div>
        ) : (
          <Empty title="No favorite teams yet">
            <a class="btn btn--primary btn--sm" href={href('/favorites')} style={{ marginTop: 6 }}>
              Add teams
            </a>
          </Empty>
        )}
      </Section>

      <Section
        title={
          <>
            {live.length ? <span class="live-pill">LIVE</span> : null} Live now
          </>
        }
        action={worst ? <FreshnessBadge freshness={worst.freshness} meta={worst.meta} hasData={!!worst.data} /> : undefined}
      >
        {loadingBoards && !all.length ? (
          <SkeletonCards count={2} />
        ) : live.length ? (
          <div class="grid-games">
            {live.map((g) => (
              <GameCard key={g.id} game={g} fetchedAt={fetchedAtOf(g)} showLeague={getLeague(g.leagueId)?.name} />
            ))}
          </div>
        ) : (
          <Empty title="No games in progress">{rest.some((g) => g.status.state === 'pre') ? 'Upcoming games are listed below.' : 'Check back later or browse Scores.'}</Empty>
        )}
      </Section>

      {byLeague.length ? (
        <Section title="Today" action={<a class="section__link" href={href('/scores')}>All scores</a>}>
          {byLeague.map(({ league, games }) => (
            <div key={league.id}>
              <h3 class="league-label" style={{ ['--league' as string]: league.accent }}>
                {league.name}
                <span class="faint">{games.length} games</span>
              </h3>
              <div class="grid-games">
                {games.slice(0, 6).map((g) => (
                  <GameCard key={g.id} game={g} fetchedAt={fetchedAtOf(g)} />
                ))}
              </div>
              {games.length > 6 ? (
                <a class="section__link" style={{ display: 'inline-block', marginTop: 8 }} href={href('/scores', { l: league.id, d: today })}>
                  All {games.length} {league.name} games →
                </a>
              ) : null}
            </div>
          ))}
        </Section>
      ) : null}

      {upcoming.length ? (
        <Section title="Coming up">
          <div class="grid-games">
            {upcoming.map((g) => (
              <GameCard key={g.id} game={g} showDate showLeague={getLeague(g.leagueId)?.name} />
            ))}
          </div>
        </Section>
      ) : null}

      {recent.length ? (
        <Section title="Recent results">
          <div class="grid-games">
            {recent.map((g) => (
              <GameCard key={g.id} game={g} showDate showLeague={getLeague(g.leagueId)?.name} />
            ))}
          </div>
        </Section>
      ) : null}

      {rankings.data ? <CfpPicture polls={rankings.data} /> : null}

      <Section title="Headlines for you" action={<a class="section__link" href={href('/news')}>More news</a>}>
        {newsLoading && !personal.length ? (
          <SkeletonCards count={3} />
        ) : personal.length ? (
          <div class="newslist">
            {personal.map((n, i) => (
              <NewsCard key={n.url} item={n} feature={i === 0} />
            ))}
          </div>
        ) : (
          <Empty title="No headlines right now" />
        )}
      </Section>

      {trending.length ? (
        <Section title="Top stories">
          <div class="newslist">
            {trending.map((n) => (
              <NewsCard key={n.url} item={n} />
            ))}
          </div>
        </Section>
      ) : null}

      <p class="attrib">
        Scores and news from ESPN’s public data (AHL via TheSportsDB). Articles open on the publisher’s site. Not affiliated with ESPN or any league.
      </p>
    </>
  );
}
