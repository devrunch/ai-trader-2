import { Logger, type OnModuleInit } from '@nestjs/common';
import type { JobScheduler } from '../../../shared/jobs';
import type { PlanTracker } from '../application/plan-tracker';

const logger = new Logger('PlanGrading');

/** Grades the assistant's trade plans against the market every 15 minutes, around the clock (forex and MCX trade into the night). */
export class PlanGradingJob implements OnModuleInit {
  constructor(private readonly scheduler: JobScheduler, private readonly tracker: PlanTracker) {}

  async onModuleInit(): Promise<void> {
    await this.scheduler.register({ name: 'plan-grading', cron: '*/15 * * * *', tz: 'Asia/Kolkata', graceMs: 0, maxRuntimeMs: 10 * 60_000,
      run: async () => { const changed = await this.tracker.gradeDue(); if (changed > 0) logger.log({ message: 'trade plans graded', changed }); } });
  }
}
