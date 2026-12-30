import { useQuery } from '@tanstack/react-query';
import { ResolvedInstrumentResponseSchema } from '@aitrader/contracts';
import { apiFetch } from './http';

/** The instrument behind a symbol (a continuous future resolves to its front-month contract): lot size, type, tick and the id positions are held under. */
export function useInstrumentInfo(symbol: string) {
  return useQuery({ queryKey: ['instrument', symbol], staleTime: 60 * 60_000, retry: 1,
    queryFn: ({ signal }) => apiFetch(`v1/instruments/${encodeURIComponent(symbol)}`, { schema: ResolvedInstrumentResponseSchema, signal }) });
}
