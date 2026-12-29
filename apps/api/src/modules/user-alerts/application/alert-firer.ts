import type { AlertPush } from '@aitrader/contracts';
import { messageOf } from '../../../shared/errors';
import type { Notifications } from '../../notifications/application/index';
import type { Alert } from '../domain/alert';
import type { AlertPushPort, FireSink, FireStore } from './ports';

interface AlertFirerEnv { id: () => string; clock: () => number; warn: (message: string) => void }

/**
 * Delivers one fire. Throws only when the fire row could not be recorded, so the evaluator's retry
 * never meets a recorded but undelivered fire; later failures are logged.
 */
export class AlertFirer implements FireSink {
  constructor(private readonly fireLog: Pick<FireStore, 'insert'>, private readonly notifications: Pick<Notifications, 'notify'>,
    private readonly pushes: AlertPushPort, private readonly env: AlertFirerEnv) {}

  async fire(alert: Alert, fire: Parameters<FireSink['fire']>[1], opts: { caughtUp: boolean }): Promise<boolean> {
    const { userId, note: body, condition } = alert;
    const symbol = 'symbol' in condition ? condition.symbol : null;
    const interval = 'interval' in condition ? condition.interval ?? null : null;
    const fireId = this.env.id();
    const title = fire.text;
    const fresh = await this.fireLog.insert({
      id: fireId, userId, alertId: alert.id, fireKey: fire.key, firedAt: this.env.clock(), title, body, symbol, interval,
      barTime: fire.barTime, value: fire.value, caughtUp: opts.caughtUp,
    });
    if (!fresh) return false;
    const notificationId = await this.attempt(alert.id, 'notification', () => this.notifications.notify(
      { userId, kind: 'alert', title, body, link: symbol === null ? null : { symbol }, ...(alert.channels.email ? { emailAlert: { alertId: alert.id } } : {}) },
    ));
    await this.attempt(alert.id, 'push', () => this.pushes.push(userId,
      { notificationId, alertId: alert.id, fireId, title, body, symbol, interval, sound: alert.channels.sound } satisfies AlertPush));
    return true;
  }

  private async attempt<T>(alertId: string, step: string, work: () => Promise<T>): Promise<T | null> {
    try {
      return await work();
    } catch (error) {
      this.env.warn(`alert ${alertId} ${step} failed: ${messageOf(error)}`);
      return null;
    }
  }
}
