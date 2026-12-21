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
const onTick = (price: number, tick: number): number => Math.round(Math.round(price / tick) * tick * 1e8) / 1e8;

export interface TicketLevels { entry: number | null; stopLoss: number | null; target: number | null }

/**
 * The entry (limit or trigger, else the last price for a market order) and the stop loss and target as prices. In points
 * they sit that far from the entry, the stop on the losing side and the target on the winning side, rounded to the tick.
 */
export function ticketLevels(values: TicketValues, last: number | undefined, tick: number): TicketLevels {
  const entry = values.type === 'limit' || values.type === 'stop_limit' ? num(values.limitPrice) : values.type === 'stop' ? num(values.triggerPrice) : last ?? null;
  if (values.levelsIn === 'price') return { entry, stopLoss: num(values.stopLoss), target: num(values.target) };
  const away = (points: number | null, sign: number) => (points === null || entry === null ? null : onTick(entry + sign * points, tick));
  const long = values.side === 'buy' ? 1 : -1;
  return { entry, stopLoss: away(num(values.stopLoss), -long), target: away(num(values.target), long) };
}

/** Money at risk and to gain on the whole order, and reward:risk, once the entry and stop loss are known. */
export function ticketRisk(levels: TicketLevels, units: number): { risk: number; reward: number | null; rewardRisk: number | null } | null {
  const { entry, stopLoss, target } = levels;
  if (entry === null || stopLoss === null || !Number.isFinite(units) || units <= 0) return null;
  const perUnit = Math.abs(entry - stopLoss);
  const gain = target === null ? null : Math.abs(target - entry);
  return { risk: perUnit * units, reward: gain === null ? null : gain * units, rewardRisk: gain === null || perUnit === 0 ? null : Math.round((gain / perUnit) * 100) / 100 };
}
