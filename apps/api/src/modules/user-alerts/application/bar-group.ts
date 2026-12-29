import type { Bar, Interval } from '@aitrader/contracts';
import { findDivergences } from '../../indicators/application/index';
import { messageOf } from '../../../shared/errors';
import type { Alert } from '../domain/alert';
import type { Observation } from '../domain/evaluate';
import { failed, observed, unread, type Outcome, type RunContext } from './outcome';
import type { Series } from './readers';

const BAR_LIMIT = 500;
/** Divergences confirmed further back than this are history, not news. */
const RECENT_BARS = 100;

interface GroupBars { closed: Bar[]; forming: Bar | null; all: Bar[] }
type Condition = Alert['condition'];
type Spec = Extract<Condition, { kind: 'indicator-value' }>['indicator'];

function specOf(condition: Condition): Spec | null {
  if (condition.kind === 'macd-divergence') return { id: 'macd', inputs: condition.macd };
  return 'indicator' in condition ? condition.indicator : null;
}

const specKey = ({ id, inputs }: Spec): string => JSON.stringify([id, Object.entries(inputs).sort(([a], [b]) => a.localeCompare(b))]);

function plotValues(series: Series, id: string | undefined): (number | null)[] {
  const plot = id === undefined ? series.plots[0] : series.plots.find(p => p.id === id);
  if (!plot) throw new Error(`The indicator has no plot ${id ?? ''}`.trim());
  return plot.values;
}

function divergence(alert: Alert, bars: GroupBars, series: Series): Observation {
  const { condition } = alert;
  if (condition.kind !== 'macd-divergence') return { kind: 'none' };
  const { closed } = bars;
  const osc = plotValues(series, condition.oscillator).slice(0, closed.length);
  if (osc.every(v => v === null)) return { kind: 'none' };
  const input = { times: closed.map(b => b.time), highs: closed.map(b => b.high), lows: closed.map(b => b.low), osc };
  const oldest = closed.at(-RECENT_BARS)?.time ?? 0;
  const { pivotLeft: left, pivotRight: right, minBars, maxBars } = condition;
  const found = findDivergences(input, { left, right, minBars, maxBars }).filter(d => d.confirmedAt >= oldest)
    .map(d => ({ kind: d.kind, confirmedAt: d.confirmedAt, osc: d.to.osc, price: d.to.price }));
  return { kind: 'divergence', found };
}

/** Indicator values are causal, so a closed bar reads the same with the forming bar appended. */
function seriesObservation(alert: Alert, bars: GroupBars, series: Series): Observation {
  const { condition } = alert;
  if (condition.kind !== 'indicator-value' && condition.kind !== 'indicator-plots' && condition.kind !== 'price-indicator') return { kind: 'none' };
  const closeOnly = alert.frequency === 'once-per-bar-close';
  const index = (closeOnly ? bars.closed : bars.all).length - 1;
  const bar = bars.all[index];
  const plot = plotValues(series, condition.plot)[index];
  if (!bar || plot == null) return { kind: 'none' };
  const at = { kind: 'series' as const, barTime: bar.time, closed: index < bars.closed.length };
  if (condition.kind === 'price-indicator') return { ...at, value: bar.close, other: plot };
  if (condition.kind === 'indicator-value') return { ...at, value: plot, other: condition.value };
  const other = plotValues(series, condition.otherPlot)[index];
  return other == null ? { kind: 'none' } : { ...at, value: plot, other };
}

function closeObservation(bars: GroupBars): Observation {
  const bar = bars.closed.at(-1);
  if (!bar) return { kind: 'none' };
  const { time, close } = bar;
  return { kind: 'price', prev: close, high: close, low: close, close, barTime: time, closed: true, fireKey: `bar:${String(time)}` };
}

async function judgeSpec(ctx: RunContext, market: { symbol: string; interval: Interval }, bars: GroupBars, spec: Spec, alerts: Alert[]): Promise<Outcome[]> {
  try {
    const source = alerts.every(a => a.condition.kind === 'macd-divergence') ? bars.closed : bars.all;
    const series = await ctx.readers.series.onBars(spec, source, market, ctx.signal);
    return alerts.flatMap(alert => {
      try {
        const obs = alert.condition.kind === 'macd-divergence' ? divergence(alert, bars, series) : seriesObservation(alert, bars, series);
        return [observed(ctx, alert, obs)];
      } catch (error) {
        return failed(ctx, [alert], messageOf(error));
      }
    });
  } catch (error) {
    ctx.signal.throwIfAborted();
    ctx.warn(`${spec.id} on ${market.symbol} ${market.interval} failed: ${messageOf(error)}`);
    return failed(ctx, alerts, messageOf(error));
  }
}

/** Everything that reads one symbol's bars at one interval: the bars are read once and each indicator computed once. */
export async function judgeBars(ctx: RunContext, market: { symbol: string; interval: Interval }, alerts: Alert[]): Promise<Outcome[]> {
  const read = await ctx.readers.bars.bars(market.symbol, market.interval, BAR_LIMIT, ctx.signal);
  if (!read) return unread(ctx, alerts);
  const bars: GroupBars = { closed: read.bars, forming: read.forming, all: read.forming ? [...read.bars, read.forming] : read.bars };
  const bySpec = new Map<string, { spec: Spec; alerts: Alert[] }>();
  const out: Outcome[] = [];
  for (const alert of alerts) {
    const spec = specOf(alert.condition);
    if (!spec) { out.push(observed(ctx, alert, closeObservation(bars))); continue; }
    const key = specKey(spec);
    const entry = bySpec.get(key) ?? { spec, alerts: [] };
    bySpec.set(key, { ...entry, alerts: [...entry.alerts, alert] });
  }
  for (const entry of bySpec.values()) out.push(...await judgeSpec(ctx, market, bars, entry.spec, entry.alerts));
  return out.map(o => ({ ...o, publish: o.caughtUp && !specOf(o.before.condition) && o.after.eval.side !== o.before.eval.side }));
}
