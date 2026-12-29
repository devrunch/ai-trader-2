import type { LiveBarUpdate } from './ports';

/** The newest bar read for an instrument, with the extremes seen for it. */
export type SeenBar = LiveBarUpdate['bar'];
export interface Moved { prev: number; high: number; low: number; close: number }

/**
 * What traded since the previous update: a bar's running extreme counts only when it grows, else an old crossing would repeat.
 * The first update has only its close, since the bar's extremes may predate the watch. A bar older than the last one moves nothing.
 */
export function advance(last: SeenBar | null, bar: SeenBar): { seen: SeenBar; moved: Moved | null } {
  const { time, close } = bar;
  if (!last) return { seen: bar, moved: { prev: close, high: close, low: close, close } };
  if (time < last.time) return { seen: last, moved: null };
  if (time > last.time) return { seen: bar, moved: { prev: last.close, high: bar.high, low: bar.low, close } };
  const seen = { time, high: Math.max(last.high, bar.high), low: Math.min(last.low, bar.low), close };
  const moved = { prev: last.close, high: bar.high > last.high ? bar.high : close, low: bar.low < last.low ? bar.low : close, close };
  return { seen, moved };
}
