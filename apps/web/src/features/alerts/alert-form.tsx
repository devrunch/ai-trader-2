import type { Interval, UserAlert } from '@aitrader/contracts';
import { ApiError } from '../../shared/api';
import { Button } from '../../shared/ui/button';
import { AlertOptions } from './alert-options';
import { ConditionFields } from './condition-fields';
import type { AlertPrefill } from './alert-prefill';
import { useAlertForm } from './use-alert-form';

const PIVOT_RIGHT = 5;
/** The form sits above the list, so editing a row further down brings it into view. */
const reveal = (form: HTMLFormElement | null) => { form?.focus(); };

/** Creates an alert, or edits `editing`; key it by that alert's id so the fields reload. In a dialog, whose title names it, `embedded` drops the heading and frame. */
export function AlertForm({ symbol, interval, editing, initial, embedded = false, onDone }: {
  symbol: string; interval: Interval; editing: UserAlert | null; initial?: AlertPrefill | undefined; embedded?: boolean; onDone: () => void }) {
  const form = useAlertForm({ symbol, interval, editing, initial, onDone });
  const heading = editing ? 'Edit alert' : 'New alert';
  const chosen = Number(form.draft.divergence.pivotRight ?? PIVOT_RIGHT);
  const pivotRight = editing?.condition.kind === 'macd-divergence' ? editing.condition.pivotRight : chosen;
  return <form ref={editing ? reveal : undefined} tabIndex={-1} aria-label={heading} onSubmit={form.submit} className={embedded ? 'space-y-2 text-sm' : 'space-y-2 border bg-panel p-3 text-sm'}>
    {!embedded && <h2 className="font-semibold">{heading}</h2>}
    <ConditionFields form={form} />
    {form.missing === 'loading' && <p className="text-muted-foreground">Loading indicators…</p>}
    {form.missing === 'error' && <div role="alert" className="flex items-center gap-2">
      <p className="text-down">Could not load indicators.</p>
      <Button size="xs" variant="outline" type="button" onClick={form.retryCatalog}>Retry</Button>
    </div>}
    <AlertOptions form={form} pivotRight={pivotRight} />
    <div className="flex justify-end gap-2">
      {editing && <Button size="sm" variant="ghost" type="button" onClick={onDone}>Cancel</Button>}
      <Button size="sm" type="submit" disabled={!form.valid || form.pending}>{editing ? 'Save' : 'Create'}</Button>
    </div>
    {form.error && <p role="alert" className="text-down">{form.error instanceof ApiError ? form.error.message : 'Alert not saved'}</p>}
  </form>;
}
