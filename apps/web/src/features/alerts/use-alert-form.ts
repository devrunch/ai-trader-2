import { useState, type SyntheticEvent } from 'react';
import type { Interval, UserAlert } from '@aitrader/contracts';
import { useIndicatorCatalog } from '../indicators';
import { buildAlert, draftOf, EMPTY_DRAFT, type Draft } from './alert-draft';
import type { AlertPrefill } from './alert-prefill';
import { useCreateAlert, useUpdateAlert } from './use-alerts';

export function useAlertForm({ symbol, interval, editing, initial, onDone }: { symbol: string; interval: Interval; editing: UserAlert | null; initial?: AlertPrefill | undefined; onDone: () => void }) {
  const [draft, setDraft] = useState<Draft>(() => (editing ? draftOf(editing) : { ...EMPTY_DRAFT, ...initial }));
  const indicators = useIndicatorCatalog();
  const catalog = indicators.data ?? [];
  // These kinds cannot be built until the catalogue names the indicator's settings and plots.
  const needsCatalog = draft.kind === 'indicator-value' || draft.kind === 'indicator-plots' || draft.kind === 'price-indicator';
  const missing = needsCatalog && !indicators.data ? (indicators.isError && !indicators.isFetching ? 'error' as const : 'loading' as const) : null;
  const create = useCreateAlert();
  const update = useUpdateAlert();
  const body = buildAlert(draft, { symbol, interval, catalog, base: editing?.condition });
  const set = (patch: Partial<Draft>) => { setDraft(current => ({ ...current, ...patch })); };
  // A kept note or channel choice saves retyping; the values of the condition just saved are cleared.
  const saved = () => { set({ level: '', low: '', high: '', percent: '', value: '', symbols: '', keywords: '', countries: '', title: '' }); onDone(); };
  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    if (!body) return;
    if (editing) update.mutate({ id: editing.id, body }, { onSuccess: saved });
    else create.mutate(body, { onSuccess: saved });
  };
  return { draft, set, catalog, missing, retryCatalog: () => { void indicators.refetch(); }, submit, valid: body !== null, pending: create.isPending || update.isPending, error: create.error ?? update.error,
    symbol: draft.symbol ?? symbol, interval: draft.interval ?? interval };
}
export type AlertFormState = ReturnType<typeof useAlertForm>;
