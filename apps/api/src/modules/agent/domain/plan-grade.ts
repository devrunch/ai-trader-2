import { scoreDecision, type FutureBar } from './desk-score';

export type PlanStatus = 'pending' | 'open' | 'target' | 'stop' | 'timeout' | 'expired';
export interface GradablePlan { side: 'buy' | 'sell'; entry: number; stopLoss: number; target: number; horizon: 'intraday' | 'swing' | 'positional'; createdAt: number }
export interface PlanGrade { status: PlanStatus; enteredAt: number | null; exitedAt: number | null; exitPrice: number | null; r: number | null }

const DAY = 86_400_000;
/** How long a plan may wait for its entry, and how long it may run once entered, by horizon. */
const PLAN_WINDOWS: Readonly<Record<GradablePlan['horizon'], { entryMs: number; holdMs: number }>> = {
  intraday: { entryMs: DAY, holdMs: DAY },
  swing: { entryMs: 3 * DAY, holdMs: 10 * DAY },
  positional: { entryMs: 5 * DAY, holdMs: 30 * DAY },
};

/**
 * Grades a trade plan against the bars that followed it: the entry must be touched first (within the entry window), then the stop or the
 * first target decides it (a bar touching both counts as the stop), and an entered plan still running when the hold window ends is a
 * timeout at the last close. Results are in R: +reward:risk at the target, -1 at the stop.
 */
export function gradePlan(plan: GradablePlan, bars: readonly FutureBar[], now: number): PlanGrade {
  const window = PLAN_WINDOWS[plan.horizon];
  const after = bars.filter(b => b.time >= plan.createdAt).sort((a, b) => a.time - b.time);
  const entryIndex = after.findIndex(b => b.time <= plan.createdAt + window.entryMs && b.low <= plan.entry && b.high >= plan.entry);
  if (entryIndex < 0) {
    const waited = now - plan.createdAt > window.entryMs;
    return { status: waited ? 'expired' : 'pending', enteredAt: null, exitedAt: null, exitPrice: null, r: null };
  }
  const entered = after[entryIndex];
  if (!entered) return { status: 'pending', enteredAt: null, exitedAt: null, exitPrice: null, r: null };
  const deadline = entered.time + window.holdMs;
  const rest = after.slice(entryIndex).filter(b => b.time <= deadline);
  const score = scoreDecision({ action: plan.side === 'buy' ? 'BUY' : 'SELL', entry: plan.entry, stopLoss: plan.stopLoss, target: plan.target }, rest, rest.length);
  if (score.outcome === 'target' || score.outcome === 'stop') {
    const exitBar = rest.find(b => (score.outcome === 'stop'
      ? (plan.side === 'buy' ? b.low <= plan.stopLoss : b.high >= plan.stopLoss)
      : (plan.side === 'buy' ? b.high >= plan.target : b.low <= plan.target)));
    return { status: score.outcome, enteredAt: entered.time, exitedAt: exitBar?.time ?? null, exitPrice: score.exitPrice, r: score.r };
  }
  if (now < deadline) return { status: 'open', enteredAt: entered.time, exitedAt: null, exitPrice: null, r: null };
  const last = rest.at(-1);
  return { status: 'timeout', enteredAt: entered.time, exitedAt: last?.time ?? null, exitPrice: score.exitPrice, r: score.r };
}
