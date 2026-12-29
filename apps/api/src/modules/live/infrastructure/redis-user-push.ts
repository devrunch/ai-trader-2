import type { Redis } from 'ioredis';
import { Logger } from '@nestjs/common';
import { AlertPushSchema } from '@aitrader/contracts';
import { z } from 'zod';
import { redisCall, subscribeJson } from '../../../shared/redis';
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

  subscribe(listener: (message: UserPushMessage) => void): void {
    this.subscriber = subscribeJson(this.redis, { channel: CHANNEL, schema: pushMessage, label: 'User push', warn: this.warn }, listener);
  }

  onModuleDestroy(): void { this.subscriber?.disconnect(); }
}
