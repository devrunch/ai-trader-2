import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { UserAlertFiresSchema, UserAlertListSchema, UserAlertSchema, type UserAlert, type UserAlertBulk, type UserAlertCreate, type UserAlertList, type UserAlertUpdate } from '@aitrader/contracts';
import { apiFetch } from '../../shared/api';

export const ALERTS_KEY = ['alerts'] as const;
/** State, "waiting" and errors change on the server without a push. */
const REFRESH_MS = 30_000;
const path = '/v1/alerts';
const LIST_KEY = [...ALERTS_KEY, 'list'] as const;

export function useAlerts() {
  return useQuery({ queryKey: LIST_KEY, refetchInterval: REFRESH_MS,
    queryFn: ({ signal }) => apiFetch(path, { schema: UserAlertListSchema, signal }) });
}

/** The alert as the server last sent it, read when called: for work that runs after the render that asked. */
export function useLatestAlert(): (id: string) => UserAlert | undefined {
  const client = useQueryClient();
  return id => client.getQueryData<UserAlertList>(LIST_KEY)?.items.find(a => a.id === id);
}

export function useAlertFires(alertId?: string) {
  return useQuery({ queryKey: [...ALERTS_KEY, 'fires', alertId ?? null], refetchInterval: REFRESH_MS,
    queryFn: ({ signal }) => apiFetch(`${path}/fires${alertId ? `?alertId=${alertId}` : ''}`, { schema: UserAlertFiresSchema, signal }) });
}

/** This symbol's newest fires, for the chart's markers; 200 is the server's largest page. */
export function useSymbolFires(symbol: string) {
  return useQuery({ queryKey: [...ALERTS_KEY, 'fires', 'symbol', symbol], refetchInterval: REFRESH_MS,
    queryFn: ({ signal }) => apiFetch(`${path}/fires?${new URLSearchParams({ symbol, limit: '200' }).toString()}`, { schema: UserAlertFiresSchema, signal }) });
}

export function useUnseenFires(): number {
  return useAlertFires().data?.unseen ?? 0;
}

function useAlertMutation<V, R>(mutationFn: (variables: V) => Promise<R>) {
  const client = useQueryClient();
  return useMutation({ mutationFn, onSettled: () => client.invalidateQueries({ queryKey: ALERTS_KEY }) });
}

export function useMarkFiresSeen() {
  const client = useQueryClient();
  return useMutation({ mutationFn: () => apiFetch(`${path}/fires/seen`, { schema: z.unknown(), method: 'POST' }),
    onSettled: () => client.invalidateQueries({ queryKey: ALERTS_KEY }) });
}

export function useCreateAlert() {
  return useAlertMutation((body: UserAlertCreate) => apiFetch(path, { schema: UserAlertSchema, method: 'POST', body }));
}

export function useUpdateAlert() {
  return useAlertMutation(({ id, body }: { id: string; body: UserAlertUpdate }) => apiFetch(`${path}/${id}`, { schema: UserAlertSchema, method: 'PUT', body }));
}

type AlertAction =
  | { verb: 'pause' | 'resume' | 'copy' | 'delete'; id: string }
  | { verb: 'bulk'; body: UserAlertBulk };

function runAction(action: AlertAction): Promise<unknown> {
  if (action.verb === 'bulk') return apiFetch(`${path}/bulk`, { schema: z.unknown(), method: 'POST', body: action.body });
  if (action.verb === 'delete') return apiFetch(`${path}/${action.id}`, { schema: z.unknown(), method: 'DELETE' });
  return apiFetch(`${path}/${action.id}/${action.verb}`, { schema: UserAlertSchema, method: 'POST' });
}

export function useAlertAction() {
  return useAlertMutation(runAction);
}
