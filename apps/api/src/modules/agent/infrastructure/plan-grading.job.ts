import { Logger, type OnModuleInit } from '@nestjs/common';
import type { JobScheduler } from '../../../shared/jobs';
import type { PlanTracker } from '../application/plan-tracker';

const logger = new Logger('PlanGrading');
const BACKFILL_ROUNDS = 20;

/**
 * Grades the assistant's trade plans against the market every 15 minutes, around the clock (forex and MCX trade into the night).
 * Once a day it also records desk decisions and chat plans not yet tracked (time-machine runs, plans from before tracking) so the grader scores them too.
 */
export class PlanGradingJob implements OnModuleInit {
  constructor(private readonly scheduler: JobScheduler, private readonly tracker: PlanTracker) {}

  async onModuleInit(): Promise<void> {
    await this.scheduler.register({ name: 'plan-grading', cron: '*/15 * * * *', tz: 'Asia/Kolkata', graceMs: 0, maxRuntimeMs: 10 * 60_000,
      run: async () => { const changed = await this.tracker.gradeDue(); if (changed > 0) logger.log({ message: 'trade plans graded', changed }); } });
    await this.scheduler.register({ name: 'plan-backfill', cron: '40 5 * * *', tz: 'Asia/Kolkata', graceMs: 0, maxRuntimeMs: 20 * 60_000,
      run: async () => {
        let recorded = 0;
        for (let round = 0; round < BACKFILL_ROUNDS; round++) { const n = await this.tracker.backfill(); recorded += n; if (n === 0) break; }
        logger.log({ message: 'past trade plans recorded for grading', recorded });
      } });
  }
}
