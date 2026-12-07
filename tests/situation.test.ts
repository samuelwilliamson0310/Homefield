import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { requireLeague } from '../src/config/leagues';
import type { Game } from '../src/domain/types';
import { driveSituation, normalizeGameDetail, normalizeScoreboard } from '../src/providers/espn/normalize';
import { ballSpot } from '../src/ui/gameUtils';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const fx = (name: string): any => JSON.parse(readFileSync(new URL(`./fixtures/espn/${name}.json`, import.meta.url), 'utf8'));
const nfl = requireLeague('nfl');

describe('live football situation', () => {
  it('summary without a situation block takes down, distance and spot from the current drive', () => {
    const raw = fx('nfl-summary-live');
    expect(raw.situation).toBeUndefined();
    const s = driveSituation(raw)!;
    expect(s.possessionText).toBe('ATL 38');
    expect(s.downDistanceText).toBe('1st & 10 at ATL 38');
    expect(s.possession).toBe('8');
    const d = normalizeGameDetail(raw, nfl)!;
    expect(d.game.situation).toMatchObject({ possessionTeamId: '8', possessionText: 'ATL 38', down: 1, distance: 10, isRedZone: false });
    expect(d.game.situation?.lastPlay).toContain('J.Goff pass');
  });

  it('agrees with the scoreboard situation captured at the same moment', () => {
    const board = normalizeScoreboard(fx('nfl-scoreboard'), nfl, 'current');
    const fromBoard = board.games.find((g) => g.id === '401873098')!.situation!;
    const fromSummary = normalizeGameDetail(fx('nfl-summary-live'), nfl)!.game.situation!;
    expect(fromSummary.possessionText).toBe(fromBoard.possessionText);
    expect(fromSummary.downDistanceText).toBe(fromBoard.downDistanceText);
    expect(fromSummary.possessionTeamId).toBe(fromBoard.possessionTeamId);
    expect(fromBoard.homeTimeouts).toBe(3);
  });
});

describe('ballSpot (drive tracker geometry)', () => {
  const board = normalizeScoreboard(fx('nfl-scoreboard'), nfl, 'current');
  const game = (id: string) => board.games.find((g) => g.id === id)!;

  it('away team driving toward the home end zone (left to right)', () => {
    // DET @ ATL, Lions ball, 1st & 10 at ATL 38: 62 yards from the away goal line.
    const spot = ballSpot(game('401873098'))!;
    expect(spot).toEqual({ x: 62, dir: 1, firstDown: 72, goalToGo: false });
  });

  it('home team driving toward the away end zone (right to left)', () => {
    // SF @ NYG, Giants ball, 3rd & 7 at NYG 32: home side, 68 from the away goal line.
    const spot = ballSpot(game('401873095'))!;
    expect(spot).toEqual({ x: 68, dir: -1, firstDown: 61, goalToGo: false });
  });

  it('own-territory spot for the away team', () => {
    // JAX @ CHI, Jaguars ball at JAX 33.
    expect(ballSpot(game('401873100'))).toMatchObject({ x: 33, dir: 1, firstDown: 43 });
  });

  it('midfield, goal to go and unknown spots', () => {
    const base = game('401873098');
    const at = (possessionText: string, downDistanceText = '1st & 10', distance = 10): Game => ({ ...base, situation: { ...base.situation!, possessionText, downDistanceText, distance } });
    expect(ballSpot(at('50'))).toMatchObject({ x: 50, firstDown: 60 });
    expect(ballSpot(at('ATL 4', '1st & Goal at ATL 4', 4))).toEqual({ x: 96, dir: 1, firstDown: undefined, goalToGo: true });
    expect(ballSpot(at('XYZ 20'))).toBeUndefined();
    expect(ballSpot({ ...base, situation: undefined })).toBeUndefined();
  });
});
