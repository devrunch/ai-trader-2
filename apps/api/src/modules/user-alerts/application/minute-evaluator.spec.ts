import type { AlertCondition, Bar, EconomicEvent, NewsItemFull } from '@aitrader/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { Alert } from '../domain/alert';
import { MinuteEvaluator } from './minute-evaluator';
import type { AlertStore, FireSink, TickPaths } from './ports';
import type { MinuteBar, Readers, Series } from './readers';

const NOW = Date.parse('2026-11-16T05:00:00.400Z');
const MIN = 60_000;
const minute = (back: number): number => Math.floor(NOW / MIN) * MIN - back * MIN;

const alert = (id: string, condition: AlertCondition, over: Partial<Alert> = {}): Alert => ({
  id, userId: 'u1', condition, frequency: 'once', expiry: '30d', note: null, channels: { sound: true, email: false }, state: 'active',
  eval: {}, waiting: false, lastError: null, fireCount: 0, lastFiredAt: null, lastCheckedAt: NOW - MIN, expiresAt: NOW + 86_400_000,
  createdAt: NOW - 3_600_000, updatedAt: NOW - 3_600_000, ...over,
});

const rsi = (symbol: string, value: number, inputs: Record<string, number> = {}): AlertCondition =>
  ({ kind: 'indicator-value', symbol, interval: '15', indicator: { id: 'rsi', inputs }, direction: 'up', value });
const level: AlertCondition = { kind: 'price-cross', symbol: 'NSE:A', direction: 'up', level: 100 };

const bar = (time: number, close: number): Bar => ({ time, open: close, high: close, low: close, close, volume: 1 });
const bars = (n: number): Bar[] => Array.from({ length: n }, (_, i) => bar((i + 1) * 1000, 100));
const series = (values: (number | null)[], id = 'rsi'): Series => ({ times: values.map((_, i) => (i + 1) * 1000), plots: [{ id, values }] });
const minuteBar = (time: number, open: number, close: number, high = Math.max(open, close), low = Math.min(open, close)): MinuteBar => ({ time, open, high, low, close });

function setup(alerts: Alert[], opts: { current?: Partial<Alert> | null; path?: 'tick' | 'minute'; lastUpdateAt?: number | null; judgedThrough?: number; saved?: boolean } = {}) {
  const saved: Alert[] = [];
  const rows = [...alerts];
  const store: Pick<AlertStore, 'active' | 'get' | 'saveEvaluation'> = {
    get: (_user, id) => {
      const row = rows.find(r => r.id === id);
      return Promise.resolve(opts.current === null || !row ? null : { ...row, ...opts.current });
    },
    active: () => Promise.resolve([...rows]),
    saveEvaluation: vi.fn((a: Alert) => {
      saved.push(a);
      if (opts.saved === false) return Promise.resolve(false);
      rows.splice(rows.findIndex(r => r.id === a.id), 1, a);
      return Promise.resolve(true);
    }),
  };
  const fire = vi.fn<FireSink['fire']>(() => Promise.resolve(true));
  const replayDone = vi.fn<TickPaths['replayDone']>(() => Promise.resolve());
  const tick: TickPaths = { replayDone, pathOf: () => opts.path ?? 'minute', lastUpdateAt: () => opts.lastUpdateAt ?? null,
    judgedThrough: () => opts.judgedThrough ?? null, overCap: () => false };
  const readers = {
    prices: { last: () => Promise.resolve(null) },
    bars: { bars: vi.fn<Readers['bars']['bars']>(() => Promise.resolve({ bars: bars(2), forming: null })) },
    series: { onBars: vi.fn<Readers['series']['onBars']>(() => Promise.resolve(series([50, 75]))) },
    minutes: {
      window: vi.fn<Readers['minutes']['window']>(() => Promise.resolve(new Map())),
      changePct: vi.fn<Readers['minutes']['changePct']>(() => Promise.resolve(new Map([['NSE:A', 3]]))),
      marketOpen: vi.fn<Readers['minutes']['marketOpen']>(() => false),
      barTime: vi.fn<Readers['minutes']['barTime']>((_s, _i, at) => Math.floor(at / (15 * MIN)) * 15 * MIN),
    },
    feeds: {
      news: vi.fn<Readers['feeds']['news']>(() => Promise.resolve([])),
      events: vi.fn<Readers['feeds']['events']>(() => Promise.resolve([])),
    },
  };
  const publish = vi.fn(() => Promise.resolve());
  const warn = vi.fn();
  const evaluator = new MinuteEvaluator(store, readers, { fire }, tick, () => NOW, { changes: { publish }, warn });
  const run = () => evaluator.run(new AbortController().signal);
  const last = (id: string) => saved.findLast(a => a.id === id);
  return { run, replayDone, readers, fire, publish, warn, saved, last, store };
}

describe('MinuteEvaluator indicator alerts', () => {
  it('computes once per symbol and interval for many alerts', async () => {
    const h = setup([alert('a', rsi('NSE:A', 70)), alert('b', rsi('NSE:A', 80)), alert('c', rsi('NSE:A', 70, { length: 7 }))]);
    const res = await h.run();
    expect(h.readers.bars.bars).toHaveBeenCalledTimes(1);
    expect(h.readers.bars.bars).toHaveBeenCalledWith('NSE:A', '15', 500, expect.any(AbortSignal));
    expect(h.readers.series.onBars).toHaveBeenCalledTimes(2);
    expect(res).toEqual({ groups: 1, fired: 0, ms: 0 });
    expect(h.last('a')).toMatchObject({ eval: { side: 'above' }, lastCheckedAt: NOW });
  });

  it('marks waiting and keeps evaluating other groups when one read fails', async () => {
    const h = setup([alert('a', rsi('NSE:A', 70)), alert('b', rsi('NSE:B', 70), { eval: { side: 'below' } })]);
    h.readers.bars.bars.mockImplementation(symbol => symbol === 'NSE:A' ? Promise.reject(new Error('down')) : Promise.resolve({ bars: bars(2), forming: null }));
    const res = await h.run();
    expect(h.last('a')).toMatchObject({ waiting: true, lastCheckedAt: NOW - MIN });
    expect(h.fire).toHaveBeenCalledWith(expect.objectContaining({ id: 'b', state: 'fired' }), expect.objectContaining({ key: 'bar:2000:above', value: 75 }), { caughtUp: false });
    expect(res.fired).toBe(1);
    expect(h.warn).toHaveBeenCalledTimes(1);
  });

  it('records the error on alerts whose computation fails', async () => {
    const h = setup([alert('a', rsi('NSE:A', 70))]);
    h.readers.series.onBars.mockRejectedValue(new Error('bad input'));
    await h.run();
    expect(h.last('a')).toMatchObject({ lastError: 'bad input' });
  });

  it('marks waiting when there is no data', async () => {
    const h = setup([alert('a', rsi('NSE:A', 70))]);
    h.readers.bars.bars.mockResolvedValue(null);
    await h.run();
    expect(h.last('a')).toMatchObject({ waiting: true });
  });

  it('excludes the forming bar for once-per-bar-close', async () => {
    const close = alert('a', rsi('NSE:A', 70), { frequency: 'once-per-bar-close', eval: { side: 'below' } });
    const every = alert('b', rsi('NSE:A', 70), { frequency: 'every-time', eval: { side: 'below' } });
    const h = setup([close, every]);
    h.readers.bars.bars.mockResolvedValue({ bars: bars(2), forming: bar(3000, 100) });
    h.readers.series.onBars.mockResolvedValue(series([50, 60, 90]));
    await h.run();
    expect(h.last('a')).toMatchObject({ eval: { side: 'below', lastValue: 60 } });
    expect(h.fire).toHaveBeenCalledTimes(1);
    expect(h.fire.mock.calls[0]?.[0].id).toBe('b');
  });

  it('compares price against the indicator', async () => {
    const h = setup([alert('a', { kind: 'price-indicator', symbol: 'NSE:A', interval: '15', indicator: { id: 'ema', inputs: {} }, direction: 'up' }, { eval: { side: 'below' } })]);
    h.readers.series.onBars.mockResolvedValue(series([101, 99], 'ema'));
    await h.run();
    expect(h.fire).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ value: 100 }), { caughtUp: false });
  });

  it('fires a divergence alert from computed MACD values', async () => {
    const condition: AlertCondition = { kind: 'macd-divergence', symbol: 'NSE:A', interval: '15', kinds: ['regular-bullish'],
      macd: { fastLength: 12, slowLength: 26, signalLength: 9, oscillatorMaType: 'EMA', signalMaType: 'EMA', source: 'close' }, oscillator: 'macd', pivotLeft: 1, pivotRight: 1, minBars: 1, maxBars: 20 };
    const h = setup([alert('a', condition, { eval: { divergences: [] } })]);
    // Lows fall from 90 to 85 while the MACD low rises from -5 to -3.
    const lows = [100, 90, 100, 100, 85, 100, 100];
    h.readers.bars.bars.mockResolvedValue({ bars: lows.map((low, i) => ({ ...bar((i + 1) * 1000, 100), low })), forming: bar(8000, 100) });
    h.readers.series.onBars.mockResolvedValue(series([0, -5, 0, 0, -3, 0, 0, -9], 'macd'));
    await h.run();
    expect(h.readers.series.onBars).toHaveBeenCalledWith({ id: 'macd', inputs: condition.macd }, expect.any(Array), { symbol: 'NSE:A', interval: '15' }, expect.any(AbortSignal));
    expect(h.fire).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ key: 'div:regular-bullish:6000', value: -3, barTime: 6000 }), { caughtUp: false });
  });

  it('arms a divergence alert when nothing is found yet', async () => {
    const h = setup([alert('a', { kind: 'macd-divergence', symbol: 'NSE:A', interval: '15', kinds: ['regular-bullish'],
      macd: { fastLength: 12, slowLength: 26, signalLength: 9, oscillatorMaType: 'EMA', signalMaType: 'EMA', source: 'close' }, oscillator: 'histogram', pivotLeft: 5, pivotRight: 5, minBars: 5, maxBars: 60 })]);
    h.readers.series.onBars.mockResolvedValue(series([1, 2], 'histogram'));
    await h.run();
    expect(h.last('a')?.eval.divergences).toEqual([]);
  });
});

describe('MinuteEvaluator price alerts', () => {
  it('replays minute candles for a tick alert not checked for 3 minutes and marks the fire caught up', async () => {
    const h = setup([alert('a', level, { lastCheckedAt: NOW - 3 * MIN, eval: { side: 'below', lastValue: 99 } })], { path: 'tick', lastUpdateAt: NOW - 3 * MIN });
    h.readers.minutes.window.mockResolvedValue(new Map([['NSE:A', [minuteBar(minute(3), 99, 99), minuteBar(minute(2), 99, 101)]]]));
    await h.run();
    expect(h.readers.minutes.window).toHaveBeenCalledWith(['NSE:A'], minute(20), minute(0), expect.any(AbortSignal));
    expect(h.fire).toHaveBeenCalledWith(expect.objectContaining({ fireCount: 1 }), expect.objectContaining({ key: `m:${String(minute(2))}:below` }), { caughtUp: true });
    expect(h.publish).toHaveBeenCalledWith({ userId: 'u1', alertId: 'a' });
  });

  const down: AlertCondition = { kind: 'price-cross', symbol: 'NSE:A', direction: 'down', level: 100 };
  // 99 then 101 inside one minute: the live path saved side above, and the minute's low is still 99.
  const judged = minuteBar(minute(3), 99, 101);

  it('does not refire a crossing the live path already judged when the symbol goes quiet', async () => {
    const h = setup([alert('a', down, { eval: { side: 'above', lastValue: 101 }, lastCheckedAt: minute(10) + 30_000 })],
      { path: 'tick', lastUpdateAt: minute(3) + 30_000, judgedThrough: minute(3) + 1 });
    h.readers.minutes.window.mockResolvedValue(new Map([['NSE:A', [judged]]]));
    await h.run();
    expect(h.fire).not.toHaveBeenCalled();
    expect(h.saved).toEqual([]);
  });

  it('replays the unjudged delayed minutes after a US feed outage', async () => {
    // Bars run 15 minutes behind the clock: the last one judged opened at minute(18), the last update arrived 3 minutes ago.
    const h = setup([alert('a', down, { eval: { side: 'above', lastValue: 101 }, lastCheckedAt: null, createdAt: NOW - 5 * MIN })],
      { path: 'tick', lastUpdateAt: NOW - 3 * MIN, judgedThrough: minute(18) + 1 });
    h.readers.minutes.window.mockResolvedValue(new Map([['NSE:A', [minuteBar(minute(18), 99, 101), minuteBar(minute(17), 101, 99)]]]));
    await h.run();
    expect(h.fire).toHaveBeenCalledTimes(1);
    expect(h.fire).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ barTime: minute(17) }), { caughtUp: true });
  });

  it('does not replay the save minute after a restart', async () => {
    const h = setup([alert('a', down, { eval: { side: 'above', lastValue: 101 }, lastCheckedAt: minute(3) + 30_000 })], { path: 'tick' });
    h.readers.minutes.window.mockResolvedValue(new Map([['NSE:A', [judged]]]));
    await h.run();
    expect(h.fire).not.toHaveBeenCalled();
    h.readers.minutes.window.mockResolvedValue(new Map([['NSE:A', [judged, minuteBar(minute(2), 101, 99)]]]));
    await h.run();
    expect(h.fire).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ barTime: minute(2) }), { caughtUp: true });
  });

  it('skips a tick alert the live path updated within 2 minutes', async () => {
    const h = setup([alert('a', level)], { path: 'tick', lastUpdateAt: NOW - 120_000 });
    await h.run();
    expect(h.readers.minutes.window).not.toHaveBeenCalled();
    expect(h.saved).toEqual([]);
  });

  it('replays minute-path alerts from creation without the caught-up mark or a change notice', async () => {
    const h = setup([alert('a', level, { lastCheckedAt: null, createdAt: NOW - 2 * MIN })]);
    h.readers.minutes.window.mockResolvedValue(new Map([['NSE:A', [minuteBar(minute(2), 99, 99), minuteBar(minute(1), 99, 102)]]]));
    await h.run();
    expect(h.readers.minutes.window).toHaveBeenCalledWith(['NSE:A'], minute(20), minute(0), expect.any(AbortSignal));
    expect(h.fire).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ value: 102, barTime: minute(1) }), { caughtUp: false });
    expect(h.publish).not.toHaveBeenCalled();
  });

  it('judges a once-per-bar-close level on closed bars only', async () => {
    const h = setup([alert('a', { ...level, interval: '15' }, { frequency: 'once-per-bar-close', eval: { side: 'below' } })]);
    h.readers.bars.bars.mockResolvedValue({ bars: [bar(1000, 99), bar(2000, 101)], forming: bar(3000, 99) });
    await h.run();
    expect(h.fire).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ key: 'bar:2000', value: 101, barTime: 2000 }), { caughtUp: false });
    expect(h.readers.minutes.window).not.toHaveBeenCalled();
  });

  it('resumes from the last minute it read, so late or delayed minutes are not skipped', async () => {
    const h = setup([alert('a', level, { lastCheckedAt: minute(20) })]);
    h.readers.minutes.window.mockResolvedValue(new Map([['NSE:A', [minuteBar(minute(16), 99, 99)]]]));
    await h.run();
    expect(h.last('a')?.lastCheckedAt).toBe(minute(15));
  });

  it('saves nothing when no new minute has arrived', async () => {
    const h = setup([alert('a', level)], { path: 'tick' });
    await h.run();
    expect(h.saved).toEqual([]);
    expect(h.publish).not.toHaveBeenCalled();
  });

  it('keeps lastCheckedAt when the replay read fails, so the gap is replayed later', async () => {
    const h = setup([alert('a', level, { lastCheckedAt: NOW - 5 * MIN })]);
    h.readers.minutes.window.mockRejectedValue(new Error('down'));
    await h.run();
    expect(h.last('a')).toMatchObject({ waiting: true, lastCheckedAt: NOW - 5 * MIN });
  });

  it('keeps a delivered fire but no notice when a user change won the save', async () => {
    const h = setup([alert('a', level, { eval: { side: 'below', lastValue: 99 }, lastCheckedAt: minute(1) })], { saved: false, path: 'tick' });
    h.readers.minutes.window.mockResolvedValue(new Map([['NSE:A', [minuteBar(minute(1), 99, 101)]]]));
    const res = await h.run();
    expect(h.store.saveEvaluation).toHaveBeenCalledWith(expect.anything(), NOW - 3_600_000);
    expect(h.fire).toHaveBeenCalledTimes(1);
    expect(h.publish).not.toHaveBeenCalled();
    expect(res.fired).toBe(1);
  });

  it('marks a price alert waiting when the market is open and no minute arrived for 20 minutes', async () => {
    const h = setup([alert('a', level)]);
    h.readers.minutes.marketOpen.mockReturnValue(true);
    h.readers.minutes.window.mockResolvedValue(new Map([['NSE:A', [minuteBar(minute(21), 99, 99)]]]));
    await h.run();
    expect(h.last('a')).toMatchObject({ waiting: true, lastCheckedAt: NOW - MIN });
  });

  it('leaves waiting as it was while a recent minute exists or the market is closed', async () => {
    const h = setup([alert('a', level, { waiting: true })]);
    h.readers.minutes.window.mockResolvedValue(new Map([['NSE:A', [minuteBar(minute(19), 99, 99)]]]));
    await h.run();
    expect(h.saved).toEqual([]);
  });
});

describe('MinuteEvaluator replays', () => {
  const fresh = (over: Partial<Alert> = {}) => alert('a', level, { lastCheckedAt: null, createdAt: minute(3) + 30_000, eval: { side: 'below', lastValue: 99 }, ...over });
  const gap = new Map([['NSE:A', [minuteBar(minute(2), 102, 103)]]]);

  it('fires an alert armed at creation on the first minute past its level', async () => {
    const h = setup([fresh()]);
    h.readers.minutes.window.mockResolvedValue(gap);
    await h.run();
    expect(h.fire).toHaveBeenCalledTimes(1);
  });

  it('does not replay the creation minute of an armed alert, whose range may predate it', async () => {
    const down: AlertCondition = { kind: 'price-cross', symbol: 'NSE:A', direction: 'down', level: 100 };
    const h = setup([{ ...fresh({ eval: { side: 'above', lastValue: 101 } }), condition: down }]);
    h.readers.minutes.window.mockResolvedValue(new Map([['NSE:A', [minuteBar(minute(3), 99, 101)]]]));
    await h.run();
    expect(h.fire).not.toHaveBeenCalled();
  });

  it('tells the live path which alerts it replayed, with or without a new minute', async () => {
    const h = setup([fresh(), alert('b', level)]);
    h.readers.minutes.window.mockResolvedValue(gap);
    await h.run();
    expect(h.replayDone.mock.calls).toEqual([['u1', 'a', NOW], ['u1', 'b', NOW]]);
    h.replayDone.mockClear();
    h.readers.minutes.window.mockResolvedValue(new Map());
    await h.run();
    expect(h.replayDone).toHaveBeenCalledWith('u1', 'b', NOW);
  });

  it('does not count a replay whose read or delivery failed', async () => {
    const h = setup([fresh()]);
    h.readers.minutes.window.mockRejectedValueOnce(new Error('down'));
    await h.run();
    h.readers.minutes.window.mockResolvedValue(gap);
    h.fire.mockRejectedValueOnce(new Error('sink down'));
    await h.run();
    expect(h.replayDone).not.toHaveBeenCalled();
  });

  it.each([['paused or edited', { updatedAt: NOW }], ['deleted', null]] as const)('does not deliver a fire for an alert %s during the run', async (_name, current) => {
    const h = setup([fresh()], { current });
    h.readers.minutes.window.mockResolvedValue(gap);
    await h.run();
    expect(h.fire).not.toHaveBeenCalled();
    expect(h.saved).toEqual([]);
  });
});

describe('MinuteEvaluator delivery', () => {
  const crossing = () => alert('a', rsi('NSE:A', 70), { frequency: 'every-time', eval: { side: 'below' } });

  it('fires again next run when delivery failed', async () => {
    const h = setup([crossing(), alert('b', rsi('NSE:A', 70), { eval: { side: 'below' } })]);
    let down = true;
    const delivered: string[] = [];
    h.fire.mockImplementation(a => {
      if (a.id === 'a' && down) return Promise.reject(new Error('sink down'));
      delivered.push(a.id);
      return Promise.resolve(true);
    });
    await h.run();
    expect(h.saved.map(a => a.id)).toEqual(['b']);
    expect(h.warn).toHaveBeenCalledTimes(1);
    down = false;
    await h.run();
    expect(delivered).toEqual(['b', 'a']);
    expect(h.last('a')).toMatchObject({ fireCount: 1, eval: { side: 'above' } });
  });

  it('does not fire twice across two runs', async () => {
    const h = setup([crossing()]);
    await h.run();
    await h.run();
    expect(h.fire).toHaveBeenCalledTimes(1);
  });
});

const headline = (id: string, publishedAt: number): NewsItemFull => ({ id, source: 's', title: `Title ${id}`, url: 'https://x.test/a', summary: null,
  publishedAt: new Date(publishedAt).toISOString(), symbols: ['NSE:A'], impact: 'high', moves: [], direction: null });
const news: AlertCondition = { kind: 'news', symbols: ['NSE:A'], keywords: [], markets: ['all'], minImpact: 'low' };

describe('MinuteEvaluator other alerts', () => {
  it('reads each change window once', async () => {
    const move: AlertCondition = { kind: 'price-move', symbol: 'NSE:A', percent: 2, direction: 'up', minutes: 15 };
    const h = setup([alert('a', move, { eval: { side: 'below' } }), alert('b', move)]);
    await h.run();
    expect(h.readers.minutes.changePct).toHaveBeenCalledTimes(1);
    expect(h.fire).toHaveBeenCalledTimes(1);
  });

  it('fires on the oldest unseen headline published since the alert was made', async () => {
    const h = setup([alert('a', news, { eval: { seen: ['old'] } }), alert('b', news)]);
    h.readers.feeds.news.mockResolvedValue([headline('new', NOW - MIN), headline('old', NOW - 2 * MIN), headline('before', NOW - 7_200_000)]);
    await h.run();
    expect(h.readers.feeds.news).toHaveBeenCalledTimes(1);
    expect(h.fire.mock.calls.map(c => c[1].text)).toEqual(['Title new', 'Title old']);
  });

  it('fires on a due calendar event', async () => {
    const event: EconomicEvent = { id: 'e1', title: 'CPI y/y', country: 'USD', at: new Date(NOW - 10 * MIN).toISOString(), impact: 'High', forecast: null, previous: null, moves: [] };
    const h = setup([alert('a', { kind: 'event', countries: ['USD'], minImpact: 'High', afterMinutes: 0 })]);
    h.readers.feeds.events.mockResolvedValue([event]);
    await h.run();
    expect(h.fire).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ key: 'item:e1', text: 'CPI y/y' }), { caughtUp: false });
  });

  it('expires an alert past its date without reading data', async () => {
    const h = setup([alert('a', rsi('NSE:A', 70), { expiresAt: NOW })]);
    await h.run();
    expect(h.last('a')?.state).toBe('expired');
    expect(h.readers.bars.bars).not.toHaveBeenCalled();
  });

  it('warns and carries on when a save throws', async () => {
    const h = setup([alert('a', rsi('NSE:A', 70)), alert('b', rsi('NSE:A', 70))]);
    vi.mocked(h.store.saveEvaluation).mockRejectedValueOnce(new Error('db'));
    await h.run();
    expect(h.warn).toHaveBeenCalledTimes(1);
    expect(h.last('b')).toBeDefined();
  });

  it('stops when the run is aborted', async () => {
    const h = setup([alert('a', rsi('NSE:A', 70))]);
    const controller = new AbortController();
    h.readers.bars.bars.mockImplementation(() => { controller.abort(); return Promise.reject(new Error('aborted')); });
    await expect(new MinuteEvaluator(h.store, h.readers, { fire: h.fire }, { replayDone: () => Promise.resolve(), pathOf: () => 'minute', lastUpdateAt: () => null, judgedThrough: () => null, overCap: () => false }, () => NOW,
      { changes: { publish: h.publish }, warn: h.warn }).run(controller.signal)).rejects.toThrow();
    expect(h.saved).toEqual([]);
  });
});
