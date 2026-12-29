import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { Redis } from 'ioredis';
import { RedisUserPush } from './redis-user-push';

const id = '7d9f0a2e-0000-4000-8000-000000000001';
const message = { userId: 'user-1', event: 'alert' as const,
  payload: { notificationId: null, alertId: id, fireId: id, title: 'T', body: null, symbol: null, interval: null, sound: true } };

function harness() {
  const subscriber = Object.assign(new EventEmitter(), { status: 'ready', subscribe: vi.fn().mockResolvedValue(1), disconnect: vi.fn() });
  const redis = new Redis({ lazyConnect: true });
  const publish = vi.spyOn(redis, 'publish').mockResolvedValue(1);
  vi.spyOn(redis, 'duplicate').mockReturnValue(subscriber as unknown as Redis);
  const warn = vi.fn();
  const push = new RedisUserPush(redis, warn);
  return { push, publish, subscriber, warn };
}

describe('RedisUserPush', () => {
  it('publishes on user:push and hands incoming messages to the subscriber', async () => {
    const h = harness();
    const listener = vi.fn();
    h.push.subscribe(listener);
    await h.push.publish(message);
    expect(h.publish).toHaveBeenCalledWith('user:push', JSON.stringify(message));
    expect(h.subscriber.subscribe).toHaveBeenCalledWith('user:push');
    h.subscriber.emit('message', 'user:push', JSON.stringify(message));
    expect(listener.mock.calls).toEqual([[message]]);
  });

  it('drops a malformed push message with a warning', () => {
    const h = harness();
    const listener = vi.fn();
    h.push.subscribe(listener);
    h.subscriber.emit('message', 'user:push', '{');
    h.subscriber.emit('message', 'user:push', JSON.stringify({ ...message, event: 'other' }));
    expect(listener).not.toHaveBeenCalled();
    expect(h.warn).toHaveBeenCalledTimes(2);
  });

  it('rejects with UNAVAILABLE when Redis cannot publish', async () => {
    const h = harness();
    h.publish.mockRejectedValue(new Error('down'));
    await expect(h.push.publish(message)).rejects.toMatchObject({ name: 'UnavailableError' });
  });

  it('disconnects its subscriber on shutdown', () => {
    const h = harness();
    h.push.subscribe(vi.fn());
    h.push.onModuleDestroy();
    expect(h.subscriber.disconnect).toHaveBeenCalled();
  });
});
