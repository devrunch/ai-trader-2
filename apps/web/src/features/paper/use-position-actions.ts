import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  PaperOrderResponseSchema, PaperOrdersResponseSchema, ResolvedInstrumentResponseSchema,
  type PaperOrder, type PaperPosition, type PaperProtectRequest,
} from '@aitrader/contracts';
import { apiFetch } from '../../shared/api/http';

const newClientId = (): string => `web-${crypto.randomUUID()}`;

/** The instrument behind a symbol (a continuous future resolves to its front-month contract): lot size, type and the id positions are held under. */
export function useInstrumentInfo(symbol: string) {
  return useQuery({ queryKey: ['instrument', symbol], staleTime: 60 * 60_000, retry: 1,
    queryFn: ({ signal }) => apiFetch(`v1/instruments/${encodeURIComponent(symbol)}`, { schema: ResolvedInstrumentResponseSchema, signal }) });
}

/** Closes all or part of a position at market: an opposite order for the quantity. */
export function useClosePosition() {
  const client = useQueryClient();
  return useMutation({ retry: 0,
    mutationFn: ({ position, quantity }: { position: PaperPosition; quantity?: number }) => apiFetch('v1/paper/orders', { method: 'POST', schema: PaperOrderResponseSchema,
      body: { clientOrderId: newClientId(), instrumentId: position.instrumentId, side: position.quantity > 0 ? 'sell' : 'buy', type: 'market',
        product: position.product, quantity: Math.min(Math.abs(position.quantity), quantity ?? Math.abs(position.quantity)) } }),
    onSettled: () => client.invalidateQueries({ queryKey: ['paper'] }) });
}

/** Sets, moves or removes a position's stop-loss and target (one of each, covering all of it). */
export function useProtectPosition() {
  const client = useQueryClient();
  return useMutation({ retry: 0,
    mutationFn: (request: PaperProtectRequest) => apiFetch('v1/paper/positions/protect', { method: 'POST', body: request, schema: PaperOrdersResponseSchema }),
    onSettled: () => client.invalidateQueries({ queryKey: ['paper'] }) });
}

/** A position's open stop-loss and target, from the working orders. */
export function exitsOf(orders: readonly PaperOrder[], position: Pick<PaperPosition, 'instrumentId' | 'product'>): { stop: PaperOrder | null; target: PaperOrder | null } {
  const exits = orders.filter(o => o.parentOrderId !== null && o.instrumentId === position.instrumentId && o.product === position.product);
  return { stop: exits.find(o => o.type === 'stop') ?? null, target: exits.find(o => o.type === 'limit') ?? null };
}
