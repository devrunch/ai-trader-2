import { useEffect, useState } from 'react';
import type { Bar, UserAlertFire } from '@aitrader/contracts';
import type { ChartAdapter, ChartLike } from './chart-adapter';
import { readToken } from './chart-theme';

export interface ChartSurface { chart: Pick<ChartLike, 'priceToY' | 'yToPrice' | 'priceArea' | 'setMarkers'>; adapter: Pick<ChartAdapter, 'onBars'> }

/** Fires by the bar (ms) holding their time, oldest first; one before the oldest bar on the chart has none. */
export function firesByBar(bars: readonly Bar[], fires: readonly UserAlertFire[]): Map<number, UserAlertFire[]> {
  const byBar = new Map<number, UserAlertFire[]>();
  for (const fire of [...fires].sort((a, b) => Date.parse(a.firedAt) - Date.parse(b.firedAt))) {
    const at = Date.parse(fire.firedAt);
    const bar = bars.findLast(b => b.time <= at);
    if (bar) byBar.set(bar.time, [...(byBar.get(bar.time) ?? []), fire]);
  }
  return byBar;
}

/** Marks the candles where an alert fired, and returns those fires for the hover text. */
export function useFireMarkers(surface: ChartSurface, fires: readonly UserAlertFire[] | undefined): Map<number, UserAlertFire[]> {
  const [byBar, setByBar] = useState(() => new Map<number, UserAlertFire[]>());
  useEffect(() => surface.adapter.onBars(bars => {
    const next = firesByBar(bars, fires ?? []);
    const color = readToken('--accent');
    surface.chart.setMarkers([...next.keys()].sort((a, b) => a - b).map(time => ({ time: time / 1000, color })));
    setByBar(next);
  }), [surface, fires]);
  return byBar;
}
