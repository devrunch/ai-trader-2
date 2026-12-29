import type { Alert } from './alert';
import { fireText } from './describe';
import { checkDivergence, checkItems, checkMove, checkPrice, checkSeries } from './families';
import type { Checked, Hit, Observation } from './observation';

export type { Observation } from './observation';

export interface Evaluated { alert: Alert; fire: (Hit & { text: string }) | null }

const FIRED_BARS_KEPT = 5;

function check(alert: Alert, obs: Exclude<Observation, { kind: 'none' }>): Checked | null {
  switch (obs.kind) {
    case 'price': return checkPrice(alert, obs);
    case 'series': return checkSeries(alert, obs);
    case 'move': return checkMove(alert, obs);
    case 'divergence': return checkDivergence(alert, obs);
    case 'items': return checkItems(alert, obs);
  }
}

/** A forming bar must not move the stored side, or the close would show no edge. */
const isForming = (alert: Alert, obs: Observation): boolean => alert.frequency === 'once-per-bar-close' && 'closed' in obs && !obs.closed;

function apply(alert: Alert, { memory, hit }: Checked, text: (hit: Hit) => string, now: number): Evaluated {
  const next: Alert = { ...alert, eval: memory, waiting: false, lastError: null };
  if (!hit) return { alert: next, fire: null };
  const perBar = alert.frequency === 'once-per-bar' || alert.frequency === 'once-per-bar-close';
  if (perBar && hit.barTime !== null) {
    const bars = memory.firedBars ?? [];
    if (bars.includes(hit.barTime)) return { alert: next, fire: null };
    next.eval = { ...memory, firedBars: [...bars, hit.barTime].slice(-FIRED_BARS_KEPT) };
  }
  next.fireCount += 1;
  next.lastFiredAt = now;
  if (alert.frequency === 'once') next.state = 'fired';
  return { alert: next, fire: { ...hit, text: text(hit) } };
}

/** Pure: the caller persists the returned alert. Inactive or unsuited input returns the same object. */
export function evaluate(alert: Alert, obs: Observation, now: number): Evaluated {
  if (alert.state !== 'active') return { alert, fire: null };
  if (now >= alert.expiresAt) return { alert: { ...alert, state: 'expired' }, fire: null };
  if (obs.kind === 'none') return { alert: { ...alert, waiting: true }, fire: null };
  const checked = isForming(alert, obs) ? { memory: alert.eval, hit: null } : check(alert, obs);
  if (!checked) return { alert, fire: null };
  return apply(alert, checked, hit => obs.kind === 'items' ? obs.title : fireText(alert.condition, hit.value), now);
}
