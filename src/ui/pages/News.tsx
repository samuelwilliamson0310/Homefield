import { getLeague, LEAGUES } from '../../config/leagues';
import type { NewsItem } from '../../domain/types';
import { useNewsMany, type NewsParams } from '../../data/hooks';
import { providerChain } from '../../providers/registry';
import { pageRoute, setParams } from '../../lib/router';
import { settings } from '../../state/settings';
import { FreshnessBadge } from '../components/Freshness';
import { NewsCard } from '../components/NewsCard';
import { Empty, ErrorState, SkeletonCards } from '../components/States';

export function NewsPage() {
  const s = settings.value;
  const filter = pageRoute.value.params.get('f') ?? 'mine';
  const team = s.favoriteTeams.find((t) => t.key === filter);
  const league = getLeague(filter);

  let requests: NewsParams[];
  if (team) requests = [{ leagueId: team.leagueId, teamId: team.id, limit: 20 }];
  else if (league) requests = [{ leagueId: league.id, limit: 20 }];
  else if (filter === 'top') requests = [{ top: true, limit: 20 }];
  else
    requests = [
      ...s.favoriteTeams.map((t) => ({ leagueId: t.leagueId, teamId: t.id, limit: 10 })),
      ...s.favoriteLeagues.map((id) => ({ leagueId: id, limit: 10 })),
    ];
  const results = useNewsMany(requests);
  const seen = new Set<string>();
  const items: NewsItem[] = results
    .flatMap((r) => r.data ?? [])
    .filter((n) => (seen.has(n.url) ? false : (seen.add(n.url), true)))
    .sort((a, b) => b.published.localeCompare(a.published));
  const loading = results.some((r) => !r.data && r.meta.loading);
  const failed = results.find((r) => !r.data && r.meta.error);
  const first = results.find((r) => r.data);
  const newsLeagues = LEAGUES.filter((l) => providerChain(l, 'news').length);

  return (
    <>
      <div class="toolbar">
        <div class="chips" role="toolbar" aria-label="News filter">
          <button class="chip" aria-pressed={filter === 'mine'} onClick={() => setParams({ f: undefined })}>
            For you
          </button>
          <button class="chip" aria-pressed={filter === 'top'} onClick={() => setParams({ f: 'top' })}>
            Top stories
          </button>
          {s.favoriteTeams.map((t) => (
            <button key={t.key} class="chip" aria-pressed={filter === t.key} onClick={() => setParams({ f: t.key })}>
              {t.shortName}
            </button>
          ))}
          {newsLeagues.map((l) => (
            <button key={l.id} class="chip" aria-pressed={filter === l.id} onClick={() => setParams({ f: l.id })}>
              {l.name}
            </button>
          ))}
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span class="faint" style={{ fontSize: 13 }}>
            {items.length ? `${items.length} articles` : ''}
          </span>
          {first ? <FreshnessBadge freshness={first.freshness} meta={first.meta} hasData /> : null}
        </div>
      </div>
      {loading && !items.length ? (
        <SkeletonCards count={6} height={92} />
      ) : failed && !items.length ? (
        <ErrorState error={failed.meta.error} onRetry={failed.refetch} what="news" />
      ) : items.length ? (
        <div class="newslist">
          {items.map((n, i) => (
            <NewsCard key={n.url} item={n} feature={i === 0} />
          ))}
        </div>
      ) : (
        <Empty title="No articles">{league && !providerChain(league, 'news').length ? `No enabled provider offers ${league.name} news.` : 'Try another filter.'}</Empty>
      )}
      <p class="attrib">Headlines, summaries and images are provided by ESPN and link to the original articles on espn.com.</p>
    </>
  );
}
