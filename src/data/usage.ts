import { signal } from '@preact/signals';

/**
 * Per-provider request accounting for the Settings > Data usage panel.
 * Byte counts are the decoded JSON length (what the app processes); the bytes
 * on the wire are smaller because providers compress responses.
 */
export interface ProviderUsage {
  requests: number;
  failures: number;
  bytes: number;
  totalLatencyMs: number;
  lastSuccessAt?: number;
  lastFailureAt?: number;
}

export const usage = signal<Record<string, ProviderUsage>>({});
export const sessionStartedAt = Date.now();

export function recordUsage(providerId: string, bytes: number, ok: boolean, latencyMs = 0): void {
  const prev = usage.value[providerId] ?? { requests: 0, failures: 0, bytes: 0, totalLatencyMs: 0 };
  const next: ProviderUsage = {
    requests: prev.requests + 1,
    failures: prev.failures + (ok ? 0 : 1),
    bytes: prev.bytes + bytes,
    totalLatencyMs: prev.totalLatencyMs + latencyMs,
    lastSuccessAt: ok ? Date.now() : prev.lastSuccessAt,
    lastFailureAt: ok ? prev.lastFailureAt : Date.now(),
  };
  usage.value = { ...usage.value, [providerId]: next };
}

export function resetUsage(): void {
  usage.value = {};
}
