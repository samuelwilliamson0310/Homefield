import type { Competitor, Game } from '../domain/types';
import { involvesFavorite, isAwaitingConfirmation, isGameLiveish } from '../data/refresh-policy';

/** Favorites first, then live, then upcoming by start time, then finals. */
export function sortGames(games: Game[], favoriteKeys: Set<string>): Game[] {
  const bucket = (g: Game) => (isGameLiveish(g) || isAwaitingConfirmation(g) ? 0 : g.status.state === 'pre' ? 1 : 2);
  return [...games].sort(
    (a, b) =>
      Number(!involvesFavorite(a, favoriteKeys)) - Number(!involvesFavorite(b, favoriteKeys)) ||
      bucket(a) - bucket(b) ||
      a.date.localeCompare(b.date) ||
      a.id.localeCompare(b.id),
  );
}

export function sides(game: Game, teamKey: string): { us: Competitor; them: Competitor; home: boolean } | undefined {
  if (game.home.team.key === teamKey) return { us: game.home, them: game.away, home: true };
  if (game.away.team.key === teamKey) return { us: game.away, them: game.home, home: false };
  return undefined;
}

export function resultFor(game: Game, teamKey: string): { letter: 'W' | 'L' | 'T'; score: string } | undefined {
  const s = sides(game, teamKey);
  if (!s || !game.status.completed || s.us.score === undefined || s.them.score === undefined) return undefined;
  const letter = s.us.winner === true ? 'W' : s.them.winner === true ? 'L' : s.us.score > s.them.score ? 'W' : s.us.score < s.them.score ? 'L' : 'T';
  return { letter, score: `${s.us.score}-${s.them.score}` };
}

/** Live game, the next upcoming game and the most recent result for a team. */
export function featuredGames(games: Game[], teamKey: string, now = Date.now()) {
  const mine = games.filter((g) => sides(g, teamKey));
  const live = mine.find((g) => isGameLiveish(g) || isAwaitingConfirmation(g));
  const next = mine
    .filter((g) => g.status.state === 'pre' && g.status.code !== 'postponed' && g.status.code !== 'canceled' && Date.parse(g.date) > now - 6 * 3600_000)
    .sort((a, b) => a.date.localeCompare(b.date))[0];
  const last = mine
    .filter((g) => g.status.completed)
    .sort((a, b) => b.date.localeCompare(a.date))[0];
  return { live, next, last };
}

export function vsLabel(game: Game, teamKey: string): string {
  const s = sides(game, teamKey);
  if (!s) return game.name;
  return `${s.home ? 'vs' : '@'} ${s.them.team.shortName}`;
}

/** Merge games from several sources, preferring the most recently fetched copy of each. */
export function mergeGames(sources: Array<{ games: Game[]; fetchedAt?: number }>): Map<string, { game: Game; fetchedAt?: number }> {
  const out = new Map<string, { game: Game; fetchedAt?: number }>();
  for (const src of sources) {
    for (const g of src.games) {
      const key = `${g.leagueId}:${g.id}`;
      const prev = out.get(key);
      if (!prev || (src.fetchedAt ?? 0) > (prev.fetchedAt ?? 0)) out.set(key, { game: g, fetchedAt: src.fetchedAt });
    }
  }
  return out;
}
