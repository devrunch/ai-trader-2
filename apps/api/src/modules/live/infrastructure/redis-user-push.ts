import type { Redis } from 'ioredis';
import { Logger } from '@nestjs/common';
import { AlertPushSchema } from '@aitrader/contracts';
import { z } from 'zod';
import { redisCall } from '../../../shared/redis';
import type { UserPushBus, UserPushMessage } from '../application/ports/user-push-bus';

const CHANNEL = 'user:push';
const pushMessage = z.strictObject({ userId: z.string().min(1), event: z.literal('alert'), payload: AlertPushSchema });

export class RedisUserPush implements UserPushBus {
  private subscriber: Redis | undefined;
  private readonly warn: (message: string) => void;
  constructor(private readonly redis: Redis, warn?: (message: string) => void) {
    const logger = new Logger(RedisUserPush.name);
    this.warn = warn ?? (message => { logger.warn(message); });
  }

  async publish(message: UserPushMessage): Promise<void> {
    await redisCall('User push', () => this.redis.publish(CHANNEL, JSON.stringify(message)));
  }

  /** Needs its own connection: a subscribed Redis client cannot run other commands. */
  subscribe(listener: (message: UserPushMessage) => void): void {
    const subscriber = this.redis.duplicate();
    this.subscriber = subscriber;
    const failed = (error: unknown): void => { this.warn(`User push subscriber unavailable: ${errorName(error)}`); };
    const start = (): void => { void subscriber.subscribe(CHANNEL).catch(failed); };
    subscriber.on('error', failed);
    subscriber.on('message', (_channel, raw) => { this.received(raw, listener); });
    // Every ready, not just the first: ioredis only restores channels that were already subscribed.
    subscriber.on('ready', start);
    if (subscriber.status === 'ready') start();
    else if (subscriber.status === 'wait') void subscriber.connect().catch(failed);
  }

  onModuleDestroy(): void { this.subscriber?.disconnect(); }

  private received(raw: string, listener: (message: UserPushMessage) => void): void {
    let decoded: unknown;
    try { decoded = JSON.parse(raw); } catch { this.warn('Malformed user push message: SyntaxError'); return; }
    const parsed = pushMessage.safeParse(decoded);
    if (!parsed.success) { this.warn('Malformed user push message: ZodError'); return; }
    listener(parsed.data);
  }
}

function errorName(error: unknown): string { return error instanceof Error ? error.name : 'UnknownError'; }
