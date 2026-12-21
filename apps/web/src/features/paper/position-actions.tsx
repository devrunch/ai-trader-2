import { useEffect, useState } from 'react';
import type { PaperOrder, PaperPosition } from '@aitrader/contracts';
import { ApiError } from '../../shared/api/api-error';
import { Button } from '../../shared/ui/button';
import { Dialog } from '../../shared/ui/dialog';
import { exitsOf, useClosePosition, useProtectPosition } from './use-position-actions';

const field = 'rounded-md border bg-background px-2 py-1 text-sm';
const CONFIRM_MS = 4000;
const message = (error: unknown) => (error instanceof ApiError ? error.message : 'Not done');

/** Close at market after a second click (a stray click never closes a position), shown in the table and on the chart. */
export function CloseButton({ position, size = 'xs' }: { position: PaperPosition; size?: 'xs' | 'sm' }) {
  const close = useClosePosition();
  const [armed, setArmed] = useState(false);
  useEffect(() => { if (!armed) return; const t = setTimeout(() => { setArmed(false); }, CONFIRM_MS); return () => { clearTimeout(t); }; }, [armed]);
  return <span className="inline-flex items-center gap-1">
    <Button type="button" size={size} variant={armed ? 'default' : 'outline'} className={armed ? 'bg-down text-white hover:bg-down/90' : ''} disabled={close.isPending}
      title={close.isError ? message(close.error) : undefined}
      onClick={() => { if (armed) { close.mutate({ position }); setArmed(false); } else setArmed(true); }}>{close.isPending ? 'Closing…' : armed ? 'Confirm close' : 'Close'}</Button>
    {close.isError && <span role="alert" className="text-xs text-down">{message(close.error)}</span>}
  </span>;
}

/** Stop-loss and target for an open position, and closing part of it. */
export function ProtectDialog({ position, orders, onClose }: { position: PaperPosition; orders: readonly PaperOrder[]; onClose: () => void }) {
  const { stop, target } = exitsOf(orders, position);
  const protect = useProtectPosition();
  const close = useClosePosition();
  const [values, setValues] = useState({ stopLoss: stop?.triggerPrice?.toString() ?? '', target: target?.limitPrice?.toString() ?? '', trailBy: stop?.trailBy?.toString() ?? '', part: '' });
  const level = (value: string): number | null => (value.trim() === '' ? null : Number(value));
  const long = position.quantity > 0;
  const input = (key: keyof typeof values, label: string, hint: string) => <label className="grid gap-1 text-xs">{label}
    <input className={field} inputMode="decimal" placeholder={hint} value={values[key]} onChange={event => { setValues(v => ({ ...v, [key]: event.target.value })); }} />
  </label>;
  return <Dialog title={`${long ? 'Long' : 'Short'} ${String(Math.abs(position.quantity))} ${position.instrumentId}`} description="Stop loss, target and partial close" onClose={onClose}>
    <form aria-label="Stop loss and target" className="space-y-2" onSubmit={event => {
      event.preventDefault();
      protect.mutate({ instrumentId: position.instrumentId, product: position.product, stopLoss: level(values.stopLoss), target: level(values.target),
        trailBy: level(values.trailBy) }, { onSuccess: onClose });
    }}>
      <div className="grid grid-cols-2 gap-2">
        {input('stopLoss', 'Stop loss', long ? 'below the price' : 'above the price')}
        {input('target', 'Target', long ? 'above the price' : 'below the price')}
        {input('trailBy', 'Trailing stop', 'points, optional')}
      </div>
      <p className="text-xs text-muted-foreground">Both cover the whole position; when one fills the other is cancelled. A trailing stop follows the best price by that many points and never moves back. Leave a box empty to remove it.</p>
      <Button type="submit" size="sm" disabled={protect.isPending}>{protect.isPending ? 'Saving…' : 'Save'}</Button>
      {protect.isError && <p role="alert" className="text-xs text-down">{message(protect.error)}</p>}
    </form>
    <form aria-label="Close part" className="mt-4 flex items-end gap-2 border-t pt-3" onSubmit={event => {
      event.preventDefault();
      const quantity = Number(values.part);
      if (quantity > 0) close.mutate({ position, quantity }, { onSuccess: onClose });
    }}>
      {input('part', 'Close quantity', `up to ${String(Math.abs(position.quantity))}`)}
      <Button type="submit" size="sm" variant="outline" disabled={close.isPending}>Close part</Button>
      {close.isError && <p role="alert" className="text-xs text-down">{message(close.error)}</p>}
    </form>
  </Dialog>;
}
