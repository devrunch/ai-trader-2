import type { Redis } from 'ioredis';
import { Logger } from '@nestjs/common';
import { z } from 'zod';
import { redisCall, subscribeJson } from '../../../shared/redis';
import type { AlertChange, AlertChanges } from '../application/index';

const CHANNEL = 'user-alerts:changes';
const changeMessage = z.strictObject({ userId: z.string().min(1), alertId: z.string().min(1) });

export class RedisAlertChanges implements AlertChanges {
  private subscriber: Redis | undefined;
  private readonly warn: (message: string) => void;
  constructor(private readonly redis: Redis, warn?: (message: string) => void) {
    const logger = new Logger(RedisAlertChanges.name);
    this.warn = warn ?? (message => { logger.warn(message); });
  }

  async publish(change: AlertChange): Promise<void> {
    await redisCall('Alert changes', () => this.redis.publish(CHANNEL, JSON.stringify(change)));
  }

  subscribe(listener: (change: AlertChange) => void): void {
    this.subscriber = subscribeJson(this.redis, { channel: CHANNEL, schema: changeMessage, label: 'Alert change', warn: this.warn }, listener);
  }

  onModuleDestroy(): void { this.subscriber?.disconnect(); }
}
