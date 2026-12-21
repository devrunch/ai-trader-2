import { expect, it } from 'vitest';
import type { PaperOrder, PaperPosition } from '@aitrader/contracts';
import { chartLines } from './chart-lines';

const short: PaperPosition = { instrumentId: 'NSE:NIFTYZ2026', currency: 'INR', product: 'NRML', quantity: -65, averagePrice: 25864.5, realisedPnl: 0, lastPrice: 25841.6,
  unrealisedPnl: 1488.5, squareOffAt: null };

it('shows a futures position on its continuous chart and nothing for other symbols or closed positions', () => {
  expect(chartLines([short], [], new Set(['NSE:NIFTY1!', 'NSE:NIFTYZ2026']))).toEqual([expect.objectContaining({ kind: 'position', price: 25864.5, tone: 'up',
    label: 'Short 65 NRML · +1,488.50' })]);
  expect(chartLines([short], [], new Set(['NSE:NIFTY']))).toEqual([]);
  expect(chartLines([{ ...short, quantity: 0 }], [], new Set(['NSE:NIFTYZ2026']))).toEqual([]);
});

it('labels a trailing stop with the distance it trails by', () => {
  const stop: PaperOrder = { id: 'o', clientOrderId: 'c', instrumentId: 'NSE:NIFTYZ2026', currency: 'INR', side: 'buy', type: 'stop', product: 'NRML', quantity: 65,
    limitPrice: null, triggerPrice: 25900, stopLoss: null, target: null, status: 'open', triggered: false, rejectReason: null, closeReason: null,
    parentOrderId: 'p', fillPrice: null, note: null, trailBy: 35, placedAt: 1, expiresAt: 2, filledAt: null, updatedAt: 1 };
  expect(chartLines([], [stop], new Set(['NSE:NIFTYZ2026']))).toEqual([expect.objectContaining({ kind: 'stop', label: 'Stop ₹25,900.00 · trailing 35' })]);
});
