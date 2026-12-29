import type { Alert } from '../domain/alert';
import { evaluate, type Observation } from '../domain/evaluate';
import { replayed, type Fired, type Outcome, type RunContext } from './outcome';
import type { MinuteBar } from './readers';

const MINUTE_MS = 60_000;
const minuteOf = (at: number): number => Math.floor(at / MINUTE_MS) * MINUTE_MS;

/** `lastCheckedAt` is the data cursor here: it moves only past minutes that were read. */
const since = (alert: Alert): number => minuteOf(alert.lastCheckedAt ?? alert.createdAt);

function observation(ctx: RunContext, alert: Alert, bar: MinuteBar): Observation {
  const { condition, eval: memory } = alert;
  const interval = 'interval' in condition ? condition.interval : undefined;
  const symbol = 'symbol' in condition ? condition.symbol : '';
  const barTime = (interval && ctx.readers.minutes.barTime(symbol, interval, bar.time)) ?? bar.time;
  return { kind: 'price', prev: memory.lastValue ?? bar.open, high: bar.high, low: bar.low, close: bar.close, barTime, closed: true,
    fireKey: `m:${String(bar.time)}:${memory.side ?? 'none'}` };
}

function replay(ctx: RunContext, alert: Alert, bars: MinuteBar[]): Outcome {
  const fresh = bars.filter(b => b.time >= since(alert));
  const newest = fresh.at(-1);
  if (!newest) {
    const idle = alert.waiting || alert.lastError !== null ? { ...alert, waiting: false, lastError: null } : alert;
    return replayed(ctx, alert, idle, []);
  }
  let current = alert;
  const fires: Fired[] = [];
  for (const bar of fresh) {
    const step = evaluate(current, observation(ctx, current, bar), ctx.now);
    current = step.alert;
    if (step.fire) fires.push(step.fire);
  }
  const result = replayed(ctx, alert, { ...current, lastCheckedAt: newest.time + MINUTE_MS }, fires);
  // The live path holds its own copy of the side.
  return { ...result, publish: result.caughtUp };
}

/** Price levels of one symbol, judged over the completed minutes each alert has not seen. */
export async function replayPrices(ctx: RunContext, symbol: string, alerts: Alert[]): Promise<Outcome[]> {
  const from = Math.min(...alerts.map(since));
  const window = await ctx.readers.minutes.window([symbol], from, minuteOf(ctx.now), ctx.signal);
  return alerts.map(a => replay(ctx, a, window.get(symbol) ?? []));
}
