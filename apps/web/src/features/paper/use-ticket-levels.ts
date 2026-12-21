import { prices, useLiveValue } from '../../shared/live';
import { useQuotes } from '../terminal';
import { ticketLevels, ticketRisk } from './ticket-rules';
import type { TicketValues } from './use-paper';

/** The ticket's stop loss and target as prices, and the money at risk. A market order in points measures from the live price, else the last quote. */
export function useTicketLevels(symbol: string, values: TicketValues, instrument: { minmov: number; pricescale: number } | undefined, units: number) {
  const live = useLiveValue(prices, `price:${symbol}`);
  const quotes = useQuotes(values.type === 'market' && live === undefined ? [symbol] : []);
  const last = live ?? quotes.data?.get(symbol)?.price;
  const tick = instrument && instrument.pricescale > 0 ? instrument.minmov / instrument.pricescale : 0.01;
  const levels = ticketLevels(values, last, tick);
  // Points typed but no entry to measure from yet: the order would go out without them.
  const pending = values.levelsIn === 'points' && levels.entry === null && (values.stopLoss.trim() !== '' || values.target.trim() !== '');
  return { levels, pending, risk: ticketRisk(levels, units) };
}
