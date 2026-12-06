import type { LeagueDef } from '../config/leagues';
import type { DataCategory } from '../domain/types';
import { settings } from '../state/settings';
import { demoProvider, DEMO_ID } from './demo';
import { espnProvider } from './espn';
import { theSportsDbProvider } from './thesportsdb';
import { ProviderError, type SportsDataProvider } from './types';

/**
 * All known providers. To add one (API-Sports, an official league feed, an RSS
 * reader), implement `SportsDataProvider`, add it here, and add its identifiers
 * to the leagues it covers in config/leagues.ts.
 */
export const PROVIDERS: SportsDataProvider[] = [espnProvider, theSportsDbProvider, demoProvider];

const byId = new Map(PROVIDERS.map((p) => [p.id, p]));

export function getProvider(id: string): SportsDataProvider | undefined {
  return byId.get(id);
}

/**
 * Ordered providers to try for a league + category:
 *   1. the user's explicit choice (Settings > Data providers),
 *   2. the league's preferred order,
 *   3. any other enabled provider that supports it (backup).
 * Demo data is used only when Demo mode is on, and then exclusively.
 */
export function providerChain(league: LeagueDef | undefined, category: DataCategory): SportsDataProvider[] {
  const s = settings.value;
  if (s.demoMode) return demoProvider.supports(league, category) ? [demoProvider] : [];
  const order: string[] = [];
  const pref = (league && s.providerPrefs[league.id]?.[category]) || s.providerPrefs['*']?.[category];
  if (pref) order.push(pref);
  for (const id of league?.providerOrder ?? ['espn']) if (!order.includes(id)) order.push(id);
  for (const p of PROVIDERS) if (p.id !== DEMO_ID && !order.includes(p.id)) order.push(p.id);
  return order
    .map((id) => byId.get(id))
    .filter((p): p is SportsDataProvider => !!p && p.id !== DEMO_ID && !s.disabledProviders.includes(p.id) && p.supports(league, category));
}

export function supportsCategory(league: LeagueDef | undefined, category: DataCategory): boolean {
  return providerChain(league, category).length > 0;
}

/**
 * Run `fn` against each provider in the chain until one succeeds. Returns the
 * data plus the id of the provider that produced it, so the UI can attribute it.
 */
export async function withProviders<T>(
  league: LeagueDef | undefined,
  category: DataCategory,
  fn: (provider: SportsDataProvider) => Promise<T> | undefined,
): Promise<{ data: T; providerId: string }> {
  const chain = providerChain(league, category);
  if (!chain.length) {
    throw new ProviderError('none', 'unsupported', `No enabled provider offers ${category}${league ? ` for ${league.name}` : ''}`);
  }
  let lastError: unknown;
  for (const provider of chain) {
    try {
      const result = fn(provider);
      if (result === undefined) continue;
      return { data: await result, providerId: provider.id };
    } catch (err) {
      lastError = err;
      if (err instanceof ProviderError && err.kind === 'aborted') throw err;
    }
  }
  throw lastError ?? new ProviderError('none', 'unsupported', `No provider could supply ${category}`);
}
