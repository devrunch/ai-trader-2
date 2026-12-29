import { INTERVALS } from '@aitrader/contracts';
import { frequencyOf, indicatorChoice, perBar } from './alert-draft';
import { DivergenceFields } from './divergence-fields';
import { Choice, TextInput } from './fields';
import { IndicatorInputs } from './indicator-inputs';
import { DIRECTION_LABELS, intervalLabel, KIND_OPTIONS, MOVE_LABELS } from './labels';
import { SymbolField } from './symbol-field';
import type { AlertFormState } from './use-alert-form';
import { EventFields, NewsFields } from './watch-fields';

const DIRECTIONS = (['up', 'down', 'either'] as const);

function Direction({ form: { draft, set }, names }: { form: AlertFormState; names: typeof DIRECTION_LABELS }) {
  return <Choice label="Direction" value={draft.direction} options={DIRECTIONS.map(d => [d, names[d]] as const)} onChange={direction => { set({ direction }); }} />;
}

function IntervalChoice({ form }: { form: AlertFormState }) {
  return <Choice label="Interval" value={form.interval} options={INTERVALS.map(i => [i, intervalLabel(i)] as const)} onChange={interval => { form.set({ interval }); }} />;
}

function Level({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return <TextInput label={label} className="num w-24" inputMode="decimal" placeholder={label.toLowerCase()} value={value} onChange={onChange} />;
}

function PriceFields({ form }: { form: AlertFormState }) {
  const { draft, set } = form;
  return <>
    {draft.kind === 'price-cross' && <><Direction form={form} names={DIRECTION_LABELS} /><Level label="Level" value={draft.level} onChange={level => { set({ level }); }} /></>}
    {draft.kind === 'price-range' && <>
      <Choice label="Direction" value={draft.mode} options={[['enters', 'enters'], ['exits', 'exits']]} onChange={mode => { set({ mode }); }} />
      <Level label="Low" value={draft.low} onChange={low => { set({ low }); }} />
      <Level label="High" value={draft.high} onChange={high => { set({ high }); }} />
    </>}
    {draft.kind === 'price-move' && <>
      <Direction form={form} names={MOVE_LABELS} />
      <Level label="Percent" value={draft.percent} onChange={percent => { set({ percent }); }} />
      <Level label="Minutes" value={draft.minutes} onChange={minutes => { set({ minutes }); }} />
    </>}
    {perBar(frequencyOf(draft)) && <IntervalChoice form={form} />}
  </>;
}

function IndicatorFields({ form }: { form: AlertFormState }) {
  const { draft, set, catalog } = form;
  const { definition, choices, plot, otherPlot } = indicatorChoice(draft, catalog);
  const plots = (definition?.plots ?? []).map(p => [p.id, p.title] as const);
  return <>
    <Choice label="Indicator" value={definition?.id ?? ''} options={choices.map(d => [d.id, d.shortName] as const)}
      onChange={indicatorId => { set({ indicatorId, inputs: {}, plot: '', otherPlot: '' }); }} />
    {plots.length > 1 && <Choice label="Plot" value={plot} options={plots} onChange={value => { set({ plot: value }); }} />}
    <Direction form={form} names={DIRECTION_LABELS} />
    {draft.kind === 'indicator-plots' && <Choice label="Other plot" value={otherPlot} options={plots} onChange={value => { set({ otherPlot: value }); }} />}
    {draft.kind === 'indicator-value' && <Level label="Level" value={draft.value} onChange={value => { set({ value }); }} />}
    <IntervalChoice form={form} />
    <IndicatorInputs defs={definition?.inputs ?? []} values={draft.inputs} onChange={inputs => { set({ inputs }); }} />
  </>;
}

export function ConditionFields({ form }: { form: AlertFormState }) {
  const { kind } = form.draft;
  return <div className="flex flex-wrap items-center gap-2">
    {kind !== 'news' && kind !== 'event' && <SymbolField symbol={form.symbol} onSelect={symbol => { form.set({ symbol }); }} />}
    <Choice label="Condition" value={kind} options={KIND_OPTIONS} onChange={next => { form.set({ kind: next, inputs: {} }); }} />
    {kind === 'news' ? <NewsFields form={form} /> : kind === 'event' ? <EventFields form={form} />
      : kind === 'macd-divergence' ? <DivergenceFields form={form} />
      : kind === 'price-cross' || kind === 'price-range' || kind === 'price-move' ? <PriceFields form={form} />
      : <IndicatorFields form={form} />}
  </div>;
}
