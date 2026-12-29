import { describe, expect, it, vi } from 'vitest';
import { describeFill, Notifications } from './notifications';

const fill = { userId: 'u1', instrumentId: 'NSE:RELIANCE', side: 'sell' as const, quantity: 5, price: 1323, realised: -52, clientOrderId: 'agent-abc#sl', note: null };

describe('notifications', () => {
  it('describes fills by what caused them, with realised P&L when something closed', () => {
    expect(describeFill(fill)).toEqual({ title: 'Stop hit: sold 5 NSE:RELIANCE at 1,323.00', body: 'Realised P&L −52.00 (paper)' });
    expect(describeFill({ ...fill, clientOrderId: 'web-1#tp', realised: 98 }).title).toMatch(/^Target hit/);
    expect(describeFill({ ...fill, clientOrderId: 'squareoff#x' }).title).toMatch(/^Intraday square-off \(MIS closes at 15:20 IST\)/);
    expect(describeFill({ ...fill, side: 'buy', clientOrderId: 'agent-abc-1', realised: 0 })).toEqual({ title: 'Assistant order filled: bought 5 NSE:RELIANCE at 1,323.00', body: null });
    expect(describeFill({ ...fill, side: 'buy', clientOrderId: 'agent-abc-2', note: 'Broke back below VWAP' })).toEqual({ title: 'Assistant order filled: bought 5 NSE:RELIANCE at 1,323.00',
      body: 'Why: Broke back below VWAP. Realised P&L −52.00 (paper)' });
  });

  it('a failed write is logged, never thrown', async () => {
    const warn = vi.fn();
    const store = { insert: vi.fn().mockRejectedValue(new Error('db down')), list: vi.fn(), unread: vi.fn(), markRead: vi.fn() };
    await expect(new Notifications(store, { id: () => 'n1', warn }).notify({ userId: 'u1', kind: 'fill', title: 'x' })).resolves.toBeNull();
    expect(warn).toHaveBeenCalledWith('notification not saved (Error): x');
  });

  it('emails a REPORT only when flagged, and a failing mail never breaks the notification', async () => {
    const store = { insert: vi.fn().mockResolvedValue(undefined), list: vi.fn(), unread: vi.fn(), markRead: vi.fn() };
    const deliver = vi.fn().mockResolvedValue('sent');
    const notifications = new Notifications(store, { id: () => 'n1', warn: vi.fn() }, { deliver, deliverAlert: vi.fn() });
    await notifications.notify({ userId: 'u1', kind: 'task', title: 'plain' });
    expect(deliver).not.toHaveBeenCalled();
    await notifications.notify({ userId: 'u1', kind: 'task', title: 'Watch: INR', body: 'Rupee fell', email: true });
    expect(deliver).toHaveBeenCalledWith('u1', 'Watch: INR', 'Rupee fell');
    expect(store.insert).toHaveBeenCalledTimes(2);
    const warn = vi.fn();
    await expect(new Notifications(store, { id: () => 'n2', warn }, { deliver: () => Promise.reject(new Error('smtp')), deliverAlert: vi.fn() }).notify({ userId: 'u1', kind: 'task', title: 'x', email: true })).resolves.toBe('n2');
    expect(warn).toHaveBeenCalledWith('report email failed (Error): x');
  });

  it('returns the new id and emails an alert only when flagged, even if that mail fails', async () => {
    const store = { insert: vi.fn().mockResolvedValue(undefined), list: vi.fn(), unread: vi.fn(), markRead: vi.fn() };
    const deliver = vi.fn();
    const deliverAlert = vi.fn().mockResolvedValue('sent');
    const notifications = new Notifications(store, { id: () => 'n1', warn: vi.fn() }, { deliver, deliverAlert });
    await expect(notifications.notify({ userId: 'u1', kind: 'alert', title: 'quiet' })).resolves.toBe('n1');
    expect(deliverAlert).not.toHaveBeenCalled();
    await notifications.notify({ userId: 'u1', kind: 'alert', title: 'NSE:A crosses 100', body: 'Breakout', emailAlert: { alertId: 'al1' } });
    expect(deliverAlert).toHaveBeenCalledWith('al1', 'u1', 'NSE:A crosses 100', 'Breakout');
    expect(deliver).not.toHaveBeenCalled();
    const warn = vi.fn();
    const failing = new Notifications(store, { id: () => 'n2', warn }, { deliver, deliverAlert: () => Promise.reject(new Error('smtp')) });
    await expect(failing.notify({ userId: 'u1', kind: 'alert', title: 'x', emailAlert: { alertId: 'al1' } })).resolves.toBe('n2');
    expect(warn).toHaveBeenCalledWith('alert email failed (Error): x');
  });

  it('logs an alert email that was not sent', async () => {
    const store = { insert: vi.fn().mockResolvedValue(undefined), list: vi.fn(), unread: vi.fn(), markRead: vi.fn() };
    const warn = vi.fn();
    const deliverAlert = vi.fn().mockResolvedValueOnce('no-address').mockResolvedValueOnce('sent');
    const notifications = new Notifications(store, { id: () => 'n1', warn }, { deliver: vi.fn(), deliverAlert });
    await notifications.notify({ userId: 'u1', kind: 'alert', title: 'x', emailAlert: { alertId: 'al1' } });
    await notifications.notify({ userId: 'u1', kind: 'alert', title: 'y', emailAlert: { alertId: 'al1' } });
    await vi.waitFor(() => { expect(warn).toHaveBeenCalledWith('alert email not sent (no-address): x'); });
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
