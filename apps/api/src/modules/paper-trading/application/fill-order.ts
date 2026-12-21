import { chargesFor } from '../domain/cost-model';
import type { WorkingOrder } from '../domain/matching';
import { roundMoney, roundToTick } from '../domain/money';
import { RELEASE_WINDOW, releaseSlippage } from '../domain/release-slippage';
import { applyFill, FLAT } from '../domain/position';
import type { Segment } from '../domain/segment';
import type { PaperDeps } from './paper-settings';
import type { OrderRecord, PaperUnitOfWork, PositionRecord } from './ports/paper-store';

export interface FillFacts { price: number; slippage: number; at: number }

export function exchangeOf(instrumentId: string): string { return instrumentId.slice(0, instrumentId.indexOf(':')); }

export function workingOrder(order: OrderRecord, slippageAt: (at: number) => number): WorkingOrder {
  return { side: order.side, type: order.type, limitPrice: order.limitPrice, triggerPrice: order.triggerPrice, triggered: order.triggered,
    trailBy: order.trailBy, trailedThrough: order.trailedThrough, placedAt: order.placedAt, tick: order.tick, slippageAt };
}

/** The slippage rate for fills of this instrument between two moments: the normal rate, wider around a high-impact release. A calendar outage keeps the normal rate. */
export async function slippageFor(instrumentId: string, from: number, to: number, deps: PaperDeps): Promise<(at: number) => number> {
  const base = deps.settings.slippageRate;
  const releases = await deps.releases?.near(instrumentId, from - RELEASE_WINDOW.afterMs, to + RELEASE_WINDOW.beforeMs).catch(() => []) ?? [];
  return at => releaseSlippage(base, at, releases);
}

function requireSegment(order: Pick<OrderRecord, 'segment' | 'id'>): Segment {
  if (order.segment === null) throw new Error(`Order ${order.id} has no segment`);
  return order.segment;
}

/**
 * Fills an open order inside its account transaction: the order, the fill, the position, the cash and the exits move together.
 * Idempotent: the conditional close is the guard, and `paper_fills.order_id` is unique as a second one. Returns false if
 * the order was no longer open.
 */
export async function fillOrder(tx: PaperUnitOfWork, order: OrderRecord, facts: FillFacts, deps: PaperDeps): Promise<boolean> {
  if (!await tx.closeOrder(order.id, { status: 'filled', fillPrice: facts.price, filledAt: facts.at }, facts.at)) return false;
  const segment = requireSegment(order);
  const charges = chargesFor({ segment, product: order.product, side: order.side, exchange: exchangeOf(order.instrumentId), price: facts.price, quantity: order.quantity });
  const positions = await tx.positions();
  const existing = positions.find(p => p.instrumentId === order.instrumentId && p.product === order.product);
  const { position, realised } = applyFill(existing ?? FLAT, order.side, order.quantity, facts.price);
  const opened = (existing?.quantity ?? 0) === 0 && position.quantity !== 0;
  const next: PositionRecord = {
    id: existing?.id ?? deps.ids(), accountId: order.accountId, instrumentId: order.instrumentId, segment, tick: order.tick, product: order.product, ...position,
    squareOffAt: order.product !== 'MIS' || position.quantity === 0 ? null : opened ? order.expiresAt : existing?.squareOffAt ?? order.expiresAt,
    updatedAt: facts.at,
  };
  await tx.savePosition(next);
  await tx.insertFill({ id: deps.ids(), orderId: order.id, accountId: order.accountId, instrumentId: order.instrumentId, side: order.side,
    product: order.product, quantity: order.quantity, price: facts.price, slippage: facts.slippage, charges, realisedPnl: realised, filledAt: facts.at });
  const account = await tx.account();
  await tx.saveAccount({ cash: roundMoney(account.cash + realised - charges.total), realisedPnl: roundMoney(account.realisedPnl + realised),
    charges: roundMoney(account.charges + charges.total) });
  await settleExits(tx, order, next, facts, deps);
  deps.events?.filled({ userId: account.userId, instrumentId: order.instrumentId, side: order.side, quantity: order.quantity, price: facts.price,
    realised, clientOrderId: order.clientOrderId, note: order.note });
  return true;
}

/** Where a trailing stop starts when no stop-loss was given: the trail distance from the price, on the losing side. */
export function trailStart(long: boolean, price: number, trailBy: number, tick: number): number {
  return roundToTick(long ? price - trailBy : price + trailBy, tick, long ? 'down' : 'up');
}

/** A position's open stop-loss and target: exits carry a parent order id. */
export function exitsOf(open: readonly OrderRecord[], instrumentId: string, product: OrderRecord['product']): OrderRecord[] {
  return open.filter(o => o.parentOrderId !== null && o.instrumentId === instrumentId && o.product === product);
}

/**
 * Replaces a position's exits with one stop-loss and one target covering all of it, cancelling each other (OCO). A null level is left out.
 * `parent` names the order they hang from; `clientPrefix` keeps their client ids unique.
 */
export async function replaceExits(tx: PaperUnitOfWork, input: { position: PositionRecord; current: readonly OrderRecord[]; parent: OrderRecord; clientPrefix: string;
  stopLoss: number | null; target: number | null; trailBy: number | null; price: number | null; at: number }, deps: PaperDeps): Promise<void> {
  for (const exit of input.current) await tx.closeOrder(exit.id, { status: 'cancelled', closeReason: 'OCO' }, input.at);
  if (input.position.quantity === 0) return;
  const side = input.position.quantity > 0 ? 'sell' : 'buy';
  const base = { ...input.parent, side, quantity: Math.abs(input.position.quantity), stopLoss: null, target: null, triggered: false, parentOrderId: input.parent.id,
    referencePrice: input.price, fillPrice: null, note: null, trailBy: null, trailedThrough: null, filledAt: null, placedAt: input.at, updatedAt: input.at,
    status: 'open', rejectReason: null, closeReason: null } as const;
  if (input.stopLoss !== null) {
    await tx.insertOrder({ ...base, id: deps.ids(), clientOrderId: `${input.clientPrefix}#sl`, type: 'stop', limitPrice: null, triggerPrice: input.stopLoss, trailBy: input.trailBy });
  }
  if (input.target !== null) {
    await tx.insertOrder({ ...base, id: deps.ids(), clientOrderId: `${input.clientPrefix}#tp`, type: 'limit', limitPrice: input.target, triggerPrice: null });
  }
}

/**
 * A position has at most one stop-loss and one target, covering all of it. An exit filling, or the position going flat, cancels the rest;
 * an entry bringing its own levels replaces them; any other fill resizes them to the new position.
 */
async function settleExits(tx: PaperUnitOfWork, order: OrderRecord, position: PositionRecord, facts: FillFacts, deps: PaperDeps): Promise<void> {
  const current = exitsOf(await tx.openOrders(), order.instrumentId, order.product);
  if (order.parentOrderId !== null || position.quantity === 0) {
    for (const exit of current) await tx.closeOrder(exit.id, { status: 'cancelled', closeReason: 'OCO' }, facts.at);
    return;
  }
  const closing = position.quantity > 0 ? 'sell' : 'buy';
  const kept = (type: OrderRecord['type']) => current.find(e => e.type === type && e.side === closing);
  const trailBy = order.trailBy ?? kept('stop')?.trailBy ?? null;
  const stopLoss = order.stopLoss ?? kept('stop')?.triggerPrice ?? (trailBy === null ? null : trailStart(position.quantity > 0, facts.price, trailBy, order.tick));
  const target = order.target ?? kept('limit')?.limitPrice ?? null;
  if (current.length === 0 && stopLoss === null && target === null) return;
  await replaceExits(tx, { position, current, parent: order, clientPrefix: order.clientOrderId, stopLoss, target, trailBy: stopLoss === null ? null : trailBy,
    price: facts.price, at: facts.at }, deps);
}
