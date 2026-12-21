import type { PaperOrder, PaperPosition } from '@aitrader/contracts';
import { formatMoney, formatPnl } from './paper-format';

/** One horizontal line on the chart: a position's entry, its stop-loss or target, or a working order. */
export type ChartLine =
  | { key: string; kind: 'position'; price: number; tone: 'up' | 'down'; label: string; position: PaperPosition }
  | { key: string; kind: 'stop' | 'target' | 'order'; price: number; tone: 'up' | 'down' | 'accent'; label: string; order: PaperOrder };

const TYPE: Record<PaperOrder['type'], string> = { market: 'market', limit: 'limit', stop: 'SL-M', stop_limit: 'SL' };

/** The lines for the instrument on the chart; `ids` holds the chart symbol and, for a continuous future, the contract it stands for. */
export function chartLines(positions: readonly PaperPosition[], orders: readonly PaperOrder[], ids: ReadonlySet<string>): ChartLine[] {
  const lines: ChartLine[] = [];
  for (const p of positions) {
    if (p.quantity === 0 || !ids.has(p.instrumentId)) continue;
    const pnl = p.unrealisedPnl === null ? '' : ` · ${formatPnl(p.unrealisedPnl, p.currency)}`;
    lines.push({ key: `pos:${p.instrumentId}:${p.product}`, kind: 'position', price: p.averagePrice, tone: (p.unrealisedPnl ?? 0) >= 0 ? 'up' : 'down',
      label: `${p.quantity > 0 ? 'Long' : 'Short'} ${String(Math.abs(p.quantity))} ${p.product}${pnl}`, position: p });
  }
  for (const o of orders) {
    if (o.status !== 'open' || !ids.has(o.instrumentId)) continue;
    const price = o.type === 'stop' || o.type === 'stop_limit' ? o.triggerPrice : o.limitPrice;
    if (price === null) continue;
    const at = formatMoney(price, o.currency);
    if (o.parentOrderId !== null) {
      const stop = o.type === 'stop';
      lines.push({ key: `ord:${o.id}`, kind: stop ? 'stop' : 'target', price, tone: stop ? 'down' : 'up', label: `${stop ? 'Stop' : 'Target'} ${at}${o.trailBy === null ? '' : ` · trailing ${String(o.trailBy)}`}`, order: o });
    } else {
      lines.push({ key: `ord:${o.id}`, kind: 'order', price, tone: 'accent', label: `${o.side === 'buy' ? 'Buy' : 'Sell'} ${String(o.quantity)} ${TYPE[o.type]} @ ${at}`, order: o });
    }
  }
  return lines;
}
