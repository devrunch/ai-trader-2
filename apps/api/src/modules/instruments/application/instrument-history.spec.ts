import { describe, expect, it } from 'vitest';
import { InstrumentHistory } from './instrument-history';
import { instrument, repository } from './instruments.spec-helper';

describe('FR-MD-1 FR-MD-2 instrument history routing', () => {
  it('returns mappings with canonical volume metadata', async () => {
    const repo = repository(); const signal = new AbortController().signal;
    repo.getMapping.mockResolvedValue({ id: 'NSE:NIFTY', provider: 'kite', providerSymbol: 'NIFTY 50' });
    repo.findById.mockResolvedValue(instrument('NSE:NIFTY', { volumeType: 'none' }));
    expect(await new InstrumentHistory(repo, []).getMapping('NSE:NIFTY', 'kite', signal))
      .toEqual({ id: 'NSE:NIFTY', provider: 'kite', providerSymbol: 'NIFTY 50', volumeType: 'none' });
    repo.findById.mockResolvedValue(null);
    expect(await new InstrumentHistory(repo, []).getMapping('NSE:NIFTY', 'kite', signal)).toBeUndefined();
    repo.getMapping.mockResolvedValue(undefined);
    expect(await new InstrumentHistory(repo, []).getMapping('NSE:NIFTY', 'kite', signal)).toBeUndefined();
  });
  it('holds only active popular instruments with Kite mappings', async () => {
    const repo = repository(); const signal = new AbortController().signal;
    repo.activeAmong.mockResolvedValue(new Set(['NSE:TEST', 'NASDAQ:AAPL']));
    repo.getMapping.mockImplementation(id => Promise.resolve(id === 'NSE:TEST'
      ? { id, provider: 'kite', providerSymbol: 'TEST' } : undefined));
    expect(await new InstrumentHistory(repo, ['NSE:TEST', 'NSE:INACTIVE', 'NASDAQ:AAPL']).held(signal)).toEqual(['NSE:TEST']);
    expect(repo.getMapping).not.toHaveBeenCalledWith('NSE:INACTIVE', 'kite', signal);
  });
  it('holds popular instruments mapped to any live feed vendor (FR-MD-5)', async () => {
    const repo = repository(); const signal = new AbortController().signal;
    repo.activeAmong.mockResolvedValue(new Set(['NSE:TEST', 'OANDA:XAUUSD', 'NASDAQ:AAPL']));
    repo.getMapping.mockImplementation((id, provider) => Promise.resolve(
      (id === 'NSE:TEST' && provider === 'kite') || (id === 'OANDA:XAUUSD' && provider === 'deriv')
        || (id === 'NASDAQ:AAPL' && provider === 'us-delayed') ? { id, provider, providerSymbol: 'mapped' } : undefined));
    expect(await new InstrumentHistory(repo, ['NSE:TEST', 'OANDA:XAUUSD', 'NASDAQ:AAPL']).heldForFeeds(signal))
      .toEqual(['NSE:TEST', 'OANDA:XAUUSD', 'NASDAQ:AAPL']);
  });
  it('lists the dated futures behind a continuous id, expired ones included, and nothing for a plain id', async () => {
    const repo = repository(); const signal = new AbortController().signal;
    repo.listFuturesChain.mockResolvedValue([instrument('NSE:NIFTYX2026', { type: 'futures', expiry: '2026-11-24' }), instrument('NSE:NIFTYZ2026', { type: 'futures', expiry: '2026-12-29' })]);
    expect(await new InstrumentHistory(repo, []).continuousChain('NSE:NIFTY1!', signal))
      .toEqual([{ id: 'NSE:NIFTYX2026', expiry: '2026-11-24' }, { id: 'NSE:NIFTYZ2026', expiry: '2026-12-29' }]);
    expect(repo.listFuturesChain).toHaveBeenCalledWith('NIFTY', 'NSE', signal);
    expect(await new InstrumentHistory(repo, []).continuousChain('NSE:NIFTY', signal)).toEqual([]);
  });
});
