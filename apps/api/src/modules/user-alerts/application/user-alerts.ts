import { ALERT_STATES, type AlertState, type UserAlert, type UserAlertBulk, type UserAlertCreate, type UserAlertFires, type UserAlertList, type UserAlertUpdate } from '@aitrader/contracts';
import { ConflictError, messageOf, NotFoundError, ValidationError } from '../../../shared/errors';
import type { Alert } from '../domain/alert';
import { describeCondition } from '../domain/describe';
import { EXPIRY_MS, isTickCondition, MAX_ACTIVE_PER_USER } from '../domain/limits';
import { arm } from './arm';
import type { AlertChange, AlertChanges, AlertStore, FireStore, PriceReader, TickPaths } from './ports';

interface UserAlertsEnv {
  clock: () => number; id: () => string; warn: (message: string) => void;
  tickSymbolsPerUser: number; evaluatorStale: () => boolean;
}
type AlertChangeListener = (change: AlertChange) => void | Promise<void>;

const iso = (ms: number): string => new Date(ms).toISOString();
const isExpired = (alert: Alert, now: number): boolean => alert.state === 'expired' || now >= alert.expiresAt;

/** Judged afresh, keeping only the reported ids; `lastCheckedAt` keeps the catch-up replay out of the time it was off. */
const rearmed = (alert: Alert, now: number): Alert => ({
  ...alert, state: 'active', eval: alert.eval.seen ? { seen: alert.eval.seen } : {}, waiting: false, lastError: null, lastCheckedAt: now, updatedAt: now,
});

/** The alert after a pause or resume, or null when the action does not apply to it. */
function switched(alert: Alert, state: 'active' | 'paused', now: number): Alert | null {
  if (state === 'paused') return alert.state === 'active' ? { ...alert, state, updatedAt: now } : null;
  return alert.state === 'active' || isExpired(alert, now) ? null : rearmed(alert, now);
}

/** A user's own alerts and their fire log. */
export class UserAlerts {
  private readonly listeners: AlertChangeListener[] = [];
  private readonly queues = new Map<string, Promise<void>>();

  constructor(
    private readonly store: AlertStore,
    private readonly fireLog: FireStore,
    private readonly changes: AlertChanges,
    private readonly tickPaths: TickPaths,
    private readonly prices: PriceReader,
    private readonly env: UserAlertsEnv,
  ) {}

  onChange(listener: AlertChangeListener): void {
    this.listeners.push(listener);
  }

  create(userId: string, input: UserAlertCreate): Promise<UserAlert> {
    const { condition, frequency, expiry, note, channels } = input;
    const now = this.env.clock();
    return this.add({
      id: this.env.id(), userId, condition, frequency, expiry, note: note || null, channels, state: 'active', eval: {},
      waiting: false, lastError: null, fireCount: 0, lastFiredAt: null, lastCheckedAt: null,
      expiresAt: now + EXPIRY_MS[expiry], createdAt: now, updatedAt: now,
    });
  }

  async copy(userId: string, id: string): Promise<UserAlert> {
    const { condition, frequency, expiry, note, channels } = await this.find(userId, id);
    return this.create(userId, { condition, frequency, expiry, note: note ?? undefined, channels });
  }

  /** Re-arms the alert, reviving a fired or expired one; a paused alert stays paused. */
  async update(userId: string, id: string, input: UserAlertUpdate): Promise<UserAlert> {
    const next = await this.serialised(userId, async () => {
      const current = await this.find(userId, id);
      const state = current.state === 'paused' ? 'paused' : 'active';
      if (state === 'active' && current.state !== 'active') await this.ensureRoom(userId, 1);
      const now = this.env.clock();
      const { condition, frequency, expiry, note, channels } = input;
      const alert = await this.armed({
        ...rearmed(current, now), state, condition, frequency, expiry, note: note || null, channels, expiresAt: now + EXPIRY_MS[expiry],
      });
      await this.store.saveUser(alert, true);
      return alert;
    });
    await this.announce({ userId, alertId: id });
    return this.toDto(next);
  }

  async setState(userId: string, id: string, state: 'active' | 'paused'): Promise<UserAlert> {
    const { alert, changed } = await this.serialised(userId, async () => {
      const current = await this.find(userId, id);
      const now = this.env.clock();
      if (state === 'active' && current.state !== 'active' && isExpired(current, now)) {
        throw new ValidationError('This alert has expired. Edit it to start it again.');
      }
      const next = switched(current, state, now);
      if (!next) return { alert: current, changed: false };
      if (state === 'active') await this.ensureRoom(userId, 1);
      const alert = state === 'active' ? await this.armed(next) : next;
      await this.store.saveUser(alert, state === 'active');
      return { alert, changed: true };
    });
    if (changed) await this.announce({ userId, alertId: id });
    return this.toDto(alert);
  }

  async remove(userId: string, ids: string[]): Promise<void> {
    const found = (await this.store.list(userId)).filter(a => ids.includes(a.id)).map(a => a.id);
    if (found.length === 0) throw new NotFoundError('Alert not found');
    await this.store.softDelete(userId, found);
    for (const alertId of found) await this.announce({ userId, alertId });
  }

  /** Alerts the action does not apply to are skipped, so a mixed selection still goes through. */
  async bulk(userId: string, body: UserAlertBulk): Promise<void> {
    if (body.action === 'delete') return this.remove(userId, body.ids);
    const state = body.action === 'pause' ? 'paused' : 'active';
    const changed = await this.serialised(userId, async () => {
      const now = this.env.clock();
      const next = (await this.store.list(userId))
        .filter(a => body.ids.includes(a.id))
        .flatMap(a => switched(a, state, now) ?? []);
      if (state === 'active') await this.ensureRoom(userId, next.length);
      const resumed = state === 'active';
      for (const alert of resumed ? await arm(next, this.prices, this.env.warn) : next) await this.store.saveUser(alert, resumed);
      return next;
    });
    for (const alert of changed) await this.announce({ userId, alertId: alert.id });
  }

  async list(userId: string): Promise<UserAlertList> {
    const alerts = await this.store.list(userId);
    const counts: Record<AlertState, number> = { active: 0, paused: 0, fired: 0, expired: 0 };
    for (const state of ALERT_STATES) counts[state] = alerts.filter(a => a.state === state).length;
    const { evaluatorStale, tickSymbolsPerUser } = this.env;
    return { items: alerts.map(a => this.toDto(a)), counts, evaluatorStale: evaluatorStale(), tickSymbolsPerUser };
  }

  async fires(userId: string, opts: { alertId?: string; symbol?: string; limit: number }): Promise<UserAlertFires> {
    const [items, unseen] = await Promise.all([this.fireLog.list(userId, opts), this.fireLog.unseen(userId)]);
    return { items, unseen };
  }

  markSeen(userId: string): Promise<void> {
    return this.fireLog.markSeen(userId);
  }

  private async find(userId: string, id: string): Promise<Alert> {
    const alert = await this.store.get(userId, id);
    if (!alert) throw new NotFoundError('Alert not found');
    return alert;
  }

  private async ensureRoom(userId: string, adding: number): Promise<void> {
    if (adding > 0 && await this.store.countActive(userId) + adding > MAX_ACTIVE_PER_USER) {
      throw new ConflictError(`At most ${String(MAX_ACTIVE_PER_USER)} active alerts.`, { reason: 'LIMIT' });
    }
  }

  /** One user's cap checks and writes run one at a time, so parallel requests cannot pass the cap (one API instance). */
  private serialised<T>(userId: string, work: () => Promise<T>): Promise<T> {
    const run = (this.queues.get(userId) ?? Promise.resolve()).then(work);
    const settled = (): void => { if (this.queues.get(userId) === tail) this.queues.delete(userId); };
    const tail: Promise<void> = run.then(settled, settled);
    this.queues.set(userId, tail);
    return run;
  }

  private async armed(alert: Alert): Promise<Alert> {
    const [armed = alert] = await arm([alert], this.prices, this.env.warn);
    return armed;
  }

  private async add(draft: Alert): Promise<UserAlert> {
    const alert = await this.armed(draft);
    await this.serialised(alert.userId, async () => {
      await this.ensureRoom(alert.userId, 1);
      await this.store.insert(alert);
    });
    await this.announce({ userId: alert.userId, alertId: alert.id });
    return this.toDto(alert);
  }

  /** The write already succeeded, so a failed announcement is only logged. */
  private async announce(change: AlertChange): Promise<void> {
    const targets: AlertChangeListener[] = [c => this.changes.publish(c), ...this.listeners];
    for (const notify of targets) {
      try {
        await notify(change);
      } catch (error) {
        this.env.warn(`alert ${change.alertId} change not delivered: ${messageOf(error)}`);
      }
    }
  }

  private toDto(a: Alert): UserAlert {
    return {
      id: a.id, title: describeCondition(a.condition), condition: a.condition, frequency: a.frequency, expiry: a.expiry, note: a.note,
      channels: a.channels, state: a.state, path: isTickCondition(a.condition) ? this.tickPaths.pathOf(a.id) : 'minute',
      overCap: this.tickPaths.overCap(a.id), waiting: a.waiting, lastError: a.lastError, fireCount: a.fireCount,
      lastFiredAt: a.lastFiredAt === null ? null : iso(a.lastFiredAt), expiresAt: iso(a.expiresAt), createdAt: iso(a.createdAt),
    };
  }
}
