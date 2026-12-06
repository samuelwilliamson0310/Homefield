/**
 * ESPN's image CDN can resize on the fly (`/combiner/i?img=...&w=&h=`), which cuts a
 * team logo from ~38 KB to ~4 KB. Resized images keep CORS headers, so the service
 * worker can cache them without opaque-response overhead.
 */
const ESPN_CDN = /^https:\/\/a\.espncdn\.com(\/(?:i|photo)\/[^?]+)$/;

export function sizedImage(url: string | undefined, width: number, height = width): string | undefined {
  if (!url) return undefined;
  const m = url.match(ESPN_CDN);
  if (m) return `https://a.espncdn.com/combiner/i?img=${m[1]}&w=${width}&h=${height}`;
  return url;
}

/** True when the image host sends CORS headers (lets us request it in CORS mode). */
export function isCorsImage(url: string | undefined): boolean {
  return !!url && url.startsWith('https://a.espncdn.com/');
}
