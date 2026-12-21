import type { PaperProduct } from '@aitrader/contracts';
import { NotFoundError, ValidationError } from '../../../shared/errors';
import { accountTermsFor } from '../domain/currency';
import { exitsOf, replaceExits, trailStart } from './fill-order';
import type { PaperDeps } from './paper-settings';
import type { PaperMarket } from './ports/paper-market';
import type { InCurrency, OrderRecord, PaperStore } from './ports/paper-store';

/** A level left out keeps its current value; null removes it. */
export interface ProtectRequest { instrumentId: string; product: PaperProduct; stopLoss?: number | null | undefined; target?: number | null | undefined; trailBy?: number | null | undefined }

const RECENT_ORDERS = 500;

/** Sets or moves the stop-loss and target of an open paper position: one of each, covering all of it, cancelling each other. */
export class ProtectPosition {
  constructor(private readonly store: PaperStore, private readonly market: Pick<PaperMarket, 'instrument' | 'quote'>, private readonly deps: PaperDeps) {}

  async execute(userId: string, request: ProtectRequest): Promise<InCurrency<OrderRecord>[]> {
    const instrument = await this.market.instrument(request.instrumentId);
    const account = await this.store.accountFor(userId, instrument.currency, accountTermsFor(instrument.currency, this.deps.settings).initialCash);
    const quote = await this.market.quote(instrument.id).catch(() => null);
    // The exits hang from the position's latest filled entry, so the existing cancel-on-fill rules apply to them.
    const recent = await this.store.orders(account.id, { openOnly: false, limit: RECENT_ORDERS });
    const now = this.deps.clock();
    const exits = await this.store.inAccount(account.id, async tx => {
      const position = (await tx.positions()).find(p => p.instrumentId === instrument.id && p.product === request.product && p.quantity !== 0);
      if (!position) throw new NotFoundError(`No open ${request.product} position in ${instrument.id}`, { instrumentId: instrument.id });
      const parent = recent.find(o => o.instrumentId === instrument.id && o.product === request.product && o.status === 'filled' && o.parentOrderId === null);
      if (!parent) throw new NotFoundError(`No filled order behind the ${instrument.id} position`, { instrumentId: instrument.id });
      const current = exitsOf(await tx.openOrders(), instrument.id, request.product);
      const closing = position.quantity > 0 ? 'sell' : 'buy';
      const kept = (type: OrderRecord['type']) => current.find(e => e.type === type && e.side === closing);
      const long = position.quantity > 0;
      const price = quote?.price ?? position.averagePrice;
      const trailBy = request.trailBy === undefined ? kept('stop')?.trailBy ?? null : request.trailBy;
      const stopLoss = request.stopLoss === undefined ? kept('stop')?.triggerPrice ?? (trailBy === null ? null : trailStart(long, price, trailBy, position.tick)) : request.stopLoss
        ?? (trailBy === null ? null : trailStart(long, price, trailBy, position.tick));
      const target = request.target === undefined ? kept('limit')?.limitPrice ?? null : request.target;
      checkLevels(long, price, stopLoss, target);
      await replaceExits(tx, { position, current, parent, clientPrefix: `protect#${this.deps.ids()}`, stopLoss, target, trailBy: stopLoss === null ? null : trailBy,
        price: quote?.price ?? null, at: now }, this.deps);
      return exitsOf(await tx.openOrders(), instrument.id, request.product);
    });
    return exits.map(o => ({ ...o, currency: instrument.currency }));
  }
}

/** A stop must sit on the losing side of the price and a target on the winning side, or it would fill at once. */
function checkLevels(long: boolean, price: number, stopLoss: number | null, target: number | null): void {
  const side = long ? 'long' : 'short';
  if (stopLoss !== null && (long ? stopLoss >= price : stopLoss <= price)) {
    throw new ValidationError(`The stop-loss for a ${side} position must be ${long ? 'below' : 'above'} the price (${String(price)})`, { field: 'stopLoss' });
  }
  if (target !== null && (long ? target <= price : target >= price)) {
    throw new ValidationError(`The target for a ${side} position must be ${long ? 'above' : 'below'} the price (${String(price)})`, { field: 'target' });
  }
}
