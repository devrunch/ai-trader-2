import type { Redis } from 'ioredis';
import type { z } from 'zod';

export interface Subscription<T> { channel: string; schema: z.ZodType<T>; label: string; warn: (message: string) => void }

/** JSON messages of one channel on an own connection, since a subscribed client cannot run other commands. */
export function subscribeJson<T>(redis: Redis, { channel, schema, label, warn }: Subscription<T>, listener: (message: T) => void): Redis {
  const subscriber = redis.duplicate();
  const failed = (error: unknown): void => { warn(`${label} subscriber unavailable: ${error instanceof Error ? error.name : 'UnknownError'}`); };
  const start = (): void => { void subscriber.subscribe(channel).catch(failed); };
  subscriber.on('error', failed);
  subscriber.on('message', (_channel, raw: string) => {
    let decoded: unknown;
    try { decoded = JSON.parse(raw); } catch { warn(`Malformed ${label.toLowerCase()} message: SyntaxError`); return; }
    const parsed = schema.safeParse(decoded);
    if (!parsed.success) { warn(`Malformed ${label.toLowerCase()} message: ZodError`); return; }
    listener(parsed.data);
  });
  // Every ready, not just the first: ioredis only restores channels that were already subscribed.
  subscriber.on('ready', start);
  if (subscriber.status === 'ready') start();
  else if (subscriber.status === 'wait') void subscriber.connect().catch(failed);
  return subscriber;
}
