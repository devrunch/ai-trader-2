import type { AlertCondition } from '@aitrader/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { Alert } from '../domain/alert';
import type { AlertStore, FireSink, LivePriceFeed } from './ports';
import { TickWatcher } from './tick-watcher';

const NOW = Date.parse('2026-11-16T05:00:00.400Z');
const MIN = 60_000;
const T = Date.parse('2026-11-16T05:00:00.000Z');

const level = (symbol: string, at = 100): AlertCondition => ({ kind: 'price-cross', symbol, direction: 'either', level: at });
const alert = (id: string, symbol: string, over: Partial<Alert> = {}): Alert => ({
  id, userId: 'u1', condition: level(symbol), frequency: 'once', expiry: '30d', note: null, channels: { sound: true, email: false }, state: 'active',
  eval: { side: 'below' }, waiting: false, lastError: null, fireCount: 0, lastFiredAt: null, lastCheckedAt: NOW - MIN, expiresAt: NOW + 86_400_000,
  createdAt: NOW - 3_600_000, updatedAt: NOW - 3_600_000, ...over,
});
/** `n` symbols for one user, oldest first. */
const many = (n: number): Alert[] => Array.from({ length: n }, (_, i) => alert(`a${String(i)}`, `NSE:S${String(i)}`, { createdAt: NOW - 100_000 + i }));

type Listener = Parameters<LivePriceFeed['watch']>[1];
const flush = (): Promise<void> => new Promise(resolve => { setImmediate(resolve); });

function setup(alerts: Alert[], cap = 10) {
  const rows = new Map(alerts.map(a => [a.id, a]));
  const clock = { now: NOW };
  const listeners = new Map<string, Listener>();
  const refused = new Set<string>();
  const releases: string[] = [];
  const gaps = new Map<string, () => void>();
  const watch = vi.fn<LivePriceFeed['watch']>((symbol, listener, onGap) => {
    gaps.set(symbol, onGap);
    if (refused.has(symbol)) return Promise.resolve(null);
    listeners.set(symbol, listener);
    return Promise.resolve(() => { releases.push(symbol); listeners.delete(symbol); return Promise.resolve(); });
  });
  const saveEvaluation = vi.fn<AlertStore['saveEvaluation']>(a => { rows.set(a.id, a); return Promise.resolve(true); });
  const store: Pick<AlertStore, 'active' | 'get' | 'saveEvaluation'> = {
    active: () => Promise.resolve([...rows.values()].filter(a => a.state === 'active')),
    get: (_user, id) => Promise.resolve(rows.get(id) ?? null),
    saveEvaluation,
  };
  const fire = vi.fn<FireSink['fire']>(() => Promise.resolve(true));
  const warn = vi.fn();
  const barTime = vi.fn((_s: string, _i: string, at: number) => Math.floor(at / (15 * MIN)) * 15 * MIN);
  const watcher = new TickWatcher(store, { watch }, { fire }, { barTime }, cap, { clock: () => clock.now, warn });
  let seq = 0;
  /** Started, with the replay since the stored cursor done. */
  const start = async (): Promise<void> => {
    await watcher.start();
    for (const a of rows.values()) await watcher.replayDone(a.userId, a.id, clock.now);
  };
  const tick = async (symbol: string, close: number, over: { high?: number; low?: number; time?: number } = {}): Promise<void> => {
    seq += 1;
    listeners.get(symbol)?.({ seq, kind: 'forming', bar: { time: over.time ?? T, high: over.high ?? close, low: over.low ?? close, close } });
    await flush();
  };
  return { watcher, rows, clock, watch, refused, releases, saveEvaluation, fire, warn, tick, start, listeners, gaps };
}

describe('TickWatcher leases', () => {
  it('puts only the first 10 symbols of a user on the tick path', async () => {
    const h = setup(many(12).reverse());
    await h.start();
    expect(h.watch).toHaveBeenCalledTimes(10);
    expect(h.watcher.pathOf('a9')).toBe('tick');
    expect(h.watcher.pathOf('a10')).toBe('minute');
    expect(h.watcher.pathOf('a11')).toBe('minute');
  });

  it('marks only the alerts the per-user cap holds back, not bar-close ones or refused leases', async () => {
    const h = setup([...many(3), alert('close', 'NSE:S9', { frequency: 'once-per-bar-close' })], 2);
    h.refused.add('NSE:S0');
    await h.start();
    expect(['a0', 'a1', 'a2', 'close'].map(id => h.watcher.overCap(id))).toEqual([false, false, true, false]);
    h.rows.delete('a1');
    await h.watcher.changed({ userId: 'u1', alertId: 'a1' });
    expect(h.watcher.overCap('a2')).toBe(false);
  });

  it('shares one lease between users on the same symbol', async () => {
    const h = setup([alert('a', 'NSE:A'), alert('b', 'NSE:A', { userId: 'u2' })]);
    await h.start();
    await h.watcher.reload();
    expect(h.watch).toHaveBeenCalledTimes(1);
    await h.tick('NSE:A', 101);
    expect(h.fire.mock.calls.map(c => c[0].id)).toEqual(['a', 'b']);
  });

  it('does not evaluate a user over the cap on a symbol another user leases', async () => {
    const h = setup([alert('a', 'NSE:A', { createdAt: NOW - 2 }), alert('b', 'NSE:B', { createdAt: NOW - 1 }),
      alert('c', 'NSE:B', { userId: 'u2' })], 1);
    await h.start();
    await h.tick('NSE:B', 101);
    expect(h.watcher.pathOf('b')).toBe('minute');
    expect(h.fire.mock.calls.map(c => c[0].id)).toEqual(['c']);
  });

  it('moves the oldest waiting symbol up when a user frees one', async () => {
    const h = setup(many(3), 2);
    await h.start();
    // The minute path moved the stored side while the alert waited.
    h.rows.set('a2', { ...alert('a2', 'NSE:S2'), eval: { side: 'above' } });
    h.rows.delete('a0');
    await h.watcher.changed({ userId: 'u1', alertId: 'a0' });
    expect(h.releases).toEqual(['NSE:S0']);
    expect(h.watcher.pathOf('a2')).toBe('tick');
    await h.tick('NSE:S2', 101);
    expect(h.fire).not.toHaveBeenCalled();
  });

  it('does not fire an alert deleted before the next update', async () => {
    const h = setup([alert('a', 'NSE:A'), alert('b', 'NSE:A')]);
    await h.start();
    h.rows.delete('a');
    const changed = h.watcher.changed({ userId: 'u1', alertId: 'a' });
    await h.tick('NSE:A', 101);
    await changed;
    expect(h.fire.mock.calls.map(c => c[0].id)).toEqual(['b']);
  });

  it('drops a paused alert and releases its lease', async () => {
    const h = setup([alert('a', 'NSE:A')]);
    await h.start();
    h.rows.set('a', alert('a', 'NSE:A', { state: 'paused' }));
    await h.watcher.changed({ userId: 'u1', alertId: 'a' });
    expect(h.releases).toEqual(['NSE:A']);
    expect(h.watcher.pathOf('a')).toBe('minute');
  });

  it('falls back to the minute path when the lease is refused', async () => {
    const h = setup([alert('a', 'NSE:A')]);
    h.refused.add('NSE:A');
    await h.start();
    expect(h.watcher.pathOf('a')).toBe('minute');
    expect(h.watcher.lastUpdateAt('a')).toBeNull();
    h.refused.clear();
    await h.watcher.reload();
    expect(h.watcher.pathOf('a')).toBe('tick');
    expect(h.saveEvaluation).not.toHaveBeenCalled();
  });

  it('treats a failed symbol lookup as a refused lease', async () => {
    const h = setup([alert('a', 'NSE:A'), alert('b', 'NSE:B')]);
    h.watch.mockRejectedValueOnce(new Error('down'));
    await h.watcher.start();
    expect(h.watcher.pathOf('a')).toBe('minute');
    expect(h.watcher.pathOf('b')).toBe('tick');
    expect(h.warn).toHaveBeenCalledTimes(1);
  });

  it('keeps once-per-bar-close alerts on the minute path', async () => {
    const h = setup([alert('a', 'NSE:A', { frequency: 'once-per-bar-close' })]);
    await h.start();
    expect(h.watch).not.toHaveBeenCalled();
    expect(h.watcher.pathOf('a')).toBe('minute');
  });

  it('releases every lease on stop', async () => {
    const h = setup(many(2));
    await h.start();
    await h.watcher.stop();
    expect(h.releases).toEqual(['NSE:S0', 'NSE:S1']);
    expect(h.watcher.pathOf('a0')).toBe('minute');
  });
});

describe('TickWatcher updates', () => {
  const every = (over: Partial<Alert> = {}) => alert('a', 'NSE:A', { frequency: 'every-time', ...over });

  it('writes nothing on an update that changes nothing', async () => {
    const h = setup([every()]);
    await h.start();
    await h.tick('NSE:A', 98);
    await h.tick('NSE:A', 99);
    expect(h.saveEvaluation).not.toHaveBeenCalled();
    expect(h.fire).not.toHaveBeenCalled();
  });

  it('fires then saves, moving lastCheckedAt into the judged bar', async () => {
    const h = setup([every()]);
    await h.start();
    await h.tick('NSE:A', 101);
    expect(h.fire).toHaveBeenCalledWith(expect.objectContaining({ fireCount: 1 }), expect.objectContaining({ key: 's:1:below', value: 101, barTime: T }), { caughtUp: false });
    expect(h.saveEvaluation).toHaveBeenCalledWith(expect.objectContaining({ eval: { side: 'above', lastValue: 101 }, lastCheckedAt: T + 1 }), NOW - 3_600_000);
  });

  it('fires an every-time alert once per new extreme, not on the bar\'s running high', async () => {
    const h = setup([every()]);
    await h.start();
    await h.tick('NSE:A', 99);
    await h.tick('NSE:A', 99, { high: 101 });
    await h.tick('NSE:A', 98, { high: 101, low: 98 });
    await h.tick('NSE:A', 99, { high: 101, low: 98 });
    expect(h.fire).toHaveBeenCalledTimes(1);
    await h.tick('NSE:A', 99, { high: 102, low: 98 });
    expect(h.fire).toHaveBeenCalledTimes(2);
  });

  it('takes the whole high of a new bar', async () => {
    const h = setup([every()]);
    await h.start();
    await h.tick('NSE:A', 99, { high: 99 });
    await h.tick('NSE:A', 99, { high: 101, time: T + MIN });
    expect(h.fire).toHaveBeenCalledTimes(1);
  });

  it('ignores the running high of the first update, which may predate the watch', async () => {
    const h = setup([every()]);
    await h.start();
    await h.tick('NSE:A', 99, { high: 101 });
    expect(h.fire).not.toHaveBeenCalled();
  });

  it('dates a fire by the alert\'s interval bar', async () => {
    const h = setup([every({ frequency: 'once-per-bar', condition: { ...level('NSE:A'), interval: '15' } as AlertCondition })]);
    await h.start();
    await h.tick('NSE:A', 101, { time: T + 7 * MIN });
    expect(h.fire).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ barTime: T }), { caughtUp: false });
  });

  it('leaves the alert unsaved when a fire throws, carries on, and fires again', async () => {
    const h = setup([every(), alert('b', 'NSE:A')]);
    await h.start();
    h.fire.mockRejectedValueOnce(new Error('sink down'));
    await h.tick('NSE:A', 101);
    expect(h.saveEvaluation.mock.calls.map(c => c[0].id)).toEqual(['b']);
    expect(h.warn).toHaveBeenCalledTimes(1);
    await h.tick('NSE:A', 102);
    expect(h.saveEvaluation.mock.calls.map(c => c[0].id)).toEqual(['b', 'a']);
  });

  it('retries a failed save without firing again', async () => {
    const h = setup([every()]);
    await h.start();
    h.saveEvaluation.mockRejectedValueOnce(new Error('db'));
    await h.tick('NSE:A', 101);
    await h.watcher.reload();
    await h.tick('NSE:A', 102);
    expect(h.fire).toHaveBeenCalledTimes(1);
    expect(h.saveEvaluation).toHaveBeenCalledTimes(2);
    expect(h.rows.get('a')?.eval.side).toBe('above');
  });

  it('reloads its copy when the user changed the alert under a save', async () => {
    const h = setup([every()]);
    await h.start();
    h.saveEvaluation.mockImplementationOnce(() => {
      h.rows.set('a', every({ state: 'paused' }));
      return Promise.resolve(false);
    });
    await h.tick('NSE:A', 101);
    expect(h.watcher.pathOf('a')).toBe('minute');
    expect(h.releases).toEqual(['NSE:A']);
  });

  it('releases the lease once a one-shot alert has fired', async () => {
    const h = setup([alert('a', 'NSE:A')]);
    await h.start();
    await h.tick('NSE:A', 101);
    expect(h.releases).toEqual(['NSE:A']);
    expect(h.watcher.pathOf('a')).toBe('minute');
  });

  it('reloads the stored side after a change notice', async () => {
    const h = setup([every()]);
    await h.start();
    h.rows.set('a', every({ eval: { side: 'above', lastValue: 101 } }));
    void h.watcher.changed({ userId: 'u1', alertId: 'a' });
    await h.tick('NSE:A', 101);
    expect(h.fire).not.toHaveBeenCalled();
  });

  it('reports the bar each alert was judged through, in market time', async () => {
    const h = setup([every()]);
    await h.start();
    expect(h.watcher.judgedThrough('a')).toBeNull();
    await h.tick('NSE:A', 99, { time: T - 15 * MIN });
    expect(h.watcher.judgedThrough('a')).toBe(T - 15 * MIN + 1);
  });

  it('does not count a bar as judged when its fire was not delivered', async () => {
    const h = setup([every()]);
    await h.start();
    h.fire.mockRejectedValueOnce(new Error('sink down'));
    await h.tick('NSE:A', 101);
    expect(h.watcher.judgedThrough('a')).toBeNull();
  });

  it('reports the time of the last processed update', async () => {
    const h = setup([every()]);
    await h.start();
    expect(h.watcher.lastUpdateAt('a')).toBeNull();
    h.clock.now = NOW + 5000;
    await h.tick('NSE:A', 99);
    h.clock.now = NOW + 9000;
    expect(h.watcher.lastUpdateAt('a')).toBe(NOW + 5000);
  });
});

describe('TickWatcher catch-up', () => {
  const every = () => alert('a', 'NSE:A', { frequency: 'every-time' });

  it('leaves an alert to the minute path after start until it has been replayed', async () => {
    const h = setup([every()]);
    await h.watcher.start();
    await h.tick('NSE:A', 101);
    expect(h.fire).not.toHaveBeenCalled();
    expect(h.saveEvaluation).not.toHaveBeenCalled();
    expect(h.watcher.pathOf('a')).toBe('tick');
    expect(h.watcher.lastUpdateAt('a')).toBeNull();
    expect(h.watcher.judgedThrough('a')).toBeNull();
  });

  it('judges again from the replayed state', async () => {
    const h = setup([every()]);
    await h.watcher.start();
    await h.tick('NSE:A', 101);
    h.rows.set('a', { ...every(), eval: { side: 'above', lastValue: 101 } });
    await h.watcher.replayDone('u1', 'a', NOW);
    expect(h.watcher.lastUpdateAt('a')).toBe(NOW);
    await h.tick('NSE:A', 102);
    expect(h.fire).not.toHaveBeenCalled();
    await h.tick('NSE:A', 99);
    expect(h.fire).toHaveBeenCalledTimes(1);
  });

  it('waits for another replay after a feed gap, ignoring one read before it', async () => {
    const h = setup([every()]);
    await h.start();
    await h.tick('NSE:A', 99);
    h.clock.now = NOW + 5000;
    h.gaps.get('NSE:A')?.();
    expect(h.watcher.lastUpdateAt('a')).toBeNull();
    await h.watcher.replayDone('u1', 'a', NOW);
    await h.tick('NSE:A', 101);
    expect(h.fire).not.toHaveBeenCalled();
    await h.watcher.replayDone('u1', 'a', NOW + 5000);
    await h.tick('NSE:A', 102);
    expect(h.fire).toHaveBeenCalledTimes(1);
  });
});
