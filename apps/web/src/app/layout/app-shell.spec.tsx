import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } from '@tanstack/react-router';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { LiveClient, type SocketLike } from '../../shared/live/live-client';
import { TooltipProvider } from '../../shared/ui/tooltip';
import { AppShell } from './app-shell';

const live = vi.hoisted((): { client: unknown } => ({ client: undefined }));
vi.mock('../../shared/live', async original => ({ ...await original<Record<string, unknown>>(), liveClient: () => live.client }));

const ID = '00000000-0000-4000-8000-000000000001';
const push = { notificationId: null, alertId: ID, fireId: ID, title: 'Alert hit', body: null, symbol: null, interval: null, sound: false };

let me: 'ok' | 'signed-out' | 'blip' = 'ok';
const server = setupServer(http.get('*/v1/alerts/fires', () => HttpResponse.json({ items: [], unseen: 0 })), http.get('/api/v1/auth/me', () => me === 'ok' ? HttpResponse.json({ user: { id: ID, username: 'u', role: 'user' } })
  : me === 'blip' ? HttpResponse.error() : HttpResponse.json({ code: 'UNAUTHORIZED', message: 'Sign in', requestId: 'r' }, { status: 401 })));

let handlers: Map<string, (payload?: unknown) => void>;
let connect: ReturnType<typeof vi.fn<() => void>>;
let client: LiveClient;
let queries: QueryClient;

beforeAll(() => { server.listen(); });
beforeEach(() => {
  me = 'ok';
  handlers = new Map();
  connect = vi.fn<() => void>();
  const socket: SocketLike = { connected: false, on: (event, fn) => { handlers.set(event, fn); }, emit: vi.fn(), connect, disconnect: vi.fn() };
  client = new LiveClient({ socket, store: { set: vi.fn() } });
  client.start();
  live.client = client;
  queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});
afterEach(() => { cleanup(); client.stop(); queries.clear(); });
afterAll(() => { server.close(); });

function show(): void {
  const root = createRootRoute({ component: AppShell });
  const page = createRoute({ getParentRoute: () => root, path: '/settings', component: () => null });
  const router = createRouter({ routeTree: root.addChildren([page]), history: createMemoryHistory({ initialEntries: ['/settings'] }) });
  render(<QueryClientProvider client={queries}><TooltipProvider><RouterProvider router={router} /></TooltipProvider></QueryClientProvider>);
}
const session = () => queries.getQueryState(['auth', 'session']);
const refetchSession = () => act(() => queries.refetchQueries({ queryKey: ['auth', 'session'] }));
const receive = (patch: Partial<typeof push> = {}) => { act(() => { handlers.get('alert')?.({ ...push, ...patch }); }); };

it('starts alert push only when signed in', async () => {
  me = 'signed-out';
  show();
  await waitFor(() => { expect(session()?.status).toBe('error'); });
  receive();
  expect(screen.queryByText('Alert hit')).toBeNull();
  me = 'ok';
  await refetchSession();
  receive();
  expect(await screen.findByText('Alert hit')).toBeDefined();
});

it('stops alert push on sign-out', async () => {
  show();
  await waitFor(() => { expect(session()?.status).toBe('success'); });
  receive();
  expect(await screen.findByText('Alert hit')).toBeDefined();
  me = 'signed-out';
  await refetchSession();
  await waitFor(() => { expect(screen.queryByText('Alert hit')).toBeNull(); });
  receive();
  expect(screen.queryByText('Alert hit')).toBeNull();
});

it('keeps alert push running through a failed session refetch', async () => {
  show();
  await waitFor(() => { expect(session()?.status).toBe('success'); });
  receive();
  me = 'blip';
  await refetchSession();
  expect(session()?.status).toBe('error');
  expect(screen.getByText('Alert hit')).toBeDefined();
  receive({ fireId: '00000000-0000-4000-8000-000000000002', title: 'Second hit' });
  expect(await screen.findByText('Second hit')).toBeDefined();
});

it('reconnects the live socket after signing in again', async () => {
  show();
  await waitFor(() => { expect(session()?.status).toBe('success'); });
  act(() => { handlers.get('session_expired')?.(); handlers.get('disconnect')?.(); });
  me = 'signed-out';
  await refetchSession();
  expect(connect).toHaveBeenCalledTimes(1);
  me = 'ok';
  await refetchSession();
  await waitFor(() => { expect(connect).toHaveBeenCalledTimes(2); });
});
