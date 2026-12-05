import type { ActionCardDto, AgentAction } from '@aitrader/contracts';
import { describe, expect, it, vi } from 'vitest';
import { buildPlan, buildTradePlanTools } from './trade-plan-tools';

const ctx = { userId: 'u1', conversationId: 'c1', turnId: 't1' };
const deps = { limiter: { take: () => Promise.resolve(true) }, audit: () => undefined };
const card = (action: AgentAction): ActionCardDto => ({ id: '0b7f3c52-7c6e-4f0e-9a3b-1d2e3f4a5b6c', action, state: 'pending', reason: null, expiresAt: '2026-11-13T00:00:00.000Z', drawing: null });

function setup(cash = 1_000_000) {
  const propose = vi.fn((_userId: string, action: AgentAction) => Promise.resolve(card(action)));
  const [tool] = buildTradePlanTools({ account: () => Promise.resolve({ initialCash: cash, currency: 'INR' }), propose, id: () => '6f2b8a0e-4f7d-4a1b-9c0e-2d4f6a8b0c1d' }, deps);
  return { tool, propose };
}
const input = { symbol: 'NSE:RELIANCE', interval: '5', side: 'buy', entry: 1335.4, stopLoss: 1331.2, targets: [1344], confidence: 0.65, rationale: 'Pullback held the EMA50 after a breakout.' };

describe('presentTradePlan', () => {
  it('returns the plan with reward:risk, a size at 0.5% risk and a paper order card to confirm', async () => {
    const { tool, propose } = setup();
    const result = await tool?.call(ctx, input);
    expect(result).toMatchObject({ ok: true, data: { rewards: [{ price: 1344, rewardRisk: 2.05 }], sizing: { quantity: 1190, riskAmount: 4998, currency: 'INR' },
      orderCard: { state: 'pending', action: { kind: 'place-order', side: 'buy', type: 'limit', product: 'MIS', quantity: 1190, limitPrice: 1335.4, stopLoss: 1331.2, target: 1344 } } } });
    expect(propose).toHaveBeenCalledOnce();
  });

  it('refuses levels that do not fit the side, with a reason the model can fix', async () => {
    const { tool, propose } = setup();
    const result = await tool?.call(ctx, { ...input, stopLoss: 1340 });
    expect(result).toMatchObject({ ok: false });
    expect(JSON.stringify(result)).toContain('stop below the entry');
    expect(propose).not.toHaveBeenCalled();
  });

  it('shows the plan without an order when one unit already risks more than the budget', async () => {
    const { tool, propose } = setup(500);
    const result = await tool?.call(ctx, input);
    expect(result).toMatchObject({ ok: true, data: { sizing: null, orderCard: null } });
    expect(propose).not.toHaveBeenCalled();
  });

  it('refuses a stop the server finds too wide on real bars, saying how far it may be', async () => {
    const propose = vi.fn((_u: string, action: AgentAction) => Promise.resolve(card(action)));
    const check = vi.fn().mockResolvedValue({ atr: 4, stopAtr: 2.75, daily: 'up', hourly: 'up', againstTrend: true, problem: 'the stop is 2.75x ATR(14) on the 15 chart; keep it within 2.5x (at most 10 from entry) or use a higher timeframe' });
    const [tool] = buildTradePlanTools({ account: () => Promise.resolve({ initialCash: 100_000, currency: 'USD' }), propose, id: () => '6f2b8a0e-4f7d-4a1b-9c0e-2d4f6a8b0c1d', check }, deps);
    const result = await tool?.call(ctx, { ...input, symbol: 'OANDA:XAUUSD', interval: '15', side: 'sell', entry: 3564, stopLoss: 3575, targets: [3547.5], confidence: 0.6 });
    expect(result).toMatchObject({ ok: false });
    expect(JSON.stringify(result)).toContain('keep it within 2.5x (at most 10 from entry)');
    expect(propose).not.toHaveBeenCalled();
  });

  it('caps the confidence of a trade against the daily and hourly trend, reports the checks and records the plan for grading', async () => {
    const propose = vi.fn((_u: string, action: AgentAction) => Promise.resolve(card(action)));
    const check = vi.fn().mockResolvedValue({ atr: 4, stopAtr: 1.5, daily: 'up', hourly: 'up', againstTrend: true, problem: null });
    const record = vi.fn().mockResolvedValue(undefined);
    const [tool] = buildTradePlanTools({ account: () => Promise.resolve({ initialCash: 100_000, currency: 'USD' }), propose, id: () => '6f2b8a0e-4f7d-4a1b-9c0e-2d4f6a8b0c1d', check, record }, deps);
    const result = await tool?.call(ctx, { ...input, symbol: 'OANDA:XAUUSD', interval: '15', side: 'sell', entry: 3564, stopLoss: 3570, targets: [3552], confidence: 0.6 });
    expect(result).toMatchObject({ ok: true, data: { confidence: 0.45, checks: { dailyTrend: 'up', hourlyTrend: 'up', againstTrend: true, stopAtr: 1.5 } } });
    expect(record).toHaveBeenCalledWith('u1', expect.objectContaining({ symbol: 'OANDA:XAUUSD', confidence: 0.45 }), expect.objectContaining({ againstTrend: true }), undefined);
  });

  it('still shows the plan when the bars for the checks cannot be read', async () => {
    const propose = vi.fn((_u: string, action: AgentAction) => Promise.resolve(card(action)));
    const [tool] = buildTradePlanTools({ account: () => Promise.resolve({ initialCash: 1_000_000, currency: 'INR' }), propose, id: () => '6f2b8a0e-4f7d-4a1b-9c0e-2d4f6a8b0c1d',
      check: () => Promise.reject(new Error('provider down')) }, deps);
    expect(await tool?.call(ctx, input)).toMatchObject({ ok: true, data: { checks: null, confidence: 0.65 } });
  });

  it('refuses a setup that has lost clearly over many graded plans, saying which and by how much', async () => {
    const propose = vi.fn((_u: string, action: AgentAction) => Promise.resolve(card(action)));
    const verdict = vi.fn().mockResolvedValue({ basis: 'NSE:RELIANCE plans with the trend', tally: { plans: 24, entered: 22, wins: 5, winRate: 0.23, avgR: -0.41, totalR: -9 }, weak: true, refuse: true });
    const [tool] = buildTradePlanTools({ account: () => Promise.resolve({ initialCash: 1_000_000, currency: 'INR' }), propose, id: () => '6f2b8a0e-4f7d-4a1b-9c0e-2d4f6a8b0c1d', verdict }, deps);
    const result = await tool?.call(ctx, input);
    expect(result).toMatchObject({ ok: false });
    expect(JSON.stringify(result)).toContain('NSE:RELIANCE plans with the trend lost over 22 graded plans (win rate 23%, average -0.41R)');
    expect(propose).not.toHaveBeenCalled();
  });

  it('caps the confidence of a setup that loses on average and shows its record', async () => {
    const propose = vi.fn((_u: string, action: AgentAction) => Promise.resolve(card(action)));
    const verdict = vi.fn().mockResolvedValue({ basis: 'the orb skill', tally: { plans: 12, entered: 11, wins: 4, winRate: 0.36, avgR: -0.12, totalR: -1.3 }, weak: true, refuse: false });
    const [tool] = buildTradePlanTools({ account: () => Promise.resolve({ initialCash: 1_000_000, currency: 'INR' }), propose, id: () => '6f2b8a0e-4f7d-4a1b-9c0e-2d4f6a8b0c1d', verdict }, deps);
    expect(await tool?.call(ctx, { ...input, skill: 'orb' })).toMatchObject({ ok: true, data: { confidence: 0.35, trackRecord: { basis: 'the orb skill', entered: 11, winRate: 0.36, avgR: -0.12 } } });
    expect(verdict).toHaveBeenCalledWith({ symbol: 'NSE:RELIANCE', skill: 'orb', againstTrend: null });
  });

  it('does not judge a time-machine replay by the record it helps build', async () => {
    const verdict = vi.fn();
    const plan = await buildPlan({ account: () => Promise.resolve({ initialCash: 1_000_000, currency: 'INR' }), propose: vi.fn().mockResolvedValue(null), id: () => 'x', verdict }, 'u1',
      { ...input, side: 'buy', interval: '5', horizon: 'intraday' }, { id: '6f2b8a0e-4f7d-4a1b-9c0e-2d4f6a8b0c1d', at: 0, source: 'replay' });
    expect(verdict).not.toHaveBeenCalled();
    expect(plan.trackRecord).toBeNull();
  });
});

describe('calibrated confidence', () => {
  const deps = { limiter: { take: () => Promise.resolve(true) }, audit: () => undefined };
  const propose = vi.fn((_u: string, action: AgentAction) => Promise.resolve(card(action)));
  const base = { account: () => Promise.resolve({ initialCash: 1_000_000, currency: 'INR' }), propose, id: () => '6f2b8a0e-4f7d-4a1b-9c0e-2d4f6a8b0c1d' };

  it('replaces the stated confidence with the win rate its band achieved, and says so', async () => {
    const calibrate = vi.fn().mockResolvedValue({ stated: 0.65, observed: 0.25, entered: 20 });
    const [tool] = buildTradePlanTools({ ...base, calibrate }, deps);
    expect(await tool?.call(ctx, input)).toMatchObject({ ok: true, data: { confidence: 0.25, calibration: { stated: 0.65, observed: 0.25, entered: 20 } } });
    expect(calibrate).toHaveBeenCalledWith(0.65);
  });

  it('keeps the trend cap below a calibrated confidence', async () => {
    const check = vi.fn().mockResolvedValue({ atr: 4, stopAtr: 1, daily: 'down', hourly: 'down', againstTrend: true, problem: null });
    const [tool] = buildTradePlanTools({ ...base, check, calibrate: () => Promise.resolve({ stated: 0.65, observed: 0.6, entered: 30 }) }, deps);
    expect(await tool?.call(ctx, input)).toMatchObject({ ok: true, data: { confidence: 0.45 } });
  });

  it('shows the stated confidence until a band has enough graded plans', async () => {
    const [tool] = buildTradePlanTools({ ...base, calibrate: () => Promise.resolve(null) }, deps);
    expect(await tool?.call(ctx, input)).toMatchObject({ ok: true, data: { confidence: 0.65, calibration: null } });
  });
});

describe('the paper order behind a plan', () => {
  const deps = { limiter: { take: () => Promise.resolve(true) }, audit: () => undefined };
  const gold = { symbol: 'OANDA:XAUUSD', interval: '5', side: 'sell', entry: 3634.5, stopLoss: 3639.5, confidence: 0.6, rationale: 'Hourly downtrend continuation in London.' };

  it('uses the first target that clears the 1.5R risk rule, so the order is not blocked at apply', async () => {
    const propose = vi.fn((_u: string, action: AgentAction) => Promise.resolve(card(action)));
    const [tool] = buildTradePlanTools({ account: () => Promise.resolve({ initialCash: 100_000, currency: 'USD' }), propose, id: () => '6f2b8a0e-4f7d-4a1b-9c0e-2d4f6a8b0c1d' }, deps);
    await tool?.call(ctx, { ...gold, targets: [3630.8, 3624.5] });
    expect(propose).toHaveBeenCalledWith('u1', expect.objectContaining({ kind: 'place-order', target: 3624.5 }));
  });

  it('refuses a plan whose best target is under 1.5R, saying where a target would need to be', async () => {
    const propose = vi.fn((_u: string, action: AgentAction) => Promise.resolve(card(action)));
    const [tool] = buildTradePlanTools({ account: () => Promise.resolve({ initialCash: 100_000, currency: 'USD' }), propose, id: () => '6f2b8a0e-4f7d-4a1b-9c0e-2d4f6a8b0c1d' }, deps);
    const result = await tool?.call(ctx, { ...gold, targets: [3630.8] });
    expect(result).toMatchObject({ ok: false });
    expect(JSON.stringify(result)).toContain('the best target gives 0.74R; a paper order needs at least 1.5R (a target at or below 3627)');
    expect(propose).not.toHaveBeenCalled();
  });
});
