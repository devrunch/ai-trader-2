import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } from '@tanstack/react-router';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { AppShell } from '../../app/layout/app-shell';
import { Providers } from '../../app/providers';
import { TooltipProvider } from '../../shared/ui/tooltip';
import { AlertsPage } from './index';

vi.mock('../../shared/live', async original => ({ ...await original<Record<string, unknown>>(), liveClient: () => ({ onPush: () => () => {}, sessionRestored: () => {} }) }));

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const alert = (n: number, title: string, state: string) => ({ id: id(n), title, condition: { kind: 'price-cross', symbol: 'NSE:INFY', direction: 'up', level: 1500 },
  frequency: 'once', expiry: '30d', note: null, channels: { sound: true, email: false }, state, path: 'tick', waiting: false, lastError: null,
  fireCount: 0, lastFiredAt: null, expiresAt: '2027-01-30T00:00:00.000Z', createdAt: '2026-12-29T00:00:00.000Z', overCap: false });
const fire = { id: id(90), alertId: id(1), firedAt: '2026-12-29T06:15:00.000Z', title: 'NSE:RELIANCE 15m MACD bullish divergence', body: null,
  symbol: 'NSE:RELIANCE', interval: '15', barTime: null, value: -2.1, caughtUp: true };

let posted: { path: string; body: unknown }[] = [];
let unseen = 0;
const record = async (request: Request) => { posted.push({ path: new URL(request.url).pathname, body: await request.json().catch(() => null) }); };
const server = setupServer(
  http.get('*/v1/indicators', () => HttpResponse.json({ indicators: [] })),
  http.get('*/v1/auth/me', () => HttpResponse.json({ user: { id: id(1), username: 'u', role: 'user' } })),
  http.get('*/v1/alerts', () => HttpResponse.json({ items: [alert(1, 'first active', 'active'), alert(2, 'second active', 'active'), alert(3, 'a paused one', 'paused')],
    counts: { active: 2, paused: 1, fired: 0, expired: 0 }, evaluatorStale: false, tickSymbolsPerUser: 10 })),
  http.get('*/v1/alerts/fires', () => HttpResponse.json({ items: [fire], unseen })),
  http.post('*/v1/alerts', async ({ request }) => { await record(request); return HttpResponse.json(alert(9, 'created', 'active')); }),
  http.post('*/v1/alerts/fires/seen', async ({ request }) => { await record(request); unseen = 0; return new HttpResponse(null, { status: 204 }); }),
  http.post('*/v1/alerts/bulk', async ({ request }) => { await record(request); return new HttpResponse(null, { status: 204 }); }),
);
beforeAll(() => { server.listen(); });
beforeEach(() => { posted = []; unseen = 0; });
afterEach(() => { cleanup(); server.resetHandlers(); });
afterAll(() => { server.close(); });

const show = () => { render(<Providers><AlertsPage onOpen={vi.fn()} /></Providers>); };

it('creates a MACD divergence alert from the form', async () => {
  show();
  const form = within(await screen.findByRole('form', { name: 'New alert' }));
  fireEvent.change(form.getByLabelText('Condition'), { target: { value: 'macd-divergence' } });
  fireEvent.click(form.getByRole('button', { name: 'Create' }));
  await waitFor(() => { expect(posted.filter(p => p.path.endsWith('/v1/alerts'))).toHaveLength(1); });
  expect(posted.find(p => p.path.endsWith('/v1/alerts'))?.body).toEqual({
    condition: { kind: 'macd-divergence', symbol: 'NSE:NIFTY', interval: '15', kinds: ['regular-bullish'],
      macd: { fastLength: 12, slowLength: 26, signalLength: 9, oscillatorMaType: 'EMA', signalMaType: 'EMA', source: 'close' },
      oscillator: 'macd', pivotLeft: 5, pivotRight: 5, minBars: 5, maxBars: 60 },
    frequency: 'once', expiry: '30d', channels: { sound: true, email: false },
  });
});

it('filters the list by status tab', async () => {
  show();
  expect(await screen.findByText('first active')).toBeDefined();
  expect(screen.queryByText('a paused one')).toBeNull();
  fireEvent.click(screen.getByRole('tab', { name: 'Paused 1' }));
  expect(screen.getByText('a paused one')).toBeDefined();
  expect(screen.queryByText('first active')).toBeNull();
});

it('pauses selected alerts in bulk', async () => {
  show();
  fireEvent.click(await screen.findByRole('checkbox', { name: 'select first active' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'select second active' }));
  fireEvent.click(screen.getByRole('button', { name: 'Pause selected' }));
  await waitFor(() => { expect(posted).toEqual([{ path: '/api/v1/alerts/bulk', body: { ids: [id(1), id(2)], action: 'pause' } }]); });
});

it('asks before deleting selected alerts', async () => {
  show();
  fireEvent.click(await screen.findByRole('checkbox', { name: 'select first active' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'select second active' }));
  fireEvent.click(screen.getByRole('button', { name: 'Delete selected' }));
  const ask = within(screen.getByRole('alertdialog', { name: 'Delete 2 alerts?' }));
  expect(ask.getByText('Delete 2 alerts?')).toBeDefined();
  fireEvent.click(ask.getByRole('button', { name: 'Cancel' }));
  expect(screen.queryByRole('alertdialog')).toBeNull();
  expect(posted).toEqual([]);
  fireEvent.click(screen.getByRole('button', { name: 'Delete selected' }));
  fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete' }));
  await waitFor(() => { expect(posted).toEqual([{ path: '/api/v1/alerts/bulk', body: { ids: [id(1), id(2)], action: 'delete' } }]); });
});

it('shows the log with IST times', async () => {
  show();
  const log = within(await screen.findByRole('region', { name: 'Log' }));
  expect(await log.findByText('29 Dec, 11:45')).toBeDefined();
  expect(log.getByText('Caught up late')).toBeDefined();
  expect(log.getByRole('button', { name: 'open chart' })).toBeDefined();
});

it('shows the nav badge with the unseen count', async () => {
  unseen = 3;
  const root = createRootRoute({ component: AppShell });
  const page = createRoute({ getParentRoute: () => root, path: '/settings', component: () => null });
  const router = createRouter({ routeTree: root.addChildren([page]), history: createMemoryHistory({ initialEntries: ['/settings'] }) });
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><TooltipProvider><RouterProvider router={router} /></TooltipProvider></QueryClientProvider>);
  expect(await screen.findByRole('link', { name: 'Alerts 3' })).toBeDefined();
});
