import type { IndicatorDefinition, IndicatorDrawing, IndicatorPlotDef, IndicatorResult, IndicatorUpdate } from '@aitrader/contracts';
import { DEFAULT_TONES, defaultStyle, isCustomColor, sameJson, type IndicatorStyle } from '../indicators';
import type { ChartLike, IndicatorSeriesLike, LevelLine, LinePoint, SeriesStyle } from './chart-adapter';

interface Painted {
  key: string; definition: IndicatorDefinition; result: IndicatorResult;
  /** The indicator this one takes its source from. */
  parentKey?: string | undefined;
  /** The user's style; absent means the definition's own look. */
  style?: IndicatorStyle | undefined;
  /** Hidden on the chart's current interval (FR-IN-11). */
  hidden?: boolean | undefined;
}
const FIRST_INDICATOR_PANE = 2;
/** Kinds whose line the chart would otherwise join across a null. */
const BREAKS_ON_NULL: ReadonlySet<string> = new Set(['line', 'step', 'area']);
const TRANSPARENT = 'transparent';

interface Entry {
  item: Painted; pane: number; series: IndicatorSeriesLike[]; data: LinePoint[][];
  /** The full set the server last sent, and the two-point series drawing it. */
  drawings: readonly IndicatorDrawing[]; lines: IndicatorSeriesLike[];
}

/** Paints indicator plots imperatively: overlays on the price pane, the rest on their own panes; levels as price lines. */
export class IndicatorLayer {
  private painted: Entry[] = [];
  /** Bar replay: nothing after this time (seconds) is painted. */
  private cutoff: number | null = null;

  constructor(private readonly chart: Pick<ChartLike, 'addIndicatorSeries'>, private readonly color: (token: string) => string,
    private readonly toneColor: (tone: IndicatorDrawing['tone']) => string) {}

  set(items: readonly Painted[]): void {
    const panes = assignPanes(items);
    const sameLayout = items.length === this.painted.length && items.every((item, i) => {
      const entry = this.painted.at(i);
      return entry !== undefined && entry.item.key === item.key && entry.item.definition === item.definition && entry.pane === panes.at(i);
    });
    if (!sameLayout) { this.repaint(items, panes); return; }
    this.painted.forEach((entry, i) => {
      const item = items[i];
      if (!item) return;
      const before = entry.item;
      entry.item = item;
      if (item.result !== before.result) {
        entry.drawings = item.result.drawings ?? [];
        entry.data = item.definition.plots.map(plot => points(item.result, plot.id));
        entry.series.forEach((_, p) => { this.send(entry, p); });
      }
      if (!sameJson(item.style, before.style) || item.hidden !== before.hidden) this.restyle(entry);
      if (item.result !== before.result || item.hidden !== before.hidden) this.draw(entry);
    });
  }

  /** One live point for one indicator (FR-IN-5): straight to its series, never through React. */
  update(key: string, point: Pick<IndicatorUpdate, 'barTime' | 'values' | 'colors' | 'drawings'>): void {
    const entry = this.painted.find(e => e.item.key === key);
    if (!entry) return;
    // A live set is the whole set for its range: it replaces the lines, and `[]` clears them.
    if (point.drawings) { entry.drawings = point.drawings; this.draw(entry); }
    entry.item.definition.plots.forEach((plot, i) => {
      const value = point.values[plot.id];
      const series = entry.series[i];
      const data = entry.data[i];
      if (!series || !data) return;
      const time = point.barTime / 1000;
      if (this.cutoff !== null && time > this.cutoff) return;
      const last = data.at(-1);
      // An offset plot can report a time before the series' last point; the chart only accepts the last or a newer one.
      if (last && time < last.time) return;
      const replaced = last?.time === time;
      const before = replaced ? data.at(-2) : last;
      const next = linePoint(time, value, point.colors?.[plot.id]);
      const wasNull = replaced ? !('value' in last) : undefined;
      const isNull = !('value' in next);
      const shapeChanged = isNull ? wasNull !== true && (replaced || last !== undefined) : wasNull === true;
      if (replaced) data[data.length - 1] = next; else data.push(next);
      // A change in where the nulls fall moves the invisible bridge to another, older point, which only a full repaint can reach.
      if (shapeChanged && BREAKS_ON_NULL.has(plot.kind)) this.send(entry, i);
      else series.update(this.tinted(entry.item, plot, [...(before ? [before] : []), next]).at(-1) ?? next);
    });
  }

  /** Bar replay: hide everything after `time` (ms), or show all again with null. */
  clip(time: number | null): void {
    this.cutoff = time === null ? null : time / 1000;
    for (const entry of this.painted) {
      entry.series.forEach((_, p) => { this.send(entry, p); });
      this.draw(entry);
    }
  }

  private visible(data: LinePoint[]): LinePoint[] {
    const cutoff = this.cutoff;
    return cutoff === null ? data : data.filter(point => point.time <= cutoff);
  }

  /** Theme change: every series is created again with the new colours. */
  recolor(): void { const items = this.painted.map(entry => entry.item); this.repaint(items, assignPanes(items)); }

  destroy(): void { this.clear(); }

  /** New series for everything, keeping the newest drawings of a result that has not changed. */
  private repaint(items: readonly Painted[], panes: readonly number[]): void {
    const held = new Map(this.painted.map(entry => [entry.item.key, entry]));
    this.clear();
    this.painted = items.map((item, i) => {
      const before = held.get(item.key);
      return this.paint(item, panes[i] ?? 0, before?.item.result === item.result ? before.drawings : item.result.drawings ?? []);
    });
  }

  private paint(item: Painted, pane: number, drawings: readonly IndicatorDrawing[]): Entry {
    const data = item.definition.plots.map(plot => points(item.result, plot.id));
    // Names belong in the legend; the price axis shows values only.
    const series = item.definition.plots.map(plot => this.chart.addIndicatorSeries({ kind: plot.kind, pane, title: '', ...this.seriesStyle(item, plot.id) }));
    const entry: Entry = { item, pane, series, data, drawings, lines: [] };
    series.forEach((_, p) => { this.send(entry, p); });
    this.setLevels(entry);
    this.draw(entry);
    return entry;
  }

  private draw(entry: Entry): void {
    for (const line of entry.lines) line.remove();
    const cutoff = this.cutoff;
    const shown = entry.item.hidden === true ? [] : entry.drawings.filter(d => d.from.time < d.to.time && (cutoff === null || d.to.time / 1000 <= cutoff));
    entry.lines = shown.map(d => {
      const to = d.to.time / 1000;
      const line = this.chart.addIndicatorSeries({ kind: 'line', type: 'line', visible: true, lineStyle: 'solid', lineWidth: 2, precision: null, color: this.toneColor(d.tone),
        pane: d.pane === 'price' ? 0 : entry.pane, title: '', label: { time: to, text: d.label, below: d.tone === 'bull' } });
      line.setData([{ time: d.from.time / 1000, value: d.from.value }, { time: to, value: d.to.value }]);
      return line;
    });
  }

  private restyle(entry: Entry): void {
    entry.item.definition.plots.forEach((plot, i) => {
      entry.series[i]?.applyStyle(this.seriesStyle(entry.item, plot.id));
      // Picking a colour of one's own turns the per-bar colours off, and resetting turns them on.
      if (plot.colorBy || entry.data[i]?.some(point => 'color' in point)) this.send(entry, i);
    });
    this.setLevels(entry);
  }

  private send(entry: Entry, p: number): void {
    const plot = entry.item.definition.plots[p];
    if (!plot) return;
    entry.series[p]?.setData(bridged(this.tinted(entry.item, plot, this.visible(entry.data[p] ?? [])), plot.kind));
  }

  /**
   * Per-bar colours while the plot keeps its definition's colour: a script's own are already on the points; a built-in's
   * compare each bar with the one before, and a gap starts afresh.
   */
  private tinted(item: Painted, plot: IndicatorPlotDef, data: LinePoint[]): LinePoint[] {
    const { colorBy } = plot;
    const style = (item.style ?? defaultStyle(item.definition)).plots[plot.id];
    if (!colorBy) return style && style.color !== plot.color ? data.map(point => 'color' in point ? linePoint(point.time, point.value) : point) : data;
    const tones = DEFAULT_TONES[colorBy].map((fallback, n) => this.paintColor(style?.tones?.[n] ?? fallback));
    let previous: number | undefined;
    return data.map(point => {
      if (!('value' in point)) { previous = undefined; return point; }
      const color = tones[barTone(colorBy, point.value, previous)] ?? this.paintColor(plot.color);
      previous = point.value;
      return { ...point, color };
    });
  }

  private seriesStyle(item: Painted, plotId: string): SeriesStyle {
    const style = item.style ?? defaultStyle(item.definition);
    const plot = style.plots[plotId] ?? defaultStyle(item.definition).plots[plotId];
    if (!plot) throw new Error(`No style for plot ${plotId}`);
    return { ...plot, visible: plot.visible && item.hidden !== true, color: this.paintColor(plot.color), precision: style.precision };
  }

  private setLevels(entry: { item: Painted; series: IndicatorSeriesLike[] }): void {
    const { item } = entry;
    const style = item.style ?? defaultStyle(item.definition);
    const lines: LevelLine[] = item.hidden === true ? [] : item.definition.levels.flatMap(level => {
      const s = style.levels[level.id];
      return s?.visible ? [{ value: s.value, title: level.title, color: this.paintColor(s.color), lineStyle: s.lineStyle }] : [];
    });
    entry.series[0]?.setLevels(lines);
  }

  private paintColor(color: string): string { return isCustomColor(color) ? color : this.color(color); }

  private clear(): void { for (const entry of this.painted) for (const series of [...entry.lines, ...entry.series]) series.remove(); this.painted = []; }
}

/** Overlays share the price pane; others get their own, except a child of an indicator on its own pane, which joins that pane (as TradingView does) unless its pane choice says otherwise. */
function assignPanes(items: readonly Painted[]): number[] {
  let next = FIRST_INDICATOR_PANE;
  const byKey = new Map(items.map(item => [item.key, item]));
  const panes = new Map<string, number>();
  const resolve = (item: Painted, visiting: ReadonlySet<string>): number => {
    const known = panes.get(item.key);
    if (known !== undefined) return known;
    const parent = item.parentKey === undefined || visiting.has(item.parentKey) ? undefined : byKey.get(item.parentKey);
    const inherited = parent ? resolve(parent, new Set(visiting).add(item.key)) : 0;
    const choice = item.parentKey === undefined ? 'parent' : (item.style?.pane ?? 'parent');
    const pane = choice === 'price' ? 0 : choice === 'own' ? next++ : inherited !== 0 ? inherited : item.definition.overlay ? 0 : next++;
    panes.set(item.key, pane);
    return pane;
  };
  return items.map(item => resolve(item, new Set()));
}

/** Which tone, in DEFAULT_TONES order: MACD above/below zero by rising or not (TradingView's grow and fall); AO grows when it rose. */
function barTone(colorBy: NonNullable<IndicatorPlotDef['colorBy']>, value: number, previous: number | undefined): number {
  const rose = previous !== undefined && previous < value;
  if (colorBy === 'slope') return previous === undefined || rose ? 0 : 1;
  return (value >= 0 ? 0 : 2) + (rose ? 0 : 1);
}

function points(result: IndicatorResult, plotId: string | undefined): LinePoint[] {
  const values = result.plots.find(plot => plot.id === plotId)?.values ?? [];
  const colors = result.plots.find(plot => plot.id === plotId)?.colors;
  return result.times.map((time, i) => linePoint(time / 1000, values[i], colors?.[i]));
}

/** A gap carries no value or colour; a `null` colour leaves the point to the series. */
function linePoint(time: number, value: number | null | undefined, color?: string | null): LinePoint {
  if (value === null || value === undefined) return { time };
  return typeof color === 'string' ? { time, value, color } : { time, value };
}

/**
 * The chart joins the points either side of a null, and strokes the segment ending at a point with the previous
 * point's colour; so the last value before a null is made transparent and the bridge disappears.
 */
function bridged(data: LinePoint[], kind: string | undefined): LinePoint[] {
  if (kind === undefined || !BREAKS_ON_NULL.has(kind)) return data;
  return data.map((point, i) => {
    const next = data[i + 1];
    return 'value' in point && next !== undefined && !('value' in next) ? { ...point, color: TRANSPARENT } : point;
  });
}
