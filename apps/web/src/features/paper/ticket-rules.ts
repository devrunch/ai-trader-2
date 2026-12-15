import type { InstrumentSummary, PaperOrderType, PaperProduct } from '@aitrader/contracts';
import type { TicketValues } from './use-paper';

type InstrumentType = InstrumentSummary['type'];

export const ORDER_TYPES: Array<{ value: PaperOrderType; label: string }> = [
  { value: 'market', label: 'Market' }, { value: 'limit', label: 'Limit' }, { value: 'stop', label: 'SL-M (stop market)' }, { value: 'stop_limit', label: 'SL (stop limit)' },
];

/** Shares and ETFs: intraday or delivery. Futures, options, commodities and FX: intraday or overnight. */
export function productsFor(type: InstrumentType | undefined): Array<{ value: PaperProduct; label: string }> {
  const intraday = { value: 'MIS' as const, label: 'Intraday (MIS)' };
  return type === 'stock' || type === 'etf' || type === undefined ? [intraday, { value: 'CNC', label: 'Delivery (CNC)' }] : [intraday, { value: 'NRML', label: 'Overnight (NRML)' }];
}

/** The product a new order starts with: MIS when trading intraday, else delivery for shares and positional for everything else. */
export function defaultProduct(intraday: boolean, type: InstrumentType | undefined): PaperProduct {
  if (intraday) return 'MIS';
  return type === 'stock' || type === 'etf' ? 'CNC' : type === undefined ? 'MIS' : 'NRML';
}

const num = (value: string): number | null => (value.trim() === '' || !Number.isFinite(Number(value)) ? null : Number(value));

/** Risk per unit and reward:risk once the entry, stop-loss and target are all known; a market order has no entry price yet. */
export function ticketRisk(values: TicketValues): { risk: number; rewardRisk: number | null } | null {
  const entry = values.type === 'limit' || values.type === 'stop_limit' ? num(values.limitPrice) : values.type === 'stop' ? num(values.triggerPrice) : null;
  const stop = num(values.stopLoss); const target = num(values.target);
  if (entry === null || stop === null) return null;
  const risk = Math.abs(entry - stop);
  return { risk, rewardRisk: target === null || risk === 0 ? null : Math.round((Math.abs(target - entry) / risk) * 100) / 100 };
}
