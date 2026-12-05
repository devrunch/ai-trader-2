import { describe, expect, it } from 'vitest';
import { FillHistory } from './fill-history';
import { historyBar, historyFixture, historySignal } from './history.spec-helper';

describe('FR-MD-1 FR-MD-2 fill history', () => {
  it.each([{ id: 'OANDA:EURUSD', provider: 'deriv' }, { id: 'NASDAQ:AAPL', provider: 'us-delayed' }] as const)('routes $id to $provider and preserves provenance', async ({ id, provider }) => {
    const f = historyFixture(); const signal = historySignal();
    f.providers.set(provider, { name: provider, history: f.history });
    expect(await new FillHistory(f.store, f.instruments, f.providers).execute(id, '1m', 0, 100, signal)).toEqual({ ok: true, data: { written: 1, repaired: 0 } });
    expect(f.instruments.getMapping).toHaveBeenCalledWith(id, provider, signal);
    expect(f.store.upsert1m).toHaveBeenCalledWith(id, [historyBar], provider, signal);
  });
  it('stores fetched bars and reports written', async () => {
    const f = historyFixture(); const fill = new FillHistory(f.store, f.instruments, f.providers);
    const signal = historySignal();
    expect(await fill.execute('NSE:TEST', '1m', 0, 100, signal)).toEqual({ ok: true, data: { written: 1, repaired: 0 } });
    expect(f.store.upsert1m).toHaveBeenCalledExactlyOnceWith('NSE:TEST', [historyBar], 'kite', signal);
    await fill.execute('NSE:TEST', '1d', 0, 100, signal);
    expect(f.store.upsert1d).toHaveBeenCalledOnce();
  });
  it('single-flights concurrent fills', async () => {
    const f = historyFixture(); const fill = new FillHistory(f.store, f.instruments, f.providers);
    const results = await Promise.all(Array.from({ length: 5 }, () => fill.execute('NSE:TEST', '1m', 0, 100, historySignal())));
    expect(f.history).toHaveBeenCalledOnce(); expect(f.store.upsert1m).toHaveBeenCalledOnce();
    expect(results.every(r => r.ok)).toBe(true);
    await fill.execute('NSE:TEST', '1m', 0, 100, historySignal()); expect(f.history).toHaveBeenCalledTimes(2);
  });
  it('no mapping gives UNSUPPORTED', async () => {
    const f = historyFixture(); f.instruments.getMapping.mockResolvedValue(undefined);
    expect(await new FillHistory(f.store, f.instruments, f.providers).execute('NSE:TEST', '1m', 0, 100, historySignal()))
      .toEqual({ ok: false, reason: 'UNSUPPORTED' }); expect(f.history).not.toHaveBeenCalled();
  });
  it('fills a continuous future from the contract that was front month in each stretch, stored under the continuous id', async () => {
    const f = historyFixture(); const signal = historySignal();
    f.instruments.continuousChain.mockResolvedValue([{ id: 'NSE:NIFTYX2026', expiry: '2026-11-24' }, { id: 'NSE:NIFTYZ2026', expiry: '2026-12-29' }]);
    f.instruments.getMapping.mockImplementation(id => Promise.resolve({ providerSymbol: id, providerToken: id === 'NSE:NIFTYX2026' ? '1' : '2', volumeType: 'real' as const }));
    const late = { ...historyBar, time: Date.parse('2026-11-26T03:45:00Z') };
    f.history.mockImplementation(m => Promise.resolve({ ok: true as const, data: [m.providerToken === '1' ? historyBar : late] }));
    const result = await new FillHistory(f.store, f.instruments, f.providers).execute('NSE:NIFTY1!', '1m', Date.parse('2026-11-01T00:00:00Z'), Date.parse('2026-11-28T00:00:00Z'), signal);
    expect(result).toEqual({ ok: true, data: { written: 1, repaired: 0 } });
    expect(f.instruments.continuousChain).toHaveBeenCalledWith('NSE:NIFTY1!', signal);
    expect(f.history.mock.calls.map(c => c[0].providerToken)).toEqual(['1', '2']);
    expect(f.store.upsert1m).toHaveBeenCalledWith('NSE:NIFTY1!', [historyBar, late], 'kite', signal);
  });

  it('uses the next contract for a stretch whose own contract the broker no longer serves', async () => {
    const f = historyFixture(); const signal = historySignal();
    f.instruments.continuousChain.mockResolvedValue([{ id: 'NSE:NIFTYX2026', expiry: '2026-11-24' }, { id: 'NSE:NIFTYZ2026', expiry: '2026-12-29' }]);
    f.instruments.getMapping.mockImplementation(id => Promise.resolve({ providerSymbol: id, providerToken: id === 'NSE:NIFTYX2026' ? '1' : '2', volumeType: 'real' as const }));
    f.history.mockImplementation(m => Promise.resolve(m.providerToken === '1' ? { ok: false as const, reason: 'NO_DATA' as const } : { ok: true as const, data: [historyBar] }));
    await new FillHistory(f.store, f.instruments, f.providers).execute('NSE:NIFTY1!', '1m', Date.parse('2026-11-01T00:00:00Z'), Date.parse('2026-11-20T00:00:00Z'), signal);
    expect(f.history.mock.calls.map(c => c[0].providerToken)).toEqual(['1', '2']);
    expect(f.store.upsert1m).toHaveBeenCalledWith('NSE:NIFTY1!', [historyBar], 'kite', signal);
  });

  it('a continuous id with no contracts on record is unsupported', async () => {
    const f = historyFixture();
    expect(await new FillHistory(f.store, f.instruments, f.providers).execute('NSE:NIFTY1!', '1m', 0, 100, historySignal())).toEqual({ ok: false, reason: 'UNSUPPORTED' });
  });
  it('returns provider failures without storing or substituting vendors (E3 E4 E6)', async () => {
    const f = historyFixture(); f.history.mockResolvedValue({ ok: false, reason: 'AUTH_EXPIRED' });
    const fill = new FillHistory(f.store, f.instruments, f.providers);
    expect(await fill.execute('NSE:TEST', '1m', 0, 100, historySignal())).toEqual({ ok: false, reason: 'AUTH_EXPIRED' });
    expect(f.store.upsert1m).not.toHaveBeenCalled();
    expect(await fill.execute('NYSE:TEST', '1m', 0, 100, historySignal())).toEqual({ ok: false, reason: 'UNSUPPORTED' });
  });
});
