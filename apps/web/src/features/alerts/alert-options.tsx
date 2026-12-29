import { ALERT_EXPIRIES } from '@aitrader/contracts';
import { frequenciesFor, frequencyOf } from './alert-draft';
import { Choice, TextInput } from './fields';
import { EXPIRY_LABELS, FREQUENCY_LABELS } from './labels';
import type { AlertFormState } from './use-alert-form';

function help({ draft }: AlertFormState, pivotRight: number): string | null {
  if (draft.kind === 'macd-divergence') return `Fires when the second turning point is confirmed, ${String(pivotRight)} bars after it.`;
  // Moves, news and events are not judged on a bar.
  if (draft.kind === 'price-move' || draft.kind === 'news' || draft.kind === 'event') return null;
  return frequencyOf(draft) === 'once-per-bar-close' ? 'Fires only when a bar closes with the condition met.'
    : 'Fires as soon as the condition is met, even if the bar later closes the other way.';
}

export function AlertOptions({ form, pivotRight }: { form: AlertFormState; pivotRight: number }) {
  const { draft, set } = form;
  const hint = help(form, pivotRight);
  return <>
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <label className="flex items-center gap-1">Fires:
        <Choice label="Fires:" value={frequencyOf(draft)} options={frequenciesFor(draft.kind).map(f => [f, FREQUENCY_LABELS[f]] as const)} onChange={frequency => { set({ frequency }); }} />
      </label>
      <label className="flex items-center gap-1">Expires:
        <Choice label="Expires:" value={draft.expiry} options={ALERT_EXPIRIES.map(e => [e, EXPIRY_LABELS[e]] as const)} onChange={expiry => { set({ expiry }); }} />
      </label>
      <label className="flex min-w-40 flex-1 items-center gap-1">Note:
        <TextInput label="Note:" className="w-full" maxLength={300} value={draft.note} onChange={note => { set({ note }); }} />
      </label>
    </div>
    {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    <fieldset className="flex flex-wrap items-center gap-3">
      <legend className="float-left mr-3">Notify:</legend>
      <label className="flex items-center gap-1"><input type="checkbox" checked={draft.sound} onChange={e => { set({ sound: e.target.checked }); }} />in app + sound</label>
      <label className="flex items-center gap-1"><input type="checkbox" checked={draft.email} onChange={e => { set({ email: e.target.checked }); }} />email</label>
    </fieldset>
  </>;
}
