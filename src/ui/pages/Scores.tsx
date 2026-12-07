import { useEffect, useRef } from 'preact/hooks';
import { getLeague, LEAGUES, type LeagueDef } from '../../config/leagues';
import type { CalendarWeek, Scoreboard } from '../../domain/types';
import { useScoreboard, useScoreboards, type UseQueryResult } from '../../data/hooks';
import { addDays, formatDateKey, isValidDateKey, PROVIDER_DAY_ZONE, todayKey } from '../../lib/time';
import { pageRoute, setParams } from '../../lib/router';
import { favoriteKeys, settings } from '../../state/settings';
import { GameCard } from '../components/GameCard';
import { LargeTitle, TitleMenu } from '../components/Chrome';
import { FreshnessBadge } from '../components/Freshness';
import { Empty, ErrorState, SkeletonCards } from '../components/States';
import { sortGames } from '../gameUtils';
import { IconChevronLeft, IconChevronRight } from '../icons';

export function LeagueChips({ value, onChange, includeFavorites = true, leagues = LEAGUES }: { value: string; onChange: (id: string) => void; includeFavorites?: boolean; leagues?: LeagueDef[] }) {
  const favs = settings.value.favoriteLeagues;
  const ordered = [...leagues].sort((a, b) => Number(!favs.includes(a.id)) - Number(!favs.includes(b.id)));
  return (
    <div class="chips" role="toolbar" aria-label="League">
      {includeFavorites ? (
        <button class="chip" aria-pressed={value === 'fav'} onClick={() => onChange('fav')}>
          My leagues
        </button>
      ) : null}
      {ordered.map((l) => (
        <button key={l.id} class="chip" aria-pressed={value === l.id} onClick={() => onChange(l.id)}>
          {l.name}
        </button>
      ))}
    </div>
  );
}

function DateStrip({ value, onChange }: { value: string; onChange: (d: string) => void }) {
  const today = todayKey(PROVIDER_DAY_ZONE);
  const days = Array.from({ length: 15 }, (_, i) => addDays(value, i - 7));
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const strip = ref.current;
    const selected = strip?.querySelector<HTMLElement>('[aria-current="date"]');
    if (strip && selected) strip.scrollLeft = selected.offsetLeft - (strip.clientWidth - selected.offsetWidth) / 2;
  }, [value]);
  return (
    <div class="date-picker">
      <button class="icon-btn" aria-label="Previous week" onClick={() => onChange(addDays(value, -7))}>
        <IconChevronLeft />
      </button>
      <div class="datestrip" ref={ref} role="toolbar" aria-label="Date">
        {days.map((d) => (
          <button key={d} class={`day ${d === today ? 'is-today' : ''}`} aria-current={d === value ? 'date' : undefined} onClick={() => onChange(d)} aria-label={formatDateKey(d, { weekday: 'long', month: 'long', day: 'numeric' })}>
            <small>{d === today ? 'Today' : formatDateKey(d, { weekday: 'short' })}</small>
            <b>{Number(d.slice(6, 8))}</b>
          </button>
        ))}
      </div>
      <button class="icon-btn" aria-label="Next week" onClick={() => onChange(addDays(value, 7))}>
        <IconChevronRight />
      </button>
    </div>
  );
}

const SEASON_TYPES: Record<number, string> = { 1: 'Preseason', 2: 'Regular Season', 3: 'Postseason', 4: 'Off Season' };

function WeekPicker({ weeks, value, onChange }: { weeks: CalendarWeek[]; value?: { seasonType: number; week: number }; onChange: (w: CalendarWeek) => void }) {
  const idx = weeks.findIndex((w) => value && w.seasonType === value.seasonType && w.week === value.week);
  const groups = [...new Set(weeks.map((w) => w.seasonType))];
  return (
    <div class="weekbar">
      <button class="icon-btn" aria-label="Previous week" disabled={idx <= 0} onClick={() => idx > 0 && onChange(weeks[idx - 1])}>
        <IconChevronLeft />
      </button>
      <select
        class="select"
        style={{ flex: 1 }}
        aria-label="Week"
        value={idx >= 0 ? String(idx) : ''}
        onChange={(e) => onChange(weeks[Number((e.target as HTMLSelectElement).value)])}
      >
        {groups.map((st) => (
          <optgroup key={st} label={SEASON_TYPES[st] ?? `Season type ${st}`}>
            {weeks.map((w, i) => (w.seasonType === st ? <option key={i} value={String(i)}>{w.label}</option> : null))}
          </optgroup>
        ))}
      </select>
      <button class="icon-btn" aria-label="Next week" disabled={idx < 0 || idx >= weeks.length - 1} onClick={() => idx >= 0 && idx < weeks.length - 1 && onChange(weeks[idx + 1])}>
        <IconChevronRight />
      </button>
    </div>
  );
}

function nextGameDay(board: Scoreboard | undefined, after: string): string | undefined {
  return board?.calendarDays?.find((d) => d > after);
}

function GamesGrid({ result, emptyText, onJump, jumpLabel }: { result: UseQueryResult<Scoreboard>; emptyText: string; onJump?: () => void; jumpLabel?: string }) {
  const { data, meta } = result;
  if (!data && meta.loading) return <SkeletonCards count={4} />;
  if (!data && meta.error) return <ErrorState error={meta.error} onRetry={result.refetch} what="scores" />;
  if (!data) return <SkeletonCards count={2} />;
  if (!data.games.length) {
    return (
      <Empty title={emptyText}>
        {onJump ? (
          <button class="btn btn--sm" style={{ marginTop: 6 }} onClick={onJump}>
            {jumpLabel} <IconChevronRight />
          </button>
        ) : null}
      </Empty>
    );
  }
  const games = sortGames(data.games, favoriteKeys.value);
  return (
    <div class="grid-games">
      {games.map((g) => (
        <GameCard key={g.id} game={g} fetchedAt={meta.fetchedAt} showDate={data.label.startsWith('w') || data.label === 'current'} />
      ))}
    </div>
  );
}

function SingleLeague({ league, date, week }: { league: LeagueDef; date?: string; week?: { seasonType: number; week: number } }) {
  const weekMode = league.schedule === 'week' && !date;
  const result = useScoreboard(league.id, weekMode ? (week ? { week } : {}) : { date: date ?? todayKey(PROVIDER_DAY_ZONE) });
  const data = result.data;
  const activeWeek = week ?? data?.currentWeek;
  const day = date ?? todayKey(PROVIDER_DAY_ZONE);
  const jump = !weekMode ? nextGameDay(data, day) : undefined;
  return (
    <>
      <div class="toolbar">
        {weekMode ? (
          data?.calendarWeeks?.length ? (
            <WeekPicker weeks={data.calendarWeeks} value={activeWeek} onChange={(w) => setParams({ w: `${w.seasonType}-${w.week}`, d: undefined })} />
          ) : null
        ) : (
          <DateStrip value={day} onChange={(d) => setParams({ d })} />
        )}
        <div class="scores-heading">
          <div class="league-label" style={{ margin: 0, ['--league' as string]: league.accent }}>
            {league.name}
            <span class="faint">{data ? `${data.games.length} game${data.games.length === 1 ? '' : 's'}` : ''}</span>
          </div>
          <span class="scores-status">
            {league.schedule === 'week' ? (
              <button class="btn btn--sm" onClick={() => setParams(weekMode ? { d: todayKey(PROVIDER_DAY_ZONE), w: undefined } : { d: undefined })}>
                {weekMode ? 'By day' : 'By week'}
              </button>
            ) : null}
            <FreshnessBadge freshness={result.freshness} meta={result.meta} hasData={!!data} />
          </span>
        </div>
      </div>
      <GamesGrid
        result={result}
        emptyText={weekMode ? 'No games this week' : `No ${league.name} games on ${formatDateKey(day)}`}
        onJump={jump ? () => setParams({ d: jump }) : undefined}
        jumpLabel={jump ? `Next games: ${formatDateKey(jump)}` : undefined}
      />
    </>
  );
}

function MyLeagues({ date }: { date: string }) {
  const ids = settings.value.favoriteLeagues.filter((id) => getLeague(id));
  const results = useScoreboards(ids, { date });
  const empty: string[] = [];
  const favs = favoriteKeys.value;
  const order = ids
    .map((id, i) => ({ id, r: results[i] }))
    .sort((a, b) => {
      const fa = a.r.data?.games.some((g) => favs.has(g.home.team.key) || favs.has(g.away.team.key)) ? 0 : 1;
      const fb = b.r.data?.games.some((g) => favs.has(g.home.team.key) || favs.has(g.away.team.key)) ? 0 : 1;
      return fa - fb;
    });
  return (
    <>
      <div class="toolbar">
        <DateStrip value={date} onChange={(d) => setParams({ d })} />
      </div>
      {!ids.length ? <Empty title="No favorite leagues yet">Pick leagues on the Favorites tab, or choose a league above.</Empty> : null}
      {order.map(({ id, r }) => {
        const league = getLeague(id)!;
        if (r.data && !r.data.games.length) {
          empty.push(league.name);
          return null;
        }
        return (
          <section key={id} class="scores-group" aria-label={league.fullName}>
            <div class="scores-heading">
              <h2 class="league-label" style={{ ['--league' as string]: league.accent }}>
                {league.name}
                {r.data ? <span class="faint">{r.data.games.length} game{r.data.games.length === 1 ? '' : 's'}</span> : null}
              </h2>
              <FreshnessBadge freshness={r.freshness} meta={r.meta} hasData={!!r.data} />
            </div>
            <GamesGrid result={r} emptyText="No games" />
          </section>
        );
      })}
      {empty.length ? (
        <p class="faint" style={{ marginTop: 20, fontSize: 13 }}>
          No games on {formatDateKey(date)}: {empty.join(', ')}
        </p>
      ) : null}
    </>
  );
}

export function ScoresPage() {
  const params = pageRoute.value.params;
  const leagueParam = params.get('l') ?? 'fav';
  const league = leagueParam === 'fav' ? undefined : getLeague(leagueParam);
  const d = params.get('d') ?? undefined;
  const date = isValidDateKey(d) ? d : undefined;
  const w = params.get('w')?.match(/^(\d+)-(\d+)$/);
  const week = w ? { seasonType: Number(w[1]), week: Number(w[2]) } : undefined;
  return (
    <div class="scores-page">
      <LargeTitle title="Scores" action={
        <div class="feed-pill">
          <TitleMenu title={league?.name ?? 'My Leagues'} label="League" value={league?.id ?? 'fav'}
            items={[{ id: 'fav', label: 'My Leagues' }, ...LEAGUES.map(l => ({ id: l.id, label: l.fullName }))]}
            onSelect={id => setParams({ l: id === 'fav' ? undefined : id, w: undefined })} />
        </div>
      } />
      {league ? <SingleLeague key={league.id} league={league} date={date} week={week} /> : <MyLeagues date={date ?? todayKey(PROVIDER_DAY_ZONE)} />}
    </div>
  );
}
