import type { Bar } from '@aitrader/contracts';
import { describe, expect, it, vi } from 'vitest';
import { NotFoundError } from '../../../shared/errors';
import { AggregateLiveBars } from '../../market-data/application/index';
import { marketReaders, type MarketSources } from './market-readers';

/** Monday 10:20 IST, inside the NSE session that opened 09:15. */
const NOW = Date.parse('2026-11-16T04:50:00Z');
const CURRENT = Date.parse('2026-11-16T04:45:00Z');
const bar = (time: number, close: number, volume = 10): Bar => ({ time, open: close, high: close, low: close, close, volume });
const signal = new AbortController().signal;

function setup(now = NOW) {
  const sources = {
    resolve: { execute: vi.fn(() => Promise.resolve({ instrument: { id: { toString: () => 'NSE:A' } } })) },
    market: { bars: vi.fn<MarketSources['market']['bars']>(() => Promise.resolve({ resolvedId: 'NSE:A', bars: [bar(CURRENT - 900_000, 99), bar(CURRENT, 100, 7)] })) },
    minutes: {
      window: vi.fn(() => Promise.resolve(new Map([['NSE:A', [bar(CURRENT, 101), bar(CURRENT + 60_000, 103)]]]))),
      changePct: vi.fn(() => Promise.resolve(new Map([['NSE:A', 2]]))),
    },
    aggregate: new AggregateLiveBars(),
    quote: { execute: vi.fn(() => Promise.resolve({ price: 98, at: NOW - 1000 })) },
    indicators: { computeOnBars: vi.fn(() => Promise.resolve({ times: [], plots: [] })) },
    news: { leads: vi.fn(() => Promise.resolve([])) },
    calendar: { list: vi.fn(() => Promise.resolve([])) },
    clock: () => now,
  } satisfies MarketSources;
  return { sources, readers: marketReaders(sources) };
}

describe('marketReaders bars', () => {
  it('builds the forming bar from the stored minutes and the latest quote', async () => {
    const { readers } = setup();
    expect(await readers.bars.bars('NSE:A', '15', 500, signal)).toEqual({
      bars: [bar(CURRENT - 900_000, 99)],
      forming: { time: CURRENT, open: 101, high: 103, low: 98, close: 98, volume: 7 },
    });
  });

  it('keeps the minutes alone when there is no quote', async () => {
    const { sources, readers } = setup();
    sources.quote.execute.mockRejectedValue(new NotFoundError('No price yet'));
    expect((await readers.bars.bars('NSE:A', '15', 500, signal))?.forming).toMatchObject({ high: 103, close: 103 });
  });

  it('has nothing forming after the session closes', async () => {
    const { readers } = setup(Date.parse('2026-11-16T11:00:00Z'));
    expect(await readers.bars.bars('NSE:A', '15', 500, signal)).toMatchObject({ forming: null, bars: [{ close: 99 }, { close: 100 }] });
  });

  it('keeps a delayed feed\'s unfinished bar forming', async () => {
    const { sources, readers } = setup();
    // Data runs 15 minutes behind, so the 10:00 bar is still filling.
    sources.market.bars.mockResolvedValue({ resolvedId: 'NSE:A', bars: [bar(CURRENT - 900_000, 99)], status: { state: 'delayed', delayMs: 900_000 } });
    sources.minutes.window.mockResolvedValue(new Map());
    sources.quote.execute.mockResolvedValue({ price: 98, at: CURRENT - 600_000 });
    expect(await readers.bars.bars('NSE:A', '15', 500, signal)).toMatchObject({ bars: [], forming: { time: CURRENT - 900_000, close: 98 } });
  });

  it('waits instead of judging stale bars', async () => {
    const { sources, readers } = setup();
    const bars = [bar(CURRENT - 900_000, 99)];
    sources.market.bars.mockResolvedValue({ resolvedId: 'NSE:A', bars, status: { state: 'stale', reason: 'PROVIDER_DOWN' } });
    expect(await readers.bars.bars('NSE:A', '15', 500, signal)).toBeNull();
    sources.market.bars.mockResolvedValue({ resolvedId: 'NSE:A', bars, status: { state: 'stale', reason: 'MARKET_CLOSED' } });
    expect(await readers.bars.bars('NSE:A', '15', 500, signal)).not.toBeNull();
  });

  const ist = (date: string): number => Date.parse(`${date}T00:00:00+05:30`);
  it.each([
    ['1W', 'a Saturday', '2026-11-21T06:00:00Z', ist('2026-11-09'), ist('2026-11-16')],
    ['1W', 'a mid-week holiday', '2026-11-24T06:00:00Z', ist('2026-11-16'), ist('2026-11-23')],
    ['1M', 'a Saturday', '2026-11-21T06:00:00Z', ist('2026-10-01'), ist('2026-11-01')],
    ['1M', 'a mid-week holiday', '2026-11-24T06:00:00Z', ist('2026-10-01'), ist('2026-11-01')],
  ] as const)('keeps the %s bar forming on %s', async (interval, _day, now, previous, current) => {
    const { sources, readers } = setup(Date.parse(now));
    sources.market.bars.mockResolvedValue({ resolvedId: 'NSE:A', bars: [bar(previous, 90), bar(current, 100)], status: { state: 'stale', reason: 'MARKET_CLOSED' } });
    sources.minutes.window.mockResolvedValue(new Map());
    sources.quote.execute.mockRejectedValue(new NotFoundError('No price yet'));
    expect(await readers.bars.bars('NSE:A', interval, 500, signal)).toMatchObject({ bars: [{ time: previous }], forming: { time: current, close: 100 } });
  });

  it('is null without any bars', async () => {
    const { sources, readers } = setup();
    sources.market.bars.mockResolvedValue({ resolvedId: 'NSE:A', bars: [] });
    expect(await readers.bars.bars('NSE:A', '15', 500, signal)).toBeNull();
  });
});

describe('marketReaders minutes', () => {
  it('reads stored minutes under the resolved id and answers under the asked symbol', async () => {
    const { sources, readers } = setup();
    sources.resolve.execute.mockResolvedValue({ instrument: { id: { toString: () => 'NSE:A' } } });
    const window = await readers.minutes.window(['NSE:A1!'], CURRENT, NOW, signal);
    expect(sources.minutes.window).toHaveBeenCalledWith(['NSE:A'], CURRENT, NOW);
    expect(window.get('NSE:A1!')).toHaveLength(2);
    expect((await readers.minutes.changePct(['NSE:A1!'], 15, NOW, signal)).get('NSE:A1!')).toBe(2);
  });

  it('evaluates other symbols when one does not resolve', async () => {
    const { sources, readers } = setup();
    sources.resolve.execute.mockRejectedValueOnce(new NotFoundError('Unknown instrument'));
    const moves = await readers.minutes.changePct(['NSE:GONE', 'NSE:A'], 15, NOW, signal);
    expect([...moves]).toEqual([['NSE:A', 2]]);
    expect(sources.minutes.changePct).toHaveBeenCalledWith(['NSE:A'], 15, NOW, { fromNewest: true });
  });

  it('knows whether a symbol\'s market is open', () => {
    expect(setup().readers.minutes.marketOpen('NSE:A', NOW)).toBe(true);
    expect(setup().readers.minutes.marketOpen('NSE:A', Date.parse('2026-11-21T06:00:00Z'))).toBe(false);
  });

  it('places a time on its interval bar', () => {
    expect(setup().readers.minutes.barTime('NSE:A', '15', NOW)).toBe(CURRENT);
  });
});

describe('marketReaders prices', () => {
  it('gives the newest price, or null for a symbol without one', async () => {
    const { sources, readers } = setup();
    expect(await readers.prices.last('NSE:A')).toBe(98);
    sources.quote.execute.mockRejectedValueOnce(new NotFoundError('No price yet'));
    expect(await readers.prices.last('NSE:A')).toBeNull();
  });
});
