import { ProviderError, type RequestContext } from './types';
import { recordUsage } from '../data/usage';

const DEFAULT_TIMEOUT_MS = 12_000;

function parseRetryAfter(value: string | null): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : undefined;
}

/**
 * GET a JSON document with a timeout, typed errors and usage metering.
 *
 * Requests are plain GETs with no custom headers, so browsers send them as CORS
 * "simple requests" and only read responses the provider explicitly allows
 * (Access-Control-Allow-Origin). Nothing here attempts to work around a
 * provider's access controls.
 */
export async function getJson<T = unknown>(providerId: string, url: string, ctx: RequestContext = {}, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new ProviderError(providerId, 'offline', 'You appear to be offline');
  }
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  ctx.signal?.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => controller.abort(new DOMException('timeout', 'TimeoutError')), timeoutMs);
  const started = Date.now();
  let response: Response;
  try {
    response = await fetch(url, { signal: controller.signal, credentials: 'omit' });
  } catch (err) {
    recordUsage(providerId, 0, false);
    if (ctx.signal?.aborted) throw new ProviderError(providerId, 'aborted', 'Request cancelled');
    const isTimeout = controller.signal.aborted;
    throw new ProviderError(providerId, isTimeout ? 'timeout' : 'network', isTimeout ? `Timed out after ${timeoutMs / 1000}s` : 'Network request failed');
  } finally {
    clearTimeout(timer);
    ctx.signal?.removeEventListener('abort', onAbort);
  }

  if (response.status === 429) {
    recordUsage(providerId, 0, false);
    throw new ProviderError(providerId, 'rateLimited', 'Rate limited by provider', {
      status: 429,
      retryAfterMs: parseRetryAfter(response.headers.get('retry-after')) ?? 60_000,
    });
  }
  if (!response.ok) {
    recordUsage(providerId, 0, false);
    throw new ProviderError(providerId, 'http', `HTTP ${response.status}`, { status: response.status });
  }
  const text = await response.text();
  recordUsage(providerId, text.length, true, Date.now() - started);
  if (!text.trim()) throw new ProviderError(providerId, 'parse', 'Empty response');
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new ProviderError(providerId, 'parse', 'Response was not valid JSON');
  }
}

export function withParams(base: string, params: Record<string, string | number | undefined>): string {
  const entries = Object.entries(params).filter(([, v]) => v !== undefined && v !== '');
  if (!entries.length) return base;
  const qs = entries.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`).join('&');
  return `${base}${base.includes('?') ? '&' : '?'}${qs}`;
}
