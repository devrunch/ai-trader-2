import type { Interval, UserAlertFire } from '@aitrader/contracts';
import { Button } from '../../shared/ui/button';
import { istTime } from './labels';
import { LoadError, LoadingRows } from './query-states';
import { useAlertFires } from './use-alerts';

type Open = (symbol: string, interval?: Interval) => void;

function Entry({ fire, onOpen }: { fire: UserAlertFire; onOpen: Open }) {
  const { symbol, interval } = fire;
  return <li className="flex flex-wrap items-baseline gap-x-3 border-b px-3 py-1.5">
    <time dateTime={fire.firedAt} className="num shrink-0 text-muted-foreground">{istTime(fire.firedAt)}</time>
    <div className="min-w-0 flex-1 basis-48">
      <p className="break-words">{fire.title}</p>
      {fire.body && <p className="whitespace-pre-wrap text-xs text-muted-foreground">{fire.body}</p>}
    </div>
    {fire.caughtUp && <span className="border px-1.5 text-[11px] text-warning">Caught up late</span>}
    {symbol && <Button size="xs" variant="ghost" onClick={() => { onOpen(symbol, interval ?? undefined); }}>open chart</Button>}
  </li>;
}

/** Every fire, newest first, in IST. */
export function AlertLog({ onOpen }: { onOpen: Open }) {
  const fires = useAlertFires();
  const retry = () => { void fires.refetch(); };
  const items = [...(fires.data?.items ?? [])].sort((a, b) => Date.parse(b.firedAt) - Date.parse(a.firedAt));
  return <section aria-label="Log" className="border bg-panel text-sm">
    <h2 className="border-b px-3 py-2 font-semibold">Log</h2>
    {fires.isPending ? <LoadingRows /> : !fires.data ? <LoadError onRetry={retry} /> : <>
      {fires.isError && <LoadError onRetry={retry} />}
      {items.length === 0 ? <p className="p-3 text-muted-foreground">Nothing has fired yet.</p>
        : <ul>{items.map(f => <Entry key={f.id} fire={f} onOpen={onOpen} />)}</ul>}
    </>}
  </section>;
}
