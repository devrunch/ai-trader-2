import type { CrossDirection } from '@aitrader/contracts';

export type Side = 'above' | 'below';

export function touched(prevPrice: number, high: number, low: number, close: number): { max: number; min: number } {
  return { max: Math.max(prevPrice, high, close), min: Math.min(prevPrice, low, close) };
}

export const sideOf = (price: number, level: number): Side => price >= level ? 'above' : 'below';

export function crossedLevel(prevSide: Side, max: number, min: number, level: number, direction: CrossDirection): 'up' | 'down' | null {
  if (direction !== 'down' && prevSide === 'below' && max >= level) return 'up';
  if (direction !== 'up' && prevSide === 'above' && min <= level) return 'down';
  return null;
}
