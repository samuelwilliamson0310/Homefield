import { signal } from '@preact/signals';

/**
 * The list a game was opened from, so the game sheet can swipe to the
 * previous/next game in that list (like flipping through cards).
 */
export interface DeckEntry {
  leagueId: string;
  id: string;
}

export const gameDeck = signal<DeckEntry[]>([]);

function parse(href: string | null): DeckEntry | undefined {
  const m = href?.match(/#\/game\/([^/?]+)\/([^/?]+)/);
  return m ? { leagueId: decodeURIComponent(m[1]), id: decodeURIComponent(m[2]) } : undefined;
}

/** Record every game card on the page, in reading order, when one is opened. */
export function rememberDeck(from: HTMLElement): void {
  const scope = from.closest('main') ?? document;
  const seen = new Set<string>();
  const entries: DeckEntry[] = [];
  for (const a of scope.querySelectorAll<HTMLAnchorElement>('a.sc')) {
    const e = parse(a.getAttribute('href'));
    if (e && !seen.has(`${e.leagueId}:${e.id}`)) {
      seen.add(`${e.leagueId}:${e.id}`);
      entries.push(e);
    }
  }
  gameDeck.value = entries;
}

export function deckNeighbors(leagueId: string, id: string): { prev?: DeckEntry; next?: DeckEntry; index: number; total: number } {
  const deck = gameDeck.value;
  const i = deck.findIndex((e) => e.leagueId === leagueId && e.id === id);
  if (i < 0) return { index: -1, total: deck.length };
  return { prev: deck[i - 1], next: deck[i + 1], index: i, total: deck.length };
}
