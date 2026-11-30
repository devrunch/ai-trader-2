import { sql } from 'drizzle-orm';
import { DeskDecisionSchema } from '@aitrader/contracts';
import { withTimeout } from '@aitrader/resilience';
import type { Database } from '../../../shared/database';
import type { PlanHistory } from '../application/plan-tracker';

type DeskRow = { id: string; user_id: string; symbol: string; as_of: string | Date; live: boolean; decision: unknown } & Record<string, unknown>;
type ChatRow = { user_id: string; at: string | Date; plan: unknown } & Record<string, unknown>;

const ms = (value: string | Date): number => (value instanceof Date ? value.getTime() : Date.parse(value));

/** Desk runs and chat trade plans that have no row in agent_plan_outcomes yet. */
export class DrizzlePlanHistory implements PlanHistory {
  constructor(private readonly db: Database) {}

  /** Only BUY and SELL decisions that passed the risk check with full levels on the right side, so a skipped row never blocks the queue. */
  async deskDecisions(limit: number): ReturnType<PlanHistory['deskDecisions']> {
    const result = await withTimeout(() => this.db.execute<DeskRow>(sql`
      SELECT r.id, r.user_id, r.symbol, r.as_of, r.live, r.decision FROM desk_runs r
      WHERE r.status = 'done' AND (r.decision->>'vetoed')::boolean IS NOT TRUE
        AND jsonb_typeof(r.decision->'entry') = 'number' AND jsonb_typeof(r.decision->'stopLoss') = 'number' AND jsonb_typeof(r.decision->'target') = 'number'
        AND ((r.decision->>'action' = 'BUY' AND (r.decision->>'stopLoss')::float8 < (r.decision->>'entry')::float8 AND (r.decision->>'target')::float8 > (r.decision->>'entry')::float8)
          OR (r.decision->>'action' = 'SELL' AND (r.decision->>'stopLoss')::float8 > (r.decision->>'entry')::float8 AND (r.decision->>'target')::float8 < (r.decision->>'entry')::float8))
        AND NOT EXISTS (SELECT 1 FROM agent_plan_outcomes o WHERE o.id = r.id)
      ORDER BY r.as_of LIMIT ${limit}`), 15_000);
    return result.rows.flatMap(row => {
      const decision = DeskDecisionSchema.safeParse(row.decision);
      return decision.success ? [{ id: row.id, userId: row.user_id, symbol: row.symbol, asOf: ms(row.as_of), live: row.live, decision: decision.data }] : [];
    });
  }

  /** A plan's time is its paper order card's; a plan shown without a card has no time and is left out. */
  async chatPlans(limit: number): ReturnType<PlanHistory['chatPlans']> {
    const result = await withTimeout(() => this.db.execute<ChatRow>(sql`
      SELECT t.user_id, a.created_at AS at, p.plan FROM agent_messages m
      JOIN agent_threads t ON t.id = m.thread_id
      CROSS JOIN LATERAL jsonb_path_query(m.message, '$.parts[*] ? (@.type == "tool-presentTradePlan" && @.state == "output-available").output.data') AS p(plan)
      JOIN agent_actions a ON a.id::text = p.plan->'orderCard'->>'id' AND a.user_id = t.user_id
      WHERE NOT EXISTS (SELECT 1 FROM agent_plan_outcomes o WHERE o.id::text = p.plan->>'id')
      ORDER BY a.created_at LIMIT ${limit}`), 15_000);
    return result.rows.map(row => ({ userId: row.user_id, at: ms(row.at), plan: row.plan }));
  }
}
