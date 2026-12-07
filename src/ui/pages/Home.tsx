import { getLeague, LEAGUES } from '../../config/leagues';
import type { Game, TeamSchedule } from '../../domain/types';
import { useScoreboards, useTeamSchedules, type UseQueryResult } from '../../data/hooks';
import { involvesFavorite } from '../../data/refresh-policy';
import { gameHref, href, pageRoute, setParams, teamHref } from '../../lib/router';
import { addDays, formatDateKey, formatDateTime, PROVIDER_DAY_ZONE, todayKey } from '../../lib/time';
import { favoriteKeys, settings, type FavoriteTeam } from '../../state/settings';
import { LargeTitle, TitleMenu, type MenuItem } from '../components/Chrome';
import { FreshnessBadge } from '../components/Freshness';
import { GameCard } from '../components/GameCard';
import { Empty, ErrorState, SkeletonCards } from '../components/States';
import { TeamLogo } from '../components/TeamLogo';
import { featuredGames, mergeGames, resultFor, sortGames, vsLabel } from '../gameUtils';
import { BrandMark, IconChevronRight, IconStar } from '../icons';

type Bucket = 'yesterday' | 'today' | 'upcoming';

const BUCKETS: Array<{ value: Bucket; label: string }> = [
  { value: 'yesterday', label: 'Yesterday' },
  { value: 'today', label: 'Today' },
  { value: 'upcoming', label: 'Upcoming' },
];

function ScoreboardTabs({ value }: { value: Bucket }) {
  return (
    <div class="scoreboard-tabs" role="group" aria-label="Scoreboard date">
      {BUCKETS.map((bucket) => (
        <button
          key={bucket.value}
          type="button"
          aria-pressed={bucket.value === value}
          onClick={() => setParams({ b: bucket.value === 'today' ? undefined : bucket.value })}
        >
          {bucket.label}
        </button>
      ))}
    </div>
  );
}

function Cards({ games, fetchedAtOf, showDate, showLeague }: { games: Game[]; fetchedAtOf: (game: Game) => number | undefined; showDate?: boolean; showLeague?: boolean }) {
  return (
    <div class="grid-games">
      {games.map((game) => (
        <GameCard
          key={`${game.leagueId}:${game.id}`}
          game={game}
          fetchedAt={fetchedAtOf(game)}
          showDate={showDate}
          showLeague={showLeague ? getLeague(game.leagueId)?.name : undefined}
        />
      ))}
    </div>
  );
}

function TeamStatusRows({ favorites, schedules }: { favorites: FavoriteTeam[]; schedules: Map<string, UseQueryResult<TeamSchedule>> }) {
  const { timeZone, hour12 } = settings.value;
  return (
    <div class="team-status-list">
      {favorites.map((favorite) => {
        const schedule = schedules.get(favorite.key);
        const team = schedule?.data?.team;
        const { next, last } = featuredGames(schedule?.data?.games ?? [], favorite.key);
        const result = last ? resultFor(last, favorite.key) : undefined;
        const target = next ?? last;
        return (
          <a key={favorite.key} class="team-status" href={target ? gameHref(target.leagueId, target.id) : teamHref(favorite.leagueId, favorite.id)}>
            <TeamLogo team={{ ...favorite, ...team }} size={34} />
            <span class="team-status__main">
              <b>{team?.shortName ?? favorite.shortName}</b>
              <small>{team?.record ?? getLeague(favorite.leagueId)?.name}</small>
            </span>
            <span class="team-status__next">
              {next ? (
                <>
                  <b>{vsLabel(next, favorite.key)}</b>
                  <small>{next.timeTBD ? formatDateKey(next.date.slice(0, 10)) : formatDateTime(next.date, timeZone, hour12)}</small>
                </>
              ) : result && last ? (
                <>
                  <b><span class={`result-${result.letter.toLowerCase()}`}>{result.letter}</span> {result.score}</b>
                  <small>{vsLabel(last, favorite.key)}</small>
                </>
              ) : schedule?.meta.loading ? (
                <small>Loading schedule…</small>
              ) : (
                <small>Open team</small>
              )}
            </span>
            <IconChevronRight aria-hidden />
          </a>
        );
      })}
    </div>
  );
}

export function HomePage() {
  const currentSettings = settings.value;
  const params = pageRoute.value.params;
  const favorites = currentSettings.favoriteTeams;
  const favoriteTeamKeys = favoriteKeys.value;
  const feedParam = params.get('f') ?? 'mine';
  const feedLeague = getLeague(feedParam);
  const selectedFeed = feedLeague ? feedLeague.id : 'mine';
  const bucketParam = params.get('b') as Bucket | null;
  const bucket: Bucket = bucketParam && BUCKETS.some((item) => item.value === bucketParam) ? bucketParam : 'today';

  const today = todayKey(PROVIDER_DAY_ZONE);
  const day = bucket === 'yesterday' ? addDays(today, -1) : bucket === 'upcoming' ? addDays(today, 1) : today;
  const favoriteLeagueIds = [...new Set(favorites.map((team) => team.leagueId))];
  const leagueIds = feedLeague ? [feedLeague.id] : favoriteLeagueIds;
  const scoreboards = useScoreboards(leagueIds, { date: day });
  const scheduleResults = useTeamSchedules(favorites.map((team) => ({ leagueId: team.leagueId, id: team.id })));
  const schedules = new Map(favorites.map((team, index) => [team.key, scheduleResults[index]] as const).filter(([, result]) => !!result?.key));

  const merged = mergeGames(scoreboards.map((scoreboard) => ({ games: scoreboard.data?.games ?? [], fetchedAt: scoreboard.meta.fetchedAt })));
  const dayGames = [...merged.values()].map((value) => value.game);
  const fetchedAtOf = (game: Game) => merged.get(`${game.leagueId}:${game.id}`)?.fetchedAt;
  const loading = scoreboards.some((scoreboard) => !scoreboard.data && scoreboard.meta.loading);
  const failed = scoreboards.filter((scoreboard) => !scoreboard.data && scoreboard.meta.error);

  let games: Game[];
  if (feedLeague) {
    games = sortGames(dayGames.filter((game) => game.leagueId === feedLeague.id), favoriteTeamKeys);
  } else if (bucket === 'upcoming') {
    const now = Date.now();
    const fromSchedules = [...schedules.values()].flatMap((schedule) =>
      (schedule.data?.games ?? []).filter((game) => game.status.state === 'pre' && Date.parse(game.date) > now).slice(0, 2),
    );
    games = [...mergeGames([{ games: fromSchedules }]).values()].map((value) => value.game).sort((a, b) => a.date.localeCompare(b.date));
  } else {
    games = sortGames(dayGames.filter((game) => involvesFavorite(game, favoriteTeamKeys)), favoriteTeamKeys);
  }

  const teamsWithGames = new Set(games.flatMap((game) => [game.home.team.key, game.away.team.key]));
  const idleFavorites = favorites.filter((team) => !teamsWithGames.has(team.key));
  const statusOrder = ['unavailable', 'cached', 'delayed', 'demo', 'live'] as const;
  const freshness = scoreboards.filter((scoreboard) => scoreboard.data || scoreboard.meta.error).sort((a, b) => statusOrder.indexOf(a.freshness) - statusOrder.indexOf(b.freshness))[0];
  const menu: MenuItem[] = [
    { id: 'mine', label: 'My Teams' },
    ...LEAGUES.map((league, index) => ({ id: league.id, label: league.fullName, divider: index === 0 })),
  ];
  const feedTitle = feedLeague?.name ?? 'My Teams';
  const emptyLabel = bucket === 'yesterday' ? 'yesterday' : bucket === 'today' ? 'today' : 'upcoming';

  return (
    <div class="sports-home">
      <LargeTitle
        title={
          <span class="homefield-wordmark">
            <BrandMark aria-hidden />
            <span>Homefield</span>
          </span>
        }
        action={
          <div class="feed-pill">
            {!feedLeague ? <IconStar filled aria-hidden /> : null}
            <TitleMenu title={feedTitle} items={menu} value={selectedFeed} onSelect={(id) => setParams({ f: id === 'mine' ? undefined : id })} label="Scoreboard" />
          </div>
        }
      />

      <section class="scoreboard-shell" aria-label={`${feedTitle} scoreboard`}>
        <ScoreboardTabs value={bucket} />
        <div class="scoreboard-rule" />

        {games.length ? <Cards games={games} fetchedAtOf={fetchedAtOf} showDate={bucket === 'upcoming'} showLeague={!feedLeague} /> : null}
        {loading && !games.length ? <SkeletonCards count={3} height={96} /> : null}
        {!games.length && !loading && !failed.length ? (
          <Empty title={`No events ${emptyLabel}`}>
            {feedLeague ? `There are no ${feedLeague.name} games in this view.` : 'Your teams do not have a game in this view.'}
          </Empty>
        ) : null}
        {failed.map((scoreboard) => (
          <ErrorState key={scoreboard.key} error={scoreboard.meta.error} onRetry={scoreboard.refetch} what="scores" />
        ))}

        {!feedLeague && idleFavorites.length && bucket !== 'yesterday' ? (
          <div class="scoreboard-next">
            <div class="scoreboard-next__label">{games.length ? 'Other teams' : 'Next up'}</div>
            <TeamStatusRows favorites={idleFavorites} schedules={schedules} />
          </div>
        ) : null}

        {freshness ? (
          <div class="scoreboard-freshness">
            <FreshnessBadge freshness={freshness.freshness} meta={freshness.meta} hasData={!!freshness.data} />
          </div>
        ) : null}
      </section>

      <div class="home-links" aria-label="More sports views">
        <a href={href('/scores')}>All scores</a>
        <a href={href('/standings', feedLeague ? { l: feedLeague.id } : undefined)}>Standings</a>
        <a href={href('/favorites')}>Manage teams</a>
      </div>
    </div>
  );
}
