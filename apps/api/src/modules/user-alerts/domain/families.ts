import type { AlertCondition } from '@aitrader/contracts';
import type { Alert, EvalMemory } from './alert';
import { crossedLevel, sideOf, touched, type Side } from './crossing';
import type { Checked, Observation } from './observation';

type Of<K extends Observation['kind']> = Extract<Observation, { kind: K }>;
type Condition<K extends AlertCondition['kind']> = Extract<AlertCondition, { kind: K }>;

const SEEN_CAP = 200;

const DIVERGENCES_KEPT = 50;

const asSide = (side: EvalMemory['side']): Side | undefined => side === 'inside' || side === 'outside' ? undefined : side;

function cross({ level, direction }: Condition<'price-cross'>, memory: EvalMemory, obs: Of<'price'>): Checked {
  const before = asSide(memory.side);
  const { max, min } = touched(obs.prev, obs.high, obs.low, obs.close);
  const crossed = before ? crossedLevel(before, max, min, level, direction) : null;
  const hit = crossed ? { key: obs.fireKey, value: crossed === 'up' ? max : min, barTime: obs.barTime } : null;
  return { memory: { ...memory, side: sideOf(obs.close, level), lastValue: obs.close }, hit };
}

function rangeSide(price: number, low: number, high: number, before: EvalMemory['side']): NonNullable<EvalMemory['side']> {
  // A price on a bound has not crossed it, so the side does not change.
  if (price === low || price === high) return before ?? 'at';
  return price > low && price < high ? 'inside' : 'outside';
}

function range({ mode, low, high }: Condition<'price-range'>, memory: EvalMemory, obs: Of<'price'>): Checked {
  const { max, min } = touched(obs.prev, obs.high, obs.low, obs.close);
  const side = rangeSide(obs.close, low, high, memory.side);
  const entered = mode === 'enters' && (memory.side === 'outside' || memory.side === 'at') && max > low && min < high;
  const exited = mode === 'exits' && (memory.side === 'inside' || memory.side === 'at') && (max > high || min < low);
  const value = entered ? (obs.prev < low ? max : min) : (max > high ? max : min);
  const hit = entered || exited ? { key: obs.fireKey, value, barTime: obs.barTime } : null;
  return { memory: { ...memory, side, lastValue: obs.close }, hit };
}

/** The memory of a level alert armed at `price`: it fires on leaving that side, never for already being past the level. */
export function armedAt(condition: Condition<'price-cross' | 'price-range'>, price: number): EvalMemory {
  const side = condition.kind === 'price-cross' ? sideOf(price, condition.level) : rangeSide(price, condition.low, condition.high, undefined);
  return { side, lastValue: price };
}

export function checkPrice(alert: Alert, obs: Of<'price'>): Checked | null {
  // Once per bar close judges closes alone: a wick that closed back is not a signal.
  const seen = alert.frequency === 'once-per-bar-close' ? { ...obs, prev: obs.close, high: obs.close, low: obs.close } : obs;
  if (alert.condition.kind === 'price-cross') return cross(alert.condition, alert.eval, seen);
  if (alert.condition.kind === 'price-range') return range(alert.condition, alert.eval, seen);
  return null;
}

export function checkSeries({ condition, eval: memory }: Alert, obs: Of<'series'>): Checked | null {
  if (condition.kind !== 'indicator-value' && condition.kind !== 'indicator-plots' && condition.kind !== 'price-indicator') return null;
  const before = asSide(memory.side);
  const crossed = before ? crossedLevel(before, obs.value, obs.value, obs.other, condition.direction) : null;
  const side = sideOf(obs.value, obs.other);
  const hit = crossed ? { key: `bar:${String(obs.barTime)}:${side}`, value: obs.value, barTime: obs.barTime } : null;
  return { memory: { ...memory, side, lastValue: obs.value }, hit };
}

export function checkMove({ condition, eval: memory }: Alert, obs: Of<'move'>): Checked | null {
  if (condition.kind !== 'price-move') return null;
  const { direction, percent } = condition;
  const size = direction === 'either' ? Math.abs(obs.pct) : direction === 'up' ? obs.pct : -obs.pct;
  const side = size >= percent ? 'above' : 'below';
  const hit = memory.side === 'below' && side === 'above' ? { key: `bar:${String(obs.barTime)}:${side}`, value: obs.pct, barTime: obs.barTime } : null;
  return { memory: { ...memory, side, lastValue: obs.pct }, hit };
}

const divergenceKey = (d: { kind: string; confirmedAt: number }): string => `${d.kind}:${String(d.confirmedAt)}`;
const confirmedAtOf = (key: string): number => Number(key.slice(key.indexOf(':') + 1));

export function checkDivergence({ condition, eval: memory }: Alert, obs: Of<'divergence'>): Checked | null {
  if (condition.kind !== 'macd-divergence') return null;
  const wanted = obs.found.filter(d => condition.kinds.includes(d.kind)).sort((a, b) => a.confirmedAt - b.confirmedAt);
  const known = memory.divergences;
  if (!known) return { memory: { ...memory, divergences: wanted.map(divergenceKey).slice(-DIVERGENCES_KEPT) }, hit: null };
  // Once the list is full, anything older than it may have been dropped from it, not missed.
  const floor = known.length < DIVERGENCES_KEPT ? -Infinity : Math.min(...known.map(confirmedAtOf));
  const next = wanted.find(d => d.confirmedAt >= floor && !known.includes(divergenceKey(d)));
  if (!next) return { memory, hit: null };
  const divergences = [...known, divergenceKey(next)].sort((a, b) => confirmedAtOf(a) - confirmedAtOf(b)).slice(-DIVERGENCES_KEPT);
  return { memory: { ...memory, divergences }, hit: { key: `div:${divergenceKey(next)}`, value: next.osc, barTime: next.confirmedAt } };
}

export function checkItems({ condition, eval: memory }: Alert, obs: Of<'items'>): Checked | null {
  if (condition.kind !== 'news' && condition.kind !== 'event') return null;
  const seen = memory.seen ?? [];
  const fresh = [...new Set(obs.ids)].filter(id => !seen.includes(id));
  const [first] = fresh;
  if (first === undefined) return { memory, hit: null };
  return { memory: { ...memory, seen: [...seen, ...fresh].slice(-SEEN_CAP) }, hit: { key: `item:${first}`, value: null, barTime: null } };
}
