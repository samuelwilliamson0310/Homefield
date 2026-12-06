import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { requireLeague } from '../src/config/leagues';
import { normalizeTsdbEvent } from '../src/providers/thesportsdb';

const raw = JSON.parse(readFileSync(new URL('./fixtures/thesportsdb/ahl-eventsday.json', import.meta.url), 'utf8'));

describe('TheSportsDB AHL normalization', () => {
  const league = requireLeague('ahl');

  it('final games carry real scores and a winner; timestamps are UTC', () => {
    for (const e of raw.events) {
      const g = normalizeTsdbEvent(e, league);
      expect(g.home.team.displayName).toBe(e.strHomeTeam);
      expect(g.away.team.displayName).toBe(e.strAwayTeam);
      expect(g.date.endsWith('Z')).toBe(true);
      expect(g.date.startsWith(e.dateEvent)).toBe(true);
      if (['FT', 'AOT', 'AP'].includes(e.strStatus)) {
        expect(g.status.completed).toBe(true);
        expect(g.home.score).toBe(Number(e.intHomeScore));
        expect(g.away.score).toBe(Number(e.intAwayScore));
        expect(g.home.winner).toBe(Number(e.intHomeScore) > Number(e.intAwayScore));
      }
    }
  });

  it('unstarted games have no score', () => {
    const g = normalizeTsdbEvent({ ...raw.events[0], strStatus: 'NS', intHomeScore: null, intAwayScore: null }, league);
    expect(g.status.state).toBe('pre');
    expect(g.home.score).toBeUndefined();
  });

  it('overtime and shootout finals are labelled', () => {
    expect(normalizeTsdbEvent({ ...raw.events[0], strStatus: 'AOT' }, league).status.shortDetail).toBe('Final/OT');
    expect(normalizeTsdbEvent({ ...raw.events[0], strStatus: 'AP' }, league).status.shortDetail).toBe('Final/SO');
  });
});
