import type { Bar, BarsResponse, Interval } from '@aitrader/contracts';
import { withTimeout } from '@aitrader/resilience';
import { TZDate } from '@date-fns/tz';
import { startOfISOWeek, startOfMonth } from 'date-fns';
import { NotFoundError } from '../../../shared/errors';
import type { EconomicCalendar } from '../../calendar/application/index';
import type { IndicatorService } from '../../indicators/application/index';
import { exchangeTimezone, isMarketOpen, sessionAt, type AggregateLiveBars, type MarketDataService, type MinuteBars } from '../../market-data/application/index';
import type { NewsService } from '../../news/application/index';
import type { Readers } from '../application/readers';

export interface MarketSources {
  resolve: { execute(id: string): Promise<{ instrument: { id: { toString(): string } } }> };
  market: { bars(...args: Parameters<MarketDataService['bars']>): Promise<{ resolvedId: string; bars: Bar[]; status?: BarsResponse['status'] }> };
  minutes: Pick<MinuteBars, 'window' | 'changePct'>;
  aggregate: Pick<AggregateLiveBars, 'execute'>;
  quote: { execute(id: string): Promise<{ price: number; at: number }> };
  indicators: Pick<IndicatorService, 'computeOnBars'>;
  news: Pick<NewsService, 'leads'>;
  calendar: Pick<EconomicCalendar, 'list'>;
  clock: () => number;
}

const READ_TIMEOUT_MS = 25_000;
/** A user's save waits on this read. */
const PRICE_TIMEOUT_MS = 5_000;

const bounded = <T>(work: () => Promise<T>, signal: AbortSignal): Promise<T> => withTimeout(work, READ_TIMEOUT_MS, signal);

/** The open time of the interval bar holding `at`, found by aggregating a probe bar; null outside the calendar's bars. */
function barTime(s: MarketSources, symbol: string, interval: Interval, at: number): number | null {
  const probe = { time: at, open: 0, high: 0, low: 0, close: 0, volume: null };
  return s.aggregate.execute([probe], interval, symbol)[0]?.time ?? null;
}

/**
 * Weekly and monthly bars stay open through nights, weekends and holidays, so their period comes from the date alone, as the store's grid dates it.
 * Shorter bars end with the session. Second bars are read as they are.
 */
function formingSince(s: MarketSources, symbol: string, interval: Interval, now: number): number | null {
  if (interval.endsWith('S')) return null;
  if (interval === '1W' || interval === '1M') {
    const local = new TZDate(now, exchangeTimezone(symbol));
    return (interval === '1W' ? startOfISOWeek(local) : startOfMonth(local)).getTime();
  }
  return sessionAt(symbol, now) ? barTime(s, symbol, interval, now) : null;
}

async function quoteSince(s: MarketSources, symbol: string, from: number, signal: AbortSignal): Promise<number | null> {
  try {
    const quote = await bounded(() => s.quote.execute(symbol), signal);
    return quote.at >= from ? quote.price : null;
  } catch (error) {
    if (error instanceof NotFoundError) return null;
    throw error;
  }
}

/** The bar still forming: stored minutes since it opened, moved by the latest price. `stored` is the store's own partial bar. */
async function formingBar(s: MarketSources, id: string, interval: Interval, time: number, stored: Bar | undefined, signal: AbortSignal): Promise<Bar | null> {
  const window = await bounded(() => s.minutes.window([id], time, s.clock() + 1), signal);
  const minutes = (window.get(id) ?? []).map(b => ({ ...b, volume: null }));
  const built = s.aggregate.execute(minutes, interval, id).findLast(b => b.time === time) ?? stored;
  const price = await quoteSince(s, id, time, signal);
  // Minute windows carry no volume.
  const volume = stored?.volume ?? null;
  if (price === null) return built ? { ...built, volume } : null;
  if (!built) return { time, open: price, high: price, low: price, close: price, volume };
  return { time, open: built.open, high: Math.max(built.high, price), low: Math.min(built.low, price), close: price, volume };
}

function barsReader(s: MarketSources): Readers['bars'] {
  return {
    async bars(symbol, interval, limit, signal) {
      // One extra, since the newest may be the forming bar.
      const page = await bounded(() => s.market.bars(symbol, interval, { latest: true }, limit + 1), signal);
      // Old bars from a failing feed must wait, not fire.
      if (page.bars.length === 0 || (page.status?.state === 'stale' && page.status.reason !== 'MARKET_CLOSED')) return null;
      // A delayed feed's newest bar is still filling until the data passes it.
      const dataNow = s.clock() - (page.status?.state === 'delayed' ? page.status.delayMs : 0);
      const current = formingSince(s, page.resolvedId, interval, dataNow);
      if (current === null) return { bars: page.bars.slice(-limit), forming: null };
      const stored = page.bars.find(b => b.time === current);
      const forming = await formingBar(s, page.resolvedId, interval, current, stored, signal);
      return { bars: page.bars.filter(b => b.time < current).slice(-limit), forming };
    },
  };
}

/** Candles are stored under the resolved instrument, so ask for those and answer under the caller's symbol. */
async function underSymbols<T>(s: MarketSources, symbols: string[], signal: AbortSignal, read: (ids: string[]) => Promise<Map<string, T>>): Promise<Map<string, T>> {
  const resolved = await Promise.allSettled(symbols.map(async symbol => [symbol, (await bounded(() => s.resolve.execute(symbol), signal)).instrument.id.toString()] as const));
  signal.throwIfAborted();
  // A symbol that does not resolve reads as no data, so only its own alerts wait.
  const ids = resolved.flatMap(r => r.status === 'fulfilled' ? [r.value] : []);
  const rows = await bounded(() => read(ids.map(([, id]) => id)), signal);
  return new Map(ids.flatMap(([symbol, id]) => { const row = rows.get(id); return row === undefined ? [] : [[symbol, row] as const]; }));
}

function minuteReader(s: MarketSources): Readers['minutes'] {
  return {
    window: (symbols, from, to, signal) => underSymbols(s, symbols, signal, ids => s.minutes.window(ids, from, to)),
    changePct: (symbols, minutes, now, signal) => underSymbols(s, symbols, signal, ids => s.minutes.changePct(ids, minutes, now, { fromNewest: true })),
    barTime: (symbol, interval, at) => barTime(s, symbol, interval, at),
    marketOpen: (symbol, at) => isMarketOpen(symbol.slice(0, symbol.indexOf(':')), at),
  };
}

function priceReader(s: MarketSources): Readers['prices'] {
  return {
    async last(symbol) {
      try {
        return (await withTimeout(() => s.quote.execute(symbol), PRICE_TIMEOUT_MS)).price;
      } catch (error) {
        if (error instanceof NotFoundError) return null;
        throw error;
      }
    },
  };
}

export function marketReaders(s: MarketSources): Readers {
  return {
    bars: barsReader(s),
    prices: priceReader(s),
    minutes: minuteReader(s),
    series: {
      onBars: (spec, bars, { symbol, interval }, signal) =>
        bounded(() => s.indicators.computeOnBars(spec, bars, { interval, timezone: exchangeTimezone(symbol) }), signal),
    },
    feeds: {
      news: signal => bounded(() => s.news.leads({ hours: 48, limit: 200 }), signal),
      events: signal => bounded(() => s.calendar.list({ days: 1, impact: 'Low' }), signal),
    },
  };
}
