import { describe, expect, it, vi } from 'vitest';
import type { IndicatorDefinition, IndicatorResult } from '@aitrader/contracts';
import type { IndicatorSeriesLike, IndicatorSeriesOptions } from './chart-adapter';
import { defaultStyle } from '../indicators';
import { IndicatorLayer } from './indicator-layer';

const definition = (id: string, overlay: boolean, plots: string[], levels: number[] = []): IndicatorDefinition => ({
  ref: `builtin:${id}@1`, id, version: 1, name: id, shortName: id.toUpperCase(), overlay, inputs: [],
  plots: plots.map(plot => ({ id: plot, title: plot, kind: plot === 'histogram' ? 'histogram' : 'line', color: 'blue', lineWidth: 1 })),
  levels: levels.map(value => ({ id: `l${String(value)}`, title: `L${String(value)}`, value })),
});
const result = (plots: Record<string, (number | null)[]>): IndicatorResult => ({
  instrumentId: 'NSE:A', resolvedId: 'NSE:A', interval: '1', ref: 'x', inputs: {}, times: [60_000, 120_000], status: { state: 'ok' },
  plots: Object.entries(plots).map(([id, values]) => ({ id, values })),
});

function fakeChart() {
  const created: { options: IndicatorSeriesOptions; series: IndicatorSeriesLike & { setData: ReturnType<typeof vi.fn>; applyStyle: ReturnType<typeof vi.fn>; setLevels: ReturnType<typeof vi.fn>; remove: ReturnType<typeof vi.fn> } }[] = [];
  return { created, chart: { addIndicatorSeries: (options: IndicatorSeriesOptions) => {
    const series = { setData: vi.fn(), update: vi.fn(), applyStyle: vi.fn(), setLevels: vi.fn(), remove: vi.fn() };
    created.push({ options, series });
    return series;
  } } };
}

// FR-CH-2, FR-IN-15/16: indicator plots on the price pane or their own pane, colours from theme tokens.
describe('IndicatorLayer', () => {
  it('paints overlays on the price pane and others on their own panes, with gaps where Pine has na', () => {
    const { chart, created } = fakeChart();
    const layer = new IndicatorLayer(chart, token => `css(${token})`, tone => tone);
    layer.set([
      { key: 'a', definition: definition('sma', true, ['ma']), result: result({ ma: [null, 5] }) },
      { key: 'b', definition: definition('rsi', false, ['rsi'], [70, 30]), result: result({ rsi: [40, 60] }) },
      { key: 'c', definition: definition('macd', false, ['histogram']), result: result({ histogram: [1, -1] }) },
    ]);
    expect(created.map(c => [c.options.pane, c.options.kind, c.options.color])).toEqual([[0, 'line', 'css(blue)'], [2, 'line', 'css(blue)'], [3, 'histogram', 'css(blue)']]);
    expect(created[0]?.series.setData).toHaveBeenCalledWith([{ time: 60 }, { time: 120, value: 5 }]);
    expect(created[1]?.series.setLevels).toHaveBeenCalledWith([{ value: 70, title: 'L70', color: 'css(gray)', lineStyle: 'dashed' }, { value: 30, title: 'L30', color: 'css(gray)', lineStyle: 'dashed' }]);
  });

  // FR-IN-13: as TradingView does, a child of an indicator on its own pane draws on that pane.
  it('paints a child of a pane indicator on the parent\'s pane, wherever it sits in the list', () => {
    const { chart, created } = fakeChart();
    const layer = new IndicatorLayer(chart, token => token, tone => tone);
    layer.set([
      { key: 'child', parentKey: 'rsi', definition: definition('sma', true, ['ma']), result: result({ ma: [1, 2] }) },
      { key: 'rsi', definition: definition('rsi', false, ['rsi']), result: result({ rsi: [40, 60] }) },
      { key: 'other', definition: definition('macd', false, ['macd']), result: result({ macd: [1, 2] }) },
      { key: 'onPrice', parentKey: 'sma0', definition: definition('sma', true, ['ma']), result: result({ ma: [1, 2] }) },
      { key: 'sma0', definition: definition('sma', true, ['ma']), result: result({ ma: [1, 2] }) },
    ]);
    expect(created.map(c => c.options.pane)).toEqual([2, 2, 3, 0, 0]);
  });

  it('repaints only an indicator whose result changed', () => {
    const { chart, created } = fakeChart();
    const layer = new IndicatorLayer(chart, token => token, tone => tone);
    const a = { key: 'a', definition: definition('sma', true, ['ma']), result: result({ ma: [1, 2] }) };
    layer.set([a]);
    layer.set([a]);
    expect(created).toHaveLength(1);
    layer.set([{ ...a, result: result({ ma: [1, 3] }) }]);
    expect(created).toHaveLength(1);
    expect(created[0]?.series.setData).toHaveBeenLastCalledWith([{ time: 60, value: 1 }, { time: 120, value: 3 }]);
  });

  // FR-IN-10: a style change repaints in place, never recreates the series or touches the data.
  it('restyles existing series in place: colour token, custom colour, width, line style, precision, visibility', () => {
    const { chart, created } = fakeChart();
    const layer = new IndicatorLayer(chart, token => `css(${token})`, tone => tone);
    const def = definition('rsi', false, ['rsi'], [70]);
    const base = { key: 'a', definition: def, result: result({ rsi: [1, 2] }) };
    layer.set([base]);
    const series = created[0]?.series;
    series?.setData.mockClear();
    const style = { ...defaultStyle(def), precision: 4 };
    style.plots.rsi = { visible: false, color: 'red', lineWidth: 3, lineStyle: 'dotted', type: 'step' };
    style.levels.l70 = { visible: true, color: '#112233', value: 80, lineStyle: 'solid' };
    layer.set([{ ...base, style }]);
    expect(created).toHaveLength(1);
    expect(series?.setData).not.toHaveBeenCalled();
    expect(series?.applyStyle).toHaveBeenLastCalledWith({ visible: false, color: 'css(red)', lineWidth: 3, lineStyle: 'dotted', type: 'step', precision: 4 });
    expect(series?.setLevels).toHaveBeenLastCalledWith([{ value: 80, title: 'L70', color: '#112233', lineStyle: 'solid' }]);
    layer.set([{ ...base, style: { ...style, plots: { rsi: { ...style.plots.rsi, color: '#abcdef' } } } }]);
    expect(series?.applyStyle).toHaveBeenLastCalledWith(expect.objectContaining({ color: '#abcdef' }));
  });

  it('leaves a series alone when its style did not change', () => {
    const { chart, created } = fakeChart();
    const layer = new IndicatorLayer(chart, token => token, tone => tone);
    const def = definition('rsi', false, ['rsi']);
    const base = { key: 'a', definition: def, result: result({ rsi: [1, 2] }) };
    layer.set([{ ...base, style: defaultStyle(def) }]);
    created[0]?.series.applyStyle.mockClear();
    layer.set([{ ...base, style: defaultStyle(def) }]);
    expect(created[0]?.series.applyStyle).not.toHaveBeenCalled();
  });

  // FR-IN-11: hidden on this interval hides plots and level lines without dropping the series.
  it('hides every plot and level of an indicator hidden on this interval, and shows them again', () => {
    const { chart, created } = fakeChart();
    const layer = new IndicatorLayer(chart, token => token, tone => tone);
    const base = { key: 'a', definition: definition('rsi', false, ['rsi'], [70]), result: result({ rsi: [1, 2] }) };
    layer.set([base]);
    layer.set([{ ...base, hidden: true }]);
    expect(created).toHaveLength(1);
    expect(created[0]?.series.applyStyle).toHaveBeenLastCalledWith(expect.objectContaining({ visible: false }));
    expect(created[0]?.series.setLevels).toHaveBeenLastCalledWith([]);
    layer.set([base]);
    expect(created[0]?.series.applyStyle).toHaveBeenLastCalledWith(expect.objectContaining({ visible: true }));
    expect(created[0]?.series.setLevels).toHaveBeenLastCalledWith([expect.objectContaining({ value: 70 })]);
  });

  // FR-IN-10: "Pane: parent / own pane / price pane" for a chained child.
  it('puts a chained child on its own pane or the price pane when asked, and back on the parent\'s pane by default', () => {
    const { chart, created } = fakeChart();
    const layer = new IndicatorLayer(chart, token => token, tone => tone);
    const rsi = { key: 'rsi', definition: definition('rsi', false, ['rsi']), result: result({ rsi: [1, 2] }) };
    const child = { key: 'c', parentKey: 'rsi', definition: definition('sma', true, ['ma']), result: result({ ma: [1, 2] }) };
    const withPane = (pane: 'parent' | 'own' | 'price') => ({ ...child, style: { ...defaultStyle(child.definition), pane } });
    layer.set([rsi, child]);
    expect(created.slice(-2).map(c => c.options.pane)).toEqual([2, 2]);
    layer.set([rsi, withPane('own')]);
    expect(created.slice(-2).map(c => c.options.pane)).toEqual([2, 3]);
    layer.set([rsi, withPane('price')]);
    expect(created.slice(-2).map(c => c.options.pane)).toEqual([2, 0]);
    layer.set([rsi, withPane('parent')]);
    expect(created.slice(-2).map(c => c.options.pane)).toEqual([2, 2]);
  });

  it('removes the series of removed indicators and renumbers panes', () => {
    const { chart, created } = fakeChart();
    const layer = new IndicatorLayer(chart, token => token, tone => tone);
    const rsi = { key: 'b', definition: definition('rsi', false, ['rsi']), result: result({ rsi: [1, 2] }) };
    layer.set([{ key: 'a', definition: definition('stoch', false, ['k']), result: result({ k: [1, 2] }) }, rsi]);
    layer.set([rsi]);
    expect(created[0]?.series.remove).toHaveBeenCalled();
    expect(created.at(-1)?.options.pane).toBe(2);
    layer.destroy();
    expect(created.at(-1)?.series.remove).toHaveBeenCalled();
  });
});

// B1: the chart joins the points either side of a null; the last value before a null is transparent so the bridge is invisible.
describe('IndicatorLayer gaps', () => {
  const times = [60_000, 120_000, 180_000, 240_000];
  const paint = (values: (number | null)[], kind: 'line' | 'histogram' = 'line') => {
    const at = times.slice(0, values.length);
    const { chart, created } = fakeChart();
    const layer = new IndicatorLayer(chart, token => token, tone => tone);
    const def = definition('supertrend', true, ['up']);
    const plots = def.plots.map(plot => ({ ...plot, kind }));
    layer.set([{ key: 'a', definition: { ...def, plots }, result: { ...result({ up: values }), times: at } }]);
    return { layer, created };
  };

  it('keeps one series and makes the last point before a null transparent', () => {
    const { created } = paint([1, 2, null, 4]);
    expect(created).toHaveLength(1);
    expect(created[0]?.series.setData).toHaveBeenCalledWith([
      { time: 60, value: 1 }, { time: 120, value: 2, color: 'transparent' }, { time: 180 }, { time: 240, value: 4 }]);
  });

  it('leaves histogram plots uncoloured', () => {
    const { created } = paint([1, null, 3, 4], 'histogram');
    expect(created[0]?.series.setData).toHaveBeenCalledWith([{ time: 60, value: 1 }, { time: 120 }, { time: 180, value: 3 }, { time: 240, value: 4 }]);
  });

  it('recolors the previous point when a live null arrives, and again when it turns into a value', () => {
    const { layer, created } = paint([1, 2]);
    const series = created[0]?.series;
    layer.update('a', { barTime: 180_000, values: { up: null } });
    expect(series?.setData).toHaveBeenLastCalledWith([{ time: 60, value: 1 }, { time: 120, value: 2, color: 'transparent' }, { time: 180 }]);
    layer.update('a', { barTime: 180_000, values: { up: 3 } });
    expect(series?.setData).toHaveBeenLastCalledWith([{ time: 60, value: 1 }, { time: 120, value: 2 }, { time: 180, value: 3 }]);
    expect(created).toHaveLength(1);
  });

  it('updates in place when no null moves', () => {
    const { layer, created } = paint([1, 2]);
    layer.update('a', { barTime: 180_000, values: { up: 3 } });
    layer.update('a', { barTime: 180_000, values: { up: 3.5 } });
    expect(created[0]?.series.setData).toHaveBeenCalledTimes(1);
    expect(created[0]?.series.update).toHaveBeenLastCalledWith({ time: 180, value: 3.5 });
  });

  it('a value after a null continues without touching the older points', () => {
    const { layer, created } = paint([1, 2, null]);
    layer.update('a', { barTime: 240_000, values: { up: 4 } });
    expect(created[0]?.series.setData).toHaveBeenCalledTimes(1);
    expect(created[0]?.series.update).toHaveBeenCalledWith({ time: 240, value: 4 });
  });

  it('bar replay clips every plot at the replay time and ignores later live points until cleared', () => {
    const { chart, created } = fakeChart();
    const layer = new IndicatorLayer(chart, token => token, tone => tone);
    layer.set([{ key: 'k', definition: definition('sma', true, ['sma']), result: result({ sma: [1, 2] }) }]);
    const series = created[0]?.series;
    layer.clip(60_000);
    expect(series?.setData).toHaveBeenLastCalledWith([{ time: 60, value: 1 }]);
    layer.update('k', { barTime: 180_000, values: { sma: 3 } });
    expect(series?.update).not.toHaveBeenCalled();
    layer.clip(null);
    expect(series?.setData).toHaveBeenLastCalledWith([{ time: 60, value: 1 }, { time: 120, value: 2 }]);
  });
});


// FR-IN-5: lines the server found, on the price pane and the indicator's own.
describe('IndicatorLayer drawings', () => {
  const line = (pane: 'price' | 'self', tone: 'bull' | 'bear', label: string) => ({ from: { time: 60_000, value: 1 }, to: { time: 120_000, value: 2 }, pane, tone, label });
  const base = { key: 'a', definition: definition('macddiv', false, ['macd']), result: { ...result({ macd: [1, 2] }), drawings: [line('price', 'bull', 'Bull'), line('self', 'bear', 'H Bear')] } };
  const layerOn = () => { const fake = fakeChart(); return { ...fake, layer: new IndicatorLayer(fake.chart, token => token, tone => `tone-${tone}`) }; };

  it('draws divergence segments in both panes', () => {
    const { layer, created } = layerOn();
    layer.set([base]);
    const lines = created.slice(1);
    expect(lines.map(c => [c.options.pane, c.options.color, c.options.label])).toEqual([
      [0, 'tone-bull', { time: 120, text: 'Bull', below: true }], [2, 'tone-bear', { time: 120, text: 'H Bear', below: false }]]);
    expect(lines[0]?.series.setData).toHaveBeenCalledWith([{ time: 60, value: 1 }, { time: 120, value: 2 }]);
  });

  it('replaces the lines with a live update\'s set, keeps them without one, and keeps them across a theme change', () => {
    const { layer, created } = layerOn();
    layer.set([base]);
    layer.update('a', { barTime: 120_000, values: { macd: 2 } });
    expect(created[1]?.series.remove).not.toHaveBeenCalled();
    layer.update('a', { barTime: 120_000, values: { macd: 2 }, drawings: [line('price', 'bear', 'Bear')] });
    expect(created[1]?.series.remove).toHaveBeenCalled();
    expect(created[2]?.series.remove).toHaveBeenCalled();
    expect(created).toHaveLength(4);
    layer.recolor();
    expect(created.slice(4).map(c => c.options.label?.text)).toEqual([undefined, 'Bear']);
  });

  it('hides lines that end after the replay time, and all of them on a hidden interval', () => {
    const { layer, created } = layerOn();
    layer.set([base]);
    layer.clip(60_000);
    expect(created[1]?.series.remove).toHaveBeenCalled();
    expect(created).toHaveLength(3);
    layer.clip(null);
    expect(created).toHaveLength(5);
    layer.set([{ ...base, hidden: true }]);
    expect(created[4]?.series.remove).toHaveBeenCalled();
    expect(created).toHaveLength(5);
  });

  // As TradingView colours them: above zero strong when rising, faded when falling; below zero faded when rising, strong when falling.
  const coloured = (colorBy: 'signAndSlope' | 'slope', values: (number | null)[]): { definition: IndicatorDefinition; result: IndicatorResult } => ({
    definition: { ...definition('macd', false, ['histogram']), plots: [{ id: 'histogram', title: 'Histogram', kind: 'histogram', color: 'teal', lineWidth: 1, colorBy }] },
    result: { ...result({ histogram: values }), times: values.map((_, i) => (i + 1) * 60_000) },
  });

  it('colours a MACD histogram by its sign and whether it rose, starting again after a gap', () => {
    const { chart, created } = fakeChart();
    const layer = new IndicatorLayer(chart, token => `css(${token})`, tone => tone);
    layer.set([{ key: 'm', ...coloured('signAndSlope', [1, 2, 1, -1, -2, -1, -1, null, -3, 4]) }]);
    expect(created[0]?.series.setData).toHaveBeenCalledWith([
      { time: 60, value: 1, color: '#b2dfdb' }, { time: 120, value: 2, color: '#26a69a' },
      { time: 180, value: 1, color: '#b2dfdb' }, { time: 240, value: -1, color: '#ff5252' },
      { time: 300, value: -2, color: '#ff5252' }, { time: 360, value: -1, color: '#ffcdd2' },
      { time: 420, value: -1, color: '#ff5252' }, { time: 480 },
      { time: 540, value: -3, color: '#ff5252' }, { time: 600, value: 4, color: '#26a69a' },
    ]);
  });

  it('colours an Awesome Oscillator with its grow tone when it rose and its fall tone when it did not', () => {
    const { chart, created } = fakeChart();
    const layer = new IndicatorLayer(chart, token => `css(${token})`, tone => tone);
    layer.set([{ key: 'ao', ...coloured('slope', [1, 2, 2, -1]) }]);
    expect(created[0]?.series.setData).toHaveBeenCalledWith([
      { time: 60, value: 1, color: '#009688' }, { time: 120, value: 2, color: '#009688' },
      { time: 180, value: 2, color: '#f44336' }, { time: 240, value: -1, color: '#f44336' },
    ]);
  });

  it('paints the tones the user picked, keeping the rest at their defaults', () => {
    const { chart, created } = fakeChart();
    const layer = new IndicatorLayer(chart, token => `css(${token})`, tone => tone);
    const item = { key: 'm', ...coloured('signAndSlope', [1, -1]) };
    const base = defaultStyle(item.definition);
    const own = { ...base, plots: Object.fromEntries(Object.entries(base.plots).map(([id, plot]) => [id, { ...plot, tones: ['#26a69a', '#b2dfdb', '#ffcdd2', '#000000'] }])) };
    layer.set([{ ...item, style: own }]);
    expect(created[0]?.series.setData).toHaveBeenLastCalledWith([{ time: 60, value: 1, color: '#b2dfdb' }, { time: 120, value: -1, color: '#000000' }]);
    layer.set([{ ...item, style: { ...base, plots: Object.fromEntries(Object.entries(base.plots).map(([id, plot]) => [id, { ...plot, tones: ['#26a69a', '#b2dfdb', '#ffcdd2', 'red'] }])) } }]);
    expect(created).toHaveLength(1);
    expect(created[0]?.series.setData).toHaveBeenLastCalledWith([{ time: 60, value: 1, color: '#b2dfdb' }, { time: 120, value: -1, color: 'css(red)' }]);
  });

  it('colours a live histogram point from the point before it, also when the newest bar is replaced', () => {
    const { chart, created } = fakeChart();
    const layer = new IndicatorLayer(chart, token => `css(${token})`, tone => tone);
    layer.set([{ key: 'm', ...coloured('signAndSlope', [1, 2]) }]);
    layer.update('m', { barTime: 180_000, values: { histogram: 3 } });
    expect(created[0]?.series.update).toHaveBeenLastCalledWith({ time: 180, value: 3, color: '#26a69a' });
    layer.update('m', { barTime: 180_000, values: { histogram: 1.5 } });
    expect(created[0]?.series.update).toHaveBeenLastCalledWith({ time: 180, value: 1.5, color: '#b2dfdb' });
  });
});

// FR-IN-10: a Pine script's own bar colours, until the user picks one.
describe('IndicatorLayer script colours', () => {
  const scripted = (kind: 'line' | 'histogram', values: (number | null)[], colors: (string | null)[]) => {
    const base = definition('pine', false, ['d']);
    return { key: 'p', definition: { ...base, plots: base.plots.map(plot => ({ ...plot, kind })) },
      result: { ...result({}), times: values.map((_, i) => (i + 1) * 60_000), plots: [{ id: 'd', values, colors }] } };
  };
  const paint = (item: ReturnType<typeof scripted>) => {
    const { chart, created } = fakeChart();
    const layer = new IndicatorLayer(chart, token => `css(${token})`, tone => tone);
    layer.set([item]);
    return { layer, created };
  };

  it('paints each point with its bar colour and leaves a null to the series colour', () => {
    const { created } = paint(scripted('histogram', [1, -1, 2], ['#00ff00', '#ff0000', null]));
    expect(created[0]?.series.setData).toHaveBeenCalledWith([
      { time: 60, value: 1, color: '#00ff00' }, { time: 120, value: -1, color: '#ff0000' }, { time: 180, value: 2 }]);
  });

  it('paints one colour once the user picks their own, and restores the script\'s on reset', () => {
    const item = scripted('histogram', [1, -1], ['#00ff00', '#ff0000']);
    const { layer, created } = paint(item);
    const base = defaultStyle(item.definition);
    const own = { ...base, plots: Object.fromEntries(Object.entries(base.plots).map(([id, plot]) => [id, { ...plot, color: '#123456' }])) };
    layer.set([{ ...item, style: own }]);
    expect(created[0]?.series.setData).toHaveBeenLastCalledWith([{ time: 60, value: 1 }, { time: 120, value: -1 }]);
    layer.update('p', { barTime: 180_000, values: { d: 2 }, colors: { d: '#00ff00' } });
    expect(created[0]?.series.update).toHaveBeenLastCalledWith({ time: 180, value: 2 });
    layer.set([{ ...item, style: base }]);
    expect(created[0]?.series.setData).toHaveBeenLastCalledWith([
      { time: 60, value: 1, color: '#00ff00' }, { time: 120, value: -1, color: '#ff0000' }, { time: 180, value: 2, color: '#00ff00' }]);
  });

  it('colours a live point from the update', () => {
    const { layer, created } = paint(scripted('histogram', [1], ['#00ff00']));
    layer.update('p', { barTime: 120_000, values: { d: -1 }, colors: { d: '#ff0000' } });
    expect(created[0]?.series.update).toHaveBeenLastCalledWith({ time: 120, value: -1, color: '#ff0000' });
  });

  it('keeps the bridge over a gap transparent, also when a live null arrives', () => {
    const { layer, created } = paint(scripted('line', [1, 2, null, 3], ['#00ff00', '#00ff00', null, '#ff0000']));
    expect(created[0]?.series.setData).toHaveBeenLastCalledWith([
      { time: 60, value: 1, color: '#00ff00' }, { time: 120, value: 2, color: 'transparent' }, { time: 180 }, { time: 240, value: 3, color: '#ff0000' }]);
    layer.update('p', { barTime: 300_000, values: { d: null }, colors: { d: null } });
    expect(created[0]?.series.setData).toHaveBeenLastCalledWith([
      { time: 60, value: 1, color: '#00ff00' }, { time: 120, value: 2, color: 'transparent' }, { time: 180 }, { time: 240, value: 3, color: 'transparent' }, { time: 300 }]);
  });
});
