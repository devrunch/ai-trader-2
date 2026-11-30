import type { DeskDecision, TradePlanInput } from '@aitrader/contracts';
import { planGeometry } from '../domain/trade-plan';

/** The plan for a desk BUY or SELL that survived the risk check (15-minute chart, intraday), or why there is none. */
export function deskPlanInput(symbol: string, d: DeskDecision): { input: TradePlanInput & { interval: '15'; horizon: 'intraday' } } | { why: string } {
  if (d.action === 'HOLD') return { why: d.summary };
  if (d.vetoed) return { why: d.vetoReasons.join('; ') || d.summary };
  if (d.entry === null || d.stopLoss === null || d.target === null) return { why: 'The decision came without full entry, stop and target levels.' };
  const side = d.action === 'BUY' ? ('buy' as const) : ('sell' as const);
  const input = { symbol, interval: '15' as const, side, entry: d.entry, stopLoss: d.stopLoss, targets: [d.target], confidence: d.confidence,
    horizon: 'intraday' as const, rationale: d.summary.slice(0, 600).padEnd(10, '.'), ...(d.skill ? { skill: d.skill.slice(0, 60) } : {}) };
  const geometry = planGeometry(input);
  return geometry.ok ? { input } : { why: `The levels do not fit a ${side}: ${geometry.reason}` };
}
