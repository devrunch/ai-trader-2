import { TradePlanInputSchema, type ActionCardDto, type AgentAction, type TradePlanDto, type TradePlanInput } from '@aitrader/contracts';
import { ValidationError } from '../../../shared/errors';
import { COUNTER_TREND_CONFIDENCE, type PlanCheck } from '../domain/plan-checks';
import type { SetupVerdict } from '../domain/track-record';
import { planGeometry, planSize } from '../domain/trade-plan';
import type { PlanOrigin } from './plan-tracker';
import { guardedTool, type GuardDeps, type GuardedTool } from './guarded-tool';

export interface TradePlanDeps {
  account(userId: string, symbol: string): Promise<{ initialCash: number; currency: string }>;
  propose(userId: string, action: AgentAction): Promise<ActionCardDto>;
  id(): string;
  /** Stop width and trend checked on real bars up to `at` (default now); null when they cannot be read (the plan is then shown unchecked). */
  check?: (input: TradePlanInput, at?: number) => Promise<PlanCheck | null>;
  /** The graded record of the closest matching setup; null when none has enough plans yet. */
  verdict?: (setup: { symbol: string; skill: string | null; againstTrend: boolean | null }) => Promise<SetupVerdict | null>;
  /** The win rate graded plans with this stated confidence achieved; null until the band has enough of them. */
  calibrate?: (stated: number) => Promise<{ stated: number; observed: number; entered: number } | null>;
  /** Stores the plan for grading from the moment it was made. */
  record?: (userId: string, plan: TradePlanDto, check: PlanCheck | null, origin?: PlanOrigin) => Promise<void>;
}

const INDIA = new Set(['NSE', 'BSE', 'NFO', 'BFO', 'MCX', 'CDS']);
/** The paper risk check refuses an entry whose target pays less than this; the order uses the first target that clears it. */
const MIN_ORDER_REWARD_RISK = 1.5;
/** Confidence cap for a setup whose graded plans lose on average. */
const WEAK_SETUP_CONFIDENCE = 0.35;
const pct = (n: number | null): string => (n === null ? 'n/a' : `${String(Math.round(n * 100))}%`);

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
      + 'the daily and hourly trend; when it says againstTrend, tell the user plainly that the trade goes against the trend. Every plan is graded against the market afterwards: '
      + 'a setup whose graded plans lose on average is capped at 0.35 confidence (say so, with its trackRecord), and one that lost clearly over 20+ plans is refused. '
      + 'Once 20 plans with a similar stated confidence are graded, the card shows the win rate they achieved instead (calibration); quote that number.',
    input: TradePlanInputSchema,
    run: (input, ctx) => buildPlan(d, ctx.userId, input) }, deps)];
}

/** Checks the levels, sizes at 0.5% risk and attaches the paper order card; shared with the desk tool, which passes the desk run as the plan's origin. */
export async function buildPlan(d: TradePlanDeps, userId: string, asked: TradePlanInput, origin?: PlanOrigin): Promise<TradePlanDto> {
  const geometry = planGeometry(asked);
  if (!geometry.ok) throw new ValidationError(`Trade plan levels do not fit: ${geometry.reason}`);
  const orderTarget = geometry.rewards.find(r => r.rewardRisk >= MIN_ORDER_REWARD_RISK);
  if (!orderTarget) {
    const best = Math.max(...geometry.rewards.map(r => r.rewardRisk));
    const buy = asked.side === 'buy';
    const needed = Math.round((asked.entry + (buy ? 1 : -1) * MIN_ORDER_REWARD_RISK * geometry.riskPerUnit) * 100) / 100;
    throw new ValidationError(`Trade plan not shown: the best target gives ${String(best)}R; a paper order needs at least ${String(MIN_ORDER_REWARD_RISK)}R `
      + `(a target at or ${buy ? 'above' : 'below'} ${String(needed)})`);
  }
  const check = d.check ? await d.check(asked, origin?.at).catch(() => null) : null;
  if (check?.problem) throw new ValidationError(`Trade plan not shown: ${check.problem}`);
  const verdict = d.verdict && origin?.source !== 'replay' ? await d.verdict({ symbol: asked.symbol, skill: asked.skill ?? null, againstTrend: check?.againstTrend ?? null }).catch(() => null) : null;
  if (verdict?.refuse) {
    throw new ValidationError(`Trade plan not shown: ${verdict.basis} lost over ${String(verdict.tally.entered)} graded plans (win rate ${pct(verdict.tally.winRate)}, `
      + `average ${String(verdict.tally.avgR)}R); look for a different setup or timeframe`);
  }
  const calibration = d.calibrate && origin?.source !== 'replay' ? await d.calibrate(asked.confidence).catch(() => null) : null;
  const cap = Math.min(check?.againstTrend ? COUNTER_TREND_CONFIDENCE : 1, verdict?.weak ? WEAK_SETUP_CONFIDENCE : 1);
  const confidence = Math.min(calibration?.observed ?? asked.confidence, cap);
  const input = confidence === asked.confidence ? asked : { ...asked, confidence };
  const account = await d.account(userId, input.symbol).catch(() => null);
  const size = account ? planSize(account.initialCash, geometry.riskPerUnit) : null;
  const exchange = input.symbol.split(':')[0] ?? '';
  const product = INDIA.has(exchange) && input.horizon !== 'intraday' ? 'CNC' : 'MIS';
  const orderCard = size ? await d.propose(userId, { kind: 'place-order', symbol: input.symbol, side: input.side, type: 'limit', product,
    quantity: size.quantity, limitPrice: input.entry, stopLoss: input.stopLoss, target: orderTarget.price, rationale: input.rationale.slice(0, 500), clientOrderId: null }).catch(() => null) : null;
  const plan: TradePlanDto = { ...input, id: origin?.id ?? d.id(), riskPerUnit: geometry.riskPerUnit, rewards: geometry.rewards,
    sizing: size && account ? { ...size, currency: account.currency } : null, orderCard,
    checks: check ? { dailyTrend: check.daily, hourlyTrend: check.hourly, againstTrend: check.againstTrend, stopAtr: check.stopAtr } : null,
    trackRecord: verdict ? { basis: verdict.basis, entered: verdict.tally.entered, winRate: verdict.tally.winRate, avgR: verdict.tally.avgR } : null, calibration };
  await d.record?.(userId, plan, check, origin).catch(() => undefined);
  return plan;
}
