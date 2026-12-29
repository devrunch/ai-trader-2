import type { DivergenceKind } from '@aitrader/contracts';
import { InvalidDivergenceInputError } from './errors';

interface DivergencePoint {
  time: number;
  price: number;
  osc: number;
}

export interface Divergence {
  kind: DivergenceKind;
  from: DivergencePoint;
  to: DivergencePoint;
  confirmedAt: number;
}

/** Closed bars only, oldest first. */
export interface DivergenceInput {
  times: number[];
  highs: number[];
  lows: number[];
  osc: (number | null)[];
}

export interface DivergenceOptions {
  left: number;
  right: number;
  minBars: number;
  maxBars: number;
}

interface Side {
  prices: number[];
  /** 1 reads lows, -1 flips every comparison to read highs. */
  sign: 1 | -1;
  regular: DivergenceKind;
  hidden: DivergenceKind;
}

interface Pivot extends DivergencePoint {
  index: number;
  confirmedAt: number;
}

/** The pivot at `index`, or null. A flat extreme belongs to its earliest bar. */
function pivotAt(input: DivergenceInput, side: Side, opts: DivergenceOptions, index: number): Pivot | null {
  const centre = input.osc[index];
  const time = input.times[index];
  const price = side.prices[index];
  const confirmedAt = input.times[index + opts.right];
  if (centre == null || time === undefined || price === undefined || confirmedAt === undefined) return null;
  for (let k = index - opts.left; k <= index + opts.right; k += 1) {
    const value = input.osc[k];
    if (value == null) return null;
    const beyond = (value - centre) * side.sign;
    if (beyond < 0 || (beyond === 0 && k < index)) return null;
  }
  return { index, time, price, osc: centre, confirmedAt };
}

function compare(side: Side, from: Pivot, to: Pivot): Divergence | null {
  const osc = (to.osc - from.osc) * side.sign;
  const price = (to.price - from.price) * side.sign;
  let kind: DivergenceKind;
  if (osc > 0 && price < 0) kind = side.regular;
  else if (osc < 0 && price > 0) kind = side.hidden;
  else return null;
  const point = ({ time, price: p, osc: o }: Pivot): DivergencePoint => ({ time, price: p, osc: o });
  return { kind, from: point(from), to: point(to), confirmedAt: to.confirmedAt };
}

function scan(input: DivergenceInput, side: Side, opts: DivergenceOptions): Divergence[] {
  const pivots: Pivot[] = [];
  const found: Divergence[] = [];
  for (let i = opts.left; i < input.osc.length - opts.right; i += 1) {
    const pivot = pivotAt(input, side, opts, i);
    if (!pivot) continue;
    const previous = pivots.findLast((p) => i - p.index >= opts.minBars && i - p.index <= opts.maxBars);
    const divergence = previous && compare(side, previous, pivot);
    if (divergence) found.push(divergence);
    pivots.push(pivot);
  }
  return found;
}

/** Divergences between price and an oscillator on confirmed pivots, ordered by confirmation time. */
export function findDivergences(input: DivergenceInput, opts: DivergenceOptions): Divergence[] {
  const { times, highs, lows, osc } = input;
  if (highs.length !== times.length || lows.length !== times.length || osc.length !== times.length) {
    throw new InvalidDivergenceInputError('times, highs, lows and osc must have the same length');
  }
  const bullish: Side = { prices: lows, sign: 1, regular: 'regular-bullish', hidden: 'hidden-bullish' };
  const bearish: Side = { prices: highs, sign: -1, regular: 'regular-bearish', hidden: 'hidden-bearish' };
  return [...scan(input, bullish, opts), ...scan(input, bearish, opts)].sort((a, b) => a.confirmedAt - b.confirmedAt);
}
