import { signal } from '@preact/signals';

/**
 * Hash router: `#/scores?l=nfl&d=20261206`. Hash routing needs no server
 * rewrite rules, so the static build works on any host (ChatGPT Sites,
 * GitHub Pages, a CDN, or an iPhone home-screen launch).
 *
 * Game routes (`#/game/{league}/{id}`) open as a sheet over the page they were
 * opened from. `pageRoute` is that underlying page: pages read their filters
 * from it, so the list behind a sheet keeps its state and scroll position.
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

export const isSheetRoute = (r: Route) => r.segments[0] === 'game';

const initial = parse(typeof location === 'undefined' ? '' : location.hash);
export const route = signal<Route>(initial);
export const pageRoute = signal<Route>(isSheetRoute(initial) ? parse('#/') : initial);
/** True when the open sheet was opened from a page in this session (so closing can go back). */
export const sheetOpenedInApp = signal(false);

function apply(next: Route): void {
  const prev = route.value;
  if (isSheetRoute(next)) {
    if (!isSheetRoute(prev)) sheetOpenedInApp.value = true;
  } else {
    if (next.segments.join('/') !== pageRoute.value.segments.join('/') && typeof window !== 'undefined') window.scrollTo({ top: 0 });
    pageRoute.value = next;
    sheetOpenedInApp.value = false;
  }
  route.value = next;
}

/*
 * Each history entry is stamped with its position in this app's history
 * (`hf`), so "Back" can tell whether there is an in-app page to return to,
 * even after a reload or when the app was opened on a deep link.
 */
type Stamp = { hf?: number } | null;
const stampOf = (): number | undefined => (history.state as Stamp)?.hf;
let lastIdx = 1;

if (typeof window !== 'undefined') {
  lastIdx = stampOf() ?? 1;
  if (stampOf() === undefined) history.replaceState({ hf: 1 }, '');
  window.addEventListener('hashchange', () => {
    const idx = stampOf();
    if (idx === undefined) {
      // A new entry (link or location.hash): it sits right after the one we came from.
      lastIdx += 1;
      history.replaceState({ hf: lastIdx }, '');
    } else {
      lastIdx = idx;
    }
    apply(parse(location.hash));
  });
}

/** True when going back stays inside the app. */
export function canGoBack(): boolean {
  return (stampOf() ?? 1) > 1;
}

/** Back within the app, or to Home when this is the first page. */
export function goBack(): void {
  if (canGoBack()) history.back();
  else navigate('/', undefined, true);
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
    history.replaceState(history.state, '', target);
    apply(parse(target));
  } else {
    location.hash = target;
  }
}

/** Update query params on the current page without adding history entries. */
export function setParams(patch: Record<string, string | undefined>): void {
  const params = new URLSearchParams(pageRoute.value.params);
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined || v === '') params.delete(k);
    else params.set(k, v);
  }
  navigate(`/${pageRoute.value.segments.join('/')}`, Object.fromEntries(params), true);
}

/** Close the game sheet: step back if it was opened in-app, otherwise show the page underneath. */
export function closeSheet(): void {
  if (!isSheetRoute(route.value)) return;
  if (sheetOpenedInApp.value) history.back();
  else navigate(`/${pageRoute.value.segments.join('/')}`, Object.fromEntries(pageRoute.value.params), true);
}

export const gameHref = (leagueId: string, gameId: string) => href(`/game/${leagueId}/${gameId}`);
export const teamHref = (leagueId: string, teamId: string) => href(`/team/${leagueId}/${teamId}`);
