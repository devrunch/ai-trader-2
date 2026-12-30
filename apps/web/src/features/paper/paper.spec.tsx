import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { Providers } from '../../app/providers';
import { ChartPositions, OrderDialog, TradingPanel } from './index';
import { useTradingMode } from './state/trading-mode';

const account = { id: 'a', currency: 'INR', initialCash: 1e6, cash: 999_970, usedMargin: 3000, available: 996_970, realisedPnl: 0, charges: 30 };
const order = (patch: Record<string, unknown> = {}) => ({
  id: '00000000-0000-4000-8000-0000000000aa', clientOrderId: 'web-1', instrumentId: 'NSE:INFY', currency: 'INR', side: 'buy', type: 'limit', product: 'MIS', quantity: 10,
  limitPrice: 1490, triggerPrice: null, stopLoss: null, target: null, status: 'open', triggered: false, rejectReason: null, closeReason: null,
  parentOrderId: null, fillPrice: null, note: null, trailBy: null, placedAt: 1, expiresAt: 2, filledAt: null, updatedAt: 1, ...patch,
});
const position = { instrumentId: 'NSE:INFY', currency: 'INR', product: 'MIS', quantity: 10, averagePrice: 1490, realisedPnl: 0, lastPrice: 1500, unrealisedPnl: 100, squareOffAt: 2 };
const placed: Array<Record<string, unknown>> = [];
const protects: Array<Record<string, unknown>> = [];
const instrument = (patch: Record<string, unknown> = {}) => ({ instrument: { id: 'NSE:INFY', description: 'Infosys', exchange: 'NSE', type: 'stock', currency: 'INR', status: 'active', ticker: 'INFY',
  timezone: 'Asia/Kolkata', session: '0915-1530', pricescale: 100, minmov: 5, lotSize: 1, hasIntraday: true, volumeType: 'real', aliases: [], ...patch } });
let cancelled = 0;
const server = setupServer(
  http.get('/api/v1/paper/accounts', () => HttpResponse.json({ accounts: [account] })),
  http.get('/api/v1/paper/positions', () => HttpResponse.json({ positions: [position] })),
  http.get('/api/v1/paper/orders', () => HttpResponse.json({ orders: [order()] })),
  http.post('/api/v1/paper/orders', async ({ request }) => {
    const body = await request.json();
    if (typeof body === 'object' && body !== null) placed.push({ ...body });
    return HttpResponse.json({ order: order({ status: 'rejected', rejectReason: 'MARKET_CLOSED', type: 'market', limitPrice: null }) }, { status: 201 });
  }),
  http.get('/api/v1/instruments/:id', () => HttpResponse.json(instrument())),
  http.post('/api/v1/paper/positions/protect', async ({ request }) => {
    const body = await request.json();
    if (typeof body === 'object' && body !== null) protects.push({ ...body });
    return HttpResponse.json({ orders: [] });
  }),
  http.post('/api/v1/paper/orders/:id/cancel', () => { cancelled++; return HttpResponse.json({ order: order({ status: 'cancelled', closeReason: 'USER' }) }); }),
);
beforeAll(() => { server.listen(); });
beforeEach(() => { placed.length = 0; protects.length = 0; cancelled = 0; });
afterEach(() => { cleanup(); server.resetHandlers(); });
afterAll(() => { server.close(); });

it('shows the paper account, positions with P&L and working orders (FR-PT-1)', async () => {
  render(<Providers><TradingPanel symbol="NSE:INFY" onTrade={vi.fn()} /></Providers>);
  expect(await screen.findByText('₹9,96,970.00')).toBeDefined();
  const row = await screen.findByRole('row', { name: /NSE:INFY MIS 10/ });
  expect(row.textContent).toContain('₹1,490.00');
  expect(row.textContent).toContain('+100.00');
  expect(screen.getAllByText('+100.00').length).toBeGreaterThan(1); // the row and the unrealised P&L total
  fireEvent.click(screen.getByRole('tab', { name: 'Orders 1' }));
  expect(await screen.findByRole('row', { name: /NSE:INFY Buy limit 10 ₹1,490.00/ })).toBeDefined();
});

it('switches between currency accounts, each in its own money', async () => {
  const usd = { ...account, id: 'b', currency: 'USD', initialCash: 1e5, cash: 1e5, usedMargin: 0, available: 98_765.4, charges: 0 };
  const aapl = { ...position, instrumentId: 'NASDAQ:AAPL', currency: 'USD', averagePrice: 200.5, lastPrice: 201, unrealisedPnl: 50 };
  server.use(http.get('/api/v1/paper/accounts', () => HttpResponse.json({ accounts: [account, usd] })),
    http.get('/api/v1/paper/positions', () => HttpResponse.json({ positions: [position, aapl] })));
  render(<Providers><TradingPanel symbol="NSE:INFY" onTrade={vi.fn()} /></Providers>);
  expect(await screen.findByText('₹9,96,970.00')).toBeDefined();
  fireEvent.click(screen.getByRole('radio', { name: 'USD' }));
  expect(await screen.findByText('$98,765.40')).toBeDefined();
  expect(screen.getByRole('row', { name: /NASDAQ:AAPL/ }).textContent).toContain('$200.50');
});

it('opens the order ticket on the side the user picked', () => {
  const onTrade = vi.fn();
  render(<Providers><TradingPanel symbol="NSE:INFY" onTrade={onTrade} /></Providers>);
  fireEvent.click(screen.getByRole('button', { name: 'Sell INFY' }));
  expect(onTrade).toHaveBeenCalledWith('sell');
});

it('says why there is nothing to show', async () => {
  server.use(http.get('/api/v1/paper/positions', () => HttpResponse.json({ positions: [] })), http.get('/api/v1/paper/orders', () => HttpResponse.json({ orders: [] })));
  render(<Providers><TradingPanel symbol="NSE:INFY" onTrade={vi.fn()} /></Providers>);
  expect(await screen.findByText('No positions yet. Use Buy or Sell to place a paper order.')).toBeDefined();
  fireEvent.click(screen.getByRole('tab', { name: 'Orders' }));
  expect(await screen.findByText('No working orders.')).toBeDefined();
});

it('shows the reason and a retry when the account fails to load', async () => {
  server.use(http.get('/api/v1/paper/accounts', () => HttpResponse.json({ code: 'UNAVAILABLE', message: 'Database unavailable', requestId: 'r' }, { status: 503 })));
  render(<Providers><TradingPanel symbol="NSE:INFY" onTrade={vi.fn()} /></Providers>);
  expect(await screen.findByText('Database unavailable', {}, { timeout: 5000 })).toBeDefined();
});

it('places a market order with a client id, keeps that id until answered, and explains a rejection (FR-PT-3, E9)', async () => {
  render(<Providers><OrderDialog symbol="NSE:INFY" side="buy" onClose={vi.fn()} /></Providers>);
  fireEvent.change(screen.getByLabelText('Quantity'), { target: { value: '5' } });
  fireEvent.click(screen.getByRole('button', { name: 'Place paper buy' }));
  expect(await screen.findByText('Buy 10 NSE:INFY rejected: the market is closed.')).toBeDefined();
  fireEvent.click(screen.getByRole('button', { name: 'Place paper buy' }));
  await waitFor(() => { expect(placed).toHaveLength(2); });
  expect(placed[0]).toMatchObject({ instrumentId: 'NSE:INFY', side: 'buy', type: 'market', product: 'MIS', quantity: 5 });
  expect(placed[0]?.clientOrderId).toMatch(/^web-/);
  expect(placed[1]?.clientOrderId).not.toBe(placed[0]?.clientOrderId);
});

it('cancels a working order', async () => {
  render(<Providers><TradingPanel symbol="NSE:INFY" onTrade={vi.fn()} /></Providers>);
  fireEvent.click(await screen.findByRole('tab', { name: 'Orders 1' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
  await waitFor(() => { expect(cancelled).toBe(1); });
});

const trade = { id: '00000000-0000-4000-8000-0000000000d1', createdAt: '2026-11-11T05:00:00.000Z', venue: 'paper', taskId: null, trigger: 'RSI crossed 30', skill: 'day-trader',
  rationale: 'Bounce off support with rising volume', symbol: 'NSE:INFY', side: 'buy', quantity: 10, entry: 1490, stopLoss: 1480, target: 1520, riskAmount: 100, currency: 'INR',
  backtest: null, clientOrderId: 'agent-1', status: 'filled', pnl: 150, skipped: null };

it('lists the assistant trades in the journal with P&L, rationale and PAPER label', async () => {
  server.use(http.get('/api/v1/agent/trades', () => HttpResponse.json({ items: [trade] })));
  render(<Providers><TradingPanel symbol="NSE:INFY" onTrade={vi.fn()} /></Providers>);
  fireEvent.click(screen.getByRole('tab', { name: 'Trade journal' }));
  const row = await screen.findByRole('listitem');
  expect(row.textContent).toContain('NSE:INFY');
  expect(row.textContent).toContain('Bounce off support with rising volume');
  expect(row.textContent).toContain('via day-trader');
  expect(row.textContent).toContain('RSI crossed 30');
  expect(row.textContent).toContain('PAPER');
  expect(screen.getByText('+150.00').className).toContain('text-up');
});

it('says why the journal is empty', async () => {
  server.use(http.get('/api/v1/agent/trades', () => HttpResponse.json({ items: [] })));
  render(<Providers><TradingPanel symbol="NSE:INFY" onTrade={vi.fn()} /></Providers>);
  fireEvent.click(screen.getByRole('tab', { name: 'Trade journal' }));
  expect(await screen.findByText('The assistant has not traded for you yet.')).toBeDefined();
});

it('shows "Skipped: <reason>" instead of fills and P&L for a trade the assistant declined', async () => {
  server.use(http.get('/api/v1/agent/trades', () => HttpResponse.json({ items: [{ ...trade, skipped: 'Backtest out-of-sample return was negative', status: null, pnl: null, entry: null }] })));
  render(<Providers><TradingPanel symbol="NSE:INFY" onTrade={vi.fn()} /></Providers>);
  fireEvent.click(screen.getByRole('tab', { name: 'Trade journal' }));
  const row = await screen.findByRole('listitem');
  expect(row.textContent).toContain('Skipped: Backtest out-of-sample return was negative');
  expect(row.textContent).not.toContain('entry');
  expect(row.textContent).not.toContain('pending');
});

const exit = (type: 'stop' | 'limit', price: number) => order({ id: `00000000-0000-4000-8000-0000000000${type === 'stop' ? 'b1' : 'b2'}`, side: 'sell', type,
  limitPrice: type === 'limit' ? price : null, triggerPrice: type === 'stop' ? price : null, parentOrderId: '00000000-0000-4000-8000-0000000000aa' });

it('shows the stop and target of a position, and closes it at market only after a second click', async () => {
  server.use(http.get('/api/v1/paper/orders', () => HttpResponse.json({ orders: [exit('stop', 1470), exit('limit', 1530)] })));
  render(<Providers><TradingPanel symbol="NSE:INFY" onTrade={vi.fn()} /></Providers>);
  const row = await screen.findByRole('row', { name: /NSE:INFY MIS 10/ });
  await waitFor(() => { expect(row.textContent).toContain('₹1,470.00'); });
  expect(row.textContent).toContain('₹1,530.00');
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  expect(placed).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: 'Confirm close' }));
  await waitFor(() => { expect(placed).toHaveLength(1); });
  expect(placed[0]).toMatchObject({ instrumentId: 'NSE:INFY', side: 'sell', type: 'market', product: 'MIS', quantity: 10 });
});

it('sets a stop loss and target on an open position, and closes part of it', async () => {
  render(<Providers><TradingPanel symbol="NSE:INFY" onTrade={vi.fn()} /></Providers>);
  fireEvent.click(await screen.findByRole('button', { name: 'Stop / target' }));
  fireEvent.change(screen.getByLabelText('Stop loss'), { target: { value: '1475' } });
  fireEvent.change(screen.getByLabelText('Target'), { target: { value: '1540' } });
  fireEvent.change(screen.getByLabelText('Trailing stop'), { target: { value: '12' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => { expect(protects).toEqual([{ instrumentId: 'NSE:INFY', product: 'MIS', stopLoss: 1475, target: 1540, trailBy: 12 }]); });
  fireEvent.click(await screen.findByRole('button', { name: 'Stop / target' }));
  fireEvent.change(screen.getByLabelText('Close quantity'), { target: { value: '4' } });
  fireEvent.click(screen.getByRole('button', { name: 'Close part' }));
  await waitFor(() => { expect(placed).toEqual([expect.objectContaining({ side: 'sell', type: 'market', quantity: 4 })]); });
});

it('places an SL-M order in lots with a stop loss and target, offering NRML for futures', async () => {
  server.use(http.get('/api/v1/instruments/:id', () => HttpResponse.json(instrument({ id: 'NSE:NIFTYZ2026', type: 'futures', lotSize: 65 }))));
  render(<Providers><OrderDialog symbol="NSE:NIFTY1!" side="sell" onClose={vi.fn()} /></Providers>);
  fireEvent.change(await screen.findByLabelText('Lots'), { target: { value: '2' } });
  expect(screen.getByText('= 130 units (lot 65)')).toBeDefined();
  fireEvent.change(screen.getByLabelText('Type'), { target: { value: 'stop' } });
  fireEvent.change(screen.getByLabelText('Product'), { target: { value: 'NRML' } });
  fireEvent.change(screen.getByLabelText('Trigger price'), { target: { value: '25800' } });
  fireEvent.change(screen.getByLabelText('Stop loss'), { target: { value: '25850' } });
  fireEvent.change(screen.getByLabelText('Target'), { target: { value: '25700' } });
  fireEvent.change(screen.getByLabelText('Trailing stop'), { target: { value: '20' } });
  expect(screen.getByText('Risk ₹6,500.00 · Reward ₹13,000.00 · reward:risk 2.00')).toBeDefined();
  fireEvent.click(screen.getByRole('button', { name: 'Place paper sell' }));
  await waitFor(() => { expect(placed).toHaveLength(1); });
  expect(placed[0]).toMatchObject({ instrumentId: 'NSE:NIFTY1!', side: 'sell', type: 'stop', product: 'NRML', quantity: 130, triggerPrice: 25800, stopLoss: 25850, target: 25700,
    trailBy: 20 });
  expect(placed[0]).not.toHaveProperty('limitPrice');
});

it('draws the position, its stop and target and working orders on the chart, with close and cancel on the lines', async () => {
  server.use(http.get('/api/v1/paper/orders', () => HttpResponse.json({ orders: [exit('stop', 1470), order({ id: '00000000-0000-4000-8000-0000000000c1', limitPrice: 1480 })] })));
  render(<Providers><div style={{ position: 'relative' }}><ChartPositions symbol="NSE:INFY" scale={{ priceToY: () => 120, yToPrice: () => null }} /></div></Providers>);
  expect(await screen.findByText('Long 10 MIS · +100.00')).toBeDefined();
  expect(await screen.findByText('Stop ₹1,470.00')).toBeDefined();
  expect(screen.getByText('Buy 10 limit @ ₹1,480.00')).toBeDefined();
  expect(screen.getByRole('button', { name: 'Close' })).toBeDefined();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel Buy 10 limit @ ₹1,480.00' }));
  await waitFor(() => { expect(cancelled).toBe(1); });
});

it('says why each trade happened in History: a stop, the square-off, or the assistant with its reason', async () => {
  const fill = (id: string, reason: { kind: string; note: string | null }) => ({ id, orderId: id, instrumentId: 'NSE:INFY', currency: 'INR', side: 'sell', product: 'MIS', quantity: 10,
    price: 1480, slippage: 0, charges: { brokerage: 0, stt: 0, exchange: 0, sebi: 0, stamp: 0, gst: 0, total: 0 }, realisedPnl: -100, filledAt: 2, reason });
  server.use(http.get('/api/v1/paper/fills', () => HttpResponse.json({ fills: [fill('f1', { kind: 'stop', note: null }), fill('f2', { kind: 'square-off', note: null }),
    fill('f3', { kind: 'assistant', note: 'Broke back below VWAP' })] })));
  render(<Providers><TradingPanel symbol="NSE:INFY" onTrade={vi.fn()} /></Providers>);
  fireEvent.click(screen.getByRole('tab', { name: 'History' }));
  expect(await screen.findByText('Stop loss hit')).toBeDefined();
  expect(screen.getByText('Intraday square-off (MIS closes at 15:20 IST)')).toBeDefined();
  expect(screen.getByText('Assistant: Broke back below VWAP')).toBeDefined();
});

const linear = { priceToY: (price: number) => 2000 - price, yToPrice: (y: number) => 2000 - y };

it('moves a stop loss by dragging its line on the chart, saving the new level on release', async () => {
  server.use(http.get('/api/v1/paper/orders', () => HttpResponse.json({ orders: [exit('stop', 1470)] })));
  render(<Providers><ChartPositions symbol="NSE:INFY" scale={linear} /></Providers>);
  const stop = await screen.findByRole('slider', { name: 'Drag to move the stop loss' });
  fireEvent.pointerDown(stop, { clientY: 530 });
  window.dispatchEvent(new MouseEvent('pointermove', { clientY: 519.97 }));
  expect(await screen.findByText('Stop ₹1,480.05')).toBeDefined();
  window.dispatchEvent(new MouseEvent('pointerup'));
  await waitFor(() => { expect(protects).toEqual([{ instrumentId: 'NSE:INFY', product: 'MIS', stopLoss: 1480.05 }]); });
});

it('saves a nudge of a few pixels on a paper stop line', async () => {
  server.use(http.get('/api/v1/paper/orders', () => HttpResponse.json({ orders: [exit('stop', 1470)] })));
  render(<Providers><ChartPositions symbol="NSE:INFY" scale={linear} /></Providers>);
  const stop = await screen.findByRole('slider', { name: 'Drag to move the stop loss' });
  fireEvent.pointerDown(stop, { clientY: 530 });
  window.dispatchEvent(new MouseEvent('pointermove', { clientY: 528 }));
  window.dispatchEvent(new MouseEvent('pointerup'));
  await waitFor(() => { expect(protects).toEqual([{ instrumentId: 'NSE:INFY', product: 'MIS', stopLoss: 1472 }]); });
});

it('opens stop loss and target for the position from its line on the chart', async () => {
  render(<Providers><ChartPositions symbol="NSE:INFY" scale={linear} /></Providers>);
  fireEvent.click(await screen.findByRole('button', { name: 'Stop / target' }));
  expect(screen.getByLabelText('Stop loss')).toBeDefined();
  expect(screen.getByLabelText('Target')).toBeDefined();
});


it('an Intraday switch sets the product for new orders: MIS when on, overnight (NRML, or CNC for shares) when off, and is remembered', async () => {
  server.use(http.get('/api/v1/instruments/:id', () => HttpResponse.json(instrument({ id: 'NSE:NIFTYZ2026', type: 'futures', lotSize: 65 }))));
  const { unmount } = render(<Providers><OrderDialog symbol="NSE:NIFTY1!" side="buy" onClose={vi.fn()} /></Providers>);
  await screen.findByLabelText('Lots');
  expect(screen.getByLabelText<HTMLSelectElement>('Product').value).toBe('MIS');
  unmount();
  render(<Providers><TradingPanel symbol="NSE:NIFTY1!" onTrade={vi.fn()} /></Providers>);
  const intraday = screen.getByRole('switch', { name: 'Intraday' });
  expect(intraday.getAttribute('aria-checked')).toBe('true');
  fireEvent.click(intraday);
  expect(intraday.getAttribute('aria-checked')).toBe('false');
  expect(window.localStorage.getItem('aitrader.paper.intraday')).toBe('false');
  cleanup();
  render(<Providers><OrderDialog symbol="NSE:NIFTY1!" side="buy" onClose={vi.fn()} /></Providers>);
  await screen.findByLabelText('Lots');
  expect(screen.getByLabelText<HTMLSelectElement>('Product').value).toBe('NRML');
  useTradingMode.getState().setIntraday(true);
});
