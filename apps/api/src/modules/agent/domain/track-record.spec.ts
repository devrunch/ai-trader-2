import { describe, expect, it } from 'vitest';
import { calibratedConfidence, lessonsText, setupVerdict, tally, trackRecord, type GradedPlan } from './track-record';

const T0 = Date.parse('2026-11-20T04:30:00Z');
const plan = (over: Partial<GradedPlan>): GradedPlan => ({ symbol: 'OANDA:XAUUSD', side: 'sell', skill: null, againstTrend: false, confidence: 0.6, status: 'stop', r: -1, blocked: null, source: 'chat',
  createdAt: T0, exitedAt: T0 + 3_600_000, ...over });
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

  it('writes what the graded trades say: the record, what worked and what lost, and how stated confidence turned out', () => {
    const rows = [...many(6, { symbol: 'NSE:NIFTY', side: 'buy', r: -1 }), ...many(4, { status: 'target', r: 2 }), ...many(2, {}), ...many(5, { confidence: 0.8, status: 'target', r: 1.5 })];
    const text = lessonsText(rows, T0 + 86_400_000);
    expect(text).toContain('17 graded trade plans: 53% won, average 0.44R');
    expect(text).toContain('Lost: NSE buys with the trend: 6 trades, 0% won, average -1R');
    expect(text).toContain('Worked: OANDA sells with the trend: 11 trades, 82% won, average 1.23R');
    expect(text).toContain('Stated confidence 0.70+ won 100%; 0.50-0.69 won 33%');
  });

  it('shows a replay only the trades that had closed by its as-of time, and nothing below five trades', () => {
    expect(lessonsText(many(8, { exitedAt: T0 + 86_400_000 }), T0)).toBe('');
    expect(lessonsText(many(4, {}), T0 + 86_400_000)).toBe('');
  });

  it('calibrates a stated confidence to the win rate its band achieved once 20 plans were graded', () => {
    const rows = [...many(15, { confidence: 0.65 }), ...many(5, { confidence: 0.6, status: 'target', r: 2 })];
    expect(calibratedConfidence(rows, 0.62)).toEqual({ stated: 0.62, observed: 0.25, entered: 20 });
    expect(calibratedConfidence(rows.slice(1), 0.62)).toBeNull();
    expect(calibratedConfidence(rows, 0.8)).toBeNull();
  });
});
