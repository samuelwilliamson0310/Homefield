import { useEffect, useRef, useState } from 'preact/hooks';
import { closeSheet, navigate, route } from '../lib/router';
import { deckNeighbors, type DeckEntry } from './deck';
import { GamePage } from './pages/Game';
import { IconChevronLeft, IconChevronRight, IconX } from './icons';

const DISMISS_PX = 120;
const FLIP_PX = 80;
/** Touches that start inside these keep their own horizontal scrolling. */
const NO_FLIP = '.tablewrap, .chips, .seg, .linescore, input, select, textarea';

function go(entry: DeckEntry | undefined) {
  if (!entry) return;
  // Replace, so closing the sheet still returns to the list in one step.
  navigate(`/game/${entry.leagueId}/${entry.id}`, undefined, true);
}

/** Step from the game currently in the URL (not a rendered snapshot), so quick repeated presses each advance. */
function step(dir: -1 | 1) {
  const [, leagueId, id] = route.value.segments;
  if (!leagueId || !id) return;
  const n = deckNeighbors(leagueId, id);
  go(dir === 1 ? n.next : n.prev);
}

/**
 * Game details presented as a card over the list it was opened from:
 * swipe down (or Esc, or the close button) to dismiss; swipe sideways
 * (or ← →) to move through the other games in that list.
 */
export function GameSheet({ leagueId, gameId }: { leagueId: string; gameId: string }) {
  const { prev, next, index, total } = deckNeighbors(leagueId, gameId);
  const sheetRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [closing, setClosing] = useState(false);

  const closingRef = useRef(false);
  const dismiss = () => {
    // Once only: a second Esc or tap mid-animation must not go back twice.
    if (closingRef.current) return;
    closingRef.current = true;
    setClosing(true);
    setTimeout(closeSheet, 180);
  };

  // Lock the page underneath and take keyboard focus.
  useEffect(() => {
    document.documentElement.classList.add('sheet-open');
    sheetRef.current?.focus({ preventScroll: true });
    return () => document.documentElement.classList.remove('sheet-open');
  }, []);

  // New game in the same sheet: back to the top.
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
  }, [leagueId, gameId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLElement && e.target.closest('input, select, textarea')) return;
      if (e.key === 'Escape') dismiss();
      else if (e.key === 'ArrowLeft') step(-1);
      else if (e.key === 'ArrowRight') step(1);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  // Touch gestures (non-passive so a downward drag at the top doesn't also scroll).
  useEffect(() => {
    const el = sheetRef.current;
    const scroller = scrollRef.current;
    if (!el || !scroller) return;
    let start: { x: number; y: number; t: number; top: number; flip: boolean } | undefined;
    let axis: 'x' | 'y' | undefined;
    let cur = { x: 0, y: 0 };
    const onStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      start = { x: t.clientX, y: t.clientY, t: Date.now(), top: scroller.scrollTop, flip: !(e.target as HTMLElement).closest(NO_FLIP) };
      axis = undefined;
      cur = { x: 0, y: 0 };
    };
    const onMove = (e: TouchEvent) => {
      if (!start) return;
      const t = e.touches[0];
      const dx = t.clientX - start.x;
      const dy = t.clientY - start.y;
      if (!axis && Math.hypot(dx, dy) > 10) axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
      if (axis === 'y' && dy > 0 && start.top <= 0 && scroller.scrollTop <= 0) {
        e.preventDefault();
        cur = { x: 0, y: dy };
        setDrag(cur);
      } else if (axis === 'x' && start.flip && ((dx < 0 && next) || (dx > 0 && prev))) {
        e.preventDefault();
        cur = { x: dx, y: 0 };
        setDrag(cur);
      }
    };
    const onEnd = () => {
      if (!start) return;
      const fast = Date.now() - start.t < 250;
      if (cur.y > DISMISS_PX || (fast && cur.y > 50)) dismiss();
      else if (cur.x < -FLIP_PX || (fast && cur.x < -40)) go(next);
      else if (cur.x > FLIP_PX || (fast && cur.x > 40)) go(prev);
      start = undefined;
      cur = { x: 0, y: 0 };
      setDrag(cur);
    };
    el.addEventListener('touchstart', onStart, { passive: true });
    el.addEventListener('touchmove', onMove, { passive: false });
    el.addEventListener('touchend', onEnd);
    el.addEventListener('touchcancel', onEnd);
    return () => {
      el.removeEventListener('touchstart', onStart);
      el.removeEventListener('touchmove', onMove);
      el.removeEventListener('touchend', onEnd);
      el.removeEventListener('touchcancel', onEnd);
    };
  }, [prev, next]);

  const dragging = drag.x !== 0 || drag.y !== 0;
  return (
    <div class={`sheet-layer ${closing ? 'is-closing' : ''}`}>
      <div class="sheet-backdrop" onClick={dismiss} style={drag.y ? { opacity: Math.max(0, 1 - drag.y / 400) } : undefined} />
      <div
        ref={sheetRef}
        class={`sheet ${dragging ? 'is-dragging' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label="Game details"
        tabIndex={-1}
        style={drag.y ? { transform: `translateY(${drag.y}px)` } : undefined}
      >
        <div class="sheet__bar">
          <span class="sheet__grabber" aria-hidden="true" />
          {total > 1 && index >= 0 ? (
            <div class="sheet__pager">
              <button class="sheet__btn" type="button" aria-label="Previous game" disabled={!prev} onClick={() => go(prev)}>
                <IconChevronLeft />
              </button>
              <span class="sheet__count num">
                {index + 1} of {total}
              </span>
              <button class="sheet__btn" type="button" aria-label="Next game" disabled={!next} onClick={() => go(next)}>
                <IconChevronRight />
              </button>
            </div>
          ) : (
            <span />
          )}
          <button class="sheet__btn sheet__close" type="button" aria-label="Close" onClick={dismiss}>
            <IconX />
          </button>
        </div>
        <div class="sheet__scroll" ref={scrollRef}>
          <div class="sheet__content" style={drag.x ? { transform: `translateX(${drag.x * 0.5}px)`, opacity: Math.max(0.4, 1 - Math.abs(drag.x) / 500) } : undefined}>
            <GamePage key={`${leagueId}:${gameId}`} leagueId={leagueId} gameId={gameId} />
          </div>
        </div>
      </div>
    </div>
  );
}
