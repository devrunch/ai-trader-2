import { randomUUID } from 'node:crypto';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { Logger, Module, type Provider } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { APP_CONFIG, type AppConfig } from '../../shared/config';
import { DB, type Database } from '../../shared/database';
import { ReadinessRegistry } from '../../shared/health';
import { JobScheduler } from '../../shared/jobs';
import { REDIS } from '../../shared/redis';
import { AuthModule } from '../auth/auth.module';
import { CalendarModule } from '../calendar/calendar.module';
import { EconomicCalendar } from '../calendar/application/index';
import { IndicatorsModule } from '../indicators/indicators.module';
import { IndicatorService } from '../indicators/application/index';
import { InstrumentsModule } from '../instruments/instruments.module';
import { ResolveInstrument } from '../instruments/application/index';
import { LiveModule } from '../live/live.module';
import { LivePrices, UserPush } from '../live/application/index';
import { MarketDataModule } from '../market-data/market-data.module';
import { AggregateLiveBars, GetQuote, MarketDataService, MinuteBars } from '../market-data/application/index';
import { NewsModule } from '../news/news.module';
import { NewsService } from '../news/application/index';
import { NotificationsModule } from '../notifications/notifications.module';
import { Notifications } from '../notifications/application/index';
import { UserAlertsController } from './api/user-alerts.controller';
import { AlertFirer, EvaluatorHeartbeat, MinuteEvaluator, TickWatcher, UserAlerts, type Readers } from './application/index';
import { AlertEvaluatorJob } from './infrastructure/alert-evaluator.job';
import { DrizzleAlertStore } from './infrastructure/drizzle-alert.store';
import { DrizzleFireStore } from './infrastructure/drizzle-fire.store';
import { marketReaders } from './infrastructure/market-readers';
import { RedisAlertChanges } from './infrastructure/redis-alert-changes';
import { TickWatcherLifecycle } from './infrastructure/tick-watcher.lifecycle';

const logger = new Logger('UserAlerts');
const warn = (message: string): void => { logger.warn(message); };
const READERS = Symbol('ALERT_READERS');

const storage: Provider[] = [
  { provide: DrizzleAlertStore, inject: [DB], useFactory: (db: Database) => new DrizzleAlertStore(db) },
  { provide: DrizzleFireStore, inject: [DB], useFactory: (db: Database) => new DrizzleFireStore(db) },
  { provide: RedisAlertChanges, inject: [REDIS], useFactory: (redis: Redis) => new RedisAlertChanges(redis) },
];

const readers: Provider = {
  provide: READERS,
  inject: [ResolveInstrument, MarketDataService, MinuteBars, AggregateLiveBars, GetQuote, IndicatorService, NewsService, EconomicCalendar],
  useFactory: (resolve: ResolveInstrument, market: MarketDataService, minutes: MinuteBars, aggregate: AggregateLiveBars, quote: GetQuote,
    indicators: IndicatorService, news: NewsService, calendar: EconomicCalendar) =>
    marketReaders({ resolve, market, minutes, aggregate, quote, indicators, news, calendar, clock: Date.now }),
};

const delivery: Provider = {
  provide: AlertFirer, inject: [DrizzleFireStore, Notifications, UserPush],
  useFactory: (fires: DrizzleFireStore, notifications: Notifications, pushes: UserPush) =>
    new AlertFirer(fires, notifications, { push: (userId, payload) => pushes.push(userId, 'alert', payload) }, { id: randomUUID, clock: Date.now, warn }),
};

const evaluation: Provider[] = [
  { provide: EvaluatorHeartbeat, useFactory: () => new EvaluatorHeartbeat(Date.now) },
  { provide: TickWatcher, inject: [DrizzleAlertStore, LivePrices, AlertFirer, READERS, APP_CONFIG],
    useFactory: (store: DrizzleAlertStore, prices: LivePrices, firer: AlertFirer, read: Readers, config: AppConfig) =>
      new TickWatcher(store, prices, firer, read.minutes, config.ALERT_TICK_SYMBOLS_PER_USER, { clock: Date.now, warn }) },
  { provide: MinuteEvaluator, inject: [DrizzleAlertStore, READERS, AlertFirer, TickWatcher, RedisAlertChanges],
    useFactory: (store: DrizzleAlertStore, read: Readers, firer: AlertFirer, watcher: TickWatcher, changes: RedisAlertChanges) =>
      new MinuteEvaluator(store, read, firer, watcher, Date.now, { changes, warn }) },
  { provide: UserAlerts, inject: [DrizzleAlertStore, DrizzleFireStore, RedisAlertChanges, TickWatcher, READERS, EvaluatorHeartbeat, APP_CONFIG],
    useFactory: (store: DrizzleAlertStore, fires: DrizzleFireStore, changes: RedisAlertChanges, watcher: TickWatcher, read: Readers, heartbeat: EvaluatorHeartbeat, config: AppConfig) =>
      new UserAlerts(store, fires, changes, watcher, read.prices, { clock: Date.now, id: randomUUID, warn,
        tickSymbolsPerUser: config.ALERT_TICK_SYMBOLS_PER_USER, evaluatorStale: () => heartbeat.stale() }) },
];

const lifecycle: Provider[] = [
  { provide: TickWatcherLifecycle, inject: [TickWatcher, RedisAlertChanges, UserAlerts],
    useFactory: (watcher: TickWatcher, changes: RedisAlertChanges, alerts: UserAlerts) => new TickWatcherLifecycle(watcher, changes, alerts) },
  { provide: AlertEvaluatorJob, inject: [JobScheduler, MinuteEvaluator, ReadinessRegistry, TickWatcherLifecycle, EvaluatorHeartbeat, APP_CONFIG],
    useFactory: (scheduler: JobScheduler, evaluator: MinuteEvaluator, readiness: ReadinessRegistry, ticks: TickWatcherLifecycle, heartbeat: EvaluatorHeartbeat, config: AppConfig) =>
      new AlertEvaluatorJob(scheduler, evaluator, readiness, {
        warnMs: config.ALERT_RUN_WARN_MS, lagWarnMs: config.ALERT_LAG_WARN_MS, clock: Date.now, heartbeat, loop: monitorEventLoopDelay(),
        // Picks up what a missed change notice left behind and retries refused leases.
        afterRun: () => ticks.reload(),
      }) },
];

@Module({
  imports: [AuthModule, InstrumentsModule, MarketDataModule, IndicatorsModule, NewsModule, CalendarModule, NotificationsModule, LiveModule],
  controllers: [UserAlertsController],
  providers: [...storage, readers, delivery, ...evaluation, ...lifecycle],
  exports: [UserAlerts],
})
export class UserAlertsModule {}
