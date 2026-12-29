import { GlobalExceptionFilter } from './shared/errors';
import { Module, type DynamicModule } from '@nestjs/common';
import { AppConfigModule, type AppConfig } from './shared/config';
import { ObservabilityModule } from './shared/observability';
import { HealthModule } from './modules/health/health.module';
import { DatabaseModule } from './shared/database';
import { RedisModule } from './shared/redis';
import { KiteModule } from './shared/vendors/kite';
import { JobSchedulerModule } from './shared/jobs';
import { InstrumentsApiModule } from './modules/instruments/instruments.module';
import { MarketDataApiModule } from './modules/market-data/market-data.module';
import { AuthModule } from './modules/auth/auth.module';
import { LiveModule } from './modules/live/live.module';
import { AlertsModule } from './modules/alerts/alerts.module';
import { UserAlertsModule } from './modules/user-alerts/user-alerts.module';
import { AgentModule } from './modules/agent/agent.module';
import { NotifyModule } from './shared/notify';
import { AdminOpsModule } from './modules/admin-ops/admin-ops.module';
import { IndicatorsModule } from './modules/indicators/indicators.module';
import { PaperTradingModule } from './modules/paper-trading/paper-trading.module';
import { NewsModule } from './modules/news/news.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { WatchlistsModule } from './modules/watchlists/watchlists.module';
import { CalendarModule } from './modules/calendar/calendar.module';
import { SourcesModule } from './shared/sources';
import { FundamentalsModule } from './modules/fundamentals/fundamentals.module';
import { ScreenerModule } from './modules/screener/screener.module';
import { UniversesModule } from './modules/instruments/universes.module';
import { PineScriptsModule } from './modules/pine-scripts/pine-scripts.module';
import { StrategiesModule } from './modules/strategies/strategies.module';

@Module({})
export class AppModule {
  static forRoot(config: AppConfig): DynamicModule {
    return {
      module: AppModule,
      providers: [GlobalExceptionFilter],
      imports: [AppConfigModule.forRoot(config), ObservabilityModule, HealthModule, DatabaseModule, RedisModule, SourcesModule, JobSchedulerModule, KiteModule,
        InstrumentsApiModule, MarketDataApiModule, AuthModule, AdminOpsModule, LiveModule, NotifyModule, AlertsModule, UserAlertsModule, IndicatorsModule, PaperTradingModule, NewsModule, NotificationsModule, WatchlistsModule, CalendarModule, PineScriptsModule, StrategiesModule, FundamentalsModule, UniversesModule, ScreenerModule, AgentModule],
    };
  }
}
