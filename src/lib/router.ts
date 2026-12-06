import { signal } from '@preact/signals';

/**
 * Hash router: `#/scores?l=nfl&d=20261206`. Hash routing needs no server
 * rewrite rules, so the static build works on any host (ChatGPT Sites,
 * GitHub Pages, a CDN, or an iPhone home-screen launch).
 */
export interface Route {
  segments: string[];
  params: URLSearchParams;
  raw: string;
}

function parse(hash: string): Route {
  const raw = hash.replace(/^#/, '') || '/';
  const [path, query = ''] = raw.split('?');
  return {
    segments: path.split('/').filter(Boolean).map(decodeURIComponent),
    params: new URLSearchParams(query),
    raw,
  };
}

export const route = signal<Route>(parse(typeof location === 'undefined' ? '' : location.hash));

if (typeof window !== 'undefined') {
  window.addEventListener('hashchange', () => {
    const next = parse(location.hash);
    const pageChanged = next.segments.join('/') !== route.value.segments.join('/');
    route.value = next;
    if (pageChanged) window.scrollTo({ top: 0 });
  });
}

export function href(path: string, params?: Record<string, string | undefined>): string {
  const qs = params
    ? Object.entries(params)
        .filter(([, v]) => v !== undefined && v !== '')
        .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v as string)}`)
        .join('&')
    : '';
  return `#${path}${qs ? `?${qs}` : ''}`;
}

export function navigate(path: string, params?: Record<string, string | undefined>, replace = false): void {
  const target = href(path, params);
  if (replace) {
    history.replaceState(null, '', target);
    route.value = parse(target);
  } else {
    location.hash = target;
  }
}

/** Update query params on the current page without adding history entries. */
export function setParams(patch: Record<string, string | undefined>): void {
  const params = new URLSearchParams(route.value.params);
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined || v === '') params.delete(k);
    else params.set(k, v);
  }
  navigate(`/${route.value.segments.join('/')}`, Object.fromEntries(params), true);
}

export const gameHref = (leagueId: string, gameId: string) => href(`/game/${leagueId}/${gameId}`);
export const teamHref = (leagueId: string, teamId: string) => href(`/team/${leagueId}/${teamId}`);
