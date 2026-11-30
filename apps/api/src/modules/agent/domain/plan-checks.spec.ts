import { describe, expect, it } from 'vitest';
import { atr, checkPlan, trendOf } from './plan-checks';

const series = (start: number, step: number, n: number, range = 2) =>
  Array.from({ length: n }, (_, i) => { const c = start + i * step; return { time: i * 60_000, high: c + range / 2, low: c - range / 2, close: c }; });

describe('plan checks', () => {
  it('reads the trend from close, EMA20 and EMA50', () => {
    expect(trendOf(series(100, 1, 80))).toBe('up');
    expect(trendOf(series(200, -1, 80))).toBe('down');
    expect(trendOf(series(100, 0, 80))).toBe('flat');
    expect(trendOf(series(100, 1, 30))).toBe('flat');
  });

  it('measures the average true range', () => {
    expect(atr(series(100, 0, 40, 2))).toBeCloseTo(2, 5);
    expect(atr(series(100, 0, 10))).toBeNull();
  });

  it('refuses a stop wider than 2.5 ATR and one inside the noise', () => {
    const bars = { plan: series(3560, 0, 40, 4), hourly: series(3500, 1, 80), daily: series(3400, 2, 80) };
    expect(checkPlan({ side: 'sell', entry: 3564, stopLoss: 3575, interval: '15' }, bars)?.problem).toMatch(/2.75x ATR\(14\) on the 15 chart; keep it within 2.5x \(at most 10 from entry\)/);
    expect(checkPlan({ side: 'sell', entry: 3564, stopLoss: 3564.8, interval: '15' }, bars)?.problem).toMatch(/inside normal noise/);
    expect(checkPlan({ side: 'sell', entry: 3564, stopLoss: 3570, interval: '15' }, bars)?.problem).toBeNull();
  });

  it('flags a trade against both the daily and the hourly trend, not against one of them', () => {
    const plan = series(3560, 0, 40, 4);
    expect(checkPlan({ side: 'sell', entry: 3564, stopLoss: 3570, interval: '15' }, { plan, hourly: series(3500, 1, 80), daily: series(3400, 2, 80) })?.againstTrend).toBe(true);
    expect(checkPlan({ side: 'sell', entry: 3564, stopLoss: 3570, interval: '15' }, { plan, hourly: series(3600, -1, 80), daily: series(3400, 2, 80) })?.againstTrend).toBe(false);
    expect(checkPlan({ side: 'buy', entry: 3564, stopLoss: 3558, interval: '15' }, { plan, hourly: series(3500, 1, 80), daily: series(3400, 2, 80) })?.againstTrend).toBe(false);
  });

  it('cannot judge without enough bars', () => {
    expect(checkPlan({ side: 'buy', entry: 100, stopLoss: 98, interval: '15' }, { plan: series(100, 0, 5), hourly: [], daily: [] })).toBeNull();
  });
});
