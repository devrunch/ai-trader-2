import { useState } from 'react';
import { ALERT_STATES } from '@aitrader/contracts';
import { ApiError } from '../../shared/api';
import { Button } from '../../shared/ui/button';
import { AlertRow, type RowHandlers } from './alert-row';
import { Choice, TextInput } from './fields';
import { KIND_OPTIONS, STATE_LABELS } from './labels';
import { LoadError, LoadingRows } from './query-states';
import { useAlertList, type AlertListState } from './use-alert-list';

function SelectionActions({ list }: { list: AlertListState }) {
  // The selection the question was asked about; any change to it withdraws the question.
  const [asked, setAsked] = useState('');
  const picked = list.selected.join();
  const question = `Delete ${String(list.selected.length)} alerts?`;
  const button = (label: string, run: () => void) =>
    <Button key={label} size="xs" variant="outline" disabled={list.action.isPending} onClick={run}>{label}</Button>;
  if (asked === picked) return <div role="alertdialog" aria-label={question} className="flex basis-full flex-wrap items-center gap-1">
    <span>{question}</span>
    {button('Delete', () => { list.bulk(list.selected, 'delete'); })}
    {button('Cancel', () => { setAsked(''); })}
  </div>;
  return <div className="flex basis-full flex-wrap gap-1">
    {button('Pause selected', () => { list.bulk(list.selected, 'pause'); })}
    {button('Resume selected', () => { list.bulk(list.selected, 'resume'); })}
    {button('Delete selected', () => { setAsked(picked); })}
  </div>;
}

function Toolbar({ list }: { list: AlertListState }) {
  const counts = list.query.data?.counts;
  return <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
    <div role="tablist" aria-label="Show" className="flex flex-wrap gap-1">
      {ALERT_STATES.map(state => <button key={state} type="button" role="tab" aria-selected={list.tab === state} onClick={() => { list.setTab(state); }}
        className={`px-2 py-1 ${list.tab === state ? 'bg-muted font-semibold text-foreground' : 'text-muted-foreground hover:text-foreground'}`}>
        {STATE_LABELS[state]}{counts ? <> <span className="num">{counts[state]}</span></> : null}</button>)}
    </div>
    <TextInput label="search…" type="search" className="w-32 flex-1" placeholder="search…" value={list.search} onChange={list.setSearch} />
    <Choice label="Type" value={list.type} options={[['all', 'All'] as const, ...KIND_OPTIONS]} onChange={list.setType} />
    <Button size="xs" variant="outline" disabled={list.action.isPending || !list.shown.some(a => a.state === 'active')} onClick={list.pauseAll}>Pause all</Button>
    {list.selected.length > 0 && <SelectionActions list={list} />}
  </div>;
}

function Rows({ list, ...handlers }: { list: AlertListState } & RowHandlers) {
  if (list.query.isPending) return <LoadingRows />;
  if (!list.query.data) return <LoadError onRetry={() => { void list.query.refetch(); }} />;
  return <>
    {list.query.isError && <LoadError onRetry={() => { void list.query.refetch(); }} />}
    {list.shown.length === 0 ? <p className="p-3 text-muted-foreground">{list.all.length === 0 ? 'No alerts yet. Create one above.' : 'Nothing matches.'}</p>
      : <ul aria-label="Alerts">{list.shown.map(a => <AlertRow key={a.id} alert={a} list={list} {...handlers} />)}</ul>}
  </>;
}

/** Every alert: status tabs, search, type filter, and the actions on one or several. */
export function AlertList(handlers: RowHandlers) {
  const list = useAlertList();
  const error = list.action.error;
  return <section aria-label="Alerts list" className="border bg-panel text-sm">
    {list.query.data?.evaluatorStale && <p role="status" className="border-b px-3 py-2 text-warning">Alerts are running late. They will catch up.</p>}
    <Toolbar list={list} />
    {error && <p role="alert" className="px-3 pt-2 text-down">{error instanceof ApiError ? error.message : 'Alert not saved'}</p>}
    <Rows list={list} {...handlers} />
  </section>;
}
