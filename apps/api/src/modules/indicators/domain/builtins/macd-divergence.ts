import { MACD_DIVERGENCE_DEFAULTS as defaults, type DivergenceKind, type IndicatorDrawing, type IndicatorInputDef } from '@aitrader/contracts';
import { findDivergences } from '../divergence';
import { InvalidIndicatorInputError } from '../errors';
import { numberInput, stringInput } from '../inputs';
import { defineBuiltin } from './define';
import { MACD } from './oscillators';

const LABELS: Record<DivergenceKind, string> = { 'regular-bullish': 'Bull', 'regular-bearish': 'Bear', 'hidden-bullish': 'H Bull', 'hidden-bearish': 'H Bear' };

const macdInputs = MACD.definition.inputs.map((input): IndicatorInputDef => {
  switch (input.id) {
    case 'fastLength': return { ...input, type: 'int', default: defaults.fastLength };
    case 'slowLength': return { ...input, type: 'int', default: defaults.slowLength };
    case 'signalLength': return { ...input, type: 'int', default: defaults.signalLength };
    case 'oscillatorMaType': return { ...input, type: 'string', options: ['SMA', 'EMA'], default: defaults.oscillatorMaType };
    case 'signalMaType': return { ...input, type: 'string', options: ['SMA', 'EMA'], default: defaults.signalMaType };
    default: return input;
  }
});

export const MACD_DIVERGENCE = defineBuiltin({
  id: 'macddiv', name: 'MACD Divergence', shortName: 'MACD Divergence', overlay: false,
  inputs: [
    ...macdInputs,
    { id: 'oscillator', title: 'Oscillator', type: 'string', default: defaults.oscillator, options: ['macd', 'histogram'] },
    { id: 'pivotLeft', title: 'Pivot Left', type: 'int', default: defaults.pivotLeft, min: 1, max: 20 },
    { id: 'pivotRight', title: 'Pivot Right', type: 'int', default: defaults.pivotRight, min: 1, max: 20 },
    { id: 'minBars', title: 'Min Bars Between Pivots', type: 'int', default: defaults.minBars, min: 1, max: 200 },
    { id: 'maxBars', title: 'Max Bars Between Pivots', type: 'int', default: defaults.maxBars, min: 1, max: 200 },
  ],
  plots: MACD.definition.plots, levels: MACD.definition.levels,
  warmup: (values, interval) => MACD.warmup(values, interval),
  check(inputs) {
    if (numberInput(inputs, 'minBars') >= numberInput(inputs, 'maxBars')) throw new InvalidIndicatorInputError('minBars', 'must be below maxBars');
  },
  drawings(bars, plot, inputs) {
    const input = { times: bars.map(b => b.time), highs: bars.map(b => b.high), lows: bars.map(b => b.low), osc: plot(stringInput(inputs, 'oscillator')) };
    const found = findDivergences(input, { left: numberInput(inputs, 'pivotLeft'), right: numberInput(inputs, 'pivotRight'),
      minBars: numberInput(inputs, 'minBars'), maxBars: numberInput(inputs, 'maxBars') });
    return found.flatMap(({ kind, from, to }): IndicatorDrawing[] => {
      const style = { tone: kind.endsWith('bullish') ? 'bull' as const : 'bear' as const, label: LABELS[kind] };
      return [
        { from: { time: from.time, value: from.price }, to: { time: to.time, value: to.price }, pane: 'price', ...style },
        { from: { time: from.time, value: from.osc }, to: { time: to.time, value: to.osc }, pane: 'self', ...style },
      ];
    });
  },
  // The divergence lines are drawn by the server; the script holds the plots.
  pine: `${MACD.pine.replace('indicator("Moving Average Convergence Divergence", "MACD")', 'indicator("MACD Divergence")')}
oscillator = input.string("${defaults.oscillator}", "Oscillator", options = ["macd", "histogram"])
pivot_left = input.int(${String(defaults.pivotLeft)}, "Pivot Left", minval = 1, maxval = 20)
pivot_right = input.int(${String(defaults.pivotRight)}, "Pivot Right", minval = 1, maxval = 20)
min_bars = input.int(${String(defaults.minBars)}, "Min Bars Between Pivots", minval = 1, maxval = 200)
max_bars = input.int(${String(defaults.maxBars)}, "Max Bars Between Pivots", minval = 1, maxval = 200)`,
});
