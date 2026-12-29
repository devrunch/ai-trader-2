import { describe, expect, it } from 'vitest';
import type { Bar, BarsResponse, IndicatorComputeRequest, IndicatorDrawing } from '@aitrader/contracts';
import { IndicatorService } from './application/indicator.service';
import { RuntimeResolver } from './application/runtime-resolver';
import { findDivergences } from './domain/divergence';
import { NativeRuntime } from './infrastructure/native/native-runtime';

/** A seeded random walk: enough swings for divergences of every kind. */
function walk(length: number): Bar[] {
  let seed = 2;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  let close = 1000;
  return Array.from({ length }, (_, i) => {
    const open = close;
    close = open + (random() - 0.5) * 20;
    return { time: i * 60_000, open, high: Math.max(open, close) + random() * 5, low: Math.min(open, close) - random() * 5, close, volume: 1 };
  });
}
const bars = walk(600);

function setup(history: Bar[] = bars, formingSince: number | null = null) {
  const market = { bars: (symbol: string, interval: BarsResponse['interval'], _cursor: unknown, limit: number) => Promise.resolve<BarsResponse>({
    instrumentId: symbol, resolvedId: symbol, interval, bars: history.slice(-limit), nextBefore: null, status: { state: 'ok' } }) };
  return new IndicatorService(market, new RuntimeResolver([new NativeRuntime()]), () => 'UTC', undefined, () => formingSince);
}
const request = (id: string, limit = 5000): IndicatorComputeRequest =>
  ({ symbol: 'NSE:X', interval: '1', indicator: { kind: 'builtin', id, inputs: {} }, range: { limit } });

const LABELS = { 'regular-bullish': 'Bull', 'regular-bearish': 'Bear', 'hidden-bullish': 'H Bull', 'hidden-bearish': 'H Bear' } as const;

/** What the alert path sees: MACD on the closed bars, then the detector with the alert's defaults. */
async function alerted(closed: Bar[]): Promise<IndicatorDrawing[]> {
  const series = await setup().computeOnBars({ id: 'macd', inputs: {} }, closed);
  const osc = series.plots.find(p => p.id === 'macd')?.values ?? [];
  return findDivergences({ times: series.times, highs: closed.map(b => b.high), lows: closed.map(b => b.low), osc }, { left: 5, right: 5, minBars: 5, maxBars: 60 })
    .flatMap(({ kind, from, to }) => {
      const tone = kind.endsWith('bullish') ? 'bull' as const : 'bear' as const;
      const label = LABELS[kind];
      return [
        { from: { time: from.time, value: from.price }, to: { time: to.time, value: to.price }, pane: 'price' as const, tone, label },
        { from: { time: from.time, value: from.osc }, to: { time: to.time, value: to.osc }, pane: 'self' as const, tone, label },
      ];
    });
}

describe('MACD Divergence built-in', () => {
  it('returns MACD plots plus divergence drawings on both panes', async () => {
    const service = setup();
    const [result, macd] = [await service.compute(request('macddiv')), await service.compute(request('macd'))];
    expect(service.get('builtin:macddiv@1').name).toBe('MACD Divergence');
    expect(result.plots).toEqual(macd.plots);
    expect(macd).not.toHaveProperty('drawings');
    expect(new Set(result.drawings?.map(d => d.pane))).toEqual(new Set(['price', 'self']));
    expect(new Set(result.drawings?.map(d => d.label))).toEqual(new Set(['Bull', 'Bear', 'H Bull', 'H Bear']));
  });

  it('draws what the detector finds on the bars it was given', async () => {
    const result = await setup().compute(request('macddiv'));
    expect(result.drawings).toEqual(await alerted(bars));
  });

  it('rejects minBars that is not below maxBars', async () => {
    const equal = { ...request('macddiv'), indicator: { kind: 'builtin' as const, id: 'macddiv', inputs: { minBars: 9, maxBars: 9 } } };
    await expect(setup().compute(equal)).rejects.toThrow('Input "minBars": must be below maxBars');
    expect(() => { setup().checkInputs('macddiv', { minBars: 10, maxBars: 9 }); }).toThrow('must be below maxBars');
  });

  it('gives the script the same defaults as the inputs', () => {
    const service = setup();
    for (const input of service.get('builtin:macddiv@1').inputs) {
      if (input.type !== 'source') expect(service.source('builtin:macddiv@1')).toContain(`(${JSON.stringify(input.default)}, "${input.title}"`);
    }
  });

  it('draws nothing that only the forming bar confirms', async () => {
    const all = await alerted(bars);
    const last = all.at(-1)?.to.time ?? 0;
    const confirming = bars.findIndex(b => b.time === last) + 5;
    const history = bars.slice(0, confirming + 1);
    const forming = history[confirming]?.time ?? 0;
    const result = await setup(history, forming).compute(request('macddiv'));
    expect(result.drawings).toEqual(await alerted(history.slice(0, confirming)));
    expect(result.drawings?.some(d => d.to.time === last)).toBe(false);
    expect((await setup(history).compute(request('macddiv'))).drawings?.some(d => d.to.time === last)).toBe(true);
  });

  it('leaves out drawings that start before the returned range', async () => {
    const result = await setup().compute(request('macddiv', 200));
    expect(result.drawings?.length).toBeGreaterThan(0);
    expect(result.drawings?.every(d => d.from.time >= (result.times[0] ?? 0))).toBe(true);
  });
});
