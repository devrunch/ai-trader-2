import { describe, expect, it } from 'vitest';
import { crossedLevel, sideOf, touched } from './crossing';

describe('crossing', () => {
  it('includes the previous price and the bar extremes in the touched range', () => {
    expect(touched(99, 101, 98.5, 99.5)).toEqual({ max: 101, min: 98.5 });
    expect(touched(105, 101, 100, 100.5)).toEqual({ max: 105, min: 100 });
  });

  it('counts a price on the level as above', () => {
    expect(sideOf(100, 100)).toBe('above');
    expect(sideOf(99.99, 100)).toBe('below');
  });

  it('crosses up only from below and down only from above', () => {
    expect(crossedLevel('below', 100, 99, 100, 'up')).toBe('up');
    expect(crossedLevel('above', 101, 99, 100, 'up')).toBeNull();
    expect(crossedLevel('above', 101, 100, 100, 'down')).toBe('down');
    expect(crossedLevel('below', 101, 99, 100, 'down')).toBeNull();
  });

  it('accepts both ways for either', () => {
    expect(crossedLevel('below', 101, 99, 100, 'either')).toBe('up');
    expect(crossedLevel('above', 101, 99, 100, 'either')).toBe('down');
    expect(crossedLevel('above', 105, 101, 100, 'either')).toBeNull();
  });
});
