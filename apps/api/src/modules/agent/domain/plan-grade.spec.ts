import { describe, expect, it } from 'vitest';
import { gradePlan } from './plan-grade';

const M = 60_000;
const T0 = Date.parse('2026-11-26T07:50:00Z');
const bar = (i: number, low: number, high: number, close = (low + high) / 2) => ({ time: T0 + i * 15 * M, open: close, high, low, close });
const short = { side: 'sell' as const, entry: 3564, stopLoss: 3575, target: 3547.5, horizon: 'intraday' as const, createdAt: T0 };

describe('gradePlan', () => {
  it('waits for the entry, then the stop decides it at -1R', () => {
    const bars = [bar(0, 3550, 3560), bar(1, 3558, 3566), bar(2, 3565, 3576)];
    expect(gradePlan(short, bars, T0 + 3 * 15 * M)).toMatchObject({ status: 'stop', r: -1, enteredAt: T0 + 15 * M, exitedAt: T0 + 30 * M });
  });

  it('pays reward:risk when the target comes first', () => {
    const bars = [bar(0, 3560, 3566), bar(1, 3550, 3562), bar(2, 3545, 3552)];
    expect(gradePlan(short, bars, T0 + 3 * 15 * M)).toMatchObject({ status: 'target', r: 1.5 });
  });

  it('counts a bar touching both stop and target as the stop', () => {
    expect(gradePlan(short, [bar(0, 3562, 3566), bar(1, 3540, 3580)], T0 + 2 * 15 * M)).toMatchObject({ status: 'stop', r: -1 });
  });

  it('is pending before the entry, expired once the entry window passes, open while running', () => {
    expect(gradePlan(short, [bar(0, 3540, 3550)], T0 + 60 * M).status).toBe('pending');
    expect(gradePlan(short, [bar(0, 3540, 3550)], T0 + 25 * 60 * M).status).toBe('expired');
    expect(gradePlan(short, [bar(0, 3560, 3566), bar(1, 3558, 3568)], T0 + 2 * 15 * M).status).toBe('open');
  });

  it('closes an entered plan at the last close when the hold window ends', () => {
    const bars = [bar(0, 3560, 3566, 3564), bar(1, 3556, 3562, 3558)];
    expect(gradePlan(short, bars, T0 + 2 * 86_400_000)).toMatchObject({ status: 'timeout', exitPrice: 3558, r: 0.55 });
  });
});
