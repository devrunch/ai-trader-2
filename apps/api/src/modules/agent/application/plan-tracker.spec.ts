import { describe, expect, it, vi } from 'vitest';
import { PlanTracker, type PlanOutcomeStore, type PlanRecord } from './plan-tracker';

const T0 = Date.parse('2026-11-26T07:50:00Z');
const M = 60_000;
const plan: PlanRecord & { status: 'pending' } = { id: 'p1', userId: 'u1', symbol: 'OANDA:XAUUSD', interval: '15', side: 'sell', entry: 3564, stopLoss: 3575, target: 3547.5,
  horizon: 'intraday', confidence: 0.6, skill: null, createdAt: T0, dailyTrend: 'up', hourlyTrend: 'up', againstTrend: true, stopAtr: 2.75, status: 'pending' };
const bar = (i: number, low: number, high: number) => ({ time: T0 + i * 15 * M, open: (low + high) / 2, high, low, close: (low + high) / 2 });

describe('PlanTracker', () => {
  it('grades waiting plans and saves only the ones that moved; unreadable bars are retried next time', async () => {
    const saveGrade = vi.fn().mockResolvedValue(undefined);
    const store: PlanOutcomeStore = { record: vi.fn(), saveGrade, ungraded: () => Promise.resolve([plan, { ...plan, id: 'p2' }, { ...plan, id: 'p3', symbol: 'NSE:DOWN' }]) };
    const since = vi.fn((symbol: string) => (symbol === 'NSE:DOWN' ? Promise.reject(new Error('down'))
      : Promise.resolve([bar(0, 3558, 3566), bar(1, 3565, 3576)])));
    const tracker = new PlanTracker(store, { latest: vi.fn(), since }, () => T0 + 2 * 15 * M);
    expect(await tracker.gradeDue()).toBe(2);
    expect(saveGrade).toHaveBeenCalledWith('p1', expect.objectContaining({ status: 'stop', r: -1 }));
    expect(saveGrade).not.toHaveBeenCalledWith('p3', expect.anything());
  });

  it('checks a plan against its own, hourly and daily bars', async () => {
    const latest = vi.fn<(symbol: string, interval: string, limit: number) => Promise<never[]>>().mockResolvedValue([]);
    await new PlanTracker({ record: vi.fn(), saveGrade: vi.fn(), ungraded: vi.fn() }, { latest, since: vi.fn() }, Date.now)
      .check({ symbol: 'OANDA:XAUUSD', interval: '15', side: 'sell', entry: 3564, stopLoss: 3570 });
    expect(latest.mock.calls.map(c => c[1])).toEqual(['15', '60', '1D']);
  });
});
