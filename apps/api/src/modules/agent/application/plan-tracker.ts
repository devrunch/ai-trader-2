import { z } from 'zod';
import { TradePlanSchema, type DeskDecision, type Interval, type TradePlanDto } from '@aitrader/contracts';
import type { FutureBar } from '../domain/desk-score';
import { checkPlan, type CheckBar, type PlanCheck } from '../domain/plan-checks';
import { gradePlan, type PlanGrade, type PlanStatus } from '../domain/plan-grade';
import { deskPlanInput } from './desk-plan';

type PlanSource = 'chat' | 'desk' | 'replay';
/** Where a plan came from and when it was made; a desk plan keeps its desk run id. */
export interface PlanOrigin { id: string; at: number; source: PlanSource }

export interface PlanRecord {
  id: string; userId: string; symbol: string; interval: string; side: 'buy' | 'sell'; entry: number; stopLoss: number; target: number;
  horizon: 'intraday' | 'swing' | 'positional'; confidence: number; skill: string | null; createdAt: number;
  dailyTrend: string | null; hourlyTrend: string | null; againstTrend: boolean | null; stopAtr: number | null;
  source: PlanSource;
  /** Why the checks would refuse the plan; only on plans taken from history. */
  blocked: string | null;
}
export interface PlanOutcomeStore {
  record(plan: PlanRecord): Promise<void>;
  /** Plans still waiting for their entry or running, oldest first. */
  ungraded(limit: number): Promise<Array<PlanRecord & { status: PlanStatus }>>;
  saveGrade(id: string, grade: PlanGrade): Promise<void>;
}
export interface PlanBars {
  /** The newest `limit` bars that opened before `before`. */
  latest(symbol: string, interval: Interval, limit: number, before: number): Promise<CheckBar[]>;
  /** Bars from `from` on, oldest first. */
  since(symbol: string, interval: Interval, from: number): Promise<FutureBar[]>;
}
/** Decisions and plans made before they were recorded, none of them recorded yet, oldest first. */
export interface PlanHistory {
  deskDecisions(limit: number): Promise<Array<{ id: string; userId: string; symbol: string; asOf: number; live: boolean; decision: DeskDecision }>>;
  /** Plans shown in chats, at the time their paper order card was proposed. */
  chatPlans(limit: number): Promise<Array<{ userId: string; at: number; plan: unknown }>>;
}

const GRADE_BATCH = 200;
const BAR_MS: Partial<Record<Interval, number>> = { '1': 60_000, '3': 180_000, '5': 300_000, '15': 900_000, '30': 1_800_000, '60': 3_600_000,
  '240': 14_400_000, '1D': 86_400_000, '1W': 604_800_000 };
const closedBy = (bars: CheckBar[], interval: Interval, at: number): CheckBar[] => bars.filter(b => b.time + (BAR_MS[interval] ?? 0) <= at);
const BACKFILL_BATCH = 150;
const ShownPlan = z.looseObject(TradePlanSchema.pick({ id: true, symbol: true, interval: true, side: true, entry: true, stopLoss: true, targets: true,
  confidence: true, horizon: true, skill: true }).shape);
type PlanLevels = Pick<TradePlanDto, 'id' | 'symbol' | 'interval' | 'side' | 'entry' | 'stopLoss' | 'targets' | 'confidence' | 'horizon' | 'skill'>;

/**
 * The assistant's track record: every trade plan it shows is checked against real bars before it is shown (stop width against ATR,
 * direction against the daily and hourly trend), stored, and graded as the market moves (entered, stop, target, timeout, expired).
 */
export class PlanTracker {
  constructor(private readonly store: PlanOutcomeStore, private readonly bars: PlanBars, private readonly history: PlanHistory, private readonly now: () => number) {}

  /** Checks on bars fully closed by `at`, so the same check works live and in a replay. */
  async check(plan: { symbol: string; interval: Interval; side: 'buy' | 'sell'; entry: number; stopLoss: number }, at = this.now()): Promise<PlanCheck | null> {
    const read = async (interval: Interval, limit: number): Promise<CheckBar[]> => closedBy(await this.bars.latest(plan.symbol, interval, limit, at), interval, at);
    const [own, hourly, daily] = await Promise.all([read(plan.interval, 100), read('60', 80), read('1D', 80)]);
    return checkPlan(plan, { plan: own, hourly, daily });
  }

  record(userId: string, plan: TradePlanDto, check: PlanCheck | null, origin?: PlanOrigin): Promise<void> {
    return this.store.record(this.toRecord(userId, plan, check, origin ?? { id: plan.id, at: this.now(), source: 'chat' }, null));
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

  /**
   * Records desk decisions and chat plans made before plans were recorded, checked on the bars before each was made, for the grader to score.
   * Idempotent: each keeps its own id. Returns how many were recorded.
   */
  async backfill(): Promise<number> {
    let recorded = 0;
    for (const run of await this.history.deskDecisions(BACKFILL_BATCH)) {
      const built = deskPlanInput(run.symbol, run.decision);
      if ('why' in built) continue;
      await this.recordPast(run.userId, { ...built.input, id: run.id, skill: built.input.skill }, { id: run.id, at: run.asOf, source: run.live ? 'desk' : 'replay' });
      recorded++;
    }
    for (const shown of await this.history.chatPlans(BACKFILL_BATCH)) {
      const plan = ShownPlan.safeParse(shown.plan);
      if (!plan.success) continue;
      await this.recordPast(shown.userId, plan.data, { id: plan.data.id, at: shown.at, source: 'chat' });
      recorded++;
    }
    return recorded;
  }

  private async recordPast(userId: string, plan: PlanLevels, origin: PlanOrigin): Promise<void> {
    const check = await this.check(plan, origin.at).catch(() => null);
    await this.store.record(this.toRecord(userId, plan, check, origin, check?.problem ?? null));
  }

  private toRecord(userId: string, plan: PlanLevels, check: PlanCheck | null, origin: PlanOrigin, blocked: string | null): PlanRecord {
    return { id: origin.id, userId, symbol: plan.symbol, interval: plan.interval, side: plan.side, entry: plan.entry, stopLoss: plan.stopLoss,
      target: plan.targets[0] ?? plan.entry, horizon: plan.horizon, confidence: plan.confidence, skill: plan.skill ?? null, createdAt: origin.at,
      dailyTrend: check?.daily ?? null, hourlyTrend: check?.hourly ?? null, againstTrend: check?.againstTrend ?? null, stopAtr: check?.stopAtr ?? null,
      source: origin.source, blocked };
  }
}
