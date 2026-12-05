import { describe, expect, it, vi } from 'vitest';
import { PoolWatch, storageFailure } from './storage-failure';

describe('storageFailure', () => {
  it('names why a database call failed: slow query, no free connection, database down', () => {
    expect(storageFailure(new DOMException('slow', 'TimeoutError'))).toBe('query took over 5 s');
    expect(storageFailure(new Error('canceling statement due to statement timeout'))).toBe('query took over 5 s');
    expect(storageFailure(new Error('timeout exceeded when trying to connect'))).toBe('no free database connection within 3 s');
    expect(storageFailure(Object.assign(new Error('connect ECONNREFUSED 10.0.0.2:5432'), { code: 'ECONNREFUSED' }))).toBe('database not reachable');
    expect(storageFailure(new Error('Connection terminated unexpectedly'))).toBe('database not reachable');
    expect(storageFailure(new TypeError('x'))).toBe('TypeError');
  });
});

describe('PoolWatch', () => {
  it('warns when requests queue for a connection, at most once a minute', () => {
    let now = 0;
    const warn = vi.fn();
    const pool = { totalCount: 10, idleCount: 0, waitingCount: 4 };
    const watch = new PoolWatch(pool, 10, warn, () => now);
    watch.check(); now += 30_000; watch.check();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith({ message: 'database connections exhausted', max: 10, total: 10, idle: 0, waiting: 4 });
    now += 31_000; watch.check();
    expect(warn).toHaveBeenCalledTimes(2);
    pool.waitingCount = 0; now += 61_000; watch.check();
    expect(warn).toHaveBeenCalledTimes(2);
  });
});
