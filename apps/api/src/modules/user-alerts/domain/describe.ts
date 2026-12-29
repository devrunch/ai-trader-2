import type { AlertCondition, CrossDirection, DivergenceKind, Interval } from '@aitrader/contracts';

const CROSSES: Record<CrossDirection, string> = { up: 'crosses above', down: 'crosses below', either: 'crosses' };
const MOVES: Record<CrossDirection, string> = { up: 'moves up', down: 'moves down', either: 'moves' };
const DIVERGENCES: Record<DivergenceKind, string> = {
  'regular-bullish': 'bullish', 'regular-bearish': 'bearish', 'hidden-bullish': 'hidden bullish', 'hidden-bearish': 'hidden bearish',
};

const minutesLabel = (minutes: number): string => minutes % 60 === 0 ? `${String(minutes / 60)}h` : `${String(minutes)}m`;
const intervalLabel = (interval: Interval): string => /^\d+$/.test(interval) ? minutesLabel(Number(interval)) : interval;
const join = (...parts: (string | undefined)[]): string => parts.filter(Boolean).join(' ');

type SymbolCondition = Exclude<AlertCondition, { kind: 'news' | 'event' }>;

function what(c: SymbolCondition): string {
  switch (c.kind) {
    case 'price-cross': return `${CROSSES[c.direction]} ${String(c.level)}`;
    case 'price-range': return `${c.mode} ${String(c.low)}–${String(c.high)}`;
    case 'price-move': return `${MOVES[c.direction]} ${String(c.percent)}% in ${minutesLabel(c.minutes)}`;
    case 'indicator-value': return join(c.indicator.id.toUpperCase(), c.plot, CROSSES[c.direction], String(c.value));
    case 'indicator-plots': return join(c.indicator.id.toUpperCase(), c.plot, CROSSES[c.direction], c.otherPlot);
    case 'price-indicator': return join('price', CROSSES[c.direction], c.indicator.id.toUpperCase(), c.plot);
    case 'macd-divergence': return `MACD ${c.kinds.map(k => DIVERGENCES[k]).join(' or ')} divergence`;
  }
}

/** The alert's title. */
export function describeCondition(c: AlertCondition): string {
  if (c.kind === 'news' || c.kind === 'event') {
    const names = c.kind === 'news' ? [...c.symbols, ...c.keywords] : [...c.countries, ...(c.title ? [c.title] : [])];
    const label = c.kind === 'news' ? 'News' : 'Event';
    return names.length > 0 ? `${label}: ${names.join(', ')}` : label;
  }
  const interval = 'interval' in c && c.interval ? intervalLabel(c.interval) : undefined;
  return join(c.symbol, interval, what(c));
}

export function fireText(c: AlertCondition, value: number | null): string {
  if (value === null) return describeCondition(c);
  const unit = c.kind === 'price-move' ? '%' : '';
  return `${describeCondition(c)}, ${String(Number(value.toPrecision(8)))}${unit}`;
}
