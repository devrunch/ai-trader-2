import { messageOf } from '../../../shared/errors';
import type { Alert } from '../domain/alert';
import { armedAt } from '../domain/families';
import type { PriceReader } from './ports';

/**
 * Price-level alerts armed from the last price, so a gap through the level before the first observation still fires. Without a price the
 * first observation arms. A bar-close level with an interval arms on a closed bar, which is older than the last price.
 */
export async function arm(alerts: Alert[], prices: PriceReader, warn: (message: string) => void): Promise<Alert[]> {
  const reads = new Map<string, Promise<number | null>>();
  const read = (symbol: string): Promise<number | null> => {
    const pending = reads.get(symbol) ?? prices.last(symbol).catch((error: unknown) => {
      warn(`alerts: no price to arm ${symbol}: ${messageOf(error)}`);
      return null;
    });
    reads.set(symbol, pending);
    return pending;
  };
  return Promise.all(alerts.map(async alert => {
    const { condition, frequency } = alert;
    if (condition.kind !== 'price-cross' && condition.kind !== 'price-range') return alert;
    if (frequency === 'once-per-bar-close' && condition.interval) return alert;
    const price = await read(condition.symbol);
    return price === null ? alert : { ...alert, eval: { ...alert.eval, ...armedAt(condition, price) } };
  }));
}
