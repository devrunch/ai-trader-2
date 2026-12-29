import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { Providers } from '../../app/providers';
import { AlertsPanel } from './index';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const priceCross = { kind: 'price-cross', symbol: 'NSE:INFY', direction: 'up', level: 1500 };
const alert = (n: number, patch: Record<string, unknown> = {}) => ({ id: id(n), title: `alert ${String(n)}`, condition: priceCross, frequency: 'once', expiry: '30d', note: null,
  channels: { sound: true, email: false }, state: 'active', path: 'tick', waiting: false, lastError: null, fireCount: 0, lastFiredAt: null,
  expiresAt: '2027-01-30T00:00:00.000Z', createdAt: '2026-12-30T00:00:00.000Z', overCap: false, ...patch });
const plot = (name: string, title: string) => ({ id: name, title, kind: 'line', color: 'blue', lineWidth: 1 });
const indicator = (name: string, shortName: string, plots: unknown[], inputs: unknown[] = []) => ({ ref: `builtin:${name}@1`, id: name, version: 1, name: shortName, shortName,
  overlay: false, inputs, plots, levels: [] });
const catalog = [indicator('rsi', 'RSI', [plot('rsi', 'RSI')], [{ id: 'length', title: 'RSI Length', type: 'int', default: 14 }]),
  indicator('macd', 'MACD', [plot('macd', 'MACD'), plot('signal', 'Signal')], [{ id: 'fastLength', title: 'Fast Length', type: 'int', default: 12 },
    { id: 'source', title: 'Source', type: 'source', default: 'close' }])];

let items: Array<ReturnType<typeof alert>> = [];
let stale = false;
let sent: Array<{ method: string; path: string; body: unknown }> = [];
const record = async (request: Request) => { sent.push({ method: request.method, path: new URL(request.url).pathname.replace('/api/v1/alerts', ''), body: await request.json().catch(() => null) }); };
const list = () => HttpResponse.json({ items, evaluatorStale: stale, tickSymbolsPerUser: 4, counts: { active: items.filter(a => a.state === 'active').length, paused: items.filter(a => a.state === 'paused').length,
  fired: items.filter(a => a.state === 'fired').length, expired: items.filter(a => a.state === 'expired').length } });
const server = setupServer(
  http.get('*/v1/indicators', () => HttpResponse.json({ indicators: catalog })),
  http.get('*/v1/alerts', list),
  http.post('*/v1/alerts', async ({ request }) => { await record(request); return HttpResponse.json(alert(9)); }),
  http.put('*/v1/alerts/:id', async ({ request }) => { await record(request); return HttpResponse.json(alert(1)); }),
  http.delete('*/v1/alerts/:id', async ({ request }) => { await record(request); return new HttpResponse(null, { status: 204 }); }),
  http.post('*/v1/alerts/:id/:verb', async ({ request }) => { await record(request); return HttpResponse.json(alert(1)); }),
  http.post('*/v1/alerts/bulk', async ({ request }) => { await record(request); return new HttpResponse(null, { status: 204 }); }),
);
beforeAll(() => { server.listen(); });
beforeEach(() => { sent = []; items = [alert(1)]; stale = false; });
afterEach(() => { cleanup(); server.resetHandlers(); });
afterAll(() => { server.close(); });

const open = vi.fn();
async function show() {
  render(<Providers><AlertsPanel symbol="NSE:RELIANCE" interval="5" onOpenSymbol={open} /></Providers>);
  await screen.findByText(items[0]?.title ?? 'No alerts yet. Create one above.');
  return within(screen.getByRole('form', { name: 'New alert' }));
}
const set = (label: string, value: string) => { fireEvent.change(within(screen.getByRole('form')).getByLabelText(label), { target: { value } }); };
const submit = (name = 'Create') => { fireEvent.click(screen.getByRole('button', { name })); };
const body = async () => { await waitFor(() => { expect(sent).toHaveLength(1); }); return sent[0]?.body; };
const defaults = { frequency: 'once', expiry: '30d', channels: { sound: true, email: false } };

it('creates a price alert on the chart symbol with the chosen options', async () => {
  const form = await show();
  set('Direction', 'down'); set('Level', '1300'); set('Fires:', 'once-per-bar-close'); set('Expires:', '7d'); set('Note:', 'support');
  fireEvent.click(form.getByLabelText('email'));
  submit();
  expect(await body()).toEqual({ condition: { kind: 'price-cross', symbol: 'NSE:RELIANCE', direction: 'down', level: 1300, interval: '5' },
    frequency: 'once-per-bar-close', expiry: '7d', note: 'support', channels: { sound: true, email: true } });
  expect(form.getByText('Fires only when a bar closes with the condition met.')).toBeDefined();
});

it('refuses a missing or non-positive level', async () => {
  const form = await show();
  const create = form.getByRole<HTMLButtonElement>('button', { name: 'Create' });
  expect(create.disabled).toBe(true);
  set('Level', '-5');
  expect(create.disabled).toBe(true);
});

it('sets an indicator alert with its settings, the chosen plot and a negative level', async () => {
  await show();
  set('Condition', 'indicator-value');
  await screen.findAllByRole('option', { name: 'MACD' });
  set('Indicator', 'macd'); set('Plot', 'signal'); set('Direction', 'down'); set('Level', '-2.5'); set('Fast Length', '8'); set('Source', 'hl2');
  submit();
  expect(await body()).toEqual({ condition: { kind: 'indicator-value', symbol: 'NSE:RELIANCE', interval: '5', indicator: { id: 'macd', inputs: { fastLength: 8, source: 'hl2' } },
    plot: 'signal', direction: 'down', value: -2.5 }, ...defaults });
});

it.each([
  ['price-range', () => { set('Low', '10'); set('High', '20'); }, { kind: 'price-range', symbol: 'NSE:RELIANCE', mode: 'enters', low: 10, high: 20 }],
  ['price-move', () => { set('Percent', '2'); }, { kind: 'price-move', symbol: 'NSE:RELIANCE', percent: 2, direction: 'up', minutes: 15 }],
  ['indicator-plots', () => {}, { kind: 'indicator-plots', symbol: 'NSE:RELIANCE', interval: '5', indicator: { id: 'macd', inputs: {} }, plot: 'macd', otherPlot: 'signal', direction: 'up' }],
  ['price-indicator', () => {}, { kind: 'price-indicator', symbol: 'NSE:RELIANCE', interval: '5', indicator: { id: 'rsi', inputs: {} }, direction: 'up' }],
])('creates a %s alert', async (kind, fill, condition) => {
  await show();
  set('Condition', kind);
  if (kind.includes('indicator')) await screen.findAllByRole('option', { name: 'MACD' });
  fill();
  submit();
  expect(await body()).toEqual({ condition, ...defaults });
});

it.each([
  ['news', () => { set('Market', 'india'); set('Keywords', 'rbi'); set('Minimum impact', 'high'); },
    { kind: 'news', markets: ['india'], symbols: [], keywords: ['rbi'], minImpact: 'high' }],
  ['event', () => { set('Countries', 'usd, eur'); }, { kind: 'event', countries: ['USD', 'EUR'], minImpact: 'High', afterMinutes: 5 }],
])('repeats a %s alert every time by default', async (kind, fill, condition) => {
  await show();
  set('Condition', kind);
  fill();
  submit();
  expect(await body()).toEqual({ condition, ...defaults, frequency: 'every-time' });
});

it('sends the minutes to wait after an event release', async () => {
  await show();
  set('Condition', 'event');
  set('Minutes after release', '15');
  submit();
  expect(await body()).toMatchObject({ condition: { kind: 'event', afterMinutes: 15 } });
});

it('shows the late banner when the evaluator is stale', async () => {
  await show();
  expect(screen.queryByText('Alerts are running late. They will catch up.')).toBeNull();
  cleanup();
  stale = true;
  await show();
  expect(screen.getByText('Alerts are running late. They will catch up.')).toBeDefined();
});

it('explains why an alert is checked every minute', async () => {
  items = [alert(1, { path: 'minute', overCap: true }), alert(2, { path: 'minute' })];
  await show();
  expect(screen.getAllByText('Live checks are on for 4 symbols. This one is checked every minute.')).toHaveLength(1);
});

it('says why an indicator alert cannot be created while the catalogue is missing, and retries', async () => {
  server.use(http.get('*/v1/indicators', () => HttpResponse.json({ code: 'INTERNAL', message: 'x', requestId: 'r' }, { status: 500 })));
  await show();
  set('Condition', 'indicator-value');
  const retry = await screen.findByRole('button', { name: 'Retry' }, { timeout: 5000 });
  expect(screen.getByText('Could not load indicators.')).toBeDefined();
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Create' }).disabled).toBe(true);
  server.resetHandlers();
  fireEvent.click(retry);
  expect(await screen.findAllByRole('option', { name: 'MACD' })).toBeDefined();
  expect(screen.queryByText('Could not load indicators.')).toBeNull();
});

it('edits an alert, keeping the settings the form does not show', async () => {
  const condition = { kind: 'event', countries: ['USD'], minImpact: 'Low', afterMinutes: 30 };
  items = [alert(1, { condition, frequency: 'every-time', note: 'rates' })];
  await show();
  fireEvent.click(screen.getByRole('button', { name: 'edit' }));
  set('Countries', 'inr');
  submit('Save');
  expect(await body()).toEqual({ condition: { ...condition, countries: ['INR'] }, ...defaults, frequency: 'every-time', note: 'rates' });
  expect(sent[0]).toMatchObject({ method: 'PUT', path: `/${id(1)}` });
  expect(await screen.findByRole('form', { name: 'New alert' })).toBeDefined();
});

it('copies, pauses, deletes and opens one alert, and pauses all', async () => {
  await show();
  for (const [name, count] of [['copy', 1], ['pause', 2], ['delete', 3], ['Pause all', 4]] as const) {
    await waitFor(() => { expect(screen.getByRole<HTMLButtonElement>('button', { name }).disabled).toBe(false); });
    fireEvent.click(screen.getByRole('button', { name }));
    await waitFor(() => { expect(sent).toHaveLength(count); });
  }
  expect(sent.map(s => `${s.method} ${s.path}`)).toEqual([`POST /${id(1)}/copy`, `POST /${id(1)}/pause`, `DELETE /${id(1)}`, 'POST /bulk']);
  fireEvent.click(screen.getByRole('button', { name: 'open' }));
  expect(open).toHaveBeenCalledWith('NSE:INFY', undefined);
});

it('tags the check speed and waiting data, resumes a paused alert, and searches and filters by type', async () => {
  items = [alert(1, { title: 'INFY level', path: 'minute', waiting: true, lastError: 'no bars' }), alert(2, { title: 'held', state: 'paused' })];
  await show();
  expect(screen.getByText('Every minute')).toBeDefined();
  expect(screen.getByText('Waiting for data')).toBeDefined();
  expect(screen.getByText('no bars')).toBeDefined();
  fireEvent.change(screen.getByLabelText('search…'), { target: { value: 'zzz' } });
  expect(screen.getByText('Nothing matches.')).toBeDefined();
  fireEvent.change(screen.getByLabelText('search…'), { target: { value: 'infy' } });
  fireEvent.change(screen.getByLabelText('Type'), { target: { value: 'news' } });
  expect(screen.queryByText('INFY level')).toBeNull();
  fireEvent.change(screen.getByLabelText('Type'), { target: { value: 'all' } });
  fireEvent.change(screen.getByLabelText('search…'), { target: { value: '' } });
  fireEvent.click(screen.getByRole('tab', { name: 'Paused 1' }));
  fireEvent.click(screen.getByRole('button', { name: 'resume' }));
  await waitFor(() => { expect(sent.map(s => s.path)).toEqual([`/${id(2)}/resume`]); });
});

it('shows the empty text, then a load error with Retry', async () => {
  items = [];
  await show();
  cleanup();
  server.use(http.get('*/v1/alerts', () => HttpResponse.json({ code: 'INTERNAL', message: 'x', requestId: 'r' }, { status: 500 })));
  render(<Providers><AlertsPanel symbol="NSE:RELIANCE" interval="5" onOpenSymbol={open} /></Providers>);
  const retry = await screen.findByRole('button', { name: 'Retry' }, { timeout: 5000 });
  expect(screen.getByText('Could not load alerts.')).toBeDefined();
  server.resetHandlers();
  fireEvent.click(retry);
  expect(await screen.findByText('No alerts yet. Create one above.')).toBeDefined();
});

it('shows the server message when the active limit is reached', async () => {
  server.use(http.post('*/v1/alerts', () => HttpResponse.json({ code: 'CONFLICT', message: 'At most 200 active alerts.', requestId: 'r' }, { status: 409 })));
  await show();
  set('Level', '10');
  submit();
  expect(await screen.findByText('At most 200 active alerts.')).toBeDefined();
});
