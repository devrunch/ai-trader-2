import { UserAlertFireSchema, type UserAlertFire } from '@aitrader/contracts';
import { withTimeout } from '@aitrader/resilience';
import { and, count, desc, eq, isNull } from 'drizzle-orm';
import { DB_CONNECT_TIMEOUT_MS, DB_STATEMENT_TIMEOUT_MS, type Database } from '../../../shared/database';
import { userAlertFires } from '../../../shared/database/schema';
import type { FireStore, NewFire } from '../application/index';

const DB_TIMEOUT_MS = 5000;
/** Outlasts the server's own limits: giving up on an insert that then commits would leave a fire nobody is told about. */
const INSERT_TIMEOUT_MS = DB_CONNECT_TIMEOUT_MS + DB_STATEMENT_TIMEOUT_MS + 2000;

/** Picks the public fields: owner, fire key and seen time stay here. */
const toFire = (row: typeof userAlertFires.$inferSelect): UserAlertFire => UserAlertFireSchema.parse({
  id: row.id, alertId: row.alertId, firedAt: new Date(row.firedAt).toISOString(), title: row.title, body: row.body, symbol: row.symbol,
  interval: row.interval, barTime: row.barTime, value: row.value, caughtUp: row.caughtUp,
});

export class DrizzleFireStore implements FireStore {
  constructor(private readonly db: Database) {}

  async insert(fire: NewFire): Promise<boolean> {
    const rows = await withTimeout(() => this.db.insert(userAlertFires).values({ ...fire, firedAt: new Date(fire.firedAt).toISOString() })
      .onConflictDoNothing({ target: [userAlertFires.alertId, userAlertFires.fireKey] }).returning({ id: userAlertFires.id }), INSERT_TIMEOUT_MS);
    return rows.length > 0;
  }

  async list(userId: string, { alertId, symbol, limit }: { alertId?: string; symbol?: string; limit: number }): Promise<UserAlertFire[]> {
    const rows = await withTimeout(() => this.db.select().from(userAlertFires)
      .where(and(eq(userAlertFires.userId, userId),
        alertId === undefined ? undefined : eq(userAlertFires.alertId, alertId), symbol === undefined ? undefined : eq(userAlertFires.symbol, symbol)))
      .orderBy(desc(userAlertFires.firedAt)).limit(limit), DB_TIMEOUT_MS);
    return rows.map(toFire);
  }

  async unseen(userId: string): Promise<number> {
    const [row] = await withTimeout(() => this.db.select({ n: count() }).from(userAlertFires)
      .where(and(eq(userAlertFires.userId, userId), isNull(userAlertFires.seenAt))), DB_TIMEOUT_MS);
    return row?.n ?? 0;
  }

  async markSeen(userId: string): Promise<void> {
    await withTimeout(() => this.db.update(userAlertFires).set({ seenAt: new Date().toISOString() })
      .where(and(eq(userAlertFires.userId, userId), isNull(userAlertFires.seenAt))), DB_TIMEOUT_MS);
  }
}
