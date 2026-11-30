import { z } from 'zod';
import { guardedTool, type GuardDeps, type GuardedTool } from './guarded-tool';
import type { PlanTrackRecord } from './plan-track-record';

export function buildTrackRecordTools(record: Pick<PlanTrackRecord, 'summary'>, deps: GuardDeps): Array<GuardedTool<unknown, unknown>> {
  return [guardedTool({ name: 'getTrackRecord',
    description: 'How the assistant\'s own trade plans did once graded against real prices (last 120 days, all plans, desk decisions and time-machine replays): '
      + 'plans, entered, win rate, average and total R, split by source, market, skill, with or against the trend, whether today\'s checks would have refused them, '
      + 'and stated confidence. Use it when the user asks how your calls have done, and to judge which setups have worked before suggesting one.',
    input: z.strictObject({}),
    run: () => record.summary() }, deps)];
}
