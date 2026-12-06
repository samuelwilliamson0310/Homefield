import { useEffect, useRef, useState } from 'preact/hooks';
import type { Competitor, Game } from '../../domain/types';
import { useLiveGame } from '../../data/hooks';
import { formatTime, formatWeekdayDate } from '../../lib/time';
import { gameHref } from '../../lib/router';
import { favoriteKeys, settings } from '../../state/settings';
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

function TeamRow({ c, game, fav }: { c: Competitor; game: Game; fav: boolean }) {
  const bump = useBump(c.score);
  const post = game.status.state === 'post' && game.status.completed;
  const cls = post ? (c.winner === true ? 'is-winner' : c.winner === false ? 'is-loser' : '') : '';
  const poss = game.status.state === 'in' && game.situation?.possessionTeamId === c.team.id;
  return (
    <div class={`game__row ${cls}`}>
      <TeamLogo team={c.team} size={28} />
      <div class="game__name">
        {c.rank ? <span class="game__rank">{c.rank}</span> : null}
        <span>{c.team.shortName}</span>
        {fav ? <IconStar class="game__star" filled aria-label="Favorite" /> : null}
        {poss ? <i class="game__poss" title="Possession" /> : null}
        {c.record && game.status.state === 'pre' ? <span class="game__rec">{c.record}</span> : null}
      </div>
      <div class={`game__score ${bump ? 'bump' : ''}`}>
        {c.score ?? ''}
        {c.shootout !== undefined ? <small>({c.shootout})</small> : null}
      </div>
    </div>
  );
}

function Bases({ game }: { game: Game }) {
  const s = game.situation;
  if (game.sport !== 'baseball' || !s || s.outs === undefined) return null;
  return (
    <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
      <svg class="bases" viewBox="0 0 26 20" aria-label={`Runners: ${[s.onFirst && '1st', s.onSecond && '2nd', s.onThird && '3rd'].filter(Boolean).join(', ') || 'none'}`}>
        <rect class={s.onSecond ? 'on' : ''} x="9.5" y="1.5" width="7" height="7" transform="rotate(45 13 5)" />
        <rect class={s.onThird ? 'on' : ''} x="2.5" y="8.5" width="7" height="7" transform="rotate(45 6 12)" />
        <rect class={s.onFirst ? 'on' : ''} x="16.5" y="8.5" width="7" height="7" transform="rotate(45 20 12)" />
      </svg>
      <span class="faint">{s.outs} out{s.outs === 1 ? '' : 's'}</span>
    </span>
  );
}

export function StatusBlock({ game, showDate }: { game: Game; showDate?: boolean }) {
  const { timeZone, hour12 } = settings.value;
  const st = game.status;
  if (st.code === 'postponed' || st.code === 'canceled' || st.code === 'suspended' || st.code === 'delayed') {
    return (
      <>
        <span class="status-tag">{st.code === 'postponed' ? 'Postponed' : st.code === 'canceled' ? 'Canceled' : st.code === 'suspended' ? 'Suspended' : 'Delayed'}</span>
        {st.state === 'in' ? <span>{st.shortDetail}</span> : null}
      </>
    );
  }
  if (st.state === 'in') {
    const detail = st.code === 'halftime' ? 'Halftime' : st.shortDetail || st.detail;
    return (
      <>
        <span class="live-pill">LIVE</span>
        <span class="num">{detail}</span>
        <Bases game={game} />
        {game.broadcasts[0] ? <span class="tv">{game.broadcasts.slice(0, 2).join(' · ')}</span> : null}
      </>
    );
  }
  if (st.state === 'post') {
    return (
      <>
        <span class="game__final">{st.shortDetail || 'Final'}</span>
        {showDate ? <span class="tv">{formatWeekdayDate(game.date, timeZone)}</span> : null}
      </>
    );
  }
  return (
    <>
      {showDate ? <span class="tv">{formatWeekdayDate(game.date, timeZone)}</span> : null}
      <span class="game__time">{game.timeTBD ? 'TBD' : formatTime(game.date, timeZone, hour12)}</span>
      {game.broadcasts.length ? <span class="tv">{game.broadcasts.slice(0, 2).join(' · ')}</span> : null}
    </>
  );
}

function footer(game: Game): { strong?: string; text: string } | undefined {
  const s = game.situation;
  if (game.status.state === 'in' && s) {
    if (s.downDistanceText) return { strong: s.downDistanceText, text: s.lastPlay ?? '' };
    if (s.lastPlay) return { text: s.lastPlay };
  }
  if (game.note && !game.note.startsWith('Demonstration')) return { text: game.note };
  if (game.note) return { strong: 'Demo', text: game.note };
  return undefined;
}

export function GameCard({ game: base, fetchedAt, showDate, showLeague }: Props) {
  const { game } = useLiveGame(base, fetchedAt);
  const favs = favoriteKeys.value;
  const homeFav = favs.has(game.home.team.key);
  const awayFav = favs.has(game.away.team.key);
  const live = game.status.state === 'in';
  const foot = footer(game);
  const label = `${game.away.team.displayName} ${game.away.score ?? ''} at ${game.home.team.displayName} ${game.home.score ?? ''}, ${game.status.detail}`;
  return (
    <a class={`game ${homeFav || awayFav ? 'is-fav' : ''} ${live ? 'is-live' : ''}`} href={gameHref(game.leagueId, game.id)} aria-label={label}>
      <div class="game__teams">
        <TeamRow c={game.away} game={game} fav={awayFav} />
        <TeamRow c={game.home} game={game} fav={homeFav} />
      </div>
      <div class="game__status">
        {showLeague ? <span class="tv" style={{ fontWeight: 800 }}>{showLeague}</span> : null}
        <StatusBlock game={game} showDate={showDate} />
      </div>
      {foot ? (
        <div class="game__foot">
          {foot.strong ? <span class="strong">{foot.strong}</span> : null}
          <span>{foot.text}</span>
        </div>
      ) : null}
    </a>
  );
}
