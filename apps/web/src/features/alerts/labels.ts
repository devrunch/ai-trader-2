import type { AlertCondition, AlertExpiry, AlertFrequency, AlertState, CrossDirection, DivergenceKind, Interval, UserAlert } from '@aitrader/contracts';

export type ConditionKind = AlertCondition['kind'];

const CONDITION_LABELS: Record<ConditionKind, string> = {
  'price-cross': 'Price crosses', 'price-range': 'Price range', 'price-move': 'Price move', 'indicator-value': 'Indicator value',
  'indicator-plots': 'Indicator lines', 'price-indicator': 'Price and indicator', 'macd-divergence': 'MACD divergence', news: 'News', event: 'Event',
};
export const KIND_OPTIONS = Object.entries(CONDITION_LABELS) as Array<[ConditionKind, string]>;
export const FREQUENCY_LABELS: Record<AlertFrequency, string> = { once: 'Once', 'once-per-bar': 'Once per bar', 'once-per-bar-close': 'Once per bar close', 'every-time': 'Every time' };
export const EXPIRY_LABELS: Record<AlertExpiry, string> = { '1d': '1 day', '7d': '7 days', '30d': '30 days', '90d': '90 days', '1y': '1 year' };
export const DIVERGENCE_LABELS: Record<DivergenceKind, string> = { 'regular-bullish': 'Bullish', 'regular-bearish': 'Bearish', 'hidden-bullish': 'Hidden bullish', 'hidden-bearish': 'Hidden bearish' };
export const DIRECTION_LABELS: Record<CrossDirection, string> = { up: 'crosses above', down: 'crosses below', either: 'crosses' };
export const MOVE_LABELS: Record<CrossDirection, string> = { up: 'moves up', down: 'moves down', either: 'moves' };
export const STATE_LABELS: Record<AlertState, string> = { active: 'Active', paused: 'Paused', fired: 'Fired', expired: 'Expired' };
export const PATH_LABELS: Record<UserAlert['path'], string> = { tick: 'Live', minute: 'Every minute' };

export function intervalLabel(interval: Interval): string {
  if (!/^\d+$/.test(interval)) return interval;
  const minutes = Number(interval);
  return minutes % 60 === 0 ? `${String(minutes / 60)}h` : `${String(minutes)}m`;
}

const ist = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
export const istTime = (iso: string): string => ist.format(Date.parse(iso));

/** Where "open" goes; news and event alerts name no chart. */
export function chartOf(condition: AlertCondition): { symbol: string; interval: Interval | undefined } | null {
  if (condition.kind === 'news' || condition.kind === 'event') return null;
  return { symbol: condition.symbol, interval: 'interval' in condition ? condition.interval : undefined };
}
