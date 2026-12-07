import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { getLeague } from './config/leagues';
import { appOnline } from './data/query';
import { goBack, href, isSheetRoute, pageRoute, route, type Route } from './lib/router';
import { applyUpdate, updateReady } from './pwa';
import { settings, updateSettings } from './state/settings';
import { LargeTitle } from './ui/components/Chrome';
import { Empty } from './ui/components/States';
import { GameSheet } from './ui/GameSheet';
import { BrandMark, IconChevronLeft, IconHome, IconNews, IconScores, IconSettings, IconStandings, IconStar, IconWifiOff } from './ui/icons';
import { FavoritesPage } from './ui/pages/Favorites';
import { HomePage } from './ui/pages/Home';
import { NewsPage } from './ui/pages/News';
import { ScoresPage } from './ui/pages/Scores';
import { SettingsPage } from './ui/pages/Settings';
import { StandingsPage } from './ui/pages/Standings';
import { TeamPage } from './ui/pages/Team';

export const APP_NAME = 'Homefield';

interface NavDef {
  id: string;
  label: string;
  path: string;
  icon: (p: { 'aria-hidden'?: boolean }) => ComponentChildren;
}

const NAV: NavDef[] = [
  { id: 'home', label: 'Home', path: '/', icon: IconHome },
  { id: 'scores', label: 'Scores', path: '/scores', icon: IconScores },
  { id: 'standings', label: 'Standings', path: '/standings', icon: IconStandings },
  { id: 'news', label: 'News', path: '/news', icon: IconNews },
  { id: 'favorites', label: 'Favorites', path: '/favorites', icon: (p) => <IconStar {...p} /> },
];

/** Tab-level pages get an iOS large title; Home draws its own (with the feed menu). */
const LARGE_TITLES: Record<string, string> = {
  scores: 'Scores',
  standings: 'Standings',
  news: 'News',
  favorites: 'Favorites',
  settings: 'Settings',
};

function sectionOf(seg: string | undefined): string {
  if (!seg) return 'home';
  if (seg === 'team') return 'scores';
  return seg;
}

function compactTitle(r: Route): string {
  const [page, a] = r.segments;
  if (!page) {
    const f = r.params.get('f');
    return getLeague(f ?? '')?.name ?? (f === 'teams' ? 'My Teams' : 'My Scoreboard');
  }
  if (page === 'team') return getLeague(a)?.name ?? 'Team';
  return LARGE_TITLES[page] ?? APP_NAME;
}

/** Whether the page has scrolled far enough that the large title is gone (iOS shows the compact title then). */
function useScrolled(threshold = 44): boolean {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > threshold);
    on();
    window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, [threshold]);
  return scrolled;
}

function Page({ r }: { r: Route }) {
  const [page, a, b] = r.segments;
  switch (page) {
    case undefined:
      return <HomePage />;
    case 'scores':
      return <ScoresPage />;
    case 'standings':
      return <StandingsPage />;
    case 'news':
      return <NewsPage />;
    case 'favorites':
      return <FavoritesPage />;
    case 'settings':
      return <SettingsPage />;
    case 'team':
      return a && b ? <TeamPage key={`${a}:${b}`} leagueId={a} teamId={b} /> : <NotFound />;
    default:
      return <NotFound />;
  }
}

function NotFound() {
  return (
    <Empty title="Page not found">
      <a class="btn btn--sm" href={href('/')} style={{ marginTop: 6 }}>
        Go home
      </a>
    </Empty>
  );
}

function Banners() {
  const s = settings.value;
  return (
    <>
      {!appOnline.value ? (
        <div class="banner banner--offline" role="status">
          <IconWifiOff width={18} height={18} aria-hidden /> You’re offline. Showing saved data; refreshing resumes when you reconnect.
        </div>
      ) : null}
      {s.demoMode ? (
        <div class="banner banner--demo" role="status">
          <span>
            <b>Demo mode.</b> Teams and scores are fictional sample data, not real results.
          </span>
          <button class="btn btn--sm" onClick={() => updateSettings({ demoMode: false })}>
            Use live data
          </button>
        </div>
      ) : null}
      {updateReady.value ? (
        <div class="banner banner--update" role="status">
          <span>A new version of {APP_NAME} is ready.</span>
          <button class="btn btn--sm btn--primary" onClick={applyUpdate}>
            Update
          </button>
        </div>
      ) : null}
    </>
  );
}

export function App() {
  const page = pageRoute.value;
  const current = route.value;
  const sheet = isSheetRoute(current) && current.segments[1] && current.segments[2] ? { leagueId: current.segments[1], gameId: current.segments[2] } : undefined;
  const pageId = page.segments[0];
  const section = sectionOf(pageId);
  const isTeam = pageId === 'team';
  const large = pageId ? LARGE_TITLES[pageId] : undefined;
  const hasLargeTitle = !pageId || !!large;
  const scrolled = useScrolled(isTeam ? 120 : 44);
  const title = compactTitle(page);
  const pageKey = page.segments.join('/');

  useEffect(() => {
    document.title = sheet ? `Game · ${APP_NAME}` : !pageId ? APP_NAME : `${title} · ${APP_NAME}`;
  }, [title, pageId, !!sheet]);

  return (
    <div class="app">
      <a class="sr-only" href="#main">
        Skip to content
      </a>
      <nav class="sidenav" aria-label="Primary" inert={!!sheet}>
        <div class="sidenav__brand">
          <BrandMark class="brandmark" aria-hidden /> {APP_NAME}
        </div>
        {NAV.map((n) => (
          <a key={n.id} class="navitem" href={href(n.path)} aria-current={section === n.id ? 'page' : undefined}>
            {n.icon({ 'aria-hidden': true })}
            <span>{n.label}</span>
          </a>
        ))}
        <div class="sidenav__spacer" />
        <a class="navitem" href={href('/settings')} aria-current={section === 'settings' ? 'page' : undefined}>
          <IconSettings aria-hidden />
          <span>Settings</span>
        </a>
      </nav>

      <header class={`navbar ${scrolled || !hasLargeTitle ? 'is-scrolled' : ''} ${isTeam && !scrolled ? 'is-clear' : ''}`} inert={!!sheet}>
        <div class="navbar__side">
          {isTeam ? (
            <button class="navbar__back" onClick={goBack} aria-label="Back">
              <IconChevronLeft />
              <span>Back</span>
            </button>
          ) : null}
        </div>
        <div class="navbar__title" aria-hidden={hasLargeTitle && !scrolled}>
          {title}
        </div>
        <div class="navbar__side navbar__side--end">
          {section !== 'settings' ? (
            <a class="icon-btn" href={href('/settings')} aria-label="Settings">
              <IconSettings />
            </a>
          ) : null}
        </div>
      </header>

      <main class="main" id="main" key={pageKey} inert={!!sheet}>
        <Banners />
        {large ? <LargeTitle title={large} /> : null}
        <Page r={page} />
        <p class="attrib">
          Scores and news: ESPN public data (unofficial) · AHL: TheSportsDB (delayed). {APP_NAME} is a personal, non-commercial app and isn’t affiliated with any league or
          provider.
        </p>
      </main>

      <nav class="tabbar" aria-label="Primary" inert={!!sheet}>
        {NAV.map((n) => (
          <a key={n.id} class="navitem" href={href(n.path)} aria-current={section === n.id ? 'page' : undefined}>
            {n.icon({ 'aria-hidden': true })}
            <span>{n.label}</span>
          </a>
        ))}
      </nav>

      {sheet ? <GameSheet leagueId={sheet.leagueId} gameId={sheet.gameId} /> : null}
    </div>
  );
}
