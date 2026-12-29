import { describe, expect, it } from 'vitest';
import { findDivergences } from './divergence';
import { InvalidDivergenceInputError } from './errors';

const OPTS = { left: 5, right: 5, minBars: 5, maxBars: 60 };
const TIMES = Array.from({ length: 40 }, (_, i) => 1_000 + i * 60);
const time = (i: number): number => 1_000 + i * 60;

// Osc: trough -10 at bar 10, peak 4 at bar 17, higher trough -6 at bar 25.
const BULL_OSC = [
  0, -1, -2, -3, -4, -5, -6, -7, -8, -9,
  -10, -8, -6, -4, -2, 0, 2, 4, 3, 2,
  0, -1, -2, -3, -5, -6, -5, -4, -3, -2,
  -1, 0, 1, 2, 3, 4, 5, 6, 7, 8,
];
// Price low 90 at bar 10, lower low 85 at bar 25.
const BULL_LOWS = [
  100, 100, 100, 100, 100, 100, 100, 100, 100, 100,
  90, 100, 100, 100, 100, 100, 100, 100, 100, 100,
  100, 100, 100, 100, 100, 85, 100, 100, 100, 100,
  100, 100, 100, 100, 100, 100, 100, 100, 100, 100,
];
const BULL = { times: TIMES, lows: BULL_LOWS, highs: BULL_LOWS.map((v) => v + 10), osc: BULL_OSC };

// Osc: peak 6 at bar 10, trough -4 at bar 17, higher peak 10 at bar 25.
const BEAR_OSC = [
  -4, -3, -2, -1, 0, 1, 2, 3, 4, 5,
  6, 5, 3, 2, 0, -1, -3, -4, -2, 0,
  2, 4, 6, 8, 9, 10, 9, 8, 7, 6,
  5, 4, 3, 2, 1, 0, -1, -2, -3, -4,
];
// Price high 120 at bar 10, lower high 115 at bar 25.
const BEAR_HIGHS = [
  100, 100, 100, 100, 100, 100, 100, 100, 100, 100,
  120, 100, 100, 100, 100, 100, 100, 100, 100, 100,
  100, 100, 100, 100, 100, 115, 100, 100, 100, 100,
  100, 100, 100, 100, 100, 100, 100, 100, 100, 100,
];
const BEAR = { times: TIMES, highs: BEAR_HIGHS, lows: BEAR_HIGHS.map((v) => v - 10), osc: BEAR_OSC };

/** Flips a series upside down, turning each bullish shape into its bearish twin and back. */
const mirror = (s: typeof BULL): typeof BULL => ({
  times: s.times,
  highs: s.lows.map((v) => 200 - v),
  lows: s.highs.map((v) => 200 - v),
  osc: s.osc.map((v) => -v),
});

describe('findDivergences', () => {
  it('finds a regular bullish divergence', () => {
    expect(findDivergences(BULL, OPTS)).toEqual([{
      kind: 'regular-bullish',
      from: { time: time(10), price: 90, osc: -10 },
      to: { time: time(25), price: 85, osc: -6 },
      confirmedAt: time(30),
    }]);
  });

  it('reports nothing before the confirmation bar closes', () => {
    const cut = <T>(values: T[]): T[] => values.slice(0, 30);
    const input = { times: cut(TIMES), highs: cut(BULL.highs), lows: cut(BULL.lows), osc: cut(BULL.osc) };
    expect(findDivergences(input, OPTS)).toEqual([]);
  });

  it('ignores pivots closer than minBars and further than maxBars', () => {
    expect(findDivergences(BULL, { ...OPTS, minBars: 16 })).toEqual([]);
    expect(findDivergences(BULL, { ...OPTS, maxBars: 14 })).toEqual([]);
    expect(findDivergences(BULL, { ...OPTS, minBars: 15, maxBars: 15 })).toHaveLength(1);
  });

  it('finds hidden bearish divergence on a mirrored series', () => {
    expect(findDivergences(BEAR, OPTS)).toEqual([{
      kind: 'hidden-bearish',
      from: { time: time(10), price: 120, osc: 6 },
      to: { time: time(25), price: 115, osc: 10 },
      confirmedAt: time(30),
    }]);
  });

  it('finds regular bearish and hidden bullish divergences', () => {
    expect(findDivergences(mirror(BULL), OPTS).map((d) => d.kind)).toEqual(['regular-bearish']);
    expect(findDivergences(mirror(BEAR), OPTS).map((d) => d.kind)).toEqual(['hidden-bullish']);
  });

  it('skips windows that contain a null oscillator value', () => {
    const osc = BULL.osc.map((v, i) => (i === 7 ? null : v));
    expect(findDivergences({ ...BULL, osc }, OPTS)).toEqual([]);
  });

  it('takes the earliest bar of a flat trough as the pivot', () => {
    const osc = BULL.osc.map((v, i) => (i === 11 ? -10 : v));
    expect(findDivergences({ ...BULL, osc }, OPTS)[0]?.from.time).toBe(time(10));
  });

  // Pivot lows at bars 1, 3 and 5; bar 5 diverges from bar 1 but not from bar 3.
  const close = {
    times: [0, 1, 2, 3, 4, 5, 6],
    highs: [20, 20, 20, 20, 20, 20, 20],
    lows: [15, 10, 15, 8, 15, 7, 15],
    osc: [0, -9, 0, -4, 0, -5, 0],
  };

  it('compares only with the nearest qualifying previous pivot', () => {
    const found = findDivergences(close, { left: 1, right: 1, minBars: 1, maxBars: 60 });
    expect(found.map((d) => [d.from.time, d.to.time])).toEqual([[1, 3]]);
  });

  it('looks past a pivot that is too close to the next older one', () => {
    const found = findDivergences(close, { left: 1, right: 1, minBars: 3, maxBars: 60 });
    expect(found.map((d) => [d.from.time, d.to.time])).toEqual([[1, 5]]);
  });

  it('orders both sides by confirmation time', () => {
    const both = { ...close, highs: [20, 20, 20, 20, 25, 20, 20], lows: [15, 10, 15, 8, 15, 9, 15], osc: [0, -9, 0, -4, -1, -5, 0] };
    const found = findDivergences(both, { left: 1, right: 1, minBars: 1, maxBars: 60 });
    expect(found.map((d) => [d.kind, d.confirmedAt])).toEqual([
      ['regular-bullish', 4], ['regular-bearish', 5], ['hidden-bullish', 6],
    ]);
  });

  it('rejects input arrays of different lengths', () => {
    const input = { ...BULL, lows: BULL.lows.slice(1) };
    expect(() => findDivergences(input, OPTS)).toThrow(InvalidDivergenceInputError);
  });
});
