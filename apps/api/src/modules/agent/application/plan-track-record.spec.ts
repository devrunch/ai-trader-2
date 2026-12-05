import { describe, expect, it, vi } from 'vitest';
import type { GradedPlan } from '../domain/track-record';
import { PlanTrackRecord } from './plan-track-record';

const T0 = Date.parse('2026-11-30T10:00:00Z');
const loss: GradedPlan = { symbol: 'OANDA:XAUUSD', side: 'sell', skill: null, againstTrend: false, confidence: 0.6, status: 'stop', r: -1, blocked: null, source: 'replay',
  createdAt: T0 - 86_400_000, exitedAt: T0 - 82_800_000 };

describe('PlanTrackRecord', () => {
  it('reads the last 120 days of graded plans at most every ten minutes', async () => {
    let now = T0;
    const graded = vi.fn().mockResolvedValue(Array.from({ length: 12 }, () => loss));
    const record = new PlanTrackRecord({ graded }, () => now);
    expect(await record.summary()).toMatchObject({ days: 120, overall: { entered: 12, avgR: -1 } });
    expect(await record.verdict({ symbol: 'OANDA:XAUUSD', skill: null, againstTrend: false })).toMatchObject({ weak: true });
    expect(await record.lessons()).toContain('12 graded trade plans: 0% won, average -1R');
    expect(await record.lessons(T0 - 86_400_000)).toBe('');
    expect(graded).toHaveBeenCalledOnce();
    expect(graded).toHaveBeenCalledWith(T0 - 120 * 86_400_000);
    now += 11 * 60_000;
    await record.summary();
    expect(graded).toHaveBeenCalledTimes(2);
  });
});
