import type { Interval, TradePlanDto } from '@aitrader/contracts';
import type { FutureBar } from '../domain/desk-score';
import { checkPlan, type CheckBar, type PlanCheck } from '../domain/plan-checks';
import { gradePlan, type PlanGrade, type PlanStatus } from '../domain/plan-grade';

export interface PlanRecord {
  id: string; userId: string; symbol: string; interval: string; side: 'buy' | 'sell'; entry: number; stopLoss: number; target: number;
  horizon: 'intraday' | 'swing' | 'positional'; confidence: number; skill: string | null; createdAt: number;
  dailyTrend: string | null; hourlyTrend: string | null; againstTrend: boolean | null; stopAtr: number | null;
}
export interface PlanOutcomeStore {
  record(plan: PlanRecord): Promise<void>;
  /** Plans still waiting for their entry or running, oldest first. */
  ungraded(limit: number): Promise<Array<PlanRecord & { status: PlanStatus }>>;
  saveGrade(id: string, grade: PlanGrade): Promise<void>;
}
export interface PlanBars {
  /** The newest `limit` closed and forming bars. */
  latest(symbol: string, interval: Interval, limit: number): Promise<CheckBar[]>;
  /** Bars from `from` on, oldest first. */
  since(symbol: string, interval: Interval, from: number): Promise<FutureBar[]>;
}

const GRADE_BATCH = 200;

/**
 * The assistant's track record: every trade plan it shows is checked against real bars before it is shown (stop width against ATR,
 * direction against the daily and hourly trend), stored, and graded as the market moves (entered, stop, target, timeout, expired).
 */
export class PlanTracker {
  constructor(private readonly store: PlanOutcomeStore, private readonly bars: PlanBars, private readonly now: () => number) {}

  async check(plan: { symbol: string; interval: Interval; side: 'buy' | 'sell'; entry: number; stopLoss: number }): Promise<PlanCheck | null> {
    const [own, hourly, daily] = await Promise.all([
      this.bars.latest(plan.symbol, plan.interval, 100), this.bars.latest(plan.symbol, '60', 80), this.bars.latest(plan.symbol, '1D', 80)]);
    return checkPlan(plan, { plan: own, hourly, daily });
  }

  record(userId: string, plan: TradePlanDto, check: PlanCheck | null): Promise<void> {
    return this.store.record({ id: plan.id, userId, symbol: plan.symbol, interval: plan.interval, side: plan.side, entry: plan.entry, stopLoss: plan.stopLoss,
      target: plan.targets[0] ?? plan.entry, horizon: plan.horizon, confidence: plan.confidence, skill: plan.skill ?? null, createdAt: this.now(),
      dailyTrend: check?.daily ?? null, hourlyTrend: check?.hourly ?? null, againstTrend: check?.againstTrend ?? null, stopAtr: check?.stopAtr ?? null });
  }

  /** Grades every plan still waiting or running; returns how many changed. A plan whose bars cannot be read is retried next time. */
  async gradeDue(): Promise<number> {
    let changed = 0;
    for (const plan of await this.store.ungraded(GRADE_BATCH)) {
      const bars = await this.bars.since(plan.symbol, plan.interval as Interval, plan.createdAt).catch(() => null);
      if (!bars) continue;
      const grade = gradePlan(plan, bars, this.now());
      if (grade.status === plan.status && grade.status === 'pending') continue;
      await this.store.saveGrade(plan.id, grade);
      changed++;
    }
    return changed;
  }
}
