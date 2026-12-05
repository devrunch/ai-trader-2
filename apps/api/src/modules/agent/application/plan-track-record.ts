import { calibratedConfidence, lessonsText, setupVerdict, trackRecord, type GradedPlan, type SetupVerdict, type TrackRecord } from '../domain/track-record';

export interface GradedPlanStore {
  /** Every user's graded plans made since `since`, for the assistant's own record (only aggregates leave this service). */
  graded(since: number): Promise<GradedPlan[]>;
}

const WINDOW_DAYS = 120;
const CACHE_MS = 10 * 60_000;

/** The assistant's record from its graded trade plans, read at most every ten minutes. */
export class PlanTrackRecord {
  private cache: { at: number; plans: GradedPlan[] } | null = null;

  constructor(private readonly store: GradedPlanStore, private readonly now: () => number) {}

  async summary(): Promise<TrackRecord & { days: number }> {
    return { days: WINDOW_DAYS, ...trackRecord(await this.plans()) };
  }

  async verdict(setup: { symbol: string; skill: string | null; againstTrend: boolean | null }): Promise<SetupVerdict | null> {
    return setupVerdict(await this.plans(), setup);
  }

  /** What the graded trades say, as of `asOf` (default now): read by the assistant every turn and by the desk before it decides. */
  async lessons(asOf = this.now()): Promise<string> {
    return lessonsText(await this.plans(), asOf);
  }

  async calibrate(stated: number): Promise<{ stated: number; observed: number; entered: number } | null> {
    return calibratedConfidence(await this.plans(), stated);
  }

  private async plans(): Promise<GradedPlan[]> {
    const now = this.now();
    if (this.cache && now - this.cache.at < CACHE_MS) return this.cache.plans;
    const plans = await this.store.graded(now - WINDOW_DAYS * 86_400_000);
    this.cache = { at: now, plans };
    return plans;
  }
}
