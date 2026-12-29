import { describe, expect, it, vi } from 'vitest';
import type { BarUpdate } from '@aitrader/contracts';
import { LivePrices } from './live-prices';
import type { LiveChange } from './ports/live-data';

const update: BarUpdate = { instrumentId: 'NSE:TEST', seq: 4, kind: 'closed', bar: { time: 0, open: 10, high: 11, low: 9, close: 10, volume: 1 }, at: 0 };

function harness(resolved: string | null = 'NSE:TEST') {
  const listeners = new Set<(change: LiveChange) => void>();
  const data = {
    resolve: vi.fn().mockResolvedValue(resolved),
    acquire: vi.fn().mockResolvedValue(undefined),
    release: vi.fn().mockResolvedValue(undefined),
    watch: (_id: string, listener: (change: LiveChange) => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  };
  const warn = vi.fn();
  const listener = vi.fn();
  const onGap = vi.fn();
  const fire = (change: LiveChange) => { for (const each of listeners) each(change); };
  return { data, warn, listener, onGap, fire, listeners, watch: () => new LivePrices(data, warn).watch('NSE:TEST', listener, onGap) };
}

describe('LivePrices', () => {
  it('sends bar updates and releases the lease once', async () => {
    const h = harness();
    const release = await h.watch();
    h.fire({ type: 'bar', update });
    h.fire({ type: 'status', status: { state: 'ok' } });
    expect(h.listener.mock.calls).toEqual([[{ instrumentId: 'NSE:TEST', seq: 4, bar: update.bar, kind: 'closed' }]]);
    await release?.();
    await release?.();
    expect(h.data.release.mock.calls).toEqual([['NSE:TEST']]);
    expect(h.listeners.size).toBe(0);
  });

  it('calls onGap when the live subscriber reconnects', async () => {
    const h = harness();
    await h.watch();
    h.fire({ type: 'reconnect' });
    expect(h.onGap).toHaveBeenCalledTimes(1);
    expect(h.listener).not.toHaveBeenCalled();
  });

  it('keeps delivering bars when the listener throws', async () => {
    const h = harness();
    h.listener.mockImplementation(() => { throw new TypeError('bug'); });
    h.onGap.mockImplementation(() => { throw new TypeError('bug'); });
    await h.watch();
    expect(() => { h.fire({ type: 'bar', update }); h.fire({ type: 'reconnect' }); h.fire({ type: 'bar', update }); }).not.toThrow();
    expect(h.listener).toHaveBeenCalledTimes(2);
    expect(h.warn.mock.calls).toEqual(Array(3).fill(['Live listener failed for NSE:TEST: TypeError']));
  });

  it('returns null when the lease is refused', async () => {
    const h = harness();
    h.data.acquire.mockRejectedValue(new Error('refused'));
    await expect(h.watch()).resolves.toBeNull();
    expect(h.listeners.size).toBe(0);
    expect(h.data.release).not.toHaveBeenCalled();
    expect(h.warn).toHaveBeenCalledTimes(1);
  });

  it('returns null when the symbol does not resolve', async () => {
    const h = harness(null);
    await expect(h.watch()).resolves.toBeNull();
    expect(h.data.acquire).not.toHaveBeenCalled();
  });
});
