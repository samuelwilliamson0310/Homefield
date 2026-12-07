import { useEffect, useRef, useState } from 'preact/hooks';
import type { Competitor, Game } from '../../domain/types';
import { useLiveGame } from '../../data/hooks';
import { fillFor } from '../../lib/color';
import { formatTime, formatWeekdayDate } from '../../lib/time';
import { gameHref } from '../../lib/router';
import { favoriteKeys, settings } from '../../state/settings';
import { rememberDeck } from '../deck';
import { IconStar } from '../icons';
import { TeamLogo } from './TeamLogo';

interface Props {
  game: Game;
  /** When the scoreboard containing this game was fetched (to merge fresher live-lane data). */
  fetchedAt?: number;
  showDate?: boolean;
  showLeague?: string;
}

function useBump(value: number | undefined): boolean {
  const prev = useRef(value);
  const [bump, setBump] = useState(false);
  useEffect(() => {
    if (prev.current !== undefined && value !== undefined && value > prev.current) {
      setBump(true);
      const t = setTimeout(() => setBump(false), 1600);
      prev.current = value;
      return () => clearTimeout(t);
    }
    prev.current = value;
  }, [value]);
  return bump;
}

/** "10:21 - 4th" → ["4th", "10:21"]; single-part details ("Halftime", "Top 5th", "67'") stay whole. */
export function splitLiveDetail(detail: string): [string, string?] {
  const parts = detail.split(' - ');
  return parts.length === 2 ? [parts[1], parts[0]] : [detail];
}

function Team({ c, game, fav, side }: { c: Competitor; game: Game; fav: boolean; side: 'away' | 'home' }) {
  const poss = game.status.state === 'in' && game.situation?.possessionTeamId === c.team.id;
  return (
    <div class={`sc__team sc__team--${side}`}>
      <TeamLogo team={c.team} size={40} />
      <span class="sc__name">
        {c.rank ? <span class="sc__rank">{c.rank}</span> : null}
        <span class="sc__label">{c.team.shortName}</span>
        {fav ? <IconStar class="sc__star" filled aria-label="Favorite" /> : null}
        {poss ? <i class="sc__poss" title="Possession" /> : null}
      </span>
      <span class="sc__rec">{c.record ?? ' '}</span>
    </div>
  );
}

function Score({ c, other, game }: { c: Competitor; other: Competitor; game: Game }) {
  const bump = useBump(c.score);
  const final = game.status.state === 'post' && game.status.completed;
  const lost = c.winner === false || (c.winner === undefined && c.score !== undefined && other.score !== undefined && c.score < other.score);
  return (
    <div class={`sc__score ${final && lost ? 'is-loser' : ''} ${bump ? 'bump' : ''}`}>
      {c.score ?? ''}
      {c.shootout !== undefined ? <small>({c.shootout})</small> : null}
    </div>
  );
}

export function Bases({ game }: { game: Game }) {
  const s = game.situation;
  if (game.sport !== 'baseball' || !s || s.outs === undefined) return null;
  return (
    <span class="sc__bases">
      <svg class="bases" viewBox="0 0 26 20" aria-label={`Runners: ${[s.onFirst && '1st', s.onSecond && '2nd', s.onThird && '3rd'].filter(Boolean).join(', ') || 'none'}`}>
        <rect class={s.onSecond ? 'on' : ''} x="9.5" y="1.5" width="7" height="7" transform="rotate(45 13 5)" />
        <rect class={s.onThird ? 'on' : ''} x="2.5" y="8.5" width="7" height="7" transform="rotate(45 6 12)" />
        <rect class={s.onFirst ? 'on' : ''} x="16.5" y="8.5" width="7" height="7" transform="rotate(45 20 12)" />
      </svg>
      {s.balls !== undefined && s.strikes !== undefined ? `${s.balls}-${s.strikes}, ` : ''}
      {s.outs} out{s.outs === 1 ? '' : 's'}
    </span>
  );
}

/** Center column: live period/clock, start time and network, or the final. */
export function StatusBlock({ game, showDate }: { game: Game; showDate?: boolean }) {
  const { timeZone, hour12 } = settings.value;
  const st = game.status;
  if (st.code === 'postponed' || st.code === 'canceled' || st.code === 'suspended' || st.code === 'delayed') {
    return (
      <>
        <span class="status-tag">{st.code === 'postponed' ? 'Postponed' : st.code === 'canceled' ? 'Canceled' : st.code === 'suspended' ? 'Suspended' : 'Delayed'}</span>
        {st.state === 'in' ? <span class="sc__sub">{st.shortDetail}</span> : null}
      </>
    );
  }
  if (st.state === 'in') {
    const [period, clock] = splitLiveDetail(st.code === 'halftime' ? 'Halftime' : st.shortDetail || st.detail);
    return (
      <>
        <span class="sc__live">{period}</span>
        {clock ? <span class="sc__clock num">{clock}</span> : null}
      </>
    );
  }
  if (st.state === 'post') {
    return (
      <>
        <span class="sc__final">{st.shortDetail || 'Final'}</span>
        {showDate ? <span class="sc__sub">{formatWeekdayDate(game.date, timeZone)}</span> : null}
      </>
    );
  }
  return (
    <>
      {showDate ? <span class="sc__sub">{formatWeekdayDate(game.date, timeZone)}</span> : null}
      <span class="sc__time num">{game.timeTBD ? 'TBD' : formatTime(game.date, timeZone, hour12)}</span>
      {game.broadcasts.length ? <span class="sc__sub">{game.broadcasts.slice(0, 2).join(' · ')}</span> : null}
    </>
  );
}

function strip(game: Game): { strong?: string; text?: string; bases?: boolean } | undefined {
  const s = game.situation;
  if (game.status.state === 'in' && s) {
    if (game.sport === 'baseball' && s.outs !== undefined) return { bases: true, text: s.lastPlay };
    if (s.downDistanceText) return { strong: s.downDistanceText, text: s.lastPlay };
    if (s.lastPlay) return { text: s.lastPlay };
  }
  if (game.note && game.note.startsWith('Demonstration')) return { strong: 'Demo', text: game.note };
  if (game.note) return { text: game.note };
  return undefined;
}

export function GameCard({ game: base, fetchedAt, showDate, showLeague }: Props) {
  const { game } = useLiveGame(base, fetchedAt);
  const favs = favoriteKeys.value;
  const homeFav = favs.has(game.home.team.key);
  const awayFav = favs.has(game.away.team.key);
  const live = game.status.state === 'in';
  const extra = strip(game);
  const label = `${game.away.team.displayName} ${game.away.score ?? ''} at ${game.home.team.displayName} ${game.home.score ?? ''}, ${game.status.detail}`;
  const style = {
    ['--away' as string]: fillFor(game.away.team.color, game.away.team.altColor),
    ['--home' as string]: fillFor(game.home.team.color, game.home.team.altColor),
  };
  return (
    <a
      class={`sc ${homeFav || awayFav ? 'is-fav' : ''} ${live ? 'is-live' : ''} ${game.status.state === 'pre' ? 'is-pre' : ''}`}
      href={gameHref(game.leagueId, game.id)}
      aria-label={label}
      style={style}
      onClick={(e) => rememberDeck(e.currentTarget as HTMLElement)}
    >
      <div class="sc__main">
        <Team c={game.away} game={game} fav={awayFav} side="away" />
        <Score c={game.away} other={game.home} game={game} />
        <div class="sc__mid">
          {showLeague ? <span class="sc__league">{showLeague}</span> : null}
          <StatusBlock game={game} showDate={showDate} />
        </div>
        <Score c={game.home} other={game.away} game={game} />
        <Team c={game.home} game={game} fav={homeFav} side="home" />
      </div>
      {extra ? (
        <div class="sc__strip">
          {extra.bases ? <Bases game={game} /> : null}
          {extra.strong ? <b>{extra.strong}</b> : null}
          {extra.text ? <span>{extra.text}</span> : null}
        </div>
      ) : null}
    </a>
  );
}
