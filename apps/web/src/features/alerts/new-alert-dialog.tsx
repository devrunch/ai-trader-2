import type { Interval } from '@aitrader/contracts';
import { Dialog } from '../../shared/ui/dialog';
import { AlertForm } from './alert-form';
import type { AlertPrefill } from './alert-prefill';

/** The same form as the Alerts widget, opened from the chart with what was clicked already filled in. */
export function NewAlertDialog({ symbol, interval, initial, onClose }: { symbol: string; interval: Interval; initial: AlertPrefill; onClose: () => void }) {
  return <Dialog title="New alert" description="New alert" closeLabel="Close" onClose={onClose}>
    <AlertForm symbol={symbol} interval={interval} editing={null} initial={initial} embedded onDone={onClose} />
  </Dialog>;
}
