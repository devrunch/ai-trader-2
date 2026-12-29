import { DIVERGENCE_KINDS, INTERVALS } from '@aitrader/contracts';
import { MACD_INPUTS } from './alert-draft';
import { Choice } from './fields';
import { IndicatorInputs } from './indicator-inputs';
import { DIVERGENCE_LABELS, intervalLabel } from './labels';
import type { AlertFormState } from './use-alert-form';

export function DivergenceFields({ form }: { form: AlertFormState }) {
  const { draft, set, catalog } = form;
  const macd = catalog.find(d => d.id === 'macd')?.inputs.filter(d => MACD_INPUTS.includes(d.id)) ?? [];
  return <>
    {DIVERGENCE_KINDS.map(kind => <label key={kind} className="flex items-center gap-1">
      <input type="checkbox" checked={draft.kinds.includes(kind)}
        onChange={e => { set({ kinds: DIVERGENCE_KINDS.filter(k => (k === kind ? e.target.checked : draft.kinds.includes(k))) }); }} />{DIVERGENCE_LABELS[kind]}
    </label>)}
    <Choice label="Interval" value={form.interval} options={INTERVALS.map(i => [i, intervalLabel(i)] as const)} onChange={interval => { set({ interval }); }} />
    <IndicatorInputs defs={macd} values={draft.inputs} onChange={inputs => { set({ inputs }); }} />
  </>;
}
