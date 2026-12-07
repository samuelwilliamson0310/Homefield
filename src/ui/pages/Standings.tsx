import { getLeague, LEAGUES, type LeagueDef } from '../../config/leagues';
import type { Standings, StandingsGroup, StandingsRow } from '../../domain/types';
import { useStandings } from '../../data/hooks';
import { providerChain } from '../../providers/registry';
import { pageRoute, setParams, teamHref } from '../../lib/router';
import { favoriteKeys, settings } from '../../state/settings';
import { FreshnessBadge } from '../components/Freshness';
import { Empty, ErrorState, SkeletonCards } from '../components/States';
import { TeamLogo } from '../components/TeamLogo';
import { LeagueChips } from './Scores';

function Table({ group, standings, league, conferenceView }: { group: StandingsGroup; standings: Standings; league: LeagueDef; conferenceView?: boolean }) {
  const favs = favoriteKeys.value;
  const cols = standings.columns;
  return (
    <div class="tablewrap" style={{ marginBlockEnd: '16px' }}>
      <table class="table">
        <caption>{group.name}</caption>
        <thead>
          <tr>
            <th scope="col">{conferenceView ? 'Seed · Team' : 'Team'}</th>
            {cols.map((c) => (
              <th key={c.key} scope="col" title={c.title}>
                <abbr title={c.title} style={{ textDecoration: 'none' }}>
                  {c.label}
                </abbr>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {group.rows.map((r, i) => {
            const pos = conferenceView ? (r.seed ?? i + 1) : league.sport === 'soccer' ? (r.rank ?? i + 1) : i + 1;
            const line = conferenceView && league.playoffLine && pos === league.playoffLine;
            const playIn = conferenceView && league.playInLine && pos === league.playInLine;
            return (
              <tr key={r.team.key} class={favs.has(r.team.key) ? 'is-fav' : ''} style={line || playIn ? { borderBottom: '2px solid var(--accent)' } : undefined}>
                <td class="teamcell" style={line ? { borderBottom: `2px solid var(--accent)` } : playIn ? { borderBottom: '2px dashed var(--warn)' } : undefined}>
                  <a href={teamHref(league.id, r.team.id)}>
                    {r.note?.color ? <i class="zone" style={{ background: r.note.color }} title={r.note.description} /> : null}
                    <span class="pos num">{pos}</span>
                    <TeamLogo team={r.team} size={22} />
                    <span>{r.team.shortName}</span>
                    {r.clincher ? <span class="clinch" title="Clinching/elimination marker from ESPN">{r.clincher}</span> : null}
                  </a>
                </td>
                {cols.map((c) => (
                  <td key={c.key} style={line ? { borderBottom: '2px solid var(--accent)' } : playIn ? { borderBottom: '2px dashed var(--warn)' } : undefined}>
                    {r.stats[c.key] ?? '–'}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Rows of every child group, ordered by the provider's playoff seed (falls back to provider order). */
function conferenceGroup(g: StandingsGroup): StandingsGroup {
  const rows: StandingsRow[] = (g.children ?? []).flatMap((c) => c.rows);
  const seeded = rows.every((r) => r.seed !== undefined);
  return { ...g, children: undefined, rows: seeded ? [...rows].sort((a, b) => (a.seed ?? 99) - (b.seed ?? 99)) : rows };
}

function NoteLegend({ groups }: { groups: StandingsGroup[] }) {
  const notes = new Map<string, string>();
  const walk = (gs: StandingsGroup[]) =>
    gs.forEach((g) => {
      g.rows.forEach((r) => r.note?.color && r.note.description && notes.set(r.note.description, r.note.color));
      if (g.children) walk(g.children);
    });
  walk(groups);
  if (!notes.size) return null;
  return (
    <div class="legend">
      {[...notes].map(([d, c]) => (
        <span key={d}>
          <i style={{ background: c }} />
          {d}
        </span>
      ))}
    </div>
  );
}

function hasClinchers(groups: StandingsGroup[]): boolean {
  return groups.some((g) => g.rows.some((r) => r.clincher) || (g.children ? hasClinchers(g.children) : false));
}

function LeagueStandings({ league }: { league: LeagueDef }) {
  const result = useStandings(league.id);
  const params = pageRoute.value.params;
  const view = params.get('v') ?? 'division';
  const conf = params.get('c');
  const { data, meta } = result;

  if (!providerChain(league, 'standings').length) {
    return <Empty title={`${league.name} standings aren’t available`}>No enabled provider offers {league.fullName} standings for free. Scores and schedules still work.</Empty>;
  }
  if (!data && meta.loading) return <SkeletonCards count={3} height={220} />;
  if (!data && meta.error) return <ErrorState error={meta.error} onRetry={result.refetch} what="standings" />;
  if (!data) return <SkeletonCards count={2} height={220} />;
  if (!data.groups.length) return <Empty title="No standings published yet" />;

  const hasDivisions = data.groups.some((g) => g.children?.length);
  // College: pick one conference (default: the conference of a favorite team).
  let groups = data.groups;
  let conferencePicker = null;
  if (league.college) {
    const favs = favoriteKeys.value;
    const containsFav = (g: StandingsGroup): boolean => g.rows.some((r) => favs.has(r.team.key)) || !!g.children?.some(containsFav);
    const selected = data.groups.find((g) => g.id === conf) ?? data.groups.find(containsFav) ?? data.groups[0];
    groups = [selected];
    conferencePicker = (
      <select class="select" aria-label="Conference" value={selected.id} onChange={(e) => setParams({ c: (e.target as HTMLSelectElement).value })}>
        {data.groups.map((g) => (
          <option key={g.id} value={g.id}>
            {g.name}
          </option>
        ))}
      </select>
    );
  }

  return (
    <>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, justifyContent: 'space-between', marginBottom: 12 }}>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          {conferencePicker}
          {hasDivisions && !league.college ? (
            <div class="segmented" role="group" aria-label="Standings view">
              <button aria-pressed={view === 'division'} onClick={() => setParams({ v: undefined })}>
                Division
              </button>
              <button aria-pressed={view === 'conference'} onClick={() => setParams({ v: 'conference' })}>
                {league.sport === 'baseball' ? 'League' : 'Conference'}
              </button>
            </div>
          ) : null}
          <span class="pill" title="Published standings as reported by the provider. No projections.">Official · {data.seasonLabel ?? ''}</span>
        </div>
        <FreshnessBadge freshness={result.freshness} meta={meta} hasData />
      </div>
      {groups.map((g) => {
        if (hasDivisions && view === 'conference' && !league.college) {
          return <Table key={g.id} group={conferenceGroup(g)} standings={data} league={league} conferenceView />;
        }
        return g.children?.length ? (
          <div key={g.id}>
            <h2 class="league-label" style={{ ['--league' as string]: league.accent }}>
              {g.name}
            </h2>
            {g.children.map((c) => (
              <Table key={c.id} group={c} standings={data} league={league} />
            ))}
          </div>
        ) : (
          <Table key={g.id} group={g} standings={data} league={league} />
        );
      })}
      <NoteLegend groups={groups} />
      {view === 'conference' && league.playoffLine ? (
        <div class="legend">
          <span>
            <i style={{ background: 'var(--accent)' }} />
            Playoff line (seeds 1–{league.playoffLine}, per ESPN’s seeding)
          </span>
          {league.playInLine ? (
            <span>
              <i style={{ background: 'var(--warn)' }} />
              Play-in (seeds {league.playoffLine + 1}–{league.playInLine})
            </span>
          ) : null}
        </div>
      ) : null}
      {hasClinchers(groups) ? <p class="legend">Letters beside a team are clinching or elimination markers supplied by ESPN.</p> : null}
    </>
  );
}

export function StandingsPage() {
  const s = settings.value;
  const param = pageRoute.value.params.get('l');
  const fallback = s.favoriteTeams[0]?.leagueId ?? s.favoriteLeagues[0] ?? 'nfl';
  const league = getLeague(param ?? fallback) ?? LEAGUES[0];
  return (
    <>
      <div class="toolbar">
        <LeagueChips value={league.id} includeFavorites={false} onChange={(id) => setParams({ l: id, v: undefined, c: undefined })} />
      </div>
      <LeagueStandings key={league.id} league={league} />
    </>
  );
}
