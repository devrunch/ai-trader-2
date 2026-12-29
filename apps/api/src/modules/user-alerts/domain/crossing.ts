import type { CrossDirection } from '@aitrader/contracts';

export type Side = 'above' | 'below' | 'at';

export function touched(prevPrice: number, high: number, low: number, close: number): { max: number; min: number } {
  return { max: Math.max(prevPrice, high, close), min: Math.min(prevPrice, low, close) };
}

export const sideOf = (price: number, level: number): Side => price > level ? 'above' : price < level ? 'below' : 'at';

/** TradingView's crossover: from the other side or the level itself, strictly beyond it. */
export function crossedLevel(prevSide: Side, max: number, min: number, level: number, direction: CrossDirection): 'up' | 'down' | null {
  if (direction !== 'down' && prevSide !== 'above' && max > level) return 'up';
  if (direction !== 'up' && prevSide !== 'below' && min < level) return 'down';
  return null;
}
