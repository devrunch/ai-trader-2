import type { Bar, EconomicEvent, IndicatorInputValues, Interval, NewsItemFull } from '@aitrader/contracts';
import type { PriceReader } from './ports';

export interface Series { times: number[]; plots: { id: string; values: (number | null)[] }[] }
export interface MinuteBar { time: number; open: number; high: number; low: number; close: number }

interface BarsReader {
  /** Closed bars, oldest first, and the bar still forming; null when there is no data. */
  bars(symbol: string, interval: Interval, limit: number, signal: AbortSignal): Promise<{ bars: Bar[]; forming: Bar | null } | null>;
}

interface SeriesReader {
  onBars(spec: { id: string; inputs: IndicatorInputValues }, bars: Bar[], market: { symbol: string; interval: Interval }, signal: AbortSignal): Promise<Series>;
}

interface MinuteReader {
  /** Stored 1-minute bars with open time in [from, to), by symbol. */
  window(symbols: string[], from: number, to: number, signal: AbortSignal): Promise<Map<string, MinuteBar[]>>;
  changePct(symbols: string[], minutes: number, now: number, signal: AbortSignal): Promise<Map<string, number | null>>;
  /** Open time of the interval bar that holds `at`; null outside trading. */
  barTime(symbol: string, interval: Interval, at: number): number | null;
  marketOpen(symbol: string, at: number): boolean;
}

interface FeedReader {
  news(signal: AbortSignal): Promise<NewsItemFull[]>;
  events(signal: AbortSignal): Promise<EconomicEvent[]>;
}

export interface Readers { prices: PriceReader; bars: BarsReader; series: SeriesReader; minutes: MinuteReader; feeds: FeedReader }
