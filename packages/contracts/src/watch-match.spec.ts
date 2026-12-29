import { describe, expect, it } from 'vitest';
import type { EconomicEvent } from './calendar.js';
import type { NewsItemFull } from './news.js';
import { dueEvents, newsMatches, type EventWatchBase, type NewsWatch } from './watch-match.js';

const t0 = Date.parse('2026-11-12T04:00:00Z');
const news = (patch: Partial<NewsItemFull> = {}): NewsItemFull => ({ id: 'n1', source: 'ET', title: 'RBI cuts repo rate by 25 bps', url: 'https://x.test/1', summary: null,
  publishedAt: new Date(t0 + 60_000).toISOString(), symbols: [], impact: 'high', moves: ['NSE:NIFTY', 'FX:USDINR'], direction: 'up', ...patch });
const watch = (patch: Partial<NewsWatch> = {}): NewsWatch => ({ kind: 'news', markets: ['all'], symbols: [], keywords: [], minImpact: 'medium', ...patch });
const task = { createdAt: t0, seen: [] as string[] };

describe('news watch matching', () => {
  it('filters by minimum impact', () => {
    expect(newsMatches(watch({ minImpact: 'high' }), news({ impact: 'medium' }))).toBe(false);
    expect(newsMatches(watch({ minImpact: 'medium' }), news({ impact: 'high' }))).toBe(true);
  });
  it('filters by market from the instruments a headline names or moves', () => {
    expect(newsMatches(watch({ markets: ['india'] }), news())).toBe(true);
    expect(newsMatches(watch({ markets: ['us'] }), news())).toBe(false);
    expect(newsMatches(watch({ markets: ['forex'] }), news())).toBe(true);
    expect(newsMatches(watch({ markets: ['commodities'] }), news({ moves: ['MCX:CRUDEOIL1!'] }))).toBe(true);
    expect(newsMatches(watch({ markets: ['us'] }), news({ moves: ['US stocks', 'MCX:GOLD1!'] }))).toBe(true);
    expect(newsMatches(watch({ markets: ['india'] }), news({ moves: [] }))).toBe(false);
  });
  it('filters by symbol and by keyword (case-insensitive, title or summary)', () => {
    expect(newsMatches(watch({ symbols: ['NSE:NIFTY'] }), news())).toBe(true);
    expect(newsMatches(watch({ symbols: ['NSE:TCS'] }), news())).toBe(false);
    expect(newsMatches(watch({ keywords: ['REPO'] }), news())).toBe(true);
    expect(newsMatches(watch({ keywords: ['opec'] }), news({ summary: 'OPEC+ extends cuts' }))).toBe(true);
    expect(newsMatches(watch({ keywords: ['opec'] }), news())).toBe(false);
  });
});

const event = (patch: Partial<EconomicEvent> = {}): EconomicEvent => ({ id: 'e1', title: 'RBI Policy Rate Decision', country: 'INR', at: new Date(t0 + 600_000).toISOString(),
  impact: 'High', forecast: '5.25%', previous: '5.50%', moves: ['NSE:NIFTY', 'NSE:BANKNIFTY'], ...patch });
const watchEvent = (patch: Partial<EventWatchBase> = {}): EventWatchBase => ({ kind: 'event', countries: [], minImpact: 'High', afterMinutes: 5, ...patch });
const release = t0 + 600_000;

describe('dueEvents', () => {
  it('is due only once release plus the delay has passed', () => {
    expect(dueEvents(task, watchEvent(), [event()], release + 4 * 60_000)).toEqual([]);
    expect(dueEvents(task, watchEvent(), [event()], release + 5 * 60_000).map(e => e.id)).toEqual(['e1']);
    expect(dueEvents(task, watchEvent({ afterMinutes: 0 }), [event()], release).map(e => e.id)).toEqual(['e1']);
  });
  it('filters by country, title and impact, and ignores reported, older and long-past events', () => {
    const now = release + 10 * 60_000;
    expect(dueEvents(task, watchEvent({ countries: ['USD'] }), [event()], now)).toEqual([]);
    expect(dueEvents(task, watchEvent({ countries: ['USD', 'INR'] }), [event()], now)).toHaveLength(1);
    expect(dueEvents(task, watchEvent({ title: 'cpi' }), [event()], now)).toEqual([]);
    expect(dueEvents(task, watchEvent({ title: 'policy rate' }), [event()], now)).toHaveLength(1);
    expect(dueEvents(task, watchEvent({ minImpact: 'High' }), [event({ impact: 'Medium' })], now)).toEqual([]);
    expect(dueEvents({ ...task, seen: ['e1'] }, watchEvent(), [event()], now)).toEqual([]);
    expect(dueEvents({ ...task, createdAt: release + 6 * 60_000 }, watchEvent(), [event()], now)).toEqual([]);
    expect(dueEvents(task, watchEvent(), [event()], release + 7 * 3_600_000)).toEqual([]);
  });
});

describe('surprise watches', () => {
  const withActual = (patch: Partial<EconomicEvent> = {}) => event({ actual: '5.00%', surprise: -0.25, surpriseZ: 1.5, ...patch });
  const now = release + 10 * 60_000;

  it('does not fire without an actual, and does not consume the event while waiting', () => {
    expect(dueEvents(task, watchEvent({ minSurprise: 0.2 }), [event()], now)).toEqual([]);
    expect(dueEvents(task, watchEvent({ minSurprise: 0.2 }), [withActual()], now + 60_000).map(e => e.id)).toEqual(['e1']);
  });
  it('fires when |surprise| reaches minSurprise or |surpriseZ| reaches minSurpriseZ, either is enough', () => {
    expect(dueEvents(task, watchEvent({ minSurprise: 0.25 }), [withActual()], now)).toHaveLength(1);
    expect(dueEvents(task, watchEvent({ minSurprise: 0.26 }), [withActual()], now)).toHaveLength(0);
    expect(dueEvents(task, watchEvent({ minSurpriseZ: 1.5 }), [withActual()], now)).toHaveLength(1);
    expect(dueEvents(task, watchEvent({ minSurpriseZ: 1.6 }), [withActual()], now)).toHaveLength(0);
    expect(dueEvents(task, watchEvent({ minSurprise: 0.5, minSurpriseZ: 1 }), [withActual()], now)).toHaveLength(1);
    expect(dueEvents(task, watchEvent({ minSurprise: 0.2 }), [withActual({ surprise: null })], now)).toHaveLength(0);
  });
  it('gives up on an event whose actual never arrives 90 minutes after the release', () => {
    expect(dueEvents(task, watchEvent({ minSurprise: 0.2 }), [withActual()], release + 89 * 60_000)).toHaveLength(1);
    expect(dueEvents(task, watchEvent({ minSurprise: 0.2 }), [withActual()], release + 90 * 60_000)).toHaveLength(0);
  });
});

describe('news watch sentiment and source filters (FR-HM-2)', () => {
  const story = (sourceCount: number, score: number) => news({ sourceCount, sentiment: { label: score > 0 ? 'bullish' : 'bearish', score, by: 'llm' } });
  it('minSources fires only when that many outlets report the story', () => {
    expect(newsMatches(watch({ minSources: 3 }), story(2, 0.5))).toBe(false);
    expect(newsMatches(watch({ minSources: 3 }), story(3, 0.5))).toBe(true);
    expect(newsMatches(watch({ minSources: 2 }), news())).toBe(false);
  });
  it('minSentiment fires on a strong score in either direction and not on an unscored story', () => {
    expect(newsMatches(watch({ minSentiment: 0.6 }), story(1, -0.7))).toBe(true);
    expect(newsMatches(watch({ minSentiment: 0.6 }), story(1, 0.5))).toBe(false);
    expect(newsMatches(watch({ minSentiment: 0.6 }), news())).toBe(false);
  });
});
