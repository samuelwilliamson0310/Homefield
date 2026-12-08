import type { ComponentChildren } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { getLeague } from '../../config/leagues';
import type { Game, TeamRef } from '../../domain/types';
import { useNews, useTeams, useTeamSchedule } from '../../data/hooks';
import { hexToRgb, luminance } from '../../lib/color';
import { gameHref, href } from '../../lib/router';
import { formatTime } from '../../lib/time';
import { favoriteKeys, settings, toggleFavoriteTeam } from '../../state/settings';
import { FreshnessBadge } from '../components/Freshness';
import { Segmented } from '../components/Chrome';
import { GameCard } from '../components/GameCard';
import { NewsCard } from '../components/NewsCard';
import { Empty, ErrorState, Section, SkeletonCards } from '../components/States';
import { TeamLogo } from '../components/TeamLogo';
import { featuredGames, resultFor, sides } from '../gameUtils';
import { IconStar } from '../icons';

function ScheduleRow({ game, teamKey }: { game: Game; teamKey: string }) {
  const { timeZone, hour12 } = settings.value;
  const s = sides(game, teamKey);
  if (!s) return null;
  const res = resultFor(game, teamKey);
  const d = new Date(game.date);
  const weekday = d.toLocaleDateString('en-US', { timeZone, weekday: 'short' });
  const md = d.toLocaleDateString('en-US', { timeZone, month: 'short', day: 'numeric' });
  let right: ComponentChildren;
  if (res) {
    right = (
      <>
        <span class={`result-${res.letter.toLowerCase()}`}>{res.letter}</span> {res.score}
        {game.status.code === 'final' && game.status.shortDetail && game.status.shortDetail !== 'Final' ? <span class="faint"> {game.status.shortDetail.replace(/^Final\/?/, '')}</span> : null}
      </>
    );
  } else if (game.status.state === 'in') {
    right = (
      <>
        <span class="live-pill">LIVE</span> {s.us.score ?? 0}-{s.them.score ?? 0}
      </>
    );
  } else if (game.status.code === 'postponed' || game.status.code === 'canceled') {
    right = <span class="faint">{game.status.shortDetail}</span>;
  } else {
    right = (
      <span class="muted">
        {game.timeTBD ? 'TBD' : formatTime(game.date, timeZone, hour12)}
        {game.broadcasts[0] ? <span class="faint"> · {game.broadcasts[0]}</span> : null}
      </span>
    );
  }
  return (
    <a class="sched__row" href={gameHref(game.leagueId, game.id)}>
      <span class="sched__date">
        {weekday}
        <br />
        <b style={{ color: 'var(--text-2)' }}>{md}</b>
      </span>
      <span class="sched__opp">
        <span class="faint" style={{ width: 16, flex: 'none' }}>
          {s.home ? 'vs' : '@'}
        </span>
        <TeamLogo team={s.them.team} size={24} />
        <span>
          {s.them.rank ? <span class="faint" style={{ fontSize: 12 }}>{s.them.rank} </span> : null}
          {s.them.team.shortName}
          {game.note ? <span class="faint" style={{ fontWeight: 500 }}> · {game.note}</span> : null}
        </span>
      </span>
      <span class="sched__res">{right}</span>
    </a>
  );
}

export function TeamPage({ leagueId, teamId }: { leagueId: string; teamId: string }) {
  const [scheduleView, setScheduleView] = useState<'all' | 'upcoming' | 'results'>('all');
  const league = getLeague(leagueId);
  const schedule = useTeamSchedule(league?.id, teamId);
  const hasSchedule = !!schedule.key;
  // Without a schedule provider (AHL) the team list supplies name, colors and logo.
  const teams = useTeams(!hasSchedule ? league?.id : undefined);
  const news = useNews(league ? { leagueId: league.id, teamId, limit: 8 } : null);

  const key = `${leagueId}:${teamId}`;
  const fav = settings.value.favoriteTeams.find((f) => f.key === key);
  const s = schedule.data;
  const listed = teams.data?.find((t) => t.id === teamId);
  const team: (TeamRef & { record?: string; standingSummary?: string }) | undefined = s?.team ?? listed ?? (fav ? { ...fav } : undefined);
  const isFav = favoriteKeys.value.has(key);

  const hero = useRef<HTMLDivElement>(null);
  const brand = [team?.color, team?.altColor].find(c => hexToRgb(c));
  const color = brand ? '#' + brand.trim().replace(/^#/, '') : '#08644f';
  useLayoutEffect(() => {
    const app = hero.current?.closest<HTMLElement>('.app');
    if (!app) return;
    app.style.setProperty('--team', color);
    app.style.setProperty('--team-tint', luminance(color) > 0.18 ? 'color-mix(in srgb, var(--team) 54%, black)' : 'var(--team)');
    app.classList.add('team-page');
    return () => {
      app.classList.remove('team-page');
      app.style.removeProperty('--team');
      app.style.removeProperty('--team-tint');
    };
  }, [color, !!team]);

  if (!league) return <Empty title="Unknown league" />;
  if (!team) {
    if (schedule.meta.error) return <ErrorState error={schedule.meta.error} onRetry={schedule.refetch} what="this team" />;
    if (teams.meta.error) return <ErrorState error={teams.meta.error} onRetry={teams.refetch} what="this team" />;
    if (!schedule.meta.loading && !teams.meta.loading && (hasSchedule ? s : teams.data)) return <Empty title="Team not found" />;
    return <div class="skel" style={{ height: 120 }} />;
  }

  const games = s?.games ?? [];
  const { live } = featuredGames(games, key);
  const upcoming = games.filter((g) => g.status.state === 'pre' && g.id !== live?.id).sort((a, b) => a.date.localeCompare(b.date));
  const results = games.filter((g) => g.status.state === 'post' && g.id !== live?.id).sort((a, b) => b.date.localeCompare(a.date));
  const fullSchedule = [...games].filter((g) => g.id !== live?.id).sort((a, b) => a.date.localeCompare(b.date));
  const visibleSchedule = scheduleView === 'upcoming' ? upcoming : scheduleView === 'results' ? [...results].reverse() : fullSchedule;
  const scheduleRange = fullSchedule.length
    ? `${new Date(fullSchedule[0].date).toLocaleDateString('en-US', { timeZone: settings.value.timeZone, month: 'short', year: 'numeric' })} – ${new Date(fullSchedule[fullSchedule.length - 1].date).toLocaleDateString('en-US', { timeZone: settings.value.timeZone, month: 'short', year: 'numeric' })}`
    : undefined;

  return (
    <>
      <div ref={hero} class="team-hero">
        <TeamLogo team={team} size={72} decorative={false} />
        <div style={{ minWidth: 0 }}>
          <h1>{team.displayName}</h1>
          <p>
            {team.record ? <b class="num" style={{ color: 'var(--text)' }}>{team.record}</b> : null}
            {team.record && team.standingSummary ? ' · ' : ''}
            {team.standingSummary ?? (team.record ? '' : league.fullName)}
          </p>
        </div>
        <button class={`btn btn--sm ${isFav ? '' : 'btn--primary'}`} aria-pressed={isFav} onClick={() => toggleFavoriteTeam(team)}>
          <IconStar filled={isFav} width={16} height={16} /> {isFav ? 'Following' : 'Follow'}
        </button>
      </div>

      {hasSchedule ? (
        <>
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 10 }}>
            <FreshnessBadge freshness={schedule.freshness} meta={schedule.meta} hasData={!!s} />
          </div>
          {live ? (
            <Section title="Live">
              <GameCard game={live} fetchedAt={schedule.meta.fetchedAt} showDate />
            </Section>
          ) : null}
          <Section
            title="Full schedule"
            sub={fullSchedule.length ? `${fullSchedule.length} games · ${results.length} played · ${upcoming.length} upcoming${scheduleRange ? ` · ${scheduleRange}` : ''}` : undefined}
          >
            <div class="schedule-toolbar">
              <Segmented
                label="Schedule view"
                value={scheduleView}
                options={[
                  { value: 'all', label: 'All' },
                  { value: 'upcoming', label: 'Upcoming' },
                  { value: 'results', label: 'Results' },
                ]}
                onChange={setScheduleView}
                compact
              />
            </div>
            {!s && schedule.meta.loading ? (
              <SkeletonCards count={6} height={52} />
            ) : visibleSchedule.length ? (
              <div class="card sched sched--season">
                {visibleSchedule.map((game) => (
                  <ScheduleRow key={game.id} game={game} teamKey={key} />
                ))}
              </div>
            ) : scheduleView === 'upcoming' ? (
              <Empty title="No upcoming games in this schedule">The current season schedule is complete.</Empty>
            ) : scheduleView === 'results' ? (
              <Empty title="No completed games yet" />
            ) : (
              <Empty title="No season schedule available" />
            )}
          </Section>
          {schedule.meta.error && !s ? <ErrorState error={schedule.meta.error} onRetry={schedule.refetch} what="the schedule" /> : null}
        </>
      ) : (
        <Section title="Schedule">
          <Empty title={`Team schedules aren’t available from the free ${league.name} provider`}>
            <a class="btn btn--sm" href={href('/scores', { l: league.id })} style={{ marginTop: 6 }}>
              See {league.name} scores
            </a>
          </Empty>
        </Section>
      )}

      {news.key ? (
        <Section title="News" action={news.data ? <FreshnessBadge freshness={news.freshness} meta={news.meta} hasData /> : undefined}>
          {news.data?.length ? (
            <div class="newslist">
              {news.data.map((n) => (
                <NewsCard key={n.id} item={n} />
              ))}
            </div>
          ) : news.meta.loading ? (
            <SkeletonCards count={2} />
          ) : news.meta.error ? (
            <ErrorState error={news.meta.error} onRetry={news.refetch} what="news" />
          ) : (
            <Empty title="No recent team news" />
          )}
        </Section>
      ) : null}
    </>
  );
}
