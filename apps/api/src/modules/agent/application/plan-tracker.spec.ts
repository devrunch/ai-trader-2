import type { DeskDecision } from '@aitrader/contracts';
import { describe, expect, it, vi } from 'vitest';
import { PlanTracker, type PlanBars, type PlanHistory, type PlanOutcomeStore, type PlanRecord } from './plan-tracker';

const T0 = Date.parse('2026-11-26T07:50:00Z');
const M = 60_000;
const plan: PlanRecord & { status: 'pending' } = { id: 'p1', userId: 'u1', symbol: 'OANDA:XAUUSD', interval: '15', side: 'sell', entry: 3564, stopLoss: 3575, target: 3547.5,
  horizon: 'intraday', confidence: 0.6, skill: null, createdAt: T0, dailyTrend: 'up', hourlyTrend: 'up', againstTrend: true, stopAtr: 2.75, source: 'chat', blocked: null, status: 'pending' };
const bar = (i: number, low: number, high: number) => ({ time: T0 + i * 15 * M, open: (low + high) / 2, high, low, close: (low + high) / 2 });
const flat = (n: number, range: number) => Array.from({ length: n }, (_, i) => ({ time: T0 - (n - i) * 15 * M, high: 3560 + range / 2, low: 3560 - range / 2, close: 3560 }));
const noHistory: PlanHistory = { deskDecisions: () => Promise.resolve([]), chatPlans: () => Promise.resolve([]) };
const store = (over: Partial<PlanOutcomeStore> = {}): PlanOutcomeStore => ({ record: vi.fn().mockResolvedValue(undefined), saveGrade: vi.fn(), ungraded: vi.fn(), ...over });
const decision = (over: Partial<DeskDecision> = {}): DeskDecision => ({ action: 'SELL', confidence: 0.6, entry: 3564, stopLoss: 3575, target: 3547.5, quantity: 1, skill: 'trend-pullback',
  summary: 'Sold the retest of the broken level.', vetoed: false, vetoReasons: [], ...over });

describe('PlanTracker', () => {
  it('grades waiting plans and saves only the ones that moved; unreadable bars are retried next time', async () => {
    const saveGrade = vi.fn().mockResolvedValue(undefined);
    const s = store({ saveGrade, ungraded: () => Promise.resolve([plan, { ...plan, id: 'p2' }, { ...plan, id: 'p3', symbol: 'NSE:DOWN' }]) });
    const since = vi.fn((symbol: string) => (symbol === 'NSE:DOWN' ? Promise.reject(new Error('down'))
      : Promise.resolve([bar(0, 3558, 3566), bar(1, 3565, 3576)])));
    const tracker = new PlanTracker(s, { latest: vi.fn(), since }, noHistory, () => T0 + 2 * 15 * M);
    expect(await tracker.gradeDue()).toBe(2);
    expect(saveGrade).toHaveBeenCalledWith('p1', expect.objectContaining({ status: 'stop', r: -1 }));
    expect(saveGrade).not.toHaveBeenCalledWith('p3', expect.anything());
  });

  it('checks a plan against its own, hourly and daily bars before the moment it was made', async () => {
    const latest = vi.fn<PlanBars['latest']>().mockResolvedValue([]);
    const tracker = new PlanTracker(store(), { latest, since: vi.fn() }, noHistory, () => T0);
    await tracker.check({ symbol: 'OANDA:XAUUSD', interval: '15', side: 'sell', entry: 3564, stopLoss: 3570 });
    await tracker.check({ symbol: 'OANDA:XAUUSD', interval: '15', side: 'sell', entry: 3564, stopLoss: 3570 }, T0 - 86_400_000);
    expect(latest.mock.calls.map(c => [c[1], c[3]])).toEqual([['15', T0], ['60', T0], ['1D', T0], ['15', T0 - 86_400_000], ['60', T0 - 86_400_000], ['1D', T0 - 86_400_000]]);
  });

  it('reads only bars closed by the moment of the check, so a replay never sees the bar that was still forming', async () => {
    const forming = { time: T0 - 5 * M, high: 3760, low: 3360, close: 3560 };
    const latest = vi.fn<PlanBars['latest']>((_s, interval) => Promise.resolve(interval === '15' ? [...flat(40, 4), forming] : []));
    const check = await new PlanTracker(store(), { latest, since: vi.fn() }, noHistory, () => T0).check({ symbol: 'OANDA:XAUUSD', interval: '15', side: 'sell', entry: 3564, stopLoss: 3575 });
    expect(check?.stopAtr).toBe(2.75);
  });

  it('replays desk decisions as 15-minute intraday plans at their as-of time, noting what the checks would refuse', async () => {
    const record = vi.fn().mockResolvedValue(undefined);
    const latest = vi.fn<PlanBars['latest']>((_s, interval) => Promise.resolve(interval === '15' ? flat(40, 4) : []));
    const history: PlanHistory = { chatPlans: () => Promise.resolve([]), deskDecisions: () => Promise.resolve([
      { id: 'd1', userId: 'u1', symbol: 'OANDA:XAUUSD', asOf: T0, live: false, decision: decision() },
      { id: 'd2', userId: 'u1', symbol: 'OANDA:XAUUSD', asOf: T0, live: true, decision: decision({ stopLoss: 3570 }) },
      { id: 'd3', userId: 'u1', symbol: 'OANDA:XAUUSD', asOf: T0, live: false, decision: decision({ vetoed: true, vetoReasons: ['news at 19:00'] }) },
      { id: 'd4', userId: 'u1', symbol: 'OANDA:XAUUSD', asOf: T0, live: false, decision: decision({ action: 'HOLD' }) }]) };
    expect(await new PlanTracker(store({ record }), { latest, since: vi.fn() }, history, () => T0 + 86_400_000).backfill()).toBe(2);
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ id: 'd1', interval: '15', horizon: 'intraday', side: 'sell', createdAt: T0, source: 'replay', skill: 'trend-pullback',
      stopAtr: 2.75, blocked: expect.stringContaining('keep it within 2.5x') as string }));
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ id: 'd2', source: 'desk', blocked: null }));
  });

  it('replays chat plans at the time their order card was proposed and skips what it cannot read', async () => {
    const record = vi.fn().mockResolvedValue(undefined);
    const shown = { id: '3d1f8e2a-5b6c-4d7e-8f90-a1b2c3d4e5f6', symbol: 'OANDA:XAUUSD', interval: '15', side: 'sell', entry: 3564, stopLoss: 3575, targets: [3547.5], confidence: 0.6, horizon: 'intraday', rationale: 'x', orderCard: null };
    const history: PlanHistory = { deskDecisions: () => Promise.resolve([]), chatPlans: () => Promise.resolve([{ userId: 'u1', at: T0, plan: shown }, { userId: 'u1', at: T0, plan: { id: 'c2' } }]) };
    const tracker = new PlanTracker(store({ record }), { latest: () => Promise.reject(new Error('down')), since: vi.fn() }, history, () => T0 + 86_400_000);
    expect(await tracker.backfill()).toBe(1);
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ id: '3d1f8e2a-5b6c-4d7e-8f90-a1b2c3d4e5f6', createdAt: T0, source: 'chat', target: 3547.5, stopAtr: null, blocked: null }));
  });
});
