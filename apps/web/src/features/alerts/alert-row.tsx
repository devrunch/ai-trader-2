import type { Interval, UserAlert } from '@aitrader/contracts';
import { Button } from '../../shared/ui/button';
import { chartOf, PATH_LABELS } from './labels';
import type { AlertListState } from './use-alert-list';

export interface RowHandlers { onEdit: (alert: UserAlert) => void; onOpen: (symbol: string, interval?: Interval) => void }

export function AlertRow({ alert, list, onEdit, onOpen }: { alert: UserAlert; list: AlertListState } & RowHandlers) {
  const chart = chartOf(alert.condition);
  const busy = list.action.isPending;
  const act = (verb: 'pause' | 'resume' | 'copy' | 'delete') => { list.action.mutate({ verb, id: alert.id }); };
  const button = (label: string, onClick: () => void) => <Button size="xs" variant="ghost" disabled={busy} onClick={onClick}>{label}</Button>;
  return <li className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b px-3 py-2">
    <input type="checkbox" aria-label={`select ${alert.title}`} checked={list.picked.has(alert.id)} onChange={() => { list.toggle(alert.id); }} />
    <div className="min-w-0 flex-1 basis-48">
      <p className="truncate font-semibold" title={alert.title}>{alert.title}</p>
      {alert.note && <p className="truncate text-xs text-muted-foreground">{alert.note}</p>}
      {alert.state === 'active' && alert.overCap && list.query.data && <p className="text-xs text-muted-foreground">
        Live checks are on for {list.query.data.tickSymbolsPerUser} symbols. This one is checked every minute.</p>}
      {alert.waiting && <p className="text-xs text-warning">Waiting for data</p>}
      {alert.lastError && <p className="text-xs text-down">{alert.lastError}</p>}
    </div>
    {alert.state === 'active' && <span className="border px-1.5 text-[11px] text-muted-foreground">{PATH_LABELS[alert.path]}</span>}
    <span className={alert.state === 'active' ? 'text-up' : 'text-muted-foreground'}>{alert.state}</span>
    <span className="flex flex-wrap">
      {button('edit', () => { onEdit(alert); })}
      {button('copy', () => { act('copy'); })}
      {alert.state === 'active' && button('pause', () => { act('pause'); })}
      {(alert.state === 'paused' || alert.state === 'fired') && button('resume', () => { act('resume'); })}
      {button('delete', () => { act('delete'); })}
      {chart && button('open', () => { onOpen(chart.symbol, chart.interval); })}
    </span>
  </li>;
}
