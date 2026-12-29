import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { Redis } from 'ioredis';
import { RedisAlertChanges } from './redis-alert-changes';

const change = { userId: 'u1', alertId: 'a' };

function harness() {
  const subscriber = Object.assign(new EventEmitter(), { status: 'ready', subscribe: vi.fn().mockResolvedValue(1), connect: vi.fn().mockResolvedValue(undefined), disconnect: vi.fn() });
  const redis = new Redis({ lazyConnect: true });
  const publish = vi.spyOn(redis, 'publish').mockResolvedValue(1);
  vi.spyOn(redis, 'duplicate').mockReturnValue(subscriber as unknown as Redis);
  const warn = vi.fn();
  return { changes: new RedisAlertChanges(redis, warn), publish, subscriber, warn };
}

describe('RedisAlertChanges', () => {
  it('publishes on user-alerts:changes and hands incoming changes to the subscriber', async () => {
    const h = harness();
    const listener = vi.fn();
    h.changes.subscribe(listener);
    await h.changes.publish(change);
    expect(h.publish).toHaveBeenCalledWith('user-alerts:changes', JSON.stringify(change));
    h.subscriber.emit('message', 'user-alerts:changes', JSON.stringify(change));
    expect(listener.mock.calls).toEqual([[change]]);
  });

  it('drops a malformed message with a warning', () => {
    const h = harness();
    const listener = vi.fn();
    h.changes.subscribe(listener);
    h.subscriber.emit('message', 'user-alerts:changes', '{');
    h.subscriber.emit('message', 'user-alerts:changes', JSON.stringify({ userId: 'u1' }));
    expect(listener).not.toHaveBeenCalled();
    expect(h.warn).toHaveBeenCalledTimes(2);
  });

  it('subscribes on every ready', () => {
    const h = harness();
    h.changes.subscribe(vi.fn());
    h.subscriber.emit('ready');
    expect(h.subscriber.subscribe.mock.calls).toEqual([['user-alerts:changes'], ['user-alerts:changes']]);
  });

  it('rejects with UNAVAILABLE when Redis cannot publish', async () => {
    const h = harness();
    h.publish.mockRejectedValue(new Error('down'));
    await expect(h.changes.publish(change)).rejects.toMatchObject({ name: 'UnavailableError' });
  });

  it('disconnects its subscriber on shutdown', () => {
    const h = harness();
    h.changes.subscribe(vi.fn());
    h.changes.onModuleDestroy();
    expect(h.subscriber.disconnect).toHaveBeenCalled();
  });
});
