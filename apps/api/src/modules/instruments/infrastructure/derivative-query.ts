import type { Instrument } from '../domain/index.js';

/** What a search asks for beyond the name: "nifty jan 25000 ce" is NIFTY's January 25000 calls. */
export interface DerivativeQuery {
  text: string;
  kind: 'futures' | 'option' | 'any';
  optionType?: 'CE' | 'PE';
  strike?: number;
  month?: number;
  year?: number;
}

const FUTURES = ['fut', 'futs', 'future', 'futures'];
const CALLS = ['ce', 'call', 'calls'];
const PUTS = ['pe', 'put', 'puts'];
const OPTIONS = ['opt', 'opts', 'option', 'options'];
const WORDS = [...FUTURES, ...CALLS, ...PUTS, ...OPTIONS];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const LONG_MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const month = (word: string): number | undefined => {
  const n = word === 'sept' ? 8 : Math.max(MONTHS.indexOf(word), LONG_MONTHS.indexOf(word));
  return n < 0 ? undefined : n + 1;
};

/** "nifty50" is "nifty 50", "25000ce" is "25000 ce", "niftyfut" is "nifty fut". Only futures words split off letters: "input" stays a word. */
export function splitGlued(raw: string): string {
  return raw.trim().split(/\s+/).flatMap(word => {
    const parts = word.split(/(?<=[a-z])(?=\d)|(?<=\d)(?=[a-z])/i);
    const last = parts.at(-1);
    const suffix = last === undefined ? undefined : FUTURES.find(w => last.toLowerCase().endsWith(w) && last.length > w.length);
    return suffix && last ? [...parts.slice(0, -1), last.slice(0, -suffix.length), suffix] : parts;
  }).join(' ');
}

/** Glued words that clearly ask for a contract ("niftyfut", "25000ce"), read before the plain search so a near name can't win. Never "input". */
export function asksGlued(raw: string): boolean {
  return raw.trim().split(/\s+/).some(word => /\d[a-z]/i.test(word)
    || FUTURES.some(w => word.toLowerCase().endsWith(w) && word.length > w.length));
}

/**
 * The query's derivative words, or null when it has none. `loose` (a retry after nothing matched) also reads a half-typed
 * last word ("nifty fu") and a bare number as a strike ("nifty 25000").
 */
export function parseDerivativeQuery(raw: string, loose = false): DerivativeQuery | null {
  const words = raw.trim().split(/\s+/).filter(Boolean);
  let kind: DerivativeQuery['kind'] | undefined;
  let optionType: DerivativeQuery['optionType'];
  let monthNo: number | undefined;
  let year: number | undefined;
  const text: string[] = [];
  const numbers: { at: number; value: number }[] = [];
  words.forEach((original, n) => {
    const word = original.toLowerCase();
    const partial = loose && n === words.length - 1 && word.length >= 2 && !WORDS.includes(word) ? WORDS.find(w => w.startsWith(word)) : undefined;
    const known = WORDS.includes(word) ? word : partial;
    if (known && FUTURES.includes(known)) { kind = 'futures'; return; }
    if (known && CALLS.includes(known)) { kind = 'option'; optionType = 'CE'; return; }
    if (known && PUTS.includes(known)) { kind = 'option'; optionType = 'PE'; return; }
    if (known && OPTIONS.includes(known)) { kind = 'option'; return; }
    const m = month(word);
    if (m !== undefined && n > 0) { monthNo = m; return; }
    if (/^20\d\d$/.test(word) && monthNo !== undefined) { year = Number(word); return; }
    if (/^\d+(\.\d+)?$/.test(word)) numbers.push({ at: text.length, value: Number(word) });
    text.push(original);
  });
  // The last number is the strike when the query asks for options, or (on a retry) when nothing else matched.
  const strike = numbers.at(-1);
  const takeStrike = strike !== undefined && kind !== 'futures' && (kind === 'option' || loose) && strike.at > 0;
  if (takeStrike) text.splice(strike.at, 1);
  if (takeStrike && kind === undefined) kind = 'option';
  if (kind === undefined && monthNo === undefined) return null;
  return { text: text.join(' '), kind: kind ?? 'any', ...(optionType ? { optionType } : {}), ...(takeStrike ? { strike: strike.value } : {}),
    ...(monthNo === undefined ? {} : { month: monthNo }), ...(year === undefined ? {} : { year }) };
}

/** A dated futures contract (MCX ones are typed commodity) or a continuous one (`NIFTY1!`). */
export function isFuture(i: Instrument): boolean {
  return i.ticker.endsWith('!') || ((i.type === 'futures' || i.type === 'commodity') && i.expiry !== undefined);
}

export function isContinuous(i: Instrument): boolean { return i.ticker.endsWith('!'); }

export function matchesDerivative(i: Instrument, q: DerivativeQuery): boolean {
  const option = i.type === 'option';
  if (q.kind === 'futures' ? !isFuture(i) : q.kind === 'option' ? !option : !option && !isFuture(i)) return false;
  if (q.optionType && i.optionType !== q.optionType) return false;
  if (q.strike !== undefined && i.strike !== q.strike) return false;
  if (q.month === undefined) return true;
  const expiry = i.expiry;
  if (!expiry) return false;
  return Number(expiry.slice(5, 7)) === q.month && (q.year === undefined || Number(expiry.slice(0, 4)) === q.year);
}

/** Continuous first (front, next), then live contracts by expiry, strike, calls before puts, then expired ones newest first. */
export function compareDerivatives(a: Instrument, b: Instrument): number {
  const group = (i: Instrument) => (isContinuous(i) ? 0 : i.status === 'expired' ? 2 : 1);
  const expiry = (i: Instrument) => i.expiry ?? '';
  const g = group(a) - group(b);
  if (g !== 0) return g;
  if (group(a) === 0) return a.ticker.localeCompare(b.ticker);
  const byExpiry = group(a) === 1 ? expiry(a).localeCompare(expiry(b)) : expiry(b).localeCompare(expiry(a));
  return byExpiry || (a.strike ?? 0) - (b.strike ?? 0) || (a.optionType ?? '').localeCompare(b.optionType ?? '');
}
