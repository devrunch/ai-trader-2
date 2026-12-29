import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { Providers } from '../../app/providers';
import { TaskList } from './task-list';

const task = (patch: Record<string, unknown>) => ({ id: '00000000-0000-4000-8000-000000000001', threadId: '00000000-0000-4000-8000-0000000000b1', mode: 'agent', title: 'Watch INFY',
  instruction: '', trigger: { kind: 'price', symbol: 'NSE:INFY', op: 'above', value: 1500 }, state: 'active', runs: 0, maxRuns: 1, lastRunAt: null,
  nextRunAt: null, lastError: null, lastOutcome: null, autoTrade: null, desk: null, runState: 'idle', expiresAt: '2027-01-11T00:00:00.000Z', createdAt: '2026-12-11T00:00:00.000Z', ...patch });
let tasks: Array<ReturnType<typeof task>> = [];
const verbs: string[] = [];
const server = setupServer(
  http.get('/api/v1/agent/tasks', () => HttpResponse.json(tasks)),
  http.post('/api/v1/agent/tasks/:id/:verb', ({ params }) => { verbs.push(String(params.verb)); return HttpResponse.json(task({ state: 'cancelled' })); }),
);
beforeAll(() => { server.listen(); });
beforeEach(() => { verbs.length = 0; });
afterEach(() => { cleanup(); server.resetHandlers(); });
afterAll(() => { server.close(); });

it('lists only the assistant\'s tasks, opens a task\'s symbol, and deletes one', async () => {
  tasks = [task({}), task({ id: '00000000-0000-4000-8000-000000000002', mode: 'notify', threadId: null, title: 'Old alert' })];
  const open = vi.fn();
  render(<Providers><TaskList onOpenSymbol={open} /></Providers>);
  fireEvent.click(await screen.findByRole('button', { name: 'Watch INFY' }));
  expect(open).toHaveBeenCalledWith('NSE:INFY');
  expect(screen.queryByText('Old alert')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Delete task Watch INFY' }));
  await waitFor(() => { expect(verbs).toEqual(['cancel']); });
});

it('opens no symbol for a news task and says how its last run went', async () => {
  tasks = [task({ title: 'India headlines', trigger: { kind: 'news', markets: ['india'], symbols: [], keywords: [], minImpact: 'medium' }, lastOutcome: 'silent' })];
  const open = vi.fn();
  render(<Providers><TaskList onOpenSymbol={open} /></Providers>);
  fireEvent.click(await screen.findByRole('button', { name: 'India headlines' }));
  expect(open).not.toHaveBeenCalled();
  expect(screen.getByText(/checked, nothing worth telling/)).toBeDefined();
});
