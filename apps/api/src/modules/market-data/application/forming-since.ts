import type { BarsResponse, Interval } from '@aitrader/contracts';
import { TZDate } from '@date-fns/tz';
import { startOfISOWeek, startOfMonth } from 'date-fns';
import type { AggregateLiveBars } from './aggregate-live-bars';
import { exchangeTimezone, sessionAt } from './market-hours';

interface Page { resolvedId: string; interval: Interval; status?: BarsResponse['status'] | undefined }

/**
 * Open time of the bar still forming on a page of bars, or null when all of them have closed.
 * Weekly and monthly bars stay open through nights, weekends and holidays, so their period comes from the date alone, as the store's grid dates it.
 * Shorter bars end with the session. Second bars are read as they are.
 */
export function formingSince(aggregate: Pick<AggregateLiveBars, 'execute'>, page: Page, clock: number): number | null {
  const { resolvedId: symbol, interval, status } = page;
  if (interval.endsWith('S')) return null;
  // A delayed feed's newest bar is still filling until the data passes it.
  const now = clock - (status?.state === 'delayed' ? status.delayMs : 0);
  if (interval === '1W' || interval === '1M') {
    const local = new TZDate(now, exchangeTimezone(symbol));
    return (interval === '1W' ? startOfISOWeek(local) : startOfMonth(local)).getTime();
  }
  if (!sessionAt(symbol, now)) return null;
  // A probe bar aggregates to the open time of the bar holding `now`.
  return aggregate.execute([{ time: now, open: 0, high: 0, low: 0, close: 0, volume: null }], interval, symbol)[0]?.time ?? null;
}
