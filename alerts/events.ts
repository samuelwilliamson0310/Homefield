export const choices = {
  soon: '15 minutes before',
  start: 'Game starts',
  score: 'Score changes',
  lead: 'Lead changes',
  period: 'Halftime & period breaks',
  ot: 'Overtime & extra innings',
  final: 'Final score',
};
export type Kind = keyof typeof choices;
export type Rules = Record<string, Kind[]>;
export type Notice = { title: string; body: string; route: string; tag: string };
export type History = Record<
  string,
  { state: string; score: string; leader: number; period: number; brk: boolean; reminded: boolean; seen: number }
>;
const leagues: Record<string, [string, number, string?]> = {
  nfl: ['football/nfl', 4],
  cfb: ['football/college-football', 4, '80'],
  nhl: ['hockey/nhl', 3],
  mlb: ['baseball/mlb', 9],
  nba: ['basketball/nba', 4],
  mcbb: ['basketball/mens-college-basketball', 2, '50'],
  wcbb: ['basketball/womens-college-basketball', 4, '50'],
  mls: ['soccer/usa.1', 2],
  epl: ['soccer/eng.1', 2],
  ucl: ['soccer/uefa.champions', 2],
  wc: ['soccer/fifa.world', 2],
};
// Game keys carry the scheduled start so distant games need no extra polling.
// Match by ESPN event ID even when a kickoff moves.
export function gameRule(key: string) {
  const match = /^([a-z]+):game:(\d{1,15}):(\d{10})$/.exec(key);
  if (!match || !Object.hasOwn(leagues, match[1])) return;
  return { league: match[1], id: match[2], start: Number(match[3]) * 1000 };
}
export function supports(key: string) {
  return Boolean(gameRule(key)) || (/^[a-z]+:\d+$/.test(key) && Object.hasOwn(leagues, key.split(':')[0]));
}
export function expiredGame(key: string, now: number) {
  const g = gameRule(key);
  return !!g && now > g.start + 48 * 3600000;
}
export function detect(league: string, event: any, rules: Rules, history: History, now: number): Notice | undefined {
  const game = event.competitions?.[0];
  const status = game?.status ?? event.status;
  const type = status?.type;
  const away = game?.competitors?.find((c: any) => c.homeAway === 'away');
  const home = game?.competitors?.find((c: any) => c.homeAway === 'home');
  if (!away || !home || !type || !/^\d+$/.test(event.id) || /DELAY|POSTPON|SUSPEND|CANCEL/i.test(type.name)) return;
  const enabled = new Set([away, home].flatMap((c) => rules[league + ':' + c.team?.id] ?? []));
  for (const rule of Object.keys(rules)) {
    if (rule.startsWith(league + ':game:' + event.id + ':') && gameRule(rule) && !expiredGame(rule, now))
      for (const kind of rules[rule]) enabled.add(kind);
  }
  if (!enabled.size) return;
  const key = league + '/' + event.id;
  const prev = history[key];
  const state = type.completed ? 'post' : type.state;
  const a = Number(away.score ?? 0),
    b = Number(home.score ?? 0);
  const score = a + '–' + b;
  const leader = Math.sign(a - b);
  const period = Number(status.period || 0);
  const brk = /HALFTIME|END_PERIOD|END_OF|INTERMISSION|END_QUARTER/.test(type.name);
  const remaining = Date.parse(game.date ?? event.date) - now;
  const soon = state === 'pre' && remaining > 0 && remaining <= 900000 && game.timeValid !== false;
  history[key] = {
    state,
    score,
    leader: leader || prev?.leader || 0,
    period,
    brk,
    reminded: Boolean(soon || (prev?.reminded && remaining <= 900000)),
    seen: now,
  };
  const labels: string[] = [];
  if (soon && !prev?.reminded && enabled.has('soon')) labels.push('Starts in ' + Math.ceil(remaining / 60000) + ' min');
  if (prev && now - prev.seen < 600000 && prev.state !== 'post') {
    if (state === 'post' && enabled.has('final')) labels.push('Final');
    if (state === 'in' || state === 'post') {
      if (state === 'in' && prev.state === 'pre' && enabled.has('start')) labels.push('Game started');
      const regulation = leagues[league][1];
      if (state === 'in' && period > regulation && prev.period <= regulation && enabled.has('ot'))
        labels.push(league === 'mlb' ? 'Extra innings' : 'Overtime');
      if (state === 'in' && enabled.has('period') && prev.state === 'in') {
        if (brk && !prev.brk) labels.push(type.shortDetail || 'Period break');
        else if (!brk && !prev.brk && period > prev.period && prev.period > 0 && period <= regulation)
          labels.push('End of period ' + prev.period);
      }
      if (score !== prev.score && !labels.includes('Final')) {
        if (leader && prev.leader && prev.leader !== leader && enabled.has('lead'))
          labels.push((leader > 0 ? away : home).team.abbreviation + ' takes the lead');
        else if (enabled.has('score') && (a || b)) labels.push('Score update');
      }
    }
  }
  if (!labels.length) return;
  const names = [away, home].map((c) => c.team.abbreviation || c.team.shortDisplayName);
  return {
    title: labels.join(' · '),
    body: state === 'pre' ? names.join(' at ') : names[0] + ' ' + a + ' – ' + b + ' ' + names[1],
    route: '#/game/' + key,
    tag: key + '-' + labels.join('-') + '-' + score + '-' + period,
  };
}
/** Reads one scoreboard. The Worker passes a shared loader so each league is fetched once per run, however many devices follow it. */
export type Load = (url: string) => Promise<any>;
export const loadJson: Load = async (url) => {
  const res = await fetch(url, { signal: AbortSignal.timeout(12000) });
  if (!res.ok) throw Error('HTTP ' + res.status);
  return res.json();
};
export async function check(rules: Rules, history: History, send: (notice: Notice) => Promise<void>, load: Load = loadJson) {
  const now = Date.now();
  for (const key of Object.keys(history)) if (now - history[key].seen > 86400000) delete history[key];
  const active = new Set(
    Object.keys(rules)
      .filter((k) => {
        const game = gameRule(k);
        return supports(k) && rules[k].length && (!game || (!expiredGame(k, now) && game.start - now <= 86400000));
      })
      .map((k) => k.split(':')[0]),
  );
  await Promise.all(
    [...active].map(async (league) => {
      const [path, , group] = leagues[league];
      const url =
        'https://site.api.espn.com/apis/site/v2/sports/' +
        path +
        '/scoreboard?limit=400' +
        (group ? '&groups=' + group : '');
      try {
        for (const event of (await load(url)).events ?? []) {
          const key = league + '/' + event.id;
          const prev = history[key];
          const notice = detect(league, event, rules, history, now);
          if (notice)
            try {
              await send(notice);
            } catch {
              if (prev) history[key] = prev;
              else delete history[key];
            }
        }
      } catch {
        /* A league outage should not stop the others. */
      }
    }),
  );
}
