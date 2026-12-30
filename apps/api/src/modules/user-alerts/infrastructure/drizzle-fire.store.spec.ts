import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as schema from '../../../shared/database/schema';
import { DrizzleFireStore } from './drizzle-fire.store';

const fire = {
  id: '00000000-0000-4000-8000-000000000001', userId: '00000000-0000-4000-8000-000000000002', alertId: '00000000-0000-4000-8000-000000000003',
  fireKey: 'bar:1', firedAt: 0, title: 'Crossed', body: null, symbol: null, interval: null, barTime: null, value: null, caughtUp: false,
};

describe('DrizzleFireStore', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('lists one symbol\'s fires when asked', async () => {
    const query = vi.fn<(config: unknown, values: unknown[]) => Promise<{ rows: unknown[] }>>(() => Promise.resolve({ rows: [] }));
    const store = new DrizzleFireStore(drizzle(Object.assign(new Pool(), { query }), { schema }));
    await store.list(fire.userId, { symbol: 'NSE:A', limit: 200 });
    expect(query.mock.calls[0]?.[1]).toEqual([fire.userId, 'NSE:A', 200]);
  });

  it('waits for the fire insert to settle past the statement timeout', async () => {
    vi.useFakeTimers();
    // The longest a live query can take: the whole pool wait, then the whole statement timeout.
    const query = () => new Promise(resolve => { setTimeout(() => { resolve({ rows: [[fire.id]] }); }, 3000 + 5000); });
    const store = new DrizzleFireStore(drizzle(Object.assign(new Pool(), { query }), { schema }));
    const inserted = expect(store.insert(fire)).resolves.toBe(true);
    await vi.advanceTimersByTimeAsync(8000);
    await inserted;
  });
});
