import { Logger, type OnModuleInit } from '@nestjs/common';
import type { JobScheduler } from '../../../shared/jobs';
import type { MinuteEvaluator } from '../application/minute-evaluator';

const logger = new Logger('UserAlerts');

export class AlertEvaluatorJob implements OnModuleInit {
  constructor(private readonly scheduler: Pick<JobScheduler, 'register'>, private readonly evaluator: Pick<MinuteEvaluator, 'run'>,
    private readonly warnMs: number) {}

  async onModuleInit(): Promise<void> {
    await this.scheduler.register({ name: 'user-alerts', cron: '* * * * *', tz: 'Asia/Kolkata', graceMs: 0, maxRuntimeMs: 55_000,
      run: async signal => {
        const result = await this.evaluator.run(signal);
        const entry = { message: 'alerts checked', ...result };
        if (result.ms > this.warnMs) logger.warn(entry);
        else logger.log(entry);
      } });
  }
}
