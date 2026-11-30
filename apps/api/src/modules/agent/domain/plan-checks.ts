export interface CheckBar { time: number; high: number; low: number; close: number }
export type Trend = 'up' | 'down' | 'flat';

/** A stop wider than this many ATRs of the plan's timeframe is a guess, not a level; narrower than the minimum is inside normal noise. */
const MAX_STOP_ATR = 2.5;
const MIN_STOP_ATR = 0.3;
/** The most confidence a trade against both the daily and hourly trend may claim. */
export const COUNTER_TREND_CONFIDENCE = 0.45;

function ema(values: readonly number[], length: number): number | null {
  if (values.length < length) return null;
  const k = 2 / (length + 1);
  let value = values.slice(0, length).reduce((a, b) => a + b, 0) / length;
  for (const v of values.slice(length)) value = v * k + value * (1 - k);
  return value;
}

/** Average true range (Wilder) over `length` bars. */
export function atr(bars: readonly CheckBar[], length = 14): number | null {
  if (bars.length <= length) return null;
  const ranges = bars.slice(1).map((b, i) => {
    const prev = bars[i]?.close ?? b.close;
    return Math.max(b.high - b.low, Math.abs(b.high - prev), Math.abs(b.low - prev));
  });
  let value = ranges.slice(0, length).reduce((a, b) => a + b, 0) / length;
  for (const r of ranges.slice(length)) value = (value * (length - 1) + r) / length;
  return value;
}

/** Up when the close is above EMA20 and EMA20 above EMA50, down for the reverse, otherwise flat. */
export function trendOf(bars: readonly CheckBar[]): Trend {
  const closes = bars.map(b => b.close);
  const fast = ema(closes, 20); const slow = ema(closes, 50); const last = closes.at(-1);
  if (fast === null || slow === null || last === undefined) return 'flat';
  if (last > fast && fast > slow) return 'up';
  if (last < fast && fast < slow) return 'down';
  return 'flat';
}

export interface PlanCheck {
  atr: number; stopAtr: number; daily: Trend; hourly: Trend;
  /** Against both the daily and the hourly trend. */
  againstTrend: boolean;
  /** Why the plan cannot be shown as it is, or null. */
  problem: string | null;
}

/** Checks a plan's stop against the timeframe's ATR and its direction against the higher-timeframe trend. Null when there are too few bars to judge. */
export function checkPlan(plan: { side: 'buy' | 'sell'; entry: number; stopLoss: number; interval: string },
  bars: { plan: readonly CheckBar[]; hourly: readonly CheckBar[]; daily: readonly CheckBar[] }): PlanCheck | null {
  const range = atr(bars.plan);
  if (range === null || range <= 0) return null;
  const stopAtr = Math.round((Math.abs(plan.entry - plan.stopLoss) / range) * 100) / 100;
  const daily = trendOf(bars.daily); const hourly = trendOf(bars.hourly);
  const opposed: Trend = plan.side === 'buy' ? 'down' : 'up';
  const againstTrend = daily === opposed && hourly === opposed;
  const maxAway = Math.round(range * MAX_STOP_ATR * 100) / 100;
  const problem = stopAtr > MAX_STOP_ATR
    ? `the stop is ${String(stopAtr)}x ATR(14) on the ${plan.interval} chart; keep it within ${String(MAX_STOP_ATR)}x (at most ${String(maxAway)} from entry) or use a higher timeframe`
    : stopAtr < MIN_STOP_ATR ? `the stop is only ${String(stopAtr)}x ATR(14) on the ${plan.interval} chart, inside normal noise; give it at least ${String(MIN_STOP_ATR)}x` : null;
  return { atr: Math.round(range * 10_000) / 10_000, stopAtr, daily, hourly, againstTrend, problem };
}
