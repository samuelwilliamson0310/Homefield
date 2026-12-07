import { getLeague, LEAGUES, type LeagueDef } from '../../config/leagues';
import type { Game, NewsItem, RankingPoll, Scoreboard, TeamSchedule } from '../../domain/types';
import { useNewsMany, useRankings, useScoreboards, useTeamSchedules, type UseQueryResult } from '../../data/hooks';
import { involvesFavorite, isGameLiveish } from '../../data/refresh-policy';
import { fillFor } from '../../lib/color';
import { gameHref, href, pageRoute, setParams, teamHref } from '../../lib/router';
import { addDays, dateKeyInZone, formatDateKey, formatDateTime, formatTime, PROVIDER_DAY_ZONE, todayKey } from '../../lib/time';
import { favoriteKeys, settings, type FavoriteTeam } from '../../state/settings';
import { LargeTitle, Segmented, TitleMenu, type MenuItem } from '../components/Chrome';
import { FreshnessBadge } from '../components/Freshness';
import { GameCard } from '../components/GameCard';
import { NewsCard } from '../components/NewsCard';
import { Empty, ErrorState, SkeletonCards } from '../components/States';
import { TeamLogo } from '../components/TeamLogo';
import { featuredGames, mergeGames, resultFor, sortGames, vsLabel } from '../gameUtils';
import { IconChevronRight, IconPlus } from '../icons';

type Bucket = 'yesterday' | 'today' | 'upcoming';
const BUCKETS: Array<{ value: Bucket; label: string }> = [
  { value: 'yesterday', label: 'Yesterday' },
  { value: 'today', label: 'Today' },
  { value: 'upcoming', label: 'Upcoming' },
];

/** Favorite teams as a row of logo bubbles (tap for the team page). */
function TeamBubbles({ favs, liveKeys }: { favs: FavoriteTeam[]; liveKeys: Set<string> }) {
  return (
    <nav class="bubbles" aria-label="Your teams">
      {favs.map((f) => (
        <a key={f.key} class={`bubble ${liveKeys.has(f.key) ? 'is-live' : ''}`} href={teamHref(f.leagueId, f.id)} style={{ ['--team' as string]: fillFor(f.color, undefined) }}>
          <span class="bubble__ring">
            <TeamLogo team={f} size={40} />
          </span>
          <span class="bubble__name">{f.shortName}</span>
        </a>
      ))}
      <a class="bubble bubble--add" href={href('/favorites')} aria-label="Add teams">
        <span class="bubble__ring">
          <IconPlus />
        </span>
        <span class="bubble__name">Add</span>
      </a>
    </nav>
  );
}

/** One row per favorite team that has no game in the selected period: its next game or last result. */
function TeamStatusRows({ favs, schedules }: { favs: FavoriteTeam[]; schedules: Map<string, UseQueryResult<TeamSchedule>> }) {
  const { timeZone, hour12 } = settings.value;
  const today = dateKeyInZone(new Date(), timeZone);
  return (
    <div class="list">
      {favs.map((f) => {
        const sched = schedules.get(f.key);
        const team = sched?.data?.team;
        const { next, last } = featuredGames(sched?.data?.games ?? [], f.key);
        const res = last ? resultFor(last, f.key) : undefined;
        const target = next ?? last;
        const when = next
          ? dateKeyInZone(new Date(next.date), timeZone) === today
            ? `Today ${next.timeTBD ? '' : formatTime(next.date, timeZone, hour12)}`
            : next.timeTBD
              ? new Date(next.date).toLocaleDateString('en-US', { timeZone, weekday: 'short', month: 'short', day: 'numeric' })
              : formatDateTime(next.date, timeZone, hour12)
          : undefined;
        return (
          <a key={f.key} class="list__item" href={target ? gameHref(target.leagueId, target.id) : teamHref(f.leagueId, f.id)}>
            <TeamLogo team={{ ...f, ...team }} size={30} />
            <span class="list__main">
              <span class="list__title">{team?.displayName ?? f.displayName}</span>
              <span class="list__sub">
                {team?.record ? <span class="num">{team.record}</span> : getLeague(f.leagueId)?.name}
                {team?.standingSummary ? ` · ${team.standingSummary}` : ''}
              </span>
            </span>
            <span class="list__trail">
              {next ? (
                <>
                  <span>{vsLabel(next, f.key)}</span>
                  <small>
                    {when}
                    {next.broadcasts[0] ? ` · ${next.broadcasts[0]}` : ''}
                  </small>
                </>
              ) : res && last ? (
                <>
                  <span>
                    <span class={`result-${res.letter.toLowerCase()}`}>{res.letter}</span> <span class="num">{res.score}</span>
                  </span>
                  <small>{vsLabel(last, f.key)}</small>
                </>
              ) : sched?.meta.loading ? (
                <small>Loading…</small>
              ) : (
                <small>{sched ? 'No games scheduled' : 'See Scores'}</small>
              )}
            </span>
            <IconChevronRight class="list__chev" />
          </a>
        );
      })}
    </div>
  );
}

function LeagueHeader({ league, count, onOpen }: { league: LeagueDef; count?: number; onOpen?: () => void }) {
  return (
    <div class="lg-head">
      <button class="lg-head__btn" type="button" onClick={onOpen} disabled={!onOpen} style={{ ['--league' as string]: league.accent }}>
        <span class="lg-head__name">{league.name}</span>
        {count ? <span class="lg-head__count">{count}</span> : null}
        {onOpen ? <IconChevronRight class="lg-head__chev" /> : null}
      </button>
    </div>
  );
}

function CfpPicture({ polls }: { polls: RankingPoll[] }) {
  const seeding = polls.find((p) => /seeding/i.test(p.name)) ?? polls.find((p) => /playoff/i.test(p.name));
  if (!seeding?.ranks.length) return null;
  const favs = favoriteKeys.value;
  return (
    <section class="section">
      <div class="section__head">
        <h2 class="section__title">College Football Playoff</h2>
        <span class="section__sub">{seeding.name}</span>
      </div>
      <div class="list">
        {seeding.ranks.slice(0, 12).map((r) => (
          <a key={r.team.key} class={`list__item ${favs.has(r.team.key) ? 'is-fav' : ''}`} href={teamHref('cfb', r.team.id)}>
            <span class="list__rank num">{r.rank}</span>
            <TeamLogo team={r.team} size={26} />
            <span class="list__main">
              <span class="list__title">{r.team.displayName}</span>
            </span>
            <span class="list__trail">
              <small class="num">{r.record}</small>
            </span>
          </a>
        ))}
      </div>
    </section>
  );
}

function dedupeNews(lists: NewsItem[][]): NewsItem[] {
  const seen = new Map<string, NewsItem>();
  for (const list of lists) for (const n of list) if (!seen.has(n.url)) seen.set(n.url, n);
  return [...seen.values()].sort((a, b) => b.published.localeCompare(a.published));
}

function Cards({ games, fetchedAtOf, showDate, showLeague }: { games: Game[]; fetchedAtOf: (g: Game) => number | undefined; showDate?: boolean; showLeague?: boolean }) {
  return (
    <div class="grid-games">
      {games.map((g) => (
        <GameCard key={`${g.leagueId}:${g.id}`} game={g} fetchedAt={fetchedAtOf(g)} showDate={showDate} showLeague={showLeague ? getLeague(g.leagueId)?.name : undefined} />
      ))}
    </div>
  );
}

export function HomePage() {
  const s = settings.value;
  const params = pageRoute.value.params;
  const favs = s.favoriteTeams;
  const favKeys = favoriteKeys.value;
  const feedParam = params.get('f') ?? 'mine';
  const feedLeague = getLeague(feedParam);
  const feed: 'mine' | 'teams' | 'league' = feedLeague ? 'league' : feedParam === 'teams' ? 'teams' : 'mine';
  const bucketParam = params.get('b') as Bucket | null;
  const bucket: Bucket = bucketParam && BUCKETS.some((b) => b.value === bucketParam) ? bucketParam : 'today';

  const today = todayKey(PROVIDER_DAY_ZONE);
  const day = bucket === 'yesterday' ? addDays(today, -1) : bucket === 'upcoming' ? addDays(today, 1) : today;

  const favLeagueIds = [...new Set(favs.map((f) => f.leagueId))];
  const leagueIds = (feed === 'league' ? [feedLeague!.id] : feed === 'teams' ? favLeagueIds : [...new Set([...favLeagueIds, ...s.favoriteLeagues])]).filter((id) => getLeague(id));
  const boards = useScoreboards(leagueIds, { date: day });
  const teamFavs = feed === 'league' ? [] : favs;
  const scheduleResults = useTeamSchedules(teamFavs.map((f) => ({ leagueId: f.leagueId, id: f.id })));
  const schedules = new Map(teamFavs.map((f, i) => [f.key, scheduleResults[i]] as const).filter(([, r]) => !!r?.key));
  const news = useNewsMany(feed === 'mine' && bucket === 'today' ? [...favs.map((f) => ({ leagueId: f.leagueId, teamId: f.id, limit: 4 })), { top: true, limit: 6 }] : []);
  const showCfp = (feed === 'league' && feedLeague!.id === 'cfb') || (feed === 'mine' && bucket === 'today' && (s.favoriteLeagues.includes('cfb') || favLeagueIds.includes('cfb')));
  const rankings = useRankings(showCfp ? 'cfb' : undefined);

  const merged = mergeGames(boards.map((b) => ({ games: b.data?.games ?? [], fetchedAt: b.meta.fetchedAt })));
  const fetchedAtOf = (g: Game) => merged.get(`${g.leagueId}:${g.id}`)?.fetchedAt;
  const dayGames = [...merged.values()].map((x) => x.game);
  const loading = boards.some((b) => !b.data && b.meta.loading);
  const failed = boards.filter((b) => !b.data && b.meta.error);

  // Favorite-team games for the selected period. "Upcoming" uses each team's schedule (next games), not just tomorrow.
  let teamGames: Game[] = dayGames.filter((g) => involvesFavorite(g, favKeys));
  if (bucket === 'upcoming' && feed !== 'league') {
    const now = Date.now();
    const fromSchedules = [...schedules.values()].flatMap((r) =>
      (r.data?.games ?? []).filter((g) => g.status.state === 'pre' && dateKeyInZone(new Date(g.date), PROVIDER_DAY_ZONE) > today && Date.parse(g.date) > now).slice(0, 3),
    );
    const all = mergeGames([{ games: fromSchedules }, { games: teamGames }]);
    teamGames = [...all.values()].map((x) => x.game).sort((a, b) => a.date.localeCompare(b.date));
  } else {
    teamGames = sortGames(teamGames, favKeys);
  }
  const teamGameIds = new Set(teamGames.map((g) => `${g.leagueId}:${g.id}`));
  const idleFavs = favs.filter((f) => !teamGames.some((g) => g.home.team.key === f.key || g.away.team.key === f.key));

  const sections =
    feed === 'teams'
      ? []
      : leagueIds
          .map((id) => ({
            league: getLeague(id)!,
            games: sortGames(
              dayGames.filter((g) => g.leagueId === id && (feed === 'league' || !teamGameIds.has(`${g.leagueId}:${g.id}`))),
              favKeys,
            ),
          }))
          .filter((x) => x.games.length);

  const liveFavKeys = new Set(dayGames.filter((g) => bucket === 'today' && isGameLiveish(g)).flatMap((g) => [g.home.team.key, g.away.team.key]).filter((k) => favKeys.has(k)));
  const order = ['unavailable', 'cached', 'delayed', 'demo', 'live'] as const;
  const worst = boards.filter((b) => b.data || b.meta.error).sort((a, b) => order.indexOf(a.freshness) - order.indexOf(b.freshness))[0];

  const favLeagues = new Set([...s.favoriteLeagues, ...favLeagueIds]);
  const menu: MenuItem[] = [
    { id: 'mine', label: 'My Scoreboard' },
    { id: 'teams', label: 'My Teams' },
    ...[...LEAGUES].sort((a, b) => Number(!favLeagues.has(a.id)) - Number(!favLeagues.has(b.id))).map((l, i) => ({ id: l.id, label: l.fullName, divider: i === 0 })),
  ];
  const title = feed === 'league' ? feedLeague!.name : feed === 'teams' ? 'My Teams' : 'My Scoreboard';
  const dateLabel = formatDateKey(day, { weekday: 'long', month: 'long', day: 'numeric' });
  const nothing = !loading && !teamGames.length && !sections.length && !failed.length;
  const board1 = feed === 'league' ? (boards[0]?.data as Scoreboard | undefined) : undefined;
  const nextDay = board1?.calendarDays?.find((d) => d > day);

  return (
    <>
      <LargeTitle
        eyebrow={bucket === 'today' ? dateLabel : bucket === 'yesterday' ? `Yesterday · ${dateLabel}` : `Upcoming · from ${formatDateKey(day, { weekday: 'long', month: 'short', day: 'numeric' })}`}
        title={<TitleMenu title={title} items={menu} value={feed === 'league' ? feedLeague!.id : feed} onSelect={(id) => setParams({ f: id === 'mine' ? undefined : id })} label="Scoreboard" />}
      />

      {feed !== 'league' && favs.length ? <TeamBubbles favs={favs} liveKeys={liveFavKeys} /> : null}

      <div class="toolbar toolbar--home">
        <Segmented label="Day" value={bucket} options={BUCKETS} onChange={(b) => setParams({ b: b === 'today' ? undefined : b })} />
        {worst ? (
          <div class="toolbar__status">
            <FreshnessBadge freshness={worst.freshness} meta={worst.meta} hasData={!!worst.data} />
          </div>
        ) : null}
      </div>

      {feed === 'league' ? (
        <div class="chips chips--links">
          <a class="chip" href={href('/standings', { l: feedLeague!.id })}>
            Standings
          </a>
          <a class="chip" href={href('/scores', { l: feedLeague!.id })}>
            All dates
          </a>
          <a class="chip" href={href('/news', { f: feedLeague!.id })}>
            News
          </a>
        </div>
      ) : null}

      {feed !== 'league' ? (
        <section class="section">
          <div class="section__head">
            <h2 class="section__title">{bucket === 'upcoming' ? 'Next for your teams' : 'My Teams'}</h2>
            <a class="section__link" href={href('/favorites')}>
              Edit
            </a>
          </div>
          {!favs.length ? (
            <Empty title="No favorite teams yet">
              <a class="btn btn--primary btn--sm" href={href('/favorites')} style={{ marginTop: 6 }}>
                Add teams
              </a>
            </Empty>
          ) : (
            <>
              {teamGames.length ? <Cards games={teamGames} fetchedAtOf={fetchedAtOf} showDate={bucket === 'upcoming'} showLeague /> : null}
              {loading && !teamGames.length ? <SkeletonCards count={1} height={104} /> : null}
              {idleFavs.length && bucket !== 'yesterday' ? (
                <div style={{ marginTop: teamGames.length ? 10 : 0 }}>
                  <TeamStatusRows favs={idleFavs} schedules={schedules} />
                </div>
              ) : null}
              {bucket === 'yesterday' && !teamGames.length && !loading ? <p class="note">None of your teams played yesterday.</p> : null}
            </>
          )}
        </section>
      ) : null}

      {sections.map(({ league, games }) => (
        <section key={league.id} class="section" aria-label={league.fullName}>
          {/* In a single-league feed the large title already names the league. */}
          {feed === 'league' ? null : <LeagueHeader league={league} count={games.length} onOpen={() => setParams({ f: league.id })} />}
          <Cards games={games} fetchedAtOf={fetchedAtOf} />
        </section>
      ))}

      {loading && !sections.length && feed !== 'teams' ? <SkeletonCards count={3} height={104} /> : null}
      {failed.map((b) => (
        <ErrorState key={b.key} error={b.meta.error} onRetry={b.refetch} what="scores" />
      ))}
      {nothing && feed !== 'teams' ? (
        <Empty title={`No ${feed === 'league' ? feedLeague!.name + ' ' : ''}games ${bucket === 'yesterday' ? 'yesterday' : bucket === 'today' ? 'today' : 'tomorrow'}`}>
          {nextDay ? (
            <a class="btn btn--sm" style={{ marginTop: 6 }} href={href('/scores', { l: feedLeague!.id, d: nextDay })}>
              Next games: {formatDateKey(nextDay)}
            </a>
          ) : feed === 'league' ? null : (
            'Pick more leagues on the Favorites tab.'
          )}
        </Empty>
      ) : null}

      {showCfp && rankings.data ? <CfpPicture polls={rankings.data} /> : null}

      {news.length ? <Headlines lists={news} /> : null}
    </>
  );
}

function Headlines({ lists }: { lists: Array<UseQueryResult<NewsItem[]>> }) {
  const personal = dedupeNews(lists.slice(0, -1).map((n) => n.data ?? [])).slice(0, 4);
  const top = (lists[lists.length - 1]?.data ?? []).filter((n) => !personal.some((p) => p.url === n.url));
  const items = [...personal, ...top].slice(0, 6);
  if (!items.length) return null;
  return (
    <section class="section">
      <div class="section__head">
        <h2 class="section__title">Headlines</h2>
        <a class="section__link" href={href('/news')}>
          More
        </a>
      </div>
      <div class="newslist">
        {items.map((n, i) => (
          <NewsCard key={n.url} item={n} feature={i === 0} />
        ))}
      </div>
    </section>
  );
}
