import type { PaperProduct } from '@aitrader/contracts';
import { roundMoney } from './money';
import type { Segment } from './segment';

/**
 * Fraction of notional blocked per unit of exposure. A simplification of SPAN plus exposure margin:
 * delivery pays in full, intraday equity gets 5x (SEBI's 20% minimum upfront margin), futures block 15%,
 * long options block the premium, and a written option blocks its premium plus SHORT_OPTION_RATE of the strike value.
 */
export function marginRate(segment: Segment, product: PaperProduct): number {
  switch (segment) {
    case 'equity': return product === 'CNC' ? 1 : 0.2;
    case 'us-equity': return product === 'CNC' ? 1 : 0.25; // US intraday buying power is 4x
    case 'futures': case 'commodity': return 0.15;
    case 'forex': return 0.05; // 20:1, a common retail limit for major pairs
    case 'options': return 1;
  }
}

/** Margin on a written option, as a share of the strike value on top of the premium: above a broker's SPAN plus exposure for index options, on the safe side. */
export const SHORT_OPTION_RATE = 0.1;

/** The strike in an option symbol (`ROOT<yymmdd><C|P><strike>`); null for anything else. */
export function strikeOf(instrumentId: string): number | null {
  const match = /\d{6}[CP](\d+(?:\.\d+)?)$/.exec(instrumentId);
  return match?.[1] ? Number(match[1]) : null;
}

/** Margin per unit: a written option with a known strike blocks premium plus a share of the strike; everything else its rate of the price. */
function unitMargin(e: { segment: Segment; product: PaperProduct; instrumentId?: string | undefined; short: boolean }, price: number): number {
  const strike = e.segment === 'options' && e.short && e.instrumentId ? strikeOf(e.instrumentId) : null;
  return strike === null ? price * marginRate(e.segment, e.product) : price + SHORT_OPTION_RATE * strike;
}

interface Exposure { quantity: number; segment: Segment; product: PaperProduct; instrumentId?: string | undefined }

export function usedMargin(positions: ReadonlyArray<Exposure & { averagePrice: number }>,
  openEntries: ReadonlyArray<Exposure & { price: number; side?: 'buy' | 'sell' }>): number {
  const held = positions.reduce((sum, p) => sum + Math.abs(p.quantity) * unitMargin({ ...p, short: p.quantity < 0 }, p.averagePrice), 0);
  const working = openEntries.reduce((sum, o) => sum + Math.abs(o.quantity) * unitMargin({ ...o, short: o.side === 'sell' }, o.price), 0);
  return roundMoney(held + working);
}
