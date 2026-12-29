import type { Alert } from '../domain/alert';
import { isTickCondition } from '../domain/limits';
import { judgeBars } from './bar-group';
import { judgeEvents, judgeMoves, judgeNews } from './feed-groups';
import type { Outcome, RunContext } from './outcome';
import { replayPrices } from './price-replay';

/** The live path is trusted for price alerts it updated this recently. */
const LIVE_QUIET_MS = 120_000;

export interface Group { name: string; alerts: Alert[]; judge: (ctx: RunContext, alerts: Alert[]) => Promise<Outcome[]> }

function handledLive(ctx: RunContext, alert: Alert): boolean {
  if (!isTickCondition(alert.condition) || ctx.tick.pathOf(alert.id) !== 'tick') return false;
  const last = ctx.tick.lastUpdateAt(alert.id);
  return last !== null && ctx.now - last <= LIVE_QUIET_MS;
}

interface Reader { name: string; judge: (ctx: RunContext, alerts: Alert[]) => Promise<Outcome[]> }

/** Which shared read an alert belongs to. */
function readerOf(alert: Alert): Reader {
  const c = alert.condition;
  if (c.kind === 'news') return { name: 'news', judge: judgeNews };
  if (c.kind === 'event') return { name: 'events', judge: judgeEvents };
  if (c.kind === 'price-move') return { name: `moves ${String(c.minutes)}m`, judge: (ctx, alerts) => judgeMoves(ctx, c.minutes, alerts) };
  if ((c.kind === 'price-cross' || c.kind === 'price-range') && (alert.frequency !== 'once-per-bar-close' || !c.interval)) {
    return { name: `prices ${c.symbol}`, judge: (ctx, alerts) => replayPrices(ctx, c.symbol, alerts) };
  }
  const { symbol, interval = '1' } = c;
  return { name: `bars ${symbol} ${interval}`, judge: (ctx, alerts) => judgeBars(ctx, { symbol, interval }, alerts) };
}

/** Alerts that share a read, minus those the live path is already handling. */
export function groupAlerts(ctx: RunContext, alerts: Alert[]): Group[] {
  const groups = new Map<string, Reader & { alerts: Alert[] }>();
  for (const alert of alerts) {
    if (handledLive(ctx, alert)) continue;
    const reader = readerOf(alert);
    const group = groups.get(reader.name) ?? { ...reader, alerts: [] };
    group.alerts.push(alert);
    groups.set(reader.name, group);
  }
  return [...groups.values()];
}
