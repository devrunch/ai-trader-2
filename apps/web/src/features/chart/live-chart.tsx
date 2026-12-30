import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { BarsResponseSchema, isSecondInterval, type Bar, type DataStatus, type Interval } from '@aitrader/contracts';
import { apiFetch } from '../../shared/api/http';
import { liveClient } from '../../shared/live/live-connection';
import { statusText } from '../../shared/live/status-text';
import { useThemeStore } from '../../shared/state';
import { Skeleton } from '../../shared/ui/skeleton';
import { alertFromIndicator, type AlertPrefill } from '../alerts';
import type { ChartSurface } from './alert-markers';
import { ChartAlerts } from './chart-alerts';
import { ChartAdapter, type ChartScale } from './chart-adapter';
import { exchangeTimeZone, readChartColors, readIndicatorColor } from './chart-theme';
import { DrawingLayer } from './drawing-layer';
import { useDrawingStore } from './drawing-store';
import { IndicatorLayer } from './indicator-layer';
import { OhlcLegend } from './ohlc-legend';
import { ReplayControls, type ReplayTarget } from './replay-controls';
import { IndicatorLegend, definitionOf, indicatorLabel, specOf, indicatorQueryKey, useChartIndicators, useIndicatorStore } from '../indicators';
import { useQueryClient } from '@tanstack/react-query';
import { createLwcChart } from './lwc-chart';

const PAGE = 500;

/** A live candlestick chart: snapshot plus sequenced updates from LiveClient, older pages on scroll (FR-CH-1, FR-CH-5). */
const INTERVAL_LABEL: Record<string, string> = { '1': '1m', '3': '3m', '5': '5m', '15': '15m', '30': '30m', '60': '1h', '240': '4h', '1D': '1D', '1W': '1W', '1M': '1M', '1S': '1s', '5S': '5s', '15S': '15s', '30S': '30s' };

/** `overlay` draws over the price pane (paper positions and orders); it places itself with the chart's scale, read every frame. */
export function LiveChart({ symbol, interval, overlay }: { symbol: string; interval: Interval; overlay?: (scale: ChartScale) => ReactNode }) {
  const container = useRef<HTMLDivElement>(null);
  // Set once per chart, so the overlays never read a ref while rendering.
  const [made, setSurface] = useState<(ChartSurface & { key: string }) | null>(null);
  // On a symbol or interval change the old chart is removed before the state clears, so its surface is never handed on.
  const surface = made?.key === `${symbol}|${interval}` ? made : null;
  const [adding, setAdding] = useState<AlertPrefill | null>(null);
  const adapterRef = useRef<ChartAdapter | null>(null);
  const layerRef = useRef<IndicatorLayer | null>(null);
  const drawingRef = useRef<DrawingLayer | null>(null);
  const allDrawings = useDrawingStore(s => s.items);
  const clearDrawings = useDrawingStore(s => s.clear);
  const drawings = useMemo(() => allDrawings.filter(d => d.drawing.symbol === symbol && d.drawing.interval === interval).map(d => d.drawing), [allDrawings, symbol, interval]);
  // Changes once per new bar (never per tick), so indicators refresh on bar close.
  const indicators = useChartIndicators(symbol, interval);
  const indicatorItems = useIndicatorStore(s => s.items);
  // Labels are only for the server's messages, so a catalog that arrives later must not resubscribe.
  const catalogRef = useRef(indicators.catalog.data);
  useEffect(() => { catalogRef.current = indicators.catalog.data; }, [indicators.catalog.data]);
  const queryClient = useQueryClient();
  const [loaded, setLoaded] = useState(false);
  const [hovered, setHovered] = useState<{ bar: Bar; prevClose: number | undefined } | null>(null);
  const [newest, setNewest] = useState<{ bar: Bar | undefined; prevClose: number | undefined }>({ bar: undefined, prevClose: undefined });
  const [empty, setEmpty] = useState(false);
  const [status, setStatus] = useState<DataStatus | undefined>(undefined);
  const mode = useThemeStore(s => s.mode);
  // Bar replay: 'pick' waits for a click on the chart to choose the starting bar.
  const [replay, setReplay] = useState<{ phase: 'pick' } | { phase: 'on'; at: number | null } | null>(null);
  const replayTarget = useMemo<ReplayTarget>(() => ({
    step: direction => { const at = adapterRef.current?.replayStep(direction) ?? null; layerRef.current?.clip(at); return at; },
    atEnd: () => adapterRef.current?.replayAtEnd() ?? true,
    stop: () => { adapterRef.current?.replayStop(); layerRef.current?.clip(null); setReplay(null); },
  }), []);
  const startReplay = (time: number) => {
    const at = adapterRef.current?.replayFrom(time) ?? null;
    layerRef.current?.clip(at);
    setReplay({ phase: 'on', at });
  };

  useEffect(() => {
    const el = container.current;
    if (!el) return;
    const chart = createLwcChart(el, exchangeTimeZone(symbol), isSecondInterval(interval));
    const adapter = new ChartAdapter(chart, readChartColors());
    adapterRef.current = adapter;
    setSurface({ key: `${symbol}|${interval}`, chart, adapter });
    layerRef.current = new IndicatorLayer(chart, token => readIndicatorColor(token), tone => readChartColors()[tone === 'bull' ? 'up' : 'down']);
    drawingRef.current = new DrawingLayer(chart, token => readIndicatorColor(token));
    const client = liveClient();
    const controller = new AbortController(); // E15: a late page for the previous symbol is never painted
    setLoaded(false); setEmpty(false); setStatus(undefined);
    const offLegend = adapter.onLegend(setHovered);
    // The newest bar and its predecessor's close drive the legend; updated at most once per animation frame.
    let frame = 0;
    const showNewest = (bars: readonly Bar[]) => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => { setNewest({ bar: bars.at(-1), prevClose: bars.at(-2)?.close }); });
    };
    let recent: Bar[] = [];
    const off = client.subscribe(symbol, interval, {
      onReset: bars => { adapter.reset(bars); recent = bars.slice(-2); showNewest(recent); setLoaded(true); setEmpty(bars.length === 0); },
      onUpdate: bar => {
        adapter.update(bar);
        recent = recent.at(-1)?.time === bar.time ? [...recent.slice(0, -1), bar] : [...recent, bar].slice(-2);
        showNewest(recent);
      },
      onStatus: setStatus,
    });
    const loadPage = (before?: number) => {
      const query = new URLSearchParams({ symbol, interval, limit: String(PAGE), ...(before === undefined ? {} : { before: String(before) }) });
      return apiFetch(`/v1/bars?${query.toString()}`, { schema: BarsResponseSchema, signal: controller.signal });
    };
    // The latest page comes over HTTP too: first paint never waits on the socket, and a dead socket still shows history.
    loadPage().then(page => {
      if (controller.signal.aborted) return;
      client.mergeHistory(symbol, interval, page.bars);
      setStatus(current => current ?? page.status);
      if (page.bars.length === 0) { setLoaded(true); setEmpty(true); }
    }).catch(() => undefined);
    adapter.onNeedOlder(before => {
      loadPage(before)
        .then(page => { if (!controller.signal.aborted) client.mergeHistory(symbol, interval, page.bars); })
        .catch(() => undefined); // scrolling left again retries; a failed page never blanks the chart
    });
    setReplay(null);
    return () => { cancelAnimationFrame(frame); offLegend(); controller.abort(); off(); layerRef.current?.destroy(); layerRef.current = null; drawingRef.current?.destroy(); drawingRef.current = null; adapter.destroy(); adapterRef.current = null; setSurface(null); setAdding(null); };
  }, [symbol, interval]);

  useEffect(() => { adapterRef.current?.applyColors(readChartColors()); layerRef.current?.recolor(); }, [mode]);
  useEffect(() => { layerRef.current?.set(indicators.series); }, [indicators.series]);
  // Indicators are computed on the server's bars; any the chart lacks (history filled after its page was read) are fetched.
  const refetched = useRef('');
  useEffect(() => {
    const adapter = adapterRef.current;
    if (!loaded || !adapter) return;
    const missing = indicators.series.flatMap(s => adapter.missingTimes(s.result.times));
    const key = `${symbol}|${interval}|${String(Math.max(0, ...missing))}`;
    if (missing.length === 0 || refetched.current === key) return;
    refetched.current = key;
    apiFetch(`/v1/bars?${new URLSearchParams({ symbol, interval, limit: String(PAGE) }).toString()}`, { schema: BarsResponseSchema })
      .then(page => { liveClient().mergeHistory(symbol, interval, page.bars); }).catch(() => undefined);
  }, [indicators.series, loaded, symbol, interval]);
  // Per-tick indicator values over the socket (FR-IN-5); a resubscribe brings the full series back through the query cache.
  useEffect(() => {
    const client = liveClient();
    const stops = indicatorItems.map(item => client.watchIndicator(symbol, interval, item.key, specOf(item), {
      onUpdate: point => { layerRef.current?.update(item.key, point); },
      onReset: result => { queryClient.setQueryData(indicatorQueryKey(symbol, interval, item, indicatorItems), result); },
      onError: () => undefined, // the HTTP series and its error stay on screen; the legend shows that error
    }, indicatorLabel(definitionOf(item, catalogRef.current), item)));
    return () => { for (const stop of stops) stop(); };
  }, [symbol, interval, indicatorItems, queryClient]);
  useEffect(() => { drawingRef.current?.set(drawings); }, [drawings, loaded]);

  const stale = status?.state === 'stale' ? statusText(status) : undefined;
  return <div className="relative h-full min-h-80 w-full">
    <div ref={container} className={`absolute inset-0 ${replay?.phase === 'pick' ? 'cursor-crosshair' : ''}`} data-testid="chart-canvas"
      onClick={() => { if (replay?.phase === 'pick' && hovered) startReplay(hovered.bar.time); }} />
    {loaded && !empty && surface && overlay?.(surface.chart)}
    {loaded && surface && <ChartAlerts surface={surface} symbol={symbol} interval={interval} hoveredTime={hovered?.bar.time} host={container} adding={adding} onAdd={setAdding} />}
    {loaded && <div className="pointer-events-none absolute left-2 top-2 z-10 flex flex-col items-start gap-1.5">
      <OhlcLegend symbol={symbol} interval={INTERVAL_LABEL[interval] ?? interval} bar={hovered?.bar ?? newest.bar}
        previousClose={hovered ? hovered.prevClose : newest.prevClose} />
      <IndicatorLegend rows={indicators.rows} onAddAlert={item => { setAdding(alertFromIndicator(item.id, item.inputs)); }} />
    </div>}
    {loaded && !empty && <div className="absolute right-16 top-10 z-10 flex justify-end">
      {replay === null && <button type="button" className="rounded border bg-panel px-2 py-1 text-xs" onClick={() => { setReplay({ phase: 'pick' }); }}>Replay</button>}
      {replay?.phase === 'pick' && <span role="status" className="rounded border bg-panel px-2 py-1 text-xs">Click a bar to start the replay ·{' '}
        <button type="button" className="underline" onClick={() => { setReplay(null); }}>cancel</button></span>}
      {replay?.phase === 'on' && <ReplayControls key={replay.at ?? 0} target={replayTarget} at={replay.at} />}
    </div>}
    {loaded && drawings.length > 0 && <button type="button" className="absolute right-16 top-3 z-10 rounded border bg-panel px-2 py-1 text-xs"
      onClick={() => { clearDrawings(symbol, interval); }}>Clear drawings ({drawings.reduce((n, d) => n + d.segments.length, 0)})</button>}
    {!loaded && <div role="status" aria-label="Loading chart" className="absolute inset-0 space-y-3 bg-background p-4"><Skeleton className="h-6 w-1/3" /><Skeleton className="h-[70%] w-full" /></div>}
    {loaded && stale && <div role="status" className={`absolute left-3 top-3 rounded border bg-panel px-2 py-1 text-xs ${empty ? '' : 'opacity-90'}`}>{stale}{status?.state === 'stale' && status.detail ? ` · ${status.detail}` : ''}</div>}
    {loaded && empty && isSecondInterval(interval) && <div role="status" className="absolute inset-0 grid place-items-center px-6 text-center text-sm text-muted-foreground">Seconds bars start when the market streams; no history.</div>}
    {loaded && empty && !stale && !isSecondInterval(interval) && <div role="status" className="absolute inset-0 grid place-items-center text-sm text-muted-foreground">No bars yet for {symbol}.</div>}
  </div>;
}
