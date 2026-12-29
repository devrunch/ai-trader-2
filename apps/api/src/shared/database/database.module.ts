import { Global, Inject, Logger, Module, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { APP_CONFIG, type AppConfig } from '../config';
import { DatabaseHealth } from './database.health';
import { PoolWatch } from './storage-failure';
import * as schema from './schema';
import { ReadinessRegistry } from '../health';

export const DB = Symbol('DB');
/** How often the pool is checked for requests waiting on a connection. */
const POOL_WATCH_MS = 5000;
/** The longest a query waits for a pooled connection, and then runs before the server cancels it. */
export const DB_CONNECT_TIMEOUT_MS = 3000;
export const DB_STATEMENT_TIMEOUT_MS = 5000;
export type Database = NodePgDatabase<typeof schema> & { $client: Pool };

@Global()
@Module({
  providers: [
    {
      provide: DB,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig): Database => {
        const logger = new Logger('Database');
        const pool = new Pool({
          connectionString: config.DATABASE_URL, max: config.DATABASE_POOL_MAX,
          connectionTimeoutMillis: DB_CONNECT_TIMEOUT_MS, idleTimeoutMillis: 30000,
          options: `-c statement_timeout=${String(DB_STATEMENT_TIMEOUT_MS)}`,
        });
        pool.on('error', () => { logger.warn('Database idle connection failed'); });
        return drizzle(pool, { schema });
      },
    },
    {
      provide: DatabaseHealth, inject: [DB, ReadinessRegistry],
      useFactory: (database: Database, readiness: ReadinessRegistry) => new DatabaseHealth(database.$client, readiness),
    },
  ],
  exports: [DB],
})
export class DatabaseModule implements OnApplicationBootstrap, OnApplicationShutdown {
  private watch: ReturnType<typeof setInterval> | null = null;
  constructor(@Inject(DB) private readonly database: Database, @Inject(APP_CONFIG) private readonly config: AppConfig) {}

  onApplicationBootstrap(): void {
    const logger = new Logger('Database');
    const watch = new PoolWatch(this.database.$client, this.config.DATABASE_POOL_MAX, entry => { logger.warn(entry); }, Date.now);
    this.watch = setInterval(() => { watch.check(); }, POOL_WATCH_MS);
    this.watch.unref();
  }

  async onApplicationShutdown(): Promise<void> {
    if (this.watch) clearInterval(this.watch);
    await this.database.$client.end();
  }
}
