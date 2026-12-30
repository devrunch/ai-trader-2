import 'reflect-metadata';
import { Global, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { describe, expect, it, vi } from 'vitest';
import { AlertConditionSchema, DIVERGENCE_KINDS, type Bar, type BarsResponse } from '@aitrader/contracts';
import { DB } from '../../shared/database';
import { AuthModule } from '../auth/auth.module';
import { CsrfHeaderGuard, SessionGuard } from '../auth/api/index';
import { CurrentUser } from '../auth/application/index';
import { IndicatorService } from '../indicators/application/index';
import { IndicatorsModule } from '../indicators/indicators.module';
import { MarketDataModule } from '../market-data/market-data.module';
import { AggregateLiveBars, MarketDataService } from '../market-data/application/index';
import { judgeBars } from './application/bar-group';
import type { RunContext } from './application/outcome';
import type { Alert } from './domain/alert';
import { evaluate, type Observation } from './domain/evaluate';

vi.mock('./domain/evaluate', async original => {
  const actual = await original<{ evaluate: typeof evaluate }>();
  return { ...actual, evaluate: vi.fn(actual.evaluate) };
});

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
const history = walk(1500);
const market = { bars: (symbol: string, interval: BarsResponse['interval'], _cursor: unknown, limit: number): Promise<BarsResponse> =>
  Promise.resolve({ instrumentId: symbol, resolvedId: 'NSE:TEST', interval, bars: history.slice(-limit), nextBefore: null, status: { state: 'ok' } }) };

@Global() @Module({ providers: [{ provide: MarketDataService, useValue: market }, AggregateLiveBars], exports: [MarketDataService, AggregateLiveBars] })
class FakeMarketDataModule {}
@Global() @Module({ providers: [{ provide: DB, useValue: {} }, { provide: CurrentUser, useValue: {} }, SessionGuard, CsrfHeaderGuard], exports: [DB, CurrentUser, SessionGuard, CsrfHeaderGuard] })
class FakeAuthModule {}

const conditionOn = (macd: object) => AlertConditionSchema.parse({ kind: 'macd-divergence', symbol: 'NSE:TEST', interval: '1', kinds: [...DIVERGENCE_KINDS], macd });
const alertOn = (macd: object): Alert => ({ id: 'a', userId: 'u1', condition: conditionOn(macd), frequency: 'every-time', expiry: '30d', note: null, channels: { sound: true, email: false }, state: 'active',
  eval: {}, waiting: false, lastError: null, fireCount: 0, lastFiredAt: null, lastCheckedAt: null, expiresAt: Date.now() + 86_400_000, createdAt: 0, updatedAt: 0 });
const LABELS = { 'regular-bullish': 'Bull', 'regular-bearish': 'Bear', 'hidden-bullish': 'H Bull', 'hidden-bearish': 'H Bear' } as const;

describe('chart and alert divergences', () => {
  it.each([
    ['default inputs', {}],
    ['source hl2', { source: 'hl2' }],
  ])('the alert and the chart report the same divergences for the same bars with %s', async (_name, inputs) => {
    vi.mocked(evaluate).mockClear();
    const module = await Test.createTestingModule({ imports: [IndicatorsModule] }).overrideModule(MarketDataModule).useModule(FakeMarketDataModule)
      .overrideModule(AuthModule).useModule(FakeAuthModule).compile();
    const indicators = module.get(IndicatorService);
    const ctx = { now: Date.now(), signal: new AbortController().signal, warn: vi.fn(), tick: { pathOf: () => 'minute' }, readers: {
      bars: { bars: (_symbol: string, _interval: string, limit: number) => Promise.resolve({ bars: history.slice(-limit), forming: null }) },
      series: { onBars: (spec: Parameters<IndicatorService['computeOnBars']>[0], bars: Bar[]) => indicators.computeOnBars(spec, bars, { interval: '1' }) },
    } } as unknown as RunContext;

    await judgeBars(ctx, { symbol: 'NSE:TEST', interval: '1' }, [alertOn(inputs)]);
    const seen = vi.mocked(evaluate).mock.calls[0]?.[1] as Extract<Observation, { kind: 'divergence' }>;
    const chart = await indicators.compute({ symbol: 'NSE:TEST', interval: '1', indicator: { kind: 'builtin', id: 'macddiv', inputs }, range: { limit: 500 } });

    // The alert looks at confirmations in the last 100 bars; a pivot is confirmed 5 bars after it.
    const oldest = history.at(-100)?.time ?? 0;
    const drawn = (pane: 'price' | 'self') => (chart.drawings ?? []).filter(d => d.pane === pane && d.to.time + 5 * 60_000 >= oldest)
      .sort((a, b) => a.to.time - b.to.time || a.label.localeCompare(b.label));
    const found = [...seen.found].sort((a, b) => a.confirmedAt - b.confirmedAt || LABELS[a.kind].localeCompare(LABELS[b.kind]));
    expect(found.length).toBeGreaterThan(0);
    expect(drawn('price').map(d => [d.to.time + 5 * 60_000, d.label, d.to.value])).toEqual(found.map(d => [d.confirmedAt, LABELS[d.kind], d.price]));
    drawn('self').forEach((d, i) => { expect(d.to.value).toBeCloseTo(found[i]?.osc ?? Number.NaN, 6); });
  });
});
