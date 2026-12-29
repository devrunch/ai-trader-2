import type { z } from 'zod';
import type { EventWatchSchema, NewsWatchSchema } from './agent.js';
import type { EconomicEvent } from './calendar.js';
import { marketsFor, type NewsItem, type NewsItemFull } from './news.js';

export type NewsWatch = z.infer<typeof NewsWatchSchema>;
export type EventWatchBase = Omit<z.infer<typeof EventWatchSchema>, 'briefMinutes'>;

const NEWS_RANK: Readonly<Record<NewsItem['impact'], number>> = { high: 3, medium: 2, low: 1 };
const EVENT_RANK: Readonly<Record<EconomicEvent['impact'], number>> = { High: 3, Medium: 2, Low: 1, Holiday: 0 };
const EVENT_MAX_AGE_MS = 6 * 3_600_000;

/** The markets a headline touches: the ones stored with it, else read from the instruments it names and the asset classes it moves. */
const marketsOf = (item: Pick<NewsItem, 'symbols' | 'moves'> & { markets?: string[] | undefined }): Set<string> => new Set([...(item.markets ?? []), ...marketsFor(item.symbols, item.moves)]);

export function newsMatches(trigger: NewsWatch, item: NewsItemFull): boolean {
  if (NEWS_RANK[item.impact] < NEWS_RANK[trigger.minImpact]) return false;
  if (trigger.minSources !== undefined && (item.sourceCount ?? 1) < trigger.minSources) return false;
  if (trigger.minSentiment !== undefined && Math.abs(item.sentiment?.score ?? 0) < trigger.minSentiment) return false;
  if (!trigger.markets.includes('all')) {
    const markets = marketsOf(item);
    if (!trigger.markets.some(m => markets.has(m))) return false;
  }
  if (trigger.symbols.length > 0 && !trigger.symbols.some(s => item.symbols.includes(s) || item.moves.includes(s))) return false;
  if (trigger.keywords.length > 0) {
    const text = `${item.title} ${item.summary ?? ''}`.toLowerCase();
    if (!trigger.keywords.some(k => text.includes(k.toLowerCase()))) return false;
  }
  return true;
}

const releaseTime = (trigger: EventWatchBase, event: Pick<EconomicEvent, 'at'>): number => Date.parse(event.at) + trigger.afterMinutes * 60_000;

export const matchesEvent = (trigger: EventWatchBase, e: EconomicEvent): boolean => {
  const wanted = trigger.title?.toLowerCase();
  return EVENT_RANK[e.impact] >= EVENT_RANK[trigger.minImpact] && (trigger.countries.length === 0 || trigger.countries.includes(e.country))
    && (!wanted || e.title.toLowerCase().includes(wanted));
};

/** A surprise watch waits this long after the release for the actual to be captured, then gives up on the event. */
const ACTUAL_WAIT_MS = 90 * 60_000;
const hasSurpriseRule = (trigger: EventWatchBase): boolean => trigger.minSurprise !== undefined || trigger.minSurpriseZ !== undefined;

/** With a surprise threshold only a captured actual far enough from the forecast counts (either threshold is enough). */
const surprising = (trigger: EventWatchBase, e: EconomicEvent): boolean => !hasSurpriseRule(trigger) || (!!e.actual
  && ((trigger.minSurprise !== undefined && e.surprise != null && Math.abs(e.surprise) >= trigger.minSurprise)
    || (trigger.minSurpriseZ !== undefined && e.surpriseZ != null && Math.abs(e.surpriseZ) >= trigger.minSurpriseZ)));

/**
 * Events whose release plus delay has passed (within 6 hours), made after the watch, not reported before. With a surprise threshold an event without an actual
 * is not consumed: it is checked again each pass until release + 90 minutes.
 */
export function dueEvents(watch: { createdAt: number; seen: readonly string[] }, trigger: EventWatchBase, events: EconomicEvent[], now: number): EconomicEvent[] {
  return events.filter(e => {
    const fireAt = releaseTime(trigger, e);
    const inWindow = hasSurpriseRule(trigger) ? now - Date.parse(e.at) < ACTUAL_WAIT_MS : now - fireAt < EVENT_MAX_AGE_MS;
    return fireAt <= now && inWindow && fireAt > watch.createdAt && !watch.seen.includes(e.id) && matchesEvent(trigger, e) && surprising(trigger, e);
  }).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}
