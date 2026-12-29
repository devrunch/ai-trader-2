import { useState } from 'react';
import type { AlertState, UserAlert, UserAlertBulk } from '@aitrader/contracts';
import type { ConditionKind } from './labels';
import { useAlertAction, useAlerts } from './use-alerts';

/** The API takes this many ids in one bulk call. */
const BULK_MAX = 200;

export function useAlertList() {
  const query = useAlerts();
  const action = useAlertAction();
  const [tab, setTab] = useState<AlertState>('active');
  const [search, setSearch] = useState('');
  const [type, setType] = useState<ConditionKind | 'all'>('all');
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const all = query.data?.items ?? [];
  const needle = search.trim().toLowerCase();
  const matches = (a: UserAlert) => (type === 'all' || a.condition.kind === type) && `${a.title} ${a.note ?? ''}`.toLowerCase().includes(needle);
  const shown = all.filter(a => a.state === tab && matches(a));
  // A row hidden by a filter is never acted on.
  const selected = shown.filter(a => picked.has(a.id)).map(a => a.id);
  const toggle = (id: string) => { setPicked(current => { const next = new Set(current); if (!next.delete(id)) next.add(id); return next; }); };
  const bulk = (ids: string[], verb: UserAlertBulk['action']) => {
    for (let at = 0; at < ids.length; at += BULK_MAX) action.mutate({ verb: 'bulk', body: { ids: ids.slice(at, at + BULK_MAX), action: verb } });
    setPicked(new Set());
  };
  return { query, action, tab, setTab, search, setSearch, type, setType, all, shown, selected, picked, toggle, bulk,
    pauseAll: () => { bulk(shown.filter(a => a.state === 'active').map(a => a.id), 'pause'); } };
}
export type AlertListState = ReturnType<typeof useAlertList>;
