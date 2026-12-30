import { randomUUID } from 'node:crypto';
import { Logger, Module } from '@nestjs/common';
import type { Redis } from 'ioredis';
import type { AgentAction, PineCheck, TradePlanDto, TradePlanInput } from '@aitrader/contracts';
import { UnavailableError, ValidationError } from '../../shared/errors';
import { APP_CONFIG, type AppConfig } from '../../shared/config';
import { DB, type Database } from '../../shared/database';
import { JobScheduler } from '../../shared/jobs';
import { REDIS } from '../../shared/redis';
import { AuthModule } from '../auth/auth.module';
import { IndicatorService } from '../indicators/application/index';
import { PineScripts } from '../pine-scripts/application/index';
import { PineScriptsModule } from '../pine-scripts/pine-scripts.module';
import { IndicatorsModule } from '../indicators/indicators.module';
import { SearchInstruments } from '../instruments/application/index';
import { InstrumentsModule } from '../instruments/instruments.module';
import { GetQuote, MarketDataService } from '../market-data/application/index';
import { MarketDataModule } from '../market-data/market-data.module';
import { NewsService } from '../news/application/index';
import { NewsModule } from '../news/news.module';
import { ResearchService } from '../research/application/index';
import { ResearchModule } from '../research/research.module';
import { EconomicCalendar } from '../calendar/application/index';
import { BacktestRunner, Strategies } from '../strategies/application/index';
import { UserAlerts } from '../user-alerts/application/index';
import { UserAlertsModule } from '../user-alerts/user-alerts.module';
import { StrategiesModule } from '../strategies/strategies.module';
import { buildBacktestTools } from './application/backtest-tools';
import { buildDepthTools } from './application/depth-tools';
import { buildMarketStatusTools, deskMarketLine } from './application/market-status-tools';
import { buildEventScorecardTools } from './application/event-tools';
import { buildResearchTools } from './application/research-tools';
import { buildFundamentalsTools } from './application/fundamentals-tools';
import { buildOptionsTools } from './application/options-tools';
import { OptionsService } from '../options/application/index';
import { OptionsModule } from '../options/options.module';
import { EventScorecards } from '../calendar/application/index';
import { MinuteBars } from '../market-data/application/index';
import { buildScreenerTools } from './application/screener-tools';
import { buildUniverseTools } from './application/universe-tools';
import { FundamentalsService, UsFundamentalsService, isUsListing } from '../fundamentals/application/index';
import { FundamentalsModule } from '../fundamentals/fundamentals.module';
import { Universes } from '../instruments/application/index';
import { UniversesModule } from '../instruments/universes.module';
import { ReadDepth } from '../market-data/application/index';
import { ScanService, listPresets } from '../screener/application/index';
import { ScreenerModule } from '../screener/screener.module';
import type { GuardDeps, GuardedTool } from './application/guarded-tool';
import { CalendarModule } from '../calendar/calendar.module';
import { Watchlists } from '../watchlists/application/index';
import { WatchlistsModule } from '../watchlists/watchlists.module';
import { Notifications } from '../notifications/application/index';
import { NotificationsModule } from '../notifications/notifications.module';
import { CancelOrder, PlaceOrder, ProtectPosition, ReadPortfolio } from '../paper-trading/application/index';
import { PaperTradingModule } from '../paper-trading/paper-trading.module';
import { ActionsController } from './api/actions.controller';
import { ChatController } from './api/chat.controller';
import { TasksController } from './api/tasks.controller';
import { PromptsController } from './api/prompts.controller';
import { ActionCards } from './application/action-cards';
import { AgentTasks } from './application/agent-tasks';
import { buildCalcTool, buildCalendarTools, buildMemoryTools, buildNewsTools, buildPaperTools, buildSkillTools, buildAlertTools, buildTaskTools, buildWatchlistTools } from './application/power-tools';
import { AgentMemory } from './application/agent-memory';
import { AgentProfileService } from './application/agent-profile';
import { buildProfileTools } from './application/profile-tools';
import { TurnToolLog } from './application/turn-tool-log';
import { DrizzleProfileStore, DrizzleSignalStore } from './infrastructure/drizzle-profile.store';
import { ProfileController } from './api/profile.controller';
import { DrizzleMemoryStore } from './infrastructure/drizzle-memory.store';
import { MemoryController } from './api/memory.controller';
import { buildTradePlanTools } from './application/trade-plan-tools';
import { buildDeskTools } from './application/desk-tools';
import { ToolLoader, buildLoadTools, gateTools, groupOf } from './application/tool-groups';
import { buildActionTools, buildIndicatorTools } from './application/action-tools';
import { ChatService, type AgentRunner, type WindowLimiter } from './application/chat-service';
import { DrawingService } from './application/drawing-service';
import { PromptRegistry } from './application/prompt-registry';
import { buildReadTools } from './application/read-tools';
import { Threads } from './application/threads';
import { AgentTrader, BackgroundRuns, TradeLog, type TradeJournal } from './application/agent-trader';
import { BrokerVenue, VenueRouter } from './application/execution-venue';
import { EXECUTION_SETTINGS, TradesController, type ExecutionSettings } from './api/trades.controller';
import { DrizzleExecutionPrefs } from './infrastructure/drizzle-execution-prefs';
import { DrizzleTradeJournal } from './infrastructure/drizzle-trade-journal';
import { PaperVenue } from './infrastructure/paper-venue';
import { AsOfDeskData } from './application/desk-data';
import { DeskBacktests } from './application/desk-backtest';
import { DeskTaskRunner } from './application/desk-task';
import { buildSetupBacktest } from './application/desk-setup-backtest';
import { TradingDesk, type DeskModel } from './application/trading-desk';
import { DeskController } from './api/desk.controller';
import { AgentQueueController } from './api/agent-queue.controller';
import { AiDeskModel } from './infrastructure/ai-desk-model';
import { WhatToWatch, type WatchQuote } from './application/what-to-watch';
import { ReleaseWatch } from './application/release-watch';
import { TASKS_THREAD_TITLE, taskThreadId } from './application/task-thread';
import { DataGaps } from './application/data-gaps';
import { PlanTracker, type PlanOrigin } from './application/plan-tracker';
import type { PlanCheck } from './domain/plan-checks';
import { DrizzlePlanHistory } from './infrastructure/drizzle-plan-history';
import { DrizzlePlanOutcomeStore } from './infrastructure/drizzle-plan-outcome.store';
import { PlanGradingJob } from './infrastructure/plan-grading.job';
import { DrizzleDataGapsStore } from './infrastructure/drizzle-data-gaps.store';
import { DataGapsController, OpsDataGapsController } from './api/data-gaps.controller';
import { OpsTrackRecordController, TrackRecordController } from './api/track-record.controller';
import { PlanTrackRecord } from './application/plan-track-record';
import { buildTrackRecordTools } from './application/track-record-tools';
import { SmokeController } from './api/smoke.controller';
import { buildWhatToWatchTools } from './application/what-to-watch-tools';
import { buildViewTools } from './application/view-tools';
import { DrizzleWhatToWatchStore } from './infrastructure/drizzle-what-to-watch.store';
import { WhatToWatchJob } from './infrastructure/what-to-watch.job';
import { WhatToWatchController } from './api/what-to-watch.controller';
import { AssistantPrefsController } from './api/assistant-prefs.controller';
import { AssistantPrefsService } from './application/assistant-prefs';
import { DrizzleAssistantPrefsStore } from './infrastructure/drizzle-assistant-prefs.store';
import { users as usersTable } from '../../shared/database/schema';
import { WatchDraftSchema } from '@aitrader/contracts';
import { DrizzleDeskBacktestStore, DrizzleDeskRunStore } from './infrastructure/drizzle-desk.stores';
import { AgentTaskJob } from './infrastructure/agent-task.job';
import { AgentRunQueue } from './infrastructure/agent-run-queue';
import { RUN_QUEUE } from './application/run-queue';
import { RunProcessor } from './application/run-processor';
import { TaskFirer } from './application/task-firer';
import { MarketConditionReader } from './infrastructure/condition-reader';
import { FeedWatchReader } from './infrastructure/feed-watch-reader';
import { DrizzleActionStore } from './infrastructure/drizzle-action.store';
import { DrizzleTaskStore } from './infrastructure/drizzle-task.store';
import { DrizzleThreadStore, DrizzleTurnStore } from './infrastructure/drizzle-chat.stores';
import { DrizzlePromptStore } from './infrastructure/drizzle-prompt.store';
import { FilePromptDefaults } from './infrastructure/file-prompt.defaults';
import { MastraRunner } from './infrastructure/mastra-runner';
import { createLanguageModel, parseModelSpec } from '../../shared/llm/model-factory';
import { RedisWindowLimiter } from './infrastructure/redis-window-limiter';

const logger = new Logger('Agent');
const RUNNER = Symbol('AGENT_RUNNER');
const LIMITER = Symbol('AGENT_LIMITER');
/** Tools that read other modules' data (order book, fundamentals, universes, scans), built with the guard once the runner exists. */
const DATA_TOOLS = Symbol('AGENT_DATA_TOOLS');
type DataTools = (deps: GuardDeps) => Array<GuardedTool<unknown, unknown>>;
const TRADE_JOURNAL = Symbol('AGENT_TRADE_JOURNAL');
const toolLimit = (key: string): [number, number] => (key.startsWith('agent:conversation:') ? [120, 600_000] : [30, 60_000]);

interface ToolServices {
  quote: GetQuote; market: MarketDataService; search: SearchInstruments; portfolio: ReadPortfolio; indicators: IndicatorService; cards: ActionCards;
  dataTools: DataTools; trader: AgentTrader; runs: BackgroundRuns; place: PlaceOrder; cancel: CancelOrder; prompts: PromptRegistry; tasks: AgentTasks; alerts: UserAlerts; news: NewsService; watchlist: Watchlists; memory: AgentMemory; profile: AgentProfileService; toolLog: TurnToolLog; calendar: EconomicCalendar; runner: BacktestRunner; strategies: Strategies; desk: TradingDesk; gaps: DataGaps; plans: PlanTracker; track: PlanTrackRecord;
}

/** No AGENT_MODEL: the assistant is off and says so. A bad model setting fails at boot, naming the .env key. */
function createRunner(config: AppConfig, services: ToolServices, limiter: WindowLimiter): AgentRunner | null {
  if (!config.AGENT_MODEL) { logger.warn('Assistant disabled: AGENT_MODEL is not set'); return null; }
  const primary = createLanguageModel(parseModelSpec(config.AGENT_MODEL), config);
  const fallback = config.AGENT_FALLBACK_MODEL ? createLanguageModel(parseModelSpec(config.AGENT_FALLBACK_MODEL), config) : undefined;
  const deps = {
    limiter: { take: (key: string) => limiter.take(key, ...toolLimit(key)) },
    audit: (entry: { tool: string; userId: string; conversationId: string; turnId: string; args: unknown; outcome: string; ms: number; detail?: string | undefined }) => {
      if (entry.outcome === 'ok') services.toolLog.add(entry.turnId, entry.tool);
      services.gaps.note(entry);
      logger.log({ message: 'agent tool call', tool: entry.tool, userId: entry.userId, conversationId: entry.conversationId, turnId: entry.turnId, outcome: entry.outcome, ms: entry.ms });
    },
  };
  const planDeps = { account: (userId: string, symbol: string) => services.trader.account(userId, symbol), propose: (userId: string, action: AgentAction) => services.cards.propose(userId, action), id: () => randomUUID(),
    check: (input: TradePlanInput, at?: number) => services.plans.check(input, at), record: (userId: string, plan: TradePlanDto, check: PlanCheck | null, origin?: PlanOrigin) => services.plans.record(userId, plan, check, origin),
    verdict: (setup: { symbol: string; skill: string | null; againstTrend: boolean | null }) => services.track.verdict(setup),
    calibrate: (stated: number) => services.track.calibrate(stated) };
  const loader = new ToolLoader();
  const all = [...buildReadTools(services, deps), ...buildIndicatorTools(services.indicators, deps), ...buildActionTools(services.cards, deps),
    ...buildCalcTool(deps), ...buildTradePlanTools(planDeps, deps), ...buildSkillTools(services.prompts, deps), ...buildPaperTools(services.trader, deps, { runs: services.runs, propose: (userId, action) => services.cards.propose(userId, action) }), ...buildTaskTools(services.tasks, services.alerts, deps), ...buildAlertTools(services.alerts, (userId, action) => services.cards.propose(userId, action), deps), ...buildNewsTools(services.news, deps), ...buildWatchlistTools(services.watchlist, deps), ...buildMemoryTools(services.memory, deps), ...buildProfileTools(services.profile, deps), ...buildCalendarTools(services.calendar, deps), ...buildTrackRecordTools(services.track, deps),
    ...services.dataTools(deps), ...buildBacktestTools({ runner: services.runner, strategies: services.strategies }, deps,
      (ctx, note) => { services.runs.noteBacktest(ctx.conversationId, note); }),
    ...buildDeskTools({ ...planDeps, run: (userId, request, signal) => services.desk.run(userId, request, signal) }, deps)];
  const tools = [...gateTools(all, loader), ...buildLoadTools(loader, deps)];
  logger.log(`Assistant model ${config.AGENT_MODEL}${config.AGENT_FALLBACK_MODEL ? `, fallback ${config.AGENT_FALLBACK_MODEL}` : ''}`);
  return new MastraRunner({ name: config.AGENT_MODEL, primary, ...(fallback ? { fallback } : {}), tools, activeTools: ctx => loader.active(ctx.turnId), endTurn: ctx => { loader.end(ctx.turnId); } });
}

/** The runtime's description of a script, or the error with its line; an unavailable runtime stays an error to the caller. */
async function checkPine(indicators: IndicatorService, source: string): Promise<PineCheck> {
  try { return { ok: true, definition: await indicators.describe(source) }; }
  catch (error) {
    if (!(error instanceof ValidationError)) throw error;
    const line = error.details?.['line'];
    return { ok: false, error: error.message.slice(0, 300), ...(typeof line === 'number' && line > 0 ? { line } : {}) };
  }
}

/** The user's "Tasks" thread, created on first use, for assistant tasks that have no conversation of their own. */
async function ensureTaskThread(db: Database, userId: string): Promise<string> {
  const id = taskThreadId(userId);
  await new DrizzleThreadStore(db).ensure(userId, id, TASKS_THREAD_TITLE);
  return id;
}

@Module({
  imports: [AuthModule, InstrumentsModule, MarketDataModule, PaperTradingModule, IndicatorsModule, PineScriptsModule, NewsModule, ResearchModule, NotificationsModule, WatchlistsModule, CalendarModule, StrategiesModule, FundamentalsModule, UniversesModule, ScreenerModule, OptionsModule, UserAlertsModule],
  controllers: [DataGapsController, OpsDataGapsController, TrackRecordController, OpsTrackRecordController, SmokeController, AssistantPrefsController, WhatToWatchController, PromptsController, ChatController, ActionsController, TasksController, MemoryController, ProfileController, TradesController, DeskController, AgentQueueController],
  providers: [
    { provide: PromptRegistry, inject: [DB], useFactory: (db: Database) => new PromptRegistry(new DrizzlePromptStore(db), new FilePromptDefaults()) },
    { provide: LIMITER, inject: [REDIS], useFactory: (redis: Redis) => new RedisWindowLimiter(redis) },
    { provide: TRADE_JOURNAL, inject: [DB], useFactory: (db: Database): TradeJournal => new DrizzleTradeJournal(db) },
    { provide: DrizzleExecutionPrefs, inject: [DB], useFactory: (db: Database) => new DrizzleExecutionPrefs(db) },
    { provide: VenueRouter, inject: [ReadPortfolio, PlaceOrder, CancelOrder, ProtectPosition, GetQuote, DrizzleExecutionPrefs, APP_CONFIG],
      useFactory: (portfolio: ReadPortfolio, place: PlaceOrder, cancel: CancelOrder, protect: ProtectPosition, quote: GetQuote, prefs: DrizzleExecutionPrefs, config: AppConfig) =>
        new VenueRouter(new PaperVenue({ place, cancel, protect, portfolio, quote }), new BrokerVenue(), prefs, { mode: config.EXECUTION_MODE, nodeEnv: config.NODE_ENV }) },
    { provide: EXECUTION_SETTINGS, inject: [DrizzleExecutionPrefs, APP_CONFIG],
      useFactory: (prefs: DrizzleExecutionPrefs, config: AppConfig): ExecutionSettings => ({ mode: config.EXECUTION_MODE, allowed: config.EXECUTION_MODE === 'broker' && config.NODE_ENV !== 'production',
        enabled: userId => prefs.enabled(userId), set: (userId, value) => prefs.set(userId, value) }) },
    { provide: AgentTrader, inject: [VenueRouter, TRADE_JOURNAL],
      useFactory: (venues: VenueRouter, journal: TradeJournal) => new AgentTrader(venues.routed(), journal, { now: Date.now, id: randomUUID }) },
    { provide: TradeLog, inject: [VenueRouter, TRADE_JOURNAL], useFactory: (venues: VenueRouter, journal: TradeJournal) => new TradeLog(journal, venues.routed()) },
    { provide: BackgroundRuns, useFactory: () => new BackgroundRuns() },
    { provide: ActionCards, inject: [DB, IndicatorService, MarketDataService, PineScripts, AgentTrader, AgentProfileService, UserAlerts],
      useFactory: (db: Database, indicators: IndicatorService, market: MarketDataService, scripts: PineScripts, trader: AgentTrader, profile: AgentProfileService, alerts: UserAlerts) => {
        const drawings = new DrawingService(market);
        return new ActionCards(new DrizzleActionStore(db), { indicators: () => indicators.list(), draw: intent => drawings.compute(intent), checkPine: source => checkPine(indicators, source),
          savePine: async (userId, name, source) => (await scripts.create(userId, { name, source })).id,
          signal: (userId, input) => profile.signal(userId, input),
          deleteAlert: (userId, alertId) => alerts.remove(userId, [alertId]),
          submitOrder: async (userId, a) => {
            const clientOrderId = `agent-card-${randomUUID().slice(0, 8)}`;
            await trader.enter(userId, a, { taskId: null, trigger: 'confirmed proposal', skill: null, rationale: a.rationale, backtest: null, clientOrderId });
            return clientOrderId;
          } }, { now: Date.now, id: randomUUID });
      } },
    { provide: AssistantPrefsService, inject: [DB, APP_CONFIG], useFactory: (db: Database, config: AppConfig) => new AssistantPrefsService(new DrizzleAssistantPrefsStore(db), config.ASSISTANT_AUTONOMY === 'on') },
    { provide: AgentTasks, inject: [DB, GetQuote, IndicatorService, NewsService, EconomicCalendar, ScanService, MinuteBars, Universes, EventScorecards, ReadPortfolio, AssistantPrefsService],
      useFactory: (db: Database, quote: GetQuote, indicators: IndicatorService, news: NewsService, calendar: EconomicCalendar, scans: ScanService, minutes: MinuteBars, universes: Universes,
        scorecards: EventScorecards, portfolio: ReadPortfolio, prefs: AssistantPrefsService) =>
        new AgentTasks(new DrizzleTaskStore(db), new MarketConditionReader(quote, indicators), new FeedWatchReader(news, calendar, quote, (spec, userId) => scans.scan(userId, spec), {
          // From the newest bar: delayed feeds (US, 15 min) would otherwise compare the wrong window.
          moves: (symbols, minutesBack, now) => minutes.changePct(symbols, minutesBack, now, { fromNewest: true }),
          members: async (universe, userId) => (await universes.members(universe, userId)).map(m => m.symbol),
          scorecard: event => scorecards.get({ title: event.title, country: event.country, limit: 12 }),
          positions: async (userId, symbols) => (await portfolio.positions(userId)).filter(p => p.quantity !== 0 && symbols.includes(p.instrumentId))
            .map(p => ({ symbol: p.instrumentId, quantity: Math.abs(p.quantity), side: p.quantity > 0 ? 'long' : 'short' })),
        }), { now: Date.now, id: randomUUID }, prefs) },
    { provide: DATA_TOOLS, inject: [ReadDepth, FundamentalsService, Universes, ScanService, AgentTasks, EventScorecards, ResearchService, OptionsService, WhatToWatch, UsFundamentalsService],
      useFactory: (depth: ReadDepth, fundamentals: FundamentalsService, universes: Universes, scans: ScanService, tasks: AgentTasks, scorecards: EventScorecards, research: ResearchService, options: OptionsService, watch: WhatToWatch, usFundamentals: UsFundamentalsService): DataTools => deps => [
        ...buildWhatToWatchTools(watch, deps),
        ...buildViewTools(deps),
        ...buildResearchTools({ search: query => research.search(query, AbortSignal.timeout(25_000)) }, deps),
        ...buildEventScorecardTools(scorecards, deps),
        ...buildMarketStatusTools(deps),
        ...buildDepthTools({ read: symbol => depth.execute(symbol) }, deps),
        ...buildFundamentalsTools({ get: (symbol, asOf) => fundamentals.get(symbol, asOf === undefined ? {} : { asOf }),
          us: symbol => (isUsListing(symbol) ? usFundamentals.get(symbol, AbortSignal.timeout(20_000)).then(r => r as unknown as Record<string, unknown> | null) : undefined) }, deps),
        ...buildOptionsTools(options, deps),
        ...buildUniverseTools(universes, deps),
        ...buildScreenerTools(scans, listPresets(), tasks, deps)] },
    { provide: RUNNER, inject: [APP_CONFIG, GetQuote, MarketDataService, SearchInstruments, ReadPortfolio, IndicatorService, ActionCards, PlaceOrder, CancelOrder, PromptRegistry, AgentTasks, NewsService, Watchlists, AgentMemory, AgentProfileService, TurnToolLog, EconomicCalendar, BacktestRunner, Strategies, LIMITER, AgentTrader, BackgroundRuns, DATA_TOOLS, TradingDesk, DataGaps, PlanTracker, PlanTrackRecord, UserAlerts],
      useFactory: (config: AppConfig, quote: GetQuote, market: MarketDataService, search: SearchInstruments, portfolio: ReadPortfolio, indicators: IndicatorService,
        cards: ActionCards, place: PlaceOrder, cancel: CancelOrder, prompts: PromptRegistry, tasks: AgentTasks, news: NewsService, watchlist: Watchlists, memory: AgentMemory, profile: AgentProfileService, toolLog: TurnToolLog, calendar: EconomicCalendar, runner: BacktestRunner, strategies: Strategies, limiter: WindowLimiter, trader: AgentTrader, runs: BackgroundRuns, dataTools: DataTools, desk: TradingDesk, gaps: DataGaps, plans: PlanTracker, track: PlanTrackRecord, alerts: UserAlerts) =>
        createRunner(config, { quote, market, search, portfolio, indicators, cards, dataTools, trader, runs, place, cancel, prompts, tasks, alerts, news, watchlist, memory, profile, toolLog, calendar, runner, strategies, desk, gaps, plans, track }, limiter) },
    { provide: PlanTracker, inject: [DB, MarketDataService], useFactory: (db: Database, market: MarketDataService) => new PlanTracker(new DrizzlePlanOutcomeStore(db), {
        latest: async (symbol, interval, limit, before) => (await market.bars(symbol, interval, { before }, limit)).bars.slice().sort((a, b) => a.time - b.time),
        since: async (symbol, interval, from) => (await market.bars(symbol, interval, { since: from }, 1000)).bars.filter(b => b.time >= from).sort((a, b) => a.time - b.time),
      }, new DrizzlePlanHistory(db), Date.now) },
    { provide: PlanTrackRecord, inject: [DB], useFactory: (db: Database) => new PlanTrackRecord(new DrizzlePlanOutcomeStore(db), Date.now) },
    { provide: PlanGradingJob, inject: [JobScheduler, PlanTracker], useFactory: (scheduler: JobScheduler, plans: PlanTracker) => new PlanGradingJob(scheduler, plans) },
    { provide: DataGaps, inject: [DB], useFactory: (db: Database) => new DataGaps(new DrizzleDataGapsStore(db), (message, detail) => { logger.warn({ message, ...detail }); }) },
    { provide: AgentMemory, inject: [DB], useFactory: (db: Database) => new AgentMemory(new DrizzleMemoryStore(db), { id: randomUUID }) },
    { provide: TurnToolLog, useFactory: () => new TurnToolLog() },
    { provide: AgentProfileService, inject: [DB, AgentMemory],
      useFactory: (db: Database, memory: AgentMemory) => new AgentProfileService(new DrizzleProfileStore(db), new DrizzleSignalStore(db), memory, { id: randomUUID }, groupOf) },
    { provide: ChatService, inject: [RUNNER, PromptRegistry, DB, LIMITER, APP_CONFIG, AgentProfileService, TurnToolLog, PlanTrackRecord],
      useFactory: (runner: AgentRunner | null, prompts: PromptRegistry, db: Database, limiter: WindowLimiter, config: AppConfig, profile: AgentProfileService, toolLog: TurnToolLog, track: PlanTrackRecord) =>
        new ChatService(runner, prompts, { turns: new DrizzleTurnStore(db), threads: new DrizzleThreadStore(db), memory: profile, toolLog, lessons: () => track.lessons() }, limiter,
          { dailyTurns: config.AGENT_DAILY_TURNS, maxRounds: config.AGENT_MAX_ROUNDS, turnTimeoutMs: config.AGENT_TURN_TIMEOUT_MS, maxTokens: config.AGENT_MAX_TOKENS },
          { now: Date.now, id: randomUUID }) },
    { provide: Threads, inject: [DB], useFactory: (db: Database) => new Threads(new DrizzleThreadStore(db)) },
    { provide: TradingDesk, inject: [DB, APP_CONFIG, MarketDataService, IndicatorService, NewsService, EconomicCalendar, PromptRegistry, VenueRouter, FundamentalsService, EventScorecards, PlanTrackRecord],
      useFactory: (db: Database, config: AppConfig, market: MarketDataService, indicators: IndicatorService, news: NewsService, calendar: EconomicCalendar, prompts: PromptRegistry, venues: VenueRouter, fundamentals: FundamentalsService, scorecards: EventScorecards, track: PlanTrackRecord) => {
        const spec = config.DESK_MODEL ?? config.AGENT_MODEL;
        const model: DeskModel = spec ? new AiDeskModel(createLanguageModel(parseModelSpec(spec), config))
          : { generate: () => Promise.reject(new UnavailableError('The trading desk is off: set DESK_MODEL or AGENT_MODEL')) };
        const routed = venues.routed();
        return new TradingDesk(new AsOfDeskData(market, { compute: request => indicators.compute(request) }, news, calendar, { get: (symbol, asOf) => fundamentals.get(symbol, { asOf }) }, { forEvents: (events, limit, asOf) => scorecards.forEvents(events, limit, asOf) }, deskMarketLine), model, new DrizzleDeskRunStore(db),
          { maxTokens: config.DESK_MAX_TOKENS, dailyRuns: config.DESK_DAILY_RUNS, minRewardRisk: 1.5, maxRiskPct: 0.5, defaultCash: 1_000_000 },
          { now: Date.now, id: randomUUID, skills: () => prompts.keys().filter(k => k.startsWith('skill-')).map(k => k.slice('skill-'.length)),
            cash: async (userId, symbol) => (await routed.account(userId, symbol).catch(() => ({ initialCash: 1_000_000 }))).initialCash,
            lessons: asOf => track.lessons(asOf) });
      } },
    { provide: DeskBacktests, inject: [DB, TradingDesk, MarketDataService],
      useFactory: (db: Database, desk: TradingDesk, market: MarketDataService) => new DeskBacktests(desk,
        { after: async (symbol, interval, from, limit) => (await market.bars(symbol, interval, { since: from }, limit)).bars.filter(b => b.time >= from).sort((a, b) => a.time - b.time).slice(0, limit) },
        new DrizzleDeskBacktestStore(db), { now: Date.now, id: randomUUID }) },
    { provide: DeskTaskRunner, inject: [TradingDesk, AgentTrader, ActionCards, Notifications, BacktestRunner],
      useFactory: (desk: TradingDesk, trader: AgentTrader, cards: ActionCards, notifications: Notifications, runner: BacktestRunner) =>
        new DeskTaskRunner(desk, trader, (userId, action) => cards.propose(userId, action), notifications, { now: Date.now, id: randomUUID }, buildSetupBacktest(runner)) },
    { provide: TaskFirer, inject: [ChatService, Notifications, LIMITER, APP_CONFIG, BackgroundRuns, DeskTaskRunner],
      useFactory: (chat: ChatService, notifications: Notifications, limiter: WindowLimiter, config: AppConfig, runs: BackgroundRuns, desk: DeskTaskRunner) =>
        new TaskFirer(chat, notifications, { limiter, dailyRuns: config.AGENT_WATCH_DAILY_RUNS, now: Date.now }, runs, desk) },
    { provide: AgentRunQueue, inject: [APP_CONFIG, DB, TaskFirer],
      useFactory: (config: AppConfig, db: Database, firer: TaskFirer) => new AgentRunQueue(config.REDIS_URL, new RunProcessor(new DrizzleTaskStore(db), firer, { now: Date.now }), config.AGENT_RUN_CONCURRENCY) },
    { provide: RUN_QUEUE, useExisting: AgentRunQueue },
    { provide: WhatToWatch, inject: [DB, APP_CONFIG, GetQuote, NewsService, EconomicCalendar, Watchlists, AgentTasks],
      useFactory: (db: Database, config: AppConfig, quote: GetQuote, news: NewsService, calendar: EconomicCalendar, watchlist: Watchlists, tasks: AgentTasks) => {
        const spec = config.DESK_MODEL ?? config.AGENT_MODEL;
        const model = spec ? new AiDeskModel(createLanguageModel(parseModelSpec(spec), config), 90_000) : null;
        const DEFAULTS = ['NSE:NIFTY', 'NSE:BANKNIFTY', 'FX:USDINR', 'MCX:CRUDEOIL1!', 'MCX:GOLD1!'];
        return new WhatToWatch(new DrizzleWhatToWatchStore(db), {
          symbols: async userId => [...new Set([...(await watchlist.get(userId)).items.slice(0, 12), ...DEFAULTS])],
          quotes: async symbols => new Map((await Promise.all(symbols.map(async s => {
            try { const q = await quote.execute(s); return [s, { price: q.price, changePct: q.changePct }] as [string, WatchQuote]; } catch { return null; }
          }))).filter((x): x is [string, WatchQuote] => x !== null)),
          headlines: async () => (await news.clusters({ hours: 18, limit: 80 })).sort((a, b) => b.sourceCount - a.sourceCount).slice(0, 12)
            .map(c => ({ title: c.lead.title, sources: c.sourceCount, sentiment: c.sentiment?.label ?? null, symbols: c.symbols })),
          events: async () => { const now = Date.now(); return (await calendar.list({ days: 2, impact: 'Medium' })).filter(e => { const at = Date.parse(e.at); return at >= now && at <= now + 86_400_000; })
            .map(e => ({ title: e.title, country: e.country, at: e.at, impact: e.impact, forecast: e.forecast, previous: e.previous, moves: e.moves })); },
        }, { draft: (system, prompt) => (model ? model.generate({ role: 'macro', system, prompt, schema: WatchDraftSchema }, AbortSignal.timeout(90_000)).then(r => r.data)
          : Promise.reject(new UnavailableError('What to watch is off: set DESK_MODEL or AGENT_MODEL'))) },
        { create: async (userId, input) => tasks.create(userId, await ensureTaskThread(db, userId), input) }, { now: Date.now, id: randomUUID });
      } },
    { provide: ReleaseWatch, inject: [EconomicCalendar, Watchlists, AgentTasks, DB],
      useFactory: (calendar: EconomicCalendar, watchlist: Watchlists, tasks: AgentTasks, db: Database) => new ReleaseWatch({
        symbols: async userId => [...(await watchlist.get(userId)).items, 'NSE:NIFTY', 'FX:USDINR'],
        events: async () => (await calendar.list({ days: 1, impact: 'High' })).map(e => ({ title: e.title, country: e.country, at: e.at })),
      }, { titles: async userId => (await tasks.list(userId)).map(t => t.title), create: async (userId, input) => tasks.create(userId, await ensureTaskThread(db, userId), input) }, Date.now) },
    { provide: WhatToWatchJob, inject: [JobScheduler, WhatToWatch, ReleaseWatch, DB],
      useFactory: (scheduler: JobScheduler, watch: WhatToWatch, releases: ReleaseWatch, db: Database) => new WhatToWatchJob(scheduler, watch, releases, async () => (await db.select({ id: usersTable.id }).from(usersTable)).map(u => u.id)) },
    { provide: AgentTaskJob, inject: [JobScheduler, AgentTasks, AgentRunQueue, Notifications],
      useFactory: (scheduler: JobScheduler, tasks: AgentTasks, queue: AgentRunQueue, notifications: Notifications) => new AgentTaskJob(scheduler, tasks, queue, notifications) },
  ],
  exports: [PromptRegistry],
})
export class AgentModule {}
