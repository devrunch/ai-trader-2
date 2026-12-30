import { AreaSeries, CandlestickSeries, ColorType, HistogramSeries, LineSeries, LineStyle, LineType, createChart, createSeriesMarkers, type IChartApi, type IPriceLine, type LineWidth, type Time, type UTCTimestamp } from 'lightweight-charts';
import type { ChartColors, ChartLike, IndicatorSeriesLike, IndicatorSeriesOptions, LinePoint, SeriesStyle } from './chart-adapter';

const ts = (seconds: number): UTCTimestamp => seconds as UTCTimestamp;
const seconds = (time: Time): number => (typeof time === 'number' ? time : 0);

/** Binds Lightweight Charts 5 to ChartLike. Candles in pane 0, volume in its own pane below. Times shown in the exchange's zone. */
export function createLwcChart(container: HTMLElement, timeZone: string, showSeconds = false): ChartLike {
  const clock = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', ...(showSeconds ? { second: '2-digit' } : {}), hour12: false });
  const day = new Intl.DateTimeFormat('en-GB', { timeZone, day: '2-digit', month: 'short' });
  const full = new Intl.DateTimeFormat('en-GB', { timeZone, day: '2-digit', month: 'short', year: '2-digit', hour: '2-digit', minute: '2-digit', ...(showSeconds ? { second: '2-digit' } : {}), hour12: false });
  const chart = createChart(container, {
    autoSize: true,
    localization: { timeFormatter: (time: Time) => full.format(seconds(time) * 1000) },
    timeScale: { timeVisible: true, secondsVisible: showSeconds, rightOffset: 4,
      tickMarkFormatter: (time: Time, type: number) => (type <= 2 ? day : clock).format(seconds(time) * 1000) },
  });
  const candles = chart.addSeries(CandlestickSeries, { borderVisible: false });
  const volume = chart.addSeries(HistogramSeries, { priceFormat: { type: 'volume' }, priceLineVisible: false, lastValueVisible: false }, 1);
  chart.panes()[1]?.setHeight(90);
  const markers = createSeriesMarkers(candles, []);

  return {
    candles: {
      setData: points => { candles.setData(points.map(p => ({ ...p, time: ts(p.time) }))); },
      update: point => { candles.update({ ...point, time: ts(point.time) }); },
    },
    volume: {
      setData: points => { volume.setData(points.map(p => ({ ...p, time: ts(p.time) }))); },
      update: point => { volume.update({ ...point, time: ts(point.time) }); },
    },
    onVisibleRange: cb => {
      const listener = (range: { from: number } | null) => { cb(range ? range.from : null); };
      chart.timeScale().subscribeVisibleLogicalRangeChange(listener);
      return () => { chart.timeScale().unsubscribeVisibleLogicalRangeChange(listener); };
    },
    onCrosshair: cb => {
      const listener = (param: { time?: Time }) => { cb(param.time === undefined ? null : seconds(param.time)); };
      chart.subscribeCrosshairMove(listener);
      return () => { chart.unsubscribeCrosshairMove(listener); };
    },
    applyColors: (colors: ChartColors) => {
      chart.applyOptions({
        layout: { background: { type: ColorType.Solid, color: colors.background }, textColor: colors.text },
        grid: { vertLines: { color: colors.grid }, horzLines: { color: colors.grid } },
      });
      candles.applyOptions({ upColor: colors.up, downColor: colors.down, wickUpColor: colors.up, wickDownColor: colors.down });
    },
    addIndicatorSeries: options => addIndicatorSeries(chart, options),
    priceToY: price => candles.priceToCoordinate(price),
    yToPrice: y => candles.coordinateToPrice(y),
    priceArea: () => ({ height: chart.paneSize(0).height, scaleWidth: chart.priceScale('right').width() }),
    setMarkers: next => { markers.setMarkers(next.map(m => ({ time: ts(m.time), color: m.color, position: 'aboveBar', shape: 'arrowDown' }))); },
    remove: () => { chart.remove(); },
  };
}

const width = (value: number): LineWidth => (value >= 4 ? 4 : value === 3 ? 3 : value === 2 ? 2 : 1);
const LINE_STYLE = { solid: LineStyle.Solid, dashed: LineStyle.Dashed, dotted: LineStyle.Dotted } as const;
const priceFormat = (precision: number | null) => ({ type: 'price' as const, precision: precision ?? 2, minMove: 10 ** -(precision ?? 2) });

function addIndicatorSeries(chart: IChartApi, options: IndicatorSeriesOptions): IndicatorSeriesLike {
  const { kind, pane, title, label } = options;
  const common = { title, priceLineVisible: false, lastValueVisible: !label, crosshairMarkerVisible: !label };
  const series = kind === 'histogram' ? chart.addSeries(HistogramSeries, common, pane)
    : kind === 'area' ? chart.addSeries(AreaSeries, { ...common, bottomColor: 'transparent' }, pane)
    : chart.addSeries(LineSeries, common, pane);
  // The style tab only offers types of the plot's own series class, so a restyle never needs a new series.
  const applyStyle = (style: SeriesStyle) => {
    const shared = { visible: style.visible, priceFormat: priceFormat(style.precision) };
    if (kind === 'histogram') series.applyOptions({ ...shared, color: style.color });
    else if (kind === 'area') series.applyOptions({ ...shared, lineColor: style.color, topColor: style.color, lineWidth: width(style.lineWidth), lineStyle: LINE_STYLE[style.lineStyle] });
    else series.applyOptions({ ...shared, color: style.color, lineWidth: width(style.lineWidth), lineStyle: LINE_STYLE[style.lineStyle],
      lineType: style.type === 'step' ? LineType.WithSteps : LineType.Simple, lineVisible: style.type !== 'circles', pointMarkersVisible: style.type === 'circles' });
  };
  applyStyle(options);
  // Size 0 draws the text alone.
  if (label) createSeriesMarkers(series, [{ time: ts(label.time), position: label.below ? 'belowBar' : 'aboveBar', shape: 'circle', size: 0, color: options.color, text: label.text }]);
  let lines: IPriceLine[] = [];
  return {
    setData: points => { series.setData(points.map(p => linePoint(p, kind))); },
    update: point => { series.update(linePoint(point, kind)); },
    applyStyle,
    setLevels: levels => {
      for (const line of lines) series.removePriceLine(line);
      lines = levels.map(level => series.createPriceLine({ price: level.value, title: level.title, color: level.color, lineWidth: 1, lineStyle: LINE_STYLE[level.lineStyle], axisLabelVisible: false }));
    },
    remove: () => { chart.removeSeries(series); },
  };
}

/** A point's own colour; an area takes it for the line and both fills so a transparent point hides the fill too. */
function linePoint({ time, ...rest }: LinePoint, kind: IndicatorSeriesOptions['kind']) {
  if (kind !== 'area' || !('color' in rest)) return { ...rest, time: ts(time) };
  const { color, ...value } = rest;
  return { ...value, lineColor: color, topColor: color, bottomColor: color, time: ts(time) };
}
