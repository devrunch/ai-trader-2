import { cleanup, render, screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { Providers } from '../../app/providers';
import { FocusPanel } from './focus-panel';

const alert = (n: number, title: string, symbol: string, state: string) => ({ id: `00000000-0000-4000-8000-00000000000${String(n)}`, title,
  condition: { kind: 'price-cross', symbol, direction: 'up', level: 1500 }, frequency: 'once', expiry: '30d', note: null, channels: { sound: true, email: false },
  state, path: 'tick', waiting: false, lastError: null, fireCount: 0, lastFiredAt: null, expiresAt: '2027-01-30T00:00:00.000Z', createdAt: '2026-12-30T00:00:00.000Z', overCap: false });
const server = setupServer(
  http.get('*/v1/alerts', () => HttpResponse.json({ items: [alert(1, 'INFY above', 'NSE:INFY', 'active'), alert(2, 'INFY held', 'NSE:INFY', 'paused'),
    alert(3, 'INFY done', 'NSE:INFY', 'fired'), alert(4, 'TCS above', 'NSE:TCS', 'active')], counts: { active: 2, paused: 1, fired: 1, expired: 0 },
  evaluatorStale: false, tickSymbolsPerUser: 10 })),
  http.get('*/v1/agent/tasks', () => HttpResponse.json([])),
  http.get('*/v1/quotes', () => HttpResponse.json({ quotes: [] })),
  http.all('*', () => new HttpResponse(null, { status: 404 })),
);
beforeAll(() => { server.listen(); });
afterEach(() => { cleanup(); });
afterAll(() => { server.close(); });

it('shows the user\'s live alerts on the stock in focus', async () => {
  render(<Providers><FocusPanel symbols={['NSE:INFY']} views={new Map()} /></Providers>);
  expect(await screen.findByText('INFY above')).toBeDefined();
  expect(screen.getByText('INFY held')).toBeDefined();
  expect(screen.getByText('Alerts')).toBeDefined();
  expect(screen.queryByText('INFY done')).toBeNull();
  expect(screen.queryByText('TCS above')).toBeNull();
});
