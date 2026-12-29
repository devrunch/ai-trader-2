import { sql } from 'drizzle-orm';
import { bigint, boolean, doublePrecision, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { users } from './users';

const at = (name: string) => timestamp(name, { withTimezone: true, mode: 'string' });

export const userAlerts = pgTable('user_alerts', {
  id: uuid('id').primaryKey(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  condition: jsonb('condition').notNull(),
  frequency: text('frequency').notNull(),
  expiry: text('expiry').notNull(),
  note: text('note'),
  channels: jsonb('channels').notNull(),
  state: text('state').notNull(),
  // What the evaluator remembers between checks: side, last fired bar, seen ids.
  eval: jsonb('eval').notNull().default({}),
  waiting: boolean('waiting').notNull().default(false),
  lastError: text('last_error'),
  fireCount: integer('fire_count').notNull().default(0),
  lastFiredAt: at('last_fired_at'),
  lastCheckedAt: at('last_checked_at'),
  expiresAt: at('expires_at').notNull(),
  createdAt: at('created_at').notNull().defaultNow(),
  updatedAt: at('updated_at').notNull().defaultNow(),
  deletedAt: at('deleted_at'),
  // The agent task this was migrated from; unique so the copy runs once.
  sourceTaskId: uuid('source_task_id').unique(),
}, table => [
  index('user_alerts_user').on(table.userId).where(sql`${table.deletedAt} IS NULL`),
  index('user_alerts_state').on(table.state).where(sql`${table.deletedAt} IS NULL`),
]);

export const userAlertFires = pgTable('user_alert_fires', {
  id: uuid('id').primaryKey(),
  alertId: uuid('alert_id').notNull().references(() => userAlerts.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull(),
  fireKey: text('fire_key').notNull(),
  firedAt: at('fired_at').notNull(),
  title: text('title').notNull(),
  body: text('body'),
  symbol: text('symbol'),
  interval: text('interval'),
  barTime: bigint('bar_time', { mode: 'number' }),
  value: doublePrecision('value'),
  caughtUp: boolean('caught_up').notNull().default(false),
  seenAt: at('seen_at'),
}, table => [
  uniqueIndex('user_alert_fires_key').on(table.alertId, table.fireKey),
  index('user_alert_fires_user_fired').on(table.userId, table.firedAt.desc()),
]);
