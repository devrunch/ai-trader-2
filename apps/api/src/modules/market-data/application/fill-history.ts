import { calendarFor } from '../domain/calendar';
import type { Bar } from '../domain/bar';
import { continuousSegments } from '../domain/continuous-segments';
import { dateAt } from '../domain/calendars/time';
import { mergeRepair } from '../domain/repair';
import type { CandleStore } from './ports/candle-store';
import type { HistoryInstruments } from './ports/history-instruments';
import type { MarketDataProvider, ProviderResult } from './ports/market-data-provider';

type Counts = { written: number; repaired: number };
export class FillHistory {
  private readonly flights = new Map<string, Promise<ProviderResult<Counts>>>();
  constructor(private readonly store: CandleStore, private readonly instruments: HistoryInstruments,
    private readonly providers: ReadonlyMap<string, MarketDataProvider>) {}

  execute(instrumentId: string, res: '1m' | '1d', from: number, to: number, signal: AbortSignal): Promise<ProviderResult<Counts>> {
    signal.throwIfAborted();
    const key = JSON.stringify([instrumentId, res, from, to]);
    const existing = this.flights.get(key);
    if (existing) return existing;
    const flight = this.fill(instrumentId, res, from, to, signal).finally(() => { this.flights.delete(key); });
    this.flights.set(key, flight);
    return flight;
  }

  private async fill(id: string, res: '1m' | '1d', from: number, to: number, signal: AbortSignal): Promise<ProviderResult<Counts>> {
    const exchange = id.split(':')[0] ?? '';
    const name = ['NSE', 'BSE', 'MCX', 'NFO'].includes(exchange) ? 'kite'
      : ['FX', 'OANDA'].includes(exchange) ? 'deriv'
      : ['NASDAQ', 'NYSE', 'NYSEARCA', 'AMEX', 'CBOE', 'IEX'].includes(exchange) ? 'us-delayed' : undefined;
    const provider = name ? this.providers.get(name) : undefined;
    if (!name || !provider) return { ok: false, reason: 'UNSUPPORTED' };
    const fetched = /[1-9]!$/.test(id) ? await this.continuous(id, name, provider, res, from, to, signal) : await this.fetch(id, name, provider, res, from, to, signal);
    if (!fetched.ok) return fetched;
    const timezone = calendarFor(exchange).timezone;
    const live = res === '1m' ? await this.store.range1m(id, from, to, signal)
      : await this.store.range1d(id, dateAt(from, timezone), dateAt(to + 86400000, timezone), signal);
    const merged = mergeRepair(live, fetched.data);
    // Upsert only vendor timestamps; preserve live-only bars and their provenance.
    const times = new Set(fetched.data.map(bar => bar.time));
    const bars = merged.bars.filter(bar => times.has(bar.time));
    const data = res === '1m' ? await this.store.upsert1m(id, bars, name, signal)
      : await this.store.upsert1d(id, bars, name, signal);
    return { ok: true, data };
  }

  private async fetch(id: string, name: 'kite' | 'deriv' | 'us-delayed', provider: MarketDataProvider, res: '1m' | '1d', from: number, to: number,
    signal: AbortSignal): Promise<ProviderResult<Bar[]>> {
    const mapping = await this.instruments.getMapping(id, name, signal);
    return mapping ? provider.history(mapping, res, from, to, signal) : { ok: false, reason: 'UNSUPPORTED' };
  }

  /** A continuous future is stitched from the contract that was front month in each stretch; the next contract stands in for one the broker no longer serves. */
  private async continuous(id: string, name: 'kite' | 'deriv' | 'us-delayed', provider: MarketDataProvider, res: '1m' | '1d', from: number, to: number,
    signal: AbortSignal): Promise<ProviderResult<Bar[]>> {
    const rank = Number(/([1-9])!$/.exec(id)?.[1] ?? '1');
    const segments = continuousSegments(await this.instruments.continuousChain(id, signal), rank, from, to);
    if (segments.length === 0) return { ok: false, reason: 'UNSUPPORTED' };
    const bars: Bar[] = [];
    let failure: ProviderResult<Bar[]> | null = null;
    for (const segment of segments) {
      let result = await this.fetch(segment.id, name, provider, res, segment.from, segment.to, signal);
      if ((!result.ok || result.data.length === 0) && segment.next) result = await this.fetch(segment.next, name, provider, res, segment.from, segment.to, signal);
      if (result.ok) bars.push(...result.data.filter(bar => bar.time >= segment.from && bar.time <= segment.to));
      else failure = result;
    }
    return bars.length === 0 && failure ? failure : { ok: true, data: bars };
  }
}
