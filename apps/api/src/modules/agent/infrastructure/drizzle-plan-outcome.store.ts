import { asc, eq, inArray } from 'drizzle-orm';
import { withTimeout } from '@aitrader/resilience';
import type { Database } from '../../../shared/database';
import { agentPlanOutcomes } from '../../../shared/database/schema';
import type { PlanGrade, PlanStatus } from '../domain/plan-grade';
import type { PlanOutcomeStore, PlanRecord } from '../application/plan-tracker';

const iso = (ms: number | null): string | null => (ms === null ? null : new Date(ms).toISOString());

export class DrizzlePlanOutcomeStore implements PlanOutcomeStore {
  constructor(private readonly db: Database) {}

  async record(plan: PlanRecord): Promise<void> {
    await withTimeout(() => this.db.insert(agentPlanOutcomes).values({ ...plan, createdAt: new Date(plan.createdAt).toISOString() }).onConflictDoNothing(), 5000);
  }

  async ungraded(limit: number): Promise<Array<PlanRecord & { status: PlanStatus }>> {
    const rows = await withTimeout(() => this.db.select().from(agentPlanOutcomes)
      .where(inArray(agentPlanOutcomes.status, ['pending', 'open'])).orderBy(asc(agentPlanOutcomes.createdAt)).limit(limit), 5000);
    return rows.map(r => ({ id: r.id, userId: r.userId, symbol: r.symbol, interval: r.interval, side: r.side === 'sell' ? 'sell' : 'buy', entry: r.entry, stopLoss: r.stopLoss,
      target: r.target, horizon: r.horizon === 'swing' || r.horizon === 'positional' ? r.horizon : 'intraday', confidence: r.confidence, skill: r.skill,
      createdAt: Date.parse(r.createdAt), dailyTrend: r.dailyTrend, hourlyTrend: r.hourlyTrend, againstTrend: r.againstTrend, stopAtr: r.stopAtr,
      source: r.source === 'desk' || r.source === 'replay' ? r.source : 'chat', blocked: r.blocked,
      status: r.status === 'open' ? 'open' : 'pending' }));
  }

  async saveGrade(id: string, grade: PlanGrade): Promise<void> {
    await withTimeout(() => this.db.update(agentPlanOutcomes).set({ status: grade.status, enteredAt: iso(grade.enteredAt), exitedAt: iso(grade.exitedAt),
      exitPrice: grade.exitPrice, r: grade.r, updatedAt: new Date().toISOString() }).where(eq(agentPlanOutcomes.id, id)), 5000);
  }
}
