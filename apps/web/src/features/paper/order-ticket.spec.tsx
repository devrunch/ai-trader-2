import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { Providers } from '../../app/providers';
import { OrderDialog } from './index';
import { useTradingMode } from './state/trading-mode';

const placed: Array<Record<string, unknown>> = [];
const server = setupServer(
  http.get('/api/v1/instruments/:id', () => HttpResponse.json({ instrument: { id: 'NSE:INFY', description: 'Infosys', exchange: 'NSE', type: 'stock', currency: 'INR',
    status: 'active', ticker: 'INFY', timezone: 'Asia/Kolkata', session: '0915-1530', pricescale: 100, minmov: 5, lotSize: 1, hasIntraday: true, volumeType: 'real', aliases: [] } })),
  http.get('/api/v1/quotes', () => HttpResponse.json({ quotes: [] })),
  http.post('/api/v1/paper/orders', async ({ request }) => {
    const body = await request.json();
    if (typeof body === 'object' && body !== null) placed.push({ ...body });
    return HttpResponse.json({ error: 'x' }, { status: 500 });
  }),
);
beforeAll(() => { server.listen(); });
beforeEach(() => { placed.length = 0; });
afterEach(() => { cleanup(); server.resetHandlers(); });
afterAll(() => { server.close(); });

it('takes stop loss and target in points from the entry price, showing the prices they become', async () => {
  render(<Providers><OrderDialog symbol="NSE:INFY" side="buy" onClose={vi.fn()} /></Providers>);
  fireEvent.change(await screen.findByLabelText('Type'), { target: { value: 'limit' } });
  fireEvent.change(screen.getByLabelText('Price'), { target: { value: '1500' } });
  fireEvent.change(screen.getByLabelText('Quantity'), { target: { value: '10' } });
  fireEvent.click(screen.getByRole('button', { name: 'Points' }));
  fireEvent.change(screen.getByLabelText('Stop loss'), { target: { value: '10' } });
  fireEvent.change(screen.getByLabelText('Target'), { target: { value: '30' } });
  expect(screen.getByText('= ₹1,490.00')).toBeDefined();
  expect(screen.getByText('= ₹1,530.00')).toBeDefined();
  expect(screen.getByText('Risk ₹100.00 · Reward ₹300.00 · reward:risk 3.00')).toBeDefined();
  fireEvent.click(screen.getByRole('button', { name: 'Place paper buy' }));
  await waitFor(() => { expect(placed).toHaveLength(1); });
  expect(placed[0]).toMatchObject({ type: 'limit', limitPrice: 1500, stopLoss: 1490, target: 1530 });
});

it('with "Always require a stop loss" on, refuses an order without one, and remembers the setting', async () => {
  render(<Providers><OrderDialog symbol="NSE:INFY" side="buy" onClose={vi.fn()} /></Providers>);
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Always require a stop loss' }));
  expect(window.localStorage.getItem('aitrader.paper.requireStop')).toBe('true');
  fireEvent.click(screen.getByRole('button', { name: 'Place paper buy' }));
  expect(screen.getByRole('alert').textContent).toBe('Add a stop loss or a trailing stop first.');
  expect(placed).toEqual([]);
  fireEvent.change(screen.getByLabelText('Trailing stop'), { target: { value: '15' } });
  fireEvent.click(screen.getByRole('button', { name: 'Place paper buy' }));
  await waitFor(() => { expect(placed).toEqual([expect.objectContaining({ type: 'market', trailBy: 15 })]); });
  useTradingMode.getState().setRequireStop(false);
});
