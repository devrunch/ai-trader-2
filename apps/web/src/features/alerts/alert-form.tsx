import type { Interval, UserAlert } from '@aitrader/contracts';
import { ApiError } from '../../shared/api';
import { Button } from '../../shared/ui/button';
import { AlertOptions } from './alert-options';
import { ConditionFields } from './condition-fields';
import { useAlertForm } from './use-alert-form';

const PIVOT_RIGHT = 5;
/** The form sits above the list, so editing a row further down brings it into view. */
const reveal = (form: HTMLFormElement | null) => { form?.focus(); };

/** Creates an alert, or edits `editing`; key it by that alert's id so the fields reload. */
export function AlertForm({ symbol, interval, editing, onDone }: { symbol: string; interval: Interval; editing: UserAlert | null; onDone: () => void }) {
  const form = useAlertForm({ symbol, interval, editing, onDone });
  const heading = editing ? 'Edit alert' : 'New alert';
  const pivotRight = editing?.condition.kind === 'macd-divergence' ? editing.condition.pivotRight : PIVOT_RIGHT;
  return <form ref={editing ? reveal : undefined} tabIndex={-1} aria-label={heading} onSubmit={form.submit} className="space-y-2 border bg-panel p-3 text-sm">
    <h2 className="font-semibold">{heading}</h2>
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
