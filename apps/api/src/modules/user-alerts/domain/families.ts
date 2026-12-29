import type { AlertCondition } from '@aitrader/contracts';
import type { Alert, EvalMemory } from './alert';
import { crossedLevel, sideOf, touched, type Side } from './crossing';
import type { Checked, Observation } from './observation';

type Of<K extends Observation['kind']> = Extract<Observation, { kind: K }>;
type Condition<K extends AlertCondition['kind']> = Extract<AlertCondition, { kind: K }>;

const SEEN_CAP = 200;

const asSide = (side: EvalMemory['side']): Side | undefined => side === 'above' || side === 'below' ? side : undefined;

function cross(condition: Condition<'price-cross'>, memory: EvalMemory, obs: Of<'price'>): Checked {
  const { level } = condition;
  const before = asSide(memory.side);
  const { max, min } = touched(obs.prev, obs.high, obs.low, obs.close);
  const crossed = before ? crossedLevel(before, max, min, level, condition.direction) : null;
  // A close resting on the level stays on the side it reached, or a down cross would repeat.
  const onLevel = crossed ? (crossed === 'up' ? 'above' : 'below') : before;
  const side = obs.close === level && onLevel ? onLevel : sideOf(obs.close, level);
  const hit = crossed ? { key: obs.fireKey, value: crossed === 'up' ? max : min, barTime: obs.barTime } : null;
  return { memory: { ...memory, side, lastValue: obs.close }, hit };
}

function range({ mode, low, high }: Condition<'price-range'>, memory: EvalMemory, obs: Of<'price'>): Checked {
  const { max, min } = touched(obs.prev, obs.high, obs.low, obs.close);
  const side = obs.close >= low && obs.close <= high ? 'inside' : 'outside';
  const entered = mode === 'enters' && memory.side === 'outside' && max >= low && min <= high;
  const exited = mode === 'exits' && memory.side === 'inside' && (max > high || min < low);
  const value = entered ? (obs.prev < low ? max : min) : (max > high ? max : min);
  const hit = entered || exited ? { key: obs.fireKey, value, barTime: obs.barTime } : null;
  return { memory: { ...memory, side, lastValue: obs.close }, hit };
}

export function checkPrice(alert: Alert, obs: Of<'price'>): Checked | null {
  if (alert.condition.kind === 'price-cross') return cross(alert.condition, alert.eval, obs);
  if (alert.condition.kind === 'price-range') return range(alert.condition, alert.eval, obs);
  return null;
}

export function checkSeries({ condition, eval: memory }: Alert, obs: Of<'series'>): Checked | null {
  if (condition.kind !== 'indicator-value' && condition.kind !== 'indicator-plots' && condition.kind !== 'price-indicator') return null;
  const side = sideOf(obs.value, obs.other);
  const flipped = memory.side !== undefined && memory.side !== side;
  const wanted = condition.direction === 'either' || condition.direction === (side === 'above' ? 'up' : 'down');
  const hit = flipped && wanted ? { key: `bar:${String(obs.barTime)}:${side}`, value: obs.value, barTime: obs.barTime } : null;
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

export function checkDivergence({ condition, eval: memory, lastFiredAt, createdAt }: Alert, obs: Of<'divergence'>): Checked | null {
  if (condition.kind !== 'macd-divergence') return null;
  const after = lastFiredAt ?? createdAt;
  const newest = obs.found.filter(d => condition.kinds.includes(d.kind) && d.confirmedAt > after)
    .sort((a, b) => b.confirmedAt - a.confirmedAt)[0];
  const hit = newest ? { key: `div:${newest.kind}:${String(newest.confirmedAt)}`, value: newest.osc, barTime: newest.confirmedAt } : null;
  return { memory, hit };
}

export function checkItems({ condition, eval: memory }: Alert, obs: Of<'items'>): Checked | null {
  if (condition.kind !== 'news' && condition.kind !== 'event') return null;
  const seen = memory.seen ?? [];
  const fresh = [...new Set(obs.ids)].filter(id => !seen.includes(id));
  const [first] = fresh;
  if (first === undefined) return { memory, hit: null };
  return { memory: { ...memory, seen: [...seen, ...fresh].slice(-SEEN_CAP) }, hit: { key: `item:${first}`, value: null, barTime: null } };
}
