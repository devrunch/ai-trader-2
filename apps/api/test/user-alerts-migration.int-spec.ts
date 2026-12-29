import { randomUUID } from 'node:crypto';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { asc } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { AlertConditionSchema } from '@aitrader/contracts';
import * as schema from '../src/shared/database/schema';
import { userAlertFires, userAlerts } from '../src/shared/database/schema';
import { startPostgres } from './support/containers';

const JournalSchema = z.looseObject({ entries: z.array(z.looseObject({ tag: z.string() })) });
const created = '2026-12-01T04:00:00.000Z';
const expires = '2027-01-15T04:00:00.000Z';

interface Seed { id: string; mode: 'agent' | 'notify'; state: string; maxRuns: number; instruction: string; trigger: object; seen: string[] }
const seed = (trigger: object, patch: Partial<Seed> = {}): Seed => ({ id: randomUUID(), mode: 'notify', state: 'active', maxRuns: 1, instruction: '', trigger, seen: [], ...patch });

const price = seed({ kind: 'price', symbol: 'NSE:RELIANCE', op: 'above', value: 1400 }, { instruction: 'Breakout' });
const indicator = seed({ kind: 'indicator', symbol: 'NSE:TCS', interval: '15', indicatorId: 'rsi', inputs: { length: 14 }, plot: 'rsi', op: 'below', value: 30 }, { maxRuns: 500, state: 'paused' });
const news = seed({ kind: 'news', markets: ['india'], symbols: ['NSE:INFY'], keywords: ['results'], minImpact: 'high', minSources: 2 }, { maxRuns: 500, seen: ['h1', 'h2'] });
const event = seed({ kind: 'event', countries: ['USA'], title: 'CPI', minImpact: 'High', afterMinutes: 5, briefMinutes: 30 }, { seen: ['e1'] });
const agentTask = seed({ kind: 'price', symbol: 'NSE:SBIN', op: 'above', value: 900 }, { mode: 'agent', instruction: 'Review the chart' });
const move = seed({ kind: 'move', symbols: ['NSE:SBIN'], minutes: 15, minPct: 2, direction: 'either' });
const finished = seed({ kind: 'price', symbol: 'NSE:SBIN', op: 'below', value: 500 }, { state: 'done' });
const migrated = [price, indicator, news, event];

describe('User alerts tables (migration 0049)', () => {
  let container: Awaited<ReturnType<typeof startPostgres>>;
  let pool: Pool;
  let db: NodePgDatabase<typeof schema>;
  let before: string;
  const userId = randomUUID();
  const rows = () => db.select().from(userAlerts).orderBy(asc(userAlerts.sourceTaskId));
  const rowOf = async (task: Seed) => (await rows()).find(r => r.sourceTaskId === task.id);
  const stateOf = async (task: Seed) => (await pool.query<{ state: string }>('SELECT state FROM agent_tasks WHERE id = $1', [task.id])).rows[0]?.state;

  beforeAll(async () => {
    container = await startPostgres();
    pool = new Pool({ connectionString: container.url });
    db = drizzle(pool, { schema });
    before = mkdtempSync(join(tmpdir(), 'mig-before-0049-'));
    cpSync('./drizzle', before, { recursive: true });
    const journalPath = join(before, 'meta', '_journal.json');
    const journal = JournalSchema.parse(JSON.parse(readFileSync(journalPath, 'utf8')));
    writeFileSync(journalPath, JSON.stringify({ ...journal, entries: journal.entries.filter(e => e.tag < '0049') }));
    await migrate(db, { migrationsFolder: before });
    await pool.query("INSERT INTO users (id, username, password_hash, role) VALUES ($1, 'alice', 'x', 'user')", [userId]);
    for (const t of [...migrated, agentTask, move, finished]) {
      await pool.query(`INSERT INTO agent_tasks (id, user_id, thread_id, mode, title, instruction, trigger, state, max_runs, armed, expires_at, created_at, seen)
        VALUES ($1, $2, $3, $4, 'alert', $5, $6, $7, $8, true, $9, $10, $11)`,
        [t.id, userId, t.mode === 'agent' ? randomUUID() : null, t.mode, t.instruction, JSON.stringify(t.trigger), t.state, t.maxRuns, expires, created, t.seen]);
    }
    await migrate(db, { migrationsFolder: './drizzle' });
  });
  afterAll(async () => { rmSync(before, { recursive: true, force: true }); await pool.end(); await container.stop(); });

  it('copies each notify alert with its mapped condition', async () => {
    expect(await rows()).toHaveLength(4);
    expect((await rowOf(price))?.condition).toEqual({ kind: 'price-cross', symbol: 'NSE:RELIANCE', direction: 'up', level: 1400 });
    expect((await rowOf(indicator))?.condition).toEqual({ kind: 'indicator-value', symbol: 'NSE:TCS', interval: '15', indicator: { id: 'rsi', inputs: { length: 14 } }, plot: 'rsi', direction: 'down', value: 30 });
    expect((await rowOf(news))?.condition).toEqual(news.trigger);
    expect((await rowOf(event))?.condition).toEqual({ kind: 'event', countries: ['USA'], title: 'CPI', minImpact: 'High', afterMinutes: 5 });
    for (const row of await rows()) expect(AlertConditionSchema.safeParse(row.condition).success).toBe(true);
  });

  it('carries over the owner, state, dates, note and frequency', async () => {
    const one = await rowOf(price);
    expect(one).toMatchObject({ userId, state: 'active', frequency: 'once', expiry: '30d', note: 'Breakout', channels: { sound: true, email: false },
      eval: {}, waiting: false, fireCount: 0, lastError: null, lastFiredAt: null, deletedAt: null });
    // The catch-up replay must start now, not at the old alert's creation.
    expect(Date.now() - Date.parse(one?.lastCheckedAt ?? '')).toBeLessThan(60_000);
    expect(Date.parse(one?.expiresAt ?? '')).toBe(Date.parse(expires));
    expect(Date.parse(one?.createdAt ?? '')).toBe(Date.parse(created));
    expect(await rowOf(indicator)).toMatchObject({ state: 'paused', frequency: 'every-time', note: null });
  });

  it('keeps the already-reported ids of news and event alerts', async () => {
    expect((await rowOf(news))?.eval).toEqual({ seen: ['h1', 'h2'] });
    expect((await rowOf(event))?.eval).toEqual({ seen: ['e1'] });
    expect((await rowOf(price))?.eval).toEqual({});
    expect((await rowOf(indicator))?.eval).toEqual({});
  });

  it('cancels the copied tasks and leaves the others alone', async () => {
    for (const task of migrated) expect(await stateOf(task)).toBe('cancelled');
    expect(await stateOf(agentTask)).toBe('active');
    expect(await stateOf(move)).toBe('active');
    expect(await stateOf(finished)).toBe('done');
  });

  it('records a fire key once per alert', async () => {
    const alertId = (await rowOf(price))?.id ?? '';
    const fire = () => ({ id: randomUUID(), alertId, userId, fireKey: 'bar:1', firedAt: created, title: 'Crossed', barTime: 1_796_000_000, value: 1401.5 });
    await db.insert(userAlertFires).values(fire());
    await db.insert(userAlertFires).values(fire()).onConflictDoNothing();
    expect(await db.select().from(userAlertFires)).toMatchObject([{ barTime: 1_796_000_000, value: 1401.5, caughtUp: false, seenAt: null }]);
  });

  it('is idempotent on a second run', async () => {
    for (const statement of readFileSync('./drizzle/0049_user_alerts.sql', 'utf8').split('--> statement-breakpoint')) await pool.query(statement);
    expect(await rows()).toHaveLength(4);
    expect(await stateOf(agentTask)).toBe('active');
  });
});
