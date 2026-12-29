import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AlertChange } from '../application/index';
import { TickWatcherLifecycle } from './tick-watcher.lifecycle';

function setup() {
  const listeners: ((change: AlertChange) => void | Promise<void>)[] = [];
  const watcher = {
    start: vi.fn(() => Promise.resolve()), reload: vi.fn(() => Promise.resolve()), stop: vi.fn(() => Promise.resolve()),
    changed: vi.fn<(change: AlertChange) => Promise<void>>(() => Promise.resolve()),
  };
  const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  const lifecycle = new TickWatcherLifecycle(watcher,
    { subscribe: listener => { listeners.push(listener); } }, { onChange: listener => { listeners.push(listener); } });
  return { lifecycle, watcher, listeners, warn };
}
const change = { userId: 'u1', alertId: 'a1' };

describe('TickWatcherLifecycle', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it('starts the watcher, feeds it local and published changes, and stops it', async () => {
    const { lifecycle, watcher, listeners } = setup();
    lifecycle.onModuleInit();
    expect(watcher.start).toHaveBeenCalledOnce();
    expect(listeners).toHaveLength(2);
    for (const listener of listeners) await listener(change);
    expect(watcher.changed.mock.calls).toEqual([[change], [change]]);
    await lifecycle.onModuleDestroy();
    expect(watcher.stop).toHaveBeenCalledOnce();
  });

  it('holds a local change until the watcher has applied it', async () => {
    const { lifecycle, watcher, listeners } = setup();
    let applied = false;
    watcher.changed.mockImplementation(() => new Promise<void>(resolve => { setImmediate(() => { applied = true; resolve(); }); }));
    lifecycle.onModuleInit();
    await listeners[0]?.(change);
    expect(applied).toBe(true);
  });

  it('only warns when starting, reloading or a change fails', async () => {
    const { lifecycle, watcher, listeners, warn } = setup();
    watcher.start.mockRejectedValue(new Error('no database'));
    watcher.changed.mockRejectedValue(new Error('no lease'));
    watcher.reload.mockRejectedValue(new Error('no rows'));
    lifecycle.onModuleInit();
    await listeners[0]?.(change);
    await lifecycle.reload();
    await vi.waitFor(() => { expect(warn).toHaveBeenCalledTimes(3); });
    expect(warn.mock.calls.map(([m]) => String(m)).join()).toMatch(/no database.*no lease.*no rows/);
  });
});
