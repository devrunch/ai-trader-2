import { describe, expect, it, vi } from 'vitest';
import { RequestSubscription } from './request-subscription';

function deferred(): { promise: Promise<void>; resolve: () => void; reject: (error: Error) => void } {
  let resolve!: () => void; let reject!: (error: Error) => void;
  const promise = new Promise<void>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

describe('RequestSubscription leases (FR-LS-4, E24)', () => {
  it('two tabs on one instance acquire once and release once', async () => {
    const leases = { add: vi.fn(), remove: vi.fn(), removeAll: vi.fn() };
    const requests = new RequestSubscription(leases);
    await requests.acquire('NSE:TEST'); await requests.acquire('NSE:TEST');
    await requests.release('NSE:TEST'); await requests.release('NSE:TEST');
    expect(leases.add).toHaveBeenCalledTimes(1); expect(leases.remove).toHaveBeenCalledTimes(1);
  });

  it('releasing at zero does nothing', async () => {
    const leases = { add: vi.fn(), remove: vi.fn(), removeAll: vi.fn() };
    await new RequestSubscription(leases).release('NSE:TEST');
    expect(leases.remove).not.toHaveBeenCalled();
  });
  it('leases seconds demand once per instrument and interval', async () => {
    const seconds = { add: vi.fn(), remove: vi.fn() };
    const requests = new RequestSubscription({ add: vi.fn(), remove: vi.fn(), removeAll: vi.fn() }, seconds);
    await requests.acquireSeconds('NSE:TEST', '5S'); await requests.acquireSeconds('NSE:TEST', '5S'); await requests.acquireSeconds('NSE:TEST', '1S');
    await requests.releaseSeconds('NSE:TEST', '5S');
    expect(seconds.remove).not.toHaveBeenCalled();
    await requests.releaseSeconds('NSE:TEST', '5S');
    expect(seconds.add).toHaveBeenCalledTimes(2); expect(seconds.remove).toHaveBeenCalledExactlyOnceWith('NSE:TEST', '5S');
  });

  it('a caller that joins a pending lease fails when the lease fails', async () => {
    const added = deferred();
    const leases = { add: vi.fn().mockReturnValueOnce(added.promise), remove: vi.fn(), removeAll: vi.fn() };
    const requests = new RequestSubscription(leases);
    const both = Promise.allSettled([requests.acquire('NSE:A'), requests.acquire('NSE:A')]);
    const error = new Error('lease store down');
    added.reject(error);
    expect(await both).toEqual([{ status: 'rejected', reason: error }, { status: 'rejected', reason: error }]);
    await requests.release('NSE:A');
    expect(leases.remove).not.toHaveBeenCalled();
    await requests.acquire('NSE:A');
    expect(leases.add).toHaveBeenCalledTimes(2);
  });

  it('a caller that joins a pending lease waits for it', async () => {
    const added = deferred();
    const leases = { add: vi.fn().mockReturnValue(added.promise), remove: vi.fn(), removeAll: vi.fn() };
    const requests = new RequestSubscription(leases);
    const first = requests.acquire('NSE:A');
    const joined = vi.fn();
    const second = requests.acquire('NSE:A').then(joined);
    await new Promise((resolve) => setImmediate(resolve));
    expect(joined).not.toHaveBeenCalled();
    added.resolve();
    await Promise.all([first, second]);
    expect(joined).toHaveBeenCalledTimes(1); expect(leases.add).toHaveBeenCalledTimes(1);
  });

  it('a caller that joins a pending seconds lease fails when the lease fails', async () => {
    const added = deferred();
    const seconds = { add: vi.fn().mockReturnValueOnce(added.promise), remove: vi.fn() };
    const requests = new RequestSubscription({ add: vi.fn(), remove: vi.fn(), removeAll: vi.fn() }, seconds);
    const both = Promise.allSettled([requests.acquireSeconds('NSE:A', '5S'), requests.acquireSeconds('NSE:A', '5S')]);
    const error = new Error('lease store down');
    added.reject(error);
    expect(await both).toEqual([{ status: 'rejected', reason: error }, { status: 'rejected', reason: error }]);
    await requests.releaseSeconds('NSE:A', '5S');
    expect(seconds.remove).not.toHaveBeenCalled();
    await requests.acquireSeconds('NSE:A', '5S');
    expect(seconds.add).toHaveBeenCalledTimes(2);
  });

  it('a caller that joins a pending seconds lease waits for it', async () => {
    const added = deferred();
    const seconds = { add: vi.fn().mockReturnValue(added.promise), remove: vi.fn() };
    const requests = new RequestSubscription({ add: vi.fn(), remove: vi.fn(), removeAll: vi.fn() }, seconds);
    const first = requests.acquireSeconds('NSE:A', '5S');
    const joined = vi.fn();
    const second = requests.acquireSeconds('NSE:A', '5S').then(joined);
    await new Promise((resolve) => setImmediate(resolve));
    expect(joined).not.toHaveBeenCalled();
    added.resolve();
    await Promise.all([first, second]);
    expect(joined).toHaveBeenCalledTimes(1); expect(seconds.add).toHaveBeenCalledTimes(1);
  });

  it('a lease released while pending does not clear its replacement when it fails', async () => {
    const added = deferred();
    const leases = { add: vi.fn().mockReturnValueOnce(added.promise), remove: vi.fn(), removeAll: vi.fn() };
    const requests = new RequestSubscription(leases);
    const stale = Promise.allSettled([requests.acquire('NSE:A')]);
    await requests.release('NSE:A');
    await requests.acquire('NSE:A');
    added.reject(new Error('lease store down'));
    await stale;
    leases.remove.mockClear();
    await requests.release('NSE:A');
    expect(leases.remove).toHaveBeenCalledExactlyOnceWith('NSE:A');
  });
});
