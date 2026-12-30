import { useCallback, type RefObject } from 'react';
import type { Interval, UserAlertFire } from '@aitrader/contracts';
import { ApiError } from '../../shared/api';
import { useInstrumentInfo } from '../../shared/api/use-instrument';
import { toTick } from '../../shared/ui/use-line-drag';
import { alertAtPrice, LoadError, NewAlertDialog, useAlerts, useSymbolFires, type AlertPrefill } from '../alerts';
import { AlertHandles } from './alert-handles';
import { useAlertLines } from './alert-lines';
import { useFireMarkers, type ChartSurface } from './alert-markers';
import { usePriceMenu } from './use-price-menu';

const NONE: never[] = [];

/** Everything alerts put on the chart: price levels, fire markers, "Add alert" and its dialog. */
export function ChartAlerts({ surface, symbol, interval, hoveredTime, host, adding, onAdd }: {
  surface: ChartSurface; symbol: string; interval: Interval; hoveredTime: number | undefined; host: RefObject<HTMLElement | null>;
  adding: AlertPrefill | null; onAdd: (prefill: AlertPrefill | null) => void }) {
  const instrument = useInstrumentInfo(symbol).data?.instrument;
  const tick = instrument ? instrument.minmov / instrument.pricescale : 0.01;
  const format = useCallback((price: number) => toTick(price, tick).toFixed(Math.max(0, Math.ceil(-Math.log10(tick)))), [tick]);
  const alerts = useAlerts();
  const fires = useSymbolFires(symbol);
  const { lines, start, error } = useAlertLines(alerts.data?.items ?? NONE, symbol, surface.chart, tick);
  const fired: UserAlertFire[] = useFireMarkers(surface, fires.data?.items, interval).get(hoveredTime ?? -1) ?? NONE;
  const { plus, menu, close, hovered } = usePriceMenu(surface, host, format);
  const add = (price: string | null) => { close(); if (price !== null) onAdd(alertAtPrice(price)); };
  return <>
    <AlertHandles surface={surface} lines={lines} start={start} format={format} />
    <button ref={plus} type="button" hidden className="absolute z-[3] size-5 rounded border bg-panel text-sm leading-none" onClick={() => { add(hovered()); }}>+</button>
    {menu && <div role="menu" className="absolute z-20 rounded border bg-popover p-1 text-xs shadow-lg" style={{ left: menu.x, top: menu.y }}>
      <button type="button" role="menuitem" autoFocus className="num rounded px-2 py-1 hover:bg-muted" onClick={() => { add(menu.price); }}>Add alert at {menu.price}</button>
    </div>}
    <div className="absolute bottom-8 left-2 z-10 flex max-w-80 flex-col gap-1 text-xs">
      {fired.length > 0 && <ul className="pointer-events-none max-h-40 overflow-hidden rounded border bg-popover px-2 py-1">
        {fired.map(fire => <li key={fire.id}><p className="font-medium">{fire.title}</p>{fire.body && <p className="whitespace-pre-wrap text-muted-foreground">{fire.body}</p>}</li>)}
      </ul>}
      {error && <p role="alert" className="rounded border bg-panel px-2 py-1 text-down">{error instanceof ApiError ? error.message : 'Alert not saved'}</p>}
      {(alerts.isError || fires.isError) && <div className="rounded border bg-panel"><LoadError onRetry={() => { void alerts.refetch(); void fires.refetch(); }} /></div>}
    </div>
    {adding && <NewAlertDialog symbol={symbol} interval={interval} initial={adding} onClose={() => { onAdd(null); }} />}
  </>;
}
