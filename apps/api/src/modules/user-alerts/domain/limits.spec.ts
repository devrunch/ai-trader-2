import { describe, expect, it } from 'vitest';
import { EXPIRY_MS, MAX_ACTIVE_PER_USER, isTickCondition } from './limits';

describe('alert limits', () => {
  it('caps active alerts at 200', () => {
    expect(MAX_ACTIVE_PER_USER).toBe(200);
  });

  it('maps each expiry to milliseconds', () => {
    expect(EXPIRY_MS).toEqual({ '1d': 86_400_000, '7d': 604_800_000, '30d': 2_592_000_000, '90d': 7_776_000_000, '1y': 31_536_000_000 });
  });

  it('puts only price crosses and ranges on the tick path', () => {
    expect(isTickCondition({ kind: 'price-cross', symbol: 'NSE:RELIANCE', direction: 'up', level: 100 })).toBe(true);
    expect(isTickCondition({ kind: 'price-range', symbol: 'NSE:RELIANCE', mode: 'enters', low: 100, high: 110 })).toBe(true);
    expect(isTickCondition({ kind: 'price-move', symbol: 'NSE:RELIANCE', percent: 2, direction: 'up', minutes: 15 })).toBe(false);
  });
});
