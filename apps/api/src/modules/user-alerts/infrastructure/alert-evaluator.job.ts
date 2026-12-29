import { Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type { monitorEventLoopDelay } from 'node:perf_hooks';
import { messageOf } from '../../../shared/errors';
import type { ReadinessRegistry } from '../../../shared/health';
import type { JobScheduler } from '../../../shared/jobs';
import type { MinuteEvaluator } from '../application/index';

const logger = new Logger('UserAlerts');
const STALE_MS = 180_000;

export interface AlertJobOptions {
  warnMs: number;
  lagWarnMs: number;
  clock: () => number;
  /** Event-loop delay, in nanoseconds. */
  loop: Pick<ReturnType<typeof monitorEventLoopDelay>, 'enable' | 'disable' | 'reset' | 'percentile'>;
  afterRun: () => Promise<void>;
}

export class AlertEvaluatorJob implements OnModuleInit, OnModuleDestroy {
  /** A fresh process counts as checked until the first run is overdue. */
  private succeededAt = 0;

  constructor(private readonly scheduler: Pick<JobScheduler, 'register'>, private readonly evaluator: Pick<MinuteEvaluator, 'run'>,
    private readonly readiness: Pick<ReadinessRegistry, 'register'>, private readonly options: AlertJobOptions) {}

  async onModuleInit(): Promise<void> {
    this.succeededAt = this.options.clock();
    this.options.loop.enable();
    this.readiness.register('user-alerts', () => Promise.resolve(this.options.clock() - this.succeededAt > STALE_MS
      ? { status: 'down', reason: 'alerts not checked for over 180 s' } : { status: 'up' }));
    await this.scheduler.register({ name: 'user-alerts', cron: '* * * * *', tz: 'Asia/Kolkata', graceMs: 0, maxRuntimeMs: 55_000,
      run: signal => this.run(signal) });
  }

  onModuleDestroy(): void { this.options.loop.disable(); }

  private async run(signal: AbortSignal): Promise<void> {
    const startedAt = this.options.clock();
    let result: Awaited<ReturnType<MinuteEvaluator['run']>> | undefined;
    try {
      result = await this.evaluator.run(signal);
      this.succeededAt = this.options.clock();
    } finally {
      this.report(this.options.clock() - startedAt, result);
      this.sampleLag();
      // Not awaited: it has no share in the run's time budget.
      void this.options.afterRun().catch((error: unknown) => { logger.warn(`alerts: after-run step failed: ${messageOf(error)}`); });
    }
  }

  private report(ms: number, result: object | undefined): void {
    const entry = { message: result ? 'alerts checked' : 'alerts check did not finish', ...result, ms };
    if (ms > this.options.warnMs) logger.warn(entry);
    else if (result) logger.log(entry);
  }

  private sampleLag(): void {
    const p99Ms = this.options.loop.percentile(99) / 1e6;
    this.options.loop.reset();
    if (p99Ms > this.options.lagWarnMs) logger.warn({ message: 'event loop lagging', p99Ms });
  }
}
