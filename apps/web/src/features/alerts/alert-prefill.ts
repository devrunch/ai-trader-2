import { DIVERGENCE_KINDS, type IndicatorChartInputs } from '@aitrader/contracts';
import { MACD_INPUTS, type Draft } from './alert-draft';

/** What the chart already knows when it opens the form. */
export type AlertPrefill = Partial<Draft>;

/** Either direction: a clicked price can be on either side of the last one. */
export const alertAtPrice = (level: string): AlertPrefill => ({ kind: 'price-cross', direction: 'either', level });

const DIVERGENCE_SETTINGS = ['oscillator', 'pivotLeft', 'pivotRight', 'minBars', 'maxBars'];

/** MACD indicators start on the divergence condition; the rest on their value. Sources fed by another indicator are left out. */
export function alertFromIndicator(id: string, inputs: IndicatorChartInputs): AlertPrefill {
  const plain = Object.entries(inputs).flatMap(([key, value]) => (typeof value === 'object' ? [] : [[key, value] as const]));
  const asText = (keys?: string[]) => Object.fromEntries(plain.filter(([key]) => keys?.includes(key) ?? true)
    .map(([key, value]) => [key, typeof value === 'boolean' ? value : String(value)]));
  if (id !== 'macd' && id !== 'macddiv') return { kind: 'indicator-value', indicatorId: id, inputs: asText() };
  // The divergence indicator draws all four kinds, so its alert starts on all four.
  const kinds = id === 'macddiv' ? { kinds: [...DIVERGENCE_KINDS] } : {};
  return { kind: 'macd-divergence', ...kinds, inputs: asText(MACD_INPUTS), divergence: Object.fromEntries(plain.filter(([key]) => DIVERGENCE_SETTINGS.includes(key))) };
}
