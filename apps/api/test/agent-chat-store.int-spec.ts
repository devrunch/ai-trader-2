import { randomUUID } from 'node:crypto';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as schema from '../src/shared/database/schema';
import { NotFoundError } from '../src/shared/errors';
import { DrizzleThreadStore, DrizzleTurnStore } from '../src/modules/agent/infrastructure/drizzle-chat.stores';
import { DrizzleActionStore } from '../src/modules/agent/infrastructure/drizzle-action.store';
import { DrizzleTaskStore } from '../src/modules/agent/infrastructure/drizzle-task.store';
import { DrizzlePlanOutcomeStore } from '../src/modules/agent/infrastructure/drizzle-plan-outcome.store';
import { DrizzlePlanHistory } from '../src/modules/agent/infrastructure/drizzle-plan-history';
import { TASKS_THREAD_TITLE, taskThreadId } from '../src/modules/agent/application/task-thread';
import { startPostgres } from './support/containers';

describe('agent chat stores (FR-AG-9, turn records)', () => {
  let container: Awaited<ReturnType<typeof startPostgres>>;
  let pool: Pool;
  let threads: DrizzleThreadStore;
  let turns: DrizzleTurnStore;
  let actions: DrizzleActionStore;
  let tasks: DrizzleTaskStore;
  const alice = randomUUID();
  const bob = randomUUID();
  beforeAll(async () => {
    container = await startPostgres();
    pool = new Pool({ connectionString: container.url });
    const db = drizzle(pool, { schema });
    await migrate(db, { migrationsFolder: './drizzle' });
    for (const [id, name] of [[alice, 'alice'], [bob, 'bob']] as const) {
      await pool.query("INSERT INTO users (id, username, password_hash, role) VALUES ($1, $2, 'x', 'user')", [id, name]);
    }
    threads = new DrizzleThreadStore(db);
    turns = new DrizzleTurnStore(db);
    actions = new DrizzleActionStore(db);
    tasks = new DrizzleTaskStore(db);
  });
  afterAll(async () => { await pool.end(); await container.stop(); });

  it('creates a thread on first use, returns its history, and replaces it after each turn', async () => {
    const id = randomUUID();
    expect(await threads.ensure(alice, id, 'Price of Reliance?')).toEqual([]);
    await threads.saveMessages(alice, id, [{ id: 'm1', role: 'user' }, { id: 'a1', role: 'assistant' }]);
    expect(await threads.ensure(alice, id, 'ignored')).toEqual([{ id: 'm1', role: 'user' }, { id: 'a1', role: 'assistant' }]);
    expect((await threads.list(alice)).map(t => t.title)).toContain('Price of Reliance?');
  });

  it("another user's thread id is not found, never shared or overwritten", async () => {
    const id = randomUUID();
    await threads.ensure(alice, id, 'mine');
    await expect(threads.ensure(bob, id, 'theirs')).rejects.toBeInstanceOf(NotFoundError);
    await threads.saveMessages(bob, id, [{ id: 'evil' }]);
    expect(await threads.messages(alice, id)).toEqual([]);
    expect(await threads.messages(bob, id)).toBeNull();
    expect(await threads.rename(bob, id, 'x')).toBe(false);
    expect(await threads.remove(bob, id)).toBe(false);
  });

  it('renames and deletes, cascading messages', async () => {
    const id = randomUUID();
    await threads.ensure(alice, id, 'old');
    await threads.saveMessages(alice, id, [{ id: 'm1' }]);
    expect(await threads.rename(alice, id, 'new')).toBe(true);
    expect((await threads.list(alice)).find(t => t.id === id)?.title).toBe('new');
    expect(await threads.remove(alice, id)).toBe(true);
    expect((await pool.query('SELECT count(*)::int AS n FROM agent_messages WHERE thread_id = $1', [id])).rows[0]).toEqual({ n: 0 });
  });

  it('records which prompt version and model each turn used', async () => {
    const id = randomUUID();
    await turns.start({ id, userId: alice, threadId: randomUUID(), promptKey: 'system', promptVersion: 3, model: 'xai/grok-4', startedAt: '2026-11-10T10:00:00.000Z' });
    await turns.finish(id, { outcome: 'ok', tokens: 420, finishedAt: '2026-11-10T10:00:05.000Z', tools: ['getQuote', 'runBacktest'] });
    const { rows } = await pool.query('SELECT prompt_version, model, outcome, tokens, tools FROM agent_turns WHERE id = $1', [id]);
    expect(rows[0]).toEqual({ prompt_version: 3, model: 'xai/grok-4', outcome: 'ok', tokens: 420, tools: ['getQuote', 'runBacktest'] });
  });

  it('action cards: owner-only reads and a compare-and-set on state (FR-AG-17)', async () => {
    const card = { id: randomUUID(), userId: alice, action: { kind: 'add-indicator' as const, indicatorId: 'rsi', inputs: { length: 14 } }, state: 'pending' as const,
      reason: null, drawing: null, createdAt: Date.parse('2026-11-10T10:00:00Z'), expiresAt: Date.parse('2026-11-10T10:15:00Z') };
    await actions.create(card);
    expect(await actions.get(alice, card.id)).toEqual(card);
    expect(await actions.get(bob, card.id)).toBeNull();
    expect(await actions.save({ ...card, state: 'dismissed' }, 'pending')).toBe(true);
    expect(await actions.save({ ...card, state: 'applied' }, 'pending')).toBe(false);
    expect((await actions.get(alice, card.id))?.state).toBe('dismissed');
    const drawn = { ...card, id: randomUUID(), action: { kind: 'draw' as const, intent: { kind: 'levels' as const, symbol: 'NSE:INFY', interval: '5' as const, bars: 300, count: 3 } },
      drawing: { symbol: 'NSE:INFY', interval: '5' as const, segments: [{ from: { time: 1, price: 100 }, to: { time: 2, price: 100 }, label: 'Support 100.00 · 3 touches' }],
        note: null, barsUsed: 300, lastBarTime: 2, status: { state: 'ok' as const } } };
    await actions.create(drawn);
    expect(await actions.get(alice, drawn.id)).toEqual(drawn);
  });

  it('an assistant task the assistant made by itself saves into the Tasks thread of its user, never without a thread', async () => {
    const base = { id: randomUUID(), userId: alice, mode: 'agent' as const, title: 'Watching CPI y/y, out at 19:00 IST', instruction: 'brief, report, act',
      trigger: { kind: 'event' as const, countries: ['USD'], title: 'CPI y/y', minImpact: 'High' as const, afterMinutes: 2, briefMinutes: 30 }, state: 'active' as const, runs: 0, maxRuns: 3, armed: true,
      lastRunAt: null, nextRunAt: null, lastError: null, lastOutcome: null, autoTrade: null, desk: null, runState: 'idle' as const, runStateAt: null, pendingFire: null, seen: [], expiresAt: Date.parse('2026-11-19T00:00:00Z'), createdAt: Date.parse('2026-11-18T00:00:00Z') };
    await expect(tasks.create({ ...base, threadId: null })).rejects.toThrow();
    const threadId = taskThreadId(alice);
    await threads.ensure(alice, threadId, TASKS_THREAD_TITLE);
    await tasks.create({ ...base, id: randomUUID(), threadId });
    expect((await threads.list(alice)).find(t => t.id === threadId)?.title).toBe('Tasks');
  });

  it('trade plans are stored once, listed while ungraded, and leave the list once graded', async () => {
    const plans = new DrizzlePlanOutcomeStore(drizzle(pool, { schema }));
    const plan = { id: randomUUID(), userId: alice, symbol: 'OANDA:XAUUSD', interval: '15', side: 'sell' as const, entry: 3564, stopLoss: 3575, target: 3547.5,
      horizon: 'intraday' as const, confidence: 0.45, skill: null, createdAt: Date.parse('2026-11-26T07:50:00Z'), dailyTrend: 'up', hourlyTrend: 'up', againstTrend: true, stopAtr: 2.2,
      source: 'chat' as const, blocked: null };
    await plans.record(plan); await plans.record(plan);
    expect((await plans.ungraded(10)).filter(p => p.id === plan.id)).toEqual([{ ...plan, status: 'pending' }]);
    await plans.saveGrade(plan.id, { status: 'stop', enteredAt: plan.createdAt + 900_000, exitedAt: plan.createdAt + 1_800_000, exitPrice: 3575, r: -1 });
    expect((await plans.ungraded(10)).some(p => p.id === plan.id)).toBe(false);
    expect(await plans.graded(plan.createdAt - 1000)).toContainEqual({ symbol: 'OANDA:XAUUSD', side: 'sell', skill: null, againstTrend: true, confidence: 0.45, status: 'stop', r: -1,
      blocked: null, source: 'chat', createdAt: plan.createdAt, exitedAt: plan.createdAt + 1_800_000 });
    expect(await plans.graded(plan.createdAt + 1000)).toEqual([]);
  });

  it('history lists unrecorded desk BUY/SELL decisions with full levels, and chat plans at their order card time', async () => {
    const db = drizzle(pool, { schema });
    const history = new DrizzlePlanHistory(db);
    const decision = { action: 'SELL', confidence: 0.6, entry: 3564, stopLoss: 3575, target: 3547.5, quantity: 1, skill: null, summary: 'retest', vetoed: false, vetoReasons: [] };
    const desk = async (over: Record<string, unknown>, asOf: string) => {
      const id = randomUUID();
      await pool.query(`INSERT INTO desk_runs (id, user_id, symbol, as_of, live, created_at, status, decision, trail, tokens, calls)
        VALUES ($1, $2, 'OANDA:XAUUSD', $3, false, now(), 'done', $4, '{}', 1, 1)`, [id, bob, asOf, JSON.stringify({ ...decision, ...over })]);
      return id;
    };
    const good = await desk({}, '2026-11-20T05:00:00Z');
    await desk({ vetoed: true }, '2026-11-20T06:00:00Z');
    await desk({ action: 'HOLD', entry: null, stopLoss: null, target: null }, '2026-11-20T07:00:00Z');
    await desk({ stopLoss: 3550 }, '2026-11-20T08:00:00Z');
    const recorded = await desk({}, '2026-11-20T09:00:00Z');
    await new DrizzlePlanOutcomeStore(db).record({ id: recorded, userId: bob, symbol: 'OANDA:XAUUSD', interval: '15', side: 'sell', entry: 3564, stopLoss: 3575, target: 3547.5,
      horizon: 'intraday', confidence: 0.6, skill: null, createdAt: Date.parse('2026-11-20T09:00:00Z'), dailyTrend: null, hourlyTrend: null, againstTrend: null, stopAtr: null, source: 'replay', blocked: null });
    expect(await history.deskDecisions(10)).toEqual([{ id: good, userId: bob, symbol: 'OANDA:XAUUSD', asOf: Date.parse('2026-11-20T05:00:00Z'), live: false, decision }]);

    const cardId = randomUUID(); const planId = randomUUID(); const thread = randomUUID();
    await pool.query(`INSERT INTO agent_actions (id, user_id, action, state, created_at, expires_at) VALUES ($1, $2, '{}', 'pending', '2026-11-21T04:00:00Z', '2026-11-22T04:00:00Z')`, [cardId, bob]);
    await threads.ensure(bob, thread, 'gold');
    const plan = { id: planId, symbol: 'OANDA:XAUUSD', side: 'sell', orderCard: { id: cardId } };
    await threads.saveMessages(bob, thread, [{ id: 'm1', role: 'assistant', parts: [{ type: 'text', text: 'Here is the plan' },
      { type: 'tool-presentTradePlan', state: 'output-available', output: { ok: true, data: plan } },
      { type: 'tool-presentTradePlan', state: 'output-available', output: { ok: true, data: { ...plan, id: randomUUID(), orderCard: null } } }] }]);
    expect(await history.chatPlans(10)).toEqual([{ userId: bob, at: Date.parse('2026-11-21T04:00:00Z'), plan }]);
  });

  it('background tasks round-trip, list per owner, and only active ones are picked up', async () => {
    const task = { id: randomUUID(), userId: alice, threadId: randomUUID(), mode: 'agent' as const, title: 'INFY breakout', instruction: 'buy 10',
      trigger: { kind: 'price' as const, symbol: 'NSE:INFY', op: 'above' as const, value: 1500 }, state: 'active' as const, runs: 0, maxRuns: 1, armed: true,
      lastRunAt: null, nextRunAt: null, lastError: null, lastOutcome: null, autoTrade: null, desk: null, runState: 'idle' as const, runStateAt: null, pendingFire: null, seen: [], expiresAt: Date.parse('2026-11-12T00:00:00Z'), createdAt: Date.parse('2026-11-11T00:00:00Z') };
    await tasks.create(task);
    expect(await tasks.get(alice, task.id)).toEqual(task);
    expect(await tasks.get(bob, task.id)).toBeNull();
    expect((await tasks.active()).map(t => t.id)).toContain(task.id);
    await tasks.save({ ...task, state: 'done', runs: 1, armed: false, lastRunAt: Date.parse('2026-11-11T04:00:00Z'), lastError: 'x' });
    expect(await tasks.get(alice, task.id)).toMatchObject({ state: 'done', runs: 1, lastError: 'x' });
    expect((await tasks.active()).map(t => t.id)).not.toContain(task.id);
    expect((await tasks.list(alice)).map(t => t.id)).toContain(task.id);
  });
});
