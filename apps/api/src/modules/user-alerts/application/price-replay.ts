import type { Alert } from '../domain/alert';
import { evaluate, type Observation } from '../domain/evaluate';
import { replayed, type Fired, type Outcome, type RunContext } from './outcome';
import type { MinuteBar, Readers } from './readers';

const MINUTE_MS = 60_000;
/** Longer than the slowest feed's delay, so only a real gap counts. */
const NO_DATA_MS = 20 * MINUTE_MS;
const minuteOf = (at: number): number => Math.floor(at / MINUTE_MS) * MINUTE_MS;

/**
 * The first minute not judged yet, in market time: feeds may run behind the clock. `lastCheckedAt` is the start of the first unread minute
 * when the replay wrote it, and inside the judged bar when a live update did; that minute is skipped, as its high and low may predate the
 * stored side.
 */
function since(ctx: RunContext, alert: Alert): number {
  const judged = Math.max(alert.lastCheckedAt ?? 0, ctx.tick.judgedThrough(alert.id) ?? 0);
  // A delayed bar judged after the alert was made opened before it, so `createdAt` only bounds an alert never judged.
  if (judged !== 0) return Math.ceil(judged / MINUTE_MS) * MINUTE_MS;
  // An armed alert already covers the minute it was made in, whose range may predate it.
  return alert.eval.side ? Math.ceil(alert.createdAt / MINUTE_MS) * MINUTE_MS : minuteOf(alert.createdAt);
}

/** The open time of the alert's own interval bar holding `at`; `at` itself for an alert without one. */
export function alertBarTime(minutes: Pick<Readers['minutes'], 'barTime'>, condition: Alert['condition'], at: number): number {
  const interval = 'interval' in condition ? condition.interval : undefined;
  const symbol = 'symbol' in condition ? condition.symbol : '';
  return (interval && minutes.barTime(symbol, interval, at)) ?? at;
}

function observation(ctx: RunContext, alert: Alert, bar: MinuteBar): Observation {
  const { eval: memory } = alert;
  const barTime = alertBarTime(ctx.readers.minutes, alert.condition, bar.time);
  return { kind: 'price', prev: memory.lastValue ?? bar.open, high: bar.high, low: bar.low, close: bar.close, barTime, closed: true,
    fireKey: `m:${String(bar.time)}:${memory.side ?? 'none'}` };
}

const waitingOn = (alert: Alert): Alert => alert.waiting ? alert : { ...alert, waiting: true };

function replay(ctx: RunContext, alert: Alert, bars: MinuteBar[], quiet: boolean): Outcome {
  const from = since(ctx, alert);
  const fresh = bars.filter(b => b.time >= from);
  const newest = fresh.at(-1);
  if (!newest) return replayed(ctx, alert, quiet ? waitingOn(alert) : alert, []);
  let current = alert;
  const fires: Fired[] = [];
  for (const bar of fresh) {
    const step = evaluate(current, observation(ctx, current, bar), ctx.now);
    current = step.alert;
    if (step.fire) fires.push(step.fire);
  }
  const read = { ...current, lastCheckedAt: newest.time + MINUTE_MS };
  const result = replayed(ctx, alert, quiet ? waitingOn(read) : read, fires);
  // The live path holds its own copy of the side.
  return { ...result, publish: result.caughtUp };
}

/** Price levels of one symbol, judged over the completed minutes each alert has not seen. */
export async function replayPrices(ctx: RunContext, symbol: string, alerts: Alert[]): Promise<Outcome[]> {
  const recent = ctx.now - NO_DATA_MS;
  const from = Math.min(minuteOf(recent), ...alerts.map(a => since(ctx, a)));
  const bars = (await ctx.readers.minutes.window([symbol], from, minuteOf(ctx.now), ctx.signal)).get(symbol) ?? [];
  const quiet = ctx.readers.minutes.marketOpen(symbol, ctx.now) && !bars.some(b => b.time >= minuteOf(recent));
  return alerts.map(a => replay(ctx, a, bars, quiet));
}
