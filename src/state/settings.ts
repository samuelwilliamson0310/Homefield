import { computed, effect, signal } from '@preact/signals';
import type { DataCategory, TeamRef } from '../domain/types';

/** A favorite team, with enough display info to render it before any network data arrives. */
export interface FavoriteTeam {
  key: string;
  leagueId: string;
  id: string;
  displayName: string;
  abbreviation: string;
  shortName: string;
  logo?: string;
  logoDark?: string;
  color?: string;
}

export interface RefreshSettings {
  /** Favorite team currently playing. */
  favoriteLive: number;
  /** Any other live game. */
  live: number;
  /** A game starts within `soonWindow`. */
  soon: number;
  /** Only upcoming games. */
  upcoming: number;
  news: number;
  /** Standings while games in that league are in progress or recently ended. */
  standings: number;
  /** How far ahead counts as "starting soon". */
  soonWindow: number;
}

export type RefreshPreset = 'realtime' | 'balanced' | 'saver' | 'custom';

export const REFRESH_PRESETS: Record<Exclude<RefreshPreset, 'custom'>, RefreshSettings> = {
  realtime: { favoriteLive: 10_000, live: 30_000, soon: 300_000, upcoming: 1_800_000, news: 900_000, standings: 600_000, soonWindow: 3_600_000 },
  balanced: { favoriteLive: 20_000, live: 60_000, soon: 600_000, upcoming: 3_600_000, news: 1_800_000, standings: 1_800_000, soonWindow: 3_600_000 },
  saver: { favoriteLive: 60_000, live: 120_000, soon: 900_000, upcoming: 7_200_000, news: 3_600_000, standings: 3_600_000, soonWindow: 1_800_000 },
};

export type ThemeMode = 'dark' | 'light' | 'system';

export interface Settings {
  version: 1;
  favoriteTeams: FavoriteTeam[];
  favoriteLeagues: string[];
  theme: ThemeMode;
  timeZone: string;
  hour12: boolean;
  refreshPreset: RefreshPreset;
  refresh: RefreshSettings;
  /** Keep polling while the app is in the background (more data/battery). */
  backgroundRefresh: boolean;
  /** Per-league (or '*' for all) provider preference per data category. */
  providerPrefs: Record<string, Partial<Record<DataCategory, string>>>;
  disabledProviders: string[];
  demoMode: boolean;
  /** Save fetched data on the device for instant start-up and offline use. */
  persistCache: boolean;
  /** Use smaller team logos (resized by the CDN) to save data. */
  compactImages: boolean;
}

export const DEFAULT_FAVORITES: FavoriteTeam[] = [
  {
    key: 'nfl:2',
    leagueId: 'nfl',
    id: '2',
    displayName: 'Buffalo Bills',
    abbreviation: 'BUF',
    shortName: 'Bills',
    logo: 'https://a.espncdn.com/i/teamlogos/nfl/500/buf.png',
    logoDark: 'https://a.espncdn.com/i/teamlogos/nfl/500-dark/buf.png',
    color: '00338d',
  },
  {
    key: 'cfb:61',
    leagueId: 'cfb',
    id: '61',
    displayName: 'Georgia Bulldogs',
    abbreviation: 'UGA',
    shortName: 'Georgia',
    logo: 'https://a.espncdn.com/i/teamlogos/ncaa/500/61.png',
    logoDark: 'https://a.espncdn.com/i/teamlogos/ncaa/500-dark/61.png',
    color: 'ba0c2f',
  },
];

export const DEFAULT_SETTINGS: Settings = {
  version: 1,
  favoriteTeams: DEFAULT_FAVORITES,
  favoriteLeagues: ['nfl', 'cfb', 'nhl', 'nba', 'mcbb'],
  theme: 'dark',
  timeZone: 'America/New_York',
  hour12: true,
  refreshPreset: 'realtime',
  refresh: REFRESH_PRESETS.realtime,
  backgroundRefresh: false,
  providerPrefs: {},
  disabledProviders: [],
  demoMode: false,
  persistCache: true,
  compactImages: true,
};

const STORAGE_KEY = 'homefield:settings:v1';

function load(): Settings {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null;
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<Settings>;
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      refresh: { ...DEFAULT_SETTINGS.refresh, ...parsed.refresh },
      providerPrefs: parsed.providerPrefs ?? {},
      version: 1,
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export const settings = signal<Settings>(load());

effect(() => {
  const value = settings.value;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
  } catch {
    /* storage full or unavailable (private mode): settings still work for this session */
  }
});

export function updateSettings(patch: Partial<Settings> | ((s: Settings) => Partial<Settings>)): void {
  const p = typeof patch === 'function' ? patch(settings.value) : patch;
  settings.value = { ...settings.value, ...p };
}

export const favoriteKeys = computed(() => new Set(settings.value.favoriteTeams.map((t) => t.key)));

export function isFavorite(key: string): boolean {
  return favoriteKeys.value.has(key);
}

export function favoriteFromTeam(team: TeamRef): FavoriteTeam {
  return {
    key: team.key,
    leagueId: team.leagueId,
    id: team.id,
    displayName: team.displayName,
    abbreviation: team.abbreviation,
    shortName: team.shortName,
    logo: team.logo,
    logoDark: team.logoDark,
    color: team.color,
  };
}

export function toggleFavoriteTeam(team: TeamRef | FavoriteTeam): void {
  const key = team.key;
  updateSettings((s) => {
    if (s.favoriteTeams.some((t) => t.key === key)) {
      return { favoriteTeams: s.favoriteTeams.filter((t) => t.key !== key) };
    }
    const fav = 'id' in team && 'displayName' in team ? favoriteFromTeam(team as TeamRef) : (team as FavoriteTeam);
    const leagues = s.favoriteLeagues.includes(fav.leagueId) ? s.favoriteLeagues : [...s.favoriteLeagues, fav.leagueId];
    return { favoriteTeams: [...s.favoriteTeams, fav], favoriteLeagues: leagues };
  });
}

export function moveFavoriteTeam(key: string, delta: -1 | 1): void {
  updateSettings((s) => {
    const list = [...s.favoriteTeams];
    const i = list.findIndex((t) => t.key === key);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= list.length) return {};
    [list[i], list[j]] = [list[j], list[i]];
    return { favoriteTeams: list };
  });
}

export function toggleFavoriteLeague(id: string): void {
  updateSettings((s) => ({
    favoriteLeagues: s.favoriteLeagues.includes(id) ? s.favoriteLeagues.filter((l) => l !== id) : [...s.favoriteLeagues, id],
  }));
}

export function resetSettings(): void {
  settings.value = DEFAULT_SETTINGS;
}
