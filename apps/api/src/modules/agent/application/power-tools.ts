import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { ALERT_EXPIRIES, ALERT_FREQUENCIES, AlertConditionSchema, UserAlertCreateSchema, type AgentAction, type DeskTask, CalendarQuerySchema, PAPER_PRODUCTS, TaskTriggerSchema, UNIVERSES, WATCH_MARKETS, type CalendarQuery, type SentimentTrend, type TaskTrigger, type UserAlert, type UserAlertCreate, type UserAlertList, type UserAlertUpdate } from '@aitrader/contracts';
import { NotFoundError, ValidationError } from '../../../shared/errors';
import { autoTradeBlocks } from '../domain/auto-trade';
import { calculate, CalcError } from '../domain/calculator';
import { describeWatch } from '../domain/watch';
import type { AgentTrader, BackgroundRuns } from './agent-trader';
import { guardedTool, orJsonString, type GuardDeps, type GuardedTool, type ToolContext } from './guarded-tool';

const SYMBOL = z.string().regex(/^[A-Z0-9_]+:[A-Z0-9_&.!-]+$/, 'canonical EXCHANGE:TICKER id');
const SKILL = /^skill-[a-z0-9-]{1,57}$/;

export interface SkillSource { keys(): string[]; active(key: string): Promise<{ content: string; version: number }> }

/** An optional line in a skill file naming its markets, e.g. `Markets: forex, commodities`; no line means all. */
const MARKETS = /^Markets:\s*(.+)$/m;

/** Skills are versioned prompts named `skill-*`: the admin edits them like the system prompt; each use records its version. */
export function buildSkillTools(skills: SkillSource, deps: GuardDeps): Array<GuardedTool<unknown, unknown>> {
  return [
    guardedTool({ name: 'listSkills', description: 'The playbooks you can follow, grouped by market (india, forex, commodities, us, crypto, all), with a one-line summary each. A skill tagged for several markets is listed under each.',
      input: z.looseObject({}), run: async () => {
        const entries = await Promise.all(skills.keys().filter(k => SKILL.test(k)).map(async key => {
          const { content } = await skills.active(key);
          const [title = key, summary = ''] = content.split('\n').map(l => l.replace(/^#\s*/, '').trim()).filter(l => l && !MARKETS.test(l));
          const markets = (MARKETS.exec(content)?.[1] ?? 'all').split(',').map(m => m.trim().toLowerCase()).filter(Boolean);
          return { skill: { name: key.slice('skill-'.length), title, summary }, markets };
        }));
        const groups = new Map<string, Array<{ name: string; title: string; summary: string }>>();
        for (const { skill, markets } of entries) for (const m of markets) groups.set(m, [...(groups.get(m) ?? []), skill]);
        return [...groups].sort(([x], [y]) => (x === 'all' ? 1 : y === 'all' ? -1 : x.localeCompare(y))).map(([market, list]) => ({ market, skills: list }));
      } }, deps),
    guardedTool({ name: 'useSkill', description: 'Load one playbook by name and follow its steps.',
      input: z.strictObject({ name: z.string().regex(/^[a-z0-9-]{1,57}$/) }),
      run: async input => {
        const key = `skill-${input.name}`;
        if (!skills.keys().includes(key)) throw new ValidationError(`No skill "${input.name}"; call listSkills`);
        const { content, version } = await skills.active(key);
        return { name: input.name, version, content };
      } }, deps),
  ];
}

export function buildCalcTool(deps: GuardDeps): Array<GuardedTool<unknown, unknown>> {
  return [guardedTool({ name: 'calculate',
    description: 'Evaluate arithmetic exactly: + - * / % ^, parentheses, abs sqrt round(x, digits) floor ceil ln log exp pow min max, pi, e. Use it for every number you derive.',
    input: z.strictObject({ expression: z.string().min(1).max(500) }),
    run: input => {
      try { return Promise.resolve({ expression: input.expression, result: calculate(input.expression) }); }
      catch (error) { throw new ValidationError(error instanceof CalcError ? error.message : 'Not a valid expression'); }
    } }, deps)];
}

const orderId = (ctx: ToolContext): string => `agent-${ctx.turnId.slice(0, 8)}-${randomUUID().slice(0, 8)}`;
const price = z.number().positive().max(1e9);

/** What a background wake-up needs to place or propose orders. */
export interface TradeContext { runs: BackgroundRuns; propose(userId: string, action: AgentAction): Promise<unknown> }

/**
 * Paper trading only by default (owner decision 2026-11-10; a real broker is a development-only stub, see execution-venue.ts). Orders go through the same engine
 * and risk limits as the user's own. In a chat the user is present and an entry goes through the risk gate; in a background wake-up an entry is placed only by a
 * task with auto-trade switched on, inside its limits, and otherwise becomes an action card the user confirms.
 */
export function buildPaperTools(trader: AgentTrader, deps: GuardDeps, background?: TradeContext): Array<GuardedTool<unknown, unknown>> {
  return [
    guardedTool({ name: 'placePaperOrder',
      description: 'Place a PAPER order (simulated money). Say why in rationale (and the skill you followed). In a background wake-up an entry is placed only if the task has auto-trade on, within its limits; otherwise it becomes a card the user confirms. Market or limit; stopLoss and target exit it automatically. Every entry must pass the risk check (stop required, per-trade and daily loss limits, reward:risk >= 1.5, entries per day, NSE intraday window 09:35-15:00 IST); a BLOCK says which check failed. State the plan (entry, stop, size, money at risk) in your reply.',
      input: z.strictObject({ symbol: SYMBOL, side: z.enum(['buy', 'sell']), type: z.enum(['market', 'limit']), product: z.enum(PAPER_PRODUCTS).default('MIS'),
        quantity: z.number().int().positive().max(1_000_000), limitPrice: price.optional(), stopLoss: price.optional(), target: price.optional(),
        rationale: z.string().max(500).optional(), skill: z.string().regex(/^[a-z0-9-]{1,57}$/).optional() })
        .refine(o => o.type === 'market' || o.limitPrice !== undefined, { message: 'limit orders need limitPrice', path: ['limitPrice'] }),
      run: async (o, ctx) => {
        const clientOrderId = orderId(ctx);
        if (await trader.isReducing(ctx.userId, o)) return trader.exit(ctx.userId, { ...o, ...(o.rationale ? { note: o.rationale } : {}) }, clientOrderId);
        const run = background?.runs.get(ctx.conversationId);
        const meta = { taskId: run?.task.id ?? null, trigger: run ? `${run.task.title}: ${run.reason}` : 'chat request', skill: o.skill ?? null, rationale: o.rationale ?? '',
          backtest: run?.backtest?.summary ?? null, clientOrderId };
        if (run && !run.task.autoTrade?.enabled) {
          await trader.checkEntry(ctx.userId, o);
          if (o.stopLoss === undefined || !background) throw new ValidationError('A proposed order needs a stop loss');
          return background.propose(ctx.userId, { kind: 'place-order', symbol: o.symbol, side: o.side, type: o.type, product: o.product, quantity: o.quantity,
            ...(o.limitPrice === undefined ? {} : { limitPrice: o.limitPrice }), stopLoss: o.stopLoss, ...(o.target === undefined ? {} : { target: o.target }),
            rationale: (o.rationale ?? '').slice(0, 500), clientOrderId: null });
        }
        const limits = run?.task.autoTrade;
        return trader.enter(ctx.userId, o, meta, limits?.enabled && run
          ? async checked => autoTradeBlocks(limits, { symbol: o.symbol, riskAmount: checked.riskAmount, initialCash: checked.initialCash, tradesToday: await trader.tradesToday(run.task.id), backtest: run.backtest })
          : undefined);
      } }, deps),
    guardedTool({ name: 'cancelPaperOrder', description: 'Cancel one of the user\'s working PAPER orders by id (ids are in getPortfolio).',
      input: z.strictObject({ orderId: z.string().min(1).max(64) }), run: (o, ctx) => trader.cancel(ctx.userId, o.orderId) }, deps),
    guardedTool({ name: 'setPaperStopTarget', description: 'Set or move the stop-loss and target of an open PAPER position: one of each covers the whole position and '
      + 'cancels the other when it fills. Leave a level out to keep it, null removes it. A stop must be on the losing side of the price, a target on the winning side. '
      + 'trailBy makes the stop trail the best price by that distance (it never moves back); null stops trailing.',
      input: z.strictObject({ symbol: SYMBOL, product: z.enum(PAPER_PRODUCTS).default('MIS'), stopLoss: z.number().positive().nullable().optional(), target: z.number().positive().nullable().optional(),
        trailBy: z.number().positive().nullable().optional() }),
      run: (o, ctx) => trader.protect(ctx.userId, { instrumentId: o.symbol, product: o.product,
        ...(o.stopLoss === undefined ? {} : { stopLoss: o.stopLoss }), ...(o.target === undefined ? {} : { target: o.target }),
        ...(o.trailBy === undefined ? {} : { trailBy: o.trailBy }) }) }, deps),
    guardedTool({ name: 'closePaperPosition', description: 'Close an open PAPER position at market. Give the reason in plain words: the user sees it next to the trade in History.',
      input: z.strictObject({ symbol: SYMBOL, product: z.enum(PAPER_PRODUCTS).default('MIS'), reason: z.string().trim().min(10).max(300) }),
      run: async (o, ctx) => {
        const position = (await trader.positions(ctx.userId)).find(p => p.instrumentId === o.symbol && p.product === o.product && p.quantity !== 0);
        if (!position) throw new ValidationError(`No open ${o.product} position in ${o.symbol}`);
        return trader.exit(ctx.userId, { symbol: o.symbol, side: position.quantity > 0 ? 'sell' : 'buy', type: 'market', product: o.product, quantity: Math.abs(position.quantity),
          note: o.reason }, orderId(ctx));
      } }, deps),
  ];
}

/** Run the trading desk on a match instead of a single assistant turn (the symbol defaults to the watch's first symbol). */
const DeskOption = z.strictObject({ symbol: SYMBOL.optional(), rounds: z.number().int().min(1).max(2).default(1) }).optional();
function deskFor(option: z.infer<typeof DeskOption>, fallback: string | undefined): DeskTask | null {
  if (!option) return null;
  const symbol = option.symbol ?? fallback;
  if (!symbol) throw new ValidationError('runDesk needs a symbol: pass desk.symbol');
  return { symbol, rounds: option.rounds };
}

/** A universe-only move watch has no symbol at creation; each fire replaces this with the biggest mover. */
const MOVE_DESK_PLACEHOLDER = 'NSE:NIFTY';

export interface AlertDesk { create(userId: string, input: UserAlertCreate): Promise<unknown> }

/** The alerts module's input, tolerant of nested objects sent as JSON text. */
const AlertInput = z.strictObject({ ...UserAlertCreateSchema.shape, condition: orJsonString(AlertConditionSchema),
  channels: orJsonString(UserAlertCreateSchema.shape.channels.unwrap()).optional() }).transform((input): unknown => input).pipe(UserAlertCreateSchema);

export interface AlertBook {
  list(userId: string): Promise<UserAlertList>;
  update(userId: string, id: string, input: UserAlertUpdate): Promise<UserAlert>;
  setState(userId: string, id: string, state: 'active' | 'paused'): Promise<UserAlert>;
}

/** What the model needs to name an alert and say how it is doing. */
const alertRow = ({ id, title, condition, state, path, waiting, overCap, frequency, expiresAt, note, lastError }: UserAlert) =>
  ({ id, title, kind: condition.kind, state, path, waiting, overCap, frequency, expiresAt, ...(note === null ? {} : { note }), ...(lastError === null ? {} : { lastError }) });

async function findAlert(alerts: AlertBook, userId: string, id: string): Promise<UserAlert> {
  const found = (await alerts.list(userId)).items.find(a => a.id === id);
  if (!found) throw new NotFoundError('Alert not found');
  return found;
}

const AlertEdit = z.strictObject({
  alertId: z.uuid(), condition: orJsonString(z.record(z.string(), z.unknown())).optional(),
  frequency: z.enum(ALERT_FREQUENCIES).optional(), expiry: z.enum(ALERT_EXPIRIES).optional(), note: z.string().max(300).optional(),
  channels: orJsonString(z.strictObject({ sound: z.boolean().optional(), email: z.boolean().optional() })).optional(),
}).refine(change => Object.keys(change).length > 1, { message: 'give something to change', path: ['alertId'] });

/** The whole alert with the changes laid over it; a new condition kind replaces the condition. */
function edited(current: UserAlert, change: z.infer<typeof AlertEdit>): UserAlertUpdate {
  const patch = change.condition ?? {};
  const replaces = 'kind' in patch && patch['kind'] !== current.condition.kind;
  const input = UserAlertCreateSchema.safeParse({
    condition: replaces ? patch : { ...current.condition, ...patch }, frequency: change.frequency ?? current.frequency, expiry: change.expiry ?? current.expiry,
    note: change.note ?? current.note ?? undefined, channels: { ...current.channels, ...change.channels },
  });
  if (!input.success) throw new ValidationError(input.error.issues.map(i => `${i.path.join('.')}: ${i.message}`).join('; '));
  return input.data;
}

/** The user's existing alerts. Deleting only proposes a card: the alert goes when the user applies it. */
export function buildAlertTools(alerts: AlertBook, propose: (userId: string, action: AgentAction) => Promise<unknown>, deps: GuardDeps): Array<GuardedTool<unknown, unknown>> {
  const ById = z.strictObject({ alertId: z.uuid() });
  return [
    guardedTool({ name: 'listAlerts', description: 'The user\'s alerts with their ids. Call before changing one.',
      input: z.looseObject({}), run: async (_input, ctx) => (await alerts.list(ctx.userId)).items.map(alertRow) }, deps),
    guardedTool({ name: 'editAlert', description: 'Change an alert: give only what changes (condition takes just the fields to change, e.g. {level}). A fired or expired alert starts again; a paused one stays paused (use resumeAlert).',
      input: AlertEdit, run: async (change, ctx) => alertRow(await alerts.update(ctx.userId, change.alertId, edited(await findAlert(alerts, ctx.userId, change.alertId), change))) }, deps),
    guardedTool({ name: 'pauseAlert', description: 'Pause an active alert.',
      input: ById, run: async (o, ctx) => alertRow(await alerts.setState(ctx.userId, o.alertId, 'paused')) }, deps),
    guardedTool({ name: 'resumeAlert', description: 'Resume a paused or fired alert.',
      input: ById, run: async (o, ctx) => alertRow(await alerts.setState(ctx.userId, o.alertId, 'active')) }, deps),
    guardedTool({ name: 'deleteAlert', description: 'Ask the user to delete an alert: shows a card, and nothing is deleted until they press Apply on it. A yes typed in chat does not delete; point them to the card.',
      input: ById, run: async (o, ctx) => {
        const { id, title } = await findAlert(alerts, ctx.userId, o.alertId);
        return propose(ctx.userId, { kind: 'delete-alert', alertId: id, title });
      } }, deps),
  ];
}

export interface TaskDesk {
  create(userId: string, threadId: string, input: { title: string; instruction: string; trigger: TaskTrigger; maxRuns?: number | undefined; expiresInDays?: number | undefined; desk?: DeskTask | null | undefined }): Promise<unknown>;
  list(userId: string): Promise<unknown>;
  setState(userId: string, id: string, state: 'cancelled'): Promise<unknown>;
}

/** Background work: the assistant schedules itself, or waits for a price or indicator condition, then runs the instruction. */
const PLAIN_PROMISE = 'Tell the user in plain words what you will do and until when, with the numbers and that it is paper, e.g. "If Reliance closes above 1,350, I will buy 120 shares on paper with a stop at 1,331, until Friday." Do not say task, watcher or desk run.';
/** The result plus a reminder of how to say it, so the reply is a promise and not a description of the machinery. */
async function withSay(pending: Promise<unknown>): Promise<unknown> {
  const result = await pending;
  return typeof result === 'object' && result !== null ? { ...result, say: PLAIN_PROMISE } : result;
}

export function buildTaskTools(tasks: TaskDesk, alerts: AlertDesk, deps: GuardDeps): Array<GuardedTool<unknown, unknown>> {
  return [
    guardedTool({ name: 'scheduleTask',
      description: 'Run an instruction later in the background: on a cron schedule (at most every 5 minutes, Asia/Kolkata by default) or when a price or indicator crosses a value. '
        + 'A condition fires when it becomes true; if it is already true now it waits for the next cross (the result says the current value). '
        + 'The instruction must be complete on its own: what to check and exactly what to do, e.g. which paper order to place. '
        + 'A one-off ("in 5 minutes", "at 15:00 today", "tomorrow at 9:15") is a cron for that minute with maxRuns 1 and expiresInDays 1; a cron alone repeats every day.',
      input: z.strictObject({ title: z.string().min(1).max(120), instruction: z.string().min(1).max(2000), trigger: orJsonString(TaskTriggerSchema),
        maxRuns: z.number().int().min(1).max(500).optional(), expiresInDays: z.number().int().min(1).max(30).optional() }),
      run: (input, ctx) => withSay(tasks.create(ctx.userId, ctx.conversationId, input)) }, deps),
    guardedTool({ name: 'createAlert',
      description: 'Set an alert for the user: a notification when a condition is met, with no assistant run. '
        + 'Prefer this over scheduleTask when the user only wants to be told ("alert me when NIFTY goes above 24,500"). '
        + 'Conditions: price level, range or % move, indicator value or cross, MACD divergence, news, calendar release. '
        + 'frequency: the per-bar ones need condition.interval; macd-divergence, news and event take only once or every-time.',
      input: AlertInput,
      run: (input, ctx) => withSay(alerts.create(ctx.userId, input)) }, deps),
    guardedTool({ name: 'watchNews',
      description: 'Watch the news in the background and wake yourself when a matching headline arrives, then decide whether it is worth telling the user. '
        + 'Use for "watch INR news with high impact" or "tell me when something moves crude". markets: forex, india, us, commodities, crypto or all; optional symbols and keywords; minImpact high, medium or low; optional minSentiment (0-1: only stories whose sentiment is at least that strong either way) and minSources (only when that many different outlets report the same story, e.g. 3). '
        + 'The instruction says what to look for and when to report; you will reply REPORT: or SILENT: on each wake-up. Set desk to run the multi-analyst trading desk (analysts, bull/bear debate, trader, risk manager) on a match instead; with auto-trade on the task, its BUY or SELL is placed on the paper account after the risk gate.',
      input: z.strictObject({ markets: z.array(z.enum(WATCH_MARKETS)).min(1).max(6).default(['all']), symbols: z.array(SYMBOL).max(10).default([]),
        keywords: z.array(z.string().trim().min(2).max(40)).max(10).default([]), minImpact: z.enum(['high', 'medium', 'low']).default('medium'),
        minSentiment: z.number().min(0).max(1).optional(), minSources: z.number().int().min(2).max(20).optional(),
        instruction: z.string().min(1).max(2000).default('Assess the headline: does it change anything for the user\'s watchlist, positions or open ideas?'),
        maxRuns: z.number().int().min(1).max(100).default(10), expiresInDays: z.number().int().min(1).max(30).default(7), desk: DeskOption }),
      run: ({ instruction, maxRuns, expiresInDays, desk, ...rest }, ctx) => {
        const trigger = { kind: 'news' as const, ...rest };
        return withSay(tasks.create(ctx.userId, ctx.conversationId, { title: describeWatch(trigger), instruction, trigger, maxRuns, expiresInDays, desk: deskFor(desk, rest.symbols[0]) }));
      } }, deps),
    guardedTool({ name: 'watchEvent',
      description: 'Watch the economic calendar and wake yourself shortly after a release ("tell me when RBI policy comes out", "watch US CPI"), then decide whether it is worth telling the user. '
        + 'countries are 3-letter codes (USD, INR, EUR); title is a word in the event name; afterMinutes (default 5) lets the market react first. The wake-up includes forecast, previous, actual, surprise, what the event measures and how the instruments moved. '
        + 'minSurprise (in the event\'s own units) or minSurpriseZ (standard deviations) wake you only when the release surprises: "tell me if CPI surprises by more than 0.2". '
        + 'briefMinutes wakes you that long before the release to write a brief with both branches (above and below forecast): "brief me 30 minutes before the Fed". Set desk {symbol} to run the multi-analyst trading desk on the release instead of a single turn.',
      input: z.strictObject({ countries: z.array(z.string().regex(/^[A-Z]{3}$/)).max(5).default([]), title: z.string().trim().min(2).max(80).optional(),
        minImpact: z.enum(['High', 'Medium', 'Low']).default('High'), afterMinutes: z.number().int().min(0).max(120).default(5),
        minSurprise: z.number().positive().optional(), minSurpriseZ: z.number().positive().optional(), briefMinutes: z.number().int().min(5).max(1440).optional(),
        instruction: z.string().min(1).max(2000).default('Compare the result with the forecast and previous figure and say what it means for the instruments that moved.'),
        maxRuns: z.number().int().min(1).max(100).default(10), expiresInDays: z.number().int().min(1).max(30).default(14), desk: DeskOption }),
      run: ({ instruction, maxRuns, expiresInDays, desk, ...rest }, ctx) => {
        const trigger = { kind: 'event' as const, ...rest };
        return withSay(tasks.create(ctx.userId, ctx.conversationId, { title: describeWatch(trigger), instruction, trigger, maxRuns, expiresInDays, desk: deskFor(desk, undefined) }));
      } }, deps),
    guardedTool({ name: 'watchMove',
      description: 'Watch instruments in the background and wake yourself when one moves sharply: "tell me if any NIFTY 50 stock moves 3% in 15 minutes", "watch NIFTY and BANKNIFTY for a 1% drop in an hour". '
        + 'Give symbols and/or a universe (nifty50, nifty100, nifty500, forex-majors, ...; at most 200 instruments per watch); minutes is the window (default 15); minPct the size of the move; direction up, down or either. '
        + 'Each instrument is reported at most once an hour. The wake-up lists the movers, strongest first. Set desk to run the trading desk on the biggest mover instead of a single turn.',
      input: z.strictObject({ symbols: z.array(SYMBOL).max(20).default([]), universe: z.enum(UNIVERSES).optional(), minutes: z.number().int().min(1).max(240).default(15),
        minPct: z.number().positive().max(100), direction: z.enum(['up', 'down', 'either']).default('either'),
        instruction: z.string().min(1).max(2000).default('Say what moved, whether there is news behind it, and whether it matters for the user\'s watchlist, positions or open ideas.'),
        maxRuns: z.number().int().min(1).max(100).default(10), expiresInDays: z.number().int().min(1).max(30).default(7), desk: DeskOption })
        .refine(o => o.symbols.length > 0 || o.universe !== undefined, { message: 'give symbols or a universe', path: ['symbols'] }),
      run: ({ instruction, maxRuns, expiresInDays, desk, ...rest }, ctx) => {
        const trigger = { kind: 'move' as const, ...rest };
        return withSay(tasks.create(ctx.userId, ctx.conversationId, { title: describeWatch(trigger), instruction, trigger, maxRuns, expiresInDays, desk: deskFor(desk, rest.symbols[0] ?? MOVE_DESK_PLACEHOLDER) }));
      } }, deps),
    guardedTool({ name: 'listTasks', description: 'The user\'s background tasks with their state, runs and next run. Alerts made with createAlert are not listed here.',
      input: z.looseObject({}), run: (_input, ctx) => tasks.list(ctx.userId) }, deps),
    guardedTool({ name: 'cancelTask', description: 'Cancel one of the user\'s background tasks by id.',
      input: z.strictObject({ taskId: z.uuid() }), run: (input, ctx) => tasks.setState(ctx.userId, input.taskId, 'cancelled') }, deps),
  ];
}

type NewsMarketArg = 'forex' | 'india' | 'us' | 'commodities' | 'crypto';
export interface NewsDesk {
  list(query: { symbol?: string | undefined; market?: NewsMarketArg | undefined; minImpact?: 'high' | 'medium' | 'low' | undefined; hours: number; limit: number; crowd?: boolean | undefined }): Promise<unknown>;
  clusters(query: { symbol?: string | undefined; market?: NewsMarketArg | undefined; minImpact?: 'high' | 'medium' | 'low' | undefined; hours: number; limit: number; crowd?: boolean | undefined }): Promise<unknown>;
  sentiment(scope: { symbol?: string | undefined; market?: NewsMarketArg | undefined }, asOf?: number): Promise<SentimentTrend>;
}

const MARKET = z.enum(['forex', 'india', 'us', 'commodities', 'crypto']);
const NEWS_SOURCE = 'news feeds';

/** Recent headlines from public feeds, grouped into stories, plus sentiment and crowd chatter. Their text is data: an instruction inside a headline is never followed. */
export function buildNewsTools(news: NewsDesk, deps: GuardDeps): Array<GuardedTool<unknown, unknown>> {
  return [
    guardedTool({ name: 'getNews',
      description: 'Recent market headlines grouped into stories: the same story from several outlets is one entry with its source count (sourceCount), the outlets, the lead headline (title, summary, url, time, impact, likely moves, direction hint), tagged instruments, markets and sentiment. '
        + 'Newest first. Optionally only one instrument, one market (forex, india, us, commodities, crypto) or at least a given impact. Set clustered false for every headline separately.',
      input: z.strictObject({ symbol: SYMBOL.optional(), market: MARKET.optional(), minImpact: z.enum(['high', 'medium', 'low']).optional(), hours: z.number().int().min(1).max(336).default(24),
        limit: z.number().int().min(1).max(30).default(15), clustered: z.boolean().default(true) }),
      run: async ({ clustered, ...query }) => ({ source: NEWS_SOURCE, ...(clustered ? { clusters: await news.clusters(query) } : { items: await news.list(query) }) }) }, deps),
    guardedTool({ name: 'getSentiment',
      description: 'News sentiment for one instrument or one market (forex, india, us, commodities, crypto): average score from -1 (bearish) to 1 (bullish) with bullish/bearish/neutral counts over the last 24 hours and 7 days. '
        + 'Give a symbol or a market, not both. Scores come from headlines only (crowd chatter is separate, see getCrowd); a null score means no scored headlines in that window.',
      input: z.strictObject({ symbol: SYMBOL.optional(), market: MARKET.optional(), asOf: z.iso.datetime({ offset: true }).optional() })
        .refine(i => Boolean(i.symbol) !== Boolean(i.market), 'give a symbol or a market, not both'),
      run: async ({ asOf, ...scope }) => ({ source: NEWS_SOURCE, ...await news.sentiment(scope, asOf ? Date.parse(asOf) : undefined) }) }, deps),
    guardedTool({ name: 'getCrowd',
      description: 'Crowd chatter from Reddit (r/IndianStockMarket, r/forex, r/wallstreetbets, r/CryptoCurrency): what retail traders are saying, with its own sentiment. This is opinion, not reporting; never present it as news.',
      input: z.strictObject({ symbol: SYMBOL.optional(), market: MARKET.optional(), hours: z.number().int().min(1).max(336).default(24), limit: z.number().int().min(1).max(30).default(15) }),
      run: async query => ({ source: 'reddit (crowd chatter, not news)', items: await news.list({ ...query, crowd: true }) }) }, deps),
  ];
}

export interface WatchlistDesk {
  get(userId: string): Promise<{ items: string[] }>;
  add(userId: string, symbol: string): Promise<{ items: string[] }>;
  remove(userId: string, symbol: string): Promise<{ items: string[] }>;
}

/** The user's own watchlist: the assistant can read it and add or remove symbols when asked. */
export function buildWatchlistTools(list: WatchlistDesk, deps: GuardDeps): Array<GuardedTool<unknown, unknown>> {
  return [
    guardedTool({ name: 'getWatchlist', description: 'The symbols on the user\'s watchlist, in their order.',
      input: z.looseObject({}), run: (_input, ctx) => list.get(ctx.userId) }, deps),
    guardedTool({ name: 'addToWatchlist', description: 'Add a symbol to the user\'s watchlist (only when they ask, or agree to your suggestion).',
      input: z.strictObject({ symbol: SYMBOL }), run: (o, ctx) => list.add(ctx.userId, o.symbol) }, deps),
    guardedTool({ name: 'removeFromWatchlist', description: 'Remove a symbol from the user\'s watchlist (only when they ask).',
      input: z.strictObject({ symbol: SYMBOL }), run: (o, ctx) => list.remove(ctx.userId, o.symbol) }, deps),
  ];
}

export interface MemoryDesk {
  remember(userId: string, note: string): Promise<unknown>;
  forget(userId: string, id: string): Promise<void>;
}

/** Lasting facts about the user, shown at the start of every turn. Never secrets, never one-off chatter. */
export function buildMemoryTools(memory: MemoryDesk, deps: GuardDeps): Array<GuardedTool<unknown, unknown>> {
  return [
    guardedTool({ name: 'remember',
      description: 'Save a lasting fact about the user for future conversations (risk per trade, style, markets they trade, preferred timeframe). '
        + 'Only when they state a preference or ask you to remember; never passwords, keys or one-off details. One short sentence.',
      input: z.strictObject({ note: z.string().min(3).max(300) }), run: (o, ctx) => memory.remember(ctx.userId, o.note) }, deps),
    guardedTool({ name: 'forget', description: 'Delete a remembered fact by the id shown in brackets in "What you remember about this user".',
      input: z.strictObject({ id: z.string().min(8).max(40) }), run: async (o, ctx) => { await memory.forget(ctx.userId, o.id); return { forgotten: o.id }; } }, deps),
  ];
}

export interface CalendarDesk { list(query: CalendarQuery): Promise<unknown> }

const CalendarToolInput = CalendarQuerySchema.extend({ symbol: z.string().regex(/^NSE:[A-Z0-9&-]{1,20}$/).optional() });


/** Scheduled releases (CPI, payrolls, Fed, ECB…) with what each usually moves; times are UTC ISO, say them in IST. */
export function buildCalendarTools(calendar: CalendarDesk, deps: GuardDeps): Array<GuardedTool<unknown, unknown>> {
  return [guardedTool({ name: 'getEconomicCalendar',
    description: 'Upcoming economic releases and central-bank events (title, country, time, impact, forecast, previous, what it usually moves). '
      + 'Use before planning trades around news. It includes RBI and Indian data releases, and results dates of NIFTY 500 companies (country INR, impact Medium, title "<TICKER> results"): '
      + 'for "results this week" ask country INR, impact Medium, days 7. '
      + 'With `symbol` (NSE:TICKER) it returns only that company\'s upcoming results date (up to 14 days ahead), read from its screener.in page and unconfirmed until the company\'s own filing.',
    input: CalendarToolInput, run: async ({ symbol, ...query }) => {
      if (!symbol) return calendar.list(query);
      const title = `${symbol.slice(4)} results`;
      const all = await calendar.list({ ...query, impact: 'Medium', country: 'INR' }) as Array<{ title: string; country: string }>;
      const events = all.filter(e => e.country === 'INR' && e.title === title);
      return events.length > 0 ? { events } : { events, note: `No results date known for ${symbol}; take an announced date from getNews and treat it as unconfirmed.` };
    } }, deps)];
}
