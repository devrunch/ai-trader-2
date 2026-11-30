import { z } from 'zod';
import { DESK_LIMITS, DeskRunRequestSchema, type DeskDecision, type DeskRunDto, type TradePlanDto } from '@aitrader/contracts';
import { deskPlanInput } from './desk-plan';
import { guardedTool, type GuardDeps, type GuardedTool } from './guarded-tool';
import { buildPlan, type TradePlanDeps } from './trade-plan-tools';

const RUN_TIMEOUT_MS = 240_000;

export interface DeskToolDeps extends TradePlanDeps {
  run(userId: string, request: { symbol: string; asOf?: number; rounds: number }, signal: AbortSignal): Promise<DeskRunDto>;
}

interface DeskAnswer { action: DeskDecision['action']; confidence: number; summary: string; reasons: string[]; plan: TradePlanDto | null; stopped: boolean }

/** The trading desk as one tool: analysts, a bull and bear debate, a trader and a risk check, returned as the same card `presentTradePlan` shows. */
export function buildDeskTools(d: DeskToolDeps, deps: GuardDeps): Array<GuardedTool<unknown, unknown>> {
  return [guardedTool({ name: 'askDesk',
    description: 'Get a considered decision on one instrument: the full trading desk (news, technical, macro and fundamentals analysts, a bull and bear debate, a trader and a risk check) '
      + 'reads real data and answers BUY, SELL or HOLD. A BUY or SELL comes back as a trade-plan card with the levels, reward:risk, size and a paper order to confirm; '
      + `a HOLD comes back with the reasons. Slow and costly: use it when the user wants a considered decision, not for a quick look. asOf replays an earlier time; rounds 1-${String(DESK_LIMITS.maxRounds)} sets the debate length.`,
    input: z.strictObject({ symbol: DeskRunRequestSchema.shape.symbol, asOf: DeskRunRequestSchema.shape.asOf, rounds: z.number().int().min(1).max(DESK_LIMITS.maxRounds).default(1) }),
    run: async ({ symbol, asOf, rounds }, ctx): Promise<DeskAnswer> => {
      const run = await d.run(ctx.userId, { symbol, rounds, ...(asOf ? { asOf: Date.parse(asOf) } : {}) }, AbortSignal.timeout(RUN_TIMEOUT_MS));
      const { decision } = run;
      if (run.status !== 'done') return { action: 'HOLD', confidence: 0, summary: run.error ?? decision.summary, reasons: [run.error ?? decision.summary], plan: null, stopped: true };
      const built = deskPlanInput(symbol, decision);
      if ('why' in built) return { action: decision.action, confidence: decision.confidence, summary: decision.summary, reasons: [built.why], plan: null, stopped: false };
      return { action: decision.action, confidence: decision.confidence, summary: decision.summary, reasons: [], plan: await buildPlan(d, ctx.userId, built.input, { id: run.id, at: Date.parse(run.asOf), source: run.live ? 'desk' : 'replay' }), stopped: false };
    } }, deps)];
}
