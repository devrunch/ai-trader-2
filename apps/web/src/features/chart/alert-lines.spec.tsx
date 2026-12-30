import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest';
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
const level = () => screen.getByRole('slider', { name: 'Alert price' }).getAttribute('aria-valuenow');

it('moves a price alert when its line is dropped', async () => {
  show();
  const handle = await screen.findByRole('slider', { name: 'Alert price' });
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
  drag(await screen.findByRole('slider', { name: 'Alert price' }));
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
