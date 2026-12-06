import type { NewsItem } from '../../domain/types';
import { getLeague } from '../../config/leagues';
import { isCorsImage, sizedImage } from '../../lib/images';
import { relativeAge } from '../../lib/time';
import { settings } from '../../state/settings';
import { useTick } from './Freshness';

export function NewsCard({ item, feature = false }: { item: NewsItem; feature?: boolean }) {
  const now = useTick(60_000);
  const teamNames = settings.value.favoriteTeams.filter((t) => item.teamKeys.includes(t.key)).map((t) => t.shortName);
  const tag = teamNames[0] ?? (item.leagueIds[0] ? getLeague(item.leagueIds[0])?.name : undefined);
  const img = item.imageUrl ? (feature ? sizedImage(item.imageUrl, 800, 450) : sizedImage(item.imageUrl, 224, 126)) : undefined;
  const demo = item.url === 'about:blank';
  const body = (
    <div class="news__body">
      <h3 class="news__title">{item.headline}</h3>
      {item.description && feature ? <p class="news__desc">{item.description}</p> : null}
      <div class="news__meta">
        {tag ? <span class="tag">{tag}</span> : null}
        <time dateTime={item.published}>{relativeAge(Date.parse(item.published), now)}</time>
        <span>{item.source}</span>
        {item.premium ? <span class="pill pill--warn">Subscriber</span> : null}
      </div>
    </div>
  );
  const image = img ? (
    <img class="news__img" src={img} alt="" loading="lazy" decoding="async" crossOrigin={isCorsImage(img) ? 'anonymous' : undefined} referrerpolicy="no-referrer" />
  ) : null;
  const cls = `news ${feature ? 'news--feature' : ''} ${img ? '' : 'news--noimg'}`;
  if (demo) {
    return (
      <div class={cls}>
        {feature ? image : null}
        {body}
        {!feature ? image : null}
      </div>
    );
  }
  return (
    <a class={cls} href={item.url} target="_blank" rel="noopener noreferrer" aria-label={`${item.headline} (opens ${item.source} in a new tab)`}>
      {feature ? image : null}
      {body}
      {!feature ? image : null}
    </a>
  );
}
