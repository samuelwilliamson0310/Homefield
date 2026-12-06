import type { ComponentChildren } from 'preact';
import { getLeague } from './config/leagues';
import { appOnline } from './data/query';
import { href, navigate, route } from './lib/router';
import { applyUpdate, updateReady } from './pwa';
import { settings, updateSettings } from './state/settings';
import { BrandMark, IconChevronLeft, IconHome, IconNews, IconScores, IconSettings, IconStandings, IconStar, IconWifiOff } from './ui/icons';
import { Empty } from './ui/components/States';
import { FavoritesPage } from './ui/pages/Favorites';
import { GamePage } from './ui/pages/Game';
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

/** Which nav tab a route belongs to (game/team pages keep the tab you came from highlighted as Scores). */
function sectionOf(seg: string | undefined): string {
  if (!seg) return 'home';
  if (seg === 'game' || seg === 'team') return 'scores';
  return seg;
}

function titleFor(segments: string[]): string {
  const [page, a] = segments;
  switch (page) {
    case undefined:
      return APP_NAME;
    case 'scores':
      return 'Scores';
    case 'standings':
      return 'Standings';
    case 'news':
      return 'News';
    case 'favorites':
      return 'Favorites';
    case 'settings':
      return 'Settings';
    case 'game':
      return getLeague(a)?.name ? `${getLeague(a)!.name} Game` : 'Game';
    case 'team':
      return getLeague(a)?.name ?? 'Team';
    default:
      return APP_NAME;
  }
}

/** In-app navigations this session, so Back never leaves the app on a cold deep link. */
let inAppSteps = 0;
if (typeof window !== 'undefined') window.addEventListener('hashchange', () => inAppSteps++);

function goBack() {
  if (inAppSteps > 0) {
    inAppSteps -= 2; // history.back() itself fires a hashchange
    history.back();
  } else {
    navigate('/');
  }
}

function Page() {
  const [page, a, b] = route.value.segments;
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
    case 'game':
      return a && b ? <GamePage key={`${a}:${b}`} leagueId={a} gameId={b} /> : <NotFound />;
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
          <button class="btn btn--sm" style={{ marginLeft: 'auto' }} onClick={() => updateSettings({ demoMode: false })}>
            Use live data
          </button>
        </div>
      ) : null}
      {updateReady.value ? (
        <div class="banner banner--update" role="status">
          <span>A new version of {APP_NAME} is ready.</span>
          <button class="btn btn--sm btn--primary" style={{ marginLeft: 'auto' }} onClick={applyUpdate}>
            Update
          </button>
        </div>
      ) : null}
    </>
  );
}

export function App() {
  const segments = route.value.segments;
  const section = sectionOf(segments[0]);
  const detail = segments[0] === 'game' || segments[0] === 'team';
  const title = titleFor(segments);
  if (typeof document !== 'undefined') document.title = title === APP_NAME ? APP_NAME : `${title} · ${APP_NAME}`;

  return (
    <div class="app">
      <a class="sr-only" href="#main">
        Skip to content
      </a>
      <nav class="sidenav" aria-label="Primary">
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

      <header class="topbar">
        {detail ? (
          <button class="icon-btn" onClick={goBack} aria-label="Back" style={{ marginLeft: -10 }}>
            <IconChevronLeft />
          </button>
        ) : null}
        <h1 class="topbar__title">
          {!detail ? <BrandMark class="brandmark" aria-hidden /> : null}
          {title}
        </h1>
        {section !== 'settings' ? (
          <a class="icon-btn" href={href('/settings')} aria-label="Settings">
            <IconSettings />
          </a>
        ) : null}
      </header>

      <main class="main" id="main" key={segments.join('/')}>
        <Banners />
        <Page />
        <p class="attrib">
          Scores and news: ESPN public data (unofficial) · AHL: TheSportsDB (delayed). {APP_NAME} is a personal, non-commercial app and isn’t affiliated with any league or
          provider.
        </p>
      </main>

      <nav class="bottomnav" aria-label="Primary">
        {NAV.map((n) => (
          <a key={n.id} class="navitem" href={href(n.path)} aria-current={section === n.id ? 'page' : undefined}>
            {n.icon({ 'aria-hidden': true })}
            <span>{n.label}</span>
          </a>
        ))}
      </nav>
    </div>
  );
}
