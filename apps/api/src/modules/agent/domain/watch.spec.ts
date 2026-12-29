import { newsMatches, type EconomicEvent, type NewsItemFull, type ScanResult } from '@aitrader/contracts';
import { describe, expect, it } from 'vitest';
import { tickWatch, afterRun, type AgentTask } from './agent-task';
import { describeWatch, screenOutcome, dueBriefs, eventReason, freshNews, parseWatchReply, type EventWatch, type NewsWatch } from './watch';

const t0 = Date.parse('2026-11-12T04:00:00Z');
const news = (patch: Partial<NewsItemFull> = {}): NewsItemFull => ({ id: 'n1', source: 'ET', title: 'RBI cuts repo rate by 25 bps', url: 'https://x.test/1', summary: null,
  publishedAt: new Date(t0 + 60_000).toISOString(), symbols: [], impact: 'high', moves: ['NSE:NIFTY', 'FX:USDINR'], direction: 'up', ...patch });
const watch = (patch: Partial<NewsWatch> = {}): NewsWatch => ({ kind: 'news', markets: ['all'], symbols: [], keywords: [], minImpact: 'medium', ...patch });
const task = { createdAt: t0, seen: [] as string[] };

describe('freshNews', () => {
  it('carries every new matching headline once, oldest first, with impact and moves', () => {
    const fresh = freshNews(task, watch(), [news({ id: 'b', publishedAt: new Date(t0 + 120_000).toISOString(), title: 'Second' }), news({ id: 'a', title: 'First' })]);
    expect(fresh?.ids).toEqual(['a', 'b']);
    expect(fresh?.reason).toBe('2 new headlines:\n- [high] First (ET); likely moves NSE:NIFTY, FX:USDINR, up\n- [high] Second (ET); likely moves NSE:NIFTY, FX:USDINR, up');
  });
  it('skips headlines already reported and ones published before the watch was made', () => {
    expect(freshNews({ ...task, seen: ['n1'] }, watch(), [news()])).toBeNull();
    expect(freshNews(task, watch(), [news({ publishedAt: new Date(t0 - 1).toISOString() })])).toBeNull();
  });
});

const event = (patch: Partial<EconomicEvent> = {}): EconomicEvent => ({ id: 'e1', title: 'RBI Policy Rate Decision', country: 'INR', at: new Date(t0 + 600_000).toISOString(),
  impact: 'High', forecast: '5.25%', previous: '5.50%', moves: ['NSE:NIFTY', 'NSE:BANKNIFTY'], ...patch });
const watchEvent = (patch: Partial<EventWatch> = {}): EventWatch => ({ kind: 'event', countries: [], minImpact: 'High', afterMinutes: 5, ...patch });
const release = t0 + 600_000;

describe('dueEvents', () => {
  it('words the wake-up with the figures and the moves', () => {
    expect(eventReason(event(), ['NSE:NIFTY +0.60% on the day'])).toBe(`RBI Policy Rate Decision (INR, High) was due ${event().at}; forecast 5.25%, previous 5.50%. Moves since: NSE:NIFTY +0.60% on the day.`);
  });
});

describe('tickWatch', () => {
  const base: AgentTask = { id: 't', userId: 'u', threadId: 'th', mode: 'agent', title: 'w', instruction: 'i', trigger: watch(), state: 'active', runs: 0, maxRuns: 3, armed: true,
    lastRunAt: null, nextRunAt: null, lastError: null, lastOutcome: null, autoTrade: null, desk: null, runState: 'idle' as const, runStateAt: null, pendingFire: null, seen: [], expiresAt: t0 + 86_400_000, createdAt: t0 };
  const typed = (patch: Partial<AgentTask> = {}) => ({ ...base, ...patch, trigger: watch() });
  it('fires with the new ids remembered, and does nothing without news', () => {
    const fired = tickWatch(typed(), t0, { ids: ['a'], reason: 'r' });
    expect(fired).toMatchObject({ fire: true, reason: 'r', task: { seen: ['a'] } });
    expect(tickWatch(typed(), t0, null).fire).toBe(false);
  });
  it('keeps only the newest 200 ids and expires past its deadline', () => {
    const many = Array.from({ length: 199 }, (_, i) => `x${String(i)}`);
    const fired = tickWatch(typed({ seen: many }), t0, { ids: ['a', 'b'], reason: 'r' });
    expect(fired.task.seen).toHaveLength(200);
    expect(fired.task.seen.at(-1)).toBe('b');
    expect(tickWatch(typed(), t0 + 2 * 86_400_000, { ids: ['a'], reason: 'r' })).toMatchObject({ fire: false, task: { state: 'expired' } });
  });
  it('a run the daily cap refused does not use up a run, and a normal run does', () => {
    expect(afterRun(typed(), t0, null, 'capped')).toMatchObject({ runs: 0, lastOutcome: 'capped' });
    expect(afterRun(typed(), t0, null, 'silent')).toMatchObject({ runs: 1, lastOutcome: 'silent', state: 'active' });
  });
});

describe('parseWatchReply', () => {
  it('reads REPORT and SILENT from the first line only', () => {
    expect(parseWatchReply('REPORT: Big move\nmore')).toEqual({ report: true, text: 'Big move\nmore' });
    expect(parseWatchReply('report: lower case ok')).toEqual({ report: true, text: 'lower case ok' });
    expect(parseWatchReply('SILENT: nothing')).toEqual({ report: false, text: 'SILENT: nothing' });
    expect(parseWatchReply('Sure.\nREPORT: late')).toEqual({ report: false, text: 'Sure.' });
  });
});

describe('describeWatch', () => {
  it('names a watch in plain words', () => {
    expect(describeWatch(watch({ markets: ['india'], keywords: ['rbi'], minImpact: 'high' }))).toBe('News: india "rbi" (high+)');
    expect(describeWatch(watchEvent({ countries: ['INR'], title: 'policy' }))).toBe('Event: policy (INR, high+, 5 min after)');
  });
});

describe('screenOutcome', () => {
  const row = (symbol: string) => ({ symbol, name: null, last: 100, changePct: 2.5, barTime: 1, values: { rsi: 28.123 }, spark: [] });
  const result = (asOfBar: number, symbols: string[]): ScanResult => ({ universe: 'nifty50', interval: '1D', preset: 'rsi-oversold', asOfBar, scanned: 50, matched: symbols.length, rows: symbols.map(row), stale: [], durationMs: 1, cached: false });
  const noon = Date.parse('2026-11-12T06:30:00Z');

  it('reports new matches with their values and remembers the bar and each symbol for the IST day', () => {
    const out = screenOutcome({ seen: [] }, result(1000, ['NSE:A', 'NSE:B']), noon);
    expect(out.fresh?.ids).toEqual(['bar:1000', 'NSE:A:2026-11-12', 'NSE:B:2026-11-12']);
    expect(out.fresh?.deskSymbol).toBe('NSE:A');
    expect(out.fresh?.reason).toContain('- NSE:A last 100 (+2.50%); rsi 28.12');
  });
  it('does not scan-report the same bar twice, and reports a symbol once a day on later bars', () => {
    expect(screenOutcome({ seen: ['bar:1000'] }, result(1000, ['NSE:A']), noon).fresh).toBeNull();
    const later = screenOutcome({ seen: ['bar:1000', 'NSE:A:2026-11-12'] }, result(2000, ['NSE:A', 'NSE:B']), noon);
    expect(later.fresh?.ids).toEqual(['bar:2000', 'NSE:B:2026-11-12']);
    const nextDay = screenOutcome({ seen: ['bar:1000', 'NSE:A:2026-11-12'] }, result(3000, ['NSE:A']), noon + 86_400_000);
    expect(nextDay.fresh?.ids).toEqual(['bar:3000', 'NSE:A:2026-11-13']);
  });
  it('marks a bar with nothing new as seen without firing, and ignores a scan with no bars', () => {
    const quiet = screenOutcome({ seen: ['NSE:A:2026-11-12'] }, result(2000, ['NSE:A']), noon);
    expect(quiet).toEqual({ fresh: null, seen: ['NSE:A:2026-11-12', 'bar:2000'] });
    expect(screenOutcome({ seen: [] }, { ...result(1, []), asOfBar: null }, noon)).toEqual({ fresh: null, seen: [] });
  });
});

describe('surprise watches', () => {
  const withActual = (patch: Partial<EconomicEvent> = {}) => event({ actual: '5.00%', surprise: -0.25, surpriseZ: 1.5, ...patch });

  it('words the actual, surprise, spec and reactions', () => {
    const spec = { measures: 'Policy repo rate.', usualEffect: 'A cut lifts banks.', why: '', notes: '', source: 'rbi', beat: 'lower-better' as const };
    expect(eventReason(withActual({ spec }), ['NSE:NIFTY +0.12% (5m) +0.20% (15m)'], true)).toBe(
      `RBI Policy Rate Decision (INR, High) was due ${event().at}; actual 5.00%, surprise -0.25 (z +1.5), forecast 5.25%, previous 5.50%. What it is: Policy repo rate. Usual effect: A cut lifts banks. Better when: lower.`
      + ' Moves since: NSE:NIFTY +0.12% (5m) +0.20% (15m). Say which branch happened (the actual vs forecast) and whether the move matched the brief.');
  });
});

describe('dueBriefs', () => {
  const brief = watchEvent({ briefMinutes: 30 });
  const briefAt = release - 30 * 60_000;
  const task = { createdAt: briefAt - 60_000, seen: [] as string[] };
  it('fires from release minus briefMinutes until the release, and never without briefMinutes', () => {
    expect(dueBriefs(task, brief, [event()], briefAt - 1)).toEqual([]);
    expect(dueBriefs(task, brief, [event()], briefAt).map(e => e.id)).toEqual(['e1']);
    expect(dueBriefs(task, brief, [event()], release - 1)).toHaveLength(1);
    expect(dueBriefs(task, brief, [event()], release)).toEqual([]);
    expect(dueBriefs(task, watchEvent(), [event()], briefAt)).toEqual([]);
  });
  it('fires once per event and is skipped when the task was made after the brief time', () => {
    expect(dueBriefs({ ...task, seen: ['brief:e1'] }, brief, [event()], briefAt)).toEqual([]);
    expect(dueBriefs({ ...task, createdAt: briefAt + 1 }, brief, [event()], briefAt + 60_000)).toEqual([]);
  });
  it('applies the country, title and impact filters', () => {
    expect(dueBriefs(task, watchEvent({ briefMinutes: 30, countries: ['USD'] }), [event()], briefAt)).toEqual([]);
    expect(dueBriefs(task, watchEvent({ briefMinutes: 30, title: 'cpi' }), [event()], briefAt)).toEqual([]);
  });
});

describe('describeWatch for move and event options', () => {
  it('names a move watch and the surprise and brief options', () => {
    expect(describeWatch({ kind: 'move', symbols: [], universe: 'nifty50', minutes: 15, minPct: 3, direction: 'up' })).toBe('Move: nifty50 up 3% in 15 min');
    expect(describeWatch({ kind: 'move', symbols: ['NSE:TCS'], minutes: 60, minPct: 1, direction: 'either' })).toBe('Move: NSE:TCS 1% in 60 min');
    expect(describeWatch(watchEvent({ title: 'CPI', countries: ['USD'], minSurprise: 0.2, briefMinutes: 30 }))).toBe('Event: CPI (USD, high+, 5 min after, surprise >= 0.2, brief 30 min before)');
  });
});

describe('news watch sentiment and source filters (FR-HM-2)', () => {
  const story = (sourceCount: number, score: number) => news({ sourceCount, sentiment: { label: score > 0 ? 'bullish' : 'bearish', score, by: 'llm' } });
  it('combines with market and describes the extra conditions', () => {
    expect(newsMatches(watch({ markets: ['india'], minSources: 3 }), { ...story(3, 0.1), markets: ['india'] })).toBe(true);
    expect(newsMatches(watch({ markets: ['crypto'] }), news({ markets: ['crypto'] }))).toBe(true);
    expect(describeWatch(watch({ markets: ['india'], keywords: ['inr'], minSources: 3 }))).toBe('News: india "inr" (medium+, 3+ sources)');
  });
  it('lists the source count and sentiment in the wake-up', () => {
    expect(freshNews(task, watch(), [story(3, 0.5)])?.reason).toContain('(ET, 3 sources) [bullish 0.5]');
  });
});
