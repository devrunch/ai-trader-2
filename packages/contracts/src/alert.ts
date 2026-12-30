import { z } from 'zod';
import { EventWatchSchema, NewsWatchSchema, SymbolId } from './agent.js';
import { IndicatorInputValuesSchema, PRICE_SOURCES } from './indicator.js';
import { INTERVALS } from './market-data.js';

export const ALERT_FREQUENCIES = ['once', 'once-per-bar', 'once-per-bar-close', 'every-time'] as const;
export type AlertFrequency = (typeof ALERT_FREQUENCIES)[number];
export const ALERT_EXPIRIES = ['1d', '7d', '30d', '90d', '1y'] as const;
export type AlertExpiry = (typeof ALERT_EXPIRIES)[number];
export const ALERT_STATES = ['active', 'paused', 'fired', 'expired'] as const;
export type AlertState = (typeof ALERT_STATES)[number];
export const DIVERGENCE_KINDS = ['regular-bullish', 'regular-bearish', 'hidden-bullish', 'hidden-bearish'] as const;
export type DivergenceKind = (typeof DIVERGENCE_KINDS)[number];
export const CROSS_DIRECTIONS = ['up', 'down', 'either'] as const;
export type CrossDirection = (typeof CROSS_DIRECTIONS)[number];

const interval = z.enum(INTERVALS);
const direction = z.enum(CROSS_DIRECTIONS);
const price = z.number().positive();
const plot = z.string().max(40);
const indicator = z.strictObject({ id: z.string().regex(/^[a-z][a-z0-9]{0,39}$/), inputs: IndicatorInputValuesSchema.default({}) });
const onIndicator = { symbol: SymbolId, interval, indicator };
/** Shared by the alert and the chart indicator, so both find the same divergences. */
export const MACD_DIVERGENCE_DEFAULTS = {
  fastLength: 12, slowLength: 26, signalLength: 9, oscillatorMaType: 'EMA', signalMaType: 'EMA', source: 'close',
  oscillator: 'macd', pivotLeft: 5, pivotRight: 5, minBars: 5, maxBars: 60,
} as const;
const defaults = MACD_DIVERGENCE_DEFAULTS;
const maType = z.enum(['SMA', 'EMA']);
const length = z.number().int().positive();
const pivot = z.number().int().min(1).max(20);

export const AlertConditionSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('price-cross'), symbol: SymbolId, direction, level: price, interval: interval.optional() }),
  z.strictObject({ kind: z.literal('price-range'), symbol: SymbolId, mode: z.enum(['enters', 'exits']), low: price, high: price, interval: interval.optional() })
    .refine(c => c.low < c.high, { message: 'low must be below high', path: ['high'] }),
  z.strictObject({ kind: z.literal('price-move'), symbol: SymbolId, percent: z.number().positive().max(100), direction, minutes: z.number().int().min(1).max(240) }),
  z.strictObject({ kind: z.literal('indicator-value'), ...onIndicator, plot: plot.optional(), direction, value: z.number() }),
  z.strictObject({ kind: z.literal('indicator-plots'), ...onIndicator, plot, otherPlot: plot, direction })
    .refine(c => c.plot !== c.otherPlot, { message: 'pick two different plots', path: ['otherPlot'] }),
  z.strictObject({ kind: z.literal('price-indicator'), ...onIndicator, plot: plot.optional(), direction }),
  z.strictObject({ kind: z.literal('macd-divergence'), symbol: SymbolId, interval,
    kinds: z.array(z.enum(DIVERGENCE_KINDS)).min(1).refine(k => new Set(k).size === k.length, { message: 'kinds must be unique' }),
    macd: z.strictObject({ fastLength: length.default(defaults.fastLength), slowLength: length.default(defaults.slowLength), signalLength: length.default(defaults.signalLength),
      oscillatorMaType: maType.default(defaults.oscillatorMaType), signalMaType: maType.default(defaults.signalMaType),
      source: z.enum(PRICE_SOURCES).default(defaults.source) }).prefault({}),
    oscillator: z.enum(['macd', 'histogram']).default(defaults.oscillator), pivotLeft: pivot.default(defaults.pivotLeft), pivotRight: pivot.default(defaults.pivotRight),
    minBars: z.number().int().min(1).default(defaults.minBars), maxBars: z.number().int().max(200).default(defaults.maxBars) })
    .refine(c => c.minBars < c.maxBars, { message: 'minBars must be below maxBars', path: ['maxBars'] }),
  NewsWatchSchema,
  EventWatchSchema.omit({ briefMinutes: true }),
]);
export type AlertCondition = z.infer<typeof AlertConditionSchema>;

const channels = z.strictObject({ sound: z.boolean().default(true), email: z.boolean().default(false) });
const BARLESS: readonly AlertCondition['kind'][] = ['macd-divergence', 'news', 'event'];

export const UserAlertCreateSchema = z.strictObject({
  condition: AlertConditionSchema, frequency: z.enum(ALERT_FREQUENCIES).default('once'), expiry: z.enum(ALERT_EXPIRIES).default('30d'),
  note: z.string().trim().max(300).optional(), channels: channels.prefault({}),
})
  .refine(a => !BARLESS.includes(a.condition.kind) || a.frequency === 'once' || a.frequency === 'every-time', { message: 'this condition fires once or every time', path: ['frequency'] })
  .refine(a => (a.frequency !== 'once-per-bar' && a.frequency !== 'once-per-bar-close') || ('interval' in a.condition && a.condition.interval !== undefined),
    { message: 'per-bar frequencies need an interval', path: ['frequency'] });
export type UserAlertCreate = z.infer<typeof UserAlertCreateSchema>;
/** A full replace, so the condition kind may change. */
export const UserAlertUpdateSchema = UserAlertCreateSchema.clone();
export type UserAlertUpdate = UserAlertCreate;

const count = z.number().int().nonnegative();

export const UserAlertSchema = z.strictObject({
  id: z.uuid(), title: z.string(), condition: AlertConditionSchema, frequency: z.enum(ALERT_FREQUENCIES), expiry: z.enum(ALERT_EXPIRIES), note: z.string().nullable(),
  channels: z.strictObject({ sound: z.boolean(), email: z.boolean() }), state: z.enum(ALERT_STATES), path: z.enum(['tick', 'minute']), waiting: z.boolean(),
  lastError: z.string().nullable(), fireCount: count, lastFiredAt: z.iso.datetime().nullable(), expiresAt: z.iso.datetime(), createdAt: z.iso.datetime(),
  /** On the minute path only because the per-user live cap is full. */
  overCap: z.boolean(),
});
export type UserAlert = z.infer<typeof UserAlertSchema>;

export const UserAlertFireSchema = z.strictObject({
  id: z.uuid(), alertId: z.uuid(), firedAt: z.iso.datetime(), title: z.string(), body: z.string().nullable(), symbol: z.string().nullable(),
  interval: interval.nullable(), barTime: z.number().int().nullable(), value: z.number().nullable(), caughtUp: z.boolean(),
});
export type UserAlertFire = z.infer<typeof UserAlertFireSchema>;

export const UserAlertListSchema = z.strictObject({
  items: z.array(UserAlertSchema), counts: z.record(z.enum(ALERT_STATES), count),
  /** The minute evaluator has not finished a run lately. */
  evaluatorStale: z.boolean(), tickSymbolsPerUser: z.number().int().positive(),
});
export type UserAlertList = z.infer<typeof UserAlertListSchema>;
export const UserAlertFiresSchema = z.strictObject({ items: z.array(UserAlertFireSchema), unseen: count });
export type UserAlertFires = z.infer<typeof UserAlertFiresSchema>;
export const UserAlertBulkSchema = z.strictObject({ ids: z.array(z.uuid()).min(1).max(200), action: z.enum(['pause', 'resume', 'delete']) });
export type UserAlertBulk = z.infer<typeof UserAlertBulkSchema>;

/** Socket event `alert`. */
export const AlertPushSchema = z.strictObject({
  notificationId: z.uuid().nullable(), alertId: z.uuid(), fireId: z.uuid(), title: z.string(), body: z.string().nullable(), symbol: z.string().nullable(),
  interval: interval.nullable(), sound: z.boolean(),
});
export type AlertPush = z.infer<typeof AlertPushSchema>;
