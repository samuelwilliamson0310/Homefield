# Homefield

A personal, installable sports app: live scores, schedules, standings, game
centers and news for the teams you follow. Built for an iPhone home screen and
a desktop browser, with no ads, no accounts and **no running costs**.

Default favorites are the **Buffalo Bills** and **Georgia Bulldogs**. Add or
remove any team in 12 competitions: NFL, NCAA Football, NHL, AHL, MLB, NBA,
NCAA Men's and Women's Basketball, MLS, Premier League, UEFA Champions League
and the FIFA World Cup.

> **Status:** Phase 1 complete (architecture, navigation, ESPN integration,
> favorites, live scores, game center, standings, news, installable PWA), plus
> an iOS-style redesign. See [Design](#design) and
> [Development progress](#development-progress).

---

## Contents

- [Quick start](#quick-start)
- [Design](#design)
- [Architecture](#architecture)
- [Data sources](#data-sources)
- [Live updates and data usage](#live-updates-and-data-usage)
- [Deployment](#deployment)
- [Install on iPhone](#install-on-iphone)
- [Notifications](#notifications)
- [Testing](#testing)
- [Adding a league or a data provider](#adding-a-league-or-a-data-provider)
- [Known limitations](#known-limitations)
- [Development progress](#development-progress)

---

## Quick start

Requires Node.js 22.18 or newer.

```bash
npm install
```

```bash
npm run dev
```

Open the printed URL (default `http://localhost:5173`). The service worker only
runs in production builds; to try the installable/offline build locally:

```bash
npm run build
```

```bash
npm run preview
```

| Script | What it does |
| --- | --- |
| `npm run dev` | Development server with hot reload |
| `npm run build` | Type-check, then build the static site into `dist/` |
| `npm run preview` | Serve `dist/` on port 4173 |
| `npm test` | Unit tests against captured real payloads (offline, ~1 s) |
| `npm run test:live` | Checks the app's parsing against **current** ESPN data (network) |
| `npm run validate:endpoints` | Probes every endpoint for every league, writes [docs/ENDPOINTS.md](docs/ENDPOINTS.md) |
| `npm run e2e:smoke` | Browser test of every page on phone and desktop viewports (see [Testing](#testing)) |
| `npm run capture:fixtures` | Refreshes the payloads in `tests/fixtures/` |
| `npm run icons` | Re-renders the PNG app icons from the SVG mark |

Behind an HTTP proxy, Node's `fetch` needs `NODE_USE_ENV_PROXY=1` in front of
the network scripts.

---

## Design

The interface follows the conventions of iOS sports and system apps, so it
feels at home when installed on an iPhone. It's an original implementation:
it uses the platform's system font and no Apple artwork, icons, fonts or
names.

- **True black, grouped cards.** Black background (`#000`) with `#1c1c1e`
  cards in dark mode; `#f2f2f7` with white cards in light mode. Inset
  grouped lists with hairline separators and the standard system colors
  (blue for actions, red for live, green for switches).
- **Large titles.** Each tab opens with a 34 pt title. A translucent bar with
  a compact title fades in once the large title scrolls away.
- **Scoreboard home.** The title is a pull-down menu (My Scoreboard, My
  Teams or any single league). A segmented control switches between
  Yesterday, Today and Upcoming. Favorite teams sit in a row of logo bubbles
  with a red ring while they're playing.
- **Face-off score cards.** Away team, score, status, score, home team, with
  a faint wash of each team's color. Losing scores are dimmed. A strip below
  shows down and distance, or bases and count, plus the last play.
- **Game details as a sheet.** Tapping a game slides a card up over the list.
  Swipe down, press Esc or tap ✕ to dismiss it. Swipe sideways or use ← → to
  step through the other games in the list you came from ("3 of 14"). The
  list stays mounted underneath, so closing returns you to the same scroll
  position. A shared game link opens the sheet over Home. On desktop the
  sheet is a centered panel.
- **Team-color game header.** A gradient from the away team's color to the
  home team's color, with the score, period and clock. Live football adds a
  **drive tracker**: field position, line to gain, direction, red zone and
  each team's timeouts. Live baseball shows bases, count and outs.
- **Navigation.** Five tabs at the bottom on a phone (Home, Scores, Standings,
  News, Favorites) with a translucent tab bar; a sidebar on desktop.
  Settings is the gear in the top bar. The tab bar was kept from the original
  spec. It could be reduced to a single scoreboard screen if you'd prefer.
- **Motion** is short and springy (sheet, segmented thumb, menus) and turns
  off with the system's Reduce Motion setting.

Design tokens and components are in `src/styles/app.css`. Page chrome
(large title, segmented control, title menu) is in
`src/ui/components/Chrome.tsx`; the sheet is `src/ui/GameSheet.tsx`.

---

## Architecture

A static single-page app. There is no backend: the browser requests public
sports data directly from providers that allow cross-origin reads, caches it,
and refreshes it on a schedule that depends on what is happening.

```
                       ┌──────────────────────── browser / installed PWA ───────────────────────┐
  site.api.espn.com ◀──┤  providers/espn  ─┐                                                      │
  sports.core.api…  ◀──┤                   ├─▶ normalized model ─▶ query cache ─▶ hooks ─▶ pages │
  now.core.api…     ◀──┤  providers/       │   (domain/types.ts)   (dedupe, schedule,            │
  thesportsdb.com   ◀──┤   thesportsdb    ─┘                        backoff, IndexedDB)           │
                       │  providers/demo  (fictional data, only in Demo mode)                     │
  a.espncdn.com     ◀──┤  logos & photos ◀── service worker image cache                           │
                       └──────────────────────────────────────────────────────────────────────────┘
```

**Stack:** [Preact](https://preactjs.com) + [@preact/signals](https://github.com/preactjs/signals),
TypeScript, Vite, Vitest. The production bundle is about 46 KB of gzipped
JavaScript plus 6 KB of CSS. Hash routing (`#/scores?l=nfl`) means any static
host works with no rewrite rules, including a home-screen launch.

| Folder | Role |
| --- | --- |
| `src/domain/types.ts` | Provider-independent data model (Game, Competitor, GameStatus, Standings, NewsItem, GameDetail…). UI code only sees these types. |
| `src/config/leagues.ts` | League registry: names, sport, schedule style (by day or by week), period names, and each provider's identifiers. |
| `src/providers/` | One adapter per provider implementing `SportsDataProvider`, plus `registry.ts`, which picks providers per league and data category and falls back to the next one on failure. |
| `src/data/query.ts` | Query engine: one shared request per key, subscriber-driven refresh intervals, exponential backoff with `Retry-After`, pause when hidden or offline, IndexedDB persistence for instant start-up, invalidation. |
| `src/data/refresh-policy.ts` | Decides how often each thing refreshes (live favorite, live, starting soon, upcoming, final). |
| `src/data/hooks.ts` | `useScoreboard`, `useLiveGame` (fast lane), `useGameDetail`, `useTeamSchedule`, `useStandings`, `useNews`, `useRankings`, `useTeams`. |
| `src/ui/` | Pages (Home, Scores, Team, Standings, News, Favorites, Settings), the game details sheet (`GameSheet.tsx` + `pages/Game.tsx`), components and icons. |
| `src/lib/router.ts` | Hash router. Game URLs open as a sheet over the page underneath (`pageRoute`), so the list keeps its state. |
| `src/sw/sw.js` | Service worker template; the build injects the file list and a content hash. |
| `src/state/settings.ts` | Settings persisted in `localStorage` (favorites, theme, time zone, refresh speeds, providers). |

### Honest data states

Every data view shows where its numbers came from and how old they are:

| Badge | Meaning |
| --- | --- |
| **Live** (green) | Fetched from a live provider during this session and refreshing on schedule |
| **Delayed** | From a provider that is not real time (AHL via TheSportsDB) |
| **Cached** | Saved data shown because the provider is unreachable, you're offline, or the app is in the background. Shows its age. |
| **Unavailable** | No data could be loaded; nothing is shown rather than guessing |
| **Demo** | Fictional sample data (only when Demo mode is switched on, with a banner on every page) |

Scores are never invented, interpolated or carried over from another source.
If no provider answers, the page says so.

---

## Data sources

All sources are free and need no API key.

### ESPN public JSON (primary, 11 competitions)

ESPN's site endpoints are **unofficial and undocumented**. They power ESPN's own
web pages, return `Access-Control-Allow-Origin: *`, and have no published terms
for third-party use, so Homefield treats them as best-effort for personal,
non-commercial viewing: requests are cached, deduplicated and rate-limited,
articles open on espn.com, and the app keeps working (with labeled cached data)
if they change or disappear.

Each endpoint was verified for every league rather than assumed;
[docs/ENDPOINTS.md](docs/ENDPOINTS.md) has the latest matrix (86 of 86 checks
passed on 2026-12-06).

| Data | Endpoint (`{path}` e.g. `football/nfl`) |
| --- | --- |
| Scoreboard (scores, clocks, status, records, TV) | `site.api.espn.com/apis/site/v2/sports/{path}/scoreboard?dates=YYYYMMDD` or `?seasontype=2&week=13` |
| Live status + score (10 s fast lane, ~1 KB) | `sports.core.api.espn.com/v2/sports/{sport}/leagues/{league}/events/{id}/competitions/{id}/status` and `/competitors/{teamId}/score` |
| Game center (box score, plays, leaders, win probability) | `site.api.espn.com/apis/site/v2/sports/{path}/summary?event={id}` |
| Team schedule, record, standing summary | `site.api.espn.com/apis/site/v2/sports/{path}/teams/{id}/schedule` |
| Team list (all teams, colors) | `sports.core.api.espn.com/v3/sports/{path}/teams?limit=1000` |
| Standings | `site.api.espn.com/apis/v2/sports/{path}/standings` |
| College rankings (CFP, AP, Coaches) | `site.api.espn.com/apis/site/v2/sports/{path}/rankings` |
| League / team news | `site.api.espn.com/apis/site/v2/sports/{path}/news?team={id}` |
| Top headlines (all sports) | `now.core.api.espn.com/v1/sports/news` |
| Logos and photos (resized by the CDN) | `a.espncdn.com/combiner/i?img=/i/teamlogos/…&w=&h=` |

**Not used, on purpose:** ESPN's `site.api…/teams` and `site.api…/teams/{id}`
send no CORS header, so a browser may not read them. Instead of routing around
that with a proxy, the app uses the v3 team list and the team schedule
endpoint, which do allow it.

### League coverage

| League | Provider | Scores | Live clock | Game center | Standings | Team schedule | News | Rankings |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| NFL | ESPN | ✅ | ✅ | ✅ | ✅ divisions + conference seeds | ✅ | ✅ | – |
| NCAA Football (FBS) | ESPN | ✅ | ✅ | ✅ | ✅ conferences | ✅ | ✅ | ✅ CFP, AP, Coaches |
| NHL | ESPN | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | – |
| **AHL** | **TheSportsDB** | ✅ results and schedule, **delayed** | ❌ | ❌ | ❌ | ❌ | ❌ | – |
| MLB | ESPN | ✅ | ✅ (count, outs, bases) | ✅ | ✅ | ✅ | ✅ | – |
| NBA | ESPN | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | – |
| NCAA Men's Basketball (D-I) | ESPN | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ AP, Coaches |
| NCAA Women's Basketball (D-I) | ESPN | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ AP, Coaches |
| MLS | ESPN | ✅ | ✅ | ✅ timeline + team stats | ✅ | ✅ | ✅ | – |
| Premier League | ESPN | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | – |
| UEFA Champions League | ESPN | ✅ | ✅ | ✅ | ✅ league phase | ✅ | ✅ | – |
| FIFA World Cup | ESPN | ✅ | ✅ | ✅ | ✅ groups | ✅ | ✅ | – |

### TheSportsDB (AHL)

ESPN does not cover the AHL. The free tier of [TheSportsDB](https://www.thesportsdb.com)
(public test key `123`, 30 requests/minute, CORS-enabled) provides AHL
schedules and final scores. It has **no live scores** on the free tier, so AHL
games are labeled **Delayed** and show only scheduled/final states. The AHL team
list (31 teams) is built from TheSportsDB's own schedule data by
`scripts/build-ahl-teams.mjs`, because the free tier's team lookup is limited.

### Demo data

Settings → Data providers → **Demo mode** swaps every provider for fictional teams and
scores, with a banner on every page. It exists for trying the interface when
providers are unreachable. It is off by default and never mixed with real data
(cached data is keyed by provider, so demo results can't appear in real views).

---

## Live updates and data usage

Refresh speed is set in **Settings → Live updates**. The default ("Real-time")
matches the requested policy:

| Situation | Real-time (default) | Balanced | Data saver |
| --- | --- | --- | --- |
| Your team is playing | 10 s | 20 s | 60 s |
| Other live games | 30 s | 60 s | 2 min |
| A game starts within the hour | 5 min | 10 min | 15 min |
| Only upcoming games | 30 min | 60 min | 2 h |
| Final and confirmed | stops | stops | stops |
| Standings | after a game ends | after a game ends | after a game ends |
| News | 15 min | 30 min | 60 min |

How the request volume stays low:

- **Fast lane for favorites.** A favorite's live game refreshes every 10 s from
  three tiny core-API documents (~1 KB total) instead of the full scoreboard
  (~150 KB): about 0.3 MB/hour instead of ~6.7 MB/hour. A period change or the
  final whistle triggers one full scoreboard refresh.
- **Shared requests.** Every component asking for the same data shares one
  request and one timer.
- **Event-driven invalidation.** When a game goes final, that league's
  standings, rankings and the teams' schedules are refreshed once; otherwise
  they are not polled.
- **Backoff.** Failures retry after 5 s, 10 s, 20 s… up to 5 minutes, with
  jitter, honoring `Retry-After` on HTTP 429.
- **Background pause.** Nothing refreshes while the app is hidden or offline
  (optional "Keep updating in the background" switch). Returning to the app
  refreshes whatever is stale.
- **Instant start.** The last good copy of each view is saved in IndexedDB and
  shown immediately (labeled **Cached** with its age) while fresh data loads.
- **Small images.** Logos are requested at display size from ESPN's image
  resizer (~4 KB instead of ~38 KB) and cached by the service worker.

Settings → Data usage shows requests and bytes per provider for this session.

---

## Deployment

The build output (`dist/`) is a plain static site: HTML, one JS file, one CSS
file, icons, a web manifest and a service worker. It needs no server code, no
database, no storage and no secrets, and it uses relative paths, so it works at
a domain root or in a subfolder.

```bash
npm run build
```

### ChatGPT Sites

Findings when this was checked (December 2026, from OpenAI's documentation;
re-check before relying on them):

- Sites can host a compatible local project or a static build. Upload or
  connect the contents of `dist/`.
- Pricing: hosting is free through **January 31, 2027**. From **February 1, 2027**,
  usage above the plan allowance is charged in credits (Plus includes 125
  credits per month). A site with no storage uses no storage credits, and
  traffic is billed per 100,000 requests to the site.
- Homefield's traffic to the site itself is only the app shell. After the first
  visit the service worker serves it from the device, and all sports data goes
  from the browser directly to the providers, not through the site. Personal
  use is a few hundred site requests a month, far inside any allowance, so the
  expected cost is **$0**. Do not enable paid add-ons for this app; it needs
  none.
- Sites offers storage, secrets and scheduled agent automations, but no
  documented web push or always-on background workers (see
  [Notifications](#notifications)).

### Any other static host (also $0)

GitHub Pages, Cloudflare Pages and Netlify's free tiers all work unchanged:
publish `dist/`. The included GitHub Actions workflow (`.github/workflows/ci.yml`)
runs the tests, builds the site and uploads `dist/` as an artifact on every
push; publishing it is not automatic.

### Updates

Each build gets a content hash. Installed copies download a new version in the
background and show an **Update** banner; tapping it switches over. Nothing
updates mid-game without your say-so.

---

## Install on iPhone

1. Open the site in **Safari**.
2. Tap **Share** → **Add to Home Screen**.
3. Launch Homefield from the home screen: it opens full screen, uses the safe
   areas around the notch and home indicator, and loads offline with your last
   data.

Settings → Offline & cache shows whether the app is installed, and About shows
the version.

---

## Notifications

Choose alerts for any favorite team in **Settings → Game alerts**, or tap
**Notify me** on a game. While Homefield is open, alerts appear in the app.

For alerts on the Lock Screen while Homefield is closed, tap **Turn on phone
notifications** (turning on any alert offers it too) and allow notifications.
There is nothing to type: the app has its alert service built in, and each
phone proves it receives that service's pushes instead of entering a code. On
iPhone, open Homefield from the Home Screen first.

The alert service is one free Cloudflare Worker. How it works, its limits and
the owner's one-time setup are in [alerts/README.md](alerts/README.md).

---

## Testing

| Layer | Command | What it proves |
| --- | --- | --- |
| Unit (80 tests) | `npm test` | Normalizers against real captured payloads: Georgia 34–Texas 17 SEC Championship, Georgia's record equals its schedule's W-L, Bills' standings row matches their record, NHL points order, EPL table, soccer running score rebuilt from key events equals the final, hockey goals; scheduler dedupe, backoff, `Retry-After`, pause/resume, invalidation; AHL parsing; alert detection; the alert service's sign-up (made-up, reused, mismatched or expired proofs are refused; only the published site and real push services are accepted; the 30-phone cap; per-phone tokens) and one scoreboard fetch per league shared by every phone. |
| Live data | `npm run test:live` | Fetches current scoreboards for all 11 ESPN leagues and checks every game's teams, scores and status after the app's normalization. For games in progress, checks the 10 s fast lane against the scoreboard. On 2026-12-06 this verified 193 games (62 in progress); the fast lane agreed exactly with every live game checked. |
| Endpoints | `npm run validate:endpoints` | Status, CORS, payload size and content for each endpoint and league → [docs/ENDPOINTS.md](docs/ENDPOINTS.md). |
| Browser | `npm run e2e:smoke` | Every page on an iPhone-sized and a desktop viewport, in dark and light mode: no script or console errors, no error states. The game sheet opens over the list, steps to the next game with →, closes with Esc back to the same list, and opens from a cold-start game link. The service worker installs and the app loads offline. Every NFL score rendered on the Scores page is compared with ESPN's raw JSON. |
| Alerts | `npm run e2e:alerts` | One-tap phone notifications in Chromium with the real app and service worker: no address or code fields; sign-up sends no credentials and calls the service in order; the confirmation push reaches the service worker, which hands its proof to the page; Send test and Turn off use the phone's token; turning on a team alert signs the phone up by itself; a copy on another site is told why it can't. The alert service is answered by the test (its own checks are in `tests/worker.test.ts`) and the push is delivered through Chrome DevTools. |

The alerts test needs a build that points at its stand-in service:

```bash
VITE_ALERTS_URL=https://alerts.homefield.test npx vite build --outDir /tmp/hf-alerts
npx vite preview --outDir /tmp/hf-alerts --port 4174
npm run e2e:alerts
```

The smoke test drives the built site, so start `npm run preview` first. It
uses Playwright with Chromium; if they aren't installed, run
`npm install --no-save playwright` and `npx playwright install chromium`.

**Why the browser test replays one host.** `site.api.espn.com` answers
automated headless browsers with "Access Denied" (an anti-bot rule at ESPN's
CDN), while answering normal browsers and clients. The test does not disguise
the browser to get around that. Instead, `scripts/snapshot.mjs` captures
responses with an ordinary client, and the smoke test serves those unmodified
responses (with the CORS header exactly as ESPN sent it) to the test browser.
Every other host (core API, news, images, TheSportsDB) is contacted live.

```bash
SMOKE_SNAPSHOT=/tmp/snap npm run e2e:smoke
```

The first run lists the URLs it needs in `/tmp/snap/missing.txt`; capture them,
then run the smoke test again:

```bash
NODE_USE_ENV_PROXY=1 node scripts/snapshot.mjs /tmp/snap /tmp/snap/missing.txt
```

---

## Adding a league or a data provider

**A league ESPN already covers:** add an entry to `LEAGUES` in
`src/config/leagues.ts` with its ESPN path (for example `soccer/esp.1` for La
Liga). Menus, favorites, scores, standings and news pick it up automatically.
Run `npm run validate:endpoints` to confirm what ESPN returns for it.

**A new provider** (an official league feed, a paid API you approve later, an
RSS feed):

1. Create `src/providers/<name>/index.ts` implementing `SportsDataProvider`
   (`src/providers/types.ts`). Implement only what it supports and declare that
   in `supports(league, category)`.
2. Convert its payloads to the types in `src/domain/types.ts`.
3. Register it in `src/providers/registry.ts` and add its identifiers to the
   leagues it serves.
4. If it needs a key, don't put the key in this repository or in browser
   code: a key shipped to the browser is public. Use a small server-side
   function (for example, Sites secrets or a Cloudflare Worker secret) and
   point the provider at it. Approve any cost first.

Each league's provider order is its `providerOrder` in `leagues.ts`. Settings →
Data providers can test a provider or switch it off; the registry falls back to
the next provider when one fails or is off.

---

## Known limitations

- **ESPN endpoints are unofficial.** They can change or be withdrawn without
  notice and have no published terms for third-party use. The app degrades to
  labeled cached data, and the provider layer allows replacing ESPN without UI
  changes.
- **Browser access to ESPN's site API could be blocked.** ESPN's CDN already
  refuses headless/automated browsers. Normal Safari and Chrome work today; if
  ESPN extends that rule, scores show as unavailable (never fabricated) and the
  **Test** button in Settings → Data providers will show the failure.
- **Top headlines can briefly fail CORS.** The CDN in front of
  `now.core.api.espn.com` (all-sports headlines) only adds its public
  `Access-Control-Allow-Origin: *` header when a request carries an `Origin`,
  and it doesn't vary its cache on that header. A copy first cached for a
  non-browser client therefore reaches browsers without the header. The app
  retries once under a different cache key (`limit=21`), which normally
  succeeds. The browser console still logs the first, blocked attempt. League
  and team news use `site.api.espn.com`, which always sends the header.
- **AHL is delayed and minimal.** TheSportsDB's free tier has no live scores,
  standings, box scores or AHL news.
- **College football team pages cover every division, but scoreboards and
  standings show FBS.** FCS teams can be followed and their schedules load.
- **Lock Screen alerts need the built-in alert service.** A copy of the app
  without its address, or on another site, offers in-app alerts only. The free
  service holds up to 30 phones (see [Notifications](#notifications)).
- **Background refresh on iPhone** is limited by iOS: an installed web app
  stops running shortly after it leaves the screen.
- **Playoff simulator, "Who should I root for?" and projections** are not
  built yet (Phase 3). Standings show ESPN's official order and clinch markers
  only.
- **Time zones:** schedules are shown in your chosen zone (default Eastern,
  12-hour). ESPN's "date" for a scoreboard day is the US Eastern date, so a
  late West Coast game appears under the day it started in Eastern time.

---

## Development progress

| Phase | Scope | Status |
| --- | --- | --- |
| 1 | Architecture, navigation, ESPN integration, favorites, live scores, mobile UI | ✅ Done |
| 1+ | Game center (box score, plays, leaders, win probability), team pages, standings, rankings, news, installable offline PWA, AHL via TheSportsDB | ✅ Done (pulled forward) |
| 1.5 | iOS-style redesign: scoreboard home, face-off cards, game sheet with swipe paging, team-color headers, live drive tracker | ✅ Done |
| 2 | Deeper game centers (full drive charts, shot maps, lineups, bracket views), player pages, schedule filters | Next |
| 3 | Playoff picture, simulator, "Who should I root for?", projections clearly separated from official standings | Planned |
| 4 | Game alerts: in-app, plus one-tap Lock Screen notifications through a shared free push service | Implemented |
| 5 | Polish: widgets-style home layouts, more leagues, accessibility audit | Planned |

### Phase 1 log

- Validated ESPN endpoints for all 11 ESPN-covered competitions, including
  CORS behavior; found AHL coverage on TheSportsDB's free tier.
- Built the provider layer (ESPN, TheSportsDB, demo), the normalized model and
  per-league routing with fallback.
- Built the query engine with adaptive intervals, backoff, background pause,
  IndexedDB persistence and invalidation on game completion.
- Built Home, Scores (day and week browsing), Game Center, Team, Standings
  (division/conference, CFB rankings), News, Favorites and Settings; dark and
  light themes; desktop side navigation and mobile bottom navigation.
- PWA: manifest, icons, service worker with app-shell precache, image cache and
  an update prompt.
- Verified with captured-payload unit tests, live-data tests, an endpoint
  matrix and phone/desktop browser tests that compare rendered scores with
  ESPN's data.
- Found and fixed during verification: ESPN's `/teams` list lacks CORS
  (switched to the v3 team list); news requests were split per page size
  (now one shared request per feed).

### Redesign log (1.5)

- New design system: true-black and grouped-card palettes for dark and light,
  large titles with a compact translucent bar, segmented controls with a
  sliding thumb, inset grouped lists, iOS-style switches and chips.
- Home is now a scoreboard: feed menu (My Scoreboard, My Teams, any league),
  Yesterday/Today/Upcoming, favorite-team bubbles with live rings, My Teams
  rows with last result or next game.
- Score cards use a face-off layout with team-color washes. Game details open
  as a sheet with a team-color gradient header, swipe/arrow paging through
  the list, and swipe-down to dismiss.
- Live football: ESPN's game summary has no down-and-distance block, so the
  sheet reads the spot from the last play of the current drive and takes
  timeouts from the scoreboard. Unit tests check this against a live
  scoreboard and summary captured at the same moment, plus the field
  geometry (direction, line to gain, goal to go).
- Verified with the phone and desktop smoke test (dark and light), and with a
  live NFL scoreboard capture rendered in the browser to check the drive
  tracker.

---

Homefield is a personal, non-commercial project and is not affiliated with
ESPN, TheSportsDB, or any league or team. Team names and logos belong to their
owners.
