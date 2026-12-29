import type { AlertPush } from '@aitrader/contracts';
import type { UserPushBus } from './ports/user-push-bus';

/** Reaches a user's sockets whichever API instance holds them. Best effort: a socket that is offline misses it. */
export class UserPush {
  constructor(private readonly bus: UserPushBus) {}

  push(userId: string, event: 'alert', payload: AlertPush): Promise<void> {
    return this.bus.publish({ userId, event, payload });
  }
}
