import { TradePlanInputSchema, type ActionCardDto, type AgentAction, type TradePlanDto, type TradePlanInput } from '@aitrader/contracts';
import { ValidationError } from '../../../shared/errors';
import { COUNTER_TREND_CONFIDENCE, type PlanCheck } from '../domain/plan-checks';
import { planGeometry, planSize } from '../domain/trade-plan';
import type { PlanOrigin } from './plan-tracker';
import { guardedTool, type GuardDeps, type GuardedTool } from './guarded-tool';

export interface TradePlanDeps {
  account(userId: string, symbol: string): Promise<{ initialCash: number; currency: string }>;
  propose(userId: string, action: AgentAction): Promise<ActionCardDto>;
  id(): string;
  /** Stop width and trend checked on real bars up to `at` (default now); null when they cannot be read (the plan is then shown unchecked). */
  check?: (input: TradePlanInput, at?: number) => Promise<PlanCheck | null>;
  /** Stores the plan for grading from the moment it was made. */
  record?: (userId: string, plan: TradePlanDto, check: PlanCheck | null, origin?: PlanOrigin) => Promise<void>;
}

const INDIA = new Set(['NSE', 'BSE', 'NFO', 'BFO', 'MCX', 'CDS']);

/**
 * Trade ideas as an interactive card (the user sees levels on a ladder, can draw them, set alerts and place the paper order).
 * The model only names the levels; the server checks they fit the side, computes reward:risk and sizes to 0.5% of capital.
 */
export function buildTradePlanTools(d: TradePlanDeps, deps: GuardDeps): Array<GuardedTool<unknown, unknown>> {
  return [guardedTool({ name: 'presentTradePlan',
    description: 'Show a trade idea as an interactive card instead of describing levels in text: symbol, side, entry, stop, 1-3 targets, confidence 0-1, '
      + 'horizon, a short rationale, what would invalidate it, and the skill used. The server checks the levels, computes reward:risk and a size at 0.5% risk, '
      + 'and attaches a paper order the user can confirm. Use it whenever you give entry/stop/target levels. An index cannot be traded: for NIFTY, BANKNIFTY and the like '
      + 'plan on its front-month future (NSE:NIFTY1!, NSE:BANKNIFTY1!) with levels from the chart of that future; the order is placed in whole lots. '
      + 'The server refuses a stop wider than 2.5x ATR(14) of the plan\'s timeframe or tighter than 0.3x, and caps confidence at 0.45 for a trade against both '
      + 'the daily and hourly trend; when it says againstTrend, tell the user plainly that the trade goes against the trend. Every plan is graded against the market afterwards.',
    input: TradePlanInputSchema,
    run: (input, ctx) => buildPlan(d, ctx.userId, input) }, deps)];
}

/** Checks the levels, sizes at 0.5% risk and attaches the paper order card; shared with the desk tool, which passes the desk run as the plan's origin. */
export async function buildPlan(d: TradePlanDeps, userId: string, asked: TradePlanInput, origin?: PlanOrigin): Promise<TradePlanDto> {
  const geometry = planGeometry(asked);
  if (!geometry.ok) throw new ValidationError(`Trade plan levels do not fit: ${geometry.reason}`);
  const check = d.check ? await d.check(asked, origin?.at).catch(() => null) : null;
  if (check?.problem) throw new ValidationError(`Trade plan not shown: ${check.problem}`);
  const input = check?.againstTrend ? { ...asked, confidence: Math.min(asked.confidence, COUNTER_TREND_CONFIDENCE) } : asked;
  const account = await d.account(userId, input.symbol).catch(() => null);
  const size = account ? planSize(account.initialCash, geometry.riskPerUnit) : null;
  const exchange = input.symbol.split(':')[0] ?? '';
  const product = INDIA.has(exchange) && input.horizon !== 'intraday' ? 'CNC' : 'MIS';
  const orderCard = size ? await d.propose(userId, { kind: 'place-order', symbol: input.symbol, side: input.side, type: 'limit', product,
    quantity: size.quantity, limitPrice: input.entry, stopLoss: input.stopLoss, target: input.targets[0], rationale: input.rationale.slice(0, 500), clientOrderId: null }).catch(() => null) : null;
  const plan: TradePlanDto = { ...input, id: origin?.id ?? d.id(), riskPerUnit: geometry.riskPerUnit, rewards: geometry.rewards,
    sizing: size && account ? { ...size, currency: account.currency } : null, orderCard,
    checks: check ? { dailyTrend: check.daily, hourlyTrend: check.hourly, againstTrend: check.againstTrend, stopAtr: check.stopAtr } : null };
  await d.record?.(userId, plan, check, origin).catch(() => undefined);
  return plan;
}
