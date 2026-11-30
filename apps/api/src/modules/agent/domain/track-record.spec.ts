import { describe, expect, it } from 'vitest';
import { setupVerdict, tally, trackRecord, type GradedPlan } from './track-record';

const plan = (over: Partial<GradedPlan>): GradedPlan => ({ symbol: 'OANDA:XAUUSD', skill: null, againstTrend: false, confidence: 0.6, status: 'stop', r: -1, blocked: null, source: 'chat', ...over });
const many = (n: number, over: Partial<GradedPlan>): GradedPlan[] => Array.from({ length: n }, () => plan(over));

describe('track record', () => {
  it('tallies entered plans only for win rate and average R; an expired plan was never entered', () => {
    expect(tally([plan({ status: 'target', r: 2 }), plan({ status: 'stop', r: -1 }), plan({ status: 'timeout', r: -0.5 }), plan({ status: 'expired', r: null })]))
      .toEqual({ plans: 4, entered: 3, wins: 1, winRate: 0.33, avgR: 0.17, totalR: 0.5 });
    expect(tally([])).toEqual({ plans: 0, entered: 0, wins: 0, winRate: null, avgR: null, totalR: 0 });
  });

  it('splits the record by market, skill, trend, what the checks would have refused, and stated confidence', () => {
    const record = trackRecord([plan({ status: 'target', r: 1.5, confidence: 0.8, skill: 'orb' }), plan({ symbol: 'NSE:NIFTY1!', againstTrend: true, blocked: 'too wide', confidence: 0.4 })]);
    expect(record.overall).toMatchObject({ entered: 2, totalR: 0.5 });
    expect(record.byMarket).toEqual(expect.arrayContaining([{ key: 'OANDA', ...tally([plan({ status: 'target', r: 1.5 })]) }]));
    expect(record.bySkill.map(s => s.key)).toEqual(['orb', 'none']);
    expect(record.byTrend.map(t => [t.key, t.entered])).toEqual([['with', 1], ['against', 1]]);
    expect(record.byChecks.map(t => [t.key, t.avgR])).toEqual([['passed', 1.5], ['would refuse', -1]]);
    expect(record.byConfidence.map(t => [t.key, t.wins])).toEqual([['0.70+', 1], ['under 0.50', 0]]);
  });

  it('finds the closest setup with enough graded plans: same symbol and trend side, then the skill, then the market and trend side', () => {
    const rows = [...many(6, { symbol: 'OANDA:XAUUSD' }), ...many(12, { symbol: 'OANDA:EURUSD', status: 'target', r: 1 })];
    expect(setupVerdict(rows, { symbol: 'OANDA:XAUUSD', skill: null, againstTrend: false })).toMatchObject({ basis: 'OANDA plans with the trend', weak: false, refuse: false });
    expect(setupVerdict(many(12, {}), { symbol: 'OANDA:XAUUSD', skill: null, againstTrend: false })).toMatchObject({ basis: 'OANDA:XAUUSD plans with the trend', weak: true });
    expect(setupVerdict(many(12, { skill: 'orb', symbol: 'NSE:X' }), { symbol: 'OANDA:XAUUSD', skill: 'orb', againstTrend: false })).toMatchObject({ basis: 'the orb skill', weak: true, refuse: false });
    expect(setupVerdict(many(5, {}), { symbol: 'OANDA:XAUUSD', skill: null, againstTrend: false })).toBeNull();
  });

  it('refuses a setup that lost clearly over many plans', () => {
    const rows = [...many(16, { r: -1 }), ...many(4, { status: 'target', r: 1.5 })];
    expect(setupVerdict(rows, { symbol: 'OANDA:XAUUSD', skill: null, againstTrend: false })).toMatchObject({ refuse: true, tally: { entered: 20, avgR: -0.5 } });
  });
});
