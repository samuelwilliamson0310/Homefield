import { useState } from 'preact/hooks';
import { getLeague, LEAGUES } from '../../config/leagues';
import { useTeams } from '../../data/hooks';
import { pageRoute, setParams, teamHref } from '../../lib/router';
import { favoriteKeys, moveFavoriteTeam, settings, toggleFavoriteLeague, toggleFavoriteTeam } from '../../state/settings';
import { Empty, ErrorState, Section } from '../components/States';
import { TeamLogo } from '../components/TeamLogo';
import { IconDown, IconStar, IconUp } from '../icons';
import { LeagueChips } from './Scores';

function TeamPicker({ leagueId }: { leagueId: string }) {
  const [q, setQ] = useState('');
  const result = useTeams(leagueId);
  const league = getLeague(leagueId)!;
  const favs = favoriteKeys.value;
  const needle = q.trim().toLowerCase();
  const teams = (result.data ?? []).filter(
    (t) => !needle || t.displayName.toLowerCase().includes(needle) || t.abbreviation.toLowerCase().includes(needle) || (t.location ?? '').toLowerCase().includes(needle),
  );
  return (
    <>
      <input class="search" type="search" placeholder={`Search ${league.name} teams`} value={q} onInput={(e) => setQ((e.target as HTMLInputElement).value)} aria-label={`Search ${league.name} teams`} style={{ marginBottom: 10 }} />
      {!result.data && result.meta.loading ? <div class="skel" style={{ height: 280 }} /> : null}
      {!result.data && result.meta.error ? <ErrorState error={result.meta.error} onRetry={result.refetch} what="teams" /> : null}
      {result.data ? (
        teams.length ? (
          <div class="list" style={{ maxHeight: 520, overflowY: 'auto' }}>
            {teams.slice(0, 300).map((t) => {
              const on = favs.has(t.key);
              return (
                <div key={t.key} class="list__item">
                  <TeamLogo team={t} size={30} />
                  <a class="list__main" href={teamHref(t.leagueId, t.id)}>
                    <div class="list__title">{t.displayName}</div>
                    <div class="list__sub">{t.abbreviation}</div>
                  </a>
                  <button class="star-btn" aria-pressed={on} aria-label={on ? `Remove ${t.displayName} from favorites` : `Add ${t.displayName} to favorites`} onClick={() => toggleFavoriteTeam(t)}>
                    <IconStar filled={on} />
                  </button>
                </div>
              );
            })}
          </div>
        ) : (
          <Empty title="No matching teams" />
        )
      ) : null}
      {leagueId === 'ahl' ? <p class="help faint" style={{ fontSize: 13, margin: '8px 4px' }}>AHL teams come from TheSportsDB’s free tier (schedules and final scores only).</p> : null}
    </>
  );
}

export function FavoritesPage() {
  const s = settings.value;
  const leagueParam = pageRoute.value.params.get('l') ?? s.favoriteTeams[0]?.leagueId ?? 'nfl';
  const league = getLeague(leagueParam) ?? LEAGUES[0];
  return (
    <>
      <Section title="Your teams" sub="Shown first everywhere">
        {s.favoriteTeams.length ? (
          <div class="list">
            {s.favoriteTeams.map((t, i) => (
              <div key={t.key} class="list__item">
                <TeamLogo team={t} size={34} />
                <a class="list__main" href={teamHref(t.leagueId, t.id)}>
                  <div class="list__title">{t.displayName}</div>
                  <div class="list__sub">{getLeague(t.leagueId)?.fullName}</div>
                </a>
                <button class="icon-btn" aria-label={`Move ${t.displayName} up`} disabled={i === 0} onClick={() => moveFavoriteTeam(t.key, -1)}>
                  <IconUp />
                </button>
                <button class="icon-btn" aria-label={`Move ${t.displayName} down`} disabled={i === s.favoriteTeams.length - 1} onClick={() => moveFavoriteTeam(t.key, 1)}>
                  <IconDown />
                </button>
                <button class="star-btn" aria-pressed="true" aria-label={`Remove ${t.displayName} from favorites`} onClick={() => toggleFavoriteTeam(t)}>
                  <IconStar filled />
                </button>
              </div>
            ))}
          </div>
        ) : (
          <Empty title="No favorite teams">Add some below.</Empty>
        )}
      </Section>

      <Section title="Add teams">
        <div class="toolbar">
          <LeagueChips value={league.id} includeFavorites={false} onChange={(id) => setParams({ l: id })} />
        </div>
        <TeamPicker key={league.id} leagueId={league.id} />
      </Section>

      <Section title="Your leagues" sub="Used for Scores, Home and News">
        <div class="chips" style={{ flexWrap: 'wrap' }}>
          {LEAGUES.map((l) => (
            <button key={l.id} class="chip" aria-pressed={s.favoriteLeagues.includes(l.id)} onClick={() => toggleFavoriteLeague(l.id)}>
              {s.favoriteLeagues.includes(l.id) ? '✓ ' : ''}
              {l.fullName}
            </button>
          ))}
        </div>
      </Section>
    </>
  );
}
