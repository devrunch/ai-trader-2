import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { Providers } from '../../app/providers';
import { fakeSurface, priceAlert } from './alert-test-kit';
import { ChartAlerts } from './chart-alerts';

let alerts = [priceAlert(1)];
const sent: unknown[] = [];
let failure = false;
let release: () => void = () => undefined;
const server = setupServer(
  http.get('*/v1/instruments/:symbol', () => new HttpResponse(null, { status: 404 })),
  http.get('*/v1/alerts', () => HttpResponse.json({ items: alerts, evaluatorStale: false, tickSymbolsPerUser: 4, counts: { active: 1, paused: 0, fired: 0, expired: 0 } })),
  http.get('*/v1/alerts/fires', () => HttpResponse.json({ items: [], unseen: 0 })),
  http.put('*/v1/alerts/:id', async ({ request }) => {
    const body = await request.json() as { condition: { level: number } };
    sent.push(body);
    await new Promise<void>(resolve => { release = resolve; });
    if (failure) return HttpResponse.json({ code: 'CONFLICT', message: 'Alert changed elsewhere', requestId: 'r' }, { status: 409 });
    alerts = [priceAlert(1, { condition: body.condition })];
    return HttpResponse.json(alerts[0]);
  }),
);
beforeAll(() => { server.listen(); });
beforeEach(() => { alerts = [priceAlert(1), priceAlert(2, { state: 'paused' }), priceAlert(3, { condition: { kind: 'price-cross', symbol: 'NSE:B', direction: 'up', level: 50 } })]; sent.length = 0; failure = false; });
afterEach(() => { cleanup(); server.resetHandlers(); });
afterAll(() => { server.close(); });

const show = () => render(<Providers><ChartAlerts surface={fakeSurface()} symbol="NSE:A" hoveredTime={undefined} host={{ current: null }} adding={null} onAdd={() => undefined} interval="1" /></Providers>);
/** Drags the only handle from price 100 (y 100) to price 130. */
const drag = (handle: HTMLElement) => {
  fireEvent.pointerDown(handle, { clientY: 100 });
  fireEvent.pointerMove(window, { clientY: 70 });
  fireEvent.pointerUp(window, { clientY: 70 });
};
const level = () => screen.getByRole('slider', { name: 'alert 1' }).getAttribute('aria-valuenow');

it('moves a price alert when its line is dropped', async () => {
  show();
  const handle = await screen.findByRole('slider', { name: 'alert 1' });
  expect(screen.getAllByRole('slider')).toHaveLength(1);
  drag(handle);
  await waitFor(() => { expect(sent).toHaveLength(1); });
  expect(sent[0]).toEqual({ condition: { kind: 'price-cross', symbol: 'NSE:A', direction: 'up', level: 130 }, frequency: 'once', expiry: '30d', note: 'support', channels: { sound: true, email: false } });
  expect(level()).toBe('130');
  release();
  await new Promise(resolve => setTimeout(resolve, 50));
  expect(level()).toBe('130');
});

it('restores a dragged line when the save fails', async () => {
  failure = true;
  show();
  drag(await screen.findByRole('slider', { name: 'alert 1' }));
  await waitFor(() => { expect(sent).toHaveLength(1); });
  expect(level()).toBe('130');
  release();
  expect(await screen.findByText('Alert changed elsewhere')).toBeDefined();
  await waitFor(() => { expect(level()).toBe('100'); });
});

it('says when alerts cannot be loaded', async () => {
  server.use(http.get('*/v1/alerts', () => HttpResponse.json({ code: 'INTERNAL', message: 'no', requestId: 'r' }, { status: 500 })));
  show();
  expect(await screen.findByText('Could not load alerts.', {}, { timeout: 5000 })).toBeDefined();
});

const handleAt = () => screen.findByRole('slider', { name: 'alert 1' });
const settle = () => new Promise(resolve => setTimeout(resolve, 50));

it('saves nothing for a press that only jitters', async () => {
  show();
  const handle = await handleAt();
  fireEvent.pointerDown(handle, { clientY: 100 });
  fireEvent.pointerMove(window, { clientY: 98 });
  fireEvent.pointerUp(window, { clientY: 98 });
  await settle();
  expect(sent).toHaveLength(0);
  expect(level()).toBe('100');
});

it('sends a second drop only after the first is saved, so the last one wins', async () => {
  show();
  drag(await handleAt());
  await waitFor(() => { expect(sent).toHaveLength(1); });
  const handle = await handleAt();
  fireEvent.pointerDown(handle, { clientY: 70 });
  fireEvent.pointerMove(window, { clientY: 50 });
  fireEvent.pointerUp(window, { clientY: 50 });
  await settle();
  expect(sent).toHaveLength(1);
  release();
  await waitFor(() => { expect(sent).toHaveLength(2); });
  expect(level()).toBe('150');
  release();
  await settle();
  expect(level()).toBe('150');
});

it('does not re-arm an alert that fired before its queued second save', async () => {
  server.use(http.put('*/v1/alerts/:id', async ({ request }) => {
    sent.push(await request.json());
    await new Promise<void>(resolve => { release = resolve; });
    alerts = [priceAlert(1, { state: 'fired' })];
    return HttpResponse.json(alerts[0]);
  }));
  show();
  drag(await handleAt());
  await waitFor(() => { expect(sent).toHaveLength(1); });
  const handle = await handleAt();
  fireEvent.pointerDown(handle, { clientY: 70 });
  fireEvent.pointerMove(window, { clientY: 50 });
  fireEvent.pointerUp(window, { clientY: 50 });
  release();
  await waitFor(() => { expect(screen.queryByRole('slider')).toBeNull(); });
  await settle();
  expect(sent).toHaveLength(1);
});

it('does not re-arm an alert that fired while it was being dragged', async () => {
  const client = new QueryClient();
  render(<QueryClientProvider client={client}><ChartAlerts surface={fakeSurface()} symbol="NSE:A" hoveredTime={undefined} host={{ current: null }} adding={null} onAdd={() => undefined} interval="1" /></QueryClientProvider>);
  const handle = await handleAt();
  fireEvent.pointerDown(handle, { clientY: 100 });
  fireEvent.pointerMove(window, { clientY: 70 });
  alerts = [priceAlert(1, { state: 'fired' })];
  await act(() => client.invalidateQueries());
  fireEvent.pointerUp(window, { clientY: 70 });
  await settle();
  expect(sent).toHaveLength(0);
});

it('offers the price the + button shows, even if the scale moved since', () => {
  const surface = fakeSurface();
  const onAdd = vi.fn();
  const host = document.createElement('div');
  const canvas = document.body.appendChild(host).appendChild(document.createElement('div'));
  render(<Providers><ChartAlerts surface={surface} symbol="NSE:A" interval="1" hoveredTime={undefined} host={{ current: canvas }} adding={null} onAdd={onAdd} /></Providers>);
  fireEvent.pointerMove(canvas, { clientY: 80 });
  const plus = screen.getByRole('button', { name: 'Add alert at 120.00' });
  surface.chart.yToPrice = () => 999;
  fireEvent.click(plus);
  expect(onAdd).toHaveBeenCalledWith({ kind: 'price-cross', direction: 'either', level: '120.00' });
  host.remove();
});

/** The + button beside a chart that also holds another control. */
function besideControl() {
  const host = document.body.appendChild(document.createElement('div'));
  const canvas = host.appendChild(document.createElement('div'));
  const control = host.appendChild(document.createElement('button'));
  render(<Providers><ChartAlerts surface={fakeSurface()} symbol="NSE:A" interval="1" hoveredTime={undefined} host={{ current: canvas }} adding={null} onAdd={() => undefined} /></Providers>);
  const plus = () => host.ownerDocument.querySelector<HTMLButtonElement>('[aria-label^="Add alert at"]');
  return { host, canvas, control, plus };
}

it('keeps the + inside the price scale and under the other chart controls', () => {
  const { host, canvas, plus } = besideControl();
  fireEvent.pointerMove(canvas, { clientY: 80 });
  // The fake scale is 60 wide and the + 20.
  expect(plus()?.style.right).toBe('40px');
  expect(plus()?.className).toContain('z-[3]');
  host.remove();
});

it('hides the + while the pointer is on another control', () => {
  const { host, canvas, control } = besideControl();
  fireEvent.pointerMove(canvas, { clientY: 80 });
  const button = screen.getByRole('button', { name: 'Add alert at 120.00' });
  fireEvent.pointerMove(control, { clientY: 80 });
  expect(button.hidden).toBe(true);
  host.remove();
});

it('hides the + where it would cover another control', () => {
  const { host, canvas, control } = besideControl();
  const box = (top: number) => () => new DOMRect(0, top, 20, 20);
  fireEvent.pointerMove(canvas, { clientY: 80 });
  const button = screen.getByRole('button', { name: 'Add alert at 120.00' });
  button.getBoundingClientRect = box(70);
  control.getBoundingClientRect = box(85);
  fireEvent.pointerMove(canvas, { clientY: 80 });
  expect(button.hidden).toBe(true);
  control.getBoundingClientRect = box(90);
  fireEvent.pointerMove(canvas, { clientY: 80 });
  expect(button.hidden).toBe(false);
  host.remove();
});
