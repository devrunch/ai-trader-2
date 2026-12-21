import { beforeEach, describe, expect, it } from 'vitest';
import { PlaceOrder } from './place-order';
import { ProtectPosition } from './protect-position';
import { FakeMarket, fakeDeps, INFY, MemoryPaperStore, NOW } from './paper.spec-helper';

describe('ProtectPosition (stop-loss and target on an open position)', () => {
  let store: MemoryPaperStore; let market: FakeMarket; let protect: ProtectPosition; let place: PlaceOrder;
  const exits = () => store.state.orders.filter(o => o.parentOrderId !== null && o.status === 'open').map(o => [o.type, o.side, o.quantity, o.triggerPrice ?? o.limitPrice]);
  beforeEach(async () => {
    store = new MemoryPaperStore(); market = new FakeMarket();
    market.quotes.set(INFY.id, { price: 1500, at: NOW - 30_000 });
    const deps = fakeDeps({ now: NOW });
    place = new PlaceOrder(store, market, deps); protect = new ProtectPosition(store, market, deps);
    await place.execute('user-1', { clientOrderId: 'c-1', instrumentId: INFY.id, side: 'buy', type: 'market', product: 'MIS', quantity: 10 });
  });

  it('sets a stop and a target that cover the whole position and cancel each other', async () => {
    const orders = await protect.execute('user-1', { instrumentId: INFY.id, product: 'MIS', stopLoss: 1480, target: 1530 });
    expect(orders.map(o => [o.type, o.quantity])).toEqual([['stop', 10], ['limit', 10]]);
    expect(exits()).toEqual([['stop', 'sell', 10, 1480], ['limit', 'sell', 10, 1530]]);
    expect(new Set(store.state.orders.filter(o => o.parentOrderId !== null).map(o => o.parentOrderId)).size).toBe(1);
  });

  it('moves one level and keeps the other; null removes a level', async () => {
    await protect.execute('user-1', { instrumentId: INFY.id, product: 'MIS', stopLoss: 1480, target: 1530 });
    await protect.execute('user-1', { instrumentId: INFY.id, product: 'MIS', stopLoss: 1490 });
    expect(exits()).toEqual([['stop', 'sell', 10, 1490], ['limit', 'sell', 10, 1530]]);
    await protect.execute('user-1', { instrumentId: INFY.id, product: 'MIS', target: null });
    expect(exits()).toEqual([['stop', 'sell', 10, 1490]]);
  });

  it('refuses a stop or target on the wrong side of the price, and a symbol with no open position', async () => {
    await expect(protect.execute('user-1', { instrumentId: INFY.id, product: 'MIS', stopLoss: 1510 })).rejects.toThrow('stop-loss for a long position must be below the price (1500)');
    await expect(protect.execute('user-1', { instrumentId: INFY.id, product: 'MIS', target: 1490 })).rejects.toThrow('target for a long position must be above the price (1500)');
    await expect(protect.execute('user-1', { instrumentId: INFY.id, product: 'CNC', stopLoss: 1480 })).rejects.toThrow('No open CNC position');
  });

  it('turns the stop into a trailing stop, starting a trail away from the price when no stop is set, and null stops the trailing', async () => {
    await protect.execute('user-1', { instrumentId: INFY.id, product: 'MIS', trailBy: 12 });
    expect(store.state.orders.filter(o => o.parentOrderId !== null && o.status === 'open').map(o => [o.type, o.triggerPrice, o.trailBy])).toEqual([['stop', 1488, 12]]);
    await protect.execute('user-1', { instrumentId: INFY.id, product: 'MIS', trailBy: null });
    expect(store.state.orders.filter(o => o.parentOrderId !== null && o.status === 'open').map(o => [o.type, o.triggerPrice, o.trailBy])).toEqual([['stop', 1488, null]]);
  });
});

