import { Logger } from '@nestjs/common';
import { ALERT_EXPIRIES, ALERT_FREQUENCIES, ALERT_STATES, AlertConditionSchema } from '@aitrader/contracts';
import { withTimeout } from '@aitrader/resilience';
import { and, asc, count, desc, eq, inArray, isNull, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import type { Database } from '../../../shared/database';
import { userAlerts } from '../../../shared/database/schema';
import type { AlertStore } from '../application/index';
import type { Alert } from '../domain/alert';

const DB_TIMEOUT_MS = 5000;

const EvalSchema = z.object({
  side: z.enum(['above', 'below', 'at', 'inside', 'outside']).exactOptional(),
  firedBars: z.array(z.number()).exactOptional(),
  divergences: z.array(z.string()).exactOptional(),
  seen: z.array(z.string()).exactOptional(),
  lastValue: z.number().exactOptional(),
});

const RowSchema = z.object({
  id: z.string(), userId: z.string(), condition: AlertConditionSchema, frequency: z.enum(ALERT_FREQUENCIES), expiry: z.enum(ALERT_EXPIRIES),
  note: z.string().nullable(), channels: z.object({ sound: z.boolean(), email: z.boolean() }), state: z.enum(ALERT_STATES), eval: EvalSchema,
  waiting: z.boolean(), lastError: z.string().nullable(), fireCount: z.number(),
});

const iso = (ms: number): string => new Date(ms).toISOString();
const isoOrNull = (ms: number | null): string | null => ms === null ? null : iso(ms);
const msOrNull = (at: string | null): number | null => at === null ? null : Date.parse(at);
const live = (...where: SQL[]): SQL | undefined => and(isNull(userAlerts.deletedAt), ...where);

export class DrizzleAlertStore implements AlertStore {
  private readonly logger = new Logger(DrizzleAlertStore.name);

  constructor(private readonly db: Database, private readonly clock: () => number = Date.now) {}

  async insert(a: Alert): Promise<void> {
    await withTimeout(() => this.db.insert(userAlerts).values({
      ...a, lastFiredAt: isoOrNull(a.lastFiredAt), lastCheckedAt: isoOrNull(a.lastCheckedAt),
      expiresAt: iso(a.expiresAt), createdAt: iso(a.createdAt), updatedAt: iso(a.updatedAt),
    }), DB_TIMEOUT_MS);
  }

  async saveUser(a: Alert): Promise<void> {
    const rearm = Object.keys(a.eval).length === 0 ? { eval: {}, waiting: false, lastError: null } : {};
    await withTimeout(() => this.db.update(userAlerts).set({
      condition: a.condition, frequency: a.frequency, expiry: a.expiry, note: a.note, channels: a.channels, state: a.state, ...rearm,
      expiresAt: iso(a.expiresAt), lastCheckedAt: isoOrNull(a.lastCheckedAt), updatedAt: iso(a.updatedAt),
    }).where(live(eq(userAlerts.id, a.id), eq(userAlerts.userId, a.userId))), DB_TIMEOUT_MS);
  }

  async saveEvaluation(a: Alert, expectedUpdatedAt: number): Promise<boolean> {
    const ended = a.state === 'fired' || a.state === 'expired' ? { state: a.state } : {};
    // Times written by the database carry microseconds, which the alert's epoch milliseconds drop.
    const unchanged = sql`date_trunc('milliseconds', ${userAlerts.updatedAt}) = ${iso(expectedUpdatedAt)}::timestamptz`;
    const rows = await withTimeout(() => this.db.update(userAlerts).set({
      ...ended, eval: a.eval, waiting: a.waiting, lastError: a.lastError, fireCount: a.fireCount,
      lastFiredAt: isoOrNull(a.lastFiredAt), lastCheckedAt: isoOrNull(a.lastCheckedAt),
    }).where(live(eq(userAlerts.id, a.id), unchanged)).returning({ id: userAlerts.id }), DB_TIMEOUT_MS);
    return rows.length > 0;
  }

  async get(userId: string, id: string): Promise<Alert | null> {
    const [alert] = await this.read(live(eq(userAlerts.userId, userId), eq(userAlerts.id, id)));
    return alert ?? null;
  }

  list(userId: string): Promise<Alert[]> {
    return this.read(live(eq(userAlerts.userId, userId)));
  }

  active(): Promise<Alert[]> {
    return this.read(live(eq(userAlerts.state, 'active')));
  }

  async countActive(userId: string): Promise<number> {
    const [row] = await withTimeout(() => this.db.select({ n: count() }).from(userAlerts)
      .where(live(eq(userAlerts.userId, userId), eq(userAlerts.state, 'active'))), DB_TIMEOUT_MS);
    return row?.n ?? 0;
  }

  async softDelete(userId: string, ids: string[]): Promise<number> {
    const rows = await withTimeout(() => this.db.update(userAlerts).set({ deletedAt: iso(this.clock()) })
      .where(live(eq(userAlerts.userId, userId), inArray(userAlerts.id, ids))).returning({ id: userAlerts.id }), DB_TIMEOUT_MS);
    return rows.length;
  }

  private async read(where: SQL | undefined): Promise<Alert[]> {
    const rows = await withTimeout(() => this.db.select().from(userAlerts).where(where)
      .orderBy(desc(userAlerts.createdAt), asc(userAlerts.id)), DB_TIMEOUT_MS);
    return rows.flatMap(row => this.toAlert(row) ?? []);
  }

  /** One unreadable row must not stop every other user's alerts. */
  private toAlert(row: typeof userAlerts.$inferSelect): Alert | null {
    const parsed = RowSchema.safeParse(row);
    if (!parsed.success) {
      this.logger.warn(`alert ${row.id} is unreadable: ${parsed.error.issues.map(i => i.path.join('.')).join(', ')}`);
      return null;
    }
    return {
      ...parsed.data, lastFiredAt: msOrNull(row.lastFiredAt), lastCheckedAt: msOrNull(row.lastCheckedAt),
      expiresAt: Date.parse(row.expiresAt), createdAt: Date.parse(row.createdAt), updatedAt: Date.parse(row.updatedAt),
    };
  }
}
