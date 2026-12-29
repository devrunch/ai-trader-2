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
