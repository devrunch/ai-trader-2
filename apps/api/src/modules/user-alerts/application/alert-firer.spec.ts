import { AlertPushSchema, type AlertCondition } from '@aitrader/contracts';
import { describe, expect, it, vi } from 'vitest';
import { Notifications } from '../../notifications/application/index';
import type { Alert } from '../domain/alert';
import { AlertFirer } from './alert-firer';
import type { AlertPushPort, FireStore } from './ports';

const NOW = Date.parse('2026-11-16T05:00:00.000Z');
const ALERT_ID = '00000000-0000-4000-8000-000000000001';
const FIRE_ID = '00000000-0000-4000-8000-000000000002';
const NOTIFICATION_ID = '00000000-0000-4000-8000-000000000003';

const alert = (over: Partial<Alert> = {}): Alert => ({
  id: ALERT_ID, userId: 'u1', condition: { kind: 'price-cross', symbol: 'NSE:A', direction: 'up', level: 100, interval: '15' },
  frequency: 'once', expiry: '30d', note: 'Breakout', channels: { sound: true, email: false }, state: 'fired', eval: {}, waiting: false,
  lastError: null, fireCount: 1, lastFiredAt: NOW, lastCheckedAt: NOW, expiresAt: NOW + 86_400_000, createdAt: NOW, updatedAt: NOW, ...over,
});
const fire = { key: 'k1', value: 101, barTime: 1000, text: 'NSE:A 15m crosses above 100, 101' };
const live = { caughtUp: false };

function setup() {
  const seen = new Set<string>();
  const insert = vi.fn<FireStore['insert']>(f => {
    const key = `${f.alertId} ${f.fireKey}`;
    const fresh = !seen.has(key);
    seen.add(key);
    return Promise.resolve(fresh);
  });
  const notify = vi.fn(() => Promise.resolve<string | null>(NOTIFICATION_ID));
  const push = vi.fn<AlertPushPort['push']>(() => Promise.resolve());
  const warn = vi.fn();
  const firer = new AlertFirer({ insert }, { notify }, { push }, { id: () => FIRE_ID, clock: () => NOW, warn });
  return { firer, insert, notify, push, warn };
}

describe('AlertFirer', () => {
  it('records the fire, notifies, then pushes', async () => {
    const { firer, insert, notify, push } = setup();
    await expect(firer.fire(alert(), fire, { caughtUp: true })).resolves.toBe(true);
    expect(insert).toHaveBeenCalledWith({
      id: FIRE_ID, userId: 'u1', alertId: ALERT_ID, fireKey: 'k1', firedAt: NOW, title: fire.text, body: 'Breakout',
      symbol: 'NSE:A', interval: '15', barTime: 1000, value: 101, caughtUp: true,
    });
    expect(notify).toHaveBeenCalledWith({ userId: 'u1', kind: 'alert', title: fire.text, body: 'Breakout', link: { symbol: 'NSE:A' } });
    const payload = {
      notificationId: NOTIFICATION_ID, alertId: ALERT_ID, fireId: FIRE_ID, title: fire.text, body: 'Breakout', symbol: 'NSE:A', interval: '15', sound: true,
    };
    expect(push).toHaveBeenCalledWith('u1', payload);
    expect(AlertPushSchema.parse(payload)).toEqual(payload);
    expect(insert.mock.invocationCallOrder[0]).toBeLessThan(notify.mock.invocationCallOrder[0] ?? 0);
    expect(notify.mock.invocationCallOrder[0]).toBeLessThan(push.mock.invocationCallOrder[0] ?? 0);
  });

  it('delivers once when the same fire key arrives twice', async () => {
    const { firer, notify, push } = setup();
    await expect(firer.fire(alert(), fire, live)).resolves.toBe(true);
    await expect(firer.fire(alert(), fire, live)).resolves.toBe(false);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledTimes(1);
  });

  it('pushes with sound only when the alert asked for it, and emails only when it asked for that', async () => {
    const { firer, notify, push } = setup();
    await firer.fire(alert({ channels: { sound: false, email: true } }), fire, live);
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ emailAlert: { alertId: alert().id } }));
    expect(push).toHaveBeenCalledWith('u1', expect.objectContaining({ sound: false }));
  });

  it('has no symbol, interval or link when the condition names none', async () => {
    const condition: AlertCondition = { kind: 'news', markets: ['india'], symbols: [], keywords: ['rupee'], minImpact: 'high' };
    const { firer, insert, notify } = setup();
    await firer.fire(alert({ condition, note: null }), fire, live);
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({ symbol: null, interval: null, body: null }));
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ link: null, body: null }));
  });

  it('returns and pushes while the alert email is still pending', async () => {
    const { insert, push, warn } = setup();
    const store = { insert: vi.fn(() => Promise.resolve()), list: vi.fn(), unread: vi.fn(), markRead: vi.fn() };
    const deliverAlert = vi.fn(() => new Promise<never>(() => undefined));
    const notifications = new Notifications(store, { id: () => NOTIFICATION_ID, warn }, { deliver: vi.fn(), deliverAlert });
    await expect(notifications.notify({ userId: 'u1', kind: 'alert', title: 't', emailAlert: { alertId: 'a' } })).resolves.toBe(NOTIFICATION_ID);
    const firer = new AlertFirer({ insert }, notifications, { push }, { id: () => FIRE_ID, clock: () => NOW, warn });
    await expect(firer.fire(alert({ channels: { sound: true, email: true } }), fire, live)).resolves.toBe(true);
    expect(push).toHaveBeenCalledWith('u1', expect.objectContaining({ notificationId: NOTIFICATION_ID }));
    expect(deliverAlert).toHaveBeenCalledTimes(2);
  }, 2000);

  it('still saves the fire when the push fails', async () => {
    const { firer, insert, push, warn } = setup();
    push.mockRejectedValue(new Error('socket down'));
    await expect(firer.fire(alert(), fire, live)).resolves.toBe(true);
    expect(insert).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(`alert ${ALERT_ID} push failed: socket down`);
  });

  it('still pushes, without a notification id, when the notification fails', async () => {
    const { firer, notify, push, warn } = setup();
    notify.mockRejectedValue(new Error('db down'));
    await expect(firer.fire(alert(), fire, live)).resolves.toBe(true);
    expect(push).toHaveBeenCalledWith('u1', expect.objectContaining({ notificationId: null }));
    expect(warn).toHaveBeenCalledWith(`alert ${ALERT_ID} notification failed: db down`);
  });

  it('throws, delivering nothing, when the fire row cannot be recorded', async () => {
    const { firer, insert, notify, push } = setup();
    insert.mockRejectedValue(new Error('db down'));
    await expect(firer.fire(alert(), fire, live)).rejects.toThrow('db down');
    expect(notify).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
  });
});
