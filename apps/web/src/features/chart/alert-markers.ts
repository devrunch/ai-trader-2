import { useEffect, useState } from 'react';
import { intervalSeconds, isSecondInterval, type Bar, type Interval, type UserAlertFire } from '@aitrader/contracts';
import type { ChartAdapter, ChartLike } from './chart-adapter';
import { readToken } from './chart-theme';

export interface ChartSurface { chart: Pick<ChartLike, 'priceToY' | 'yToPrice' | 'priceArea' | 'setMarkers'>; adapter: Pick<ChartAdapter, 'onBars'> }

const DAY = 86_400;
function barSeconds(interval: Interval): number {
  if (isSecondInterval(interval)) return intervalSeconds(interval);
  if (interval === '1D') return DAY;
  if (interval === '1W') return 7 * DAY;
  return interval === '1M' ? 31 * DAY : Number(interval) * 60;
}

/** The judged bar, which is where the condition was met; a coarser alert bar would mark its start, so the fire time serves there. */
function markedAt({ barTime, interval, firedAt }: UserAlertFire, chart: Interval): number {
  return barTime !== null && (interval === null || barSeconds(interval) <= barSeconds(chart)) ? barTime : Date.parse(firedAt);
}

/**
 * Fires by the bar (ms) holding them, oldest first; one before the oldest bar on the chart has none. In replay the bars after
 * the last shown one have not happened, so neither have their fires.
 */
export function firesByBar(bars: readonly Bar[], fires: readonly UserAlertFire[], interval: Interval, replaying: boolean): Map<number, UserAlertFire[]> {
  const byBar = new Map<number, UserAlertFire[]>();
  const last = bars.at(-1);
  const end = replaying && last ? last.time + barSeconds(interval) * 1000 : Number.POSITIVE_INFINITY;
  for (const fire of [...fires].sort((a, b) => markedAt(a, interval) - markedAt(b, interval))) {
    const at = markedAt(fire, interval);
    if (at >= end) continue;
    const bar = bars.findLast(b => b.time <= at);
    if (bar) byBar.set(bar.time, [...(byBar.get(bar.time) ?? []), fire]);
  }
  return byBar;
}

/** Marks the candles where an alert fired, and returns those fires for the hover text. */
export function useFireMarkers(surface: ChartSurface, fires: readonly UserAlertFire[] | undefined, interval: Interval): Map<number, UserAlertFire[]> {
  const [byBar, setByBar] = useState(() => new Map<number, UserAlertFire[]>());
  useEffect(() => surface.adapter.onBars((bars, replaying) => {
    const next = firesByBar(bars, fires ?? [], interval, replaying);
    const color = readToken('--accent');
    surface.chart.setMarkers([...next.keys()].sort((a, b) => a - b).map(time => ({ time: time / 1000, color })));
    setByBar(next);
  }), [surface, fires, interval]);
  return byBar;
}
