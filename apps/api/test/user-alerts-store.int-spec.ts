import { randomUUID } from 'node:crypto';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Alert } from '../src/modules/user-alerts/domain/alert';
import { DrizzleAlertStore } from '../src/modules/user-alerts/infrastructure/drizzle-alert.store';
import { DrizzleFireStore } from '../src/modules/user-alerts/infrastructure/drizzle-fire.store';
import type { Database } from '../src/shared/database';
import * as schema from '../src/shared/database/schema';
import { startPostgres } from './support/containers';

const T = Date.parse('2026-12-30T04:00:00.000Z');
const alice = randomUUID();
const bob = randomUUID();

const alertOf = (userId: string, patch: Partial<Alert> = {}): Alert => ({
  id: randomUUID(), userId, condition: { kind: 'price-cross', symbol: 'NSE:RELIANCE', direction: 'up', level: 1400 }, frequency: 'once', expiry: '30d',
  note: null, channels: { sound: true, email: false }, state: 'active', eval: {}, waiting: false, lastError: null, fireCount: 0, lastFiredAt: null,
  lastCheckedAt: null, expiresAt: T + 86_400_000, createdAt: T, updatedAt: T, ...patch,
});

describe('user alert stores', () => {
  let container: Awaited<ReturnType<typeof startPostgres>>;
  let pool: Pool;
  let store: DrizzleAlertStore;
  let fires: DrizzleFireStore;

  beforeAll(async () => {
    container = await startPostgres();
    pool = new Pool({ connectionString: container.url });
    const db: Database = drizzle(pool, { schema });
    await migrate(db, { migrationsFolder: './drizzle' });
    store = new DrizzleAlertStore(db, () => T + 5000);
    fires = new DrizzleFireStore(db);
    await pool.query("INSERT INTO users (id, username, password_hash, role) VALUES ($1, 'alice', 'x', 'user'), ($2, 'bob', 'x', 'user')", [alice, bob]);
  }, 120_000);
  beforeEach(async () => { await pool.query('DELETE FROM user_alerts'); });
  afterAll(async () => { await pool.end(); await container.stop(); });

  const fireOf = (alert: Alert, key: string, firedAt = T) => ({
    id: randomUUID(), userId: alert.userId, alertId: alert.id, fireKey: key, firedAt, title: 'Crossed', body: null, symbol: 'NSE:RELIANCE',
    interval: null, barTime: T, value: 1401.5, caughtUp: false,
  });

  it('inserts a fire once per alert and key', async () => {
    const alert = alertOf(alice);
    await store.insert(alert);
    expect(await fires.insert(fireOf(alert, 'bar:1'))).toBe(true);
    expect(await fires.insert(fireOf(alert, 'bar:1'))).toBe(false);
    expect(await fires.insert(fireOf(alert, 'bar:2', T + 1000))).toBe(true);
    const listed = await fires.list(alice, { limit: 10 });
    expect(listed).toHaveLength(2);
    expect(listed[0]).toMatchObject({ alertId: alert.id, firedAt: new Date(T + 1000).toISOString(), barTime: T, value: 1401.5 });
    expect(await fires.list(alice, { alertId: randomUUID(), limit: 10 })).toEqual([]);
    expect(await fires.list(alice, { alertId: alert.id, limit: 1 })).toHaveLength(1);
    expect(await fires.list(bob, { limit: 10 })).toEqual([]);
    expect(await fires.unseen(alice)).toBe(2);
    await fires.markSeen(alice);
    expect(await fires.unseen(alice)).toBe(0);
  });

  it("lists only the user's undeleted alerts", async () => {
    const older = alertOf(alice);
    const newer = alertOf(alice, { createdAt: T + 1000, state: 'paused' });
    const gone = alertOf(alice);
    const other = alertOf(bob);
    for (const a of [older, newer, gone, other]) await store.insert(a);
    expect(await store.softDelete(bob, [gone.id])).toBe(0);
    expect(await store.softDelete(alice, [gone.id])).toBe(1);
    expect(await store.softDelete(alice, [gone.id])).toBe(0);
    expect(await store.list(alice)).toEqual([newer, older]);
    expect(await store.get(alice, gone.id)).toBeNull();
    expect(await store.get(bob, older.id)).toBeNull();
    expect((await store.active()).map(a => a.id).sort()).toEqual([older.id, other.id].sort());
    expect(await store.countActive(alice)).toBe(1);
  });

  it('saveEvaluation writes only what a check owns', async () => {
    const alert = alertOf(alice, { note: 'keep' });
    await store.insert(alert);
    const checked: Alert = {
      ...alert, note: 'ignored', state: 'fired', eval: { side: 'above', firedBars: [T] }, waiting: true, lastError: 'x', fireCount: 1,
      lastFiredAt: T + 1, lastCheckedAt: T + 2,
    };
    expect(await store.saveEvaluation(checked, T)).toBe(true);
    expect(await store.get(alice, alert.id)).toEqual({ ...checked, note: 'keep' });
  });

  it('saveEvaluation matches a stored time finer than a millisecond', async () => {
    const alert = alertOf(alice);
    await store.insert(alert);
    await pool.query("UPDATE user_alerts SET updated_at = '2026-12-30T04:00:00.000456Z' WHERE id = $1", [alert.id]);
    expect(await store.saveEvaluation({ ...alert, fireCount: 1 }, T)).toBe(true);
  });

  it('saveEvaluation returns false after a user change or delete', async () => {
    const alert = alertOf(alice);
    await store.insert(alert);
    await store.saveUser({ ...alert, state: 'paused', updatedAt: T + 10 }, false);
    expect(await store.saveEvaluation({ ...alert, state: 'fired', fireCount: 1 }, T)).toBe(false);
    expect(await store.get(alice, alert.id)).toMatchObject({ state: 'paused', fireCount: 0 });
    await store.softDelete(alice, [alert.id]);
    expect(await store.saveEvaluation({ ...alert, fireCount: 1 }, T + 5000)).toBe(false);
    expect(await store.saveEvaluation({ ...alert, fireCount: 1 }, T + 10)).toBe(false);
  });

  it('saveUser writes the new memory and clears waiting and last error on re-arm', async () => {
    const alert = alertOf(alice, { eval: { side: 'below' }, waiting: true, lastError: 'no data', fireCount: 3, lastFiredAt: T });
    await store.insert(alert);
    await store.saveUser({ ...alert, state: 'paused', fireCount: 0, lastFiredAt: null, updatedAt: T + 1 }, false);
    expect(await store.get(alice, alert.id)).toMatchObject({ waiting: true, lastError: 'no data', fireCount: 3, lastFiredAt: T, eval: { side: 'below' } });
    await store.saveUser({ ...alert, note: 'again', eval: { side: 'above', lastValue: 1401 }, lastCheckedAt: T + 2, updatedAt: T + 2 }, true);
    expect(await store.get(alice, alert.id)).toMatchObject({ note: 'again', eval: { side: 'above', lastValue: 1401 }, waiting: false, lastError: null, fireCount: 3, lastCheckedAt: T + 2, updatedAt: T + 2 });
  });
});
