import { expect, it } from 'vitest';
import type { PaperPosition } from '@aitrader/contracts';
import { chartLines } from './chart-lines';

const short: PaperPosition = { instrumentId: 'NSE:NIFTYZ2026', currency: 'INR', product: 'NRML', quantity: -65, averagePrice: 25864.5, realisedPnl: 0, lastPrice: 25841.6,
  unrealisedPnl: 1488.5, squareOffAt: null };

it('shows a futures position on its continuous chart and nothing for other symbols or closed positions', () => {
  expect(chartLines([short], [], new Set(['NSE:NIFTY1!', 'NSE:NIFTYZ2026']))).toEqual([expect.objectContaining({ kind: 'position', price: 25864.5, tone: 'up',
    label: 'Short 65 NRML · +1,488.50' })]);
  expect(chartLines([short], [], new Set(['NSE:NIFTY']))).toEqual([]);
  expect(chartLines([{ ...short, quantity: 0 }], [], new Set(['NSE:NIFTYZ2026']))).toEqual([]);
});
