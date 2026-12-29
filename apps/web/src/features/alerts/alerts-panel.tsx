import type { Interval } from '@aitrader/contracts';
import { AlertForm } from './alert-form';
import { AlertList } from './alert-list';
import { useEditing } from './use-editing';

/** The terminal's widget: an alert on the chart's symbol and interval, above the user's alerts. */
export function AlertsPanel({ symbol, interval, onOpenSymbol }: { symbol: string; interval: Interval; onOpenSymbol: (symbol: string, interval?: Interval) => void }) {
  const { editing, edit, done, key } = useEditing();
  return <div className="h-full overflow-auto">
    <AlertForm key={key} symbol={symbol} interval={interval} editing={editing} onDone={done} />
    <AlertList onEdit={edit} onOpen={onOpenSymbol} />
  </div>;
}
