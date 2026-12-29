import type { AlertPush } from '@aitrader/contracts';

export interface UserPushMessage { userId: string; event: 'alert'; payload: AlertPush }
export interface UserPushBus { publish(message: UserPushMessage): Promise<void> }
