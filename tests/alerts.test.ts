import { test, expect } from 'vitest';
import { choices, detect, type Kind, type History } from '../alerts/events';
import board from './fixtures/espn/nfl-scoreboard.json';
function game(kinds = Object.keys(choices) as Kind[]) {
  const history: History = {};
  const event: any = structuredClone(board.events[0]);
  const c = event.competitions[0];
  const rules = { ['nfl:' + c.competitors[0].team.id]: kinds };
  const now = Date.now();
  c.date = new Date(now + 900000).toISOString();
  return (state: string, a = 0, b = 0, period = 1, name = 'STATUS_IN_PROGRESS', elapsed = 0) => {
    c.status = { type: { state, name, completed: state === 'post' }, period };
    c.competitors[0].score = String(a);
    c.competitors[1].score = String(b);
    return detect('nfl', event, rules, history, now + elapsed)?.title;
  };
}
test('reminders, live changes, breaks, overtime and finals fire once', () => {
  const next = game();
  expect(next('pre')).toBe('Starts in 15 min');
  expect(next('pre')).toBeUndefined();
  expect(next('in')).toBe('Game started');
  expect(next('in', 3)).toBe('Score update');
  expect(next('in', 3)).toBeUndefined();
  expect(next('in', 3, 3)).toBe('Score update');
  expect(next('in', 3, 6)).toContain('takes the lead');
  expect(next('in', 3, 6, 2, 'STATUS_HALFTIME')).toBe('Period break');
  expect(next('in', 3, 6, 3)).toBeUndefined();
  expect(next('in', 6, 6, 5)).toContain('Overtime');
  expect(next('post', 9, 6, 5)).toBe('Final');
  expect(next('post', 9, 6, 5)).toBeUndefined();
});
test('no historical or unselected notifications', () => {
  expect(game()('post', 10, 3)).toBeUndefined();
  const next = game(['final']);
  expect(next('in', 7)).toBeUndefined();
  expect(next('in', 14)).toBeUndefined();
  expect(next('post', 14, 3)).toBe('Final');
  const stale = game();
  stale('in', 10, 3);
  expect(stale('post', 10, 3, 4, 'STATUS_FINAL', 900000)).toBeUndefined();
});

import { gameRule, supports, expiredGame } from '../alerts/events';
test('a game can be followed without a team and never matches a different matchup', () => {
  const event: any = structuredClone(board.events[0]);
  const history: History = {};
  const now = Date.now();
  const id = 'nfl:game:' + event.id + ':' + Math.floor(now / 1000);
  const prefs = { [id]: ['score', 'final'] as Kind[] };
  expect(supports(id)).toBe(true);
  expect(supports('nfl:game:1')).toBe(false);
  expect(supports('ahl:game:123:1800000000')).toBe(false);
  expect(gameRule(id)?.id).toBe(event.id);
  expect(expiredGame(id, now + 49 * 3600000)).toBe(true);
  const c = event.competitions[0];
  c.status = { type: { state: 'in' }, period: 1 };
  expect(detect('nfl', event, prefs, history, now)).toBeUndefined();
  c.competitors[0].score = '57';
  expect(detect('nfl', { ...event, id: '999' }, prefs, history, now)).toBeUndefined();
  expect(detect('nfl', event, prefs, history, now)?.title).toBe('Score update');
  const both = { ...prefs, ['nfl:' + c.competitors[0].team.id]: ['final'] as Kind[] };
  c.status.type = { state: 'post', completed: true };
  expect(detect('nfl', event, both, history, now)?.title).toBe('Final');
  expect(detect('nfl', event, both, history, now)).toBeUndefined();
});
