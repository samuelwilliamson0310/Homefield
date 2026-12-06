import { useEffect, useState } from 'preact/hooks';
import type { Freshness } from '../../domain/types';
import type { QueryMeta } from '../../data/query';
import { getProvider } from '../../providers/registry';
import { formatDuration, relativeAge } from '../../lib/time';
import { ProviderError } from '../../providers/types';

/** Re-render periodically so "12s ago" stays truthful. */
export function useTick(ms = 5000): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

const LABEL: Record<Freshness, string> = {
  live: 'Updated',
  delayed: 'Delayed source',
  cached: 'Cached',
  unavailable: 'Unavailable',
  demo: 'Demo data',
};

export function errorText(err: unknown): string {
  if (err instanceof ProviderError) {
    switch (err.kind) {
      case 'offline':
        return 'You are offline';
      case 'rateLimited':
        return 'Provider rate limit reached; waiting before retrying';
      case 'timeout':
        return 'The provider took too long to respond';
      case 'network':
        return 'Could not reach the provider';
      case 'unsupported':
        return err.message;
      case 'http':
        return err.status === 404 ? 'Not available from this provider' : `Provider error (${err.message})`;
      default:
        return err.message;
    }
  }
  return err instanceof Error ? err.message : 'Something went wrong';
}

export function FreshnessBadge({ freshness, meta, hasData }: { freshness: Freshness; meta: QueryMeta; hasData: boolean }) {
  const now = useTick(5000);
  if (!hasData && meta.loading) return <span class="fresh fresh--loading">Loading…</span>;
  if (!hasData && !meta.error) return null;
  const provider = meta.providerId ? getProvider(meta.providerId) : undefined;
  const age = meta.fetchedAt ? relativeAge(meta.fetchedAt, now) : '';
  const text =
    freshness === 'live'
      ? `${LABEL.live} ${age}`
      : freshness === 'cached'
        ? `${LABEL.cached}${age ? ` · ${age}` : ''}`
        : freshness === 'delayed'
          ? `${LABEL.delayed}${age ? ` · ${age}` : ''}`
          : LABEL[freshness];
  const details = [
    provider ? `Source: ${provider.name}` : undefined,
    meta.fetchedAt ? `Fetched: ${new Date(meta.fetchedAt).toLocaleTimeString()}` : undefined,
    Number.isFinite(meta.intervalMs) ? `Refreshing every ${formatDuration(meta.intervalMs)}` : 'Not refreshing (no live or upcoming games)',
    meta.error ? `Last attempt failed: ${errorText(meta.error)}` : undefined,
    freshness === 'cached' ? 'Showing saved data until the provider responds' : undefined,
    freshness === 'delayed' ? 'This provider publishes results after games end' : undefined,
  ]
    .filter(Boolean)
    .join('\n');
  return (
    <span class={`fresh fresh--${freshness}`} title={details} aria-label={`${text}. ${details.replace(/\n/g, '. ')}`} role="status">
      {meta.loading && hasData ? `${text} · refreshing` : text}
    </span>
  );
}
