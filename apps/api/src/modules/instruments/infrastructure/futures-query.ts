import type { Instrument } from '../domain/index.js';

const FUTURES_WORDS = new Set(['fut', 'futs', 'future', 'futures']);

/** The query without its futures words ("nifty 50 fut" is "nifty 50"), or null when it has none. */
export function futuresQuery(raw: string): string | null {
  const words = raw.trim().split(/\s+/);
  const rest = words.filter(word => !FUTURES_WORDS.has(word.toLowerCase()));
  return rest.length === words.length ? null : rest.join(' ');
}

/** A dated futures contract (MCX ones are typed commodity) or a continuous one (`NIFTY1!`). */
export function isFuture(i: Instrument): boolean {
  return i.ticker.endsWith('!') || ((i.type === 'futures' || i.type === 'commodity') && i.expiry !== undefined);
}

/** Continuous first (front, next), then live months by expiry, then expired ones newest first. */
export function compareFutures(a: Instrument, b: Instrument): number {
  const group = (i: Instrument) => (i.ticker.endsWith('!') ? 0 : i.status === 'expired' ? 2 : 1);
  const expiry = (i: Instrument) => i.expiry ?? '';
  return group(a) - group(b) || (group(a) === 0 ? a.ticker.localeCompare(b.ticker)
    : group(a) === 1 ? expiry(a).localeCompare(expiry(b)) : expiry(b).localeCompare(expiry(a)));
}
