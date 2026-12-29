import { Choice, TextInput } from './fields';
import { MARKETS } from './alert-draft';
import type { AlertFormState } from './use-alert-form';

const title = (s: string): string => (s === 'us' ? 'US' : s.charAt(0).toUpperCase() + s.slice(1));

export function NewsFields({ form: { draft, set } }: { form: AlertFormState }) {
  return <>
    <Choice label="Market" value={draft.market} options={MARKETS.map(m => [m, title(m)] as const)} onChange={market => { set({ market }); }} />
    <TextInput label="Symbols" className="w-40" placeholder="NSE:RELIANCE, …" value={draft.symbols} onChange={symbols => { set({ symbols }); }} />
    <TextInput label="Keywords" className="w-28" placeholder="keywords" value={draft.keywords} onChange={keywords => { set({ keywords }); }} />
    <Choice label="Minimum impact" value={draft.newsImpact} options={(['high', 'medium', 'low'] as const).map(i => [i, title(i)] as const)} onChange={newsImpact => { set({ newsImpact }); }} />
  </>;
}

export function EventFields({ form: { draft, set } }: { form: AlertFormState }) {
  return <>
    <TextInput label="Countries" className="w-28" placeholder="USD, INR" value={draft.countries} onChange={countries => { set({ countries }); }} />
    <TextInput label="Title contains" className="w-28" placeholder="title contains" value={draft.title} onChange={value => { set({ title: value }); }} />
    <Choice label="Minimum impact" value={draft.eventImpact} options={(['High', 'Medium', 'Low'] as const).map(i => [i, i] as const)} onChange={eventImpact => { set({ eventImpact }); }} />
    <TextInput label="Minutes after release" className="num w-12" inputMode="numeric" value={draft.afterMinutes} onChange={afterMinutes => { set({ afterMinutes }); }} />
  </>;
}
