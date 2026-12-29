import type { NotificationDto } from '@aitrader/contracts';
import type { DeliveryResult } from './email-reports';

type NotificationKind = NotificationDto['kind'];
export interface NewNotification { userId: string; kind: NotificationKind; title: string; body?: string | null; link?: { threadId?: string; symbol?: string } | null;
  /** A REPORT the user should also get by email when they opted in. */ email?: boolean;
  /** A user's own alert to email as well; needs no report opt-in. */ emailAlert?: { alertId: string } }
/** Delivers a report or an alert by email. */
export interface ReportDelivery {
  deliver(userId: string, title: string, body: string | null): Promise<unknown>;
  deliverAlert(alertId: string, userId: string, title: string, body: string | null): Promise<DeliveryResult>;
}
export interface NotificationStore {
  insert(row: NewNotification & { id: string }): Promise<void>;
  list(userId: string, limit: number): Promise<NotificationDto[]>;
  unread(userId: string): Promise<number>;
  markRead(userId: string, ids: string[] | null): Promise<void>;
}

/**
 * In-app notifications (owner decision 2026-11-11: in-app first, no Telegram yet). Writing one never throws:
 * a failed notification must not break the fill or the task that raised it.
 */
export class Notifications {
  constructor(private readonly store: NotificationStore, private readonly env: { id: () => string; warn: (message: string) => void }, private readonly email: ReportDelivery | null = null) {}

  /** The new id, or null when it was not saved. */
  async notify(n: NewNotification): Promise<string | null> {
    const id = this.env.id();
    const title = n.title.slice(0, 200);
    const body = n.body?.slice(0, 2000) ?? null;
    const failed = (what: string) => (error: unknown): null => { this.env.warn(`${what} (${error instanceof Error ? error.name : 'unknown'}): ${n.title}`); return null; };
    const saved = await this.store.insert({ userId: n.userId, kind: n.kind, ...(n.link === undefined ? {} : { link: n.link }), title, body, id })
      .then(() => id, failed('notification not saved'));
    if (n.email && this.email) await this.email.deliver(n.userId, title, body).catch(failed('report email failed'));
    // Not awaited: a slow mail server must not hold up the push or later alerts.
    if (n.emailAlert && this.email) void this.email.deliverAlert(n.emailAlert.alertId, n.userId, title, body)
      .then(result => { if (result !== 'sent') this.env.warn(`alert email not sent (${result}): ${n.title}`); }, failed('alert email failed'));
    return saved;
  }

  async list(userId: string, limit = 50): Promise<{ items: NotificationDto[]; unread: number }> {
    const [items, unread] = await Promise.all([this.store.list(userId, limit), this.store.unread(userId)]);
    return { items, unread };
  }

  markRead(userId: string, ids?: string[]): Promise<void> { return this.store.markRead(userId, ids ?? null); }
}

const price = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export interface FillEvent { userId: string; instrumentId: string; side: 'buy' | 'sell'; quantity: number; price: number; realised: number; clientOrderId: string;
  /** The reason the order's author gave (the assistant always gives one when it closes a position). */
  note: string | null }

/** One line a trader reads at a glance: what filled and why, and the realised P&L when it closed something. */
export function describeFill(e: FillEvent): { title: string; body: string | null } {
  const why = e.clientOrderId.endsWith('#sl') ? 'Stop hit' : e.clientOrderId.endsWith('#tp') ? 'Target hit'
    : e.clientOrderId.startsWith('squareoff#') ? 'Intraday square-off (MIS closes at 15:20 IST)' : e.clientOrderId.startsWith('agent-') ? 'Assistant order filled' : 'Order filled';
  const title = `${why}: ${e.side === 'buy' ? 'bought' : 'sold'} ${String(e.quantity)} ${e.instrumentId} at ${price.format(e.price)}`;
  const pnl = e.realised === 0 ? null : `Realised P&L ${e.realised > 0 ? '+' : '−'}${price.format(Math.abs(e.realised))} (paper)`;
  const body = [e.note ? `Why: ${e.note}.` : null, pnl].filter(Boolean).join(' ') || null;
  return { title, body };
}
