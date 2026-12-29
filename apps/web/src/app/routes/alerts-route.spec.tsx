import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { TooltipProvider } from '../../shared/ui/tooltip';
import { Providers } from '../providers';
import { createAppRouter } from '../router';

vi.mock('./terminal-page', () => ({ TerminalPage: () => <p>terminal</p> }));
vi.mock('../../shared/live', async original => ({ ...await original<Record<string, unknown>>(), liveClient: () => ({ onPush: () => () => {}, sessionRestored: () => {} }) }));

const id = '00000000-0000-4000-8000-000000000001';
const server = setupServer(
  http.get('*/v1/auth/me', () => HttpResponse.json({ user: { id, username: 'u', role: 'user' } })),
  http.get('*/v1/indicators', () => HttpResponse.json({ indicators: [] })),
  http.get('*/v1/alerts', () => HttpResponse.json({ items: [{ id, title: 'INFY above', condition: { kind: 'price-cross', symbol: 'NSE:INFY', direction: 'up', level: 1500 },
    frequency: 'once', expiry: '30d', note: null, channels: { sound: true, email: false }, state: 'active', path: 'tick', waiting: false, lastError: null, fireCount: 0,
    lastFiredAt: null, expiresAt: '2027-01-30T00:00:00.000Z', createdAt: '2026-12-30T00:00:00.000Z', overCap: false }],
  counts: { active: 1, paused: 0, fired: 0, expired: 0 }, evaluatorStale: false, tickSymbolsPerUser: 10 })),
  http.get('*/v1/alerts/fires', () => HttpResponse.json({ items: [], unseen: 0 })),
  http.all('*', () => new HttpResponse(null, { status: 404 })),
);
beforeAll(() => { server.listen(); });
afterEach(() => { cleanup(); });
afterAll(() => { server.close(); });

it('opens an alert\'s chart in the terminal at 5 minutes when it names no interval', async () => {
  const router = createAppRouter(createMemoryHistory({ initialEntries: ['/alerts'] }));
  render(<Providers><TooltipProvider><RouterProvider router={router} /></TooltipProvider></Providers>);
  fireEvent.click(await screen.findByRole('button', { name: 'open' }, { timeout: 5000 }));
  await waitFor(() => { expect(router.state.location.pathname).toBe('/terminal'); });
  expect(router.state.location.search).toMatchObject({ symbol: 'NSE:INFY', interval: '5' });
});
