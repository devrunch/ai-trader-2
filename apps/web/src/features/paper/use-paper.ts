import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  PaperAccountsResponseSchema, PaperFillsResponseSchema, PaperOrderResponseSchema, PaperOrdersResponseSchema, PaperPositionsResponseSchema,
  type PaperOrderType, type PaperPlaceOrderRequest, type PaperProduct, type PaperSide,
} from '@aitrader/contracts';
import type { z } from 'zod';
import { apiFetch } from '../../shared/api/http';

type PaperPositionsResponse = z.infer<typeof PaperPositionsResponseSchema>;
type PaperOrdersResponse = z.infer<typeof PaperOrdersResponseSchema>;

// Fast only while something is open; otherwise a slow refresh. React Query pauses polling in hidden tabs.
const ACTIVE_MS = 5_000;
const IDLE_MS = 30_000;

/** One paper account per currency, rupees first; a new one appears with its first order. */
export function usePaperAccounts() {
  return useQuery({ queryKey: ['paper', 'accounts'], refetchInterval: IDLE_MS,
    queryFn: ({ signal }) => apiFetch('v1/paper/accounts', { schema: PaperAccountsResponseSchema, signal }) });
}

/** Positions are marked to market on the server; polling keeps P&L current without ticks entering React state. */
export function usePaperPositions() {
  return useQuery<PaperPositionsResponse>({ queryKey: ['paper', 'positions'],
    refetchInterval: query => (query.state.data?.positions.some(p => p.quantity !== 0) ? ACTIVE_MS : IDLE_MS),
    queryFn: ({ signal }) => apiFetch('v1/paper/positions', { schema: PaperPositionsResponseSchema, signal }) });
}

export function useOpenPaperOrders() {
  return useQuery<PaperOrdersResponse>({ queryKey: ['paper', 'orders', 'open'],
    refetchInterval: query => ((query.state.data?.orders.length ?? 0) > 0 ? ACTIVE_MS : IDLE_MS),
    queryFn: ({ signal }) => apiFetch('v1/paper/orders?status=open', { schema: PaperOrdersResponseSchema, signal }) });
}

/** Filled trades, newest first; only fetched while the History tab is open. */
export function usePaperFills(enabled: boolean) {
  return useQuery({ queryKey: ['paper', 'fills'], enabled, refetchInterval: IDLE_MS,
    queryFn: ({ signal }) => apiFetch('v1/paper/fills?limit=100', { schema: PaperFillsResponseSchema, signal }) });
}

export function useCancelPaperOrder() {
  const client = useQueryClient();
  return useMutation({ retry: 0,
    mutationFn: (id: string) => apiFetch(`v1/paper/orders/${encodeURIComponent(id)}/cancel`, { method: 'POST', schema: PaperOrderResponseSchema }),
    onSettled: () => client.invalidateQueries({ queryKey: ['paper'] }) });
}

/**
 * Prices are kept as typed; an empty stop-loss, target or trailing stop means none. `quantity` is in lots when the instrument trades
 * in lots; `levelsIn` says whether the stop loss and target are prices or points from the entry.
 */
export interface TicketValues {
  side: PaperSide; type: PaperOrderType; product: PaperProduct; quantity: string; limitPrice: string; triggerPrice: string;
  stopLoss: string; target: string; trailBy: string; levelsIn: 'price' | 'points';
}

const newClientId = (): string => `web-${crypto.randomUUID()}`;

/**
 * Order ticket state. One clientOrderId per order: a double submit or a retry of the same order reuses it (FR-PT-3), and it
 * changes only after the server answered. Orders are never queued offline (E9): no automatic retry.
 */
export function useOrderTicket(symbol: string, initialSide: PaperSide = 'buy', lotSize = 1, productDefault: PaperProduct = 'MIS') {
  const client = useQueryClient();
  const [entered, setValues] = useState<Omit<TicketValues, 'product'> & { product: PaperProduct | null }>({ side: initialSide, type: 'market', product: null, quantity: '1',
    limitPrice: '', triggerPrice: '', stopLoss: '', target: '', trailBy: '', levelsIn: 'price' });
  // The product follows the Intraday switch until the user picks one in the ticket.
  const values: TicketValues = { ...entered, product: entered.product ?? productDefault };
  const [clientOrderId, setClientOrderId] = useState(newClientId);
  const place = useMutation({ retry: 0,
    mutationFn: (request: PaperPlaceOrderRequest) => apiFetch('v1/paper/orders', { method: 'POST', body: request, schema: PaperOrderResponseSchema }),
    onSuccess: () => { setClientOrderId(newClientId()); },
    onSettled: () => client.invalidateQueries({ queryKey: ['paper'] }) });
  const update = (patch: Partial<TicketValues>) => { setValues(current => ({ ...current, ...patch })); };
  /** `levels` are the stop loss and target as prices, worked out from what was typed. */
  const submit = ({ stopLoss, target }: { stopLoss: number | null; target: number | null }) => {
    const trailBy = values.trailBy.trim() === '' ? null : Number(values.trailBy);
    const request: PaperPlaceOrderRequest = { clientOrderId, instrumentId: symbol, side: values.side, type: values.type, product: values.product,
      quantity: Math.round(Number(values.quantity) * lotSize),
      ...(values.type === 'limit' || values.type === 'stop_limit' ? { limitPrice: Number(values.limitPrice) } : {}),
      ...(values.type === 'stop' || values.type === 'stop_limit' ? { triggerPrice: Number(values.triggerPrice) } : {}),
      ...(stopLoss === null ? {} : { stopLoss }), ...(target === null ? {} : { target }), ...(trailBy === null ? {} : { trailBy }) };
    place.mutate(request);
  };
  return { values, update, submit, place };
}
