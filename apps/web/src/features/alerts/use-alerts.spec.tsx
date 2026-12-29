import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import type { ReactNode } from 'react';
import { Providers } from '../../app/providers';
import { useAlertAction, useAlertFires, useAlerts, useCreateAlert, useMarkFiresSeen, useUnseenFires, useUpdateAlert } from './use-alerts';

const ID = '00000000-0000-4000-8000-000000000001';
const alert = { id: ID, title: 'NSE:INFY above 1,500', condition: { kind: 'price-cross', symbol: 'NSE:INFY', direction: 'up', level: 1500 }, frequency: 'once', expiry: '30d',
  note: null, channels: { sound: true, email: false }, state: 'active', path: 'tick', waiting: false, lastError: null, fireCount: 0, lastFiredAt: null,
  expiresAt: '2027-01-29T00:00:00.000Z', createdAt: '2026-12-30T00:00:00.000Z', overCap: false };
const draft = { condition: { kind: 'price-cross' as const, symbol: 'NSE:INFY', direction: 'up' as const, level: 1500 }, frequency: 'once' as const,
  expiry: '30d' as const, channels: { sound: true, email: false } };

const calls: string[] = [];
const record = (request: Request) => { calls.push(`${request.method} ${new URL(request.url).pathname}${new URL(request.url).search} ${request.headers.get('X-Requested-With') ?? ''}`); };
const server = setupServer(
  http.get('/api/v1/alerts', () => HttpResponse.json({ items: [alert], counts: { active: 1, paused: 0, fired: 0, expired: 0 }, evaluatorStale: false, tickSymbolsPerUser: 10 })),
  http.get('/api/v1/alerts/fires', ({ request }) => { record(request); return HttpResponse.json({ items: [], unseen: 3 }); }),
  http.post('/api/v1/alerts/fires/seen', ({ request }) => { record(request); return new HttpResponse(null, { status: 204 }); }),
  http.post('/api/v1/alerts/bulk', ({ request }) => { record(request); return new HttpResponse(null, { status: 204 }); }),
  http.post('/api/v1/alerts', ({ request }) => { record(request); return HttpResponse.json(alert, { status: 201 }); }),
  http.put('/api/v1/alerts/:id', ({ request }) => { record(request); return HttpResponse.json(alert); }),
  http.post('/api/v1/alerts/:id/:verb', ({ request }) => { record(request); return HttpResponse.json(alert); }),
  http.delete('/api/v1/alerts/:id', ({ request }) => { record(request); return new HttpResponse(null, { status: 204 }); }),
);
beforeAll(() => { server.listen(); });
afterEach(() => { cleanup(); calls.length = 0; });
afterAll(() => { server.close(); });

const wrapper = ({ children }: { children: ReactNode }) => <Providers>{children}</Providers>;

it('reads the list, the fires and the unseen count', async () => {
  const { result } = renderHook(() => ({ list: useAlerts(), fires: useAlertFires(ID), unseen: useUnseenFires() }), { wrapper });
  await waitFor(() => { expect(result.current.unseen).toBe(3); expect(result.current.list.data?.items).toHaveLength(1); });
  expect(calls).toContain(`GET /api/v1/alerts/fires?alertId=${ID} aitrader`);
});

it('sends each change to its route with the CSRF header', async () => {
  const { result } = renderHook(() => ({ create: useCreateAlert(), update: useUpdateAlert(), action: useAlertAction(), seen: useMarkFiresSeen() }), { wrapper });
  await result.current.create.mutateAsync(draft);
  await result.current.update.mutateAsync({ id: ID, body: draft });
  for (const verb of ['pause', 'resume', 'copy', 'delete'] as const) await result.current.action.mutateAsync({ verb, id: ID });
  await result.current.action.mutateAsync({ verb: 'bulk', body: { ids: [ID], action: 'pause' } });
  await result.current.seen.mutateAsync();
  expect(calls).toEqual([
    'POST /api/v1/alerts aitrader', `PUT /api/v1/alerts/${ID} aitrader`, `POST /api/v1/alerts/${ID}/pause aitrader`, `POST /api/v1/alerts/${ID}/resume aitrader`,
    `POST /api/v1/alerts/${ID}/copy aitrader`, `DELETE /api/v1/alerts/${ID} aitrader`, 'POST /api/v1/alerts/bulk aitrader', 'POST /api/v1/alerts/fires/seen aitrader',
  ]);
});
