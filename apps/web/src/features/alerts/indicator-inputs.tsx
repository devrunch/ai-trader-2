import type { IndicatorInputDef } from '@aitrader/contracts';
import { PRICE_SOURCES } from '@aitrader/contracts';
import type { Draft } from './alert-draft';
import { Choice, TextInput } from './fields';

/** The indicator's own settings, under the names the catalogue gives them. */
export function IndicatorInputs({ defs, values, onChange }: { defs: readonly IndicatorInputDef[]; values: Draft['inputs']; onChange: (values: Draft['inputs']) => void }) {
  return <>{defs.map(def => {
    const raw = values[def.id] ?? def.default;
    const set = (value: string | boolean) => { onChange({ ...values, [def.id]: value }); };
    return <label key={def.id} className="flex items-center gap-1 text-muted-foreground">{def.title}
      {def.type === 'bool' ? <input type="checkbox" aria-label={def.title} checked={raw === true} onChange={e => { set(e.target.checked); }} />
        : def.type === 'string' || def.type === 'source' ? <Choice label={def.title} value={String(raw)} onChange={set}
          options={(def.type === 'string' ? def.options : PRICE_SOURCES).map(o => [o, o] as const)} />
        : <TextInput label={def.title} className="num w-16" inputMode="decimal" value={String(raw)} onChange={set} />}
    </label>;
  })}</>;
}
